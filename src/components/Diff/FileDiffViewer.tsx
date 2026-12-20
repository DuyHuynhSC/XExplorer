import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Code2,
  Columns2,
  ExternalLink,
  FileCode2,
  FoldVertical,
  Loader2,
  RefreshCw,
  RotateCcw,
  Rows2,
  Save,
  Search,
  Sparkles,
  Undo2,
  UnfoldVertical,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { DiffLine, FileDiffResult, FolderDiffEntry } from '../../types/explorer';
import { highlightSingleLine, resolveHighlightLanguage } from '../../utils/codeHighlight';
import { joinWinPath } from '../../utils/format';
import { computeOverviewMarkers } from '../../utils/diffOverview';
import {
  applyHunkMerge,
  buildSideBySideRows,
  collapseEqualRows,
  computeDiffStatsFromLines,
  computeInlineWordDiff,
  extractSideTextFromLines,
  formatWhitespaceText,
  formatWhitespaceTokens,
  type InlineToken,
} from '../../utils/diffView';
import {
  findSideBySideMatches,
  findUnifiedMatches,
  splitTextByMatches,
  type DiffSearchSideScope,
} from '../../utils/diffSearch';
import { isCustomPairTabKey } from '../../utils/diffPairing';
import { formatBytes, formatDateTime } from '../../utils/format';
import { DiffOverviewBar } from './DiffOverviewBar';

interface FileDiffViewerProps {
  entry: FolderDiffEntry | null;
  leftDir: string;
  rightDir: string;
  ignoreWhitespace: boolean;
  onAskAi: (leftPath: string, rightPath: string) => void;
  onBackToTree?: () => void;
  onFileSaved?: (relPath: string) => void;
  onDirtyChange?: (relPath: string, dirty: boolean) => void;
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
  leftDir,
  rightDir,
  ignoreWhitespace,
  onAskAi,
  onBackToTree,
  onFileSaved,
  onDirtyChange,
}) => {
  const pushToast = useExplorerStore((s) => s.pushToast);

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

  const [workingLines, setWorkingLines] = useState<DiffLine[] | null>(null);
  const [dirtyLeft, setDirtyLeft] = useState(false);
  const [dirtyRight, setDirtyRight] = useState(false);
  const [undoStack, setUndoStack] = useState<
    Array<{ lines: DiffLine[]; dirtyLeft: boolean; dirtyRight: boolean }>
  >([]);
  const [saving, setSaving] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);
  const [showLineDetail, setShowLineDetail] = useState(true);
  const [showDetailWhitespace, setShowDetailWhitespace] = useState(true);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findSideScope, setFindSideScope] = useState<DiffSearchSideScope>('both');
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);

  const isCustomPair = entry ? isCustomPairTabKey(entry.rel_path) : false;
  const isFuzzyPair = Boolean(!isCustomPair && entry?.right_name && entry.right_name !== entry.name);
  const displayLabel = entry
    ? isCustomPair
      ? entry.name
      : isFuzzyPair
        ? `${entry.name} ↔ ${entry.right_name}`
        : entry.rel_path
    : '';

  const langInfo = useMemo(
    () => (entry ? resolveHighlightLanguage(entry.extension) : null),
    [entry?.extension],
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const rafScrollRef = useRef<number | null>(null);

  useEffect(() => {
    setMaxBytesOverride(undefined);
    setExpandedGroups(new Set());
    setActiveHunk(0);
    setEncoding('auto');
    setBookmarkedRows(new Set());
    setWorkingLines(null);
    setDirtyLeft(false);
    setDirtyRight(false);
    setUndoStack([]);
    setSelectedRowIndex(null);
    setFindOpen(false);
    setFindQuery('');
    setActiveMatchIndex(0);
  }, [entry?.rel_path]);

  useEffect(() => {
    if (!entry) return;
    onDirtyChange?.(entry.rel_path, dirtyLeft || dirtyRight);
  }, [entry?.rel_path, dirtyLeft, dirtyRight, onDirtyChange]);

  useEffect(() => {
    setBookmarkedRows(new Set());
    setSelectedRowIndex(null);
  }, [viewMode]);

  useEffect(() => {
    if (!entry || !isTauri()) {
      setDiffResult(null);
      setWorkingLines(null);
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
          setWorkingLines(res.lines);
          setDirtyLeft(false);
          setDirtyRight(false);
          setUndoStack([]);
          setActiveHunk(0);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(String(err));
          setDiffResult(null);
          setWorkingLines(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    entry?.rel_path,
    entry?.left_path,
    entry?.right_path,
    ignoreWhitespace,
    maxBytesOverride,
    encoding,
    reloadTick,
  ]);

  const activeLines = useMemo(
    () => workingLines ?? diffResult?.lines ?? [],
    [workingLines, diffResult],
  );

  const activeStats = useMemo(
    () => computeDiffStatsFromLines(activeLines),
    [activeLines],
  );

  const sideRows = useMemo(() => {
    if (activeLines.length === 0) return [];
    return buildSideBySideRows(activeLines);
  }, [activeLines]);

  const firstRowOfHunk = useMemo(() => {
    const seen = new Set<number>();
    const map = new Map<number, number>();
    sideRows.forEach((r, idx) => {
      if (r.kind === 'change' && r.hunkIndex !== null && !seen.has(r.hunkIndex)) {
        seen.add(r.hunkIndex);
        map.set(r.hunkIndex, idx);
      }
    });
    return map;
  }, [sideRows]);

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
    if (activeLines.length === 0) return [];
    if (!collapseUnchanged) {
      return activeLines.map((row, idx) => ({
        type: 'row' as const,
        row,
        originalIndex: idx,
      }));
    }
    return collapseEqualRows(activeLines, (l) => l.kind === 'equal', 3, expandedGroups);
  }, [activeLines, collapseUnchanged, expandedGroups]);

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

  const searchMatches = useMemo(() => {
    if (!findOpen || !findQuery || diffResult?.status !== 'ok') return [];
    if (viewMode === 'side-by-side') {
      return findSideBySideMatches(
        displaySideRows,
        findQuery,
        findCaseSensitive,
        findSideScope,
      );
    }
    return findUnifiedMatches(displayUnifiedRows, findQuery, findCaseSensitive);
  }, [
    findOpen,
    findQuery,
    findCaseSensitive,
    findSideScope,
    diffResult?.status,
    viewMode,
    displaySideRows,
    displayUnifiedRows,
  ]);

  const matchesByRowSide = useMemo(() => {
    const map = new Map<
      string,
      Array<{ start: number; end: number; matchIndex: number }>
    >();
    searchMatches.forEach((m, idx) => {
      const key = `${m.rowIndex}:${m.side}`;
      const list = map.get(key) ?? [];
      list.push({ start: m.start, end: m.end, matchIndex: idx });
      map.set(key, list);
    });
    return map;
  }, [searchMatches]);

  const jumpToMatch = (nextIdx: number) => {
    if (searchMatches.length === 0) return;
    const wrapped =
      ((nextIdx % searchMatches.length) + searchMatches.length) %
      searchMatches.length;
    setActiveMatchIndex(wrapped);
    const target = searchMatches[wrapped];
    virtualizer.scrollToIndex(target.rowIndex, { align: 'center' });
    setSelectedRowIndex(target.rowIndex);
  };

  useEffect(() => {
    if (searchMatches.length === 0) {
      setActiveMatchIndex(0);
      return;
    }
    setActiveMatchIndex(0);
    const first = searchMatches[0];
    virtualizer.scrollToIndex(first.rowIndex, { align: 'center' });
    setSelectedRowIndex(first.rowIndex);
  }, [findQuery, findCaseSensitive, findSideScope, viewMode, searchMatches.length]);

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
    const targetRow = hunkDisplayIndices[bounded];
    setSelectedRowIndex(targetRow);
    virtualizer.scrollToIndex(targetRow, { align: 'center' });
  };

  const isDirty = dirtyLeft || dirtyRight;
  const effectiveStatus =
    diffResult?.status === 'ok' &&
    activeStats.added === 0 &&
    activeStats.removed === 0
      ? 'identical'
      : diffResult?.status;

  const selectedLineDetail = useMemo(() => {
    if (selectedRowIndex === null || effectiveStatus !== 'ok') return null;

    if (viewMode === 'side-by-side') {
      const item = displaySideRows[selectedRowIndex];
      if (!item || item.type === 'collapsed') return null;
      const r = item.row;
      return {
        leftLine: r.leftLine,
        rightLine: r.rightLine,
        leftText: r.leftText,
        rightText: r.rightText,
        leftType: r.leftType,
        rightType: r.rightType,
      };
    }

    const item = displayUnifiedRows[selectedRowIndex];
    if (!item || item.type === 'collapsed') return null;
    const line = item.row;
    if (line.kind === 'equal') {
      return {
        leftLine: line.left_line,
        rightLine: line.right_line,
        leftText: line.text,
        rightText: line.text,
        leftType: 'equal' as const,
        rightType: 'equal' as const,
      };
    }
    if (line.kind === 'removed') {
      const nextItem = displayUnifiedRows[selectedRowIndex + 1];
      const pairedRight =
        nextItem && nextItem.type === 'row' && nextItem.row.kind === 'added'
          ? nextItem.row
          : null;
      return {
        leftLine: line.left_line,
        rightLine: pairedRight ? pairedRight.right_line : null,
        leftText: line.text,
        rightText: pairedRight ? pairedRight.text : null,
        leftType: 'removed' as const,
        rightType: pairedRight ? ('added' as const) : ('empty' as const),
      };
    }
    const prevItem = displayUnifiedRows[selectedRowIndex - 1];
    const pairedLeft =
      prevItem && prevItem.type === 'row' && prevItem.row.kind === 'removed'
        ? prevItem.row
        : null;
    return {
      leftLine: pairedLeft ? pairedLeft.left_line : null,
      rightLine: line.right_line,
      leftText: pairedLeft ? pairedLeft.text : null,
      rightText: line.text,
      leftType: pairedLeft ? ('removed' as const) : ('empty' as const),
      rightType: 'added' as const,
    };
  }, [selectedRowIndex, effectiveStatus, viewMode, displaySideRows, displayUnifiedRows]);

  const selectedDetailInline = useMemo(() => {
    if (
      !selectedLineDetail ||
      selectedLineDetail.leftText === null ||
      selectedLineDetail.rightText === null
    ) {
      return null;
    }
    if (
      selectedLineDetail.leftType === 'removed' ||
      selectedLineDetail.rightType === 'added'
    ) {
      return computeInlineWordDiff(
        selectedLineDetail.leftText,
        selectedLineDetail.rightText,
      );
    }
    return null;
  }, [selectedLineDetail]);

  const handleMergeHunk = (
    hunkIndex: number,
    direction: 'left_to_right' | 'right_to_left',
  ) => {
    setUndoStack((prev) => [
      ...prev.slice(-29),
      { lines: activeLines, dirtyLeft, dirtyRight },
    ]);
    const nextLines = applyHunkMerge(activeLines, hunkIndex, direction);
    setWorkingLines(nextLines);
    if (direction === 'left_to_right') {
      setDirtyRight(true);
    } else {
      setDirtyLeft(true);
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setWorkingLines(prev.lines);
    setDirtyLeft(prev.dirtyLeft);
    setDirtyRight(prev.dirtyRight);
  };

  const handleDiscardChanges = () => {
    if (!diffResult) return;
    setWorkingLines(diffResult.lines);
    setDirtyLeft(false);
    setDirtyRight(false);
    setUndoStack([]);
  };

  const handleSave = async () => {
    if (!entry || !isDirty || saving || !isTauri()) return;
    setSaving(true);
    try {
      const savedSides: string[] = [];
      if (dirtyLeft) {
        const targetPath = entry.left_path ?? joinWinPath(leftDir, entry.rel_path);
        const content = extractSideTextFromLines(activeLines, 'left');
        await tauriApi.saveDiffFileContent(
          targetPath,
          content,
          diffResult?.left_encoding ?? (encoding !== 'auto' ? encoding : null),
        );
        savedSides.push('Trái');
      }
      if (dirtyRight) {
        const targetPath = entry.right_path ?? joinWinPath(rightDir, entry.rel_path);
        const content = extractSideTextFromLines(activeLines, 'right');
        await tauriApi.saveDiffFileContent(
          targetPath,
          content,
          diffResult?.right_encoding ?? (encoding !== 'auto' ? encoding : null),
        );
        savedSides.push('Phải');
      }
      pushToast(
        'success',
        `Đã lưu & ghi đè bên ${savedSides.join(' & ')} (${displayLabel})`,
      );
      setDirtyLeft(false);
      setDirtyRight(false);
      setUndoStack([]);
      setReloadTick((t) => t + 1);
      onFileSaved?.(entry.rel_path);
    } catch (err) {
      pushToast('error', `Lỗi lưu tệp: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleOverwriteWholeFile = async (
    direction: 'left_to_right' | 'right_to_left',
  ) => {
    if (!entry || saving || !isTauri()) return;
    const src =
      direction === 'left_to_right'
        ? entry.left_path
        : entry.right_path;
    const dst =
      direction === 'left_to_right'
        ? entry.right_path ?? joinWinPath(rightDir, entry.rel_path)
        : entry.left_path ?? joinWinPath(leftDir, entry.rel_path);
    if (!src) return;

    const dirLabel = direction === 'left_to_right' ? 'Trái → Phải' : 'Phải → Trái';
    const ok = await useExplorerStore.getState().confirmAction({
      title: 'Ghi đè toàn bộ tệp',
      message: `Bạn chắc chắn muốn ghi đè toàn bộ tệp "${displayLabel}" theo chiều ${dirLabel}?`,
      confirmLabel: 'Ghi đè',
      variant: 'warning',
    });
    if (!ok) return;

    setSaving(true);
    try {
      const res = await tauriApi.syncDiffFiles([
        { rel_path: entry.rel_path, src_path: src, dst_path: dst },
      ]);
      if (res.succeeded.length > 0) {
        pushToast('success', `Đã ghi đè toàn bộ tệp (${dirLabel})`);
        setDirtyLeft(false);
        setDirtyRight(false);
        setUndoStack([]);
        setReloadTick((t) => t + 1);
        onFileSaved?.(entry.rel_path);
      } else if (res.failed.length > 0) {
        pushToast('error', res.failed[0][1]);
      }
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleReload = async () => {
    if (!entry) return;
    if (isDirty) {
      const ok = await useExplorerStore.getState().confirmAction({
        title: 'Hủy thay đổi chưa lưu',
        message: 'Tệp đang có thay đổi chưa lưu. Reload sẽ hủy các thay đổi nháp hiện tại. Tiếp tục?',
        confirmLabel: 'Reload',
        variant: 'warning',
      });
      if (!ok) return;
    }
    setReloadTick((t) => t + 1);
    onFileSaved?.(entry.rel_path);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && findOpen) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setFindOpen(false);
        return;
      }
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        e.stopPropagation();
        setFindOpen(true);
        setTimeout(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        }, 0);
        return;
      }
      if (e.key === 'F3' && findOpen && searchMatches.length > 0) {
        e.preventDefault();
        jumpToMatch(activeMatchIndex + (e.shiftKey ? -1 : 1));
        return;
      }
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 's') {
        if (isDirty) {
          e.preventDefault();
          handleSave();
        }
        return;
      }
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'z') {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }
      if (e.key === 'F5' && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        handleReload();
        return;
      }
      if (diffResult?.status !== 'ok') return;
      if (e.key === 'F7' || (e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        jumpToMatch(0);
        jumpToHunk(activeHunk + (e.shiftKey ? -1 : 1));
      } else if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        jumpToHunk(activeHunk - 1);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [
    findOpen,
    searchMatches,
    activeMatchIndex,
    diffResult?.status,
    activeHunk,
    hunkDisplayIndices,
    isDirty,
    undoStack.length,
    saving,
    activeLines,
    dirtyLeft,
    dirtyRight,
    entry?.rel_path,
  ]);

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
          <span
            className="font-mono-cjk font-medium truncate text-[var(--text-primary)]"
            title={
              isCustomPair
                ? `${entry.left_path || ''}\n↔\n${entry.right_path || ''}`
                : entry.rel_path
            }
          >
            {displayLabel}
          </span>
          {isCustomPair && (
            <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/40 text-[10px] text-violet-300 font-medium shrink-0">
              Ghép cặp
            </span>
          )}
          {isFuzzyPair && entry.fuzzy_score != null && (
            <span
              title={`${entry.rel_path} ↔ ${entry.right_rel_path ?? entry.rel_path}`}
              className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/40 text-[10px] text-violet-300 font-medium shrink-0"
            >
              ≈ {entry.fuzzy_score}%
            </span>
          )}
          {dirtyLeft && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-[10px] text-amber-400 font-medium shrink-0">
              ● Trái chưa lưu
            </span>
          )}
          {dirtyRight && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-[10px] text-amber-400 font-medium shrink-0">
              ● Phải chưa lưu
            </span>
          )}
          {diffResult && diffResult.status === 'ok' && (
            <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px]">
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                +{activeStats.added}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400">
                -{activeStats.removed}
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

        <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
          {undoStack.length > 0 && (
            <button
              type="button"
              disabled={saving}
              onClick={handleUndo}
              title="Hoàn tác bước merge gần nhất (Ctrl+Z)"
              className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-[11px] cursor-pointer disabled:opacity-40"
            >
              <Undo2 className="w-3 h-3" />
              <span>Hoàn tác</span>
            </button>
          )}
          {isDirty && (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={handleDiscardChanges}
                title="Hủy các thay đổi chưa lưu"
                className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] text-[11px] cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Hủy</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                title="Lưu & ghi đè tệp ra đĩa rồi tự reload (Ctrl+S)"
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--accent-cta)] text-slate-950 font-semibold text-[11px] hover:opacity-90 cursor-pointer disabled:opacity-40"
              >
                {saving ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Save className="w-3 h-3" />
                )}
                <span>Lưu (Ctrl+S)</span>
              </button>
            </>
          )}

          {entry.left_path && (
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => handleOverwriteWholeFile('left_to_right')}
              title="Ghi đè toàn bộ tệp từ Trái sang Phải và reload"
              className="flex items-center gap-1 px-2 py-1 rounded border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 text-[11px] font-medium cursor-pointer disabled:opacity-40"
            >
              <span>Trái</span>
              <ArrowRight className="w-3 h-3" />
              <span>Phải</span>
            </button>
          )}
          {entry.right_path && (
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => handleOverwriteWholeFile('right_to_left')}
              title="Ghi đè toàn bộ tệp từ Phải sang Trái và reload"
              className="flex items-center gap-1 px-2 py-1 rounded border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 text-[11px] font-medium cursor-pointer disabled:opacity-40"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Phải → Trái</span>
            </button>
          )}

          <button
            type="button"
            disabled={loading || saving}
            onClick={handleReload}
            title="Tải lại & so sánh lại tệp này (F5)"
            className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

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

          <button
            type="button"
            onClick={() => {
              setFindOpen((v) => {
                const next = !v;
                if (next) {
                  setTimeout(() => {
                    findInputRef.current?.focus();
                    findInputRef.current?.select();
                  }, 0);
                }
                return next;
              });
            }}
            title="Tìm nội dung trong tệp (Ctrl+F)"
            className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer ${
              findOpen
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>Tìm</span>
          </button>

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

      {/* Find Bar (Ctrl+F) */}
      {findOpen && (
        <div
          className="shrink-0 px-3 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-1.5 flex-1 min-w-[220px] max-w-md">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                ref={findInputRef}
                type="text"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpToMatch(activeMatchIndex + (e.shiftKey ? -1 : 1));
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setFindOpen(false);
                  }
                }}
                placeholder="Tìm nội dung trong file (Enter: tiếp, Shift+Enter: trước)..."
                className="w-full pl-7 pr-6 py-1 text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              {findQuery && (
                <button
                  type="button"
                  onClick={() => setFindQuery('')}
                  title="Xóa từ khóa"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <span className="text-[11px] font-mono tabular-nums text-[var(--text-secondary)] min-w-[48px] text-center">
              {searchMatches.length > 0
                ? `${activeMatchIndex + 1}/${searchMatches.length}`
                : '0/0'}
            </span>

            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() => jumpToMatch(activeMatchIndex - 1)}
              title="Kết quả trước (Shift+Enter / Shift+F3)"
              className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer disabled:opacity-40"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() => jumpToMatch(activeMatchIndex + 1)}
              title="Kết quả tiếp theo (Enter / F3)"
              className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer disabled:opacity-40"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setFindCaseSensitive((v) => !v)}
              title="Phân biệt chữ HOA / thường"
              className={`px-1.5 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${
                findCaseSensitive
                  ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-semibold'
                  : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              Aa
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {viewMode === 'side-by-side' && (
              <div className="flex items-center bg-[var(--bg-muted)] border border-[var(--border-subtle)] rounded p-0.5 text-[11px]">
                {(
                  [
                    { id: 'both', label: 'Cả hai' },
                    { id: 'left', label: 'Trái' },
                    { id: 'right', label: 'Phải' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFindSideScope(opt.id)}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      findSideScope === opt.id
                        ? 'bg-[var(--accent)] text-slate-950 font-medium'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => setFindOpen(false)}
              title="Đóng tìm kiếm (Esc)"
              aria-label="Đóng tìm kiếm nội dung"
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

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

        {!loading && !error && effectiveStatus === 'identical' && (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
            <div>
              {isDirty
                ? 'Tất cả khối khác biệt đã được merge khớp nhau — bấm Lưu (Ctrl+S) để ghi đè xuống đĩa.'
                : diffResult?.message || 'Nội dung 2 tệp giống hệt nhau.'}
            </div>
            {isDirty && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[var(--accent-cta)] text-slate-950 font-semibold text-xs hover:opacity-90 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Lưu & Cập nhật ngay (Ctrl+S)</span>
              </button>
            )}
          </div>
        )}

        {!loading && !error && effectiveStatus === 'ok' && (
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

                  const isFirstOfHunk =
                    r.kind === 'change' &&
                    r.hunkIndex !== null &&
                    firstRowOfHunk.get(r.hunkIndex) === item.originalIndex;

                  const isSelectedRow = selectedRowIndex === vItem.index;

                  return (
                    <div
                      key={vItem.key}
                      onClick={() => setSelectedRowIndex(vItem.index)}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: `${vItem.size}px`,
                        transform: `translateY(${vItem.start}px)`,
                      }}
                      className={`flex border-b border-[var(--border-subtle)]/30 cursor-pointer ${
                        isSelectedRow
                          ? 'ring-1 ring-inset ring-[var(--accent)]/80 bg-[var(--accent-soft)]/35'
                          : 'hover:bg-[var(--bg-hover)]/40'
                      }`}
                    >
                      {/* Left */}
                      <div
                        className={`flex-1 flex min-w-0 ${
                          r.leftType === 'removed'
                            ? 'bg-rose-500/12'
                            : r.leftType === 'empty'
                              ? 'bg-[var(--bg-muted)]/35'
                              : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleRowBookmark(vItem.index);
                          }}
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
                          {(() => {
                            const leftMatches = findOpen && findQuery
                              ? matchesByRowSide.get(`${vItem.index}:left`)
                              : undefined;
                            if (leftMatches && leftMatches.length > 0 && r.leftText !== null) {
                              return splitTextByMatches(
                                r.leftText,
                                leftMatches,
                                activeMatchIndex,
                              ).map((seg, i) =>
                                seg.matched ? (
                                  <span
                                    key={i}
                                    className={
                                      seg.active
                                        ? 'bg-orange-400 text-slate-950 font-semibold rounded-[2px]'
                                        : 'bg-amber-400/35 text-amber-100 rounded-[2px]'
                                    }
                                  >
                                    {seg.text}
                                  </span>
                                ) : (
                                  <span key={i}>{seg.text}</span>
                                ),
                              );
                            }
                            if (inline) {
                              return renderInlineTokens(inline.left, 'bg-rose-500/35');
                            }
                            if (syntaxHighlight && langInfo && r.leftText) {
                              return (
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
                              );
                            }
                            return r.leftText ?? '';
                          })()}
                        </pre>
                      </div>

                      {/* Center Hunk Merge Gutter */}
                      <div
                        className="w-10 shrink-0 flex items-center justify-center gap-0.5 border-x border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 select-none"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isFirstOfHunk && r.hunkIndex !== null && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleMergeHunk(r.hunkIndex!, 'left_to_right')}
                              title="Chép khối này từ Trái → Phải"
                              className="p-0.5 rounded hover:bg-sky-500/20 text-sky-400 cursor-pointer"
                            >
                              <ArrowRight className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMergeHunk(r.hunkIndex!, 'right_to_left')}
                              title="Chép khối này từ Phải → Trái"
                              className="p-0.5 rounded hover:bg-emerald-500/20 text-emerald-400 cursor-pointer"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                          </>
                        )}
                      </div>

                      {/* Right */}
                      <div
                        className={`flex-1 flex min-w-0 ${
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
                          {(() => {
                            const rightMatches = findOpen && findQuery
                              ? matchesByRowSide.get(`${vItem.index}:right`)
                              : undefined;
                            if (rightMatches && rightMatches.length > 0 && r.rightText !== null) {
                              return splitTextByMatches(
                                r.rightText,
                                rightMatches,
                                activeMatchIndex,
                              ).map((seg, i) =>
                                seg.matched ? (
                                  <span
                                    key={i}
                                    className={
                                      seg.active
                                        ? 'bg-orange-400 text-slate-950 font-semibold rounded-[2px]'
                                        : 'bg-amber-400/35 text-amber-100 rounded-[2px]'
                                    }
                                  >
                                    {seg.text}
                                  </span>
                                ) : (
                                  <span key={i}>{seg.text}</span>
                                ),
                              );
                            }
                            if (inline) {
                              return renderInlineTokens(inline.right, 'bg-emerald-500/35');
                            }
                            if (syntaxHighlight && langInfo && r.rightText) {
                              return (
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
                              );
                            }
                            return r.rightText ?? '';
                          })()}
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
                const isSelectedRow = selectedRowIndex === vItem.index;
                return (
                  <div
                    key={vItem.key}
                    onClick={() => setSelectedRowIndex(vItem.index)}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: `${vItem.size}px`,
                      transform: `translateY(${vItem.start}px)`,
                    }}
                    className={`flex min-w-0 border-b border-[var(--border-subtle)]/30 cursor-pointer ${
                      isSelectedRow
                        ? 'ring-1 ring-inset ring-[var(--accent)]/80 bg-[var(--accent-soft)]/35'
                        : line.kind === 'added'
                          ? 'bg-emerald-500/12'
                          : line.kind === 'removed'
                            ? 'bg-rose-500/12'
                            : 'hover:bg-[var(--bg-hover)]/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleRowBookmark(vItem.index);
                      }}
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
                      {(() => {
                        const unifiedMatches = findOpen && findQuery
                          ? matchesByRowSide.get(`${vItem.index}:unified`)
                          : undefined;
                        if (unifiedMatches && unifiedMatches.length > 0) {
                          return splitTextByMatches(
                            line.text,
                            unifiedMatches,
                            activeMatchIndex,
                          ).map((seg, i) =>
                            seg.matched ? (
                              <span
                                key={i}
                                className={
                                  seg.active
                                    ? 'bg-orange-400 text-slate-950 font-semibold rounded-[2px]'
                                    : 'bg-amber-400/35 text-amber-100 rounded-[2px]'
                                }
                              >
                                {seg.text}
                              </span>
                            ) : (
                              <span key={i}>{seg.text}</span>
                            ),
                          );
                        }
                        if (syntaxHighlight && langInfo && line.text) {
                          return (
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
                          );
                        }
                        return line.text;
                      })()}
                    </pre>
                  </div>
                );
              })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Beyond Compare Style Bottom Line Details (Top = Left, Bottom = Right) */}
      {!loading && !error && effectiveStatus === 'ok' && (
        <div
          className="shrink-0 border-t flex flex-col"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div
            className="px-3 py-1 flex items-center justify-between gap-2 text-[11px] border-b"
            style={{
              backgroundColor: 'var(--bg-muted)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-[var(--text-primary)] shrink-0">
                Chi tiết dòng
              </span>
              {selectedLineDetail ? (
                <>
                  <span className="text-sky-400 font-mono tabular-nums shrink-0">
                    Trái: {selectedLineDetail.leftLine ?? '—'}
                  </span>
                  <span className="text-[var(--text-muted)]">|</span>
                  <span className="text-emerald-400 font-mono tabular-nums shrink-0">
                    Phải: {selectedLineDetail.rightLine ?? '—'}
                  </span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[10px] font-medium shrink-0 ${
                      selectedLineDetail.leftType === 'equal' &&
                      selectedLineDetail.rightType === 'equal'
                        ? 'bg-[var(--bg-app)] text-[var(--text-muted)]'
                        : selectedLineDetail.leftType === 'empty'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : selectedLineDetail.rightType === 'empty'
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    {selectedLineDetail.leftType === 'equal' &&
                    selectedLineDetail.rightType === 'equal'
                      ? 'Giống nhau'
                      : selectedLineDetail.leftType === 'empty'
                        ? 'Chỉ bên Phải'
                        : selectedLineDetail.rightType === 'empty'
                          ? 'Chỉ bên Trái'
                          : 'Khác nhau'}
                  </span>
                </>
              ) : (
                <span className="text-[var(--text-muted)] truncate">
                  Click vào một dòng bất kỳ để đối chiếu chi tiết Trái / Phải theo chiều trên-dưới
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowDetailWhitespace((v) => !v)}
                title="Hiện/ẩn ký tự khoảng trắng (· cho space, → cho tab)"
                className={`px-1.5 py-0.5 rounded border text-[11px] font-mono cursor-pointer transition-colors ${
                  showDetailWhitespace
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-semibold'
                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                ·
              </button>
              <button
                type="button"
                onClick={() => setShowLineDetail((v) => !v)}
                title={showLineDetail ? 'Thu gọn khung chi tiết dòng' : 'Mở rộng khung chi tiết dòng'}
                className="p-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              >
                {showLineDetail ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {showLineDetail && (
            <div className="overflow-x-auto font-mono-cjk text-[12px] leading-[22px] bg-[var(--bg-app)]">
              <div className="min-w-max">
                {/* Top Row: Left */}
                <div
                  className={`flex items-stretch border-b border-[var(--border-subtle)]/40 ${
                    selectedLineDetail?.leftType === 'removed'
                      ? 'bg-rose-500/12'
                      : selectedLineDetail?.leftType === 'empty'
                        ? 'bg-[var(--bg-muted)]/30'
                        : ''
                  }`}
                >
                  <span className="sticky left-0 z-10 w-16 shrink-0 px-2 py-0.5 text-right select-none text-[11px] border-r border-[var(--border-subtle)]/60 text-sky-400 bg-[var(--bg-surface)]">
                    L {selectedLineDetail?.leftLine ?? '—'}
                  </span>
                  <pre className="whitespace-pre px-2.5 py-0.5">
                    {!selectedLineDetail ? (
                      <span className="text-[var(--text-muted)] text-[11px]">
                        (chưa chọn dòng)
                      </span>
                    ) : selectedLineDetail.leftText === null ? (
                      <span className="text-[var(--text-muted)] text-[11px]">(trống)</span>
                    ) : selectedDetailInline ? (
                      renderInlineTokens(
                        formatWhitespaceTokens(
                          selectedDetailInline.left,
                          showDetailWhitespace,
                        ),
                        'bg-rose-500/40 text-rose-100 font-semibold',
                      )
                    ) : (
                      formatWhitespaceText(
                        selectedLineDetail.leftText,
                        showDetailWhitespace,
                      )
                    )}
                  </pre>
                </div>

                {/* Bottom Row: Right */}
                <div
                  className={`flex items-stretch ${
                    selectedLineDetail?.rightType === 'added'
                      ? 'bg-emerald-500/12'
                      : selectedLineDetail?.rightType === 'empty'
                        ? 'bg-[var(--bg-muted)]/30'
                        : ''
                  }`}
                >
                  <span className="sticky left-0 z-10 w-16 shrink-0 px-2 py-0.5 text-right select-none text-[11px] border-r border-[var(--border-subtle)]/60 text-emerald-400 bg-[var(--bg-surface)]">
                    R {selectedLineDetail?.rightLine ?? '—'}
                  </span>
                  <pre className="whitespace-pre px-2.5 py-0.5">
                    {!selectedLineDetail ? (
                      <span className="text-[var(--text-muted)] text-[11px]">
                        (chưa chọn dòng)
                      </span>
                    ) : selectedLineDetail.rightText === null ? (
                      <span className="text-[var(--text-muted)] text-[11px]">(trống)</span>
                    ) : selectedDetailInline ? (
                      renderInlineTokens(
                        formatWhitespaceTokens(
                          selectedDetailInline.right,
                          showDetailWhitespace,
                        ),
                        'bg-emerald-500/40 text-emerald-100 font-semibold',
                      )
                    ) : (
                      formatWhitespaceText(
                        selectedLineDetail.rightText,
                        showDetailWhitespace,
                      )
                    )}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
