import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { open } from '@tauri-apps/plugin-dialog';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  FileDiff,
  FolderGit2,
  FolderOpen,
  FolderTree,
  History,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  FolderDiffEntry,
  FolderDiffHistoryItem,
  FolderDiffProgress,
  FolderDiffReport,
  FolderDiffStatus,
  SyncDiffItem,
} from '../../types/explorer';
import {
  buildDiffTree,
  collectAllFolderPaths,
  collectChangedFolderPaths,
  flattenDiffTree,
  type DiffTreeFolderNode,
} from '../../utils/diffTree';
import { joinWinPath } from '../../utils/format';
import {
  createPairedDiffEntry,
  isCustomPairTabKey,
  resolvePairFromChecked,
} from '../../utils/diffPairing';
import {
  getTopDiffExtensions,
  matchesDiffFileFilter,
  type DiffFileFilterScope,
} from '../../utils/diffFileFilter';
import { formatBytes, formatDateTime } from '../../utils/format';
import {
  buildSmartSyncPlan,
  SMART_SYNC_MODE_INFO,
  type PlannedSyncOp,
  type SmartSyncMode,
} from '../../utils/diffSyncPlan';
import { renderFileIcon } from '../Pane/FileList';
import { WinFolderIcon, type WinFolderVariant } from '../Common/WindowsIcons';
import { FileDiffViewer } from './FileDiffViewer';
import { FolderDiffAiDrawer, type AiFileTarget } from './FolderDiffAiDrawer';
import { SyncPreviewModal } from './SyncPreviewModal';

const IGNORE_PRESETS: Array<{ label: string; patterns: string[] }> = [
  {
    label: '+ Visual Studio',
    patterns: ['bin', 'obj', '.vs', 'packages', '*.user', '*.suo', '*.pdb'],
  },
  {
    label: '+ Node / Web',
    patterns: ['node_modules', 'dist', '.next', 'build'],
  },
  {
    label: '+ Rust / Python',
    patterns: ['target', '__pycache__', '.venv'],
  },
];

function folderIconVariant(
  folder: DiffTreeFolderNode,
  side: 'left' | 'right',
): WinFolderVariant {
  const onlyThisSide =
    (side === 'left' && !folder.hasRight) || (side === 'right' && !folder.hasLeft);
  if (onlyThisSide) return 'violet';
  if (folder.status === 'modified') return 'amber';
  return 'default';
}

function centerDiffSymbol(status: FolderDiffStatus) {
  switch (status) {
    case 'modified':
      return <span className="font-bold text-rose-500">≠</span>;
    case 'left_only':
      return <span className="font-bold text-violet-400">→</span>;
    case 'right_only':
      return <span className="font-bold text-violet-400">←</span>;
    default:
      return <span className="text-[var(--text-muted)]">=</span>;
  }
}

const IndeterminateCheckbox: React.FC<{
  checked: boolean;
  indeterminate: boolean;
  onChange: () => void;
}> = ({ checked, indeterminate, onChange }) => {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = indeterminate && !checked;
    }
  }, [indeterminate, checked]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onClick={(e) => e.stopPropagation()}
      onChange={onChange}
    />
  );
};

export const FolderDiffModal: React.FC<{ embedded?: boolean }> = ({
  embedded = false,
}) => {
  const {
    folderDiffOpen,
    folderDiffLeft,
    folderDiffRight,
    folderDiffAutoRun,
    folderDiffRunNonce,
    folderDiffHistory,
    folderDiffIgnorePatterns,
    closeFolderDiff,
    saveFolderDiffHistory,
    togglePinFolderDiffHistory,
    deleteFolderDiffHistory,
    clearFolderDiffHistory,
    setFolderDiffIgnorePatterns,
    resetFolderDiffIgnorePatterns,
    triggerRefresh,
    pushToast,
  } = useExplorerStore();

  const [leftDir, setLeftDir] = useState('');
  const [rightDir, setRightDir] = useState('');
  const [recursive, setRecursive] = useState(true);
  const [includeHidden, setIncludeHidden] = useState(false);
  const [compareMode, setCompareMode] = useState<'content' | 'quick'>('content');
  const [ignoreCommonDirs, setIgnoreCommonDirs] = useState(true);
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [fuzzyMatchNames, setFuzzyMatchNames] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<FolderDiffProgress | null>(null);
  const [report, setReport] = useState<FolderDiffReport | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | FolderDiffStatus>('all');
  const [searchText, setSearchText] = useState('');
  const [filterScope, setFilterScope] = useState<DiffFileFilterScope>('name');
  const [selectedExt, setSelectedExt] = useState<string | null>(null);
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(new Set());
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());

  // Beyond Compare style tabs: 'tree' or rel_path of opened file
  const [openFileTabs, setOpenFileTabs] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<'tree' | string>('tree');
  const [dirtyTabs, setDirtyTabs] = useState<Set<string>>(new Set());
  const [syncing, setSyncing] = useState(false);

  // History popover state
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [saveSessionName, setSaveSessionName] = useState('');

  // Dynamic ignore config popover state
  const [ignoreOpen, setIgnoreOpen] = useState(false);
  const [newIgnoreInput, setNewIgnoreInput] = useState('');

  // Smart Sync & Preview state
  const [smartSyncMenuOpen, setSmartSyncMenuOpen] = useState(false);
  const [syncPreviewMode, setSyncPreviewMode] = useState<SmartSyncMode | null>(null);
  const [syncPreviewOps, setSyncPreviewOps] = useState<PlannedSyncOp[]>([]);

  // Integrated AI Diff Side Drawer state
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiFileTarget, setAiFileTarget] = useState<AiFileTarget | null>(null);

  // Manual cross-name file pairing state
  const [customPairs, setCustomPairs] = useState<Record<string, FolderDiffEntry>>({});
  const [pairingSource, setPairingSource] = useState<{
    side: 'left' | 'right';
    entry: FolderDiffEntry;
  } | null>(null);

  // Maximize modal by default so full source diff is visible
  const [isMaximized, setIsMaximized] = useState(true);

  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const fileFilterInputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoRunNonceRef = useRef<number>(0);
  const runCompareRef = useRef<((params: {
    left: string;
    right: string;
    recursive: boolean;
    includeHidden: boolean;
    compareMode: 'content' | 'quick';
    ignoreCommonDirs: boolean;
    ignoreWhitespace: boolean;
    fuzzyMatchNames: boolean;
  }) => Promise<void>) | null>(null);

  useEffect(() => {
    if (embedded || !folderDiffOpen) return;
    setLeftDir(folderDiffLeft);
    setRightDir(folderDiffRight);
    setScanning(false);
    setProgress(null);
    setReport(null);
    setSelectedRowKey(null);
    setCheckedPaths(new Set());
    setExpandedFolders(new Set());
    setOpenFileTabs([]);
    setActiveTab('tree');
    setDirtyTabs(new Set());
    setStatusFilter('all');
    setSearchText('');
    setSelectedExt(null);
    setHistoryOpen(false);
    setHistorySearch('');
    setSaveSessionName('');
    setIgnoreOpen(false);
    setNewIgnoreInput('');
    setSmartSyncMenuOpen(false);
    setSyncPreviewMode(null);
    setSyncPreviewOps([]);
    setAiDrawerOpen(false);
    setAiFileTarget(null);
    setCustomPairs({});
    setPairingSource(null);
  }, [folderDiffOpen, folderDiffLeft, folderDiffRight]);

  useEffect(() => {
    if (!folderDiffOpen || !isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onFolderDiffProgress((p) => {
        setProgress(p);
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      });
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, [folderDiffOpen]);

  const filteredEntries = useMemo(() => {
    if (!report) return [];
    return report.entries.filter((e) => {
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (selectedExt && e.extension.trim().toLowerCase() !== selectedExt) return false;
      return matchesDiffFileFilter(e, searchText, filterScope);
    });
  }, [report, statusFilter, selectedExt, searchText, filterScope]);

  const topExtensions = useMemo(
    () => (report ? getTopDiffExtensions(report.entries, 6) : []),
    [report],
  );

  const treeRoots = useMemo(() => buildDiffTree(filteredEntries), [filteredEntries]);

  const flatRows = useMemo(
    () => flattenDiffTree(treeRoots, expandedFolders),
    [treeRoots, expandedFolders],
  );

  // Auto-expand matching folders while searching or filtering by extension
  useEffect(() => {
    if (searchText.trim() || selectedExt) {
      setExpandedFolders(new Set(collectAllFolderPaths(treeRoots)));
    }
  }, [searchText, selectedExt, treeRoots]);

  const activeFileEntry = useMemo(() => {
    if (activeTab === 'tree') return null;
    if (customPairs[activeTab]) return customPairs[activeTab];
    if (!report) return null;
    return report.entries.find((e) => e.rel_path === activeTab) ?? null;
  }, [activeTab, customPairs, report]);

  const checkedEntries = useMemo(
    () => (report ? report.entries.filter((e) => checkedPaths.has(e.rel_path)) : []),
    [report, checkedPaths],
  );

  const checkedPairCandidate = useMemo(
    () => resolvePairFromChecked(checkedEntries),
    [checkedEntries],
  );

  const rowVirtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => tableScrollRef.current,
    estimateSize: () => 28,
    overscan: 18,
  });

  const handleDirtyChange = useCallback((relPath: string, dirty: boolean) => {
    setDirtyTabs((prev) => {
      const has = prev.has(relPath);
      if (has === dirty) return prev;
      const next = new Set(prev);
      if (dirty) next.add(relPath);
      else next.delete(relPath);
      return next;
    });
  }, []);

  const handleCloseModal = useCallback(async () => {
    if (dirtyTabs.size > 0) {
      const ok = await useExplorerStore.getState().confirmAction({
        title: 'Đóng trình so sánh',
        message: `Có ${dirtyTabs.size} tab tệp đang có thay đổi chưa lưu. Bạn chắc chắn muốn đóng và hủy các thay đổi?`,
        confirmLabel: 'Đóng & Hủy thay đổi',
        variant: 'warning',
      });
      if (!ok) return;
    }
    if (scanning) {
      if (isTauri()) {
        tauriApi.cancelFolderDiff().catch(() => {});
      }
      setScanning(false);
      setProgress(null);
    }
    setHistoryOpen(false);
    setIgnoreOpen(false);
    setAiDrawerOpen(false);
    setPairingSource(null);
    setDirtyTabs(new Set());
    closeFolderDiff();
  }, [dirtyTabs.size, scanning, closeFolderDiff]);

  useEffect(() => {
    if (!isTauri()) return;
    tauriApi.setFolderDiffModalOpen(folderDiffOpen).catch(() => {});
    return () => {
      if (folderDiffOpen) {
        tauriApi.setFolderDiffModalOpen(false).catch(() => {});
      }
    };
  }, [folderDiffOpen]);

  useEffect(() => {
    if (!folderDiffOpen || !isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    tauriApi.onFolderDiffCloseRequested(() => {
      handleCloseModal();
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    });
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, [folderDiffOpen, handleCloseModal]);

  useEffect(() => {
    if (embedded || !folderDiffOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pairingSource) {
        e.preventDefault();
        setPairingSource(null);
      } else if (historyOpen) {
        e.preventDefault();
        setHistoryOpen(false);
      } else if (ignoreOpen) {
        e.preventDefault();
        setIgnoreOpen(false);
      } else if (aiDrawerOpen) {
        e.preventDefault();
        setAiDrawerOpen(false);
      } else {
        e.preventDefault();
        handleCloseModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [folderDiffOpen, pairingSource, historyOpen, ignoreOpen, aiDrawerOpen, handleCloseModal]);

  useEffect(() => {
    if (!folderDiffOpen || !folderDiffAutoRun) return;
    if (!folderDiffLeft.trim() || !folderDiffRight.trim()) return;
    if (lastAutoRunNonceRef.current === folderDiffRunNonce) return;
    lastAutoRunNonceRef.current = folderDiffRunNonce;
    runCompareRef.current?.({
      left: folderDiffLeft,
      right: folderDiffRight,
      recursive,
      includeHidden,
      compareMode,
      ignoreCommonDirs,
      ignoreWhitespace,
      fuzzyMatchNames,
    });
  }, [
    folderDiffOpen,
    folderDiffAutoRun,
    folderDiffRunNonce,
    folderDiffLeft,
    folderDiffRight,
    recursive,
    includeHidden,
    compareMode,
    ignoreCommonDirs,
    ignoreWhitespace,
    fuzzyMatchNames,
  ]);

  const openCustomPairTab = useCallback(
    (leftEntry: FolderDiffEntry, rightEntry: FolderDiffEntry) => {
      if (!leftEntry.left_path || !rightEntry.right_path) {
        pushToast('error', 'Cần 1 tệp bên Trái và 1 tệp bên Phải hợp lệ để ghép cặp so sánh');
        return;
      }
      const paired = createPairedDiffEntry(leftEntry, rightEntry);
      setCustomPairs((prev) => ({ ...prev, [paired.rel_path]: paired }));
      setOpenFileTabs((prev) => (prev.includes(paired.rel_path) ? prev : [...prev, paired.rel_path]));
      setActiveTab(paired.rel_path);
      setPairingSource(null);
    },
    [pushToast],
  );

  useEffect(() => {
    if (!folderDiffOpen || activeTab !== 'tree') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        e.stopPropagation();
        fileFilterInputRef.current?.focus();
        fileFilterInputRef.current?.select();
        return;
      }

      if (
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.code === 'KeyP' || e.key.toLowerCase() === 'p')
      ) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === 'textarea' || target?.isContentEditable) {
          return;
        }
        e.preventDefault();

        if (checkedPairCandidate) {
          openCustomPairTab(checkedPairCandidate.left, checkedPairCandidate.right);
          return;
        }

        if (selectedRowKey?.startsWith('file:') && report) {
          const relPath = selectedRowKey.slice('file:'.length);
          const selectedEntry = report.entries.find((ent) => ent.rel_path === relPath);
          if (selectedEntry) {
            if (pairingSource) {
              if (pairingSource.side === 'left' && selectedEntry.right_path) {
                openCustomPairTab(pairingSource.entry, selectedEntry);
              } else if (pairingSource.side === 'right' && selectedEntry.left_path) {
                openCustomPairTab(selectedEntry, pairingSource.entry);
              } else {
                pushToast('info', 'Hãy chọn tệp ở phía đối diện để ghép cặp so sánh');
              }
              return;
            }
            const sourceSide: 'left' | 'right' = selectedEntry.left_path ? 'left' : 'right';
            setPairingSource({ side: sourceSide, entry: selectedEntry });
            pushToast(
              'info',
              `Đã chọn "${selectedEntry.name}" để ghép cặp — chọn tệp còn lại rồi nhấn Alt+P`,
            );
            return;
          }
        }

        pushToast(
          'info',
          'Tick chọn 1 tệp bên Trái và 1 tệp bên Phải (hoặc chọn 1 dòng tệp) rồi nhấn Alt+P',
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    folderDiffOpen,
    activeTab,
    checkedPairCandidate,
    selectedRowKey,
    report,
    pairingSource,
    openCustomPairTab,
    pushToast,
  ]);

  if (!embedded && !folderDiffOpen) return null;

  const pickDirectory = async (side: 'left' | 'right') => {
    if (!isTauri()) return;
    const chosen = await open({
      directory: true,
      multiple: false,
      defaultPath: side === 'left' ? leftDir || 'C:\\' : rightDir || 'C:\\',
    });
    if (typeof chosen === 'string') {
      if (side === 'left') setLeftDir(chosen);
      else setRightDir(chosen);
    }
  };

  const runCompareWithParams = async (params: {
    left: string;
    right: string;
    recursive: boolean;
    includeHidden: boolean;
    compareMode: 'content' | 'quick';
    ignoreCommonDirs: boolean;
    ignoreWhitespace: boolean;
    fuzzyMatchNames: boolean;
  }) => {
    if (!isTauri()) return;
    if (!params.left.trim() || !params.right.trim()) {
      pushToast('error', 'Vui lòng nhập đầy đủ Thư mục Trái và Thư mục Phải');
      return;
    }
    setScanning(true);
    setProgress(null);
    setCheckedPaths(new Set());
    setOpenFileTabs([]);
    setActiveTab('tree');
    setDirtyTabs(new Set());
    setCustomPairs({});
    setPairingSource(null);
    setSelectedExt(null);
    try {
      const res = await tauriApi.startFolderDiff(
        params.left.trim(),
        params.right.trim(),
        {
          recursive: params.recursive,
          include_hidden: params.includeHidden,
          compare_mode: params.compareMode,
          ignore_patterns: params.ignoreCommonDirs ? folderDiffIgnorePatterns : [],
          fuzzy_match_names: params.fuzzyMatchNames,
        },
      );
      setReport(res);
      const roots = buildDiffTree(res.entries);
      const changedFolders = collectChangedFolderPaths(roots);
      const allFolders = collectAllFolderPaths(roots);
      setExpandedFolders(
        new Set(allFolders.length <= 80 ? allFolders : changedFolders),
      );
      const firstDiff =
        res.entries.find((e) => e.status !== 'identical') ?? res.entries[0] ?? null;
      setSelectedRowKey(firstDiff ? `file:${firstDiff.rel_path}` : null);

      if (!res.cancelled) {
        saveFolderDiffHistory({
          leftDir: params.left.trim(),
          rightDir: params.right.trim(),
          recursive: params.recursive,
          includeHidden: params.includeHidden,
          compareMode: params.compareMode,
          ignoreCommonDirs: params.ignoreCommonDirs,
          ignoreWhitespace: params.ignoreWhitespace,
          fuzzyMatchNames: params.fuzzyMatchNames,
          lastComparedAt: Date.now(),
          lastSummary: {
            total: res.summary.total,
            modified: res.summary.modified,
            left_only: res.summary.left_only,
            right_only: res.summary.right_only,
            identical: res.summary.identical,
          },
        });
      }
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setScanning(false);
    }
  };

  runCompareRef.current = runCompareWithParams;

  const handleRunCompare = () =>
    runCompareWithParams({
      left: leftDir,
      right: rightDir,
      recursive,
      includeHidden,
      compareMode,
      ignoreCommonDirs,
      ignoreWhitespace,
      fuzzyMatchNames,
    });

  const handleLoadHistoryItem = (item: FolderDiffHistoryItem) => {
    setLeftDir(item.leftDir);
    setRightDir(item.rightDir);
    setRecursive(item.recursive);
    setIncludeHidden(item.includeHidden);
    setCompareMode(item.compareMode);
    setIgnoreCommonDirs(item.ignoreCommonDirs);
    setIgnoreWhitespace(item.ignoreWhitespace);
    setFuzzyMatchNames(Boolean(item.fuzzyMatchNames));
    setHistoryOpen(false);
    runCompareWithParams({
      left: item.leftDir,
      right: item.rightDir,
      recursive: item.recursive,
      includeHidden: item.includeHidden,
      compareMode: item.compareMode,
      ignoreCommonDirs: item.ignoreCommonDirs,
      ignoreWhitespace: item.ignoreWhitespace,
      fuzzyMatchNames: Boolean(item.fuzzyMatchNames),
    });
  };

  const handleSaveCurrentPinned = (e: React.FormEvent) => {
    e.preventDefault();
    if (!leftDir.trim() || !rightDir.trim()) {
      pushToast('error', 'Vui lòng nhập đầy đủ 2 đường dẫn trước khi lưu');
      return;
    }
    saveFolderDiffHistory({
      name: saveSessionName.trim() || undefined,
      leftDir: leftDir.trim(),
      rightDir: rightDir.trim(),
      recursive,
      includeHidden,
      compareMode,
      ignoreCommonDirs,
      ignoreWhitespace,
      pinned: true,
      lastComparedAt: Date.now(),
      lastSummary: report
        ? {
            total: report.summary.total,
            modified: report.summary.modified,
            left_only: report.summary.left_only,
            right_only: report.summary.right_only,
            identical: report.summary.identical,
          }
        : undefined,
    });
    setSaveSessionName('');
    pushToast('success', 'Đã lưu và ghim phiên so sánh');
  };

  const handleCancelCompare = () => {
    if (isTauri()) {
      tauriApi.cancelFolderDiff().catch(() => {});
    }
  };

  const toggleFolderExpand = (folderPath: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const toggleFolderChecked = (folder: DiffTreeFolderNode) => {
    if (folder.descendantRelPaths.length === 0) return;
    const allSelected = folder.descendantRelPaths.every((p) => checkedPaths.has(p));
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        folder.descendantRelPaths.forEach((p) => next.delete(p));
      } else {
        folder.descendantRelPaths.forEach((p) => next.add(p));
      }
      return next;
    });
  };

  const handleToggleAllVisible = () => {
    if (filteredEntries.length === 0) return;
    const allChecked = filteredEntries.every((e) => checkedPaths.has(e.rel_path));
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (allChecked) {
        filteredEntries.forEach((e) => next.delete(e.rel_path));
      } else {
        filteredEntries.forEach((e) => next.add(e.rel_path));
      }
      return next;
    });
  };

  const openFileDiffTab = (relPath: string) => {
    setOpenFileTabs((prev) => (prev.includes(relPath) ? prev : [...prev, relPath]));
    setActiveTab(relPath);
  };

  const closeFileDiffTab = async (relPath: string) => {
    if (dirtyTabs.has(relPath)) {
      const ok = await useExplorerStore.getState().confirmAction({
        title: 'Đóng tab tệp',
        message: `Tệp "${customPairs[relPath]?.name ?? relPath}" đang có thay đổi chưa lưu. Bạn chắc chắn muốn đóng tab và hủy thay đổi?`,
        confirmLabel: 'Đóng tab',
        variant: 'warning',
      });
      if (!ok) return;
    }
    if (isCustomPairTabKey(relPath)) {
      setCustomPairs((prev) => {
        if (!(relPath in prev)) return prev;
        const next = { ...prev };
        delete next[relPath];
        return next;
      });
    }
    setDirtyTabs((prev) => {
      if (!prev.has(relPath)) return prev;
      const next = new Set(prev);
      next.delete(relPath);
      return next;
    });
    setOpenFileTabs((prev) => {
      const idx = prev.indexOf(relPath);
      const next = prev.filter((p) => p !== relPath);
      if (activeTab === relPath) {
        if (next.length === 0) setActiveTab('tree');
        else setActiveTab(next[Math.min(idx, next.length - 1)]);
      }
      return next;
    });
  };

  const handleFileSaved = async (relPath: string) => {
    if (!report || !isTauri()) return;
    if (isCustomPairTabKey(relPath)) {
      triggerRefresh();
      return;
    }
    const currentEntry = report.entries.find((ent) => ent.rel_path === relPath);
    try {
      const updated = await tauriApi.recheckDiffEntry(
        report.left_dir,
        report.right_dir,
        relPath,
        compareMode,
        currentEntry?.left_path ?? null,
        currentEntry?.right_path ?? null,
      );
      setReport((prev) => {
        if (!prev) return prev;
        const nextEntries = prev.entries.map((ent) =>
          ent.rel_path === relPath
            ? {
                ...updated,
                right_name: ent.right_name ?? updated.right_name,
                right_rel_path: ent.right_rel_path ?? updated.right_rel_path,
                fuzzy_score: ent.fuzzy_score ?? updated.fuzzy_score,
              }
            : ent,
        );
        return {
          ...prev,
          entries: nextEntries,
          summary: {
            ...prev.summary,
            total: nextEntries.length,
            identical: nextEntries.filter((x) => x.status === 'identical').length,
            modified: nextEntries.filter((x) => x.status === 'modified').length,
            left_only: nextEntries.filter((x) => x.status === 'left_only').length,
            right_only: nextEntries.filter((x) => x.status === 'right_only').length,
          },
        };
      });
      triggerRefresh();
    } catch {
      // Ignore recheck failure
    }
  };

  const executeSync = async (
    direction: 'left_to_right' | 'right_to_left',
    targetEntries: FolderDiffEntry[],
  ) => {
    if (!report || targetEntries.length === 0 || !isTauri()) return;
    const items: SyncDiffItem[] = [];
    for (const e of targetEntries) {
      if (direction === 'left_to_right' && e.left_path) {
        items.push({
          rel_path: e.rel_path,
          src_path: e.left_path,
          dst_path: e.right_path ?? joinWinPath(report.right_dir, e.rel_path),
        });
      } else if (direction === 'right_to_left' && e.right_path) {
        items.push({
          rel_path: e.rel_path,
          src_path: e.right_path,
          dst_path: e.left_path ?? joinWinPath(report.left_dir, e.rel_path),
        });
      }
    }

    if (items.length === 0) {
      pushToast('info', 'Không có tệp hợp lệ để đồng bộ theo hướng này');
      return;
    }

    const dirLabel = direction === 'left_to_right' ? 'Trái → Phải' : 'Phải → Trái';
    const confirmed = await useExplorerStore.getState().confirmAction({
      title: 'Đồng bộ tệp',
      message: `Đồng bộ ${items.length} tệp theo hướng ${dirLabel}? Các tệp trùng tên ở bên đích sẽ bị ghi đè.`,
      confirmLabel: 'Đồng bộ',
      variant: 'warning',
    });
    if (!confirmed) return;

    setSyncing(true);
    try {
      const res = await tauriApi.syncDiffFiles(items);
      if (res.succeeded.length > 0) {
        pushToast('success', `Đã đồng bộ ${res.succeeded.length} tệp (${dirLabel})`);
        const syncedSet = new Set(res.succeeded);
        setReport((prev) => {
          if (!prev) return prev;
          const nextEntries: FolderDiffEntry[] = prev.entries.map((ent) => {
            if (!syncedSet.has(ent.rel_path)) return ent;
            const leftPath = ent.left_path ?? joinWinPath(prev.left_dir, ent.rel_path);
            const rightPath = ent.right_path ?? joinWinPath(prev.right_dir, ent.rel_path);
            const srcSize =
              direction === 'left_to_right' ? ent.left_size : ent.right_size;
            const srcMod =
              direction === 'left_to_right'
                ? ent.left_modified_ms
                : ent.right_modified_ms;
            return {
              ...ent,
              status: 'identical' as const,
              left_path: leftPath,
              right_path: rightPath,
              left_size: srcSize,
              right_size: srcSize,
              left_modified_ms: srcMod,
              right_modified_ms: srcMod,
            };
          });
          const summary = {
            ...prev.summary,
            modified: nextEntries.filter((x) => x.status === 'modified').length,
            left_only: nextEntries.filter((x) => x.status === 'left_only').length,
            right_only: nextEntries.filter((x) => x.status === 'right_only').length,
            identical: nextEntries.filter((x) => x.status === 'identical').length,
          };
          return { ...prev, entries: nextEntries, summary };
        });
        triggerRefresh(report.left_dir);
        triggerRefresh(report.right_dir);
      }
      if (res.failed.length > 0) {
        pushToast('error', `Lỗi ${res.failed.length} tệp: ${res.failed[0][1]}`);
      }
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setSyncing(false);
    }
  };

  const openSmartSyncPreview = (mode: SmartSyncMode) => {
    setSmartSyncMenuOpen(false);
    if (!report) return;
    const ops = buildSmartSyncPlan(
      report.entries,
      report.left_dir,
      report.right_dir,
      mode,
    );
    if (ops.length === 0) {
      pushToast('info', 'Không có tệp nào cần đồng bộ theo chế độ này.');
      return;
    }
    setSyncPreviewMode(mode);
    setSyncPreviewOps(ops);
  };

  const handleExecuteSmartSync = async (selectedOps: PlannedSyncOp[]) => {
    if (!report || selectedOps.length === 0 || !isTauri()) return;
    const items: SyncDiffItem[] = selectedOps.map((op) => ({
      rel_path: op.rel_path,
      src_path: op.src_path ?? '',
      dst_path: op.dst_path,
      op: op.action === 'delete_recycle' ? 'delete' : 'copy',
    }));

    setSyncing(true);
    try {
      const res = await tauriApi.syncDiffFiles(items);
      if (res.succeeded.length > 0) {
        const succeededSet = new Set(res.succeeded);
        const opByRel = new Map(selectedOps.map((o) => [o.rel_path, o]));

        setReport((prev) => {
          if (!prev) return prev;
          const nextEntries: FolderDiffEntry[] = [];
          for (const ent of prev.entries) {
            if (!succeededSet.has(ent.rel_path)) {
              nextEntries.push(ent);
              continue;
            }
            const op = opByRel.get(ent.rel_path);
            if (op?.action === 'delete_recycle') {
              continue;
            }
            const leftPath = ent.left_path ?? joinWinPath(prev.left_dir, ent.rel_path);
            const rightPath = ent.right_path ?? joinWinPath(prev.right_dir, ent.rel_path);
            const isL2R = op?.direction === 'left_to_right';
            const srcSize = isL2R ? ent.left_size : ent.right_size;
            const srcMod = isL2R ? ent.left_modified_ms : ent.right_modified_ms;
            nextEntries.push({
              ...ent,
              status: 'identical',
              left_path: leftPath,
              right_path: rightPath,
              left_size: srcSize ?? ent.left_size ?? ent.right_size,
              right_size: srcSize ?? ent.right_size ?? ent.left_size,
              left_modified_ms: srcMod ?? ent.left_modified_ms,
              right_modified_ms: srcMod ?? ent.right_modified_ms,
            });
          }
          return {
            ...prev,
            entries: nextEntries,
            summary: {
              ...prev.summary,
              total: nextEntries.length,
              identical: nextEntries.filter((x) => x.status === 'identical').length,
              modified: nextEntries.filter((x) => x.status === 'modified').length,
              left_only: nextEntries.filter((x) => x.status === 'left_only').length,
              right_only: nextEntries.filter((x) => x.status === 'right_only').length,
            },
          };
        });

        setCheckedPaths(new Set());
        triggerRefresh();
        pushToast('success', `Đã đồng bộ thành công ${res.succeeded.length} mục.`);
      }
      if (res.failed.length > 0) {
        pushToast(
          'error',
          `Thất bại ${res.failed.length} mục: ${res.failed[0][0]} (${res.failed[0][1]})`,
        );
      }
      setSyncPreviewMode(null);
      setSyncPreviewOps([]);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setSyncing(false);
    }
  };

  const handleExportMarkdown = async () => {
    if (!report) return;
    const lines = [
      `# Báo cáo So sánh Thư mục (XExplorer)`,
      `- **Trái:** \`${report.left_dir}\``,
      `- **Phải:** \`${report.right_dir}\``,
      `- **Tổng:** ${report.summary.total} tệp | **Khác nhau:** ${report.summary.modified} | **Chỉ Trái:** ${report.summary.left_only} | **Chỉ Phải:** ${report.summary.right_only} | **Giống nhau:** ${report.summary.identical}`,
      ``,
      `| Trạng thái | Đường dẫn | Size Trái | Size Phải |`,
      `| --- | --- | ---: | ---: |`,
      ...report.entries
        .filter((e) => e.status !== 'identical')
        .map(
          (e) =>
            `| ${e.status} | \`${e.rel_path}\` | ${e.left_size != null ? formatBytes(e.left_size) : '—'} | ${e.right_size != null ? formatBytes(e.right_size) : '—'} |`,
        ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      pushToast('success', 'Đã copy báo cáo Diff (Markdown) vào Clipboard');
    } catch {
      pushToast('error', 'Không thể copy báo cáo vào Clipboard');
    }
  };

  return (
    <div
      onClick={(e) => {
        if (!embedded && e.target === e.currentTarget) handleCloseModal();
      }}
      className={
        embedded
          ? 'h-full w-full flex flex-col bg-[var(--bg-surface)] overflow-hidden'
          : `fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] ${
              isMaximized ? 'p-0' : 'p-3'
            }`
      }
    >
      <div
        className={
          embedded
            ? 'h-full w-full flex flex-col overflow-hidden'
            : `flex flex-col overflow-hidden shadow-2xl ${
                isMaximized
                  ? 'w-screen h-screen max-w-none rounded-none border-0'
                  : 'w-[96vw] max-w-[1600px] h-[92vh] rounded-xl border'
              }`
        }
        style={
          embedded
            ? undefined
            : {
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }
        }
      >
        {/* Modal Header */}
        <div
          className="shrink-0 px-4 py-2.5 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div
            onDoubleClick={() => setIsMaximized((v) => !v)}
            title="Double-click để phóng to / thu nhỏ"
            className="flex items-center gap-2 min-w-0 select-none cursor-pointer"
          >
            <FolderGit2 className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                So sánh Diff Thư mục giữa 2 Panel
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)] truncate">
                Cây thư mục 2 Panel song song • Double-click vào tệp để mở tab so sánh nội dung (hỗ trợ tiếng Nhật UTF-8 / Shift-JIS / UTF-16 / EUC-JP)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 relative shrink-0">
            <button
              type="button"
              onClick={() => setAiDrawerOpen((v) => !v)}
              title="Mở trợ lý AI phân tích Diff thư mục"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs cursor-pointer transition-colors ${
                aiDrawerOpen
                  ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                  : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Phân tích</span>
            </button>

            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              title="Lịch sử & Phiên đã lưu"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs cursor-pointer transition-colors ${
                historyOpen
                  ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                  : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Lịch sử ({folderDiffHistory.length})</span>
            </button>

            {historyOpen && (
              <div
                className="absolute right-0 top-full mt-1.5 w-[460px] max-w-[90vw] rounded-xl border shadow-2xl z-50 flex flex-col overflow-hidden"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <div
                  className="p-2.5 border-b space-y-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <form onSubmit={handleSaveCurrentPinned} className="flex gap-1.5">
                    <input
                      type="text"
                      value={saveSessionName}
                      onChange={(e) => setSaveSessionName(e.target.value)}
                      placeholder="Đặt tên phiên hiện tại (tùy chọn)..."
                      className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="submit"
                      className="flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--accent)] text-slate-950 text-xs font-semibold cursor-pointer hover:opacity-90 shrink-0"
                    >
                      <Pin className="w-3 h-3" />
                      <span>Lưu & Ghim</span>
                    </button>
                  </form>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder="Tìm trong lịch sử..."
                      className="w-full pl-7 pr-2 py-1 text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-[var(--border-subtle)]/40">
                  {folderDiffHistory
                    .filter((h) => {
                      const q = historySearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        (h.name?.toLowerCase().includes(q) ?? false) ||
                        h.leftDir.toLowerCase().includes(q) ||
                        h.rightDir.toLowerCase().includes(q)
                      );
                    })
                    .map((h) => (
                      <div
                        key={h.id}
                        onClick={() => handleLoadHistoryItem(h)}
                        className="px-3 py-2 hover:bg-[var(--bg-hover)] cursor-pointer flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            {h.pinned && (
                              <Pin className="w-3 h-3 text-amber-400 shrink-0" />
                            )}
                            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                              {h.name || `${h.leftDir.split(/[\\/]/).pop()} ↔ ${h.rightDir.split(/[\\/]/).pop()}`}
                            </span>
                            <span className="text-[10px] text-[var(--text-muted)] shrink-0 ml-auto">
                              {formatDateTime(h.lastComparedAt)}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-sky-400 truncate" title={h.leftDir}>
                            L: {h.leftDir}
                          </div>
                          <div className="text-[11px] font-mono text-emerald-400 truncate" title={h.rightDir}>
                            R: {h.rightDir}
                          </div>
                          {h.lastSummary && (
                            <div className="text-[10px] text-[var(--text-muted)]">
                              Tổng {h.lastSummary.total} • Khác {h.lastSummary.modified} • Trái {h.lastSummary.left_only} • Phải {h.lastSummary.right_only}
                            </div>
                          )}
                        </div>
                        <div
                          className="flex items-center gap-1 shrink-0 pt-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => togglePinFolderDiffHistory(h.id)}
                            title={h.pinned ? 'Bỏ ghim' : 'Ghim phiên này'}
                            className={`p-1 rounded hover:bg-[var(--bg-muted)] cursor-pointer ${
                              h.pinned ? 'text-amber-400' : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {h.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteFolderDiffHistory(h.id)}
                            title="Xóa mục này"
                            className="p-1 rounded hover:bg-[var(--bg-muted)] text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  {folderDiffHistory.length === 0 && (
                    <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                      Chưa có lịch sử so sánh nào
                    </div>
                  )}
                </div>

                {folderDiffHistory.some((h) => !h.pinned) && (
                  <div
                    className="px-3 py-2 border-t flex items-center justify-between bg-[var(--bg-app)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <span className="text-[10px] text-[var(--text-muted)]">
                      Mục đã ghim sẽ được giữ lại
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await useExplorerStore.getState().confirmAction({
                          title: 'Xóa lịch sử so sánh',
                          message: 'Xóa toàn bộ lịch sử chưa ghim?',
                          confirmLabel: 'Xóa lịch sử',
                          variant: 'danger',
                        });
                        if (ok) {
                          clearFolderDiffHistory(false);
                        }
                      }}
                      className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Xóa tất cả</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setIsMaximized((v) => !v)}
              title={isMaximized ? 'Thu nhỏ cửa sổ' : 'Phóng to toàn màn hình'}
              className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              {isMaximized ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>

            {!embedded && (
              <button
                type="button"
                onClick={handleCloseModal}
                title="Đóng và trở về màn hình chính (Esc)"
                aria-label="Đóng So sánh Thư mục"
                className="p-1.5 rounded hover:bg-rose-500/15 text-[var(--text-secondary)] hover:text-rose-400 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Folder Controls */}
        <div
          className="shrink-0 px-4 py-2.5 border-b space-y-2"
          style={{
            backgroundColor: 'var(--bg-app)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-2">
            <div className="flex-1 flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-sky-400 shrink-0 w-10">Trái:</span>
              <input
                type="text"
                value={leftDir}
                onChange={(e) => setLeftDir(e.target.value)}
                placeholder="Đường dẫn thư mục bên Trái..."
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => pickDirectory('left')}
                title="Chọn thư mục Trái"
                className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setLeftDir(rightDir);
                setRightDir(leftDir);
              }}
              title="Hoán đổi Trái ↔ Phải"
              className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </button>

            <div className="flex-1 flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-emerald-400 shrink-0 w-10">Phải:</span>
              <input
                type="text"
                value={rightDir}
                onChange={(e) => setRightDir(e.target.value)}
                placeholder="Đường dẫn thư mục bên Phải..."
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => pickDirectory('right')}
                title="Chọn thư mục Phải"
                className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            </div>

            {scanning ? (
              <button
                type="button"
                onClick={handleCancelCompare}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-rose-500 text-white text-xs font-medium cursor-pointer hover:opacity-90 shrink-0"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Dừng</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRunCompare}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[var(--accent)] text-slate-950 text-xs font-semibold cursor-pointer hover:opacity-90 shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                <span>So sánh</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-[var(--text-secondary)]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={recursive}
                  onChange={(e) => setRecursive(e.target.checked)}
                />
                <span>Đệ quy thư mục con</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ignoreWhitespace}
                  onChange={(e) => setIgnoreWhitespace(e.target.checked)}
                />
                <span>Bỏ qua khoảng trắng</span>
              </label>
              <label
                className="flex items-center gap-1.5 cursor-pointer"
                title="Tự động ghép cặp tệp có tên hoặc thư mục cha tương đối giống nhau (VD: JUCETF1\\HINCD_FF1.vb ↔ JUCETU1\\HINCD_FU1.Vb)"
              >
                <input
                  type="checkbox"
                  checked={fuzzyMatchNames}
                  onChange={(e) => setFuzzyMatchNames(e.target.checked)}
                />
                <span>So sánh tên tương đối</span>
              </label>
              <div className="relative flex items-center gap-1">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ignoreCommonDirs}
                    onChange={(e) => setIgnoreCommonDirs(e.target.checked)}
                  />
                  <span>Bỏ qua ({folderDiffIgnorePatterns.length})</span>
                </label>
                <button
                  type="button"
                  onClick={() => setIgnoreOpen((v) => !v)}
                  title="Cấu hình danh sách thư mục / tệp bỏ qua (bin, obj, *.pdb...)"
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] cursor-pointer ${
                    ignoreOpen
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>Cấu hình</span>
                </button>

                {ignoreOpen && (
                  <div
                    className="absolute left-0 top-full mt-1.5 w-[420px] max-w-[90vw] rounded-xl border shadow-2xl z-50 p-3 space-y-2.5"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        Danh sách thư mục / tệp bỏ qua
                      </span>
                      <button
                        type="button"
                        onClick={() => setIgnoreOpen(false)}
                        className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const added = newIgnoreInput
                          .split(/[,;\n]+/)
                          .map((s) => s.trim())
                          .filter(Boolean);
                        if (added.length === 0) return;
                        setFolderDiffIgnorePatterns([...folderDiffIgnorePatterns, ...added]);
                        setNewIgnoreInput('');
                      }}
                      className="flex gap-1.5"
                    >
                      <input
                        type="text"
                        value={newIgnoreInput}
                        onChange={(e) => setNewIgnoreInput(e.target.value)}
                        placeholder="VD: bin, obj, .vs, *.pdb, *.user..."
                        className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                      />
                      <button
                        type="submit"
                        className="flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--accent)] text-slate-950 text-xs font-semibold cursor-pointer hover:opacity-90 shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Thêm</span>
                      </button>
                    </form>

                    <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto py-0.5">
                      {folderDiffIgnorePatterns.length === 0 ? (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Chưa có mục nào (không bỏ qua gì)
                        </span>
                      ) : (
                        folderDiffIgnorePatterns.map((pat) => (
                          <span
                            key={pat}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-muted)] border border-[var(--border-subtle)] text-[11px] font-mono text-[var(--text-primary)]"
                          >
                            <span>{pat}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setFolderDiffIgnorePatterns(
                                  folderDiffIgnorePatterns.filter((x) => x !== pat),
                                )
                              }
                              title={`Xóa "${pat}"`}
                              className="text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))
                      )}
                    </div>

                    <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5">
                      <div className="text-[10px] text-[var(--text-muted)]">
                        Thêm nhanh Preset (không phân biệt hoa/thường):
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {IGNORE_PRESETS.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setFolderDiffIgnorePatterns([
                                ...folderDiffIgnorePatterns,
                                ...preset.patterns,
                              ])
                            }
                            className="px-2 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-primary)] cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={resetFolderDiffIgnorePatterns}
                          title="Khôi phục danh sách mặc định"
                          className="ml-auto flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Mặc định</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeHidden}
                  onChange={(e) => setIncludeHidden(e.target.checked)}
                />
                <span>File ẩn</span>
              </label>
              <select
                value={compareMode}
                onChange={(e) => setCompareMode(e.target.value as 'content' | 'quick')}
                className="px-2 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs"
              >
                <option value="content">So sánh nội dung (Byte-by-Byte)</option>
                <option value="quick">So sánh nhanh (Size + Ngày sửa)</option>
              </select>
            </div>

            {scanning && progress && (
              <div className="flex items-center gap-2 text-[11px] text-[var(--accent)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>
                  Đã quét {progress.scanned} | Đã đối chiếu {progress.compared}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Beyond Compare Style Session Tabs */}
        {report && (
          <div
            className="shrink-0 px-3 pt-1.5 border-b flex items-center gap-1 overflow-x-auto"
            style={{
              backgroundColor: 'var(--bg-muted)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              onClick={() => setActiveTab('tree')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-t-md text-xs border-x border-t cursor-pointer shrink-0 transition-colors ${
                activeTab === 'tree'
                  ? 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--accent)] font-semibold'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <FolderTree className="w-3.5 h-3.5" />
              <span>Cây thư mục ({report.summary.total})</span>
            </button>

            {openFileTabs.map((relPath) => {
              const customEntry = customPairs[relPath];
              const entry = customEntry ?? report.entries.find((e) => e.rel_path === relPath);
              const fileName = customEntry
                ? customEntry.name
                : entry?.right_name && entry.right_name !== entry.name
                  ? `${entry.name} ↔ ${entry.right_name}`
                  : relPath.split('/').pop() || relPath;
              const isActive = activeTab === relPath;
              return (
                <div
                  key={relPath}
                  onClick={() => setActiveTab(relPath)}
                  title={
                    customEntry
                      ? `${customEntry.left_path || ''}\n↔\n${customEntry.right_path || ''}`
                      : entry?.right_rel_path
                        ? `${relPath}\n↔\n${entry.right_rel_path}`
                        : relPath
                  }
                  className={`flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-t-md text-xs border-x border-t cursor-pointer shrink-0 max-w-[240px] transition-colors ${
                    isActive
                      ? 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)] font-medium'
                      : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {customEntry ? (
                    <Link2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  ) : entry ? (
                    renderFileIcon(
                      {
                        name: entry.name,
                        path: entry.left_path || entry.right_path || entry.rel_path,
                        extension: entry.extension,
                        is_dir: false,
                        is_symlink: false,
                        size: 0,
                        modified_ms: 0,
                        created_ms: 0,
                        is_hidden: false,
                        is_system: false,
                        is_readonly: false,
                      },
                      'w-3.5 h-3.5',
                    )
                  ) : (
                    <FileDiff className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">
                    {dirtyTabs.has(relPath) ? `● ${fileName}` : fileName}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeFileDiffTab(relPath);
                    }}
                    className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Active Tab Body + Integrated AI Drawer */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <div className="flex-1 min-w-0 flex flex-col min-h-0">
        {!report ? (
          <div className="flex-1 min-h-0 overflow-auto flex flex-col items-center justify-center p-6 gap-5">
            <div className="flex flex-col items-center text-xs text-[var(--text-muted)] gap-2">
              <FolderGit2 className="w-10 h-10 opacity-30" />
              <p>
                Nhấn <strong>So sánh</strong> để đối chiếu cây thư mục 2 Panel
              </p>
            </div>

            {folderDiffHistory.length > 0 && (
              <div
                className="w-full max-w-3xl rounded-xl border overflow-hidden"
                style={{
                  backgroundColor: 'var(--bg-app)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div
                  className="px-3.5 py-2 border-b flex items-center justify-between text-xs"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                    <History className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>So sánh gần đây & Đã ghim</span>
                  </div>
                  {folderDiffHistory.some((h) => !h.pinned) && (
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await useExplorerStore.getState().confirmAction({
                          title: 'Xóa lịch sử so sánh',
                          message: 'Xóa toàn bộ lịch sử chưa ghim?',
                          confirmLabel: 'Xóa lịch sử',
                          variant: 'danger',
                        });
                        if (ok) {
                          clearFolderDiffHistory(false);
                        }
                      }}
                      className="text-[11px] text-rose-400 hover:underline cursor-pointer"
                    >
                      Xóa lịch sử
                    </button>
                  )}
                </div>
                <div className="divide-y divide-[var(--border-subtle)]/40 max-h-64 overflow-y-auto">
                  {folderDiffHistory.slice(0, 8).map((h) => (
                    <div
                      key={h.id}
                      onClick={() => handleLoadHistoryItem(h)}
                      className="px-3.5 py-2 hover:bg-[var(--bg-hover)] cursor-pointer flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 text-xs">
                          {h.pinned && (
                            <Pin className="w-3 h-3 text-amber-400 shrink-0" />
                          )}
                          <span className="font-medium text-[var(--text-primary)] truncate">
                            {h.name || `${h.leftDir.split(/[\\/]/).pop()} ↔ ${h.rightDir.split(/[\\/]/).pop()}`}
                          </span>
                          {h.lastSummary && (
                            <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                              ({h.lastSummary.modified} khác, {h.lastSummary.left_only} trái, {h.lastSummary.right_only} phải)
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-[var(--text-secondary)] truncate">
                          {h.leftDir}  ↔  {h.rightDir}
                        </div>
                      </div>
                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => togglePinFolderDiffHistory(h.id)}
                          title={h.pinned ? 'Bỏ ghim' : 'Ghim'}
                          className={`p-1 rounded hover:bg-[var(--bg-muted)] cursor-pointer ${
                            h.pinned ? 'text-amber-400' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {h.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteFolderDiffHistory(h.id)}
                          title="Xóa"
                          className="p-1 rounded hover:bg-[var(--bg-muted)] text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : activeTab === 'tree' ? (
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Filter & Batch Sync Bar */}
            <div
              className="shrink-0 px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `Tất cả (${report.summary.total})` },
                    { id: 'modified', label: `Khác nhau (${report.summary.modified})` },
                    { id: 'left_only', label: `Chỉ Trái (${report.summary.left_only})` },
                    { id: 'right_only', label: `Chỉ Phải (${report.summary.right_only})` },
                    { id: 'identical', label: `Giống nhau (${report.summary.identical})` },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setStatusFilter(pill.id)}
                    className={`px-2.5 py-1 rounded-full border text-[11px] cursor-pointer transition-colors ${
                      statusFilter === pill.id
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                        : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => setExpandedFolders(new Set(collectAllFolderPaths(treeRoots)))}
                  title="Mở rộng toàn bộ cây thư mục"
                  className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer ml-1"
                >
                  <ChevronsUpDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedFolders(new Set())}
                  title="Thu gọn toàn bộ cây thư mục"
                  className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                >
                  <ChevronsDownUp className="w-3.5 h-3.5" />
                </button>

                <span className="text-[11px] text-[var(--text-muted)] ml-1">
                  ({report.summary.duration_ms} ms)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    ref={fileFilterInputRef}
                    type="text"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder={
                      filterScope === 'name'
                        ? 'Lọc tên file (VD: *.vb, !*.designer.vb)...'
                        : 'Lọc đường dẫn (VD: Orders/*)...'
                    }
                    title="Lọc theo tên file hoặc đường dẫn (Ctrl+F). Hỗ trợ wildcard *, ?, nhiều mẫu cách bởi dấu phẩy và loại trừ bằng !"
                    className="pl-7 pr-6 py-1 text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] w-56 focus:outline-none focus:border-[var(--accent)]"
                  />
                  {searchText && (
                    <button
                      type="button"
                      onClick={() => setSearchText('')}
                      title="Xóa bộ lọc tên file"
                      aria-label="Xóa bộ lọc tên file"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setFilterScope((s) => (s === 'name' ? 'path' : 'name'))}
                  title={
                    filterScope === 'name'
                      ? 'Đang lọc theo Tên file (click để chuyển sang Đường dẫn)'
                      : 'Đang lọc theo Đường dẫn (click để chuyển sang Tên file)'
                  }
                  className="px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {filterScope === 'name' ? 'Tên file' : 'Đường dẫn'}
                </button>

                {(searchText.trim() || selectedExt) && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-mono tabular-nums">
                    {filteredEntries.length}/{report.summary.total}
                  </span>
                )}

                {topExtensions.length > 1 && (
                  <div className="flex items-center gap-1">
                    {topExtensions.map(({ ext, count }) => {
                      const active = selectedExt === ext;
                      return (
                        <button
                          key={ext}
                          type="button"
                          onClick={() => setSelectedExt(active ? null : ext)}
                          title={`Lọc nhanh tệp .${ext}`}
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer transition-colors ${
                            active
                              ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-semibold'
                              : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          .{ext} ({count})
                        </button>
                      );
                    })}
                  </div>
                )}

                <button
                  type="button"
                  disabled={!checkedPairCandidate}
                  onClick={() => {
                    if (checkedPairCandidate) {
                      openCustomPairTab(checkedPairCandidate.left, checkedPairCandidate.right);
                    }
                  }}
                  title={
                    checkedPairCandidate
                      ? `So sánh ${checkedPairCandidate.left.name} ↔ ${checkedPairCandidate.right.name} (Alt+P)`
                      : 'Tick chọn 1 tệp bên Trái và 1 tệp bên Phải để so sánh khác tên (Alt+P)'
                  }
                  className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
                    checkedPairCandidate
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                      : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <Link2 className="w-3 h-3" />
                  <span>So sánh cặp (Alt+P)</span>
                </button>

                <button
                  type="button"
                  disabled={checkedEntries.length === 0 || syncing}
                  onClick={() => executeSync('left_to_right', checkedEntries)}
                  className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-40 text-[11px] cursor-pointer"
                >
                  <span>Copy Trái</span>
                  <ArrowRight className="w-3 h-3" />
                  <span>Phải ({checkedEntries.length})</span>
                </button>

                <button
                  type="button"
                  disabled={checkedEntries.length === 0 || syncing}
                  onClick={() => executeSync('right_to_left', checkedEntries)}
                  className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-40 text-[11px] cursor-pointer"
                >
                  <span>Phải</span>
                  <ArrowLeft className="w-3 h-3" />
                  <span>Trái ({checkedEntries.length})</span>
                </button>

                <div className="relative">
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => setSmartSyncMenuOpen((v) => !v)}
                    title="Đồng bộ thông minh (Mirror / Update Newer) có xem trước"
                    className="flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--accent-cta)]/50 bg-[var(--accent-cta-soft)] text-[var(--accent-cta)] hover:opacity-90 disabled:opacity-40 text-[11px] font-semibold cursor-pointer"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    <span>Đồng bộ thông minh</span>
                    <ChevronDown className="w-3 h-3" />
                  </button>

                  {smartSyncMenuOpen && (
                    <div
                      className="absolute right-0 top-full mt-1 w-80 rounded-lg border shadow-2xl z-40 p-1.5 space-y-1"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                      }}
                    >
                      {(Object.keys(SMART_SYNC_MODE_INFO) as SmartSyncMode[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => openSmartSyncPreview(m)}
                          className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                        >
                          <div className="text-xs font-semibold text-[var(--text-primary)]">
                            {SMART_SYNC_MODE_INFO[m].label}
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)] leading-snug">
                            {SMART_SYNC_MODE_INFO[m].description}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={scanning}
                  onClick={handleRunCompare}
                  title="Quét lại toàn bộ 2 thư mục (Reload)"
                  className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-40 text-[11px] cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
                  <span>Reload</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportMarkdown}
                  title="Copy báo cáo diff dạng Markdown"
                  className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[11px] cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Báo cáo .md</span>
                </button>
              </div>
            </div>

            {pairingSource && (
              <div
                className="shrink-0 px-4 py-1.5 border-b flex items-center justify-between gap-2 text-xs bg-violet-500/12 border-violet-500/35 text-violet-200"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Link2 className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  <span className="truncate">
                    Đang ghép cặp với bên{' '}
                    <strong>{pairingSource.side === 'left' ? 'Trái' : 'Phải'}</strong>:{' '}
                    <code className="px-1 py-0.5 rounded bg-black/25 font-mono text-[11px]">
                      {pairingSource.entry.name}
                    </code>{' '}
                    — Click vào 1 tệp bên{' '}
                    <strong>{pairingSource.side === 'left' ? 'Phải' : 'Trái'}</strong> để mở so sánh
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPairingSource(null)}
                  className="px-2 py-0.5 rounded border border-violet-400/40 bg-black/20 hover:bg-black/35 text-[11px] cursor-pointer shrink-0"
                >
                  Hủy (Esc)
                </button>
              </div>
            )}

            {/* Dual-Panel Tree Table Header */}
            <div
              className="shrink-0 grid items-center text-[11px] font-semibold text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-muted)]/60"
              style={{ gridTemplateColumns: 'minmax(0,1fr) 72px minmax(0,1fr)' }}
            >
              {/* Left Header */}
              <div
                className="grid items-center px-2 py-1.5"
                style={{ gridTemplateColumns: '24px minmax(140px,1fr) 78px 124px' }}
              >
                <input
                  type="checkbox"
                  checked={
                    filteredEntries.length > 0 &&
                    filteredEntries.every((e) => checkedPaths.has(e.rel_path))
                  }
                  onChange={handleToggleAllVisible}
                />
                <span className="text-sky-400">Tên (Panel Trái)</span>
                <span className="text-right pr-2">Kích thước</span>
                <span>Ngày sửa</span>
              </div>

              {/* Center Header */}
              <div className="h-full flex items-center justify-center border-x border-[var(--border-subtle)] py-1.5">
                Diff
              </div>

              {/* Right Header */}
              <div
                className="grid items-center px-2 py-1.5"
                style={{ gridTemplateColumns: 'minmax(140px,1fr) 78px 124px' }}
              >
                <span className="text-emerald-400">Tên (Panel Phải)</span>
                <span className="text-right pr-2">Kích thước</span>
                <span>Ngày sửa</span>
              </div>
            </div>

            {/* Virtualized Dual-Panel Tree Rows */}
            <div ref={tableScrollRef} className="flex-1 min-h-0 overflow-auto">
              {flatRows.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                  Không có tệp hoặc thư mục nào khớp bộ lọc hiện tại
                </div>
              ) : (
                <div
                  style={{
                    height: `${rowVirtualizer.getTotalSize()}px`,
                    width: '100%',
                    position: 'relative',
                  }}
                >
                  {rowVirtualizer.getVirtualItems().map((vRow) => {
                    const row = flatRows[vRow.index];
                    if (!row) return null;

                    if (row.kind === 'folder') {
                      const folder = row.node;
                      const rowKey = `dir:${folder.folderPath}`;
                      const isExpanded = expandedFolders.has(folder.folderPath);
                      const isSelected = selectedRowKey === rowKey;
                      const checkedCount = folder.descendantRelPaths.filter((p) =>
                        checkedPaths.has(p),
                      ).length;
                      const allChecked =
                        folder.descendantRelPaths.length > 0 &&
                        checkedCount === folder.descendantRelPaths.length;
                      const indeterminate =
                        checkedCount > 0 &&
                        checkedCount < folder.descendantRelPaths.length;

                      return (
                        <div
                          key={rowKey}
                          onClick={() => setSelectedRowKey(rowKey)}
                          onDoubleClick={() => toggleFolderExpand(folder.folderPath)}
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            width: '100%',
                            height: `${vRow.size}px`,
                            transform: `translateY(${vRow.start}px)`,
                            gridTemplateColumns: 'minmax(0,1fr) 72px minmax(0,1fr)',
                          }}
                          className={`group grid items-center text-xs border-b border-[var(--border-subtle)]/35 cursor-pointer select-none ${
                            isSelected
                              ? 'bg-[var(--accent-soft)]'
                              : 'hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          {/* Left Folder Cell */}
                          <div
                            className={`h-full grid items-center px-2 ${
                              !folder.hasLeft ? 'bg-[var(--bg-muted)]/20' : ''
                            }`}
                            style={{ gridTemplateColumns: '24px minmax(140px,1fr) 78px 124px' }}
                          >
                            <IndeterminateCheckbox
                              checked={allChecked}
                              indeterminate={indeterminate}
                              onChange={() => toggleFolderChecked(folder)}
                            />
                            {folder.hasLeft ? (
                              <>
                                <div
                                  className="flex items-center gap-1 min-w-0 pr-2"
                                  style={{ paddingLeft: `${row.depth * 18}px` }}
                                >
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleFolderExpand(folder.folderPath);
                                    }}
                                    className="p-0.5 rounded hover:bg-[var(--bg-muted)] text-[var(--text-secondary)] cursor-pointer shrink-0"
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    ) : (
                                      <ChevronRight className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <WinFolderIcon
                                    className="w-4 h-4 shrink-0"
                                    variant={folderIconVariant(folder, 'left')}
                                  />
                                  <span
                                    className={`truncate font-medium ${
                                      !folder.hasRight
                                        ? 'text-violet-300'
                                        : 'text-[var(--text-primary)]'
                                    }`}
                                    title={folder.folderPath}
                                  >
                                    {folder.name}
                                  </span>
                                </div>
                                <span className="text-right pr-2 text-[11px] tabular-nums text-[var(--text-muted)]">
                                  {folder.leftSize > 0 ? formatBytes(folder.leftSize) : ''}
                                </span>
                                <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
                                  {folder.leftModifiedMs
                                    ? formatDateTime(folder.leftModifiedMs)
                                    : ''}
                                </span>
                              </>
                            ) : (
                              <>
                                <span />
                                <span />
                                <span />
                              </>
                            )}
                          </div>

                          {/* Center Diff Column */}
                          <div className="h-full flex items-center justify-center border-x border-[var(--border-subtle)] text-xs">
                            {centerDiffSymbol(folder.status)}
                          </div>

                          {/* Right Folder Cell */}
                          <div
                            className={`h-full grid items-center px-2 ${
                              !folder.hasRight ? 'bg-[var(--bg-muted)]/20' : ''
                            }`}
                            style={{ gridTemplateColumns: 'minmax(140px,1fr) 78px 124px' }}
                          >
                            {folder.hasRight ? (
                              <>
                                <div
                                  className="flex items-center gap-1 min-w-0 pr-2"
                                  style={{ paddingLeft: `${row.depth * 18}px` }}
                                >
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleFolderExpand(folder.folderPath);
                                    }}
                                    className="p-0.5 rounded hover:bg-[var(--bg-muted)] text-[var(--text-secondary)] cursor-pointer shrink-0"
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    ) : (
                                      <ChevronRight className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <WinFolderIcon
                                    className="w-4 h-4 shrink-0"
                                    variant={folderIconVariant(folder, 'right')}
                                  />
                                  <span
                                    className={`truncate font-medium ${
                                      !folder.hasLeft
                                        ? 'text-violet-300'
                                        : 'text-[var(--text-primary)]'
                                    }`}
                                    title={folder.folderPath}
                                  >
                                    {folder.name}
                                  </span>
                                </div>
                                <span className="text-right pr-2 text-[11px] tabular-nums text-[var(--text-muted)]">
                                  {folder.rightSize > 0 ? formatBytes(folder.rightSize) : ''}
                                </span>
                                <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
                                  {folder.rightModifiedMs
                                    ? formatDateTime(folder.rightModifiedMs)
                                    : ''}
                                </span>
                              </>
                            ) : (
                              <>
                                <span />
                                <span />
                                <span />
                              </>
                            )}
                          </div>
                        </div>
                      );
                    }

                    const item = row.node.entry;
                    const rowKey = `file:${item.rel_path}`;
                    const isSelected = selectedRowKey === rowKey;
                    const isChecked = checkedPaths.has(item.rel_path);

                    const isModified = item.status === 'modified';
                    const leftNewer =
                      isModified &&
                      (item.left_modified_ms ?? 0) >= (item.right_modified_ms ?? 0);
                    const rightNewer =
                      isModified &&
                      (item.right_modified_ms ?? 0) >= (item.left_modified_ms ?? 0);

                    const leftTextColor =
                      item.status === 'left_only'
                        ? 'text-violet-300'
                        : leftNewer
                          ? 'text-rose-400 font-medium'
                          : isModified
                            ? 'text-[var(--text-secondary)]'
                            : 'text-[var(--text-primary)]';

                    const rightTextColor =
                      item.status === 'right_only'
                        ? 'text-violet-300'
                        : rightNewer
                          ? 'text-rose-400 font-medium'
                          : isModified
                            ? 'text-[var(--text-secondary)]'
                            : 'text-[var(--text-primary)]';

                    const fileIconEntry = {
                      name: item.name,
                      path: item.left_path || item.right_path || item.rel_path,
                      extension: item.extension,
                      is_dir: false,
                      is_symlink: false,
                      size: item.left_size ?? item.right_size ?? 0,
                      modified_ms:
                        item.left_modified_ms ?? item.right_modified_ms ?? 0,
                      created_ms: 0,
                      is_hidden: false,
                      is_system: false,
                      is_readonly: false,
                    };

                    const isPairingValidTarget = pairingSource
                      ? pairingSource.side === 'left'
                        ? Boolean(item.right_path)
                        : Boolean(item.left_path)
                      : false;

                    return (
                      <div
                        key={rowKey}
                        onClick={() => {
                          if (pairingSource) {
                            if (pairingSource.side === 'left' && item.right_path) {
                              openCustomPairTab(pairingSource.entry, item);
                            } else if (pairingSource.side === 'right' && item.left_path) {
                              openCustomPairTab(item, pairingSource.entry);
                            } else {
                              pushToast(
                                'info',
                                `Vui lòng chọn 1 tệp có tồn tại ở bên ${
                                  pairingSource.side === 'left' ? 'Phải' : 'Trái'
                                }`,
                              );
                            }
                            return;
                          }
                          setSelectedRowKey(rowKey);
                        }}
                        onDoubleClick={() => {
                          if (!pairingSource) openFileDiffTab(item.rel_path);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !pairingSource) openFileDiffTab(item.rel_path);
                        }}
                        tabIndex={0}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          height: `${vRow.size}px`,
                          transform: `translateY(${vRow.start}px)`,
                          gridTemplateColumns: 'minmax(0,1fr) 72px minmax(0,1fr)',
                        }}
                        className={`group grid items-center text-xs border-b border-[var(--border-subtle)]/30 cursor-pointer select-none focus:outline-none ${
                          pairingSource?.entry.rel_path === item.rel_path
                            ? 'bg-violet-500/20'
                            : isPairingValidTarget
                              ? 'hover:bg-violet-500/15'
                              : isSelected
                                ? 'bg-[var(--accent-soft)]'
                                : 'hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {/* Left File Cell */}
                        <div
                          className={`h-full grid items-center px-2 ${
                            !item.left_path ? 'bg-[var(--bg-muted)]/20' : ''
                          }`}
                          style={{ gridTemplateColumns: '24px minmax(140px,1fr) 78px 124px' }}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() =>
                              setCheckedPaths((prev) => {
                                const next = new Set(prev);
                                if (next.has(item.rel_path)) next.delete(item.rel_path);
                                else next.add(item.rel_path);
                                return next;
                              })
                            }
                          />
                          {item.left_path ? (
                            <>
                              <div
                                className="flex items-center gap-1.5 min-w-0 pr-2"
                                style={{ paddingLeft: `${row.depth * 18 + 18}px` }}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-[1px] shrink-0 ${
                                    item.status === 'left_only'
                                      ? 'bg-violet-400'
                                      : leftNewer
                                        ? 'bg-rose-500'
                                        : isModified
                                          ? 'bg-[var(--text-muted)]'
                                          : 'bg-transparent'
                                  }`}
                                />
                                {renderFileIcon(fileIconEntry, 'w-3.5 h-3.5')}
                                <span
                                  className={`truncate ${leftTextColor}`}
                                  title={item.left_path}
                                >
                                  {row.node.name}
                                </span>
                              </div>
                              <span
                                className={`text-right pr-2 text-[11px] tabular-nums ${
                                  leftNewer ? 'text-rose-400' : 'text-[var(--text-secondary)]'
                                }`}
                              >
                                {item.left_size != null ? formatBytes(item.left_size) : ''}
                              </span>
                              <span
                                className={`text-[11px] tabular-nums ${
                                  leftNewer ? 'text-rose-400' : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {item.left_modified_ms
                                  ? formatDateTime(item.left_modified_ms)
                                  : ''}
                              </span>
                            </>
                          ) : (
                            <>
                              <span />
                              <span />
                              <span />
                            </>
                          )}
                        </div>

                        {/* Center Diff & Quick Sync Column */}
                        <div
                          className="h-full flex items-center justify-center gap-1 border-x border-[var(--border-subtle)] text-xs"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="group-hover:hidden">
                            {centerDiffSymbol(item.status)}
                          </span>
                          <div className="hidden group-hover:flex items-center gap-0.5">
                            {item.left_path && item.status !== 'identical' && (
                              <button
                                type="button"
                                disabled={syncing}
                                title="Copy Trái → Phải"
                                onClick={() => executeSync('left_to_right', [item])}
                                className="p-0.5 rounded hover:bg-[var(--bg-muted)] text-sky-400 cursor-pointer"
                              >
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              title="Mở tab Diff"
                              onClick={() => openFileDiffTab(item.rel_path)}
                              className="p-0.5 rounded hover:bg-[var(--bg-muted)] text-[var(--accent)] cursor-pointer"
                            >
                              <FileDiff className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title="Ghép cặp so sánh với tệp khác tên..."
                              onClick={() => {
                                const sourceSide: 'left' | 'right' = item.left_path ? 'left' : 'right';
                                setPairingSource({ side: sourceSide, entry: item });
                              }}
                              className="p-0.5 rounded hover:bg-[var(--bg-muted)] text-violet-400 cursor-pointer"
                            >
                              <Link2 className="w-3 h-3" />
                            </button>
                            {item.right_path && item.status !== 'identical' && (
                              <button
                                type="button"
                                disabled={syncing}
                                title="Copy Phải → Trái"
                                onClick={() => executeSync('right_to_left', [item])}
                                className="p-0.5 rounded hover:bg-[var(--bg-muted)] text-emerald-400 cursor-pointer"
                              >
                                <ArrowLeft className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Right File Cell */}
                        <div
                          className={`h-full grid items-center px-2 ${
                            !item.right_path ? 'bg-[var(--bg-muted)]/20' : ''
                          }`}
                          style={{ gridTemplateColumns: 'minmax(140px,1fr) 78px 124px' }}
                        >
                          {item.right_path ? (
                            <>
                              <div
                                className="flex items-center gap-1.5 min-w-0 pr-2"
                                style={{ paddingLeft: `${row.depth * 18 + 18}px` }}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-[1px] shrink-0 ${
                                    item.status === 'right_only'
                                      ? 'bg-violet-400'
                                      : rightNewer
                                        ? 'bg-rose-500'
                                        : isModified
                                          ? 'bg-[var(--text-muted)]'
                                          : 'bg-transparent'
                                  }`}
                                />
                                {renderFileIcon(fileIconEntry, 'w-3.5 h-3.5')}
                                <span
                                  className={`truncate ${rightTextColor}`}
                                  title={item.right_path}
                                >
                                  {item.right_name ?? row.node.name}
                                </span>
                                {item.fuzzy_score != null && (
                                  <span
                                    title={`Ghép tên tương đối (~${item.fuzzy_score}%): ${item.rel_path} ↔ ${item.right_rel_path ?? item.rel_path}`}
                                    className="px-1 py-0.2 rounded bg-violet-500/15 border border-violet-500/35 text-[10px] text-violet-300 font-mono shrink-0"
                                  >
                                    ≈
                                  </span>
                                )}
                              </div>
                              <span
                                className={`text-right pr-2 text-[11px] tabular-nums ${
                                  rightNewer ? 'text-rose-400' : 'text-[var(--text-secondary)]'
                                }`}
                              >
                                {item.right_size != null ? formatBytes(item.right_size) : ''}
                              </span>
                              <span
                                className={`text-[11px] tabular-nums ${
                                  rightNewer ? 'text-rose-400' : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {item.right_modified_ms
                                  ? formatDateTime(item.right_modified_ms)
                                  : ''}
                              </span>
                            </>
                          ) : (
                            <>
                              <span />
                              <span />
                              <span />
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0">
            <FileDiffViewer
              entry={activeFileEntry}
              leftDir={report?.left_dir || leftDir}
              rightDir={report?.right_dir || rightDir}
              ignoreWhitespace={ignoreWhitespace}
              onBackToTree={() => setActiveTab('tree')}
              onAskAi={(lp, rp) => {
                setAiFileTarget({
                  relPath: isCustomPairTabKey(activeFileEntry?.rel_path || '')
                    ? activeFileEntry!.name
                    : activeFileEntry?.rel_path || lp.split(/[\\/]/).pop() || 'file',
                  leftPath: lp,
                  rightPath: rp,
                  triggerId: Date.now(),
                });
                setAiDrawerOpen(true);
              }}
              onFileSaved={handleFileSaved}
              onDirtyChange={handleDirtyChange}
            />
          </div>
        )}
          </div>
          {aiDrawerOpen && (
            <FolderDiffAiDrawer
              report={report}
              checkedEntries={checkedEntries}
              ignoreWhitespace={ignoreWhitespace}
              fileTarget={aiFileTarget}
              onClearFileTarget={() => setAiFileTarget(null)}
              onClose={() => setAiDrawerOpen(false)}
            />
          )}
        </div>
      </div>

      <SyncPreviewModal
        open={syncPreviewMode !== null}
        mode={syncPreviewMode}
        ops={syncPreviewOps}
        running={syncing}
        onClose={() => {
          setSyncPreviewMode(null);
          setSyncPreviewOps([]);
        }}
        onConfirm={handleExecuteSmartSync}
      />
    </div>
  );
};
