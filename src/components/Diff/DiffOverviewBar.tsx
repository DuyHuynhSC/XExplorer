import React, { useRef } from 'react';
import type { OverviewMarker } from '../../utils/diffOverview';

interface DiffOverviewBarProps {
  markers: OverviewMarker[];
  totalRows: number;
  activeHunk: number;
  viewportTopPct: number;
  viewportHeightPct: number;
  bookmarks: number[];
  onSelectHunk: (hunkIndex: number) => void;
  onSelectRow: (rowIndex: number) => void;
  onSeekRatio: (ratio: number) => void;
}

export const DiffOverviewBar: React.FC<DiffOverviewBarProps> = ({
  markers,
  totalRows,
  activeHunk,
  viewportTopPct,
  viewportHeightPct,
  bookmarks,
  onSelectHunk,
  onSelectRow,
  onSeekRatio,
}) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const seekFromClientY = (clientY: number) => {
    const el = barRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    onSeekRatio(ratio);
  };

  const activeMarker = markers[activeHunk];

  return (
    <div
      ref={barRef}
      onPointerDown={(e) => {
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        seekFromClientY(e.clientY);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        seekFromClientY(e.clientY);
      }}
      onPointerUp={(e) => {
        draggingRef.current = false;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      title="Thanh tổng quan điểm khác nhau (Click hoặc kéo để nhảy nhanh)"
      className="w-[22px] shrink-0 h-full relative select-none border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] cursor-pointer overflow-hidden"
    >
      {/* Viewport Indicator */}
      <div
        style={{
          top: `${Math.min(100, Math.max(0, viewportTopPct))}%`,
          height: `max(${Math.min(100, Math.max(2, viewportHeightPct))}%, 16px)`,
        }}
        className="absolute left-[1px] right-[1px] border border-[var(--text-secondary)]/70 bg-[var(--accent)]/12 pointer-events-none rounded-[1px] z-10"
      />

      {/* Diff Markers */}
      {markers.map((m) => (
        <div
          key={m.hunkIndex}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onSelectHunk(m.hunkIndex);
          }}
          title={`Khác biệt #${m.hunkIndex + 1} • Trái dòng ${m.leftStartLine ?? '—'} / Phải dòng ${m.rightStartLine ?? '—'}`}
          style={{
            top: `${m.topPct}%`,
            height: `max(${m.heightPct}%, 3px)`,
          }}
          className={`absolute left-[3px] right-[3px] rounded-[1px] z-20 transition-opacity hover:opacity-100 opacity-85 ${
            m.kind === 'added' ? 'bg-emerald-500' : 'bg-rose-500'
          }`}
        />
      ))}

      {/* User Manual Bookmarks */}
      {totalRows > 0 &&
        bookmarks.map((rowIdx) => (
          <div
            key={`bm-${rowIdx}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onSelectRow(rowIdx);
            }}
            title={`Bookmark tại hàng #${rowIdx + 1}`}
            style={{
              top: `${(rowIdx / totalRows) * 100}%`,
              height: '3px',
            }}
            className="absolute left-[1px] right-[1px] bg-sky-400 z-30 rounded-[1px]"
          />
        ))}

      {/* Active Hunk Pointer Arrow */}
      {activeMarker && (
        <div
          style={{
            top: `calc(${activeMarker.topPct}% - 4px)`,
          }}
          className="absolute left-0 w-0 h-0 border-y-[4px] border-y-transparent border-l-[5px] border-l-[var(--accent)] pointer-events-none z-30"
        />
      )}
    </div>
  );
};
