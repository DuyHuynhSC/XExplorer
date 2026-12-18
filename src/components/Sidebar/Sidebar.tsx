import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  FileText,
  HardDrive,
  Home,
  Image,
  Monitor,
  Music,
  Network,
  PieChart,
  Plus,
  RefreshCw,
  Server,
  Video,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { DriveInfo, QuickAccessItem } from '../../types/explorer';
import { formatBytes, isUncServerRoot, normalizeInputPath } from '../../utils/format';
import { findPane } from '../../utils/layoutTree';
import {
  DEFAULT_WORKSPACE_COLOR,
  getWorkspaceCounts,
  isWorkspaceDirty,
} from '../../utils/workspaceMeta';
import { WorkspaceIcon } from '../Common/WorkspaceIcon';

function renderQuickIcon(icon: string) {
  switch (icon) {
    case 'home':
      return <Home className="w-3.5 h-3.5 text-[var(--accent)]" />;
    case 'monitor':
      return <Monitor className="w-3.5 h-3.5 text-sky-400" />;
    case 'download':
      return <Download className="w-3.5 h-3.5 text-emerald-400" />;
    case 'file-text':
      return <FileText className="w-3.5 h-3.5 text-amber-400" />;
    case 'image':
      return <Image className="w-3.5 h-3.5 text-purple-400" />;
    case 'video':
      return <Video className="w-3.5 h-3.5 text-rose-400" />;
    case 'music':
      return <Music className="w-3.5 h-3.5 text-pink-400" />;
    default:
      return <Home className="w-3.5 h-3.5" />;
  }
}

export const Sidebar: React.FC = () => {
  const {
    layoutTree,
    activePaneId,
    navigateTab,
    openTab,
    workspaces,
    activeWorkspaceId,
    loadWorkspace,
    openDiskAnalyzer,
    draggingFiles,
    dragDropTargetDir,
    networkHosts,
    addNetworkHost,
    removeNetworkHost,
    tags,
    fileTags,
    updateTabFilter,
  } = useExplorerStore();

  const [quickAccess, setQuickAccess] = useState<QuickAccessItem[]>([]);
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [refreshingDrives, setRefreshingDrives] = useState(false);

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) || null;
  const activeWsDirty = useMemo(
    () => (activeWs ? isWorkspaceDirty(activeWs, layoutTree, activePaneId) : false),
    [activeWs, layoutTree, activePaneId],
  );

  const loadDrives = () => {
    if (!isTauri()) return;
    setRefreshingDrives(true);
    tauriApi
      .getDrives()
      .then(setDrives)
      .catch(() => {})
      .finally(() => setRefreshingDrives(false));
  };

  useEffect(() => {
    if (!isTauri()) return;
    tauriApi.getQuickAccess().then(setQuickAccess).catch(() => {});
    loadDrives();
  }, []);

  const activePane = findPane(layoutTree, activePaneId);
  const activeTab = activePane?.tabs.find((t) => t.id === activePane.activeTabId);

  const handleNavigate = (path: string, e: React.MouseEvent) => {
    if (!activePane || !activeTab) return;
    if (e.ctrlKey || e.button === 1) {
      openTab(activePane.id, path);
    } else {
      navigateTab(activePane.id, activeTab.id, path);
    }
  };

  return (
    <aside
      className="w-52 shrink-0 border-r overflow-y-auto flex flex-col gap-4 py-2.5 px-2 select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Quick Access */}
      <div>
        <div className="px-2 pb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Quick Access
        </div>
        <div className="space-y-0.5">
          {quickAccess.map((item) => {
            const isActive = activeTab?.path.toLowerCase() === item.path.toLowerCase();
            return (
              <button
                key={item.path}
                type="button"
                onClick={(e) => handleNavigate(item.path, e)}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    handleNavigate(item.path, e);
                  }
                }}
                title={item.path}
                data-drop-dir={item.path}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs cursor-pointer transition-colors duration-150 ${
                  draggingFiles && dragDropTargetDir === item.path
                    ? 'bg-[var(--accent-cta-soft)] ring-1 ring-[var(--accent-cta)] text-[var(--accent-cta)] font-medium'
                    : isActive
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {renderQuickIcon(item.icon)}
                <span className="truncate">{item.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Drives */}
      <div>
        <div className="px-2 pb-1 flex items-center justify-between text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          <span>Ổ đĩa (Drives)</span>
          <button
            type="button"
            onClick={loadDrives}
            title="Làm mới danh sách ổ đĩa (cục bộ & ổ mạng)"
            className="p-0.5 rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${refreshingDrives ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="space-y-1">
          {drives.map((drive) => {
            const used = Math.max(0, drive.total_bytes - drive.available_bytes);
            const pct = drive.total_bytes > 0 ? Math.round((used / drive.total_bytes) * 100) : 0;
            const isNetwork = drive.kind === 'Network';
            const isActive =
              activeTab?.path.toLowerCase() === drive.mount_point.toLowerCase();
            return (
              <button
                key={drive.mount_point}
                type="button"
                onClick={(e) => handleNavigate(drive.mount_point, e)}
                title={
                  drive.total_bytes > 0
                    ? `${drive.name} — Còn trống ${formatBytes(drive.available_bytes)} / ${formatBytes(drive.total_bytes)}`
                    : `${drive.name} (${drive.kind})`
                }
                data-drop-dir={drive.mount_point}
                className={`w-full text-left px-2 py-1.5 rounded cursor-pointer transition-colors duration-150 ${
                  draggingFiles && dragDropTargetDir === drive.mount_point
                    ? 'bg-[var(--accent-cta-soft)] ring-1 ring-[var(--accent-cta)]'
                    : isActive
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-xs font-medium">
                  <div className="flex items-center gap-2 min-w-0">
                    {isNetwork ? (
                      <Network className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <HardDrive className="w-3.5 h-3.5 shrink-0 text-[var(--text-secondary)]" />
                    )}
                    <span className="truncate">{drive.name}</span>
                  </div>
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      openDiskAnalyzer(drive.mount_point);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.stopPropagation();
                        openDiskAnalyzer(drive.mount_point);
                      }
                    }}
                    title={`Phân tích dung lượng ${drive.mount_point}`}
                    className="p-0.5 rounded hover:bg-[var(--bg-active)] text-[var(--text-muted)] hover:text-[var(--accent-cta)] shrink-0"
                  >
                    <PieChart className="w-3 h-3" />
                  </span>
                </div>
                {drive.total_bytes > 0 ? (
                  <>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-[var(--bg-muted)] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: pct > 90 ? 'var(--destructive)' : 'var(--accent)',
                        }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between text-[0.625rem] text-[var(--text-secondary)] font-mono-tabular">
                      <span>Trống {formatBytes(drive.available_bytes)}</span>
                      <span>{pct}%</span>
                    </div>
                  </>
                ) : (
                  <div className="mt-1 text-[0.625rem] text-[var(--text-muted)]">
                    {isNetwork ? 'Ổ đĩa mạng' : 'Chưa sẵn sàng'}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Network Hosts / IP Shares */}
      <div>
        <div className="px-2 pb-1 flex items-center justify-between text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          <span>Mạng (IP / Share)</span>
          <button
            type="button"
            onClick={() => {
              const raw = window.prompt(
                'Nhập địa chỉ IP hoặc thư mục chia sẻ (VD: \\\\172.16.2.123 hoặc \\\\172.16.2.123\\Shared):',
                '\\\\',
              );
              if (!raw) return;
              const clean = normalizeInputPath(raw).replace(/\//g, '\\').replace(/\\+$/, '');
              if (!clean.startsWith('\\\\') || clean.length <= 2) return;
              addNetworkHost(clean);
              if (activePane && activeTab) {
                navigateTab(activePane.id, activeTab.id, clean);
              }
            }}
            title="Kết nối tới IP / Thư mục chia sẻ mới"
            className="p-0.5 rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>

        {networkHosts.length === 0 ? (
          <div className="px-2 py-1 text-[0.6875rem] text-[var(--text-muted)]">
            Nhập <span className="font-mono">\\172.16.2.123</span> ở thanh địa chỉ hoặc bấm +
          </div>
        ) : (
          <div className="space-y-0.5">
            {networkHosts.map((host) => {
              const isServerRoot = isUncServerRoot(host);
              const isActive =
                activeTab?.path.replace(/\\+$/, '').toLowerCase() === host.toLowerCase();
              return (
                <div
                  key={host}
                  onClick={(e) => handleNavigate(host, e)}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      handleNavigate(host, e);
                    }
                  }}
                  title={host}
                  data-drop-dir={isServerRoot ? undefined : host}
                  className={`group w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded text-xs cursor-pointer transition-colors duration-150 ${
                    !isServerRoot && draggingFiles && dragDropTargetDir === host
                      ? 'bg-[var(--accent-cta-soft)] ring-1 ring-[var(--accent-cta)] text-[var(--accent-cta)] font-medium'
                      : isActive
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                        : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Server className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                    <span className="truncate font-mono-tabular text-[11px]">{host}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeNetworkHost(host);
                    }}
                    title="Xóa khỏi danh sách"
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--bg-active)] text-[var(--text-muted)] hover:text-rose-400 cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tags màu */}
      {tags.length > 0 && (
        <div>
          <div className="px-2 pb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Tags màu
          </div>
          <div className="space-y-0.5">
            {tags.map((tag) => {
              const isFiltering = activeTab?.filter.tagIds?.includes(tag.id) ?? false;
              const count = Object.values(fileTags).filter((ids) =>
                ids.includes(tag.id),
              ).length;
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => {
                    if (!activePane || !activeTab) return;
                    const current = activeTab.filter.tagIds ?? [];
                    const next = isFiltering
                      ? current.filter((id) => id !== tag.id)
                      : [...current, tag.id];
                    updateTabFilter(activePane.id, activeTab.id, { tagIds: next });
                  }}
                  title={`Lọc theo tag "${tag.name}"`}
                  className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded text-xs cursor-pointer transition-colors duration-150 ${
                    isFiltering
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: tag.color }}
                    />
                    <span className="truncate">{tag.name}</span>
                  </span>
                  {count > 0 && (
                    <span className="text-[0.625rem] font-mono-tabular text-[var(--text-muted)]">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Workspaces */}
      {workspaces.length > 0 && (
        <div>
          <div className="px-2 pb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Workspaces
          </div>
          <div className="space-y-0.5">
            {workspaces.map((ws) => {
              const isActive = ws.id === activeWorkspaceId;
              const counts = getWorkspaceCounts(ws.layoutTree);
              const color = ws.color || DEFAULT_WORKSPACE_COLOR;
              return (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => loadWorkspace(ws.id)}
                  className={`w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded text-xs cursor-pointer transition-colors duration-150 ${
                    isActive
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <WorkspaceIcon
                      icon={ws.icon}
                      color={color}
                      className="w-3.5 h-3.5 shrink-0"
                    />
                    <span className="truncate">{ws.name}</span>
                    {isActive && activeWsDirty && (
                      <span
                        title="Có thay đổi chưa lưu"
                        className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                      />
                    )}
                  </div>
                  <span className="text-[0.625rem] font-mono-tabular text-[var(--text-muted)] shrink-0">
                    {counts.panes}P·{counts.tabs}T
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
};
