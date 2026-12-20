import React, { useEffect } from 'react';
import { AlertTriangle, Info, X } from 'lucide-react';
import { useExplorerStore } from '../../store/useExplorerStore';

export const ConfirmDialog: React.FC = () => {
  const confirmDialog = useExplorerStore((s) => s.confirmDialog);
  const resolveConfirmDialog = useExplorerStore((s) => s.resolveConfirmDialog);

  useEffect(() => {
    if (!confirmDialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        resolveConfirmDialog(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        resolveConfirmDialog(true);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [confirmDialog, resolveConfirmDialog]);

  if (!confirmDialog) return null;

  const {
    title,
    message,
    confirmLabel = 'Xác nhận',
    cancelLabel = 'Hủy',
    variant = 'warning',
  } = confirmDialog.options;

  const iconStyle =
    variant === 'danger'
      ? 'bg-rose-500/15 text-rose-400'
      : variant === 'warning'
        ? 'bg-amber-500/15 text-amber-400'
        : 'bg-sky-500/15 text-sky-400';

  const confirmBtnStyle =
    variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-500 text-white'
      : variant === 'warning'
        ? 'bg-amber-600 hover:bg-amber-500 text-white'
        : 'bg-[var(--accent)] hover:opacity-90 text-white';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) resolveConfirmDialog(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg)] animate-dialog-in overflow-hidden"
      >
        <div className="flex items-start gap-3 p-4">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${iconStyle}`}
          >
            {variant === 'info' ? (
              <Info className="w-5 h-5" />
            ) : (
              <AlertTriangle className="w-5 h-5" />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2
                id="confirm-dialog-title"
                className="text-sm font-semibold text-[var(--text-primary)]"
              >
                {title}
              </h2>
              <button
                type="button"
                onClick={() => resolveConfirmDialog(false)}
                aria-label="Đóng"
                className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)] whitespace-pre-line leading-relaxed break-words">
              {message}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <button
            type="button"
            onClick={() => resolveConfirmDialog(false)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => resolveConfirmDialog(true)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${confirmBtnStyle}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
