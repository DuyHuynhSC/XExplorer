use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, State};
use walkdir::WalkDir;

use crate::models::{
    CategoryUsage, CleanupCategory, CleanupItem, CleanupResult, DiskAnalysisProgress,
    DiskAnalysisReport, DiskFolderNode, LargestFileItem,
};

pub struct DiskAnalyzerManager {
    active_scans: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl DiskAnalyzerManager {
    pub fn new() -> Self {
        Self {
            active_scans: Mutex::new(HashMap::new()),
        }
    }
}

fn time_to_ms(st: std::io::Result<SystemTime>) -> i64 {
    st.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn normalize_win_path(p: &Path) -> String {
    p.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

pub fn is_protected_path(path: &Path) -> bool {
    let norm = normalize_win_path(path);
    if norm.is_empty() {
        return true;
    }

    // Drive roots like "c:" or "d:"
    if norm.len() == 2 && norm.ends_with(':') {
        return true;
    }

    // Explicit safe Windows subfolders allowed for cleanup
    let safe_windows_exceptions = [
        "c:\\windows\\temp",
        "c:\\windows\\softwaredistribution\\download",
        "c:\\windows\\minidump",
    ];
    for ex in &safe_windows_exceptions {
        if norm == *ex || norm.starts_with(&format!("{}\\", ex)) {
            return false;
        }
    }

    let protected_prefixes = [
        "c:\\windows",
        "c:\\program files",
        "c:\\program files (x86)",
        "c:\\programdata\\microsoft",
        "c:\\recovery",
        "c:\\system volume information",
        "c:\\$recycle.bin",
    ];
    for prefix in &protected_prefixes {
        if norm == *prefix || norm.starts_with(&format!("{}\\", prefix)) {
            return true;
        }
    }

    if let Some(name) = path.file_name().map(|n| n.to_string_lossy().to_lowercase()) {
        let protected_files = [
            "pagefile.sys",
            "hiberfil.sys",
            "swapfile.sys",
            "bootmgr",
            "bootnxt",
            "ntuser.dat",
            "usrclass.dat",
        ];
        if protected_files.contains(&name.as_str()) {
            return true;
        }
    }

    false
}

pub fn classify_file_safety(path: &Path, size: u64, _modified_ms: i64) -> (&'static str, String) {
    if is_protected_path(path) {
        return ("protected", "Tệp hệ thống được bảo vệ".to_string());
    }

    let norm = normalize_win_path(path);
    let cache_markers = [
        "\\temp\\",
        "\\npm-cache\\",
        "\\yarn\\cache\\",
        "\\pnpm\\store\\",
        "\\.bun\\install\\cache\\",
        "\\node-gyp\\cache\\",
        "\\electron\\cache\\",
        "\\pip\\cache\\",
        "\\uv\\cache\\",
        "\\.cargo\\registry\\cache\\",
        "\\.nuget\\packages\\",
        "\\.gradle\\caches\\",
        "\\.m2\\repository\\",
        "\\go-build\\",
        "\\pub\\cache\\",
        "\\.android\\cache\\",
        "\\.android\\build-cache\\",
        "\\cache\\cache_data\\",
        "\\code cache\\",
        "\\cacheddata\\",
        "\\cachedextensionvsixs\\",
        "\\crashdumps\\",
        "\\minidump\\",
        "\\softwaredistribution\\download\\",
    ];
    for marker in &cache_markers {
        if norm.contains(marker) {
            return ("safe", "Tệp tạm / Cache ứng dụng có thể tái tạo".to_string());
        }
    }

    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if matches!(ext.as_str(), "tmp" | "log" | "bak" | "dmp" | "old") {
        return ("safe", "Tệp log / tạm / dump".to_string());
    }

    if norm.contains("\\downloads\\") {
        if matches!(
            ext.as_str(),
            "exe" | "msi" | "iso" | "zip" | "rar" | "7z" | "tar" | "gz"
        ) || size >= 50 * 1024 * 1024
        {
            return (
                "review",
                "Tệp tải xuống dung lượng lớn / bộ cài đặt".to_string(),
            );
        }
    }

    ("review", "Kiểm tra nội dung trước khi xóa".to_string())
}

fn dir_size_and_count(dir: &Path) -> (u64, usize) {
    let mut total = 0u64;
    let mut count = 0usize;
    for entry in WalkDir::new(dir).follow_links(false).into_iter().flatten() {
        if entry.file_type().is_file() {
            if let Ok(meta) = entry.metadata() {
                total = total.saturating_add(meta.len());
                count += 1;
            }
        }
    }
    (total, count)
}

fn push_cache_dir_if_nonempty(
    items: &mut Vec<CleanupItem>,
    total_bytes: &mut u64,
    total_files: &mut usize,
    dir: PathBuf,
    display_name: &str,
    reason: &str,
) {
    if !dir.exists() || !dir.is_dir() {
        return;
    }
    let (sz, cnt) = dir_size_and_count(&dir);
    if sz == 0 {
        return;
    }
    let mod_ms = fs::metadata(&dir)
        .map(|m| time_to_ms(m.modified()))
        .unwrap_or(0);
    *total_bytes = total_bytes.saturating_add(sz);
    *total_files += cnt;
    items.push(CleanupItem {
        path: dir.to_string_lossy().to_string(),
        name: display_name.to_string(),
        size: sz,
        modified_ms: mod_ms,
        is_dir: true,
        reason: reason.to_string(),
    });
}

#[tauri::command]
pub async fn scan_c_cleanup_suggestions() -> Result<Vec<CleanupCategory>, String> {
    tokio::task::spawn_blocking(|| {
        let mut categories: Vec<CleanupCategory> = Vec::new();
        let home = dirs::home_dir();
        let local_app = dirs::cache_dir(); // %LOCALAPPDATA%
        let roaming_app = dirs::config_dir(); // %APPDATA%

        // 1. Windows Temp & System Caches
        {
            let mut items = Vec::new();
            let mut bytes = 0u64;
            let mut files = 0usize;

            let user_temp = std::env::temp_dir();
            push_cache_dir_if_nonempty(
                &mut items,
                &mut bytes,
                &mut files,
                user_temp,
                "User Temp (%TEMP%)",
                "Tệp tạm của người dùng Windows",
            );
            push_cache_dir_if_nonempty(
                &mut items,
                &mut bytes,
                &mut files,
                PathBuf::from("C:\\Windows\\Temp"),
                "Windows Temp (C:\\Windows\\Temp)",
                "Tệp tạm hệ thống Windows",
            );
            push_cache_dir_if_nonempty(
                &mut items,
                &mut bytes,
                &mut files,
                PathBuf::from("C:\\Windows\\SoftwareDistribution\\Download"),
                "Windows Update Cache",
                "Gói cập nhật Windows Update đã tải",
            );
            push_cache_dir_if_nonempty(
                &mut items,
                &mut bytes,
                &mut files,
                PathBuf::from("C:\\Windows\\Minidump"),
                "Windows Minidump",
                "Bản ghi lỗi màn hình xanh (BSOD)",
            );
            if let Some(ref la) = local_app {
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    la.join("CrashDumps"),
                    "App CrashDumps",
                    "Bản ghi lỗi ứng dụng đã đóng",
                );
            }

            if bytes > 0 {
                items.sort_by(|a, b| b.size.cmp(&a.size));
                categories.push(CleanupCategory {
                    id: "win-temp".into(),
                    title: "Windows Temp & Update Cache".into(),
                    description: "Tệp tạm hệ thống, cache cập nhật và báo cáo lỗi.".into(),
                    group: "system".into(),
                    safety: "safe".into(),
                    total_bytes: bytes,
                    file_count: files,
                    items,
                });
            }
        }

        // 2. Node.js & JavaScript Ecosystem Caches
        {
            let mut items = Vec::new();
            let mut bytes = 0u64;
            let mut files = 0usize;

            if let Some(ref la) = local_app {
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    la.join("npm-cache"),
                    "npm cache (LocalAppData)",
                    "Cache gói tải về của npm",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    la.join("Yarn").join("Cache"),
                    "Yarn Cache",
                    "Cache gói của Yarn",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    la.join("pnpm").join("store"),
                    "pnpm Store",
                    "Store cache của pnpm (sẽ tải lại khi pnpm install)",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    la.join("node-gyp").join("Cache"),
                    "node-gyp Cache",
                    "Header C++ của Node.js native addons",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    la.join("electron").join("Cache"),
                    "Electron Binary Cache",
                    "Cache binary Electron tải về khi build app",
                );
            }
            if let Some(ref ra) = roaming_app {
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    ra.join("npm-cache"),
                    "npm cache (AppData)",
                    "Cache gói tải về của npm",
                );
            }
            if let Some(ref h) = home {
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    h.join(".bun").join("install").join("cache"),
                    "Bun Install Cache",
                    "Cache gói của Bun runtime",
                );
            }

            if bytes > 0 {
                items.sort_by(|a, b| b.size.cmp(&a.size));
                categories.push(CleanupCategory {
                    id: "nodejs-cache".into(),
                    title: "Node.js & JS Package Caches".into(),
                    description: "Cache của npm, Yarn, pnpm, Bun, node-gyp và Electron.".into(),
                    group: "dev".into(),
                    safety: "safe".into(),
                    total_bytes: bytes,
                    file_count: files,
                    items,
                });
            }
        }

        // 3. Other Dev Tools & Language Package Caches
        {
            let mut items = Vec::new();
            let mut bytes = 0u64;
            let mut files = 0usize;

            if let Some(ref la) = local_app {
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    la.join("pip").join("Cache"),
                    "Python pip Cache",
                    "Cache wheel/package của pip",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    la.join("uv").join("cache"),
                    "Python uv Cache",
                    "Cache gói của uv",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    la.join("go-build"),
                    "Go Build Cache",
                    "Cache biên dịch của Go",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    la.join("Pub").join("Cache"),
                    "Dart / Flutter Pub Cache",
                    "Cache thư viện pub.dev",
                );
            }
            if let Some(ref h) = home {
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    h.join(".cargo").join("registry").join("cache"),
                    "Rust Cargo Registry Cache",
                    "File .crate đã tải về của Cargo",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    h.join(".nuget").join("packages"),
                    ".NET NuGet Packages Cache",
                    "Cache gói NuGet (Visual Studio / dotnet)",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    h.join(".gradle").join("caches"),
                    "Gradle Caches",
                    "Cache build Java / Kotlin / Android",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    h.join(".m2").join("repository"),
                    "Maven Repository Cache",
                    "Cache thư viện Maven",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    h.join(".android").join("build-cache"),
                    "Android Build Cache",
                    "Cache build tạm của Android SDK",
                );
            }

            if bytes > 0 {
                items.sort_by(|a, b| b.size.cmp(&a.size));
                categories.push(CleanupCategory {
                    id: "dev-caches".into(),
                    title: "Dev Tools & SDK Caches".into(),
                    description: "Cache của Python (pip/uv), Rust Cargo, NuGet, Gradle, Maven, Go, Flutter.".into(),
                    group: "dev".into(),
                    safety: "safe".into(),
                    total_bytes: bytes,
                    file_count: files,
                    items,
                });
            }
        }

        // 4. Browser & Desktop App Caches
        {
            let mut items = Vec::new();
            let mut bytes = 0u64;
            let mut files = 0usize;

            if let Some(ref la) = local_app {
                let chrome_default = la.join("Google").join("Chrome").join("User Data").join("Default");
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    chrome_default.join("Cache"),
                    "Google Chrome Cache",
                    "Cache duyệt web Chrome",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    chrome_default.join("Code Cache"),
                    "Google Chrome Code Cache",
                    "Cache JS/Wasm đã biên dịch của Chrome",
                );

                let edge_default = la.join("Microsoft").join("Edge").join("User Data").join("Default");
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    edge_default.join("Cache"),
                    "Microsoft Edge Cache",
                    "Cache duyệt web Edge",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    edge_default.join("Code Cache"),
                    "Microsoft Edge Code Cache",
                    "Cache JS/Wasm đã biên dịch của Edge",
                );
            }
            if let Some(ref ra) = roaming_app {
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    ra.join("Code").join("Cache"),
                    "VS Code Cache",
                    "Cache giao diện VS Code",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    ra.join("Code").join("CachedData"),
                    "VS Code CachedData",
                    "Cache V8 snapshot của VS Code",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    ra.join("Code").join("CachedExtensionVSIXs"),
                    "VS Code Extension VSIX Cache",
                    "File cài đặt extension VSIX cũ của VS Code",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    ra.join("discord").join("Cache"),
                    "Discord Cache",
                    "Cache ảnh/media của Discord",
                );
                push_cache_dir_if_nonempty(
                    &mut items,
                    &mut bytes,
                    &mut files,
                    ra.join("Slack").join("Cache"),
                    "Slack Cache",
                    "Cache media của Slack",
                );
            }

            if bytes > 0 {
                items.sort_by(|a, b| b.size.cmp(&a.size));
                categories.push(CleanupCategory {
                    id: "app-caches".into(),
                    title: "Trình duyệt & Ứng dụng (Chrome, Edge, VS Code...)".into(),
                    description: "Cache duyệt web và ứng dụng desktop, không ảnh hưởng dữ liệu đăng nhập.".into(),
                    group: "apps".into(),
                    safety: "safe".into(),
                    total_bytes: bytes,
                    file_count: files,
                    items,
                });
            }
        }

        // 5. Large Downloads & Installers
        if let Some(dl_dir) = dirs::download_dir() {
            if dl_dir.exists() {
                let mut items = Vec::new();
                let mut bytes = 0u64;
                let mut files = 0usize;

                for entry in WalkDir::new(&dl_dir).max_depth(2).follow_links(false).into_iter().flatten() {
                    if !entry.file_type().is_file() {
                        continue;
                    }
                    let Ok(meta) = entry.metadata() else {
                        continue;
                    };
                    let sz = meta.len();
                    let ext = entry
                        .path()
                        .extension()
                        .map(|e| e.to_string_lossy().to_lowercase())
                        .unwrap_or_default();
                    let is_installer_or_archive = matches!(
                        ext.as_str(),
                        "exe" | "msi" | "iso" | "zip" | "rar" | "7z" | "tar" | "gz"
                    );
                    if sz >= 30 * 1024 * 1024 || (is_installer_or_archive && sz >= 10 * 1024 * 1024) {
                        bytes = bytes.saturating_add(sz);
                        files += 1;
                        items.push(CleanupItem {
                            path: entry.path().to_string_lossy().to_string(),
                            name: entry.file_name().to_string_lossy().to_string(),
                            size: sz,
                            modified_ms: time_to_ms(meta.modified()),
                            is_dir: false,
                            reason: if is_installer_or_archive {
                                "Bộ cài đặt / tệp nén trong Downloads".into()
                            } else {
                                "Tệp dung lượng lớn (>30MB) trong Downloads".into()
                            },
                        });
                    }
                }

                if bytes > 0 {
                    items.sort_by(|a, b| b.size.cmp(&a.size));
                    items.truncate(50);
                    categories.push(CleanupCategory {
                        id: "large-downloads".into(),
                        title: "Downloads lớn & Bộ cài đặt".into(),
                        description: "Các bộ cài .exe/.msi/.iso, tệp nén hoặc file >30MB trong Downloads.".into(),
                        group: "user".into(),
                        safety: "review".into(),
                        total_bytes: bytes,
                        file_count: files,
                        items,
                    });
                }
            }
        }

        categories.sort_by(|a, b| b.total_bytes.cmp(&a.total_bytes));
        Ok(categories)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn categorize_disk_ext(ext: &str) -> (&'static str, &'static str) {
    match ext {
        "mp4" | "mkv" | "avi" | "mov" | "wmv" | "flv" | "webm" | "m4v" => ("video", "Video"),
        "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" => ("archive", "Tệp nén"),
        "exe" | "msi" | "iso" | "img" | "vhd" | "vhdx" => ("installer", "Bộ cài / Disk Image"),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "psd" | "raw" => {
            ("image", "Hình ảnh")
        }
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" => ("audio", "Âm thanh"),
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" => {
            ("document", "Tài liệu")
        }
        "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "go" | "java" | "c" | "cpp" | "cs"
        | "json" | "lock" | "pdb" | "dll" | "lib" => ("code", "Mã nguồn / Dev"),
        _ => ("other", "Khác"),
    }
}

#[derive(Eq, PartialEq)]
struct HeapFile {
    size: u64,
    path: PathBuf,
    name: String,
    extension: String,
    modified_ms: i64,
}

impl Ord for HeapFile {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.size
            .cmp(&other.size)
            .then_with(|| self.path.cmp(&other.path))
    }
}

impl PartialOrd for HeapFile {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

pub fn analyze_directory_sync(
    root_path: &Path,
    cancel_flag: &AtomicBool,
    mut on_progress: impl FnMut(usize, u64, &Path),
) -> Result<DiskAnalysisReport, String> {
    if !root_path.exists() || !root_path.is_dir() {
        return Err(format!("Đường dẫn không hợp lệ: {}", root_path.display()));
    }

    let mut total_bytes = 0u64;
    let mut total_files = 0usize;
    let mut total_folders = 0usize;

    // Direct child folders of root_path
    let mut folder_stats: HashMap<PathBuf, (u64, usize)> = HashMap::new();
    let mut cat_stats: HashMap<&'static str, (&'static str, u64, usize)> = HashMap::new();
    let mut top_heap: BinaryHeap<Reverse<HeapFile>> = BinaryHeap::with_capacity(105);

    let root_depth = root_path.components().count();
    let mut last_emit = Instant::now();

    for entry in WalkDir::new(root_path)
        .min_depth(1)
        .follow_links(false)
        .into_iter()
        .flatten()
    {
        if cancel_flag.load(Ordering::Relaxed) {
            break;
        }

        let ft = entry.file_type();
        if ft.is_dir() {
            total_folders += 1;
            if entry.depth() == 1 {
                folder_stats.entry(entry.path().to_path_buf()).or_insert((0, 0));
            }
            continue;
        }

        if !ft.is_file() {
            continue;
        }

        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let sz = meta.len();
        let mod_ms = time_to_ms(meta.modified());
        total_bytes = total_bytes.saturating_add(sz);
        total_files += 1;

        // Attribute to direct child folder if inside one
        if entry.depth() > 1 {
            let comps: Vec<_> = entry.path().components().collect();
            if comps.len() > root_depth {
                let direct_child: PathBuf = comps[..=root_depth].iter().collect();
                let stat = folder_stats.entry(direct_child).or_insert((0, 0));
                stat.0 = stat.0.saturating_add(sz);
                stat.1 += 1;
            }
        }

        let ext = entry
            .path()
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let (cat_key, cat_label) = categorize_disk_ext(&ext);
        let c_entry = cat_stats.entry(cat_key).or_insert((cat_label, 0, 0));
        c_entry.1 = c_entry.1.saturating_add(sz);
        c_entry.2 += 1;

        let item = Reverse(HeapFile {
            size: sz,
            path: entry.path().to_path_buf(),
            name: entry.file_name().to_string_lossy().to_string(),
            extension: ext,
            modified_ms: mod_ms,
        });
        if top_heap.len() < 100 {
            top_heap.push(item);
        } else if let Some(min_top) = top_heap.peek() {
            if sz > min_top.0.size {
                top_heap.pop();
                top_heap.push(item);
            }
        }

        if last_emit.elapsed().as_millis() >= 200 {
            on_progress(total_files, total_bytes, entry.path());
            last_emit = Instant::now();
        }
    }

    let mut top_folders: Vec<DiskFolderNode> = folder_stats
        .into_iter()
        .map(|(p, (sz, cnt))| {
            let pct = if total_bytes > 0 {
                (sz as f64 / total_bytes as f64) * 100.0
            } else {
                0.0
            };
            DiskFolderNode {
                name: p
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| p.to_string_lossy().to_string()),
                path: p.to_string_lossy().to_string(),
                size: sz,
                file_count: cnt,
                percentage: (pct * 10.0).round() / 10.0,
            }
        })
        .collect();
    top_folders.sort_by(|a, b| b.size.cmp(&a.size));

    let mut largest_files: Vec<LargestFileItem> = top_heap
        .into_iter()
        .map(|Reverse(f)| {
            let (safety, reason) = classify_file_safety(&f.path, f.size, f.modified_ms);
            LargestFileItem {
                name: f.name,
                path: f.path.to_string_lossy().to_string(),
                extension: f.extension,
                size: f.size,
                modified_ms: f.modified_ms,
                safety: safety.to_string(),
                reason,
            }
        })
        .collect();
    largest_files.sort_by(|a, b| b.size.cmp(&a.size));

    let mut category_breakdown: Vec<CategoryUsage> = cat_stats
        .into_iter()
        .map(|(k, (label, bytes, cnt))| {
            let pct = if total_bytes > 0 {
                (bytes as f64 / total_bytes as f64) * 100.0
            } else {
                0.0
            };
            CategoryUsage {
                category: k.to_string(),
                label: label.to_string(),
                bytes,
                file_count: cnt,
                percentage: (pct * 10.0).round() / 10.0,
            }
        })
        .collect();
    category_breakdown.sort_by(|a, b| b.bytes.cmp(&a.bytes));

    Ok(DiskAnalysisReport {
        analysis_id: String::new(),
        root_path: root_path.to_string_lossy().to_string(),
        total_bytes,
        total_files,
        total_folders,
        top_folders,
        largest_files,
        category_breakdown,
    })
}

#[tauri::command]
pub async fn start_disk_analysis(
    app: AppHandle,
    state: State<'_, DiskAnalyzerManager>,
    analysis_id: String,
    root_path: String,
) -> Result<DiskAnalysisReport, String> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut map = state.active_scans.lock().map_err(|e| e.to_string())?;
        if let Some(prev) = map.insert(analysis_id.clone(), cancel_flag.clone()) {
            prev.store(true, Ordering::Relaxed);
        }
    }

    let aid = analysis_id.clone();
    let app_clone = app.clone();
    let res = tokio::task::spawn_blocking(move || {
        let mut report = analyze_directory_sync(Path::new(&root_path), &cancel_flag, |files, bytes, curr| {
            let _ = app_clone.emit(
                "disk-analysis-progress",
                DiskAnalysisProgress {
                    analysis_id: aid.clone(),
                    scanned_files: files,
                    scanned_bytes: bytes,
                    current_path: curr.to_string_lossy().to_string(),
                    done: false,
                    error: None,
                },
            );
        })?;
        report.analysis_id = aid.clone();
        let _ = app_clone.emit(
            "disk-analysis-progress",
            DiskAnalysisProgress {
                analysis_id: aid,
                scanned_files: report.total_files,
                scanned_bytes: report.total_bytes,
                current_path: String::new(),
                done: true,
                error: None,
            },
        );
        Ok::<DiskAnalysisReport, String>(report)
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Ok(mut map) = state.active_scans.lock() {
        map.remove(&analysis_id);
    }
    res
}

#[tauri::command]
pub fn cancel_disk_analysis(
    state: State<'_, DiskAnalyzerManager>,
    analysis_id: String,
) -> Result<(), String> {
    let mut map = state.active_scans.lock().map_err(|e| e.to_string())?;
    if let Some(flag) = map.remove(&analysis_id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

fn delete_single_target(target: &Path, permanent: bool) -> Result<u64, String> {
    let size = if target.is_dir() {
        dir_size_and_count(target).0
    } else {
        fs::metadata(target).map(|m| m.len()).unwrap_or(0)
    };

    if permanent {
        if target.is_dir() {
            fs::remove_dir_all(target).map_err(|e| e.to_string())?;
        } else {
            fs::remove_file(target).map_err(|e| e.to_string())?;
        }
    } else {
        trash::delete(target).map_err(|e| e.to_string())?;
    }
    Ok(size)
}

#[tauri::command]
pub async fn cleanup_disk_items(
    paths: Vec<String>,
    permanent: bool,
) -> Result<CleanupResult, String> {
    tokio::task::spawn_blocking(move || {
        let mut deleted_count = 0usize;
        let mut freed_bytes = 0u64;
        let mut skipped = Vec::new();

        for p_str in paths {
            let p = Path::new(&p_str);
            if !p.exists() {
                continue;
            }
            if is_protected_path(p) {
                skipped.push(format!("{} (Được bảo vệ hệ thống)", p_str));
                continue;
            }

            if p.is_dir() {
                // Clean children inside cache/temp folders so locked files don't abort everything
                let Ok(entries) = fs::read_dir(p) else {
                    skipped.push(format!("{} (Không có quyền đọc)", p_str));
                    continue;
                };
                for child_res in entries {
                    let Ok(child) = child_res else {
                        continue;
                    };
                    let cp = child.path();
                    if is_protected_path(&cp) {
                        continue;
                    }
                    match delete_single_target(&cp, permanent) {
                        Ok(sz) => {
                            deleted_count += 1;
                            freed_bytes = freed_bytes.saturating_add(sz);
                        }
                        Err(_) => {
                            skipped.push(cp.to_string_lossy().to_string());
                        }
                    }
                }
            } else {
                match delete_single_target(p, permanent) {
                    Ok(sz) => {
                        deleted_count += 1;
                        freed_bytes = freed_bytes.saturating_add(sz);
                    }
                    Err(_) => {
                        skipped.push(p_str);
                    }
                }
            }
        }

        Ok(CleanupResult {
            deleted_count,
            freed_bytes,
            skipped,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(label: &str) -> PathBuf {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("xexplorer_disk_{}_{}", label, ts));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_protected_paths() {
        assert!(is_protected_path(Path::new("C:\\Windows\\System32\\kernel32.dll")));
        assert!(is_protected_path(Path::new("C:\\Program Files\\SomeApp")));
        assert!(is_protected_path(Path::new("C:\\pagefile.sys")));
        assert!(is_protected_path(Path::new("C:\\")));

        // Safe Windows temp/update caches must NOT be blocked
        assert!(!is_protected_path(Path::new("C:\\Windows\\Temp\\abc.tmp")));
        assert!(!is_protected_path(Path::new(
            "C:\\Windows\\SoftwareDistribution\\Download\\update.cab"
        )));
    }

    #[test]
    fn test_analyze_directory_metrics() {
        let root = make_temp_dir("analyze");
        let sub_a = root.join("videos");
        let sub_b = root.join("code");
        fs::create_dir_all(&sub_a).unwrap();
        fs::create_dir_all(&sub_b).unwrap();

        fs::write(sub_a.join("clip.mp4"), vec![1u8; 4096]).unwrap();
        fs::write(sub_b.join("main.rs"), vec![2u8; 512]).unwrap();

        let cancel = AtomicBool::new(false);
        let report = analyze_directory_sync(&root, &cancel, |_, _, _| {}).unwrap();

        assert_eq!(report.total_files, 2);
        assert_eq!(report.total_bytes, 4608);
        assert_eq!(report.top_folders[0].name, "videos");
        assert_eq!(report.top_folders[0].size, 4096);
        assert_eq!(report.largest_files[0].name, "clip.mp4");

        fs::remove_dir_all(&root).unwrap();
    }

    #[tokio::test]
    async fn test_cleanup_rejects_protected_and_deletes_temp() {
        let root = make_temp_dir("cleanup");
        let junk = root.join("old.tmp");
        fs::write(&junk, vec![9u8; 1024]).unwrap();

        let res = cleanup_disk_items(
            vec![
                "C:\\Windows\\System32\\cmd.exe".to_string(),
                junk.to_string_lossy().to_string(),
            ],
            true,
        )
        .await
        .unwrap();

        assert_eq!(res.deleted_count, 1);
        assert_eq!(res.freed_bytes, 1024);
        assert_eq!(res.skipped.len(), 1);
        assert!(!junk.exists());

        fs::remove_dir_all(&root).unwrap();
    }
}
