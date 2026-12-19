use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

#[cfg(windows)]
pub fn to_wide(s: impl AsRef<std::ffi::OsStr>) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    s.as_ref().encode_wide().chain(std::iter::once(0)).collect()
}

#[derive(Default)]
pub struct CancelRegistry {
    active: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl CancelRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&self, id: &str) -> Result<Arc<AtomicBool>, String> {
        let flag = Arc::new(AtomicBool::new(false));
        let mut map = self.active.lock().map_err(|e| e.to_string())?;
        if let Some(prev) = map.insert(id.to_string(), flag.clone()) {
            prev.store(true, Ordering::Relaxed);
        }
        Ok(flag)
    }

    pub fn cancel(&self, id: &str) -> Result<(), String> {
        let mut map = self.active.lock().map_err(|e| e.to_string())?;
        if let Some(flag) = map.remove(id) {
            flag.store(true, Ordering::Relaxed);
        }
        Ok(())
    }

    pub fn remove(&self, id: &str) {
        if let Ok(mut map) = self.active.lock() {
            map.remove(id);
        }
    }
}
