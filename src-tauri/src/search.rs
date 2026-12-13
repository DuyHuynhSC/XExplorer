use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use regex::RegexBuilder;
use tauri::{AppHandle, Emitter, State};
use walkdir::WalkDir;

use crate::fs_ops::build_file_entry;
use crate::models::{DeepSearchCriteria, FileEntry, SearchBatchPayload};

pub struct SearchManager {
    active_searches: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl SearchManager {
    pub fn new() -> Self {
        Self {
            active_searches: Mutex::new(HashMap::new()),
        }
    }
}

fn classify_extension(ext: &str) -> &'static str {
    match ext {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "ico" | "tiff" | "avif" => {
            "image"
        }
        "mp4" | "mkv" | "avi" | "mov" | "wmv" | "flv" | "webm" | "m4v" => "video",
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" | "wma" => "audio",
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "rtf"
        | "csv" | "odt" => "document",
        "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "go" | "java" | "c" | "cpp" | "h" | "hpp"
        | "cs" | "json" | "toml" | "yaml" | "yml" | "xml" | "html" | "css" | "scss" | "sql"
        | "sh" => "code",
        "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "iso" => "archive",
        "exe" | "msi" | "bat" | "cmd" | "ps1" | "appx" => "executable",
        _ => "other",
    }
}

fn build_glob_set(pattern: &str) -> Result<GlobSet, String> {
    let mut builder = GlobSetBuilder::new();
    for part in pattern.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let normalized = if !part.contains('*') && !part.contains('?') {
            format!("*{}*", part)
        } else {
            part.to_string()
        };
        let glob = GlobBuilder::new(&normalized)
            .case_insensitive(true)
            .build()
            .map_err(|e| format!("Glob không hợp lệ '{}': {}", part, e))?;
        builder.add(glob);
    }
    builder.build().map_err(|e| e.to_string())
}

pub fn matches_criteria(
    entry: &FileEntry,
    criteria: &DeepSearchCriteria,
    glob_set: Option<&GlobSet>,
    regex: Option<&regex::Regex>,
) -> bool {
    if !criteria.include_hidden && entry.is_hidden {
        return false;
    }
    if !criteria.include_system && entry.is_system {
        return false;
    }

    if let Some(ref kind) = criteria.kind_filter {
        match kind.as_str() {
            "folder" if !entry.is_dir => return false,
            "file" if entry.is_dir => return false,
            "image" | "video" | "audio" | "document" | "code" | "archive" | "executable" => {
                if entry.is_dir || classify_extension(&entry.extension) != kind.as_str() {
                    return false;
                }
            }
            _ => {}
        }
    }

    if !criteria.extensions.is_empty() {
        if entry.is_dir || !criteria.extensions.iter().any(|e| e == &entry.extension) {
            return false;
        }
    }

    if !criteria.exclude_extensions.is_empty() && !entry.is_dir {
        if criteria
            .exclude_extensions
            .iter()
            .any(|e| e == &entry.extension)
        {
            return false;
        }
    }

    let name_lower = entry.name.to_lowercase();
    for term in &criteria.exclude_terms {
        if !term.is_empty() && name_lower.contains(&term.to_lowercase()) {
            return false;
        }
    }

    if let Some(min_s) = criteria.min_size {
        if entry.is_dir || entry.size < min_s {
            return false;
        }
    }
    if let Some(max_s) = criteria.max_size {
        if entry.is_dir || entry.size > max_s {
            return false;
        }
    }

    if let Some(after) = criteria.modified_after_ms {
        if entry.modified_ms < after {
            return false;
        }
    }
    if let Some(before) = criteria.modified_before_ms {
        if entry.modified_ms > before {
            return false;
        }
    }

    let q = criteria.query.trim();
    if !q.is_empty() {
        match criteria.mode.as_str() {
            "glob" => {
                if let Some(gs) = glob_set {
                    if !gs.is_match(&entry.name) {
                        return false;
                    }
                }
            }
            "regex" => {
                if let Some(re) = regex {
                    if !re.is_match(&entry.name) {
                        return false;
                    }
                }
            }
            _ => {
                for word in q.split_whitespace() {
                    let alts: Vec<String> = word
                        .split(';')
                        .map(|s| s.trim().to_lowercase())
                        .filter(|s| !s.is_empty())
                        .collect();
                    if !alts.is_empty() && !alts.iter().any(|alt| name_lower.contains(alt)) {
                        return false;
                    }
                }
            }
        }
    }

    true
}

#[tauri::command]
pub async fn start_deep_search(
    app: AppHandle,
    state: State<'_, SearchManager>,
    search_id: String,
    root_path: String,
    criteria: DeepSearchCriteria,
) -> Result<(), String> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut map = state.active_searches.lock().map_err(|e| e.to_string())?;
        // Cancel any previous search with same id
        if let Some(prev) = map.insert(search_id.clone(), cancel_flag.clone()) {
            prev.store(true, Ordering::Relaxed);
        }
    }

    let glob_set = if criteria.mode == "glob" && !criteria.query.trim().is_empty() {
        Some(build_glob_set(&criteria.query)?)
    } else {
        None
    };

    let regex = if criteria.mode == "regex" && !criteria.query.trim().is_empty() {
        Some(
            RegexBuilder::new(&criteria.query)
                .case_insensitive(true)
                .build()
                .map_err(|e| format!("Regex không hợp lệ: {}", e))?,
        )
    } else {
        None
    };

    let sid = search_id.clone();
    tokio::task::spawn_blocking(move || {
        if !Path::new(&root_path).exists() {
            let _ = app.emit(
                "search-results",
                SearchBatchPayload {
                    search_id: sid,
                    entries: Vec::new(),
                    done: true,
                    scanned_count: 0,
                    error: Some("Thư mục tìm kiếm không tồn tại".to_string()),
                },
            );
            return;
        }

        let mut batch: Vec<FileEntry> = Vec::with_capacity(80);
        let mut scanned = 0usize;

        let walker = WalkDir::new(&root_path).min_depth(1).into_iter();
        for dent_res in walker {
            if cancel_flag.load(Ordering::Relaxed) {
                break;
            }
            let Ok(dent) = dent_res else {
                continue;
            };
            scanned += 1;

            if let Some(entry) = build_file_entry(dent.path()) {
                if matches_criteria(&entry, &criteria, glob_set.as_ref(), regex.as_ref()) {
                    batch.push(entry);
                    if batch.len() >= 80 {
                        let _ = app.emit(
                            "search-results",
                            SearchBatchPayload {
                                search_id: sid.clone(),
                                entries: std::mem::take(&mut batch),
                                done: false,
                                scanned_count: scanned,
                                error: None,
                            },
                        );
                    }
                }
            }
        }

        let _ = app.emit(
            "search-results",
            SearchBatchPayload {
                search_id: sid,
                entries: batch,
                done: true,
                scanned_count: scanned,
                error: None,
            },
        );
    });

    Ok(())
}

#[tauri::command]
pub fn cancel_deep_search(state: State<'_, SearchManager>, search_id: String) -> Result<(), String> {
    let mut map = state.active_searches.lock().map_err(|e| e.to_string())?;
    if let Some(flag) = map.remove(&search_id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_entry(name: &str, ext: &str, size: u64, is_dir: bool) -> FileEntry {
        FileEntry {
            name: name.to_string(),
            path: format!("C:\\test\\{}", name),
            extension: ext.to_string(),
            is_dir,
            is_symlink: false,
            size,
            modified_ms: 1_700_000_000_000,
            created_ms: 1_700_000_000_000,
            is_hidden: false,
            is_system: false,
            is_readonly: false,
        }
    }

    fn empty_criteria() -> DeepSearchCriteria {
        DeepSearchCriteria {
            query: String::new(),
            mode: "substring".into(),
            extensions: vec![],
            exclude_extensions: vec![],
            exclude_terms: vec![],
            min_size: None,
            max_size: None,
            modified_after_ms: None,
            modified_before_ms: None,
            kind_filter: None,
            include_hidden: true,
            include_system: false,
        }
    }

    #[test]
    fn test_matches_glob_and_size() {
        let mut c = empty_criteria();
        c.mode = "glob".into();
        c.query = "*.rs".into();
        c.min_size = Some(1024);

        let gs = build_glob_set(&c.query).unwrap();
        let e1 = sample_entry("main.rs", "rs", 2048, false);
        let e2 = sample_entry("lib.rs", "rs", 500, false);
        let e3 = sample_entry("app.ts", "ts", 2048, false);

        assert!(matches_criteria(&e1, &c, Some(&gs), None));
        assert!(!matches_criteria(&e2, &c, Some(&gs), None));
        assert!(!matches_criteria(&e3, &c, Some(&gs), None));
    }

    #[test]
    fn test_matches_regex_and_exclude() {
        let mut c = empty_criteria();
        c.mode = "regex".into();
        c.query = r"^report_\d{4}\.pdf$".into();
        c.exclude_terms = vec!["draft".into()];

        let re = RegexBuilder::new(&c.query)
            .case_insensitive(true)
            .build()
            .unwrap();
        let e1 = sample_entry("report_2026.pdf", "pdf", 1000, false);
        let e2 = sample_entry("report_2026_draft.pdf", "pdf", 1000, false);

        assert!(matches_criteria(&e1, &c, None, Some(&re)));
        assert!(!matches_criteria(&e2, &c, None, Some(&re)));
    }

    #[test]
    fn test_matches_or_and_exclude_group() {
        let mut c = empty_criteria();
        c.query = "alpha;beta".into();
        c.exclude_terms = vec!["tmp".into(), "bak".into()];

        let e1 = sample_entry("alpha_doc.txt", "txt", 100, false);
        let e2 = sample_entry("beta_folder", "", 0, true);
        let e3 = sample_entry("gamma.txt", "txt", 100, false);
        let e4 = sample_entry("alpha_tmp.txt", "txt", 100, false);
        let e5 = sample_entry("beta_bak.txt", "txt", 100, false);

        assert!(matches_criteria(&e1, &c, None, None));
        assert!(matches_criteria(&e2, &c, None, None));
        assert!(!matches_criteria(&e3, &c, None, None));
        assert!(!matches_criteria(&e4, &c, None, None));
        assert!(!matches_criteria(&e5, &c, None, None));
    }
}
