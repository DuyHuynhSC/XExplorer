import React, { useCallback, useEffect, useState } from 'react';
import {
  FileText,
  History,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Table2,
  Trash2,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { BackupFileInfo, HostsEntry } from '../../types/explorer';

function formatHostsLine(e: HostsEntry): string {
  const prefix = e.enabled ? '' : '# ';
  const commentPart = e.comment.trim() ? ` # ${e.comment.trim()}` : '';
  return `${prefix}${e.ip.trim()}\t${e.hostnames.trim()}${commentPart}`;
}

function rebuildRawHosts(
  originalRaw: string,
  entries: HostsEntry[],
): string {
  const byLine = new Map<number, HostsEntry>();
  const added: HostsEntry[] = [];
  for (const e of entries) {
    if (e.line_number > 0) {
      byLine.set(e.line_number, e);
    } else {
      added.push(e);
    }
  }

  const keptIds = new Set(entries.map((e) => e.line_number));
  const lines = originalRaw.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const edited = byLine.get(lineNo);
    if (edited) {
      out.push(formatHostsLine(edited));
      continue;
    }
    // Check if this line originally belonged to a deleted entry
    const trimmed = lines[i].trim();
    const looksLikeIpLine =
      /^(?:#\s*)?(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-fA-F:]+)\s+\S+/.test(trimmed);
    if (looksLikeIpLine && !keptIds.has(lineNo)) {
      continue;
    }
    out.push(lines[i]);
  }

  for (const extra of added) {
    if (extra.ip.trim() && extra.hostnames.trim()) {
      out.push(formatHostsLine(extra));
    }
  }

  return out.join('\n');
}

export const HostsEditorTab: React.FC = () => {
  const pushToast = useExplorerStore((s) => s.pushToast);

  const [mode, setMode] = useState<'table' | 'raw'>('table');
  const [filePath, setFilePath] = useState(
    'C:\\Windows\\System32\\drivers\\etc\\hosts',
  );
  const [rawContent, setRawContent] = useState('');
  const [entries, setEntries] = useState<HostsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [newIp, setNewIp] = useState('127.0.0.1');
  const [newHosts, setNewHosts] = useState('');
  const [newComment, setNewComment] = useState('');

  const [backupsOpen, setBackupsOpen] = useState(false);
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);

  const loadHosts = useCallback(async () => {
    if (!isTauri()) return;
    setLoading(true);
    try {
      const data = await tauriApi.devkitReadHosts();
      setFilePath(data.file_path);
      setRawContent(data.raw_content);
      setEntries(data.entries);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    loadHosts();
  }, [loadHosts]);

  const syncEntriesAndRaw = (nextEntries: HostsEntry[]) => {
    setEntries(nextEntries);
    setRawContent((prev) => rebuildRawHosts(prev, nextEntries));
  };

  const handleAddEntry = () => {
    const ip = newIp.trim();
    const hostnames = newHosts.trim();
    if (!ip || !hostnames) {
      pushToast('info', 'Vui lòng nhập đầy đủ IP và Hostname.');
      return;
    }
    const next: HostsEntry = {
      id: `new-${Date.now()}`,
      enabled: true,
      ip,
      hostnames,
      comment: newComment.trim(),
      line_number: 0,
    };
    syncEntriesAndRaw([...entries, next]);
    setNewHosts('');
    setNewComment('');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const contentToSave =
        mode === 'table' ? rebuildRawHosts(rawContent, entries) : rawContent;
      const res = await tauriApi.devkitSaveHosts(contentToSave);
      pushToast('success', res.message);
      await loadHosts();
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleOpenBackups = async () => {
    setBackupsOpen((p) => !p);
    if (!backupsOpen && isTauri()) {
      try {
        const list = await tauriApi.devkitListHostsBackups();
        setBackups(list);
      } catch (err) {
        pushToast('error', String(err));
      }
    }
  };

  const handleRestoreBackup = async (b: BackupFileInfo) => {
    const ok = await useExplorerStore.getState().confirmAction({
      title: 'Khôi phục file Hosts',
      message: `Khôi phục file hosts từ "${b.name}"?\nHệ thống sẽ hỏi UAC và tự flush DNS sau khi khôi phục.`,
      confirmLabel: 'Khôi phục',
      variant: 'warning',
    });
    if (!ok) return;
    setSaving(true);
    try {
      const res = await tauriApi.devkitRestoreHostsBackup(b.path);
      pushToast('success', res.message);
      setBackupsOpen(false);
      await loadHosts();
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 p-4 overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3">
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
            <button
              type="button"
              onClick={() => setMode('table')}
              className={`px-3 py-1.5 text-xs rounded-md font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                mode === 'table'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              Bảng trực quan ({entries.length})
            </button>
            <button
              type="button"
              onClick={() => setMode('raw')}
              className={`px-3 py-1.5 text-xs rounded-md font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                mode === 'raw'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Raw Text
            </button>
          </div>

          <span className="text-xs font-mono text-[var(--text-secondary)] truncate max-w-md">
            {filePath}
          </span>
        </div>

        <div className="flex items-center gap-2 relative">
          <button
            type="button"
            onClick={handleOpenBackups}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            Backup
          </button>
          <button
            type="button"
            onClick={loadHosts}
            disabled={loading}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Tải lại
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-3 py-1.5 text-xs rounded-lg bg-[var(--accent)] text-white hover:opacity-90 font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Đang lưu...' : 'Lưu & Flush DNS (UAC)'}
          </button>

          {backupsOpen && (
            <div className="absolute right-0 top-10 z-30 w-96 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-xl p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Backup File Hosts
                </span>
                <button
                  type="button"
                  onClick={() => setBackupsOpen(false)}
                  className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Đóng
                </button>
              </div>
              {backups.length === 0 ? (
                <div className="text-xs text-[var(--text-secondary)] py-4 text-center">
                  Chưa có bản backup nào.
                </div>
              ) : (
                <div className="max-h-64 overflow-y-auto space-y-1.5">
                  {backups.map((b) => (
                    <div
                      key={b.path}
                      className="flex items-center justify-between gap-2 p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {b.name}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          {b.modified_display}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRestoreBackup(b)}
                        className="px-2 py-1 text-[11px] rounded bg-[var(--accent)] text-white hover:opacity-90 shrink-0 cursor-pointer"
                      >
                        Khôi phục
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {mode === 'table' ? (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          {/* Add Row */}
          <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
            <input
              type="text"
              value={newIp}
              onChange={(e) => setNewIp(e.target.value)}
              placeholder="IP (vd: 127.0.0.1)"
              className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] w-40 focus:outline-none focus:border-[var(--accent)]"
            />
            <input
              type="text"
              value={newHosts}
              onChange={(e) => setNewHosts(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddEntry();
              }}
              placeholder="Hostname (vd: api.local app.local)"
              className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <input
              type="text"
              value={newComment}
              onChange={(e) => setNewComment(e.target.value)}
              placeholder="Ghi chú (tùy chọn)"
              className="w-48 px-2.5 py-1.5 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onClick={handleAddEntry}
              className="px-3 py-1.5 text-xs rounded-lg bg-[var(--accent)] text-white hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm dòng
            </button>
          </div>

          {/* Table */}
          <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                <tr>
                  <th className="py-2 px-3 font-medium w-16">Bật</th>
                  <th className="py-2 px-3 font-medium w-44">Địa chỉ IP</th>
                  <th className="py-2 px-3 font-medium">Hostnames</th>
                  <th className="py-2 px-3 font-medium w-56">Ghi chú</th>
                  <th className="py-2 px-3 font-medium w-16 text-right">Xóa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {entries.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-12 text-center text-[var(--text-secondary)]"
                    >
                      Chưa có ánh xạ host nào (bạn có thể thêm mới hoặc xem tab Raw Text).
                    </td>
                  </tr>
                ) : (
                  entries.map((entry) => (
                    <tr
                      key={entry.id}
                      className={`hover:bg-[var(--bg-hover)] ${
                        entry.enabled ? '' : 'opacity-60'
                      }`}
                    >
                      <td className="py-1.5 px-3">
                        <input
                          type="checkbox"
                          checked={entry.enabled}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            syncEntriesAndRaw(
                              entries.map((it) =>
                                it.id === entry.id
                                  ? { ...it, enabled: checked }
                                  : it,
                              ),
                            );
                          }}
                          className="cursor-pointer"
                        />
                      </td>
                      <td className="py-1.5 px-3">
                        <input
                          type="text"
                          value={entry.ip}
                          onChange={(e) => {
                            const val = e.target.value;
                            syncEntriesAndRaw(
                              entries.map((it) =>
                                it.id === entry.id ? { ...it, ip: val } : it,
                              ),
                            );
                          }}
                          className="w-full px-2 py-1 font-mono text-xs rounded border border-transparent focus:border-[var(--accent)] bg-transparent text-[var(--text-primary)] focus:bg-[var(--bg-app)] focus:outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-3">
                        <input
                          type="text"
                          value={entry.hostnames}
                          onChange={(e) => {
                            const val = e.target.value;
                            syncEntriesAndRaw(
                              entries.map((it) =>
                                it.id === entry.id
                                  ? { ...it, hostnames: val }
                                  : it,
                              ),
                            );
                          }}
                          className="w-full px-2 py-1 font-mono text-xs rounded border border-transparent focus:border-[var(--accent)] bg-transparent text-[var(--text-primary)] focus:bg-[var(--bg-app)] focus:outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-3">
                        <input
                          type="text"
                          value={entry.comment}
                          onChange={(e) => {
                            const val = e.target.value;
                            syncEntriesAndRaw(
                              entries.map((it) =>
                                it.id === entry.id
                                  ? { ...it, comment: val }
                                  : it,
                              ),
                            );
                          }}
                          placeholder="—"
                          className="w-full px-2 py-1 text-xs rounded border border-transparent focus:border-[var(--accent)] bg-transparent text-[var(--text-secondary)] focus:bg-[var(--bg-app)] focus:outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            syncEntriesAndRaw(
                              entries.filter((it) => it.id !== entry.id),
                            )
                          }
                          title="Xóa dòng"
                          className="p-1 rounded hover:bg-rose-500/15 text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <textarea
          value={rawContent}
          onChange={(e) => setRawContent(e.target.value)}
          spellCheck={false}
          className="flex-1 min-h-0 w-full p-3 font-mono text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] resize-none leading-relaxed"
        />
      )}
    </div>
  );
};
