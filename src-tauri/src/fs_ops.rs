use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, State};
use walkdir::WalkDir;

use crate::models::{
    DriveInfo, FileEntry, FileOpProgress, FilePreview, FolderSizeUpdate, FolderStats,
    QuickAccessItem,
};

pub struct FolderSizeManager {
    active_requests: Mutex<HashMap<String, Arc<AtomicBool>>>,
    cache: Arc<Mutex<HashMap<String, (u64, Instant)>>>,
}

impl FolderSizeManager {
    pub fn new() -> Self {
        Self {
            active_requests: Mutex::new(HashMap::new()),
            cache: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

fn compute_folder_size_cancellable(path: &Path, cancel: &AtomicBool) -> Option<u64> {
    let mut total = 0u64;
    for (idx, entry) in WalkDir::new(path)
        .follow_links(false)
        .into_iter()
        .flatten()
        .enumerate()
    {
        if idx % 256 == 0 && cancel.load(Ordering::Relaxed) {
            return None;
        }
        if entry.file_type().is_file() {
            if let Ok(meta) = entry.metadata() {
                total = total.saturating_add(meta.len());
            }
        }
    }
    if cancel.load(Ordering::Relaxed) {
        return None;
    }
    Some(total)
}

fn system_time_to_ms(st: std::io::Result<SystemTime>) -> i64 {
    st.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(windows)]
fn extract_windows_attrs(meta: &fs::Metadata) -> (bool, bool, bool) {
    use std::os::windows::fs::MetadataExt;
    let attrs = meta.file_attributes();
    let is_hidden = (attrs & 0x2) != 0;
    let is_system = (attrs & 0x4) != 0;
    let is_readonly = (attrs & 0x1) != 0;
    (is_hidden, is_system, is_readonly)
}

#[cfg(not(windows))]
fn extract_windows_attrs(meta: &fs::Metadata) -> (bool, bool, bool) {
    (false, false, meta.permissions().readonly())
}

pub fn build_file_entry(path: &Path) -> Option<FileEntry> {
    let meta = fs::symlink_metadata(path).ok()?;
    let is_symlink = meta.file_type().is_symlink();
    let target_meta = if is_symlink {
        fs::metadata(path).unwrap_or_else(|_| meta.clone())
    } else {
        meta.clone()
    };

    let is_dir = target_meta.is_dir();
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());

    let extension = if is_dir {
        String::new()
    } else {
        path.extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default()
    };

    let (is_hidden, is_system, is_readonly) = extract_windows_attrs(&meta);

    Some(FileEntry {
        name,
        path: path.to_string_lossy().to_string(),
        extension,
        is_dir,
        is_symlink,
        size: if is_dir { 0 } else { target_meta.len() },
        modified_ms: system_time_to_ms(target_meta.modified()),
        created_ms: system_time_to_ms(target_meta.created()),
        is_hidden,
        is_system,
        is_readonly,
    })
}

pub fn normalize_input_path(path: &str) -> String {
    let trimmed = path.trim().replace('¥', "\\");
    if trimmed.starts_with("//") {
        trimmed.replace('/', "\\")
    } else {
        trimmed
    }
}

pub fn parse_unc_server_root(path: &str) -> Option<String> {
    let norm = normalize_input_path(path);
    let rest = norm.strip_prefix("\\\\")?;
    let host = rest.trim_end_matches('\\');
    if host.is_empty() || host.contains('\\') {
        None
    } else {
        Some(format!("\\\\{}", host))
    }
}

#[cfg(windows)]
fn is_auth_error_code(code: u32) -> bool {
    matches!(code, 5 | 86 | 1219 | 1312 | 1326 | 1327 | 1330 | 1331 | 1909)
}

#[cfg(windows)]
fn extract_unc_share_root(path: &str) -> Option<String> {
    let norm = normalize_input_path(path);
    let rest = norm.strip_prefix("\\\\")?;
    let mut parts = rest.split('\\').filter(|s| !s.is_empty());
    let server = parts.next()?;
    let share = parts.next()?;
    Some(format!("\\\\{}\\{}", server, share))
}

#[cfg(windows)]
fn prompt_smb_login(target_unc: &str, owner_hwnd_val: isize) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::NetworkManagement::WNet::{
        WNetAddConnection3W, CONNECT_INTERACTIVE, CONNECT_PROMPT, NETRESOURCEW,
        RESOURCETYPE_DISK,
    };

    let mut remote_w: Vec<u16> = OsStr::new(target_unc)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let net_res = NETRESOURCEW {
        dwType: RESOURCETYPE_DISK,
        lpRemoteName: PWSTR(remote_w.as_mut_ptr()),
        ..Default::default()
    };

    let owner = HWND(owner_hwnd_val as *mut _);
    let ret = unsafe {
        WNetAddConnection3W(
            owner,
            &net_res,
            PCWSTR::null(),
            PCWSTR::null(),
            CONNECT_INTERACTIVE | CONNECT_PROMPT,
        )
    };
    if ret.0 == 0 {
        Ok(())
    } else if ret.0 == 1223 {
        Err("Đã hủy đăng nhập thư mục mạng".to_string())
    } else {
        Err(format!(
            "Không thể kết nối mạng tới {} (mã lỗi: {})",
            target_unc, ret.0
        ))
    }
}

#[cfg(windows)]
fn enum_unc_shares_once(server_unc: &str, include_hidden: bool) -> Result<Vec<FileEntry>, u32> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PWSTR;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::NetworkManagement::WNet::{
        WNetCloseEnum, WNetEnumResourceW, WNetOpenEnumW, NETRESOURCEW, RESOURCETYPE_DISK,
        RESOURCE_GLOBALNET, WNET_OPEN_ENUM_USAGE,
    };

    let mut remote_w: Vec<u16> = OsStr::new(server_unc)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let net_res = NETRESOURCEW {
        dwScope: RESOURCE_GLOBALNET,
        dwType: RESOURCETYPE_DISK,
        lpRemoteName: PWSTR(remote_w.as_mut_ptr()),
        ..Default::default()
    };

    let mut handle = HANDLE::default();
    let open_ret = unsafe {
        WNetOpenEnumW(
            RESOURCE_GLOBALNET,
            RESOURCETYPE_DISK,
            WNET_OPEN_ENUM_USAGE(0),
            Some(&net_res),
            &mut handle,
        )
    };
    if open_ret.0 != 0 {
        return Err(open_ret.0);
    }

    let mut entries = Vec::new();
    let mut buf = vec![0u8; 65536];
    let server_prefix = format!("{}\\", server_unc.trim_end_matches('\\')).to_lowercase();

    loop {
        let mut count = u32::MAX;
        let mut buf_size = buf.len() as u32;
        let enum_ret = unsafe {
            WNetEnumResourceW(
                handle,
                &mut count,
                buf.as_mut_ptr() as *mut _,
                &mut buf_size,
            )
        };
        if enum_ret.0 == 0 {
            let items = unsafe {
                std::slice::from_raw_parts(buf.as_ptr() as *const NETRESOURCEW, count as usize)
            };
            for item in items {
                if item.lpRemoteName.0.is_null() {
                    continue;
                }
                let remote_str = unsafe {
                    let mut len = 0usize;
                    while *item.lpRemoteName.0.add(len) != 0 {
                        len += 1;
                    }
                    String::from_utf16_lossy(std::slice::from_raw_parts(item.lpRemoteName.0, len))
                };
                let share_name = if remote_str.to_lowercase().starts_with(&server_prefix) {
                    remote_str[server_prefix.len()..]
                        .trim_end_matches('\\')
                        .to_string()
                } else {
                    remote_str
                        .trim_end_matches('\\')
                        .rsplit('\\')
                        .next()
                        .unwrap_or(&remote_str)
                        .to_string()
                };
                if share_name.is_empty() {
                    continue;
                }
                let is_hidden = share_name.ends_with('$');
                if !include_hidden && is_hidden {
                    continue;
                }
                entries.push(FileEntry {
                    name: share_name,
                    path: remote_str,
                    extension: String::new(),
                    is_dir: true,
                    is_symlink: false,
                    size: 0,
                    modified_ms: 0,
                    created_ms: 0,
                    is_hidden,
                    is_system: false,
                    is_readonly: false,
                });
            }
        } else {
            // 259 = ERROR_NO_MORE_ITEMS
            break;
        }
    }

    unsafe {
        let _ = WNetCloseEnum(handle);
    }

    entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(entries)
}

#[cfg(windows)]
fn list_unc_server_shares(
    server_unc: &str,
    include_hidden: bool,
    owner_hwnd_val: isize,
) -> Result<Vec<FileEntry>, String> {
    match enum_unc_shares_once(server_unc, include_hidden) {
        Ok(list) => Ok(list),
        Err(code) if is_auth_error_code(code) => {
            prompt_smb_login(server_unc, owner_hwnd_val)?;
            enum_unc_shares_once(server_unc, include_hidden).map_err(|e| {
                format!(
                    "Không thể liệt kê thư mục chia sẻ trên {} (mã lỗi: {})",
                    server_unc, e
                )
            })
        }
        Err(53) | Err(67) | Err(1203) => Err(format!(
            "Không tìm thấy máy chủ mạng hoặc không thể kết nối tới: {}",
            server_unc
        )),
        Err(code) => Err(format!(
            "Không thể truy cập {} (mã lỗi mạng: {})",
            server_unc, code
        )),
    }
}

fn list_directory_sync(
    path: String,
    include_hidden: bool,
    include_system: bool,
    owner_hwnd_val: isize,
) -> Result<Vec<FileEntry>, String> {
    let norm_path = normalize_input_path(&path);
    if let Some(server_unc) = parse_unc_server_root(&norm_path) {
        #[cfg(windows)]
        {
            return list_unc_server_shares(&server_unc, include_hidden, owner_hwnd_val);
        }
        #[cfg(not(windows))]
        {
            let _ = (server_unc, owner_hwnd_val);
            return Err("Chỉ hỗ trợ liệt kê share mạng trên Windows".to_string());
        }
    }

    let dir_path = Path::new(&norm_path);
    let read_res = fs::read_dir(dir_path);

    let read = match read_res {
        Ok(r) => r,
        Err(e) => {
            #[cfg(windows)]
            {
                if norm_path.starts_with("\\\\") {
                    if let Some(code) = e.raw_os_error().map(|c| c as u32) {
                        if is_auth_error_code(code) {
                            if let Some(share_root) = extract_unc_share_root(&norm_path) {
                                prompt_smb_login(&share_root, owner_hwnd_val)?;
                                return read_dir_entries(
                                    dir_path,
                                    include_hidden,
                                    include_system,
                                );
                            }
                        }
                    }
                }
            }
            if !dir_path.exists() {
                return Err(format!("Đường dẫn không tồn tại: {}", norm_path));
            }
            if !dir_path.is_dir() {
                return Err(format!("Không phải thư mục: {}", norm_path));
            }
            return Err(format!("Không thể đọc thư mục: {}", e));
        }
    };

    collect_dir_entries(read, include_hidden, include_system)
}

fn read_dir_entries(
    dir_path: &Path,
    include_hidden: bool,
    include_system: bool,
) -> Result<Vec<FileEntry>, String> {
    let read = fs::read_dir(dir_path).map_err(|e| format!("Không thể đọc thư mục: {}", e))?;
    collect_dir_entries(read, include_hidden, include_system)
}

fn collect_dir_entries(
    read: fs::ReadDir,
    include_hidden: bool,
    include_system: bool,
) -> Result<Vec<FileEntry>, String> {
    let mut entries = Vec::new();
    for item in read.flatten() {
        if let Some(entry) = build_file_entry(&item.path()) {
            if !include_hidden && entry.is_hidden {
                continue;
            }
            if !include_system && entry.is_system {
                continue;
            }
            entries.push(entry);
        }
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(entries)
}

#[tauri::command]
pub async fn list_directory(
    window: tauri::Window,
    path: String,
    include_hidden: bool,
    include_system: bool,
) -> Result<Vec<FileEntry>, String> {
    #[cfg(windows)]
    let owner_hwnd_val = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner_hwnd_val = {
        let _ = window;
        0isize
    };

    tokio::task::spawn_blocking(move || {
        list_directory_sync(path, include_hidden, include_system, owner_hwnd_val)
    })
    .await
    .map_err(|e| format!("Lỗi đọc thư mục: {}", e))?
}

fn format_network_drive_name(unc_path: &str, drive_short: &str, volume_label: &str) -> String {
    if !unc_path.is_empty() {
        let trimmed = unc_path.trim_start_matches('\\');
        let parts: Vec<&str> = trimmed.split('\\').filter(|s| !s.is_empty()).collect();
        if parts.len() >= 2 {
            format!("{} (\\\\{}) ({})", parts[1], parts[0], drive_short)
        } else {
            format!("{} ({})", unc_path, drive_short)
        }
    } else if !volume_label.is_empty() {
        format!("{} ({})", volume_label, drive_short)
    } else {
        format!("Network Drive ({})", drive_short)
    }
}

#[cfg(windows)]
fn read_hkcu_network_drives() -> Vec<(char, String)> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_READ, REG_VALUE_TYPE,
    };

    let mut drives = Vec::new();
    let subkey: Vec<u16> = OsStr::new("Network").encode_wide().chain(Some(0)).collect();
    let mut net_key = HKEY::default();
    let open_res = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_READ,
            &mut net_key,
        )
    };
    if open_res.is_err() {
        return drives;
    }

    let mut index = 0u32;
    loop {
        let mut name_buf = [0u16; 64];
        let mut name_len = name_buf.len() as u32;
        let enum_res = unsafe {
            RegEnumKeyExW(
                net_key,
                index,
                PWSTR(name_buf.as_mut_ptr()),
                &mut name_len,
                None,
                PWSTR::null(),
                None,
                None,
            )
        };
        if enum_res.is_err() {
            break;
        }
        index += 1;

        let sub_name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
        let mut chars = sub_name.chars();
        let Some(letter) = chars.next() else {
            continue;
        };
        if chars.next().is_some() || !letter.is_ascii_alphabetic() {
            continue;
        }

        let sub_w: Vec<u16> = OsStr::new(&sub_name).encode_wide().chain(Some(0)).collect();
        let mut drive_key = HKEY::default();
        if unsafe { RegOpenKeyExW(net_key, PCWSTR(sub_w.as_ptr()), 0, KEY_READ, &mut drive_key) }
            .is_err()
        {
            continue;
        }

        let val_name: Vec<u16> = OsStr::new("RemotePath").encode_wide().chain(Some(0)).collect();
        let mut val_type = REG_VALUE_TYPE::default();
        let mut data_buf = [0u16; 512];
        let mut data_bytes = (data_buf.len() * 2) as u32;
        let q_res = unsafe {
            RegQueryValueExW(
                drive_key,
                PCWSTR(val_name.as_ptr()),
                None,
                Some(&mut val_type),
                Some(data_buf.as_mut_ptr() as *mut u8),
                Some(&mut data_bytes),
            )
        };
        unsafe {
            let _ = RegCloseKey(drive_key);
        }

        if q_res.is_ok() && data_bytes >= 2 {
            let u16_len = (data_bytes as usize / 2).min(data_buf.len());
            let end = data_buf[..u16_len]
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(u16_len);
            let remote = String::from_utf16_lossy(&data_buf[..end]).trim().to_string();
            if !remote.is_empty() {
                drives.push((letter.to_ascii_uppercase(), remote));
            }
        }
    }

    unsafe {
        let _ = RegCloseKey(net_key);
    }
    drives
}

#[cfg(windows)]
fn read_network_shortcuts(existing_mounts: &std::collections::HashSet<String>) -> Vec<DriveInfo> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, STGM_READ,
    };
    use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

    let Some(app_data) = std::env::var_os("APPDATA") else {
        return Vec::new();
    };
    let shortcuts_dir = PathBuf::from(app_data)
        .join("Microsoft")
        .join("Windows")
        .join("Network Shortcuts");
    let Ok(entries) = fs::read_dir(&shortcuts_dir) else {
        return Vec::new();
    };

    let mut shortcut_items: Vec<(String, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let target_lnk = path.join("target.lnk");
        if target_lnk.is_file() {
            if let Some(name) = path.file_name().map(|n| n.to_string_lossy().to_string()) {
                shortcut_items.push((name, target_lnk));
            }
        }
    }

    if shortcut_items.is_empty() {
        return Vec::new();
    }

    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let mut results = Vec::new();

    for (name, lnk_path) in shortcut_items {
        let Ok(link) =
            (unsafe { CoCreateInstance::<_, IShellLinkW>(&ShellLink, None, CLSCTX_INPROC_SERVER) })
        else {
            continue;
        };
        let Ok(pf) = link.cast::<IPersistFile>() else {
            continue;
        };
        let lnk_w: Vec<u16> = OsStr::new(&lnk_path).encode_wide().chain(Some(0)).collect();
        if unsafe { pf.Load(PCWSTR(lnk_w.as_ptr()), STGM_READ) }.is_err() {
            continue;
        }
        let mut target_buf = [0u16; 1024];
        if unsafe { link.GetPath(&mut target_buf, std::ptr::null_mut(), 0) }.is_err() {
            continue;
        }
        let len = target_buf
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(target_buf.len());
        let target = String::from_utf16_lossy(&target_buf[..len])
            .trim()
            .trim_end_matches('\\')
            .to_string();
        if !target.starts_with("\\\\") {
            continue;
        }
        let norm = target.to_lowercase();
        if existing_mounts.contains(&norm) {
            continue;
        }

        results.push(DriveInfo {
            name,
            mount_point: target,
            total_bytes: 0,
            available_bytes: 0,
            file_system: "Network Location".to_string(),
            kind: "Network".to_string(),
        });
    }

    if hr.is_ok() {
        unsafe { CoUninitialize() };
    }

    results
}

#[cfg(windows)]
fn get_drives_windows() -> Vec<DriveInfo> {
    use std::collections::HashSet;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::NetworkManagement::WNet::WNetGetConnectionW;
    use windows::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW,
    };

    const DRIVE_REMOVABLE: u32 = 2;
    const DRIVE_FIXED: u32 = 3;
    const DRIVE_REMOTE: u32 = 4;
    const DRIVE_CDROM: u32 = 5;
    const DRIVE_RAMDISK: u32 = 6;
    const ERROR_CONNECTION_UNAVAIL: u32 = 1201;

    let hkcu_drives = read_hkcu_network_drives();
    let mask = unsafe { GetLogicalDrives() };
    let mut result = Vec::new();
    let mut seen_letters: HashSet<char> = HashSet::new();
    let mut existing_mounts: HashSet<String> = HashSet::new();

    for i in 0..26u32 {
        if (mask & (1 << i)) == 0 {
            continue;
        }
        let letter = (b'A' + i as u8) as char;
        seen_letters.insert(letter.to_ascii_uppercase());
        let mount = format!("{}:\\", letter);
        let drive_short = format!("{}:", letter);
        let root_w: Vec<u16> = OsStr::new(&mount).encode_wide().chain(Some(0)).collect();

        let dtype = unsafe { GetDriveTypeW(PCWSTR(root_w.as_ptr())) };
        let kind = match dtype {
            DRIVE_FIXED => "Fixed",
            DRIVE_REMOVABLE => "Removable",
            DRIVE_REMOTE => "Network",
            DRIVE_CDROM => "CD-ROM",
            DRIVE_RAMDISK => "RAM",
            _ => continue,
        };

        let mut avail_bytes = 0u64;
        let mut total_bytes = 0u64;
        unsafe {
            let _ = GetDiskFreeSpaceExW(
                PCWSTR(root_w.as_ptr()),
                None,
                Some(&mut total_bytes),
                Some(&mut avail_bytes),
            );
        }

        let mut vol_buf = [0u16; 260];
        let mut fs_buf = [0u16; 64];
        let vol_ok = unsafe {
            GetVolumeInformationW(
                PCWSTR(root_w.as_ptr()),
                Some(&mut vol_buf),
                None,
                None,
                None,
                Some(&mut fs_buf),
            )
            .is_ok()
        };

        let volume_label = if vol_ok {
            let len = vol_buf.iter().position(|&c| c == 0).unwrap_or(0);
            String::from_utf16_lossy(&vol_buf[..len]).trim().to_string()
        } else {
            String::new()
        };

        let file_system = if vol_ok {
            let len = fs_buf.iter().position(|&c| c == 0).unwrap_or(0);
            String::from_utf16_lossy(&fs_buf[..len]).trim().to_string()
        } else {
            String::new()
        };

        let mut unc_path = if dtype == DRIVE_REMOTE {
            let short_w: Vec<u16> = OsStr::new(&drive_short).encode_wide().chain(Some(0)).collect();
            let mut unc_buf = [0u16; 512];
            let mut unc_len = unc_buf.len() as u32;
            let ret = unsafe {
                WNetGetConnectionW(
                    PCWSTR(short_w.as_ptr()),
                    PWSTR(unc_buf.as_mut_ptr()),
                    &mut unc_len,
                )
            };
            if ret.0 == 0 || ret.0 == ERROR_CONNECTION_UNAVAIL {
                let len = unc_buf.iter().position(|&c| c == 0).unwrap_or(0);
                String::from_utf16_lossy(&unc_buf[..len]).trim().to_string()
            } else {
                String::new()
            }
        } else {
            String::new()
        };

        if dtype == DRIVE_REMOTE && unc_path.is_empty() {
            if let Some((_, remote)) = hkcu_drives
                .iter()
                .find(|(l, _)| *l == letter.to_ascii_uppercase())
            {
                unc_path = remote.clone();
            }
        }

        if !unc_path.is_empty() {
            existing_mounts.insert(unc_path.trim_end_matches('\\').to_lowercase());
        }
        existing_mounts.insert(mount.trim_end_matches('\\').to_lowercase());

        let display_name = if dtype == DRIVE_REMOTE {
            format_network_drive_name(&unc_path, &drive_short, &volume_label)
        } else if !volume_label.is_empty() {
            format!("{} ({})", volume_label, drive_short)
        } else if dtype == DRIVE_CDROM {
            format!("CD/DVD Drive ({})", drive_short)
        } else {
            format!("Local Disk ({})", drive_short)
        };

        result.push(DriveInfo {
            name: display_name,
            mount_point: mount,
            total_bytes,
            available_bytes: avail_bytes,
            file_system,
            kind: kind.to_string(),
        });
    }

    for (letter, remote_path) in hkcu_drives {
        if seen_letters.contains(&letter) {
            continue;
        }
        seen_letters.insert(letter);
        let mount = format!("{}:\\", letter);
        let drive_short = format!("{}:", letter);
        let mount_point = if Path::new(&mount).exists() {
            mount.clone()
        } else {
            remote_path.clone()
        };
        existing_mounts.insert(remote_path.trim_end_matches('\\').to_lowercase());
        existing_mounts.insert(mount_point.trim_end_matches('\\').to_lowercase());

        result.push(DriveInfo {
            name: format_network_drive_name(&remote_path, &drive_short, ""),
            mount_point,
            total_bytes: 0,
            available_bytes: 0,
            file_system: "Network".to_string(),
            kind: "Network".to_string(),
        });
    }

    let shortcuts = read_network_shortcuts(&existing_mounts);
    result.extend(shortcuts);

    result
}

#[tauri::command]
pub async fn get_drives() -> Vec<DriveInfo> {
    #[cfg(windows)]
    {
        return tokio::task::spawn_blocking(get_drives_windows)
            .await
            .unwrap_or_default();
    }
    #[cfg(not(windows))]
    {
        use sysinfo::Disks;
        let disks = Disks::new_with_refreshed_list();
        let mut result = Vec::new();
        for d in disks.list() {
            let mount = d.mount_point().to_string_lossy().to_string();
            let raw_name = d.name().to_string_lossy().to_string();
            let display_name = if raw_name.trim().is_empty() {
                format!("Local Disk ({})", mount.trim_end_matches('\\'))
            } else {
                format!("{} ({})", raw_name, mount.trim_end_matches('\\'))
            };

            result.push(DriveInfo {
                name: display_name,
                mount_point: mount,
                total_bytes: d.total_space(),
                available_bytes: d.available_space(),
                file_system: d.file_system().to_string_lossy().to_string(),
                kind: format!("{:?}", d.kind()),
            });
        }
        result.sort_by(|a, b| a.mount_point.cmp(&b.mount_point));
        result
    }
}

#[tauri::command]
pub fn get_quick_access() -> Vec<QuickAccessItem> {
    let mut items = Vec::new();
    let candidates: Vec<(&str, Option<PathBuf>, &str)> = vec![
        ("Home", dirs::home_dir(), "home"),
        ("Desktop", dirs::desktop_dir(), "monitor"),
        ("Downloads", dirs::download_dir(), "download"),
        ("Documents", dirs::document_dir(), "file-text"),
        ("Pictures", dirs::picture_dir(), "image"),
        ("Videos", dirs::video_dir(), "video"),
        ("Music", dirs::audio_dir(), "music"),
    ];

    for (name, maybe_path, icon) in candidates {
        if let Some(p) = maybe_path {
            if p.exists() {
                items.push(QuickAccessItem {
                    name: name.to_string(),
                    path: p.to_string_lossy().to_string(),
                    icon: icon.to_string(),
                });
            }
        }
    }
    items
}

fn unique_dest_path(dest_dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dest_dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let path_obj = Path::new(file_name);
    let stem = path_obj
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| file_name.to_string());
    let ext = path_obj
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();

    for i in 1..10_000 {
        let next = dest_dir.join(format!("{} ({}){}", stem, i, ext));
        if !next.exists() {
            return next;
        }
    }
    dest_dir.join(format!("{}_copy{}", stem, ext))
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("Lỗi tạo thư mục {}: {}", dst.display(), e))?;
    for entry in fs::read_dir(src).map_err(|e| format!("Lỗi đọc {}: {}", src.display(), e))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if src_path.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            fs::copy(&src_path, &dst_path)
                .map_err(|e| format!("Lỗi copy {}: {}", src_path.display(), e))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn copy_items(
    app: AppHandle,
    sources: Vec<String>,
    dest_dir: String,
    overwrite: bool,
) -> Result<Vec<String>, String> {
    let dest = Path::new(&dest_dir);
    if !dest.is_dir() {
        return Err(format!("Thư mục đích không hợp lệ: {}", dest_dir));
    }

    let total = sources.len();
    let op_id = format!("copy-{}", chrono::Utc::now().timestamp_millis());
    let mut created = Vec::new();

    for (idx, src_str) in sources.iter().enumerate() {
        let src = Path::new(src_str);
        if !src.exists() {
            continue;
        }
        let name = src
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .ok_or_else(|| "Tên file không hợp lệ".to_string())?;

        let _ = app.emit(
            "file-op-progress",
            FileOpProgress {
                op_id: op_id.clone(),
                kind: "copy".to_string(),
                current_item: name.clone(),
                completed: idx,
                total,
                done: false,
            },
        );

        let target = if overwrite {
            dest.join(&name)
        } else {
            unique_dest_path(dest, &name)
        };

        if src.is_dir() {
            // Prevent copying a directory into itself
            if target.starts_with(src) {
                return Err(format!("Không thể sao chép thư mục vào chính nó: {}", name));
            }
            copy_dir_recursive(src, &target)?;
        } else {
            fs::copy(src, &target).map_err(|e| format!("Lỗi sao chép {}: {}", name, e))?;
        }
        created.push(target.to_string_lossy().to_string());
    }

    let _ = app.emit(
        "file-op-progress",
        FileOpProgress {
            op_id,
            kind: "copy".to_string(),
            current_item: String::new(),
            completed: total,
            total,
            done: true,
        },
    );

    Ok(created)
}

fn normalize_path_cmp(p: &Path) -> String {
    let mut s = p.to_string_lossy().replace('/', "\\");
    while s.ends_with('\\') && s.len() > 3 {
        s.pop();
    }
    if s.len() == 2 && s.ends_with(':') {
        s.push('\\');
    }
    s.to_lowercase()
}

#[tauri::command]
pub fn check_name_conflicts(sources: Vec<String>, dest_dir: String) -> Result<Vec<String>, String> {
    let dest = Path::new(&dest_dir);
    if !dest.is_dir() {
        return Err(format!("Thư mục đích không hợp lệ: {}", dest_dir));
    }
    let dest_norm = normalize_path_cmp(dest);
    let mut conflicts = Vec::new();

    for src_str in sources {
        let src = Path::new(&src_str);
        if let Some(parent) = src.parent() {
            if normalize_path_cmp(parent) == dest_norm {
                continue;
            }
        }
        if let Some(name) = src.file_name() {
            if dest.join(name).exists() {
                conflicts.push(name.to_string_lossy().to_string());
            }
        }
    }

    Ok(conflicts)
}

fn move_items_sync(
    app: Option<&AppHandle>,
    sources: Vec<String>,
    dest_dir: String,
    overwrite: bool,
) -> Result<Vec<String>, String> {
    let dest = Path::new(&dest_dir);
    if !dest.is_dir() {
        return Err(format!("Thư mục đích không hợp lệ: {}", dest_dir));
    }

    let dest_norm = normalize_path_cmp(dest);
    let total = sources.len();
    let op_id = format!("move-{}", chrono::Utc::now().timestamp_millis());
    let mut moved = Vec::new();

    for (idx, src_str) in sources.iter().enumerate() {
        let src = Path::new(src_str);
        if !src.exists() {
            continue;
        }
        let name = src
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .ok_or_else(|| "Tên file không hợp lệ".to_string())?;

        // Nếu thả vào chính thư mục cha hiện tại -> bỏ qua (không tự đổi tên)
        if let Some(parent) = src.parent() {
            if normalize_path_cmp(parent) == dest_norm {
                continue;
            }
        }

        let src_norm = normalize_path_cmp(src);
        if src.is_dir() && (dest_norm == src_norm || dest_norm.starts_with(&format!("{}\\", src_norm.trim_end_matches('\\')))) {
            return Err(format!("Không thể di chuyển thư mục vào chính nó: {}", name));
        }

        if let Some(app_handle) = app {
            let _ = app_handle.emit(
                "file-op-progress",
                FileOpProgress {
                    op_id: op_id.clone(),
                    kind: "move".to_string(),
                    current_item: name.clone(),
                    completed: idx,
                    total,
                    done: false,
                },
            );
        }

        let target = if overwrite {
            dest.join(&name)
        } else {
            unique_dest_path(dest, &name)
        };

        if overwrite && target.exists() {
            if target.is_dir() {
                fs::remove_dir_all(&target).map_err(|e| format!("Lỗi ghi đè thư mục {}: {}", name, e))?;
            } else {
                fs::remove_file(&target).map_err(|e| format!("Lỗi ghi đè tệp {}: {}", name, e))?;
            }
        }

        if fs::rename(src, &target).is_err() {
            if src.is_dir() {
                copy_dir_recursive(src, &target)?;
                fs::remove_dir_all(src).map_err(|e| format!("Lỗi xóa nguồn {}: {}", name, e))?;
            } else {
                fs::copy(src, &target).map_err(|e| format!("Lỗi di chuyển {}: {}", name, e))?;
                fs::remove_file(src).map_err(|e| format!("Lỗi xóa nguồn {}: {}", name, e))?;
            }
        }
        moved.push(target.to_string_lossy().to_string());
    }

    if let Some(app_handle) = app {
        let _ = app_handle.emit(
            "file-op-progress",
            FileOpProgress {
                op_id,
                kind: "move".to_string(),
                current_item: String::new(),
                completed: total,
                total,
                done: true,
            },
        );
    }

    Ok(moved)
}

#[tauri::command]
pub async fn move_items(
    app: AppHandle,
    sources: Vec<String>,
    dest_dir: String,
    overwrite: bool,
) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || move_items_sync(Some(&app), sources, dest_dir, overwrite))
        .await
        .map_err(|e| format!("Lỗi di chuyển tệp: {}", e))?
}

#[tauri::command]
pub fn rename_item(old_path: String, new_name: String) -> Result<String, String> {
    let trimmed = new_name.trim();
    if trimmed.is_empty() {
        return Err("Tên mới không được để trống".to_string());
    }
    let old = Path::new(&old_path);
    let parent = old
        .parent()
        .ok_or_else(|| "Không xác định được thư mục cha".to_string())?;
    let new_path = parent.join(trimmed);
    if new_path.exists() && new_path != old {
        return Err(format!("Đã tồn tại mục có tên '{}'", trimmed));
    }
    fs::rename(old, &new_path).map_err(|e| format!("Không thể đổi tên: {}", e))?;
    Ok(new_path.to_string_lossy().to_string())
}

pub fn batch_rename_items_sync(
    items: Vec<crate::models::BatchRenameEntry>,
) -> crate::models::BatchRenameResult {
    use std::path::PathBuf;
    let mut renamed = Vec::new();
    let mut failed = Vec::new();
    let mut staged: Vec<(String, PathBuf, PathBuf)> = Vec::new();
    let ts = chrono::Utc::now().timestamp_millis();

    for (idx, entry) in items.into_iter().enumerate() {
        let trimmed = entry.new_name.trim();
        if trimmed.is_empty() {
            failed.push((entry.old_path, "Tên mới không được để trống".to_string()));
            continue;
        }
        let old_p = Path::new(&entry.old_path);
        if !old_p.exists() {
            failed.push((entry.old_path, "Tệp/thư mục không tồn tại".to_string()));
            continue;
        }
        let Some(parent) = old_p.parent() else {
            failed.push((entry.old_path, "Không xác định được thư mục cha".to_string()));
            continue;
        };
        let final_p = parent.join(trimmed);
        if old_p == final_p {
            continue;
        }
        let temp_name = format!(".__xexp_ren_{}_{}", idx, ts);
        let temp_p = parent.join(temp_name);
        match fs::rename(old_p, &temp_p) {
            Ok(()) => staged.push((entry.old_path, temp_p, final_p)),
            Err(e) => failed.push((entry.old_path, format!("Lỗi đổi tên tạm: {}", e))),
        }
    }

    for (old_str, temp_p, final_p) in staged {
        if final_p.exists() {
            let _ = fs::rename(&temp_p, Path::new(&old_str));
            failed.push((
                old_str,
                format!(
                    "Đã tồn tại mục '{}'",
                    final_p
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_default()
                ),
            ));
            continue;
        }
        match fs::rename(&temp_p, &final_p) {
            Ok(()) => renamed.push((old_str, final_p.to_string_lossy().to_string())),
            Err(e) => {
                let _ = fs::rename(&temp_p, Path::new(&old_str));
                failed.push((old_str, format!("Lỗi đổi tên: {}", e)));
            }
        }
    }

    crate::models::BatchRenameResult { renamed, failed }
}

#[tauri::command]
pub async fn batch_rename_items(
    items: Vec<crate::models::BatchRenameEntry>,
) -> Result<crate::models::BatchRenameResult, String> {
    tokio::task::spawn_blocking(move || batch_rename_items_sync(items))
        .await
        .map_err(|e| format!("Lỗi đổi tên hàng loạt: {}", e))
}

#[tauri::command]
pub fn create_folder(parent_dir: String, name: String) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Tên thư mục không được để trống".to_string());
    }
    let target = Path::new(&parent_dir).join(trimmed);
    if target.exists() {
        return Err(format!("Thư mục '{}' đã tồn tại", trimmed));
    }
    fs::create_dir(&target).map_err(|e| format!("Không thể tạo thư mục: {}", e))?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
pub fn create_file(parent_dir: String, name: String) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Tên tệp không được để trống".to_string());
    }
    let target = Path::new(&parent_dir).join(trimmed);
    if target.exists() {
        return Err(format!("Tệp '{}' đã tồn tại", trimmed));
    }
    File::create(&target).map_err(|e| format!("Không thể tạo tệp: {}", e))?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
pub fn delete_to_trash(paths: Vec<String>) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    trash::delete_all(&paths).map_err(|e| format!("Không thể chuyển vào Recycle Bin: {}", e))
}

#[tauri::command]
pub fn delete_permanent(paths: Vec<String>) -> Result<(), String> {
    for p in paths {
        let path = Path::new(&p);
        if !path.exists() {
            continue;
        }
        if path.is_dir() {
            fs::remove_dir_all(path).map_err(|e| format!("Lỗi xóa thư mục {}: {}", p, e))?;
        } else {
            fs::remove_file(path).map_err(|e| format!("Lỗi xóa tệp {}: {}", p, e))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn read_file_preview(path: String, max_bytes: Option<usize>) -> Result<FilePreview, String> {
    let limit = max_bytes.unwrap_or(524_288);
    let file_path = Path::new(&path);
    let meta = fs::metadata(file_path).map_err(|e| format!("Không thể đọc tệp: {}", e))?;
    let total_bytes = meta.len();

    let mut file = File::open(file_path).map_err(|e| format!("Không thể mở tệp: {}", e))?;
    let mut buf = vec![0u8; limit.min(total_bytes as usize)];
    let n = file.read(&mut buf).map_err(|e| format!("Lỗi đọc tệp: {}", e))?;
    buf.truncate(n);

    if crate::folder_diff::is_likely_binary(&buf) {
        return Ok(FilePreview {
            kind: "binary".to_string(),
            content: None,
            truncated: false,
            total_bytes,
            line_count: 0,
        });
    }

    let (text, _) = crate::folder_diff::decode_text_auto(&buf, None);
    let line_count = text.lines().count();

    Ok(FilePreview {
        kind: "text".to_string(),
        content: Some(text),
        truncated: total_bytes > limit as u64,
        total_bytes,
        line_count,
    })
}

#[tauri::command]
pub fn get_folder_stats(path: String) -> Result<FolderStats, String> {
    let mut files = 0usize;
    let mut folders = 0usize;
    let read = fs::read_dir(&path).map_err(|e| e.to_string())?;
    for entry in read.flatten() {
        if let Ok(ft) = entry.file_type() {
            if ft.is_dir() {
                folders += 1;
            } else {
                files += 1;
            }
        }
    }
    Ok(FolderStats { files, folders })
}

#[tauri::command]
pub async fn calculate_folder_sizes(
    app: AppHandle,
    state: State<'_, FolderSizeManager>,
    request_id: String,
    folder_paths: Vec<String>,
) -> Result<(), String> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut map = state.active_requests.lock().map_err(|e| e.to_string())?;
        if let Some(prev) = map.insert(request_id.clone(), cancel_flag.clone()) {
            prev.store(true, Ordering::Relaxed);
        }
    }

    let cache_ref = state.cache.clone();
    let rid = request_id.clone();

    tokio::task::spawn_blocking(move || {
        for p_str in folder_paths {
            if cancel_flag.load(Ordering::Relaxed) {
                break;
            }
            if let Ok(c_guard) = cache_ref.lock() {
                if let Some((cached_sz, ts)) = c_guard.get(&p_str) {
                    if ts.elapsed().as_secs() < 60 {
                        let _ = app.emit(
                            "folder-size-update",
                            FolderSizeUpdate {
                                request_id: rid.clone(),
                                path: p_str,
                                size: *cached_sz,
                            },
                        );
                        continue;
                    }
                }
            }

            if let Some(sz) = compute_folder_size_cancellable(Path::new(&p_str), &cancel_flag) {
                if let Ok(mut c_guard) = cache_ref.lock() {
                    if c_guard.len() > 2000 {
                        c_guard.clear();
                    }
                    c_guard.insert(p_str.clone(), (sz, Instant::now()));
                }
                let _ = app.emit(
                    "folder-size-update",
                    FolderSizeUpdate {
                        request_id: rid.clone(),
                        path: p_str,
                        size: sz,
                    },
                );
            }
        }
    });

    Ok(())
}

#[tauri::command]
pub fn cancel_folder_sizes(
    state: State<'_, FolderSizeManager>,
    request_id: String,
) -> Result<(), String> {
    let mut map = state.active_requests.lock().map_err(|e| e.to_string())?;
    if let Some(flag) = map.remove(&request_id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("xexplorer_test_{}_{}", label, ts));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_list_create_rename_delete() {
        let root = make_temp_dir("crud");
        let sub = create_folder(root.to_string_lossy().to_string(), "docs".into()).unwrap();
        let file = create_file(sub.clone(), "hello.txt".into()).unwrap();

        let entries = list_directory_sync(sub.clone(), true, true, 0).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "hello.txt");
        assert_eq!(entries[0].extension, "txt");

        let renamed = rename_item(file, "world.md".into()).unwrap();
        assert!(Path::new(&renamed).exists());

        delete_permanent(vec![root.to_string_lossy().to_string()]).unwrap();
        assert!(!root.exists());
    }

    #[test]
    fn test_read_file_preview_text_and_binary() {
        let root = make_temp_dir("preview");
        let txt = root.join("sample.rs");
        fs::write(&txt, "fn main() {\n    println!(\"hi\");\n}\n").unwrap();
        let preview = read_file_preview(txt.to_string_lossy().to_string(), None).unwrap();
        assert_eq!(preview.kind, "text");
        assert_eq!(preview.line_count, 3);
        assert!(!preview.truncated);

        let bin = root.join("data.bin");
        fs::write(&bin, &[0u8, 1, 2, 3, 0, 255]).unwrap();
        let bin_preview = read_file_preview(bin.to_string_lossy().to_string(), None).unwrap();
        assert_eq!(bin_preview.kind, "binary");

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn test_compute_folder_size() {
        let root = make_temp_dir("fsize");
        let sub = root.join("nested");
        fs::create_dir_all(&sub).unwrap();
        fs::write(root.join("a.bin"), vec![1u8; 300]).unwrap();
        fs::write(sub.join("b.bin"), vec![2u8; 700]).unwrap();

        let cancel = AtomicBool::new(false);
        let sz = compute_folder_size_cancellable(&root, &cancel).unwrap();
        assert_eq!(sz, 1000);

        cancel.store(true, Ordering::Relaxed);
        assert!(compute_folder_size_cancellable(&root, &cancel).is_none());

        fs::remove_dir_all(&root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn test_get_drives_includes_c_drive() {
        let drives = get_drives_windows();
        assert!(drives.iter().any(|d| d.mount_point.eq_ignore_ascii_case("C:\\")));
    }

    #[test]
    fn test_format_network_drive_name() {
        assert_eq!(
            format_network_drive_name("\\\\192.168.1.10\\Shared", "Z:", ""),
            "Shared (\\\\192.168.1.10) (Z:)"
        );
        assert_eq!(
            format_network_drive_name("", "Y:", "NAS_Data"),
            "NAS_Data (Y:)"
        );
        assert_eq!(
            format_network_drive_name("", "X:", ""),
            "Network Drive (X:)"
        );
    }

    #[test]
    fn test_move_items_same_dir_noop_and_self_drop_guard() {
        let root = make_temp_dir("move_guard");
        let dir_a = root.join("dir_a");
        let dir_b = root.join("dir_b");
        let sub_a = dir_a.join("nested");
        fs::create_dir_all(&sub_a).unwrap();
        fs::create_dir_all(&dir_b).unwrap();

        let file_a = dir_a.join("sample.txt");
        fs::write(&file_a, "v1").unwrap();

        // Thả vào chính thư mục cha -> no-op
        let noop = move_items_sync(
            None,
            vec![file_a.to_string_lossy().to_string()],
            dir_a.to_string_lossy().to_string(),
            false,
        )
        .unwrap();
        assert!(noop.is_empty());
        assert!(file_a.exists());

        // Kéo thư mục vào thư mục con của chính nó -> Err
        let err = move_items_sync(
            None,
            vec![dir_a.to_string_lossy().to_string()],
            sub_a.to_string_lossy().to_string(),
            false,
        );
        assert!(err.is_err());

        // Phát hiện trùng tên và ghi đè thành công
        let file_b = dir_b.join("sample.txt");
        fs::write(&file_b, "old").unwrap();
        let conflicts = check_name_conflicts(
            vec![file_a.to_string_lossy().to_string()],
            dir_b.to_string_lossy().to_string(),
        )
        .unwrap();
        assert_eq!(conflicts, vec!["sample.txt"]);

        let moved = move_items_sync(
            None,
            vec![file_a.to_string_lossy().to_string()],
            dir_b.to_string_lossy().to_string(),
            true,
        )
        .unwrap();
        assert_eq!(moved.len(), 1);
        assert!(!file_a.exists());
        assert_eq!(fs::read_to_string(&file_b).unwrap(), "v1");

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn test_parse_unc_server_root_and_normalize() {
        assert_eq!(normalize_input_path("¥¥172.16.2.123"), "\\\\172.16.2.123");
        assert_eq!(
            normalize_input_path("//172.16.2.123/Shared"),
            "\\\\172.16.2.123\\Shared"
        );
        assert_eq!(
            parse_unc_server_root("\\\\172.16.2.123"),
            Some("\\\\172.16.2.123".to_string())
        );
        assert_eq!(
            parse_unc_server_root("¥¥172.16.2.123\\"),
            Some("\\\\172.16.2.123".to_string())
        );
        assert_eq!(parse_unc_server_root("\\\\172.16.2.123\\Shared"), None);
        assert_eq!(parse_unc_server_root("C:\\Users"), None);
    }

    #[test]
    fn test_batch_rename_swap_and_numbering() {
        let root = make_temp_dir("batch_rename");
        let a = root.join("a.txt");
        let b = root.join("b.txt");
        fs::write(&a, "alpha").unwrap();
        fs::write(&b, "beta").unwrap();

        let res = batch_rename_items_sync(vec![
            crate::models::BatchRenameEntry {
                old_path: a.to_string_lossy().to_string(),
                new_name: "b.txt".to_string(),
            },
            crate::models::BatchRenameEntry {
                old_path: b.to_string_lossy().to_string(),
                new_name: "a.txt".to_string(),
            },
        ]);

        assert_eq!(res.renamed.len(), 2);
        assert!(res.failed.is_empty());
        assert_eq!(fs::read_to_string(&a).unwrap(), "beta");
        assert_eq!(fs::read_to_string(&b).unwrap(), "alpha");

        fs::remove_dir_all(&root).unwrap();
    }
}
