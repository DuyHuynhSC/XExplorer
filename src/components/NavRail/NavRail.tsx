import React from 'react';
import {
  ArrowDownToLine,
  Briefcase,
  Bug,
  DownloadCloud,
  FolderGit2,
  FolderKanban,
  FolderOpen,
  Menu,
  Moon,
  PackageX,
  PieChart,
  Server,
  Settings,
  Sun,
  Terminal,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { AppView } from '../../types/explorer';

interface NavItem {
  id: AppView;
  shortLabel: string;
  fullLabel: string;
  shortcut: string;
  icon: React.ReactNode;
  iconBg: string;
}

const TOP_NAV_ITEMS: NavItem[] = [
  {
    id: 'explorer',
    shortLabel: 'Duyệt File',
    fullLabel: 'Duyệt File & Thư mục',
    shortcut: 'Ctrl+1',
    icon: <FolderOpen className="w-[18px] h-[18px] text-amber-400" />,
    iconBg: 'bg-amber-500/12',
  },
  {
    id: 'folder_diff',
    shortLabel: 'So sánh',
    fullLabel: 'So sánh Thư mục (Diff)',
    shortcut: 'Ctrl+2',
    icon: <FolderGit2 className="w-[18px] h-[18px] text-sky-400" />,
    iconBg: 'bg-sky-500/12',
  },
  {
    id: 'ftp',
    shortLabel: 'FTP',
    fullLabel: 'Quản lý & Tải FTP',
    shortcut: 'Ctrl+3',
    icon: <Server className="w-[18px] h-[18px] text-orange-400" />,
    iconBg: 'bg-orange-500/12',
  },
  {
    id: 'disk_analyzer',
    shortLabel: 'Ổ đĩa',
    fullLabel: 'Phân tích Dung lượng',
    shortcut: 'Ctrl+4',
    icon: <PieChart className="w-[18px] h-[18px] text-emerald-400" />,
    iconBg: 'bg-emerald-500/12',
  },
  {
    id: 'updater',
    shortLabel: 'Cập nhật',
    fullLabel: 'Cập nhật App & Driver',
    shortcut: 'Ctrl+5',
    icon: <DownloadCloud className="w-[18px] h-[18px] text-violet-400" />,
    iconBg: 'bg-violet-500/12',
  },
  {
    id: 'uninstaller',
    shortLabel: 'Gỡ App',
    fullLabel: 'Gỡ Cài đặt (Deep Clean)',
    shortcut: 'Ctrl+6',
    icon: <PackageX className="w-[18px] h-[18px] text-rose-400" />,
    iconBg: 'bg-rose-500/12',
  },
  {
    id: 'devkit',
    shortLabel: 'DevKit',
    fullLabel: 'DevKit — Công cụ Dev',
    shortcut: 'Ctrl+7',
    icon: <Terminal className="w-[18px] h-[18px] text-cyan-400" />,
    iconBg: 'bg-cyan-500/12',
  },
  {
    id: 'redmine',
    shortLabel: 'Redmine AI',
    fullLabel: 'Redmine AI Agent',
    shortcut: 'Ctrl+8',
    icon: <Bug className="w-[18px] h-[18px] text-pink-400" />,
    iconBg: 'bg-pink-500/12',
  },
  {
    id: 'projects',
    shortLabel: 'Dự án',
    fullLabel: 'Quản lý Dự án',
    shortcut: 'Ctrl+9',
    icon: <Briefcase className="w-[18px] h-[18px] text-teal-400" />,
    iconBg: 'bg-teal-500/12',
  },
];

export const NavRail: React.FC = () => {
  const {
    activeView,
    setActiveView,
    navRailExpanded,
    toggleNavRailExpanded,
    theme,
    toggleTheme,
  } = useExplorerStore();

  const renderNavButton = (item: NavItem) => {
    const isActive = activeView === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => setActiveView(item.id)}
        title={`${item.fullLabel} (${item.shortcut})`}
        aria-label={item.fullLabel}
        className={`relative w-full rounded-lg cursor-pointer transition-colors duration-150 flex ${
          navRailExpanded
            ? 'flex-row items-center gap-2.5 px-2.5 py-2 text-left'
            : 'flex-col items-center justify-center gap-1 px-1 py-2 text-center'
        } ${
          isActive
            ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-semibold shadow-sm'
            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
        }`}
      >
        {isActive && (
          <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-6 rounded-r-full bg-[var(--accent)]" />
        )}
        <span
          className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${item.iconBg}`}
        >
          {item.icon}
        </span>
        <span
          className={
            navRailExpanded
              ? 'text-xs truncate'
              : 'text-[10px] leading-tight truncate max-w-full'
          }
        >
          {navRailExpanded ? item.fullLabel : item.shortLabel}
        </span>
      </button>
    );
  };

  return (
    <aside
      className={`${
        navRailExpanded ? 'w-[208px]' : 'w-[76px]'
      } shrink-0 h-full flex flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-elevated)] select-none transition-[width] duration-150`}
    >
      {/* Top Hamburger / Brand */}
      <div
        className={`h-10 shrink-0 flex items-center border-b border-[var(--border-subtle)] ${
          navRailExpanded ? 'justify-between px-2.5' : 'justify-center'
        }`}
      >
        {navRailExpanded && (
          <div className="flex items-center gap-1.5 min-w-0">
            <FolderKanban className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <span className="font-semibold text-[13px] tracking-tight text-[var(--text-primary)] truncate">
              XExplorer
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={toggleNavRailExpanded}
          title={navRailExpanded ? 'Thu gọn thanh điều hướng' : 'Mở rộng thanh điều hướng'}
          aria-label="Toggle Navigation Rail"
          className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <Menu className="w-4 h-4" />
        </button>
      </div>

      {/* Top Tools Group */}
      <nav className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-1">
        {TOP_NAV_ITEMS.map(renderNavButton)}
      </nav>

      {/* Bottom Settings & Utility Group */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] p-1.5 space-y-1">
        {renderNavButton({
          id: 'settings',
          shortLabel: 'Cài đặt',
          fullLabel: 'Cài đặt & Hệ thống',
          shortcut: 'Ctrl+0',
          icon: <Settings className="w-[18px] h-[18px] text-[var(--text-primary)]" />,
          iconBg: 'bg-slate-500/15',
        })}

        <div
          className={`flex items-center gap-1 pt-1 ${
            navRailExpanded ? 'justify-between px-1' : 'justify-center'
          }`}
        >
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Chuyển sang Light Mode' : 'Chuyển sang Dark Mode'}
            aria-label="Toggle Theme"
            className="flex-1 flex items-center justify-center gap-1.5 p-1.5 rounded-md hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-sky-400" />
            )}
            {navRailExpanded && (
              <span className="text-[11px]">
                {theme === 'dark' ? 'Sáng' : 'Tối'}
              </span>
            )}
          </button>

          {isTauri() && (
            <button
              type="button"
              onClick={() => tauriApi.hideToTray().catch(() => {})}
              title="Ẩn vào khay hệ thống (System Tray)"
              aria-label="Hide to System Tray"
              className="flex-1 flex items-center justify-center gap-1.5 p-1.5 rounded-md hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              <ArrowDownToLine className="w-4 h-4" />
              {navRailExpanded && <span className="text-[11px]">Ẩn khay</span>}
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
