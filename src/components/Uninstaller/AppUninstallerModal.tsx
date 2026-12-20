import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  KeyRound,
  Loader2,
  PackageX,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  InstalledAppEntry,
  LeftoverItem,
  UninstallProgressEvent,
} from '../../types/explorer';

type ViewMode = 'apps' | 'leftovers';
type SourceFilter = 'all' | 'win32' | 'uwp' | 'system_uwp';
type SortKey = 'name' | 'size' | 'date';

interface LogLine {
  id: number;
  time: string;
  level: string;
  message: string;
}

const formatBytes = (bytes: number): string => {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

const formatKb = (kb: number): string => {
  if (!kb || kb <= 0) return '—';
  return formatBytes(kb * 1024);
};

export const AppUninstallerModal: React.FC<{ embedded?: boolean }> = ({
  embedded = false,
}) => {
  const { appUninstallerOpen, closeAppUninstaller, pushToast } = useExplorerStore();

  const [view, setView] = useState<ViewMode>('apps');
  const [apps, setApps] = useState<InstalledAppEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [sortBy, setSortBy] = useState<SortKey>('name');

  const [busyMode, setBusyMode] = useState<
    'idle' | 'loading_apps' | 'uninstalling' | 'scanning' | 'cleaning'
  >('idle');
  const [targetApp, setTargetApp] = useState<InstalledAppEntry | null>(null);
  const [leftovers, setLeftovers] = useState<LeftoverItem[]>([]);
  const [permanentDelete, setPermanentDelete] = useState(false);

  const [confirmUninstallApp, setConfirmUninstallApp] = useState<InstalledAppEntry | null>(null);
  const [confirmCleanOpen, setConfirmCleanOpen] = useState(false);

  const [progress, setProgress] = useState<UninstallProgressEvent | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [logsExpanded, setLogsExpanded] = useState(false);

  const logIdRef = useRef(1);
  const logsEndRef = useRef<HTMLDivElement | null>(null);

  const appendLog = (level: string, message: string) => {
    const time = new Date().toTimeString().slice(0, 8);
    setLogs((prev) => [
      ...prev.slice(-300),
      { id: logIdRef.current++, time, level, message },
    ]);
  };

  const loadApps = async () => {
    if (!isTauri()) return;
    setBusyMode('loading_apps');
    try {
      const list = await tauriApi.listInstalledApps();
      setApps(list);
    } catch (err) {
      pushToast('error', `Không tải được danh sách ứng dụng: ${String(err)}`);
    } finally {
      setBusyMode('idle');
    }
  };

  useEffect(() => {
    if (appUninstallerOpen && apps.length === 0) {
      loadApps();
    }
  }, [appUninstallerOpen]);

  useEffect(() => {
    if (!appUninstallerOpen || !isTauri()) return;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onUninstallProgress((ev) => {
        setProgress(ev);
        if (ev.message) {
          appendLog(ev.level || 'info', ev.message);
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [appUninstallerOpen]);

  useEffect(() => {
    if (logsExpanded && logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, logsExpanded]);

  useEffect(() => {
    if (embedded || !appUninstallerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && busyMode === 'idle') {
        if (confirmCleanOpen) setConfirmCleanOpen(false);
        else if (confirmUninstallApp) setConfirmUninstallApp(null);
        else closeAppUninstaller();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [embedded, appUninstallerOpen, busyMode, confirmCleanOpen, confirmUninstallApp, closeAppUninstaller]);

  const counts = useMemo(() => {
    let win32 = 0;
    let uwp = 0;
    let system_uwp = 0;
    for (const a of apps) {
      if (a.source === 'win32') win32++;
      else if (a.source === 'uwp') uwp++;
      else if (a.source === 'system_uwp') system_uwp++;
    }
    return { all: apps.length, win32, uwp, system_uwp };
  }, [apps]);

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = apps.filter((a) => {
      if (sourceFilter !== 'all' && a.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.publisher.toLowerCase().includes(q) ||
        a.version.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      if (sortBy === 'size') return b.estimated_size_kb - a.estimated_size_kb;
      if (sortBy === 'date') return b.install_date.localeCompare(a.install_date);
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });

    return list;
  }, [apps, searchQuery, sourceFilter, sortBy]);

  const selectedLeftovers = useMemo(
    () => leftovers.filter((l) => l.is_selected),
    [leftovers],
  );

  const selectedLeftoversBytes = useMemo(
    () => selectedLeftovers.reduce((acc, l) => acc + l.size_bytes, 0),
    [selectedLeftovers],
  );

  if (!embedded && !appUninstallerOpen) return null;

  const handleScanLeftovers = async (entry: InstalledAppEntry) => {
    if (!isTauri()) return;
    setTargetApp(entry);
    setView('leftovers');
    setLeftovers([]);
    setBusyMode('scanning');
    setLogsExpanded(true);
    try {
      const items = await tauriApi.scanAppLeftovers(entry);
      setLeftovers(items);
      pushToast(
        items.length > 0 ? 'info' : 'success',
        items.length > 0
          ? `Tìm thấy ${items.length} mục tàn dư cho "${entry.name}".`
          : `Không tìm thấy tàn dư nào cho "${entry.name}".`,
      );
    } catch (err) {
      pushToast('error', `Lỗi quét tàn dư: ${String(err)}`);
    } finally {
      setBusyMode('idle');
    }
  };

  const handleConfirmUninstall = async () => {
    if (!confirmUninstallApp || !isTauri()) return;
    const entry = confirmUninstallApp;
    setConfirmUninstallApp(null);
    setBusyMode('uninstalling');
    setLogsExpanded(true);
    try {
      const msg = await tauriApi.runAppUninstall(entry);
      pushToast('success', msg);
      await loadApps();
      await handleScanLeftovers(entry);
    } catch (err) {
      pushToast('info', `${String(err)} — Chuyển sang Quét tàn dư (Force Clean).`);
      await handleScanLeftovers(entry);
    }
  };

  const handleCleanLeftovers = async () => {
    if (!targetApp || !isTauri()) return;
    setConfirmCleanOpen(false);
    setBusyMode('cleaning');
    setLogsExpanded(true);
    try {
      const summary = await tauriApi.cleanAppLeftovers(
        targetApp.name,
        leftovers,
        permanentDelete,
      );
      pushToast(
        summary.failed > 0 ? 'info' : 'success',
        `Đã dọn: ${summary.removed_files} thư mục/file, ${summary.removed_registry} Registry${
          summary.failed > 0 ? `, Lỗi: ${summary.failed}` : ''
        }`,
      );
      // Re-scan to show remaining items (if any)
      const remaining = await tauriApi.scanAppLeftovers(targetApp);
      setLeftovers(remaining);
    } catch (err) {
      pushToast('error', `Lỗi dọn tàn dư: ${String(err)}`);
    } finally {
      setBusyMode('idle');
    }
  };

  const handleCancelOp = async () => {
    if (!isTauri()) return;
    await tauriApi.cancelUninstallOp().catch(() => {});
  };

  const toggleLeftoverItem = (id: string) => {
    setLeftovers((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, is_selected: !item.is_selected } : item,
      ),
    );
  };

  const toggleAllLeftovers = (checked: boolean) => {
    setLeftovers((prev) => prev.map((item) => ({ ...item, is_selected: checked })));
  };

  const allLeftoversChecked =
    leftovers.length > 0 && leftovers.every((i) => i.is_selected);

  return (
    <div
      className={
        embedded
          ? 'h-full w-full flex flex-col bg-[var(--bg-surface)] overflow-hidden'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3'
      }
      onClick={(e) => {
        if (!embedded && e.target === e.currentTarget && busyMode === 'idle') closeAppUninstaller();
      }}
    >
      <div
        className={
          embedded
            ? 'h-full w-full flex flex-col bg-[var(--bg-surface)] overflow-hidden'
            : 'w-full max-w-[1160px] h-[88vh] flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden'
        }
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <PackageX className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Gỡ cài đặt Ứng dụng &amp; Dọn tàn dư (Deep Clean)
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Hỗ trợ Win32/Desktop, Microsoft Store (UWP) &amp; App Windows · Backup .reg tự động trước khi xóa
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {(busyMode === 'scanning' || busyMode === 'cleaning') && (
              <button
                type="button"
                onClick={handleCancelOp}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 text-white hover:bg-rose-500 cursor-pointer"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Dừng</span>
              </button>
            )}
            {!embedded && (
              <button
                type="button"
                onClick={closeAppUninstaller}
                disabled={busyMode !== 'idle'}
                title="Đóng (Esc)"
                className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col p-4 gap-3 overflow-hidden">
          {view === 'apps' ? (
            <>
              {/* Toolbar Filter */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(
                    [
                      ['all', `Tất cả (${counts.all})`],
                      ['win32', `Desktop (${counts.win32})`],
                      ['uwp', `Store UWP (${counts.uwp})`],
                      ['system_uwp', `Hệ thống (${counts.system_uwp})`],
                    ] as Array<[SourceFilter, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSourceFilter(key)}
                      className={`px-2.5 py-1 rounded-full border cursor-pointer transition-colors ${
                        sourceFilter === key
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                          : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tìm tên ứng dụng, nhà phát hành..."
                      className="pl-8 pr-3 py-1 rounded-lg text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] w-56 focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortKey)}
                    className="px-2 py-1 rounded-lg text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                  >
                    <option value="name">Sắp xếp: Tên A-Z</option>
                    <option value="size">Dung lượng lớn nhất</option>
                    <option value="date">Ngày cài mới nhất</option>
                  </select>
                  <button
                    type="button"
                    onClick={loadApps}
                    disabled={busyMode !== 'idle'}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${busyMode === 'loading_apps' ? 'animate-spin' : ''}`}
                    />
                    <span>Tải lại</span>
                  </button>
                </div>
              </div>

              {/* Apps Table */}
              <div className="flex-1 min-h-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[var(--bg-muted)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="p-2.5">Ứng dụng</th>
                      <th className="p-2.5">Nhà phát hành</th>
                      <th className="p-2.5">Phiên bản</th>
                      <th className="p-2.5">Loại</th>
                      <th className="p-2.5 text-right">Dung lượng</th>
                      <th className="p-2.5">Ngày cài</th>
                      <th className="p-2.5 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {busyMode === 'loading_apps' && apps.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-10 text-center text-[var(--text-muted)]">
                          <Loader2 className="w-5 h-5 animate-spin inline mr-2 text-[var(--accent)]" />
                          Đang quét ứng dụng đã cài đặt trên Windows...
                        </td>
                      </tr>
                    ) : filteredApps.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-10 text-center text-[var(--text-muted)]">
                          Không tìm thấy ứng dụng phù hợp.
                        </td>
                      </tr>
                    ) : (
                      filteredApps.map((appEntry) => (
                        <tr
                          key={appEntry.id}
                          className="border-b border-[var(--border-subtle)]/60 hover:bg-[var(--bg-hover)]"
                        >
                          <td className="p-2.5">
                            <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                              <span>{appEntry.name}</span>
                              {appEntry.source === 'system_uwp' && (
                                <span
                                  title={
                                    appEntry.non_removable
                                      ? 'Gói hệ thống Windows cốt lõi (Không thể gỡ)'
                                      : 'Ứng dụng hệ thống Windows (Cân nhắc trước khi gỡ)'
                                  }
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] ${
                                    appEntry.non_removable
                                      ? 'bg-rose-500/15 text-rose-400'
                                      : 'bg-amber-500/15 text-amber-400'
                                  }`}
                                >
                                  <ShieldAlert className="w-3 h-3" />
                                  {appEntry.non_removable ? 'Bảo vệ' : 'Hệ thống'}
                                </span>
                              )}
                            </div>
                            {appEntry.install_location && (
                              <div
                                className="text-[10px] font-mono text-[var(--text-muted)] truncate max-w-[300px]"
                                title={appEntry.install_location}
                              >
                                {appEntry.install_location}
                              </div>
                            )}
                          </td>
                          <td className="p-2.5 text-[var(--text-secondary)] max-w-[180px] truncate">
                            {appEntry.publisher || '—'}
                          </td>
                          <td className="p-2.5 font-mono-tabular text-[var(--text-secondary)]">
                            {appEntry.version || '—'}
                          </td>
                          <td className="p-2.5 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                appEntry.source === 'win32'
                                  ? 'bg-sky-500/15 text-sky-400'
                                  : appEntry.source === 'uwp'
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : 'bg-amber-500/15 text-amber-400'
                              }`}
                            >
                              {appEntry.source === 'win32'
                                ? 'Desktop'
                                : appEntry.source === 'uwp'
                                  ? 'Store'
                                  : 'Windows'}
                            </span>
                          </td>
                          <td className="p-2.5 text-right font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap">
                            {formatKb(appEntry.estimated_size_kb)}
                          </td>
                          <td className="p-2.5 font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap">
                            {appEntry.install_date || '—'}
                          </td>
                          <td className="p-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={!appEntry.can_uninstall || busyMode !== 'idle'}
                                onClick={() => setConfirmUninstallApp(appEntry)}
                                className="px-2.5 py-1 rounded text-[11px] font-medium bg-rose-600/90 hover:bg-rose-500 text-white disabled:opacity-35 cursor-pointer disabled:cursor-default"
                              >
                                Gỡ cài đặt
                              </button>
                              <button
                                type="button"
                                disabled={busyMode !== 'idle'}
                                onClick={() => handleScanLeftovers(appEntry)}
                                title="Quét & xóa tàn dư Registry/Folder trực tiếp (Force Clean)"
                                className="px-2.5 py-1 rounded text-[11px] font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                              >
                                Quét tàn dư
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              {/* View 2: Leftover Scanner & Deep Clean */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={busyMode !== 'idle'}
                    onClick={() => setView('apps')}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Danh sách App</span>
                  </button>
                  <div>
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      Tàn dư của: {targetApp?.name}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Đã chọn {selectedLeftovers.length}/{leftovers.length} mục ({formatBytes(selectedLeftoversBytes)})
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-emerald-400">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Tự động backup .reg trước khi xóa
                  </span>
                  <button
                    type="button"
                    disabled={busyMode !== 'idle' || !targetApp}
                    onClick={() => targetApp && handleScanLeftovers(targetApp)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busyMode === 'scanning' ? 'animate-spin' : ''}`} />
                    <span>Quét lại</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[var(--bg-muted)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="p-2 w-9 text-center">
                        <input
                          type="checkbox"
                          checked={allLeftoversChecked}
                          onChange={(e) => toggleAllLeftovers(e.target.checked)}
                          className="accent-[var(--accent)] cursor-pointer"
                        />
                      </th>
                      <th className="p-2">Loại</th>
                      <th className="p-2">Đường dẫn (Folder / File / Registry)</th>
                      <th className="p-2">Độ tin cậy</th>
                      <th className="p-2">Lý do khớp</th>
                      <th className="p-2 text-right">Dung lượng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {busyMode === 'scanning' ? (
                      <tr>
                        <td colSpan={6} className="p-10 text-center text-[var(--text-muted)]">
                          <Loader2 className="w-5 h-5 animate-spin inline mr-2 text-[var(--accent)]" />
                          Đang quét sâu AppData, ProgramData, Program Files &amp; Registry...
                        </td>
                      </tr>
                    ) : leftovers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-10 text-center text-[var(--text-muted)]">
                          Sạch sẽ! Không còn tàn dư nào được phát hiện cho ứng dụng này.
                        </td>
                      </tr>
                    ) : (
                      leftovers.map((item) => (
                        <tr
                          key={item.id}
                          className="border-b border-[var(--border-subtle)]/60 hover:bg-[var(--bg-hover)]"
                        >
                          <td className="p-2 text-center">
                            <input
                              type="checkbox"
                              checked={item.is_selected}
                              onChange={() => toggleLeftoverItem(item.id)}
                              className="accent-[var(--accent)] cursor-pointer"
                            />
                          </td>
                          <td className="p-2 whitespace-nowrap">
                            {item.kind === 'folder' ? (
                              <span className="inline-flex items-center gap-1 text-amber-400">
                                <Folder className="w-3.5 h-3.5" /> Thư mục
                              </span>
                            ) : item.kind === 'file' ? (
                              <span className="inline-flex items-center gap-1 text-sky-400">
                                <FileText className="w-3.5 h-3.5" /> File
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-purple-400">
                                <KeyRound className="w-3.5 h-3.5" /> Registry
                              </span>
                            )}
                          </td>
                          <td
                            className="p-2 font-mono text-[11px] text-[var(--text-primary)] max-w-[420px] truncate"
                            title={item.path}
                          >
                            {item.path}
                          </td>
                          <td className="p-2 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                item.confidence === 'high'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'bg-amber-500/15 text-amber-400'
                              }`}
                            >
                              {item.confidence === 'high' ? 'Cao' : 'Trung bình'}
                            </span>
                          </td>
                          <td className="p-2 text-[var(--text-secondary)]">{item.reason}</td>
                          <td className="p-2 text-right font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap">
                            {formatBytes(item.size_bytes)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Deep Clean Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={permanentDelete}
                    onChange={(e) => setPermanentDelete(e.target.checked)}
                    className="accent-rose-500"
                  />
                  <span>
                    Xóa vĩnh viễn folder/file (bỏ qua Thùng rác Recycle Bin)
                  </span>
                </label>

                <button
                  type="button"
                  disabled={busyMode !== 'idle' || selectedLeftovers.length === 0}
                  onClick={() => setConfirmCleanOpen(true)}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Dọn sạch đã chọn ({selectedLeftovers.length})</span>
                </button>
              </div>
            </>
          )}

          {/* Collapsible Real-time Log Panel */}
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
            <button
              type="button"
              onClick={() => setLogsExpanded((v) => !v)}
              className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Nhật ký thực thi ({logs.length})</span>
                {progress && !progress.done && (
                  <span className="text-[11px] text-amber-400 ml-2 truncate max-w-[440px]">
                    {progress.message}
                  </span>
                )}
              </span>
              {logsExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {logsExpanded && (
              <div className="h-24 overflow-y-auto px-3 py-2 bg-black/25 font-mono text-[11px] space-y-0.5">
                {logs.length === 0 ? (
                  <div className="text-[var(--text-muted)]">Sẵn sàng...</div>
                ) : (
                  logs.map((l) => (
                    <div
                      key={l.id}
                      className={
                        l.level === 'error'
                          ? 'text-rose-400'
                          : l.level === 'warn'
                            ? 'text-amber-400'
                            : l.level === 'success'
                              ? 'text-emerald-400'
                              : 'text-[var(--text-secondary)]'
                      }
                    >
                      <span className="text-[var(--text-muted)] mr-2">[{l.time}]</span>
                      <span>{l.message}</span>
                    </div>
                  ))
                )}
                <div ref={logsEndRef} />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirm Native Uninstall */}
      {confirmUninstallApp && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-2 text-amber-400">
              <AlertTriangle className="w-5 h-5" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Xác nhận gỡ cài đặt ứng dụng
              </h3>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Bạn muốn chạy trình gỡ cài đặt gốc cho{' '}
              <strong className="text-[var(--text-primary)]">
                {confirmUninstallApp.name}
              </strong>
              ? Sau khi gỡ xong, XExplorer sẽ tự động quét tàn dư Registry &amp; thư mục để bạn dọn sạch.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmUninstallApp(null)}
                className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmUninstall}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500 cursor-pointer"
              >
                Gỡ cài đặt &amp; Quét tàn dư
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Deep Clean */}
      {confirmCleanOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Xác nhận dọn sạch tàn dư
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Bạn sắp xóa{' '}
              <strong className="text-[var(--text-primary)]">
                {selectedLeftovers.length} mục tàn dư
              </strong>{' '}
              ({formatBytes(selectedLeftoversBytes)}). Registry sẽ được tự động sao lưu thành file{' '}
              <code>.reg</code> trong <code>Documents\XExplorer_Uninstall_Backup</code> trước khi xóa.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmCleanOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleCleanLeftovers}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500 cursor-pointer"
              >
                Xác nhận dọn sạch
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
