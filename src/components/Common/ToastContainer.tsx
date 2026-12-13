import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useExplorerStore } from '../../store/useExplorerStore';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast, activeOp } = useExplorerStore();

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 pointer-events-none">
      {activeOp && !activeOp.done && (
        <div
          className="pointer-events-auto p-2.5 rounded-lg border shadow-xl text-xs space-y-1.5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="flex justify-between font-medium">
            <span>{activeOp.kind === 'copy' ? 'Đang sao chép...' : 'Đang di chuyển...'}</span>
            <span className="font-mono-tabular">
              {activeOp.completed}/{activeOp.total}
            </span>
          </div>
          <div className="truncate text-[11px] text-[var(--text-secondary)]">
            {activeOp.current_item}
          </div>
          <div className="h-1.5 rounded-full bg-[var(--bg-muted)] overflow-hidden">
            <div
              className="h-full bg-[var(--accent)] transition-all"
              style={{
                width: `${activeOp.total > 0 ? Math.round((activeOp.completed / activeOp.total) * 100) : 0}%`,
              }}
            />
          </div>
        </div>
      )}

      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto flex items-center gap-2 p-2.5 rounded-lg border shadow-xl text-xs"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor:
              toast.kind === 'error'
                ? 'var(--destructive)'
                : toast.kind === 'success'
                  ? 'var(--accent-cta)'
                  : 'var(--border-strong)',
          }}
        >
          {toast.kind === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 text-[var(--destructive)]" />
          ) : toast.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--accent-cta)]" />
          ) : (
            <Info className="w-4 h-4 shrink-0 text-[var(--accent)]" />
          )}
          <span className="flex-1 break-words">{toast.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="p-0.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
