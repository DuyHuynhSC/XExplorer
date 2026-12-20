use crate::models::{
    BackupFileInfo, EnvPathItem, EnvSaveResult, EnvSnapshot, EnvVarChange, EnvVarEntry, HashResult,
    HostsEntry, HostsFileData, HostsSaveResult, PortEntry,
};
use chrono::{DateTime, Local};
use md5::Md5;
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use sha2::{Digest, Sha256, Sha512};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const HOSTS_FILE_PATH: &str = r"C:\Windows\System32\drivers\etc\hosts";

fn new_hidden_cmd(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn ps_escape_single_quoted(s: &str) -> String {
    s.replace('\'', "''")
}

fn ensure_backup_dir() -> Result<PathBuf, String> {
    let docs = dirs::document_dir()
        .ok_or_else(|| "Không tìm thấy thư mục Documents".to_string())?;
    let dir = docs.join("XExplorer_DevKit_Backup");
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục backup: {}", e))?;
    }
    Ok(dir)
}

fn list_backups_with_prefix(prefix: &str, ext: &str) -> Result<Vec<BackupFileInfo>, String> {
    let dir = ensure_backup_dir()?;
    let mut items = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|e| format!("Lỗi đọc thư mục backup: {}", e))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_string();
        if !name.starts_with(prefix) || !name.ends_with(ext) {
            continue;
        }
        let meta = entry.metadata().ok();
        let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified_display = meta
            .and_then(|m| m.modified().ok())
            .map(|t| {
                let dt: DateTime<Local> = t.into();
                dt.format("%Y-%m-%d %H:%M:%S").to_string()
            })
            .unwrap_or_default();
        items.push(BackupFileInfo {
            name,
            path: path.to_string_lossy().to_string(),
            modified_display,
            size_bytes,
        });
    }
    items.sort_by(|a, b| b.name.cmp(&a.name));
    Ok(items)
}

// ── Environment Variables & PATH ───────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
struct EnvBackupFile {
    scope: String,
    created_at: String,
    vars: Vec<EnvVarEntry>,
}

#[cfg(windows)]
fn to_wide_null(s: &str) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    std::ffi::OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(windows)]
fn read_registry_env_vars(scope: &str) -> Result<Vec<EnvVarEntry>, String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{ERROR_NO_MORE_ITEMS, ERROR_SUCCESS};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
        KEY_READ, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE,
    };

    let (root, subkey): (HKEY, &str) = if scope == "system" {
        (
            HKEY_LOCAL_MACHINE,
            r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
        )
    } else {
        (HKEY_CURRENT_USER, "Environment")
    };

    let subkey_w = to_wide_null(subkey);
    let mut hkey = HKEY::default();
    let open_status = unsafe {
        RegOpenKeyExW(
            root,
            PCWSTR(subkey_w.as_ptr()),
            0,
            KEY_READ,
            &mut hkey,
        )
    };
    if open_status != ERROR_SUCCESS {
        return Err(format!(
            "Không mở được Registry {} ({:?})",
            subkey, open_status
        ));
    }

    let mut vars = Vec::new();
    let mut index = 0u32;
    loop {
        let mut name_buf = vec![0u16; 1024];
        let mut name_len = name_buf.len() as u32;
        let mut data_buf = vec![0u8; 65536];
        let mut data_len = data_buf.len() as u32;
        let mut val_type = REG_VALUE_TYPE::default();

        let status = unsafe {
            RegEnumValueW(
                hkey,
                index,
                windows::core::PWSTR(name_buf.as_mut_ptr()),
                &mut name_len,
                None,
                Some(&mut val_type.0),
                Some(data_buf.as_mut_ptr()),
                Some(&mut data_len),
            )
        };

        if status == ERROR_NO_MORE_ITEMS {
            break;
        }
        if status != ERROR_SUCCESS {
            index += 1;
            continue;
        }

        let name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
        if val_type == REG_SZ || val_type == REG_EXPAND_SZ {
            let u16_slice: Vec<u16> = data_buf[..data_len as usize]
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .collect();
            let trimmed_len = u16_slice
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(u16_slice.len());
            let value = String::from_utf16_lossy(&u16_slice[..trimmed_len]);
            vars.push(EnvVarEntry {
                name,
                value,
                scope: scope.to_string(),
                is_expand_sz: val_type == REG_EXPAND_SZ,
            });
        }

        index += 1;
    }

    unsafe {
        let _ = RegCloseKey(hkey);
    }

    vars.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(vars)
}

#[cfg(not(windows))]
fn read_registry_env_vars(_scope: &str) -> Result<Vec<EnvVarEntry>, String> {
    Ok(Vec::new())
}

fn expand_env_placeholders(raw: &str, env_map: &HashMap<String, String>) -> String {
    let mut out = String::with_capacity(raw.len());
    let chars: Vec<char> = raw.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '%' {
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == '%') {
                let end = i + 1 + rel_end;
                let var_name: String = chars[i + 1..end].iter().collect();
                if !var_name.is_empty() {
                    let key = var_name.to_ascii_lowercase();
                    if let Some(val) = env_map.get(&key) {
                        out.push_str(val);
                    } else if let Ok(sys_val) = std::env::var(&var_name) {
                        out.push_str(&sys_val);
                    } else {
                        out.push('%');
                        out.push_str(&var_name);
                        out.push('%');
                    }
                    i = end + 1;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

pub fn analyze_path_items(raw_path: &str, env_map: &HashMap<String, String>) -> Vec<EnvPathItem> {
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for segment in raw_path.split(';') {
        let raw = segment.trim();
        if raw.is_empty() {
            continue;
        }
        let expanded = expand_env_placeholders(raw, env_map);
        let norm_key = raw
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_ascii_lowercase();
        let is_duplicate = !seen.insert(norm_key);
        let exists = Path::new(&expanded).exists();
        items.push(EnvPathItem {
            raw: raw.to_string(),
            expanded,
            exists,
            is_duplicate,
        });
    }
    items
}

#[cfg(windows)]
fn broadcast_setting_change_env() -> bool {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE,
    };

    let env_w = to_wide_null("Environment");
    let res = unsafe {
        SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            WPARAM(0),
            LPARAM(env_w.as_ptr() as isize),
            SMTO_ABORTIFHUNG,
            3000,
            None,
        )
    };
    res.0 != 0
}

#[cfg(not(windows))]
fn broadcast_setting_change_env() -> bool {
    false
}

#[cfg(windows)]
fn apply_user_env_changes(changes: &[EnvVarChange]) -> Result<(usize, usize), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_SET_VALUE, REG_EXPAND_SZ, REG_SZ,
    };

    let subkey_w = to_wide_null("Environment");
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey_w.as_ptr()),
            0,
            KEY_SET_VALUE,
            &mut hkey,
        )
    };
    if status != ERROR_SUCCESS {
        return Err(format!("Không mở được HKCU\\Environment để ghi ({:?})", status));
    }

    let mut updated = 0usize;
    let mut deleted = 0usize;
    let mut first_err: Option<String> = None;

    for ch in changes {
        let name = ch.name.trim();
        if name.is_empty() {
            continue;
        }
        let name_w = to_wide_null(name);
        match &ch.value {
            Some(val) => {
                let wide = to_wide_null(val);
                let bytes: Vec<u8> = wide.iter().flat_map(|u| u.to_le_bytes()).collect();
                let reg_type = if ch.is_expand_sz || val.contains('%') {
                    REG_EXPAND_SZ
                } else {
                    REG_SZ
                };
                let st = unsafe {
                    RegSetValueExW(
                        hkey,
                        PCWSTR(name_w.as_ptr()),
                        0,
                        reg_type,
                        Some(&bytes),
                    )
                };
                if st == ERROR_SUCCESS {
                    updated += 1;
                } else if first_err.is_none() {
                    first_err = Some(format!("Lỗi ghi biến {}: {:?}", name, st));
                }
            }
            None => {
                let st = unsafe { RegDeleteValueW(hkey, PCWSTR(name_w.as_ptr())) };
                if st == ERROR_SUCCESS || st == ERROR_FILE_NOT_FOUND {
                    deleted += 1;
                } else if first_err.is_none() {
                    first_err = Some(format!("Lỗi xóa biến {}: {:?}", name, st));
                }
            }
        }
    }

    unsafe {
        let _ = RegCloseKey(hkey);
    }

    if let Some(err) = first_err {
        return Err(err);
    }
    Ok((updated, deleted))
}

#[cfg(windows)]
fn apply_system_env_changes_uac(changes: &[EnvVarChange]) -> Result<(usize, usize), String> {
    let mut script = String::from(
        "$ErrorActionPreference = 'Stop'\n\
         $key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', $true)\n\
         if ($null -eq $key) { throw 'Cannot open HKLM Environment key' }\n",
    );

    let mut updated = 0usize;
    let mut deleted = 0usize;
    for ch in changes {
        let name = ch.name.trim();
        if name.is_empty() {
            continue;
        }
        let esc_name = ps_escape_single_quoted(name);
        match &ch.value {
            Some(val) => {
                let esc_val = ps_escape_single_quoted(val);
                let kind = if ch.is_expand_sz || val.contains('%') {
                    "ExpandString"
                } else {
                    "String"
                };
                script.push_str(&format!(
                    "$key.SetValue('{esc_name}', '{esc_val}', [Microsoft.Win32.RegistryValueKind]::{kind})\n"
                ));
                updated += 1;
            }
            None => {
                script.push_str(&format!(
                    "try {{ $key.DeleteValue('{esc_name}', $false) }} catch {{}}\n"
                ));
                deleted += 1;
            }
        }
    }

    script.push_str(
        "$key.Close()\n\
         Add-Type -Namespace Win32 -Name NativeMethods -MemberDefinition '[DllImport(\"user32.dll\", SetLastError=true, CharSet=CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);'\n\
         $res = [UIntPtr]::Zero\n\
         [void][Win32.NativeMethods]::SendMessageTimeout([IntPtr]0xffff, 0x001A, [UIntPtr]::Zero, 'Environment', 2, 3000, [ref]$res)\n",
    );

    let ts = Local::now().format("%Y%m%d_%H%M%S_%3f");
    let script_path = std::env::temp_dir().join(format!("xexplorer_env_{}.ps1", ts));
    let mut bom_bytes = vec![0xEFu8, 0xBB, 0xBF];
    bom_bytes.extend_from_slice(script.as_bytes());
    fs::write(&script_path, bom_bytes)
        .map_err(|e| format!("Không tạo được script UAC: {}", e))?;

    let esc_script = ps_escape_single_quoted(&script_path.to_string_lossy());
    let launcher = format!(
        "$p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File','{esc_script}') -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode"
    );

    let output = new_hidden_cmd("powershell")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &launcher])
        .output();

    let _ = fs::remove_file(&script_path);

    let output = output.map_err(|e| format!("Không chạy được PowerShell UAC: {}", e))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Người dùng đã hủy UAC hoặc cập nhật System Environment thất bại".to_string()
        } else {
            format!("Lỗi cập nhật System Environment: {}", stderr)
        });
    }

    Ok((updated, deleted))
}

#[tauri::command]
pub async fn devkit_load_env() -> Result<EnvSnapshot, String> {
    tokio::task::spawn_blocking(|| {
        let user_vars = read_registry_env_vars("user")?;
        let system_vars = read_registry_env_vars("system")?;

        let mut env_map = HashMap::new();
        for v in &system_vars {
            env_map.insert(v.name.to_ascii_lowercase(), v.value.clone());
        }
        for v in &user_vars {
            env_map.insert(v.name.to_ascii_lowercase(), v.value.clone());
        }

        let user_path_raw = user_vars
            .iter()
            .find(|v| v.name.eq_ignore_ascii_case("Path"))
            .map(|v| v.value.as_str())
            .unwrap_or("");
        let system_path_raw = system_vars
            .iter()
            .find(|v| v.name.eq_ignore_ascii_case("Path"))
            .map(|v| v.value.as_str())
            .unwrap_or("");

        let user_path_items = analyze_path_items(user_path_raw, &env_map);
        let system_path_items = analyze_path_items(system_path_raw, &env_map);

        Ok(EnvSnapshot {
            user_vars,
            system_vars,
            user_path_items,
            system_path_items,
        })
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
pub async fn devkit_save_env(
    scope: String,
    changes: Vec<EnvVarChange>,
) -> Result<EnvSaveResult, String> {
    tokio::task::spawn_blocking(move || {
        let norm_scope = if scope.eq_ignore_ascii_case("system") {
            "system".to_string()
        } else {
            "user".to_string()
        };

        if changes.is_empty() {
            return Err("Không có thay đổi nào để lưu".to_string());
        }

        // Auto backup current scope before writing
        let current_vars = read_registry_env_vars(&norm_scope)?;
        let backup_dir = ensure_backup_dir()?;
        let ts = Local::now().format("%Y%m%d_%H%M%S");
        let backup_path = backup_dir.join(format!("env_backup_{}_{}.json", norm_scope, ts));
        let backup_payload = EnvBackupFile {
            scope: norm_scope.clone(),
            created_at: Local::now().to_rfc3339(),
            vars: current_vars,
        };
        let json = serde_json::to_string_pretty(&backup_payload)
            .map_err(|e| format!("Lỗi serialize backup: {}", e))?;
        fs::write(&backup_path, json).map_err(|e| format!("Lỗi ghi file backup: {}", e))?;

        #[cfg(windows)]
        let (updated, deleted, broadcasted) = if norm_scope == "system" {
            let (u, d) = apply_system_env_changes_uac(&changes)?;
            (u, d, true)
        } else {
            let (u, d) = apply_user_env_changes(&changes)?;
            let bc = broadcast_setting_change_env();
            (u, d, bc)
        };

        #[cfg(not(windows))]
        let (updated, deleted, broadcasted) = (0usize, 0usize, false);

        Ok(EnvSaveResult {
            scope: norm_scope.clone(),
            updated,
            deleted,
            backup_path: backup_path.to_string_lossy().to_string(),
            broadcasted,
            message: format!(
                "Đã lưu {} Env ({} cập nhật, {} xóa) và tạo backup tự động.",
                if norm_scope == "system" { "System" } else { "User" },
                updated,
                deleted
            ),
        })
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
pub async fn devkit_list_env_backups() -> Result<Vec<BackupFileInfo>, String> {
    tokio::task::spawn_blocking(|| list_backups_with_prefix("env_backup_", ".json"))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
pub async fn devkit_restore_env_backup(backup_path: String) -> Result<EnvSaveResult, String> {
    let raw = fs::read_to_string(&backup_path)
        .map_err(|e| format!("Không đọc được file backup: {}", e))?;
    let parsed: EnvBackupFile =
        serde_json::from_str(&raw).map_err(|e| format!("File backup không hợp lệ: {}", e))?;

    let current = read_registry_env_vars(&parsed.scope)?;
    let backup_names: HashSet<String> = parsed
        .vars
        .iter()
        .map(|v| v.name.to_ascii_lowercase())
        .collect();

    let mut changes: Vec<EnvVarChange> = parsed
        .vars
        .iter()
        .map(|v| EnvVarChange {
            name: v.name.clone(),
            value: Some(v.value.clone()),
            is_expand_sz: v.is_expand_sz,
        })
        .collect();

    for cur in current {
        if !backup_names.contains(&cur.name.to_ascii_lowercase()) {
            changes.push(EnvVarChange {
                name: cur.name,
                value: None,
                is_expand_sz: false,
            });
        }
    }

    devkit_save_env(parsed.scope, changes).await
}

// ── Port Monitor & Killer ──────────────────────────────────────────

pub fn is_protected_process(pid: u32, name: &str) -> bool {
    if pid == 0 || pid == 4 || pid == std::process::id() {
        return true;
    }
    let clean_lower = name.trim().to_ascii_lowercase();
    let clean = clean_lower.strip_suffix(".exe").unwrap_or(&clean_lower);
    matches!(
        clean,
        "system"
            | "idle"
            | "system idle process"
            | "registry"
            | "smss"
            | "csrss"
            | "wininit"
            | "services"
            | "lsass"
            | "winlogon"
            | "svchost"
            | "dwm"
            | "explorer"
            | "fontdrvhost"
            | "memory compression"
            | "xexplorer"
    )
}

fn split_host_port(addr: &str) -> Option<(String, u16)> {
    let trimmed = addr.trim();
    if trimmed.is_empty() || trimmed == "*:*" {
        return None;
    }
    let idx = trimmed.rfind(':')?;
    let host = &trimmed[..idx];
    let port_str = &trimmed[idx + 1..];
    let port = port_str.parse::<u16>().ok()?;
    Some((host.to_string(), port))
}

#[derive(Debug, Deserialize)]
struct Win32ProcessRow {
    #[serde(rename = "ProcessId")]
    process_id: u32,
    #[serde(rename = "Name")]
    name: Option<String>,
    #[serde(rename = "ExecutablePath")]
    executable_path: Option<String>,
    #[serde(rename = "CommandLine")]
    command_line: Option<String>,
}

fn fetch_process_metadata_map() -> HashMap<u32, (String, String, String)> {
    let mut map = HashMap::new();
    let ps_cmd = "Get-CimInstance Win32_Process | Select-Object ProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress";
    let Ok(output) = new_hidden_cmd("powershell")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_cmd])
        .output()
    else {
        return map;
    };

    if !output.status.success() {
        return map;
    }

    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() {
        return map;
    }

    let rows: Vec<Win32ProcessRow> = if text.starts_with('[') {
        serde_json::from_str(&text).unwrap_or_default()
    } else if text.starts_with('{') {
        serde_json::from_str::<Win32ProcessRow>(&text)
            .map(|r| vec![r])
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    for r in rows {
        map.insert(
            r.process_id,
            (
                r.name.unwrap_or_default(),
                r.executable_path.unwrap_or_default(),
                r.command_line.unwrap_or_default(),
            ),
        );
    }
    map
}

#[tauri::command]
pub async fn devkit_list_ports() -> Result<Vec<PortEntry>, String> {
    tokio::task::spawn_blocking(|| {
        let output = new_hidden_cmd("netstat")
            .args(["-ano"])
            .output()
            .map_err(|e| format!("Không chạy được netstat: {}", e))?;

        if !output.status.success() {
            return Err("Lệnh netstat trả về lỗi".to_string());
        }

        let proc_map = fetch_process_metadata_map();
        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut entries = Vec::new();
        let mut seen = HashSet::new();

        for line in stdout.lines() {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() < 4 {
                continue;
            }
            let proto = parts[0].to_ascii_uppercase();
            if proto != "TCP" && proto != "UDP" {
                continue;
            }

            let (local_addr, local_port) = match split_host_port(parts[1]) {
                Some(v) => v,
                None => continue,
            };

            let (remote_address, state, pid) = if proto == "TCP" {
                if parts.len() < 5 {
                    continue;
                }
                let pid = match parts[4].parse::<u32>() {
                    Ok(p) => p,
                    Err(_) => continue,
                };
                (parts[2].to_string(), parts[3].to_string(), pid)
            } else {
                let pid = match parts[parts.len() - 1].parse::<u32>() {
                    Ok(p) => p,
                    Err(_) => continue,
                };
                (parts[2].to_string(), String::new(), pid)
            };

            let dedup_key = format!("{}:{}:{}:{}:{}", proto, local_addr, local_port, state, pid);
            if !seen.insert(dedup_key) {
                continue;
            }

            let (process_name, executable_path, command_line) = proc_map
                .get(&pid)
                .cloned()
                .unwrap_or_else(|| {
                    if pid == 0 {
                        ("System Idle Process".to_string(), String::new(), String::new())
                    } else if pid == 4 {
                        ("System".to_string(), String::new(), String::new())
                    } else {
                        (format!("PID {}", pid), String::new(), String::new())
                    }
                });

            let is_protected = is_protected_process(pid, &process_name);
            entries.push(PortEntry {
                protocol: proto,
                local_address: local_addr,
                local_port,
                remote_address,
                state,
                pid,
                process_name,
                executable_path,
                command_line,
                is_protected,
            });
        }

        entries.sort_by(|a, b| {
            a.local_port
                .cmp(&b.local_port)
                .then_with(|| a.protocol.cmp(&b.protocol))
                .then_with(|| a.pid.cmp(&b.pid))
        });
        Ok(entries)
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

fn resolve_process_name_by_pid(pid: u32) -> String {
    let filter = format!("PID eq {}", pid);
    let Ok(out) = new_hidden_cmd("tasklist")
        .args(["/FI", &filter, "/FO", "CSV", "/NH"])
        .output()
    else {
        return String::new();
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let first_line = text.lines().next().unwrap_or("").trim();
    if first_line.starts_with('"') {
        if let Some(rest) = first_line.strip_prefix('"') {
            if let Some(end_q) = rest.find('"') {
                return rest[..end_q].to_string();
            }
        }
    }
    String::new()
}

fn is_pid_alive(pid: u32) -> bool {
    let filter = format!("PID eq {}", pid);
    let Ok(out) = new_hidden_cmd("tasklist")
        .args(["/FI", &filter, "/FO", "CSV", "/NH"])
        .output()
    else {
        return false;
    };
    let text = String::from_utf8_lossy(&out.stdout);
    text.contains(&format!("\"{}\"", pid))
}

#[tauri::command]
pub async fn devkit_kill_port_process(pid: u32, kill_tree: bool) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let proc_name = resolve_process_name_by_pid(pid);
        if is_protected_process(pid, &proc_name) {
            return Err(format!(
                "Từ chối kill tiến trình hệ thống được bảo vệ: {} (PID {})",
                if proc_name.is_empty() {
                    "System"
                } else {
                    &proc_name
                },
                pid
            ));
        }

        let pid_str = pid.to_string();
        let mut args = vec!["/PID", &pid_str, "/F"];
        if kill_tree {
            args.push("/T");
        }

        let out = new_hidden_cmd("taskkill")
            .args(&args)
            .output()
            .map_err(|e| format!("Không chạy được taskkill: {}", e))?;

        if out.status.success() {
            return Ok(format!(
                "Đã dừng tiến trình {} (PID {}){}",
                if proc_name.is_empty() { "target" } else { &proc_name },
                pid,
                if kill_tree { " cùng các tiến trình con" } else { "" }
            ));
        }

        if !is_pid_alive(pid) {
            return Ok(format!("Tiến trình PID {} đã kết thúc.", pid));
        }

        // Retry once with UAC elevation
        let tree_flag = if kill_tree { ",'/T'" } else { "" };
        let launcher = format!(
            "$p = Start-Process -FilePath 'taskkill.exe' -ArgumentList @('/PID','{pid}','/F'{tree_flag}) -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode"
        );
        let uac_out = new_hidden_cmd("powershell")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &launcher])
            .output()
            .map_err(|e| format!("Không chạy được UAC taskkill: {}", e))?;

        if uac_out.status.success() || !is_pid_alive(pid) {
            Ok(format!(
                "Đã dừng tiến trình {} (PID {}) với quyền Administrator.",
                if proc_name.is_empty() { "target" } else { &proc_name },
                pid
            ))
        } else {
            let err_msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
            Err(if err_msg.is_empty() {
                format!("Không thể dừng tiến trình PID {}", pid)
            } else {
                err_msg
            })
        }
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

// ── Hosts File Editor ──────────────────────────────────────────────

pub fn parse_hosts_content(raw: &str) -> Vec<HostsEntry> {
    let mut entries = Vec::new();
    for (idx, line) in raw.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let (enabled, body) = if let Some(rest) = trimmed.strip_prefix('#') {
            (false, rest.trim())
        } else {
            (true, trimmed)
        };

        if body.is_empty() {
            continue;
        }

        let (main_part, comment) = if let Some(hash_pos) = body.find('#') {
            (
                body[..hash_pos].trim(),
                body[hash_pos + 1..].trim().to_string(),
            )
        } else {
            (body, String::new())
        };

        let tokens: Vec<&str> = main_part.split_whitespace().collect();
        if tokens.len() < 2 {
            continue;
        }

        // Only treat commented lines as disabled host entries if token[0] is a valid IP address
        if tokens[0].parse::<IpAddr>().is_err() {
            continue;
        }

        let ip = tokens[0].to_string();
        let hostnames = tokens[1..].join(" ");
        let line_number = idx + 1;

        entries.push(HostsEntry {
            id: format!("line-{}", line_number),
            enabled,
            ip,
            hostnames,
            comment,
            line_number,
        });
    }
    entries
}

#[tauri::command]
pub async fn devkit_read_hosts() -> Result<HostsFileData, String> {
    tokio::task::spawn_blocking(|| {
        let bytes = fs::read(HOSTS_FILE_PATH)
            .map_err(|e| format!("Không đọc được file hosts ({}): {}", HOSTS_FILE_PATH, e))?;
        let raw_content = String::from_utf8_lossy(&bytes).to_string();
        let entries = parse_hosts_content(&raw_content);
        Ok(HostsFileData {
            file_path: HOSTS_FILE_PATH.to_string(),
            raw_content,
            entries,
        })
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
pub async fn devkit_save_hosts(raw_content: String) -> Result<HostsSaveResult, String> {
    tokio::task::spawn_blocking(move || {
        let backup_dir = ensure_backup_dir()?;
        let ts = Local::now().format("%Y%m%d_%H%M%S");
        let backup_path = backup_dir.join(format!("hosts_backup_{}.txt", ts));

        if let Ok(existing) = fs::read(HOSTS_FILE_PATH) {
            fs::write(&backup_path, existing)
                .map_err(|e| format!("Không tạo được backup file hosts: {}", e))?;
        } else {
            fs::write(&backup_path, "")
                .map_err(|e| format!("Không tạo được backup file hosts: {}", e))?;
        }

        let temp_hosts = std::env::temp_dir().join(format!("xexplorer_hosts_{}.tmp", ts));
        let normalized = raw_content.replace("\r\n", "\n").replace('\n', "\r\n");
        fs::write(&temp_hosts, normalized.as_bytes())
            .map_err(|e| format!("Không ghi được file tạm hosts: {}", e))?;

        let script_path = std::env::temp_dir().join(format!("xexplorer_hosts_{}.ps1", ts));
        let esc_tmp = ps_escape_single_quoted(&temp_hosts.to_string_lossy());
        let esc_dst = ps_escape_single_quoted(HOSTS_FILE_PATH);
        let ps_script = format!(
            "$ErrorActionPreference = 'Stop'\n\
             Copy-Item -LiteralPath '{esc_tmp}' -Destination '{esc_dst}' -Force\n\
             ipconfig /flushdns | Out-Null\n"
        );
        let mut bom_bytes = vec![0xEFu8, 0xBB, 0xBF];
        bom_bytes.extend_from_slice(ps_script.as_bytes());
        fs::write(&script_path, bom_bytes)
            .map_err(|e| format!("Không tạo được script UAC hosts: {}", e))?;

        let esc_script = ps_escape_single_quoted(&script_path.to_string_lossy());
        let launcher = format!(
            "$p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File','{esc_script}') -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode"
        );

        let output = new_hidden_cmd("powershell")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &launcher])
            .output();

        let _ = fs::remove_file(&temp_hosts);
        let _ = fs::remove_file(&script_path);

        let output = output.map_err(|e| format!("Không chạy được PowerShell UAC: {}", e))?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "Người dùng đã hủy UAC hoặc ghi file hosts thất bại".to_string()
            } else {
                format!("Lỗi ghi file hosts: {}", err)
            });
        }

        Ok(HostsSaveResult {
            backup_path: backup_path.to_string_lossy().to_string(),
            dns_flushed: true,
            message: "Đã lưu file hosts (kèm backup tự động) và chạy ipconfig /flushdns thành công."
                .to_string(),
        })
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
pub async fn devkit_list_hosts_backups() -> Result<Vec<BackupFileInfo>, String> {
    tokio::task::spawn_blocking(|| list_backups_with_prefix("hosts_backup_", ".txt"))
        .await
        .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
pub async fn devkit_restore_hosts_backup(backup_path: String) -> Result<HostsSaveResult, String> {
    let raw = fs::read_to_string(&backup_path)
        .map_err(|e| format!("Không đọc được backup hosts: {}", e))?;
    devkit_save_hosts(raw).await
}

// ── Hash & Text File Utilities ─────────────────────────────────────

fn bytes_to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        s.push(HEX[(b >> 4) as usize] as char);
        s.push(HEX[(b & 0x0f) as usize] as char);
    }
    s
}

pub fn compute_hash_from_bytes(data: &[u8]) -> HashResult {
    let md5_res = Md5::digest(data);
    let sha1_res = Sha1::digest(data);
    let sha256_res = Sha256::digest(data);
    let sha512_res = Sha512::digest(data);
    HashResult {
        md5: bytes_to_hex(&md5_res),
        sha1: bytes_to_hex(&sha1_res),
        sha256: bytes_to_hex(&sha256_res),
        sha512: bytes_to_hex(&sha512_res),
        byte_length: data.len() as u64,
    }
}

#[tauri::command]
pub fn devkit_hash_text(text: String) -> HashResult {
    compute_hash_from_bytes(text.as_bytes())
}

#[tauri::command]
pub async fn devkit_hash_file(path: String) -> Result<HashResult, String> {
    tokio::task::spawn_blocking(move || {
        let file = File::open(&path).map_err(|e| format!("Không mở được file: {}", e))?;
        let mut reader = BufReader::new(file);
        let mut buf = [0u8; 65536];
        let mut md5_h = Md5::new();
        let mut sha1_h = Sha1::new();
        let mut sha256_h = Sha256::new();
        let mut sha512_h = Sha512::new();
        let mut total = 0u64;

        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| format!("Lỗi đọc file: {}", e))?;
            if n == 0 {
                break;
            }
            let chunk = &buf[..n];
            md5_h.update(chunk);
            sha1_h.update(chunk);
            sha256_h.update(chunk);
            sha512_h.update(chunk);
            total += n as u64;
        }

        Ok(HashResult {
            md5: bytes_to_hex(&md5_h.finalize()),
            sha1: bytes_to_hex(&sha1_h.finalize()),
            sha256: bytes_to_hex(&sha256_h.finalize()),
            sha512: bytes_to_hex(&sha512_h.finalize()),
            byte_length: total,
        })
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
pub async fn devkit_read_text_file(path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let meta = fs::metadata(&path).map_err(|e| format!("Không đọc được file: {}", e))?;
        if meta.len() > 20 * 1024 * 1024 {
            return Err("File quá lớn (> 20 MB)".to_string());
        }
        let bytes = fs::read(&path).map_err(|e| format!("Lỗi đọc file: {}", e))?;
        Ok(String::from_utf8_lossy(&bytes).to_string())
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
pub async fn devkit_write_text_file(path: String, content: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        fs::write(&path, content.as_bytes()).map_err(|e| format!("Lỗi ghi file: {}", e))
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_protected_process() {
        assert!(is_protected_process(0, "System Idle Process"));
        assert!(is_protected_process(4, "System"));
        assert!(is_protected_process(1234, "svchost.exe"));
        assert!(is_protected_process(5678, "LSASS.EXE"));
        assert!(is_protected_process(9999, "explorer.exe"));
        assert!(is_protected_process(2222, "xexplorer.exe"));
        assert!(!is_protected_process(8888, "node.exe"));
        assert!(!is_protected_process(7777, "dotnet.exe"));
    }

    #[test]
    fn test_parse_hosts_content() {
        let sample = "\
# Copyright (c) Microsoft Corp.
# This is a sample HOSTS file.

127.0.0.1 localhost # loopback
# 127.0.0.1 api.local test.local # disabled dev
::1 ip6-localhost
# just a normal comment with no ip
";
        let entries = parse_hosts_content(sample);
        assert_eq!(entries.len(), 3);

        assert!(entries[0].enabled);
        assert_eq!(entries[0].ip, "127.0.0.1");
        assert_eq!(entries[0].hostnames, "localhost");
        assert_eq!(entries[0].comment, "loopback");

        assert!(!entries[1].enabled);
        assert_eq!(entries[1].ip, "127.0.0.1");
        assert_eq!(entries[1].hostnames, "api.local test.local");
        assert_eq!(entries[1].comment, "disabled dev");

        assert!(entries[2].enabled);
        assert_eq!(entries[2].ip, "::1");
        assert_eq!(entries[2].hostnames, "ip6-localhost");
    }

    #[test]
    fn test_hash_text_known_vectors() {
        let empty = compute_hash_from_bytes(b"");
        assert_eq!(empty.md5, "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(empty.sha1, "da39a3ee5e6b4b0d3255bfef95601890afd80709");
        assert_eq!(
            empty.sha256,
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );

        let hello = compute_hash_from_bytes(b"hello");
        assert_eq!(hello.md5, "5d41402abc4b2a76b9719d911017c592");
        assert_eq!(hello.sha1, "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d");
        assert_eq!(
            hello.sha256,
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
        assert_eq!(hello.byte_length, 5);
    }

    #[test]
    fn test_analyze_path_items_duplicates() {
        let mut map = HashMap::new();
        map.insert("my_var".to_string(), "C:\\Windows".to_string());
        let raw = r"%MY_VAR%;C:\Windows\;C:\DefinitelyMissingFolderXYZ_123;;";
        let items = analyze_path_items(raw, &map);
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].expanded, "C:\\Windows");
        assert!(!items[0].is_duplicate);
        assert!(!items[1].is_duplicate); // raw %MY_VAR% vs C:\Windows\ have different raw keys
        assert!(!items[2].exists);

        let dup_raw = r"C:\Tools;c:\tools\;";
        let dup_items = analyze_path_items(dup_raw, &map);
        assert_eq!(dup_items.len(), 2);
        assert!(!dup_items[0].is_duplicate);
        assert!(dup_items[1].is_duplicate);
    }
}
