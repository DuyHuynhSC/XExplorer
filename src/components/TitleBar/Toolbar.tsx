import React, { useState } from 'react';
import {
  ArrowDownToLine,
  Bookmark,
  Columns2,
  DownloadCloud,
  Eye,
  EyeOff,
  FolderGit2,
  FolderKanban,
  GitCompareArrows,
  Grid2x2,
  Grid3x3,
  LayoutPanelLeft,
  Moon,
  PanelLeft,
  PanelRight,
  PieChart,
  Plus,
  Rows2,
  Sparkles,
  Square,
  Sun,
  Trash2,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { LayoutPreset } from '../../types/explorer';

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
    openFolderDiff,
    showHiddenFiles,
    toggleShowHiddenFiles,
    showGridLines,
    toggleGridLines,
    applyLayoutPreset,
    workspaces,
    activeWorkspaceId,
    saveWorkspace,
    loadWorkspace,
    deleteWorkspace,
  } = useExplorerStore();

  const [wsOpen, setWsOpen] = useState(false);
  const [wsName, setWsName] = useState('');

  const handleSaveWs = (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsName.trim()) return;
    saveWorkspace(wsName);
    setWsName('');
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
        <div className="relative">
          <button
            type="button"
            onClick={() => setWsOpen((v) => !v)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
          >
            <Bookmark className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>
              {workspaces.find((w) => w.id === activeWorkspaceId)?.name || 'Workspaces'}
            </span>
          </button>

          {wsOpen && (
            <div
              className="absolute right-0 top-full mt-1 w-64 rounded-lg border shadow-xl z-50 p-2"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <form onSubmit={handleSaveWs} className="flex gap-1 mb-2">
                <input
                  type="text"
                  value={wsName}
                  onChange={(e) => setWsName(e.target.value)}
                  placeholder="Tên workspace mới..."
                  className="flex-1 min-w-0 px-2 py-1 text-xs rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="submit"
                  title="Lưu Workspace hiện tại"
                  className="px-2 py-1 rounded bg-[var(--accent)] text-slate-950 font-medium text-xs hover:opacity-90 cursor-pointer flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>

              <div className="max-h-48 overflow-y-auto space-y-0.5">
                {workspaces.length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)] py-2 text-center">
                    Chưa có workspace nào
                  </div>
                ) : (
                  workspaces.map((ws) => (
                    <div
                      key={ws.id}
                      className={`flex items-center justify-between px-2 py-1.5 rounded text-xs cursor-pointer transition-colors ${
                        ws.id === activeWorkspaceId
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          loadWorkspace(ws.id);
                          setWsOpen(false);
                        }}
                        className="flex-1 text-left truncate cursor-pointer"
                      >
                        {ws.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteWorkspace(ws.id)}
                        title="Xóa workspace"
                        className="p-0.5 rounded hover:text-[var(--destructive)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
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
