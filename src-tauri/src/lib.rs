mod ai_client;
mod app_uninstaller;
mod archive_ops;
mod context_menu;
mod devkit;
mod disk_analyzer;
mod folder_diff;
mod fs_ops;
mod ftp_cleaner;
mod models;
mod native_drag;
mod office_preview;
mod persistence;
mod project_manager;
mod redmine_agent;
mod redmine_client;
mod search;
mod shell;
mod system_updater;
mod util;
mod watcher;
mod win_integration;

use ai_client::AiManager;
use app_uninstaller::AppUninstallerState;
use disk_analyzer::DiskAnalyzerManager;
use folder_diff::FolderDiffManager;
use fs_ops::FolderSizeManager;
use ftp_cleaner::FtpManagerState;
use redmine_agent::RedmineAgentManager;
use search::SearchManager;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};
use watcher::WatcherManager;
use win_integration::{GlobalHotkeyManager, PendingCliPath};

fn show_and_focus_main(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn hide_to_tray(window: tauri::Window) {
    let _ = window.hide();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let startup_args: Vec<String> = std::env::args().collect();
    let initial_cli_dir = win_integration::extract_cli_dir_arg(&startup_args);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            show_and_focus_main(app);
            if let Some(dir) = win_integration::extract_cli_dir_arg(&args) {
                let _ = app.emit("cli-open-path", dir);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(WatcherManager::new())
        .manage(SearchManager::new())
        .manage(DiskAnalyzerManager::new())
        .manage(FolderDiffManager::new())
        .manage(FolderSizeManager::new())
        .manage(FtpManagerState::new())
        .manage(AppUninstallerState::new())
        .manage(AiManager::new())
        .manage(RedmineAgentManager::new())
        .manage(project_manager::ProjectManagerState::new())
        .manage(GlobalHotkeyManager::new())
        .manage(PendingCliPath::new(initial_cli_dir))
        .setup(|app| {
            let show_i = MenuItem::with_id(app, "show", "Hiện XExplorer", true, None::<&str>)?;
            let disk_i = MenuItem::with_id(
                app,
                "disk_analyzer",
                "Phân tích dung lượng Ổ C",
                true,
                None::<&str>,
            )?;
            let updater_i = MenuItem::with_id(
                app,
                "updater",
                "Kiểm tra cập nhật App & Driver",
                true,
                None::<&str>,
            )?;
            let ftp_i = MenuItem::with_id(
                app,
                "ftp_manager",
                "Quản lý & Dọn dẹp FTP",
                true,
                None::<&str>,
            )?;
            let uninstaller_i = MenuItem::with_id(
                app,
                "app_uninstaller",
                "Gỡ cài đặt Ứng dụng",
                true,
                None::<&str>,
            )?;
            let devkit_i = MenuItem::with_id(
                app,
                "devkit",
                "DevKit — Công cụ Lập trình",
                true,
                None::<&str>,
            )?;
            let redmine_i = MenuItem::with_id(
                app,
                "redmine",
                "Redmine AI Agent",
                true,
                None::<&str>,
            )?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_i = MenuItem::with_id(app, "quit", "Thoát hoàn toàn", true, None::<&str>)?;

            let menu = Menu::with_items(app, &[&show_i, &disk_i, &updater_i, &ftp_i, &uninstaller_i, &devkit_i, &redmine_i, &sep, &quit_i])?;

            let mut builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("XExplorer")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_and_focus_main(app),
                    "disk_analyzer" => {
                        show_and_focus_main(app);
                        let _ = app.emit("tray-action", "disk_analyzer");
                    }
                    "updater" => {
                        show_and_focus_main(app);
                        let _ = app.emit("tray-action", "updater");
                    }
                    "ftp_manager" => {
                        show_and_focus_main(app);
                        let _ = app.emit("tray-action", "ftp_manager");
                    }
                    "app_uninstaller" => {
                        show_and_focus_main(app);
                        let _ = app.emit("tray-action", "app_uninstaller");
                    }
                    "devkit" => {
                        show_and_focus_main(app);
                        let _ = app.emit("tray-action", "devkit");
                    }
                    "redmine" => {
                        show_and_focus_main(app);
                        let _ = app.emit("tray-action", "redmine");
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(win) = app.get_webview_window("main") {
                            if win.is_visible().unwrap_or(false) {
                                let _ = win.hide();
                            } else {
                                show_and_focus_main(app);
                            }
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                builder = builder.icon(icon);
            }

            builder.build(app)?;
            win_integration::init_saved_hotkey(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let diff_mgr = window.state::<FolderDiffManager>();
                    if diff_mgr.is_modal_open() {
                        let _ = window.emit("folder-diff-close-requested", ());
                    } else {
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            fs_ops::list_directory,
            fs_ops::get_drives,
            fs_ops::get_quick_access,
            fs_ops::copy_items,
            fs_ops::move_items,
            fs_ops::check_name_conflicts,
            fs_ops::rename_item,
            fs_ops::batch_rename_items,
            archive_ops::compress_to_zip,
            archive_ops::extract_zip,
            fs_ops::create_folder,
            fs_ops::delete_to_trash,
            fs_ops::delete_permanent,
            fs_ops::read_file_preview,
            office_preview::read_office_preview,
            fs_ops::get_folder_stats,
            fs_ops::calculate_folder_sizes,
            fs_ops::cancel_folder_sizes,
            shell::open_path,
            shell::open_in_terminal,
            shell::reveal_in_explorer,
            shell::show_properties,
            context_menu::show_shell_context_menu,
            context_menu::show_background_context_menu,
            watcher::sync_watched_paths,
            search::start_deep_search,
            search::cancel_deep_search,
            disk_analyzer::scan_c_cleanup_suggestions,
            disk_analyzer::start_disk_analysis,
            disk_analyzer::cancel_disk_analysis,
            disk_analyzer::cleanup_disk_items,
            disk_analyzer::cancel_cleanup,
            system_updater::check_app_updates,
            system_updater::upgrade_apps,
            system_updater::check_driver_updates,
            system_updater::open_windows_update_settings,
            system_updater::open_device_manager,
            ai_client::ai_list_models,
            ai_client::ai_test_connection,
            ai_client::ai_chat_stream,
            ai_client::ai_cancel_stream,
            ai_client::ai_natural_filter,
            ai_client::ai_compare_files,
            ai_client::ai_advise_disk_item,
            folder_diff::start_folder_diff,
            folder_diff::cancel_folder_diff,
            folder_diff::set_folder_diff_modal_open,
            folder_diff::compute_file_diff,
            folder_diff::sync_diff_files,
            folder_diff::save_diff_file_content,
            folder_diff::recheck_diff_entry,
            native_drag::start_native_file_drag,
            hide_to_tray,
            persistence::load_app_data,
            persistence::save_app_data,
            project_manager::project_protect_secret,
            project_manager::project_excel_import,
            project_manager::project_excel_export,
            project_manager::project_excel_template,
            project_manager::oracle_check_client,
            project_manager::oracle_test_connection,
            project_manager::oracle_find_objects,
            project_manager::project_cleanup_start,
            project_manager::project_cleanup_cancel,
            win_integration::get_windows_integration_status,
            win_integration::set_windows_autostart,
            win_integration::set_explorer_context_menu,
            win_integration::set_global_hotkey,
            win_integration::take_pending_cli_path,
            ftp_cleaner::load_ftp_profiles,
            ftp_cleaner::save_ftp_profiles,
            ftp_cleaner::import_workmanagement_ftp_config,
            ftp_cleaner::ftp_test_connection,
            ftp_cleaner::ftp_list_folders,
            ftp_cleaner::ftp_scan_candidates,
            ftp_cleaner::ftp_execute_cleanup,
            ftp_cleaner::ftp_list_directory,
            ftp_cleaner::ftp_download_items,
            ftp_cleaner::ftp_cancel_op,
            app_uninstaller::list_installed_apps,
            app_uninstaller::run_app_uninstall,
            app_uninstaller::scan_app_leftovers,
            app_uninstaller::clean_app_leftovers,
            app_uninstaller::cancel_uninstall_op,
            devkit::devkit_load_env,
            devkit::devkit_save_env,
            devkit::devkit_list_env_backups,
            devkit::devkit_restore_env_backup,
            devkit::devkit_list_ports,
            devkit::devkit_kill_port_process,
            devkit::devkit_read_hosts,
            devkit::devkit_save_hosts,
            devkit::devkit_list_hosts_backups,
            devkit::devkit_restore_hosts_backup,
            devkit::devkit_hash_text,
            devkit::devkit_hash_file,
            devkit::devkit_read_text_file,
            devkit::devkit_write_text_file,
            redmine_client::load_redmine_profiles,
            redmine_client::save_redmine_profiles,
            redmine_client::load_redmine_filter_presets,
            redmine_client::save_redmine_filter_presets,
            redmine_client::redmine_test_connection,
            redmine_client::redmine_fetch_metadata,
            redmine_client::redmine_fetch_project_context,
            redmine_client::redmine_list_issues,
            redmine_client::redmine_list_all_issues,
            redmine_client::redmine_get_issue_detail,
            redmine_client::redmine_read_attachment_text,
            redmine_client::redmine_fetch_attachment_data_url,
            redmine_client::redmine_export_excel,
            redmine_agent::redmine_run_agent,
            redmine_agent::redmine_cancel_agent,
        ])
        .run(tauri::generate_context!())
        .expect("error while running XExplorer");
}
