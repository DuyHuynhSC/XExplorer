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
  Tag,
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
import { getTagsForPath, resolveTagDefinitions } from '../../utils/fileTags';
import {
  resolveFolderCompareMenu,
  type FolderCompareMenuPlan,
} from '../../utils/folderCompareContext';
import { formatBytes, formatDateTime, getBaseName, getFileCategory } from '../../utils/format';
import { FileContextMenu } from './FileContextMenu';
import { TagPickerPopover } from './TagPickerPopover';

interface FileListProps {
  paneId: string;
  tab: TabState;
  entries: FileEntry[];
  folderSizes?: Record<string, number>;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

const EXCEL_EXTS = new Set(['xls', 'xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm', 'ods', 'csv', 'tsv']);
const WORD_EXTS = new Set(['doc', 'docx', 'docm', 'dotx', 'dotm', 'rtf', 'odt']);
const PPT_EXTS = new Set(['ppt', 'pptx', 'pptm', 'ppsx', 'potx', 'odp']);

type OfficeIconKind = 'excel' | 'word' | 'powerpoint' | 'pdf';

function OfficeFileIcon({ kind, sizeClass }: { kind: OfficeIconKind; sizeClass: string }) {
  if (kind === 'excel') {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <path
          d="M7 2.5h9l4 4V20a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5Z"
          fill="#E8F5EE"
          stroke="#1D6F42"
          strokeWidth="1.2"
        />
        <path d="M16 2.5v4h4" fill="none" stroke="#1D6F42" strokeWidth="1.2" strokeLinejoin="round" />
        <path
          d="M12.5 9.5h5.5M12.5 13h5.5M12.5 16.5h5.5M15.2 9.5v7"
          stroke="#86C7A3"
          strokeWidth="1.1"
          strokeLinecap="round"
        />
        <rect x="2.5" y="7" width="11" height="11" rx="2" fill="#1D6F42" />
        <path
          d="M5.6 9.8 10.4 15.2M10.4 9.8 5.6 15.2"
          stroke="#FFFFFF"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (kind === 'word') {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <path
          d="M7 2.5h9l4 4V20a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5Z"
          fill="#EAF2FF"
          stroke="#185ABD"
          strokeWidth="1.2"
        />
        <path d="M16 2.5v4h4" fill="none" stroke="#185ABD" strokeWidth="1.2" strokeLinejoin="round" />
        <path
          d="M12.5 9.5h5.5M12.5 12.5h5.5M12.5 15.5h5.5"
          stroke="#8BB4F0"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <rect x="2.5" y="7" width="11" height="11" rx="2" fill="#185ABD" />
        <path
          d="M4.7 9.8 6.2 15.2 8 11.2 9.8 15.2 11.3 9.8"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (kind === 'powerpoint') {
    return (
      <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
        <path
          d="M7 2.5h9l4 4V20a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5Z"
          fill="#FFF0EB"
          stroke="#D24726"
          strokeWidth="1.2"
        />
        <path d="M16 2.5v4h4" fill="none" stroke="#D24726" strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M13 10.5h5v5h-5z" fill="#F4A592" />
        <rect x="2.5" y="7" width="11" height="11" rx="2" fill="#D24726" />
        <path
          d="M6.2 15.2V9.8h2.2a1.7 1.7 0 0 1 0 3.4H6.2"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" className={`${sizeClass} shrink-0`} aria-hidden="true">
      <path
        d="M6 2.5h9l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V4A1.5 1.5 0 0 1 6 2.5Z"
        fill="#FEECEC"
        stroke="#DC2626"
        strokeWidth="1.2"
      />
      <path d="M15 2.5V7h4.5" fill="none" stroke="#DC2626" strokeWidth="1.2" strokeLinejoin="round" />
      <rect x="3" y="11" width="14" height="7" rx="1.6" fill="#DC2626" />
      <path
        d="M5.4 16V13h1.2a1 1 0 0 1 0 2H5.4M8.8 16v-3h1.1a1.5 1.5 0 0 1 0 3H8.8M12.8 16v-3h1.9M12.8 14.5h1.5"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function renderFileIcon(entry: FileEntry, sizeClass = 'w-4 h-4') {
  if (entry.is_dir) {
    return <Folder className={`${sizeClass} shrink-0 text-sky-400 fill-sky-400/20`} />;
  }
  const ext = entry.extension.toLowerCase();
  if (EXCEL_EXTS.has(ext)) {
    return <OfficeFileIcon kind="excel" sizeClass={sizeClass} />;
  }
  if (WORD_EXTS.has(ext)) {
    return <OfficeFileIcon kind="word" sizeClass={sizeClass} />;
  }
  if (PPT_EXTS.has(ext)) {
    return <OfficeFileIcon kind="powerpoint" sizeClass={sizeClass} />;
  }
  if (ext === 'pdf') {
    return <OfficeFileIcon kind="pdf" sizeClass={sizeClass} />;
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

function getRelativeParentDir(entryPath: string, rootPath: string): string {
  const normRoot = rootPath.replace(/[\\/]+$/, '');
  const idx = Math.max(entryPath.lastIndexOf('\\'), entryPath.lastIndexOf('/'));
  if (idx <= 0) return '';
  const parent = entryPath.slice(0, idx);
  if (parent.toLowerCase() === normRoot.toLowerCase()) return '';
  if (parent.toLowerCase().startsWith(normRoot.toLowerCase())) {
    const rest = parent.slice(normRoot.length).replace(/^[\\/]+/, '');
    return rest || '';
  }
  return parent;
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
    draggingFiles,
    dragDropTargetDir,
    setDraggingFiles,
    tags,
    fileTags,
    remapFileTagPath,
    layoutTree,
    tabSelectedDir,
    folderComparePendingLeft,
    setTabSelectedDir,
    setFolderComparePendingLeft,
    openFolderDiff,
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
  const [fallbackMenu, setFallbackMenu] = useState<{
    x: number;
    y: number;
    paths: string[];
    comparePlan?: FolderCompareMenuPlan;
  } | null>(null);
  const [tagPicker, setTagPicker] = useState<{
    x: number;
    y: number;
    paths: string[];
  } | null>(null);

  const selectedSet = new Set(tab.selectedPaths);
  const showRelativePath = Boolean(tab.filter.deepSearch);

  useEffect(() => {
    if (renamingTarget && renamingTarget.paneId === paneId) {
      const target = entries.find((e) => e.path === renamingTarget.path);
      if (target) setRenameDraft(target.name);
    }
  }, [renamingTarget, paneId, entries]);

  useEffect(() => {
    let singleDir: string | null = null;
    if (tab.selectedPaths.length === 1) {
      const selectedEntry = entries.find((e) => e.path === tab.selectedPaths[0]);
      if (selectedEntry?.is_dir) {
        singleDir = selectedEntry.path;
      }
    }
    setTabSelectedDir(tab.id, singleDir);
  }, [tab.id, tab.selectedPaths, entries, setTabSelectedDir]);

  const rowVirtualizer = useVirtualizer({
    count: tab.viewMode === 'details' ? entries.length : 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => Math.round((showRelativePath ? 38 : 28) * fontScale),
    overscan: 12,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [fontScale, showRelativePath, rowVirtualizer]);

  useEffect(() => {
    const onSelectAll = (e: Event) => {
      const custom = e as CustomEvent<{ paneId?: string }>;
      if (custom.detail?.paneId === paneId) {
        setSelectedPaths(
          paneId,
          tab.id,
          entries.map((item) => item.path),
        );
      }
    };
    window.addEventListener('xexplorer:select-all', onSelectAll);
    return () => window.removeEventListener('xexplorer:select-all', onSelectAll);
  }, [paneId, tab.id, entries, setSelectedPaths]);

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

  const handleCompareFolders = (
    left: string,
    right: string,
    clearPendingLeft: boolean,
  ) => {
    if (clearPendingLeft) {
      setFolderComparePendingLeft(null);
    }
    openFolderDiff(left, right, { autoRun: true });
  };

  const handleSelectCompareLeft = (path: string) => {
    setFolderComparePendingLeft(path);
    pushToast('info', `Đã chọn "${getBaseName(path)}" làm Thư mục Trái để so sánh`);
  };

  const handleContextMenuResult = (
    res: ContextMenuResult,
    fallbackPaths: string[],
    e: React.MouseEvent,
    comparePlan?: FolderCompareMenuPlan,
  ) => {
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
      case 'AssignTag':
        setTagPicker({ x: e.clientX, y: e.clientY, paths: res.paths });
        break;
      case 'CompareFolders':
        if (comparePlan?.compareAction) {
          handleCompareFolders(
            comparePlan.compareAction.left,
            comparePlan.compareAction.right,
            comparePlan.compareAction.clearPendingLeft,
          );
        }
        break;
      case 'SelectCompareLeft':
        handleSelectCompareLeft(res.path);
        break;
      case 'HandledByShell':
        setTimeout(onRefresh, 120);
        break;
      case 'FallbackNeeded':
        setFallbackMenu({ x: e.clientX, y: e.clientY, paths: fallbackPaths, comparePlan });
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

    const entryByPath = new Map(entries.map((item) => [item.path, item]));
    const targetAreDirs =
      targetPaths.length > 0 &&
      targetPaths.every((p) => entryByPath.get(p)?.is_dir === true);

    const comparePlan = resolveFolderCompareMenu({
      layoutTree,
      currentPaneId: paneId,
      currentTabId: tab.id,
      targetPaths,
      targetAreDirs,
      tabSelectedDir,
      pendingLeftDir: folderComparePendingLeft,
    });

    if (!isTauri()) {
      setFallbackMenu({ x: e.clientX, y: e.clientY, paths: targetPaths, comparePlan });
      return;
    }

    try {
      const res = await tauriApi.showShellContextMenu(targetPaths, e.shiftKey, {
        compare_label: comparePlan.compareAction?.label ?? null,
        select_left_label: comparePlan.selectLeftAction?.label ?? null,
      });
      handleContextMenuResult(res, targetPaths, e, comparePlan);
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
      remapFileTagPath(entry.path, newPath);
      setSelectedPaths(paneId, tab.id, [newPath]);
      onRefresh();
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  // Pointer-based Drag initiator (tự động chuyển sang Native OLE Copy khi kéo ra ngoài app)
  const handleItemPointerDown = (
    entry: FileEntry,
    isRenaming: boolean,
    e: React.PointerEvent,
  ) => {
    if (e.button !== 0 || isRenaming) return;
    if (e.target instanceof HTMLElement && e.target.closest('input, button')) return;

    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    const onMove = (ev: PointerEvent) => {
      if (started) return;
      if ((ev.buttons & 1) === 0) {
        cleanup();
        return;
      }
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 6) {
        started = true;
        cleanup();
        const paths = selectedSet.has(entry.path) ? tab.selectedPaths : [entry.path];
        setDraggingFiles({
          sourcePaneId: paneId,
          sourceTabId: tab.id,
          sourceDir: tab.path,
          paths,
        });
      }
    };

    const onUp = () => {
      cleanup();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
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

  const isContainerDropActive =
    Boolean(draggingFiles) &&
    dragDropTargetDir === tab.path &&
    draggingFiles?.sourceDir.toLowerCase() !== tab.path.toLowerCase();

  return (
    <div
      data-drop-dir={tab.path}
      className={`flex-1 min-h-0 flex flex-col relative ${
        isContainerDropActive ? 'ring-2 ring-inset ring-[var(--accent-cta)]' : ''
      }`}
      onClick={() => setSelectedPaths(paneId, tab.id, [])}
      onContextMenu={handleBackgroundContextMenu}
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
              const isDropFolder =
                Boolean(draggingFiles) && entry.is_dir && dragDropTargetDir === entry.path;
              const isBeingDragged = Boolean(
                draggingFiles?.paths.includes(entry.path),
              );
              const itemTags = resolveTagDefinitions(
                getTagsForPath(fileTags, entry.path),
                tags,
              );
              const primaryTag = itemTags[0];

              return (
                <div
                  key={entry.path}
                  data-drop-dir={entry.is_dir ? entry.path : undefined}
                  onPointerDown={(e) => handleItemPointerDown(entry, isRenaming, e)}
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
                    ...(primaryTag && !isDropFolder
                      ? {
                          boxShadow: `inset 3px 0 0 ${primaryTag.color}`,
                          backgroundColor: isSelected
                            ? `${primaryTag.color}28`
                            : `${primaryTag.color}14`,
                        }
                      : {}),
                  }}
                  className={`group grid items-center px-2 text-xs cursor-pointer transition-colors duration-75 ${
                    showGridLines ? 'border-b border-[var(--border-subtle)]/60' : ''
                  } ${
                    isDropFolder
                      ? 'bg-[var(--accent-cta-soft)] ring-1 ring-[var(--accent-cta)]'
                      : isSelected
                        ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                  } ${isBeingDragged ? 'opacity-45' : entry.is_hidden ? 'opacity-65' : ''}`}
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
                      <div className="min-w-0 flex-1 flex items-center gap-1.5">
                        <div className="min-w-0 flex-1">
                          <div
                            className={`truncate ${primaryTag ? 'font-medium' : ''}`}
                            style={primaryTag ? { color: primaryTag.color } : undefined}
                            title={entry.path}
                          >
                            {entry.name}
                          </div>
                          {showRelativePath &&
                            (() => {
                              const relDir = getRelativeParentDir(entry.path, tab.path);
                              return relDir ? (
                                <div
                                  className="truncate text-[0.625rem] font-mono-tabular text-[var(--text-muted)] leading-tight"
                                  title={relDir}
                                >
                                  {relDir}
                                </div>
                              ) : null;
                            })()}
                        </div>
                        {itemTags.length > 0 && (
                          <div className="flex items-center gap-1 shrink-0">
                            {itemTags.slice(0, 3).map((t) => (
                              <span
                                key={t.id}
                                title={t.name}
                                className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[0.625rem] font-medium border"
                                style={{
                                  backgroundColor: `${t.color}20`,
                                  borderColor: `${t.color}55`,
                                  color: t.color,
                                }}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full"
                                  style={{ backgroundColor: t.color }}
                                />
                                <span className="hidden xl:inline max-w-16 truncate">
                                  {t.name}
                                </span>
                              </span>
                            ))}
                            {itemTags.length > 3 && (
                              <span className="text-[0.625rem] text-[var(--text-muted)]">
                                +{itemTags.length - 3}
                              </span>
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          title="Gắn Tag màu (1-9)"
                          onClick={(e) => {
                            e.stopPropagation();
                            const targetPaths = selectedSet.has(entry.path)
                              ? tab.selectedPaths
                              : [entry.path];
                            setTagPicker({ x: e.clientX, y: e.clientY, paths: targetPaths });
                          }}
                          className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--bg-muted)] text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer shrink-0 transition-opacity"
                        >
                          <Tag className="w-3 h-3" />
                        </button>
                      </div>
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
              const isDropFolder =
                Boolean(draggingFiles) && entry.is_dir && dragDropTargetDir === entry.path;
              const isBeingDragged = Boolean(
                draggingFiles?.paths.includes(entry.path),
              );
              const itemTags = resolveTagDefinitions(
                getTagsForPath(fileTags, entry.path),
                tags,
              );
              const primaryTag = itemTags[0];
              return (
                <div
                  key={entry.path}
                  data-drop-dir={entry.is_dir ? entry.path : undefined}
                  onPointerDown={(e) => handleItemPointerDown(entry, false, e)}
                  onClick={(e) => handleItemClick(entry, idx, e)}
                  onDoubleClick={() => handleOpenEntry(entry)}
                  onContextMenu={(e) => handleItemContextMenu(entry, e)}
                  title={entry.path}
                  style={
                    primaryTag && !isDropFolder
                      ? {
                          backgroundColor: isSelected ? `${primaryTag.color}28` : `${primaryTag.color}14`,
                          borderColor: isSelected ? primaryTag.color : `${primaryTag.color}40`,
                        }
                      : undefined
                  }
                  className={`flex flex-col items-center p-2 rounded-md border text-center cursor-pointer transition-colors ${
                    isDropFolder
                      ? 'bg-[var(--accent-cta-soft)] border-[var(--accent-cta)] ring-1 ring-[var(--accent-cta)]'
                      : isSelected
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                        : 'border-transparent hover:bg-[var(--bg-hover)]'
                  } ${isBeingDragged ? 'opacity-45' : ''}`}
                >
                  {renderFileIcon(entry, 'w-8 h-8 mb-1.5')}
                  <span
                    className={`w-full text-xs truncate ${primaryTag ? 'font-medium' : ''}`}
                    style={primaryTag ? { color: primaryTag.color } : undefined}
                  >
                    {entry.name}
                  </span>
                  {itemTags.length > 0 && (
                    <div className="flex items-center justify-center gap-1 mt-0.5">
                      {itemTags.slice(0, 4).map((t) => (
                        <span
                          key={t.id}
                          title={t.name}
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: t.color }}
                        />
                      ))}
                    </div>
                  )}
                  {showRelativePath &&
                    (() => {
                      const relDir = getRelativeParentDir(entry.path, tab.path);
                      return relDir ? (
                        <span
                          className="w-full text-[0.5625rem] font-mono-tabular text-[var(--text-muted)] truncate"
                          title={relDir}
                        >
                          {relDir}
                        </span>
                      ) : null;
                    })()}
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
          onAssignTag={(paths) =>
            setTagPicker({ x: fallbackMenu.x, y: fallbackMenu.y, paths })
          }
          comparePlan={fallbackMenu.comparePlan}
          onCompareFolders={handleCompareFolders}
          onSelectCompareLeft={handleSelectCompareLeft}
        />
      )}

      {tagPicker && (
        <TagPickerPopover
          x={tagPicker.x}
          y={tagPicker.y}
          paths={tagPicker.paths}
          onClose={() => setTagPicker(null)}
        />
      )}
    </div>
  );
};
