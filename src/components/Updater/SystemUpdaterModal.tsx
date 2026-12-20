import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  DownloadCloud,
  ExternalLink,
  Loader2,
  Package,
  RefreshCw,
  Search,
  Wrench,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  AppUpdatesReport,
  AppUpgradeProgress,
  DriverReport,
} from '../../types/explorer';
import { formatBytes } from '../../utils/format';

type UpdaterTab = 'apps' | 'drivers';

export const SystemUpdaterModal: React.FC<{ embedded?: boolean }> = ({
  embedded = false,
}) => {
  const { updaterOpen, closeUpdater, pushToast } = useExplorerStore();

  const [activeTab, setActiveTab] = useState<UpdaterTab>('apps');

  // Apps state
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsReport, setAppsReport] = useState<AppUpdatesReport | null>(null);
  const [appQuery, setAppQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [upgrading, setUpgrading] = useState(false);
  const [upgradeProgress, setUpgradeProgress] = useState<AppUpgradeProgress | null>(null);
  const [appStatusMap, setAppStatusMap] = useState<
    Record<string, { status: string; message: string }>
  >({});

  // Drivers state
  const [driversLoading, setDriversLoading] = useState(false);
  const [driverReport, setDriverReport] = useState<DriverReport | null>(null);
  const [driverQuery, setDriverQuery] = useState('');
  const [driverClassFilter, setDriverClassFilter] = useState('ALL');

  const scanApps = useCallback(async () => {
    if (!isTauri()) return;
    setAppsLoading(true);
    try {
      const res = await tauriApi.checkAppUpdates();
      setAppsReport(res);
      setSelectedIds({});
      setAppStatusMap({});
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setAppsLoading(false);
    }
  }, [pushToast]);

  const scanDrivers = useCallback(async () => {
    if (!isTauri()) return;
    setDriversLoading(true);
    try {
      const res = await tauriApi.checkDriverUpdates();
      setDriverReport(res);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setDriversLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    if (!updaterOpen) return;
    if (!appsReport && !appsLoading) {
      scanApps();
    }
  }, [updaterOpen, appsReport, appsLoading, scanApps]);

  useEffect(() => {
    if (!updaterOpen || activeTab !== 'drivers') return;
    if (!driverReport && !driversLoading) {
      scanDrivers();
    }
  }, [updaterOpen, activeTab, driverReport, driversLoading, scanDrivers]);

  useEffect(() => {
    if (!updaterOpen || !isTauri()) return;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onAppUpgradeProgress((p) => {
        setUpgradeProgress(p);
        setAppStatusMap((prev) => ({
          ...prev,
          [p.app_id]: { status: p.status, message: p.message },
        }));
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [updaterOpen]);

  const filteredApps = useMemo(() => {
    const list = appsReport?.updates || [];
    const q = appQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) => a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q),
    );
  }, [appsReport, appQuery]);

  const selectedIdList = useMemo(
    () => Object.keys(selectedIds).filter((k) => selectedIds[k]),
    [selectedIds],
  );

  const handleUpgrade = async (ids: string[]) => {
    if (ids.length === 0 || !isTauri()) return;
    setUpgrading(true);
    setUpgradeProgress(null);
    try {
      const succeeded = await tauriApi.upgradeApps(ids);
      pushToast(
        succeeded.length > 0 ? 'success' : 'info',
        `Đã cập nhật thành công ${succeeded.length}/${ids.length} ứng dụng.`,
      );
      await scanApps();
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setUpgrading(false);
    }
  };

  const driverClasses = useMemo(() => {
    const set = new Set<string>();
    for (const d of driverReport?.installed_drivers || []) {
      if (d.device_class) set.add(d.device_class);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [driverReport]);

  const filteredDrivers = useMemo(() => {
    const list = driverReport?.installed_drivers || [];
    const q = driverQuery.trim().toLowerCase();
    return list.filter((d) => {
      if (driverClassFilter !== 'ALL' && d.device_class !== driverClassFilter) {
        return false;
      }
      if (!q) return true;
      return (
        d.device_name.toLowerCase().includes(q) ||
        d.manufacturer.toLowerCase().includes(q) ||
        d.driver_version.toLowerCase().includes(q)
      );
    });
  }, [driverReport, driverQuery, driverClassFilter]);

  if (!embedded && !updaterOpen) return null;

  return (
    <div
      className={
        embedded
          ? 'h-full w-full flex flex-col bg-[var(--bg-surface)] overflow-hidden'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4'
      }
    >
      <div
        className={
          embedded
            ? 'h-full w-full flex flex-col overflow-hidden'
            : 'w-[92vw] max-w-5xl h-[85vh] rounded-xl border shadow-2xl flex flex-col overflow-hidden'
        }
        style={
          embedded
            ? undefined
            : {
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }
        }
      >
        {/* Header */}
        <div
          className="shrink-0 px-4 py-3 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <DownloadCloud className="w-5 h-5 text-[var(--accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Kiểm tra Cập nhật Ứng dụng & Driver
              </h2>
              <p className="text-[0.6875rem] text-[var(--text-secondary)]">
                Sử dụng WinGet (ứng dụng) và Windows Update / PnP Driver chính chủ Windows
              </p>
            </div>
          </div>

          {!embedded && (
            <button
              type="button"
              onClick={closeUpdater}
              aria-label="Đóng"
              className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Tabs */}
        <div
          className="shrink-0 px-4 pt-2 border-b flex items-center justify-between"
          style={{
            backgroundColor: 'var(--bg-app)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('apps')}
              className={`px-3 py-1.5 text-xs font-medium rounded-t border-b-2 cursor-pointer transition-colors flex items-center gap-1.5 ${
                activeTab === 'apps'
                  ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-surface)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              Ứng dụng (WinGet){' '}
              {appsReport ? `(${appsReport.updates.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('drivers')}
              className={`px-3 py-1.5 text-xs font-medium rounded-t border-b-2 cursor-pointer transition-colors flex items-center gap-1.5 ${
                activeTab === 'drivers'
                  ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-surface)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              Driver Thiết bị{' '}
              {driverReport && driverReport.available_updates.length > 0
                ? `(${driverReport.available_updates.length} mới)`
                : ''}
            </button>
          </div>

          {activeTab === 'apps' ? (
            <button
              type="button"
              onClick={scanApps}
              disabled={appsLoading || upgrading}
              className="mb-1.5 px-2.5 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${appsLoading ? 'animate-spin' : ''}`} />
              <span>Kiểm tra lại</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={scanDrivers}
              disabled={driversLoading}
              className="mb-1.5 px-2.5 py-1 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${driversLoading ? 'animate-spin' : ''}`} />
              <span>Quét lại Driver</span>
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4">
          {activeTab === 'apps' ? (
            <div className="space-y-3">
              {/* Filter & Bulk upgrade bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px] max-w-sm">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={appQuery}
                    onChange={(e) => setAppQuery(e.target.value)}
                    placeholder="Lọc ứng dụng theo tên hoặc ID..."
                    className="w-full h-7.5 pl-8 pr-3 text-xs rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="flex items-center gap-2">
                  {filteredApps.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected =
                          filteredApps.length > 0 &&
                          filteredApps.every((a) => selectedIds[a.id]);
                        if (allSelected) {
                          setSelectedIds({});
                        } else {
                          const next: Record<string, boolean> = {};
                          for (const a of filteredApps) next[a.id] = true;
                          setSelectedIds(next);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded text-xs bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] cursor-pointer"
                    >
                      Chọn / Bỏ chọn tất cả
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={selectedIdList.length === 0 || upgrading}
                    onClick={() => handleUpgrade(selectedIdList)}
                    className="px-3 py-1.5 rounded text-xs font-semibold bg-[var(--accent-cta)] text-slate-950 hover:opacity-90 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer disabled:cursor-default"
                  >
                    {upgrading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <DownloadCloud className="w-3.5 h-3.5" />
                    )}
                    <span>Cập nhật đã chọn ({selectedIdList.length})</span>
                  </button>
                </div>
              </div>

              {/* Live upgrade progress */}
              {upgrading && upgradeProgress && (
                <div className="p-2.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-xs flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                    <span>{upgradeProgress.message}</span>
                  </div>
                  <span className="font-mono-tabular">
                    {upgradeProgress.completed}/{upgradeProgress.total}
                  </span>
                </div>
              )}

              {appsLoading ? (
                <div className="py-16 text-center text-xs text-[var(--text-muted)] flex flex-col items-center gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
                  <span>Đang truy vấn WinGet kiểm tra phiên bản mới...</span>
                </div>
              ) : appsReport && !appsReport.winget_available ? (
                <div className="p-6 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-300">
                  {appsReport.note || 'Không tìm thấy winget.exe trên máy.'}
                </div>
              ) : filteredApps.length === 0 ? (
                <div className="py-16 text-center text-xs text-[var(--text-muted)] flex flex-col items-center gap-2">
                  <CheckCircle2 className="w-8 h-8 text-[var(--accent-cta)] opacity-80" />
                  <span>
                    {appsReport?.updates.length === 0
                      ? 'Tất cả ứng dụng (WinGet) đã ở phiên bản mới nhất!'
                      : 'Không có ứng dụng nào khớp bộ lọc.'}
                  </span>
                </div>
              ) : (
                <div className="rounded-lg border border-[var(--border-subtle)] overflow-hidden">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr
                        className="text-left text-[0.6875rem] uppercase tracking-wider text-[var(--text-secondary)] border-b border-[var(--border-subtle)]"
                        style={{ backgroundColor: 'var(--bg-app)' }}
                      >
                        <th className="p-2 w-8"></th>
                        <th className="p-2">Ứng dụng</th>
                        <th className="p-2">Package ID</th>
                        <th className="p-2">Phiên bản</th>
                        <th className="p-2 w-20">Nguồn</th>
                        <th className="p-2 w-28 text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {filteredApps.map((app) => {
                        const st = appStatusMap[app.id];
                        return (
                          <tr key={app.id} className="hover:bg-[var(--bg-hover)]/60">
                            <td className="p-2 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedIds[app.id])}
                                onChange={(e) =>
                                  setSelectedIds((prev) => ({
                                    ...prev,
                                    [app.id]: e.target.checked,
                                  }))
                                }
                                className="accent-[var(--accent)] cursor-pointer"
                              />
                            </td>
                            <td className="p-2 font-medium">{app.name}</td>
                            <td className="p-2 font-mono-tabular text-[0.6875rem] text-[var(--text-secondary)]">
                              {app.id}
                            </td>
                            <td className="p-2 font-mono-tabular">
                              <span className="text-[var(--text-secondary)]">
                                {app.current_version}
                              </span>
                              <ArrowRight className="w-3 h-3 inline mx-1.5 text-[var(--text-muted)]" />
                              <span className="px-1.5 py-0.5 rounded bg-[var(--accent-cta-soft)] text-[var(--accent-cta)] font-semibold">
                                {app.available_version}
                              </span>
                            </td>
                            <td className="p-2 text-[0.6875rem] text-[var(--text-muted)]">
                              {app.source || 'winget'}
                            </td>
                            <td className="p-2 text-right">
                              {st?.status === 'running' ? (
                                <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                                  <Loader2 className="w-3 h-3 animate-spin" /> Đang tải
                                </span>
                              ) : st?.status === 'success' ? (
                                <span className="text-[var(--accent-cta)] font-medium">
                                  Xong
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={upgrading}
                                  onClick={() => handleUpgrade([app.id])}
                                  className="px-2 py-1 rounded text-[0.6875rem] bg-[var(--bg-muted)] hover:bg-[var(--accent)] hover:text-slate-950 border border-[var(--border-subtle)] cursor-pointer disabled:opacity-40 transition-colors"
                                >
                                  Cập nhật
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Quick Windows Tools */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                <div className="text-xs text-[var(--text-secondary)]">
                  Driver cập nhật qua Windows Update để đảm bảo chữ ký số WHQL an toàn cho phần cứng.
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      isTauri() &&
                      tauriApi.openWindowsUpdateSettings(true).catch((e) => pushToast('error', String(e)))
                    }
                    className="px-2.5 py-1.5 rounded text-xs font-medium bg-[var(--accent)] text-slate-950 hover:opacity-90 flex items-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Windows Optional Updates</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      isTauri() &&
                      tauriApi.openDeviceManager().catch((e) => pushToast('error', String(e)))
                    }
                    className="px-2.5 py-1.5 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Device Manager</span>
                  </button>
                </div>
              </div>

              {driversLoading ? (
                <div className="py-16 text-center text-xs text-[var(--text-muted)] flex flex-col items-center gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
                  <span>Đang quét Windows Update & danh sách PnP Driver trên máy...</span>
                </div>
              ) : driverReport ? (
                <>
                  {/* Available Driver Updates from Windows Update */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                      Bản cập nhật Driver khả dụng (Windows Update)
                    </h3>
                    {driverReport.update_check_error && (
                      <div className="p-2.5 rounded border border-amber-500/30 bg-amber-500/10 text-[0.6875rem] text-amber-300">
                        Lưu ý khi truy vấn Windows Update: {driverReport.update_check_error}
                      </div>
                    )}
                    {driverReport.available_updates.length === 0 ? (
                      <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] text-xs text-[var(--text-secondary)] flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-[var(--accent-cta)]" />
                        <span>Không có bản cập nhật Driver nào đang chờ trên Windows Update.</span>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] bg-[var(--bg-app)]">
                        {driverReport.available_updates.map((u, idx) => (
                          <div
                            key={`${u.title}-${idx}`}
                            className="p-2.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-medium truncate">{u.title}</div>
                              <div className="text-[0.6875rem] text-[var(--text-secondary)]">
                                {u.manufacturer} • {u.driver_class} {u.date ? `• ${u.date}` : ''}
                              </div>
                            </div>
                            <div className="shrink-0 flex items-center gap-2">
                              {u.size_bytes > 0 && (
                                <span className="font-mono-tabular text-[var(--text-secondary)]">
                                  {formatBytes(u.size_bytes)}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  isTauri() &&
                                  tauriApi.openWindowsUpdateSettings(true).catch(() => {})
                                }
                                className="px-2 py-1 rounded text-[0.6875rem] bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
                              >
                                Cài qua WU
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Installed Drivers */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                        Driver đã cài đặt trên máy ({filteredDrivers.length})
                      </h3>
                      <div className="flex items-center gap-2">
                        <select
                          value={driverClassFilter}
                          onChange={(e) => setDriverClassFilter(e.target.value)}
                          className="h-7 px-2 rounded text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                        >
                          {driverClasses.map((c) => (
                            <option key={c} value={c}>
                              {c === 'ALL' ? 'Tất cả nhóm' : c}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={driverQuery}
                          onChange={(e) => setDriverQuery(e.target.value)}
                          placeholder="Tìm tên thiết bị, hãng..."
                          className="h-7 px-2.5 text-xs rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                        />
                      </div>
                    </div>

                    <div className="rounded-lg border border-[var(--border-subtle)] overflow-hidden">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr
                            className="text-left text-[0.6875rem] uppercase tracking-wider text-[var(--text-secondary)] border-b border-[var(--border-subtle)]"
                            style={{ backgroundColor: 'var(--bg-app)' }}
                          >
                            <th className="p-2">Thiết bị</th>
                            <th className="p-2 w-28">Nhóm</th>
                            <th className="p-2 w-36">Hãng</th>
                            <th className="p-2 w-32">Phiên bản</th>
                            <th className="p-2 w-28">Ngày Driver</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]">
                          {filteredDrivers.map((d, i) => (
                            <tr key={`${d.device_name}-${i}`} className="hover:bg-[var(--bg-hover)]/50">
                              <td className="p-2 font-medium">{d.device_name}</td>
                              <td className="p-2 text-[0.6875rem] text-[var(--text-secondary)]">
                                {d.device_class || '—'}
                              </td>
                              <td className="p-2 text-[0.6875rem] text-[var(--text-secondary)] truncate max-w-[140px]">
                                {d.manufacturer || '—'}
                              </td>
                              <td className="p-2 font-mono-tabular text-[0.6875rem]">
                                {d.driver_version}
                              </td>
                              <td className="p-2 font-mono-tabular text-[0.6875rem]">
                                {d.driver_date ? (
                                  <span
                                    className={
                                      d.is_old
                                        ? 'inline-flex items-center gap-1 text-amber-400'
                                        : 'text-[var(--text-secondary)]'
                                    }
                                    title={d.is_old ? 'Driver cũ hơn 2 năm' : ''}
                                  >
                                    {d.is_old && <AlertTriangle className="w-3 h-3" />}
                                    {d.driver_date}
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
