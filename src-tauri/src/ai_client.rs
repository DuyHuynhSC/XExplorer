use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::models::{AiConfig, AiFilterSuggestion, AiMessage, AiStreamChunk};

pub struct AiManager {
    active_streams: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl AiManager {
    pub fn new() -> Self {
        Self {
            active_streams: Mutex::new(HashMap::new()),
        }
    }
}

pub fn build_http_client(config: &AiConfig) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180));

    match config.proxy_mode.as_str() {
        "direct" => {
            builder = builder.no_proxy();
        }
        "custom" => {
            let p_url = config.proxy_url.trim();
            if !p_url.is_empty() {
                let proxy = reqwest::Proxy::all(p_url)
                    .map_err(|e| format!("Proxy URL không hợp lệ: {}", e))?;
                builder = builder.proxy(proxy);
            }
        }
        _ => {}
    }

    if config.ignore_tls_errors {
        builder = builder.danger_accept_invalid_certs(true);
    }

    builder
        .build()
        .map_err(|e| format!("Không thể khởi tạo HTTP client: {}", e))
}

fn endpoint_url(base_url: &str, suffix: &str) -> String {
    let base = base_url.trim().trim_end_matches('/');
    format!("{}{}", base, suffix)
}

fn with_openai_auth(req: reqwest::RequestBuilder, api_key: &str) -> reqwest::RequestBuilder {
    let k = api_key.trim();
    if k.is_empty() {
        req
    } else {
        req.bearer_auth(k)
    }
}

pub fn extract_json_block(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(start) = trimmed.find("```") {
        let after_fence = &trimmed[start + 3..];
        let body = if let Some(nl) = after_fence.find('\n') {
            &after_fence[nl + 1..]
        } else {
            after_fence
        };
        if let Some(end) = body.find("```") {
            return body[..end].trim().to_string();
        }
    }
    if let (Some(l), Some(r)) = (trimmed.find('{'), trimmed.rfind('}')) {
        if r >= l {
            return trimmed[l..=r].to_string();
        }
    }
    trimmed.to_string()
}

pub fn parse_sse_delta(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if !trimmed.starts_with("data:") {
        return None;
    }
    let payload = trimmed.trim_start_matches("data:").trim();
    if payload.is_empty() || payload == "[DONE]" {
        return None;
    }
    let v: Value = serde_json::from_str(payload).ok()?;
    let delta = v
        .get("choices")?
        .get(0)?
        .get("delta")?
        .get("content")?
        .as_str()?;
    Some(delta.to_string())
}

pub fn parse_gemini_sse_delta(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if !trimmed.starts_with("data:") {
        return None;
    }
    let payload = trimmed.trim_start_matches("data:").trim();
    if payload.is_empty() || payload == "[DONE]" {
        return None;
    }
    let v: Value = serde_json::from_str(payload).ok()?;
    let parts = v
        .get("candidates")?
        .get(0)?
        .get("content")?
        .get("parts")?
        .as_array()?;
    let mut out = String::new();
    for p in parts {
        if let Some(t) = p.get("text").and_then(|s| s.as_str()) {
            out.push_str(t);
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

pub fn parse_claude_sse_delta(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if !trimmed.starts_with("data:") {
        return None;
    }
    let payload = trimmed.trim_start_matches("data:").trim();
    if payload.is_empty() {
        return None;
    }
    let v: Value = serde_json::from_str(payload).ok()?;
    if v.get("type").and_then(|t| t.as_str()) != Some("content_block_delta") {
        return None;
    }
    let delta = v.get("delta")?;
    if delta.get("type").and_then(|t| t.as_str()) != Some("text_delta") {
        return None;
    }
    delta.get("text").and_then(|s| s.as_str()).map(|s| s.to_string())
}

pub fn build_gemini_body(messages: &[AiMessage], temperature: f32) -> Value {
    let mut system_parts = Vec::new();
    let mut contents = Vec::new();

    for m in messages {
        if m.role == "system" {
            system_parts.push(m.content.clone());
        } else {
            let role = if m.role == "assistant" { "model" } else { "user" };
            contents.push(json!({
                "role": role,
                "parts": [{ "text": m.content }]
            }));
        }
    }

    let mut body = json!({
        "contents": contents,
        "generationConfig": { "temperature": temperature }
    });
    if !system_parts.is_empty() {
        body["systemInstruction"] = json!({
            "parts": [{ "text": system_parts.join("\n\n") }]
        });
    }
    body
}

pub fn build_claude_body(
    messages: &[AiMessage],
    model: &str,
    temperature: f32,
    stream: bool,
) -> Value {
    let mut system_parts = Vec::new();
    let mut conv = Vec::new();

    for m in messages {
        if m.role == "system" {
            system_parts.push(m.content.clone());
        } else {
            let role = if m.role == "assistant" { "assistant" } else { "user" };
            conv.push(json!({
                "role": role,
                "content": m.content
            }));
        }
    }

    let mut body = json!({
        "model": model,
        "max_tokens": 4096,
        "temperature": temperature,
        "stream": stream,
        "messages": conv
    });
    if !system_parts.is_empty() {
        body["system"] = Value::String(system_parts.join("\n\n"));
    }
    body
}

fn register_cancel_flag(state: &AiManager, request_id: &str) -> Result<Arc<AtomicBool>, String> {
    let flag = Arc::new(AtomicBool::new(false));
    let mut map = state.active_streams.lock().map_err(|e| e.to_string())?;
    if let Some(prev) = map.insert(request_id.to_string(), flag.clone()) {
        prev.store(true, Ordering::Relaxed);
    }
    Ok(flag)
}

async fn run_stream_completion(
    app: AppHandle,
    cancel_flag: Arc<AtomicBool>,
    request_id: String,
    config: AiConfig,
    messages: Vec<AiMessage>,
) {
    let emit_err = |msg: String| {
        let _ = app.emit(
            "ai-stream-chunk",
            AiStreamChunk {
                request_id: request_id.clone(),
                delta: String::new(),
                done: true,
                error: Some(msg),
            },
        );
    };

    let client = match build_http_client(&config) {
        Ok(c) => c,
        Err(e) => {
            emit_err(e);
            return;
        }
    };

    let req = match config.provider.as_str() {
        "gemini" => {
            let model_path = config.model.trim().trim_start_matches("models/");
            let url = endpoint_url(
                &config.base_url,
                &format!("/models/{}:streamGenerateContent?alt=sse", model_path),
            );
            let body = build_gemini_body(&messages, config.temperature);
            client
                .post(&url)
                .header("x-goog-api-key", config.api_key.trim())
                .json(&body)
        }
        "claude" => {
            let url = endpoint_url(&config.base_url, "/messages");
            let body = build_claude_body(&messages, config.model.trim(), config.temperature, true);
            client
                .post(&url)
                .header("x-api-key", config.api_key.trim())
                .header("anthropic-version", "2023-06-01")
                .json(&body)
        }
        _ => {
            let url = endpoint_url(&config.base_url, "/chat/completions");
            let body = json!({
                "model": config.model,
                "messages": messages,
                "temperature": config.temperature,
                "stream": true
            });
            with_openai_auth(client.post(&url).json(&body), &config.api_key)
        }
    };

    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            emit_err(format!("Lỗi kết nối AI server: {}", e));
            return;
        }
    };

    if !resp.status().is_success() {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        emit_err(format!("AI server trả lỗi {}: {}", status, txt));
        return;
    }

    let parse_line = |line: &str| -> Option<String> {
        match config.provider.as_str() {
            "gemini" => parse_gemini_sse_delta(line),
            "claude" => parse_claude_sse_delta(line),
            _ => parse_sse_delta(line),
        }
    };

    let mut stream = resp.bytes_stream();
    let mut buf = String::new();

    while let Some(chunk_res) = stream.next().await {
        if cancel_flag.load(Ordering::Relaxed) {
            break;
        }
        let Ok(bytes) = chunk_res else {
            break;
        };
        buf.push_str(&String::from_utf8_lossy(&bytes));

        while let Some(nl) = buf.find('\n') {
            let line = buf[..nl].to_string();
            buf.drain(..=nl);
            if let Some(delta) = parse_line(&line) {
                if !delta.is_empty() {
                    let _ = app.emit(
                        "ai-stream-chunk",
                        AiStreamChunk {
                            request_id: request_id.clone(),
                            delta,
                            done: false,
                            error: None,
                        },
                    );
                }
            }
        }
    }

    if !buf.trim().is_empty() && !cancel_flag.load(Ordering::Relaxed) {
        if let Some(delta) = parse_line(&buf) {
            if !delta.is_empty() {
                let _ = app.emit(
                    "ai-stream-chunk",
                    AiStreamChunk {
                        request_id: request_id.clone(),
                        delta,
                        done: false,
                        error: None,
                    },
                );
            }
        }
    }

    let _ = app.emit(
        "ai-stream-chunk",
        AiStreamChunk {
            request_id,
            delta: String::new(),
            done: true,
            error: None,
        },
    );
}

async fn run_single_completion(
    config: &AiConfig,
    messages: &[AiMessage],
    temperature: f32,
) -> Result<String, String> {
    let client = build_http_client(config)?;

    let req = match config.provider.as_str() {
        "gemini" => {
            let model_path = config.model.trim().trim_start_matches("models/");
            let url = endpoint_url(
                &config.base_url,
                &format!("/models/{}:generateContent", model_path),
            );
            let body = build_gemini_body(messages, temperature);
            client
                .post(&url)
                .header("x-goog-api-key", config.api_key.trim())
                .json(&body)
        }
        "claude" => {
            let url = endpoint_url(&config.base_url, "/messages");
            let body = build_claude_body(messages, config.model.trim(), temperature, false);
            client
                .post(&url)
                .header("x-api-key", config.api_key.trim())
                .header("anthropic-version", "2023-06-01")
                .json(&body)
        }
        _ => {
            let url = endpoint_url(&config.base_url, "/chat/completions");
            let body = json!({
                "model": config.model,
                "messages": messages,
                "temperature": temperature,
                "stream": false
            });
            with_openai_auth(client.post(&url).json(&body), &config.api_key)
        }
    };

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Lỗi kết nối AI server: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("AI server trả lỗi {}: {}", status, txt));
    }

    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("Phản hồi JSON không hợp lệ: {}", e))?;

    let content = match config.provider.as_str() {
        "gemini" => v
            .get("candidates")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("content"))
            .and_then(|c| c.get("parts"))
            .and_then(|p| p.get(0))
            .and_then(|p| p.get("text"))
            .and_then(|s| s.as_str()),
        "claude" => v
            .get("content")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("text"))
            .and_then(|s| s.as_str()),
        _ => v
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|s| s.as_str()),
    };

    content
        .map(|s| s.to_string())
        .ok_or_else(|| "AI không trả về nội dung".to_string())
}

#[tauri::command]
pub async fn ai_list_models(config: AiConfig) -> Result<Vec<String>, String> {
    let client = build_http_client(&config)?;
    let url = endpoint_url(&config.base_url, "/models");

    let req = match config.provider.as_str() {
        "gemini" => client.get(&url).header("x-goog-api-key", config.api_key.trim()),
        "claude" => client
            .get(&url)
            .header("x-api-key", config.api_key.trim())
            .header("anthropic-version", "2023-06-01"),
        _ => with_openai_auth(client.get(&url), &config.api_key),
    };

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Không thể kết nối {}: {}", url, e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("Server trả lỗi {}: {}", status, txt));
    }

    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("Phản hồi JSON không hợp lệ: {}", e))?;

    let mut models = Vec::new();
    if config.provider == "gemini" {
        if let Some(arr) = v.get("models").and_then(|d| d.as_array()) {
            for item in arr {
                let supports_gen = item
                    .get("supportedGenerationMethods")
                    .and_then(|m| m.as_array())
                    .map(|methods| {
                        methods
                            .iter()
                            .any(|x| x.as_str() == Some("generateContent"))
                    })
                    .unwrap_or(true);
                if supports_gen {
                    if let Some(name) = item.get("name").and_then(|s| s.as_str()) {
                        models.push(name.trim_start_matches("models/").to_string());
                    }
                }
            }
        }
    } else if let Some(arr) = v.get("data").and_then(|d| d.as_array()) {
        for item in arr {
            if let Some(id) = item.get("id").and_then(|s| s.as_str()) {
                models.push(id.to_string());
            }
        }
    }

    models.sort();
    Ok(models)
}

#[tauri::command]
pub async fn ai_test_connection(config: AiConfig) -> Result<String, String> {
    let models = ai_list_models(config.clone()).await?;
    if models.is_empty() {
        Ok("Kết nối thành công tới AI server (chưa có danh sách model trả về).".to_string())
    } else {
        Ok(format!(
            "Kết nối thành công! Tìm thấy {} model (vd: {}).",
            models.len(),
            models[0]
        ))
    }
}

#[tauri::command]
pub async fn ai_chat_stream(
    app: AppHandle,
    state: State<'_, AiManager>,
    request_id: String,
    config: AiConfig,
    messages: Vec<AiMessage>,
) -> Result<(), String> {
    if config.model.trim().is_empty() {
        return Err("Chưa cấu hình tên Model trong Cài đặt AI.".to_string());
    }
    let flag = register_cancel_flag(&state, &request_id)?;
    tokio::spawn(async move {
        run_stream_completion(app, flag, request_id, config, messages).await;
    });
    Ok(())
}

#[tauri::command]
pub fn ai_cancel_stream(state: State<'_, AiManager>, request_id: String) -> Result<(), String> {
    let mut map = state.active_streams.lock().map_err(|e| e.to_string())?;
    if let Some(flag) = map.remove(&request_id) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[tauri::command]
pub async fn ai_natural_filter(
    config: AiConfig,
    prompt: String,
    current_date: String,
) -> Result<AiFilterSuggestion, String> {
    if config.model.trim().is_empty() {
        return Err("Chưa cấu hình tên Model trong Cài đặt AI.".to_string());
    }

    let system_prompt = format!(
        r#"Bạn là bộ chuyển đổi yêu cầu lọc file bằng ngôn ngữ tự nhiên sang JSON cho trình quản lý file XExplorer.
Hôm nay là ngày: {}.
Chỉ trả về DUY NHẤT một JSON object hợp lệ (không giải thích ngoài JSON) với các field tùy chọn:
{{
  "query": "chuỗi từ khóa hoặc null. Hỗ trợ: A;B (OR), !(A;B) (loại trừ), ext:pdf,xlsx, mod:>today, mod:>now",
  "mode": "substring" | "glob" | "regex",
  "category": "all" | "folder" | "file" | "image" | "video" | "audio" | "document" | "code" | "archive" | "executable",
  "min_size": số byte nguyên hoặc null (vd 5MB = 5242880),
  "max_size": số byte nguyên hoặc null,
  "date_from": "YYYY-MM-DD" hoặc null,
  "date_to": "YYYY-MM-DD" hoặc null,
  "date_preset": "all" | "today" | "7d" | "30d" | "1y" | "after_today" (dùng "after_today" nếu muốn ngày sửa đổi lớn hơn ngày hiện tại / sau hôm nay),
  "deep_search": true nếu người dùng muốn tìm cả thư mục con/toàn bộ, ngược lại false,
  "files_only": true nếu người dùng muốn chỉ lọc file / tìm tất cả các file (ẩn thư mục), ngược lại false,
  "explanation": "mô tả ngắn gọn bằng tiếng Việt bộ lọc đã áp dụng"
}}"#,
        current_date
    );

    let messages = vec![
        AiMessage {
            role: "system".into(),
            content: system_prompt,
        },
        AiMessage {
            role: "user".into(),
            content: prompt,
        },
    ];

    let content = run_single_completion(&config, &messages, 0.1).await?;
    let cleaned = extract_json_block(&content);
    serde_json::from_str::<AiFilterSuggestion>(&cleaned)
        .map_err(|e| format!("Không parse được JSON bộ lọc từ AI: {} (Raw: {})", e, cleaned))
}

fn read_text_snippet(path: &str, max_chars: usize) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| format!("Không thể đọc {}: {}", path, e))?;
    let check_len = bytes.len().min(8192);
    if bytes[..check_len].contains(&0) {
        return Err(format!("{} là tệp nhị phân, không thể so sánh dạng text", path));
    }
    let text = String::from_utf8_lossy(&bytes);
    let truncated: String = text.chars().take(max_chars).collect();
    Ok(truncated)
}

#[tauri::command]
pub async fn ai_compare_files(
    app: AppHandle,
    state: State<'_, AiManager>,
    request_id: String,
    config: AiConfig,
    path_a: String,
    path_b: String,
) -> Result<(), String> {
    if config.model.trim().is_empty() {
        return Err("Chưa cấu hình tên Model trong Cài đặt AI.".to_string());
    }
    let half = (config.max_chars / 2).max(2000);
    let content_a = read_text_snippet(&path_a, half)?;
    let content_b = read_text_snippet(&path_b, half)?;

    let messages = vec![
        AiMessage {
            role: "system".into(),
            content: "Bạn là kỹ sư phần mềm & phân tích tài liệu. Hãy so sánh 2 tệp dưới đây bằng tiếng Việt rõ ràng dạng Markdown gồm: 1) Tóm tắt tổng quan sự khác biệt, 2) Các điểm thêm / sửa / xóa quan trọng, 3) Đánh giá rủi ro hoặc lưu ý.".into(),
        },
        AiMessage {
            role: "user".into(),
            content: format!(
                "=== TỆP A: {} ===\n```\n{}\n```\n\n=== TỆP B: {} ===\n```\n{}\n```",
                path_a, content_a, path_b, content_b
            ),
        },
    ];

    let flag = register_cancel_flag(&state, &request_id)?;
    tokio::spawn(async move {
        run_stream_completion(app, flag, request_id, config, messages).await;
    });
    Ok(())
}

#[tauri::command]
pub async fn ai_advise_disk_item(
    app: AppHandle,
    state: State<'_, AiManager>,
    request_id: String,
    config: AiConfig,
    path: String,
    size_bytes: u64,
) -> Result<(), String> {
    if config.model.trim().is_empty() {
        return Err("Chưa cấu hình tên Model trong Cài đặt AI.".to_string());
    }

    let p = Path::new(&path);
    let is_dir = p.is_dir();
    let mut sample_children = Vec::new();
    if is_dir {
        if let Ok(rd) = fs::read_dir(p) {
            for entry in rd.flatten().take(15) {
                sample_children.push(entry.file_name().to_string_lossy().to_string());
            }
        }
    }

    let size_mb = size_bytes as f64 / (1024.0 * 1024.0);
    let messages = vec![
        AiMessage {
            role: "system".into(),
            content: "Bạn là chuyên gia tối ưu hệ thống Windows. Dựa trên đường dẫn, dung lượng và tên một số mục con (nếu có), hãy giải thích ngắn gọn bằng tiếng Việt (Markdown): 1) Thư mục/tệp này là của ứng dụng/tính năng nào? 2) Có an toàn để xóa không (An toàn / Cẩn trọng / Không được xóa)? 3) Hậu quả nếu xóa và cách dọn sạch đúng chuẩn.".into(),
        },
        AiMessage {
            role: "user".into(),
            content: format!(
                "Đường dẫn: {}\nLoại: {}\nDung lượng: {:.2} MB\nMột số mục con mẫu: {}",
                path,
                if is_dir { "Thư mục" } else { "Tệp tin" },
                size_mb,
                if sample_children.is_empty() {
                    "(Không có)".to_string()
                } else {
                    sample_children.join(", ")
                }
            ),
        },
    ];

    let flag = register_cancel_flag(&state, &request_id)?;
    tokio::spawn(async move {
        run_stream_completion(app, flag, request_id, config, messages).await;
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_cfg(proxy_mode: &str, proxy_url: &str) -> AiConfig {
        AiConfig {
            provider: "openai_compatible".into(),
            base_url: "http://localhost:11434/v1".into(),
            api_key: String::new(),
            model: "qwen2.5".into(),
            temperature: 0.2,
            max_chars: 24000,
            proxy_mode: proxy_mode.into(),
            proxy_url: proxy_url.into(),
            ignore_tls_errors: true,
        }
    }

    #[test]
    fn test_extract_json_block() {
        let fenced = "Dưới đây là kết quả:\n```json\n{\"query\":\"*.pdf\",\"explanation\":\"ok\"}\n```\n";
        assert_eq!(
            extract_json_block(fenced),
            "{\"query\":\"*.pdf\",\"explanation\":\"ok\"}"
        );

        let raw = "  {\"category\":\"code\",\"explanation\":\"test\"} ";
        assert_eq!(
            extract_json_block(raw),
            "{\"category\":\"code\",\"explanation\":\"test\"}"
        );
    }

    #[test]
    fn test_parse_sse_delta() {
        let line = "data: {\"choices\":[{\"delta\":{\"content\":\"Xin chào\"}}]}";
        assert_eq!(parse_sse_delta(line), Some("Xin chào".to_string()));
        assert_eq!(parse_sse_delta("data: [DONE]"), None);
        assert_eq!(parse_sse_delta(": keep-alive"), None);
    }

    #[test]
    fn test_parse_gemini_and_claude_sse_delta() {
        let gem = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Hello Gemini\"}]}}]}";
        assert_eq!(parse_gemini_sse_delta(gem), Some("Hello Gemini".to_string()));

        let claude = "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello Claude\"}}";
        assert_eq!(parse_claude_sse_delta(claude), Some("Hello Claude".to_string()));
        assert_eq!(
            parse_claude_sse_delta("data: {\"type\":\"message_start\"}"),
            None
        );
    }

    #[test]
    fn test_build_gemini_and_claude_bodies() {
        let msgs = vec![
            AiMessage { role: "system".into(), content: "sys".into() },
            AiMessage { role: "user".into(), content: "hi".into() },
            AiMessage { role: "assistant".into(), content: "ok".into() },
        ];
        let g = build_gemini_body(&msgs, 0.2);
        assert_eq!(g["systemInstruction"]["parts"][0]["text"], "sys");
        assert_eq!(g["contents"][0]["role"], "user");
        assert_eq!(g["contents"][1]["role"], "model");

        let c = build_claude_body(&msgs, "claude-sonnet-4-5", 0.2, true);
        assert_eq!(c["system"], "sys");
        assert_eq!(c["messages"].as_array().unwrap().len(), 2);
        assert_eq!(c["stream"], true);
    }

    #[test]
    fn test_build_http_client_proxy_modes() {
        assert!(build_http_client(&sample_cfg("direct", "")).is_ok());
        assert!(build_http_client(&sample_cfg("system", "")).is_ok());
        assert!(build_http_client(&sample_cfg("custom", "http://127.0.0.1:8080")).is_ok());
    }
}
