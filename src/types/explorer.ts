export interface FileEntry {
  name: string;
  path: string;
  extension: string;
  is_dir: boolean;
  is_symlink: boolean;
  size: number;
  modified_ms: number;
  created_ms: number;
  is_hidden: boolean;
  is_system: boolean;
  is_readonly: boolean;
}

export interface DriveInfo {
  name: string;
  mount_point: string;
  total_bytes: number;
  available_bytes: number;
  file_system: string;
  kind: string;
}

export interface QuickAccessItem {
  name: string;
  path: string;
  icon: string;
}

export interface FilePreview {
  kind: 'text' | 'binary' | 'too_large' | 'error';
  content: string | null;
  truncated: boolean;
  total_bytes: number;
  line_count: number;
}

export interface ExcelSheetPreview {
  name: string;
  rows: string[][];
  total_rows: number;
  total_cols: number;
  truncated: boolean;
}

export interface OfficePreview {
  kind: 'excel' | 'word' | 'too_large' | 'error';
  total_bytes: number;
  sheets: ExcelSheetPreview[];
  markdown: string | null;
  ai_text: string | null;
  truncated: boolean;
  error: string | null;
}

export interface FolderStats {
  files: number;
  folders: number;
}

export type FilterMode = 'substring' | 'glob' | 'regex';

export type FileCategory =
  | 'all'
  | 'folder'
  | 'file'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'code'
  | 'archive'
  | 'executable';

export type DatePreset = 'all' | 'today' | '7d' | '30d' | '1y' | 'after_today';

export interface TagDefinition {
  id: string;
  name: string;
  color: string;
}

export type FileTagMap = Record<string, string[]>;

export interface FilterCriteria {
  query: string;
  mode: FilterMode;
  deepSearch: boolean;
  filesOnly?: boolean;
  category: FileCategory;
  minSize: number | null;
  maxSize: number | null;
  datePreset: DatePreset;
  dateFrom?: string | null;
  dateTo?: string | null;
  tagIds?: string[];
  includeHidden: boolean;
  includeSystem: boolean;
}

export interface FilterPreset {
  id: string;
  name: string;
  color: string;
  criteria: FilterCriteria;
}

export interface FilterHistoryItem {
  id: string;
  criteria: FilterCriteria;
  summary: string;
  lastUsedAt: number;
  useCount: number;
  aiPrompt?: string;
}

export type ViewMode = 'details' | 'grid';
export type SortField = 'name' | 'extension' | 'size' | 'modified' | 'type';
export type SortOrder = 'asc' | 'desc';

export interface TabState {
  id: string;
  path: string;
  title: string;
  customTitle?: string;
  history: string[];
  historyIndex: number;
  pinned: boolean;
  locked: boolean;
  viewMode: ViewMode;
  sortBy: SortField;
  sortOrder: SortOrder;
  filter: FilterCriteria;
  selectedPaths: string[];
}

export type SplitDirection = 'horizontal' | 'vertical';

export interface PaneNode {
  type: 'pane';
  id: string;
  tabs: TabState[];
  activeTabId: string;
}

export interface SplitNode {
  type: 'split';
  id: string;
  direction: SplitDirection;
  ratio: number;
  first: LayoutNode;
  second: LayoutNode;
}

export type LayoutNode = PaneNode | SplitNode;

export type LayoutPreset = 'single' | 'dual-v' | 'dual-h' | 'triple' | 'quad';

export interface WorkspaceSnapshot {
  layoutTree: LayoutNode;
  activePaneId: string;
  savedAt: number;
}

export type WorkspaceIconId =
  | 'bookmark'
  | 'briefcase'
  | 'code'
  | 'folder'
  | 'globe'
  | 'layers'
  | 'terminal'
  | 'sparkles';

export interface WorkspaceConfig {
  id: string;
  name: string;
  color?: string;
  icon?: WorkspaceIconId;
  layoutTree: LayoutNode;
  activePaneId: string;
  snapshot?: WorkspaceSnapshot;
  updatedAt: number;
}

export interface ClipboardState {
  mode: 'copy' | 'cut';
  paths: string[];
}

export interface DeepSearchCriteria {
  query: string;
  mode: FilterMode;
  extensions: string[];
  exclude_extensions: string[];
  exclude_terms: string[];
  min_size: number | null;
  max_size: number | null;
  modified_after_ms: number | null;
  modified_before_ms: number | null;
  kind_filter: string | null;
  include_hidden: boolean;
  include_system: boolean;
}

export interface SearchBatchPayload {
  search_id: string;
  entries: FileEntry[];
  done: boolean;
  scanned_count: number;
  error: string | null;
}

export interface FileOpProgress {
  op_id: string;
  kind: string;
  current_item: string;
  completed: number;
  total: number;
  done: boolean;
}

export interface CompareMenuOptions {
  compare_label?: string | null;
  select_left_label?: string | null;
}

export type ContextMenuResult =
  | { type: 'None' }
  | { type: 'HandledByShell' }
  | { type: 'OpenFolder'; path: string }
  | { type: 'OpenInNewTab'; path: string }
  | { type: 'OpenInSplitPane'; path: string }
  | { type: 'Rename'; path: string }
  | { type: 'QuickPreview'; path: string }
  | { type: 'AssignTag'; paths: string[] }
  | { type: 'CompareFolders' }
  | { type: 'SelectCompareLeft'; path: string }
  | { type: 'FallbackNeeded' };

export interface ToastItem {
  id: string;
  kind: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'info';
}

export type DevKitTabId = 'env' | 'ports' | 'hosts' | 'utils';

export type SystemSettingsTab =
  | 'display_ai'
  | 'windows'
  | 'disk_analyzer'
  | 'updater'
  | 'uninstaller';

export interface CleanupItem {
  path: string;
  name: string;
  size: number;
  modified_ms: number;
  is_dir: boolean;
  reason: string;
}

export interface CleanupCategory {
  id: string;
  title: string;
  description: string;
  group: 'system' | 'dev' | 'apps' | 'user' | string;
  safety: 'safe' | 'review' | string;
  total_bytes: number;
  file_count: number;
  items: CleanupItem[];
}

export interface DiskFolderNode {
  name: string;
  path: string;
  size: number;
  file_count: number;
  percentage: number;
}

export interface LargestFileItem {
  name: string;
  path: string;
  extension: string;
  size: number;
  modified_ms: number;
  safety: 'safe' | 'review' | 'protected' | string;
  reason: string;
}

export interface CategoryUsage {
  category: string;
  label: string;
  bytes: number;
  file_count: number;
  percentage: number;
}

export interface DiskAnalysisProgress {
  analysis_id: string;
  scanned_files: number;
  scanned_bytes: number;
  current_path: string;
  done: boolean;
  error: string | null;
}

export interface DiskAnalysisReport {
  analysis_id: string;
  root_path: string;
  total_bytes: number;
  total_files: number;
  total_folders: number;
  top_folders: DiskFolderNode[];
  largest_files: LargestFileItem[];
  category_breakdown: CategoryUsage[];
}

export interface CleanupProgress {
  cleanup_id: string;
  phase: 'preparing' | 'deleting' | 'done' | 'cancelled' | string;
  action: 'scan' | 'recycle_bin' | 'remove_file' | 'remove_dir' | 'skip' | 'info' | string;
  current_path: string;
  completed: number;
  total: number;
  deleted_count: number;
  freed_bytes: number;
  skipped_count: number;
  message: string;
  level: 'info' | 'success' | 'warn' | 'error' | string;
  done: boolean;
}

export interface CleanupResult {
  deleted_count: number;
  freed_bytes: number;
  skipped: string[];
  cancelled?: boolean;
}

export interface AppUpdateItem {
  name: string;
  id: string;
  current_version: string;
  available_version: string;
  source: string;
}

export interface AppUpdatesReport {
  winget_available: boolean;
  updates: AppUpdateItem[];
  checked_at_ms: number;
  note: string | null;
}

export interface AppUpgradeProgress {
  app_id: string;
  status: 'running' | 'success' | 'failed' | string;
  message: string;
  completed: number;
  total: number;
}

export interface DriverUpdateItem {
  title: string;
  driver_class: string;
  manufacturer: string;
  model: string;
  date: string;
  size_bytes: number;
  is_mandatory: boolean;
}

export interface InstalledDriverItem {
  device_name: string;
  device_class: string;
  manufacturer: string;
  driver_version: string;
  driver_date: string;
  is_old: boolean;
}

export interface DriverReport {
  available_updates: DriverUpdateItem[];
  installed_drivers: InstalledDriverItem[];
  checked_at_ms: number;
  update_check_error: string | null;
}

export interface FolderSizeUpdate {
  request_id: string;
  path: string;
  size: number;
}

export interface ColumnWidths {
  extension: number;
  size: number;
  modified: number;
  attrs: number;
}

export type AiProvider = 'openai_compatible' | 'gemini' | 'claude';
export type AiProxyMode = 'direct' | 'system' | 'custom';

export interface AiConfig {
  provider: AiProvider;
  base_url: string;
  api_key: string;
  model: string;
  temperature: number;
  max_chars: number;
  proxy_mode: AiProxyMode;
  proxy_url: string;
  ignore_tls_errors: boolean;
}

export interface AiProfile {
  id: string;
  name: string;
  config: AiConfig;
}

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiStreamChunk {
  request_id: string;
  delta: string;
  done: boolean;
  error: string | null;
}

export interface AiFilterSuggestion {
  query: string | null;
  mode: FilterMode | null;
  category: FileCategory | null;
  min_size: number | null;
  max_size: number | null;
  date_from: string | null;
  date_to: string | null;
  date_preset?: DatePreset | null;
  deep_search: boolean | null;
  files_only?: boolean | null;
  explanation: string;
}

export type FolderDiffStatus = 'modified' | 'left_only' | 'right_only' | 'identical';

export interface WindowsIntegrationStatus {
  autostart_enabled: boolean;
  explorer_context_menu_enabled: boolean;
  global_hotkey_enabled: boolean;
  global_hotkey: string;
  exe_path: string;
}

export interface FolderDiffOptions {
  recursive: boolean;
  include_hidden: boolean;
  compare_mode: 'content' | 'quick';
  ignore_patterns: string[];
  fuzzy_match_names?: boolean;
}

export interface FolderDiffEntry {
  rel_path: string;
  name: string;
  extension: string;
  status: FolderDiffStatus;
  left_path: string | null;
  right_path: string | null;
  left_size: number | null;
  right_size: number | null;
  left_modified_ms: number | null;
  right_modified_ms: number | null;
  right_name?: string | null;
  right_rel_path?: string | null;
  fuzzy_score?: number | null;
}

export interface FolderDiffSummary {
  total: number;
  modified: number;
  left_only: number;
  right_only: number;
  identical: number;
  duration_ms: number;
}

export interface FolderDiffReport {
  left_dir: string;
  right_dir: string;
  summary: FolderDiffSummary;
  entries: FolderDiffEntry[];
  cancelled: boolean;
}

export interface FolderDiffProgress {
  scanned: number;
  compared: number;
  current_file: string;
  done: boolean;
}

export interface DiffLine {
  kind: 'equal' | 'added' | 'removed';
  left_line: number | null;
  right_line: number | null;
  text: string;
}

export interface FileDiffStats {
  added: number;
  removed: number;
  unchanged: number;
  hunk_count: number;
}

export interface FileDiffResult {
  status: 'ok' | 'binary' | 'too_large' | 'identical' | 'error';
  message: string | null;
  left_size: number;
  right_size: number;
  left_encoding?: string | null;
  right_encoding?: string | null;
  stats: FileDiffStats;
  lines: DiffLine[];
}

export interface SyncDiffItem {
  rel_path: string;
  src_path: string;
  dst_path: string;
  op?: 'copy' | 'delete';
}

export interface BatchRenameEntry {
  old_path: string;
  new_name: string;
}

export interface BatchRenameResult {
  renamed: Array<[string, string]>;
  failed: Array<[string, string]>;
}

export interface SyncDiffResult {
  succeeded: string[];
  failed: Array<[string, string]>;
}

export interface FolderDiffHistoryItem {
  id: string;
  name?: string;
  leftDir: string;
  rightDir: string;
  recursive: boolean;
  includeHidden: boolean;
  compareMode: 'content' | 'quick';
  ignoreCommonDirs: boolean;
  ignoreWhitespace: boolean;
  fuzzyMatchNames?: boolean;
  pinned: boolean;
  lastComparedAt: number;
  lastSummary?: {
    total: number;
    modified: number;
    left_only: number;
    right_only: number;
    identical: number;
  };
}

export type FtpEncryptionMode = 'Plain' | 'Explicit' | 'Implicit';

export interface FtpSiteProfile {
  id: string;
  name: string;
  host: string;
  port: number;
  encryption_mode: FtpEncryptionMode;
  username: string;
  password: string;
  use_proxy: boolean;
  proxy_host: string;
  proxy_port: number;
  proxy_user: string;
  proxy_password: string;
  remote_paths: string[];
  remote_path_retention_days: Record<string, number>;
  retention_days: number;
  exclude_patterns: string;
  include_extensions: string;
  min_file_size_mb: number;
  enable_backup: boolean;
  local_backup_path: string;
}

export interface FtpFileCandidate {
  profile_id: string;
  profile_name: string;
  full_path: string;
  file_name: string;
  size: number;
  size_mb: number;
  modified_ms: number;
  modified_display: string;
  retention_days: number;
  status: string;
  is_selected: boolean;
}

export interface FtpFolderEntry {
  name: string;
  full_path: string;
  has_children: boolean;
}

export interface FtpProgressEvent {
  phase: 'scan' | 'cleanup' | 'test' | string;
  profile_name: string;
  current: number;
  total: number;
  current_item: string;
  message: string;
  level: 'info' | 'success' | 'warn' | 'error' | string;
  done: boolean;
}

export interface FtpCleanupSummary {
  total_selected: number;
  backed_up: number;
  deleted: number;
  failed: number;
  skipped: number;
  cancelled: boolean;
  backup_session_dir: string | null;
  updated_statuses: Array<[string, string, string]>;
}

export interface FtpRemoteEntry {
  name: string;
  full_path: string;
  is_dir: boolean;
  size: number;
  modified_ms: number;
  modified_display: string;
}

export interface FtpDownloadItem {
  full_path: string;
  is_dir: boolean;
}

export interface FtpDownloadSummary {
  total_files: number;
  downloaded: number;
  skipped: number;
  failed: number;
  total_bytes: number;
  cancelled: boolean;
  local_dest_dir: string;
  errors: string[];
}

export type InstalledAppSource = 'win32' | 'uwp' | 'system_uwp';

export type AppView =
  | 'explorer'
  | 'folder_diff'
  | 'ftp'
  | 'disk_analyzer'
  | 'updater'
  | 'uninstaller'
  | 'devkit'
  | 'redmine'
  | 'projects'
  | 'settings';

export interface InstalledAppEntry {
  id: string;
  name: string;
  publisher: string;
  version: string;
  install_date: string;
  estimated_size_kb: number;
  install_location: string;
  uninstall_string: string;
  quiet_uninstall_string: string;
  registry_key: string;
  source: InstalledAppSource | string;
  package_full_name: string;
  package_family_name: string;
  non_removable: boolean;
  can_uninstall: boolean;
}

export interface LeftoverItem {
  id: string;
  kind: 'folder' | 'file' | 'registry_key' | 'registry_value' | string;
  path: string;
  size_bytes: number;
  confidence: 'high' | 'medium' | string;
  reason: string;
  is_selected: boolean;
}

export interface UninstallProgressEvent {
  phase: 'list' | 'uninstall' | 'scan' | 'clean' | string;
  current: number;
  total: number;
  current_item: string;
  message: string;
  level: 'info' | 'success' | 'warn' | 'error' | string;
  done: boolean;
}

export interface DeepCleanSummary {
  total_selected: number;
  removed_files: number;
  removed_registry: number;
  failed: number;
  cancelled: boolean;
  reg_backup_path: string | null;
  errors: string[];
}

// ── DevKit Hub ──────────────────────────────────────────────────────

export interface EnvVarEntry {
  name: string;
  value: string;
  scope: 'user' | 'system' | string;
  is_expand_sz: boolean;
}

export interface EnvPathItem {
  raw: string;
  expanded: string;
  exists: boolean;
  is_duplicate: boolean;
}

export interface EnvSnapshot {
  user_vars: EnvVarEntry[];
  system_vars: EnvVarEntry[];
  user_path_items: EnvPathItem[];
  system_path_items: EnvPathItem[];
}

export interface EnvVarChange {
  name: string;
  value: string | null;
  is_expand_sz: boolean;
}

export interface EnvSaveResult {
  scope: string;
  updated: number;
  deleted: number;
  backup_path: string;
  broadcasted: boolean;
  message: string;
}

export interface BackupFileInfo {
  name: string;
  path: string;
  modified_display: string;
  size_bytes: number;
}

export interface PortEntry {
  protocol: string;
  local_address: string;
  local_port: number;
  remote_address: string;
  state: string;
  pid: number;
  process_name: string;
  executable_path: string;
  command_line: string;
  is_protected: boolean;
}

export interface HostsEntry {
  id: string;
  enabled: boolean;
  ip: string;
  hostnames: string;
  comment: string;
  line_number: number;
}

export interface HostsFileData {
  file_path: string;
  raw_content: string;
  entries: HostsEntry[];
}

export interface HostsSaveResult {
  backup_path: string;
  dns_flushed: boolean;
  message: string;
}

export interface HashResult {
  md5: string;
  sha1: string;
  sha256: string;
  sha512: string;
  byte_length: number;
}

// ── Redmine AI Agent ────────────────────────────────────────────────

export type RedmineAuthMode = 'api_key' | 'basic';
export type RedmineAgentMode =
  | 'analyze_bug'
  | 'qa_assist'
  | 'find_similar'
  | 'summarize'
  | 'batch_triage'
  | 'chat';

export interface RedmineProfile {
  id: string;
  name: string;
  base_url: string;
  auth_mode: RedmineAuthMode;
  api_key: string;
  username: string;
  password: string;
  default_project_id: string;
  proxy_mode: AiProxyMode;
  proxy_url: string;
  ignore_tls_errors: boolean;
  linked_workspace_path: string;
}

export interface RedmineNamedRef {
  id: number;
  name: string;
}

export interface RedmineProject {
  id: number;
  identifier: string;
  name: string;
  parent_id: number | null;
}

export interface RedmineStatus {
  id: number;
  name: string;
  is_closed: boolean;
}

export interface RedmineCustomFieldDef {
  id: number;
  name: string;
  field_format: string;
  multiple: boolean;
  possible_values: string[];
  discovered: boolean;
}

export interface RedmineSavedQuery {
  id: number;
  name: string;
  project_id: number | null;
  is_public: boolean;
}

export interface RedmineMetadata {
  projects: RedmineProject[];
  trackers: RedmineNamedRef[];
  statuses: RedmineStatus[];
  priorities: RedmineNamedRef[];
  custom_fields: RedmineCustomFieldDef[];
  queries: RedmineSavedQuery[];
  current_user: RedmineNamedRef | null;
}

export interface RedmineProjectContext {
  project_id: string;
  versions: RedmineNamedRef[];
  categories: RedmineNamedRef[];
  members: RedmineNamedRef[];
  discovered_custom_fields: RedmineCustomFieldDef[];
}

export interface RedmineCustomFieldValue {
  id: number;
  name: string;
  value: string;
}

export interface RedmineAttachment {
  id: number;
  filename: string;
  filesize: number;
  content_type: string;
  description: string;
  content_url: string;
  author: string | null;
  created_on: string;
}

export interface RedmineJournalDetail {
  property: string;
  name: string;
  old_value: string | null;
  new_value: string | null;
}

export interface RedmineJournal {
  id: number;
  user: string;
  notes: string;
  created_on: string;
  private_notes: boolean;
  details: RedmineJournalDetail[];
}

export interface RedmineRelation {
  id: number;
  issue_id: number;
  issue_to_id: number;
  relation_type: string;
}

export interface RedmineIssueSummary {
  id: number;
  project: RedmineNamedRef | null;
  tracker: RedmineNamedRef | null;
  status: RedmineNamedRef | null;
  priority: RedmineNamedRef | null;
  author: RedmineNamedRef | null;
  assigned_to: RedmineNamedRef | null;
  category: RedmineNamedRef | null;
  fixed_version: RedmineNamedRef | null;
  subject: string;
  description: string;
  done_ratio: number;
  created_on: string;
  updated_on: string;
  custom_fields: RedmineCustomFieldValue[];
  notes_count: number | null;
}

export interface RedmineIssueDetail {
  summary: RedmineIssueSummary;
  journals: RedmineJournal[];
  attachments: RedmineAttachment[];
  relations: RedmineRelation[];
}

export interface RedmineFilterRule {
  id: string;
  field: string;
  operator: string;
  values: string[];
  enabled: boolean;
}

export interface RedmineFilterPreset {
  id: string;
  name: string;
  project_id: string;
  filters: RedmineFilterRule[];
}

export interface RedmineIssueQuery {
  project_id: string | null;
  query_id: number | null;
  search_text: string | null;
  filters: RedmineFilterRule[];
  sort: string | null;
  offset: number;
  limit: number;
}

export interface RedmineIssueListResponse {
  issues: RedmineIssueSummary[];
  total_count: number;
  offset: number;
  limit: number;
}

export interface RedmineBatchFetchResult {
  issues: RedmineIssueSummary[];
  total_count: number;
  requests_made: number;
  truncated: boolean;
}

export interface RedmineExcelSheet {
  name: string;
  headers: string[];
  rows: string[][];
}

export interface RedmineAttachmentContent {
  filename: string;
  content_type: string;
  is_binary: boolean;
  is_image: boolean;
  text: string | null;
  truncated: boolean;
  total_bytes: number;
}

export interface RedmineAgentRequest {
  request_id: string;
  profile: RedmineProfile;
  ai_config: AiConfig;
  mode: RedmineAgentMode;
  issue_id: number | null;
  batch_issues: RedmineIssueSummary[];
  workspace_root: string | null;
  user_prompt: string | null;
  history: AiMessage[];
  max_steps: number | null;
  previous_summary?: string | null;
  already_analyzed_count?: number | null;
}

export interface RedmineAnalyzedIssueRecord {
  issue_id: number;
  updated_on: string;
  analyzed_at: number;
  mode: RedmineAgentMode;
}

export interface RedmineBatchHistoryEntry {
  id: string;
  created_at: number;
  issue_count: number;
  incremental: boolean;
  report_markdown: string;
}

export interface RedmineIssueHistoryEntry {
  id: string;
  issue_id: number;
  mode: RedmineAgentMode;
  created_at: number;
  report_markdown: string;
}

export interface RedmineAnalyzedScopeState {
  issues: Record<string, RedmineAnalyzedIssueRecord>;
  last_batch_report: string | null;
  last_batch_at: number | null;
  last_batch_count: number;
  batch_history?: RedmineBatchHistoryEntry[];
  issue_history?: Record<string, RedmineIssueHistoryEntry[]>;
}

export type RedmineAnalyzedStore = Record<string, RedmineAnalyzedScopeState>;

export interface RedmineAgentEvent {
  request_id: string;
  kind: 'thinking' | 'tool_call' | 'tool_result' | 'delta' | 'done' | 'error';
  step: number;
  tool_name: string | null;
  tool_args: string | null;
  summary: string | null;
  content: string;
  error: string | null;
}
