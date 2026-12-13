use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn data_file_path(app: &AppHandle, key: &str) -> Result<PathBuf, String> {
    let sanitized: String = key
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    if sanitized.is_empty() {
        return Err("Key lưu trữ không hợp lệ".to_string());
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Không xác định được thư mục AppData: {}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục AppData: {}", e))?;
    Ok(dir.join(format!("{}.json", sanitized)))
}

#[tauri::command]
pub fn load_app_data(app: AppHandle, key: String) -> Result<Option<String>, String> {
    let path = data_file_path(&app, &key)?;
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path).map_err(|e| format!("Lỗi đọc {}: {}", key, e))?;
    Ok(Some(content))
}

#[tauri::command]
pub fn save_app_data(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let path = data_file_path(&app, &key)?;
    fs::write(&path, value).map_err(|e| format!("Lỗi lưu {}: {}", key, e))
}
