use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io::{Cursor, Write};
use std::path::PathBuf;
use std::time::Duration;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::ftp_cleaner::{dpapi_protect, dpapi_unprotect};
use crate::models::{
    RedmineAttachment, RedmineAttachmentContent, RedmineBatchFetchResult, RedmineCustomFieldDef,
    RedmineCustomFieldValue, RedmineExcelSheet, RedmineFilterPreset, RedmineIssueDetail,
    RedmineIssueListResponse, RedmineIssueQuery, RedmineIssueSummary, RedmineJournal,
    RedmineJournalDetail, RedmineMetadata, RedmineNamedRef, RedmineProfile, RedmineProject,
    RedmineProjectContext, RedmineRelation, RedmineSavedQuery, RedmineStatus,
};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct RedmineProfilesStore {
    #[serde(default)]
    profiles: Vec<RedmineProfile>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct RedminePresetsStore {
    #[serde(default)]
    presets: Vec<RedmineFilterPreset>,
}

fn data_file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Không xác định được thư mục AppData: {}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục AppData: {}", e))?;
    Ok(dir.join(name))
}

#[tauri::command]
pub fn load_redmine_profiles(app: AppHandle) -> Result<Vec<RedmineProfile>, String> {
    let path = data_file(&app, "redmine_profiles.json")?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("Lỗi đọc redmine_profiles: {}", e))?;
    let mut store: RedmineProfilesStore =
        serde_json::from_str(&raw).map_err(|e| format!("Lỗi parse redmine_profiles: {}", e))?;
    for p in &mut store.profiles {
        if let Ok(plain) = dpapi_unprotect(&p.api_key) {
            p.api_key = plain;
        }
        if let Ok(plain) = dpapi_unprotect(&p.password) {
            p.password = plain;
        }
    }
    Ok(store.profiles)
}

#[tauri::command]
pub fn save_redmine_profiles(app: AppHandle, profiles: Vec<RedmineProfile>) -> Result<(), String> {
    let path = data_file(&app, "redmine_profiles.json")?;
    let mut protected = Vec::with_capacity(profiles.len());
    for mut p in profiles {
        p.api_key = dpapi_protect(&p.api_key)?;
        p.password = dpapi_protect(&p.password)?;
        protected.push(p);
    }
    let store = RedmineProfilesStore {
        profiles: protected,
    };
    let raw = serde_json::to_string_pretty(&store)
        .map_err(|e| format!("Lỗi serialize redmine_profiles: {}", e))?;
    fs::write(&path, raw).map_err(|e| format!("Lỗi lưu redmine_profiles: {}", e))
}

#[tauri::command]
pub fn load_redmine_filter_presets(app: AppHandle) -> Result<Vec<RedmineFilterPreset>, String> {
    let path = data_file(&app, "redmine_filter_presets.json")?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw =
        fs::read_to_string(&path).map_err(|e| format!("Lỗi đọc redmine_filter_presets: {}", e))?;
    let store: RedminePresetsStore = serde_json::from_str(&raw)
        .map_err(|e| format!("Lỗi parse redmine_filter_presets: {}", e))?;
    Ok(store.presets)
}

#[tauri::command]
pub fn save_redmine_filter_presets(
    app: AppHandle,
    presets: Vec<RedmineFilterPreset>,
) -> Result<(), String> {
    let path = data_file(&app, "redmine_filter_presets.json")?;
    let store = RedminePresetsStore { presets };
    let raw = serde_json::to_string_pretty(&store)
        .map_err(|e| format!("Lỗi serialize redmine_filter_presets: {}", e))?;
    fs::write(&path, raw).map_err(|e| format!("Lỗi lưu redmine_filter_presets: {}", e))
}

pub(crate) fn normalize_base_url(base_url: &str) -> Result<String, String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("URL Redmine không được để trống.".to_string());
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("URL Redmine phải bắt đầu bằng http:// hoặc https://".to_string());
    }
    Ok(trimmed.to_string())
}

pub(crate) fn build_redmine_client(profile: &RedmineProfile) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(60));

    match profile.proxy_mode.as_str() {
        "direct" => {
            builder = builder.no_proxy();
        }
        "custom" => {
            let p_url = profile.proxy_url.trim();
            if !p_url.is_empty() {
                let proxy = reqwest::Proxy::all(p_url)
                    .map_err(|e| format!("Proxy URL không hợp lệ: {}", e))?;
                builder = builder.proxy(proxy);
            }
        }
        _ => {}
    }

    if profile.ignore_tls_errors {
        builder = builder.danger_accept_invalid_certs(true);
    }

    builder
        .build()
        .map_err(|e| format!("Không thể khởi tạo HTTP client: {}", e))
}

pub(crate) fn apply_redmine_auth(
    req: reqwest::RequestBuilder,
    profile: &RedmineProfile,
) -> reqwest::RequestBuilder {
    if profile.auth_mode == "basic" {
        let user = profile.username.trim();
        if !user.is_empty() {
            return req.basic_auth(user, Some(profile.password.as_str()));
        }
    } else {
        let key = profile.api_key.trim();
        if !key.is_empty() {
            return req.header("X-Redmine-API-Key", key);
        }
    }
    req
}

async fn get_redmine_json(
    client: &reqwest::Client,
    profile: &RedmineProfile,
    url: &str,
    query: Option<&[(String, String)]>,
) -> Result<Value, String> {
    let mut req = client.get(url);
    if let Some(q) = query {
        req = req.query(q);
    }
    req = apply_redmine_auth(req, profile);

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Lỗi kết nối Redmine ({}): {}", url, e))?;

    let status = resp.status();
    if !status.is_success() {
        let txt = resp.text().await.unwrap_or_default();
        let preview: String = txt.chars().take(300).collect();
        return Err(format!("Redmine trả lỗi HTTP {} tại {}: {}", status, url, preview));
    }

    resp.json::<Value>()
        .await
        .map_err(|e| format!("Phản hồi JSON từ Redmine không hợp lệ: {}", e))
}

fn is_unary_operator(op: &str) -> bool {
    matches!(
        op,
        "o" | "c" | "*" | "!*" | "t" | "ld" | "w" | "lw" | "l2w" | "m" | "lm" | "y" | "nd" | "nw"
            | "nm"
    )
}

pub fn build_issues_query_pairs(query: &RedmineIssueQuery) -> Vec<(String, String)> {
    let mut pairs: Vec<(String, String)> = Vec::new();
    let limit = query.limit.clamp(1, 100);
    pairs.push(("offset".to_string(), query.offset.to_string()));
    pairs.push(("limit".to_string(), limit.to_string()));

    let sort = query
        .sort
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("updated_on:desc");
    pairs.push(("sort".to_string(), sort.to_string()));

    if let Some(pid) = query
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        pairs.push(("project_id".to_string(), pid.to_string()));
    }

    if let Some(qid) = query.query_id {
        pairs.push(("query_id".to_string(), qid.to_string()));
    }

    let mut set_filter = false;
    let mut has_subject_filter = false;

    for rule in &query.filters {
        let field = rule.field.trim();
        if !rule.enabled || field.is_empty() {
            continue;
        }
        if !set_filter {
            pairs.push(("set_filter".to_string(), "1".to_string()));
            set_filter = true;
        }
        if field == "subject" {
            has_subject_filter = true;
        }
        pairs.push(("f[]".to_string(), field.to_string()));
        pairs.push((format!("op[{}]", field), rule.operator.trim().to_string()));

        if !is_unary_operator(rule.operator.trim()) {
            for val in &rule.values {
                let v = val.trim();
                if !v.is_empty() {
                    pairs.push((format!("v[{}][]", field), v.to_string()));
                }
            }
        }
    }

    if let Some(search) = query
        .search_text
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let stripped = search.strip_prefix('#').unwrap_or(search);
        if !stripped.is_empty() && stripped.chars().all(|c| c.is_ascii_digit()) {
            pairs.push(("issue_id".to_string(), stripped.to_string()));
            // Ensure closed issues can also be found when jumping directly by ID
            if !set_filter {
                pairs.push(("status_id".to_string(), "*".to_string()));
            }
        } else if !has_subject_filter {
            if !set_filter {
                pairs.push(("set_filter".to_string(), "1".to_string()));
            }
            pairs.push(("f[]".to_string(), "subject".to_string()));
            pairs.push(("op[subject]".to_string(), "~".to_string()));
            pairs.push(("v[subject][]".to_string(), search.to_string()));
        }
    }

    pairs
}

fn parse_named_ref(val: Option<&Value>) -> Option<RedmineNamedRef> {
    let v = val?;
    let id = v.get("id").and_then(|x| x.as_u64())?;
    let name = v
        .get("name")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    Some(RedmineNamedRef { id, name })
}

fn value_to_string(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => if *b { "1" } else { "0" }.to_string(),
        Value::Array(arr) => arr
            .iter()
            .map(value_to_string)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(", "),
        Value::Object(map) => map
            .get("name")
            .or_else(|| map.get("value"))
            .map(value_to_string)
            .unwrap_or_default(),
    }
}

pub fn parse_issue_summary(v: &Value) -> Option<RedmineIssueSummary> {
    let id = v.get("id").and_then(|x| x.as_u64())?;
    let custom_fields = v
        .get("custom_fields")
        .and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|cf| {
                    let cf_id = cf.get("id").and_then(|x| x.as_u64())?;
                    let cf_name = cf
                        .get("name")
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string();
                    let val = cf.get("value").map(value_to_string).unwrap_or_default();
                    Some(RedmineCustomFieldValue {
                        id: cf_id,
                        name: cf_name,
                        value: val,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Some(RedmineIssueSummary {
        id,
        project: parse_named_ref(v.get("project")),
        tracker: parse_named_ref(v.get("tracker")),
        status: parse_named_ref(v.get("status")),
        priority: parse_named_ref(v.get("priority")),
        author: parse_named_ref(v.get("author")),
        assigned_to: parse_named_ref(v.get("assigned_to")),
        category: parse_named_ref(v.get("category")),
        fixed_version: parse_named_ref(v.get("fixed_version")),
        subject: v
            .get("subject")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        description: v
            .get("description")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        done_ratio: v.get("done_ratio").and_then(|x| x.as_u64()).unwrap_or(0) as u32,
        created_on: v
            .get("created_on")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        updated_on: v
            .get("updated_on")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        custom_fields,
        notes_count: None,
    })
}

pub fn parse_issue_detail(v: &Value) -> Result<RedmineIssueDetail, String> {
    let issue_obj = v.get("issue").unwrap_or(v);
    let mut summary = parse_issue_summary(issue_obj)
        .ok_or_else(|| "Dữ liệu Issue từ Redmine không hợp lệ (thiếu id).".to_string())?;

    let journals: Vec<RedmineJournal> = issue_obj
        .get("journals")
        .and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|j| {
                    let id = j.get("id").and_then(|x| x.as_u64())?;
                    let user = j
                        .get("user")
                        .and_then(|u| u.get("name"))
                        .and_then(|s| s.as_str())
                        .unwrap_or("Unknown")
                        .to_string();
                    let notes = j
                        .get("notes")
                        .and_then(|s| s.as_str())
                        .unwrap_or("")
                        .to_string();
                    let created_on = j
                        .get("created_on")
                        .and_then(|s| s.as_str())
                        .unwrap_or("")
                        .to_string();
                    let private_notes = j
                        .get("private_notes")
                        .and_then(|b| b.as_bool())
                        .unwrap_or(false);
                    let details = j
                        .get("details")
                        .and_then(|d| d.as_array())
                        .map(|darr| {
                            darr.iter()
                                .map(|d| RedmineJournalDetail {
                                    property: d
                                        .get("property")
                                        .and_then(|s| s.as_str())
                                        .unwrap_or("")
                                        .to_string(),
                                    name: d
                                        .get("name")
                                        .and_then(|s| s.as_str())
                                        .unwrap_or("")
                                        .to_string(),
                                    old_value: d
                                        .get("old_value")
                                        .map(value_to_string)
                                        .filter(|s| !s.is_empty()),
                                    new_value: d
                                        .get("new_value")
                                        .map(value_to_string)
                                        .filter(|s| !s.is_empty()),
                                })
                                .collect()
                        })
                        .unwrap_or_default();

                    Some(RedmineJournal {
                        id,
                        user,
                        notes,
                        created_on,
                        private_notes,
                        details,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    summary.notes_count = Some(journals.iter().filter(|j| !j.notes.trim().is_empty()).count());

    let attachments: Vec<RedmineAttachment> = issue_obj
        .get("attachments")
        .and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|a| {
                    let id = a.get("id").and_then(|x| x.as_u64())?;
                    Some(RedmineAttachment {
                        id,
                        filename: a
                            .get("filename")
                            .and_then(|s| s.as_str())
                            .unwrap_or("attachment")
                            .to_string(),
                        filesize: a.get("filesize").and_then(|x| x.as_u64()).unwrap_or(0),
                        content_type: a
                            .get("content_type")
                            .and_then(|s| s.as_str())
                            .unwrap_or("application/octet-stream")
                            .to_string(),
                        description: a
                            .get("description")
                            .and_then(|s| s.as_str())
                            .unwrap_or("")
                            .to_string(),
                        content_url: a
                            .get("content_url")
                            .and_then(|s| s.as_str())
                            .unwrap_or("")
                            .to_string(),
                        author: a
                            .get("author")
                            .and_then(|u| u.get("name"))
                            .and_then(|s| s.as_str())
                            .map(|s| s.to_string()),
                        created_on: a
                            .get("created_on")
                            .and_then(|s| s.as_str())
                            .unwrap_or("")
                            .to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let relations: Vec<RedmineRelation> = issue_obj
        .get("relations")
        .and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|r| {
                    let id = r.get("id").and_then(|x| x.as_u64())?;
                    Some(RedmineRelation {
                        id,
                        issue_id: r.get("issue_id").and_then(|x| x.as_u64()).unwrap_or(0),
                        issue_to_id: r.get("issue_to_id").and_then(|x| x.as_u64()).unwrap_or(0),
                        relation_type: r
                            .get("relation_type")
                            .and_then(|s| s.as_str())
                            .unwrap_or("relates")
                            .to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(RedmineIssueDetail {
        summary,
        journals,
        attachments,
        relations,
    })
}

pub fn discover_custom_fields_from_issues(
    issues: &[RedmineIssueSummary],
) -> Vec<RedmineCustomFieldDef> {
    let mut map: HashMap<u64, (String, BTreeSet<String>)> = HashMap::new();
    for issue in issues {
        for cf in &issue.custom_fields {
            if cf.name.trim().is_empty() {
                continue;
            }
            let entry = map
                .entry(cf.id)
                .or_insert_with(|| (cf.name.clone(), BTreeSet::new()));
            for part in cf.value.split(',') {
                let v = part.trim();
                if !v.is_empty() {
                    entry.1.insert(v.to_string());
                }
            }
        }
    }

    let mut defs: Vec<RedmineCustomFieldDef> = map
        .into_iter()
        .map(|(id, (name, vals))| RedmineCustomFieldDef {
            id,
            name,
            field_format: "list".to_string(),
            multiple: true,
            possible_values: vals.into_iter().collect(),
            discovered: true,
        })
        .collect();
    defs.sort_by(|a, b| a.id.cmp(&b.id));
    defs
}

pub(crate) async fn fetch_issue_detail_internal(
    profile: &RedmineProfile,
    issue_id: u64,
) -> Result<RedmineIssueDetail, String> {
    let base = normalize_base_url(&profile.base_url)?;
    let client = build_redmine_client(profile)?;
    let url = format!(
        "{}/issues/{}.json?include=journals,attachments,relations",
        base, issue_id
    );
    let val = get_redmine_json(&client, profile, &url, None).await?;
    parse_issue_detail(&val)
}

pub(crate) async fn search_issues_internal(
    profile: &RedmineProfile,
    query: &RedmineIssueQuery,
) -> Result<RedmineIssueListResponse, String> {
    let base = normalize_base_url(&profile.base_url)?;
    let client = build_redmine_client(profile)?;
    let pairs = build_issues_query_pairs(query);

    let pid = query
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let val = if let Some(project_id) = pid {
        let proj_url = format!("{}/projects/{}/issues.json", base, project_id);
        let proj_pairs: Vec<(String, String)> = pairs
            .iter()
            .filter(|(k, _)| k != "project_id")
            .cloned()
            .collect();
        match get_redmine_json(&client, profile, &proj_url, Some(&proj_pairs)).await {
            Ok(v) => v,
            Err(_) => {
                let global_url = format!("{}/issues.json", base);
                get_redmine_json(&client, profile, &global_url, Some(&pairs)).await?
            }
        }
    } else {
        let url = format!("{}/issues.json", base);
        get_redmine_json(&client, profile, &url, Some(&pairs)).await?
    };

    let issues: Vec<RedmineIssueSummary> = val
        .get("issues")
        .and_then(|x| x.as_array())
        .map(|arr| arr.iter().filter_map(parse_issue_summary).collect())
        .unwrap_or_default();

    let total_count = val
        .get("total_count")
        .and_then(|x| x.as_u64())
        .unwrap_or(issues.len() as u64) as usize;
    let offset = val
        .get("offset")
        .and_then(|x| x.as_u64())
        .unwrap_or(query.offset as u64) as usize;
    let limit = val
        .get("limit")
        .and_then(|x| x.as_u64())
        .unwrap_or(query.limit as u64) as usize;

    Ok(RedmineIssueListResponse {
        issues,
        total_count,
        offset,
        limit,
    })
}

pub(crate) async fn read_attachment_text_internal(
    profile: &RedmineProfile,
    content_url: &str,
    filename: &str,
    content_type: &str,
    max_bytes: usize,
) -> Result<RedmineAttachmentContent, String> {
    if content_url.trim().is_empty() {
        return Err("Attachment không có content_url.".to_string());
    }
    let client = build_redmine_client(profile)?;
    let req = apply_redmine_auth(client.get(content_url.trim()), profile);
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Lỗi tải attachment {}: {}", filename, e))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Không tải được attachment {} (HTTP {})",
            filename,
            resp.status()
        ));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Lỗi đọc dữ liệu attachment {}: {}", filename, e))?;

    let total_bytes = bytes.len();
    let lower_ct = content_type.to_lowercase();
    let is_image = lower_ct.starts_with("image/");
    let check_len = total_bytes.min(8192);
    let is_binary = is_image || bytes[..check_len].contains(&0);

    if is_binary {
        return Ok(RedmineAttachmentContent {
            filename: filename.to_string(),
            content_type: content_type.to_string(),
            is_binary: true,
            is_image,
            text: None,
            truncated: false,
            total_bytes,
        });
    }

    let limit = max_bytes.clamp(1024, 512_000);
    let truncated = total_bytes > limit;
    let slice = &bytes[..total_bytes.min(limit)];

    let text = match std::str::from_utf8(slice) {
        Ok(s) => s.to_string(),
        Err(_) => {
            let (decoded, _, had_errors) = encoding_rs::SHIFT_JIS.decode(slice);
            if !had_errors {
                decoded.into_owned()
            } else {
                let (win, _, _) = encoding_rs::WINDOWS_1252.decode(slice);
                win.into_owned()
            }
        }
    };

    Ok(RedmineAttachmentContent {
        filename: filename.to_string(),
        content_type: content_type.to_string(),
        is_binary: false,
        is_image: false,
        text: Some(text),
        truncated,
        total_bytes,
    })
}

#[tauri::command]
pub async fn redmine_test_connection(profile: RedmineProfile) -> Result<String, String> {
    let base = normalize_base_url(&profile.base_url)?;
    let client = build_redmine_client(&profile)?;

    let user_url = format!("{}/users/current.json", base);
    if let Ok(val) = get_redmine_json(&client, &profile, &user_url, None).await {
        if let Some(u) = val.get("user") {
            let login = u.get("login").and_then(|s| s.as_str()).unwrap_or("");
            let fname = u.get("firstname").and_then(|s| s.as_str()).unwrap_or("");
            let lname = u.get("lastname").and_then(|s| s.as_str()).unwrap_or("");
            let full = format!("{} {}", fname, lname).trim().to_string();
            return Ok(format!(
                "Kết nối Redmine thành công! User: {} ({})",
                if full.is_empty() { login } else { &full },
                login
            ));
        }
    }

    let proj_url = format!("{}/projects.json?limit=1", base);
    let val = get_redmine_json(&client, &profile, &proj_url, None).await?;
    let total = val.get("total_count").and_then(|x| x.as_u64()).unwrap_or(0);
    Ok(format!(
        "Kết nối Redmine thành công! Truy cập được {} dự án.",
        total
    ))
}

pub fn extract_projects_from_user_memberships(val: &Value) -> Vec<RedmineProject> {
    let mut projects = Vec::new();
    let mut seen = std::collections::HashSet::new();
    if let Some(arr) = val
        .get("user")
        .and_then(|u| u.get("memberships"))
        .and_then(|m| m.as_array())
    {
        for item in arr {
            if let Some(p) = item.get("project") {
                if let Some(id) = p.get("id").and_then(|x| x.as_u64()) {
                    if seen.insert(id) {
                        projects.push(RedmineProject {
                            id,
                            identifier: p
                                .get("identifier")
                                .and_then(|s| s.as_str())
                                .unwrap_or("")
                                .to_string(),
                            name: p
                                .get("name")
                                .and_then(|s| s.as_str())
                                .unwrap_or("")
                                .to_string(),
                            parent_id: None,
                        });
                    }
                }
            }
        }
    }
    projects.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    projects
}

#[tauri::command]
pub async fn redmine_fetch_metadata(profile: RedmineProfile) -> Result<RedmineMetadata, String> {
    let base = normalize_base_url(&profile.base_url)?;
    let client = build_redmine_client(&profile)?;

    let projects_url = format!("{}/projects.json?limit=100", base);
    let trackers_url = format!("{}/trackers.json", base);
    let statuses_url = format!("{}/issue_statuses.json", base);
    let priorities_url = format!("{}/enumerations/issue_priorities.json", base);
    let cf_url = format!("{}/custom_fields.json", base);
    let queries_url = format!("{}/queries.json?limit=100", base);
    let user_url = format!("{}/users/current.json?include=memberships", base);

    let (proj_res, trk_res, st_res, prio_res, cf_res, q_res, u_res) = tokio::join!(
        get_redmine_json(&client, &profile, &projects_url, None),
        get_redmine_json(&client, &profile, &trackers_url, None),
        get_redmine_json(&client, &profile, &statuses_url, None),
        get_redmine_json(&client, &profile, &priorities_url, None),
        get_redmine_json(&client, &profile, &cf_url, None),
        get_redmine_json(&client, &profile, &queries_url, None),
        get_redmine_json(&client, &profile, &user_url, None),
    );

    let mut projects: Vec<RedmineProject> = match proj_res {
        Ok(proj_val) => proj_val
            .get("projects")
            .and_then(|x| x.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|p| {
                        Some(RedmineProject {
                            id: p.get("id")?.as_u64()?,
                            identifier: p
                                .get("identifier")
                                .and_then(|s| s.as_str())
                                .unwrap_or("")
                                .to_string(),
                            name: p
                                .get("name")
                                .and_then(|s| s.as_str())
                                .unwrap_or("")
                                .to_string(),
                            parent_id: p
                                .get("parent")
                                .and_then(|pr| pr.get("id"))
                                .and_then(|x| x.as_u64()),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default(),
        Err(proj_err) => match &u_res {
            Ok(user_val) => extract_projects_from_user_memberships(user_val),
            Err(_) => return Err(proj_err),
        },
    };

    let def_pid = profile.default_project_id.trim();
    if !def_pid.is_empty() {
        let already_exists = projects
            .iter()
            .any(|p| p.identifier == def_pid || p.id.to_string() == def_pid);
        if !already_exists {
            projects.insert(
                0,
                RedmineProject {
                    id: def_pid.parse::<u64>().unwrap_or(0),
                    identifier: def_pid.to_string(),
                    name: def_pid.to_string(),
                    parent_id: None,
                },
            );
        }
    }

    let trackers: Vec<RedmineNamedRef> = trk_res
        .ok()
        .and_then(|v| {
            v.get("trackers")
                .and_then(|x| x.as_array())
                .map(|arr| arr.iter().filter_map(|t| parse_named_ref(Some(t))).collect())
        })
        .unwrap_or_default();

    let statuses: Vec<RedmineStatus> = st_res
        .ok()
        .and_then(|v| {
            v.get("issue_statuses")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|s| {
                            Some(RedmineStatus {
                                id: s.get("id")?.as_u64()?,
                                name: s
                                    .get("name")
                                    .and_then(|x| x.as_str())
                                    .unwrap_or("")
                                    .to_string(),
                                is_closed: s
                                    .get("is_closed")
                                    .and_then(|x| x.as_bool())
                                    .unwrap_or(false),
                            })
                        })
                        .collect()
                })
        })
        .unwrap_or_default();

    let priorities: Vec<RedmineNamedRef> = prio_res
        .ok()
        .and_then(|v| {
            v.get("issue_priorities")
                .and_then(|x| x.as_array())
                .map(|arr| arr.iter().filter_map(|p| parse_named_ref(Some(p))).collect())
        })
        .unwrap_or_default();

    let custom_fields: Vec<RedmineCustomFieldDef> = cf_res
        .ok()
        .and_then(|v| {
            v.get("custom_fields")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|cf| {
                            let customized_type = cf
                                .get("customized_type")
                                .and_then(|s| s.as_str())
                                .unwrap_or("issue");
                            if customized_type != "issue" {
                                return None;
                            }
                            let possible_values = cf
                                .get("possible_values")
                                .and_then(|pv| pv.as_array())
                                .map(|pv_arr| {
                                    pv_arr
                                        .iter()
                                        .map(|item| {
                                            item.get("value")
                                                .or_else(|| item.get("label"))
                                                .map(value_to_string)
                                                .unwrap_or_else(|| value_to_string(item))
                                        })
                                        .filter(|s| !s.is_empty())
                                        .collect()
                                })
                                .unwrap_or_default();
                            Some(RedmineCustomFieldDef {
                                id: cf.get("id")?.as_u64()?,
                                name: cf
                                    .get("name")
                                    .and_then(|s| s.as_str())
                                    .unwrap_or("")
                                    .to_string(),
                                field_format: cf
                                    .get("field_format")
                                    .and_then(|s| s.as_str())
                                    .unwrap_or("string")
                                    .to_string(),
                                multiple: cf
                                    .get("multiple")
                                    .and_then(|b| b.as_bool())
                                    .unwrap_or(false),
                                possible_values,
                                discovered: false,
                            })
                        })
                        .collect()
                })
        })
        .unwrap_or_default();

    let queries: Vec<RedmineSavedQuery> = q_res
        .ok()
        .and_then(|v| {
            v.get("queries")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|q| {
                            Some(RedmineSavedQuery {
                                id: q.get("id")?.as_u64()?,
                                name: q
                                    .get("name")
                                    .and_then(|s| s.as_str())
                                    .unwrap_or("")
                                    .to_string(),
                                project_id: q.get("project_id").and_then(|x| x.as_u64()),
                                is_public: q
                                    .get("is_public")
                                    .and_then(|b| b.as_bool())
                                    .unwrap_or(false),
                            })
                        })
                        .collect()
                })
        })
        .unwrap_or_default();

    let current_user = u_res.ok().and_then(|v| {
        let u = v.get("user")?;
        let id = u.get("id")?.as_u64()?;
        let fname = u.get("firstname").and_then(|s| s.as_str()).unwrap_or("");
        let lname = u.get("lastname").and_then(|s| s.as_str()).unwrap_or("");
        let login = u.get("login").and_then(|s| s.as_str()).unwrap_or("");
        let full = format!("{} {}", fname, lname).trim().to_string();
        Some(RedmineNamedRef {
            id,
            name: if full.is_empty() {
                login.to_string()
            } else {
                full
            },
        })
    });

    Ok(RedmineMetadata {
        projects,
        trackers,
        statuses,
        priorities,
        custom_fields,
        queries,
        current_user,
    })
}

#[tauri::command]
pub async fn redmine_fetch_project_context(
    profile: RedmineProfile,
    project_id: String,
) -> Result<RedmineProjectContext, String> {
    let base = normalize_base_url(&profile.base_url)?;
    let pid = project_id.trim();
    if pid.is_empty() {
        return Ok(RedmineProjectContext {
            project_id: String::new(),
            versions: Vec::new(),
            categories: Vec::new(),
            members: Vec::new(),
            discovered_custom_fields: Vec::new(),
        });
    }

    let client = build_redmine_client(&profile)?;
    let ver_url = format!("{}/projects/{}/versions.json", base, pid);
    let cat_url = format!("{}/projects/{}/issue_categories.json", base, pid);
    let mem_url = format!("{}/projects/{}/memberships.json?limit=100", base, pid);
    let sample_url = format!(
        "{}/issues.json?project_id={}&status_id=*&limit=50&sort=updated_on:desc",
        base, pid
    );

    let (ver_res, cat_res, mem_res, sample_res) = tokio::join!(
        get_redmine_json(&client, &profile, &ver_url, None),
        get_redmine_json(&client, &profile, &cat_url, None),
        get_redmine_json(&client, &profile, &mem_url, None),
        get_redmine_json(&client, &profile, &sample_url, None),
    );

    let versions: Vec<RedmineNamedRef> = ver_res
        .ok()
        .and_then(|v| {
            v.get("versions")
                .and_then(|x| x.as_array())
                .map(|arr| arr.iter().filter_map(|i| parse_named_ref(Some(i))).collect())
        })
        .unwrap_or_default();

    let categories: Vec<RedmineNamedRef> = cat_res
        .ok()
        .and_then(|v| {
            v.get("issue_categories")
                .and_then(|x| x.as_array())
                .map(|arr| arr.iter().filter_map(|i| parse_named_ref(Some(i))).collect())
        })
        .unwrap_or_default();

    let mut members: Vec<RedmineNamedRef> = mem_res
        .ok()
        .and_then(|v| {
            v.get("memberships")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| parse_named_ref(m.get("user")))
                        .collect()
                })
        })
        .unwrap_or_default();
    members.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    members.dedup_by_key(|m| m.id);

    let sample_issues: Vec<RedmineIssueSummary> = sample_res
        .ok()
        .and_then(|v| {
            v.get("issues")
                .and_then(|x| x.as_array())
                .map(|arr| arr.iter().filter_map(parse_issue_summary).collect())
        })
        .unwrap_or_default();

    let discovered_custom_fields = discover_custom_fields_from_issues(&sample_issues);

    Ok(RedmineProjectContext {
        project_id: pid.to_string(),
        versions,
        categories,
        members,
        discovered_custom_fields,
    })
}

pub const MAX_BATCH_REQUESTS: usize = 20;

pub fn clamp_batch_requests(max_requests: Option<usize>) -> usize {
    max_requests.unwrap_or(MAX_BATCH_REQUESTS).clamp(1, MAX_BATCH_REQUESTS)
}

#[tauri::command]
pub async fn redmine_list_issues(
    profile: RedmineProfile,
    query: RedmineIssueQuery,
) -> Result<RedmineIssueListResponse, String> {
    search_issues_internal(&profile, &query).await
}

#[tauri::command]
pub async fn redmine_list_all_issues(
    profile: RedmineProfile,
    query: RedmineIssueQuery,
    max_requests: Option<usize>,
) -> Result<RedmineBatchFetchResult, String> {
    let cap = clamp_batch_requests(max_requests);
    let page_limit = 100usize;
    let mut all_issues: Vec<RedmineIssueSummary> = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    let mut total_count = 0usize;
    let mut requests_made = 0usize;

    for page in 0..cap {
        let mut page_query = query.clone();
        page_query.offset = page * page_limit;
        page_query.limit = page_limit;

        let res = search_issues_internal(&profile, &page_query).await?;
        requests_made += 1;
        total_count = res.total_count;
        let received = res.issues.len();

        for it in res.issues {
            if seen_ids.insert(it.id) {
                all_issues.push(it);
            }
        }

        if received == 0 || all_issues.len() >= total_count || received < page_limit {
            break;
        }
    }

    let truncated = all_issues.len() < total_count;
    Ok(RedmineBatchFetchResult {
        issues: all_issues,
        total_count,
        requests_made,
        truncated,
    })
}

#[tauri::command]
pub async fn redmine_get_issue_detail(
    profile: RedmineProfile,
    issue_id: u64,
) -> Result<RedmineIssueDetail, String> {
    fetch_issue_detail_internal(&profile, issue_id).await
}

#[tauri::command]
pub async fn redmine_read_attachment_text(
    profile: RedmineProfile,
    content_url: String,
    filename: String,
    content_type: String,
    max_bytes: Option<usize>,
) -> Result<RedmineAttachmentContent, String> {
    read_attachment_text_internal(
        &profile,
        &content_url,
        &filename,
        &content_type,
        max_bytes.unwrap_or(131_072),
    )
    .await
}

#[tauri::command]
pub async fn redmine_fetch_attachment_data_url(
    profile: RedmineProfile,
    content_url: String,
    content_type: String,
) -> Result<String, String> {
    if content_url.trim().is_empty() {
        return Err("Attachment không có content_url.".to_string());
    }
    let client = build_redmine_client(&profile)?;
    let req = apply_redmine_auth(client.get(content_url.trim()), &profile);
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Lỗi tải ảnh đính kèm: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Không tải được ảnh (HTTP {})", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Lỗi đọc bytes ảnh: {}", e))?;
    if bytes.len() > 10 * 1024 * 1024 {
        return Err("Ảnh đính kèm vượt quá giới hạn 10MB để xem trước.".to_string());
    }
    let mime = if content_type.trim().is_empty() {
        "image/png"
    } else {
        content_type.trim()
    };
    let b64 = BASE64.encode(&bytes);
    Ok(format!("data:{};base64,{}", mime, b64))
}

fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\0' => {}
            c if (c as u32) < 0x20 && c != '\n' && c != '\r' && c != '\t' => {}
            c => out.push(c),
        }
    }
    out
}

fn excel_col_letter(mut col_idx: usize) -> String {
    let mut letters = Vec::new();
    loop {
        let rem = col_idx % 26;
        letters.push((b'A' + rem as u8) as char);
        if col_idx < 26 {
            break;
        }
        col_idx = col_idx / 26 - 1;
    }
    letters.into_iter().rev().collect()
}

fn sanitize_sheet_name(raw: &str, fallback_idx: usize) -> String {
    let invalid = ['\\', '/', '?', '*', '[', ']', ':'];
    let cleaned: String = raw
        .chars()
        .map(|c| if invalid.contains(&c) { ' ' } else { c })
        .collect::<String>()
        .trim()
        .chars()
        .take(31)
        .collect();
    if cleaned.is_empty() {
        format!("Sheet{}", fallback_idx)
    } else {
        cleaned
    }
}

fn is_excel_numeric(s: &str) -> bool {
    let t = s.trim();
    if t.is_empty() {
        return false;
    }
    t.parse::<f64>().is_ok() && !t.starts_with('0') || t == "0"
}

fn build_worksheet_xml(sheet: &RedmineExcelSheet) -> String {
    let col_count = sheet
        .headers
        .len()
        .max(sheet.rows.iter().map(|r| r.len()).max().unwrap_or(0))
        .max(1);

    let mut col_widths = vec![14usize; col_count];
    for (ci, h) in sheet.headers.iter().enumerate() {
        col_widths[ci] = col_widths[ci].max(h.chars().count() + 4);
    }
    for row in &sheet.rows {
        for (ci, val) in row.iter().enumerate() {
            if ci < col_count {
                let max_line = val.lines().map(|l| l.chars().count()).max().unwrap_or(0);
                col_widths[ci] = col_widths[ci].max((max_line + 3).min(55));
            }
        }
    }

    let mut cols_xml = String::from("<cols>");
    for (ci, w) in col_widths.iter().enumerate() {
        cols_xml.push_str(&format!(
            "<col min=\"{}\" max=\"{}\" width=\"{}\" customWidth=\"1\"/>",
            ci + 1,
            ci + 1,
            w
        ));
    }
    cols_xml.push_str("</cols>");

    let mut rows_xml = String::new();
    let mut row_num = 1usize;

    if !sheet.headers.is_empty() {
        rows_xml.push_str(&format!("<row r=\"{}\" ht=\"24\" customHeight=\"1\">", row_num));
        for (ci, h) in sheet.headers.iter().enumerate() {
            let cell_ref = format!("{}{}", excel_col_letter(ci), row_num);
            rows_xml.push_str(&format!(
                "<c r=\"{}\" s=\"1\" t=\"inlineStr\"><is><t>{}</t></is></c>",
                cell_ref,
                xml_escape(h)
            ));
        }
        rows_xml.push_str("</row>");
        row_num += 1;
    }

    for row in &sheet.rows {
        rows_xml.push_str(&format!("<row r=\"{}\">", row_num));
        for (ci, val) in row.iter().enumerate() {
            let cell_ref = format!("{}{}", excel_col_letter(ci), row_num);
            let trimmed = val.trim();
            if is_excel_numeric(trimmed) {
                rows_xml.push_str(&format!(
                    "<c r=\"{}\" s=\"0\" t=\"n\"><v>{}</v></c>",
                    cell_ref, trimmed
                ));
            } else {
                rows_xml.push_str(&format!(
                    "<c r=\"{}\" s=\"0\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></c>",
                    cell_ref,
                    xml_escape(val)
                ));
            }
        }
        rows_xml.push_str("</row>");
        row_num += 1;
    }

    let last_col = excel_col_letter(col_count - 1);
    let last_row = (row_num - 1).max(1);
    let autofilter = if !sheet.headers.is_empty() {
        format!("<autoFilter ref=\"A1:{}{}\"/>", last_col, last_row)
    } else {
        String::new()
    };

    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  {}
  <sheetData>{}</sheetData>
  {}
</worksheet>"#,
        cols_xml, rows_xml, autofilter
    )
}

pub fn build_xlsx_bytes(sheets: &[RedmineExcelSheet]) -> Result<Vec<u8>, String> {
    if sheets.is_empty() {
        return Err("Không có dữ liệu bảng để xuất Excel.".to_string());
    }

    let mut cursor = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut cursor);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        let mut content_overrides = String::new();
        let mut wb_sheets = String::new();
        let mut wb_rels = String::new();

        for (idx, sheet) in sheets.iter().enumerate() {
            let sid = idx + 1;
            let safe_name = sanitize_sheet_name(&sheet.name, sid);
            content_overrides.push_str(&format!(
                "<Override PartName=\"/xl/worksheets/sheet{}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>",
                sid
            ));
            wb_sheets.push_str(&format!(
                "<sheet name=\"{}\" sheetId=\"{}\" r:id=\"rId{}\"/>",
                xml_escape(&safe_name),
                sid,
                sid + 1
            ));
            wb_rels.push_str(&format!(
                "<Relationship Id=\"rId{}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{}.xml\"/>",
                sid + 1,
                sid
            ));
        }

        let content_types = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  {}
</Types>"#,
            content_overrides
        );
        zip.start_file("[Content_Types].xml", opts).map_err(|e| e.to_string())?;
        zip.write_all(content_types.as_bytes()).map_err(|e| e.to_string())?;

        let root_rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#;
        zip.start_file("_rels/.rels", opts).map_err(|e| e.to_string())?;
        zip.write_all(root_rels.as_bytes()).map_err(|e| e.to_string())?;

        let workbook_xml = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>{}</sheets>
</workbook>"#,
            wb_sheets
        );
        zip.start_file("xl/workbook.xml", opts).map_err(|e| e.to_string())?;
        zip.write_all(workbook_xml.as_bytes()).map_err(|e| e.to_string())?;

        let workbook_rels = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  {}
</Relationships>"#,
            wb_rels
        );
        zip.start_file("xl/_rels/workbook.xml.rels", opts).map_err(|e| e.to_string())?;
        zip.write_all(workbook_rels.as_bytes()).map_err(|e| e.to_string())?;

        let styles_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Segoe UI"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Segoe UI"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
  </cellXfs>
</styleSheet>"#;
        zip.start_file("xl/styles.xml", opts).map_err(|e| e.to_string())?;
        zip.write_all(styles_xml.as_bytes()).map_err(|e| e.to_string())?;

        for (idx, sheet) in sheets.iter().enumerate() {
            let sid = idx + 1;
            let ws_xml = build_worksheet_xml(sheet);
            zip.start_file(format!("xl/worksheets/sheet{}.xml", sid), opts)
                .map_err(|e| e.to_string())?;
            zip.write_all(ws_xml.as_bytes()).map_err(|e| e.to_string())?;
        }

        zip.finish().map_err(|e| e.to_string())?;
    }

    Ok(cursor.into_inner())
}

#[tauri::command]
pub fn redmine_export_excel(path: String, sheets: Vec<RedmineExcelSheet>) -> Result<usize, String> {
    let bytes = build_xlsx_bytes(&sheets)?;
    let len = bytes.len();
    fs::write(&path, bytes).map_err(|e| format!("Không thể ghi file Excel '{}': {}", path, e))?;
    Ok(len)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::RedmineFilterRule;
    use serde_json::json;

    #[test]
    fn test_build_issues_query_pairs_with_dynamic_filters() {
        let query = RedmineIssueQuery {
            project_id: Some("my-proj".into()),
            query_id: None,
            search_text: Some("timeout".into()),
            filters: vec![
                RedmineFilterRule {
                    id: "1".into(),
                    field: "status_id".into(),
                    operator: "o".into(),
                    values: vec![],
                    enabled: true,
                },
                RedmineFilterRule {
                    id: "2".into(),
                    field: "tracker_id".into(),
                    operator: "=".into(),
                    values: vec!["1".into(), "4".into()],
                    enabled: true,
                },
                RedmineFilterRule {
                    id: "3".into(),
                    field: "cf_12".into(),
                    operator: "=".into(),
                    values: vec!["20 - Customer/Partner".into()],
                    enabled: true,
                },
                RedmineFilterRule {
                    id: "4".into(),
                    field: "priority_id".into(),
                    operator: "=".into(),
                    values: vec!["5".into()],
                    enabled: false,
                },
            ],
            sort: Some("updated_on:desc".into()),
            offset: 0,
            limit: 25,
        };

        let pairs = build_issues_query_pairs(&query);
        assert!(pairs.contains(&("project_id".into(), "my-proj".into())));
        assert!(pairs.contains(&("set_filter".into(), "1".into())));
        assert!(pairs.contains(&("f[]".into(), "status_id".into())));
        assert!(pairs.contains(&("op[status_id]".into(), "o".into())));
        assert!(pairs.contains(&("v[tracker_id][]".into(), "1".into())));
        assert!(pairs.contains(&("v[tracker_id][]".into(), "4".into())));
        assert!(pairs.contains(&("f[]".into(), "cf_12".into())));
        assert!(pairs.contains(&("op[cf_12]".into(), "=".into())));
        assert!(pairs.contains(&("v[cf_12][]".into(), "20 - Customer/Partner".into())));
        // Disabled rule must not be included
        assert!(!pairs.iter().any(|(k, v)| k == "f[]" && v == "priority_id"));
        // Search text becomes subject ~ timeout
        assert!(pairs.contains(&("op[subject]".into(), "~".into())));
        assert!(pairs.contains(&("v[subject][]".into(), "timeout".into())));
    }

    #[test]
    fn test_build_issues_query_pairs_direct_issue_id() {
        let query = RedmineIssueQuery {
            project_id: None,
            query_id: None,
            search_text: Some("#4521".into()),
            filters: vec![],
            sort: None,
            offset: 0,
            limit: 25,
        };
        let pairs = build_issues_query_pairs(&query);
        assert!(pairs.contains(&("issue_id".into(), "4521".into())));
        assert!(pairs.contains(&("status_id".into(), "*".into())));
    }

    #[test]
    fn test_parse_issue_detail_and_discover_custom_fields() {
        let raw = json!({
            "issue": {
                "id": 1001,
                "project": { "id": 1, "name": "Core" },
                "tracker": { "id": 1, "name": "Bug" },
                "status": { "id": 2, "name": "In Progress" },
                "priority": { "id": 4, "name": "High" },
                "author": { "id": 10, "name": "Alice" },
                "assigned_to": { "id": 11, "name": "Bob" },
                "subject": "NullReferenceException on save",
                "description": "Crash when clicking save",
                "done_ratio": 30,
                "created_on": "2026-12-20T08:00:00Z",
                "updated_on": "2026-12-21T09:00:00Z",
                "custom_fields": [
                    { "id": 12, "name": "Detected by", "value": "20 - Customer/Partner" },
                    { "id": 15, "name": "Phase find bug", "value": ["05R - Review Detail Design", "UT"] },
                    { "id": 19, "name": "Empty", "value": null }
                ],
                "attachments": [
                    {
                        "id": 50,
                        "filename": "error.log",
                        "filesize": 1234,
                        "content_type": "text/plain",
                        "description": "Server log",
                        "content_url": "https://redmine.local/attachments/download/50/error.log",
                        "author": { "id": 10, "name": "Alice" },
                        "created_on": "2026-12-20T08:05:00Z"
                    }
                ],
                "journals": [
                    {
                        "id": 900,
                        "user": { "id": 11, "name": "Bob" },
                        "notes": "Checking stacktrace now",
                        "created_on": "2026-12-21T08:30:00Z",
                        "private_notes": false,
                        "details": [
                            { "property": "attr", "name": "status_id", "old_value": "1", "new_value": "2" }
                        ]
                    }
                ],
                "relations": [
                    { "id": 7, "issue_id": 1001, "issue_to_id": 998, "relation_type": "relates" }
                ]
            }
        });

        let detail = parse_issue_detail(&raw).expect("parse_issue_detail failed");
        assert_eq!(detail.summary.id, 1001);
        assert_eq!(detail.summary.notes_count, Some(1));
        assert_eq!(detail.summary.custom_fields[0].value, "20 - Customer/Partner");
        assert_eq!(
            detail.summary.custom_fields[1].value,
            "05R - Review Detail Design, UT"
        );
        assert_eq!(detail.attachments.len(), 1);
        assert_eq!(detail.journals.len(), 1);
        assert_eq!(detail.relations.len(), 1);

        let discovered = discover_custom_fields_from_issues(&[detail.summary]);
        assert_eq!(discovered.len(), 3);
        assert_eq!(discovered[0].id, 12);
        assert_eq!(discovered[0].possible_values, vec!["20 - Customer/Partner"]);
        assert_eq!(discovered[1].id, 15);
        assert_eq!(
            discovered[1].possible_values,
            vec!["05R - Review Detail Design", "UT"]
        );
        assert_eq!(discovered[2].id, 19);
        assert!(discovered[2].possible_values.is_empty());
    }

    #[test]
    fn test_extract_projects_from_user_memberships() {
        let user_json = json!({
            "user": {
                "id": 5,
                "login": "dev1",
                "memberships": [
                    { "id": 1, "project": { "id": 10, "name": "Beta" } },
                    { "id": 2, "project": { "id": 2, "name": "Alpha" } },
                    { "id": 3, "project": { "id": 10, "name": "Beta" } }
                ]
            }
        });
        let projects = extract_projects_from_user_memberships(&user_json);
        assert_eq!(projects.len(), 2);
        assert_eq!(projects[0].name, "Alpha");
        assert_eq!(projects[1].name, "Beta");
    }

    #[test]
    fn test_clamp_batch_requests() {
        assert_eq!(clamp_batch_requests(None), 20);
        assert_eq!(clamp_batch_requests(Some(0)), 1);
        assert_eq!(clamp_batch_requests(Some(12)), 12);
        assert_eq!(clamp_batch_requests(Some(999)), 20);
    }

    #[test]
    fn test_build_xlsx_bytes_valid_zip_and_xml() {
        let sheets = vec![RedmineExcelSheet {
            name: "Phân loại bản chất".into(),
            headers: vec!["Phân loại".into(), "Số lượng".into(), "Tỷ lệ".into()],
            rows: vec![vec![
                "Thay đổi chỉ thị / Spec Change".into(),
                "12".into(),
                "24%".into(),
            ]],
        }];
        let bytes = build_xlsx_bytes(&sheets).expect("build_xlsx_bytes failed");
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).expect("invalid xlsx zip");
        assert!(archive.by_name("[Content_Types].xml").is_ok());
        assert!(archive.by_name("xl/workbook.xml").is_ok());
        let mut ws = archive.by_name("xl/worksheets/sheet1.xml").unwrap();
        let mut xml = String::new();
        std::io::Read::read_to_string(&mut ws, &mut xml).unwrap();
        assert!(xml.contains("Thay đổi chỉ thị / Spec Change"));
        assert!(xml.contains("<v>12</v>"));
    }
}
