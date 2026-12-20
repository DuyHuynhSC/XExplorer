import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  GitFork,
  RefreshCw,
  Search,
  Shield,
  Skull,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { PortEntry } from '../../types/explorer';

type PortFilterMode = 'LISTENING' | 'ALL' | 'ESTABLISHED' | 'UDP';

const QUICK_DEV_PORTS = [3000, 5173, 8080, 8000, 1433, 5432, 6379];

export const PortMonitorTab: React.FC = () => {
  const pushToast = useExplorerStore((s) => s.pushToast);

  const [ports, setPorts] = useState<PortEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [killingPid, setKillingPid] = useState<number | null>(null);
  const [filterMode, setFilterMode] = useState<PortFilterMode>('LISTENING');
  const [search, setSearch] = useState('');

  const loadPorts = useCallback(async () => {
    if (!isTauri()) return;
    setLoading(true);
    try {
      const list = await tauriApi.devkitListPorts();
      setPorts(list);
    } catch (err) {
      pushToast('error', `Lỗi quét cổng mạng: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    loadPorts();
  }, [loadPorts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ports.filter((p) => {
      if (filterMode === 'LISTENING') {
        if (p.protocol === 'TCP' && p.state !== 'LISTENING') return false;
      } else if (filterMode === 'ESTABLISHED') {
        if (p.state !== 'ESTABLISHED') return false;
      } else if (filterMode === 'UDP') {
        if (p.protocol !== 'UDP') return false;
      }

      if (!q) return true;
      return (
        String(p.local_port).includes(q) ||
        String(p.pid).includes(q) ||
        p.process_name.toLowerCase().includes(q) ||
        p.local_address.toLowerCase().includes(q) ||
        p.command_line.toLowerCase().includes(q)
      );
    });
  }, [ports, filterMode, search]);

  const handleKill = async (entry: PortEntry, killTree: boolean) => {
    if (entry.is_protected) return;
    const actionLabel = killTree ? 'Kill Process Tree (/T)' : 'Kill Process';
    const ok = await useExplorerStore.getState().confirmAction({
      title: `Xác nhận ${actionLabel}`,
      message: `• App: ${entry.process_name} (PID ${entry.pid})\n• Port: ${entry.protocol} :${entry.local_port}`,
      confirmLabel: killTree ? 'Kill Tree' : 'Kill Process',
      variant: 'danger',
    });
    if (!ok) return;

    setKillingPid(entry.pid);
    try {
      const msg = await tauriApi.devkitKillPortProcess(entry.pid, killTree);
      pushToast('success', msg);
      await loadPorts();
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setKillingPid(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 p-4 overflow-hidden">
      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
            {(
              [
                ['LISTENING', 'LISTENING'],
                ['ALL', 'Tất cả'],
                ['ESTABLISHED', 'ESTABLISHED'],
                ['UDP', 'UDP'],
              ] as Array<[PortFilterMode, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilterMode(mode)}
                className={`px-3 py-1.5 text-xs rounded-md font-medium cursor-pointer transition-colors ${
                  filterMode === mode
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            <span className="text-[11px] text-[var(--text-secondary)] mr-1">
              Port nhanh:
            </span>
            {QUICK_DEV_PORTS.map((portNum) => (
              <button
                key={portNum}
                type="button"
                onClick={() =>
                  setSearch((cur) =>
                    cur === String(portNum) ? '' : String(portNum),
                  )
                }
                className={`px-2 py-0.5 rounded-full text-[11px] font-mono border cursor-pointer transition-colors ${
                  search === String(portNum)
                    ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)] font-semibold'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                :{portNum}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm port, PID, tên app..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] w-56 focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <button
            type="button"
            onClick={loadPorts}
            disabled={loading}
            className="px-3 py-1.5 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Làm mới ({filtered.length})
          </button>
        </div>
      </div>

      {/* Ports Table */}
      <div className="flex-1 min-h-0 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="sticky top-0 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)] z-10">
            <tr>
              <th className="py-2 px-3 font-medium w-20">Port</th>
              <th className="py-2 px-3 font-medium w-16">Proto</th>
              <th className="py-2 px-3 font-medium w-36">Local Address</th>
              <th className="py-2 px-3 font-medium w-28">Trạng thái</th>
              <th className="py-2 px-3 font-medium w-20">PID</th>
              <th className="py-2 px-3 font-medium w-48">Tiến trình</th>
              <th className="py-2 px-3 font-medium">Command Line</th>
              <th className="py-2 px-3 font-medium w-36 text-right">Hành động</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={8}
                  className="py-12 text-center text-[var(--text-secondary)]"
                >
                  {loading
                    ? 'Đang quét danh sách cổng mạng...'
                    : 'Không có cổng mạng nào khớp bộ lọc.'}
                </td>
              </tr>
            ) : (
              filtered.map((p, idx) => (
                <tr
                  key={`${p.protocol}-${p.local_address}-${p.local_port}-${p.pid}-${idx}`}
                  className="hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <td className="py-1.5 px-3 font-mono font-bold text-[var(--accent)]">
                    :{p.local_port}
                  </td>
                  <td className="py-1.5 px-3 font-mono text-[var(--text-secondary)]">
                    {p.protocol}
                  </td>
                  <td className="py-1.5 px-3 font-mono text-[var(--text-primary)]">
                    {p.local_address}
                  </td>
                  <td className="py-1.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                        p.state === 'LISTENING'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : p.state === 'ESTABLISHED'
                            ? 'bg-sky-500/15 text-sky-400'
                            : 'bg-slate-500/15 text-[var(--text-secondary)]'
                      }`}
                    >
                      {p.state || 'UDP'}
                    </span>
                  </td>
                  <td className="py-1.5 px-3 font-mono text-[var(--text-secondary)]">
                    {p.pid}
                  </td>
                  <td className="py-1.5 px-3">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-medium text-[var(--text-primary)] truncate">
                        {p.process_name}
                      </span>
                      {p.is_protected && (
                        <span
                          title="Tiến trình lõi Windows được bảo vệ — không thể kill"
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px] shrink-0"
                        >
                          <Shield className="w-3 h-3" />
                          OS
                        </span>
                      )}
                    </div>
                  </td>
                  <td
                    className="py-1.5 px-3 font-mono text-[11px] text-[var(--text-secondary)] max-w-xs truncate"
                    title={p.command_line || p.executable_path}
                  >
                    {p.command_line || p.executable_path || '—'}
                  </td>
                  <td className="py-1.5 px-3 text-right">
                    {p.is_protected ? (
                      <span className="text-[11px] text-[var(--text-secondary)] italic">
                        Bảo vệ
                      </span>
                    ) : (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={killingPid === p.pid}
                          onClick={() => handleKill(p, false)}
                          title="Dừng tiến trình (/F)"
                          className="px-2 py-1 rounded bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          <Skull className="w-3 h-3" />
                          Kill
                        </button>
                        <button
                          type="button"
                          disabled={killingPid === p.pid}
                          onClick={() => handleKill(p, true)}
                          title="Dừng tiến trình và toàn bộ tiến trình con (/F /T)"
                          className="px-2 py-1 rounded bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          <GitFork className="w-3 h-3" />
                          Tree
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
