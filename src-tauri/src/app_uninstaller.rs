use crate::models::{
    DeepCleanSummary, InstalledAppEntry, LeftoverItem, UninstallProgressEvent,
};
use chrono::Local;
use serde::Deserialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use walkdir::WalkDir;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub struct AppUninstallerState {
    pub cancel_flag: Arc<AtomicBool>,
}

impl AppUninstallerState {
    pub fn new() -> Self {
        Self {
            cancel_flag: Arc::new(AtomicBool::new(false)),
        }
    }
}

fn emit_progress(
    app: &AppHandle,
    phase: &str,
    current: usize,
    total: usize,
    current_item: &str,
    message: &str,
    level: &str,
    done: bool,
) {
    let _ = app.emit(
        "uninstall-progress",
        UninstallProgressEvent {
            phase: phase.to_string(),
            current,
            total,
            current_item: current_item.to_string(),
            message: message.to_string(),
            level: level.to_string(),
            done,
        },
    );
}

fn new_hidden_cmd(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

// ── Safety Guards ──────────────────────────────────────────────────

fn normalize_win_path_lower(raw: &str) -> String {
    let mut s = raw.trim().replace('/', "\\").to_ascii_lowercase();
    while s.contains("\\\\") {
        s = s.replace("\\\\", "\\");
    }
    if s.len() > 3 && s.ends_with('\\') {
        s.pop();
    }
    s
}

pub fn is_protected_fs_path(raw: &str) -> bool {
    let norm = normalize_win_path_lower(raw);
    if norm.is_empty() || norm.len() <= 3 {
        return true;
    }
    // Drive root like "c:" or "c:\"
    if norm.len() == 2 && norm.ends_with(':') {
        return true;
    }

    let exact_blocked = [
        "c:\\windows",
        "c:\\windows\\system32",
        "c:\\windows\\syswow64",
        "c:\\program files",
        "c:\\program files (x86)",
        "c:\\program files\\common files",
        "c:\\program files (x86)\\common files",
        "c:\\program files\\windowsapps",
        "c:\\programdata",
        "c:\\programdata\\microsoft",
        "c:\\users",
    ];
    if exact_blocked.iter().any(|b| norm == *b) {
        return true;
    }

    // Never allow anything inside C:\Windows or WindowsApps
    if norm.starts_with("c:\\windows\\") || norm.starts_with("c:\\program files\\windowsapps\\") {
        return true;
    }

    // Block user profile roots (C:\Users\<name>) and top-level AppData / Packages roots
    let parts: Vec<&str> = norm.split('\\').filter(|p| !p.is_empty()).collect();
    if parts.len() == 3 && parts[0].ends_with(':') && parts[1] == "users" {
        return true;
    }
    if parts.len() == 4
        && parts[0].ends_with(':')
        && parts[1] == "users"
        && parts[3] == "appdata"
    {
        return true;
    }
    if parts.len() == 5
        && parts[0].ends_with(':')
        && parts[1] == "users"
        && parts[3] == "appdata"
        && matches!(parts[4], "roaming" | "local" | "locallow")
    {
        return true;
    }
    if parts.len() == 6
        && parts[0].ends_with(':')
        && parts[1] == "users"
        && parts[3] == "appdata"
        && parts[4] == "local"
        && parts[5] == "packages"
    {
        return true;
    }

    // Generic shared vendor / OS folders at leaf
    if let Some(leaf) = parts.last() {
        if matches!(
            *leaf,
            "microsoft"
                | "windows"
                | "common files"
                | "windows defender"
                | "windowspowershell"
                | "packages"
                | "desktop"
                | "programs"
                | "start menu"
        ) {
            return true;
        }
    }

    false
}

pub fn is_protected_registry_path(raw: &str) -> bool {
    let key_only = raw.split("::").next().unwrap_or(raw).trim();
    let has_value = raw.contains("::");
    let norm = key_only
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase();

    if norm.is_empty() {
        return true;
    }

    let blocked_exact = [
        "hklm",
        "hkcu",
        "hkcr",
        "hku",
        "hkcc",
        "hkey_local_machine",
        "hkey_current_user",
        "hkey_classes_root",
        "hklm\\system",
        "hklm\\sam",
        "hklm\\security",
        "hklm\\hardware",
        "hklm\\software",
        "hklm\\software\\wow6432node",
        "hkcu\\software",
        "hklm\\software\\microsoft",
        "hklm\\software\\microsoft\\windows",
        "hklm\\software\\microsoft\\windows nt",
        "hklm\\software\\microsoft\\windows\\currentversion",
        "hklm\\software\\microsoft\\windows\\currentversion\\uninstall",
        "hklm\\software\\wow6432node\\microsoft\\windows\\currentversion\\uninstall",
        "hkcu\\software\\microsoft",
        "hkcu\\software\\microsoft\\windows",
        "hkcu\\software\\microsoft\\windows\\currentversion",
        "hkcu\\software\\microsoft\\windows\\currentversion\\uninstall",
    ];
    if blocked_exact.iter().any(|b| norm == *b) {
        return true;
    }

    if norm.starts_with("hklm\\system\\")
        || norm.starts_with("hklm\\sam\\")
        || norm.starts_with("hklm\\security\\")
        || norm.starts_with("hklm\\hardware\\")
    {
        return true;
    }

    // Never allow deleting the Run key itself (only a specific value under Run)
    if norm.ends_with("\\currentversion\\run")
        || norm.ends_with("\\currentversion\\runonce")
    {
        return !has_value;
    }

    false
}

// ── Token Extraction & Matching ────────────────────────────────────

const STOP_WORDS: &[&str] = &[
    "microsoft",
    "windows",
    "update",
    "runtime",
    "driver",
    "setup",
    "installer",
    "app",
    "application",
    "tool",
    "tools",
    "utility",
    "software",
    "system",
    "common",
    "google",
    "adobe",
    "intel",
    "amd",
    "nvidia",
    "realtek",
    "corporation",
    "corp",
    "inc",
    "llc",
    "ltd",
    "gmbh",
    "co",
    "for",
    "the",
    "and",
    "pro",
    "plus",
    "edition",
    "desktop",
    "client",
    "viewer",
    "manager",
    "helper",
    "service",
    "services",
];

fn strip_version_and_arch(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    let mut in_parens = false;
    for ch in raw.chars() {
        if ch == '(' {
            in_parens = true;
            continue;
        }
        if ch == ')' {
            in_parens = false;
            continue;
        }
        if !in_parens {
            cleaned.push(ch);
        }
    }

    let words: Vec<&str> = cleaned
        .split_whitespace()
        .filter(|w| {
            let lw = w.to_ascii_lowercase();
            let stripped = lw.trim_start_matches('v');
            let is_ver = !stripped.is_empty()
                && stripped.chars().all(|c| c.is_ascii_digit() || c == '.');
            !is_ver && !matches!(lw.as_str(), "x64" | "x86" | "arm64" | "64-bit" | "32-bit")
        })
        .collect();

    words.join(" ").trim().to_string()
}

pub fn extract_app_tokens(name: &str, publisher: &str) -> (String, Vec<String>, Option<String>) {
    let base_name = strip_version_and_arch(name);
    let norm_name = base_name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == ' ' { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();

    let mut secondary = Vec::new();
    for token in norm_name.split_whitespace() {
        if token.len() >= 5 && !STOP_WORDS.contains(&token) && !secondary.contains(&token.to_string()) {
            secondary.push(token.to_string());
        }
    }

    let pub_clean = strip_version_and_arch(publisher)
        .chars()
        .map(|c| if c.is_alphanumeric() || c == ' ' { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .filter(|w| !STOP_WORDS.contains(&w.to_ascii_lowercase().as_str()))
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();

    let norm_pub = if pub_clean.len() >= 4 {
        Some(pub_clean)
    } else {
        None
    };

    (norm_name, secondary, norm_pub)
}

fn compact_alnum(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase()
}

fn match_candidate_name(
    folder_or_key_name: &str,
    norm_name: &str,
    secondary_tokens: &[String],
    norm_pub: &Option<String>,
) -> Option<(&'static str, &'static str)> {
    let cand_compact = compact_alnum(folder_or_key_name);
    let name_compact = compact_alnum(norm_name);

    if cand_compact.is_empty() || name_compact.len() < 4 {
        return None;
    }

    if cand_compact == name_compact
        || (name_compact.len() >= 6 && cand_compact.contains(&name_compact))
    {
        return Some(("high", "Khớp chính xác tên ứng dụng"));
    }

    for tok in secondary_tokens {
        if tok.len() >= 5 && cand_compact.contains(tok) {
            return Some(("medium", "Khớp từ khóa tên ứng dụng"));
        }
    }

    if let Some(pub_str) = norm_pub {
        let pub_compact = compact_alnum(pub_str);
        if pub_compact.len() >= 5 && cand_compact == pub_compact {
            return Some(("medium", "Khớp tên nhà phát hành"));
        }
    }

    None
}

// ── Uninstall Command Parsing ──────────────────────────────────────

pub fn normalize_msi_uninstall_command(cmd: &str) -> String {
    let trimmed = cmd.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("msiexec") {
        // Replace /I{...} or /i{...} with /X{...}
        if let Some(idx) = lower.find("/i{") {
            let mut out = String::with_capacity(trimmed.len());
            out.push_str(&trimmed[..idx]);
            out.push_str("/X{");
            out.push_str(&trimmed[idx + 3..]);
            return out;
        }
        if let Some(idx) = lower.find("/i ") {
            let mut out = String::with_capacity(trimmed.len());
            out.push_str(&trimmed[..idx]);
            out.push_str("/X ");
            out.push_str(&trimmed[idx + 3..]);
            return out;
        }
    }
    trimmed.to_string()
}

fn format_install_date(raw: &str) -> String {
    let t = raw.trim();
    if t.len() == 8 && t.chars().all(|c| c.is_ascii_digit()) {
        return format!("{}-{}-{}", &t[0..4], &t[4..6], &t[6..8]);
    }
    t.to_string()
}

// ── List Installed Apps ────────────────────────────────────────────

#[derive(Debug, Deserialize)]
struct PsAppRow {
    id: String,
    name: String,
    #[serde(default)]
    publisher: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    install_date: String,
    #[serde(default)]
    estimated_size_kb: u64,
    #[serde(default)]
    install_location: String,
    #[serde(default)]
    uninstall_string: String,
    #[serde(default)]
    quiet_uninstall_string: String,
    #[serde(default)]
    registry_key: String,
    source: String,
    #[serde(default)]
    package_full_name: String,
    #[serde(default)]
    package_family_name: String,
    #[serde(default)]
    non_removable: bool,
}

#[tauri::command]
pub async fn list_installed_apps(app: AppHandle) -> Result<Vec<InstalledAppEntry>, String> {
    emit_progress(
        &app,
        "list",
        0,
        1,
        "",
        "Đang quét danh sách ứng dụng Desktop & Microsoft Store...",
        "info",
        false,
    );

    let res = tokio::task::spawn_blocking(|| {
        let ps_script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$items = New-Object System.Collections.Generic.List[object]
$seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

$regRoots = @(
  @{ Path = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'; Prefix = 'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall' },
  @{ Path = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'; Prefix = 'HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' },
  @{ Path = 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'; Prefix = 'HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall' }
)

foreach ($root in $regRoots) {
  Get-ItemProperty -Path $root.Path | ForEach-Object {
    $dn = [string]$_.DisplayName
    if ([string]::IsNullOrWhiteSpace($dn)) { return }
    if ($_.SystemComponent -eq 1) { return }
    if (-not [string]::IsNullOrWhiteSpace($_.ParentKeyName)) { return }
    $keyName = $_.PSChildName
    $fullReg = "$($root.Prefix)\$keyName"
    if (-not $seen.Add($fullReg)) { return }
    $uninst = [string]$_.UninstallString
    $quiet = [string]$_.QuietUninstallString
    if ([string]::IsNullOrWhiteSpace($uninst) -and [string]::IsNullOrWhiteSpace($quiet)) { return }
    $sizeKb = 0
    if ($_.EstimatedSize -ne $null) { $sizeKb = [uint64]$_.EstimatedSize }
    $items.Add([PSCustomObject]@{
      id = "win32::$fullReg"
      name = $dn.Trim()
      publisher = ([string]$_.Publisher).Trim()
      version = ([string]$_.DisplayVersion).Trim()
      install_date = ([string]$_.InstallDate).Trim()
      estimated_size_kb = $sizeKb
      install_location = ([string]$_.InstallLocation).Trim()
      uninstall_string = $uninst.Trim()
      quiet_uninstall_string = $quiet.Trim()
      registry_key = $fullReg
      source = 'win32'
      package_full_name = ''
      package_family_name = ''
      non_removable = $false
    })
  }
}

Get-AppxPackage | ForEach-Object {
  if ($_.IsFramework) { return }
  $fullName = [string]$_.PackageFullName
  if ([string]::IsNullOrWhiteSpace($fullName)) { return }
  $isSys = ($_.SignatureKind -eq 'System') -or ($_.NonRemovable -eq $true)
  $src = if ($isSys) { 'system_uwp' } else { 'uwp' }
  $disp = [string]$_.Name
  if ($disp.StartsWith('Microsoft.')) { $disp = $disp.Substring(10) }
  $items.Add([PSCustomObject]@{
    id = "uwp::$fullName"
    name = $disp
    publisher = ([string]$_.PublisherDisplayName).Trim()
    version = ([string]$_.Version).Trim()
    install_date = ''
    estimated_size_kb = 0
    install_location = ([string]$_.InstallLocation).Trim()
    uninstall_string = ''
    quiet_uninstall_string = ''
    registry_key = ''
    source = $src
    package_full_name = $fullName
    package_family_name = ([string]$_.PackageFamilyName).Trim()
    non_removable = [bool]$_.NonRemovable
  })
}

$items | ConvertTo-Json -Depth 3 -Compress
"#;

        let output = new_hidden_cmd("powershell")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_script])
            .output()
            .map_err(|e| format!("Failed to run PowerShell: {e}"))?;

        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("PowerShell error: {err}"));
        }

        let raw_json = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if raw_json.is_empty() {
            return Ok(Vec::new());
        }

        let rows: Vec<PsAppRow> = if raw_json.starts_with('[') {
            serde_json::from_str(&raw_json).map_err(|e| format!("JSON parse error: {e}"))?
        } else {
            let one: PsAppRow =
                serde_json::from_str(&raw_json).map_err(|e| format!("JSON parse error: {e}"))?;
            vec![one]
        };

        let mut entries: Vec<InstalledAppEntry> = rows
            .into_iter()
            .map(|r| {
                let can_uninstall = !r.non_removable
                    && (!r.uninstall_string.is_empty()
                        || !r.quiet_uninstall_string.is_empty()
                        || !r.package_full_name.is_empty());
                InstalledAppEntry {
                    id: r.id,
                    name: r.name,
                    publisher: r.publisher,
                    version: r.version,
                    install_date: format_install_date(&r.install_date),
                    estimated_size_kb: r.estimated_size_kb,
                    install_location: r.install_location,
                    uninstall_string: r.uninstall_string,
                    quiet_uninstall_string: r.quiet_uninstall_string,
                    registry_key: r.registry_key,
                    source: r.source,
                    package_full_name: r.package_full_name,
                    package_family_name: r.package_family_name,
                    non_removable: r.non_removable,
                    can_uninstall,
                }
            })
            .collect();

        entries.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));
        Ok(entries)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?;

    match &res {
        Ok(list) => emit_progress(
            &app,
            "list",
            1,
            1,
            "",
            &format!("Đã tải {} ứng dụng.", list.len()),
            "success",
            true,
        ),
        Err(e) => emit_progress(&app, "list", 1, 1, "", e, "error", true),
    }

    res
}

// ── Run Native Uninstaller ─────────────────────────────────────────

#[tauri::command]
pub async fn run_app_uninstall(
    app: AppHandle,
    entry: InstalledAppEntry,
) -> Result<String, String> {
    if entry.non_removable {
        return Err(format!(
            "'{}' là gói hệ thống Windows được bảo vệ (NonRemovable), không thể gỡ.",
            entry.name
        ));
    }

    let app_name = entry.name.clone();
    emit_progress(
        &app,
        "uninstall",
        0,
        1,
        &app_name,
        &format!("Đang chạy trình gỡ cài đặt gốc cho '{app_name}'..."),
        "info",
        false,
    );

    let res = tokio::task::spawn_blocking(move || {
        if entry.source == "uwp" || entry.source == "system_uwp" {
            let pkg = entry.package_full_name.trim();
            if pkg.is_empty() {
                return Err("Thiếu PackageFullName cho ứng dụng Store.".to_string());
            }
            let escaped = pkg.replace('\'', "''");
            let script = format!("Remove-AppxPackage -Package '{escaped}' -ErrorAction Stop");
            let out = new_hidden_cmd("powershell")
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
                .output()
                .map_err(|e| format!("Không chạy được Remove-AppxPackage: {e}"))?;
            if !out.status.success() {
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                return Err(if stderr.is_empty() {
                    "Gỡ ứng dụng Store thất bại.".to_string()
                } else {
                    stderr
                });
            }
            return Ok(format!("Đã gỡ gói Store '{}' thành công.", entry.name));
        }

        let raw_cmd = if !entry.uninstall_string.trim().is_empty() {
            entry.uninstall_string.trim()
        } else {
            entry.quiet_uninstall_string.trim()
        };
        if raw_cmd.is_empty() {
            return Err("Ứng dụng không có lệnh UninstallString.".to_string());
        }

        let cmd_str = normalize_msi_uninstall_command(raw_cmd);
        let status = new_hidden_cmd("cmd")
            .args(["/C", &cmd_str])
            .status()
            .map_err(|e| format!("Không khởi chạy được trình gỡ cài đặt: {e}"))?;

        if status.success() {
            return Ok(format!("Trình gỡ cài đặt '{}' đã hoàn tất.", entry.name));
        }

        // Retry with UAC elevation via PowerShell Start-Process -Verb RunAs
        let escaped_cmd = cmd_str.replace('\'', "''");
        let ps = format!(
            "$p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/C', '{escaped_cmd}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode"
        );
        let elev_status = new_hidden_cmd("powershell")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &ps])
            .status()
            .map_err(|e| format!("Không chạy được quyền Admin: {e}"))?;

        if elev_status.success() {
            Ok(format!("Trình gỡ cài đặt '{}' đã hoàn tất (Admin).", entry.name))
        } else {
            Err(format!(
                "Trình gỡ cài đặt kết thúc với mã lỗi {:?}. Bạn có thể dùng 'Quét tàn dư (Force Clean)'.",
                elev_status.code()
            ))
        }
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?;

    match &res {
        Ok(msg) => emit_progress(&app, "uninstall", 1, 1, &app_name, msg, "success", true),
        Err(err) => emit_progress(&app, "uninstall", 1, 1, &app_name, err, "warn", true),
    }

    res
}

// ── Deep Leftover Scanner ──────────────────────────────────────────

fn compute_path_size_bounded(path: &Path, cancel: &AtomicBool) -> u64 {
    if path.is_file() {
        return fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    }
    let mut total = 0u64;
    let mut count = 0usize;
    for entry in WalkDir::new(path).max_depth(6).into_iter().flatten() {
        if cancel.load(Ordering::SeqCst) || count >= 4000 {
            break;
        }
        if entry.file_type().is_file() {
            total = total.saturating_add(entry.metadata().map(|m| m.len()).unwrap_or(0));
            count += 1;
        }
    }
    total
}

#[derive(Debug, Deserialize)]
struct PsRegHit {
    kind: String,
    path: String,
    confidence: String,
    reason: String,
}

#[tauri::command]
pub async fn scan_app_leftovers(
    app: AppHandle,
    state: State<'_, AppUninstallerState>,
    entry: InstalledAppEntry,
) -> Result<Vec<LeftoverItem>, String> {
    state.cancel_flag.store(false, Ordering::SeqCst);
    let cancel = state.cancel_flag.clone();

    tokio::task::spawn_blocking(move || {
        let mut results: Vec<LeftoverItem> = Vec::new();
        let mut seen_paths: HashSet<String> = HashSet::new();
        let (norm_name, secondary_tokens, norm_pub) =
            extract_app_tokens(&entry.name, &entry.publisher);

        let mut push_fs_item = |path_buf: PathBuf, kind: &str, confidence: &str, reason: &str| {
            if !path_buf.exists() {
                return;
            }
            let path_str = path_buf.to_string_lossy().to_string();
            if is_protected_fs_path(&path_str) {
                return;
            }
            let key = normalize_win_path_lower(&path_str);
            if !seen_paths.insert(key) {
                return;
            }
            let size_bytes = compute_path_size_bounded(&path_buf, &cancel);
            results.push(LeftoverItem {
                id: format!("fs::{}", results.len()),
                kind: kind.to_string(),
                path: path_str,
                size_bytes,
                confidence: confidence.to_string(),
                reason: reason.to_string(),
                is_selected: confidence == "high",
            });
        };

        // 1. Original InstallLocation
        emit_progress(
            &app,
            "scan",
            1,
            4,
            &entry.install_location,
            "Đang kiểm tra thư mục cài đặt gốc...",
            "info",
            false,
        );
        if !entry.install_location.trim().is_empty() {
            let loc = PathBuf::from(entry.install_location.trim());
            push_fs_item(loc, "folder", "high", "Thư mục cài đặt gốc");
        }

        // 2. AppData, LocalAppData, ProgramData, Program Files, Packages
        emit_progress(
            &app,
            "scan",
            2,
            4,
            "",
            "Đang quét thư mục tàn dư (AppData, ProgramData, Program Files)...",
            "info",
            false,
        );

        let mut scan_roots: Vec<(PathBuf, &'static str)> = Vec::new();
        if let Some(roaming) = dirs::config_dir() {
            scan_roots.push((roaming, "AppData\\Roaming"));
        }
        if let Some(local) = dirs::data_local_dir() {
            let packages = local.join("Packages");
            if packages.exists() && !entry.package_family_name.trim().is_empty() {
                let pkg_dir = packages.join(entry.package_family_name.trim());
                push_fs_item(pkg_dir, "folder", "high", "Dữ liệu UWP/Store Package");
            }
            scan_roots.push((local, "AppData\\Local"));
        }
        if let Ok(prog_data) = std::env::var("ProgramData") {
            scan_roots.push((PathBuf::from(prog_data), "ProgramData"));
        }
        if let Ok(pf) = std::env::var("ProgramFiles") {
            scan_roots.push((PathBuf::from(pf), "Program Files"));
        }
        if let Ok(pf86) = std::env::var("ProgramFiles(x86)") {
            scan_roots.push((PathBuf::from(pf86), "Program Files (x86)"));
        }

        for (root, label) in scan_roots {
            if cancel.load(Ordering::SeqCst) {
                break;
            }
            let Ok(rd) = fs::read_dir(&root) else {
                continue;
            };
            for dir_entry in rd.flatten() {
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                let p = dir_entry.path();
                if !p.is_dir() {
                    continue;
                }
                let fname = dir_entry.file_name().to_string_lossy().to_string();
                if let Some((conf, reason)) =
                    match_candidate_name(&fname, &norm_name, &secondary_tokens, &norm_pub)
                {
                    push_fs_item(p, "folder", conf, &format!("{reason} ({label})"));
                } else if let Some(ref pub_str) = norm_pub {
                    // Check 1 level deeper inside vendor folder
                    if compact_alnum(&fname) == compact_alnum(pub_str) {
                        if let Ok(sub_rd) = fs::read_dir(&p) {
                            for sub in sub_rd.flatten() {
                                let sub_p = sub.path();
                                let sub_name = sub.file_name().to_string_lossy().to_string();
                                if let Some((conf, reason)) = match_candidate_name(
                                    &sub_name,
                                    &norm_name,
                                    &secondary_tokens,
                                    &None,
                                ) {
                                    push_fs_item(
                                        sub_p,
                                        "folder",
                                        conf,
                                        &format!("{reason} ({label}\\{fname})"),
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }

        // 3. Shortcuts in Desktop & Start Menu
        emit_progress(
            &app,
            "scan",
            3,
            4,
            "",
            "Đang quét lối tắt Desktop & Start Menu...",
            "info",
            false,
        );
        let mut shortcut_roots = Vec::new();
        if let Some(desk) = dirs::desktop_dir() {
            shortcut_roots.push(desk);
        }
        if let Some(roaming) = dirs::config_dir() {
            shortcut_roots.push(roaming.join("Microsoft\\Windows\\Start Menu\\Programs"));
        }
        if let Ok(prog_data) = std::env::var("ProgramData") {
            shortcut_roots.push(
                PathBuf::from(prog_data).join("Microsoft\\Windows\\Start Menu\\Programs"),
            );
        }
        for sroot in shortcut_roots {
            if cancel.load(Ordering::SeqCst) || !sroot.exists() {
                continue;
            }
            for w in WalkDir::new(&sroot).max_depth(2).into_iter().flatten() {
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                let p = w.path();
                if p == sroot {
                    continue;
                }
                let fname = w.file_name().to_string_lossy().to_string();
                let stem = fname.strip_suffix(".lnk").unwrap_or(&fname);
                if let Some((conf, reason)) =
                    match_candidate_name(stem, &norm_name, &secondary_tokens, &None)
                {
                    let kind = if p.is_dir() { "folder" } else { "file" };
                    push_fs_item(
                        p.to_path_buf(),
                        kind,
                        conf,
                        &format!("{reason} (Shortcut)"),
                    );
                }
            }
        }

        // 4. Registry Leftovers
        if !cancel.load(Ordering::SeqCst) {
            emit_progress(
                &app,
                "scan",
                4,
                4,
                "",
                "Đang quét khóa Registry tàn dư...",
                "info",
                false,
            );

            let reg_key_esc = entry.registry_key.replace('\'', "''");
            let name_esc = norm_name.replace('\'', "''");
            let tokens_joined = secondary_tokens.join("|").replace('\'', "''");
            let ps_reg = format!(
                r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$hits = New-Object System.Collections.Generic.List[object]
$exactReg = '{reg_key_esc}'
$appNorm = '{name_esc}' -replace '[^a-z0-9]', ''
$tokens = @('{tokens_joined}' -split '\|' | Where-Object {{ $_.Length -ge 5 }})

if (-not [string]::IsNullOrWhiteSpace($exactReg)) {{
  $psExact = $exactReg -replace '^HKLM\\', 'HKLM:\' -replace '^HKCU\\', 'HKCU:\'
  if (Test-Path -LiteralPath $psExact) {{
    $hits.Add([PSCustomObject]@{{ kind='registry_key'; path=$exactReg; confidence='high'; reason='Khóa Uninstall còn sót' }})
  }}
}}

$swRoots = @(
  @{{ Ps='HKCU:\Software'; Prefix='HKCU\Software' }},
  @{{ Ps='HKLM:\SOFTWARE'; Prefix='HKLM\SOFTWARE' }},
  @{{ Ps='HKLM:\SOFTWARE\WOW6432Node'; Prefix='HKLM\SOFTWARE\WOW6432Node' }}
)
foreach ($r in $swRoots) {{
  Get-ChildItem -LiteralPath $r.Ps | ForEach-Object {{
    $kn = $_.PSChildName
    $comp = ($kn.ToLowerInvariant()) -replace '[^a-z0-9]', ''
    if ($appNorm.Length -ge 4 -and ($comp -eq $appNorm -or ($appNorm.Length -ge 6 -and $comp.Contains($appNorm)))) {{
      $hits.Add([PSCustomObject]@{{ kind='registry_key'; path="$($r.Prefix)\$kn"; confidence='high'; reason='Khóa Registry khớp tên ứng dụng' }})
    }} else {{
      foreach ($t in $tokens) {{
        if ($comp.Contains($t)) {{
          $hits.Add([PSCustomObject]@{{ kind='registry_key'; path="$($r.Prefix)\$kn"; confidence='medium'; reason='Khóa Registry khớp từ khóa' }})
          break
        }}
      }}
    }}
  }}
}}

$runRoots = @(
  @{{ Ps='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; Prefix='HKCU\Software\Microsoft\Windows\CurrentVersion\Run' }},
  @{{ Ps='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run'; Prefix='HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run' }}
)
foreach ($rr in $runRoots) {{
  if (Test-Path -LiteralPath $rr.Ps) {{
    $props = Get-ItemProperty -LiteralPath $rr.Ps
    $props.PSObject.Properties | Where-Object {{ $_.Name -notlike 'PS*' }} | ForEach-Object {{
      $vn = [string]$_.Name
      $vv = [string]$_.Value
      $comp = ($vn + $vv).ToLowerInvariant() -replace '[^a-z0-9]', ''
      if ($appNorm.Length -ge 4 -and $comp.Contains($appNorm)) {{
        $hits.Add([PSCustomObject]@{{ kind='registry_value'; path="$($rr.Prefix)::$vn"; confidence='high'; reason='Mục khởi động cùng Windows (Run)' }})
      }}
    }}
  }}
}}

$hits | ConvertTo-Json -Depth 3 -Compress
"#
            );

            if let Ok(out) = new_hidden_cmd("powershell")
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &ps_reg])
                .output()
            {
                if out.status.success() {
                    let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if !raw.is_empty() {
                        let reg_hits: Vec<PsRegHit> = if raw.starts_with('[') {
                            serde_json::from_str(&raw).unwrap_or_default()
                        } else {
                            serde_json::from_str::<PsRegHit>(&raw)
                                .map(|h| vec![h])
                                .unwrap_or_default()
                        };
                        for h in reg_hits {
                            if is_protected_registry_path(&h.path) {
                                continue;
                            }
                            let key = h.path.to_ascii_lowercase();
                            if !seen_paths.insert(key) {
                                continue;
                            }
                            let is_high = h.confidence == "high";
                            results.push(LeftoverItem {
                                id: format!("reg::{}", results.len()),
                                kind: h.kind,
                                path: h.path,
                                size_bytes: 0,
                                confidence: h.confidence,
                                reason: h.reason,
                                is_selected: is_high,
                            });
                        }
                    }
                }
            }
        }

        // Sort: high confidence first, then folders/files, then registry
        results.sort_by(|a, b| {
            let ca = if a.confidence == "high" { 0 } else { 1 };
            let cb = if b.confidence == "high" { 0 } else { 1 };
            ca.cmp(&cb)
                .then_with(|| b.size_bytes.cmp(&a.size_bytes))
                .then_with(|| a.path.cmp(&b.path))
        });

        emit_progress(
            &app,
            "scan",
            4,
            4,
            "",
            &format!("Hoàn tất quét! Tìm thấy {} mục tàn dư.", results.len()),
            "success",
            true,
        );

        Ok(results)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

// ── Clean Leftovers (with .reg Backup + Recycle Bin + Single UAC) ──

#[tauri::command]
pub async fn clean_app_leftovers(
    app: AppHandle,
    state: State<'_, AppUninstallerState>,
    app_name: String,
    items: Vec<LeftoverItem>,
    permanent_delete: bool,
) -> Result<DeepCleanSummary, String> {
    state.cancel_flag.store(false, Ordering::SeqCst);
    let cancel = state.cancel_flag.clone();

    tokio::task::spawn_blocking(move || {
        let selected: Vec<LeftoverItem> = items
            .into_iter()
            .filter(|i| i.is_selected)
            .collect();
        let total = selected.len();
        let mut removed_files = 0usize;
        let mut removed_registry = 0usize;
        let mut failed = 0usize;
        let mut errors: Vec<String> = Vec::new();
        let mut reg_backup_path: Option<String> = None;

        let has_reg = selected
            .iter()
            .any(|i| i.kind == "registry_key" || i.kind == "registry_value");

        // Step 1: Backup Registry keys to Documents\XExplorer_Uninstall_Backup
        if has_reg {
            let safe_app: String = app_name
                .chars()
                .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                .collect();
            let stamp = Local::now().format("%Y%m%d_%H%M%S").to_string();
            let backup_dir = dirs::document_dir()
                .unwrap_or_else(|| PathBuf::from("C:\\Temp"))
                .join("XExplorer_Uninstall_Backup")
                .join(format!("{stamp}_{safe_app}"));

            if fs::create_dir_all(&backup_dir).is_ok() {
                reg_backup_path = Some(backup_dir.to_string_lossy().to_string());
                emit_progress(
                    &app,
                    "clean",
                    0,
                    total,
                    "",
                    &format!("Đang sao lưu Registry vào {}...", backup_dir.display()),
                    "info",
                    false,
                );

                let mut exported_keys = HashSet::new();
                for (idx, item) in selected.iter().enumerate() {
                    if item.kind != "registry_key" && item.kind != "registry_value" {
                        continue;
                    }
                    let key_only = item.path.split("::").next().unwrap_or(&item.path).trim();
                    if is_protected_registry_path(key_only)
                        || !exported_keys.insert(key_only.to_ascii_lowercase())
                    {
                        continue;
                    }
                    let reg_file = backup_dir.join(format!("backup_{idx}.reg"));
                    let _ = new_hidden_cmd("reg")
                        .args(["export", key_only, &reg_file.to_string_lossy(), "/y"])
                        .output();
                }
            }
        }

        // Step 2: Delete FS & Registry items
        let mut elevated_reg_commands: Vec<String> = Vec::new();

        for (idx, item) in selected.iter().enumerate() {
            if cancel.load(Ordering::SeqCst) {
                break;
            }
            let current = idx + 1;

            if item.kind == "folder" || item.kind == "file" {
                if is_protected_fs_path(&item.path) {
                    failed += 1;
                    errors.push(format!("Bị chặn bảo vệ: {}", item.path));
                    continue;
                }
                emit_progress(
                    &app,
                    "clean",
                    current,
                    total,
                    &item.path,
                    &format!("Đang xóa {}...", item.path),
                    "info",
                    false,
                );
                let p = Path::new(&item.path);
                if !p.exists() {
                    removed_files += 1;
                    continue;
                }
                let del_res = if permanent_delete {
                    if p.is_dir() {
                        fs::remove_dir_all(p).map_err(|e| e.to_string())
                    } else {
                        fs::remove_file(p).map_err(|e| e.to_string())
                    }
                } else {
                    trash::delete(p).map_err(|e| e.to_string())
                };
                match del_res {
                    Ok(_) => {
                        removed_files += 1;
                        emit_progress(
                            &app,
                            "clean",
                            current,
                            total,
                            &item.path,
                            &format!("Đã xóa: {}", item.path),
                            "success",
                            false,
                        );
                    }
                    Err(e) => {
                        failed += 1;
                        let msg = format!("Lỗi xóa '{}': {e}", item.path);
                        errors.push(msg.clone());
                        emit_progress(&app, "clean", current, total, &item.path, &msg, "error", false);
                    }
                }
            } else if item.kind == "registry_key" || item.kind == "registry_value" {
                if is_protected_registry_path(&item.path) {
                    failed += 1;
                    errors.push(format!("Bị chặn bảo vệ Registry: {}", item.path));
                    continue;
                }
                emit_progress(
                    &app,
                    "clean",
                    current,
                    total,
                    &item.path,
                    &format!("Đang xóa Registry {}...", item.path),
                    "info",
                    false,
                );

                let out = if item.kind == "registry_value" {
                    let parts: Vec<&str> = item.path.splitn(2, "::").collect();
                    if parts.len() != 2 {
                        failed += 1;
                        errors.push(format!("Đường dẫn Registry không hợp lệ: {}", item.path));
                        continue;
                    }
                    new_hidden_cmd("reg")
                        .args(["delete", parts[0], "/v", parts[1], "/f"])
                        .output()
                } else {
                    new_hidden_cmd("reg")
                        .args(["delete", &item.path, "/f"])
                        .output()
                };

                match out {
                    Ok(o) if o.status.success() => {
                        removed_registry += 1;
                        emit_progress(
                            &app,
                            "clean",
                            current,
                            total,
                            &item.path,
                            &format!("Đã xóa Registry: {}", item.path),
                            "success",
                            false,
                        );
                    }
                    Ok(o) => {
                        let stderr = String::from_utf8_lossy(&o.stderr).to_string();
                        if item.path.to_ascii_uppercase().starts_with("HKLM\\") {
                            if item.kind == "registry_value" {
                                let parts: Vec<&str> = item.path.splitn(2, "::").collect();
                                if parts.len() == 2 {
                                    elevated_reg_commands.push(format!(
                                        "reg.exe delete \"{}\" /v \"{}\" /f",
                                        parts[0], parts[1]
                                    ));
                                }
                            } else {
                                elevated_reg_commands
                                    .push(format!("reg.exe delete \"{}\" /f", item.path));
                            }
                        } else {
                            failed += 1;
                            errors.push(format!("Lỗi xóa Registry '{}': {}", item.path, stderr.trim()));
                        }
                    }
                    Err(e) => {
                        failed += 1;
                        errors.push(format!("Lỗi chạy reg.exe: {e}"));
                    }
                }
            }
        }

        // Batch all HKLM registry deletions into 1 UAC prompt if any failed without elevation
        if !elevated_reg_commands.is_empty() && !cancel.load(Ordering::SeqCst) {
            emit_progress(
                &app,
                "clean",
                total,
                total,
                "HKLM",
                &format!(
                    "Yêu cầu quyền Admin để xóa {} khóa HKLM...",
                    elevated_reg_commands.len()
                ),
                "info",
                false,
            );
            let temp_ps1 = std::env::temp_dir().join(format!(
                "xexplorer_reg_clean_{}.ps1",
                Local::now().timestamp_millis()
            ));
            let script_body = elevated_reg_commands.join("\r\n");
            if fs::write(&temp_ps1, &script_body).is_ok() {
                let escaped_ps1 = temp_ps1.to_string_lossy().replace('\'', "''");
                let launch = format!(
                    "$p = Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{escaped_ps1}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode"
                );
                match new_hidden_cmd("powershell")
                    .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &launch])
                    .status()
                {
                    Ok(st) if st.success() => {
                        removed_registry += elevated_reg_commands.len();
                    }
                    _ => {
                        failed += elevated_reg_commands.len();
                        errors.push("Không thể xóa khóa HKLM (thiếu quyền Admin hoặc bị từ chối).".to_string());
                    }
                }
                let _ = fs::remove_file(&temp_ps1);
            } else {
                failed += elevated_reg_commands.len();
                errors.push("Không tạo được script tạm để xóa HKLM.".to_string());
            }
        }

        let cancelled = cancel.load(Ordering::SeqCst);
        emit_progress(
            &app,
            "clean",
            total,
            total,
            "",
            &format!(
                "Hoàn tất dọn tàn dư! File/Folder: {removed_files}, Registry: {removed_registry}, Lỗi: {failed}"
            ),
            if failed > 0 { "warn" } else { "success" },
            true,
        );

        Ok(DeepCleanSummary {
            total_selected: total,
            removed_files,
            removed_registry,
            failed,
            cancelled,
            reg_backup_path,
            errors,
        })
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub fn cancel_uninstall_op(state: State<'_, AppUninstallerState>) {
    state.cancel_flag.store(true, Ordering::SeqCst);
}

// ── Unit Tests ─────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_protected_fs_paths() {
        assert!(is_protected_fs_path(""));
        assert!(is_protected_fs_path("C:\\"));
        assert!(is_protected_fs_path("C:\\Windows"));
        assert!(is_protected_fs_path("C:\\Windows\\System32"));
        assert!(is_protected_fs_path("C:\\Program Files"));
        assert!(is_protected_fs_path("C:\\Program Files (x86)"));
        assert!(is_protected_fs_path("C:\\Program Files\\WindowsApps\\Foo"));
        assert!(is_protected_fs_path("C:\\Users\\Alice"));
        assert!(is_protected_fs_path("C:\\Users\\Alice\\AppData\\Roaming"));
        assert!(is_protected_fs_path("C:\\Users\\Alice\\AppData\\Local\\Packages"));
        assert!(is_protected_fs_path("C:\\Users\\Alice\\AppData\\Roaming\\Microsoft"));

        assert!(!is_protected_fs_path("C:\\Users\\Alice\\AppData\\Roaming\\MyCoolApp"));
        assert!(!is_protected_fs_path("C:\\Program Files\\MyCoolApp"));
    }

    #[test]
    fn test_protected_registry_paths() {
        assert!(is_protected_registry_path("HKLM"));
        assert!(is_protected_registry_path("HKLM\\SYSTEM\\CurrentControlSet"));
        assert!(is_protected_registry_path("HKLM\\SOFTWARE\\Microsoft\\Windows"));
        assert!(is_protected_registry_path("HKCU\\Software"));
        assert!(is_protected_registry_path("HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"));
        assert!(is_protected_registry_path("HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"));

        assert!(!is_protected_registry_path("HKCU\\Software\\MyCoolApp"));
        assert!(!is_protected_registry_path("HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run::MyCoolApp"));
    }

    #[test]
    fn test_extract_app_tokens_and_matching() {
        let (norm, tokens, pub_opt) =
            extract_app_tokens("MyCoolEditor 2026 v3.4.1 (64-bit)", "CoolSoft Inc.");
        assert_eq!(norm, "mycooleditor");
        assert!(tokens.contains(&"mycooleditor".to_string()));
        assert_eq!(pub_opt.as_deref(), Some("coolsoft"));

        let hit_high = match_candidate_name("MyCoolEditor", &norm, &tokens, &pub_opt);
        assert_eq!(hit_high.map(|x| x.0), Some("high"));

        let hit_pub = match_candidate_name("CoolSoft", &norm, &tokens, &pub_opt);
        assert_eq!(hit_pub.map(|x| x.0), Some("medium"));

        // Generic vendor Microsoft should be stripped from publisher matching
        let (_, _, ms_pub) = extract_app_tokens("SampleApp", "Microsoft Corporation");
        assert_eq!(ms_pub, None);
    }

    #[test]
    fn test_parse_msi_uninstall_command() {
        assert_eq!(
            normalize_msi_uninstall_command("MsiExec.exe /I{12345678-ABCD-1234-ABCD-1234567890AB}"),
            "MsiExec.exe /X{12345678-ABCD-1234-ABCD-1234567890AB}"
        );
        assert_eq!(
            normalize_msi_uninstall_command("\"C:\\Program Files\\App\\uninstall.exe\" /S"),
            "\"C:\\Program Files\\App\\uninstall.exe\" /S"
        );
    }
}
