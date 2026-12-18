import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CopyPlus,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  SMART_SYNC_MODE_INFO,
  summarizeSyncPlan,
  type PlannedSyncAction,
  type PlannedSyncOp,
  type SmartSyncMode,
} from '../../utils/diffSyncPlan';
import { formatBytes } from '../../utils/format';

interface SyncPreviewModalProps {
  open: boolean;
  mode: SmartSyncMode | null;
  ops: PlannedSyncOp[];
  running: boolean;
  onClose: () => void;
  onConfirm: (selectedOps: PlannedSyncOp[]) => void;
}

export const SyncPreviewModal: React.FC<SyncPreviewModalProps> = ({
  open,
  mode,
  ops,
  running,
  onClose,
  onConfirm,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [actionFilter, setActionFilter] = useState<'all' | PlannedSyncAction>('all');

  useEffect(() => {
    if (open) {
      setSelectedIds(new Set(ops.map((o) => o.id)));
      setActionFilter('all');
    }
  }, [open, ops]);

  const filteredOps = useMemo(() => {
    if (actionFilter === 'all') return ops;
    return ops.filter((o) => o.action === actionFilter);
  }, [ops, actionFilter]);

  const selectedOps = useMemo(
    () => ops.filter((o) => selectedIds.has(o.id)),
    [ops, selectedIds],
  );

  const totalSummary = useMemo(() => summarizeSyncPlan(ops), [ops]);
  const selectedSummary = useMemo(() => summarizeSyncPlan(selectedOps), [selectedOps]);

  if (!open || !mode) return null;

  const info = SMART_SYNC_MODE_INFO[mode];

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllVisible = () => {
    const allSelected =
      filteredOps.length > 0 && filteredOps.every((o) => selectedIds.has(o.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const o of filteredOps) next.delete(o.id);
      } else {
        for (const o of filteredOps) next.add(o.id);
      }
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4">
      <div
        className="w-[92vw] max-w-4xl max-h-[84vh] rounded-xl border shadow-2xl flex flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
      >
        {/* Header */}
        <div
          className="shrink-0 px-4 py-3 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Xem trước Đồng bộ: {info.label}
            </h3>
            <p className="text-[11px] text-[var(--text-secondary)]">{info.description}</p>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter & Summary Bar */}
        <div
          className="shrink-0 px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{ backgroundColor: 'var(--bg-app)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'all', label: `Tất cả (${totalSummary.total})` },
                { id: 'copy_new', label: `Copy mới (${totalSummary.copyNew})` },
                { id: 'overwrite', label: `Ghi đè (${totalSummary.overwrite})` },
                { id: 'delete_recycle', label: `Xóa Recycle Bin (${totalSummary.deleteRecycle})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActionFilter(tab.id)}
                className={`px-2 py-1 rounded text-[11px] border cursor-pointer ${
                  actionFilter === tab.id
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                    : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={toggleAllVisible}
            className="px-2 py-1 rounded text-[11px] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
          >
            {filteredOps.length > 0 && filteredOps.every((o) => selectedIds.has(o.id))
              ? 'Bỏ chọn tất cả'
              : 'Chọn tất cả'}
          </button>
        </div>

        {selectedSummary.deleteRecycle > 0 && (
          <div className="shrink-0 px-4 py-2 bg-rose-500/10 border-b border-rose-500/30 flex items-center gap-2 text-[11px] text-rose-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
            <span>
              Có <strong>{selectedSummary.deleteRecycle}</strong> tệp thừa sẽ được chuyển vào{' '}
              <strong>Recycle Bin</strong> (có thể khôi phục nếu cần).
            </span>
          </div>
        )}

        {/* Operations List */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border-subtle)]/50">
          {filteredOps.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              Không có thao tác nào trong mục lọc này.
            </div>
          ) : (
            filteredOps.map((op) => {
              const checked = selectedIds.has(op.id);
              return (
                <label
                  key={op.id}
                  className="px-4 py-2 flex items-center gap-3 text-xs hover:bg-[var(--bg-hover)]/50 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleOne(op.id)}
                    className="accent-[var(--accent)] cursor-pointer shrink-0"
                  />

                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 inline-flex items-center gap-1 w-28 justify-center ${
                      op.action === 'copy_new'
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : op.action === 'overwrite'
                          ? 'bg-amber-500/15 text-amber-400'
                          : 'bg-rose-500/15 text-rose-400'
                    }`}
                  >
                    {op.action === 'copy_new' && <CopyPlus className="w-3 h-3" />}
                    {op.action === 'overwrite' && <RefreshCw className="w-3 h-3" />}
                    {op.action === 'delete_recycle' && <Trash2 className="w-3 h-3" />}
                    {op.action === 'copy_new'
                      ? 'Copy mới'
                      : op.action === 'overwrite'
                        ? 'Ghi đè'
                        : 'Xóa Bin'}
                  </span>

                  <span className="shrink-0 w-16 flex items-center justify-center text-[11px] font-mono text-[var(--text-secondary)]">
                    {op.direction === 'left_to_right' ? (
                      <span className="inline-flex items-center gap-0.5 text-sky-400">
                        T <ArrowRight className="w-3 h-3" /> P
                      </span>
                    ) : op.direction === 'right_to_left' ? (
                      <span className="inline-flex items-center gap-0.5 text-emerald-400">
                        T <ArrowLeft className="w-3 h-3" /> P
                      </span>
                    ) : op.direction === 'delete_right' ? (
                      <span className="text-rose-400">Bên Phải</span>
                    ) : (
                      <span className="text-rose-400">Bên Trái</span>
                    )}
                  </span>

                  <div className="flex-1 min-w-0">
                    <div className="font-mono-cjk truncate text-[var(--text-primary)]" title={op.rel_path}>
                      {op.rel_path}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">{op.reason}</div>
                  </div>

                  <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)] shrink-0">
                    {formatBytes(op.size_bytes)}
                  </span>
                </label>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div
          className="shrink-0 px-4 py-2.5 border-t flex items-center justify-between gap-2 text-xs"
          style={{ backgroundColor: 'var(--bg-app)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-[11px] text-[var(--text-secondary)] font-mono-tabular">
            Đã chọn: <strong className="text-[var(--text-primary)]">{selectedSummary.total}</strong> mục
            ({formatBytes(selectedSummary.totalBytes)})
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={running}
              onClick={onClose}
              className="px-3 py-1.5 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer disabled:opacity-40"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={running || selectedOps.length === 0}
              onClick={() => onConfirm(selectedOps)}
              className="px-3.5 py-1.5 rounded font-semibold bg-[var(--accent-cta)] text-slate-950 hover:opacity-90 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
            >
              {running && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Thực thi đồng bộ ({selectedOps.length})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
