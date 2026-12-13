use std::process::Command;

use serde::Deserialize;
use tauri::{AppHandle, Emitter};

use crate::models::{
    AppUpdateItem, AppUpdatesReport, AppUpgradeProgress, DriverReport, DriverUpdateItem,
    InstalledDriverItem,
};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn slice_chars(s: &str, start: usize, end: Option<usize>) -> String {
    let chars: Vec<char> = s.chars().collect();
    if start >= chars.len() {
        return String::new();
    }
    let stop = end.unwrap_or(chars.len()).min(chars.len());
    if stop <= start {
        return String::new();
    }
    chars[start..stop].iter().collect::<String>().trim().to_string()
}

pub fn parse_winget_upgrade_output(raw: &str) -> Vec<AppUpdateItem> {
    let mut lines: Vec<String> = Vec::new();
    for line in raw.lines() {
        // Winget writes spinner frames separated by '\r'
        let clean = line.rsplit('\r').next().unwrap_or(line).trim_end();
        lines.push(clean.to_string());
    }

    let mut dash_idx = None;
    for (idx, line) in lines.iter().enumerate() {
        let trimmed = line.trim();
        if trimmed.len() >= 10 && trimmed.chars().all(|c| c == '-') {
            dash_idx = Some(idx);
            break;
        }
    }

    let Some(sep_idx) = dash_idx else {
        return Vec::new();
    };
    if sep_idx == 0 {
        return Vec::new();
    }

    let header = &lines[sep_idx - 1];
    let id_col = header.find("Id").map(|b| header[..b].chars().count());
    let ver_col = header.find("Version").map(|b| header[..b].chars().count());
    let avail_col = header.find("Available").map(|b| header[..b].chars().count());
    let src_col = header.find("Source").map(|b| header[..b].chars().count());

    let mut results = Vec::new();
    for line in lines.iter().skip(sep_idx + 1) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.ends_with("upgrades available.")
            || trimmed.ends_with("upgrade available.")
            || trimmed.starts_with("The following packages")
            || trimmed.contains("package(s) have version numbers")
        {
            continue;
        }

        if let (Some(c_id), Some(c_ver), Some(c_avail)) = (id_col, ver_col, avail_col) {
            let name = slice_chars(line, 0, Some(c_id));
            let id = slice_chars(line, c_id, Some(c_ver));
            let current_version = slice_chars(line, c_ver, Some(c_avail));
            let available_version = slice_chars(line, c_avail, src_col);
            let source = src_col
                .map(|c_s| slice_chars(line, c_s, None))
                .unwrap_or_default();

            if !id.is_empty() && !available_version.is_empty() && !id.contains(' ') {
                results.push(AppUpdateItem {
                    name,
                    id,
                    current_version,
                    available_version,
                    source,
                });
                continue;
            }
        }

        // Fallback: split by 2+ spaces
        let cols: Vec<&str> = trimmed
            .split("  ")
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();
        if cols.len() >= 4 {
            results.push(AppUpdateItem {
                name: cols[0].to_string(),
                id: cols[1].to_string(),
                current_version: cols[2].to_string(),
                available_version: cols[3].to_string(),
                source: cols.get(4).copied().unwrap_or("").to_string(),
            });
        }
    }

    results
}

#[tauri::command]
pub async fn check_app_updates() -> Result<AppUpdatesReport, String> {
    tokio::task::spawn_blocking(|| {
        let now_ms = chrono::Utc::now().timestamp_millis();
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let output = Command::new("winget.exe")
                .args([
                    "upgrade",
                    "--accept-source-agreements",
                    "--disable-interactivity",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output();

            let Ok(out) = output else {
                return Ok(AppUpdatesReport {
                    winget_available: false,
                    updates: Vec::new(),
                    checked_at_ms: now_ms,
                    note: Some("Không tìm thấy winget.exe trên máy.".to_string()),
                });
            };

            let stdout = String::from_utf8_lossy(&out.stdout).to_string();
            let updates = parse_winget_upgrade_output(&stdout);
            let note = if updates.is_empty() && !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                if err.is_empty() { None } else { Some(err) }
            } else {
                None
            };

            Ok(AppUpdatesReport {
                winget_available: true,
                updates,
                checked_at_ms: now_ms,
                note,
            })
        }
        #[cfg(not(windows))]
        {
            Ok(AppUpdatesReport {
                winget_available: false,
                updates: Vec::new(),
                checked_at_ms: now_ms,
                note: Some("Chỉ hỗ trợ Windows".to_string()),
            })
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn upgrade_apps(app: AppHandle, ids: Vec<String>) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || {
        let total = ids.len();
        let mut succeeded = Vec::new();

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            for (idx, id) in ids.iter().enumerate() {
                let _ = app.emit(
                    "app-upgrade-progress",
                    AppUpgradeProgress {
                        app_id: id.clone(),
                        status: "running".into(),
                        message: format!("Đang cập nhật {}...", id),
                        completed: idx,
                        total,
                    },
                );

                let res = Command::new("winget.exe")
                    .args([
                        "upgrade",
                        "--id",
                        id,
                        "--exact",
                        "--accept-package-agreements",
                        "--accept-source-agreements",
                        "--disable-interactivity",
                    ])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output();

                match res {
                    Ok(out) if out.status.success() => {
                        succeeded.push(id.clone());
                        let _ = app.emit(
                            "app-upgrade-progress",
                            AppUpgradeProgress {
                                app_id: id.clone(),
                                status: "success".into(),
                                message: format!("Đã cập nhật {}", id),
                                completed: idx + 1,
                                total,
                            },
                        );
                    }
                    Ok(out) => {
                        let msg = String::from_utf8_lossy(&out.stdout)
                            .lines()
                            .last()
                            .unwrap_or("Cập nhật thất bại")
                            .trim()
                            .to_string();
                        let _ = app.emit(
                            "app-upgrade-progress",
                            AppUpgradeProgress {
                                app_id: id.clone(),
                                status: "failed".into(),
                                message: msg,
                                completed: idx + 1,
                                total,
                            },
                        );
                    }
                    Err(e) => {
                        let _ = app.emit(
                            "app-upgrade-progress",
                            AppUpgradeProgress {
                                app_id: id.clone(),
                                status: "failed".into(),
                                message: e.to_string(),
                                completed: idx + 1,
                                total,
                            },
                        );
                    }
                }
            }
        }

        #[cfg(not(windows))]
        let _ = (&app, &ids, total);

        Ok(succeeded)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Deserialize)]
struct PsDriverOutput {
    available_updates: Vec<DriverUpdateItem>,
    installed_drivers: Vec<InstalledDriverItem>,
    update_check_error: Option<String>,
}

#[tauri::command]
pub async fn check_driver_updates() -> Result<DriverReport, String> {
    tokio::task::spawn_blocking(|| {
        let now_ms = chrono::Utc::now().timestamp_millis();
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let ps_script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$cutoff = (Get-Date).AddYears(-2)
$installed = @(Get-CimInstance Win32_PnPSignedDriver -ErrorAction SilentlyContinue |
  Where-Object { $_.DeviceName -and $_.DriverVersion } |
  Sort-Object DeviceClass, DeviceName |
  Select-Object -Unique DeviceName, DeviceClass, Manufacturer, DriverVersion, DriverDate |
  ForEach-Object {
    $dStr = ''
    $isOld = $false
    if ($_.DriverDate) {
      try {
        $dt = [datetime]$_.DriverDate
        $dStr = $dt.ToString('yyyy-MM-dd')
        if ($dt -lt $cutoff) { $isOld = $true }
      } catch {}
    }
    [PSCustomObject]@{
      device_name = [string]$_.DeviceName
      device_class = [string]($_.DeviceClass)
      manufacturer = [string]($_.Manufacturer)
      driver_version = [string]$_.DriverVersion
      driver_date = $dStr
      is_old = $isOld
    }
  })

$avail = @()
$wuErr = $null
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $res = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Driver'")
  foreach ($u in $res.Updates) {
    $dDate = ''
    if ($u.DriverVerDate) {
      try { $dDate = ([datetime]$u.DriverVerDate).ToString('yyyy-MM-dd') } catch {}
    }
    $avail += [PSCustomObject]@{
      title = [string]$u.Title
      driver_class = [string]$u.DriverClass
      manufacturer = [string]$u.DriverManufacturer
      model = [string]$u.DriverModel
      date = $dDate
      size_bytes = [uint64]$u.MaxDownloadSize
      is_mandatory = [bool]$u.IsMandatory
    }
  }
} catch {
  $wuErr = $_.Exception.Message
}

[PSCustomObject]@{
  available_updates = $avail
  installed_drivers = $installed
  update_check_error = $wuErr
} | ConvertTo-Json -Depth 4 -Compress
"#;

            let out = Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Không thể chạy PowerShell: {}", e))?;

            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if stdout.is_empty() {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                return Err(if err.is_empty() {
                    "Không nhận được dữ liệu driver từ hệ thống".to_string()
                } else {
                    err
                });
            }

            let parsed: PsDriverOutput = serde_json::from_str(&stdout)
                .map_err(|e| format!("Lỗi phân tích dữ liệu driver: {}", e))?;

            Ok(DriverReport {
                available_updates: parsed.available_updates,
                installed_drivers: parsed.installed_drivers,
                checked_at_ms: now_ms,
                update_check_error: parsed.update_check_error,
            })
        }
        #[cfg(not(windows))]
        {
            Ok(DriverReport {
                available_updates: Vec::new(),
                installed_drivers: Vec::new(),
                checked_at_ms: now_ms,
                update_check_error: Some("Chỉ hỗ trợ Windows".to_string()),
            })
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn open_windows_update_settings(optional_drivers: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let uri = if optional_drivers {
            "ms-settings:windowsupdate-optionalupdates"
        } else {
            "ms-settings:windowsupdate"
        };
        Command::new("cmd")
            .args(["/C", "start", "", uri])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Không thể mở Windows Update: {}", e))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = optional_drivers;
        Err("Chỉ hỗ trợ Windows".to_string())
    }
}

#[tauri::command]
pub fn open_device_manager() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        Command::new("cmd")
            .args(["/C", "start", "", "devmgmt.msc"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Không thể mở Device Manager: {}", e))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        Err("Chỉ hỗ trợ Windows".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_winget_upgrade_output() {
        let sample = "\
   - \r   \\ \rName                          Id                           Version    Available   Source\r
-------------------------------------------------------------------------------------------------\r
Git                           Git.Git                      2.47.0     2.47.1      winget\r
Visual Studio Code            Microsoft.VisualStudioCode   1.95.0     1.96.2      winget\r
2 upgrades available.\r
";
        let items = parse_winget_upgrade_output(sample);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].name, "Git");
        assert_eq!(items[0].id, "Git.Git");
        assert_eq!(items[0].current_version, "2.47.0");
        assert_eq!(items[0].available_version, "2.47.1");
        assert_eq!(items[0].source, "winget");
        assert_eq!(items[1].name, "Visual Studio Code");
        assert_eq!(items[1].id, "Microsoft.VisualStudioCode");
    }
}
