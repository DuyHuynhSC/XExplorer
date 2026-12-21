import React, { useMemo, useState } from 'react';
import type { ImportMode, ProjectEntry, ProjectRow } from '../../types/project';
import { planImport } from '../../utils/projectHelpers';
import { btnCls, btnPrimaryCls, DialogShell } from './ui';

interface Props {
  existing: ProjectEntry[];
  rows: ProjectRow[];
  onCancel: () => void;
  onConfirm: (rows: ProjectRow[], mode: ImportMode) => Promise<void>;
}

const MODES: { id: ImportMode; label: string }[] = [
  { id: 'overwrite', label: 'Ghi đè bản trùng' },
  { id: 'skip', label: 'Bỏ qua bản trùng' },
  { id: 'append', label: 'Thêm mới tất cả' },
];

export const ImportPreviewDialog: React.FC<Props> = ({ existing, rows, onCancel, onConfirm }) => {
  const plan = useMemo(() => planImport(existing, rows), [existing, rows]);
  const dupCount = plan.filter((p) => p.duplicateOf).length;
  const [mode, setMode] = useState<ImportMode>('overwrite');
  const [busy, setBusy] = useState(false);

  return (
    <DialogShell
      wide
      title={`Xem trước Import — ${rows.length} dòng (${dupCount} trùng)`}
      onClose={onCancel}
      closeDisabled={busy}
      footer={
        <>
          <button type="button" className={btnCls} onClick={onCancel} disabled={busy}>
            Hủy
          </button>
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={busy || rows.length === 0}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm(rows, mode);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Đang import...' : 'Import'}
          </button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-3 mb-3 text-xs">
        <span className="text-[var(--text-secondary)]">Khi trùng (Tên dự án + No):</span>
        {MODES.map((m) => (
          <label key={m.id} className="flex items-center gap-1 cursor-pointer">
            <input type="radio" name="import-mode" checked={mode === m.id} onChange={() => setMode(m.id)} />
            {m.label}
          </label>
        ))}
      </div>
      <div className="overflow-auto border border-[var(--border-subtle)] rounded-lg max-h-[50vh]">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
            <tr>
              <th className="text-left px-2 py-1.5">Trạng thái</th>
              <th className="text-left px-2 py-1.5">No</th>
              <th className="text-left px-2 py-1.5">Dự án</th>
              <th className="text-left px-2 py-1.5">Source</th>
              <th className="text-left px-2 py-1.5">Host</th>
              <th className="text-left px-2 py-1.5">DB Users</th>
              <th className="text-left px-2 py-1.5">Tablespace</th>
            </tr>
          </thead>
          <tbody>
            {plan.map((it, i) => (
              <tr key={i} className="border-t border-[var(--border-subtle)]">
                <td className="px-2 py-1">
                  {it.duplicateOf ? (
                    <span className="text-amber-400">Trùng</span>
                  ) : (
                    <span className="text-emerald-400">Mới</span>
                  )}
                </td>
                <td className="px-2 py-1">{it.row.no}</td>
                <td className="px-2 py-1 font-medium">{it.row.projectName}</td>
                <td className="px-2 py-1 truncate max-w-[220px]" title={it.row.sourceFolder}>
                  {it.row.sourceFolder}
                </td>
                <td className="px-2 py-1">{it.row.hostServer}</td>
                <td className="px-2 py-1">{it.row.dbUsers}</td>
                <td className="px-2 py-1">{it.row.tablespace}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-[var(--text-secondary)]">
        Mật khẩu DBA trong file (nếu có) sẽ được mã hóa DPAPI khi import.
      </p>
    </DialogShell>
  );
};
