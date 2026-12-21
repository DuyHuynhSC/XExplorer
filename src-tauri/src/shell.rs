use std::process::Command;

fn is_external_url(path: &str) -> bool {
    let lower = path.trim().to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")
}

#[tauri::command]
pub async fn open_path(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        tokio::task::spawn_blocking(move || {
            use std::path::Path;
            use windows::core::PCWSTR;
            use windows::Win32::Foundation::HWND;
            use windows::Win32::System::Com::{
                CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            };
            use windows::Win32::UI::Shell::ShellExecuteW;
            use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

            let is_url = is_external_url(&path);
            let p = Path::new(&path);
            if !is_url && !p.exists() {
                return Err(format!("Tệp không tồn tại: {}", path));
            }

            let verb_w: Option<Vec<u16>> = if is_url {
                Some(crate::util::to_wide("open"))
            } else {
                None
            };
            let verb_pcwstr = match &verb_w {
                Some(v) => PCWSTR(v.as_ptr()),
                None => PCWSTR::null(),
            };

            let file_w = crate::util::to_wide(path.trim());
            let dir_w: Option<Vec<u16>> = if is_url {
                None
            } else {
                p.parent()
                    .filter(|d| !d.as_os_str().is_empty())
                    .map(|d| crate::util::to_wide(d))
            };
            let dir_pcwstr = match &dir_w {
                Some(v) => PCWSTR(v.as_ptr()),
                None => PCWSTR::null(),
            };

            let hr = unsafe {
                CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
            };
            let res = unsafe {
                ShellExecuteW(
                    HWND::default(),
                    verb_pcwstr,
                    PCWSTR(file_w.as_ptr()),
                    PCWSTR::null(),
                    dir_pcwstr,
                    SW_SHOWNORMAL,
                )
            };
            if hr.is_ok() {
                unsafe { CoUninitialize() };
            }

            let code = res.0 as isize;
            if code <= 32 {
                if code == 31 {
                    return Err("Không có ứng dụng mặc định được gán cho loại tệp này".to_string());
                }
                return Err(format!("Không thể mở tệp (mã lỗi ShellExecuteW: {})", code));
            }
            Ok(())
        })
        .await
        .map_err(|e| format!("Lỗi tác vụ mở tệp: {}", e))?
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Chỉ hỗ trợ Windows".to_string())
    }
}

#[tauri::command]
pub fn open_in_terminal(dir_path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        // Try Windows Terminal first
        if Command::new("wt.exe").args(["-d", &dir_path]).spawn().is_ok() {
            return Ok(());
        }
        // Fallback to PowerShell
        let escaped = dir_path.replace('\'', "''");
        Command::new("powershell.exe")
            .args([
                "-NoExit",
                "-Command",
                &format!("Set-Location -LiteralPath '{}'", escaped),
            ])
            .spawn()
            .map_err(|e| format!("Không thể mở Terminal: {}", e))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = dir_path;
        Err("Chỉ hỗ trợ Windows".to_string())
    }
}

#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("explorer.exe")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| format!("Không thể mở Windows Explorer: {}", e))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Chỉ hỗ trợ Windows".to_string())
    }
}

#[tauri::command]
pub fn show_properties(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_INVOKEIDLIST, SHELLEXECUTEINFOW};
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOW;

        let verb = crate::util::to_wide("properties");
        let file = crate::util::to_wide(&path);

        let mut info = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_INVOKEIDLIST,
            lpVerb: PCWSTR(verb.as_ptr()),
            lpFile: PCWSTR(file.as_ptr()),
            nShow: SW_SHOW.0,
            ..Default::default()
        };

        unsafe {
            ShellExecuteExW(&mut info)
                .map_err(|e| format!("Không thể mở hộp thoại Properties: {}", e))?;
        }
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Chỉ hỗ trợ Windows".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_external_url() {
        assert!(is_external_url("https://redmine.local/issues/123"));
        assert!(is_external_url("  HTTP://example.com/a "));
        assert!(is_external_url("mailto:dev@example.com"));
        assert!(!is_external_url("C:\\SourceCode\\XExplorer"));
        assert!(!is_external_url("\\\\server\\share\\file.txt"));
    }
}
