use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub extension: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified_ms: i64,
    pub created_ms: i64,
    pub is_hidden: bool,
    pub is_system: bool,
    pub is_readonly: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DriveInfo {
    pub name: String,
    pub mount_point: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub file_system: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuickAccessItem {
    pub name: String,
    pub path: String,
    pub icon: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilePreview {
    pub kind: String, // "text" | "binary" | "too_large" | "error"
    pub content: Option<String>,
    pub truncated: bool,
    pub total_bytes: u64,
    pub line_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExcelSheetPreview {
    pub name: String,
    pub rows: Vec<Vec<String>>,
    pub total_rows: usize,
    pub total_cols: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OfficePreview {
    pub kind: String, // "excel" | "word" | "too_large" | "error"
    pub total_bytes: u64,
    pub sheets: Vec<ExcelSheetPreview>,
    pub markdown: Option<String>,
    pub ai_text: Option<String>,
    pub truncated: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderStats {
    pub files: usize,
    pub folders: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeepSearchCriteria {
    pub query: String,
    pub mode: String, // "substring" | "glob" | "regex"
    pub extensions: Vec<String>,
    pub exclude_extensions: Vec<String>,
    pub exclude_terms: Vec<String>,
    pub min_size: Option<u64>,
    pub max_size: Option<u64>,
    pub modified_after_ms: Option<i64>,
    pub modified_before_ms: Option<i64>,
    pub kind_filter: Option<String>, // "folder" | "file" | "image" | "video" | "audio" | "document" | "code" | "archive" | "executable"
    pub include_hidden: bool,
    pub include_system: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchBatchPayload {
    pub search_id: String,
    pub entries: Vec<FileEntry>,
    pub done: bool,
    pub scanned_count: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileOpProgress {
    pub op_id: String,
    pub kind: String,
    pub current_item: String,
    pub completed: usize,
    pub total: usize,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum ContextMenuResult {
    None,
    HandledByShell,
    OpenFolder { path: String },
    OpenInNewTab { path: String },
    OpenInSplitPane { path: String },
    Rename { path: String },
    QuickPreview { path: String },
    AssignTag { paths: Vec<String> },
    CompareFolders,
    SelectCompareLeft { path: String },
    FallbackNeeded,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CompareMenuOptions {
    pub compare_label: Option<String>,
    pub select_left_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanupItem {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified_ms: i64,
    pub is_dir: bool,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanupCategory {
    pub id: String,
    pub title: String,
    pub description: String,
    pub group: String,  // "system" | "dev" | "apps" | "user"
    pub safety: String, // "safe" | "review"
    pub total_bytes: u64,
    pub file_count: usize,
    pub items: Vec<CleanupItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiskFolderNode {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub file_count: usize,
    pub percentage: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LargestFileItem {
    pub name: String,
    pub path: String,
    pub extension: String,
    pub size: u64,
    pub modified_ms: i64,
    pub safety: String, // "safe" | "review" | "protected"
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CategoryUsage {
    pub category: String,
    pub label: String,
    pub bytes: u64,
    pub file_count: usize,
    pub percentage: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiskAnalysisProgress {
    pub analysis_id: String,
    pub scanned_files: usize,
    pub scanned_bytes: u64,
    pub current_path: String,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiskAnalysisReport {
    pub analysis_id: String,
    pub root_path: String,
    pub total_bytes: u64,
    pub total_files: usize,
    pub total_folders: usize,
    pub top_folders: Vec<DiskFolderNode>,
    pub largest_files: Vec<LargestFileItem>,
    pub category_breakdown: Vec<CategoryUsage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanupProgress {
    pub cleanup_id: String,
    pub phase: String,        // "preparing" | "deleting" | "done" | "cancelled"
    pub action: String,       // "scan" | "recycle_bin" | "remove_file" | "remove_dir" | "skip" | "info"
    pub current_path: String,
    pub completed: usize,
    pub total: usize,
    pub deleted_count: usize,
    pub freed_bytes: u64,
    pub skipped_count: usize,
    pub message: String,
    pub level: String,        // "info" | "success" | "warn" | "error"
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanupResult {
    pub deleted_count: usize,
    pub freed_bytes: u64,
    pub skipped: Vec<String>,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppUpdateItem {
    pub name: String,
    pub id: String,
    pub current_version: String,
    pub available_version: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppUpdatesReport {
    pub winget_available: bool,
    pub updates: Vec<AppUpdateItem>,
    pub checked_at_ms: i64,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppUpgradeProgress {
    pub app_id: String,
    pub status: String, // "running" | "success" | "failed"
    pub message: String,
    pub completed: usize,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DriverUpdateItem {
    pub title: String,
    pub driver_class: String,
    pub manufacturer: String,
    pub model: String,
    pub date: String,
    pub size_bytes: u64,
    pub is_mandatory: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledDriverItem {
    pub device_name: String,
    pub device_class: String,
    pub manufacturer: String,
    pub driver_version: String,
    pub driver_date: String,
    pub is_old: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DriverReport {
    pub available_updates: Vec<DriverUpdateItem>,
    pub installed_drivers: Vec<InstalledDriverItem>,
    pub checked_at_ms: i64,
    pub update_check_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderSizeUpdate {
    pub request_id: String,
    pub path: String,
    pub size: u64,
}

fn default_ai_provider() -> String {
    "openai_compatible".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiConfig {
    #[serde(default = "default_ai_provider")]
    pub provider: String, // "openai_compatible" | "gemini" | "claude"
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub temperature: f32,
    pub max_chars: usize,
    pub proxy_mode: String, // "direct" | "system" | "custom"
    pub proxy_url: String,
    pub ignore_tls_errors: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiStreamChunk {
    pub request_id: String,
    pub delta: String,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiFilterSuggestion {
    pub query: Option<String>,
    pub mode: Option<String>,
    pub category: Option<String>,
    pub min_size: Option<u64>,
    pub max_size: Option<u64>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    #[serde(default)]
    pub date_preset: Option<String>,
    pub deep_search: Option<bool>,
    #[serde(default)]
    pub files_only: Option<bool>,
    pub explanation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowsIntegrationStatus {
    pub autostart_enabled: bool,
    pub explorer_context_menu_enabled: bool,
    pub global_hotkey_enabled: bool,
    pub global_hotkey: String,
    pub exe_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderDiffOptions {
    pub recursive: bool,
    pub include_hidden: bool,
    pub compare_mode: String, // "content" | "quick"
    pub ignore_patterns: Vec<String>,
    #[serde(default)]
    pub fuzzy_match_names: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderDiffEntry {
    pub rel_path: String,
    pub name: String,
    pub extension: String,
    pub status: String, // "modified" | "left_only" | "right_only" | "identical"
    pub left_path: Option<String>,
    pub right_path: Option<String>,
    pub left_size: Option<u64>,
    pub right_size: Option<u64>,
    pub left_modified_ms: Option<i64>,
    pub right_modified_ms: Option<i64>,
    #[serde(default)]
    pub right_name: Option<String>,
    #[serde(default)]
    pub right_rel_path: Option<String>,
    #[serde(default)]
    pub fuzzy_score: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderDiffSummary {
    pub total: usize,
    pub modified: usize,
    pub left_only: usize,
    pub right_only: usize,
    pub identical: usize,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderDiffReport {
    pub left_dir: String,
    pub right_dir: String,
    pub summary: FolderDiffSummary,
    pub entries: Vec<FolderDiffEntry>,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderDiffProgress {
    pub scanned: usize,
    pub compared: usize,
    pub current_file: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffLine {
    pub kind: String, // "equal" | "added" | "removed"
    pub left_line: Option<usize>,
    pub right_line: Option<usize>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileDiffStats {
    pub added: usize,
    pub removed: usize,
    pub unchanged: usize,
    pub hunk_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileDiffResult {
    pub status: String, // "ok" | "binary" | "too_large" | "identical" | "error"
    pub message: Option<String>,
    pub left_size: u64,
    pub right_size: u64,
    pub left_encoding: Option<String>,
    pub right_encoding: Option<String>,
    pub stats: FileDiffStats,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncDiffItem {
    pub rel_path: String,
    pub src_path: String,
    pub dst_path: String,
    #[serde(default)]
    pub op: String, // "" | "copy" | "delete"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchRenameEntry {
    pub old_path: String,
    pub new_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchRenameResult {
    pub renamed: Vec<(String, String)>,
    pub failed: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncDiffResult {
    pub succeeded: Vec<String>,
    pub failed: Vec<(String, String)>,
}

// ── FTP Manager & Cleaner ──────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FtpSiteProfile {
    pub id: String,
    pub name: String,
    pub host: String,
    #[serde(default = "default_ftp_port")]
    pub port: u16,
    #[serde(default = "default_encryption_mode")]
    pub encryption_mode: String, // "Plain" | "Explicit" | "Implicit"
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String, // DPAPI encrypted ("ENC:DPAPI:...") on disk; plaintext in IPC or masked
    #[serde(default)]
    pub use_proxy: bool,
    #[serde(default)]
    pub proxy_host: String,
    #[serde(default = "default_proxy_port")]
    pub proxy_port: u16,
    #[serde(default)]
    pub proxy_user: String,
    #[serde(default)]
    pub proxy_password: String,
    #[serde(default)]
    pub remote_paths: Vec<String>,
    #[serde(default)]
    pub remote_path_retention_days: std::collections::HashMap<String, i32>,
    #[serde(default = "default_retention_days")]
    pub retention_days: i32,
    #[serde(default)]
    pub exclude_patterns: String,
    #[serde(default)]
    pub include_extensions: String,
    #[serde(default)]
    pub min_file_size_mb: f64,
    #[serde(default = "default_true")]
    pub enable_backup: bool,
    #[serde(default)]
    pub local_backup_path: String,
}

fn default_ftp_port() -> u16 {
    21
}
fn default_proxy_port() -> u16 {
    8080
}
fn default_encryption_mode() -> String {
    "Plain".to_string()
}
fn default_retention_days() -> i32 {
    1
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FtpFileCandidate {
    pub profile_id: String,
    pub profile_name: String,
    pub full_path: String,
    pub file_name: String,
    pub size: u64,
    pub size_mb: f64,
    pub modified_ms: i64,
    pub modified_display: String,
    pub retention_days: i32,
    pub status: String,
    pub is_selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FtpFolderEntry {
    pub name: String,
    pub full_path: String,
    pub has_children: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FtpProgressEvent {
    pub phase: String, // "scan" | "cleanup" | "test"
    pub profile_name: String,
    pub current: usize,
    pub total: usize,
    pub current_item: String,
    pub message: String,
    pub level: String, // "info" | "success" | "warn" | "error"
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FtpCleanupSummary {
    pub total_selected: usize,
    pub backed_up: usize,
    pub deleted: usize,
    pub failed: usize,
    pub skipped: usize,
    pub cancelled: bool,
    pub backup_session_dir: Option<String>,
    pub updated_statuses: Vec<(String, String, String)>, // (profile_id, full_path, new_status)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FtpRemoteEntry {
    pub name: String,
    pub full_path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_ms: i64,
    pub modified_display: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FtpDownloadItem {
    pub full_path: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FtpDownloadSummary {
    pub total_files: usize,
    pub downloaded: usize,
    pub skipped: usize,
    pub failed: usize,
    pub total_bytes: u64,
    pub cancelled: bool,
    pub local_dest_dir: String,
    pub errors: Vec<String>,
}

// ── App Uninstaller & Deep Clean ───────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledAppEntry {
    pub id: String,
    pub name: String,
    pub publisher: String,
    pub version: String,
    pub install_date: String,
    pub estimated_size_kb: u64,
    pub install_location: String,
    pub uninstall_string: String,
    pub quiet_uninstall_string: String,
    pub registry_key: String,
    pub source: String, // "win32" | "uwp" | "system_uwp"
    pub package_full_name: String,
    pub package_family_name: String,
    pub non_removable: bool,
    pub can_uninstall: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LeftoverItem {
    pub id: String,
    pub kind: String, // "folder" | "file" | "registry_key" | "registry_value"
    pub path: String,
    pub size_bytes: u64,
    pub confidence: String, // "high" | "medium"
    pub reason: String,
    pub is_selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UninstallProgressEvent {
    pub phase: String, // "list" | "uninstall" | "scan" | "clean"
    pub current: usize,
    pub total: usize,
    pub current_item: String,
    pub message: String,
    pub level: String, // "info" | "success" | "warn" | "error"
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeepCleanSummary {
    pub total_selected: usize,
    pub removed_files: usize,
    pub removed_registry: usize,
    pub failed: usize,
    pub cancelled: bool,
    pub reg_backup_path: Option<String>,
    pub errors: Vec<String>,
}

// ── DevKit Hub ──────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvVarEntry {
    pub name: String,
    pub value: String,
    pub scope: String, // "user" | "system"
    pub is_expand_sz: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvPathItem {
    pub raw: String,
    pub expanded: String,
    pub exists: bool,
    pub is_duplicate: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvSnapshot {
    pub user_vars: Vec<EnvVarEntry>,
    pub system_vars: Vec<EnvVarEntry>,
    pub user_path_items: Vec<EnvPathItem>,
    pub system_path_items: Vec<EnvPathItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvVarChange {
    pub name: String,
    pub value: Option<String>,
    pub is_expand_sz: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvSaveResult {
    pub scope: String,
    pub updated: usize,
    pub deleted: usize,
    pub backup_path: String,
    pub broadcasted: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupFileInfo {
    pub name: String,
    pub path: String,
    pub modified_display: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortEntry {
    pub protocol: String,
    pub local_address: String,
    pub local_port: u16,
    pub remote_address: String,
    pub state: String,
    pub pid: u32,
    pub process_name: String,
    pub executable_path: String,
    pub command_line: String,
    pub is_protected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HostsEntry {
    pub id: String,
    pub enabled: bool,
    pub ip: String,
    pub hostnames: String,
    pub comment: String,
    pub line_number: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HostsFileData {
    pub file_path: String,
    pub raw_content: String,
    pub entries: Vec<HostsEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HostsSaveResult {
    pub backup_path: String,
    pub dns_flushed: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HashResult {
    pub md5: String,
    pub sha1: String,
    pub sha256: String,
    pub sha512: String,
    pub byte_length: u64,
}

// ── Redmine AI Agent ────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineProfile {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub auth_mode: String, // "api_key" | "basic"
    pub api_key: String,
    pub username: String,
    pub password: String,
    pub default_project_id: String,
    pub proxy_mode: String, // "direct" | "system" | "custom"
    pub proxy_url: String,
    pub ignore_tls_errors: bool,
    pub linked_workspace_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineNamedRef {
    pub id: u64,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineProject {
    pub id: u64,
    pub identifier: String,
    pub name: String,
    pub parent_id: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineStatus {
    pub id: u64,
    pub name: String,
    pub is_closed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineCustomFieldDef {
    pub id: u64,
    pub name: String,
    pub field_format: String,
    pub multiple: bool,
    pub possible_values: Vec<String>,
    pub discovered: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineSavedQuery {
    pub id: u64,
    pub name: String,
    pub project_id: Option<u64>,
    pub is_public: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineMetadata {
    pub projects: Vec<RedmineProject>,
    pub trackers: Vec<RedmineNamedRef>,
    pub statuses: Vec<RedmineStatus>,
    pub priorities: Vec<RedmineNamedRef>,
    pub custom_fields: Vec<RedmineCustomFieldDef>,
    pub queries: Vec<RedmineSavedQuery>,
    pub current_user: Option<RedmineNamedRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineProjectContext {
    pub project_id: String,
    pub versions: Vec<RedmineNamedRef>,
    pub categories: Vec<RedmineNamedRef>,
    pub members: Vec<RedmineNamedRef>,
    pub discovered_custom_fields: Vec<RedmineCustomFieldDef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineCustomFieldValue {
    pub id: u64,
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineAttachment {
    pub id: u64,
    pub filename: String,
    pub filesize: u64,
    pub content_type: String,
    pub description: String,
    pub content_url: String,
    pub author: Option<String>,
    pub created_on: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineJournalDetail {
    pub property: String,
    pub name: String,
    pub old_value: Option<String>,
    pub new_value: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineJournal {
    pub id: u64,
    pub user: String,
    pub notes: String,
    pub created_on: String,
    pub private_notes: bool,
    pub details: Vec<RedmineJournalDetail>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineRelation {
    pub id: u64,
    pub issue_id: u64,
    pub issue_to_id: u64,
    pub relation_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineIssueSummary {
    pub id: u64,
    pub project: Option<RedmineNamedRef>,
    pub tracker: Option<RedmineNamedRef>,
    pub status: Option<RedmineNamedRef>,
    pub priority: Option<RedmineNamedRef>,
    pub author: Option<RedmineNamedRef>,
    pub assigned_to: Option<RedmineNamedRef>,
    pub category: Option<RedmineNamedRef>,
    pub fixed_version: Option<RedmineNamedRef>,
    pub subject: String,
    pub description: String,
    pub done_ratio: u32,
    pub created_on: String,
    pub updated_on: String,
    pub custom_fields: Vec<RedmineCustomFieldValue>,
    pub notes_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineIssueDetail {
    pub summary: RedmineIssueSummary,
    pub journals: Vec<RedmineJournal>,
    pub attachments: Vec<RedmineAttachment>,
    pub relations: Vec<RedmineRelation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineFilterRule {
    pub id: String,
    pub field: String,
    pub operator: String,
    pub values: Vec<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineFilterPreset {
    pub id: String,
    pub name: String,
    pub project_id: String,
    pub filters: Vec<RedmineFilterRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineIssueQuery {
    pub project_id: Option<String>,
    pub query_id: Option<u64>,
    pub search_text: Option<String>,
    pub filters: Vec<RedmineFilterRule>,
    pub sort: Option<String>,
    pub offset: usize,
    pub limit: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineIssueListResponse {
    pub issues: Vec<RedmineIssueSummary>,
    pub total_count: usize,
    pub offset: usize,
    pub limit: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineBatchFetchResult {
    pub issues: Vec<RedmineIssueSummary>,
    pub total_count: usize,
    pub requests_made: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineExcelSheet {
    pub name: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineAttachmentContent {
    pub filename: String,
    pub content_type: String,
    pub is_binary: bool,
    pub is_image: bool,
    pub text: Option<String>,
    pub truncated: bool,
    pub total_bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineAgentRequest {
    pub request_id: String,
    pub profile: RedmineProfile,
    pub ai_config: AiConfig,
    pub mode: String, // "analyze_bug" | "qa_assist" | "find_similar" | "summarize" | "batch_triage" | "chat"
    pub issue_id: Option<u64>,
    pub batch_issues: Vec<RedmineIssueSummary>,
    pub workspace_root: Option<String>,
    pub user_prompt: Option<String>,
    pub history: Vec<AiMessage>,
    pub max_steps: Option<usize>,
    #[serde(default)]
    pub previous_summary: Option<String>,
    #[serde(default)]
    pub already_analyzed_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedmineAgentEvent {
    pub request_id: String,
    pub kind: String, // "thinking" | "tool_call" | "tool_result" | "delta" | "done" | "error"
    pub step: usize,
    pub tool_name: Option<String>,
    pub tool_args: Option<String>,
    pub summary: Option<String>,
    pub content: String,
    pub error: Option<String>,
}
