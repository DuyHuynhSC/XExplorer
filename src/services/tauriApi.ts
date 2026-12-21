import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  ProjectCleanupProgress,
  ProjectCleanupRequest,
  OracleClientStatus,
  OracleObjects,
  OracleTarget,
  ProjectRow,
} from '../types/project';
import type {
  AiConfig,
  AiFilterSuggestion,
  AiMessage,
  AiStreamChunk,
  AppUpdatesReport,
  AppUpgradeProgress,
  BackupFileInfo,
  BatchRenameEntry,
  BatchRenameResult,
  CleanupCategory,
  CleanupProgress,
  CleanupResult,
  CompareMenuOptions,
  ContextMenuResult,
  DeepCleanSummary,
  DeepSearchCriteria,
  DiskAnalysisProgress,
  DiskAnalysisReport,
  DriverReport,
  DriveInfo,
  EnvSaveResult,
  EnvSnapshot,
  EnvVarChange,
  FileEntry,
  FileDiffResult,
  FileOpProgress,
  FilePreview,
  FolderDiffEntry,
  FolderDiffOptions,
  FolderDiffProgress,
  FolderDiffReport,
  FolderSizeUpdate,
  FolderStats,
  FtpCleanupSummary,
  FtpDownloadItem,
  FtpDownloadSummary,
  FtpFileCandidate,
  FtpFolderEntry,
  FtpProgressEvent,
  FtpRemoteEntry,
  FtpSiteProfile,
  HashResult,
  RedmineAgentEvent,
  RedmineAgentRequest,
  RedmineAttachmentContent,
  RedmineBatchFetchResult,
  RedmineExcelSheet,
  RedmineFilterPreset,
  RedmineIssueDetail,
  RedmineIssueListResponse,
  RedmineIssueQuery,
  RedmineMetadata,
  RedmineProfile,
  RedmineProjectContext,
  HostsFileData,
  HostsSaveResult,
  InstalledAppEntry,
  LeftoverItem,
  OfficePreview,
  PortEntry,
  QuickAccessItem,
  SearchBatchPayload,
  SyncDiffItem,
  SyncDiffResult,
  UninstallProgressEvent,
  WindowsIntegrationStatus,
} from '../types/explorer';

export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export function toAssetUrl(filePath: string): string {
  if (!isTauri()) return filePath;
  return convertFileSrc(filePath);
}

export const tauriApi = {
  listDirectory: (path: string, includeHidden: boolean, includeSystem: boolean) =>
    invoke<FileEntry[]>('list_directory', { path, includeHidden, includeSystem }),

  getDrives: () => invoke<DriveInfo[]>('get_drives'),

  getQuickAccess: () => invoke<QuickAccessItem[]>('get_quick_access'),

  copyItems: (sources: string[], destDir: string, overwrite = false) =>
    invoke<string[]>('copy_items', { sources, destDir, overwrite }),

  moveItems: (sources: string[], destDir: string, overwrite = false) =>
    invoke<string[]>('move_items', { sources, destDir, overwrite }),

  checkNameConflicts: (sources: string[], destDir: string) =>
    invoke<string[]>('check_name_conflicts', { sources, destDir }),

  startNativeFileDrag: (paths: string[]) =>
    invoke<string>('start_native_file_drag', { paths }),

  renameItem: (oldPath: string, newName: string) =>
    invoke<string>('rename_item', { oldPath, newName }),

  batchRenameItems: (items: BatchRenameEntry[]) =>
    invoke<BatchRenameResult>('batch_rename_items', { items }),

  compressToZip: (sources: string[], destZipPath: string) =>
    invoke<string>('compress_to_zip', { sources, destZipPath }),

  extractZip: (zipPath: string, destDir: string) =>
    invoke<string>('extract_zip', { zipPath, destDir }),

  createFolder: (parentDir: string, name: string) =>
    invoke<string>('create_folder', { parentDir, name }),

  deleteToTrash: (paths: string[]) => invoke<void>('delete_to_trash', { paths }),

  deletePermanent: (paths: string[]) => invoke<void>('delete_permanent', { paths }),

  readFilePreview: (path: string, maxBytes?: number) =>
    invoke<FilePreview>('read_file_preview', { path, maxBytes }),

  readOfficePreview: (path: string) =>
    invoke<OfficePreview>('read_office_preview', { path }),

  getFolderStats: (path: string) => invoke<FolderStats>('get_folder_stats', { path }),

  calculateFolderSizes: (requestId: string, folderPaths: string[]) =>
    invoke<void>('calculate_folder_sizes', { requestId, folderPaths }),

  cancelFolderSizes: (requestId: string) =>
    invoke<void>('cancel_folder_sizes', { requestId }),

  openPath: (path: string) => invoke<void>('open_path', { path }),

  openInTerminal: (dirPath: string) => invoke<void>('open_in_terminal', { dirPath }),

  revealInExplorer: (path: string) => invoke<void>('reveal_in_explorer', { path }),

  showProperties: (path: string) => invoke<void>('show_properties', { path }),

  showShellContextMenu: (
    paths: string[],
    shiftHeld: boolean,
    compareOptions?: CompareMenuOptions | null,
  ) =>
    invoke<ContextMenuResult>('show_shell_context_menu', {
      paths,
      shiftHeld,
      compareOptions: compareOptions ?? null,
    }),

  showBackgroundContextMenu: (dirPath: string, shiftHeld: boolean) =>
    invoke<ContextMenuResult>('show_background_context_menu', { dirPath, shiftHeld }),

  syncWatchedPaths: (paths: string[]) => invoke<void>('sync_watched_paths', { paths }),

  startDeepSearch: (
    searchId: string,
    rootPath: string,
    criteria: DeepSearchCriteria,
  ) => invoke<void>('start_deep_search', { searchId, rootPath, criteria }),

  cancelDeepSearch: (searchId: string) =>
    invoke<void>('cancel_deep_search', { searchId }),

  scanCCleanupSuggestions: () =>
    invoke<CleanupCategory[]>('scan_c_cleanup_suggestions'),

  startDiskAnalysis: (analysisId: string, rootPath: string) =>
    invoke<DiskAnalysisReport>('start_disk_analysis', { analysisId, rootPath }),

  cancelDiskAnalysis: (analysisId: string) =>
    invoke<void>('cancel_disk_analysis', { analysisId }),

  cleanupDiskItems: (cleanupId: string, paths: string[], permanent: boolean) =>
    invoke<CleanupResult>('cleanup_disk_items', { cleanupId, paths, permanent }),

  cancelCleanup: (cleanupId: string) =>
    invoke<void>('cancel_cleanup', { cleanupId }),

  checkAppUpdates: () => invoke<AppUpdatesReport>('check_app_updates'),

  upgradeApps: (ids: string[]) => invoke<string[]>('upgrade_apps', { ids }),

  checkDriverUpdates: () => invoke<DriverReport>('check_driver_updates'),

  openWindowsUpdateSettings: (optionalDrivers: boolean) =>
    invoke<void>('open_windows_update_settings', { optionalDrivers }),

  openDeviceManager: () => invoke<void>('open_device_manager'),

  hideToTray: () => invoke<void>('hide_to_tray'),

  aiListModels: (config: AiConfig) =>
    invoke<string[]>('ai_list_models', { config }),

  aiTestConnection: (config: AiConfig) =>
    invoke<string>('ai_test_connection', { config }),

  aiChatStream: (requestId: string, config: AiConfig, messages: AiMessage[]) =>
    invoke<void>('ai_chat_stream', { requestId, config, messages }),

  aiCancelStream: (requestId: string) =>
    invoke<void>('ai_cancel_stream', { requestId }),

  aiNaturalFilter: (config: AiConfig, prompt: string, currentDate: string) =>
    invoke<AiFilterSuggestion>('ai_natural_filter', { config, prompt, currentDate }),

  aiCompareFiles: (
    requestId: string,
    config: AiConfig,
    pathA: string,
    pathB: string,
  ) => invoke<void>('ai_compare_files', { requestId, config, pathA, pathB }),

  aiAdviseDiskItem: (
    requestId: string,
    config: AiConfig,
    path: string,
    sizeBytes: number,
  ) => invoke<void>('ai_advise_disk_item', { requestId, config, path, sizeBytes }),

  loadAppData: (key: string) => invoke<string | null>('load_app_data', { key }),

  saveAppData: (key: string, value: string) =>
    invoke<void>('save_app_data', { key, value }),

  projectProtectSecret: (plain: string) =>
    invoke<string>('project_protect_secret', { plain }),
  projectExcelImport: (filePath: string) =>
    invoke<ProjectRow[]>('project_excel_import', { filePath }),
  projectExcelExport: (filePath: string, rows: ProjectRow[]) =>
    invoke<void>('project_excel_export', { filePath, rows }),
  projectExcelTemplate: (filePath: string) =>
    invoke<void>('project_excel_template', { filePath }),
  oracleCheckClient: () => invoke<OracleClientStatus>('oracle_check_client'),
  oracleTestConnection: (target: OracleTarget) =>
    invoke<string>('oracle_test_connection', { target }),
  oracleFindObjects: (target: OracleTarget, users: string[], tablespaces: string[]) =>
    invoke<OracleObjects>('oracle_find_objects', { target, users, tablespaces }),
  projectCleanupStart: (request: ProjectCleanupRequest) =>
    invoke<void>('project_cleanup_start', { request }),
  projectCleanupCancel: () => invoke<void>('project_cleanup_cancel'),
  onProjectCleanupProgress: (cb: (p: ProjectCleanupProgress) => void): Promise<UnlistenFn> =>
    listen<ProjectCleanupProgress>('project-cleanup-progress', (e) => cb(e.payload)),

  getWindowsIntegrationStatus: () =>
    invoke<WindowsIntegrationStatus>('get_windows_integration_status'),

  setWindowsAutostart: (enabled: boolean) =>
    invoke<boolean>('set_windows_autostart', { enabled }),

  setExplorerContextMenu: (enabled: boolean) =>
    invoke<boolean>('set_explorer_context_menu', { enabled }),

  setGlobalHotkey: (enabled: boolean, shortcut: string) =>
    invoke<WindowsIntegrationStatus>('set_global_hotkey', { enabled, shortcut }),

  takePendingCliPath: () =>
    invoke<string | null>('take_pending_cli_path'),

  onCliOpenPath: (cb: (path: string) => void): Promise<UnlistenFn> =>
    listen<string>('cli-open-path', (e) => cb(e.payload)),

  onFsChanged: (cb: (dirs: string[]) => void): Promise<UnlistenFn> =>
    listen<string[]>('fs-changed', (e) => cb(e.payload)),

  onSearchResults: (cb: (payload: SearchBatchPayload) => void): Promise<UnlistenFn> =>
    listen<SearchBatchPayload>('search-results', (e) => cb(e.payload)),

  onFileOpProgress: (cb: (payload: FileOpProgress) => void): Promise<UnlistenFn> =>
    listen<FileOpProgress>('file-op-progress', (e) => cb(e.payload)),

  onDiskAnalysisProgress: (
    cb: (payload: DiskAnalysisProgress) => void,
  ): Promise<UnlistenFn> =>
    listen<DiskAnalysisProgress>('disk-analysis-progress', (e) => cb(e.payload)),

  onCleanupProgress: (cb: (payload: CleanupProgress) => void): Promise<UnlistenFn> =>
    listen<CleanupProgress>('cleanup-progress', (e) => cb(e.payload)),

  onAppUpgradeProgress: (
    cb: (payload: AppUpgradeProgress) => void,
  ): Promise<UnlistenFn> =>
    listen<AppUpgradeProgress>('app-upgrade-progress', (e) => cb(e.payload)),

  onTrayAction: (cb: (action: string) => void): Promise<UnlistenFn> =>
    listen<string>('tray-action', (e) => cb(e.payload)),

  onFolderSizeUpdate: (cb: (payload: FolderSizeUpdate) => void): Promise<UnlistenFn> =>
    listen<FolderSizeUpdate>('folder-size-update', (e) => cb(e.payload)),

  onAiStreamChunk: (cb: (payload: AiStreamChunk) => void): Promise<UnlistenFn> =>
    listen<AiStreamChunk>('ai-stream-chunk', (e) => cb(e.payload)),

  startFolderDiff: (
    leftDir: string,
    rightDir: string,
    options: FolderDiffOptions,
  ) => invoke<FolderDiffReport>('start_folder_diff', { leftDir, rightDir, options }),

  cancelFolderDiff: () => invoke<void>('cancel_folder_diff'),

  setFolderDiffModalOpen: (open: boolean) =>
    invoke<void>('set_folder_diff_modal_open', { open }),

  onFolderDiffCloseRequested: (cb: () => void): Promise<UnlistenFn> =>
    listen('folder-diff-close-requested', () => cb()),

  onFolderDiffProgress: (
    cb: (payload: FolderDiffProgress) => void,
  ): Promise<UnlistenFn> =>
    listen<FolderDiffProgress>('folder-diff-progress', (e) => cb(e.payload)),

  computeFileDiff: (
    leftPath: string | null,
    rightPath: string | null,
    ignoreWhitespace: boolean,
    maxBytes?: number,
    encoding?: string,
  ) =>
    invoke<FileDiffResult>('compute_file_diff', {
      leftPath,
      rightPath,
      ignoreWhitespace,
      maxBytes: maxBytes ?? null,
      encoding: encoding ?? null,
    }),

  syncDiffFiles: (items: SyncDiffItem[]) =>
    invoke<SyncDiffResult>('sync_diff_files', { items }),

  saveDiffFileContent: (
    path: string,
    content: string,
    encodingHint?: string | null,
  ) =>
    invoke<number>('save_diff_file_content', {
      path,
      content,
      encodingHint: encodingHint ?? null,
    }),

  recheckDiffEntry: (
    leftDir: string,
    rightDir: string,
    relPath: string,
    compareMode: string,
    leftPath?: string | null,
    rightPath?: string | null,
  ) =>
    invoke<FolderDiffEntry>('recheck_diff_entry', {
      leftDir,
      rightDir,
      relPath,
      compareMode,
      leftPath: leftPath ?? null,
      rightPath: rightPath ?? null,
    }),

  loadFtpProfiles: () => invoke<FtpSiteProfile[]>('load_ftp_profiles'),

  saveFtpProfiles: (profiles: FtpSiteProfile[]) =>
    invoke<FtpSiteProfile[]>('save_ftp_profiles', { profiles }),

  importWorkmanagementFtpConfig: (filePath: string) =>
    invoke<FtpSiteProfile[]>('import_workmanagement_ftp_config', { filePath }),

  ftpTestConnection: (profile: FtpSiteProfile) =>
    invoke<string>('ftp_test_connection', { profile }),

  ftpListFolders: (profile: FtpSiteProfile, parentPath: string) =>
    invoke<FtpFolderEntry[]>('ftp_list_folders', { profile, parentPath }),

  ftpScanCandidates: (profiles: FtpSiteProfile[]) =>
    invoke<FtpFileCandidate[]>('ftp_scan_candidates', { profiles }),

  ftpExecuteCleanup: (
    profiles: FtpSiteProfile[],
    candidates: FtpFileCandidate[],
  ) => invoke<FtpCleanupSummary>('ftp_execute_cleanup', { profiles, candidates }),

  ftpListDirectory: (profile: FtpSiteProfile, path: string) =>
    invoke<FtpRemoteEntry[]>('ftp_list_directory', { profile, path }),

  ftpDownloadItems: (
    profile: FtpSiteProfile,
    items: FtpDownloadItem[],
    localDestDir: string,
    overwrite: boolean,
  ) =>
    invoke<FtpDownloadSummary>('ftp_download_items', {
      profile,
      items,
      localDestDir,
      overwrite,
    }),

  ftpCancelOp: () => invoke<void>('ftp_cancel_op'),

  onFtpProgress: (cb: (payload: FtpProgressEvent) => void): Promise<UnlistenFn> =>
    listen<FtpProgressEvent>('ftp-progress', (e) => cb(e.payload)),

  listInstalledApps: () => invoke<InstalledAppEntry[]>('list_installed_apps'),

  runAppUninstall: (entry: InstalledAppEntry) =>
    invoke<string>('run_app_uninstall', { entry }),

  scanAppLeftovers: (entry: InstalledAppEntry) =>
    invoke<LeftoverItem[]>('scan_app_leftovers', { entry }),

  cleanAppLeftovers: (
    appName: string,
    items: LeftoverItem[],
    permanentDelete: boolean,
  ) =>
    invoke<DeepCleanSummary>('clean_app_leftovers', {
      appName,
      items,
      permanentDelete,
    }),

  cancelUninstallOp: () => invoke<void>('cancel_uninstall_op'),

  onUninstallProgress: (
    cb: (payload: UninstallProgressEvent) => void,
  ): Promise<UnlistenFn> =>
    listen<UninstallProgressEvent>('uninstall-progress', (e) => cb(e.payload)),

  devkitLoadEnv: () => invoke<EnvSnapshot>('devkit_load_env'),

  devkitSaveEnv: (scope: 'user' | 'system', changes: EnvVarChange[]) =>
    invoke<EnvSaveResult>('devkit_save_env', { scope, changes }),

  devkitListEnvBackups: () => invoke<BackupFileInfo[]>('devkit_list_env_backups'),

  devkitRestoreEnvBackup: (backupPath: string) =>
    invoke<EnvSaveResult>('devkit_restore_env_backup', { backupPath }),

  devkitListPorts: () => invoke<PortEntry[]>('devkit_list_ports'),

  devkitKillPortProcess: (pid: number, killTree: boolean) =>
    invoke<string>('devkit_kill_port_process', { pid, killTree }),

  devkitReadHosts: () => invoke<HostsFileData>('devkit_read_hosts'),

  devkitSaveHosts: (rawContent: string) =>
    invoke<HostsSaveResult>('devkit_save_hosts', { rawContent }),

  devkitListHostsBackups: () => invoke<BackupFileInfo[]>('devkit_list_hosts_backups'),

  devkitRestoreHostsBackup: (backupPath: string) =>
    invoke<HostsSaveResult>('devkit_restore_hosts_backup', { backupPath }),

  devkitHashText: (text: string) => invoke<HashResult>('devkit_hash_text', { text }),

  devkitHashFile: (path: string) => invoke<HashResult>('devkit_hash_file', { path }),

  devkitReadTextFile: (path: string) => invoke<string>('devkit_read_text_file', { path }),

  devkitWriteTextFile: (path: string, content: string) =>
    invoke<void>('devkit_write_text_file', { path, content }),

  loadRedmineProfiles: () => invoke<RedmineProfile[]>('load_redmine_profiles'),

  saveRedmineProfiles: (profiles: RedmineProfile[]) =>
    invoke<void>('save_redmine_profiles', { profiles }),

  loadRedmineFilterPresets: () =>
    invoke<RedmineFilterPreset[]>('load_redmine_filter_presets'),

  saveRedmineFilterPresets: (presets: RedmineFilterPreset[]) =>
    invoke<void>('save_redmine_filter_presets', { presets }),

  redmineTestConnection: (profile: RedmineProfile) =>
    invoke<string>('redmine_test_connection', { profile }),

  redmineFetchMetadata: (profile: RedmineProfile) =>
    invoke<RedmineMetadata>('redmine_fetch_metadata', { profile }),

  redmineFetchProjectContext: (profile: RedmineProfile, projectId: string) =>
    invoke<RedmineProjectContext>('redmine_fetch_project_context', {
      profile,
      projectId,
    }),

  redmineListIssues: (profile: RedmineProfile, query: RedmineIssueQuery) =>
    invoke<RedmineIssueListResponse>('redmine_list_issues', { profile, query }),

  redmineListAllIssues: (
    profile: RedmineProfile,
    query: RedmineIssueQuery,
    maxRequests?: number,
  ) =>
    invoke<RedmineBatchFetchResult>('redmine_list_all_issues', {
      profile,
      query,
      maxRequests: maxRequests ?? 20,
    }),

  redmineGetIssueDetail: (profile: RedmineProfile, issueId: number) =>
    invoke<RedmineIssueDetail>('redmine_get_issue_detail', { profile, issueId }),

  redmineReadAttachmentText: (
    profile: RedmineProfile,
    contentUrl: string,
    filename: string,
    contentType: string,
    maxBytes?: number,
  ) =>
    invoke<RedmineAttachmentContent>('redmine_read_attachment_text', {
      profile,
      contentUrl,
      filename,
      contentType,
      maxBytes: maxBytes ?? null,
    }),

  redmineFetchAttachmentDataUrl: (
    profile: RedmineProfile,
    contentUrl: string,
    contentType: string,
  ) =>
    invoke<string>('redmine_fetch_attachment_data_url', {
      profile,
      contentUrl,
      contentType,
    }),

  redmineExportExcel: (path: string, sheets: RedmineExcelSheet[]) =>
    invoke<number>('redmine_export_excel', { path, sheets }),

  redmineRunAgent: (req: RedmineAgentRequest) =>
    invoke<void>('redmine_run_agent', { req }),

  redmineCancelAgent: (requestId: string) =>
    invoke<void>('redmine_cancel_agent', { requestId }),

  onRedmineAgentEvent: (
    cb: (payload: RedmineAgentEvent) => void,
  ): Promise<UnlistenFn> =>
    listen<RedmineAgentEvent>('redmine-agent-event', (e) => cb(e.payload)),
};
