import React, { useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  File,
  FileCode2,
  FileText,
  Folder,
  Image,
  Music,
  Terminal,
  Video,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  ColumnWidths,
  ContextMenuResult,
  FileEntry,
  SortField,
  TabState,
} from '../../types/explorer';
import { formatBytes, formatDateTime, getFileCategory } from '../../utils/format';
import { FileContextMenu } from './FileContextMenu';

interface FileListProps {
  paneId: string;
  tab: TabState;
  entries: FileEntry[];
  folderSizes?: Record<string, number>;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

export function renderFileIcon(entry: FileEntry, sizeClass = 'w-4 h-4') {
  if (entry.is_dir) {
    return <Folder className={`${sizeClass} shrink-0 text-sky-400 fill-sky-400/20`} />;
  }
  const cat = getFileCategory(entry.extension, false);
  switch (cat) {
    case 'image':
      return <Image className={`${sizeClass} shrink-0 text-purple-400`} />;
    case 'video':
      return <Video className={`${sizeClass} shrink-0 text-rose-400`} />;
    case 'audio':
      return <Music className={`${sizeClass} shrink-0 text-pink-400`} />;
    case 'document':
      return <FileText className={`${sizeClass} shrink-0 text-amber-400`} />;
    case 'code':
      return <FileCode2 className={`${sizeClass} shrink-0 text-emerald-400`} />;
    case 'archive':
      return <Archive className={`${sizeClass} shrink-0 text-orange-400`} />;
    case 'executable':
      return <Terminal className={`${sizeClass} shrink-0 text-cyan-400`} />;
    default:
      return <File className={`${sizeClass} shrink-0 text-[var(--text-secondary)]`} />;
  }
}

export const FileList: React.FC<FileListProps> = ({
  paneId,
  tab,
  entries,
  folderSizes,
  loading,
  error,
  onRefresh,
}) => {
  const {
    navigateTab,
    openTab,
    splitActiveOrTargetPane,
    setSelectedPaths,
    updateTabState,
    setPreviewVisible,
    renamingTarget,
    setRenamingTarget,
    pushToast,
    fontScale,
    columnWidths,
    setColumnWidth,
    resetColumnWidth,
    showGridLines,
  } = useExplorerStore();

  const gridTemplateColumns = `minmax(160px, 1fr) ${columnWidths.extension}px ${columnWidths.size}px ${columnWidths.modified}px ${columnWidths.attrs}px`;

  const startColumnResize = (col: keyof ColumnWidths, e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = columnWidths[col];

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      setColumnWidth(col, startW - delta);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const parentRef = useRef<HTMLDivElement>(null);
  const lastClickedIndexRef = useRef<number | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);
  const [fallbackMenu, setFallbackMenu] = useState<{
    x: number;
    y: number;
    paths: string[];
  } | null>(null);

  const selectedSet = new Set(tab.selectedPaths);

  useEffect(() => {
    if (renamingTarget && renamingTarget.paneId === paneId) {
      const target = entries.find((e) => e.path === renamingTarget.path);
      if (target) setRenameDraft(target.name);
    }
  }, [renamingTarget, paneId, entries]);

  const rowVirtualizer = useVirtualizer({
    count: tab.viewMode === 'details' ? entries.length : 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => Math.round(28 * fontScale),
    overscan: 12,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [fontScale, rowVirtualizer]);

  const handleSort = (field: SortField) => {
    updateTabState(paneId, tab.id, (t) => {
      if (t.sortBy === field) {
        t.sortOrder = t.sortOrder === 'asc' ? 'desc' : 'asc';
      } else {
        t.sortBy = field;
        t.sortOrder = 'asc';
      }
    });
  };

  const handleItemClick = (entry: FileEntry, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey && lastClickedIndexRef.current !== null) {
      const start = Math.min(lastClickedIndexRef.current, idx);
      const end = Math.max(lastClickedIndexRef.current, idx);
      const range = entries.slice(start, end + 1).map((x) => x.path);
      setSelectedPaths(paneId, tab.id, range);
      return;
    }
    lastClickedIndexRef.current = idx;
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedSet);
      if (next.has(entry.path)) next.delete(entry.path);
      else next.add(entry.path);
      setSelectedPaths(paneId, tab.id, Array.from(next));
      return;
    }
    setSelectedPaths(paneId, tab.id, [entry.path]);
  };

  const handleOpenEntry = (entry: FileEntry) => {
    if (entry.is_dir) {
      navigateTab(paneId, tab.id, entry.path);
    } else if (isTauri()) {
      tauriApi.openPath(entry.path).catch((err) => pushToast('error', String(err)));
    }
  };

  const handleContextMenuResult = (res: ContextMenuResult, fallbackPaths: string[], e: React.MouseEvent) => {
    switch (res.type) {
      case 'OpenFolder':
        navigateTab(paneId, tab.id, res.path);
        break;
      case 'OpenInNewTab':
        openTab(paneId, res.path);
        break;
      case 'OpenInSplitPane':
        splitActiveOrTargetPane(paneId, 'vertical', res.path);
        break;
      case 'Rename':
        setRenamingTarget({ paneId, path: res.path });
        break;
      case 'QuickPreview':
        setSelectedPaths(paneId, tab.id, [res.path]);
        setPreviewVisible(true);
        break;
      case 'HandledByShell':
        setTimeout(onRefresh, 120);
        break;
      case 'FallbackNeeded':
        setFallbackMenu({ x: e.clientX, y: e.clientY, paths: fallbackPaths });
        break;
      case 'None':
      default:
        break;
    }
  };

  const handleItemContextMenu = async (entry: FileEntry, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    let targetPaths = tab.selectedPaths;
    if (!selectedSet.has(entry.path)) {
      targetPaths = [entry.path];
      setSelectedPaths(paneId, tab.id, targetPaths);
    }

    if (!isTauri()) {
      setFallbackMenu({ x: e.clientX, y: e.clientY, paths: targetPaths });
      return;
    }

    try {
      const res = await tauriApi.showShellContextMenu(targetPaths, e.shiftKey);
      handleContextMenuResult(res, targetPaths, e);
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const handleBackgroundContextMenu = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!isTauri()) return;
    try {
      const res = await tauriApi.showBackgroundContextMenu(tab.path, e.shiftKey);
      handleContextMenuResult(res, [tab.path], e);
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const commitRename = async (entry: FileEntry) => {
    setRenamingTarget(null);
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === entry.name || !isTauri()) return;
    try {
      const newPath = await tauriApi.renameItem(entry.path, trimmed);
      setSelectedPaths(paneId, tab.id, [newPath]);
      onRefresh();
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  // Drag & Drop handlers for moving/copying files across panels or into folders
  const handleDragStart = (entry: FileEntry, e: React.DragEvent) => {
    const paths = selectedSet.has(entry.path) ? tab.selectedPaths : [entry.path];
    e.dataTransfer.setData('application/x-xexplorer-paths', JSON.stringify(paths));
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  const handleDropToFolder = async (destDir: string, e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetDir(null);
    const raw = e.dataTransfer.getData('application/x-xexplorer-paths');
    if (!raw || !isTauri()) return;
    try {
      const sources = JSON.parse(raw) as string[];
      if (sources.length === 0) return;
      if (e.ctrlKey) {
        await tauriApi.copyItems(sources, destDir, false);
        pushToast('success', `Đã sao chép ${sources.length} mục`);
      } else {
        await tauriApi.moveItems(sources, destDir, false);
        pushToast('success', `Đã di chuyển ${sources.length} mục`);
      }
      onRefresh();
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (tab.sortBy !== field) return null;
    return tab.sortOrder === 'asc' ? (
      <ArrowUp className="w-3 h-3 inline ml-1 text-[var(--accent)]" />
    ) : (
      <ArrowDown className="w-3 h-3 inline ml-1 text-[var(--accent)]" />
    );
  };

  if (error) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 text-xs text-[var(--destructive)]">
        {error}
      </div>
    );
  }

  return (
    <div
      className={`flex-1 min-h-0 flex flex-col relative ${
        dropTargetDir === tab.path ? 'ring-2 ring-inset ring-[var(--accent)]' : ''
      }`}
      onClick={() => setSelectedPaths(paneId, tab.id, [])}
      onContextMenu={handleBackgroundContextMenu}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-xexplorer-paths')) {
          e.preventDefault();
          setDropTargetDir(tab.path);
        }
      }}
      onDragLeave={() => setDropTargetDir(null)}
      onDrop={(e) => handleDropToFolder(tab.path, e)}
    >
      {/* Details Header */}
      {tab.viewMode === 'details' && (
        <div
          className="h-7 shrink-0 grid items-center px-2 border-b text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-secondary)] select-none"
          style={{
            gridTemplateColumns,
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={() => handleSort('name')}
            className={`h-full flex items-center text-left truncate cursor-pointer hover:text-[var(--text-primary)] pr-1 ${
              showGridLines ? 'border-r border-[var(--border-subtle)]/70' : ''
            }`}
          >
            Tên {renderSortIcon('name')}
          </button>

          <div
            className={`relative flex items-center h-full ${
              showGridLines ? 'border-r border-[var(--border-subtle)]/70' : ''
            }`}
          >
            <div
              onPointerDown={(e) => startColumnResize('extension', e)}
              onDoubleClick={() => resetColumnWidth('extension')}
              title="Kéo để đổi độ rộng, double-click để đặt lại"
              className="absolute left-0 top-1 bottom-1 w-1.5 -ml-1 cursor-col-resize hover:bg-[var(--accent)] rounded transition-colors"
            />
            <button
              type="button"
              onClick={() => handleSort('extension')}
              className="w-full text-left pl-1.5 truncate cursor-pointer hover:text-[var(--text-primary)]"
            >
              Loại {renderSortIcon('extension')}
            </button>
          </div>

          <div
            className={`relative flex items-center h-full ${
              showGridLines ? 'border-r border-[var(--border-subtle)]/70' : ''
            }`}
          >
            <div
              onPointerDown={(e) => startColumnResize('size', e)}
              onDoubleClick={() => resetColumnWidth('size')}
              title="Kéo để đổi độ rộng, double-click để đặt lại"
              className="absolute left-0 top-1 bottom-1 w-1.5 -ml-1 cursor-col-resize hover:bg-[var(--accent)] rounded transition-colors"
            />
            <button
              type="button"
              onClick={() => handleSort('size')}
              className="w-full text-right pr-2 truncate cursor-pointer hover:text-[var(--text-primary)]"
            >
              Kích thước {renderSortIcon('size')}
            </button>
          </div>

          <div
            className={`relative flex items-center h-full ${
              showGridLines ? 'border-r border-[var(--border-subtle)]/70' : ''
            }`}
          >
            <div
              onPointerDown={(e) => startColumnResize('modified', e)}
              onDoubleClick={() => resetColumnWidth('modified')}
              title="Kéo để đổi độ rộng, double-click để đặt lại"
              className="absolute left-0 top-1 bottom-1 w-1.5 -ml-1 cursor-col-resize hover:bg-[var(--accent)] rounded transition-colors"
            />
            <button
              type="button"
              onClick={() => handleSort('modified')}
              className="w-full text-left pl-2 truncate cursor-pointer hover:text-[var(--text-primary)]"
            >
              Ngày sửa {renderSortIcon('modified')}
            </button>
          </div>

          <div className="relative flex items-center justify-center h-full">
            <div
              onPointerDown={(e) => startColumnResize('attrs', e)}
              onDoubleClick={() => resetColumnWidth('attrs')}
              title="Kéo để đổi độ rộng, double-click để đặt lại"
              className="absolute left-0 top-1 bottom-1 w-1.5 -ml-1 cursor-col-resize hover:bg-[var(--accent)] rounded transition-colors"
            />
            <span className="truncate pl-1">Thuộc tính</span>
          </div>
        </div>
      )}

      {/* Virtualized / Grid Body */}
      <div ref={parentRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        {loading && entries.length === 0 ? (
          <div className="p-6 text-center text-xs text-[var(--text-muted)]">
            Đang tải thư mục...
          </div>
        ) : entries.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--text-muted)]">
            Không có tệp tin hoặc thư mục nào khớp điều kiện.
          </div>
        ) : tab.viewMode === 'details' ? (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const entry = entries[vRow.index];
              const isSelected = selectedSet.has(entry.path);
              const isRenaming =
                renamingTarget?.paneId === paneId && renamingTarget.path === entry.path;
              const isDropFolder = entry.is_dir && dropTargetDir === entry.path;

              return (
                <div
                  key={entry.path}
                  draggable={!isRenaming}
                  onDragStart={(e) => handleDragStart(entry, e)}
                  onDragOver={(e) => {
                    if (
                      entry.is_dir &&
                      e.dataTransfer.types.includes('application/x-xexplorer-paths')
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      setDropTargetDir(entry.path);
                    }
                  }}
                  onDrop={(e) => {
                    if (entry.is_dir) handleDropToFolder(entry.path, e);
                  }}
                  onClick={(e) => handleItemClick(entry, vRow.index, e)}
                  onDoubleClick={() => handleOpenEntry(entry)}
                  onContextMenu={(e) => handleItemContextMenu(entry, e)}
                  style={{
                    gridTemplateColumns,
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                  className={`grid items-center px-2 text-xs cursor-pointer transition-colors duration-75 ${
                    showGridLines ? 'border-b border-[var(--border-subtle)]/60' : ''
                  } ${
                    isDropFolder
                      ? 'bg-[var(--accent-cta-soft)] ring-1 ring-[var(--accent-cta)]'
                      : isSelected
                        ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                  } ${entry.is_hidden ? 'opacity-65' : ''}`}
                >
                  <div
                    className={`flex items-center gap-2 min-w-0 pr-2 h-full ${
                      showGridLines ? 'border-r border-[var(--border-subtle)]/60' : ''
                    }`}
                  >
                    {renderFileIcon(entry)}
                    {isRenaming ? (
                      <input
                        autoFocus
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        onBlur={() => commitRename(entry)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename(entry);
                          if (e.key === 'Escape') setRenamingTarget(null);
                        }}
                        className="flex-1 min-w-0 px-1 py-0.5 text-xs rounded bg-[var(--bg-app)] border border-[var(--accent)] text-[var(--text-primary)] focus:outline-none"
                      />
                    ) : (
                      <span className="truncate" title={entry.path}>
                        {entry.name}
                      </span>
                    )}
                  </div>
                  <span
                    className={`truncate pl-1.5 h-full flex items-center text-[0.6875rem] font-mono-tabular text-[var(--text-secondary)] uppercase ${
                      showGridLines ? 'border-r border-[var(--border-subtle)]/60' : ''
                    }`}
                  >
                    {entry.is_dir ? 'DIR' : entry.extension || '—'}
                  </span>
                  <span
                    className={`h-full flex items-center justify-end pr-2 text-[0.6875rem] font-mono-tabular text-[var(--text-secondary)] truncate ${
                      showGridLines ? 'border-r border-[var(--border-subtle)]/60' : ''
                    }`}
                  >
                    {entry.is_dir
                      ? folderSizes?.[entry.path] !== undefined
                        ? formatBytes(folderSizes[entry.path])
                        : '...'
                      : formatBytes(entry.size)}
                  </span>
                  <span
                    className={`pl-2 h-full flex items-center text-[0.6875rem] font-mono-tabular text-[var(--text-secondary)] truncate ${
                      showGridLines ? 'border-r border-[var(--border-subtle)]/60' : ''
                    }`}
                  >
                    {formatDateTime(entry.modified_ms)}
                  </span>
                  <span className="text-center text-[0.625rem] font-mono-tabular text-[var(--text-muted)]">
                    {[
                      entry.is_readonly ? 'R' : '',
                      entry.is_hidden ? 'H' : '',
                      entry.is_system ? 'S' : '',
                    ]
                      .filter(Boolean)
                      .join('') || '—'}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-2 grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-1.5">
            {entries.map((entry, idx) => {
              const isSelected = selectedSet.has(entry.path);
              return (
                <div
                  key={entry.path}
                  draggable
                  onDragStart={(e) => handleDragStart(entry, e)}
                  onClick={(e) => handleItemClick(entry, idx, e)}
                  onDoubleClick={() => handleOpenEntry(entry)}
                  onContextMenu={(e) => handleItemContextMenu(entry, e)}
                  title={entry.path}
                  className={`flex flex-col items-center p-2 rounded-md border text-center cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                      : 'border-transparent hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {renderFileIcon(entry, 'w-8 h-8 mb-1.5')}
                  <span className="w-full text-xs truncate">{entry.name}</span>
                  <span className="text-[0.625rem] font-mono-tabular text-[var(--text-muted)]">
                    {entry.is_dir ? 'Folder' : formatBytes(entry.size)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {fallbackMenu && (
        <FileContextMenu
          x={fallbackMenu.x}
          y={fallbackMenu.y}
          paths={fallbackMenu.paths}
          onClose={() => setFallbackMenu(null)}
          onRefresh={onRefresh}
        />
      )}
    </div>
  );
};
