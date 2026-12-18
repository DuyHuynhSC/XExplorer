use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, State};
use walkdir::WalkDir;

use crate::models::{
    DiffLine, FileDiffResult, FileDiffStats, FolderDiffEntry, FolderDiffOptions,
    FolderDiffProgress, FolderDiffReport, FolderDiffSummary, SyncDiffItem, SyncDiffResult,
};

pub struct FolderDiffManager {
    cancel_flag: Mutex<Option<Arc<AtomicBool>>>,
    modal_open: AtomicBool,
}

impl FolderDiffManager {
    pub fn new() -> Self {
        Self {
            cancel_flag: Mutex::new(None),
            modal_open: AtomicBool::new(false),
        }
    }

    pub fn set_modal_open(&self, open: bool) {
        self.modal_open.store(open, Ordering::SeqCst);
    }

    pub fn is_modal_open(&self) -> bool {
        self.modal_open.load(Ordering::SeqCst)
    }

    pub fn reset_and_get_flag(&self) -> Arc<AtomicBool> {
        let mut guard = self.cancel_flag.lock().unwrap();
        if let Some(prev) = guard.take() {
            prev.store(true, Ordering::Relaxed);
        }
        let flag = Arc::new(AtomicBool::new(false));
        *guard = Some(flag.clone());
        flag
    }

    pub fn cancel(&self) {
        let guard = self.cancel_flag.lock().unwrap();
        if let Some(flag) = guard.as_ref() {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

#[derive(Debug, Clone)]
struct ScannedFile {
    rel_path: String,
    full_path: String,
    size: u64,
    modified_ms: i64,
}

fn system_time_to_ms(st: std::io::Result<SystemTime>) -> i64 {
    st.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(windows)]
fn is_hidden_entry(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    (meta.file_attributes() & 0x2) != 0
}

#[cfg(not(windows))]
fn is_hidden_entry(_meta: &fs::Metadata) -> bool {
    false
}

fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star_idx: Option<usize> = None;
    let mut match_idx = 0usize;

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(si) = star_idx {
            pi = si + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }

    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }

    pi == p.len()
}

fn matches_ignore_pattern(name: &str, rel_path: Option<&str>, patterns: &[String]) -> bool {
    let name_lower = name.to_lowercase();
    let rel_lower = rel_path.map(|r| r.replace('\\', "/").to_lowercase());

    patterns.iter().any(|raw| {
        let pat = raw
            .trim()
            .replace('\\', "/")
            .trim_end_matches('/')
            .to_lowercase();
        if pat.is_empty() {
            return false;
        }
        if pat.contains('/') {
            if let Some(ref rel) = rel_lower {
                let normalized_pat = pat.trim_start_matches('/');
                return wildcard_match(normalized_pat, rel);
            }
            return false;
        }
        wildcard_match(&pat, &name_lower)
    })
}

fn normalize_rel_path(rel: &Path) -> String {
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/")
}

fn scan_directory_files(
    root: &Path,
    options: &FolderDiffOptions,
    cancel: &AtomicBool,
    on_scan: &dyn Fn(usize, &str),
) -> (HashMap<String, ScannedFile>, bool) {
    let mut map = HashMap::new();
    let max_depth = if options.recursive { usize::MAX } else { 1 };
    let mut count = 0usize;

    let walker = WalkDir::new(root)
        .max_depth(max_depth)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            let rel = e.path().strip_prefix(root).ok().map(normalize_rel_path);
            if matches_ignore_pattern(&name, rel.as_deref(), &options.ignore_patterns) {
                return false;
            }
            if !options.include_hidden {
                if name.starts_with('.') {
                    return false;
                }
                if let Ok(meta) = e.metadata() {
                    if is_hidden_entry(&meta) {
                        return false;
                    }
                }
            }
            true
        });

    for entry in walker.flatten() {
        if cancel.load(Ordering::Relaxed) {
            return (map, true);
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(root) else {
            continue;
        };
        let rel_path = normalize_rel_path(rel);
        if rel_path.is_empty() {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let key = rel_path.to_lowercase();
        let full_path = entry.path().to_string_lossy().to_string();
        let modified_ms = system_time_to_ms(meta.modified());
        count += 1;
        if count % 64 == 0 {
            on_scan(count, &rel_path);
        }
        map.insert(
            key,
            ScannedFile {
                rel_path,
                full_path,
                size: meta.len(),
                modified_ms,
            },
        );
    }

    (map, false)
}

fn files_bytes_equal(a: &Path, b: &Path, cancel: &AtomicBool) -> std::io::Result<bool> {
    let mut fa = File::open(a)?;
    let mut fb = File::open(b)?;
    let mut buf_a = [0u8; 65536];
    let mut buf_b = [0u8; 65536];

    loop {
        if cancel.load(Ordering::Relaxed) {
            return Ok(false);
        }
        let n_a = fa.read(&mut buf_a)?;
        let n_b = fb.read(&mut buf_b)?;
        if n_a != n_b {
            return Ok(false);
        }
        if n_a == 0 {
            return Ok(true);
        }
        if buf_a[..n_a] != buf_b[..n_b] {
            return Ok(false);
        }
    }
}

fn status_rank(status: &str) -> u8 {
    match status {
        "modified" => 0,
        "left_only" => 1,
        "right_only" => 2,
        _ => 3,
    }
}

fn levenshtein_distance(a: &[char], b: &[char]) -> usize {
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    let m = short.len();
    if m == 0 {
        return long.len();
    }
    let mut prev: Vec<usize> = (0..=m).collect();
    let mut curr = vec![0usize; m + 1];

    for (i, &lc) in long.iter().enumerate() {
        curr[0] = i + 1;
        for (j, &sc) in short.iter().enumerate() {
            let cost = if lc == sc { 0 } else { 1 };
            curr[j + 1] = (curr[j] + 1).min(prev[j + 1] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }

    prev[m]
}

fn normalized_similarity(a: &str, b: &str) -> f64 {
    let ac: Vec<char> = a.to_lowercase().chars().collect();
    let bc: Vec<char> = b.to_lowercase().chars().collect();
    let max_len = ac.len().max(bc.len());
    if max_len == 0 {
        return 1.0;
    }
    let min_len = ac.len().min(bc.len());
    if min_len * 10 < max_len * 7 {
        return 0.0;
    }
    let dist = levenshtein_distance(&ac, &bc);
    1.0 - (dist as f64 / max_len as f64)
}

fn split_rel_parts(rel_path: &str) -> (Vec<String>, String, String) {
    let normalized = rel_path.replace('\\', "/");
    let parts: Vec<&str> = normalized.split('/').filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return (Vec::new(), String::new(), String::new());
    }
    let parents: Vec<String> = parts[..parts.len() - 1]
        .iter()
        .map(|s| s.to_lowercase())
        .collect();
    let file_name = parts[parts.len() - 1];
    let (stem, ext) = match file_name.rfind('.') {
        Some(idx) if idx > 0 => (&file_name[..idx], &file_name[idx + 1..]),
        _ => (file_name, ""),
    };
    (parents, stem.to_lowercase(), ext.to_lowercase())
}

fn compute_fuzzy_pair_score(left: &ScannedFile, right: &ScannedFile) -> Option<f64> {
    let (l_parents, l_stem, l_ext) = split_rel_parts(&left.rel_path);
    let (r_parents, r_stem, r_ext) = split_rel_parts(&right.rel_path);

    if l_parents.len() != r_parents.len() || l_ext != r_ext {
        return None;
    }

    let stem_sim = normalized_similarity(&l_stem, &r_stem);
    if stem_sim < 0.70 {
        return None;
    }

    if l_parents.is_empty() {
        return Some(stem_sim);
    }

    let mut parent_sum = 0.0;
    for (lp, rp) in l_parents.iter().zip(r_parents.iter()) {
        if lp == rp {
            parent_sum += 1.0;
        } else {
            let p_sim = normalized_similarity(lp, rp);
            if p_sim < 0.70 {
                return None;
            }
            parent_sum += p_sim;
        }
    }
    let avg_parent_sim = parent_sum / l_parents.len() as f64;
    Some(stem_sim * 0.75 + avg_parent_sim * 0.25)
}

fn compare_file_pair(
    lf: &ScannedFile,
    rf: &ScannedFile,
    options: &FolderDiffOptions,
    cancel: &AtomicBool,
) -> &'static str {
    let same = if options.compare_mode == "quick" {
        lf.size == rf.size && (lf.modified_ms - rf.modified_ms).abs() <= 2000
    } else if lf.size != rf.size {
        false
    } else {
        files_bytes_equal(Path::new(&lf.full_path), Path::new(&rf.full_path), cancel)
            .unwrap_or(false)
    };
    if same {
        "identical"
    } else {
        "modified"
    }
}

fn build_diff_entry(
    rel_path: String,
    status: &str,
    l: Option<&ScannedFile>,
    r: Option<&ScannedFile>,
    right_name: Option<String>,
    right_rel_path: Option<String>,
    fuzzy_score: Option<u8>,
) -> FolderDiffEntry {
    let p = Path::new(&rel_path);
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| rel_path.clone());
    let extension = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    FolderDiffEntry {
        rel_path,
        name,
        extension,
        status: status.to_string(),
        left_path: l.map(|x| x.full_path.clone()),
        right_path: r.map(|x| x.full_path.clone()),
        left_size: l.map(|x| x.size),
        right_size: r.map(|x| x.size),
        left_modified_ms: l.map(|x| x.modified_ms),
        right_modified_ms: r.map(|x| x.modified_ms),
        right_name,
        right_rel_path,
        fuzzy_score,
    }
}

pub fn compare_directories(
    left_dir: &Path,
    right_dir: &Path,
    options: &FolderDiffOptions,
    cancel: &AtomicBool,
    progress_cb: impl Fn(FolderDiffProgress),
) -> Result<FolderDiffReport, String> {
    if !left_dir.is_dir() {
        return Err(format!(
            "Thư mục Trái không tồn tại hoặc không phải thư mục: {}",
            left_dir.display()
        ));
    }
    if !right_dir.is_dir() {
        return Err(format!(
            "Thư mục Phải không tồn tại hoặc không phải thư mục: {}",
            right_dir.display()
        ));
    }

    let started = Instant::now();
    let (left_map, cancelled_l) = scan_directory_files(left_dir, options, cancel, &|n, f| {
        progress_cb(FolderDiffProgress {
            scanned: n,
            compared: 0,
            current_file: f.to_string(),
            done: false,
        });
    });
    if cancelled_l || cancel.load(Ordering::Relaxed) {
        return Ok(FolderDiffReport {
            left_dir: left_dir.to_string_lossy().to_string(),
            right_dir: right_dir.to_string_lossy().to_string(),
            summary: FolderDiffSummary {
                total: 0,
                modified: 0,
                left_only: 0,
                right_only: 0,
                identical: 0,
                duration_ms: started.elapsed().as_millis() as u64,
            },
            entries: Vec::new(),
            cancelled: true,
        });
    }

    let left_count = left_map.len();
    let (right_map, cancelled_r) = scan_directory_files(right_dir, options, cancel, &|n, f| {
        progress_cb(FolderDiffProgress {
            scanned: left_count + n,
            compared: 0,
            current_file: f.to_string(),
            done: false,
        });
    });

    if cancelled_r || cancel.load(Ordering::Relaxed) {
        return Ok(FolderDiffReport {
            left_dir: left_dir.to_string_lossy().to_string(),
            right_dir: right_dir.to_string_lossy().to_string(),
            summary: FolderDiffSummary {
                total: 0,
                modified: 0,
                left_only: 0,
                right_only: 0,
                identical: 0,
                duration_ms: started.elapsed().as_millis() as u64,
            },
            entries: Vec::new(),
            cancelled: true,
        });
    }

    let mut all_keys: HashSet<String> = HashSet::with_capacity(left_map.len() + right_map.len());
    for k in left_map.keys() {
        all_keys.insert(k.clone());
    }
    for k in right_map.keys() {
        all_keys.insert(k.clone());
    }

    let total_scanned = left_map.len() + right_map.len();
    let mut entries = Vec::with_capacity(all_keys.len());
    let mut modified = 0usize;
    let mut left_only = 0usize;
    let mut right_only = 0usize;
    let mut identical = 0usize;
    let mut compared = 0usize;
    let mut cancelled = false;

    let mut unmatched_left: Vec<&ScannedFile> = Vec::new();
    let mut unmatched_right: Vec<&ScannedFile> = Vec::new();

    for key in all_keys {
        if cancel.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }
        let l = left_map.get(&key);
        let r = right_map.get(&key);

        match (l, r) {
            (Some(lf), Some(rf)) => {
                let status = compare_file_pair(lf, rf, options, cancel);
                if status == "identical" {
                    identical += 1;
                } else {
                    modified += 1;
                }
                compared += 1;
                if compared % 64 == 0 {
                    progress_cb(FolderDiffProgress {
                        scanned: total_scanned,
                        compared,
                        current_file: lf.rel_path.clone(),
                        done: false,
                    });
                }
                entries.push(build_diff_entry(
                    lf.rel_path.clone(),
                    status,
                    Some(lf),
                    Some(rf),
                    None,
                    None,
                    None,
                ));
            }
            (Some(lf), None) => unmatched_left.push(lf),
            (None, Some(rf)) => unmatched_right.push(rf),
            (None, None) => continue,
        }
    }

    // Phase 2: Fuzzy match remaining unmatched files if enabled
    let mut paired_left: HashSet<usize> = HashSet::new();
    let mut paired_right: HashSet<usize> = HashSet::new();

    if !cancelled && options.fuzzy_match_names && !unmatched_left.is_empty() && !unmatched_right.is_empty() {
        let mut left_buckets: HashMap<(usize, String), Vec<usize>> = HashMap::new();
        let mut right_buckets: HashMap<(usize, String), Vec<usize>> = HashMap::new();

        for (li, lf) in unmatched_left.iter().enumerate() {
            let (parents, _, ext) = split_rel_parts(&lf.rel_path);
            left_buckets.entry((parents.len(), ext)).or_default().push(li);
        }
        for (ri, rf) in unmatched_right.iter().enumerate() {
            let (parents, _, ext) = split_rel_parts(&rf.rel_path);
            right_buckets.entry((parents.len(), ext)).or_default().push(ri);
        }

        let mut candidates: Vec<(usize, usize, f64)> = Vec::new();
        for (bucket_key, l_indices) in &left_buckets {
            let Some(r_indices) = right_buckets.get(bucket_key) else {
                continue;
            };
            if l_indices.len().saturating_mul(r_indices.len()) > 2_000_000 {
                continue;
            }
            for &li in l_indices {
                for &ri in r_indices {
                    if let Some(score) = compute_fuzzy_pair_score(unmatched_left[li], unmatched_right[ri]) {
                        candidates.push((li, ri, score));
                    }
                }
            }
        }

        candidates.sort_by(|a, b| {
            b.2.partial_cmp(&a.2)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| unmatched_left[a.0].rel_path.cmp(&unmatched_left[b.0].rel_path))
                .then_with(|| unmatched_right[a.1].rel_path.cmp(&unmatched_right[b.1].rel_path))
        });

        for (li, ri, score) in candidates {
            if cancel.load(Ordering::Relaxed) {
                cancelled = true;
                break;
            }
            if paired_left.contains(&li) || paired_right.contains(&ri) {
                continue;
            }
            paired_left.insert(li);
            paired_right.insert(ri);

            let lf = unmatched_left[li];
            let rf = unmatched_right[ri];
            let status = compare_file_pair(lf, rf, options, cancel);
            if status == "identical" {
                identical += 1;
            } else {
                modified += 1;
            }
            compared += 1;
            if compared % 64 == 0 {
                progress_cb(FolderDiffProgress {
                    scanned: total_scanned,
                    compared,
                    current_file: lf.rel_path.clone(),
                    done: false,
                });
            }

            let right_base = Path::new(&rf.rel_path)
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| rf.rel_path.clone());
            let pct = (score * 100.0).round().clamp(0.0, 100.0) as u8;

            entries.push(build_diff_entry(
                lf.rel_path.clone(),
                status,
                Some(lf),
                Some(rf),
                Some(right_base),
                Some(rf.rel_path.clone()),
                Some(pct),
            ));
        }
    }

    for (li, lf) in unmatched_left.iter().enumerate() {
        if cancelled {
            break;
        }
        if paired_left.contains(&li) {
            continue;
        }
        left_only += 1;
        entries.push(build_diff_entry(
            lf.rel_path.clone(),
            "left_only",
            Some(lf),
            None,
            None,
            None,
            None,
        ));
    }

    for (ri, rf) in unmatched_right.iter().enumerate() {
        if cancelled {
            break;
        }
        if paired_right.contains(&ri) {
            continue;
        }
        right_only += 1;
        entries.push(build_diff_entry(
            rf.rel_path.clone(),
            "right_only",
            None,
            Some(rf),
            None,
            None,
            None,
        ));
    }

    entries.sort_by(|a, b| {
        status_rank(&a.status)
            .cmp(&status_rank(&b.status))
            .then_with(|| a.rel_path.to_lowercase().cmp(&b.rel_path.to_lowercase()))
    });

    progress_cb(FolderDiffProgress {
        scanned: total_scanned,
        compared,
        current_file: String::new(),
        done: true,
    });

    Ok(FolderDiffReport {
        left_dir: left_dir.to_string_lossy().to_string(),
        right_dir: right_dir.to_string_lossy().to_string(),
        summary: FolderDiffSummary {
            total: entries.len(),
            modified,
            left_only,
            right_only,
            identical,
            duration_ms: started.elapsed().as_millis() as u64,
        },
        entries,
        cancelled,
    })
}

pub fn is_likely_binary(bytes: &[u8]) -> bool {
    // Kiểm tra UTF-16 BOM trước vì UTF-16 chứa nhiều byte 0x00
    let is_utf16_le = bytes.len() >= 2
        && bytes[0] == 0xFF
        && bytes[1] == 0xFE
        && !(bytes.len() >= 4 && bytes[2] == 0x00 && bytes[3] == 0x00);
    let is_utf16_be = bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF;
    if is_utf16_le || is_utf16_be {
        return false;
    }
    let check_len = bytes.len().min(8192);
    bytes[..check_len].contains(&0)
}

fn count_cjk_chars(s: &str) -> (usize, usize) {
    let mut errors = 0usize;
    let mut jp_chars = 0usize;
    for ch in s.chars() {
        if ch == '\u{FFFD}' {
            errors += 1;
        } else if ('\u{3040}'..='\u{309F}').contains(&ch)
            || ('\u{30A0}'..='\u{30FF}').contains(&ch)
            || ('\u{4E00}'..='\u{9FFF}').contains(&ch)
            || ('\u{FF00}'..='\u{FFEF}').contains(&ch)
        {
            jp_chars += 1;
        }
    }
    (errors, jp_chars)
}

pub fn decode_text_auto(bytes: &[u8], forced_encoding: Option<&str>) -> (String, String) {
    if bytes.is_empty() {
        return (String::new(), "UTF-8".to_string());
    }

    if let Some(label) = forced_encoding.map(str::trim).filter(|s| !s.is_empty() && *s != "auto") {
        let lower = label.to_lowercase();
        let normalized = match lower.as_str() {
            "utf8" | "utf-8" => "utf-8",
            "sjis" | "shift-jis" | "shift_jis" | "cp932" => "shift_jis",
            "eucjp" | "euc-jp" => "euc-jp",
            "utf16le" | "utf-16le" => "utf-16le",
            "utf16be" | "utf-16be" => "utf-16be",
            "iso-2022-jp" => "iso-2022-jp",
            other => other,
        };
        if let Some(enc) = encoding_rs::Encoding::for_label(normalized.as_bytes()) {
            let (cow, _, _) = enc.decode(bytes);
            return (cow.into_owned(), enc.name().to_string());
        }
    }

    if let Some((enc, bom_len)) = encoding_rs::Encoding::for_bom(bytes) {
        let (cow, _) = enc.decode_without_bom_handling(&bytes[bom_len..]);
        let name = match enc.name() {
            "UTF-8" => "UTF-8 BOM",
            "UTF-16LE" => "UTF-16 LE",
            "UTF-16BE" => "UTF-16 BE",
            other => other,
        };
        return (cow.into_owned(), name.to_string());
    }

    if let Ok(s) = std::str::from_utf8(bytes) {
        return (s.to_string(), "UTF-8".to_string());
    }

    if bytes.windows(2).any(|w| w == [0x1B, 0x24] || w == [0x1B, 0x28]) {
        let (cow, _, had_errors) = encoding_rs::ISO_2022_JP.decode(bytes);
        if !had_errors {
            return (cow.into_owned(), "ISO-2022-JP".to_string());
        }
    }

    let (sjis_cow, _, _) = encoding_rs::SHIFT_JIS.decode(bytes);
    let (euc_cow, _, _) = encoding_rs::EUC_JP.decode(bytes);
    let (sjis_err, sjis_jp) = count_cjk_chars(&sjis_cow);
    let (euc_err, euc_jp) = count_cjk_chars(&euc_cow);

    if euc_err < sjis_err || (euc_err == sjis_err && euc_jp > sjis_jp + 2) {
        (euc_cow.into_owned(), "EUC-JP".to_string())
    } else {
        (sjis_cow.into_owned(), "Shift-JIS".to_string())
    }
}

fn normalize_ws(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn split_lines_keep_content(text: &str) -> Vec<String> {
    if text.is_empty() {
        return Vec::new();
    }
    text.split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l).to_string())
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EditOp {
    Equal,
    Delete,
    Insert,
}

fn myers_ops(a: &[String], b: &[String]) -> Vec<EditOp> {
    let n = a.len();
    let m = b.len();
    if n == 0 && m == 0 {
        return Vec::new();
    }
    if n == 0 {
        return vec![EditOp::Insert; m];
    }
    if m == 0 {
        return vec![EditOp::Delete; n];
    }

    let max_d = (n + m).min(3000);
    let offset = (n + m) as isize;
    let size = (2 * (n + m) + 1) as usize;
    let mut v = vec![0isize; size];
    let mut trace: Vec<Vec<isize>> = Vec::new();
    let mut found_d: Option<usize> = None;

    for d in 0..=max_d {
        trace.push(v.clone());
        let d_isize = d as isize;
        let mut k = -d_isize;
        while k <= d_isize {
            let idx = (k + offset) as usize;
            let mut x = if k == -d_isize || (k != d_isize && v[idx - 1] < v[idx + 1]) {
                v[idx + 1]
            } else {
                v[idx - 1] + 1
            };
            let mut y = x - k;
            while (x as usize) < n && (y as usize) < m && a[x as usize] == b[y as usize] {
                x += 1;
                y += 1;
            }
            v[idx] = x;
            if x as usize >= n && y as usize >= m {
                found_d = Some(d);
                break;
            }
            k += 2;
        }
        if found_d.is_some() {
            break;
        }
    }

    let Some(final_d) = found_d else {
        // Fallback an toàn nếu file khác nhau vượt quá MAX_D
        let mut ops = Vec::with_capacity(n + m);
        ops.extend(std::iter::repeat(EditOp::Delete).take(n));
        ops.extend(std::iter::repeat(EditOp::Insert).take(m));
        return ops;
    };

    let mut ops_rev = Vec::with_capacity(n + m);
    let mut x = n as isize;
    let mut y = m as isize;

    for d in (1..=final_d).rev() {
        let v_prev = &trace[d];
        let d_isize = d as isize;
        let k = x - y;
        let idx = (k + offset) as usize;

        let prev_k = if k == -d_isize || (k != d_isize && v_prev[idx - 1] < v_prev[idx + 1]) {
            k + 1
        } else {
            k - 1
        };
        let prev_x = v_prev[(prev_k + offset) as usize];
        let prev_y = prev_x - prev_k;

        while x > prev_x && y > prev_y {
            ops_rev.push(EditOp::Equal);
            x -= 1;
            y -= 1;
        }

        if x == prev_x {
            ops_rev.push(EditOp::Insert);
            y -= 1;
        } else {
            ops_rev.push(EditOp::Delete);
            x -= 1;
        }
    }

    while x > 0 && y > 0 {
        ops_rev.push(EditOp::Equal);
        x -= 1;
        y -= 1;
    }

    ops_rev.reverse();
    ops_rev
}

pub fn compute_myers_diff(
    left_lines: &[String],
    right_lines: &[String],
    ignore_whitespace: bool,
) -> (Vec<DiffLine>, FileDiffStats) {
    let left_keys: Vec<String> = if ignore_whitespace {
        left_lines.iter().map(|s| normalize_ws(s)).collect()
    } else {
        left_lines.to_vec()
    };
    let right_keys: Vec<String> = if ignore_whitespace {
        right_lines.iter().map(|s| normalize_ws(s)).collect()
    } else {
        right_lines.to_vec()
    };

    let mut prefix = 0usize;
    while prefix < left_keys.len()
        && prefix < right_keys.len()
        && left_keys[prefix] == right_keys[prefix]
    {
        prefix += 1;
    }

    let mut suffix = 0usize;
    while suffix < (left_keys.len() - prefix)
        && suffix < (right_keys.len() - prefix)
        && left_keys[left_keys.len() - 1 - suffix] == right_keys[right_keys.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let core_ops = myers_ops(
        &left_keys[prefix..left_keys.len() - suffix],
        &right_keys[prefix..right_keys.len() - suffix],
    );

    let mut lines = Vec::with_capacity(left_lines.len() + right_lines.len());
    let mut l_idx = 0usize;
    let mut r_idx = 0usize;

    for _ in 0..prefix {
        lines.push(DiffLine {
            kind: "equal".to_string(),
            left_line: Some(l_idx + 1),
            right_line: Some(r_idx + 1),
            text: left_lines[l_idx].clone(),
        });
        l_idx += 1;
        r_idx += 1;
    }

    let mut added = 0usize;
    let mut removed = 0usize;
    let mut unchanged = prefix + suffix;
    let mut hunk_count = 0usize;
    let mut in_hunk = false;

    for op in core_ops {
        match op {
            EditOp::Equal => {
                in_hunk = false;
                unchanged += 1;
                lines.push(DiffLine {
                    kind: "equal".to_string(),
                    left_line: Some(l_idx + 1),
                    right_line: Some(r_idx + 1),
                    text: left_lines[l_idx].clone(),
                });
                l_idx += 1;
                r_idx += 1;
            }
            EditOp::Delete => {
                if !in_hunk {
                    hunk_count += 1;
                    in_hunk = true;
                }
                removed += 1;
                lines.push(DiffLine {
                    kind: "removed".to_string(),
                    left_line: Some(l_idx + 1),
                    right_line: None,
                    text: left_lines[l_idx].clone(),
                });
                l_idx += 1;
            }
            EditOp::Insert => {
                if !in_hunk {
                    hunk_count += 1;
                    in_hunk = true;
                }
                added += 1;
                lines.push(DiffLine {
                    kind: "added".to_string(),
                    left_line: None,
                    right_line: Some(r_idx + 1),
                    text: right_lines[r_idx].clone(),
                });
                r_idx += 1;
            }
        }
    }

    for _ in 0..suffix {
        lines.push(DiffLine {
            kind: "equal".to_string(),
            left_line: Some(l_idx + 1),
            right_line: Some(r_idx + 1),
            text: left_lines[l_idx].clone(),
        });
        l_idx += 1;
        r_idx += 1;
    }

    (
        lines,
        FileDiffStats {
            added,
            removed,
            unchanged,
            hunk_count,
        },
    )
}

fn read_file_bytes_limited(path: Option<&str>, max_bytes: u64) -> Result<(Vec<u8>, u64, bool), String> {
    let Some(p) = path else {
        return Ok((Vec::new(), 0, false));
    };
    let meta = fs::metadata(p).map_err(|e| format!("Không thể đọc metadata {}: {}", p, e))?;
    let size = meta.len();
    if size > max_bytes {
        return Ok((Vec::new(), size, true));
    }
    let bytes = fs::read(p).map_err(|e| format!("Không thể đọc file {}: {}", p, e))?;
    Ok((bytes, size, false))
}

#[tauri::command]
pub async fn start_folder_diff(
    app: AppHandle,
    state: State<'_, FolderDiffManager>,
    left_dir: String,
    right_dir: String,
    options: FolderDiffOptions,
) -> Result<FolderDiffReport, String> {
    let cancel = state.reset_and_get_flag();
    tokio::task::spawn_blocking(move || {
        compare_directories(
            Path::new(&left_dir),
            Path::new(&right_dir),
            &options,
            &cancel,
            |progress| {
                let _ = app.emit("folder-diff-progress", progress);
            },
        )
    })
    .await
    .map_err(|e| format!("Lỗi tác vụ so sánh thư mục: {}", e))?
}

#[tauri::command]
pub fn cancel_folder_diff(state: State<'_, FolderDiffManager>) {
    state.cancel();
}

#[tauri::command]
pub fn set_folder_diff_modal_open(state: State<'_, FolderDiffManager>, open: bool) {
    state.set_modal_open(open);
}

#[tauri::command]
pub async fn compute_file_diff(
    left_path: Option<String>,
    right_path: Option<String>,
    ignore_whitespace: bool,
    max_bytes: Option<u64>,
    encoding: Option<String>,
) -> Result<FileDiffResult, String> {
    let limit = max_bytes.unwrap_or(2 * 1024 * 1024);
    tokio::task::spawn_blocking(move || {
        let (left_bytes, left_size, left_too_large) =
            read_file_bytes_limited(left_path.as_deref(), limit)?;
        let (right_bytes, right_size, right_too_large) =
            read_file_bytes_limited(right_path.as_deref(), limit)?;

        if left_too_large || right_too_large {
            return Ok(FileDiffResult {
                status: "too_large".to_string(),
                message: Some(format!(
                    "Tệp vượt quá giới hạn xem trực tiếp ({:.2} MB).",
                    (limit as f64) / (1024.0 * 1024.0)
                )),
                left_size,
                right_size,
                left_encoding: None,
                right_encoding: None,
                stats: FileDiffStats {
                    added: 0,
                    removed: 0,
                    unchanged: 0,
                    hunk_count: 0,
                },
                lines: Vec::new(),
            });
        }

        if (!left_bytes.is_empty() && is_likely_binary(&left_bytes))
            || (!right_bytes.is_empty() && is_likely_binary(&right_bytes))
        {
            return Ok(FileDiffResult {
                status: "binary".to_string(),
                message: Some(
                    "Tệp nhị phân / Office (.xlsm, .xlsx, .docx, .pdf...) không thể diff theo dòng text."
                        .to_string(),
                ),
                left_size,
                right_size,
                left_encoding: None,
                right_encoding: None,
                stats: FileDiffStats {
                    added: 0,
                    removed: 0,
                    unchanged: 0,
                    hunk_count: 0,
                },
                lines: Vec::new(),
            });
        }

        let (left_text, left_enc) = decode_text_auto(&left_bytes, encoding.as_deref());
        let (right_text, right_enc) = decode_text_auto(&right_bytes, encoding.as_deref());
        let left_encoding = left_path.as_ref().map(|_| left_enc);
        let right_encoding = right_path.as_ref().map(|_| right_enc);

        if left_path.is_some() && right_path.is_some() && left_bytes == right_bytes {
            return Ok(FileDiffResult {
                status: "identical".to_string(),
                message: Some("Nội dung 2 tệp giống hệt nhau.".to_string()),
                left_size,
                right_size,
                left_encoding,
                right_encoding,
                stats: FileDiffStats {
                    added: 0,
                    removed: 0,
                    unchanged: 0,
                    hunk_count: 0,
                },
                lines: Vec::new(),
            });
        }

        let left_lines = split_lines_keep_content(&left_text);
        let right_lines = split_lines_keep_content(&right_text);

        let (lines, stats) = compute_myers_diff(&left_lines, &right_lines, ignore_whitespace);
        let status = if stats.added == 0 && stats.removed == 0 {
            "identical".to_string()
        } else {
            "ok".to_string()
        };

        Ok(FileDiffResult {
            status,
            message: None,
            left_size,
            right_size,
            left_encoding,
            right_encoding,
            stats,
            lines,
        })
    })
    .await
    .map_err(|e| format!("Lỗi tính diff nội dung: {}", e))?
}

#[tauri::command]
pub async fn sync_diff_files(items: Vec<SyncDiffItem>) -> Result<SyncDiffResult, String> {
    tokio::task::spawn_blocking(move || {
        let mut succeeded = Vec::new();
        let mut failed = Vec::new();

        for item in items {
            if item.op == "delete" {
                match trash::delete(Path::new(&item.dst_path)) {
                    Ok(_) => succeeded.push(item.rel_path),
                    Err(e) => failed.push((
                        item.rel_path,
                        format!("Xóa vào Recycle Bin thất bại: {}", e),
                    )),
                }
                continue;
            }
            let dst = Path::new(&item.dst_path);
            if let Some(parent) = dst.parent() {
                if let Err(e) = fs::create_dir_all(parent) {
                    failed.push((item.rel_path, format!("Tạo thư mục thất bại: {}", e)));
                    continue;
                }
            }
            match fs::copy(&item.src_path, dst) {
                Ok(_) => succeeded.push(item.rel_path),
                Err(e) => failed.push((item.rel_path, format!("Copy thất bại: {}", e))),
            }
        }

        Ok(SyncDiffResult { succeeded, failed })
    })
    .await
    .map_err(|e| format!("Lỗi đồng bộ file: {}", e))?
}

fn detect_eol_and_trailing(existing_bytes: Option<&[u8]>, encoding_hint: Option<&str>) -> (&'static str, bool) {
    let Some(bytes) = existing_bytes else {
        return ("\r\n", true);
    };
    if bytes.is_empty() {
        return ("\r\n", false);
    }

    let is_utf16_le = (bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE)
        || encoding_hint.map(|h| h.eq_ignore_ascii_case("UTF-16 LE")).unwrap_or(false);
    let is_utf16_be = (bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF)
        || encoding_hint.map(|h| h.eq_ignore_ascii_case("UTF-16 BE")).unwrap_or(false);

    if is_utf16_le || is_utf16_be {
        let (decoded, _) = decode_text_auto(bytes, encoding_hint);
        let eol = if decoded.contains("\r\n") {
            "\r\n"
        } else if decoded.contains('\n') {
            "\n"
        } else {
            "\r\n"
        };
        let trailing = decoded.ends_with('\n');
        return (eol, trailing);
    }

    let has_crlf = bytes.windows(2).any(|w| w == b"\r\n");
    let has_lf = bytes.contains(&b'\n');
    let eol = if has_crlf {
        "\r\n"
    } else if has_lf {
        "\n"
    } else {
        "\r\n"
    };
    let trailing = bytes.ends_with(b"\n");
    (eol, trailing)
}

pub fn encode_text_preserving_format(
    existing_bytes: Option<&[u8]>,
    new_text: &str,
    encoding_hint: Option<&str>,
) -> Vec<u8> {
    let (eol, trailing_newline) = detect_eol_and_trailing(existing_bytes, encoding_hint);
    let normalized = new_text.replace("\r\n", "\n");
    let mut formatted = if eol == "\r\n" {
        normalized.replace('\n', "\r\n")
    } else {
        normalized
    };
    if trailing_newline && !formatted.is_empty() && !formatted.ends_with('\n') {
        formatted.push_str(eol);
    }

    let has_utf8_bom = existing_bytes
        .map(|b| b.starts_with(&[0xEF, 0xBB, 0xBF]))
        .unwrap_or(false);
    let has_utf16_le_bom = existing_bytes
        .map(|b| b.starts_with(&[0xFF, 0xFE]))
        .unwrap_or(false);
    let has_utf16_be_bom = existing_bytes
        .map(|b| b.starts_with(&[0xFE, 0xFF]))
        .unwrap_or(false);

    let hint_lower = encoding_hint.unwrap_or("").trim().to_ascii_lowercase();

    if has_utf16_le_bom || hint_lower == "utf-16 le" || hint_lower == "utf-16le" {
        let mut out = vec![0xFFu8, 0xFEu8];
        for unit in formatted.encode_utf16() {
            out.extend_from_slice(&unit.to_le_bytes());
        }
        return out;
    }

    if has_utf16_be_bom || hint_lower == "utf-16 be" || hint_lower == "utf-16be" {
        let mut out = vec![0xFEu8, 0xFFu8];
        for unit in formatted.encode_utf16() {
            out.extend_from_slice(&unit.to_be_bytes());
        }
        return out;
    }

    if has_utf8_bom || hint_lower == "utf-8 bom" {
        let mut out = vec![0xEFu8, 0xBB, 0xBF];
        out.extend_from_slice(formatted.as_bytes());
        return out;
    }

    let enc = match hint_lower.as_str() {
        "shift-jis" | "shift_jis" => Some(encoding_rs::SHIFT_JIS),
        "euc-jp" | "euc_jp" => Some(encoding_rs::EUC_JP),
        "iso-2022-jp" | "iso_2022_jp" => Some(encoding_rs::ISO_2022_JP),
        _ => None,
    };

    if let Some(encoding) = enc {
        let (cow, _, _) = encoding.encode(&formatted);
        return cow.into_owned();
    }

    formatted.into_bytes()
}

pub fn save_diff_file_content_sync(
    path: &Path,
    content: &str,
    encoding_hint: Option<&str>,
) -> Result<u64, String> {
    let existing = fs::read(path).ok();
    let bytes = encode_text_preserving_format(existing.as_deref(), content, encoding_hint);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Không thể tạo thư mục cha {}: {}", parent.display(), e))?;
    }
    fs::write(path, &bytes).map_err(|e| format!("Lỗi ghi tệp {}: {}", path.display(), e))?;
    Ok(bytes.len() as u64)
}

#[tauri::command]
pub async fn save_diff_file_content(
    path: String,
    content: String,
    encoding_hint: Option<String>,
) -> Result<u64, String> {
    tokio::task::spawn_blocking(move || {
        save_diff_file_content_sync(Path::new(&path), &content, encoding_hint.as_deref())
    })
    .await
    .map_err(|e| format!("Lỗi lưu tệp: {}", e))?
}

pub fn recheck_diff_entry_sync(
    left_dir: &Path,
    right_dir: &Path,
    rel_path: &str,
    compare_mode: &str,
    left_path_override: Option<&Path>,
    right_path_override: Option<&Path>,
) -> FolderDiffEntry {
    let rel_os = rel_path.replace('/', "\\");
    let left_p = left_path_override
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| left_dir.join(&rel_os));
    let right_p = right_path_override
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| right_dir.join(&rel_os));

    let left_meta = fs::metadata(&left_p).ok().filter(|m| m.is_file());
    let right_meta = fs::metadata(&right_p).ok().filter(|m| m.is_file());

    let left_size = left_meta.as_ref().map(|m| m.len());
    let right_size = right_meta.as_ref().map(|m| m.len());
    let left_modified_ms = left_meta.as_ref().map(|m| system_time_to_ms(m.modified()));
    let right_modified_ms = right_meta.as_ref().map(|m| system_time_to_ms(m.modified()));

    let left_path_str = left_meta
        .as_ref()
        .map(|_| left_p.to_string_lossy().to_string());
    let right_path_str = right_meta
        .as_ref()
        .map(|_| right_p.to_string_lossy().to_string());

    let status = match (left_size, right_size) {
        (Some(_), None) => "left_only",
        (None, Some(_)) => "right_only",
        (None, None) => "identical",
        (Some(ls), Some(rs)) => {
            if ls != rs {
                "modified"
            } else if compare_mode == "quick" {
                let lm = left_modified_ms.unwrap_or(0);
                let rm = right_modified_ms.unwrap_or(0);
                if (lm - rm).abs() <= 2000 {
                    "identical"
                } else {
                    "modified"
                }
            } else {
                let cancel = AtomicBool::new(false);
                if files_bytes_equal(&left_p, &right_p, &cancel).unwrap_or(false) {
                    "identical"
                } else {
                    "modified"
                }
            }
        }
    };

    let extension = Path::new(rel_path)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let name = Path::new(rel_path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| rel_path.to_string());
    let right_base = right_p
        .file_name()
        .map(|n| n.to_string_lossy().to_string());
    let right_name = right_base.filter(|rn| rn != &name);

    FolderDiffEntry {
        rel_path: rel_path.to_string(),
        name,
        extension,
        status: status.to_string(),
        left_path: left_path_str,
        right_path: right_path_str,
        left_size,
        right_size,
        left_modified_ms,
        right_modified_ms,
        right_name,
        right_rel_path: None,
        fuzzy_score: None,
    }
}

#[tauri::command]
pub async fn recheck_diff_entry(
    left_dir: String,
    right_dir: String,
    rel_path: String,
    compare_mode: String,
    left_path: Option<String>,
    right_path: Option<String>,
) -> Result<FolderDiffEntry, String> {
    tokio::task::spawn_blocking(move || {
        recheck_diff_entry_sync(
            Path::new(&left_dir),
            Path::new(&right_dir),
            &rel_path,
            &compare_mode,
            left_path.as_deref().map(Path::new),
            right_path.as_deref().map(Path::new),
        )
    })
    .await
    .map_err(|e| format!("Lỗi kiểm tra lại tệp diff: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(label: &str) -> std::path::PathBuf {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("xexplorer_diff_test_{}_{}", label, ts));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_compare_directories_all_statuses_and_ignore() {
        let root = make_temp_dir("cmp");
        let left = root.join("left");
        let right = root.join("right");
        fs::create_dir_all(left.join("sub")).unwrap();
        fs::create_dir_all(right.join("sub")).unwrap();
        fs::create_dir_all(left.join("node_modules")).unwrap();
        fs::create_dir_all(left.join("BIN")).unwrap();
        fs::create_dir_all(right.join("obj")).unwrap();

        fs::write(left.join("same.txt"), "hello world").unwrap();
        fs::write(right.join("same.txt"), "hello world").unwrap();

        fs::write(left.join("sub/mod.txt"), "line 1\nline 2").unwrap();
        fs::write(right.join("sub/mod.txt"), "line 1\nline 2 changed").unwrap();

        fs::write(left.join("only_left.txt"), "L").unwrap();
        fs::write(right.join("only_right.txt"), "R").unwrap();
        fs::write(left.join("node_modules/ignored.js"), "skip").unwrap();
        fs::write(left.join("BIN/App.dll"), "skip").unwrap();
        fs::write(right.join("obj/Temp.cache"), "skip").unwrap();
        fs::write(left.join("App.pdb"), "skip").unwrap();

        let opts = FolderDiffOptions {
            recursive: true,
            include_hidden: true,
            compare_mode: "content".to_string(),
            ignore_patterns: vec![
                "node_modules".to_string(),
                "bin".to_string(),
                "obj".to_string(),
                "*.pdb".to_string(),
            ],
            fuzzy_match_names: false,
        };
        let cancel = AtomicBool::new(false);
        let report = compare_directories(&left, &right, &opts, &cancel, |_| {}).unwrap();

        assert_eq!(report.summary.total, 4);
        assert_eq!(report.summary.modified, 1);
        assert_eq!(report.summary.left_only, 1);
        assert_eq!(report.summary.right_only, 1);
        assert_eq!(report.summary.identical, 1);
        assert!(!report.entries.iter().any(|e| e.rel_path.contains("node_modules")));
        assert_eq!(report.entries[0].status, "modified");

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn test_myers_diff_add_remove_modify_and_whitespace() {
        let a = vec![
            "alpha".to_string(),
            "beta".to_string(),
            "gamma".to_string(),
        ];
        let b = vec![
            "alpha".to_string(),
            "beta   updated".to_string(),
            "gamma".to_string(),
            "delta".to_string(),
        ];
        let (lines, stats) = compute_myers_diff(&a, &b, false);
        assert_eq!(stats.removed, 1);
        assert_eq!(stats.added, 2);
        assert_eq!(stats.unchanged, 2);
        assert_eq!(stats.hunk_count, 2);
        assert_eq!(lines.iter().filter(|l| l.kind == "added").count(), 2);

        let a_ws = vec!["hello   world".to_string()];
        let b_ws = vec!["hello world".to_string()];
        let (_, stats_ws) = compute_myers_diff(&a_ws, &b_ws, true);
        assert_eq!(stats_ws.added, 0);
        assert_eq!(stats_ws.removed, 0);
    }

    #[tokio::test]
    async fn test_sync_diff_files_creates_parent_and_copies() {
        let root = make_temp_dir("sync");
        let src = root.join("src.txt");
        let dst = root.join("nested").join("dir").join("dst.txt");
        fs::write(&src, "synced content").unwrap();

        let res = sync_diff_files(vec![SyncDiffItem {
            rel_path: "nested/dir/dst.txt".to_string(),
            src_path: src.to_string_lossy().to_string(),
            dst_path: dst.to_string_lossy().to_string(),
            op: String::new(),
        }])
        .await
        .unwrap();

        assert_eq!(res.succeeded, vec!["nested/dir/dst.txt"]);
        assert!(res.failed.is_empty());
        assert_eq!(fs::read_to_string(&dst).unwrap(), "synced content");

        let missing_del = sync_diff_files(vec![SyncDiffItem {
            rel_path: "missing.txt".to_string(),
            src_path: String::new(),
            dst_path: root.join("does_not_exist.txt").to_string_lossy().to_string(),
            op: "delete".to_string(),
        }])
        .await
        .unwrap();
        assert!(missing_del.succeeded.is_empty());
        assert_eq!(missing_del.failed.len(), 1);

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn test_decode_japanese_encodings() {
        let sample = "部門情報登録_システムパス設定\r\n日本語テスト";

        // Shift-JIS
        let (sjis_bytes, _, _) = encoding_rs::SHIFT_JIS.encode(sample);
        assert!(!is_likely_binary(&sjis_bytes));
        let (decoded_sjis, enc_sjis) = decode_text_auto(&sjis_bytes, None);
        assert_eq!(decoded_sjis, sample);
        assert_eq!(enc_sjis, "Shift-JIS");

        // EUC-JP
        let (euc_bytes, _, _) = encoding_rs::EUC_JP.encode(sample);
        assert!(!is_likely_binary(&euc_bytes));
        let (decoded_euc, enc_euc) = decode_text_auto(&euc_bytes, None);
        assert_eq!(decoded_euc, sample);
        assert_eq!(enc_euc, "EUC-JP");

        // UTF-16 LE with BOM
        let mut utf16_bytes = vec![0xFFu8, 0xFEu8];
        for unit in sample.encode_utf16() {
            utf16_bytes.extend_from_slice(&unit.to_le_bytes());
        }
        assert!(!is_likely_binary(&utf16_bytes));
        let (decoded_u16, enc_u16) = decode_text_auto(&utf16_bytes, None);
        assert_eq!(decoded_u16, sample);
        assert_eq!(enc_u16, "UTF-16 LE");

        // UTF-8
        let (decoded_u8, enc_u8) = decode_text_auto(sample.as_bytes(), None);
        assert_eq!(decoded_u8, sample);
        assert_eq!(enc_u8, "UTF-8");
    }

    #[test]
    fn test_save_diff_file_preserves_shift_jis_and_crlf() {
        let root = make_temp_dir("save_sjis");
        let file_path = root.join("test.txt");
        let original = "一行目\r\n二行目\r\n";
        let (orig_bytes, _, _) = encoding_rs::SHIFT_JIS.encode(original);
        fs::write(&file_path, &orig_bytes).unwrap();

        let updated = "一行目\n二行目_更新";
        save_diff_file_content_sync(&file_path, updated, Some("Shift-JIS")).unwrap();

        let saved_bytes = fs::read(&file_path).unwrap();
        let (decoded, enc) = decode_text_auto(&saved_bytes, None);
        assert_eq!(enc, "Shift-JIS");
        assert_eq!(decoded, "一行目\r\n二行目_更新\r\n");

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn test_recheck_diff_entry_updates_status() {
        let root = make_temp_dir("recheck");
        let left = root.join("left");
        let right = root.join("right");
        fs::create_dir_all(&left).unwrap();
        fs::create_dir_all(&right).unwrap();
        fs::write(left.join("a.txt"), "hello").unwrap();
        fs::write(right.join("a.txt"), "world").unwrap();

        let mod_entry = recheck_diff_entry_sync(&left, &right, "a.txt", "content", None, None);
        assert_eq!(mod_entry.status, "modified");

        fs::copy(left.join("a.txt"), right.join("a.txt")).unwrap();
        let same_entry = recheck_diff_entry_sync(&left, &right, "a.txt", "content", None, None);
        assert_eq!(same_entry.status, "identical");

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn test_matches_ignore_pattern_wildcards() {
        let patterns = vec![
            "*Records".to_string(),
            "*.pdb".to_string(),
            "prefix*".to_string(),
            "*mid*".to_string(),
            "JUC*Records".to_string(),
            "test_?.vb".to_string(),
            "bin".to_string(),
            "TrailingSlash/".to_string(),
            "APP/*Records".to_string(),
        ];

        assert!(matches_ignore_pattern("JUCETF1Records", None, &patterns));
        assert!(matches_ignore_pattern("records", None, &patterns));
        assert!(!matches_ignore_pattern("RecordsBackup", None, &patterns));

        assert!(matches_ignore_pattern("app.pdb", None, &patterns));
        assert!(matches_ignore_pattern("prefix_123", None, &patterns));
        assert!(matches_ignore_pattern("some_mid_name", None, &patterns));
        assert!(matches_ignore_pattern("test_a.vb", None, &patterns));
        assert!(!matches_ignore_pattern("test_ab.vb", None, &patterns));
        assert!(matches_ignore_pattern("bin", None, &patterns));
        assert!(!matches_ignore_pattern("binary", None, &patterns));
        assert!(matches_ignore_pattern("TrailingSlash", None, &patterns));
        assert!(matches_ignore_pattern(
            "JUCETF1Records",
            Some("APP/JUCETF1Records"),
            &patterns
        ));
    }

    #[test]
    fn test_scan_directory_files_ignores_suffix_wildcard_folder() {
        let root = make_temp_dir("ignore_suffix_wildcard");
        let ignored_dir = root.join("APP").join("JUCETF1").join("JUCETF1Records");
        let kept_dir = root.join("APP").join("JUCETF1");
        fs::create_dir_all(&ignored_dir).unwrap();
        fs::write(ignored_dir.join("AssemblyInfo.vb"), "ignored").unwrap();
        fs::write(ignored_dir.join("JUCETF1Records.vbproj"), "ignored").unwrap();
        fs::write(kept_dir.join("Main.vb"), "kept").unwrap();

        let options = FolderDiffOptions {
            recursive: true,
            include_hidden: false,
            compare_mode: "content".to_string(),
            ignore_patterns: vec!["*Records".to_string()],
            fuzzy_match_names: false,
        };
        let cancel = AtomicBool::new(false);
        let (files, cancelled) = scan_directory_files(&root, &options, &cancel, &|_, _| {});

        assert!(!cancelled);
        assert_eq!(
            files.get("app/jucetf1/main.vb").map(|f| f.rel_path.as_str()),
            Some("APP/JUCETF1/Main.vb")
        );
        assert!(!files.contains_key("app/jucetf1/jucetf1records/assemblyinfo.vb"));
        assert!(!files.contains_key("app/jucetf1/jucetf1records/jucetf1records.vbproj"));

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn test_compare_directories_fuzzy_match_names_and_parents() {
        let root = make_temp_dir("fuzzy_names");
        let left = root.join("left");
        let right = root.join("right");
        fs::create_dir_all(left.join("JUCETF1")).unwrap();
        fs::create_dir_all(right.join("JUCETU1")).unwrap();

        fs::write(left.join("HINCD_FF1.vb"), "same content").unwrap();
        fs::write(right.join("HINCD_FU1.Vb"), "same content").unwrap();
        fs::write(left.join("JDNDT_FF1.vb"), "left code").unwrap();
        fs::write(right.join("JDNDT_FU1.VB"), "right code").unwrap();
        fs::write(left.join("JUCETF1/HINCD_FF1.vb"), "nested left").unwrap();
        fs::write(right.join("JUCETU1/HINCD_FU1.Vb"), "nested right").unwrap();
        fs::write(left.join("CompletelyDifferent.vb"), "x").unwrap();
        fs::write(right.join("AnotherUnrelated.vb"), "y").unwrap();

        let opts_off = FolderDiffOptions {
            recursive: true,
            include_hidden: true,
            compare_mode: "content".to_string(),
            ignore_patterns: vec![],
            fuzzy_match_names: false,
        };
        let cancel = AtomicBool::new(false);
        let report_off = compare_directories(&left, &right, &opts_off, &cancel, |_| {}).unwrap();
        assert_eq!(report_off.summary.left_only, 4);
        assert_eq!(report_off.summary.right_only, 4);

        let opts_on = FolderDiffOptions {
            fuzzy_match_names: true,
            ..opts_off
        };
        let report_on = compare_directories(&left, &right, &opts_on, &cancel, |_| {}).unwrap();
        assert_eq!(report_on.summary.identical, 1);
        assert_eq!(report_on.summary.modified, 2);
        assert_eq!(report_on.summary.left_only, 1);
        assert_eq!(report_on.summary.right_only, 1);

        let hincd = report_on
            .entries
            .iter()
            .find(|e| e.rel_path == "HINCD_FF1.vb")
            .unwrap();
        assert_eq!(hincd.right_name.as_deref(), Some("HINCD_FU1.Vb"));
        assert_eq!(hincd.status, "identical");
        assert!(hincd.fuzzy_score.unwrap_or(0) >= 80);

        let nested = report_on
            .entries
            .iter()
            .find(|e| e.rel_path == "JUCETF1/HINCD_FF1.vb")
            .unwrap();
        assert_eq!(nested.right_name.as_deref(), Some("HINCD_FU1.Vb"));
        assert_eq!(
            nested.right_rel_path.as_deref(),
            Some("JUCETU1/HINCD_FU1.Vb")
        );
        assert_eq!(nested.status, "modified");

        fs::remove_dir_all(&root).unwrap();
    }
}
