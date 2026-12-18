import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, FileEdit, Loader2, RotateCcw, X } from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import {
  computeBatchRenamePreview,
  DEFAULT_BATCH_RENAME_OPTIONS,
  type BatchRenameOptions,
  type NumberingPosition,
  type RenameCaseMode,
} from '../../utils/batchRename';

export const BatchRenameModal: React.FC = () => {
  const {
    batchRenameOpen,
    batchRenamePaths,
    closeBatchRename,
    remapFileTagPath,
    triggerRefresh,
    pushToast,
  } = useExplorerStore();

  const [options, setOptions] = useState<BatchRenameOptions>(DEFAULT_BATCH_RENAME_OPTIONS);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (batchRenameOpen) {
      setOptions(DEFAULT_BATCH_RENAME_OPTIONS);
    }
  }, [batchRenameOpen]);

  const preview = useMemo(
    () => computeBatchRenamePreview(batchRenamePaths, options),
    [batchRenamePaths, options],
  );

  const changedRows = useMemo(
    () => preview.rows.filter((r) => r.changed && !r.error),
    [preview.rows],
  );

  if (!batchRenameOpen) return null;

  const handleApply = async () => {
    if (preview.hasErrors || changedRows.length === 0 || !isTauri()) return;
    setRunning(true);
    try {
      const res = await tauriApi.batchRenameItems(
        changedRows.map((r) => ({
          old_path: r.oldPath,
          new_name: r.newName,
        })),
      );

      for (const [oldPath, newPath] of res.renamed) {
        remapFileTagPath(oldPath, newPath);
      }

      if (res.renamed.length > 0) {
        pushToast('success', `Đã đổi tên ${res.renamed.length} mục.`);
        triggerRefresh();
      }
      if (res.failed.length > 0) {
        pushToast(
          'error',
          `Thất bại ${res.failed.length} mục: ${res.failed[0][1]}`,
        );
      }
      if (res.failed.length === 0) {
        closeBatchRename();
      }
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4">
      <div
        className="w-[92vw] max-w-4xl h-[82vh] rounded-xl border shadow-2xl flex flex-col overflow-hidden"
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
          <div className="flex items-center gap-2">
            <FileEdit className="w-4 h-4 text-[var(--accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Đổi tên hàng loạt ({batchRenamePaths.length} mục)
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Tìm & thay thế (Regex), thêm tiền tố/hậu tố, đánh số thứ tự & tự đồng bộ Tag màu
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOptions(DEFAULT_BATCH_RENAME_OPTIONS)}
              title="Đặt lại bộ quy tắc"
              className="flex items-center gap-1 px-2 py-1 rounded text-xs bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Đặt lại</span>
            </button>
            <button
              type="button"
              onClick={closeBatchRename}
              className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Rule Controls */}
        <div
          className="shrink-0 px-4 py-3 border-b grid grid-cols-1 md:grid-cols-2 gap-3 text-xs"
          style={{ backgroundColor: 'var(--bg-app)', borderColor: 'var(--border-subtle)' }}
        >
          {/* Find & Replace */}
          <div className="space-y-2 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <div className="font-semibold text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              Tìm & Thay thế
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={options.find}
                onChange={(e) => setOptions((o) => ({ ...o, find: e.target.value }))}
                placeholder="Tìm chuỗi / Regex..."
                className="px-2 py-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <input
                type="text"
                value={options.replace}
                onChange={(e) => setOptions((o) => ({ ...o, replace: e.target.value }))}
                placeholder="Thay bằng..."
                className="px-2 py-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.useRegex}
                  onChange={(e) => setOptions((o) => ({ ...o, useRegex: e.target.checked }))}
                  className="accent-[var(--accent)]"
                />
                <span>Dùng Regex</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.caseSensitive}
                  onChange={(e) =>
                    setOptions((o) => ({ ...o, caseSensitive: e.target.checked }))
                  }
                  className="accent-[var(--accent)]"
                />
                <span>Phân biệt HOA/thường</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.applyToExtension}
                  onChange={(e) =>
                    setOptions((o) => ({ ...o, applyToExtension: e.target.checked }))
                  }
                  className="accent-[var(--accent)]"
                />
                <span>Áp dụng cả đuôi file</span>
              </label>
            </div>
            {preview.regexError && (
              <div className="text-[11px] text-rose-400">
                Regex không hợp lệ: {preview.regexError}
              </div>
            )}
          </div>

          {/* Prefix / Suffix / Numbering / Case */}
          <div className="space-y-2 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <div className="font-semibold text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              Tiền tố, Hậu tố, Đánh số & Kiểu chữ
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={options.prefix}
                onChange={(e) => setOptions((o) => ({ ...o, prefix: e.target.value }))}
                placeholder="Tiền tố (Prefix)"
                className="px-2 py-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <input
                type="text"
                value={options.suffix}
                onChange={(e) => setOptions((o) => ({ ...o, suffix: e.target.value }))}
                placeholder="Hậu tố (Suffix)"
                className="px-2 py-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <select
                value={options.caseMode}
                onChange={(e) =>
                  setOptions((o) => ({ ...o, caseMode: e.target.value as RenameCaseMode }))
                }
                className="px-2 py-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="none">Giữ nguyên chữ</option>
                <option value="lower">chữ thường</option>
                <option value="upper">CHỮ IN HOA</option>
                <option value="title">Viết Hoa Đầu Từ</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <select
                value={options.numbering}
                onChange={(e) =>
                  setOptions((o) => ({
                    ...o,
                    numbering: e.target.value as NumberingPosition,
                  }))
                }
                className="px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)]"
              >
                <option value="none">Không đánh số</option>
                <option value="prefix">Số ở đầu (001_...)</option>
                <option value="suffix">Số ở cuối (..._001)</option>
              </select>

              {options.numbering !== 'none' && (
                <>
                  <label className="flex items-center gap-1 text-[var(--text-secondary)]">
                    Bắt đầu:
                    <input
                      type="number"
                      min={0}
                      value={options.startNumber}
                      onChange={(e) =>
                        setOptions((o) => ({
                          ...o,
                          startNumber: Number(e.target.value) || 0,
                        }))
                      }
                      className="w-14 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)]"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[var(--text-secondary)]">
                    Bước:
                    <input
                      type="number"
                      min={1}
                      value={options.step}
                      onChange={(e) =>
                        setOptions((o) => ({
                          ...o,
                          step: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                      className="w-12 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)]"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[var(--text-secondary)]">
                    Độ dài:
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={options.padLength}
                      onChange={(e) =>
                        setOptions((o) => ({
                          ...o,
                          padLength: Math.min(8, Math.max(1, Number(e.target.value) || 1)),
                        }))
                      }
                      className="w-12 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)]"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[var(--text-secondary)]">
                    Ngăn cách:
                    <input
                      type="text"
                      value={options.numberSeparator}
                      onChange={(e) =>
                        setOptions((o) => ({ ...o, numberSeparator: e.target.value }))
                      }
                      className="w-10 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)]"
                    />
                  </label>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Preview Table */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <table className="w-full text-xs border-collapse">
            <thead
              className="sticky top-0 z-10 text-left text-[11px] uppercase tracking-wider text-[var(--text-secondary)] border-b border-[var(--border-subtle)]"
              style={{ backgroundColor: 'var(--bg-surface)' }}
            >
              <tr>
                <th className="px-3 py-2 w-10 text-right">#</th>
                <th className="px-3 py-2 w-[42%]">Tên gốc</th>
                <th className="px-2 py-2 w-8 text-center"></th>
                <th className="px-3 py-2">Tên mới (Xem trước)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]/50 font-mono-cjk">
              {preview.rows.map((row, idx) => (
                <tr
                  key={row.oldPath}
                  className={
                    row.error
                      ? 'bg-rose-500/10'
                      : row.changed
                        ? 'bg-emerald-500/5'
                        : ''
                  }
                >
                  <td className="px-3 py-1.5 text-right text-[var(--text-muted)] text-[11px]">
                    {idx + 1}
                  </td>
                  <td className="px-3 py-1.5 truncate max-w-[300px] text-[var(--text-secondary)]">
                    {row.oldName}
                  </td>
                  <td className="px-2 py-1.5 text-center text-[var(--text-muted)]">
                    <ArrowRight className="w-3 h-3 inline" />
                  </td>
                  <td className="px-3 py-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`truncate ${
                          row.error
                            ? 'text-rose-400 font-semibold'
                            : row.changed
                              ? 'text-emerald-400 font-semibold'
                              : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {row.newName || '(trống)'}
                      </span>
                      {row.error && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-rose-400 shrink-0">
                          <AlertTriangle className="w-3 h-3" />
                          {row.error}
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div
          className="shrink-0 px-4 py-2.5 border-t flex items-center justify-between gap-2 text-xs"
          style={{ backgroundColor: 'var(--bg-app)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[11px] text-[var(--text-secondary)]">
            Sẽ đổi tên: <strong className="text-[var(--text-primary)]">{changedRows.length}</strong> /{' '}
            {preview.rows.length} mục
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={running}
              onClick={closeBatchRename}
              className="px-3 py-1.5 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={running || preview.hasErrors || changedRows.length === 0}
              onClick={handleApply}
              className="px-4 py-1.5 rounded font-semibold bg-[var(--accent-cta)] text-slate-950 hover:opacity-90 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer disabled:cursor-default"
            >
              {running && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Đổi tên ({changedRows.length})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
