import { create } from 'zustand';
import { tauriApi, isTauri } from '../services/tauriApi';
import type {
  AiConfig,
  AiProfile,
  AiProvider,
  AppView,
  ClipboardState,
  ColumnWidths,
  ConfirmDialogOptions,
  DevKitTabId,
  FileOpProgress,
  FileTagMap,
  FilterCriteria,
  FilterHistoryItem,
  FilterPreset,
  FolderDiffHistoryItem,
  LayoutNode,
  LayoutPreset,
  PaneNode,
  SplitDirection,
  SystemSettingsTab,
  TabState,
  TagDefinition,
  ToastItem,
  WorkspaceConfig,
  WorkspaceIconId,
} from '../types/explorer';
import {
  clearDiffHistory,
  sortDiffHistory,
  togglePinDiffHistory,
  upsertDiffHistory,
} from '../utils/diffHistory';
import {
  clearTagsOnPaths,
  DEFAULT_TAGS,
  remapTaggedPath,
  removeTagDefinitionFromMap,
  toggleTagOnPaths,
} from '../utils/fileTags';
import { upsertFilterHistory } from '../utils/filterHistory';
import {
  getBaseName,
  getParentPath,
  normalizeInputPath,
  normalizeWinPathKey,
} from '../utils/format';
import {
  closePane,
  createDefaultTab,
  createPresetLayout,
  DEFAULT_FILTER,
  findPane,
  genId,
  getAllPanes,
  moveTabBetweenPanes,
  splitPane,
  updatePane,
  updateSplitRatio,
} from '../utils/layoutTree';
import {
  cloneLayoutTree,
  DEFAULT_WORKSPACE_COLOR,
  DEFAULT_WORKSPACE_ICON,
  normalizeWorkspace,
} from '../utils/workspaceMeta';

export const DEFAULT_DIFF_IGNORE_PATTERNS = [
  '.git',
  'node_modules',
  'target',
  'dist',
  '.next',
  '__pycache__',
  'bin',
  'obj',
  '.vs',
];

export const DEFAULT_PRESETS: FilterPreset[] = [
  {
    id: 'preset-code',
    name: 'Source Code',
    color: '#38BDF8',
    criteria: { ...DEFAULT_FILTER, category: 'code' },
  },
  {
    id: 'preset-images',
    name: 'Hình ảnh',
    color: '#A855F7',
    criteria: { ...DEFAULT_FILTER, category: 'image' },
  },
  {
    id: 'preset-large',
    name: 'File lớn (> 50MB)',
    color: '#F59E0B',
    criteria: { ...DEFAULT_FILTER, minSize: 50 * 1024 * 1024 },
  },
  {
    id: 'preset-today',
    name: 'Sửa hôm nay',
    color: '#22C55E',
    criteria: { ...DEFAULT_FILTER, datePreset: 'today' },
  },
  {
    id: 'preset-archives',
    name: 'Tệp nén',
    color: '#FB7185',
    criteria: { ...DEFAULT_FILTER, category: 'archive' },
  },
];

export const DEFAULT_AI_CONFIG: AiConfig = {
  provider: 'openai_compatible',
  base_url: 'http://localhost:11434/v1',
  api_key: '',
  model: '',
  temperature: 0.2,
  max_chars: 24000,
  proxy_mode: 'direct',
  proxy_url: '',
  ignore_tls_errors: false,
};

export const DEFAULT_AI_PROVIDER_CONFIGS: Record<AiProvider, AiConfig> = {
  openai_compatible: {
    ...DEFAULT_AI_CONFIG,
    provider: 'openai_compatible',
    base_url: 'http://localhost:11434/v1',
  },
  gemini: {
    ...DEFAULT_AI_CONFIG,
    provider: 'gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    proxy_mode: 'system',
  },
  claude: {
    ...DEFAULT_AI_CONFIG,
    provider: 'claude',
    base_url: 'https://api.anthropic.com/v1',
    proxy_mode: 'system',
  },
};

function cloneDefaultProviderConfigs(): Record<AiProvider, AiConfig> {
  return {
    openai_compatible: { ...DEFAULT_AI_PROVIDER_CONFIGS.openai_compatible },
    gemini: { ...DEFAULT_AI_PROVIDER_CONFIGS.gemini },
    claude: { ...DEFAULT_AI_PROVIDER_CONFIGS.claude },
  };
}

export const DEFAULT_COLUMN_WIDTHS: ColumnWidths = {
  extension: 68,
  size: 100,
  modified: 136,
  attrs: 64,
};

const COLUMN_BOUNDS: Record<keyof ColumnWidths, [number, number]> = {
  extension: [44, 180],
  size: [64, 220],
  modified: [96, 260],
  attrs: [44, 140],
};

interface PersistedSession {
  layoutTree: LayoutNode;
  activePaneId: string;
  activeWorkspaceId?: string | null;
  previewVisible: boolean;
  previewWidth: number;
  sidebarVisible: boolean;
  theme: 'dark' | 'light';
  fontScale?: number;
  columnWidths?: ColumnWidths;
  showHiddenFiles?: boolean;
  showGridLines?: boolean;
}

interface ExplorerStore {
  initialized: boolean;
  layoutTree: LayoutNode;
  activePaneId: string;
  clipboard: ClipboardState | null;
  workspaces: WorkspaceConfig[];
  activeWorkspaceId: string | null;
  filterPresets: FilterPreset[];
  filterHistory: FilterHistoryItem[];
  tags: TagDefinition[];
  fileTags: FileTagMap;
  previewVisible: boolean;
  previewWidth: number;
  sidebarVisible: boolean;
  theme: 'dark' | 'light';
  fontScale: number;
  columnWidths: ColumnWidths;
  showHiddenFiles: boolean;
  showGridLines: boolean;
  toasts: ToastItem[];
  activeOp: FileOpProgress | null;
  refreshSignals: Record<string, number>;
  renamingTarget: { paneId: string; path: string } | null;
  diskAnalyzerOpen: boolean;
  diskAnalyzerPath: string;
  updaterOpen: boolean;
  aiConfig: AiConfig;
  aiProviderConfigs: Record<AiProvider, AiConfig>;
  aiProfiles: AiProfile[];
  activeAiProfileId: string | null;
  aiSettingsOpen: boolean;
  aiDiffOpen: boolean;
  aiDiffPresetPaths: { pathA: string; pathB: string } | null;
  batchRenameOpen: boolean;
  batchRenamePaths: string[];
  systemSettingsOpen: boolean;
  systemSettingsActiveTab: SystemSettingsTab;
  ftpManagerOpen: boolean;
  appUninstallerOpen: boolean;
  devKitOpen: boolean;
  devKitActiveTab: DevKitTabId;
  redmineOpen: boolean;
  commandPaletteOpen: boolean;
  confirmDialog: {
    options: ConfirmDialogOptions;
    resolve: (accepted: boolean) => void;
  } | null;
  folderDiffOpen: boolean;
  activeView: AppView;
  visitedViews: AppView[];
  navRailExpanded: boolean;
  folderDiffLeft: string;
  folderDiffRight: string;
  folderDiffAutoRun: boolean;
  folderDiffRunNonce: number;
  folderComparePendingLeft: string | null;
  tabSelectedDir: Record<string, string | null>;
  folderDiffHistory: FolderDiffHistoryItem[];
  folderDiffIgnorePatterns: string[];
  draggingFiles: {
    sourcePaneId: string;
    sourceTabId: string;
    sourceDir: string;
    paths: string[];
  } | null;
  dragDropTargetDir: string | null;
  networkHosts: string[];

  initialize: () => Promise<void>;
  setActivePane: (paneId: string) => void;
  applyLayoutPreset: (preset: LayoutPreset) => void;
  splitActiveOrTargetPane: (paneId: string, direction: SplitDirection, path?: string) => void;
  closeTargetPane: (paneId: string) => void;
  setSplitRatio: (splitId: string, ratio: number) => void;

  openTab: (paneId: string, path?: string) => void;
  closeTab: (paneId: string, tabId: string) => void;
  closeOtherTabs: (paneId: string, tabId: string) => void;
  duplicateTab: (paneId: string, tabId: string) => void;
  togglePinTab: (paneId: string, tabId: string) => void;
  toggleLockTab: (paneId: string, tabId: string) => void;
  renameTab: (paneId: string, tabId: string, customTitle?: string) => void;
  selectTab: (paneId: string, tabId: string) => void;
  moveTab: (sourcePaneId: string, targetPaneId: string, tabId: string, targetIndex?: number) => void;
  cycleActiveTab: (delta: number) => void;

  navigateTab: (paneId: string, tabId: string, path: string) => void;
  goBack: (paneId: string, tabId: string) => void;
  goForward: (paneId: string, tabId: string) => void;
  goUp: (paneId: string, tabId: string) => void;

  updateTabState: (paneId: string, tabId: string, updater: (tab: TabState) => void) => void;
  updateTabFilter: (paneId: string, tabId: string, partial: Partial<FilterCriteria>) => void;
  setSelectedPaths: (paneId: string, tabId: string, paths: string[]) => void;

  setClipboard: (clipboard: ClipboardState | null) => void;
  setPreviewVisible: (visible: boolean) => void;
  setPreviewWidth: (width: number) => void;
  setSidebarVisible: (visible: boolean) => void;
  toggleTheme: () => void;
  adjustFontScale: (delta: number) => void;
  resetFontScale: () => void;
  setColumnWidth: (col: keyof ColumnWidths, width: number) => void;
  resetColumnWidth: (col: keyof ColumnWidths) => void;
  toggleShowHiddenFiles: () => void;
  toggleGridLines: () => void;

  addFilterPreset: (name: string, color: string, criteria: FilterCriteria) => void;
  deleteFilterPreset: (id: string) => void;

  recordFilterHistory: (criteria: FilterCriteria, aiPrompt?: string) => void;
  deleteFilterHistoryItem: (id: string) => void;
  clearFilterHistory: () => void;

  addTag: (name: string, color: string) => TagDefinition | null;
  updateTag: (id: string, patch: { name?: string; color?: string }) => void;
  deleteTag: (id: string) => void;
  togglePathsTag: (paths: string[], tagId: string) => boolean;
  clearPathsTags: (paths: string[]) => void;
  remapFileTagPath: (oldPath: string, newPath: string) => void;

  saveWorkspace: (
    name: string,
    options?: { color?: string; icon?: WorkspaceIconId },
  ) => void;
  saveCurrentWorkspace: () => void;
  loadWorkspace: (id: string) => void;
  updateWorkspaceMeta: (
    id: string,
    patch: { name?: string; color?: string; icon?: WorkspaceIconId },
  ) => void;
  duplicateWorkspace: (id: string) => void;
  reorderWorkspace: (id: string, direction: 'up' | 'down') => void;
  saveWorkspaceSnapshot: (id: string) => void;
  restoreWorkspaceSnapshot: (id: string) => void;
  deleteWorkspace: (id: string) => void;

  triggerRefresh: (dirPath?: string) => void;
  setRenamingTarget: (target: { paneId: string; path: string } | null) => void;
  pushToast: (kind: ToastItem['kind'], message: string) => void;
  dismissToast: (id: string) => void;
  setActiveOp: (op: FileOpProgress | null) => void;
  openDiskAnalyzer: (path?: string) => void;
  closeDiskAnalyzer: () => void;
  openUpdater: () => void;
  closeUpdater: () => void;
  setAiConfig: (partial: Partial<AiConfig>) => void;
  switchAiProvider: (provider: AiProvider) => void;
  saveAiProviderConfigs: (configs: Record<AiProvider, AiConfig>, activeProvider: AiProvider) => void;
  saveAiProfile: (name: string, config: AiConfig) => void;
  selectAiProfile: (id: string) => void;
  deleteAiProfile: (id: string) => void;
  openAiSettings: () => void;
  closeAiSettings: () => void;
  openAiDiff: (pathA?: string, pathB?: string) => void;
  closeAiDiff: () => void;
  openBatchRename: (paths: string[]) => void;
  closeBatchRename: () => void;
  openSystemSettings: () => void;
  openFtpManager: () => void;
  closeFtpManager: () => void;
  openAppUninstaller: () => void;
  closeAppUninstaller: () => void;
  openDevKit: () => void;
  closeDevKit: () => void;
  setDevKitActiveTab: (tab: DevKitTabId) => void;
  openDevKitTab: (tab: DevKitTabId) => void;
  setSystemSettingsActiveTab: (tab: SystemSettingsTab) => void;
  openSystemSettingsTab: (tab: SystemSettingsTab) => void;
  openRedmine: () => void;
  closeRedmine: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  confirmAction: (options: ConfirmDialogOptions) => Promise<boolean>;
  resolveConfirmDialog: (accepted: boolean) => void;
  closeSystemSettings: () => void;
  openFolderDiff: (left?: string, right?: string, options?: { autoRun?: boolean }) => void;
  closeFolderDiff: () => void;
  setActiveView: (view: AppView) => void;
  toggleNavRailExpanded: () => void;
  setFolderComparePendingLeft: (path: string | null) => void;
  setTabSelectedDir: (tabId: string, dirPath: string | null) => void;
  saveFolderDiffHistory: (
    item: Omit<FolderDiffHistoryItem, 'id' | 'pinned'> & {
      name?: string;
      pinned?: boolean;
    },
  ) => void;
  togglePinFolderDiffHistory: (id: string, customName?: string) => void;
  deleteFolderDiffHistory: (id: string) => void;
  clearFolderDiffHistory: (includePinned?: boolean) => void;
  setFolderDiffIgnorePatterns: (patterns: string[]) => void;
  resetFolderDiffIgnorePatterns: () => void;
  setDraggingFiles: (
    payload: {
      sourcePaneId: string;
      sourceTabId: string;
      sourceDir: string;
      paths: string[];
    } | null,
  ) => void;
  setDragDropTargetDir: (dir: string | null) => void;
  performFileDrop: (destDir: string, mode: 'move' | 'copy') => Promise<void>;
  addNetworkHost: (path: string) => void;
  removeNetworkHost: (path: string) => void;
}

const initialLayout = createPresetLayout('dual-v', 'C:\\');

let saveSessionTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSaveSession(state: ExplorerStore) {
  if (!isTauri() || !state.initialized) return;
  if (saveSessionTimer) clearTimeout(saveSessionTimer);
  saveSessionTimer = setTimeout(() => {
    const current = useExplorerStore.getState();
    const payload: PersistedSession = {
      layoutTree: current.layoutTree,
      activePaneId: current.activePaneId,
      activeWorkspaceId: current.activeWorkspaceId,
      previewVisible: current.previewVisible,
      previewWidth: current.previewWidth,
      sidebarVisible: current.sidebarVisible,
      theme: current.theme,
      fontScale: current.fontScale,
      columnWidths: current.columnWidths,
      showHiddenFiles: current.showHiddenFiles,
      showGridLines: current.showGridLines,
    };
    tauriApi.saveAppData('session', JSON.stringify(payload)).catch(() => {});
  }, 500);
}

function syncWatchersFromTree(tree: LayoutNode) {
  if (!isTauri()) return;
  const paths = new Set<string>();
  for (const pane of getAllPanes(tree)) {
    for (const tab of pane.tabs) {
      if (tab.path) paths.add(tab.path);
    }
  }
  tauriApi.syncWatchedPaths(Array.from(paths)).catch(() => {});
}

export const useExplorerStore = create<ExplorerStore>()((set, get) => {
  const applyFontScale = (scale: number) => {
    const clamped = Math.min(1.6, Math.max(0.75, Math.round(scale * 100) / 100));
    set({ fontScale: clamped });
    document.documentElement.style.fontSize = `${16 * clamped}px`;
    scheduleSaveSession(get());
  };

  return {
    initialized: false,
    layoutTree: initialLayout.tree,
    activePaneId: initialLayout.activePaneId,
    clipboard: null,
    workspaces: [],
    activeWorkspaceId: null,
    filterPresets: DEFAULT_PRESETS,
    filterHistory: [],
    tags: DEFAULT_TAGS,
    fileTags: {},
    previewVisible: true,
    previewWidth: 340,
    sidebarVisible: true,
    theme: 'dark',
    fontScale: 1,
    columnWidths: { ...DEFAULT_COLUMN_WIDTHS },
    showHiddenFiles: false,
    showGridLines: true,
    toasts: [],
    activeOp: null,
    refreshSignals: {},
    renamingTarget: null,
    diskAnalyzerOpen: false,
    diskAnalyzerPath: 'C:\\',
    updaterOpen: false,
    aiConfig: { ...DEFAULT_AI_CONFIG },
    aiProviderConfigs: cloneDefaultProviderConfigs(),
    aiProfiles: [],
    activeAiProfileId: null,
    aiSettingsOpen: false,
    aiDiffOpen: false,
    aiDiffPresetPaths: null,
    batchRenameOpen: false,
    batchRenamePaths: [],
    systemSettingsOpen: false,
    systemSettingsActiveTab: 'display_ai',
    ftpManagerOpen: false,
    appUninstallerOpen: false,
    devKitOpen: false,
    devKitActiveTab: 'env',
    redmineOpen: false,
    commandPaletteOpen: false,
    confirmDialog: null,
    folderDiffOpen: false,
    activeView: 'explorer',
    visitedViews: ['explorer'],
    navRailExpanded: false,
    folderDiffLeft: '',
    folderDiffRight: '',
    folderDiffAutoRun: false,
    folderDiffRunNonce: 0,
    folderComparePendingLeft: null,
    tabSelectedDir: {},
    folderDiffHistory: [],
    folderDiffIgnorePatterns: [...DEFAULT_DIFF_IGNORE_PATTERNS],
    draggingFiles: null,
    dragDropTargetDir: null,
    networkHosts: [],

    initialize: async () => {
      if (get().initialized) return;
      if (isTauri()) {
        try {
          const [
            sessionRaw,
            wsRaw,
            presetsRaw,
            filterHistoryRaw,
            tagsRaw,
            fileTagsRaw,
            aiRaw,
            profilesRaw,
            diffHistoryRaw,
            diffIgnoreRaw,
            networkHostsRaw,
            providerConfigsRaw,
          ] = await Promise.all([
            tauriApi.loadAppData('session'),
            tauriApi.loadAppData('workspaces'),
            tauriApi.loadAppData('filter_presets'),
            tauriApi.loadAppData('filter_history'),
            tauriApi.loadAppData('tags'),
            tauriApi.loadAppData('file_tags'),
            tauriApi.loadAppData('ai_config'),
            tauriApi.loadAppData('ai_profiles'),
            tauriApi.loadAppData('diff_history'),
            tauriApi.loadAppData('diff_ignore_patterns'),
            tauriApi.loadAppData('network_hosts'),
            tauriApi.loadAppData('ai_provider_configs'),
          ]);

          set((s) => {
            const patch: Partial<ExplorerStore> = {};
            let restoredActiveWsId: string | null = null;
            if (sessionRaw) {
              try {
                const parsed = JSON.parse(sessionRaw) as PersistedSession;
                if (parsed.layoutTree) {
                  patch.layoutTree = parsed.layoutTree;
                  const panes = getAllPanes(parsed.layoutTree);
                  patch.activePaneId =
                    panes.find((p) => p.id === parsed.activePaneId)?.id || panes[0]?.id || s.activePaneId;
                }
                if (typeof parsed.activeWorkspaceId === 'string') {
                  restoredActiveWsId = parsed.activeWorkspaceId;
                }
                if (typeof parsed.previewVisible === 'boolean') patch.previewVisible = parsed.previewVisible;
                if (typeof parsed.previewWidth === 'number') patch.previewWidth = parsed.previewWidth;
                if (typeof parsed.sidebarVisible === 'boolean') patch.sidebarVisible = parsed.sidebarVisible;
                if (parsed.theme === 'dark' || parsed.theme === 'light') patch.theme = parsed.theme;
                if (typeof parsed.fontScale === 'number') {
                  patch.fontScale = Math.min(1.6, Math.max(0.75, Math.round(parsed.fontScale * 100) / 100));
                }
                if (parsed.columnWidths) {
                  patch.columnWidths = { ...DEFAULT_COLUMN_WIDTHS, ...parsed.columnWidths };
                }
                if (typeof parsed.showHiddenFiles === 'boolean') {
                  patch.showHiddenFiles = parsed.showHiddenFiles;
                }
                if (typeof parsed.showGridLines === 'boolean') {
                  patch.showGridLines = parsed.showGridLines;
                }
              } catch {
                // Ignore corrupted session
              }
            }
            if (wsRaw) {
              try {
                const rawList = JSON.parse(wsRaw) as WorkspaceConfig[];
                if (Array.isArray(rawList)) {
                  patch.workspaces = rawList.map(normalizeWorkspace);
                }
              } catch {
                // Ignore
              }
            }
            const nextWorkspaces = patch.workspaces ?? s.workspaces;
            if (restoredActiveWsId && nextWorkspaces.some((w) => w.id === restoredActiveWsId)) {
              patch.activeWorkspaceId = restoredActiveWsId;
            }
            if (presetsRaw) {
              try {
                const parsed = JSON.parse(presetsRaw) as FilterPreset[];
                if (Array.isArray(parsed) && parsed.length > 0) {
                  patch.filterPresets = parsed;
                }
              } catch {
                // Ignore
              }
            }
            if (filterHistoryRaw) {
              try {
                const parsed = JSON.parse(filterHistoryRaw) as FilterHistoryItem[];
                if (Array.isArray(parsed)) {
                  patch.filterHistory = parsed;
                }
              } catch {
                // Ignore
              }
            }
            if (tagsRaw) {
              try {
                const parsed = JSON.parse(tagsRaw) as TagDefinition[];
                if (Array.isArray(parsed) && parsed.length > 0) {
                  patch.tags = parsed;
                }
              } catch {
                // Ignore
              }
            }
            if (fileTagsRaw) {
              try {
                const parsed = JSON.parse(fileTagsRaw) as FileTagMap;
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  patch.fileTags = parsed;
                }
              } catch {
                // Ignore
              }
            }
            const nextProvConfigs = cloneDefaultProviderConfigs();
            if (providerConfigsRaw) {
              try {
                const parsed = JSON.parse(providerConfigsRaw) as Partial<
                  Record<AiProvider, Partial<AiConfig>>
                >;
                for (const key of ['openai_compatible', 'gemini', 'claude'] as AiProvider[]) {
                  if (parsed[key]) {
                    nextProvConfigs[key] = {
                      ...nextProvConfigs[key],
                      ...parsed[key],
                      provider: key,
                    };
                  }
                }
              } catch {
                // Ignore
              }
            }
            if (aiRaw) {
              try {
                const parsed = JSON.parse(aiRaw) as Partial<AiConfig>;
                const activeCfg = { ...DEFAULT_AI_CONFIG, ...parsed };
                patch.aiConfig = activeCfg;
                nextProvConfigs[activeCfg.provider] = { ...activeCfg };
              } catch {
                // Ignore
              }
            }
            patch.aiProviderConfigs = nextProvConfigs;
            if (profilesRaw) {
              try {
                const parsed = JSON.parse(profilesRaw) as AiProfile[];
                if (Array.isArray(parsed)) patch.aiProfiles = parsed;
              } catch {
                // Ignore
              }
            }
            if (diffHistoryRaw) {
              try {
                const parsed = JSON.parse(diffHistoryRaw) as FolderDiffHistoryItem[];
                if (Array.isArray(parsed)) {
                  patch.folderDiffHistory = sortDiffHistory(parsed);
                }
              } catch {
                // Ignore
              }
            }
            if (diffIgnoreRaw) {
              try {
                const parsed = JSON.parse(diffIgnoreRaw) as string[];
                if (Array.isArray(parsed)) {
                  patch.folderDiffIgnorePatterns = parsed;
                }
              } catch {
                // Ignore
              }
            }
            if (networkHostsRaw) {
              try {
                const parsed = JSON.parse(networkHostsRaw) as string[];
                if (Array.isArray(parsed)) {
                  patch.networkHosts = parsed;
                }
              } catch {
                // Ignore
              }
            }
            return { ...patch, initialized: true };
          });
        } catch {
          set({ initialized: true });
        }
      } else {
        set({ initialized: true });
      }

      document.documentElement.setAttribute('data-theme', get().theme);
      document.documentElement.style.fontSize = `${16 * get().fontScale}px`;
      syncWatchersFromTree(get().layoutTree);
    },

    setActivePane: (paneId) => {
      set({ activePaneId: paneId });
    },

    applyLayoutPreset: (preset) => {
      set((s) => {
        const currentPane = findPane(s.layoutTree, s.activePaneId);
        const activeTab = currentPane?.tabs.find((t) => t.id === currentPane.activeTabId);
        const defaultPath = activeTab?.path || 'C:\\';
        const next = createPresetLayout(preset, defaultPath);
        return { layoutTree: next.tree, activePaneId: next.activePaneId };
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    splitActiveOrTargetPane: (paneId, direction, path) => {
      set((s) => {
        const { tree, newPaneId } = splitPane(s.layoutTree, paneId, direction, path);
        return { layoutTree: tree, activePaneId: newPaneId };
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    closeTargetPane: (paneId) => {
      set((s) => {
        const panes = getAllPanes(s.layoutTree);
        if (panes.length <= 1) return s;
        const nextTree = closePane(s.layoutTree, paneId);
        if (!nextTree) return s;
        const remaining = getAllPanes(nextTree);
        const nextActivePaneId =
          !findPane(nextTree, s.activePaneId) && remaining[0]
            ? remaining[0].id
            : s.activePaneId;
        return { layoutTree: nextTree, activePaneId: nextActivePaneId };
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    setSplitRatio: (splitId, ratio) => {
      set((s) => ({ layoutTree: updateSplitRatio(s.layoutTree, splitId, ratio) }));
      scheduleSaveSession(get());
    },

    openTab: (paneId, path) => {
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (pane) => {
          const active = pane.tabs.find((t) => t.id === pane.activeTabId);
          const tab = createDefaultTab(path || active?.path || 'C:\\');
          return {
            ...pane,
            tabs: [...pane.tabs, tab],
            activeTabId: tab.id,
          };
        }),
        activePaneId: paneId,
      }));
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    closeTab: (paneId, tabId) => {
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (pane) => {
          const target = pane.tabs.find((t) => t.id === tabId);
          if (!target || target.pinned || pane.tabs.length <= 1) return pane;
          const idx = pane.tabs.findIndex((t) => t.id === tabId);
          const remaining = pane.tabs.filter((t) => t.id !== tabId);
          const nextActive =
            pane.activeTabId === tabId
              ? remaining[Math.max(0, idx - 1)].id
              : pane.activeTabId;
          return { ...pane, tabs: remaining, activeTabId: nextActive };
        }),
      }));
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    closeOtherTabs: (paneId, tabId) => {
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (pane) => {
          const remaining = pane.tabs.filter((t) => t.id === tabId || t.pinned);
          return { ...pane, tabs: remaining, activeTabId: tabId };
        }),
      }));
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    duplicateTab: (paneId, tabId) => {
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (pane) => {
          const src = pane.tabs.find((t) => t.id === tabId);
          if (!src) return pane;
          const copy: TabState = {
            ...src,
            id: genId('tab'),
            pinned: false,
            locked: false,
            history: [...src.history],
            filter: { ...src.filter },
            selectedPaths: [],
          };
          const idx = pane.tabs.findIndex((t) => t.id === tabId);
          const nextTabs = [...pane.tabs];
          nextTabs.splice(idx + 1, 0, copy);
          return { ...pane, tabs: nextTabs, activeTabId: copy.id };
        }),
      }));
      scheduleSaveSession(get());
    },

    togglePinTab: (paneId, tabId) => {
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (pane) => {
          const nextTabs = pane.tabs.map((t) =>
            t.id === tabId ? { ...t, pinned: !t.pinned } : t,
          );
          // Pinned tabs stay at front
          nextTabs.sort((a, b) => Number(b.pinned) - Number(a.pinned));
          return { ...pane, tabs: nextTabs };
        }),
      }));
      scheduleSaveSession(get());
    },

    toggleLockTab: (paneId, tabId) => {
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (pane) => ({
          ...pane,
          tabs: pane.tabs.map((t) => (t.id === tabId ? { ...t, locked: !t.locked } : t)),
        })),
      }));
      scheduleSaveSession(get());
    },

    renameTab: (paneId, tabId, customTitle) => {
      const cleaned = customTitle?.trim();
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (pane) => ({
          ...pane,
          tabs: pane.tabs.map((t) =>
            t.id === tabId ? { ...t, customTitle: cleaned || undefined } : t,
          ),
        })),
      }));
      scheduleSaveSession(get());
    },

    selectTab: (paneId, tabId) => {
      set((s) => ({
        activePaneId: paneId,
        layoutTree: updatePane(s.layoutTree, paneId, (pane) => ({
          ...pane,
          activeTabId: tabId,
        })),
      }));
      scheduleSaveSession(get());
    },

    moveTab: (sourcePaneId, targetPaneId, tabId, targetIndex) => {
      set((s) => ({
        layoutTree: moveTabBetweenPanes(
          s.layoutTree,
          sourcePaneId,
          targetPaneId,
          tabId,
          targetIndex,
        ),
        activePaneId: targetPaneId,
      }));
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    cycleActiveTab: (delta) => {
      set((s) => {
        const pane = findPane(s.layoutTree, s.activePaneId);
        if (!pane || pane.tabs.length <= 1) return s;
        const idx = pane.tabs.findIndex((t) => t.id === pane.activeTabId);
        const nextIdx = (idx + delta + pane.tabs.length) % pane.tabs.length;
        return {
          layoutTree: updatePane(s.layoutTree, pane.id, (p) => ({
            ...p,
            activeTabId: p.tabs[nextIdx].id,
          })),
        };
      });
      scheduleSaveSession(get());
    },

    navigateTab: (paneId, tabId, path) => {
      const normalized = path.trim();
      if (!normalized) return;
      const pane = findPane(get().layoutTree, paneId);
      const tab = pane?.tabs.find((t) => t.id === tabId);
      if (tab?.locked && tab.path !== normalized) {
        // Locked tab opens new navigation in a new tab
        get().openTab(paneId, normalized);
        return;
      }

      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (p) => ({
          ...p,
          tabs: p.tabs.map((t) => {
            if (t.id !== tabId) return t;
            if (t.path === normalized) return t;
            const trimmedHistory = t.history.slice(0, t.historyIndex + 1);
            return {
              ...t,
              path: normalized,
              title: getBaseName(normalized),
              history: [...trimmedHistory, normalized],
              historyIndex: trimmedHistory.length,
              selectedPaths: [],
              filter: { ...t.filter, deepSearch: false },
            };
          }),
        })),
      }));
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    goBack: (paneId, tabId) => {
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (p) => ({
          ...p,
          tabs: p.tabs.map((t) => {
            if (t.id !== tabId || t.historyIndex <= 0) return t;
            const nextIdx = t.historyIndex - 1;
            const nextPath = t.history[nextIdx];
            return {
              ...t,
              path: nextPath,
              title: getBaseName(nextPath),
              historyIndex: nextIdx,
              selectedPaths: [],
              filter: { ...t.filter, deepSearch: false },
            };
          }),
        })),
      }));
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    goForward: (paneId, tabId) => {
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (p) => ({
          ...p,
          tabs: p.tabs.map((t) => {
            if (t.id !== tabId || t.historyIndex >= t.history.length - 1) return t;
            const nextIdx = t.historyIndex + 1;
            const nextPath = t.history[nextIdx];
            return {
              ...t,
              path: nextPath,
              title: getBaseName(nextPath),
              historyIndex: nextIdx,
              selectedPaths: [],
              filter: { ...t.filter, deepSearch: false },
            };
          }),
        })),
      }));
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    goUp: (paneId, tabId) => {
      const pane = findPane(get().layoutTree, paneId);
      const tab = pane?.tabs.find((t) => t.id === tabId);
      if (!tab) return;
      const parent = getParentPath(tab.path);
      if (parent) {
        get().navigateTab(paneId, tabId, parent);
      }
    },

    updateTabState: (paneId, tabId, updater) => {
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (p: PaneNode) => ({
          ...p,
          tabs: p.tabs.map((t) => {
            if (t.id !== tabId) return t;
            const clone: TabState = {
              ...t,
              filter: { ...t.filter },
              selectedPaths: [...t.selectedPaths],
            };
            updater(clone);
            return clone;
          }),
        })),
      }));
      scheduleSaveSession(get());
    },

    updateTabFilter: (paneId, tabId, partial) => {
      get().updateTabState(paneId, tabId, (tab) => {
        tab.filter = { ...tab.filter, ...partial };
      });
    },

    setSelectedPaths: (paneId, tabId, paths) => {
      set((s) => ({
        layoutTree: updatePane(s.layoutTree, paneId, (p) => ({
          ...p,
          tabs: p.tabs.map((t) => (t.id === tabId ? { ...t, selectedPaths: paths } : t)),
        })),
      }));
    },

    setClipboard: (clipboard) => {
      set({ clipboard });
    },

    setPreviewVisible: (visible) => {
      set({ previewVisible: visible });
      scheduleSaveSession(get());
    },

    setPreviewWidth: (width) => {
      const maxW =
        typeof window !== 'undefined'
          ? Math.max(640, Math.floor(window.innerWidth * 0.8))
          : 1400;
      set({ previewWidth: Math.max(240, Math.min(maxW, Math.round(width))) });
      scheduleSaveSession(get());
    },

    setSidebarVisible: (visible) => {
      set({ sidebarVisible: visible });
      scheduleSaveSession(get());
    },

    toggleTheme: () => {
      set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' }));
      document.documentElement.setAttribute('data-theme', get().theme);
      scheduleSaveSession(get());
    },

    adjustFontScale: (delta) => {
      applyFontScale(get().fontScale + delta);
    },

    resetFontScale: () => {
      applyFontScale(1);
    },

    setColumnWidth: (col, width) => {
      const [min, max] = COLUMN_BOUNDS[col];
      const clamped = Math.round(Math.min(max, Math.max(min, width)));
      set((s) => ({ columnWidths: { ...s.columnWidths, [col]: clamped } }));
      scheduleSaveSession(get());
    },

    resetColumnWidth: (col) => {
      get().setColumnWidth(col, DEFAULT_COLUMN_WIDTHS[col]);
    },

    toggleShowHiddenFiles: () => {
      set((s) => ({ showHiddenFiles: !s.showHiddenFiles }));
      scheduleSaveSession(get());
    },

    toggleGridLines: () => {
      set((s) => ({ showGridLines: !s.showGridLines }));
      scheduleSaveSession(get());
    },

    addFilterPreset: (name, color, criteria) => {
      set((s) => ({
        filterPresets: [
          ...s.filterPresets,
          { id: genId('preset'), name, color, criteria: { ...criteria } },
        ],
      }));
      if (isTauri()) {
        tauriApi
          .saveAppData('filter_presets', JSON.stringify(get().filterPresets))
          .catch(() => {});
      }
    },

    deleteFilterPreset: (id) => {
      set((s) => ({ filterPresets: s.filterPresets.filter((p) => p.id !== id) }));
      if (isTauri()) {
        tauriApi
          .saveAppData('filter_presets', JSON.stringify(get().filterPresets))
          .catch(() => {});
      }
    },

    recordFilterHistory: (criteria, aiPrompt) => {
      const prev = get().filterHistory;
      const next = upsertFilterHistory(prev, criteria, { aiPrompt, tags: get().tags });
      if (next === prev) return;
      set({ filterHistory: next });
      if (isTauri()) {
        tauriApi
          .saveAppData('filter_history', JSON.stringify(get().filterHistory))
          .catch(() => {});
      }
    },

    deleteFilterHistoryItem: (id) => {
      set((s) => ({ filterHistory: s.filterHistory.filter((item) => item.id !== id) }));
      if (isTauri()) {
        tauriApi
          .saveAppData('filter_history', JSON.stringify(get().filterHistory))
          .catch(() => {});
      }
    },

    clearFilterHistory: () => {
      set({ filterHistory: [] });
      if (isTauri()) {
        tauriApi
          .saveAppData('filter_history', JSON.stringify(get().filterHistory))
          .catch(() => {});
      }
    },

    addTag: (name, color) => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const newTag: TagDefinition = {
        id: genId('tag'),
        name: trimmed,
        color,
      };
      set((s) => ({ tags: [...s.tags, newTag] }));
      if (isTauri()) {
        tauriApi.saveAppData('tags', JSON.stringify(get().tags)).catch(() => {});
      }
      return newTag;
    },

    updateTag: (id, patch) => {
      set((s) => ({
        tags: s.tags.map((t) =>
          t.id !== id
            ? t
            : {
                ...t,
                name: patch.name !== undefined && patch.name.trim() ? patch.name.trim() : t.name,
                color: patch.color !== undefined ? patch.color : t.color,
              },
        ),
      }));
      if (isTauri()) {
        tauriApi.saveAppData('tags', JSON.stringify(get().tags)).catch(() => {});
      }
    },

    deleteTag: (id) => {
      set((s) => ({
        tags: s.tags.filter((t) => t.id !== id),
        fileTags: removeTagDefinitionFromMap(s.fileTags, id),
      }));
      if (isTauri()) {
        tauriApi.saveAppData('tags', JSON.stringify(get().tags)).catch(() => {});
        tauriApi.saveAppData('file_tags', JSON.stringify(get().fileTags)).catch(() => {});
      }
    },

    togglePathsTag: (paths, tagId) => {
      const { next, added } = toggleTagOnPaths(get().fileTags, paths, tagId);
      set({ fileTags: next });
      if (isTauri()) {
        tauriApi.saveAppData('file_tags', JSON.stringify(get().fileTags)).catch(() => {});
      }
      return added;
    },

    clearPathsTags: (paths) => {
      const next = clearTagsOnPaths(get().fileTags, paths);
      if (next === get().fileTags) return;
      set({ fileTags: next });
      if (isTauri()) {
        tauriApi.saveAppData('file_tags', JSON.stringify(get().fileTags)).catch(() => {});
      }
    },

    remapFileTagPath: (oldPath, newPath) => {
      const next = remapTaggedPath(get().fileTags, oldPath, newPath);
      if (next === get().fileTags) return;
      set({ fileTags: next });
      if (isTauri()) {
        tauriApi.saveAppData('file_tags', JSON.stringify(get().fileTags)).catch(() => {});
      }
    },

    saveWorkspace: (name, options) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const now = Date.now();
      set((s) => {
        const clonedTree = cloneLayoutTree(s.layoutTree);
        const ws: WorkspaceConfig = {
          id: genId('ws'),
          name: trimmed,
          color: options?.color || DEFAULT_WORKSPACE_COLOR,
          icon: options?.icon || DEFAULT_WORKSPACE_ICON,
          layoutTree: clonedTree,
          activePaneId: s.activePaneId,
          snapshot: {
            layoutTree: cloneLayoutTree(clonedTree),
            activePaneId: s.activePaneId,
            savedAt: now,
          },
          updatedAt: now,
        };
        return { workspaces: [...s.workspaces, ws], activeWorkspaceId: ws.id };
      });
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
      scheduleSaveSession(get());
      get().pushToast('success', `Đã lưu Workspace "${trimmed}"`);
    },

    saveCurrentWorkspace: () => {
      const activeId = get().activeWorkspaceId;
      if (!activeId) return;
      let savedName = '';
      const now = Date.now();
      set((s) => {
        const target = s.workspaces.find((w) => w.id === activeId);
        if (!target) return s;
        savedName = target.name;
        return {
          workspaces: s.workspaces.map((w) =>
            w.id !== activeId
              ? w
              : {
                  ...w,
                  layoutTree: cloneLayoutTree(s.layoutTree),
                  activePaneId: s.activePaneId,
                  updatedAt: now,
                },
          ),
        };
      });
      if (!savedName) return;
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
      get().pushToast('success', `Đã lưu thay đổi vào Workspace "${savedName}"`);
    },

    loadWorkspace: (id) => {
      const targetExists = get().workspaces.some((w) => w.id === id);
      if (!targetExists) return;
      set((s) => {
        const ws = s.workspaces.find((w) => w.id === id);
        if (!ws) return s;
        return {
          layoutTree: cloneLayoutTree(ws.layoutTree),
          activePaneId: ws.activePaneId,
          activeWorkspaceId: ws.id,
        };
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    updateWorkspaceMeta: (id, patch) => {
      set((s) => ({
        workspaces: s.workspaces.map((ws) => {
          if (ws.id !== id) return ws;
          const trimmed = typeof patch.name === 'string' ? patch.name.trim() : '';
          return {
            ...ws,
            name: trimmed || ws.name,
            color: patch.color || ws.color,
            icon: patch.icon || ws.icon,
            updatedAt: Date.now(),
          };
        }),
      }));
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
    },

    duplicateWorkspace: (id) => {
      const src = get().workspaces.find((w) => w.id === id);
      if (!src) return;
      const copyName = `${src.name} (Copy)`;
      set((s) => {
        const idx = s.workspaces.findIndex((w) => w.id === id);
        if (idx === -1) return s;
        const orig = s.workspaces[idx];
        const now = Date.now();
        const treeToClone = orig.layoutTree;
        const paneIdToUse = orig.activePaneId;
        const cloned: WorkspaceConfig = {
          id: genId('ws'),
          name: copyName,
          color: orig.color || DEFAULT_WORKSPACE_COLOR,
          icon: orig.icon || DEFAULT_WORKSPACE_ICON,
          layoutTree: cloneLayoutTree(treeToClone),
          activePaneId: paneIdToUse,
          snapshot: orig.snapshot
            ? {
                layoutTree: cloneLayoutTree(orig.snapshot.layoutTree),
                activePaneId: orig.snapshot.activePaneId,
                savedAt: now,
              }
            : {
                layoutTree: cloneLayoutTree(treeToClone),
                activePaneId: paneIdToUse,
                savedAt: now,
              },
          updatedAt: now,
        };
        return {
          workspaces: [
            ...s.workspaces.slice(0, idx + 1),
            cloned,
            ...s.workspaces.slice(idx + 1),
          ],
        };
      });
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
      get().pushToast('success', `Đã nhân bản "${copyName}"`);
    },

    reorderWorkspace: (id, direction) => {
      set((s) => {
        const idx = s.workspaces.findIndex((w) => w.id === id);
        if (idx === -1) return s;
        const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (targetIdx < 0 || targetIdx >= s.workspaces.length) return s;
        const next = [...s.workspaces];
        const tmp = next[idx];
        next[idx] = next[targetIdx];
        next[targetIdx] = tmp;
        return { workspaces: next };
      });
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
    },

    saveWorkspaceSnapshot: (id) => {
      let wsName = '';
      set((s) => {
        const target = s.workspaces.find((w) => w.id === id);
        if (!target) return s;
        const now = Date.now();
        wsName = target.name;
        const nextTree =
          s.activeWorkspaceId === id ? cloneLayoutTree(s.layoutTree) : target.layoutTree;
        const nextActivePaneId =
          s.activeWorkspaceId === id ? s.activePaneId : target.activePaneId;
        return {
          workspaces: s.workspaces.map((ws) =>
            ws.id !== id
              ? ws
              : {
                  ...ws,
                  layoutTree: nextTree,
                  activePaneId: nextActivePaneId,
                  snapshot: {
                    layoutTree: cloneLayoutTree(nextTree),
                    activePaneId: nextActivePaneId,
                    savedAt: now,
                  },
                  updatedAt: now,
                },
          ),
        };
      });
      if (!wsName) return;
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
      get().pushToast('success', `Đã lưu Snapshot cho "${wsName}"`);
    },

    restoreWorkspaceSnapshot: (id) => {
      let restoredName = '';
      let isActive = false;
      set((s) => {
        const target = s.workspaces.find((w) => w.id === id);
        if (!target || !target.snapshot) return s;
        const snap = target.snapshot;
        restoredName = target.name;
        isActive = s.activeWorkspaceId === id;
        return {
          workspaces: s.workspaces.map((ws) =>
            ws.id !== id
              ? ws
              : {
                  ...ws,
                  layoutTree: cloneLayoutTree(snap.layoutTree),
                  activePaneId: snap.activePaneId,
                  updatedAt: Date.now(),
                },
          ),
          ...(isActive
            ? {
                layoutTree: cloneLayoutTree(snap.layoutTree),
                activePaneId: snap.activePaneId,
              }
            : {}),
        };
      });
      if (!restoredName) return;
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
      if (isActive) {
        syncWatchersFromTree(get().layoutTree);
        scheduleSaveSession(get());
      }
      get().pushToast('info', `Đã đặt lại "${restoredName}" về Snapshot gốc`);
    },

    deleteWorkspace: (id) => {
      set((s) => ({
        workspaces: s.workspaces.filter((w) => w.id !== id),
        activeWorkspaceId: s.activeWorkspaceId === id ? null : s.activeWorkspaceId,
      }));
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
      scheduleSaveSession(get());
    },

    triggerRefresh: (dirPath) => {
      const key = dirPath || '__all__';
      set((s) => ({
        refreshSignals: { ...s.refreshSignals, [key]: (s.refreshSignals[key] || 0) + 1 },
      }));
    },

    setRenamingTarget: (target) => {
      set({ renamingTarget: target });
    },

    pushToast: (kind, message) => {
      const id = genId('toast');
      set((s) => ({ toasts: [...s.toasts, { id, kind, message }].slice(-5) }));
      setTimeout(() => {
        get().dismissToast(id);
      }, 3600);
    },

    dismissToast: (id) => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },

    setActiveOp: (op) => {
      set({ activeOp: op });
    },

    openDiskAnalyzer: (path) => {
      set((s) => ({
        diskAnalyzerOpen: true,
        diskAnalyzerPath: path || s.diskAnalyzerPath,
        systemSettingsOpen: true,
        systemSettingsActiveTab: 'disk_analyzer',
        activeView: 'settings',
        visitedViews: s.visitedViews.includes('settings')
          ? s.visitedViews
          : [...s.visitedViews, 'settings'],
      }));
    },

    closeDiskAnalyzer: () => {
      set((s) => ({
        diskAnalyzerOpen: false,
        activeView: s.activeView === 'disk_analyzer' ? 'explorer' : s.activeView,
      }));
    },

    openUpdater: () => {
      set((s) => ({
        updaterOpen: true,
        systemSettingsOpen: true,
        systemSettingsActiveTab: 'updater',
        activeView: 'settings',
        visitedViews: s.visitedViews.includes('settings')
          ? s.visitedViews
          : [...s.visitedViews, 'settings'],
      }));
    },

    closeUpdater: () => {
      set((s) => ({
        updaterOpen: false,
        activeView: s.activeView === 'updater' ? 'explorer' : s.activeView,
      }));
    },

    setAiConfig: (partial) => {
      set((s) => {
        const nextCfg = { ...s.aiConfig, ...partial };
        return {
          aiConfig: nextCfg,
          aiProviderConfigs: {
            ...s.aiProviderConfigs,
            [nextCfg.provider]: { ...nextCfg },
          },
        };
      });
      if (isTauri()) {
        tauriApi
          .saveAppData('ai_config', JSON.stringify(get().aiConfig))
          .catch(() => {});
        tauriApi
          .saveAppData('ai_provider_configs', JSON.stringify(get().aiProviderConfigs))
          .catch(() => {});
      }
    },

    switchAiProvider: (provider) => {
      const target = get().aiProviderConfigs[provider] ?? DEFAULT_AI_PROVIDER_CONFIGS[provider];
      set({
        aiConfig: { ...target, provider },
        activeAiProfileId: null,
      });
      if (isTauri()) {
        tauriApi
          .saveAppData('ai_config', JSON.stringify(get().aiConfig))
          .catch(() => {});
      }
    },

    saveAiProviderConfigs: (configs, activeProvider) => {
      const normalized: Record<AiProvider, AiConfig> = {
        openai_compatible: { ...configs.openai_compatible, provider: 'openai_compatible' },
        gemini: { ...configs.gemini, provider: 'gemini' },
        claude: { ...configs.claude, provider: 'claude' },
      };
      set({
        aiProviderConfigs: normalized,
        aiConfig: { ...normalized[activeProvider] },
      });
      if (isTauri()) {
        tauriApi
          .saveAppData('ai_provider_configs', JSON.stringify(normalized))
          .catch(() => {});
        tauriApi
          .saveAppData('ai_config', JSON.stringify(get().aiConfig))
          .catch(() => {});
      }
    },

    saveAiProfile: (name, config) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const profile: AiProfile = {
        id: genId('aiprof'),
        name: trimmed,
        config: { ...config },
      };
      set((s) => ({
        aiProfiles: [...s.aiProfiles, profile],
        activeAiProfileId: profile.id,
        aiConfig: { ...config },
        aiProviderConfigs: {
          ...s.aiProviderConfigs,
          [config.provider]: { ...config },
        },
      }));
      if (isTauri()) {
        tauriApi
          .saveAppData('ai_profiles', JSON.stringify(get().aiProfiles))
          .catch(() => {});
        tauriApi
          .saveAppData('ai_config', JSON.stringify(get().aiConfig))
          .catch(() => {});
        tauriApi
          .saveAppData('ai_provider_configs', JSON.stringify(get().aiProviderConfigs))
          .catch(() => {});
      }
      get().pushToast('success', `Đã lưu AI Profile "${trimmed}"`);
    },

    selectAiProfile: (id) => {
      const prof = get().aiProfiles.find((p) => p.id === id);
      if (!prof) return;
      const nextCfg = { ...DEFAULT_AI_CONFIG, ...prof.config };
      set((s) => ({
        activeAiProfileId: prof.id,
        aiConfig: nextCfg,
        aiProviderConfigs: {
          ...s.aiProviderConfigs,
          [nextCfg.provider]: { ...nextCfg },
        },
      }));
      if (isTauri()) {
        tauriApi
          .saveAppData('ai_config', JSON.stringify(get().aiConfig))
          .catch(() => {});
        tauriApi
          .saveAppData('ai_provider_configs', JSON.stringify(get().aiProviderConfigs))
          .catch(() => {});
      }
    },

    deleteAiProfile: (id) => {
      set((s) => ({
        aiProfiles: s.aiProfiles.filter((p) => p.id !== id),
        activeAiProfileId: s.activeAiProfileId === id ? null : s.activeAiProfileId,
      }));
      if (isTauri()) {
        tauriApi
          .saveAppData('ai_profiles', JSON.stringify(get().aiProfiles))
          .catch(() => {});
      }
    },

    openAiSettings: () => {
      set({ aiSettingsOpen: true });
    },

    closeAiSettings: () => {
      set({ aiSettingsOpen: false });
    },

    openAiDiff: (pathA, pathB) => {
      set({
        aiDiffPresetPaths: pathA && pathB ? { pathA, pathB } : null,
        aiDiffOpen: true,
      });
    },

    closeAiDiff: () => {
      set({ aiDiffOpen: false, aiDiffPresetPaths: null });
    },

    openBatchRename: (paths) => {
      if (paths.length === 0) return;
      set({ batchRenamePaths: [...paths], batchRenameOpen: true });
    },

    closeBatchRename: () => {
      set({ batchRenameOpen: false, batchRenamePaths: [] });
    },

    openSystemSettings: () => {
      set((s) => ({
        systemSettingsOpen: true,
        activeView: 'settings',
        visitedViews: s.visitedViews.includes('settings')
          ? s.visitedViews
          : [...s.visitedViews, 'settings'],
      }));
    },

    closeSystemSettings: () => {
      set((s) => ({
        systemSettingsOpen: false,
        activeView: s.activeView === 'settings' ? 'explorer' : s.activeView,
      }));
    },

    openFolderDiff: (left, right, options) => {
      set((s) => {
        const panes = getAllPanes(s.layoutTree);
        const p0Tab = panes[0]?.tabs.find((t) => t.id === panes[0].activeTabId);
        const p1Tab = panes[1]?.tabs.find((t) => t.id === panes[1].activeTabId);
        return {
          folderDiffLeft: left ?? p0Tab?.path ?? 'C:\\',
          folderDiffRight: right ?? p1Tab?.path ?? p0Tab?.path ?? 'C:\\',
          folderDiffAutoRun: Boolean(options?.autoRun),
          folderDiffRunNonce: s.folderDiffRunNonce + 1,
          folderDiffOpen: true,
          activeView: 'folder_diff',
          visitedViews: s.visitedViews.includes('folder_diff')
            ? s.visitedViews
            : [...s.visitedViews, 'folder_diff'],
        };
      });
    },

    closeFolderDiff: () => {
      set((s) => ({
        folderDiffOpen: false,
        folderDiffAutoRun: false,
        activeView: s.activeView === 'folder_diff' ? 'explorer' : s.activeView,
      }));
    },

    openFtpManager: () => {
      set((s) => ({
        ftpManagerOpen: true,
        activeView: 'ftp',
        visitedViews: s.visitedViews.includes('ftp')
          ? s.visitedViews
          : [...s.visitedViews, 'ftp'],
      }));
    },

    closeFtpManager: () => {
      set((s) => ({
        ftpManagerOpen: false,
        activeView: s.activeView === 'ftp' ? 'explorer' : s.activeView,
      }));
    },

    openAppUninstaller: () => {
      set((s) => ({
        appUninstallerOpen: true,
        systemSettingsOpen: true,
        systemSettingsActiveTab: 'uninstaller',
        activeView: 'settings',
        visitedViews: s.visitedViews.includes('settings')
          ? s.visitedViews
          : [...s.visitedViews, 'settings'],
      }));
    },

    closeAppUninstaller: () => {
      set((s) => ({
        appUninstallerOpen: false,
        activeView: s.activeView === 'uninstaller' ? 'explorer' : s.activeView,
      }));
    },

    openDevKit: () => {
      set((s) => ({
        devKitOpen: true,
        activeView: 'devkit',
        visitedViews: s.visitedViews.includes('devkit')
          ? s.visitedViews
          : [...s.visitedViews, 'devkit'],
      }));
    },

    closeDevKit: () => {
      set((s) => ({
        devKitOpen: false,
        activeView: s.activeView === 'devkit' ? 'explorer' : s.activeView,
      }));
    },

    setDevKitActiveTab: (tab) => {
      set({ devKitActiveTab: tab });
    },

    openDevKitTab: (tab) => {
      set((s) => ({
        devKitActiveTab: tab,
        devKitOpen: true,
        activeView: 'devkit',
        visitedViews: s.visitedViews.includes('devkit')
          ? s.visitedViews
          : [...s.visitedViews, 'devkit'],
      }));
    },

    openRedmine: () => {
      set((s) => ({
        redmineOpen: true,
        activeView: 'redmine',
        visitedViews: s.visitedViews.includes('redmine')
          ? s.visitedViews
          : [...s.visitedViews, 'redmine'],
      }));
    },

    closeRedmine: () => {
      set((s) => ({
        redmineOpen: false,
        activeView: s.activeView === 'redmine' ? 'explorer' : s.activeView,
      }));
    },

    setCommandPaletteOpen: (open) => {
      set({ commandPaletteOpen: open });
    },

    toggleCommandPalette: () => {
      set((s) => ({ commandPaletteOpen: !s.commandPaletteOpen }));
    },

    confirmAction: (options) => {
      const prev = get().confirmDialog;
      if (prev) {
        prev.resolve(false);
      }
      return new Promise<boolean>((resolve) => {
        set({
          confirmDialog: {
            options,
            resolve,
          },
        });
      });
    },

    resolveConfirmDialog: (accepted) => {
      const current = get().confirmDialog;
      if (!current) return;
      set({ confirmDialog: null });
      current.resolve(accepted);
    },

    setSystemSettingsActiveTab: (tab) => {
      set(() => ({
        systemSettingsActiveTab: tab,
        ...(tab === 'disk_analyzer' ? { diskAnalyzerOpen: true } : {}),
        ...(tab === 'updater' ? { updaterOpen: true } : {}),
        ...(tab === 'uninstaller' ? { appUninstallerOpen: true } : {}),
        ...(tab === 'windows' ? { systemSettingsOpen: true } : {}),
      }));
    },

    openSystemSettingsTab: (tab) => {
      set((s) => ({
        systemSettingsOpen: true,
        systemSettingsActiveTab: tab,
        activeView: 'settings',
        visitedViews: s.visitedViews.includes('settings')
          ? s.visitedViews
          : [...s.visitedViews, 'settings'],
        ...(tab === 'disk_analyzer' ? { diskAnalyzerOpen: true } : {}),
        ...(tab === 'updater' ? { updaterOpen: true } : {}),
        ...(tab === 'uninstaller' ? { appUninstallerOpen: true } : {}),
      }));
    },

    setActiveView: (view) => {
      if (view === 'folder_diff') {
        const s = get();
        if (!s.folderDiffLeft && !s.folderDiffRight) {
          s.openFolderDiff();
          return;
        }
      }
      if (view === 'disk_analyzer') {
        get().openDiskAnalyzer();
        return;
      }
      if (view === 'updater') {
        get().openUpdater();
        return;
      }
      if (view === 'uninstaller') {
        get().openAppUninstaller();
        return;
      }
      set((s) => ({
        activeView: view,
        visitedViews: s.visitedViews.includes(view)
          ? s.visitedViews
          : [...s.visitedViews, view],
        ...(view === 'ftp' ? { ftpManagerOpen: true } : {}),
        ...(view === 'devkit' ? { devKitOpen: true } : {}),
        ...(view === 'redmine' ? { redmineOpen: true } : {}),
        ...(view === 'settings' ? { systemSettingsOpen: true } : {}),
        ...(view === 'folder_diff' ? { folderDiffOpen: true } : {}),
      }));
    },

    toggleNavRailExpanded: () => {
      set((s) => ({ navRailExpanded: !s.navRailExpanded }));
    },

    setFolderComparePendingLeft: (path) => {
      set({ folderComparePendingLeft: path });
    },

    setTabSelectedDir: (tabId, dirPath) => {
      set((s) => {
        const next = { ...s.tabSelectedDir };
        if (dirPath === null) {
          delete next[tabId];
        } else {
          next[tabId] = dirPath;
        }
        return { tabSelectedDir: next };
      });
    },

    saveFolderDiffHistory: (item) => {
      set((s) => {
        const next = upsertDiffHistory(s.folderDiffHistory, item);
        if (isTauri()) {
          tauriApi
            .saveAppData('diff_history', JSON.stringify(next))
            .catch(() => {});
        }
        return { folderDiffHistory: next };
      });
    },

    togglePinFolderDiffHistory: (id, customName) => {
      set((s) => {
        const next = togglePinDiffHistory(s.folderDiffHistory, id, customName);
        if (isTauri()) {
          tauriApi
            .saveAppData('diff_history', JSON.stringify(next))
            .catch(() => {});
        }
        return { folderDiffHistory: next };
      });
    },

    deleteFolderDiffHistory: (id) => {
      set((s) => {
        const next = s.folderDiffHistory.filter((x) => x.id !== id);
        if (isTauri()) {
          tauriApi
            .saveAppData('diff_history', JSON.stringify(next))
            .catch(() => {});
        }
        return { folderDiffHistory: next };
      });
    },

    clearFolderDiffHistory: (includePinned = false) => {
      set((s) => {
        const next = clearDiffHistory(s.folderDiffHistory, includePinned);
        if (isTauri()) {
          tauriApi
            .saveAppData('diff_history', JSON.stringify(next))
            .catch(() => {});
        }
        return { folderDiffHistory: next };
      });
    },

    setFolderDiffIgnorePatterns: (patterns) => {
      const seen = new Set<string>();
      const cleaned: string[] = [];
      for (const p of patterns) {
        const trimmed = p.trim();
        const key = trimmed.toLowerCase();
        if (trimmed && !seen.has(key)) {
          seen.add(key);
          cleaned.push(trimmed);
        }
      }
      set({ folderDiffIgnorePatterns: cleaned });
      if (isTauri()) {
        tauriApi
          .saveAppData('diff_ignore_patterns', JSON.stringify(cleaned))
          .catch(() => {});
      }
    },

    resetFolderDiffIgnorePatterns: () => {
      set({ folderDiffIgnorePatterns: [...DEFAULT_DIFF_IGNORE_PATTERNS] });
      if (isTauri()) {
        tauriApi
          .saveAppData(
            'diff_ignore_patterns',
            JSON.stringify(DEFAULT_DIFF_IGNORE_PATTERNS),
          )
          .catch(() => {});
      }
    },

    setDraggingFiles: (payload) => {
      set((s) => ({
        draggingFiles: payload,
        dragDropTargetDir: payload ? s.dragDropTargetDir : null,
      }));
    },

    setDragDropTargetDir: (dir) => {
      set((s) => (s.dragDropTargetDir !== dir ? { dragDropTargetDir: dir } : s));
    },

    performFileDrop: async (destDir, mode) => {
      const drag = get().draggingFiles;
      if (!drag || drag.paths.length === 0 || !isTauri()) {
        set({ draggingFiles: null });
        return;
      }

      const normDest = normalizeWinPathKey(destDir);

      const validSources = drag.paths.filter((srcPath) => {
        const normSrc = normalizeWinPathKey(srcPath);
        const parent = getParentPath(srcPath);
        const normParent = parent ? normalizeWinPathKey(parent) : '';
        if (normParent === normDest) return false;
        if (normDest === normSrc || normDest.startsWith(`${normSrc.replace(/\\+$/, '')}\\`)) {
          return false;
        }
        return true;
      });

      if (validSources.length === 0) {
        set({ draggingFiles: null });
        return;
      }

      try {
        let overwrite = false;
        const conflicts = await tauriApi.checkNameConflicts(validSources, destDir);
        if (conflicts.length > 0) {
          const previewNames = conflicts.slice(0, 5).map((n) => `• ${n}`).join('\n');
          const extra =
            conflicts.length > 5 ? `\n...và ${conflicts.length - 5} mục khác` : '';
          const confirmed = await get().confirmAction({
            title: 'Xác nhận ghi đè',
            message: `Thư mục "${getBaseName(destDir)}" đã có ${conflicts.length} mục trùng tên:\n${previewNames}${extra}\n\nBạn có muốn GHI ĐÈ không?`,
            confirmLabel: 'Ghi đè',
            variant: 'warning',
          });
          if (!confirmed) {
            set({ draggingFiles: null });
            return;
          }
          overwrite = true;
        }

        if (mode === 'copy') {
          await tauriApi.copyItems(validSources, destDir, overwrite);
          get().pushToast(
            'success',
            `Đã sao chép ${validSources.length} mục vào "${getBaseName(destDir)}"`,
          );
        } else {
          await tauriApi.moveItems(validSources, destDir, overwrite);
          const normDest = destDir.replace(/[\\/]+$/, '');
          for (const srcPath of validSources) {
            const dstPath = `${normDest}\\${getBaseName(srcPath)}`;
            get().remapFileTagPath(srcPath, dstPath);
          }
          get().setSelectedPaths(drag.sourcePaneId, drag.sourceTabId, []);
          get().pushToast(
            'success',
            `Đã di chuyển (Cut & Paste) ${validSources.length} mục vào "${getBaseName(destDir)}"`,
          );
        }

        const dirsToRefresh = new Set<string>([drag.sourceDir, destDir]);
        for (const srcPath of validSources) {
          const p = getParentPath(srcPath);
          if (p) dirsToRefresh.add(p);
        }
        dirsToRefresh.forEach((d) => get().triggerRefresh(d));
      } catch (err) {
        get().pushToast('error', String(err));
      } finally {
        set({ draggingFiles: null, dragDropTargetDir: null });
      }
    },

    addNetworkHost: (path) => {
      const cleaned = normalizeInputPath(path).replace(/\//g, '\\').replace(/\\+$/, '');
      if (!cleaned.startsWith('\\\\') || cleaned.length <= 2) return;
      set((s) => {
        const lower = cleaned.toLowerCase();
        const filtered = s.networkHosts.filter((h) => h.toLowerCase() !== lower);
        const next = [cleaned, ...filtered].slice(0, 20);
        if (isTauri()) {
          tauriApi.saveAppData('network_hosts', JSON.stringify(next)).catch(() => {});
        }
        return { networkHosts: next };
      });
    },

    removeNetworkHost: (path) => {
      const lower = path.toLowerCase();
      set((s) => {
        const next = s.networkHosts.filter((h) => h.toLowerCase() !== lower);
        if (isTauri()) {
          tauriApi.saveAppData('network_hosts', JSON.stringify(next)).catch(() => {});
        }
        return { networkHosts: next };
      });
    },
  };
});
