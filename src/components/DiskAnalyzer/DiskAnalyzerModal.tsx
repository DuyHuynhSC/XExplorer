import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  HardDrive,
  Loader2,
  Lock,
  PieChart,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  CleanupCategory,
  CleanupProgress,
  DiskAnalysisProgress,
  DiskAnalysisReport,
  DriveInfo,
} from '../../types/explorer';
import { formatBytes, formatDateTime, getParentPath } from '../../utils/format';
import { findPane, genId } from '../../utils/layoutTree';
import { MarkdownPreview } from '../Preview/MarkdownPreview';

type AnalyzerTab = 'cleanup' | 'largest' | 'folders';

interface CleanupLogEntry {
  id: string;
  time: string;
  level: string;
  action: string;
  message: string;
  path: string;
}

const CATEGORY_COLORS: Record<string, string> = {
  video: '#F43F5E',
  archive: '#F59E0B',
  installer: '#A855F7',
  image: '#38BDF8',
  code: '#22C55E',
  audio: '#EC4899',
  document: '#60A5FA',
  other: '#64748B',
};

export const DiskAnalyzerModal: React.FC<{ embedded?: boolean }> = ({
  embedded = false,
}) => {
  const {
    diskAnalyzerOpen,
    diskAnalyzerPath,
    closeDiskAnalyzer,
    layoutTree,
    activePaneId,
    navigateTab,
    pushToast,
    triggerRefresh,
    aiConfig,
    openAiSettings,
  } = useExplorerStore();

  const [activeTab, setActiveTab] = useState<AnalyzerTab>('cleanup');
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [targetPath, setTargetPath] = useState(diskAnalyzerPath || 'C:\\');
  const [historyStack, setHistoryStack] = useState<string[]>([]);

  // Cleanup Suggestions state
  const [cleanupLoading, setCleanupLoading] = useState(false);
  const [categories, setCategories] = useState<CleanupCategory[]>([]);
  const [expandedCats, setExpandedCats] = useState<Record<string, boolean>>({});

  // Deep Disk Analysis state
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<DiskAnalysisProgress | null>(null);
  const [report, setReport] = useState<DiskAnalysisReport | null>(null);
  const activeAnalysisIdRef = useRef<string | null>(null);

  // Selection & Cleanup Execution
  const [selectedMap, setSelectedMap] = useState<Record<string, number>>({});
  const [permanentDelete, setPermanentDelete] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [cleanupProgress, setCleanupProgress] = useState<CleanupProgress | null>(null);
  const [cleanupLogs, setCleanupLogs] = useState<CleanupLogEntry[]>([]);
  const [cleanupLogExpanded, setCleanupLogExpanded] = useState(true);
  const activeCleanupIdRef = useRef<string | null>(null);
  const logBottomRef = useRef<HTMLDivElement | null>(null);

  // AI Advisor state
  const [aiAdviceTarget, setAiAdviceTarget] = useState<string | null>(null);
  const [aiAdviceText, setAiAdviceText] = useState('');
  const [aiAdvising, setAiAdvising] = useState(false);
  const activeAiReqRef = useRef<string | null>(null);

  useEffect(() => {
    if (diskAnalyzerOpen) {
      setTargetPath(diskAnalyzerPath || 'C:\\');
      setHistoryStack([]);
    }
  }, [diskAnalyzerOpen, diskAnalyzerPath]);

  const loadDrives = useCallback(() => {
    if (!isTauri()) return;
    tauriApi.getDrives().then(setDrives).catch(() => {});
  }, []);

  const loadCleanupSuggestions = useCallback(async () => {
    if (!isTauri()) return;
    setCleanupLoading(true);
    try {
      const res = await tauriApi.scanCCleanupSuggestions();
      setCategories(res);
      const nextExpanded: Record<string, boolean> = {};
      for (const c of res) {
        if (c.safety === 'safe') nextExpanded[c.id] = true;
      }
      setExpandedCats(nextExpanded);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setCleanupLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    if (!diskAnalyzerOpen) return;
    loadDrives();
    loadCleanupSuggestions();
  }, [diskAnalyzerOpen, loadDrives, loadCleanupSuggestions]);

  useEffect(() => {
    if (!diskAnalyzerOpen || !isTauri()) return;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onDiskAnalysisProgress((p) => {
        if (p.analysis_id === activeAnalysisIdRef.current) {
          setProgress(p);
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [diskAnalyzerOpen]);

  const appendCleanupLog = useCallback(
    (level: string, action: string, message: string, path = '') => {
      const now = new Date();
      const time = now.toLocaleTimeString('vi-VN', { hour12: false });
      setCleanupLogs((prev) => {
        const next = [
          ...prev,
          { id: genId('clog'), time, level, action, message, path },
        ];
        return next.length > 200 ? next.slice(next.length - 200) : next;
      });
    },
    [],
  );

  useEffect(() => {
    if (!diskAnalyzerOpen || !isTauri()) return;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onCleanupProgress((p) => {
        if (p.cleanup_id !== activeCleanupIdRef.current) return;
        setCleanupProgress(p);
        appendCleanupLog(p.level, p.action, p.message, p.current_path);
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [diskAnalyzerOpen, appendCleanupLog]);

  useEffect(() => {
    if (cleanupLogExpanded && cleanupLogs.length > 0) {
      logBottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [cleanupLogs.length, cleanupLogExpanded]);

  useEffect(() => {
    if (!diskAnalyzerOpen || !isTauri()) return;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onAiStreamChunk((chunk) => {
        if (chunk.request_id !== activeAiReqRef.current) return;
        if (chunk.delta) setAiAdviceText((prev) => prev + chunk.delta);
        if (chunk.error) pushToast('error', chunk.error);
        if (chunk.done) setAiAdvising(false);
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [diskAnalyzerOpen, pushToast]);

  const askAiAboutItem = async (path: string, sizeBytes: number) => {
    if (!isTauri()) return;
    if (!aiConfig.model.trim()) {
      openAiSettings();
      return;
    }
    const reqId = genId('aiadv');
    activeAiReqRef.current = reqId;
    setAiAdviceTarget(path);
    setAiAdviceText('');
    setAiAdvising(true);
    try {
      await tauriApi.aiAdviseDiskItem(reqId, aiConfig, path, sizeBytes);
    } catch (err) {
      pushToast('error', String(err));
      setAiAdvising(false);
    }
  };

  const runDeepAnalysis = useCallback(
    async (pathToScan: string, pushHistory = false) => {
      if (!isTauri()) return;
      if (activeAnalysisIdRef.current) {
        tauriApi.cancelDiskAnalysis(activeAnalysisIdRef.current).catch(() => {});
      }
      if (pushHistory && targetPath !== pathToScan) {
        setHistoryStack((prev) => [...prev, targetPath]);
      }
      setTargetPath(pathToScan);
      const aid = genId('disk');
      activeAnalysisIdRef.current = aid;
      setAnalyzing(true);
      setProgress({
        analysis_id: aid,
        scanned_files: 0,
        scanned_bytes: 0,
        current_path: pathToScan,
        done: false,
        error: null,
      });

      try {
        const rep = await tauriApi.startDiskAnalysis(aid, pathToScan);
        if (activeAnalysisIdRef.current === aid) {
          setReport(rep);
        }
      } catch (err) {
        pushToast('error', String(err));
      } finally {
        if (activeAnalysisIdRef.current === aid) {
          setAnalyzing(false);
        }
      }
    },
    [targetPath, pushToast],
  );

  const stopDeepAnalysis = () => {
    if (activeAnalysisIdRef.current && isTauri()) {
      tauriApi.cancelDiskAnalysis(activeAnalysisIdRef.current).catch(() => {});
      setAnalyzing(false);
    }
  };

  const toggleSelectPath = (path: string, size: number) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (path in next) delete next[path];
      else next[path] = size;
      return next;
    });
  };

  const selectAllSafeSuggestions = () => {
    const next: Record<string, number> = { ...selectedMap };
    for (const cat of categories) {
      if (cat.safety === 'safe') {
        for (const item of cat.items) {
          next[item.path] = item.size;
        }
      }
    }
    setSelectedMap(next);
  };

  const selectedEntries = useMemo(() => Object.entries(selectedMap), [selectedMap]);
  const selectedTotalBytes = useMemo(
    () => selectedEntries.reduce((acc, [, sz]) => acc + sz, 0),
    [selectedEntries],
  );

  const totalSafeBytes = useMemo(
    () =>
      categories
        .filter((c) => c.safety === 'safe')
        .reduce((acc, c) => acc + c.total_bytes, 0),
    [categories],
  );

  const totalReviewBytes = useMemo(
    () =>
      categories
        .filter((c) => c.safety === 'review')
        .reduce((acc, c) => acc + c.total_bytes, 0),
    [categories],
  );

  const handleCloseModal = useCallback(() => {
    if (isTauri()) {
      if (activeAnalysisIdRef.current) {
        tauriApi.cancelDiskAnalysis(activeAnalysisIdRef.current).catch(() => {});
      }
      if (activeCleanupIdRef.current && cleaning) {
        tauriApi.cancelCleanup(activeCleanupIdRef.current).catch(() => {});
      }
      if (activeAiReqRef.current && aiAdvising) {
        tauriApi.aiCancelStream(activeAiReqRef.current).catch(() => {});
      }
    }
    setAnalyzing(false);
    setAiAdvising(false);
    closeDiskAnalyzer();
  }, [cleaning, aiAdvising, closeDiskAnalyzer]);

  const openInActiveExplorerTab = (dirPath: string) => {
    const pane = findPane(layoutTree, activePaneId);
    const tab = pane?.tabs.find((t) => t.id === pane.activeTabId);
    if (pane && tab) {
      navigateTab(pane.id, tab.id, dirPath);
      handleCloseModal();
    }
  };

  const stopCleanup = () => {
    if (activeCleanupIdRef.current && isTauri()) {
      appendCleanupLog('warn', 'info', 'Đang gửi yêu cầu dừng dọn dẹp...');
      tauriApi.cancelCleanup(activeCleanupIdRef.current).catch(() => {});
    }
  };

  const handleCleanup = async () => {
    if (selectedEntries.length === 0 || !isTauri()) return;
    const msg = permanentDelete
      ? `Bạn chắc chắn muốn XÓA VĨNH VIỄN ${selectedEntries.length} mục (~${formatBytes(selectedTotalBytes)})? Không thể hoàn tác!`
      : `Chuyển ${selectedEntries.length} mục (~${formatBytes(selectedTotalBytes)}) vào Recycle Bin?`;
    const ok = await useExplorerStore.getState().confirmAction({
      title: permanentDelete ? 'Xóa vĩnh viễn dữ liệu' : 'Chuyển vào Recycle Bin',
      message: msg,
      confirmLabel: permanentDelete ? 'Xóa vĩnh viễn' : 'Dọn dẹp',
      variant: permanentDelete ? 'danger' : 'warning',
    });
    if (!ok) return;

    const cid = genId('clean');
    activeCleanupIdRef.current = cid;
    setCleanupLogs([]);
    setCleanupProgress({
      cleanup_id: cid,
      phase: 'preparing',
      action: 'scan',
      current_path: '',
      completed: 0,
      total: selectedEntries.length,
      deleted_count: 0,
      freed_bytes: 0,
      skipped_count: 0,
      message: `Bắt đầu dọn dẹp ${selectedEntries.length} mục (${
        permanentDelete ? 'Xóa vĩnh viễn' : 'Recycle Bin'
      })...`,
      level: 'info',
      done: false,
    });
    setCleanupLogExpanded(true);
    appendCleanupLog(
      'info',
      'info',
      `Bắt đầu dọn dẹp ${selectedEntries.length} mục (chế độ: ${
        permanentDelete ? 'Xóa vĩnh viễn' : 'Recycle Bin'
      })`,
    );

    setCleaning(true);
    try {
      const paths = selectedEntries.map(([p]) => p);
      const res = await tauriApi.cleanupDiskItems(cid, paths, permanentDelete);
      if (res.cancelled) {
        pushToast(
          'info',
          `Đã dừng dọn dẹp: xử lý ${res.deleted_count} mục (${formatBytes(res.freed_bytes)}).`,
        );
      } else if (res.freed_bytes > 0) {
        pushToast(
          'success',
          `Đã giải phóng ${formatBytes(res.freed_bytes)} (${res.deleted_count} mục)${
            res.skipped.length > 0 ? ` • Bỏ qua ${res.skipped.length} mục đang khóa` : ''
          }`,
        );
      } else if (res.skipped.length > 0) {
        pushToast('info', `Không thể xóa ${res.skipped.length} mục (đang được sử dụng hoặc bảo vệ).`);
      }

      if (res.skipped.length > 0) {
        for (const s of res.skipped.slice(0, 15)) {
          appendCleanupLog('warn', 'skip', 'Mục bị bỏ qua', s);
        }
        if (res.skipped.length > 15) {
          appendCleanupLog(
            'warn',
            'skip',
            `...và còn ${res.skipped.length - 15} mục bị bỏ qua khác.`,
          );
        }
      }

      setSelectedMap({});
      appendCleanupLog(
        'info',
        'scan',
        'Đang cập nhật dung lượng ổ đĩa & làm mới gợi ý dọn dẹp...',
      );
      loadDrives();
      await loadCleanupSuggestions();
      triggerRefresh();
      if (report) {
        appendCleanupLog('info', 'scan', `Đang chạy lại phân tích sâu (${targetPath})...`);
        runDeepAnalysis(targetPath, false);
      }
      appendCleanupLog('success', 'info', 'Hoàn tất quy trình dọn dẹp.');
    } catch (err) {
      appendCleanupLog('error', 'info', `Lỗi dọn dẹp: ${String(err)}`);
      pushToast('error', String(err));
    } finally {
      setCleaning(false);
    }
  };

  if (!embedded && !diskAnalyzerOpen) return null;

  return (
    <div
      className={
        embedded
          ? 'h-full w-full flex flex-col bg-[var(--bg-surface)] overflow-hidden'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4'
      }
    >
      <div
        className={
          embedded
            ? 'h-full w-full flex flex-col overflow-hidden'
            : 'w-[92vw] max-w-5xl h-[86vh] rounded-xl border shadow-2xl flex flex-col overflow-hidden'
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
        {/* Header */}
        <div
          className="shrink-0 px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <PieChart className="w-5 h-5 text-[var(--accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Phân tích Dung lượng & Gợi ý Dọn dẹp
              </h2>
              <p className="text-[0.6875rem] text-[var(--text-secondary)]">
                Tìm tệp chiếm nhiều dung lượng, cache Node.js/Dev/Windows và giải phóng an toàn
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={targetPath}
              onChange={(e) => {
                setTargetPath(e.target.value);
                setHistoryStack([]);
              }}
              className="h-8 px-2 rounded text-xs font-mono-tabular bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            >
              {drives.map((d) => (
                <option key={d.mount_point} value={d.mount_point}>
                  {d.name} — Trống {formatBytes(d.available_bytes)}
                </option>
              ))}
              {!drives.some((d) => d.mount_point === targetPath) && (
                <option value={targetPath}>{targetPath}</option>
              )}
            </select>

            {analyzing ? (
              <button
                type="button"
                onClick={stopDeepAnalysis}
                className="h-8 px-3 rounded text-xs font-medium bg-[var(--destructive-soft)] border border-[var(--destructive)] text-[var(--destructive)] flex items-center gap-1.5 cursor-pointer"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <Square className="w-3 h-3 fill-current" />
                <span>Dừng quét</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'cleanup') setActiveTab('largest');
                  runDeepAnalysis(targetPath, false);
                }}
                className="h-8 px-3 rounded text-xs font-semibold bg-[var(--accent)] text-slate-950 hover:opacity-90 flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Phân tích sâu ({targetPath})</span>
              </button>
            )}

            {!embedded && (
              <button
                type="button"
                onClick={handleCloseModal}
                aria-label="Đóng"
                className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div
          className="shrink-0 px-4 pt-2 border-b flex items-center justify-between"
          style={{
            backgroundColor: 'var(--bg-app)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('cleanup')}
              className={`px-3 py-1.5 text-xs font-medium rounded-t border-b-2 cursor-pointer transition-colors flex items-center gap-1.5 ${
                activeTab === 'cleanup'
                  ? 'border-[var(--accent-cta)] text-[var(--accent-cta)] bg-[var(--bg-surface)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Gợi ý dọn dẹp Ổ C
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('largest')}
              className={`px-3 py-1.5 text-xs font-medium rounded-t border-b-2 cursor-pointer transition-colors flex items-center gap-1.5 ${
                activeTab === 'largest'
                  ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-surface)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              Top File lớn nhất {report ? `(${report.largest_files.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('folders')}
              className={`px-3 py-1.5 text-xs font-medium rounded-t border-b-2 cursor-pointer transition-colors flex items-center gap-1.5 ${
                activeTab === 'folders'
                  ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-surface)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <PieChart className="w-3.5 h-3.5" />
              Phân tích Thư mục & Định dạng
            </button>
          </div>

          {analyzing && progress && (
            <div className="text-[0.6875rem] font-mono-tabular text-[var(--text-secondary)] pb-1.5 truncate max-w-sm">
              Đã quét {progress.scanned_files.toLocaleString()} file ({formatBytes(progress.scanned_bytes)})
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4">
          {aiAdviceTarget && (
            <div className="mb-4 p-3 rounded-lg border border-[var(--accent)]/50 bg-[var(--bg-app)] space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--accent)] min-w-0">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">AI Tư vấn: {aiAdviceTarget}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {aiAdvising && (
                    <button
                      type="button"
                      onClick={() => {
                        if (activeAiReqRef.current) {
                          tauriApi.aiCancelStream(activeAiReqRef.current).catch(() => {});
                          setAiAdvising(false);
                        }
                      }}
                      className="px-2 py-0.5 rounded bg-[var(--destructive-soft)] text-[var(--destructive)] cursor-pointer text-[0.6875rem]"
                    >
                      Dừng
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setAiAdviceTarget(null)}
                    className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <MarkdownPreview
                content={aiAdviceText || 'Đang phân tích...'}
                filePath={aiAdviceTarget}
              />
            </div>
          )}
          {activeTab === 'cleanup' ? (
            <div className="space-y-3">
              {/* Summary banner */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                  <div className="text-[0.6875rem] text-[var(--text-secondary)]">
                    An toàn xóa ngay (Temp & Cache)
                  </div>
                  <div className="text-lg font-bold font-mono-tabular text-[var(--accent-cta)] mt-0.5">
                    {formatBytes(totalSafeBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                  <div className="text-[0.6875rem] text-[var(--text-secondary)]">
                    Cần xem xét (Downloads / Bộ cài)
                  </div>
                  <div className="text-lg font-bold font-mono-tabular text-[var(--warning)] mt-0.5">
                    {formatBytes(totalReviewBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[0.6875rem] text-[var(--text-secondary)]">Thao tác nhanh</div>
                    <button
                      type="button"
                      onClick={selectAllSafeSuggestions}
                      disabled={totalSafeBytes === 0}
                      className="mt-1 px-2.5 py-1 rounded text-xs font-medium bg-[var(--accent-cta-soft)] text-[var(--accent-cta)] border border-[var(--accent-cta)]/40 hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      Chọn tất cả mục An toàn
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={loadCleanupSuggestions}
                    title="Quét lại gợi ý"
                    className="p-2 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 ${cleanupLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {cleanupLoading && categories.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                  Đang quét cache Windows, Node.js, Dev Tools, Trình duyệt & Downloads...
                </div>
              ) : categories.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                  Không tìm thấy cache hoặc tệp rác đáng kể nào.
                </div>
              ) : (
                <div className="space-y-2">
                  {categories.map((cat) => {
                    const isOpen = Boolean(expandedCats[cat.id]);
                    const isSafe = cat.safety === 'safe';
                    return (
                      <div
                        key={cat.id}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden"
                      >
                        <div
                          onClick={() =>
                            setExpandedCats((prev) => ({ ...prev, [cat.id]: !isOpen }))
                          }
                          className="px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)] cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {isOpen ? (
                              <ChevronDown className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" />
                            ) : (
                              <ChevronRight className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" />
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold truncate">{cat.title}</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[0.625rem] font-medium ${
                                    isSafe
                                      ? 'bg-[var(--accent-cta-soft)] text-[var(--accent-cta)]'
                                      : 'bg-amber-500/15 text-amber-400'
                                  }`}
                                >
                                  {isSafe ? 'An toàn' : 'Xem xét'}
                                </span>
                              </div>
                              <div className="text-[0.6875rem] text-[var(--text-secondary)] truncate">
                                {cat.description}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-xs font-bold font-mono-tabular text-[var(--text-primary)]">
                              {formatBytes(cat.total_bytes)}
                            </div>
                            <div className="text-[0.625rem] font-mono-tabular text-[var(--text-muted)]">
                              {cat.file_count.toLocaleString()} tệp
                            </div>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="border-t border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
                            {cat.items.map((item) => {
                              const checked = item.path in selectedMap;
                              return (
                                <div
                                  key={item.path}
                                  className="px-3 py-2 flex items-center justify-between gap-3 text-xs hover:bg-[var(--bg-hover)]/50"
                                >
                                  <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleSelectPath(item.path, item.size)}
                                      className="accent-[var(--accent)] cursor-pointer"
                                    />
                                    <div className="min-w-0">
                                      <div className="font-medium truncate">{item.name}</div>
                                      <div className="text-[0.6875rem] font-mono-tabular text-[var(--text-muted)] truncate">
                                        {item.path}
                                      </div>
                                    </div>
                                  </label>

                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="font-mono-tabular font-semibold">
                                      {formatBytes(item.size)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const dir = item.is_dir
                                          ? item.path
                                          : getParentPath(item.path) || targetPath;
                                        openInActiveExplorerTab(dir);
                                      }}
                                      title="Mở thư mục trong XExplorer"
                                      className="p-1 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                    >
                                      <FolderOpen className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : !report ? (
            <div className="h-full flex flex-col items-center justify-center text-center gap-3 py-12">
              <PieChart className="w-10 h-10 text-[var(--accent)] opacity-60" />
              <div className="text-xs text-[var(--text-secondary)] max-w-md">
                Nhấn nút <strong>Phân tích sâu ({targetPath})</strong> ở góc trên bên phải để quét toàn bộ thư mục con, tìm Top 100 tệp chiếm dung lượng lớn nhất và phân bổ theo định dạng.
              </div>
              <button
                type="button"
                onClick={() => runDeepAnalysis(targetPath, false)}
                className="px-4 py-2 rounded-md text-xs font-semibold bg-[var(--accent)] text-slate-950 hover:opacity-90 cursor-pointer"
              >
                Bắt đầu quét {targetPath}
              </button>
            </div>
          ) : activeTab === 'largest' ? (
            <div className="space-y-2">
              <div className="text-[0.6875rem] text-[var(--text-secondary)] flex items-center justify-between">
                <span>
                  Tổng đã quét: <strong className="text-[var(--text-primary)]">{formatBytes(report.total_bytes)}</strong> ({report.total_files.toLocaleString()} tệp)
                </span>
                <span>Các tệp hệ thống quan trọng được khóa bảo vệ tự động</span>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] overflow-hidden">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr
                      className="text-left text-[0.6875rem] uppercase tracking-wider text-[var(--text-secondary)] border-b border-[var(--border-subtle)]"
                      style={{ backgroundColor: 'var(--bg-app)' }}
                    >
                      <th className="p-2 w-8"></th>
                      <th className="p-2">Tên tệp & Đường dẫn</th>
                      <th className="p-2 w-24">Mức độ</th>
                      <th className="p-2 w-28 text-right">Dung lượng</th>
                      <th className="p-2 w-32">Ngày sửa</th>
                      <th className="p-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {report.largest_files.map((file) => {
                      const isProtected = file.safety === 'protected';
                      const isSafe = file.safety === 'safe';
                      const checked = file.path in selectedMap;
                      return (
                        <tr key={file.path} className="hover:bg-[var(--bg-hover)]/60">
                          <td className="p-2 text-center">
                            {isProtected ? (
                              <Lock
                                className="w-3.5 h-3.5 text-[var(--text-muted)] mx-auto"
                                aria-label="Được bảo vệ"
                              />
                            ) : (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSelectPath(file.path, file.size)}
                                className="accent-[var(--accent)] cursor-pointer"
                              />
                            )}
                          </td>
                          <td className="p-2 max-w-md">
                            <div className="font-medium truncate" title={file.name}>
                              {file.name}
                            </div>
                            <div
                              className="text-[0.6875rem] font-mono-tabular text-[var(--text-muted)] truncate"
                              title={`${file.path} — ${file.reason}`}
                            >
                              {file.path}
                            </div>
                          </td>
                          <td className="p-2">
                            {isProtected ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[0.625rem] bg-[var(--bg-muted)] text-[var(--text-muted)]">
                                <Lock className="w-2.5 h-2.5" /> Hệ thống
                              </span>
                            ) : isSafe ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[0.625rem] bg-[var(--accent-cta-soft)] text-[var(--accent-cta)]">
                                <ShieldCheck className="w-2.5 h-2.5" /> An toàn
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[0.625rem] bg-amber-500/15 text-amber-400">
                                <AlertTriangle className="w-2.5 h-2.5" /> Xem xét
                              </span>
                            )}
                          </td>
                          <td className="p-2 text-right font-mono-tabular font-semibold">
                            {formatBytes(file.size)}
                          </td>
                          <td className="p-2 font-mono-tabular text-[0.6875rem] text-[var(--text-secondary)]">
                            {formatDateTime(file.modified_ms)}
                          </td>
                          <td className="p-2 text-center">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => askAiAboutItem(file.path, file.size)}
                                title="Hỏi AI tệp này là gì & có nên xóa không"
                                className="p-1 rounded hover:bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const dir = getParentPath(file.path);
                                  if (dir) openInActiveExplorerTab(dir);
                                }}
                                title="Mở thư mục chứa tệp"
                                className="p-1 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] cursor-pointer"
                              >
                                <FolderOpen className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Category Breakdown */}
              <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">Phân bổ theo loại tệp ({report.root_path})</span>
                  <span className="font-mono-tabular text-[var(--text-secondary)]">
                    Tổng {formatBytes(report.total_bytes)}
                  </span>
                </div>
                <div className="h-3 w-full rounded-full overflow-hidden flex bg-[var(--bg-muted)]">
                  {report.category_breakdown.map((cat) => (
                    <div
                      key={cat.category}
                      title={`${cat.label}: ${formatBytes(cat.bytes)} (${cat.percentage}%)`}
                      style={{
                        width: `${Math.max(cat.percentage, 0.5)}%`,
                        backgroundColor: CATEGORY_COLORS[cat.category] || '#64748B',
                      }}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[0.6875rem]">
                  {report.category_breakdown.map((cat) => (
                    <div key={cat.category} className="flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{
                          backgroundColor: CATEGORY_COLORS[cat.category] || '#64748B',
                        }}
                      />
                      <span className="text-[var(--text-primary)]">{cat.label}:</span>
                      <span className="font-mono-tabular text-[var(--text-secondary)]">
                        {formatBytes(cat.bytes)} ({cat.percentage}%)
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Folder Drill-down */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs">
                    {historyStack.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const prev = historyStack[historyStack.length - 1];
                          setHistoryStack((s) => s.slice(0, -1));
                          runDeepAnalysis(prev, false);
                        }}
                        className="px-2 py-1 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-xs cursor-pointer"
                      >
                        ← Quay lại
                      </button>
                    )}
                    <span className="font-mono-tabular text-[var(--text-secondary)]">
                      {report.root_path}
                    </span>
                  </div>
                  <span className="text-[0.6875rem] text-[var(--text-muted)]">
                    Click vào thư mục để phân tích sâu bên trong
                  </span>
                </div>

                <div className="rounded-lg border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] bg-[var(--bg-app)]">
                  {report.top_folders.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                      Không có thư mục con.
                    </div>
                  ) : (
                    report.top_folders.map((folder) => (
                      <div
                        key={folder.path}
                        className="px-3 py-2 flex items-center gap-3 hover:bg-[var(--bg-hover)]/60 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => runDeepAnalysis(folder.path, true)}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-medium truncate">{folder.name}</span>
                            <span className="font-mono-tabular text-[var(--text-secondary)] shrink-0 ml-2">
                              {formatBytes(folder.size)} ({folder.percentage}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[var(--bg-muted)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[var(--accent)]"
                              style={{ width: `${Math.min(100, folder.percentage)}%` }}
                            />
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => askAiAboutItem(folder.path, folder.size)}
                          title="Hỏi AI thư mục này là gì & có an toàn xóa không"
                          className="p-1.5 rounded hover:bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer shrink-0"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openInActiveExplorerTab(folder.path)}
                          title="Mở trong tab XExplorer"
                          className="p-1.5 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] cursor-pointer shrink-0"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Cleanup Real-time Progress & Log Panel */}
        {(cleaning || cleanupLogs.length > 0) && (
          <div
            className="shrink-0 border-t px-4 py-2 space-y-1.5"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                {cleaning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
                ) : cleanupProgress?.phase === 'cancelled' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent-cta)] shrink-0" />
                )}
                <Terminal className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                <span className="font-semibold text-[var(--text-primary)]">
                  {cleaning ? 'Đang thực thi dọn dẹp' : 'Nhật ký dọn dẹp'}
                </span>
                {cleanupProgress && (
                  <span className="text-[0.6875rem] font-mono-tabular text-[var(--text-secondary)] truncate">
                    • {cleanupProgress.completed}/{cleanupProgress.total} mục • Đã xóa{' '}
                    {cleanupProgress.deleted_count} ({formatBytes(cleanupProgress.freed_bytes)})
                    {cleanupProgress.skipped_count > 0
                      ? ` • Bỏ qua ${cleanupProgress.skipped_count}`
                      : ''}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setCleanupLogExpanded((v) => !v)}
                  className="px-2 py-0.5 rounded text-[0.6875rem] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer flex items-center gap-1"
                >
                  {cleanupLogExpanded ? (
                    <>
                      <ChevronDown className="w-3 h-3" />
                      Thu gọn
                    </>
                  ) : (
                    <>
                      <ChevronRight className="w-3 h-3" />
                      Xem log ({cleanupLogs.length})
                    </>
                  )}
                </button>
                {!cleaning && (
                  <button
                    type="button"
                    onClick={() => {
                      setCleanupLogs([]);
                      setCleanupProgress(null);
                    }}
                    title="Đóng nhật ký"
                    className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {cleanupProgress && cleanupProgress.total > 0 && (
              <div className="h-1 w-full rounded-full bg-[var(--bg-muted)] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-150"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((cleanupProgress.completed / cleanupProgress.total) * 100),
                    )}%`,
                    backgroundColor:
                      cleanupProgress.phase === 'cancelled'
                        ? '#f59e0b'
                        : 'var(--accent-cta)',
                  }}
                />
              </div>
            )}

            {cleaning && cleanupProgress && (
              <div
                className="px-2.5 py-1 rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[0.6875rem] font-mono-tabular flex items-center gap-2 min-w-0"
                title={cleanupProgress.current_path || cleanupProgress.message}
              >
                <span className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-semibold shrink-0">
                  {cleanupProgress.action}
                </span>
                <span className="text-[var(--text-primary)] truncate">
                  {cleanupProgress.message}
                </span>
                {cleanupProgress.current_path && (
                  <span className="text-[var(--text-muted)] truncate ml-auto">
                    {cleanupProgress.current_path}
                  </span>
                )}
              </div>
            )}

            {cleanupLogExpanded && (
              <div className="max-h-32 overflow-y-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 space-y-0.5 font-mono-tabular text-[0.6875rem]">
                {cleanupLogs.map((log) => (
                  <div key={log.id} className="flex items-start gap-2 leading-snug">
                    <span className="text-[var(--text-muted)] shrink-0">[{log.time}]</span>
                    <span
                      className={`shrink-0 font-semibold ${
                        log.level === 'error'
                          ? 'text-[var(--destructive)]'
                          : log.level === 'warn'
                            ? 'text-amber-400'
                            : log.level === 'success'
                              ? 'text-[var(--accent-cta)]'
                              : 'text-[var(--accent)]'
                      }`}
                    >
                      [{log.action}]
                    </span>
                    <span className="text-[var(--text-primary)] break-all">
                      {log.message}
                      {log.path ? (
                        <span className="text-[var(--text-muted)]"> — {log.path}</span>
                      ) : null}
                    </span>
                  </div>
                ))}
                <div ref={logBottomRef} />
              </div>
            )}
          </div>
        )}

        {/* Footer Action Bar */}
        <div
          className="shrink-0 px-4 py-2.5 border-t flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{
            backgroundColor: 'var(--bg-app)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-4">
            <span>
              Đã chọn: <strong>{selectedEntries.length}</strong> mục (
              <strong className="font-mono-tabular text-[var(--accent)]">
                {formatBytes(selectedTotalBytes)}
              </strong>
              )
            </span>
            <label className="flex items-center gap-1.5 text-[0.6875rem] text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={permanentDelete}
                onChange={(e) => setPermanentDelete(e.target.checked)}
                className="accent-[var(--destructive)]"
              />
              <span>Xóa vĩnh viễn (không qua Recycle Bin)</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            {cleaning && (
              <button
                type="button"
                onClick={stopCleanup}
                className="px-3 py-1.5 rounded font-medium bg-[var(--destructive-soft)] border border-[var(--destructive)] text-[var(--destructive)] hover:opacity-90 flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Dừng dọn dẹp</span>
              </button>
            )}
            {selectedEntries.length > 0 && !cleaning && (
              <button
                type="button"
                onClick={() => setSelectedMap({})}
                className="px-2.5 py-1.5 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              >
                Bỏ chọn
              </button>
            )}
            <button
              type="button"
              disabled={selectedEntries.length === 0 || cleaning}
              onClick={handleCleanup}
              className="px-3.5 py-1.5 rounded font-semibold bg-[var(--destructive)] text-white hover:opacity-90 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer disabled:cursor-default"
            >
              {cleaning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>
                Giải phóng {selectedTotalBytes > 0 ? formatBytes(selectedTotalBytes) : 'dung lượng'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
