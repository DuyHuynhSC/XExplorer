use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, Debouncer};
use tauri::{AppHandle, Emitter, State};

pub struct WatcherManager {
    debouncer: Mutex<Option<Debouncer<RecommendedWatcher>>>,
    watched_paths: Arc<Mutex<HashSet<PathBuf>>>,
}

impl WatcherManager {
    pub fn new() -> Self {
        Self {
            debouncer: Mutex::new(None),
            watched_paths: Arc::new(Mutex::new(HashSet::new())),
        }
    }

    fn ensure_debouncer(&self, app: &AppHandle) -> Result<(), String> {
        let mut guard = self.debouncer.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Ok(());
        }

        let app_handle = app.clone();
        let watched_ref = self.watched_paths.clone();
        let debouncer = new_debouncer(
            Duration::from_millis(250),
            move |res: DebounceEventResult| {
                if let Ok(events) = res {
                    let watched = match watched_ref.lock() {
                        Ok(w) => w.clone(),
                        Err(_) => return,
                    };
                    let mut changed_dirs: HashSet<String> = HashSet::new();
                    for ev in events {
                        let p = &ev.path;
                        if watched.contains(p) {
                            changed_dirs.insert(p.to_string_lossy().to_string());
                        } else if let Some(parent) = p.parent() {
                            if watched.contains(parent) {
                                changed_dirs.insert(parent.to_string_lossy().to_string());
                            }
                        }
                    }
                    if !changed_dirs.is_empty() {
                        let dirs_vec: Vec<String> = changed_dirs.into_iter().collect();
                        let _ = app_handle.emit("fs-changed", dirs_vec);
                    }
                }
            },
        )
        .map_err(|e| format!("Không thể khởi tạo File Watcher: {}", e))?;

        *guard = Some(debouncer);
        Ok(())
    }
}

#[tauri::command]
pub fn sync_watched_paths(
    app: AppHandle,
    state: State<WatcherManager>,
    paths: Vec<String>,
) -> Result<(), String> {
    state.ensure_debouncer(&app)?;

    let desired: HashSet<PathBuf> = paths
        .into_iter()
        .map(PathBuf::from)
        .filter(|p| p.exists() && p.is_dir())
        .collect();

    let mut current = state.watched_paths.lock().map_err(|e| e.to_string())?;
    let mut debouncer_guard = state.debouncer.lock().map_err(|e| e.to_string())?;
    let debouncer = debouncer_guard
        .as_mut()
        .ok_or_else(|| "Watcher chưa sẵn sàng".to_string())?;

    // Unwatch removed paths
    for old_path in current.difference(&desired) {
        let _ = debouncer.watcher().unwatch(old_path);
    }

    // Watch new paths
    for new_path in desired.difference(&current) {
        let _ = debouncer
            .watcher()
            .watch(new_path, RecursiveMode::NonRecursive);
    }

    *current = desired;
    Ok(())
}
