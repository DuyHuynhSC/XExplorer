import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { FileEntry, PaneNode } from '../../types/explorer';
import { matchesTagFilter } from '../../utils/fileTags';
import {
  applyLocalFilter,
  parseSmartQuery,
  sortEntries,
  toDeepSearchCriteria,
} from '../../utils/filterEngine';
import { formatBytes, isUncServerRoot } from '../../utils/format';
import { genId } from '../../utils/layoutTree';
import { AddressBar } from './AddressBar';
import { FileList } from './FileList';
import { FilterBar } from './FilterBar';
import { TabBar } from './TabBar';

interface PaneContainerProps {
  pane: PaneNode;
}

export const PaneContainer: React.FC<PaneContainerProps> = ({ pane }) => {
  const {
    activePaneId,
    setActivePane,
    updateTabFilter,
    refreshSignals,
    showHiddenFiles,
    addNetworkHost,
    tags,
    fileTags,
  } = useExplorerStore();

  const activeTab = pane.tabs.find((t) => t.id === pane.activeTabId) || pane.tabs[0];
  const isActivePane = activePaneId === pane.id;
  const effectiveIncludeHidden = showHiddenFiles || Boolean(activeTab?.filter.includeHidden);

  const [rawEntries, setRawEntries] = useState<FileEntry[]>([]);
  const [deepEntries, setDeepEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [folderSizes, setFolderSizes] = useState<Record<string, number>>({});
  const [sortFolderSizes, setSortFolderSizes] = useState<Record<string, number>>({});
  const [folderSizeProgress, setFolderSizeProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);

  const activeSearchIdRef = useRef<string | null>(null);
  const folderSizeReqRef = useRef<string | null>(null);
  const prevDirPathRef = useRef<string>('');

  const fetchDirectory = useCallback(async () => {
    if (!activeTab) return;
    if (!isTauri()) {
      setRawEntries([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const items = await tauriApi.listDirectory(
        activeTab.path,
        effectiveIncludeHidden,
        activeTab.filter.includeSystem,
      );
      setRawEntries(items);
      if (isUncServerRoot(activeTab.path)) {
        addNetworkHost(activeTab.path);
      }
    } catch (err) {
      setError(String(err));
      setRawEntries([]);
    } finally {
      setLoading(false);
    }
  }, [activeTab?.path, effectiveIncludeHidden, activeTab?.filter.includeSystem]);

  // Load directory when path / hidden / refresh signal changes
  const globalRefresh = refreshSignals['__all__'] || 0;
  const dirRefresh = activeTab ? refreshSignals[activeTab.path] || 0 : 0;

  useEffect(() => {
    if (!activeTab?.filter.deepSearch) {
      fetchDirectory();
    }
  }, [fetchDirectory, activeTab?.filter.deepSearch, globalRefresh, dirRefresh]);

  // Deep Search streaming
  useEffect(() => {
    if (!activeTab || !activeTab.filter.deepSearch || !isTauri()) {
      if (activeSearchIdRef.current && isTauri()) {
        tauriApi.cancelDeepSearch(activeSearchIdRef.current).catch(() => {});
        activeSearchIdRef.current = null;
      }
      setSearching(false);
      return;
    }

    const searchId = genId('search');
    activeSearchIdRef.current = searchId;
    setDeepEntries([]);
    setScannedCount(0);
    setSearching(true);
    setError(null);

    let unlisten: (() => void) | null = null;
    const setup = async () => {
      unlisten = await tauriApi.onSearchResults((payload) => {
        if (payload.search_id !== searchId) return;
        if (payload.entries.length > 0) {
          setDeepEntries((prev) => [...prev, ...payload.entries]);
        }
        setScannedCount(payload.scanned_count);
        if (payload.error) setError(payload.error);
        if (payload.done) setSearching(false);
      });
      await tauriApi
        .startDeepSearch(
          searchId,
          activeTab.path,
          toDeepSearchCriteria({ ...activeTab.filter, includeHidden: effectiveIncludeHidden }),
        )
        .catch((err) => {
          setError(String(err));
          setSearching(false);
        });
    };
    setup();

    return () => {
      if (unlisten) unlisten();
      tauriApi.cancelDeepSearch(searchId).catch(() => {});
    };
  }, [activeTab?.path, activeTab?.filter, effectiveIncludeHidden]);

  const stopDeepSearch = () => {
    if (activeSearchIdRef.current && isTauri()) {
      tauriApi.cancelDeepSearch(activeSearchIdRef.current).catch(() => {});
      setSearching(false);
    }
  };

  // Async background folder size calculation for current directory (batched & sort-stable)
  useEffect(() => {
    const currentPath = activeTab?.path ?? '';
    const pathChanged = prevDirPathRef.current !== currentPath;
    if (pathChanged) {
      prevDirPathRef.current = currentPath;
      setFolderSizes({});
      setSortFolderSizes({});
      setFolderSizeProgress(null);
    }

    if (!isTauri() || !activeTab || activeTab.filter.deepSearch || isUncServerRoot(currentPath)) {
      setFolderSizeProgress(null);
      return;
    }

    const folderPaths = rawEntries.filter((e) => e.is_dir).map((e) => e.path);
    if (folderPaths.length === 0) {
      setFolderSizeProgress(null);
      return;
    }

    const reqId = genId('fsize');
    folderSizeReqRef.current = reqId;
    let unlisten: (() => void) | null = null;
    let disposed = false;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingBatch: Record<string, number> = {};
    const receivedPaths = new Set<string>();

    const flushDisplay = () => {
      flushTimer = null;
      if (disposed) return;
      const batch = pendingBatch;
      pendingBatch = {};
      if (Object.keys(batch).length > 0) {
        setFolderSizes((prev) => ({ ...prev, ...batch }));
      }
      setFolderSizeProgress({
        done: receivedPaths.size,
        total: folderPaths.length,
      });
    };

    const run = async () => {
      unlisten = await tauriApi.onFolderSizeUpdate((payload) => {
        if (disposed || payload.request_id !== reqId) return;
        pendingBatch[payload.path] = payload.size;
        receivedPaths.add(payload.path);

        if (receivedPaths.size >= folderPaths.length) {
          if (flushTimer) {
            clearTimeout(flushTimer);
            flushTimer = null;
          }
          const batch = pendingBatch;
          pendingBatch = {};
          setFolderSizes((prev) => {
            const next = { ...prev, ...batch };
            setSortFolderSizes(next);
            return next;
          });
          setFolderSizeProgress(null);
        } else if (!flushTimer) {
          flushTimer = setTimeout(flushDisplay, 180);
        }
      });
      await tauriApi.calculateFolderSizes(reqId, folderPaths).catch(() => {});
      if (!disposed && receivedPaths.size > 0 && receivedPaths.size < folderPaths.length) {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        const batch = pendingBatch;
        pendingBatch = {};
        setFolderSizes((prev) => {
          const next = { ...prev, ...batch };
          setSortFolderSizes(next);
          return next;
        });
        setFolderSizeProgress(null);
      }
    };
    run();

    return () => {
      disposed = true;
      if (flushTimer) clearTimeout(flushTimer);
      if (unlisten) unlisten();
      tauriApi.cancelFolderSizes(reqId).catch(() => {});
    };
  }, [rawEntries, activeTab?.path, activeTab?.filter.deepSearch]);

  const tabFilter = activeTab?.filter;
  const tabSortBy = activeTab?.sortBy ?? 'name';
  const tabSortOrder = activeTab?.sortOrder ?? 'asc';
  const sortSizesForMemo = tabSortBy === 'size' ? sortFolderSizes : null;

  // Đồng bộ ngay kích thước mới nhất khi người dùng đổi sang sort theo size
  useEffect(() => {
    if (tabSortBy === 'size') {
      setSortFolderSizes(folderSizes);
    }
  }, [tabSortBy, tabSortOrder]);

  const displayedEntries = useMemo(() => {
    if (!tabFilter) return [];
    let base: FileEntry[];
    if (tabFilter.deepSearch) {
      const parsedTagQueries =
        tabFilter.mode === 'substring' ? parseSmartQuery(tabFilter.query).tagQueries : [];
      const hasTagCond =
        (tabFilter.tagIds?.length ?? 0) > 0 || parsedTagQueries.length > 0;
      base = hasTagCond
        ? deepEntries.filter((entry) =>
            matchesTagFilter(entry.path, tabFilter.tagIds, fileTags, parsedTagQueries, tags),
          )
        : deepEntries;
    } else {
      base = applyLocalFilter(
        rawEntries,
        {
          ...tabFilter,
          includeHidden: effectiveIncludeHidden,
        },
        Date.now(),
        fileTags,
        tags,
      );
    }
    const enriched = sortSizesForMemo
      ? base.map((entry) =>
          entry.is_dir && sortSizesForMemo[entry.path] !== undefined
            ? { ...entry, size: sortSizesForMemo[entry.path] }
            : entry,
        )
      : base;
    return sortEntries(enriched, tabSortBy, tabSortOrder);
  }, [
    rawEntries,
    deepEntries,
    tabFilter,
    tabSortBy,
    tabSortOrder,
    effectiveIncludeHidden,
    sortSizesForMemo,
    fileTags,
    tags,
  ]);

  const selectedSize = useMemo(() => {
    if (!activeTab || activeTab.selectedPaths.length === 0) return 0;
    const selected = new Set(activeTab.selectedPaths);
    return displayedEntries.reduce(
      (acc, item) => (selected.has(item.path) && !item.is_dir ? acc + item.size : acc),
      0,
    );
  }, [displayedEntries, activeTab?.selectedPaths]);

  if (!activeTab) return null;

  return (
    <section
      onMouseDown={() => {
        if (!isActivePane) setActivePane(pane.id);
      }}
      className={`flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden transition-shadow duration-150 ${
        isActivePane ? 'ring-1 ring-inset ring-[var(--accent)]/60' : ''
      }`}
      style={{ backgroundColor: 'var(--bg-app)' }}
    >
      <TabBar pane={pane} />
      <AddressBar paneId={pane.id} tab={activeTab} onRefresh={fetchDirectory} />
      <FilterBar
        paneId={pane.id}
        criteria={activeTab.filter}
        searching={searching}
        scannedCount={scannedCount}
        onStopSearch={stopDeepSearch}
        onUpdateFilter={(partial) => updateTabFilter(pane.id, activeTab.id, partial)}
      />

      <FileList
        paneId={pane.id}
        tab={activeTab}
        entries={displayedEntries}
        folderSizes={folderSizes}
        loading={loading}
        error={error}
        onRefresh={fetchDirectory}
      />

      {/* Compact Pane Status Bar */}
      <footer
        className="h-6 shrink-0 px-2.5 border-t flex items-center justify-between text-[0.6875rem] font-mono-tabular text-[var(--text-secondary)] select-none"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-3">
          <span>
            {displayedEntries.length}{' '}
            {activeTab.filter.filesOnly ? 'tệp tin' : 'mục'}
          </span>
          {activeTab.filter.filesOnly && (
            <span className="px-1.5 py-0.2 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[0.625rem]">
              Chỉ file
            </span>
          )}
          {!activeTab.filter.deepSearch && displayedEntries.length !== rawEntries.length && (
            <span className="text-[var(--accent)]">
              (đã lọc từ {rawEntries.length})
            </span>
          )}
          {searching && (
            <span className="text-[var(--accent-cta)]">
              Đã quét {scannedCount.toLocaleString()}...
            </span>
          )}
          {folderSizeProgress && folderSizeProgress.done < folderSizeProgress.total && (
            <span className="text-[var(--text-muted)] flex items-center gap-1.5">
              <span>
                Đang tính kích thước ({folderSizeProgress.done}/{folderSizeProgress.total})...
              </span>
              {tabSortBy === 'size' && (
                <button
                  type="button"
                  onClick={() => setSortFolderSizes(folderSizes)}
                  className="text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Sắp xếp ngay
                </button>
              )}
            </span>
          )}
        </div>
        {activeTab.selectedPaths.length > 0 && (
          <div>
            Đã chọn {activeTab.selectedPaths.length} mục
            {selectedSize > 0 ? ` (${formatBytes(selectedSize)})` : ''}
          </div>
        )}
      </footer>
    </section>
  );
};
