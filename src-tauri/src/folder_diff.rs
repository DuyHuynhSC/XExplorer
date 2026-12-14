use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, State};
use walkdir::WalkDir;

use crate::models::{
    DiffLine, FileDiffResult, FileDiffStats, FolderDiffEntry, FolderDiffOptions,
    FolderDiffProgress, FolderDiffReport, FolderDiffSummary, SyncDiffItem, SyncDiffResult,
};

pub struct FolderDiffManager {
    cancel_flag: Mutex<Option<Arc<AtomicBool>>>,
}

impl FolderDiffManager {
    pub fn new() -> Self {
        Self {
            cancel_flag: Mutex::new(None),
        }
    }

    pub fn reset_and_get_flag(&self) -> Arc<AtomicBool> {
        let mut guard = self.cancel_flag.lock().unwrap();
        if let Some(prev) = guard.take() {
            prev.store(true, Ordering::Relaxed);
        }
        let flag = Arc::new(AtomicBool::new(false));
        *guard = Some(flag.clone());
        flag
    }

    pub fn cancel(&self) {
        let guard = self.cancel_flag.lock().unwrap();
        if let Some(flag) = guard.as_ref() {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

#[derive(Debug, Clone)]
struct ScannedFile {
    rel_path: String,
    full_path: String,
    size: u64,
    modified_ms: i64,
}

fn system_time_to_ms(st: std::io::Result<SystemTime>) -> i64 {
    st.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(windows)]
fn is_hidden_entry(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    (meta.file_attributes() & 0x2) != 0
}

#[cfg(not(windows))]
fn is_hidden_entry(_meta: &fs::Metadata) -> bool {
    false
}

fn is_ignored_dir(name: &str, patterns: &[String]) -> bool {
    let lower = name.to_lowercase();
    patterns.iter().any(|p| p.trim().to_lowercase() == lower)
}

fn normalize_rel_path(rel: &Path) -> String {
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/")
}

fn scan_directory_files(
    root: &Path,
    options: &FolderDiffOptions,
    cancel: &AtomicBool,
    on_scan: &dyn Fn(usize, &str),
) -> (HashMap<String, ScannedFile>, bool) {
    let mut map = HashMap::new();
    let max_depth = if options.recursive { usize::MAX } else { 1 };
    let mut count = 0usize;

    let walker = WalkDir::new(root)
        .max_depth(max_depth)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            if e.file_type().is_dir() && is_ignored_dir(&name, &options.ignore_patterns) {
                return false;
            }
            if !options.include_hidden {
                if name.starts_with('.') {
                    return false;
                }
                if let Ok(meta) = e.metadata() {
                    if is_hidden_entry(&meta) {
                        return false;
                    }
                }
            }
            true
        });

    for entry in walker.flatten() {
        if cancel.load(Ordering::Relaxed) {
            return (map, true);
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(root) else {
            continue;
        };
        let rel_path = normalize_rel_path(rel);
        if rel_path.is_empty() {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let key = rel_path.to_lowercase();
        let full_path = entry.path().to_string_lossy().to_string();
        let modified_ms = system_time_to_ms(meta.modified());
        count += 1;
        if count % 64 == 0 {
            on_scan(count, &rel_path);
        }
        map.insert(
            key,
            ScannedFile {
                rel_path,
                full_path,
                size: meta.len(),
                modified_ms,
            },
        );
    }

    (map, false)
}

fn files_bytes_equal(a: &Path, b: &Path, cancel: &AtomicBool) -> std::io::Result<bool> {
    let mut fa = File::open(a)?;
    let mut fb = File::open(b)?;
    let mut buf_a = [0u8; 65536];
    let mut buf_b = [0u8; 65536];

    loop {
        if cancel.load(Ordering::Relaxed) {
            return Ok(false);
        }
        let n_a = fa.read(&mut buf_a)?;
        let n_b = fb.read(&mut buf_b)?;
        if n_a != n_b {
            return Ok(false);
        }
        if n_a == 0 {
            return Ok(true);
        }
        if buf_a[..n_a] != buf_b[..n_b] {
            return Ok(false);
        }
    }
}

fn status_rank(status: &str) -> u8 {
    match status {
        "modified" => 0,
        "left_only" => 1,
        "right_only" => 2,
        _ => 3,
    }
}

pub fn compare_directories(
    left_dir: &Path,
    right_dir: &Path,
    options: &FolderDiffOptions,
    cancel: &AtomicBool,
    progress_cb: impl Fn(FolderDiffProgress),
) -> Result<FolderDiffReport, String> {
    if !left_dir.is_dir() {
        return Err(format!(
            "Thư mục Trái không tồn tại hoặc không phải thư mục: {}",
            left_dir.display()
        ));
    }
    if !right_dir.is_dir() {
        return Err(format!(
            "Thư mục Phải không tồn tại hoặc không phải thư mục: {}",
            right_dir.display()
        ));
    }

    let started = Instant::now();
    let (left_map, cancelled_l) = scan_directory_files(left_dir, options, cancel, &|n, f| {
        progress_cb(FolderDiffProgress {
            scanned: n,
            compared: 0,
            current_file: f.to_string(),
            done: false,
        });
    });
    if cancelled_l || cancel.load(Ordering::Relaxed) {
        return Ok(FolderDiffReport {
            left_dir: left_dir.to_string_lossy().to_string(),
            right_dir: right_dir.to_string_lossy().to_string(),
            summary: FolderDiffSummary {
                total: 0,
                modified: 0,
                left_only: 0,
                right_only: 0,
                identical: 0,
                duration_ms: started.elapsed().as_millis() as u64,
            },
            entries: Vec::new(),
            cancelled: true,
        });
    }

    let left_count = left_map.len();
    let (right_map, cancelled_r) = scan_directory_files(right_dir, options, cancel, &|n, f| {
        progress_cb(FolderDiffProgress {
            scanned: left_count + n,
            compared: 0,
            current_file: f.to_string(),
            done: false,
        });
    });

    if cancelled_r || cancel.load(Ordering::Relaxed) {
        return Ok(FolderDiffReport {
            left_dir: left_dir.to_string_lossy().to_string(),
            right_dir: right_dir.to_string_lossy().to_string(),
            summary: FolderDiffSummary {
                total: 0,
                modified: 0,
                left_only: 0,
                right_only: 0,
                identical: 0,
                duration_ms: started.elapsed().as_millis() as u64,
            },
            entries: Vec::new(),
            cancelled: true,
        });
    }

    let mut all_keys: HashSet<String> = HashSet::with_capacity(left_map.len() + right_map.len());
    for k in left_map.keys() {
        all_keys.insert(k.clone());
    }
    for k in right_map.keys() {
        all_keys.insert(k.clone());
    }

    let total_scanned = left_map.len() + right_map.len();
    let mut entries = Vec::with_capacity(all_keys.len());
    let mut modified = 0usize;
    let mut left_only = 0usize;
    let mut right_only = 0usize;
    let mut identical = 0usize;
    let mut compared = 0usize;
    let mut cancelled = false;

    for key in all_keys {
        if cancel.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }
        let l = left_map.get(&key);
        let r = right_map.get(&key);

        let (rel_path, status) = match (l, r) {
            (Some(lf), Some(rf)) => {
                let same = if options.compare_mode == "quick" {
                    lf.size == rf.size && (lf.modified_ms - rf.modified_ms).abs() <= 2000
                } else if lf.size != rf.size {
                    false
                } else {
                    files_bytes_equal(Path::new(&lf.full_path), Path::new(&rf.full_path), cancel)
                        .unwrap_or(false)
                };
                if same {
                    identical += 1;
                    (lf.rel_path.clone(), "identical")
                } else {
                    modified += 1;
                    (lf.rel_path.clone(), "modified")
                }
            }
            (Some(lf), None) => {
                left_only += 1;
                (lf.rel_path.clone(), "left_only")
            }
            (None, Some(rf)) => {
                right_only += 1;
                (rf.rel_path.clone(), "right_only")
            }
            (None, None) => continue,
        };

        compared += 1;
        if compared % 64 == 0 {
            progress_cb(FolderDiffProgress {
                scanned: total_scanned,
                compared,
                current_file: rel_path.clone(),
                done: false,
            });
        }

        let p = Path::new(&rel_path);
        let name = p
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| rel_path.clone());
        let extension = p
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();

        entries.push(FolderDiffEntry {
            rel_path,
            name,
            extension,
            status: status.to_string(),
            left_path: l.map(|x| x.full_path.clone()),
            right_path: r.map(|x| x.full_path.clone()),
            left_size: l.map(|x| x.size),
            right_size: r.map(|x| x.size),
            left_modified_ms: l.map(|x| x.modified_ms),
            right_modified_ms: r.map(|x| x.modified_ms),
        });
    }

    entries.sort_by(|a, b| {
        status_rank(&a.status)
            .cmp(&status_rank(&b.status))
            .then_with(|| a.rel_path.to_lowercase().cmp(&b.rel_path.to_lowercase()))
    });

    progress_cb(FolderDiffProgress {
        scanned: total_scanned,
        compared,
        current_file: String::new(),
        done: true,
    });

    Ok(FolderDiffReport {
        left_dir: left_dir.to_string_lossy().to_string(),
        right_dir: right_dir.to_string_lossy().to_string(),
        summary: FolderDiffSummary {
            total: entries.len(),
            modified,
            left_only,
            right_only,
            identical,
            duration_ms: started.elapsed().as_millis() as u64,
        },
        entries,
        cancelled,
    })
}

fn is_binary_bytes(bytes: &[u8]) -> bool {
    let check_len = bytes.len().min(8192);
    bytes[..check_len].contains(&0)
}

fn normalize_ws(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn split_lines_keep_content(text: &str) -> Vec<String> {
    if text.is_empty() {
        return Vec::new();
    }
    text.split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l).to_string())
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EditOp {
    Equal,
    Delete,
    Insert,
}

fn myers_ops(a: &[String], b: &[String]) -> Vec<EditOp> {
    let n = a.len();
    let m = b.len();
    if n == 0 && m == 0 {
        return Vec::new();
    }
    if n == 0 {
        return vec![EditOp::Insert; m];
    }
    if m == 0 {
        return vec![EditOp::Delete; n];
    }

    let max_d = (n + m).min(3000);
    let offset = (n + m) as isize;
    let size = (2 * (n + m) + 1) as usize;
    let mut v = vec![0isize; size];
    let mut trace: Vec<Vec<isize>> = Vec::new();
    let mut found_d: Option<usize> = None;

    for d in 0..=max_d {
        trace.push(v.clone());
        let d_isize = d as isize;
        let mut k = -d_isize;
        while k <= d_isize {
            let idx = (k + offset) as usize;
            let mut x = if k == -d_isize || (k != d_isize && v[idx - 1] < v[idx + 1]) {
                v[idx + 1]
            } else {
                v[idx - 1] + 1
            };
            let mut y = x - k;
            while (x as usize) < n && (y as usize) < m && a[x as usize] == b[y as usize] {
                x += 1;
                y += 1;
            }
            v[idx] = x;
            if x as usize >= n && y as usize >= m {
                found_d = Some(d);
                break;
            }
            k += 2;
        }
        if found_d.is_some() {
            break;
        }
    }

    let Some(final_d) = found_d else {
        // Fallback an toàn nếu file khác nhau vượt quá MAX_D
        let mut ops = Vec::with_capacity(n + m);
        ops.extend(std::iter::repeat(EditOp::Delete).take(n));
        ops.extend(std::iter::repeat(EditOp::Insert).take(m));
        return ops;
    };

    let mut ops_rev = Vec::with_capacity(n + m);
    let mut x = n as isize;
    let mut y = m as isize;

    for d in (1..=final_d).rev() {
        let v_prev = &trace[d];
        let d_isize = d as isize;
        let k = x - y;
        let idx = (k + offset) as usize;

        let prev_k = if k == -d_isize || (k != d_isize && v_prev[idx - 1] < v_prev[idx + 1]) {
            k + 1
        } else {
            k - 1
        };
        let prev_x = v_prev[(prev_k + offset) as usize];
        let prev_y = prev_x - prev_k;

        while x > prev_x && y > prev_y {
            ops_rev.push(EditOp::Equal);
            x -= 1;
            y -= 1;
        }

        if x == prev_x {
            ops_rev.push(EditOp::Insert);
            y -= 1;
        } else {
            ops_rev.push(EditOp::Delete);
            x -= 1;
        }
    }

    while x > 0 && y > 0 {
        ops_rev.push(EditOp::Equal);
        x -= 1;
        y -= 1;
    }

    ops_rev.reverse();
    ops_rev
}

pub fn compute_myers_diff(
    left_lines: &[String],
    right_lines: &[String],
    ignore_whitespace: bool,
) -> (Vec<DiffLine>, FileDiffStats) {
    let left_keys: Vec<String> = if ignore_whitespace {
        left_lines.iter().map(|s| normalize_ws(s)).collect()
    } else {
        left_lines.to_vec()
    };
    let right_keys: Vec<String> = if ignore_whitespace {
        right_lines.iter().map(|s| normalize_ws(s)).collect()
    } else {
        right_lines.to_vec()
    };

    let mut prefix = 0usize;
    while prefix < left_keys.len()
        && prefix < right_keys.len()
        && left_keys[prefix] == right_keys[prefix]
    {
        prefix += 1;
    }

    let mut suffix = 0usize;
    while suffix < (left_keys.len() - prefix)
        && suffix < (right_keys.len() - prefix)
        && left_keys[left_keys.len() - 1 - suffix] == right_keys[right_keys.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let core_ops = myers_ops(
        &left_keys[prefix..left_keys.len() - suffix],
        &right_keys[prefix..right_keys.len() - suffix],
    );

    let mut lines = Vec::with_capacity(left_lines.len() + right_lines.len());
    let mut l_idx = 0usize;
    let mut r_idx = 0usize;

    for _ in 0..prefix {
        lines.push(DiffLine {
            kind: "equal".to_string(),
            left_line: Some(l_idx + 1),
            right_line: Some(r_idx + 1),
            text: left_lines[l_idx].clone(),
        });
        l_idx += 1;
        r_idx += 1;
    }

    let mut added = 0usize;
    let mut removed = 0usize;
    let mut unchanged = prefix + suffix;
    let mut hunk_count = 0usize;
    let mut in_hunk = false;

    for op in core_ops {
        match op {
            EditOp::Equal => {
                in_hunk = false;
                unchanged += 1;
                lines.push(DiffLine {
                    kind: "equal".to_string(),
                    left_line: Some(l_idx + 1),
                    right_line: Some(r_idx + 1),
                    text: left_lines[l_idx].clone(),
                });
                l_idx += 1;
                r_idx += 1;
            }
            EditOp::Delete => {
                if !in_hunk {
                    hunk_count += 1;
                    in_hunk = true;
                }
                removed += 1;
                lines.push(DiffLine {
                    kind: "removed".to_string(),
                    left_line: Some(l_idx + 1),
                    right_line: None,
                    text: left_lines[l_idx].clone(),
                });
                l_idx += 1;
            }
            EditOp::Insert => {
                if !in_hunk {
                    hunk_count += 1;
                    in_hunk = true;
                }
                added += 1;
                lines.push(DiffLine {
                    kind: "added".to_string(),
                    left_line: None,
                    right_line: Some(r_idx + 1),
                    text: right_lines[r_idx].clone(),
                });
                r_idx += 1;
            }
        }
    }

    for _ in 0..suffix {
        lines.push(DiffLine {
            kind: "equal".to_string(),
            left_line: Some(l_idx + 1),
            right_line: Some(r_idx + 1),
            text: left_lines[l_idx].clone(),
        });
        l_idx += 1;
        r_idx += 1;
    }

    (
        lines,
        FileDiffStats {
            added,
            removed,
            unchanged,
            hunk_count,
        },
    )
}

fn read_file_bytes_limited(path: Option<&str>, max_bytes: u64) -> Result<(Vec<u8>, u64, bool), String> {
    let Some(p) = path else {
        return Ok((Vec::new(), 0, false));
    };
    let meta = fs::metadata(p).map_err(|e| format!("Không thể đọc metadata {}: {}", p, e))?;
    let size = meta.len();
    if size > max_bytes {
        return Ok((Vec::new(), size, true));
    }
    let bytes = fs::read(p).map_err(|e| format!("Không thể đọc file {}: {}", p, e))?;
    Ok((bytes, size, false))
}

#[tauri::command]
pub async fn start_folder_diff(
    app: AppHandle,
    state: State<'_, FolderDiffManager>,
    left_dir: String,
    right_dir: String,
    options: FolderDiffOptions,
) -> Result<FolderDiffReport, String> {
    let cancel = state.reset_and_get_flag();
    tokio::task::spawn_blocking(move || {
        compare_directories(
            Path::new(&left_dir),
            Path::new(&right_dir),
            &options,
            &cancel,
            |progress| {
                let _ = app.emit("folder-diff-progress", progress);
            },
        )
    })
    .await
    .map_err(|e| format!("Lỗi tác vụ so sánh thư mục: {}", e))?
}

#[tauri::command]
pub fn cancel_folder_diff(state: State<'_, FolderDiffManager>) {
    state.cancel();
}

#[tauri::command]
pub async fn compute_file_diff(
    left_path: Option<String>,
    right_path: Option<String>,
    ignore_whitespace: bool,
    max_bytes: Option<u64>,
) -> Result<FileDiffResult, String> {
    let limit = max_bytes.unwrap_or(2 * 1024 * 1024);
    tokio::task::spawn_blocking(move || {
        let (left_bytes, left_size, left_too_large) =
            read_file_bytes_limited(left_path.as_deref(), limit)?;
        let (right_bytes, right_size, right_too_large) =
            read_file_bytes_limited(right_path.as_deref(), limit)?;

        if left_too_large || right_too_large {
            return Ok(FileDiffResult {
                status: "too_large".to_string(),
                message: Some(format!(
                    "Tệp vượt quá giới hạn xem trực tiếp ({:.2} MB).",
                    (limit as f64) / (1024.0 * 1024.0)
                )),
                left_size,
                right_size,
                stats: FileDiffStats {
                    added: 0,
                    removed: 0,
                    unchanged: 0,
                    hunk_count: 0,
                },
                lines: Vec::new(),
            });
        }

        if (!left_bytes.is_empty() && is_binary_bytes(&left_bytes))
            || (!right_bytes.is_empty() && is_binary_bytes(&right_bytes))
        {
            return Ok(FileDiffResult {
                status: "binary".to_string(),
                message: Some(
                    "Tệp nhị phân / Office (.xlsm, .xlsx, .docx, .pdf...) không thể diff theo dòng text."
                        .to_string(),
                ),
                left_size,
                right_size,
                stats: FileDiffStats {
                    added: 0,
                    removed: 0,
                    unchanged: 0,
                    hunk_count: 0,
                },
                lines: Vec::new(),
            });
        }

        if left_path.is_some() && right_path.is_some() && left_bytes == right_bytes {
            return Ok(FileDiffResult {
                status: "identical".to_string(),
                message: Some("Nội dung 2 tệp giống hệt nhau.".to_string()),
                left_size,
                right_size,
                stats: FileDiffStats {
                    added: 0,
                    removed: 0,
                    unchanged: 0,
                    hunk_count: 0,
                },
                lines: Vec::new(),
            });
        }

        let left_text = String::from_utf8_lossy(&left_bytes);
        let right_text = String::from_utf8_lossy(&right_bytes);
        let left_lines = split_lines_keep_content(&left_text);
        let right_lines = split_lines_keep_content(&right_text);

        let (lines, stats) = compute_myers_diff(&left_lines, &right_lines, ignore_whitespace);
        let status = if stats.added == 0 && stats.removed == 0 {
            "identical".to_string()
        } else {
            "ok".to_string()
        };

        Ok(FileDiffResult {
            status,
            message: None,
            left_size,
            right_size,
            stats,
            lines,
        })
    })
    .await
    .map_err(|e| format!("Lỗi tính diff nội dung: {}", e))?
}

#[tauri::command]
pub async fn sync_diff_files(items: Vec<SyncDiffItem>) -> Result<SyncDiffResult, String> {
    tokio::task::spawn_blocking(move || {
        let mut succeeded = Vec::new();
        let mut failed = Vec::new();

        for item in items {
            let dst = Path::new(&item.dst_path);
            if let Some(parent) = dst.parent() {
                if let Err(e) = fs::create_dir_all(parent) {
                    failed.push((item.rel_path, format!("Tạo thư mục thất bại: {}", e)));
                    continue;
                }
            }
            match fs::copy(&item.src_path, dst) {
                Ok(_) => succeeded.push(item.rel_path),
                Err(e) => failed.push((item.rel_path, format!("Copy thất bại: {}", e))),
            }
        }

        Ok(SyncDiffResult { succeeded, failed })
    })
    .await
    .map_err(|e| format!("Lỗi đồng bộ file: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(label: &str) -> std::path::PathBuf {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("xexplorer_diff_test_{}_{}", label, ts));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_compare_directories_all_statuses_and_ignore() {
        let root = make_temp_dir("cmp");
        let left = root.join("left");
        let right = root.join("right");
        fs::create_dir_all(left.join("sub")).unwrap();
        fs::create_dir_all(right.join("sub")).unwrap();
        fs::create_dir_all(left.join("node_modules")).unwrap();

        fs::write(left.join("same.txt"), "hello world").unwrap();
        fs::write(right.join("same.txt"), "hello world").unwrap();

        fs::write(left.join("sub/mod.txt"), "line 1\nline 2").unwrap();
        fs::write(right.join("sub/mod.txt"), "line 1\nline 2 changed").unwrap();

        fs::write(left.join("only_left.txt"), "L").unwrap();
        fs::write(right.join("only_right.txt"), "R").unwrap();
        fs::write(left.join("node_modules/ignored.js"), "skip").unwrap();

        let opts = FolderDiffOptions {
            recursive: true,
            include_hidden: true,
            compare_mode: "content".to_string(),
            ignore_patterns: vec!["node_modules".to_string()],
        };
        let cancel = AtomicBool::new(false);
        let report = compare_directories(&left, &right, &opts, &cancel, |_| {}).unwrap();

        assert_eq!(report.summary.total, 4);
        assert_eq!(report.summary.modified, 1);
        assert_eq!(report.summary.left_only, 1);
        assert_eq!(report.summary.right_only, 1);
        assert_eq!(report.summary.identical, 1);
        assert!(!report.entries.iter().any(|e| e.rel_path.contains("node_modules")));
        assert_eq!(report.entries[0].status, "modified");

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn test_myers_diff_add_remove_modify_and_whitespace() {
        let a = vec![
            "alpha".to_string(),
            "beta".to_string(),
            "gamma".to_string(),
        ];
        let b = vec![
            "alpha".to_string(),
            "beta   updated".to_string(),
            "gamma".to_string(),
            "delta".to_string(),
        ];
        let (lines, stats) = compute_myers_diff(&a, &b, false);
        assert_eq!(stats.removed, 1);
        assert_eq!(stats.added, 2);
        assert_eq!(stats.unchanged, 2);
        assert_eq!(stats.hunk_count, 2);
        assert_eq!(lines.iter().filter(|l| l.kind == "added").count(), 2);

        let a_ws = vec!["hello   world".to_string()];
        let b_ws = vec!["hello world".to_string()];
        let (_, stats_ws) = compute_myers_diff(&a_ws, &b_ws, true);
        assert_eq!(stats_ws.added, 0);
        assert_eq!(stats_ws.removed, 0);
    }

    #[tokio::test]
    async fn test_sync_diff_files_creates_parent_and_copies() {
        let root = make_temp_dir("sync");
        let src = root.join("src.txt");
        let dst = root.join("nested").join("dir").join("dst.txt");
        fs::write(&src, "synced content").unwrap();

        let res = sync_diff_files(vec![SyncDiffItem {
            rel_path: "nested/dir/dst.txt".to_string(),
            src_path: src.to_string_lossy().to_string(),
            dst_path: dst.to_string_lossy().to_string(),
        }])
        .await
        .unwrap();

        assert_eq!(res.succeeded, vec!["nested/dir/dst.txt"]);
        assert!(res.failed.is_empty());
        assert_eq!(fs::read_to_string(&dst).unwrap(), "synced content");

        fs::remove_dir_all(&root).unwrap();
    }
}
