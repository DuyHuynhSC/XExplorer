#[cfg(windows)]
mod win_drag {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};

    use windows::core::{implement, HRESULT, PCWSTR};
    use windows::Win32::Foundation::{
        BOOL, DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, HWND, S_OK,
    };
    use windows::Win32::System::Com::{CoTaskMemFree, IDataObject};
    use windows::Win32::System::Ole::{
        DoDragDrop, IDropSource, IDropSource_Impl, OleInitialize, OleUninitialize, DROPEFFECT,
        DROPEFFECT_COPY,
    };
    use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
    use windows::Win32::UI::Shell::Common::ITEMIDLIST;
    use windows::Win32::UI::Shell::{
        IShellFolder, SHBindToObject, SHCreateDataObject, SHParseDisplayName,
    };

    static DRAG_ACTIVE: AtomicBool = AtomicBool::new(false);

    #[implement(IDropSource)]
    struct SimpleDropSource;

    impl IDropSource_Impl for SimpleDropSource_Impl {
        fn QueryContinueDrag(
            &self,
            fescapepressed: BOOL,
            grfkeystate: MODIFIERKEYS_FLAGS,
        ) -> HRESULT {
            if fescapepressed.as_bool() {
                return DRAGDROP_S_CANCEL;
            }
            // MK_LBUTTON = 0x0001
            if (grfkeystate.0 & 0x0001) == 0 {
                return DRAGDROP_S_DROP;
            }
            S_OK
        }

        fn GiveFeedback(&self, _dweffect: DROPEFFECT) -> HRESULT {
            DRAGDROP_S_USEDEFAULTCURSORS
        }
    }

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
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

    unsafe fn create_shell_data_object(
        paths: &[String],
    ) -> Result<(IDataObject, Vec<*mut ITEMIDLIST>), String> {
        let existing: Vec<&String> = paths.iter().filter(|p| Path::new(p).exists()).collect();
        if existing.is_empty() {
            return Err("Không có tệp hợp lệ để kéo".to_string());
        }

        let mut full_pidls: Vec<*mut ITEMIDLIST> = Vec::new();
        let first_parent: Option<PathBuf> = Path::new(existing[0])
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .map(|p| p.to_path_buf());
        let same_parent = first_parent.is_some()
            && existing
                .iter()
                .all(|p| Path::new(p).parent().map(|pp| pp.to_path_buf()) == first_parent);

        if same_parent {
            let parent_path = first_parent.unwrap();
            let parent_w = to_wide(&parent_path.to_string_lossy());
            let mut parent_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
            if SHParseDisplayName(PCWSTR(parent_w.as_ptr()), None, &mut parent_pidl, 0, None)
                .is_ok()
            {
                full_pidls.push(parent_pidl);
                if let Ok(parent_folder) =
                    SHBindToObject::<_, _, IShellFolder>(None, parent_pidl, None)
                {
                    let mut rel_pidls: Vec<*const ITEMIDLIST> = Vec::new();
                    let mut ok = true;
                    for p in &existing {
                        let pw = to_wide(p);
                        let mut item_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
                        if SHParseDisplayName(PCWSTR(pw.as_ptr()), None, &mut item_pidl, 0, None)
                            .is_err()
                        {
                            ok = false;
                            break;
                        }
                        full_pidls.push(item_pidl);
                        rel_pidls.push(il_find_last_id(item_pidl));
                    }
                    if ok && !rel_pidls.is_empty() {
                        if let Ok(data_obj) =
                            parent_folder.GetUIObjectOf::<_, IDataObject>(HWND::default(), &rel_pidls, None)
                        {
                            return Ok((data_obj, full_pidls));
                        }
                    }
                }
            }
            for p in full_pidls.drain(..) {
                CoTaskMemFree(Some(p as *const _));
            }
        }

        let mut item_pidls: Vec<*const ITEMIDLIST> = Vec::new();
        for p in &existing {
            let pw = to_wide(p);
            let mut item_pidl: *mut ITEMIDLIST = std::ptr::null_mut();
            if let Err(e) = SHParseDisplayName(PCWSTR(pw.as_ptr()), None, &mut item_pidl, 0, None) {
                for allocated in full_pidls {
                    CoTaskMemFree(Some(allocated as *const _));
                }
                return Err(format!("SHParseDisplayName lỗi: {}", e));
            }
            full_pidls.push(item_pidl);
            item_pidls.push(item_pidl as *const ITEMIDLIST);
        }

        match SHCreateDataObject(None, Some(&item_pidls), None) {
            Ok(data_obj) => Ok((data_obj, full_pidls)),
            Err(e) => {
                for allocated in full_pidls {
                    CoTaskMemFree(Some(allocated as *const _));
                }
                Err(format!("SHCreateDataObject lỗi: {}", e))
            }
        }
    }

    pub unsafe fn run_native_drag(paths: Vec<String>) -> Result<String, String> {
        let ole_hr = OleInitialize(None);
        let res = (|| -> Result<String, String> {
            let (data_obj, full_pidls) = create_shell_data_object(&paths)?;
            let drop_source: IDropSource = SimpleDropSource.into();
            let mut effect = DROPEFFECT(0);
            let hr = DoDragDrop(&data_obj, &drop_source, DROPEFFECT_COPY, &mut effect);
            for p in full_pidls {
                CoTaskMemFree(Some(p as *const _));
            }
            if hr == DRAGDROP_S_DROP {
                Ok("copied".to_string())
            } else if hr == DRAGDROP_S_CANCEL {
                Ok("cancelled".to_string())
            } else {
                Ok("done".to_string())
            }
        })();

        if ole_hr.is_ok() {
            OleUninitialize();
        }
        res
    }

    pub async fn start_drag_on_main_thread(
        window: tauri::Window,
        paths: Vec<String>,
    ) -> Result<String, String> {
        if paths.is_empty() {
            return Ok("empty".to_string());
        }
        if DRAG_ACTIVE
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Ok("busy".to_string());
        }

        let (tx, rx) = tokio::sync::oneshot::channel();
        let dispatch_res = window.run_on_main_thread(move || {
            let res = unsafe { run_native_drag(paths) };
            DRAG_ACTIVE.store(false, Ordering::SeqCst);
            let _ = tx.send(res);
        });

        if let Err(e) = dispatch_res {
            DRAG_ACTIVE.store(false, Ordering::SeqCst);
            return Err(e.to_string());
        }

        rx.await
            .map_err(|_| "Native drag channel closed".to_string())?
    }
}

#[tauri::command]
pub async fn start_native_file_drag(
    window: tauri::Window,
    paths: Vec<String>,
) -> Result<String, String> {
    #[cfg(windows)]
    {
        win_drag::start_drag_on_main_thread(window, paths).await
    }
    #[cfg(not(windows))]
    {
        let _ = (window, paths);
        Ok("unsupported".to_string())
    }
}
