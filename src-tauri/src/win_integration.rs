use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::models::WindowsIntegrationStatus;

const AUTOSTART_RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const AUTOSTART_VALUE_NAME: &str = "XExplorer";
const CTX_DIR_KEY: &str = r"Software\Classes\Directory\shell\XExplorer";
const CTX_DIR_CMD_KEY: &str = r"Software\Classes\Directory\shell\XExplorer\command";
const CTX_BG_KEY: &str = r"Software\Classes\Directory\Background\shell\XExplorer";
const CTX_BG_CMD_KEY: &str = r"Software\Classes\Directory\Background\shell\XExplorer\command";
const DEFAULT_HOTKEY: &str = "Ctrl+Alt+E";
const HOTKEY_ID: i32 = 0x5845; // "XE"

#[derive(Debug, Clone, Serialize, Deserialize)]
struct HotkeyConfig {
    enabled: bool,
    shortcut: String,
}

impl Default for HotkeyConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            shortcut: DEFAULT_HOTKEY.to_string(),
        }
    }
}

pub struct PendingCliPath(pub Mutex<Option<String>>);

impl PendingCliPath {
    pub fn new(initial: Option<String>) -> Self {
        Self(Mutex::new(initial))
    }
}

pub fn extract_cli_dir_arg(args: &[String]) -> Option<String> {
    for raw in args.iter().skip(1) {
        let trimmed = raw.trim().trim_matches('"');
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        let p = Path::new(trimmed);
        if p.is_dir() {
            return Some(p.to_string_lossy().to_string());
        }
        if p.is_file() {
            if let Some(parent) = p.parent() {
                if parent.is_dir() {
                    return Some(parent.to_string_lossy().to_string());
                }
            }
        }
    }
    None
}

#[tauri::command]
pub fn take_pending_cli_path(state: State<'_, PendingCliPath>) -> Option<String> {
    state.0.lock().ok().and_then(|mut guard| guard.take())
}

fn current_exe_path_string() -> String {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default()
}

fn hotkey_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("win_hotkey.json"))
}

fn load_hotkey_config(app: &AppHandle) -> HotkeyConfig {
    let Ok(path) = hotkey_config_path(app) else {
        return HotkeyConfig::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return HotkeyConfig::default();
    };
    serde_json::from_str::<HotkeyConfig>(&raw).unwrap_or_default()
}

fn save_hotkey_config(app: &AppHandle, cfg: &HotkeyConfig) -> Result<(), String> {
    let path = hotkey_config_path(app)?;
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

pub fn parse_hotkey_spec(spec: &str) -> Result<(u32, u32), String> {
    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;
    const MOD_WIN: u32 = 0x0008;
    const MOD_NOREPEAT: u32 = 0x4000;

    let mut mods: u32 = MOD_NOREPEAT;
    let mut vk: Option<u32> = None;

    for part in spec.split('+').map(|s| s.trim()).filter(|s| !s.is_empty()) {
        match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => mods |= MOD_CONTROL,
            "alt" => mods |= MOD_ALT,
            "shift" => mods |= MOD_SHIFT,
            "win" | "super" => mods |= MOD_WIN,
            "space" => vk = Some(0x20),
            other => {
                if other.len() == 1 {
                    let b = other.as_bytes()[0];
                    if b.is_ascii_alphabetic() {
                        vk = Some(b.to_ascii_uppercase() as u32);
                    } else if b.is_ascii_digit() {
                        vk = Some(b as u32);
                    } else {
                        return Err(format!("Phím không hỗ trợ: {}", part));
                    }
                } else if let Some(num_str) = other.strip_prefix('f') {
                    if let Ok(n) = num_str.parse::<u32>() {
                        if (1..=12).contains(&n) {
                            vk = Some(0x70 + (n - 1));
                            continue;
                        }
                    }
                    return Err(format!("Phím không hỗ trợ: {}", part));
                } else {
                    return Err(format!("Phím không hỗ trợ: {}", part));
                }
            }
        }
    }

    let Some(key_code) = vk else {
        return Err("Phím tắt phải có ít nhất 1 phím chính (A-Z, 0-9, Space, F1-F12)".to_string());
    };
    if (mods & (MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_WIN)) == 0 {
        return Err("Phím tắt toàn cục cần có phím bổ trợ (Ctrl, Alt, Shift hoặc Win)".to_string());
    }
    Ok((mods, key_code))
}

#[cfg(windows)]
mod win_reg {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegDeleteValueW, RegOpenKeyExW,
        RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE,
        KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ,
    };

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    pub fn hkcu_value_exists(subkey: &str, value_name: &str) -> bool {
        let sub_w = to_wide(subkey);
        let val_w = to_wide(value_name);
        let mut hkey = HKEY::default();
        let res = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(sub_w.as_ptr()),
                0,
                KEY_QUERY_VALUE,
                &mut hkey,
            )
        };
        if res != ERROR_SUCCESS {
            return false;
        }
        let q = unsafe {
            RegQueryValueExW(
                hkey,
                PCWSTR(val_w.as_ptr()),
                None,
                None,
                None,
                None,
            )
        };
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        q == ERROR_SUCCESS
    }

    pub fn hkcu_set_string(subkey: &str, value_name: Option<&str>, data: &str) -> Result<(), String> {
        let sub_w = to_wide(subkey);
        let mut hkey = HKEY::default();
        let res = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(sub_w.as_ptr()),
                0,
                None,
                REG_OPTION_NON_VOLATILE,
                KEY_SET_VALUE,
                None,
                &mut hkey,
                None,
            )
        };
        if res != ERROR_SUCCESS {
            return Err(format!("Không thể mở Registry key {}: {:?}", subkey, res));
        }

        let data_w = to_wide(data);
        let byte_slice = unsafe {
            std::slice::from_raw_parts(data_w.as_ptr() as *const u8, data_w.len() * 2)
        };
        let val_w = value_name.map(to_wide);
        let val_ptr = val_w
            .as_ref()
            .map(|v| PCWSTR(v.as_ptr()))
            .unwrap_or(PCWSTR::null());

        let set_res = unsafe { RegSetValueExW(hkey, val_ptr, 0, REG_SZ, Some(byte_slice)) };
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        if set_res != ERROR_SUCCESS {
            return Err(format!("Không thể ghi giá trị Registry {}: {:?}", subkey, set_res));
        }
        Ok(())
    }

    pub fn hkcu_delete_value(subkey: &str, value_name: &str) -> Result<(), String> {
        let sub_w = to_wide(subkey);
        let val_w = to_wide(value_name);
        let mut hkey = HKEY::default();
        let res = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(sub_w.as_ptr()),
                0,
                KEY_SET_VALUE,
                &mut hkey,
            )
        };
        if res != ERROR_SUCCESS {
            return Ok(());
        }
        let _ = unsafe { RegDeleteValueW(hkey, PCWSTR(val_w.as_ptr())) };
        unsafe {
            let _ = RegCloseKey(hkey);
        }
        Ok(())
    }

    pub fn hkcu_delete_tree(subkey: &str) {
        let sub_w = to_wide(subkey);
        unsafe {
            let _ = RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(sub_w.as_ptr()));
        }
    }
}

#[cfg(windows)]
fn is_autostart_enabled() -> bool {
    win_reg::hkcu_value_exists(AUTOSTART_RUN_SUBKEY, AUTOSTART_VALUE_NAME)
}

#[cfg(not(windows))]
fn is_autostart_enabled() -> bool {
    false
}

#[cfg(windows)]
fn set_autostart_registry(enabled: bool) -> Result<(), String> {
    if enabled {
        let exe = current_exe_path_string();
        if exe.is_empty() {
            return Err("Không xác định được đường dẫn file thực thi".to_string());
        }
        win_reg::hkcu_set_string(
            AUTOSTART_RUN_SUBKEY,
            Some(AUTOSTART_VALUE_NAME),
            &format!("\"{}\"", exe),
        )
    } else {
        win_reg::hkcu_delete_value(AUTOSTART_RUN_SUBKEY, AUTOSTART_VALUE_NAME)
    }
}

#[cfg(not(windows))]
fn set_autostart_registry(_enabled: bool) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
fn is_explorer_context_menu_enabled() -> bool {
    win_reg::hkcu_value_exists(CTX_DIR_CMD_KEY, "")
}

#[cfg(not(windows))]
fn is_explorer_context_menu_enabled() -> bool {
    false
}

#[cfg(windows)]
fn set_explorer_context_menu_registry(enabled: bool) -> Result<(), String> {
    if enabled {
        let exe = current_exe_path_string();
        if exe.is_empty() {
            return Err("Không xác định được đường dẫn file thực thi".to_string());
        }
        win_reg::hkcu_set_string(CTX_DIR_KEY, None, "Mở bằng XExplorer")?;
        win_reg::hkcu_set_string(CTX_DIR_KEY, Some("Icon"), &exe)?;
        win_reg::hkcu_set_string(CTX_DIR_CMD_KEY, None, &format!("\"{}\" \"%1\"", exe))?;

        win_reg::hkcu_set_string(CTX_BG_KEY, None, "Mở thư mục này bằng XExplorer")?;
        win_reg::hkcu_set_string(CTX_BG_KEY, Some("Icon"), &exe)?;
        win_reg::hkcu_set_string(CTX_BG_CMD_KEY, None, &format!("\"{}\" \"%V\"", exe))?;
        Ok(())
    } else {
        win_reg::hkcu_delete_tree(CTX_DIR_KEY);
        win_reg::hkcu_delete_tree(CTX_BG_KEY);
        Ok(())
    }
}

#[cfg(not(windows))]
fn set_explorer_context_menu_registry(_enabled: bool) -> Result<(), String> {
    Ok(())
}

struct HotkeyWorker {
    thread_id: u32,
    stop_flag: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

pub struct GlobalHotkeyManager {
    worker: Mutex<Option<HotkeyWorker>>,
}

impl GlobalHotkeyManager {
    pub fn new() -> Self {
        Self {
            worker: Mutex::new(None),
        }
    }

    pub fn stop(&self) {
        let mut guard = match self.worker.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if let Some(mut w) = guard.take() {
            w.stop_flag.store(true, Ordering::Relaxed);
            #[cfg(windows)]
            unsafe {
                use windows::Win32::Foundation::{LPARAM, WPARAM};
                use windows::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_QUIT};
                let _ = PostThreadMessageW(w.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
            }
            if let Some(h) = w.handle.take() {
                let _ = h.join();
            }
        }
    }

    #[cfg(windows)]
    pub fn start(&self, app: AppHandle, spec: &str) -> Result<(), String> {
        let (mods, vk) = parse_hotkey_spec(spec)?;
        self.stop();

        let (tx, rx) = std::sync::mpsc::channel::<Result<u32, String>>();
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_clone = stop_flag.clone();

        let handle = std::thread::spawn(move || {
            use windows::Win32::System::Threading::GetCurrentThreadId;
            use windows::Win32::UI::Input::KeyboardAndMouse::{
                RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS,
            };
            use windows::Win32::UI::WindowsAndMessaging::{
                GetMessageW, MSG, WM_HOTKEY,
            };

            let tid = unsafe { GetCurrentThreadId() };
            let reg_res = unsafe {
                RegisterHotKey(None, HOTKEY_ID, HOT_KEY_MODIFIERS(mods), vk)
            };
            if let Err(e) = reg_res {
                let _ = tx.send(Err(format!(
                    "Không thể đăng ký phím tắt toàn cục (có thể bị ứng dụng khác chiếm): {}",
                    e
                )));
                return;
            }
            let _ = tx.send(Ok(tid));

            let mut msg = MSG::default();
            while !stop_clone.load(Ordering::Relaxed) {
                let ret = unsafe { GetMessageW(&mut msg, None, 0, 0) };
                if ret.0 <= 0 {
                    break;
                }
                if msg.message == WM_HOTKEY && msg.wParam.0 as i32 == HOTKEY_ID {
                    if let Some(win) = app.get_webview_window("main") {
                        let visible = win.is_visible().unwrap_or(false);
                        let focused = win.is_focused().unwrap_or(false);
                        if visible && focused {
                            let _ = win.hide();
                        } else {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                }
            }

            unsafe {
                let _ = UnregisterHotKey(None, HOTKEY_ID);
            }
        });

        match rx.recv() {
            Ok(Ok(thread_id)) => {
                if let Ok(mut guard) = self.worker.lock() {
                    *guard = Some(HotkeyWorker {
                        thread_id,
                        stop_flag,
                        handle: Some(handle),
                    });
                }
                Ok(())
            }
            Ok(Err(e)) => {
                let _ = handle.join();
                Err(e)
            }
            Err(_) => {
                let _ = handle.join();
                Err("Không thể khởi tạo luồng phím tắt toàn cục".to_string())
            }
        }
    }

    #[cfg(not(windows))]
    pub fn start(&self, _app: AppHandle, _spec: &str) -> Result<(), String> {
        Ok(())
    }
}

pub fn init_saved_hotkey(app: &AppHandle) {
    let cfg = load_hotkey_config(app);
    if cfg.enabled {
        let mgr = app.state::<GlobalHotkeyManager>();
        let _ = mgr.start(app.clone(), &cfg.shortcut);
    }
}

#[tauri::command]
pub fn get_windows_integration_status(app: AppHandle) -> WindowsIntegrationStatus {
    let cfg = load_hotkey_config(&app);
    WindowsIntegrationStatus {
        autostart_enabled: is_autostart_enabled(),
        explorer_context_menu_enabled: is_explorer_context_menu_enabled(),
        global_hotkey_enabled: cfg.enabled,
        global_hotkey: cfg.shortcut,
        exe_path: current_exe_path_string(),
    }
}

#[tauri::command]
pub fn set_windows_autostart(enabled: bool) -> Result<bool, String> {
    set_autostart_registry(enabled)?;
    Ok(is_autostart_enabled())
}

#[tauri::command]
pub fn set_explorer_context_menu(enabled: bool) -> Result<bool, String> {
    set_explorer_context_menu_registry(enabled)?;
    Ok(is_explorer_context_menu_enabled())
}

#[tauri::command]
pub fn set_global_hotkey(
    app: AppHandle,
    mgr: State<'_, GlobalHotkeyManager>,
    enabled: bool,
    shortcut: String,
) -> Result<WindowsIntegrationStatus, String> {
    let trimmed = if shortcut.trim().is_empty() {
        DEFAULT_HOTKEY.to_string()
    } else {
        shortcut.trim().to_string()
    };

    if enabled {
        mgr.start(app.clone(), &trimmed)?;
    } else {
        mgr.stop();
    }

    save_hotkey_config(
        &app,
        &HotkeyConfig {
            enabled,
            shortcut: trimmed.clone(),
        },
    )?;

    Ok(get_windows_integration_status(app))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn test_parse_hotkey_spec() {
        assert_eq!(parse_hotkey_spec("Ctrl+Alt+E"), Ok((0x4003, b'E' as u32)));
        assert_eq!(parse_hotkey_spec("Alt+Space"), Ok((0x4001, 0x20)));
        assert_eq!(
            parse_hotkey_spec("Ctrl+Shift+F9"),
            Ok((0x4006, 0x78))
        );
        assert!(parse_hotkey_spec("E").is_err());
        assert!(parse_hotkey_spec("Ctrl+Alt").is_err());
    }

    #[test]
    fn test_extract_cli_dir_arg() {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("xexplorer_cli_{}", ts));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sample.txt");
        fs::write(&file, b"hi").unwrap();

        let args_dir = vec![
            "XExplorer.exe".to_string(),
            "--some-flag".to_string(),
            dir.to_string_lossy().to_string(),
        ];
        assert_eq!(
            extract_cli_dir_arg(&args_dir),
            Some(dir.to_string_lossy().to_string())
        );

        let args_file = vec![
            "XExplorer.exe".to_string(),
            file.to_string_lossy().to_string(),
        ];
        assert_eq!(
            extract_cli_dir_arg(&args_file),
            Some(dir.to_string_lossy().to_string())
        );

        fs::remove_dir_all(&dir).unwrap();
    }
}
