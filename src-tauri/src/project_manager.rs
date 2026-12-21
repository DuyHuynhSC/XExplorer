//! Project Manager backend: DPAPI secrets, Excel import/export (WorkManagement
//! compatible), Oracle helpers and the project Cleanup pipeline.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use calamine::{open_workbook_auto, Data, Reader};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::archive_ops::compress_to_zip_sync;
use crate::ftp_cleaner::{dpapi_protect, dpapi_unprotect};

// ───────────────────────── State ─────────────────────────

pub struct ProjectManagerState {
    cancel: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
}

impl ProjectManagerState {
    pub fn new() -> Self {
        Self {
            cancel: Arc::new(AtomicBool::new(false)),
            running: Arc::new(AtomicBool::new(false)),
        }
    }
}

// ───────────────────────── DTOs ─────────────────────────

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectRow {
    pub no: String,
    pub project_name: String,
    pub description: String,
    pub source_folder: String,
    pub tns_name: String,
    pub host_server: String,
    pub service_name: String,
    pub port: String,
    pub db_users: String,
    pub tablespace: String,
    pub dba_username: String,
    pub dba_password: String,
    pub person_in_charge: String,
    pub notes: String,
    pub notes2: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OracleTarget {
    pub host_server: String,
    pub service_name: String,
    pub port: String,
    pub tns_name: String,
    pub dba_username: String,
    pub dba_password: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CleanupRequest {
    pub project_name: String,
    pub source_folder: String,
    pub target: OracleTarget,
    pub users: Vec<String>,
    pub tablespaces: Vec<String>,
    pub backup_root_directory: String,
    pub enable_backup_folder: bool,
    pub enable_backup_database: bool,
    pub enable_delete_folder: bool,
    pub enable_delete_users: bool,
    pub enable_delete_tablespace: bool,
    pub continue_without_backup: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CleanupProgress {
    percent: u32,
    step: String,
    message: String,
    is_error: bool,
    done: bool,
    success: bool,
    backup_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OracleClientStatus {
    pub available: bool,
    pub message: String,
}

// ───────────────────────── Secrets ─────────────────────────

#[tauri::command]
pub fn project_protect_secret(plain: String) -> Result<String, String> {
    if plain.is_empty() {
        return Ok(String::new());
    }
    dpapi_protect(&plain)
}

// ───────────────────────── Helpers ─────────────────────────

/// Fold Vietnamese diacritics and lowercase for header matching.
pub fn fold_header(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        let c = ch.to_lowercase().next().unwrap_or(ch);
        let m = match c {
            'à' | 'á' | 'ạ' | 'ả' | 'ã' | 'â' | 'ầ' | 'ấ' | 'ậ' | 'ẩ' | 'ẫ' | 'ă' | 'ằ' | 'ắ'
            | 'ặ' | 'ẳ' | 'ẵ' => 'a',
            'è' | 'é' | 'ẹ' | 'ẻ' | 'ẽ' | 'ê' | 'ề' | 'ế' | 'ệ' | 'ể' | 'ễ' => 'e',
            'ì' | 'í' | 'ị' | 'ỉ' | 'ĩ' => 'i',
            'ò' | 'ó' | 'ọ' | 'ỏ' | 'õ' | 'ô' | 'ồ' | 'ố' | 'ộ' | 'ổ' | 'ỗ' | 'ơ' | 'ờ' | 'ớ'
            | 'ợ' | 'ở' | 'ỡ' => 'o',
            'ù' | 'ú' | 'ụ' | 'ủ' | 'ũ' | 'ư' | 'ừ' | 'ứ' | 'ự' | 'ử' | 'ữ' => 'u',
            'ỳ' | 'ý' | 'ỵ' | 'ỷ' | 'ỹ' => 'y',
            'đ' => 'd',
            '_' | '-' | '/' | '.' | ':' | '(' | ')' => ' ',
            other => other,
        };
        out.push(m);
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Map a (folded) header to a ProjectRow field key. Returns None when unknown.
pub fn map_header(raw: &str) -> Option<&'static str> {
    let n = fold_header(raw);
    if n.is_empty() {
        return None;
    }
    let has = |s: &str| n.contains(s);
    if has("ghi chu 2") || has("notes 2") {
        return Some("notes2");
    }
    if n == "no" || n == "stt" || n == "ma" {
        return Some("no");
    }
    if n == "project"
        || has("ten du an")
        || n == "du an"
        || n == "project name"
        || n == "projectname"
    {
        return Some("projectName");
    }
    if has("giai thich") || has("description") || n == "mo ta" || has("version") {
        return Some("description");
    }
    if has("source") || has("thu muc") || has("folder") {
        return Some("sourceFolder");
    }
    if has("dba password") || has("mat khau dba") || has("dba pass") {
        return Some("dbaPassword");
    }
    if has("dba user") || has("tai khoan dba") || has("admin user") || n == "dba" {
        return Some("dbaUsername");
    }
    if has("tns") {
        return Some("tnsName");
    }
    if has("host") || n == "ip" || has("may ao") || has("server") {
        return Some("hostServer");
    }
    if has("service") || n == "sid" || has("database name") {
        return Some("serviceName");
    }
    if n == "port" || n == "cong" {
        return Some("port");
    }
    if has("tablespace") {
        return Some("tablespace");
    }
    if has("user") && (has("db") || has("nguoi dung") || n == "user") {
        return Some("dbUsers");
    }
    if has("nguoi phu trach")
        || has("person in charge")
        || has("tester")
        || has("pic")
        || has("nguoi kt")
    {
        return Some("personInCharge");
    }
    if has("ghi chu") || has("notes") {
        return Some("notes");
    }
    None
}

fn set_field(row: &mut ProjectRow, key: &str, val: String) {
    match key {
        "no" => row.no = val,
        "projectName" => row.project_name = val,
        "description" => row.description = val,
        "sourceFolder" => row.source_folder = val,
        "tnsName" => row.tns_name = val,
        "hostServer" => row.host_server = val,
        "serviceName" => row.service_name = val,
        "port" => row.port = val,
        "dbUsers" => row.db_users = val,
        "tablespace" => row.tablespace = val,
        "dbaUsername" => row.dba_username = val,
        "dbaPassword" => row.dba_password = val,
        "personInCharge" => row.person_in_charge = val,
        "notes" => row.notes = val,
        "notes2" => row.notes2 = val,
        _ => {}
    }
}

fn cell_to_string(c: &Data) -> String {
    match c {
        Data::Empty => String::new(),
        Data::String(s) => s.trim().to_string(),
        Data::Float(f) => {
            if f.fract() == 0.0 {
                format!("{}", *f as i64)
            } else {
                f.to_string()
            }
        }
        Data::Int(i) => i.to_string(),
        Data::Bool(b) => b.to_string(),
        other => other.to_string().trim().to_string(),
    }
}

// ───────────────────────── Excel ─────────────────────────

fn parse_rows(rows: &[Vec<String>]) -> Result<Vec<ProjectRow>, String> {
    // Find the header row within the first 10 rows: must map a project-name column.
    let mut header_idx: Option<usize> = None;
    for (i, r) in rows.iter().take(10).enumerate() {
        if r.iter().any(|c| map_header(c) == Some("projectName")) {
            header_idx = Some(i);
            break;
        }
    }
    let Some(hi) = header_idx else {
        return Err(
            "Không tìm thấy dòng tiêu đề có cột 'Project' / 'Tên dự án' trong file Excel."
                .to_string(),
        );
    };
    let mapping: Vec<Option<&'static str>> = rows[hi].iter().map(|c| map_header(c)).collect();
    let mut out = Vec::new();
    for r in rows.iter().skip(hi + 1) {
        let mut row = ProjectRow::default();
        for (ci, key) in mapping.iter().enumerate() {
            if let (Some(k), Some(v)) = (key, r.get(ci)) {
                // First mapped column wins when duplicates exist.
                let existing_empty = match *k {
                    "projectName" => row.project_name.is_empty(),
                    _ => true,
                };
                if existing_empty && !v.is_empty() {
                    set_field(&mut row, k, v.clone());
                }
            }
        }
        if row.project_name.trim().is_empty() && row.source_folder.trim().is_empty() {
            continue;
        }
        if row.service_name.is_empty() {
            row.service_name = "ORCL".into();
        }
        if row.port.is_empty() {
            row.port = "1521".into();
        }
        if row.dba_username.is_empty() {
            row.dba_username = "SYSTEM".into();
        }
        out.push(row);
    }
    Ok(out)
}

#[tauri::command]
pub fn project_excel_import(file_path: String) -> Result<Vec<ProjectRow>, String> {
    if !Path::new(&file_path).exists() {
        return Err("Không tìm thấy file Excel.".to_string());
    }
    let mut wb = open_workbook_auto(&file_path).map_err(|e| format!("Lỗi đọc file Excel: {e}"))?;
    let names = wb.sheet_names().to_vec();
    let mut last_err = "File Excel không có dữ liệu.".to_string();
    for name in names {
        let Ok(range) = wb.worksheet_range(&name) else {
            continue;
        };
        let rows: Vec<Vec<String>> = range
            .rows()
            .map(|r| r.iter().map(cell_to_string).collect())
            .collect();
        match parse_rows(&rows) {
            Ok(v) if !v.is_empty() => return Ok(v),
            Ok(_) => {}
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

const EXPORT_HEADERS: [&str; 14] = [
    "No",
    "Project",
    "Giải thích thêm (Version - Mục đích)",
    "Source Folder",
    "tnsname",
    "Host Server",
    "Service Name",
    "Port",
    "DB Users",
    "Tablespace",
    "DBA User",
    "Người phụ trách",
    "Ghi chú",
    "Ghi chú 2",
];

fn write_sheet(path: &str, rows: &[ProjectRow]) -> Result<(), String> {
    use rust_xlsxwriter::{Format, Workbook};
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Projects").map_err(|e| e.to_string())?;
    let bold = Format::new().set_bold();
    ws.write_string_with_format(
        0,
        0,
        "DANH MỤC THÔNG TIN DỰ ÁN (DÒNG 1 NÀY SẼ BỎ QUA KHI IMPORT)",
        &bold,
    )
    .map_err(|e| e.to_string())?;
    for (c, h) in EXPORT_HEADERS.iter().enumerate() {
        ws.write_string_with_format(1, c as u16, *h, &bold)
            .map_err(|e| e.to_string())?;
    }
    for (i, r) in rows.iter().enumerate() {
        let vals = [
            &r.no,
            &r.project_name,
            &r.description,
            &r.source_folder,
            &r.tns_name,
            &r.host_server,
            &r.service_name,
            &r.port,
            &r.db_users,
            &r.tablespace,
            &r.dba_username,
            &r.person_in_charge,
            &r.notes,
            &r.notes2,
        ];
        for (c, v) in vals.iter().enumerate() {
            ws.write_string((i + 2) as u32, c as u16, v.as_str())
                .map_err(|e| e.to_string())?;
        }
    }
    ws.set_column_width_pixels(1, 200).ok();
    ws.set_column_width_pixels(3, 280).ok();
    wb.save(path).map_err(|e| format!("Không lưu được file Excel: {e}"))
}

/// Export projects. Passwords are intentionally never exported.
#[tauri::command]
pub fn project_excel_export(file_path: String, rows: Vec<ProjectRow>) -> Result<(), String> {
    write_sheet(&file_path, &rows)
}

#[tauri::command]
pub fn project_excel_template(file_path: String) -> Result<(), String> {
    let sample = ProjectRow {
        no: "1".into(),
        project_name: "Demo".into(),
        description: "v1.0 - Demo".into(),
        source_folder: "D:\\Source\\Demo".into(),
        host_server: "192.168.1.10".into(),
        service_name: "ORCL".into(),
        port: "1521".into(),
        db_users: "DEMO_USER".into(),
        tablespace: "DEMO_TS".into(),
        dba_username: "SYSTEM".into(),
        ..Default::default()
    };
    write_sheet(&file_path, &[sample])
}

// ───────────────────────── Oracle ─────────────────────────

fn valid_ident(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$' || c == '#')
}

fn quote_ident(s: &str) -> Result<String, String> {
    if !valid_ident(s) {
        return Err(format!("Tên đối tượng Oracle không hợp lệ: '{s}'"));
    }
    Ok(format!("\"{}\"", s.to_uppercase()))
}

fn connect_string(t: &OracleTarget) -> Result<String, String> {
    if !t.host_server.trim().is_empty() {
        let port = if t.port.trim().is_empty() { "1521" } else { t.port.trim() };
        let svc = if t.service_name.trim().is_empty() { "ORCL" } else { t.service_name.trim() };
        Ok(format!("//{}:{}/{}", t.host_server.trim(), port, svc))
    } else if !t.tns_name.trim().is_empty() {
        Ok(t.tns_name.trim().to_string())
    } else {
        Err("Thiếu Host Server hoặc TNS name.".to_string())
    }
}

fn oracle_connect(t: &OracleTarget) -> Result<oracle::Connection, String> {
    let user = if t.dba_username.trim().is_empty() { "SYSTEM" } else { t.dba_username.trim() };
    let pass = dpapi_unprotect(&t.dba_password)?;
    let cs = connect_string(t)?;
    let mut c = oracle::Connector::new(user, pass, cs);
    if user.eq_ignore_ascii_case("sys") {
        c.privilege(oracle::Privilege::Sysdba);
    }
    c.connect().map_err(|e| format!("Kết nối Oracle thất bại: {e}"))
}

#[tauri::command]
pub fn oracle_check_client() -> OracleClientStatus {
    match oracle::Version::client() {
        Ok(v) => OracleClientStatus {
            available: true,
            message: format!("Oracle Client {v}"),
        },
        Err(e) => OracleClientStatus {
            available: false,
            message: format!(
                "Không tải được Oracle Instant Client (64-bit, cần có trong PATH): {e}"
            ),
        },
    }
}

#[tauri::command]
pub async fn oracle_test_connection(target: OracleTarget) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let conn = oracle_connect(&target)?;
        let v = conn
            .query_row_as::<String>("SELECT banner FROM v$version WHERE ROWNUM = 1", &[])
            .unwrap_or_else(|_| "Oracle".to_string());
        Ok(format!("Kết nối thành công: {v}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Which of the requested users / tablespaces actually exist on the server.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OracleObjects {
    pub users: Vec<String>,
    pub tablespaces: Vec<String>,
}

#[tauri::command]
pub async fn oracle_find_objects(
    target: OracleTarget,
    users: Vec<String>,
    tablespaces: Vec<String>,
) -> Result<OracleObjects, String> {
    tokio::task::spawn_blocking(move || {
        let conn = oracle_connect(&target)?;
        let mut found_users = Vec::new();
        for u in users.iter().filter(|u| valid_ident(u)) {
            let n: i64 = conn
                .query_row_as::<i64>(
                    "SELECT COUNT(*) FROM all_users WHERE username = :1",
                    &[&u.to_uppercase()],
                )
                .map_err(|e| e.to_string())?;
            if n > 0 {
                found_users.push(u.to_uppercase());
            }
        }
        let mut found_ts = Vec::new();
        for t in tablespaces.iter().filter(|t| valid_ident(t)) {
            let n: i64 = conn
                .query_row_as::<i64>(
                    "SELECT COUNT(*) FROM dba_tablespaces WHERE tablespace_name = :1",
                    &[&t.to_uppercase()],
                )
                .map_err(|e| e.to_string())?;
            if n > 0 {
                found_ts.push(t.to_uppercase());
            }
        }
        Ok(OracleObjects {
            users: found_users,
            tablespaces: found_ts,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

// ───────────────────────── Cleanup ─────────────────────────

struct Reporter {
    app: AppHandle,
    log: Vec<String>,
    backup_dir: String,
}

impl Reporter {
    fn emit(&mut self, percent: u32, step: &str, msg: &str, is_error: bool) {
        let line = format!(
            "[{}] [{}] {}",
            chrono::Local::now().format("%H:%M:%S"),
            step,
            msg
        );
        self.log.push(line);
        let _ = self.app.emit(
            "project-cleanup-progress",
            CleanupProgress {
                percent,
                step: step.to_string(),
                message: msg.to_string(),
                is_error,
                done: false,
                success: false,
                backup_dir: self.backup_dir.clone(),
            },
        );
    }

    fn finish(&mut self, success: bool, msg: &str) {
        self.log.push(format!("[DONE] {msg}"));
        let _ = self.app.emit(
            "project-cleanup-progress",
            CleanupProgress {
                percent: 100,
                step: "done".into(),
                message: msg.to_string(),
                is_error: !success,
                done: true,
                success,
                backup_dir: self.backup_dir.clone(),
            },
        );
        if !self.backup_dir.is_empty() {
            let p = Path::new(&self.backup_dir).join("cleanup.log");
            let _ = fs::write(p, self.log.join("\r\n"));
        }
    }
}

fn sanitize_file_name(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '_' } else { c })
        .collect();
    let t = cleaned.trim().trim_matches('.').to_string();
    if t.is_empty() { "project".into() } else { t }
}

/// Refuse to delete drive roots, very shallow paths or system directories.
pub fn is_safe_to_delete(path: &Path) -> bool {
    let comps: Vec<_> = path.components().collect();
    if comps.len() < 3 {
        return false; // e.g. "C:\" or "C:\Windows"
    }
    let lower = path.to_string_lossy().to_lowercase().replace('/', "\\");
    let forbidden = [
        "c:\\windows",
        "c:\\program files",
        "c:\\program files (x86)",
        "c:\\users",
        "c:\\programdata",
    ];
    !forbidden.iter().any(|f| lower == *f)
}

fn find_tool(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|d| d.join(name))
        .find(|p| p.is_file())
}

fn run_expdp(
    target: &OracleTarget,
    users: &[String],
    dmp_name: &str,
    rep: &mut Reporter,
) -> Result<bool, String> {
    let (tool, is_dp) = if let Some(p) = find_tool("expdp.exe") {
        (p, true)
    } else if let Some(p) = find_tool("exp.exe") {
        (p, false)
    } else {
        return Ok(false);
    };
    let user = if target.dba_username.trim().is_empty() { "SYSTEM" } else { target.dba_username.trim() };
    let pass = dpapi_unprotect(&target.dba_password)?;
    let cs = connect_string(target)?;
    let cs = cs.trim_start_matches("//").to_string();
    let conn_arg = if user.eq_ignore_ascii_case("sys") {
        format!("{user}/{pass}@{cs} as sysdba")
    } else {
        format!("{user}/{pass}@{cs}")
    };
    let schemas = users.iter().map(|u| u.to_uppercase()).collect::<Vec<_>>().join(",");
    let mut cmd = std::process::Command::new(&tool);
    cmd.arg(&conn_arg);
    if is_dp {
        cmd.arg(format!("SCHEMAS={schemas}"))
            .arg("DIRECTORY=DATA_PUMP_DIR")
            .arg(format!("DUMPFILE={dmp_name}.dmp"));
        rep.emit(
            35,
            "backup-db",
            "expdp ghi file dump vào DATA_PUMP_DIR trên SERVER Oracle (không phải máy này).",
            false,
        );
    } else {
        cmd.arg(format!("OWNER={schemas}")).arg(format!("FILE={dmp_name}.dmp"));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    rep.emit(32, "backup-db", &format!("Chạy {}...", tool.display()), false);
    let out = cmd.output().map_err(|e| format!("Không chạy được export: {e}"))?;
    if out.status.success() {
        Ok(true)
    } else {
        let tail = String::from_utf8_lossy(&out.stdout);
        let tail: String = tail.lines().rev().take(3).collect::<Vec<_>>().join(" | ");
        Err(format!("Export thoát với mã {:?}: {tail}", out.status.code()))
    }
}

fn backup_ddl(
    target: &OracleTarget,
    users: &[String],
    tablespaces: &[String],
    out_file: &Path,
    rep: &mut Reporter,
) -> Result<(), String> {
    let conn = oracle_connect(target)?;
    let mut sql = String::new();
    for ts in tablespaces.iter().filter(|t| valid_ident(t)) {
        match conn.query_row_as::<String>(
            "SELECT DBMS_METADATA.GET_DDL('TABLESPACE', :1) FROM dual",
            &[&ts.to_uppercase()],
        ) {
            Ok(d) => sql.push_str(&format!("-- TABLESPACE {ts}\n{d};\n\n")),
            Err(e) => rep.emit(40, "backup-db", &format!("Bỏ qua DDL tablespace {ts}: {e}"), true),
        }
    }
    for u in users.iter().filter(|u| valid_ident(u)) {
        let uu = u.to_uppercase();
        match conn.query_row_as::<String>(
            "SELECT DBMS_METADATA.GET_DDL('USER', :1) FROM dual",
            &[&uu],
        ) {
            Ok(d) => sql.push_str(&format!("-- USER {uu}\n{d};\n\n")),
            Err(e) => rep.emit(42, "backup-db", &format!("Bỏ qua DDL user {uu}: {e}"), true),
        }
        for (kind, view) in [
            ("TABLE", "all_tables"),
            ("VIEW", "all_views"),
            ("SEQUENCE", "all_sequences"),
        ] {
            let name_col = match kind {
                "TABLE" => "table_name",
                "VIEW" => "view_name",
                _ => "sequence_name",
            };
            let owner_col = if kind == "SEQUENCE" { "sequence_owner" } else { "owner" };
            let q = format!(
                "SELECT {name_col} FROM {view} WHERE {owner_col} = :1 ORDER BY {name_col}"
            );
            let names: Vec<String> = match conn.query_as::<String>(&q, &[&uu]) {
                Ok(rows) => rows.filter_map(|r| r.ok()).collect(),
                Err(e) => {
                    rep.emit(44, "backup-db", &format!("Không liệt kê {kind} của {uu}: {e}"), true);
                    continue;
                }
            };
            for n in names {
                match conn.query_row_as::<String>(
                    "SELECT DBMS_METADATA.GET_DDL(:1, :2, :3) FROM dual",
                    &[&kind, &n, &uu],
                ) {
                    Ok(d) => sql.push_str(&format!("{d};\n\n")),
                    Err(e) => rep.emit(
                        45,
                        "backup-db",
                        &format!("Bỏ qua DDL {kind} {uu}.{n}: {e}"),
                        true,
                    ),
                }
            }
        }
    }
    if sql.trim().is_empty() {
        return Err("Không trích xuất được DDL nào.".to_string());
    }
    fs::write(out_file, sql).map_err(|e| format!("Không ghi được file DDL: {e}"))
}

fn run_cleanup(
    app: AppHandle,
    req: CleanupRequest,
    cancel: Arc<AtomicBool>,
) -> Result<String, String> {
    let ts = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
    let proj = sanitize_file_name(&req.project_name);
    let mut rep = Reporter { app, log: Vec::new(), backup_dir: String::new() };

    let needs_backup = (req.enable_backup_folder && !req.source_folder.trim().is_empty())
        || (req.enable_backup_database && !req.users.is_empty());
    let mut backup_dir = PathBuf::new();
    if needs_backup {
        if req.backup_root_directory.trim().is_empty() {
            return Err("Chưa cấu hình thư mục Backup Root.".to_string());
        }
        backup_dir = Path::new(req.backup_root_directory.trim()).join(format!("{proj}_{ts}"));
        fs::create_dir_all(&backup_dir)
            .map_err(|e| format!("Không tạo được thư mục backup: {e}"))?;
        rep.backup_dir = backup_dir.to_string_lossy().to_string();
    }

    let check_cancel = |rep: &mut Reporter| -> Result<(), String> {
        if cancel.load(Ordering::SeqCst) {
            rep.emit(0, "cancel", "Đã hủy theo yêu cầu.", true);
            return Err("Đã hủy.".to_string());
        }
        Ok(())
    };

    let mut backup_failed = false;

    // 1. Backup folder
    if req.enable_backup_folder {
        check_cancel(&mut rep)?;
        let src = Path::new(req.source_folder.trim());
        if req.source_folder.trim().is_empty() || !src.is_dir() {
            rep.emit(
                5,
                "backup-folder",
                &format!("Thư mục source không tồn tại, bỏ qua nén: '{}'", req.source_folder),
                true,
            );
        } else {
            let zip_path = backup_dir.join(format!("Source_{proj}_{ts}.zip"));
            rep.emit(10, "backup-folder", &format!("Đang nén '{}'...", src.display()), false);
            match compress_to_zip_sync(&[src.to_string_lossy().to_string()], &zip_path, |_, _, _| {}) {
                Ok(_) => {
                    let mb = fs::metadata(&zip_path).map(|m| m.len()).unwrap_or(0) as f64 / 1_048_576.0;
                    rep.emit(25, "backup-folder", &format!("Đã nén xong ({mb:.2} MB)."), false);
                }
                Err(e) => {
                    backup_failed = true;
                    rep.emit(25, "backup-folder", &format!("Nén thất bại: {e}"), true);
                }
            }
        }
    }

    // 2. Backup database
    if req.enable_backup_database && !req.users.is_empty() {
        check_cancel(&mut rep)?;
        let dmp = format!("{proj}_{ts}");
        match run_expdp(&req.target, &req.users, &dmp, &mut rep) {
            Ok(true) => rep.emit(50, "backup-db", "Export hoàn tất.", false),
            other => {
                if let Err(e) = other {
                    rep.emit(35, "backup-db", &format!("Export lỗi: {e}. Chuyển sang trích xuất DDL."), true);
                } else {
                    rep.emit(35, "backup-db", "Không có expdp/exp trên máy. Chuyển sang trích xuất DDL.", false);
                }
                let f = backup_dir.join(format!("DDL_{proj}_{ts}.sql"));
                match backup_ddl(&req.target, &req.users, &req.tablespaces, &f, &mut rep) {
                    Ok(_) => rep.emit(50, "backup-db", &format!("Đã ghi DDL: {}", f.display()), false),
                    Err(e) => {
                        backup_failed = true;
                        rep.emit(50, "backup-db", &format!("Backup DB thất bại: {e}"), true);
                    }
                }
            }
        }
    }

    if backup_failed && !req.continue_without_backup {
        return Err("Backup thất bại — dừng lại, chưa xóa gì. (Có thể chọn 'tiếp tục dù backup lỗi'.)".to_string());
    }

    // 3. Delete folder
    if req.enable_delete_folder && !req.source_folder.trim().is_empty() {
        check_cancel(&mut rep)?;
        let src = PathBuf::from(req.source_folder.trim());
        if !src.exists() {
            rep.emit(60, "delete-folder", "Thư mục không tồn tại, bỏ qua.", false);
        } else if !is_safe_to_delete(&src) {
            return Err(format!("Từ chối xóa đường dẫn không an toàn: '{}'", src.display()));
        } else {
            rep.emit(60, "delete-folder", &format!("Đang xóa '{}'...", src.display()), false);
            fs::remove_dir_all(&src).map_err(|e| format!("Xóa thư mục thất bại: {e}"))?;
            rep.emit(70, "delete-folder", "Đã xóa thư mục source.", false);
        }
    }

    // 4. Drop users / tablespaces
    if (req.enable_delete_users && !req.users.is_empty())
        || (req.enable_delete_tablespace && !req.tablespaces.is_empty())
    {
        check_cancel(&mut rep)?;
        // Validate every identifier before touching the DB.
        for n in req.users.iter().chain(req.tablespaces.iter()) {
            if !valid_ident(n) {
                return Err(format!("Tên đối tượng Oracle không hợp lệ: '{n}'"));
            }
        }
        rep.emit(75, "oracle", "Đang kết nối Oracle...", false);
        let conn = oracle_connect(&req.target)?;
        if req.enable_delete_users {
            for u in &req.users {
                check_cancel(&mut rep)?;
                let uu = u.to_uppercase();
                let sessions: Vec<(i64, i64)> = conn
                    .query_as::<(i64, i64)>(
                        "SELECT sid, serial# FROM v$session WHERE username = :1",
                        &[&uu],
                    )
                    .map(|r| r.filter_map(|x| x.ok()).collect())
                    .unwrap_or_default();
                for (sid, serial) in sessions {
                    let _ = conn.execute(
                        &format!("ALTER SYSTEM KILL SESSION '{sid},{serial}' IMMEDIATE"),
                        &[],
                    );
                    rep.emit(80, "drop-user", &format!("Đã kill session {sid},{serial} của {uu}"), false);
                }
                match conn.execute(&format!("DROP USER {} CASCADE", quote_ident(u)?), &[]) {
                    Ok(_) => rep.emit(85, "drop-user", &format!("Đã DROP USER {uu}"), false),
                    Err(e) => rep.emit(85, "drop-user", &format!("DROP USER {uu} lỗi: {e}"), true),
                }
            }
        }
        if req.enable_delete_tablespace {
            for t in &req.tablespaces {
                check_cancel(&mut rep)?;
                let tt = t.to_uppercase();
                match conn.execute(
                    &format!(
                        "DROP TABLESPACE {} INCLUDING CONTENTS AND DATAFILES",
                        quote_ident(t)?
                    ),
                    &[],
                ) {
                    Ok(_) => rep.emit(95, "drop-tablespace", &format!("Đã DROP TABLESPACE {tt}"), false),
                    Err(e) => rep.emit(95, "drop-tablespace", &format!("DROP TABLESPACE {tt} lỗi: {e}"), true),
                }
            }
        }
    }

    let had_error = rep.log.iter().any(|l| l.contains("lỗi") || l.contains("thất bại"));
    rep.finish(
        !had_error,
        if had_error {
            "Hoàn tất nhưng có cảnh báo/lỗi. Xem nhật ký."
        } else {
            "Cleanup hoàn tất."
        },
    );
    Ok(rep.backup_dir.clone())
}

#[tauri::command]
pub async fn project_cleanup_start(
    app: AppHandle,
    state: State<'_, ProjectManagerState>,
    request: CleanupRequest,
) -> Result<(), String> {
    if state.running.swap(true, Ordering::SeqCst) {
        return Err("Đang có một tiến trình Cleanup khác chạy.".to_string());
    }
    state.cancel.store(false, Ordering::SeqCst);
    let cancel = state.cancel.clone();
    let running = state.running.clone();
    let app2 = app.clone();
    tokio::task::spawn_blocking(move || {
        let res = run_cleanup(app2.clone(), request, cancel);
        if let Err(e) = res {
            let _ = app2.emit(
                "project-cleanup-progress",
                CleanupProgress {
                    percent: 100,
                    step: "error".into(),
                    message: e,
                    is_error: true,
                    done: true,
                    success: false,
                    backup_dir: String::new(),
                },
            );
        }
        running.store(false, Ordering::SeqCst);
    });
    Ok(())
}

#[tauri::command]
pub fn project_cleanup_cancel(state: State<'_, ProjectManagerState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn header_mapping_aliases() {
        assert_eq!(map_header("STT"), Some("no"));
        assert_eq!(map_header("Tên Dự Án"), Some("projectName"));
        assert_eq!(map_header("Project"), Some("projectName"));
        assert_eq!(map_header("DBA User"), Some("dbaUsername"));
        assert_eq!(map_header("DBA Password"), Some("dbaPassword"));
        assert_eq!(map_header("DB Users"), Some("dbUsers"));
        assert_eq!(map_header("Ghi chú 2"), Some("notes2"));
        assert_eq!(map_header("Ghi chú"), Some("notes"));
        assert_eq!(map_header("Người phụ trách"), Some("personInCharge"));
        assert_eq!(map_header("Service Name"), Some("serviceName"));
        assert_eq!(map_header("Xyz"), None);
    }

    #[test]
    fn parse_rows_skips_title_and_applies_defaults() {
        let rows = vec![
            vec!["TITLE".to_string()],
            vec!["No".into(), "Project".into(), "Port".into()],
            vec!["1".into(), "Alpha".into(), "".into()],
            vec!["".into(), "".into(), "".into()],
        ];
        let out = parse_rows(&rows).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].project_name, "Alpha");
        assert_eq!(out[0].port, "1521");
        assert_eq!(out[0].service_name, "ORCL");
        assert_eq!(out[0].dba_username, "SYSTEM");
    }

    #[test]
    fn ident_validation_and_safe_delete() {
        assert!(valid_ident("USER_1$"));
        assert!(!valid_ident("a; DROP"));
        assert!(quote_ident("x\"y").is_err());
        assert!(!is_safe_to_delete(Path::new("C:\\")));
        assert!(!is_safe_to_delete(Path::new("C:\\Windows")));
        assert!(is_safe_to_delete(Path::new("D:\\Source\\Proj")));
    }
}
