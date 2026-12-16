import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Code2,
  Columns2,
  ExternalLink,
  FileCode2,
  FoldVertical,
  Loader2,
  Rows2,
  Sparkles,
  UnfoldVertical,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import type { FileDiffResult, FolderDiffEntry } from '../../types/explorer';
import { highlightSingleLine, resolveHighlightLanguage } from '../../utils/codeHighlight';
import { computeOverviewMarkers } from '../../utils/diffOverview';
import {
  buildSideBySideRows,
  collapseEqualRows,
  computeInlineWordDiff,
  type InlineToken,
} from '../../utils/diffView';
import { formatBytes, formatDateTime } from '../../utils/format';
import { DiffOverviewBar } from './DiffOverviewBar';

interface FileDiffViewerProps {
  entry: FolderDiffEntry | null;
  ignoreWhitespace: boolean;
  onAskAi: (leftPath: string, rightPath: string) => void;
  onBackToTree?: () => void;
}

function renderInlineTokens(tokens: InlineToken[], highlightClass: string) {
  return tokens.map((tok, i) =>
    tok.changed ? (
      <span key={i} className={`${highlightClass} rounded-[2px]`}>
        {tok.text}
      </span>
    ) : (
      <span key={i}>{tok.text}</span>
    ),
  );
}

export const FileDiffViewer: React.FC<FileDiffViewerProps> = ({
  entry,
  ignoreWhitespace,
  onAskAi,
  onBackToTree,
}) => {
  const [loading, setLoading] = useState(false);
  const [diffResult, setDiffResult] = useState<FileDiffResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'side-by-side' | 'unified'>('side-by-side');
  const [collapseUnchanged, setCollapseUnchanged] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [activeHunk, setActiveHunk] = useState(0);
  const [maxBytesOverride, setMaxBytesOverride] = useState<number | undefined>(undefined);
  const [encoding, setEncoding] = useState<string>('auto');
  const [syntaxHighlight, setSyntaxHighlight] = useState(true);
  const [viewportPct, setViewportPct] = useState<{ top: number; height: number }>({
    top: 0,
    height: 100,
  });
  const [bookmarkedRows, setBookmarkedRows] = useState<Set<number>>(new Set());

  const langInfo = useMemo(
    () => (entry ? resolveHighlightLanguage(entry.extension) : null),
    [entry?.extension],
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rafScrollRef = useRef<number | null>(null);

  useEffect(() => {
    setMaxBytesOverride(undefined);
    setExpandedGroups(new Set());
    setActiveHunk(0);
    setEncoding('auto');
    setBookmarkedRows(new Set());
  }, [entry?.rel_path]);

  useEffect(() => {
    setBookmarkedRows(new Set());
  }, [viewMode]);

  useEffect(() => {
    if (!entry || !isTauri()) {
      setDiffResult(null);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    tauriApi
      .computeFileDiff(
        entry.left_path,
        entry.right_path,
        ignoreWhitespace,
        maxBytesOverride,
        encoding,
      )
      .then((res) => {
        if (!cancelled) {
          setDiffResult(res);
          setActiveHunk(0);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(String(err));
          setDiffResult(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [entry, ignoreWhitespace, maxBytesOverride, encoding]);

  const sideRows = useMemo(() => {
    if (!diffResult || diffResult.lines.length === 0) return [];
    return buildSideBySideRows(diffResult.lines);
  }, [diffResult]);

  const displaySideRows = useMemo(() => {
    if (!collapseUnchanged) {
      return sideRows.map((row, idx) => ({
        type: 'row' as const,
        row,
        originalIndex: idx,
      }));
    }
    return collapseEqualRows(sideRows, (r) => r.kind === 'equal', 3, expandedGroups);
  }, [sideRows, collapseUnchanged, expandedGroups]);

  const displayUnifiedRows = useMemo(() => {
    if (!diffResult) return [];
    const lines = diffResult.lines;
    if (!collapseUnchanged) {
      return lines.map((row, idx) => ({
        type: 'row' as const,
        row,
        originalIndex: idx,
      }));
    }
    return collapseEqualRows(lines, (l) => l.kind === 'equal', 3, expandedGroups);
  }, [diffResult, collapseUnchanged, expandedGroups]);

  const hunkDisplayIndices = useMemo(() => {
    const indices: number[] = [];
    if (viewMode === 'side-by-side') {
      let seenHunk = -1;
      displaySideRows.forEach((item, idx) => {
        if (item.type === 'row' && item.row.hunkIndex !== null && item.row.hunkIndex !== seenHunk) {
          seenHunk = item.row.hunkIndex;
          indices.push(idx);
        }
      });
    } else {
      let prevChange = false;
      displayUnifiedRows.forEach((item, idx) => {
        const isChange = item.type === 'row' && item.row.kind !== 'equal';
        if (isChange && !prevChange) {
          indices.push(idx);
        }
        prevChange = isChange;
      });
    }
    return indices;
  }, [viewMode, displaySideRows, displayUnifiedRows]);

  const rowCount =
    viewMode === 'side-by-side' ? displaySideRows.length : displayUnifiedRows.length;

  const overviewMarkers = useMemo(() => {
    if (viewMode === 'side-by-side') {
      return computeOverviewMarkers(
        displaySideRows.map((item) => {
          if (item.type === 'collapsed') {
            return {
              isChange: false,
              hasRemoved: false,
              hasAdded: false,
              leftLine: null,
              rightLine: null,
            };
          }
          const r = item.row;
          return {
            isChange: r.kind === 'change',
            hasRemoved: r.leftType === 'removed',
            hasAdded: r.rightType === 'added',
            leftLine: r.leftLine,
            rightLine: r.rightLine,
          };
        }),
      );
    }
    return computeOverviewMarkers(
      displayUnifiedRows.map((item) => {
        if (item.type === 'collapsed') {
          return {
            isChange: false,
            hasRemoved: false,
            hasAdded: false,
            leftLine: null,
            rightLine: null,
          };
        }
        const l = item.row;
        return {
          isChange: l.kind !== 'equal',
          hasRemoved: l.kind === 'removed',
          hasAdded: l.kind === 'added',
          leftLine: l.left_line,
          rightLine: l.right_line,
        };
      }),
    );
  }, [viewMode, displaySideRows, displayUnifiedRows]);

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 22,
    overscan: 20,
  });

  const updateViewportPct = () => {
    const el = scrollRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    if (scrollHeight <= 0) {
      setViewportPct({ top: 0, height: 100 });
      return;
    }
    setViewportPct({
      top: (scrollTop / scrollHeight) * 100,
      height: Math.min(100, (clientHeight / scrollHeight) * 100),
    });
  };

  useEffect(() => {
    updateViewportPct();
  }, [rowCount, diffResult?.status]);

  const handleScroll = () => {
    if (rafScrollRef.current !== null) return;
    rafScrollRef.current = requestAnimationFrame(() => {
      rafScrollRef.current = null;
      updateViewportPct();
    });
  };

  const toggleRowBookmark = (rowIdx: number) => {
    setBookmarkedRows((prev) => {
      const next = new Set(prev);
      if (next.has(rowIdx)) next.delete(rowIdx);
      else next.add(rowIdx);
      return next;
    });
  };

  const jumpToHunk = (nextIdx: number) => {
    if (hunkDisplayIndices.length === 0) return;
    const bounded =
      ((nextIdx % hunkDisplayIndices.length) + hunkDisplayIndices.length) %
      hunkDisplayIndices.length;
    setActiveHunk(bounded);
    virtualizer.scrollToIndex(hunkDisplayIndices[bounded], { align: 'center' });
  };

  useEffect(() => {
    if (diffResult?.status !== 'ok') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F7' || (e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        jumpToHunk(activeHunk + (e.shiftKey ? -1 : 1));
      } else if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        jumpToHunk(activeHunk - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [diffResult?.status, activeHunk, hunkDisplayIndices]);

  if (!entry) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-xs text-[var(--text-muted)] gap-1.5">
        <FileCode2 className="w-7 h-7 opacity-40" />
        <span>Chọn một tệp ở danh sách phía trên để xem chi tiết nội dung diff</span>
      </div>
    );
  }

  const canAskAi = Boolean(entry.left_path && entry.right_path);

  return (
    <div className="h-full flex flex-col min-h-0 bg-[var(--bg-app)]">
      {/* Viewer Header */}
      <div
        className="shrink-0 px-3 py-1.5 border-b flex items-center justify-between gap-2 text-xs"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {onBackToTree && (
            <button
              type="button"
              onClick={onBackToTree}
              title="Quay lại Cây thư mục"
              className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-[11px] font-medium cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Cây thư mục</span>
            </button>
          )}
          <span className="font-mono-cjk font-medium truncate text-[var(--text-primary)]" title={entry.rel_path}>
            {entry.rel_path}
          </span>
          {diffResult && diffResult.status === 'ok' && (
            <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px]">
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                +{diffResult.stats.added}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400">
                -{diffResult.stats.removed}
              </span>
            </div>
          )}
          {diffResult && (diffResult.left_encoding || diffResult.right_encoding) && (
            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-muted)] border border-[var(--border-subtle)] text-[10px] text-[var(--text-secondary)] shrink-0">
              {diffResult.left_encoding && diffResult.right_encoding && diffResult.left_encoding !== diffResult.right_encoding
                ? `${diffResult.left_encoding} | ${diffResult.right_encoding}`
                : diffResult.left_encoding || diffResult.right_encoding}
            </span>
          )}
          {langInfo && (
            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] text-sky-400 font-medium shrink-0">
              {langInfo.label}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {langInfo && (
            <button
              type="button"
              onClick={() => setSyntaxHighlight((v) => !v)}
              title="Bật/tắt tô màu cú pháp"
              className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                syntaxHighlight
                  ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                  : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Màu cú pháp</span>
            </button>
          )}
          <select
            value={encoding}
            onChange={(e) => setEncoding(e.target.value)}
            title="Chọn bảng mã (Encoding)"
            className="px-1.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] text-[var(--text-primary)] text-[11px]"
          >
            <option value="auto">Mã hóa: Tự động</option>
            <option value="utf-8">UTF-8</option>
            <option value="shift_jis">Shift-JIS (Nhật)</option>
            <option value="utf-16le">UTF-16 LE</option>
            <option value="utf-16be">UTF-16 BE</option>
            <option value="euc-jp">EUC-JP (Nhật)</option>
            <option value="iso-2022-jp">ISO-2022-JP</option>
          </select>
          {hunkDisplayIndices.length > 0 && (
            <div className="flex items-center gap-0.5 bg-[var(--bg-muted)] border border-[var(--border-subtle)] rounded px-1 py-0.5">
              <button
                type="button"
                onClick={() => jumpToHunk(activeHunk - 1)}
                title="Thay đổi trước"
                className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <span className="px-1 text-[11px] font-mono text-[var(--text-secondary)]">
                {activeHunk + 1}/{hunkDisplayIndices.length}
              </span>
              <button
                type="button"
                onClick={() => jumpToHunk(activeHunk + 1)}
                title="Thay đổi tiếp theo"
                className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setCollapseUnchanged((v) => !v);
              setExpandedGroups(new Set());
            }}
            title={collapseUnchanged ? 'Hiện toàn bộ dòng' : 'Thu gọn các dòng giống nhau'}
            className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer ${
              collapseUnchanged
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {collapseUnchanged ? (
              <UnfoldVertical className="w-3.5 h-3.5" />
            ) : (
              <FoldVertical className="w-3.5 h-3.5" />
            )}
            <span>Chỉ hiện thay đổi</span>
          </button>

          <div className="flex items-center bg-[var(--bg-muted)] border border-[var(--border-subtle)] rounded p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('side-by-side')}
              title="Xem 2 cột (Side-by-Side)"
              className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] cursor-pointer ${
                viewMode === 'side-by-side'
                  ? 'bg-[var(--accent)] text-slate-950 font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Columns2 className="w-3 h-3" />
              <span>2 Cột</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('unified')}
              title="Xem gộp 1 cột (Unified)"
              className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] cursor-pointer ${
                viewMode === 'unified'
                  ? 'bg-[var(--accent)] text-slate-950 font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Rows2 className="w-3 h-3" />
              <span>1 Cột</span>
            </button>
          </div>

          {canAskAi && (
            <button
              type="button"
              onClick={() => onAskAi(entry.left_path!, entry.right_path!)}
              title="Gửi 2 tệp này cho AI phân tích khác biệt"
              className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--accent)] text-[11px] font-medium cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI giải thích</span>
            </button>
          )}
        </div>
      </div>

      {/* Viewer Body */}
      <div className="flex-1 min-h-0 relative">
        {loading && (
          <div className="h-full flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
            <span>Đang phân tích diff nội dung...</span>
          </div>
        )}

        {!loading && error && (
          <div className="h-full flex items-center justify-center text-xs text-rose-400 px-4 text-center">
            {error}
          </div>
        )}

        {!loading && !error && diffResult?.status === 'binary' && (
          <div className="h-full flex flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-xs text-[var(--text-primary)] font-medium">
              {diffResult.message}
            </p>
            <div className="grid grid-cols-2 gap-4 text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-4 py-3">
              <div className="text-left space-y-1">
                <div className="text-[11px] font-semibold text-sky-400">BÊN TRÁI</div>
                <div>Dung lượng: {entry.left_size != null ? formatBytes(entry.left_size) : '—'}</div>
                <div>Ngày sửa: {entry.left_modified_ms ? formatDateTime(entry.left_modified_ms) : '—'}</div>
                {entry.left_path && (
                  <button
                    type="button"
                    onClick={() => tauriApi.openPath(entry.left_path!).catch(() => {})}
                    className="mt-1 inline-flex items-center gap-1 px-2 py-1 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[11px] cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Mở tệp Trái
                  </button>
                )}
              </div>
              <div className="text-left space-y-1">
                <div className="text-[11px] font-semibold text-emerald-400">BÊN PHẢI</div>
                <div>Dung lượng: {entry.right_size != null ? formatBytes(entry.right_size) : '—'}</div>
                <div>Ngày sửa: {entry.right_modified_ms ? formatDateTime(entry.right_modified_ms) : '—'}</div>
                {entry.right_path && (
                  <button
                    type="button"
                    onClick={() => tauriApi.openPath(entry.right_path!).catch(() => {})}
                    className="mt-1 inline-flex items-center gap-1 px-2 py-1 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[11px] cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Mở tệp Phải
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {!loading && !error && diffResult?.status === 'too_large' && (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
            <p>{diffResult.message}</p>
            <button
              type="button"
              onClick={() => setMaxBytesOverride(10 * 1024 * 1024)}
              className="px-3 py-1.5 rounded bg-[var(--accent)] text-slate-950 font-medium cursor-pointer hover:opacity-90"
            >
              Vẫn tải & so sánh (tối đa 10 MB)
            </button>
          </div>
        )}

        {!loading && !error && diffResult?.status === 'identical' && (
          <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
            {diffResult.message || 'Nội dung 2 tệp giống hệt nhau.'}
          </div>
        )}

        {!loading && !error && diffResult?.status === 'ok' && (
          <div className="h-full flex min-h-0">
            <DiffOverviewBar
              markers={overviewMarkers}
              totalRows={rowCount}
              activeHunk={activeHunk}
              viewportTopPct={viewportPct.top}
              viewportHeightPct={viewportPct.height}
              bookmarks={Array.from(bookmarkedRows)}
              onSelectHunk={(idx) => jumpToHunk(idx)}
              onSelectRow={(rowIdx) =>
                virtualizer.scrollToIndex(rowIdx, { align: 'center' })
              }
              onSeekRatio={(ratio) => {
                const el = scrollRef.current;
                if (!el) return;
                const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
                el.scrollTop = ratio * maxScroll;
              }}
            />
            <div
              ref={scrollRef}
              onScroll={handleScroll}
              className="flex-1 min-w-0 h-full overflow-auto font-mono-cjk text-[12px] leading-[22px]"
            >
              <div
                style={{
                  height: `${virtualizer.getTotalSize()}px`,
                  width: '100%',
                  position: 'relative',
                }}
              >
              {virtualizer.getVirtualItems().map((vItem) => {
                if (viewMode === 'side-by-side') {
                  const item = displaySideRows[vItem.index];
                  if (!item) return null;

                  if (item.type === 'collapsed') {
                    return (
                      <div
                        key={vItem.key}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          height: `${vItem.size}px`,
                          transform: `translateY(${vItem.start}px)`,
                        }}
                        className="flex items-center justify-center bg-[var(--bg-muted)]/60 border-y border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedGroups((prev) => new Set(prev).add(item.id))
                          }
                          className="hover:text-[var(--accent)] cursor-pointer px-3"
                        >
                          ⋯ Hiện {item.count} dòng giống nhau ⋯
                        </button>
                      </div>
                    );
                  }

                  const r = item.row;
                  const inline =
                    r.leftType === 'removed' &&
                    r.rightType === 'added' &&
                    r.leftText !== null &&
                    r.rightText !== null
                      ? computeInlineWordDiff(r.leftText, r.rightText)
                      : null;

                  return (
                    <div
                      key={vItem.key}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: `${vItem.size}px`,
                        transform: `translateY(${vItem.start}px)`,
                      }}
                      className="grid grid-cols-2 border-b border-[var(--border-subtle)]/30"
                    >
                      {/* Left */}
                      <div
                        className={`flex min-w-0 border-r border-[var(--border-subtle)] ${
                          r.leftType === 'removed'
                            ? 'bg-rose-500/12'
                            : r.leftType === 'empty'
                              ? 'bg-[var(--bg-muted)]/35'
                              : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleRowBookmark(vItem.index)}
                          title="Click để gắn/bỏ Bookmark tại dòng này"
                          className={`w-11 shrink-0 text-right pr-2 select-none text-[11px] border-r border-[var(--border-subtle)]/50 cursor-pointer flex items-center justify-end gap-1 ${
                            bookmarkedRows.has(vItem.index)
                              ? 'text-sky-400 font-semibold bg-sky-500/10'
                              : 'text-[var(--text-muted)] hover:text-sky-400'
                          }`}
                        >
                          {bookmarkedRows.has(vItem.index) && (
                            <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                          )}
                          <span>{r.leftLine ?? ''}</span>
                        </button>
                        <span className="w-4 shrink-0 text-center select-none text-rose-400">
                          {r.leftType === 'removed' ? '-' : ''}
                        </span>
                        <pre className="flex-1 min-w-0 whitespace-pre overflow-hidden text-ellipsis pr-2">
                          {inline ? (
                            renderInlineTokens(inline.left, 'bg-rose-500/35')
                          ) : syntaxHighlight && langInfo && r.leftText ? (
                            <span
                              dangerouslySetInnerHTML={{
                                __html:
                                  highlightSingleLine(r.leftText, langInfo.language) ??
                                  r.leftText
                                    .replace(/&/g, '&amp;')
                                    .replace(/</g, '&lt;')
                                    .replace(/>/g, '&gt;'),
                              }}
                            />
                          ) : (
                            r.leftText ?? ''
                          )}
                        </pre>
                      </div>

                      {/* Right */}
                      <div
                        className={`flex min-w-0 ${
                          r.rightType === 'added'
                            ? 'bg-emerald-500/12'
                            : r.rightType === 'empty'
                              ? 'bg-[var(--bg-muted)]/35'
                              : ''
                        }`}
                      >
                        <span className="w-11 shrink-0 text-right pr-2 select-none text-[var(--text-muted)] text-[11px] border-r border-[var(--border-subtle)]/50">
                          {r.rightLine ?? ''}
                        </span>
                        <span className="w-4 shrink-0 text-center select-none text-emerald-400">
                          {r.rightType === 'added' ? '+' : ''}
                        </span>
                        <pre className="flex-1 min-w-0 whitespace-pre overflow-hidden text-ellipsis pr-2">
                          {inline ? (
                            renderInlineTokens(inline.right, 'bg-emerald-500/35')
                          ) : syntaxHighlight && langInfo && r.rightText ? (
                            <span
                              dangerouslySetInnerHTML={{
                                __html:
                                  highlightSingleLine(r.rightText, langInfo.language) ??
                                  r.rightText
                                    .replace(/&/g, '&amp;')
                                    .replace(/</g, '&lt;')
                                    .replace(/>/g, '&gt;'),
                              }}
                            />
                          ) : (
                            r.rightText ?? ''
                          )}
                        </pre>
                      </div>
                    </div>
                  );
                }

                // Unified mode
                const item = displayUnifiedRows[vItem.index];
                if (!item) return null;
                if (item.type === 'collapsed') {
                  return (
                    <div
                      key={vItem.key}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: `${vItem.size}px`,
                        transform: `translateY(${vItem.start}px)`,
                      }}
                      className="flex items-center justify-center bg-[var(--bg-muted)]/60 border-y border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedGroups((prev) => new Set(prev).add(item.id))
                        }
                        className="hover:text-[var(--accent)] cursor-pointer px-3"
                      >
                        ⋯ Hiện {item.count} dòng giống nhau ⋯
                      </button>
                    </div>
                  );
                }

                const line = item.row;
                return (
                  <div
                    key={vItem.key}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: `${vItem.size}px`,
                      transform: `translateY(${vItem.start}px)`,
                    }}
                    className={`flex min-w-0 border-b border-[var(--border-subtle)]/30 ${
                      line.kind === 'added'
                        ? 'bg-emerald-500/12'
                        : line.kind === 'removed'
                          ? 'bg-rose-500/12'
                          : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleRowBookmark(vItem.index)}
                      title="Click để gắn/bỏ Bookmark tại dòng này"
                      className={`w-11 shrink-0 text-right pr-2 select-none text-[11px] border-r border-[var(--border-subtle)]/50 cursor-pointer flex items-center justify-end gap-1 ${
                        bookmarkedRows.has(vItem.index)
                          ? 'text-sky-400 font-semibold bg-sky-500/10'
                          : 'text-[var(--text-muted)] hover:text-sky-400'
                      }`}
                    >
                      {bookmarkedRows.has(vItem.index) && (
                        <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                      )}
                      <span>{line.left_line ?? ''}</span>
                    </button>
                    <span className="w-11 shrink-0 text-right pr-2 select-none text-[var(--text-muted)] text-[11px] border-r border-[var(--border-subtle)]/50">
                      {line.right_line ?? ''}
                    </span>
                    <span
                      className={`w-5 shrink-0 text-center select-none ${
                        line.kind === 'added'
                          ? 'text-emerald-400'
                          : line.kind === 'removed'
                            ? 'text-rose-400'
                            : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}
                    </span>
                    <pre className="flex-1 min-w-0 whitespace-pre overflow-hidden text-ellipsis pr-2">
                      {syntaxHighlight && langInfo && line.text ? (
                        <span
                          dangerouslySetInnerHTML={{
                            __html:
                              highlightSingleLine(line.text, langInfo.language) ??
                              line.text
                                .replace(/&/g, '&amp;')
                                .replace(/</g, '&lt;')
                                .replace(/>/g, '&gt;'),
                          }}
                        />
                      ) : (
                        line.text
                      )}
                    </pre>
                  </div>
                );
              })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
