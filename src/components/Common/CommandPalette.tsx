import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Briefcase,
  Bug,
  DownloadCloud,
  Eye,
  FolderGit2,
  FolderOpen,
  Globe,
  Grid,
  Moon,
  Network,
  PackageX,
  PanelLeft,
  PanelRight,
  PieChart,
  Search,
  Server,
  Settings,
  Sun,
  Terminal,
  Wrench,
} from 'lucide-react';
import { useExplorerStore } from '../../store/useExplorerStore';
import { getAllPanes } from '../../utils/layoutTree';

interface PaletteItem {
  id: string;
  category: string;
  label: string;
  subtitle?: string;
  shortcut?: string;
  icon: React.ReactNode;
  action: () => void;
}

export const CommandPalette: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    setActiveView,
    openDevKitTab,
    openSystemSettingsTab,
    workspaces,
    loadWorkspace,
    layoutTree,
    setActivePane,
    selectTab,
    theme,
    toggleTheme,
    showHiddenFiles,
    toggleShowHiddenFiles,
    showGridLines,
    toggleGridLines,
    sidebarVisible,
    setSidebarVisible,
    previewVisible,
    setPreviewVisible,
    navRailExpanded,
    toggleNavRailExpanded,
  } = useExplorerStore();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [commandPaletteOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [
      {
        id: 'view-explorer',
        category: 'Công cụ',
        label: 'Duyệt File & Thư mục',
        shortcut: 'Ctrl+1',
        icon: <FolderOpen className="w-4 h-4 text-amber-400" />,
        action: () => setActiveView('explorer'),
      },
      {
        id: 'view-diff',
        category: 'Công cụ',
        label: 'So sánh Thư mục (Diff)',
        shortcut: 'Ctrl+2',
        icon: <FolderGit2 className="w-4 h-4 text-sky-400" />,
        action: () => setActiveView('folder_diff'),
      },
      {
        id: 'view-ftp',
        category: 'Công cụ',
        label: 'Quản lý & Tải FTP',
        shortcut: 'Ctrl+3',
        icon: <Server className="w-4 h-4 text-orange-400" />,
        action: () => setActiveView('ftp'),
      },
      {
        id: 'view-devkit',
        category: 'Công cụ',
        label: 'DevKit Hub — Công cụ Lập trình viên',
        shortcut: 'Ctrl+4',
        icon: <Terminal className="w-4 h-4 text-cyan-400" />,
        action: () => setActiveView('devkit'),
      },
      {
        id: 'view-redmine',
        category: 'Công cụ',
        label: 'Redmine AI Agent — Phân tích lỗi & Q&A',
        shortcut: 'Ctrl+5',
        icon: <Bug className="w-4 h-4 text-pink-400" />,
        action: () => setActiveView('redmine'),
      },
      {
        id: 'view-projects',
        category: 'Công cụ',
        label: 'Quản lý Dự án',
        shortcut: 'Ctrl+6',
        icon: <Briefcase className="w-4 h-4 text-teal-400" />,
        action: () => setActiveView('projects'),
      },
      {
        id: 'view-settings',
        category: 'Công cụ',
        label: 'Cài đặt & Hệ thống',
        shortcut: 'Ctrl+7',
        icon: <Settings className="w-4 h-4 text-[var(--text-secondary)]" />,
        action: () => setActiveView('settings'),
      },
      {
        id: 'settings-disk',
        category: 'Cài đặt & Hệ thống',
        label: 'Phân tích Dung lượng Ổ đĩa',
        subtitle: 'Cài đặt → Phân tích Dung lượng',
        icon: <PieChart className="w-4 h-4 text-emerald-400" />,
        action: () => openSystemSettingsTab('disk_analyzer'),
      },
      {
        id: 'settings-updater',
        category: 'Cài đặt & Hệ thống',
        label: 'Cập nhật App & Driver',
        subtitle: 'Cài đặt → Cập nhật App',
        icon: <DownloadCloud className="w-4 h-4 text-violet-400" />,
        action: () => openSystemSettingsTab('updater'),
      },
      {
        id: 'settings-uninstaller',
        category: 'Cài đặt & Hệ thống',
        label: 'Gỡ Cài đặt (Deep Clean)',
        subtitle: 'Cài đặt → Gỡ Cài đặt',
        icon: <PackageX className="w-4 h-4 text-rose-400" />,
        action: () => openSystemSettingsTab('uninstaller'),
      },
      {
        id: 'devkit-env',
        category: 'DevKit nhanh',
        label: 'DevKit: Biến môi trường & PATH',
        subtitle: 'User / System Env, sửa PATH, Backup',
        icon: <Terminal className="w-4 h-4 text-cyan-400" />,
        action: () => openDevKitTab('env'),
      },
      {
        id: 'devkit-ports',
        category: 'DevKit nhanh',
        label: 'DevKit: Port Monitor & Killer',
        subtitle: 'Xem cổng TCP/UDP đang mở & Kill tiến trình',
        icon: <Network className="w-4 h-4 text-cyan-400" />,
        action: () => openDevKitTab('ports'),
      },
      {
        id: 'devkit-hosts',
        category: 'DevKit nhanh',
        label: 'DevKit: Hosts File Editor',
        subtitle: 'Sửa file hosts & Flush DNS',
        icon: <Globe className="w-4 h-4 text-cyan-400" />,
        action: () => openDevKitTab('hosts'),
      },
      {
        id: 'devkit-utils',
        category: 'DevKit nhanh',
        label: 'DevKit: Tiện ích Dev (JSON, C#/VB.NET, Markdown, JWT, Regex, Hash)',
        subtitle: 'Model generator, VB ⇄ C#, Markdown Preview, UUID',
        icon: <Wrench className="w-4 h-4 text-cyan-400" />,
        action: () => openDevKitTab('utils'),
      },
    ];

    for (const ws of workspaces) {
      list.push({
        id: `ws-${ws.id}`,
        category: 'Workspaces',
        label: `Mở Workspace: ${ws.name}`,
        icon: <Bookmark className="w-4 h-4 text-amber-400" />,
        action: () => {
          loadWorkspace(ws.id);
          setActiveView('explorer');
        },
      });
    }

    const panes = getAllPanes(layoutTree);
    panes.forEach((pane, pIdx) => {
      pane.tabs.forEach((tab) => {
        list.push({
          id: `tab-${pane.id}-${tab.id}`,
          category: 'Tab đang mở',
          label: tab.customTitle || tab.title || tab.path,
          subtitle: `Panel ${pIdx + 1} · ${tab.path}`,
          icon: <FolderOpen className="w-4 h-4 text-[var(--accent)]" />,
          action: () => {
            setActivePane(pane.id);
            selectTab(pane.id, tab.id);
            setActiveView('explorer');
          },
        });
      });
    });

    list.push(
      {
        id: 'act-theme',
        category: 'Hành động nhanh',
        label:
          theme === 'dark'
            ? 'Chuyển sang Giao diện Sáng (Light Mode)'
            : 'Chuyển sang Giao diện Tối (Dark Mode)',
        icon:
          theme === 'dark' ? (
            <Sun className="w-4 h-4 text-amber-400" />
          ) : (
            <Moon className="w-4 h-4 text-sky-400" />
          ),
        action: toggleTheme,
      },
      {
        id: 'act-hidden',
        category: 'Hành động nhanh',
        label: showHiddenFiles ? 'Ẩn File hệ thống/ẩn' : 'Hiện File ẩn',
        shortcut: 'Ctrl+H',
        icon: <Eye className="w-4 h-4 text-[var(--text-secondary)]" />,
        action: toggleShowHiddenFiles,
      },
      {
        id: 'act-grid',
        category: 'Hành động nhanh',
        label: showGridLines ? 'Tắt đường kẻ lưới bảng' : 'Bật đường kẻ lưới bảng',
        icon: <Grid className="w-4 h-4 text-[var(--text-secondary)]" />,
        action: toggleGridLines,
      },
      {
        id: 'act-sidebar',
        category: 'Hành động nhanh',
        label: sidebarVisible ? 'Ẩn Sidebar Explorer' : 'Hiện Sidebar Explorer',
        icon: <PanelLeft className="w-4 h-4 text-[var(--text-secondary)]" />,
        action: () => setSidebarVisible(!sidebarVisible),
      },
      {
        id: 'act-preview',
        category: 'Hành động nhanh',
        label: previewVisible ? 'Ẩn khung Preview' : 'Hiện khung Preview',
        icon: <PanelRight className="w-4 h-4 text-[var(--text-secondary)]" />,
        action: () => setPreviewVisible(!previewVisible),
      },
      {
        id: 'act-navrail',
        category: 'Hành động nhanh',
        label: navRailExpanded
          ? 'Thu gọn thanh menu trái (NavRail)'
          : 'Mở rộng thanh menu trái (NavRail)',
        icon: <PanelLeft className="w-4 h-4 text-[var(--text-secondary)]" />,
        action: toggleNavRailExpanded,
      },
    );

    return list;
  }, [
    setActiveView,
    openDevKitTab,
    openSystemSettingsTab,
    workspaces,
    loadWorkspace,
    layoutTree,
    setActivePane,
    selectTab,
    theme,
    toggleTheme,
    showHiddenFiles,
    toggleShowHiddenFiles,
    showGridLines,
    toggleGridLines,
    sidebarVisible,
    setSidebarVisible,
    previewVisible,
    setPreviewVisible,
    navRailExpanded,
    toggleNavRailExpanded,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        (it.subtitle && it.subtitle.toLowerCase().includes(q)),
    );
  }, [items, query]);

  const safeIdx =
    filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1);

  const runSelected = (item: PaletteItem | undefined) => {
    if (!item) return;
    setCommandPaletteOpen(false);
    item.action();
  };

  if (!commandPaletteOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[65] flex items-start justify-center pt-[12vh] bg-black/45 backdrop-blur-xs px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setCommandPaletteOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        className="w-full max-w-xl rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg)] animate-dialog-in overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <Search className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setCommandPaletteOpen(false);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((safeIdx + 1) % filtered.length);
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex(
                    (safeIdx - 1 + filtered.length) % filtered.length,
                  );
                }
              } else if (e.key === 'Enter') {
                e.preventDefault();
                runSelected(filtered[safeIdx]);
              }
            }}
            placeholder="Tìm công cụ, tab đang mở, Workspace hoặc lệnh nhanh..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
            Esc
          </kbd>
        </div>

        <div className="max-h-[54vh] overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-secondary)]">
              Không tìm thấy lệnh phù hợp với &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const showGroup =
                idx === 0 || filtered[idx - 1].category !== item.category;
              const isSelected = idx === safeIdx;
              return (
                <React.Fragment key={item.id}>
                  {showGroup && (
                    <div className="px-3.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      {item.category}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => runSelected(item)}
                    className={`w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-xs cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="shrink-0">{item.icon}</span>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate">{item.label}</div>
                      {item.subtitle && (
                        <div className="text-[11px] text-[var(--text-secondary)] truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                    {item.shortcut && (
                      <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] shrink-0">
                        {item.shortcut}
                      </kbd>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
