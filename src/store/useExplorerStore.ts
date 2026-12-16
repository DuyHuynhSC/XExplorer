import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import { tauriApi, isTauri } from '../services/tauriApi';
import type {
  AiConfig,
  AiProfile,
  ClipboardState,
  ColumnWidths,
  FileOpProgress,
  FilterCriteria,
  FilterPreset,
  LayoutNode,
  LayoutPreset,
  PaneNode,
  SplitDirection,
  TabState,
  ToastItem,
  WorkspaceConfig,
  WorkspaceIconId,
} from '../types/explorer';
import { getBaseName, getParentPath } from '../utils/format';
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
  aiProfiles: AiProfile[];
  activeAiProfileId: string | null;
  aiSettingsOpen: boolean;
  aiDiffOpen: boolean;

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
  setFontScale: (scale: number) => void;
  adjustFontScale: (delta: number) => void;
  resetFontScale: () => void;
  setColumnWidth: (col: keyof ColumnWidths, width: number) => void;
  resetColumnWidth: (col: keyof ColumnWidths) => void;
  toggleShowHiddenFiles: () => void;
  toggleGridLines: () => void;

  addFilterPreset: (name: string, color: string, criteria: FilterCriteria) => void;
  deleteFilterPreset: (id: string) => void;

  saveWorkspace: (
    name: string,
    options?: { color?: string; icon?: WorkspaceIconId },
  ) => void;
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
  saveAiProfile: (name: string, config: AiConfig) => void;
  selectAiProfile: (id: string) => void;
  deleteAiProfile: (id: string) => void;
  openAiSettings: () => void;
  closeAiSettings: () => void;
  openAiDiff: () => void;
  closeAiDiff: () => void;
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

    if (current.activeWorkspaceId) {
      const hasActive = current.workspaces.some((w) => w.id === current.activeWorkspaceId);
      if (hasActive) {
        useExplorerStore.setState((s) => {
          const target = s.workspaces.find((w) => w.id === s.activeWorkspaceId);
          if (target) {
            target.layoutTree = cloneLayoutTree(s.layoutTree);
            target.activePaneId = s.activePaneId;
            target.updatedAt = Date.now();
          }
        });
        tauriApi
          .saveAppData('workspaces', JSON.stringify(useExplorerStore.getState().workspaces))
          .catch(() => {});
      }
    }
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

export const useExplorerStore = create<ExplorerStore>()(
  immer((set, get) => ({
    initialized: false,
    layoutTree: initialLayout.tree,
    activePaneId: initialLayout.activePaneId,
    clipboard: null,
    workspaces: [],
    activeWorkspaceId: null,
    filterPresets: DEFAULT_PRESETS,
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
    aiProfiles: [],
    activeAiProfileId: null,
    aiSettingsOpen: false,
    aiDiffOpen: false,

    initialize: async () => {
      if (get().initialized) return;
      if (isTauri()) {
        try {
          const [sessionRaw, wsRaw, presetsRaw, aiRaw, profilesRaw] = await Promise.all([
            tauriApi.loadAppData('session'),
            tauriApi.loadAppData('workspaces'),
            tauriApi.loadAppData('filter_presets'),
            tauriApi.loadAppData('ai_config'),
            tauriApi.loadAppData('ai_profiles'),
          ]);

          set((s) => {
            let restoredActiveWsId: string | null = null;
            if (sessionRaw) {
              try {
                const parsed = JSON.parse(sessionRaw) as PersistedSession;
                if (parsed.layoutTree) {
                  s.layoutTree = parsed.layoutTree;
                  const panes = getAllPanes(parsed.layoutTree);
                  s.activePaneId =
                    panes.find((p) => p.id === parsed.activePaneId)?.id || panes[0]?.id || s.activePaneId;
                }
                if (typeof parsed.activeWorkspaceId === 'string') {
                  restoredActiveWsId = parsed.activeWorkspaceId;
                }
                if (typeof parsed.previewVisible === 'boolean') s.previewVisible = parsed.previewVisible;
                if (typeof parsed.previewWidth === 'number') s.previewWidth = parsed.previewWidth;
                if (typeof parsed.sidebarVisible === 'boolean') s.sidebarVisible = parsed.sidebarVisible;
                if (parsed.theme === 'dark' || parsed.theme === 'light') s.theme = parsed.theme;
                if (typeof parsed.fontScale === 'number') {
                  s.fontScale = Math.min(1.6, Math.max(0.75, Math.round(parsed.fontScale * 100) / 100));
                }
                if (parsed.columnWidths) {
                  s.columnWidths = { ...DEFAULT_COLUMN_WIDTHS, ...parsed.columnWidths };
                }
                if (typeof parsed.showHiddenFiles === 'boolean') {
                  s.showHiddenFiles = parsed.showHiddenFiles;
                }
                if (typeof parsed.showGridLines === 'boolean') {
                  s.showGridLines = parsed.showGridLines;
                }
              } catch {
                // Ignore corrupted session
              }
            }
            if (wsRaw) {
              try {
                const rawList = JSON.parse(wsRaw) as WorkspaceConfig[];
                if (Array.isArray(rawList)) {
                  s.workspaces = rawList.map(normalizeWorkspace);
                }
              } catch {
                // Ignore
              }
            }
            if (restoredActiveWsId && s.workspaces.some((w) => w.id === restoredActiveWsId)) {
              s.activeWorkspaceId = restoredActiveWsId;
            }
            if (presetsRaw) {
              try {
                const parsed = JSON.parse(presetsRaw) as FilterPreset[];
                if (Array.isArray(parsed) && parsed.length > 0) {
                  s.filterPresets = parsed;
                }
              } catch {
                // Ignore
              }
            }
            if (aiRaw) {
              try {
                const parsed = JSON.parse(aiRaw) as Partial<AiConfig>;
                s.aiConfig = { ...DEFAULT_AI_CONFIG, ...parsed };
              } catch {
                // Ignore
              }
            }
            if (profilesRaw) {
              try {
                const parsed = JSON.parse(profilesRaw) as AiProfile[];
                if (Array.isArray(parsed)) s.aiProfiles = parsed;
              } catch {
                // Ignore
              }
            }
            s.initialized = true;
          });
        } catch {
          set((s) => {
            s.initialized = true;
          });
        }
      } else {
        set((s) => {
          s.initialized = true;
        });
      }

      document.documentElement.setAttribute('data-theme', get().theme);
      document.documentElement.style.fontSize = `${16 * get().fontScale}px`;
      syncWatchersFromTree(get().layoutTree);
    },

    setActivePane: (paneId) => {
      set((s) => {
        s.activePaneId = paneId;
      });
    },

    applyLayoutPreset: (preset) => {
      set((s) => {
        const currentPane = findPane(s.layoutTree, s.activePaneId);
        const activeTab = currentPane?.tabs.find((t) => t.id === currentPane.activeTabId);
        const defaultPath = activeTab?.path || 'C:\\';
        const next = createPresetLayout(preset, defaultPath);
        s.layoutTree = next.tree;
        s.activePaneId = next.activePaneId;
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    splitActiveOrTargetPane: (paneId, direction, path) => {
      set((s) => {
        const { tree, newPaneId } = splitPane(s.layoutTree, paneId, direction, path);
        s.layoutTree = tree;
        s.activePaneId = newPaneId;
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    closeTargetPane: (paneId) => {
      set((s) => {
        const panes = getAllPanes(s.layoutTree);
        if (panes.length <= 1) return;
        const nextTree = closePane(s.layoutTree, paneId);
        if (nextTree) {
          s.layoutTree = nextTree;
          const remaining = getAllPanes(nextTree);
          if (!findPane(nextTree, s.activePaneId) && remaining[0]) {
            s.activePaneId = remaining[0].id;
          }
        }
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    setSplitRatio: (splitId, ratio) => {
      set((s) => {
        s.layoutTree = updateSplitRatio(s.layoutTree, splitId, ratio);
      });
      scheduleSaveSession(get());
    },

    openTab: (paneId, path) => {
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (pane) => {
          const active = pane.tabs.find((t) => t.id === pane.activeTabId);
          const tab = createDefaultTab(path || active?.path || 'C:\\');
          return {
            ...pane,
            tabs: [...pane.tabs, tab],
            activeTabId: tab.id,
          };
        });
        s.activePaneId = paneId;
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    closeTab: (paneId, tabId) => {
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (pane) => {
          const target = pane.tabs.find((t) => t.id === tabId);
          if (!target || target.pinned || pane.tabs.length <= 1) return pane;
          const idx = pane.tabs.findIndex((t) => t.id === tabId);
          const remaining = pane.tabs.filter((t) => t.id !== tabId);
          const nextActive =
            pane.activeTabId === tabId
              ? remaining[Math.max(0, idx - 1)].id
              : pane.activeTabId;
          return { ...pane, tabs: remaining, activeTabId: nextActive };
        });
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    closeOtherTabs: (paneId, tabId) => {
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (pane) => {
          const remaining = pane.tabs.filter((t) => t.id === tabId || t.pinned);
          return { ...pane, tabs: remaining, activeTabId: tabId };
        });
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    duplicateTab: (paneId, tabId) => {
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (pane) => {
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
        });
      });
      scheduleSaveSession(get());
    },

    togglePinTab: (paneId, tabId) => {
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (pane) => {
          const nextTabs = pane.tabs.map((t) =>
            t.id === tabId ? { ...t, pinned: !t.pinned } : t,
          );
          // Pinned tabs stay at front
          nextTabs.sort((a, b) => Number(b.pinned) - Number(a.pinned));
          return { ...pane, tabs: nextTabs };
        });
      });
      scheduleSaveSession(get());
    },

    toggleLockTab: (paneId, tabId) => {
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (pane) => ({
          ...pane,
          tabs: pane.tabs.map((t) => (t.id === tabId ? { ...t, locked: !t.locked } : t)),
        }));
      });
      scheduleSaveSession(get());
    },

    renameTab: (paneId, tabId, customTitle) => {
      const cleaned = customTitle?.trim();
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (pane) => ({
          ...pane,
          tabs: pane.tabs.map((t) =>
            t.id === tabId ? { ...t, customTitle: cleaned || undefined } : t,
          ),
        }));
      });
      scheduleSaveSession(get());
    },

    selectTab: (paneId, tabId) => {
      set((s) => {
        s.activePaneId = paneId;
        s.layoutTree = updatePane(s.layoutTree, paneId, (pane) => ({
          ...pane,
          activeTabId: tabId,
        }));
      });
      scheduleSaveSession(get());
    },

    moveTab: (sourcePaneId, targetPaneId, tabId, targetIndex) => {
      set((s) => {
        s.layoutTree = moveTabBetweenPanes(
          s.layoutTree,
          sourcePaneId,
          targetPaneId,
          tabId,
          targetIndex,
        );
        s.activePaneId = targetPaneId;
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    cycleActiveTab: (delta) => {
      set((s) => {
        const pane = findPane(s.layoutTree, s.activePaneId);
        if (!pane || pane.tabs.length <= 1) return;
        const idx = pane.tabs.findIndex((t) => t.id === pane.activeTabId);
        const nextIdx = (idx + delta + pane.tabs.length) % pane.tabs.length;
        s.layoutTree = updatePane(s.layoutTree, pane.id, (p) => ({
          ...p,
          activeTabId: p.tabs[nextIdx].id,
        }));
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

      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (p) => ({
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
        }));
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    goBack: (paneId, tabId) => {
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (p) => ({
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
        }));
      });
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    goForward: (paneId, tabId) => {
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (p) => ({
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
        }));
      });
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
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (p: PaneNode) => ({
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
        }));
      });
      scheduleSaveSession(get());
    },

    updateTabFilter: (paneId, tabId, partial) => {
      get().updateTabState(paneId, tabId, (tab) => {
        tab.filter = { ...tab.filter, ...partial };
      });
    },

    setSelectedPaths: (paneId, tabId, paths) => {
      set((s) => {
        s.layoutTree = updatePane(s.layoutTree, paneId, (p) => ({
          ...p,
          tabs: p.tabs.map((t) => (t.id === tabId ? { ...t, selectedPaths: paths } : t)),
        }));
      });
    },

    setClipboard: (clipboard) => {
      set((s) => {
        s.clipboard = clipboard;
      });
    },

    setPreviewVisible: (visible) => {
      set((s) => {
        s.previewVisible = visible;
      });
      scheduleSaveSession(get());
    },

    setPreviewWidth: (width) => {
      set((s) => {
        const maxW =
          typeof window !== 'undefined'
            ? Math.max(640, Math.floor(window.innerWidth * 0.8))
            : 1400;
        s.previewWidth = Math.max(240, Math.min(maxW, Math.round(width)));
      });
      scheduleSaveSession(get());
    },

    setSidebarVisible: (visible) => {
      set((s) => {
        s.sidebarVisible = visible;
      });
      scheduleSaveSession(get());
    },

    toggleTheme: () => {
      set((s) => {
        s.theme = s.theme === 'dark' ? 'light' : 'dark';
      });
      document.documentElement.setAttribute('data-theme', get().theme);
      scheduleSaveSession(get());
    },

    setFontScale: (scale) => {
      const clamped = Math.min(1.6, Math.max(0.75, Math.round(scale * 100) / 100));
      set((s) => {
        s.fontScale = clamped;
      });
      document.documentElement.style.fontSize = `${16 * clamped}px`;
      scheduleSaveSession(get());
    },

    adjustFontScale: (delta) => {
      get().setFontScale(get().fontScale + delta);
    },

    resetFontScale: () => {
      get().setFontScale(1);
    },

    setColumnWidth: (col, width) => {
      const [min, max] = COLUMN_BOUNDS[col];
      const clamped = Math.round(Math.min(max, Math.max(min, width)));
      set((s) => {
        s.columnWidths[col] = clamped;
      });
      scheduleSaveSession(get());
    },

    resetColumnWidth: (col) => {
      get().setColumnWidth(col, DEFAULT_COLUMN_WIDTHS[col]);
    },

    toggleShowHiddenFiles: () => {
      set((s) => {
        s.showHiddenFiles = !s.showHiddenFiles;
      });
      scheduleSaveSession(get());
    },

    toggleGridLines: () => {
      set((s) => {
        s.showGridLines = !s.showGridLines;
      });
      scheduleSaveSession(get());
    },

    addFilterPreset: (name, color, criteria) => {
      set((s) => {
        s.filterPresets.push({
          id: genId('preset'),
          name,
          color,
          criteria: { ...criteria },
        });
      });
      if (isTauri()) {
        tauriApi
          .saveAppData('filter_presets', JSON.stringify(get().filterPresets))
          .catch(() => {});
      }
    },

    deleteFilterPreset: (id) => {
      set((s) => {
        s.filterPresets = s.filterPresets.filter((p) => p.id !== id);
      });
      if (isTauri()) {
        tauriApi
          .saveAppData('filter_presets', JSON.stringify(get().filterPresets))
          .catch(() => {});
      }
    },

    saveWorkspace: (name, options) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const now = Date.now();
      set((s) => {
        if (s.activeWorkspaceId) {
          const prev = s.workspaces.find((w) => w.id === s.activeWorkspaceId);
          if (prev) {
            prev.layoutTree = cloneLayoutTree(s.layoutTree);
            prev.activePaneId = s.activePaneId;
            prev.updatedAt = now;
          }
        }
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
        s.workspaces.push(ws);
        s.activeWorkspaceId = ws.id;
      });
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
      scheduleSaveSession(get());
      get().pushToast('success', `Đã lưu Workspace "${trimmed}"`);
    },

    loadWorkspace: (id) => {
      const targetExists = get().workspaces.some((w) => w.id === id);
      if (!targetExists) return;
      const now = Date.now();
      set((s) => {
        if (s.activeWorkspaceId && s.activeWorkspaceId !== id) {
          const prev = s.workspaces.find((w) => w.id === s.activeWorkspaceId);
          if (prev) {
            prev.layoutTree = cloneLayoutTree(s.layoutTree);
            prev.activePaneId = s.activePaneId;
            prev.updatedAt = now;
          }
        }
        const ws = s.workspaces.find((w) => w.id === id);
        if (!ws) return;
        s.layoutTree = cloneLayoutTree(ws.layoutTree);
        s.activePaneId = ws.activePaneId;
        s.activeWorkspaceId = ws.id;
      });
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
      syncWatchersFromTree(get().layoutTree);
      scheduleSaveSession(get());
    },

    updateWorkspaceMeta: (id, patch) => {
      set((s) => {
        const ws = s.workspaces.find((w) => w.id === id);
        if (!ws) return;
        if (typeof patch.name === 'string') {
          const trimmed = patch.name.trim();
          if (trimmed) ws.name = trimmed;
        }
        if (patch.color) ws.color = patch.color;
        if (patch.icon) ws.icon = patch.icon;
        ws.updatedAt = Date.now();
      });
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
        if (idx === -1) return;
        const orig = s.workspaces[idx];
        const now = Date.now();
        const isLive = s.activeWorkspaceId === orig.id;
        const treeToClone = isLive ? s.layoutTree : orig.layoutTree;
        const paneIdToUse = isLive ? s.activePaneId : orig.activePaneId;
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
        s.workspaces.splice(idx + 1, 0, cloned);
      });
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
      get().pushToast('success', `Đã nhân bản "${copyName}"`);
    },

    reorderWorkspace: (id, direction) => {
      set((s) => {
        const idx = s.workspaces.findIndex((w) => w.id === id);
        if (idx === -1) return;
        const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (targetIdx < 0 || targetIdx >= s.workspaces.length) return;
        const tmp = s.workspaces[idx];
        s.workspaces[idx] = s.workspaces[targetIdx];
        s.workspaces[targetIdx] = tmp;
      });
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
    },

    saveWorkspaceSnapshot: (id) => {
      let wsName = '';
      set((s) => {
        const ws = s.workspaces.find((w) => w.id === id);
        if (!ws) return;
        const now = Date.now();
        if (s.activeWorkspaceId === id) {
          ws.layoutTree = cloneLayoutTree(s.layoutTree);
          ws.activePaneId = s.activePaneId;
        }
        ws.snapshot = {
          layoutTree: cloneLayoutTree(ws.layoutTree),
          activePaneId: ws.activePaneId,
          savedAt: now,
        };
        ws.updatedAt = now;
        wsName = ws.name;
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
        const ws = s.workspaces.find((w) => w.id === id);
        if (!ws || !ws.snapshot) return;
        ws.layoutTree = cloneLayoutTree(ws.snapshot.layoutTree);
        ws.activePaneId = ws.snapshot.activePaneId;
        ws.updatedAt = Date.now();
        restoredName = ws.name;
        if (s.activeWorkspaceId === id) {
          s.layoutTree = cloneLayoutTree(ws.snapshot.layoutTree);
          s.activePaneId = ws.snapshot.activePaneId;
          isActive = true;
        }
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
      set((s) => {
        s.workspaces = s.workspaces.filter((w) => w.id !== id);
        if (s.activeWorkspaceId === id) s.activeWorkspaceId = null;
      });
      if (isTauri()) {
        tauriApi.saveAppData('workspaces', JSON.stringify(get().workspaces)).catch(() => {});
      }
      scheduleSaveSession(get());
    },

    triggerRefresh: (dirPath) => {
      set((s) => {
        const key = dirPath || '__all__';
        s.refreshSignals[key] = (s.refreshSignals[key] || 0) + 1;
      });
    },

    setRenamingTarget: (target) => {
      set((s) => {
        s.renamingTarget = target;
      });
    },

    pushToast: (kind, message) => {
      const id = genId('toast');
      set((s) => {
        s.toasts.push({ id, kind, message });
        if (s.toasts.length > 5) s.toasts.shift();
      });
      setTimeout(() => {
        get().dismissToast(id);
      }, 3600);
    },

    dismissToast: (id) => {
      set((s) => {
        s.toasts = s.toasts.filter((t) => t.id !== id);
      });
    },

    setActiveOp: (op) => {
      set((s) => {
        s.activeOp = op;
      });
    },

    openDiskAnalyzer: (path) => {
      set((s) => {
        s.diskAnalyzerOpen = true;
        if (path) s.diskAnalyzerPath = path;
      });
    },

    closeDiskAnalyzer: () => {
      set((s) => {
        s.diskAnalyzerOpen = false;
      });
    },

    openUpdater: () => {
      set((s) => {
        s.updaterOpen = true;
      });
    },

    closeUpdater: () => {
      set((s) => {
        s.updaterOpen = false;
      });
    },

    setAiConfig: (partial) => {
      set((s) => {
        s.aiConfig = { ...s.aiConfig, ...partial };
      });
      if (isTauri()) {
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
      set((s) => {
        s.aiProfiles.push(profile);
        s.activeAiProfileId = profile.id;
        s.aiConfig = { ...config };
      });
      if (isTauri()) {
        tauriApi
          .saveAppData('ai_profiles', JSON.stringify(get().aiProfiles))
          .catch(() => {});
        tauriApi
          .saveAppData('ai_config', JSON.stringify(get().aiConfig))
          .catch(() => {});
      }
      get().pushToast('success', `Đã lưu AI Profile "${trimmed}"`);
    },

    selectAiProfile: (id) => {
      const prof = get().aiProfiles.find((p) => p.id === id);
      if (!prof) return;
      set((s) => {
        s.activeAiProfileId = prof.id;
        s.aiConfig = { ...DEFAULT_AI_CONFIG, ...prof.config };
      });
      if (isTauri()) {
        tauriApi
          .saveAppData('ai_config', JSON.stringify(get().aiConfig))
          .catch(() => {});
      }
    },

    deleteAiProfile: (id) => {
      set((s) => {
        s.aiProfiles = s.aiProfiles.filter((p) => p.id !== id);
        if (s.activeAiProfileId === id) s.activeAiProfileId = null;
      });
      if (isTauri()) {
        tauriApi
          .saveAppData('ai_profiles', JSON.stringify(get().aiProfiles))
          .catch(() => {});
      }
    },

    openAiSettings: () => {
      set((s) => {
        s.aiSettingsOpen = true;
      });
    },

    closeAiSettings: () => {
      set((s) => {
        s.aiSettingsOpen = false;
      });
    },

    openAiDiff: () => {
      set((s) => {
        s.aiDiffOpen = true;
      });
    },

    closeAiDiff: () => {
      set((s) => {
        s.aiDiffOpen = false;
      });
    },
  })),
);
