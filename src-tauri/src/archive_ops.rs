use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Emitter};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::models::FileOpProgress;

pub fn compress_to_zip_sync(
    sources: &[String],
    dest_zip: &Path,
    mut on_progress: impl FnMut(&str, usize, usize),
) -> Result<String, String> {
    if sources.is_empty() {
        return Err("Chưa chọn tệp hoặc thư mục để nén.".to_string());
    }

    let mut items: Vec<(PathBuf, String, bool)> = Vec::new();
    for src_str in sources {
        let src = Path::new(src_str);
        if !src.exists() {
            continue;
        }
        let base_name = src
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "archive".to_string());

        if src.is_dir() {
            for entry in WalkDir::new(src).follow_links(false).into_iter().flatten() {
                let p = entry.path();
                let Ok(rel) = p.strip_prefix(src) else {
                    continue;
                };
                let rel_str = rel
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().to_string())
                    .collect::<Vec<_>>()
                    .join("/");
                let zip_name = if rel_str.is_empty() {
                    base_name.clone()
                } else {
                    format!("{}/{}", base_name, rel_str)
                };
                let is_dir = entry.file_type().is_dir();
                items.push((p.to_path_buf(), zip_name, is_dir));
            }
        } else {
            items.push((src.to_path_buf(), base_name, false));
        }
    }

    if items.is_empty() {
        return Err("Không tìm thấy tệp hợp lệ để nén.".to_string());
    }

    if let Some(parent) = dest_zip.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Không thể tạo thư mục đích: {}", e))?;
    }

    let file = File::create(dest_zip)
        .map_err(|e| format!("Không thể tạo tệp ZIP {}: {}", dest_zip.display(), e))?;
    let mut writer = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let total = items.len();
    for (idx, (abs_path, zip_name, is_dir)) in items.iter().enumerate() {
        on_progress(zip_name, idx, total);
        if *is_dir {
            let dir_entry = if zip_name.ends_with('/') {
                zip_name.clone()
            } else {
                format!("{}/", zip_name)
            };
            writer
                .add_directory(dir_entry, opts)
                .map_err(|e| format!("Lỗi thêm thư mục {}: {}", zip_name, e))?;
        } else {
            writer
                .start_file(zip_name, opts)
                .map_err(|e| format!("Lỗi ghi mục {}: {}", zip_name, e))?;
            let mut src_file = File::open(abs_path)
                .map_err(|e| format!("Không thể đọc {}: {}", abs_path.display(), e))?;
            io::copy(&mut src_file, &mut writer)
                .map_err(|e| format!("Lỗi nén {}: {}", zip_name, e))?;
        }
    }

    writer
        .finish()
        .map_err(|e| format!("Lỗi hoàn tất tệp ZIP: {}", e))?;

    Ok(dest_zip.to_string_lossy().to_string())
}

pub fn extract_zip_sync(
    zip_path: &Path,
    dest_dir: &Path,
    mut on_progress: impl FnMut(&str, usize, usize),
) -> Result<String, String> {
    if !zip_path.is_file() {
        return Err(format!("Không tìm thấy tệp ZIP: {}", zip_path.display()));
    }
    fs::create_dir_all(dest_dir)
        .map_err(|e| format!("Không thể tạo thư mục giải nén: {}", e))?;

    let file = File::open(zip_path)
        .map_err(|e| format!("Không thể mở tệp ZIP: {}", e))?;
    let mut archive =
        ZipArchive::new(file).map_err(|e| format!("Tệp ZIP không hợp lệ: {}", e))?;

    let total = archive.len();
    for i in 0..total {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Lỗi đọc mục #{}: {}", i, e))?;
        let Some(rel_path) = entry.enclosed_name() else {
            continue; // Zip Slip protection
        };
        let out_path = dest_dir.join(&rel_path);
        let name_str = rel_path.to_string_lossy().to_string();
        on_progress(&name_str, i, total);

        if entry.is_dir() {
            fs::create_dir_all(&out_path)
                .map_err(|e| format!("Không thể tạo thư mục {}: {}", name_str, e))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Không thể tạo thư mục cha {}: {}", name_str, e))?;
            }
            let mut out_file = File::create(&out_path)
                .map_err(|e| format!("Không thể tạo tệp {}: {}", name_str, e))?;
            io::copy(&mut entry, &mut out_file)
                .map_err(|e| format!("Lỗi giải nén {}: {}", name_str, e))?;
        }
    }

    Ok(dest_dir.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn compress_to_zip(
    app: AppHandle,
    sources: Vec<String>,
    dest_zip_path: String,
) -> Result<String, String> {
    let op_id = format!("zip-{}", chrono::Utc::now().timestamp_millis());
    tokio::task::spawn_blocking(move || {
        let out = compress_to_zip_sync(&sources, Path::new(&dest_zip_path), |item, idx, total| {
            let _ = app.emit(
                "file-op-progress",
                FileOpProgress {
                    op_id: op_id.clone(),
                    kind: "zip".to_string(),
                    current_item: item.to_string(),
                    completed: idx,
                    total,
                    done: false,
                },
            );
        })?;
        let _ = app.emit(
            "file-op-progress",
            FileOpProgress {
                op_id,
                kind: "zip".to_string(),
                current_item: String::new(),
                completed: 1,
                total: 1,
                done: true,
            },
        );
        Ok(out)
    })
    .await
    .map_err(|e| format!("Lỗi nén ZIP: {}", e))?
}

#[tauri::command]
pub async fn extract_zip(
    app: AppHandle,
    zip_path: String,
    dest_dir: String,
) -> Result<String, String> {
    let op_id = format!("unzip-{}", chrono::Utc::now().timestamp_millis());
    tokio::task::spawn_blocking(move || {
        let out = extract_zip_sync(
            Path::new(&zip_path),
            Path::new(&dest_dir),
            |item, idx, total| {
                let _ = app.emit(
                    "file-op-progress",
                    FileOpProgress {
                        op_id: op_id.clone(),
                        kind: "unzip".to_string(),
                        current_item: item.to_string(),
                        completed: idx,
                        total,
                        done: false,
                    },
                );
            },
        )?;
        let _ = app.emit(
            "file-op-progress",
            FileOpProgress {
                op_id,
                kind: "unzip".to_string(),
                current_item: String::new(),
                completed: 1,
                total: 1,
                done: true,
            },
        );
        Ok(out)
    })
    .await
    .map_err(|e| format!("Lỗi giải nén ZIP: {}", e))?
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
        let dir = std::env::temp_dir().join(format!("xexplorer_zip_{}_{}", label, ts));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_compress_and_extract_zip_roundtrip() {
        let root = make_temp_dir("roundtrip");
        let src_dir = root.join("project");
        fs::create_dir_all(src_dir.join("sub")).unwrap();
        fs::write(src_dir.join("readme.txt"), "hello zip").unwrap();
        fs::write(src_dir.join("sub").join("data.json"), "{\"ok\":true}").unwrap();

        let zip_file = root.join("bundle.zip");
        compress_to_zip_sync(
            &[src_dir.to_string_lossy().to_string()],
            &zip_file,
            |_, _, _| {},
        )
        .unwrap();
        assert!(zip_file.exists());

        let out_dir = root.join("extracted");
        extract_zip_sync(&zip_file, &out_dir, |_, _, _| {}).unwrap();
        assert_eq!(
            fs::read_to_string(out_dir.join("project").join("readme.txt")).unwrap(),
            "hello zip"
        );
        assert_eq!(
            fs::read_to_string(out_dir.join("project").join("sub").join("data.json")).unwrap(),
            "{\"ok\":true}"
        );

        fs::remove_dir_all(&root).unwrap();
    }
}
