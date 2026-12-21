use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use regex::RegexBuilder;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};
use walkdir::{DirEntry, WalkDir};

use crate::ai_client::{extract_json_block, run_single_completion, run_stream_with_callback};
use crate::models::{
    AiMessage, RedmineAgentEvent, RedmineAgentRequest, RedmineAttachment, RedmineIssueDetail,
    RedmineIssueQuery, RedmineIssueSummary,
};
use crate::redmine_client::{
    fetch_issue_detail_internal, read_attachment_text_internal, search_issues_internal,
};
use crate::util::CancelRegistry;

pub struct RedmineAgentManager {
    active: CancelRegistry,
}

impl RedmineAgentManager {
    pub fn new() -> Self {
        Self {
            active: CancelRegistry::new(),
        }
    }
}

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".vite",
    "bin",
    "obj",
    ".vs",
    ".idea",
    "__pycache__",
    ".venv",
    "venv",
    "vendor",
];

fn is_ignored_dir(entry: &DirEntry) -> bool {
    if !entry.file_type().is_dir() {
        return false;
    }
    let name = entry.file_name().to_string_lossy();
    SKIP_DIRS.iter().any(|d| d.eq_ignore_ascii_case(&name))
}

pub fn resolve_safe_path(workspace_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let canon_root = fs::canonicalize(workspace_root)
        .map_err(|e| format!("Workspace không hợp lệ ({}): {}", workspace_root.display(), e))?;

    let cleaned = rel_path.trim().replace('\\', "/");
    if cleaned.is_empty() || cleaned == "." || cleaned == "./" {
        return Ok(canon_root);
    }

    let p = Path::new(&cleaned);
    if p.is_absolute() {
        return Err("Đường dẫn phải là đường dẫn tương đối trong workspace.".to_string());
    }

    for comp in p.components() {
        if matches!(comp, Component::ParentDir | Component::Prefix(_) | Component::RootDir) {
            return Err("Không được phép truy cập ra ngoài thư mục workspace (..).".to_string());
        }
    }

    let joined = canon_root.join(p);
    let canon_target = fs::canonicalize(&joined)
        .map_err(|e| format!("Không tìm thấy đường dẫn '{}': {}", cleaned, e))?;

    if !canon_target.starts_with(&canon_root) {
        return Err("Đường dẫn nằm ngoài phạm vi workspace.".to_string());
    }

    Ok(canon_target)
}

pub fn tool_list_dir(workspace_root: &Path, rel_path: &str) -> Result<String, String> {
    let target = resolve_safe_path(workspace_root, rel_path)?;
    if !target.is_dir() {
        return Err(format!("'{}' không phải là thư mục.", rel_path));
    }

    let mut dirs = Vec::new();
    let mut files = Vec::new();

    let rd = fs::read_dir(&target).map_err(|e| format!("Không đọc được thư mục: {}", e))?;
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if SKIP_DIRS.iter().any(|d| d.eq_ignore_ascii_case(&name)) {
            continue;
        }
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if is_dir {
            dirs.push(format!("[DIR]  {}/", name));
        } else {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            files.push(format!("[FILE] {} ({} B)", name, size));
        }
    }

    dirs.sort();
    files.sort();
    let total = dirs.len() + files.len();
    let mut items: Vec<String> = dirs.into_iter().chain(files).take(100).collect();
    if total > 100 {
        items.push(format!("... (hiển thị 100/{} mục)", total));
    }
    if items.is_empty() {
        Ok("(Thư mục trống)".to_string())
    } else {
        Ok(items.join("\n"))
    }
}

pub fn tool_search_code(
    workspace_root: &Path,
    query: &str,
    is_regex: bool,
    file_ext_filter: Option<&str>,
    max_results: usize,
) -> Result<(String, usize), String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("Từ khóa tìm kiếm không được trống.".to_string());
    }

    let canon_root = fs::canonicalize(workspace_root)
        .map_err(|e| format!("Workspace không hợp lệ: {}", e))?;
    let cap = max_results.clamp(1, 40);

    let regex = if is_regex {
        Some(
            RegexBuilder::new(q)
                .case_insensitive(true)
                .build()
                .map_err(|e| format!("Regex không hợp lệ: {}", e))?,
        )
    } else {
        None
    };
    let q_lower = q.to_lowercase();

    let ext_filters: Vec<String> = file_ext_filter
        .unwrap_or("")
        .split(',')
        .map(|s| s.trim().trim_start_matches('.').to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    let mut matches = Vec::new();

    for entry in WalkDir::new(&canon_root)
        .into_iter()
        .filter_entry(|e| !is_ignored_dir(e))
        .flatten()
    {
        if !entry.file_type().is_file() {
            continue;
        }
        if !ext_filters.is_empty() {
            let ext = entry
                .path()
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase();
            if !ext_filters.iter().any(|f| f == &ext) {
                continue;
            }
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        if meta.len() > 2 * 1024 * 1024 {
            continue;
        }

        let bytes = match fs::read(entry.path()) {
            Ok(b) => b,
            Err(_) => continue,
        };
        let check_len = bytes.len().min(4096);
        if bytes[..check_len].contains(&0) {
            continue;
        }

        let rel = entry
            .path()
            .strip_prefix(&canon_root)
            .unwrap_or(entry.path())
            .to_string_lossy()
            .replace('\\', "/");

        let text = String::from_utf8_lossy(&bytes);
        for (idx, line) in text.lines().enumerate() {
            let matched = if let Some(re) = &regex {
                re.is_match(line)
            } else {
                line.to_lowercase().contains(&q_lower)
            };
            if matched {
                let snippet: String = line.trim().chars().take(180).collect();
                matches.push(format!("{}:{}: {}", rel, idx + 1, snippet));
                if matches.len() >= cap {
                    let count = matches.len();
                    return Ok((matches.join("\n"), count));
                }
            }
        }
    }

    let count = matches.len();
    if count == 0 {
        Ok(("Không tìm thấy kết quả nào trong workspace.".to_string(), 0))
    } else {
        Ok((matches.join("\n"), count))
    }
}

pub fn tool_read_file(
    workspace_root: &Path,
    rel_path: &str,
    start_line: usize,
    end_line: usize,
) -> Result<(String, usize), String> {
    let target = resolve_safe_path(workspace_root, rel_path)?;
    if !target.is_file() {
        return Err(format!("'{}' không phải là tệp tin.", rel_path));
    }
    let bytes = fs::read(&target).map_err(|e| format!("Lỗi đọc file '{}': {}", rel_path, e))?;
    let check_len = bytes.len().min(4096);
    if bytes[..check_len].contains(&0) {
        return Err(format!("'{}' là tệp nhị phân, không thể đọc dạng text.", rel_path));
    }

    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    let total = lines.len();
    if total == 0 {
        return Ok(("(File trống)".to_string(), 0));
    }

    let start = start_line.max(1).min(total);
    let max_end = (start + 249).min(total);
    let end = if end_line == 0 {
        max_end
    } else {
        end_line.max(start).min(max_end)
    };

    let mut out = Vec::with_capacity(end - start + 2);
    out.push(format!("// File: {} (dòng {}-{} / tổng {})", rel_path, start, end, total));
    for i in start..=end {
        out.push(format!("L{}: {}", i, lines[i - 1]));
    }
    Ok((out.join("\n"), end - start + 1))
}

#[derive(Debug, PartialEq)]
pub enum AgentAction {
    ToolCall {
        thought: String,
        tool: String,
        args: Value,
    },
    FinalAnswer {
        thought: String,
        answer: String,
    },
}

fn unescape_json_string_content(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('r') => {}
                Some('t') => out.push('\t'),
                Some('"') => out.push('"'),
                Some('\\') => out.push('\\'),
                Some('/') => out.push('/'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(c);
        }
    }
    out
}

pub fn extract_malformed_final_answer(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let key_idx = trimmed.find("\"final_answer\"")?;
    let after_key = &trimmed[key_idx + "\"final_answer\"".len()..];
    let colon_idx = after_key.find(':')?;
    let after_colon = after_key[colon_idx + 1..].trim_start();
    if !after_colon.starts_with('"') {
        return None;
    }
    let body = &after_colon[1..];
    let mut end_idx = body.len();
    if let Some(last_brace) = body.rfind('}') {
        let before_brace = body[..last_brace].trim_end();
        if before_brace.ends_with('"') {
            end_idx = before_brace.len() - 1;
        }
    } else if let Some(last_quote) = body.rfind('"') {
        end_idx = last_quote;
    }
    let extracted = unescape_json_string_content(&body[..end_idx]);
    if extracted.trim().is_empty() {
        None
    } else {
        Some(extracted)
    }
}

pub fn parse_agent_action(raw: &str) -> AgentAction {
    let cleaned = extract_json_block(raw);
    if let Ok(v) = serde_json::from_str::<Value>(&cleaned) {
        let thought = v
            .get("thought")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .to_string();

        if let Some(ans) = v.get("final_answer").and_then(|s| s.as_str()) {
            if !ans.trim().is_empty() {
                return AgentAction::FinalAnswer {
                    thought,
                    answer: ans.to_string(),
                };
            }
        }
        if let Some(tool) = v.get("tool").and_then(|s| s.as_str()) {
            let t = tool.trim().to_string();
            if !t.is_empty() {
                let args = v.get("args").cloned().unwrap_or_else(|| json!({}));
                return AgentAction::ToolCall {
                    thought,
                    tool: t,
                    args,
                };
            }
        }
    }

    if let Some(recovered) = extract_malformed_final_answer(&cleaned) {
        return AgentAction::FinalAnswer {
            thought: String::new(),
            answer: recovered,
        };
    }

    AgentAction::FinalAnswer {
        thought: String::new(),
        answer: raw.trim().to_string(),
    }
}

fn format_issue_context(detail: &RedmineIssueDetail, max_chars: usize) -> String {
    let s = &detail.summary;
    let mut lines = Vec::new();
    lines.push(format!("=== REDMINE ISSUE #{} ===", s.id));
    lines.push(format!("Tiêu đề: {}", s.subject));
    if let Some(p) = &s.project {
        lines.push(format!("Project: {}", p.name));
    }
    if let Some(t) = &s.tracker {
        lines.push(format!("Tracker: {}", t.name));
    }
    if let Some(st) = &s.status {
        lines.push(format!("Status: {}", st.name));
    }
    if let Some(pr) = &s.priority {
        lines.push(format!("Priority: {}", pr.name));
    }
    if let Some(au) = &s.author {
        lines.push(format!("Author: {}", au.name));
    }
    if let Some(asg) = &s.assigned_to {
        lines.push(format!("Assignee: {}", asg.name));
    }
    lines.push(format!("Updated: {}", s.updated_on));

    if !s.custom_fields.is_empty() {
        lines.push("Custom Fields:".to_string());
        for cf in &s.custom_fields {
            if !cf.value.trim().is_empty() {
                lines.push(format!("  - {}: {}", cf.name, cf.value));
            }
        }
    }

    lines.push("\n--- Description ---".to_string());
    let desc: String = s.description.chars().take(max_chars / 3).collect();
    lines.push(if desc.trim().is_empty() {
        "(Không có mô tả)".to_string()
    } else {
        desc
    });

    if !detail.relations.is_empty() {
        lines.push("\n--- Relations ---".to_string());
        for r in &detail.relations {
            let other = if r.issue_id == s.id {
                r.issue_to_id
            } else {
                r.issue_id
            };
            lines.push(format!("  - {} #{}", r.relation_type, other));
        }
    }

    if !detail.attachments.is_empty() {
        lines.push("\n--- Attachments (dùng tool read_redmine_attachment nếu cần đọc log/text) ---".to_string());
        for a in &detail.attachments {
            lines.push(format!(
                "  - attachment_id={} | {} | {} bytes | {}",
                a.id, a.filename, a.filesize, a.content_type
            ));
        }
    }

    let note_journals: Vec<_> = detail
        .journals
        .iter()
        .filter(|j| !j.notes.trim().is_empty() || !j.details.is_empty())
        .collect();
    if !note_journals.is_empty() {
        lines.push("\n--- Lịch sử bình luận / thay đổi (Journals) ---".to_string());
        let start_idx = note_journals.len().saturating_sub(15);
        for j in &note_journals[start_idx..] {
            let note_trim: String = j.notes.trim().chars().take(600).collect();
            let mut item = format!("[{} - {}]:", j.created_on, j.user);
            if !note_trim.is_empty() {
                item.push_str(&format!("\n  {}", note_trim));
            }
            if !j.details.is_empty() {
                let changes: Vec<String> = j
                    .details
                    .iter()
                    .map(|d| {
                        format!(
                            "{}: {} -> {}",
                            d.name,
                            d.old_value.as_deref().unwrap_or("(trống)"),
                            d.new_value.as_deref().unwrap_or("(trống)")
                        )
                    })
                    .collect();
                item.push_str(&format!("\n  [Thay đổi: {}]", changes.join("; ")));
            }
            lines.push(item);
        }
    }

    let joined = lines.join("\n");
    joined.chars().take(max_chars).collect()
}

fn format_batch_context(issues: &[RedmineIssueSummary], max_chars: usize) -> String {
    use std::collections::HashMap;
    let budget = max_chars.max(24_000);
    let mut lines = Vec::new();
    lines.push(format!(
        "=== PHÂN TÍCH HÀNG LOẠT TOÀN BỘ {} ISSUES ===",
        issues.len()
    ));

    let mut by_tracker: HashMap<&str, usize> = HashMap::new();
    let mut by_status: HashMap<&str, usize> = HashMap::new();
    let mut by_priority: HashMap<&str, usize> = HashMap::new();
    for it in issues {
        let trk = it.tracker.as_ref().map(|x| x.name.as_str()).unwrap_or("-");
        let st = it.status.as_ref().map(|x| x.name.as_str()).unwrap_or("-");
        let pr = it.priority.as_ref().map(|x| x.name.as_str()).unwrap_or("-");
        *by_tracker.entry(trk).or_insert(0) += 1;
        *by_status.entry(st).or_insert(0) += 1;
        *by_priority.entry(pr).or_insert(0) += 1;
    }
    let fmt_counts = |m: HashMap<&str, usize>| -> String {
        let mut pairs: Vec<_> = m.into_iter().collect();
        pairs.sort_by(|a, b| b.1.cmp(&a.1));
        pairs
            .into_iter()
            .map(|(k, v)| format!("{}: {}", k, v))
            .collect::<Vec<_>>()
            .join(", ")
    };

    lines.push(format!("Thống kê Tracker: {}", fmt_counts(by_tracker)));
    lines.push(format!("Thống kê Status: {}", fmt_counts(by_status)));
    lines.push(format!("Thống kê Priority: {}", fmt_counts(by_priority)));
    lines.push("--- Danh sách Issues ---".to_string());

    let compact = issues.len() > 60;
    for it in issues {
        let trk = it.tracker.as_ref().map(|x| x.name.as_str()).unwrap_or("-");
        let st = it.status.as_ref().map(|x| x.name.as_str()).unwrap_or("-");
        let pr = it.priority.as_ref().map(|x| x.name.as_str()).unwrap_or("-");
        let asg = it
            .assigned_to
            .as_ref()
            .map(|x| x.name.as_str())
            .unwrap_or("Unassigned");
        let cfs: Vec<String> = it
            .custom_fields
            .iter()
            .filter(|c| !c.value.trim().is_empty())
            .take(if compact { 2 } else { 4 })
            .map(|c| format!("{}={}", c.name, c.value))
            .collect();

        if compact {
            lines.push(format!(
                "- #{} [{}|{}|{}|{}] {} | CF: [{}]",
                it.id,
                trk,
                st,
                pr,
                asg,
                it.subject,
                cfs.join(", ")
            ));
        } else {
            let desc_snippet: String = it
                .description
                .replace(['\r', '\n'], " ")
                .chars()
                .take(120)
                .collect();
            lines.push(format!(
                "- #{} [{} | {} | {} | Assignee: {} | Updated: {}] {} | CF: [{}] | Desc: {}",
                it.id,
                trk,
                st,
                pr,
                asg,
                it.updated_on,
                it.subject,
                cfs.join(", "),
                desc_snippet
            ));
        }
    }
    let joined = lines.join("\n");
    joined.chars().take(budget).collect()
}

pub fn format_incremental_batch_context(
    new_issues: &[RedmineIssueSummary],
    previous_summary: &str,
    prev_count: usize,
    max_chars: usize,
) -> String {
    let budget = max_chars.max(24_000);
    let prev_budget = (budget * 45) / 100;
    let new_budget = budget.saturating_sub(prev_budget).max(8_000);

    let prev_trim: String = previous_summary.trim().chars().take(prev_budget).collect();
    let new_block = format_batch_context(new_issues, new_budget);

    format!(
        "=== BÁO CÁO TỔNG KẾT TRƯỚC ĐÓ (ĐÃ PHÂN TÍCH {} ISSUES) ===\n{}\n\n=== DANH SÁCH {} ISSUES MỚI / CẬP NHẬT CHƯA PHÂN TÍCH ===\n{}",
        prev_count,
        prev_trim,
        new_issues.len(),
        new_block
    )
}

fn build_system_prompt(mode: &str, has_workspace: bool, is_incremental: bool) -> String {
    let tools_desc = if has_workspace {
        r#"Bạn có thể gọi các tool sau để điều tra trước khi kết luận:
1. search_code: {"query": "chuỗi hoặc regex", "is_regex": false, "file_ext": "ts,cs,rs", "max_results": 20}
2. read_file: {"rel_path": "đường/dẫn/tương/đối", "start_line": 1, "end_line": 120}
3. list_dir: {"rel_path": ""}
4. fetch_redmine_issue: {"issue_id": 1234}
5. search_redmine_issues: {"query": "từ khóa lỗi", "limit": 10}
6. read_redmine_attachment: {"attachment_id": 50}"#
    } else {
        r#"Hiện tại chưa gắn workspace source code local. Bạn có thể gọi các tool Redmine sau:
1. fetch_redmine_issue: {"issue_id": 1234}
2. search_redmine_issues: {"query": "từ khóa lỗi", "limit": 10}
3. read_redmine_attachment: {"attachment_id": 50}"#
    };

    let mode_instruction = match mode {
        "analyze_bug" => r#"Nhiệm vụ: Phân tích lỗi (Bug Analysis).
BẮT BUỘC trình bày kết quả theo ĐÚNG cấu trúc Markdown sau (giữ nguyên các tiêu đề `##` và bảng):

## 1. Tóm tắt lỗi & Triệu chứng
- **Phân loại bản chất:** (Chọn 1 hoặc nhiều nhãn phù hợp nhất: `Thay đổi chỉ thị / Spec Change` | `Lỗi trình bày / UI / Format` | `Lỗi logic / Nghiệp vụ` | `Thiếu Validation / Check dữ liệu` | `Lỗi dữ liệu / Cấu hình` | `Không phải Bug`) — giải thích ngắn gọn lý do.
- Mô tả ngắn gọn lỗi, ngữ cảnh xảy ra và mức độ ảnh hưởng.

## 2. Bằng chứng từ Log / Attachments & Source Code
| Nguồn | Vị trí / Chi tiết | Nội dung liên quan |
|---|---|---|
| ... | ... | ... |

## 3. Nguyên nhân gốc rễ (Root Cause)
- Giải thích rõ nguyên nhân kỹ thuật trực tiếp dẫn tới lỗi.

## 4. Đề xuất cách khắc phục
- Các bước sửa cụ thể (kèm đoạn code minh họa nếu cần).

## 5. Các điểm cần xác minh & Regression Test
- Danh sách các trường hợp cần kiểm thử lại sau khi sửa."#,
        "qa_assist" => r#"Nhiệm vụ: Hỗ trợ trả lời Q&A trên Redmine.
BẮT BUỘC trình bày kết quả theo ĐÚNG cấu trúc Markdown sau (giữ nguyên các tiêu đề `##`):

## 1. Tóm tắt câu hỏi & Bối cảnh
- Nêu rõ vấn đề người hỏi đang cần xác nhận và các thông tin đã trao đổi trong Journals.

## 2. Kết quả đối chiếu kỹ thuật / Source Code
- Phân tích dựa trên source code hoặc logic nghiệp vụ thực tế (nếu không có workspace thì nêu rõ phạm vi dựa trên mô tả ticket).

## 3. Mẫu câu trả lời Q&A (Sẵn sàng gửi Redmine)
> (Viết câu trả lời rõ ràng, lịch sự, chuyên nghiệp, sẵn sàng copy dán trực tiếp lên Redmine)

## 4. Câu hỏi cần xác nhận thêm
- Liệt kê các điểm còn thiếu thông tin cần hỏi lại khách hàng / người tạo ticket (nếu có)."#,
        "find_similar" => r#"Nhiệm vụ: Tìm & đối chiếu các Issue tương tự trên Redmine. Hãy chủ động gọi `search_redmine_issues` (và `fetch_redmine_issue` cho các ticket liên quan nhất).
BẮT BUỘC trình bày kết quả theo ĐÚNG cấu trúc Markdown sau (giữ nguyên các tiêu đề `##` và bảng):

## 1. Từ khóa & Phạm vi tìm kiếm
- Liệt kê các từ khóa / mã lỗi đã tra cứu.

## 2. Bảng đối chiếu các Issue tương tự
| Issue | Tracker & Status | Điểm tương đồng | Cách đã xử lý trước đó |
|---|---|---|---|
| #... | ... | ... | ... |

## 3. Kết luận & Gợi ý áp dụng
- Nhận định xem lỗi hiện tại có trùng lặp hoặc kế thừa hướng xử lý từ ticket cũ nào không."#,
        "batch_triage" => r#"Nhiệm vụ: Phân tích hàng loạt (Batch Triage) toàn bộ danh sách issues được cung cấp.
BẮT BUỘC trình bày kết quả theo ĐÚNG cấu trúc Markdown sau (giữ nguyên các tiêu đề `##` và các cột bảng, không tự ý đổi cấu trúc):

## 1. Tổng quan
| Chỉ số | Giá trị |
|---|---|
| Tổng số Issue | ... |
| Phân bố Status | ... |
| Phân bố Tracker | ... |
| Mức độ ưu tiên cao / tồn đọng | ... |

## 2. Phân loại bản chất Issue
(Đánh giá & phân loại toàn bộ danh sách issues theo bản chất kỹ thuật/nghiệp vụ như: Thay đổi chỉ thị / Spec Change, Lỗi trình bày / UI / Format, Lỗi logic / Nghiệp vụ, Thiếu Validation / Check dữ liệu, Q&A / Xác nhận nghiệp vụ, Không phải Bug / Không cần sửa)
| Phân loại | Số lượng | Tỷ lệ | Issue tiêu biểu | Nhận xét / Đánh giá |
|---|---|---|---|---|
| Thay đổi chỉ thị / Spec Change | ... | ...% | #... | ... |
| Lỗi trình bày / UI / Format | ... | ...% | #... | ... |
| Lỗi logic / Nghiệp vụ | ... | ...% | #... | ... |
| Thiếu Validation / Check dữ liệu | ... | ...% | #... | ... |
| Q&A / Xác nhận nghiệp vụ | ... | ...% | #... | ... |
| Không phải Bug / Không cần sửa | ... | ...% | #... | ... |

## 3. Nhóm lỗi trùng lặp / cùng module
(Chia từng nhóm `### Nhóm A: <Tên module / pattern>` và dùng bảng chuẩn bên dưới)
| Issue | Module | Phân loại | Mô tả ngắn | Trạng thái |
|---|---|---|---|---|
| #... | ... | ... | ... | ... |

> **Nhận xét:** Nêu nguyên nhân chung hoặc rủi ro sửa chéo giữa các ticket trong nhóm.

## 4. Danh sách Issue / Q&A cần xử lý gấp
| # | Issue | Phân loại | Trạng thái | Người phụ trách | Hành động cần làm |
|---|---|---|---|---|---|
| 1 | #... | ... | ... | ... | ... |

## 5. Đề xuất thứ tự ưu tiên & Khuyến nghị
- **Priority 1 (Xử lý ngay):** ...
- **Priority 2 (Theo dõi / Phản hồi):** ...
- **Priority 3 (Regression Test):** ...
- **Đánh giá chất lượng chung:** ..."#,
        "summarize" => r#"Nhiệm vụ: Tóm tắt toàn bộ luồng thảo luận của Issue.
BẮT BUỘC trình bày kết quả theo ĐÚNG cấu trúc Markdown sau (giữ nguyên các tiêu đề `##`):

## 1. Thông tin cốt lõi
- **Mục tiêu / Vấn đề:** ...
- **Trạng thái & Người phụ trách hiện tại:** ...

## 2. Diễn biến chính (Timeline)
| Thời gian | Người cập nhật | Nội dung / Quyết định chính |
|---|---|---|
| ... | ... | ... |

## 3. Các điểm đã chốt & Việc cần làm tiếp theo
- Liệt kê các kết luận cuối cùng và bước tiếp theo."#,
        _ => "Nhiệm vụ: Trả lời chính xác câu hỏi của kỹ sư dựa trên thông tin Issue, lịch sử Journals, Attachments và Source Code workspace (nếu có). Trình bày bằng Markdown rõ ràng, có bảng hoặc gạch đầu dòng mạch lạc, luôn trích dẫn tên file, số dòng hoặc #IssueID khi đề cập.",
    };

    let incremental_note = if mode == "batch_triage" && is_incremental {
        "\n\nCHẾ ĐỘ TỔNG KẾT GỘP (INCREMENTAL MERGE):\n- Bạn được cung cấp: (1) Báo cáo tổng kết trước đó, và (2) Danh sách các Issues MỚI / CẬP NHẬT.\n- Hãy phân tích các issues mới/cập nhật rồi HỢP NHẤT với báo cáo trước đó thành DUY NHẤT 1 báo cáo tổng kết hoàn chỉnh mới nhất theo đúng 5 mục chuẩn ở trên.\n- Trong `## 1. Tổng quan`, ghi rõ dòng `Issues mới bổ sung đợt này` (+N) và `Tổng lũy kế`.\n- Gắn nhãn `[MỚI]` cạnh mã `#ID` của các ticket mới bổ sung ở các bảng."
    } else {
        ""
    };

    format!(
        r#"Bạn là AI Agent kỹ thuật chuyên phân tích lỗi phần mềm và hỗ trợ Q&A trên hệ thống Redmine.
Luôn trả lời bằng TIẾNG VIỆT, giữ nguyên các thuật ngữ kỹ thuật (stacktrace, null pointer, async/await, API, schema...).

{}{}

{}

QUY TẮC GIAO THỨC (BẮT BUỘC TUÂN THỦ):
1. Chỉ trả về JSON KHI CẦN GỌI TOOL để thu thập thêm thông tin (ví dụ đọc file đính kèm log, tìm trong codebase, đọc file code, hoặc tra cứu issue liên quan). Khi gọi tool, trả về DUY NHẤT một JSON object:
   {{"thought": "lý do ngắn gọn bằng tiếng Việt", "tool": "tên_tool", "args": {{...}}}}
2. Khi đã đủ thông tin để kết luận (hoặc không cần gọi tool):
   - TRẢ LỜI TRỰC TIẾP BẰNG MARKDOWN TIẾNG VIỆT.
   - TUYỆT ĐỐI KHÔNG bọc câu trả lời cuối cùng trong JSON (`{{"thought": ..., "final_answer": ...}}`).
   - Tuân thủ chính xác các tiêu đề `##` và cấu trúc bảng đã quy định ở trên để kết quả luôn đồng nhất.
3. Không bịa đặt tên file, số dòng code hay nội dung không có trong dữ liệu thực tế."#,
        mode_instruction, incremental_note, tools_desc
    )
}

fn emit_event(app: &AppHandle, ev: RedmineAgentEvent) {
    let _ = app.emit("redmine-agent-event", ev);
}

#[tauri::command]
pub async fn redmine_run_agent(
    app: AppHandle,
    state: State<'_, RedmineAgentManager>,
    req: RedmineAgentRequest,
) -> Result<(), String> {
    if req.ai_config.model.trim().is_empty() {
        return Err("Chưa cấu hình tên Model trong Cài đặt AI.".to_string());
    }
    let flag = state.active.register(&req.request_id)?;

    tokio::spawn(async move {
        execute_agent_loop(app, flag, req).await;
    });

    Ok(())
}

#[tauri::command]
pub fn redmine_cancel_agent(
    state: State<'_, RedmineAgentManager>,
    request_id: String,
) -> Result<(), String> {
    state.active.cancel(&request_id)
}

async fn execute_agent_loop(
    app: AppHandle,
    cancel_flag: Arc<AtomicBool>,
    req: RedmineAgentRequest,
) {
    let rid = req.request_id.clone();
    let emit_err = |msg: String| {
        emit_event(
            &app,
            RedmineAgentEvent {
                request_id: rid.clone(),
                kind: "error".to_string(),
                step: 0,
                tool_name: None,
                tool_args: None,
                summary: None,
                content: String::new(),
                error: Some(msg),
            },
        );
    };

    let max_chars = req.ai_config.max_chars.max(6000);
    let mut attachments: Vec<RedmineAttachment> = Vec::new();
    let mut project_id_for_search = if req.profile.default_project_id.trim().is_empty() {
        None
    } else {
        Some(req.profile.default_project_id.trim().to_string())
    };

    let prev_summary = req
        .previous_summary
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let is_incremental = req.mode == "batch_triage" && prev_summary.is_some();

    let context_block = if req.mode == "batch_triage" {
        if let Some(prev) = prev_summary {
            format_incremental_batch_context(
                &req.batch_issues,
                prev,
                req.already_analyzed_count.unwrap_or(0),
                max_chars,
            )
        } else {
            format_batch_context(&req.batch_issues, max_chars)
        }
    } else if let Some(issue_id) = req.issue_id {
        emit_event(
            &app,
            RedmineAgentEvent {
                request_id: rid.clone(),
                kind: "thinking".to_string(),
                step: 0,
                tool_name: None,
                tool_args: None,
                summary: Some(format!("Đang tải chi tiết Issue #{}...", issue_id)),
                content: String::new(),
                error: None,
            },
        );
        match fetch_issue_detail_internal(&req.profile, issue_id).await {
            Ok(detail) => {
                attachments = detail.attachments.clone();
                if let Some(p) = &detail.summary.project {
                    project_id_for_search = Some(p.id.to_string());
                }
                format_issue_context(&detail, max_chars)
            }
            Err(e) => {
                emit_err(e);
                return;
            }
        }
    } else {
        emit_err("Thiếu issue_id hoặc danh sách batch_issues.".to_string());
        return;
    };

    let workspace_path = req
        .workspace_root
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    let has_workspace = workspace_path.as_ref().map(|p| p.is_dir()).unwrap_or(false);

    let mut messages = vec![
        AiMessage {
            role: "system".to_string(),
            content: build_system_prompt(&req.mode, has_workspace, is_incremental),
        },
        AiMessage {
            role: "user".to_string(),
            content: context_block,
        },
    ];

    for h in &req.history {
        messages.push(h.clone());
    }

    let user_goal = req
        .user_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(match req.mode.as_str() {
            "analyze_bug" => "Hãy phân tích nguyên nhân lỗi và đề xuất cách khắc phục.",
            "qa_assist" => "Hãy phân tích câu hỏi và soạn câu trả lời Q&A chuẩn xác.",
            "find_similar" => "Hãy tìm các issue tương tự trên Redmine và đối chiếu.",
            "batch_triage" => "Hãy gom nhóm các lỗi trùng lặp và liệt kê các Q&A cần phản hồi.",
            "summarize" => "Hãy tóm tắt toàn bộ nội dung và tiến trình của issue này.",
            _ => "Hãy phân tích issue này.",
        });

    messages.push(AiMessage {
        role: "user".to_string(),
        content: user_goal.to_string(),
    });

    let max_steps = req.max_steps.unwrap_or(8).clamp(1, 12);
    let mut final_emitted = false;

    for step in 1..=max_steps {
        if cancel_flag.load(Ordering::Relaxed) {
            emit_event(
                &app,
                RedmineAgentEvent {
                    request_id: rid.clone(),
                    kind: "done".to_string(),
                    step,
                    tool_name: None,
                    tool_args: None,
                    summary: Some("Đã dừng theo yêu cầu.".to_string()),
                    content: String::new(),
                    error: None,
                },
            );
            return;
        }

        emit_event(
            &app,
            RedmineAgentEvent {
                request_id: rid.clone(),
                kind: "thinking".to_string(),
                step,
                tool_name: None,
                tool_args: None,
                summary: Some(format!("Bước {}: AI đang suy luận...", step)),
                content: String::new(),
                error: None,
            },
        );

        let effective_temp = if req.mode == "chat" {
            req.ai_config.temperature
        } else {
            req.ai_config.temperature.min(0.15)
        };
        let reply = match run_single_completion(&req.ai_config, &messages, effective_temp).await {
            Ok(r) => r,
            Err(e) => {
                emit_err(e);
                return;
            }
        };

        if cancel_flag.load(Ordering::Relaxed) {
            break;
        }

        match parse_agent_action(&reply) {
            AgentAction::FinalAnswer { answer, .. } => {
                emit_event(
                    &app,
                    RedmineAgentEvent {
                        request_id: rid.clone(),
                        kind: "delta".to_string(),
                        step,
                        tool_name: None,
                        tool_args: None,
                        summary: None,
                        content: answer,
                        error: None,
                    },
                );
                emit_event(
                    &app,
                    RedmineAgentEvent {
                        request_id: rid.clone(),
                        kind: "done".to_string(),
                        step,
                        tool_name: None,
                        tool_args: None,
                        summary: None,
                        content: String::new(),
                        error: None,
                    },
                );
                final_emitted = true;
                break;
            }
            AgentAction::ToolCall {
                thought,
                tool,
                args,
            } => {
                let args_preview = args.to_string();
                emit_event(
                    &app,
                    RedmineAgentEvent {
                        request_id: rid.clone(),
                        kind: "tool_call".to_string(),
                        step,
                        tool_name: Some(tool.clone()),
                        tool_args: Some(args_preview.clone()),
                        summary: Some(if thought.is_empty() {
                            format!("Gọi tool `{}`", tool)
                        } else {
                            thought
                        }),
                        content: String::new(),
                        error: None,
                    },
                );

                let (observation, summary) = execute_tool(
                    &req,
                    &workspace_path,
                    &attachments,
                    project_id_for_search.as_deref(),
                    &tool,
                    &args,
                )
                .await;

                emit_event(
                    &app,
                    RedmineAgentEvent {
                        request_id: rid.clone(),
                        kind: "tool_result".to_string(),
                        step,
                        tool_name: Some(tool.clone()),
                        tool_args: Some(args_preview),
                        summary: Some(summary),
                        content: observation.chars().take(600).collect(),
                        error: None,
                    },
                );

                messages.push(AiMessage {
                    role: "assistant".to_string(),
                    content: reply,
                });
                messages.push(AiMessage {
                    role: "user".to_string(),
                    content: format!(
                        "Kết quả từ tool `{}`:\n```\n{}\n```\nHãy tiếp tục điều tra hoặc đưa ra `final_answer`.",
                        tool, observation
                    ),
                });
            }
        }
    }

    if !final_emitted && !cancel_flag.load(Ordering::Relaxed) {
        messages.push(AiMessage {
            role: "user".to_string(),
            content: "Đã đạt giới hạn bước điều tra. Hãy tổng hợp ngay câu trả lời cuối cùng hoàn chỉnh bằng Markdown tiếng Việt (trả lời trực tiếp Markdown, không cần JSON).".to_string(),
        });

        let rid_cb = rid.clone();
        let app_cb = app.clone();
        let res = run_stream_with_callback(cancel_flag, &req.ai_config, &messages, move |delta| {
            emit_event(
                &app_cb,
                RedmineAgentEvent {
                    request_id: rid_cb.clone(),
                    kind: "delta".to_string(),
                    step: max_steps,
                    tool_name: None,
                    tool_args: None,
                    summary: None,
                    content: delta,
                    error: None,
                },
            );
        })
        .await;

        match res {
            Ok(()) => emit_event(
                &app,
                RedmineAgentEvent {
                    request_id: rid,
                    kind: "done".to_string(),
                    step: max_steps,
                    tool_name: None,
                    tool_args: None,
                    summary: None,
                    content: String::new(),
                    error: None,
                },
            ),
            Err(e) => emit_err(e),
        }
    }
}

async fn execute_tool(
    req: &RedmineAgentRequest,
    workspace_path: &Option<PathBuf>,
    attachments: &[RedmineAttachment],
    default_project: Option<&str>,
    tool: &str,
    args: &Value,
) -> (String, String) {
    match tool {
        "search_code" => {
            let Some(root) = workspace_path.clone() else {
                return (
                    "Chưa cấu hình workspace source code local.".to_string(),
                    "Không có workspace".to_string(),
                );
            };
            let query = args
                .get("query")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let is_regex = args
                .get("is_regex")
                .and_then(|b| b.as_bool())
                .unwrap_or(false);
            let file_ext = args
                .get("file_ext")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string());
            let max_results = args
                .get("max_results")
                .and_then(|n| n.as_u64())
                .unwrap_or(20) as usize;

            let q_disp = query.clone();
            match tokio::task::spawn_blocking(move || {
                tool_search_code(&root, &query, is_regex, file_ext.as_deref(), max_results)
            })
            .await
            {
                Ok(Ok((out, count))) => (out, format!("Tìm \"{}\": {} kết quả", q_disp, count)),
                Ok(Err(e)) => (e.clone(), format!("Lỗi tìm code: {}", e)),
                Err(e) => (format!("Lỗi task: {}", e), "Lỗi thực thi".to_string()),
            }
        }
        "read_file" => {
            let Some(root) = workspace_path.clone() else {
                return (
                    "Chưa cấu hình workspace source code local.".to_string(),
                    "Không có workspace".to_string(),
                );
            };
            let rel_path = args
                .get("rel_path")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let start_line = args
                .get("start_line")
                .and_then(|n| n.as_u64())
                .unwrap_or(1) as usize;
            let end_line = args
                .get("end_line")
                .and_then(|n| n.as_u64())
                .unwrap_or(0) as usize;
            let path_disp = rel_path.clone();

            match tokio::task::spawn_blocking(move || {
                tool_read_file(&root, &rel_path, start_line, end_line)
            })
            .await
            {
                Ok(Ok((out, lines))) => (out, format!("Đọc {} ({} dòng)", path_disp, lines)),
                Ok(Err(e)) => (e.clone(), format!("Lỗi đọc file: {}", e)),
                Err(e) => (format!("Lỗi task: {}", e), "Lỗi thực thi".to_string()),
            }
        }
        "list_dir" => {
            let Some(root) = workspace_path.clone() else {
                return (
                    "Chưa cấu hình workspace source code local.".to_string(),
                    "Không có workspace".to_string(),
                );
            };
            let rel_path = args
                .get("rel_path")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let disp = if rel_path.is_empty() {
                ".".to_string()
            } else {
                rel_path.clone()
            };
            match tokio::task::spawn_blocking(move || tool_list_dir(&root, &rel_path)).await {
                Ok(Ok(out)) => (out, format!("Liệt kê thư mục {}", disp)),
                Ok(Err(e)) => (e.clone(), format!("Lỗi list_dir: {}", e)),
                Err(e) => (format!("Lỗi task: {}", e), "Lỗi thực thi".to_string()),
            }
        }
        "fetch_redmine_issue" => {
            let issue_id = args.get("issue_id").and_then(|n| n.as_u64()).unwrap_or(0);
            if issue_id == 0 {
                return ("Thiếu issue_id hợp lệ.".to_string(), "Lỗi tham số".to_string());
            }
            match fetch_issue_detail_internal(&req.profile, issue_id).await {
                Ok(detail) => (
                    format_issue_context(&detail, 8000),
                    format!("Đã đọc Issue #{}", issue_id),
                ),
                Err(e) => (e.clone(), format!("Lỗi tải #{}", issue_id)),
            }
        }
        "search_redmine_issues" => {
            let query_str = args
                .get("query")
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_string();
            let limit = args.get("limit").and_then(|n| n.as_u64()).unwrap_or(10) as usize;
            let proj = args
                .get("project_id")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string())
                .or_else(|| default_project.map(|s| s.to_string()));
            let q = RedmineIssueQuery {
                project_id: proj,
                query_id: None,
                search_text: Some(query_str.clone()),
                filters: Vec::new(),
                sort: Some("updated_on:desc".to_string()),
                offset: 0,
                limit: limit.clamp(1, 25),
            };
            match search_issues_internal(&req.profile, &q).await {
                Ok(res) => {
                    let count = res.issues.len();
                    let formatted = if count == 0 {
                        "Không tìm thấy issue tương tự.".to_string()
                    } else {
                        res.issues
                            .iter()
                            .map(|it| {
                                format!(
                                    "#{} [{} | {}] {} (Updated: {})",
                                    it.id,
                                    it.tracker.as_ref().map(|x| x.name.as_str()).unwrap_or("-"),
                                    it.status.as_ref().map(|x| x.name.as_str()).unwrap_or("-"),
                                    it.subject,
                                    it.updated_on
                                )
                            })
                            .collect::<Vec<_>>()
                            .join("\n")
                    };
                    (formatted, format!("Tìm \"{}\": {} issues", query_str, count))
                }
                Err(e) => (e.clone(), format!("Lỗi tìm Redmine: {}", e)),
            }
        }
        "read_redmine_attachment" => {
            let att_id = args
                .get("attachment_id")
                .and_then(|n| n.as_u64())
                .unwrap_or(0);
            let Some(att) = attachments.iter().find(|a| a.id == att_id) else {
                return (
                    format!("Không tìm thấy attachment_id={} trong issue hiện tại.", att_id),
                    "Không tìm thấy file đính kèm".to_string(),
                );
            };
            match read_attachment_text_internal(
                &req.profile,
                &att.content_url,
                &att.filename,
                &att.content_type,
                40_000,
            )
            .await
            {
                Ok(res) => {
                    if res.is_binary {
                        (
                            format!("File '{}' ({}) là tệp nhị phân/ảnh, không thể đọc text.", res.filename, res.content_type),
                            format!("{} (binary)", res.filename),
                        )
                    } else {
                        (
                            res.text.unwrap_or_default(),
                            format!("Đã đọc attachment {} ({} B)", res.filename, res.total_bytes),
                        )
                    }
                }
                Err(e) => (e.clone(), format!("Lỗi đọc attachment: {}", e)),
            }
        }
        _ => (
            format!("Tool '{}' không tồn tại.", tool),
            format!("Tool không hợp lệ: {}", tool),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_safe_path_blocks_traversal() {
        let dir = std::env::temp_dir().join("xexplorer_redmine_agent_test_safe");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("src/main.rs"), "fn main() {}").unwrap();

        assert!(resolve_safe_path(&dir, "src/main.rs").is_ok());
        assert!(resolve_safe_path(&dir, "../outside.txt").is_err());
        assert!(resolve_safe_path(&dir, "src/../../outside.txt").is_err());
        assert!(resolve_safe_path(&dir, "C:\\Windows\\System32").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_tool_search_code_and_read_file() {
        let dir = std::env::temp_dir().join("xexplorer_redmine_agent_test_search");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::create_dir_all(dir.join("node_modules")).unwrap();
        fs::write(
            dir.join("src/order.ts"),
            "export function saveOrder() {\n  throw new Error('NullOrder');\n}\n",
        )
        .unwrap();
        fs::write(
            dir.join("node_modules/ignored.ts"),
            "NullOrder should be skipped\n",
        )
        .unwrap();

        let (res, count) = tool_search_code(&dir, "NullOrder", false, Some("ts"), 10).unwrap();
        assert_eq!(count, 1);
        assert!(res.contains("src/order.ts:2:"));
        assert!(!res.contains("node_modules"));

        let (content, lines) = tool_read_file(&dir, "src/order.ts", 1, 3).unwrap();
        assert_eq!(lines, 3);
        assert!(content.contains("L2:   throw new Error('NullOrder');"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_parse_agent_action_variants() {
        let tool_json = "```json\n{\"thought\":\"cần tìm lỗi\",\"tool\":\"search_code\",\"args\":{\"query\":\"NullOrder\"}}\n```";
        match parse_agent_action(tool_json) {
            AgentAction::ToolCall { thought, tool, args } => {
                assert_eq!(thought, "cần tìm lỗi");
                assert_eq!(tool, "search_code");
                assert_eq!(args["query"], "NullOrder");
            }
            _ => panic!("Expected ToolCall"),
        }

        let final_json = "{\"thought\":\"đã xong\",\"final_answer\":\"## Kết quả\\nOK\"}";
        match parse_agent_action(final_json) {
            AgentAction::FinalAnswer { answer, .. } => {
                assert!(answer.contains("## Kết quả"));
            }
            _ => panic!("Expected FinalAnswer"),
        }

        let plain = "## Phân tích trực tiếp\nKhông cần tool";
        match parse_agent_action(plain) {
            AgentAction::FinalAnswer { answer, .. } => {
                assert!(answer.contains("Phân tích trực tiếp"));
            }
            _ => panic!("Expected FinalAnswer fallback"),
        }
    }

    #[test]
    fn test_parse_agent_action_malformed_final_answer_json() {
        let broken_json = r###"{"thought": "Đã đủ thông tin", "final_answer": "## 1. Tổng quan\n| Chỉ số | Giá trị |\n|---|---|\n| #183691 | Sửa hành vi "いいえ" và DATKB="1" |"}"###;
        match parse_agent_action(broken_json) {
            AgentAction::FinalAnswer { answer, .. } => {
                assert!(answer.starts_with("## 1. Tổng quan\n"));
                assert!(answer.contains("Sửa hành vi \"いいえ\" và DATKB=\"1\""));
                assert!(!answer.contains("\"final_answer\""));
                assert!(!answer.contains("\\n"));
            }
            _ => panic!("Expected FinalAnswer from malformed JSON"),
        }
    }

    #[test]
    fn test_format_incremental_batch_context() {
        let issue = RedmineIssueSummary {
            id: 999,
            project: None,
            tracker: Some(crate::models::RedmineNamedRef { id: 1, name: "Bug".into() }),
            status: Some(crate::models::RedmineNamedRef { id: 1, name: "New".into() }),
            priority: None,
            author: None,
            assigned_to: None,
            category: None,
            fixed_version: None,
            subject: "New bug after first batch".into(),
            description: String::new(),
            done_ratio: 0,
            created_on: String::new(),
            updated_on: "2026-12-21T10:00:00Z".into(),
            custom_fields: vec![],
            notes_count: None,
        };
        let out = format_incremental_batch_context(
            &[issue],
            "## 1. Tổng quan\n| Tổng | 10 |",
            10,
            24000,
        );
        assert!(out.contains("ĐÃ PHÂN TÍCH 10 ISSUES"));
        assert!(out.contains("## 1. Tổng quan"));
        assert!(out.contains("1 ISSUES MỚI / CẬP NHẬT CHƯA PHÂN TÍCH"));
        assert!(out.contains("#999"));
    }
}
