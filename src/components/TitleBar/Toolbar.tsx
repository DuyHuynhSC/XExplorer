import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Bookmark,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Copy,
  DownloadCloud,
  Eye,
  EyeOff,
  FileArchive,
  FileEdit,
  FolderGit2,
  FolderKanban,
  GitCompareArrows,
  Grid2x2,
  Grid3x3,
  LayoutPanelLeft,
  Moon,
  PanelLeft,
  PanelRight,
  Pencil,
  PieChart,
  Plus,
  RotateCcw,
  Rows2,
  Save,
  Server,
  Settings,
  Sparkles,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { save } from '@tauri-apps/plugin-dialog';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { LayoutPreset, WorkspaceIconId } from '../../types/explorer';
import { getBaseName, getParentPath } from '../../utils/format';
import { findPane } from '../../utils/layoutTree';
import {
  DEFAULT_WORKSPACE_COLOR,
  DEFAULT_WORKSPACE_ICON,
  getWorkspaceCounts,
  isWorkspaceDirty,
  WORKSPACE_COLORS,
  WORKSPACE_ICONS,
} from '../../utils/workspaceMeta';
import { WorkspaceIcon } from '../Common/WorkspaceIcon';

const PRESET_OPTIONS: Array<{
  id: LayoutPreset;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'single', label: '1 Panel', icon: <Square className="w-3.5 h-3.5" /> },
  { id: 'dual-v', label: '2 Cột (Dọc)', icon: <Columns2 className="w-3.5 h-3.5" /> },
  { id: 'dual-h', label: '2 Hàng (Ngang)', icon: <Rows2 className="w-3.5 h-3.5" /> },
  { id: 'triple', label: '3 Panel', icon: <LayoutPanelLeft className="w-3.5 h-3.5" /> },
  { id: 'quad', label: '4 Panel (2×2)', icon: <Grid2x2 className="w-3.5 h-3.5" /> },
];

export const Toolbar: React.FC = () => {
  const {
    sidebarVisible,
    setSidebarVisible,
    previewVisible,
    setPreviewVisible,
    theme,
    toggleTheme,
    fontScale,
    resetFontScale,
    openDiskAnalyzer,
    openUpdater,
    openAiSettings,
    openAiDiff,
    openBatchRename,
    openSystemSettings,
    openFolderDiff,
    openFtpManager,
    triggerRefresh,
    pushToast,
    showHiddenFiles,
    toggleShowHiddenFiles,
    showGridLines,
    toggleGridLines,
    applyLayoutPreset,
    layoutTree,
    activePaneId,
    workspaces,
    activeWorkspaceId,
    saveWorkspace,
    saveCurrentWorkspace,
    loadWorkspace,
    updateWorkspaceMeta,
    duplicateWorkspace,
    reorderWorkspace,
    saveWorkspaceSnapshot,
    restoreWorkspaceSnapshot,
    deleteWorkspace,
  } = useExplorerStore();

  const [wsOpen, setWsOpen] = useState(false);
  const [zipOpen, setZipOpen] = useState(false);
  const [zipBusy, setZipBusy] = useState(false);
  const [wsName, setWsName] = useState('');
  const [wsColor, setWsColor] = useState<string>(DEFAULT_WORKSPACE_COLOR);
  const [wsIcon, setWsIcon] = useState<WorkspaceIconId>(DEFAULT_WORKSPACE_ICON);
  const [editingWsId, setEditingWsId] = useState<string | null>(null);
  const [editWsName, setEditWsName] = useState('');
  const [editWsColor, setEditWsColor] = useState<string>(DEFAULT_WORKSPACE_COLOR);
  const [editWsIcon, setEditWsIcon] = useState<WorkspaceIconId>(DEFAULT_WORKSPACE_ICON);
  const wsPopoverRef = useRef<HTMLDivElement | null>(null);
  const zipPopoverRef = useRef<HTMLDivElement | null>(null);

  const activePane = findPane(layoutTree, activePaneId);
  const activeTab = activePane?.tabs.find((t) => t.id === activePane.activeTabId);
  const selectedPaths = activeTab?.selectedPaths ?? [];
  const activeDir = activeTab?.path ?? '';
  const singleZipPath =
    selectedPaths.length === 1 && selectedPaths[0].toLowerCase().endsWith('.zip')
      ? selectedPaths[0]
      : null;

  const handleCompressZip = async () => {
    if (selectedPaths.length === 0 || !isTauri() || zipBusy) return;
    setZipOpen(false);
    const baseName =
      selectedPaths.length === 1
        ? getBaseName(selectedPaths[0]).replace(/\.[^/.]+$/, '')
        : getBaseName(activeDir) || 'archive';
    const parent = getParentPath(selectedPaths[0]) || activeDir || 'C:\\';
    const defaultDest = `${parent.replace(/[\\/]+$/, '')}\\${baseName}.zip`;
    const chosen = await save({
      defaultPath: defaultDest,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (!chosen) return;
    setZipBusy(true);
    try {
      await tauriApi.compressToZip(selectedPaths, chosen);
      pushToast('success', `Đã nén thành ${getBaseName(chosen)}`);
      triggerRefresh(activeDir);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setZipBusy(false);
    }
  };

  const handleExtractZip = async (intoSubfolder: boolean) => {
    if (!singleZipPath || !isTauri() || zipBusy) return;
    setZipOpen(false);
    const parent = getParentPath(singleZipPath) || activeDir || 'C:\\';
    const stem = getBaseName(singleZipPath).replace(/\.zip$/i, '');
    const destDir = intoSubfolder
      ? `${parent.replace(/[\\/]+$/, '')}\\${stem}`
      : parent;
    setZipBusy(true);
    try {
      await tauriApi.extractZip(singleZipPath, destDir);
      pushToast(
        'success',
        intoSubfolder ? `Đã giải nén vào thư mục "${stem}"` : 'Đã giải nén tại chỗ',
      );
      triggerRefresh(activeDir);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setZipBusy(false);
    }
  };

  useEffect(() => {
    if (!zipOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (zipPopoverRef.current && !zipPopoverRef.current.contains(e.target as Node)) {
        setZipOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [zipOpen]);

  useEffect(() => {
    if (!wsOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (wsPopoverRef.current && !wsPopoverRef.current.contains(e.target as Node)) {
        setWsOpen(false);
        setEditingWsId(null);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [wsOpen]);

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) || null;
  const activeWsDirty = useMemo(
    () => (activeWs ? isWorkspaceDirty(activeWs, layoutTree, activePaneId) : false),
    [activeWs, layoutTree, activePaneId],
  );

  const handleSaveWs = (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsName.trim()) return;
    saveWorkspace(wsName, { color: wsColor, icon: wsIcon });
    setWsName('');
  };

  const startEditWs = (
    id: string,
    name: string,
    color?: string,
    icon?: WorkspaceIconId,
  ) => {
    setEditingWsId(id);
    setEditWsName(name);
    setEditWsColor(color || DEFAULT_WORKSPACE_COLOR);
    setEditWsIcon(icon || DEFAULT_WORKSPACE_ICON);
  };

  const commitEditWs = (id: string) => {
    if (editWsName.trim()) {
      updateWorkspaceMeta(id, {
        name: editWsName,
        color: editWsColor,
        icon: editWsIcon,
      });
    }
    setEditingWsId(null);
  };

  return (
    <header
      className="h-10 shrink-0 flex items-center justify-between px-2.5 border-b select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Left: Brand & Sidebar toggle */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setSidebarVisible(!sidebarVisible)}
          title={sidebarVisible ? 'Ẩn Sidebar' : 'Hiện Sidebar'}
          aria-label="Toggle Sidebar"
          className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-1.5 pr-2 border-r border-[var(--border-subtle)]">
          <FolderKanban className="w-4 h-4 text-[var(--accent)]" />
          <span className="font-semibold text-[13px] tracking-tight text-[var(--text-primary)]">
            XExplorer
          </span>
        </div>

        {/* Layout Presets */}
        <div className="flex items-center gap-0.5 bg-[var(--bg-muted)] p-0.5 rounded-md border border-[var(--border-subtle)]">
          {PRESET_OPTIONS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyLayoutPreset(p.id)}
              title={p.label}
              aria-label={p.label}
              className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors duration-150"
            >
              {p.icon}
            </button>
          ))}
        </div>
      </div>

      {/* Right: Workspaces, Preview & Theme */}
      <div className="flex items-center gap-1.5 relative">
        {activeWs && (
          <button
            type="button"
            onClick={saveCurrentWorkspace}
            title={
              activeWsDirty
                ? `Lưu thay đổi vào Workspace "${activeWs.name}"`
                : `Workspace "${activeWs.name}" chưa có thay đổi (bấm để lưu lại)`
            }
            aria-label="Lưu Workspace hiện tại"
            className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border cursor-pointer transition-colors duration-150 ${
              activeWsDirty
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-slate-950'
                : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Save className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Lưu</span>
            {activeWsDirty && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
            )}
          </button>
        )}

        <div className="relative" ref={wsPopoverRef}>
          <button
            type="button"
            onClick={() => setWsOpen((v) => !v)}
            title={
              activeWs && activeWsDirty
                ? `Workspace "${activeWs.name}" có thay đổi chưa lưu`
                : 'Quản lý Workspaces'
            }
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
          >
            {activeWs ? (
              <WorkspaceIcon
                icon={activeWs.icon}
                color={activeWs.color || DEFAULT_WORKSPACE_COLOR}
                className="w-3.5 h-3.5 shrink-0"
              />
            ) : (
              <Bookmark className="w-3.5 h-3.5 text-[var(--accent)]" />
            )}
            <span className="max-w-28 truncate">{activeWs?.name || 'Workspaces'}</span>
            {activeWs && (
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  activeWsDirty ? 'bg-amber-400' : ''
                }`}
                style={
                  activeWsDirty
                    ? undefined
                    : { backgroundColor: activeWs.color || DEFAULT_WORKSPACE_COLOR }
                }
              />
            )}
          </button>

          {wsOpen && (
            <div
              className="absolute right-0 top-full mt-1 w-96 rounded-lg border shadow-2xl z-50 p-2.5 space-y-2.5"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div className="flex items-center justify-between text-[0.6875rem] text-[var(--text-secondary)]">
                <span className="font-semibold uppercase tracking-wider">
                  Workspaces ({workspaces.length})
                </span>
                <span className="text-[0.625rem] text-[var(--text-muted)]">
                  Lưu thủ công tab & panel
                </span>
              </div>

              <form onSubmit={handleSaveWs} className="space-y-1.5 pb-2 border-b border-[var(--border-subtle)]">
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={wsName}
                    onChange={(e) => setWsName(e.target.value)}
                    placeholder="Tạo workspace mới từ bố cục hiện tại..."
                    className="flex-1 min-w-0 px-2 py-1 text-xs rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="submit"
                    title="Lưu Workspace mới"
                    className="px-2.5 py-1 rounded bg-[var(--accent)] text-slate-950 font-semibold text-xs hover:opacity-90 cursor-pointer flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Lưu</span>
                  </button>
                </div>

                {/* Color & Icon quick pickers */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1">
                    {WORKSPACE_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setWsColor(c)}
                        title={c}
                        className={`w-3.5 h-3.5 rounded-full cursor-pointer transition-transform ${
                          wsColor === c ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <div className="flex items-center gap-0.5">
                    {WORKSPACE_ICONS.map((ic) => (
                      <button
                        key={ic}
                        type="button"
                        onClick={() => setWsIcon(ic)}
                        className={`p-1 rounded cursor-pointer ${
                          wsIcon === ic
                            ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <WorkspaceIcon
                          icon={ic}
                          color={wsIcon === ic ? wsColor : undefined}
                          className="w-3 h-3"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </form>

              <div className="max-h-72 overflow-y-auto space-y-1">
                {workspaces.length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)] py-3 text-center">
                    Chưa có workspace nào
                  </div>
                ) : (
                  workspaces.map((ws, idx) => {
                    const isActive = ws.id === activeWorkspaceId;
                    const isEditing = editingWsId === ws.id;
                    const counts = getWorkspaceCounts(ws.layoutTree);
                    const wsColorVal = ws.color || DEFAULT_WORKSPACE_COLOR;

                    return (
                      <div
                        key={ws.id}
                        className={`rounded-md border transition-colors ${
                          isActive
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40'
                            : 'bg-[var(--bg-app)]/60 border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {isEditing ? (
                          <div className="p-2 space-y-1.5">
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={editWsName}
                                onChange={(e) => setEditWsName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitEditWs(ws.id);
                                  if (e.key === 'Escape') setEditingWsId(null);
                                }}
                                autoFocus
                                className="flex-1 min-w-0 px-2 py-0.5 text-xs rounded bg-[var(--bg-app)] border border-[var(--accent)] text-[var(--text-primary)] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => commitEditWs(ws.id)}
                                title="Lưu thay đổi"
                                className="p-1 rounded bg-[var(--accent)] text-slate-950 cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingWsId(null)}
                                title="Hủy"
                                className="p-1 rounded bg-[var(--bg-muted)] text-[var(--text-secondary)] cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1">
                                {WORKSPACE_COLORS.map((c) => (
                                  <button
                                    key={c}
                                    type="button"
                                    onClick={() => setEditWsColor(c)}
                                    className={`w-3 h-3 rounded-full cursor-pointer ${
                                      editWsColor === c ? 'ring-2 ring-white scale-110' : 'opacity-70'
                                    }`}
                                    style={{ backgroundColor: c }}
                                  />
                                ))}
                              </div>
                              <div className="flex items-center gap-0.5">
                                {WORKSPACE_ICONS.map((ic) => (
                                  <button
                                    key={ic}
                                    type="button"
                                    onClick={() => setEditWsIcon(ic)}
                                    className={`p-0.5 rounded cursor-pointer ${
                                      editWsIcon === ic
                                        ? 'bg-[var(--bg-active)]'
                                        : 'text-[var(--text-muted)]'
                                    }`}
                                  >
                                    <WorkspaceIcon
                                      icon={ic}
                                      color={editWsIcon === ic ? editWsColor : undefined}
                                      className="w-3 h-3"
                                    />
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-1.5 px-2 py-1.5 text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                loadWorkspace(ws.id);
                                setWsOpen(false);
                              }}
                              className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                            >
                              <WorkspaceIcon
                                icon={ws.icon}
                                color={wsColorVal}
                                className="w-3.5 h-3.5 shrink-0"
                              />
                              <span
                                className={`truncate font-medium ${
                                  isActive ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                                }`}
                              >
                                {ws.name}
                              </span>
                              <span className="text-[0.625rem] font-mono-tabular text-[var(--text-muted)] shrink-0">
                                {counts.panes}P·{counts.tabs}T
                              </span>
                            </button>

                            <div className="flex items-center gap-0.5 shrink-0">
                              {isActive && (
                                <button
                                  type="button"
                                  onClick={() => saveCurrentWorkspace()}
                                  title="Lưu trạng thái tab/panel hiện tại vào Workspace này"
                                  className={`p-1 rounded hover:bg-[var(--bg-active)] cursor-pointer ${
                                    activeWsDirty
                                      ? 'text-[var(--accent)]'
                                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  <Save className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => startEditWs(ws.id, ws.name, ws.color, ws.icon)}
                                title="Đổi tên / Màu / Icon"
                                className="p-1 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => saveWorkspaceSnapshot(ws.id)}
                                title="Lưu Snapshot mốc hiện tại"
                                className="p-1 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] hover:text-[var(--accent-cta)] cursor-pointer"
                              >
                                <Camera className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => restoreWorkspaceSnapshot(ws.id)}
                                title="Đặt lại về Snapshot gốc"
                                className="p-1 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] hover:text-amber-400 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => duplicateWorkspace(ws.id)}
                                title="Nhân bản Workspace"
                                className="p-1 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => reorderWorkspace(ws.id, 'up')}
                                title="Di chuyển lên"
                                className="p-0.5 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                              >
                                <ChevronUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === workspaces.length - 1}
                                onClick={() => reorderWorkspace(ws.id, 'down')}
                                title="Di chuyển xuống"
                                className="p-0.5 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                              >
                                <ChevronDown className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteWorkspace(ws.id)}
                                title="Xóa workspace"
                                className="p-1 rounded hover:text-[var(--destructive)] text-[var(--text-secondary)] cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={selectedPaths.length === 0}
          onClick={() => openBatchRename(selectedPaths)}
          title="Đổi tên hàng loạt các mục đang chọn (F2 khi chọn nhiều mục)"
          className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer disabled:cursor-default transition-colors duration-150"
        >
          <FileEdit className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden xl:inline">Đổi tên loạt</span>
        </button>

        <div className="relative" ref={zipPopoverRef}>
          <button
            type="button"
            disabled={selectedPaths.length === 0 || zipBusy}
            onClick={() => setZipOpen((v) => !v)}
            title="Nén & Giải nén .zip các mục đang chọn"
            className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer disabled:cursor-default transition-colors duration-150"
          >
            <FileArchive className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden xl:inline">ZIP</span>
          </button>

          {zipOpen && (
            <div
              className="absolute right-0 top-full mt-1 w-60 rounded-lg border shadow-xl z-50 p-1 space-y-0.5 text-xs"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <button
                type="button"
                onClick={handleCompressZip}
                className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer text-[var(--text-primary)]"
              >
                Nén {selectedPaths.length} mục thành .zip...
              </button>
              {singleZipPath && (
                <>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    type="button"
                    onClick={() => handleExtractZip(false)}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer text-[var(--text-primary)]"
                  >
                    Giải nén tại đây
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExtractZip(true)}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer text-[var(--text-primary)] truncate"
                  >
                    Giải nén vào "{getBaseName(singleZipPath).replace(/\.zip$/i, '')}\"
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => openFolderDiff()}
          title="So sánh Diff nội dung thư mục giữa 2 Panel (Ctrl+Shift+D)"
          className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
        >
          <FolderGit2 className="w-3.5 h-3.5 text-sky-400" />
          <span className="hidden xl:inline">So sánh Thư mục</span>
        </button>

        <button
          type="button"
          onClick={() => openAiDiff()}
          title="AI So sánh 2 tệp giữa 2 Panel"
          className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
        >
          <GitCompareArrows className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span className="hidden xl:inline">AI Diff</span>
        </button>

        <button
          type="button"
          onClick={openAiSettings}
          title="Cấu hình Local AI & Proxy"
          className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--accent)] cursor-pointer transition-colors duration-150"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">AI</span>
        </button>

        <button
          type="button"
          onClick={openUpdater}
          title="Kiểm tra cập nhật Ứng dụng & Driver"
          className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--accent)] cursor-pointer transition-colors duration-150"
        >
          <DownloadCloud className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Cập nhật</span>
        </button>

        <button
          type="button"
          onClick={() => openDiskAnalyzer('C:\\')}
          title="Phân tích dung lượng & Dọn dẹp ổ đĩa"
          className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--accent-cta)] cursor-pointer transition-colors duration-150"
        >
          <PieChart className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Phân tích ổ đĩa</span>
        </button>

        <button
          type="button"
          onClick={openFtpManager}
          title="Quản lý & Dọn dẹp FTP / FTPS"
          className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-amber-400 cursor-pointer transition-colors duration-150"
        >
          <Server className="w-3.5 h-3.5" />
          <span className="hidden md:inline">FTP</span>
        </button>

        <button
          type="button"
          onClick={toggleShowHiddenFiles}
          title={showHiddenFiles ? 'Ẩn file & folder ẩn (Ctrl+H)' : 'Hiện file & folder ẩn (Ctrl+H)'}
          aria-label="Toggle Hidden Files"
          className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border cursor-pointer transition-colors duration-150 ${
            showHiddenFiles
              ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
              : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {showHiddenFiles ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          <span className="hidden lg:inline">File ẩn</span>
        </button>

        <button
          type="button"
          onClick={toggleGridLines}
          title={showGridLines ? 'Ẩn đường lưới (Gridlines)' : 'Hiện đường lưới (Gridlines)'}
          aria-label="Toggle Grid Lines"
          className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border cursor-pointer transition-colors duration-150 ${
            showGridLines
              ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
              : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Grid3x3 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Lưới</span>
        </button>

        <button
          type="button"
          onClick={() => setPreviewVisible(!previewVisible)}
          title="Bật/tắt Preview Panel (Space)"
          aria-label="Toggle Preview Panel"
          className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border cursor-pointer transition-colors duration-150 ${
            previewVisible
              ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
              : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <PanelRight className="w-3.5 h-3.5" />
          <span>Preview</span>
        </button>

        <button
          type="button"
          onClick={resetFontScale}
          title="Cỡ chữ (Ctrl + Cuộn chuột để đổi, click hoặc Ctrl+0 để đặt lại 100%)"
          className="px-2 py-1 rounded text-[0.6875rem] font-mono-tabular bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
        >
          {Math.round(fontScale * 100)}%
        </button>

        <button
          type="button"
          onClick={openSystemSettings}
          title="Tích hợp hệ thống Windows (Khởi động cùng Win, Menu chuột phải, Phím tắt toàn cục)"
          aria-label="Cài đặt hệ thống"
          className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
        >
          <Settings className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Chuyển sang Light Mode' : 'Chuyển sang Dark Mode'}
          aria-label="Toggle Theme"
          className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        {isTauri() && (
          <button
            type="button"
            onClick={() => tauriApi.hideToTray().catch(() => {})}
            title="Ẩn vào khay hệ thống (System Tray)"
            aria-label="Hide to System Tray"
            className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
          >
            <ArrowDownToLine className="w-4 h-4" />
          </button>
        )}
      </div>
    </header>
  );
};
