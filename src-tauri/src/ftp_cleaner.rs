use crate::models::{
    FtpCleanupSummary, FtpDownloadItem, FtpDownloadSummary, FtpFileCandidate, FtpFolderEntry,
    FtpProgressEvent, FtpRemoteEntry, FtpSiteProfile,
};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::{DateTime, Duration as ChronoDuration, Local, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use suppaftp::list::File as FtpListFile;
use suppaftp::types::FileType;
use suppaftp::{NativeTlsConnector, NativeTlsFtpStream};
use tauri::{AppHandle, Emitter, State};

const DPAPI_PREFIX: &str = "ENC:DPAPI:";
const APP_ENTROPY: &[u8] = b"WorkManagement.DevOpsHub.SecretEntropy.v1";

pub struct FtpManagerState {
    pub cancel_flag: Arc<AtomicBool>,
}

impl FtpManagerState {
    pub fn new() -> Self {
        Self {
            cancel_flag: Arc::new(AtomicBool::new(false)),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct FtpProfilesStore {
    #[serde(default)]
    profiles: Vec<FtpSiteProfile>,
}

// ── Windows DPAPI Protect / Unprotect ──────────────────────────────

#[cfg(windows)]
pub fn dpapi_protect(plaintext: &str) -> Result<String, String> {
    if plaintext.is_empty() {
        return Ok(String::new());
    }
    if plaintext.starts_with(DPAPI_PREFIX) {
        return Ok(plaintext.to_string());
    }

    use std::ffi::c_void;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let data_bytes = plaintext.as_bytes();
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: data_bytes.len() as u32,
        pbData: data_bytes.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: APP_ENTROPY.len() as u32,
        pbData: APP_ENTROPY.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();

    unsafe {
        CryptProtectData(
            &in_blob,
            PCWSTR::null(),
            Some(&entropy_blob),
            None::<*const c_void>,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("DPAPI CryptProtectData failed: {e}"))?;

        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let encoded = BASE64.encode(slice);
        let _ = LocalFree(HLOCAL(out_blob.pbData as *mut c_void));
        Ok(format!("{DPAPI_PREFIX}{encoded}"))
    }
}

#[cfg(windows)]
pub fn dpapi_unprotect(cipher_or_plain: &str) -> Result<String, String> {
    if cipher_or_plain.is_empty() {
        return Ok(String::new());
    }
    if !cipher_or_plain.starts_with(DPAPI_PREFIX) {
        return Ok(cipher_or_plain.to_string());
    }

    use std::ffi::c_void;
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let b64 = &cipher_or_plain[DPAPI_PREFIX.len()..];
    let raw = BASE64
        .decode(b64.trim())
        .map_err(|e| format!("Base64 decode failed: {e}"))?;

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: raw.len() as u32,
        pbData: raw.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: APP_ENTROPY.len() as u32,
        pbData: APP_ENTROPY.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();

    unsafe {
        CryptUnprotectData(
            &in_blob,
            None,
            Some(&entropy_blob),
            None::<*const c_void>,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("DPAPI CryptUnprotectData failed: {e}"))?;

        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let text = String::from_utf8(slice.to_vec())
            .map_err(|e| format!("DPAPI UTF-8 decode failed: {e}"))?;
        let _ = LocalFree(HLOCAL(out_blob.pbData as *mut c_void));
        Ok(text)
    }
}

#[cfg(not(windows))]
pub fn dpapi_protect(plaintext: &str) -> Result<String, String> {
    Ok(plaintext.to_string())
}

#[cfg(not(windows))]
pub fn dpapi_unprotect(cipher_or_plain: &str) -> Result<String, String> {
    if let Some(rest) = cipher_or_plain.strip_prefix(DPAPI_PREFIX) {
        let raw = BASE64.decode(rest).map_err(|e| e.to_string())?;
        String::from_utf8(raw).map_err(|e| e.to_string())
    } else {
        Ok(cipher_or_plain.to_string())
    }
}

fn decrypt_profile_secrets(p: &mut FtpSiteProfile) {
    if let Ok(plain) = dpapi_unprotect(&p.password) {
        p.password = plain;
    }
    if let Ok(plain) = dpapi_unprotect(&p.proxy_password) {
        p.proxy_password = plain;
    }
}

fn encrypt_profile_secrets(p: &mut FtpSiteProfile) -> Result<(), String> {
    p.password = dpapi_protect(&p.password)?;
    p.proxy_password = dpapi_protect(&p.proxy_password)?;
    Ok(())
}

// ── Profile Storage Path ───────────────────────────────────────────

fn ftp_profiles_file_path() -> Result<PathBuf, String> {
    let base = dirs::data_dir()
        .or_else(dirs::config_dir)
        .ok_or_else(|| "Cannot resolve AppData directory".to_string())?;
    let dir = base.join("XExplorer");
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(dir.join("ftp_profiles.json"))
}

fn read_profiles_from_disk() -> Result<Vec<FtpSiteProfile>, String> {
    let path = ftp_profiles_file_path()?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    if content.trim().is_empty() {
        return Ok(Vec::new());
    }
    let store: FtpProfilesStore = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    let mut profiles = store.profiles;
    for p in &mut profiles {
        decrypt_profile_secrets(p);
    }
    Ok(profiles)
}

fn write_profiles_to_disk(profiles: &[FtpSiteProfile]) -> Result<(), String> {
    let path = ftp_profiles_file_path()?;
    let mut encrypted = profiles.to_vec();
    for p in &mut encrypted {
        encrypt_profile_secrets(p)?;
    }
    let store = FtpProfilesStore {
        profiles: encrypted,
    };
    let json = serde_json::to_string_pretty(&store).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

// ── WorkManagement config.json Import ──────────────────────────────

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct WmRootConfig {
    #[serde(default, alias = "ftpSettings")]
    ftp_settings: Option<WmFtpSettings>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct WmFtpSettings {
    #[serde(default, alias = "profiles")]
    profiles: Vec<WmFtpSiteProfile>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct WmFtpSiteProfile {
    #[serde(default, alias = "name")]
    name: String,
    #[serde(default, alias = "host")]
    host: String,
    #[serde(default = "default_port_21", alias = "port")]
    port: u16,
    #[serde(default, alias = "encryptionMode")]
    encryption_mode: serde_json::Value,
    #[serde(default, alias = "username")]
    username: String,
    #[serde(default, alias = "password")]
    password: String,
    #[serde(default, alias = "useProxy")]
    use_proxy: bool,
    #[serde(default, alias = "proxyHost")]
    proxy_host: String,
    #[serde(default = "default_port_8080", alias = "proxyPort")]
    proxy_port: u16,
    #[serde(default, alias = "proxyUser")]
    proxy_user: String,
    #[serde(default, alias = "proxyPassword")]
    proxy_password: String,
    #[serde(default, alias = "remotePaths")]
    remote_paths: Vec<String>,
    #[serde(default, alias = "remotePathRetentionDays")]
    remote_path_retention_days: HashMap<String, i32>,
    #[serde(default = "default_ret_1", alias = "retentionDays")]
    retention_days: i32,
    #[serde(default, alias = "excludePatterns")]
    exclude_patterns: String,
    #[serde(default, alias = "includeExtensions")]
    include_extensions: String,
    #[serde(default, alias = "minFileSizeMb")]
    min_file_size_mb: f64,
    #[serde(default = "default_bool_true", alias = "enableBackup")]
    enable_backup: bool,
    #[serde(default, alias = "localBackupPath")]
    local_backup_path: String,
}

fn default_port_21() -> u16 {
    21
}
fn default_port_8080() -> u16 {
    8080
}
fn default_ret_1() -> i32 {
    1
}
fn default_bool_true() -> bool {
    true
}

fn map_wm_encryption_mode(val: &serde_json::Value) -> String {
    match val {
        serde_json::Value::Number(n) => match n.as_u64() {
            Some(1) => "Explicit".to_string(),
            Some(2) => "Implicit".to_string(),
            _ => "Plain".to_string(),
        },
        serde_json::Value::String(s) => {
            let lower = s.trim().to_ascii_lowercase();
            if lower.contains("explicit") {
                "Explicit".to_string()
            } else if lower.contains("implicit") {
                "Implicit".to_string()
            } else {
                "Plain".to_string()
            }
        }
        _ => "Plain".to_string(),
    }
}

fn parse_workmanagement_config_json(json_str: &str) -> Result<Vec<FtpSiteProfile>, String> {
    let trimmed = json_str.trim().trim_start_matches('\u{feff}');
    let root: WmRootConfig =
        serde_json::from_str(trimmed).map_err(|e| format!("Invalid config.json: {e}"))?;
    let wm_profiles = root
        .ftp_settings
        .map(|s| s.profiles)
        .unwrap_or_default();

    let mut out = Vec::with_capacity(wm_profiles.len());
    for (idx, wm) in wm_profiles.into_iter().enumerate() {
        let mut profile = FtpSiteProfile {
            id: format!("wm-{}-{}", Local::now().timestamp_millis(), idx),
            name: if wm.name.trim().is_empty() {
                wm.host.clone()
            } else {
                wm.name
            },
            host: wm.host,
            port: if wm.port == 0 { 21 } else { wm.port },
            encryption_mode: map_wm_encryption_mode(&wm.encryption_mode),
            username: wm.username,
            password: wm.password,
            use_proxy: wm.use_proxy,
            proxy_host: wm.proxy_host,
            proxy_port: if wm.proxy_port == 0 { 8080 } else { wm.proxy_port },
            proxy_user: wm.proxy_user,
            proxy_password: wm.proxy_password,
            remote_paths: if wm.remote_paths.is_empty() {
                vec!["/".to_string()]
            } else {
                wm.remote_paths
                    .into_iter()
                    .map(|p| normalize_ftp_path(&p))
                    .collect()
            },
            remote_path_retention_days: wm
                .remote_path_retention_days
                .into_iter()
                .map(|(k, v)| (normalize_ftp_path(&k), v.max(0)))
                .collect(),
            retention_days: wm.retention_days.max(0),
            exclude_patterns: wm.exclude_patterns,
            include_extensions: wm.include_extensions,
            min_file_size_mb: wm.min_file_size_mb.max(0.0),
            enable_backup: wm.enable_backup,
            local_backup_path: wm.local_backup_path,
        };
        decrypt_profile_secrets(&mut profile);
        out.push(profile);
    }
    Ok(out)
}

// ── Path Normalization, Deduplication & DateFilterRule ─────────────

pub fn normalize_ftp_path(path: &str) -> String {
    let mut p = path.trim().replace('\\', "/");
    while p.contains("//") {
        p = p.replace("//", "/");
    }
    if p.is_empty() {
        return "/".to_string();
    }
    if !p.starts_with('/') {
        p.insert(0, '/');
    }
    if p.len() > 1 && p.ends_with('/') {
        p.pop();
    }
    p
}

pub fn deduplicate_remote_paths(paths: &[String]) -> Vec<String> {
    let mut normalized: Vec<String> = paths
        .iter()
        .map(|p| normalize_ftp_path(p))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    normalized.sort_by(|a, b| a.len().cmp(&b.len()).then_with(|| a.cmp(b)));

    let mut result: Vec<String> = Vec::new();
    for path in normalized {
        let covered_by_parent = result.iter().any(|parent| {
            parent == "/"
                || path == *parent
                || path.starts_with(&format!("{parent}/"))
        });
        if !covered_by_parent {
            result.push(path);
        }
    }
    result
}

pub fn resolve_retention_days(
    profile: &FtpSiteProfile,
    remote_folder: &str,
    default_days: i32,
) -> i32 {
    let norm = normalize_ftp_path(remote_folder);
    for (k, v) in &profile.remote_path_retention_days {
        if normalize_ftp_path(k).eq_ignore_ascii_case(&norm) {
            return (*v).max(0);
        }
    }
    default_days.max(0)
}

pub fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_ascii_lowercase().chars().collect();
    let t: Vec<char> = text.to_ascii_lowercase().chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star_pi: Option<usize> = None;
    let mut star_ti = 0usize;

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_pi = Some(pi);
            star_ti = ti;
            pi += 1;
        } else if let Some(sp) = star_pi {
            pi = sp + 1;
            star_ti += 1;
            ti = star_ti;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

pub fn matches_exclude_pattern(
    file_name: &str,
    full_path: &str,
    exclude_patterns: &str,
) -> bool {
    if exclude_patterns.trim().is_empty() {
        return false;
    }
    let normalized_full = full_path.replace('\\', "/").to_ascii_lowercase();
    for raw in exclude_patterns.split(&[';', ',', '\r', '\n'][..]) {
        let pat = raw.trim();
        if pat.is_empty() {
            continue;
        }
        if pat.contains('*') || pat.contains('?') {
            if wildcard_match(pat, file_name) || wildcard_match(pat, &normalized_full) {
                return true;
            }
        } else {
            let needle = pat.replace('\\', "/").to_ascii_lowercase();
            if file_name.to_ascii_lowercase().contains(&needle)
                || normalized_full.contains(&needle)
            {
                return true;
            }
        }
    }
    false
}

pub fn matches_include_extensions(file_name: &str, include_extensions: &str) -> bool {
    let trimmed = include_extensions.trim();
    if trimmed.is_empty() {
        return true;
    }
    let lower_name = file_name.to_ascii_lowercase();
    let ext = Path::new(&lower_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{e}"))
        .unwrap_or_default();

    let allowed: Vec<String> = trimmed
        .split(&[';', ',', ' ', '\r', '\n'][..])
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .map(|s| if s.starts_with('.') { s } else { format!(".{s}") })
        .collect();

    if allowed.is_empty() {
        return true;
    }
    allowed.iter().any(|a| a == &ext)
}

pub fn is_file_eligible_for_cleanup(
    modified_date: NaiveDate,
    current_date: NaiveDate,
    retention_days: i32,
    size_bytes: u64,
    min_file_size_mb: f64,
    file_name: &str,
    full_path: &str,
    exclude_patterns: &str,
    include_extensions: &str,
) -> bool {
    if retention_days < 0 {
        return false;
    }
    if min_file_size_mb > 0.0 {
        let min_bytes = (min_file_size_mb * 1024.0 * 1024.0) as u64;
        if size_bytes < min_bytes {
            return false;
        }
    }
    if matches_exclude_pattern(file_name, full_path, exclude_patterns) {
        return false;
    }
    if !matches_include_extensions(file_name, include_extensions) {
        return false;
    }
    let cutoff = modified_date + ChronoDuration::days(retention_days as i64);
    current_date > cutoff
}

// ── Progress Emitter Helper ────────────────────────────────────────

fn emit_progress(
    app: &AppHandle,
    phase: &str,
    profile_name: &str,
    current: usize,
    total: usize,
    current_item: &str,
    message: &str,
    level: &str,
    done: bool,
) {
    let _ = app.emit(
        "ftp-progress",
        FtpProgressEvent {
            phase: phase.to_string(),
            profile_name: profile_name.to_string(),
            current,
            total,
            current_item: current_item.to_string(),
            message: message.to_string(),
            level: level.to_string(),
            done,
        },
    );
}

// ── FTP / FTPS + HTTP CONNECT Proxy Connection ─────────────────────

fn connect_tcp_with_proxy(
    target_host: &str,
    target_port: u16,
    profile: &FtpSiteProfile,
) -> Result<TcpStream, String> {
    let timeout = Duration::from_secs(20);
    if !profile.use_proxy || profile.proxy_host.trim().is_empty() {
        let addr_str = format!("{}:{}", target_host.trim(), target_port);
        let addrs: Vec<SocketAddr> = addr_str
            .to_socket_addrs()
            .map_err(|e| format!("DNS resolve failed for {addr_str}: {e}"))?
            .collect();
        let addr = addrs
            .first()
            .ok_or_else(|| format!("No IP address resolved for {addr_str}"))?;
        let stream = TcpStream::connect_timeout(addr, timeout)
            .map_err(|e| format!("TCP connect failed ({addr_str}): {e}"))?;
        let _ = stream.set_read_timeout(Some(Duration::from_secs(45)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(45)));
        return Ok(stream);
    }

    let proxy_addr_str = format!("{}:{}", profile.proxy_host.trim(), profile.proxy_port);
    let addrs: Vec<SocketAddr> = proxy_addr_str
        .to_socket_addrs()
        .map_err(|e| format!("Proxy DNS resolve failed ({proxy_addr_str}): {e}"))?
        .collect();
    let proxy_addr = addrs
        .first()
        .ok_or_else(|| format!("No IP resolved for proxy {proxy_addr_str}"))?;
    let mut stream = TcpStream::connect_timeout(proxy_addr, timeout)
        .map_err(|e| format!("Proxy TCP connect failed ({proxy_addr_str}): {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(45)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(45)));

    let mut req = format!(
        "CONNECT {host}:{port} HTTP/1.1\r\nHost: {host}:{port}\r\nProxy-Connection: Keep-Alive\r\n",
        host = target_host.trim(),
        port = target_port
    );
    if !profile.proxy_user.trim().is_empty() {
        let creds = format!("{}:{}", profile.proxy_user.trim(), profile.proxy_password);
        let encoded = BASE64.encode(creds.as_bytes());
        req.push_str(&format!("Proxy-Authorization: Basic {encoded}\r\n"));
    }
    req.push_str("\r\n");

    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Proxy CONNECT write failed: {e}"))?;
    stream
        .flush()
        .map_err(|e| format!("Proxy CONNECT flush failed: {e}"))?;

    let mut reader = BufReader::new(
        stream
            .try_clone()
            .map_err(|e| format!("Proxy stream clone failed: {e}"))?,
    );
    let mut status_line = String::new();
    reader
        .read_line(&mut status_line)
        .map_err(|e| format!("Proxy CONNECT response read failed: {e}"))?;
    if !status_line.contains(" 200 ") && !status_line.starts_with("HTTP/1.1 200") && !status_line.starts_with("HTTP/1.0 200") {
        return Err(format!(
            "Proxy CONNECT rejected: {}",
            status_line.trim()
        ));
    }
    loop {
        let mut line = String::new();
        let n = reader
            .read_line(&mut line)
            .map_err(|e| format!("Proxy header read failed: {e}"))?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
    }
    Ok(stream)
}

fn build_tls_connector() -> Result<native_tls::TlsConnector, String> {
    native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()
        .map_err(|e| format!("TLS builder failed: {e}"))
}

fn open_ftp_connection(profile: &FtpSiteProfile) -> Result<NativeTlsFtpStream, String> {
    let host = profile.host.trim();
    if host.is_empty() {
        return Err("FTP Host is empty".to_string());
    }
    let port = if profile.port == 0 { 21 } else { profile.port };
    let mode = profile.encryption_mode.trim().to_ascii_lowercase();
    let mut ftp = if mode == "implicit" {
        if profile.use_proxy && !profile.proxy_host.trim().is_empty() {
            return Err("Implicit FTPS qua HTTP Proxy chưa được hỗ trợ; hãy dùng Explicit FTPS.".to_string());
        }
        let tls = build_tls_connector()?;
        NativeTlsFtpStream::connect_secure_implicit(
            (host, port),
            NativeTlsConnector::from(tls),
            host,
        )
        .map_err(|e| format!("Implicit FTPS connect failed: {e}"))?
    } else if mode == "explicit" {
        let tcp = connect_tcp_with_proxy(host, port, profile)?;
        let plain = NativeTlsFtpStream::connect_with_stream(tcp)
            .map_err(|e| format!("FTP greeting failed: {e}"))?;
        let tls = build_tls_connector()?;
        plain
            .into_secure(NativeTlsConnector::from(tls), host)
            .map_err(|e| format!("Explicit FTPS AUTH TLS failed: {e}"))?
    } else {
        let tcp = connect_tcp_with_proxy(host, port, profile)?;
        NativeTlsFtpStream::connect_with_stream(tcp)
            .map_err(|e| format!("FTP greeting failed: {e}"))?
    };

    if profile.use_proxy && !profile.proxy_host.trim().is_empty() {
        let p_clone = profile.clone();
        ftp = ftp.passive_stream_builder(move |addr: SocketAddr| {
            connect_tcp_with_proxy(&addr.ip().to_string(), addr.port(), &p_clone)
                .map_err(|e| suppaftp::FtpError::ConnectionError(std::io::Error::new(std::io::ErrorKind::Other, e)))
        });
    }

    let user = if profile.username.trim().is_empty() {
        "anonymous"
    } else {
        profile.username.trim()
    };
    ftp.login(user, &profile.password)
        .map_err(|e| format!("FTP login failed for user '{user}': {e}"))?;

    let _ = ftp.transfer_type(FileType::Binary);
    Ok(ftp)
}

fn list_ftp_entries(ftp: &mut NativeTlsFtpStream, dir_path: &str) -> Result<Vec<FtpListFile>, String> {
    let norm = normalize_ftp_path(dir_path);
    let lines = ftp
        .list(Some(&norm))
        .map_err(|e| format!("FTP LIST '{norm}' failed: {e}"))?;
    let mut entries = Vec::new();
    for line in lines {
        if let Ok(parsed) = FtpListFile::try_from(line.as_str()) {
            let name = parsed.name().trim();
            if name == "." || name == ".." || name.is_empty() {
                continue;
            }
            entries.push(parsed);
        }
    }
    Ok(entries)
}

// ── Tauri Commands ─────────────────────────────────────────────────

#[tauri::command]
pub fn load_ftp_profiles() -> Result<Vec<FtpSiteProfile>, String> {
    read_profiles_from_disk()
}

#[tauri::command]
pub fn save_ftp_profiles(profiles: Vec<FtpSiteProfile>) -> Result<Vec<FtpSiteProfile>, String> {
    write_profiles_to_disk(&profiles)?;
    read_profiles_from_disk()
}

#[tauri::command]
pub fn import_workmanagement_ftp_config(file_path: String) -> Result<Vec<FtpSiteProfile>, String> {
    let content = fs::read_to_string(&file_path)
        .map_err(|e| format!("Cannot read '{file_path}': {e}"))?;
    parse_workmanagement_config_json(&content)
}

#[tauri::command]
pub fn ftp_cancel_op(state: State<'_, FtpManagerState>) {
    state.cancel_flag.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub async fn ftp_test_connection(
    app: AppHandle,
    profile: FtpSiteProfile,
) -> Result<String, String> {
    let name = profile.name.clone();
    emit_progress(
        &app,
        "test",
        &name,
        0,
        1,
        &profile.host,
        &format!("Đang kết nối tới {}:{} ({})...", profile.host, profile.port, profile.encryption_mode),
        "info",
        false,
    );

    let res = tokio::task::spawn_blocking(move || {
        let mut ftp = open_ftp_connection(&profile)?;
        let pwd = ftp.pwd().unwrap_or_else(|_| "/".to_string());
        let _ = ftp.quit();
        Ok::<String, String>(format!("Kết nối thành công! Thư mục hiện tại: {pwd}"))
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?;

    match &res {
        Ok(msg) => emit_progress(&app, "test", &name, 1, 1, "", msg, "success", true),
        Err(err) => emit_progress(&app, "test", &name, 1, 1, "", err, "error", true),
    }
    res
}

#[tauri::command]
pub async fn ftp_list_folders(
    profile: FtpSiteProfile,
    parent_path: String,
) -> Result<Vec<FtpFolderEntry>, String> {
    tokio::task::spawn_blocking(move || {
        let mut ftp = open_ftp_connection(&profile)?;
        let norm_parent = normalize_ftp_path(&parent_path);
        let entries = list_ftp_entries(&mut ftp, &norm_parent)?;
        let _ = ftp.quit();

        let mut folders: Vec<FtpFolderEntry> = entries
            .into_iter()
            .filter(|e| e.is_directory())
            .map(|e| {
                let name = e.name().to_string();
                let full_path = if norm_parent == "/" {
                    format!("/{name}")
                } else {
                    format!("{norm_parent}/{name}")
                };
                FtpFolderEntry {
                    name,
                    full_path,
                    has_children: true,
                }
            })
            .collect();
        folders.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));
        Ok(folders)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn ftp_scan_candidates(
    app: AppHandle,
    state: State<'_, FtpManagerState>,
    profiles: Vec<FtpSiteProfile>,
) -> Result<Vec<FtpFileCandidate>, String> {
    state.cancel_flag.store(false, Ordering::SeqCst);
    let cancel = state.cancel_flag.clone();

    tokio::task::spawn_blocking(move || {
        let current_date = Local::now().date_naive();
        let mut all_candidates = Vec::new();
        let total_profiles = profiles.len().max(1);

        for (p_idx, profile) in profiles.iter().enumerate() {
            if cancel.load(Ordering::SeqCst) {
                emit_progress(
                    &app,
                    "scan",
                    &profile.name,
                    p_idx,
                    total_profiles,
                    "",
                    "Đã hủy quét theo yêu cầu.",
                    "warn",
                    true,
                );
                break;
            }

            emit_progress(
                &app,
                "scan",
                &profile.name,
                p_idx,
                total_profiles,
                &profile.host,
                &format!("[{}] Đang kết nối {}:{}...", profile.name, profile.host, profile.port),
                "info",
                false,
            );

            let mut ftp = match open_ftp_connection(profile) {
                Ok(c) => c,
                Err(e) => {
                    emit_progress(
                        &app,
                        "scan",
                        &profile.name,
                        p_idx + 1,
                        total_profiles,
                        "",
                        &format!("[{}] Lỗi kết nối: {e}", profile.name),
                        "error",
                        false,
                    );
                    continue;
                }
            };

            let scan_roots = if profile.remote_paths.is_empty() {
                vec!["/".to_string()]
            } else {
                deduplicate_remote_paths(&profile.remote_paths)
            };

            let mut visited = HashSet::new();
            let mut stack: Vec<(String, i32)> = scan_roots
                .into_iter()
                .map(|r| {
                    let ret = resolve_retention_days(profile, &r, profile.retention_days);
                    (r, ret)
                })
                .collect();

            while let Some((dir_path, inherited_retention)) = stack.pop() {
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                let norm_dir = normalize_ftp_path(&dir_path);
                if !visited.insert(norm_dir.clone()) {
                    continue;
                }
                let active_retention =
                    resolve_retention_days(profile, &norm_dir, inherited_retention);

                emit_progress(
                    &app,
                    "scan",
                    &profile.name,
                    p_idx,
                    total_profiles,
                    &norm_dir,
                    &format!("[{}] Đang quét {} (giữ {} ngày)...", profile.name, norm_dir, active_retention),
                    "info",
                    false,
                );

                let entries = match list_ftp_entries(&mut ftp, &norm_dir) {
                    Ok(list) => list,
                    Err(e) => {
                        emit_progress(
                            &app,
                            "scan",
                            &profile.name,
                            p_idx,
                            total_profiles,
                            &norm_dir,
                            &format!("[{}] Bỏ qua {}: {e}", profile.name, norm_dir),
                            "warn",
                            false,
                        );
                        continue;
                    }
                };

                for entry in entries {
                    if cancel.load(Ordering::SeqCst) {
                        break;
                    }
                    let name = entry.name().to_string();
                    let full_path = if norm_dir == "/" {
                        format!("/{name}")
                    } else {
                        format!("{norm_dir}/{name}")
                    };

                    if entry.is_directory() {
                        stack.push((full_path, active_retention));
                    } else if entry.is_file() {
                        let sys_time = entry.modified();
                        let dt_local: DateTime<Local> = sys_time.into();
                        let mod_date = dt_local.date_naive();
                        let size_bytes = entry.size() as u64;

                        if is_file_eligible_for_cleanup(
                            mod_date,
                            current_date,
                            active_retention,
                            size_bytes,
                            profile.min_file_size_mb,
                            &name,
                            &full_path,
                            &profile.exclude_patterns,
                            &profile.include_extensions,
                        ) {
                            let size_mb = (size_bytes as f64) / (1024.0 * 1024.0);
                            all_candidates.push(FtpFileCandidate {
                                profile_id: profile.id.clone(),
                                profile_name: profile.name.clone(),
                                full_path,
                                file_name: name,
                                size: size_bytes,
                                size_mb,
                                modified_ms: dt_local.timestamp_millis(),
                                modified_display: dt_local.format("%Y-%m-%d %H:%M").to_string(),
                                retention_days: active_retention,
                                status: "Chờ xử lý".to_string(),
                                is_selected: true,
                            });
                        }
                    }
                }
            }

            let _ = ftp.quit();
        }

        emit_progress(
            &app,
            "scan",
            "",
            total_profiles,
            total_profiles,
            "",
            &format!("Hoàn tất quét! Tìm thấy {} file đủ điều kiện xóa.", all_candidates.len()),
            "success",
            true,
        );
        Ok(all_candidates)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn ftp_execute_cleanup(
    app: AppHandle,
    state: State<'_, FtpManagerState>,
    profiles: Vec<FtpSiteProfile>,
    candidates: Vec<FtpFileCandidate>,
) -> Result<FtpCleanupSummary, String> {
    state.cancel_flag.store(false, Ordering::SeqCst);
    let cancel = state.cancel_flag.clone();

    tokio::task::spawn_blocking(move || {
        let profile_map: HashMap<String, FtpSiteProfile> = profiles
            .into_iter()
            .map(|p| (p.id.clone(), p))
            .collect();

        let selected: Vec<FtpFileCandidate> = candidates
            .into_iter()
            .filter(|c| c.is_selected)
            .collect();

        let total = selected.len();
        let session_stamp = Local::now().format("%Y%m%d_%H%M%S").to_string();
        let mut backed_up = 0usize;
        let mut deleted = 0usize;
        let mut failed = 0usize;
        let mut skipped = 0usize;
        let mut updated_statuses = Vec::new();
        let mut first_backup_dir: Option<String> = None;

        // Group candidates by profile_id to reuse FTP connection per profile
        let mut by_profile: HashMap<String, Vec<FtpFileCandidate>> = HashMap::new();
        for c in selected {
            by_profile.entry(c.profile_id.clone()).or_default().push(c);
        }

        let mut processed = 0usize;
        for (profile_id, items) in by_profile {
            if cancel.load(Ordering::SeqCst) {
                break;
            }
            let Some(profile) = profile_map.get(&profile_id) else {
                for item in items {
                    processed += 1;
                    failed += 1;
                    updated_statuses.push((
                        item.profile_id,
                        item.full_path,
                        "Lỗi: Không tìm thấy Profile".to_string(),
                    ));
                }
                continue;
            };

            emit_progress(
                &app,
                "cleanup",
                &profile.name,
                processed,
                total,
                &profile.host,
                &format!("[{}] Đang kết nối để backup & xóa {} file...", profile.name, items.len()),
                "info",
                false,
            );

            let mut ftp = match open_ftp_connection(profile) {
                Ok(c) => c,
                Err(e) => {
                    for item in items {
                        processed += 1;
                        failed += 1;
                        updated_statuses.push((
                            item.profile_id,
                            item.full_path,
                            format!("Lỗi kết nối: {e}"),
                        ));
                    }
                    continue;
                }
            };

            let backup_root = if profile.enable_backup {
                let base = if profile.local_backup_path.trim().is_empty() {
                    dirs::document_dir()
                        .unwrap_or_else(|| PathBuf::from("C:\\Temp"))
                        .join("XExplorer_FTP_Backup")
                } else {
                    PathBuf::from(profile.local_backup_path.trim())
                };
                let session_dir = base.join(&session_stamp);
                if first_backup_dir.is_none() {
                    first_backup_dir = Some(session_dir.to_string_lossy().to_string());
                }
                Some(session_dir)
            } else {
                None
            };

            for item in items {
                if cancel.load(Ordering::SeqCst) {
                    skipped += 1;
                    updated_statuses.push((
                        item.profile_id.clone(),
                        item.full_path.clone(),
                        "Đã hủy".to_string(),
                    ));
                    continue;
                }
                processed += 1;

                // Step 1: Fail-safe backup before deleting
                if let Some(ref session_dir) = backup_root {
                    let rel = item.full_path.trim_start_matches('/');
                    let local_target = session_dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
                    if let Some(parent) = local_target.parent() {
                        if let Err(e) = fs::create_dir_all(parent) {
                            failed += 1;
                            let msg = format!("Lỗi tạo thư mục backup: {e}");
                            emit_progress(
                                &app,
                                "cleanup",
                                &profile.name,
                                processed,
                                total,
                                &item.full_path,
                                &msg,
                                "error",
                                false,
                            );
                            updated_statuses.push((item.profile_id, item.full_path, msg));
                            continue;
                        }
                    }

                    emit_progress(
                        &app,
                        "cleanup",
                        &profile.name,
                        processed,
                        total,
                        &item.full_path,
                        &format!("[{}] Backup {}...", profile.name, item.full_path),
                        "info",
                        false,
                    );

                    let download_res = ftp.retr(&item.full_path, |stream| {
                        let mut file = fs::File::create(&local_target)
                            .map_err(|e| suppaftp::FtpError::ConnectionError(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
                        let mut buf = [0u8; 65536];
                        loop {
                            let n = stream.read(&mut buf)
                                .map_err(suppaftp::FtpError::ConnectionError)?;
                            if n == 0 {
                                break;
                            }
                            file.write_all(&buf[..n])
                                .map_err(suppaftp::FtpError::ConnectionError)?;
                        }
                        Ok(())
                    });

                    let backup_ok = download_res.is_ok() && local_target.exists();
                    if !backup_ok {
                        failed += 1;
                        let err_detail = download_res
                            .err()
                            .map(|e| e.to_string())
                            .unwrap_or_else(|| "File backup không tồn tại".to_string());
                        let msg = format!("Lỗi backup (bỏ qua xóa): {err_detail}");
                        emit_progress(
                            &app,
                            "cleanup",
                            &profile.name,
                            processed,
                            total,
                            &item.full_path,
                            &msg,
                            "error",
                            false,
                        );
                        updated_statuses.push((item.profile_id, item.full_path, msg));
                        continue;
                    }
                    backed_up += 1;
                }

                // Step 2: Delete on FTP
                emit_progress(
                    &app,
                    "cleanup",
                    &profile.name,
                    processed,
                    total,
                    &item.full_path,
                    &format!("[{}] Đang xóa {}...", profile.name, item.full_path),
                    "info",
                    false,
                );

                match ftp.rm(&item.full_path) {
                    Ok(_) => {
                        deleted += 1;
                        let status = if backup_root.is_some() {
                            "Đã backup & xóa".to_string()
                        } else {
                            "Đã xóa".to_string()
                        };
                        emit_progress(
                            &app,
                            "cleanup",
                            &profile.name,
                            processed,
                            total,
                            &item.full_path,
                            &format!("[{}] {status}: {}", profile.name, item.file_name),
                            "success",
                            false,
                        );
                        updated_statuses.push((item.profile_id, item.full_path, status));
                    }
                    Err(e) => {
                        failed += 1;
                        let msg = format!("Lỗi xóa FTP: {e}");
                        emit_progress(
                            &app,
                            "cleanup",
                            &profile.name,
                            processed,
                            total,
                            &item.full_path,
                            &msg,
                            "error",
                            false,
                        );
                        updated_statuses.push((item.profile_id, item.full_path, msg));
                    }
                }
            }

            let _ = ftp.quit();
        }

        let was_cancelled = cancel.load(Ordering::SeqCst);
        emit_progress(
            &app,
            "cleanup",
            "",
            processed,
            total,
            "",
            &format!(
                "Hoàn tất! Backup: {backed_up}, Đã xóa: {deleted}, Lỗi: {failed}, Bỏ qua: {skipped}"
            ),
            if failed > 0 { "warn" } else { "success" },
            true,
        );

        Ok(FtpCleanupSummary {
            total_selected: total,
            backed_up,
            deleted,
            failed,
            skipped,
            cancelled: was_cancelled,
            backup_session_dir: first_backup_dir,
            updated_statuses,
        })
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

// ── FTP Browser & Download ─────────────────────────────────────────

pub fn build_local_download_path(
    dest_root: &Path,
    base_remote_dir: &str,
    remote_file_path: &str,
) -> Result<PathBuf, String> {
    let norm_base = normalize_ftp_path(base_remote_dir);
    let norm_file = normalize_ftp_path(remote_file_path);

    let rel_str = if norm_base == "/" {
        norm_file.trim_start_matches('/')
    } else if let Some(rest) = norm_file.strip_prefix(&format!("{norm_base}/")) {
        rest
    } else {
        norm_file
            .rsplit('/')
            .next()
            .unwrap_or("")
    };

    if rel_str.is_empty() {
        return Err(format!("Invalid remote file path: '{remote_file_path}'"));
    }

    let mut target = dest_root.to_path_buf();
    for seg in rel_str.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." || seg.contains('\\') || seg.contains(':') {
            return Err(format!("Unsafe path segment '{seg}' in '{remote_file_path}'"));
        }
        target.push(seg);
    }
    Ok(target)
}

fn parent_ftp_dir(remote_path: &str) -> String {
    let norm = normalize_ftp_path(remote_path);
    if norm == "/" {
        return "/".to_string();
    }
    match norm.rfind('/') {
        Some(0) | None => "/".to_string(),
        Some(idx) => norm[..idx].to_string(),
    }
}

#[tauri::command]
pub async fn ftp_list_directory(
    profile: FtpSiteProfile,
    path: String,
) -> Result<Vec<FtpRemoteEntry>, String> {
    tokio::task::spawn_blocking(move || {
        let mut ftp = open_ftp_connection(&profile)?;
        let norm_path = normalize_ftp_path(&path);
        let entries = list_ftp_entries(&mut ftp, &norm_path)?;
        let _ = ftp.quit();

        let mut list: Vec<FtpRemoteEntry> = entries
            .into_iter()
            .filter(|e| e.is_directory() || e.is_file())
            .map(|e| {
                let name = e.name().to_string();
                let full_path = if norm_path == "/" {
                    format!("/{name}")
                } else {
                    format!("{norm_path}/{name}")
                };
                let dt_local: DateTime<Local> = e.modified().into();
                FtpRemoteEntry {
                    name,
                    full_path,
                    is_dir: e.is_directory(),
                    size: if e.is_directory() { 0 } else { e.size() as u64 },
                    modified_ms: dt_local.timestamp_millis(),
                    modified_display: dt_local.format("%Y-%m-%d %H:%M").to_string(),
                }
            })
            .collect();

        list.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
        });
        Ok(list)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn ftp_download_items(
    app: AppHandle,
    state: State<'_, FtpManagerState>,
    profile: FtpSiteProfile,
    items: Vec<FtpDownloadItem>,
    local_dest_dir: String,
    overwrite: bool,
) -> Result<FtpDownloadSummary, String> {
    state.cancel_flag.store(false, Ordering::SeqCst);
    let cancel = state.cancel_flag.clone();

    tokio::task::spawn_blocking(move || {
        let trimmed_dest = local_dest_dir.trim();
        if trimmed_dest.is_empty() {
            return Err("Thư mục đích không được để trống.".to_string());
        }
        let dest_root = PathBuf::from(trimmed_dest);
        fs::create_dir_all(&dest_root)
            .map_err(|e| format!("Không thể tạo thư mục đích '{trimmed_dest}': {e}"))?;

        emit_progress(
            &app,
            "download",
            &profile.name,
            0,
            items.len().max(1),
            &profile.host,
            &format!("[{}] Đang kết nối {}:{} để tải xuống...", profile.name, profile.host, profile.port),
            "info",
            false,
        );

        let mut ftp = open_ftp_connection(&profile)?;

        // Phase A: Expand directories into a flat queue of (remote_file, base_remote_dir)
        let mut queue: Vec<(String, String)> = Vec::new();
        let mut visited_dirs = HashSet::new();

        for item in &items {
            if cancel.load(Ordering::SeqCst) {
                break;
            }
            let norm_item = normalize_ftp_path(&item.full_path);
            let base_dir = parent_ftp_dir(&norm_item);

            if !item.is_dir {
                queue.push((norm_item, base_dir));
                continue;
            }

            let mut stack = vec![norm_item.clone()];
            while let Some(dir_path) = stack.pop() {
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                if !visited_dirs.insert(dir_path.clone()) {
                    continue;
                }
                emit_progress(
                    &app,
                    "download",
                    &profile.name,
                    0,
                    queue.len().max(1),
                    &dir_path,
                    &format!("[{}] Đang quét thư mục {dir_path}...", profile.name),
                    "info",
                    false,
                );
                let entries = match list_ftp_entries(&mut ftp, &dir_path) {
                    Ok(list) => list,
                    Err(e) => {
                        emit_progress(
                            &app,
                            "download",
                            &profile.name,
                            0,
                            queue.len().max(1),
                            &dir_path,
                            &format!("[{}] Bỏ qua thư mục {dir_path}: {e}", profile.name),
                            "warn",
                            false,
                        );
                        continue;
                    }
                };
                for entry in entries {
                    let name = entry.name().to_string();
                    let child_path = if dir_path == "/" {
                        format!("/{name}")
                    } else {
                        format!("{dir_path}/{name}")
                    };
                    if entry.is_directory() {
                        stack.push(child_path);
                    } else if entry.is_file() {
                        queue.push((child_path, base_dir.clone()));
                    }
                }
            }
        }

        // Phase B: Download files via .part staging
        let total_files = queue.len();
        let mut downloaded = 0usize;
        let mut skipped = 0usize;
        let mut failed = 0usize;
        let mut total_bytes = 0u64;
        let mut errors = Vec::new();

        for (idx, (remote_file, base_dir)) in queue.into_iter().enumerate() {
            if cancel.load(Ordering::SeqCst) {
                break;
            }
            let current = idx + 1;
            let local_target = match build_local_download_path(&dest_root, &base_dir, &remote_file) {
                Ok(p) => p,
                Err(e) => {
                    failed += 1;
                    errors.push(e.clone());
                    emit_progress(&app, "download", &profile.name, current, total_files, &remote_file, &e, "error", false);
                    continue;
                }
            };

            if !overwrite && local_target.exists() {
                skipped += 1;
                emit_progress(
                    &app,
                    "download",
                    &profile.name,
                    current,
                    total_files,
                    &remote_file,
                    &format!("Bỏ qua (đã tồn tại): {}", local_target.display()),
                    "info",
                    false,
                );
                continue;
            }

            if let Some(parent) = local_target.parent() {
                if let Err(e) = fs::create_dir_all(parent) {
                    failed += 1;
                    let msg = format!("Lỗi tạo thư mục '{}': {e}", parent.display());
                    errors.push(msg.clone());
                    emit_progress(&app, "download", &profile.name, current, total_files, &remote_file, &msg, "error", false);
                    continue;
                }
            }

            emit_progress(
                &app,
                "download",
                &profile.name,
                current,
                total_files,
                &remote_file,
                &format!("Đang tải ({current}/{total_files}): {remote_file}"),
                "info",
                false,
            );

            let part_path = PathBuf::from(format!("{}.part", local_target.to_string_lossy()));
            let mut bytes_written = 0u64;
            let cancel_ref = cancel.clone();

            let retr_res = ftp.retr(&remote_file, |stream| {
                let mut file = fs::File::create(&part_path).map_err(|e| {
                    suppaftp::FtpError::ConnectionError(std::io::Error::new(
                        std::io::ErrorKind::Other,
                        e,
                    ))
                })?;
                let mut buf = [0u8; 65536];
                loop {
                    if cancel_ref.load(Ordering::SeqCst) {
                        return Err(suppaftp::FtpError::ConnectionError(std::io::Error::new(
                            std::io::ErrorKind::Interrupted,
                            "Cancelled by user",
                        )));
                    }
                    let n = stream
                        .read(&mut buf)
                        .map_err(suppaftp::FtpError::ConnectionError)?;
                    if n == 0 {
                        break;
                    }
                    file.write_all(&buf[..n])
                        .map_err(suppaftp::FtpError::ConnectionError)?;
                    bytes_written += n as u64;
                }
                Ok(())
            });

            match retr_res {
                Ok(_) => {
                    if local_target.exists() {
                        let _ = fs::remove_file(&local_target);
                    }
                    if let Err(e) = fs::rename(&part_path, &local_target) {
                        let _ = fs::remove_file(&part_path);
                        failed += 1;
                        let msg = format!("Lỗi lưu file '{}': {e}", local_target.display());
                        errors.push(msg.clone());
                        emit_progress(&app, "download", &profile.name, current, total_files, &remote_file, &msg, "error", false);
                    } else {
                        downloaded += 1;
                        total_bytes += bytes_written;
                        emit_progress(
                            &app,
                            "download",
                            &profile.name,
                            current,
                            total_files,
                            &remote_file,
                            &format!("Đã tải xong: {}", local_target.display()),
                            "success",
                            false,
                        );
                    }
                }
                Err(e) => {
                    let _ = fs::remove_file(&part_path);
                    if !cancel.load(Ordering::SeqCst) {
                        failed += 1;
                        let msg = format!("Lỗi tải '{remote_file}': {e}");
                        errors.push(msg.clone());
                        emit_progress(&app, "download", &profile.name, current, total_files, &remote_file, &msg, "error", false);
                    }
                }
            }
        }

        let _ = ftp.quit();
        let was_cancelled = cancel.load(Ordering::SeqCst);
        emit_progress(
            &app,
            "download",
            &profile.name,
            total_files,
            total_files,
            "",
            &format!("Hoàn tất tải xuống! Thành công: {downloaded}, Bỏ qua: {skipped}, Lỗi: {failed}"),
            if failed > 0 { "warn" } else { "success" },
            true,
        );

        Ok(FtpDownloadSummary {
            total_files,
            downloaded,
            skipped,
            failed,
            total_bytes,
            cancelled: was_cancelled,
            local_dest_dir: dest_root.to_string_lossy().to_string(),
            errors,
        })
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

// ── Unit Tests ─────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_dpapi_roundtrip() {
        let secret = "MySuperSecretFtpPass!@#2026";
        let encrypted = dpapi_protect(secret).expect("dpapi_protect failed");
        assert!(encrypted.starts_with(DPAPI_PREFIX));
        assert_ne!(encrypted, secret);
        let decrypted = dpapi_unprotect(&encrypted).expect("dpapi_unprotect failed");
        assert_eq!(decrypted, secret);
    }

    #[test]
    fn test_date_filter_rule() {
        let today = NaiveDate::from_ymd_opt(2026, 5, 10).unwrap();
        let mod_day_9 = NaiveDate::from_ymd_opt(2026, 5, 9).unwrap();
        let mod_day_8 = NaiveDate::from_ymd_opt(2026, 5, 8).unwrap();

        // retention_days = 1 => 2026-05-09 + 1 = 2026-05-10 => NOT > 2026-05-10 (false)
        assert!(!is_file_eligible_for_cleanup(
            mod_day_9, today, 1, 2_000_000, 0.0, "app.log", "/logs/app.log", "", ""
        ));
        // 2026-05-08 + 1 = 2026-05-09 < 2026-05-10 => true
        assert!(is_file_eligible_for_cleanup(
            mod_day_8, today, 1, 2_000_000, 0.0, "app.log", "/logs/app.log", "", ""
        ));
        // Exclude wildcard match => false
        assert!(!is_file_eligible_for_cleanup(
            mod_day_8, today, 1, 2_000_000, 0.0, "important.bak", "/logs/important.bak", "*.bak;keep", ""
        ));
        // Include extension filter => only .log allowed
        assert!(!is_file_eligible_for_cleanup(
            mod_day_8, today, 1, 2_000_000, 0.0, "data.txt", "/logs/data.txt", "", ".log;.gz"
        ));
        // MinFileSizeMb = 5.0 MB => 2MB file excluded
        assert!(!is_file_eligible_for_cleanup(
            mod_day_8, today, 1, 2 * 1024 * 1024, 5.0, "app.log", "/logs/app.log", "", ""
        ));
    }

    #[test]
    fn test_deduplicate_and_retention_override() {
        let deduped = deduplicate_remote_paths(&[
            "/logs/2026/".to_string(),
            "/logs".to_string(),
            "/backups/db".to_string(),
        ]);
        assert_eq!(deduped, vec!["/logs".to_string(), "/backups/db".to_string()]);

        let mut overrides = HashMap::new();
        overrides.insert("/logs/2026".to_string(), 7);
        let profile = FtpSiteProfile {
            id: "1".to_string(),
            name: "Test".to_string(),
            host: "127.0.0.1".to_string(),
            port: 21,
            encryption_mode: "Plain".to_string(),
            username: "u".to_string(),
            password: "p".to_string(),
            use_proxy: false,
            proxy_host: String::new(),
            proxy_port: 8080,
            proxy_user: String::new(),
            proxy_password: String::new(),
            remote_paths: vec!["/logs".to_string()],
            remote_path_retention_days: overrides,
            retention_days: 1,
            exclude_patterns: String::new(),
            include_extensions: String::new(),
            min_file_size_mb: 0.0,
            enable_backup: true,
            local_backup_path: String::new(),
        };

        assert_eq!(resolve_retention_days(&profile, "/logs/2026/", 1), 7);
        assert_eq!(resolve_retention_days(&profile, "/logs/other", 1), 1);
    }

    #[test]
    fn test_import_workmanagement_config_json() {
        let sample = r#"{
            "FtpSettings": {
                "Profiles": [
                    {
                        "Name": "Prod Logs",
                        "Host": "ftp.example.com",
                        "Port": 21,
                        "EncryptionMode": 1,
                        "Username": "deploy",
                        "Password": "plain-password",
                        "UseProxy": true,
                        "ProxyHost": "10.0.0.1",
                        "ProxyPort": 3128,
                        "RemotePaths": ["/var/log/"],
                        "RemotePathRetentionDays": { "/var/log/": 3 },
                        "RetentionDays": 1,
                        "ExcludePatterns": "*.keep",
                        "IncludeExtensions": ".log",
                        "MinFileSizeMb": 1.5,
                        "EnableBackup": true,
                        "LocalBackupPath": "D:\\Backups"
                    }
                ]
            }
        }"#;
        let imported = parse_workmanagement_config_json(sample).expect("parse failed");
        assert_eq!(imported.len(), 1);
        assert_eq!(imported[0].name, "Prod Logs");
        assert_eq!(imported[0].encryption_mode, "Explicit");
        assert_eq!(imported[0].remote_paths, vec!["/var/log"]);
        assert_eq!(imported[0].remote_path_retention_days.get("/var/log"), Some(&3));
        assert!(imported[0].use_proxy);
        assert_eq!(imported[0].proxy_port, 3128);
    }

    #[test]
    fn test_build_local_download_path() {
        let dest = Path::new("D:\\Downloads");

        let single = build_local_download_path(dest, "/logs", "/logs/app.log").unwrap();
        assert_eq!(single, PathBuf::from("D:\\Downloads").join("app.log"));

        let nested =
            build_local_download_path(dest, "/logs", "/logs/2026/05/a.txt").unwrap();
        assert_eq!(
            nested,
            PathBuf::from("D:\\Downloads")
                .join("2026")
                .join("05")
                .join("a.txt")
        );

        let traversal = build_local_download_path(dest, "/logs", "/logs/../secret.txt");
        assert!(traversal.is_err());
    }
}
