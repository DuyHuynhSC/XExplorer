use std::process::Command;

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        Command::new("cmd")
            .args(["/C", "start", "", &path])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Không thể mở tệp: {}", e))?;
        return Ok(());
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
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_INVOKEIDLIST, SHELLEXECUTEINFOW};
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOW;

        let verb: Vec<u16> = OsStr::new("properties")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let file: Vec<u16> = OsStr::new(&path)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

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
