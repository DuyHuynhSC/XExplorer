use crate::models::{CompareMenuOptions, ContextMenuResult};

#[cfg(windows)]
mod win_menu {
    use super::{CompareMenuOptions, ContextMenuResult};
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};

    use windows::core::{Interface, PCSTR, PCWSTR, PSTR, PWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Ole::{OleInitialize, OleUninitialize};
    use windows::Win32::UI::Shell::Common::ITEMIDLIST;
    use windows::Win32::UI::Shell::{
        IContextMenu, IContextMenu2, IContextMenu3, IShellFolder, SHBindToObject,
        SHParseDisplayName, CMINVOKECOMMANDINFOEX, CMF_EXTENDEDVERBS, CMF_EXPLORE, CMF_NORMAL,
        GCS_VERBW, SEE_MASK_UNICODE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow,
        GetCursorPos, GetWindowLongPtrW, InsertMenuW, PostMessageW, RegisterClassW,
        SetForegroundWindow, SetWindowLongPtrW, TrackPopupMenuEx, GWLP_USERDATA, HMENU,
        MF_BYPOSITION, MF_SEPARATOR, MF_STRING, SW_SHOW, TPM_RETURNCMD, TPM_RIGHTBUTTON,
        WM_DRAWITEM, WM_INITMENUPOPUP, WM_MEASUREITEM, WM_MENUCHAR, WM_NULL, WNDCLASSW,
        WS_EX_TOOLWINDOW, WS_POPUP,
    };

    pub static MENU_OPEN: AtomicBool = AtomicBool::new(false);

    const ID_CMD_FIRST: u32 = 1;
    const ID_CMD_LAST: u32 = 0x7FFF;
    const ID_XEXPLORER_OPEN_NEW_TAB: u32 = 0x8001;
    const ID_XEXPLORER_OPEN_SPLIT: u32 = 0x8002;
    const ID_XEXPLORER_QUICK_PREVIEW: u32 = 0x8003;
    const ID_XEXPLORER_ASSIGN_TAG: u32 = 0x8004;
    const ID_XEXPLORER_COMPARE_FOLDERS: u32 = 0x8005;
    const ID_XEXPLORER_SELECT_COMPARE_LEFT: u32 = 0x8006;

    struct MenuHookState {
        cm2: Option<IContextMenu2>,
        cm3: Option<IContextMenu3>,
    }

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    unsafe extern "system" fn menu_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut MenuHookState;
        if !ptr.is_null() {
            let state = &*ptr;
            match msg {
                WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM => {
                    if let Some(ref cm3) = state.cm3 {
                        let mut res = LRESULT(0);
                        if cm3
                            .HandleMenuMsg2(msg, wparam, lparam, Some(&mut res))
                            .is_ok()
                        {
                            return res;
                        }
                    }
                    if let Some(ref cm2) = state.cm2 {
                        if cm2.HandleMenuMsg(msg, wparam, lparam).is_ok() {
                            return LRESULT(0);
                        }
                    }
                }
                WM_MENUCHAR => {
                    if let Some(ref cm3) = state.cm3 {
                        let mut res = LRESULT(0);
                        if cm3
                            .HandleMenuMsg2(msg, wparam, lparam, Some(&mut res))
                            .is_ok()
                        {
                            return res;
                        }
                    }
                }
                _ => {}
            }
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    unsafe fn create_helper_window(owner_hwnd: HWND) -> Result<HWND, String> {
        let class_name = to_wide("XExplorerContextMenuHelper");
        let hinstance = GetModuleHandleW(None).map_err(|e| e.to_string())?;

        let wc = WNDCLASSW {
            lpfnWndProc: Some(menu_wnd_proc),
            hInstance: hinstance.into(),
            lpszClassName: PCWSTR(class_name.as_ptr()),
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);

        CreateWindowExW(
            WS_EX_TOOLWINDOW,
            PCWSTR(class_name.as_ptr()),
            PCWSTR(class_name.as_ptr()),
            WS_POPUP,
            0,
            0,
            0,
            0,
            owner_hwnd,
            None,
            hinstance,
            None,
        )
        .map_err(|e| format!("Không thể tạo helper window: {}", e))
    }

    unsafe fn il_find_last_id(mut pidl: *const ITEMIDLIST) -> *const ITEMIDLIST {
        if pidl.is_null() {
            return std::ptr::null();
        }
        let mut last = pidl;
        loop {
            let cb = (*pidl).mkid.cb;
            if cb == 0 {
                break;
            }
            last = pidl;
            pidl = (pidl as *const u8).add(cb as usize) as *const ITEMIDLIST;
        }
        last
    }

    unsafe fn get_verb(cm: &IContextMenu, cmd_offset: usize) -> Option<String> {
        let mut buf = [0u16; 128];
        let hr = cm.GetCommandString(
            cmd_offset,
            GCS_VERBW,
            None,
            PSTR(buf.as_mut_ptr() as *mut u8),
            buf.len() as u32,
        );
        if hr.is_ok() {
            let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            let s = String::from_utf16_lossy(&buf[..len]);
            if !s.is_empty() {
                return Some(s.to_lowercase());
            }
        }
        None
    }

    unsafe fn insert_xexplorer_items(
        hmenu: HMENU,
        paths: &[String],
        is_background: bool,
        compare_options: Option<&CompareMenuOptions>,
    ) {
        if is_background || paths.is_empty() {
            return;
        }
        let mut pos = 0u32;
        if paths.len() == 1 {
            let p = Path::new(&paths[0]);
            if p.is_dir() {
                let t1 = to_wide("Open in New Tab");
                let t2 = to_wide("Open in Split Pane");
                let _ = InsertMenuW(hmenu, pos, MF_BYPOSITION | MF_STRING, ID_XEXPLORER_OPEN_NEW_TAB as usize, PCWSTR(t1.as_ptr()));
                pos += 1;
                let _ = InsertMenuW(hmenu, pos, MF_BYPOSITION | MF_STRING, ID_XEXPLORER_OPEN_SPLIT as usize, PCWSTR(t2.as_ptr()));
                pos += 1;
            } else {
                let t1 = to_wide("Quick Preview");
                let _ = InsertMenuW(hmenu, pos, MF_BYPOSITION | MF_STRING, ID_XEXPLORER_QUICK_PREVIEW as usize, PCWSTR(t1.as_ptr()));
                pos += 1;
            }
        }
        if let Some(opts) = compare_options {
            if paths.iter().all(|p| Path::new(p).is_dir()) {
                if let Some(ref label) = opts.compare_label {
                    if !label.is_empty() {
                        let tw = to_wide(label);
                        let _ = InsertMenuW(
                            hmenu,
                            pos,
                            MF_BYPOSITION | MF_STRING,
                            ID_XEXPLORER_COMPARE_FOLDERS as usize,
                            PCWSTR(tw.as_ptr()),
                        );
                        pos += 1;
                    }
                }
                if let Some(ref label) = opts.select_left_label {
                    if !label.is_empty() {
                        let tw = to_wide(label);
                        let _ = InsertMenuW(
                            hmenu,
                            pos,
                            MF_BYPOSITION | MF_STRING,
                            ID_XEXPLORER_SELECT_COMPARE_LEFT as usize,
                            PCWSTR(tw.as_ptr()),
                        );
                        pos += 1;
                    }
                }
            }
        }
        let t_tag = to_wide("Gắn Tag màu... (1-9)");
        let _ = InsertMenuW(hmenu, pos, MF_BYPOSITION | MF_STRING, ID_XEXPLORER_ASSIGN_TAG as usize, PCWSTR(t_tag.as_ptr()));
        pos += 1;
        let _ = InsertMenuW(hmenu, pos, MF_BYPOSITION | MF_SEPARATOR, 0, PCWSTR::null());
    }

    pub unsafe fn run_context_menu(
        owner_hwnd: HWND,
        paths: Vec<String>,
        is_background: bool,
        shift_held: bool,
        compare_options: Option<CompareMenuOptions>,
    ) -> Result<ContextMenuResult, String> {
        if paths.is_empty() {
            return Ok(ContextMenuResult::None);
        }

        // Check if multi-select items share the same parent directory
        if !is_background && paths.len() > 1 {
            let first_parent = Path::new(&paths[0]).parent().map(|p| p.to_path_buf());
            let same_parent = paths
                .iter()
                .all(|p| Path::new(p).parent().map(|pp| pp.to_path_buf()) == first_parent);
            if !same_parent {
                return Ok(ContextMenuResult::FallbackNeeded);
            }
        }

        let ole_hr = OleInitialize(None);

        let result = (|| -> Result<ContextMenuResult, String> {
            let mut full_pidls: Vec<*mut ITEMIDLIST> = Vec::new();
            let cm: IContextMenu = if is_background {
                let dir_w = to_wide(&paths[0]);
                let mut dir_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                SHParseDisplayName(PCWSTR(dir_w.as_ptr()), None, &mut dir_pidl, 0, None)
                    .map_err(|e| format!("SHParseDisplayName lỗi: {}", e))?;
                full_pidls.push(dir_pidl);

                let folder: IShellFolder = SHBindToObject(None, dir_pidl, None)
                    .map_err(|e| format!("SHBindToObject lỗi: {}", e))?;
                let hwnd_null = HWND::default();
                folder
                    .CreateViewObject(hwnd_null)
                    .map_err(|e| format!("CreateViewObject lỗi: {}", e))?
            } else {
                let first_path = Path::new(&paths[0]);
                let parent_path: PathBuf = match first_path.parent() {
                    Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
                    _ => PathBuf::from(&paths[0]),
                };

                // Handle drive root like "C:\"
                if first_path.parent().is_none() || first_path.parent() == Some(Path::new("")) {
                    let item_w = to_wide(&paths[0]);
                    let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                    SHParseDisplayName(PCWSTR(item_w.as_ptr()), None, &mut pidl, 0, None)
                        .map_err(|e| format!("SHParseDisplayName lỗi: {}", e))?;
                    full_pidls.push(pidl);
                    let desktop_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                    let desktop: IShellFolder = SHBindToObject(None, desktop_pidl, None)
                        .map_err(|e| format!("Bind Desktop lỗi: {}", e))?;
                    let rel = il_find_last_id(pidl);
                    let pidl_slice = [rel];
                    desktop
                        .GetUIObjectOf(HWND::default(), &pidl_slice, None)
                        .map_err(|e| format!("GetUIObjectOf lỗi: {}", e))?
                } else {
                    let parent_w = to_wide(&parent_path.to_string_lossy());
                    let mut parent_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                    SHParseDisplayName(PCWSTR(parent_w.as_ptr()), None, &mut parent_pidl, 0, None)
                        .map_err(|e| format!("SHParseDisplayName parent lỗi: {}", e))?;
                    full_pidls.push(parent_pidl);

                    let parent_folder: IShellFolder = SHBindToObject(None, parent_pidl, None)
                        .map_err(|e| format!("SHBindToObject parent lỗi: {}", e))?;

                    let mut rel_pidls: Vec<*const ITEMIDLIST> = Vec::with_capacity(paths.len());
                    for p in &paths {
                        let pw = to_wide(p);
                        let mut item_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                        SHParseDisplayName(PCWSTR(pw.as_ptr()), None, &mut item_pidl, 0, None)
                            .map_err(|e| format!("SHParseDisplayName item lỗi: {}", e))?;
                        full_pidls.push(item_pidl);
                        rel_pidls.push(il_find_last_id(item_pidl));
                    }

                    parent_folder
                        .GetUIObjectOf(HWND::default(), &rel_pidls, None)
                        .map_err(|e| format!("GetUIObjectOf lỗi: {}", e))?
                }
            };

            let helper_hwnd = create_helper_window(owner_hwnd)?;
            let mut hook_state = Box::new(MenuHookState {
                cm2: cm.cast::<IContextMenu2>().ok(),
                cm3: cm.cast::<IContextMenu3>().ok(),
            });
            SetWindowLongPtrW(
                helper_hwnd,
                GWLP_USERDATA,
                (&mut *hook_state as *mut MenuHookState) as isize,
            );

            let hmenu = CreatePopupMenu().map_err(|e| e.to_string())?;
            let mut flags = CMF_NORMAL | CMF_EXPLORE;
            if shift_held {
                flags |= CMF_EXTENDEDVERBS;
            }

            let q_res = cm.QueryContextMenu(hmenu, 0, ID_CMD_FIRST, ID_CMD_LAST, flags);
            if let Err(e) = q_res {
                let _ = DestroyMenu(hmenu);
                let _ = DestroyWindow(helper_hwnd);
                for p in full_pidls {
                    CoTaskMemFree(Some(p as *const _));
                }
                return Err(format!("QueryContextMenu lỗi: {}", e));
            }

            insert_xexplorer_items(hmenu, &paths, is_background, compare_options.as_ref());

            let mut pt = POINT::default();
            let _ = GetCursorPos(&mut pt);
            let _ = SetForegroundWindow(owner_hwnd);

            let selected_cmd = TrackPopupMenuEx(
                hmenu,
                (TPM_RETURNCMD | TPM_RIGHTBUTTON).0,
                pt.x,
                pt.y,
                helper_hwnd,
                None,
            );
            let _ = PostMessageW(owner_hwnd, WM_NULL, WPARAM(0), LPARAM(0));

            let cmd_id = selected_cmd.0 as u32;
            let outcome = if cmd_id == 0 {
                ContextMenuResult::None
            } else if cmd_id == ID_XEXPLORER_OPEN_NEW_TAB {
                ContextMenuResult::OpenInNewTab {
                    path: paths[0].clone(),
                }
            } else if cmd_id == ID_XEXPLORER_OPEN_SPLIT {
                ContextMenuResult::OpenInSplitPane {
                    path: paths[0].clone(),
                }
            } else if cmd_id == ID_XEXPLORER_QUICK_PREVIEW {
                ContextMenuResult::QuickPreview {
                    path: paths[0].clone(),
                }
            } else if cmd_id == ID_XEXPLORER_ASSIGN_TAG {
                ContextMenuResult::AssignTag {
                    paths: paths.clone(),
                }
            } else if cmd_id == ID_XEXPLORER_COMPARE_FOLDERS {
                ContextMenuResult::CompareFolders
            } else if cmd_id == ID_XEXPLORER_SELECT_COMPARE_LEFT {
                ContextMenuResult::SelectCompareLeft {
                    path: paths[0].clone(),
                }
            } else if (ID_CMD_FIRST..=ID_CMD_LAST).contains(&cmd_id) {
                let offset = (cmd_id - ID_CMD_FIRST) as usize;
                let verb = get_verb(&cm, offset);

                if !is_background && paths.len() == 1 {
                    let single_path = &paths[0];
                    if verb.as_deref() == Some("rename") {
                        ContextMenuResult::Rename {
                            path: single_path.clone(),
                        }
                    } else if verb.as_deref() == Some("open") && Path::new(single_path).is_dir() {
                        ContextMenuResult::OpenFolder {
                            path: single_path.clone(),
                        }
                    } else {
                        invoke_shell_command(&cm, owner_hwnd, offset, &pt)?;
                        ContextMenuResult::HandledByShell
                    }
                } else {
                    invoke_shell_command(&cm, owner_hwnd, offset, &pt)?;
                    ContextMenuResult::HandledByShell
                }
            } else {
                ContextMenuResult::None
            };

            SetWindowLongPtrW(helper_hwnd, GWLP_USERDATA, 0);
            let _ = DestroyMenu(hmenu);
            let _ = DestroyWindow(helper_hwnd);
            for p in full_pidls {
                CoTaskMemFree(Some(p as *const _));
            }
            Ok(outcome)
        })();

        if ole_hr.is_ok() {
            OleUninitialize();
        }
        result
    }

    unsafe fn invoke_shell_command(
        cm: &IContextMenu,
        hwnd: HWND,
        cmd_offset: usize,
        pt: &POINT,
    ) -> Result<(), String> {
        let mut ici = CMINVOKECOMMANDINFOEX {
            cbSize: std::mem::size_of::<CMINVOKECOMMANDINFOEX>() as u32,
            fMask: SEE_MASK_UNICODE,
            hwnd,
            lpVerb: PCSTR(cmd_offset as *const u8),
            lpVerbW: PCWSTR(cmd_offset as *const u16),
            nShow: SW_SHOW.0,
            ptInvoke: *pt,
            ..Default::default()
        };
        // Avoid setting lpDirectoryW to null issues; default is fine
        let _ = PWSTR::null();
        cm.InvokeCommand(&mut ici as *mut CMINVOKECOMMANDINFOEX as *mut _)
            .map_err(|e| format!("InvokeCommand lỗi: {}", e))
    }

    pub async fn show_menu_on_main_thread(
        window: tauri::Window,
        paths: Vec<String>,
        is_background: bool,
        shift_held: bool,
        compare_options: Option<CompareMenuOptions>,
    ) -> Result<ContextMenuResult, String> {
        if MENU_OPEN
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Ok(ContextMenuResult::None);
        }

        let raw_hwnd = match window.hwnd() {
            Ok(h) => h,
            Err(e) => {
                MENU_OPEN.store(false, Ordering::SeqCst);
                return Err(e.to_string());
            }
        };
        let owner_hwnd_val = raw_hwnd.0 as isize;
        let (tx, rx) = tokio::sync::oneshot::channel();

        let dispatch_res = window.run_on_main_thread(move || {
            let res = unsafe {
                run_context_menu(
                    HWND(owner_hwnd_val as *mut _),
                    paths,
                    is_background,
                    shift_held,
                    compare_options,
                )
            };
            MENU_OPEN.store(false, Ordering::SeqCst);
            let _ = tx.send(res);
        });

        if let Err(e) = dispatch_res {
            MENU_OPEN.store(false, Ordering::SeqCst);
            return Err(e.to_string());
        }

        rx.await
            .map_err(|_| "Context menu channel closed".to_string())?
    }
}

#[tauri::command]
pub async fn show_shell_context_menu(
    window: tauri::Window,
    paths: Vec<String>,
    shift_held: bool,
    compare_options: Option<CompareMenuOptions>,
) -> Result<ContextMenuResult, String> {
    #[cfg(windows)]
    {
        win_menu::show_menu_on_main_thread(window, paths, false, shift_held, compare_options).await
    }
    #[cfg(not(windows))]
    {
        let _ = (window, paths, shift_held, compare_options);
        Ok(ContextMenuResult::FallbackNeeded)
    }
}

#[tauri::command]
pub async fn show_background_context_menu(
    window: tauri::Window,
    dir_path: String,
    shift_held: bool,
) -> Result<ContextMenuResult, String> {
    #[cfg(windows)]
    {
        win_menu::show_menu_on_main_thread(window, vec![dir_path], true, shift_held, None).await
    }
    #[cfg(not(windows))]
    {
        let _ = (window, dir_path, shift_held);
        Ok(ContextMenuResult::FallbackNeeded)
    }
}
