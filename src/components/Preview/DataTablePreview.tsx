import React, { useMemo } from 'react';

interface DataTablePreviewProps {
  rows: string[][];
  totalRows: number;
  totalCols?: number;
  truncated: boolean;
  mode: 'csv' | 'excel';
}

function getExcelColName(index: number): string {
  let n = index;
  let label = '';
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

export const DataTablePreview: React.FC<DataTablePreviewProps> = ({
  rows,
  totalRows,
  totalCols,
  truncated,
  mode,
}) => {
  const { headers, bodyRows, colCount } = useMemo(() => {
    if (rows.length === 0) {
      return { headers: [] as string[], bodyRows: [] as string[][], colCount: 0 };
    }
    const maxColsInRows = rows.reduce((max, r) => Math.max(max, r.length), 0);
    const cols = Math.max(maxColsInRows, totalCols ?? 0);

    if (mode === 'csv') {
      const firstRow = rows[0] || [];
      const hdrs = Array.from({ length: cols }, (_, i) => firstRow[i] || `Cột ${i + 1}`);
      return { headers: hdrs, bodyRows: rows.slice(1), colCount: cols };
    }

    const hdrs = Array.from({ length: cols }, (_, i) => getExcelColName(i));
    return { headers: hdrs, bodyRows: rows, colCount: cols };
  }, [rows, totalCols, mode]);

  if (rows.length === 0) {
    return (
      <div className="py-8 text-center text-xs text-[var(--text-muted)]">
        Không có dữ liệu bảng để hiển thị.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {truncated && (
        <div className="px-2.5 py-1 rounded text-[0.6875rem] bg-amber-500/15 text-amber-400 border border-amber-500/30">
          Hiển thị {rows.length.toLocaleString()} / {totalRows.toLocaleString()} dòng đầu tiên
          {totalCols && totalCols > colCount ? ` (${colCount}/${totalCols} cột)` : ''}
        </div>
      )}

      <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-auto max-h-[calc(100vh-180px)]">
        <table className="w-full border-collapse text-[0.6875rem] font-mono-tabular">
          <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]">
            <tr className="border-b border-[var(--border-strong)] text-[var(--text-secondary)]">
              <th className="px-2 py-1.5 text-right font-medium border-r border-[var(--border-subtle)] w-10 select-none bg-[var(--bg-muted)]">
                #
              </th>
              {headers.map((h, colIdx) => (
                <th
                  key={colIdx}
                  className="px-2.5 py-1.5 text-left font-semibold border-r border-[var(--border-subtle)] last:border-r-0 whitespace-nowrap max-w-[260px] truncate"
                  title={h}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {bodyRows.map((row, rowIdx) => (
              <tr key={rowIdx} className="hover:bg-[var(--bg-hover)]/60">
                <td className="px-2 py-1 text-right text-[var(--text-muted)] border-r border-[var(--border-subtle)] select-none bg-[var(--bg-muted)]/40">
                  {rowIdx + 1}
                </td>
                {Array.from({ length: colCount }, (_, colIdx) => {
                  const val = row[colIdx] ?? '';
                  return (
                    <td
                      key={colIdx}
                      className="px-2.5 py-1 border-r border-[var(--border-subtle)] last:border-r-0 whitespace-nowrap max-w-[280px] truncate text-[var(--text-primary)]"
                      title={val}
                    >
                      {val}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
