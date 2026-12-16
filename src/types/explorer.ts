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

export type DatePreset = 'all' | 'today' | '7d' | '30d' | '1y';

export interface FilterCriteria {
  query: string;
  mode: FilterMode;
  deepSearch: boolean;
  category: FileCategory;
  minSize: number | null;
  maxSize: number | null;
  datePreset: DatePreset;
  dateFrom?: string | null;
  dateTo?: string | null;
  includeHidden: boolean;
  includeSystem: boolean;
}

export interface FilterPreset {
  id: string;
  name: string;
  color: string;
  criteria: FilterCriteria;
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

export type ContextMenuResult =
  | { type: 'None' }
  | { type: 'HandledByShell' }
  | { type: 'OpenFolder'; path: string }
  | { type: 'OpenInNewTab'; path: string }
  | { type: 'OpenInSplitPane'; path: string }
  | { type: 'Rename'; path: string }
  | { type: 'QuickPreview'; path: string }
  | { type: 'FallbackNeeded' };

export interface ToastItem {
  id: string;
  kind: 'info' | 'success' | 'error';
  message: string;
}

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
  deep_search: boolean | null;
  explanation: string;
}
