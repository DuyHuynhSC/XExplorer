import React from 'react';
import { X } from 'lucide-react';

export const inputCls =
  'w-full px-2 py-1.5 rounded-lg text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]';
export const btnCls =
  'px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
export const btnPrimaryCls =
  'px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] hover:opacity-90 text-white cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
export const btnDangerCls =
  'px-3.5 py-1.5 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

export const Field: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({
  label,
  children,
  className = '',
}) => (
  <label className={`flex flex-col gap-1 ${className}`}>
    <span className="text-[11px] text-[var(--text-secondary)]">{label}</span>
    {children}
  </label>
);

export const DialogShell: React.FC<{
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
  closeDisabled?: boolean;
}> = ({ title, onClose, children, footer, wide, closeDisabled }) => (
  <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
    <div
      role="dialog"
      aria-modal="true"
      className={`w-full ${wide ? 'max-w-4xl' : 'max-w-2xl'} max-h-[90vh] flex flex-col rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg)] overflow-hidden`}
    >
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--border-subtle)]">
        <h2 className="text-sm font-semibold">{title}</h2>
        <button
          type="button"
          disabled={closeDisabled}
          onClick={onClose}
          aria-label="Đóng"
          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer disabled:opacity-40"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-4">{children}</div>
      {footer && (
        <div className="flex items-center justify-end gap-2 px-4 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          {footer}
        </div>
      )}
    </div>
  </div>
);
