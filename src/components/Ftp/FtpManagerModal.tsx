import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  HardDriveDownload,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Server,
  Settings2,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  FtpEncryptionMode,
  FtpFileCandidate,
  FtpFolderEntry,
  FtpProgressEvent,
  FtpRemoteEntry,
  FtpSiteProfile,
} from '../../types/explorer';
import { findPane } from '../../utils/layoutTree';

type ActiveTab = 'scan' | 'browse' | 'profiles' | 'folders';

interface LogLine {
  id: number;
  time: string;
  level: string;
  message: string;
}

const createBlankProfile = (index = 1): FtpSiteProfile => ({
  id: `ftp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  name: `FTP Site ${index}`,
  host: '',
  port: 21,
  encryption_mode: 'Plain',
  username: '',
  password: '',
  use_proxy: false,
  proxy_host: '',
  proxy_port: 8080,
  proxy_user: '',
  proxy_password: '',
  remote_paths: ['/'],
  remote_path_retention_days: {},
  retention_days: 1,
  exclude_patterns: '',
  include_extensions: '',
  min_file_size_mb: 0,
  enable_backup: true,
  local_backup_path: '',
});

export const FtpManagerModal: React.FC<{ embedded?: boolean }> = ({
  embedded = false,
}) => {
  const {
    ftpManagerOpen,
    closeFtpManager,
    pushToast,
    layoutTree,
    activePaneId,
    triggerRefresh,
  } = useExplorerStore();

  const [activeTab, setActiveTab] = useState<ActiveTab>('scan');
  const [profiles, setProfiles] = useState<FtpSiteProfile[]>([]);
  const [selectedProfileIds, setSelectedProfileIds] = useState<string[]>([]);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);

  // Scan & Cleanup state
  const [candidates, setCandidates] = useState<FtpFileCandidate[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [busyMode, setBusyMode] = useState<
    'idle' | 'scanning' | 'cleaning' | 'testing' | 'downloading'
  >('idle');
  const [progress, setProgress] = useState<FtpProgressEvent | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [logsExpanded, setLogsExpanded] = useState(true);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  // Browse & Download state
  const [browseProfileId, setBrowseProfileId] = useState<string | null>(null);
  const [browsePath, setBrowsePath] = useState('/');
  const [browsePathInput, setBrowsePathInput] = useState('/');
  const [browseEntries, setBrowseEntries] = useState<FtpRemoteEntry[]>([]);
  const [browseSelectedPaths, setBrowseSelectedPaths] = useState<string[]>([]);
  const [browseSearch, setBrowseSearch] = useState('');
  const [browseDestDir, setBrowseDestDir] = useState('');
  const [browseOverwrite, setBrowseOverwrite] = useState(true);
  const [browseLoading, setBrowseLoading] = useState(false);

  // Password eye toggles
  const [showFtpPass, setShowFtpPass] = useState(false);
  const [showProxyPass, setShowProxyPass] = useState(false);

  // Folder picker tree state
  const [pickerProfileId, setPickerProfileId] = useState<string | null>(null);
  const [treeChildren, setTreeChildren] = useState<Record<string, FtpFolderEntry[]>>({});
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({});
  const [loadingNodes, setLoadingNodes] = useState<Record<string, boolean>>({});
  const [newPathInput, setNewPathInput] = useState('');

  const logIdRef = useRef(1);
  const logsEndRef = useRef<HTMLDivElement | null>(null);

  const appendLog = (level: string, message: string) => {
    const now = new Date();
    const time = now.toTimeString().slice(0, 8);
    setLogs((prev) => [
      ...prev.slice(-300),
      { id: logIdRef.current++, time, level, message },
    ]);
  };

  useEffect(() => {
    if (!ftpManagerOpen) return;
    if (!isTauri()) return;
    tauriApi
      .loadFtpProfiles()
      .then((loaded) => {
        setProfiles(loaded);
        if (loaded.length > 0) {
          setSelectedProfileIds((prev) =>
            prev.length > 0 ? prev : loaded.map((p) => p.id),
          );
          setEditingProfileId((prev) => prev ?? loaded[0].id);
          setPickerProfileId((prev) => prev ?? loaded[0].id);
          setBrowseProfileId((prev) => prev ?? loaded[0].id);
        }
      })
      .catch((err) => {
        pushToast('error', `Không tải được cấu hình FTP: ${String(err)}`);
      });
  }, [ftpManagerOpen, pushToast]);

  useEffect(() => {
    if (!ftpManagerOpen) return;
    setBrowseDestDir((prev) => {
      if (prev.trim()) return prev;
      const pane = findPane(layoutTree, activePaneId);
      const tab = pane?.tabs.find((t) => t.id === pane.activeTabId);
      return tab?.path || 'C:\\';
    });
  }, [ftpManagerOpen, layoutTree, activePaneId]);

  useEffect(() => {
    if (!ftpManagerOpen || !isTauri()) return;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onFtpProgress((ev) => {
        setProgress(ev);
        if (ev.message) {
          appendLog(ev.level || 'info', ev.message);
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [ftpManagerOpen]);

  useEffect(() => {
    if (logsExpanded && logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, logsExpanded]);

  useEffect(() => {
    if (embedded || !ftpManagerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && busyMode === 'idle') {
        if (confirmDeleteOpen) setConfirmDeleteOpen(false);
        else closeFtpManager();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [embedded, ftpManagerOpen, busyMode, confirmDeleteOpen, closeFtpManager]);

  const editingProfile = useMemo(
    () => profiles.find((p) => p.id === editingProfileId) ?? null,
    [profiles, editingProfileId],
  );

  const pickerProfile = useMemo(
    () => profiles.find((p) => p.id === pickerProfileId) ?? editingProfile ?? null,
    [profiles, pickerProfileId, editingProfile],
  );

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.file_name.toLowerCase().includes(q) ||
        c.full_path.toLowerCase().includes(q) ||
        c.profile_name.toLowerCase().includes(q) ||
        c.status.toLowerCase().includes(q),
    );
  }, [candidates, searchQuery]);

  const selectedCandidates = useMemo(
    () => candidates.filter((c) => c.is_selected),
    [candidates],
  );

  const selectedTotalMb = useMemo(
    () => selectedCandidates.reduce((acc, c) => acc + c.size_mb, 0),
    [selectedCandidates],
  );

  const browseProfile = useMemo(
    () => profiles.find((p) => p.id === browseProfileId) ?? profiles[0] ?? null,
    [profiles, browseProfileId],
  );

  const filteredBrowseEntries = useMemo(() => {
    const q = browseSearch.trim().toLowerCase();
    if (!q) return browseEntries;
    return browseEntries.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.full_path.toLowerCase().includes(q),
    );
  }, [browseEntries, browseSearch]);

  if (!embedded && !ftpManagerOpen) return null;

  const updateEditingProfile = (patch: Partial<FtpSiteProfile>) => {
    if (!editingProfile) return;
    setProfiles((prev) =>
      prev.map((p) => (p.id === editingProfile.id ? { ...p, ...patch } : p)),
    );
  };

  const persistProfiles = async (nextProfiles: FtpSiteProfile[], silent = false) => {
    if (!isTauri()) return;
    try {
      const saved = await tauriApi.saveFtpProfiles(nextProfiles);
      setProfiles(saved);
      if (!silent) {
        pushToast('success', `Đã lưu ${saved.length} FTP profile (mã hóa DPAPI).`);
      }
    } catch (err) {
      pushToast('error', `Lỗi lưu FTP profiles: ${String(err)}`);
    }
  };

  const handleAddProfile = () => {
    const np = createBlankProfile(profiles.length + 1);
    const next = [...profiles, np];
    setProfiles(next);
    setEditingProfileId(np.id);
    setPickerProfileId(np.id);
    setSelectedProfileIds((prev) => [...prev, np.id]);
    setActiveTab('profiles');
  };

  const handleDuplicateProfile = () => {
    if (!editingProfile) return;
    const copy: FtpSiteProfile = {
      ...editingProfile,
      id: `ftp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${editingProfile.name} (Copy)`,
      remote_paths: [...editingProfile.remote_paths],
      remote_path_retention_days: { ...editingProfile.remote_path_retention_days },
    };
    const next = [...profiles, copy];
    setProfiles(next);
    setEditingProfileId(copy.id);
    setSelectedProfileIds((prev) => [...prev, copy.id]);
  };

  const handleDeleteProfile = async (id: string) => {
    const next = profiles.filter((p) => p.id !== id);
    setProfiles(next);
    setSelectedProfileIds((prev) => prev.filter((x) => x !== id));
    if (editingProfileId === id) {
      setEditingProfileId(next[0]?.id ?? null);
    }
    if (pickerProfileId === id) {
      setPickerProfileId(next[0]?.id ?? null);
    }
    await persistProfiles(next, true);
    pushToast('info', 'Đã xóa FTP profile.');
  };

  const handleImportConfigJson = async () => {
    if (!isTauri()) return;
    try {
      const picked = await openDialog({
        title: 'Chọn file config.json từ WorkManagement',
        multiple: false,
        filters: [{ name: 'JSON Config', extensions: ['json'] }],
      });
      if (!picked || Array.isArray(picked)) return;
      const imported = await tauriApi.importWorkmanagementFtpConfig(picked);
      if (imported.length === 0) {
        pushToast('info', 'Không tìm thấy FTP profile nào trong file config.json.');
        return;
      }
      const next = [...profiles, ...imported];
      await persistProfiles(next, true);
      setEditingProfileId(imported[0].id);
      setPickerProfileId(imported[0].id);
      setSelectedProfileIds((prev) => [
        ...prev,
        ...imported.map((p) => p.id),
      ]);
      pushToast('success', `Đã import ${imported.length} profile từ WorkManagement!`);
      setActiveTab('profiles');
    } catch (err) {
      pushToast('error', `Import thất bại: ${String(err)}`);
    }
  };

  const handleTestConnection = async () => {
    if (!editingProfile || !isTauri()) return;
    setBusyMode('testing');
    setLogsExpanded(true);
    try {
      const msg = await tauriApi.ftpTestConnection(editingProfile);
      pushToast('success', msg);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setBusyMode('idle');
    }
  };

  const handlePickBackupDir = async () => {
    if (!isTauri()) return;
    const dir = await openDialog({
      title: 'Chọn thư mục lưu Backup FTP',
      directory: true,
      multiple: false,
    });
    if (dir && !Array.isArray(dir)) {
      updateEditingProfile({ local_backup_path: dir });
    }
  };

  const handleToggleScanProfile = (id: string) => {
    setSelectedProfileIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleScanCandidates = async () => {
    if (!isTauri()) return;
    const activeProfiles = profiles.filter((p) => selectedProfileIds.includes(p.id));
    if (activeProfiles.length === 0) {
      pushToast('info', 'Hãy chọn ít nhất 1 FTP Profile để quét.');
      return;
    }
    setBusyMode('scanning');
    setCandidates([]);
    setLogsExpanded(true);
    appendLog('info', `Bắt đầu quét ${activeProfiles.length} FTP profile...`);
    try {
      const list = await tauriApi.ftpScanCandidates(activeProfiles);
      setCandidates(list);
      pushToast('success', `Tìm thấy ${list.length} file đủ điều kiện xóa.`);
    } catch (err) {
      pushToast('error', `Lỗi quét FTP: ${String(err)}`);
    } finally {
      setBusyMode('idle');
    }
  };

  const handleExecuteCleanup = async () => {
    if (!isTauri()) return;
    setConfirmDeleteOpen(false);
    const activeProfiles = profiles.filter((p) =>
      selectedCandidates.some((c) => c.profile_id === p.id),
    );
    if (selectedCandidates.length === 0) {
      pushToast('info', 'Chưa chọn file nào để dọn dẹp.');
      return;
    }
    setBusyMode('cleaning');
    setLogsExpanded(true);
    try {
      const summary = await tauriApi.ftpExecuteCleanup(
        activeProfiles,
        selectedCandidates,
      );
      const statusMap = new Map<string, string>();
      for (const [pid, fpath, st] of summary.updated_statuses) {
        statusMap.set(`${pid}::${fpath}`, st);
      }
      setCandidates((prev) =>
        prev.map((c) => {
          const st = statusMap.get(`${c.profile_id}::${c.full_path}`);
          return st ? { ...c, status: st, is_selected: false } : c;
        }),
      );
      pushToast(
        summary.failed > 0 ? 'info' : 'success',
        `Xong! Backup: ${summary.backed_up}, Đã xóa: ${summary.deleted}, Lỗi: ${summary.failed}`,
      );
    } catch (err) {
      pushToast('error', `Lỗi dọn dẹp FTP: ${String(err)}`);
    } finally {
      setBusyMode('idle');
    }
  };

  const handleCancelOp = async () => {
    if (!isTauri()) return;
    await tauriApi.ftpCancelOp().catch(() => {});
    appendLog('warn', 'Đang gửi yêu cầu dừng...');
  };

  const handleLoadBrowseDir = async (targetPath?: string) => {
    if (!browseProfile || !isTauri()) return;
    const pathToLoad = (targetPath ?? browsePathInput).trim() || '/';
    setBrowseLoading(true);
    try {
      const entries = await tauriApi.ftpListDirectory(browseProfile, pathToLoad);
      setBrowseEntries(entries);
      setBrowsePath(pathToLoad);
      setBrowsePathInput(pathToLoad);
      setBrowseSelectedPaths([]);
    } catch (err) {
      pushToast('error', `Không tải được thư mục '${pathToLoad}': ${String(err)}`);
    } finally {
      setBrowseLoading(false);
    }
  };

  const handleBrowseUp = () => {
    const norm = browsePath.replace(/\/+$/, '') || '/';
    if (norm === '/') return;
    const idx = norm.lastIndexOf('/');
    const parent = idx <= 0 ? '/' : norm.slice(0, idx);
    handleLoadBrowseDir(parent);
  };

  const handlePickBrowseDestDir = async () => {
    if (!isTauri()) return;
    const dir = await openDialog({
      title: 'Chọn thư mục lưu file tải từ FTP',
      directory: true,
      multiple: false,
      defaultPath: browseDestDir || undefined,
    });
    if (dir && !Array.isArray(dir)) {
      setBrowseDestDir(dir);
    }
  };

  const handleDownloadBrowseItems = async (
    overrideItems?: Array<{ full_path: string; is_dir: boolean }>,
  ) => {
    if (!browseProfile || !isTauri()) return;
    const itemsToDownload =
      overrideItems ??
      browseEntries
        .filter((e) => browseSelectedPaths.includes(e.full_path))
        .map((e) => ({ full_path: e.full_path, is_dir: e.is_dir }));

    if (itemsToDownload.length === 0) {
      pushToast('info', 'Hãy chọn ít nhất 1 file hoặc thư mục để tải về.');
      return;
    }

    let destDir = browseDestDir.trim();
    if (!destDir) {
      const picked = await openDialog({
        title: 'Chọn thư mục lưu file tải từ FTP',
        directory: true,
        multiple: false,
      });
      if (!picked || Array.isArray(picked)) return;
      destDir = picked;
      setBrowseDestDir(destDir);
    }

    setBusyMode('downloading');
    setLogsExpanded(true);
    try {
      const summary = await tauriApi.ftpDownloadItems(
        browseProfile,
        itemsToDownload,
        destDir,
        browseOverwrite,
      );
      pushToast(
        summary.failed > 0 ? 'info' : 'success',
        `Đã tải ${summary.downloaded}/${summary.total_files} file (Bỏ qua: ${summary.skipped}, Lỗi: ${summary.failed})`,
      );
      if (summary.downloaded > 0 && !summary.cancelled) {
        triggerRefresh(summary.local_dest_dir);
        await tauriApi.openPath(summary.local_dest_dir).catch(() => {});
      }
    } catch (err) {
      pushToast('error', `Lỗi tải FTP: ${String(err)}`);
    } finally {
      setBusyMode('idle');
    }
  };

  const handleDownloadSelectedCandidates = async () => {
    if (!isTauri() || selectedCandidates.length === 0) return;
    const picked = await openDialog({
      title: 'Chọn thư mục lưu các file tải về (không xóa trên FTP)',
      directory: true,
      multiple: false,
      defaultPath: browseDestDir || undefined,
    });
    if (!picked || Array.isArray(picked)) return;

    setBusyMode('downloading');
    setLogsExpanded(true);
    let totalDownloaded = 0;
    let totalFailed = 0;

    try {
      const byProfile = new Map<string, FtpFileCandidate[]>();
      for (const c of selectedCandidates) {
        const arr = byProfile.get(c.profile_id) ?? [];
        arr.push(c);
        byProfile.set(c.profile_id, arr);
      }

      for (const [pid, list] of byProfile.entries()) {
        const prof = profiles.find((p) => p.id === pid);
        if (!prof) continue;
        const summary = await tauriApi.ftpDownloadItems(
          prof,
          list.map((c) => ({ full_path: c.full_path, is_dir: false })),
          picked,
          true,
        );
        totalDownloaded += summary.downloaded;
        totalFailed += summary.failed;
      }

      pushToast(
        totalFailed > 0 ? 'info' : 'success',
        `Đã tải ${totalDownloaded} file về ${picked}${totalFailed > 0 ? ` (Lỗi: ${totalFailed})` : ''}`,
      );
      if (totalDownloaded > 0) {
        triggerRefresh(picked);
        await tauriApi.openPath(picked).catch(() => {});
      }
    } catch (err) {
      pushToast('error', `Lỗi tải file: ${String(err)}`);
    } finally {
      setBusyMode('idle');
    }
  };

  const handleToggleAllCandidates = (checked: boolean) => {
    const visibleKeys = new Set(
      filteredCandidates.map((c) => `${c.profile_id}::${c.full_path}`),
    );
    setCandidates((prev) =>
      prev.map((c) =>
        visibleKeys.has(`${c.profile_id}::${c.full_path}`)
          ? { ...c, is_selected: checked }
          : c,
      ),
    );
  };

  const handleToggleCandidate = (profileId: string, fullPath: string) => {
    setCandidates((prev) =>
      prev.map((c) =>
        c.profile_id === profileId && c.full_path === fullPath
          ? { ...c, is_selected: !c.is_selected }
          : c,
      ),
    );
  };

  // Folder Picker handlers
  const loadFolderNode = async (parentPath: string) => {
    if (!pickerProfile || !isTauri()) return;
    setLoadingNodes((prev) => ({ ...prev, [parentPath]: true }));
    try {
      const children = await tauriApi.ftpListFolders(pickerProfile, parentPath);
      setTreeChildren((prev) => ({ ...prev, [parentPath]: children }));
      setExpandedNodes((prev) => ({ ...prev, [parentPath]: true }));
    } catch (err) {
      pushToast('error', `Lỗi tải thư mục '${parentPath}': ${String(err)}`);
    } finally {
      setLoadingNodes((prev) => ({ ...prev, [parentPath]: false }));
    }
  };

  const toggleTreeExpand = async (path: string) => {
    if (expandedNodes[path]) {
      setExpandedNodes((prev) => ({ ...prev, [path]: false }));
      return;
    }
    if (!treeChildren[path]) {
      await loadFolderNode(path);
    } else {
      setExpandedNodes((prev) => ({ ...prev, [path]: true }));
    }
  };

  const toggleRemotePathInPicker = (path: string) => {
    if (!pickerProfile) return;
    const exists = pickerProfile.remote_paths.includes(path);
    const nextPaths = exists
      ? pickerProfile.remote_paths.filter((p) => p !== path)
      : [...pickerProfile.remote_paths, path];
    setProfiles((prev) =>
      prev.map((p) =>
        p.id === pickerProfile.id ? { ...p, remote_paths: nextPaths } : p,
      ),
    );
  };

  const renderTreeNode = (entry: FtpFolderEntry, depth: number) => {
    const isExpanded = Boolean(expandedNodes[entry.full_path]);
    const isLoading = Boolean(loadingNodes[entry.full_path]);
    const children = treeChildren[entry.full_path] || [];
    const isChecked = pickerProfile?.remote_paths.includes(entry.full_path) ?? false;

    return (
      <div key={entry.full_path}>
        <div
          className="flex items-center gap-1.5 py-1 px-2 rounded hover:bg-[var(--bg-hover)] text-xs"
          style={{ paddingLeft: `${depth * 18 + 8}px` }}
        >
          <button
            type="button"
            onClick={() => toggleTreeExpand(entry.full_path)}
            className="p-0.5 rounded hover:bg-[var(--bg-muted)] text-[var(--text-secondary)] cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
            ) : isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          <input
            type="checkbox"
            checked={isChecked}
            onChange={() => toggleRemotePathInPicker(entry.full_path)}
            className="accent-[var(--accent)] cursor-pointer"
          />
          {isExpanded ? (
            <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
          ) : (
            <Folder className="w-4 h-4 text-amber-400 shrink-0" />
          )}
          <span
            onClick={() => toggleTreeExpand(entry.full_path)}
            className="text-[var(--text-primary)] cursor-pointer select-none truncate"
          >
            {entry.name}
          </span>
          <span className="ml-auto text-[10px] font-mono text-[var(--text-muted)] truncate max-w-[260px]">
            {entry.full_path}
          </span>
        </div>
        {isExpanded && children.map((child) => renderTreeNode(child, depth + 1))}
      </div>
    );
  };

  const allVisibleChecked =
    filteredCandidates.length > 0 &&
    filteredCandidates.every((c) => c.is_selected);

  return (
    <div
      className={
        embedded
          ? 'h-full w-full flex flex-col bg-[var(--bg-surface)] overflow-hidden'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3'
      }
      onClick={(e) => {
        if (!embedded && e.target === e.currentTarget && busyMode === 'idle') closeFtpManager();
      }}
    >
      <div
        className={
          embedded
            ? 'h-full w-full flex flex-col bg-[var(--bg-surface)] overflow-hidden'
            : 'w-full max-w-[1180px] h-[88vh] flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden'
        }
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <Server className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Quản lý & Dọn dẹp FTP / FTPS
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Multi-profile · Bảo mật DPAPI (tương thích WorkManagement) · Backup trước khi xóa
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleImportConfigJson}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-sky-400" />
              <span>Import config.json</span>
            </button>
            {!embedded && (
              <button
                type="button"
                onClick={closeFtpManager}
                disabled={busyMode !== 'idle'}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                title="Đóng (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 px-4 pt-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <button
            type="button"
            onClick={() => setActiveTab('scan')}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition-colors ${
              activeTab === 'scan'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            <span>Quét & Dọn dẹp FTP</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('browse')}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition-colors ${
              activeTab === 'browse'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Duyệt &amp; Tải FTP</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('profiles')}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition-colors ${
              activeTab === 'profiles'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>Cấu hình Site Profiles ({profiles.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('folders')}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 cursor-pointer transition-colors ${
              activeTab === 'folders'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FolderTree className="w-3.5 h-3.5" />
            <span>Chọn thư mục FTP</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* TAB 1: SCAN & CLEANUP */}
          {activeTab === 'scan' && (
            <div className="flex-1 min-h-0 flex flex-col p-4 gap-3 overflow-hidden">
              {/* Profile Pills + Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-[var(--text-muted)] mr-1">
                    Site Profiles:
                  </span>
                  {profiles.length === 0 ? (
                    <button
                      type="button"
                      onClick={handleAddProfile}
                      className="text-xs text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      + Tạo Profile đầu tiên
                    </button>
                  ) : (
                    profiles.map((p) => {
                      const active = selectedProfileIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleToggleScanProfile(p.id)}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-xs border cursor-pointer transition-colors ${
                            active
                              ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                              : 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {active ? (
                            <CheckSquare className="w-3 h-3" />
                          ) : (
                            <Square className="w-3 h-3" />
                          )}
                          <span>{p.name}</span>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Lọc tên file / đường dẫn..."
                      className="pl-8 pr-3 py-1 rounded-lg text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] w-52 focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  {busyMode === 'idle' ? (
                    <button
                      type="button"
                      onClick={handleScanCandidates}
                      disabled={selectedProfileIds.length === 0}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-white hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Quét Xem trước</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleCancelOp}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 text-white hover:bg-rose-500 cursor-pointer"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Dừng</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Candidates Table */}
              <div className="flex-1 min-h-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[var(--bg-muted)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="p-2 w-9 text-center">
                        <input
                          type="checkbox"
                          checked={allVisibleChecked}
                          onChange={(e) => handleToggleAllCandidates(e.target.checked)}
                          className="accent-[var(--accent)] cursor-pointer"
                        />
                      </th>
                      <th className="p-2">Profile</th>
                      <th className="p-2">Tên File</th>
                      <th className="p-2">Đường dẫn FTP</th>
                      <th className="p-2 text-right">Dung lượng</th>
                      <th className="p-2">Ngày sửa</th>
                      <th className="p-2 text-center">Giữ (ngày)</th>
                      <th className="p-2">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCandidates.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="p-10 text-center text-[var(--text-muted)]"
                        >
                          {busyMode === 'scanning'
                            ? 'Đang kết nối & quét các thư mục FTP...'
                            : 'Chưa có file nào. Chọn Profile ở trên rồi bấm "Quét Xem trước".'}
                        </td>
                      </tr>
                    ) : (
                      filteredCandidates.map((c) => {
                        const key = `${c.profile_id}::${c.full_path}`;
                        return (
                          <tr
                            key={key}
                            className="border-b border-[var(--border-subtle)]/60 hover:bg-[var(--bg-hover)]"
                          >
                            <td className="p-2 text-center">
                              <input
                                type="checkbox"
                                checked={c.is_selected}
                                onChange={() =>
                                  handleToggleCandidate(c.profile_id, c.full_path)
                                }
                                className="accent-[var(--accent)] cursor-pointer"
                              />
                            </td>
                            <td className="p-2 font-medium text-amber-400 whitespace-nowrap">
                              {c.profile_name}
                            </td>
                            <td className="p-2 font-medium text-[var(--text-primary)]">
                              {c.file_name}
                            </td>
                            <td className="p-2 font-mono text-[11px] text-[var(--text-secondary)] max-w-[300px] truncate" title={c.full_path}>
                              {c.full_path}
                            </td>
                            <td className="p-2 text-right font-mono-tabular text-[var(--text-primary)] whitespace-nowrap">
                              {c.size_mb >= 0.01
                                ? `${c.size_mb.toFixed(2)} MB`
                                : `${(c.size / 1024).toFixed(1)} KB`}
                            </td>
                            <td className="p-2 font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap">
                              {c.modified_display}
                            </td>
                            <td className="p-2 text-center font-mono-tabular text-[var(--text-secondary)]">
                              {c.retention_days}
                            </td>
                            <td className="p-2 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] ${
                                  c.status.includes('Đã')
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : c.status.includes('Lỗi')
                                      ? 'bg-rose-500/15 text-rose-400'
                                      : 'bg-[var(--bg-muted)] text-[var(--text-secondary)]'
                                }`}
                              >
                                {c.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Collapsible Real-time Log Panel */}
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setLogsExpanded((v) => !v)}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>Nhật ký thực thi ({logs.length})</span>
                    {progress && !progress.done && (
                      <span className="text-[11px] text-amber-400 ml-2 truncate max-w-[420px]">
                        {progress.message}
                      </span>
                    )}
                  </span>
                  {logsExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                {logsExpanded && (
                  <div className="h-28 overflow-y-auto px-3 py-2 bg-black/25 font-mono text-[11px] space-y-0.5">
                    {logs.length === 0 ? (
                      <div className="text-[var(--text-muted)]">Sẵn sàng...</div>
                    ) : (
                      logs.map((l) => (
                        <div
                          key={l.id}
                          className={
                            l.level === 'error'
                              ? 'text-rose-400'
                              : l.level === 'warn'
                                ? 'text-amber-400'
                                : l.level === 'success'
                                  ? 'text-emerald-400'
                                  : 'text-[var(--text-secondary)]'
                          }
                        >
                          <span className="text-[var(--text-muted)] mr-2">[{l.time}]</span>
                          <span>{l.message}</span>
                        </div>
                      ))
                    )}
                    <div ref={logsEndRef} />
                  </div>
                )}
              </div>

              {/* Footer Action Bar */}
              <div className="flex items-center justify-between pt-1">
                <div className="text-xs text-[var(--text-secondary)]">
                  Đã chọn{' '}
                  <strong className="text-[var(--text-primary)]">
                    {selectedCandidates.length}
                  </strong>{' '}
                  / {candidates.length} file ({selectedTotalMb.toFixed(2)} MB)
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadSelectedCandidates}
                    disabled={busyMode !== 'idle' || selectedCandidates.length === 0}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-sky-400" />
                    <span>Chỉ tải về ({selectedCandidates.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(true)}
                    disabled={busyMode !== 'idle' || selectedCandidates.length === 0}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-40 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Backup & Xóa đã chọn ({selectedCandidates.length})</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB: BROWSE & DOWNLOAD */}
          {activeTab === 'browse' && (
            <div className="flex-1 min-h-0 flex flex-col p-4 gap-3 overflow-hidden">
              {/* Top Navigation Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <div className="flex flex-wrap items-center gap-2 text-xs flex-1 min-w-0">
                  <select
                    value={browseProfile?.id ?? ''}
                    onChange={(e) => {
                      setBrowseProfileId(e.target.value);
                      setBrowseEntries([]);
                      setBrowsePath('/');
                      setBrowsePathInput('/');
                      setBrowseSelectedPaths([]);
                    }}
                    className="px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] max-w-[180px]"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={handleBrowseUp}
                    disabled={!browseProfile || browseLoading || browsePath === '/'}
                    title="Lên thư mục cha"
                    className="p-1.5 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] disabled:opacity-40 cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>

                  <form
                    className="flex items-center gap-1 flex-1 min-w-[200px]"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleLoadBrowseDir();
                    }}
                  >
                    <input
                      type="text"
                      value={browsePathInput}
                      onChange={(e) => setBrowsePathInput(e.target.value)}
                      placeholder="/đường/dẫn/ftp"
                      className="flex-1 px-2.5 py-1.5 rounded font-mono text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="submit"
                      disabled={!browseProfile || browseLoading}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${browseLoading ? 'animate-spin' : ''}`} />
                      <span>Tải</span>
                    </button>
                  </form>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={browseSearch}
                    onChange={(e) => setBrowseSearch(e.target.value)}
                    placeholder="Lọc tên file/folder..."
                    className="pl-8 pr-3 py-1.5 rounded text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] w-44 focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              {/* Remote Entries Table */}
              <div className="flex-1 min-h-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[var(--bg-muted)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="p-2 w-9 text-center">
                        <input
                          type="checkbox"
                          checked={
                            filteredBrowseEntries.length > 0 &&
                            filteredBrowseEntries.every((e) =>
                              browseSelectedPaths.includes(e.full_path),
                            )
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setBrowseSelectedPaths(
                                filteredBrowseEntries.map((x) => x.full_path),
                              );
                            } else {
                              setBrowseSelectedPaths([]);
                            }
                          }}
                          className="accent-[var(--accent)] cursor-pointer"
                        />
                      </th>
                      <th className="p-2">Tên File / Thư mục</th>
                      <th className="p-2 text-right">Dung lượng</th>
                      <th className="p-2">Ngày sửa</th>
                      <th className="p-2 text-right">Tải nhanh</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!browseProfile ? (
                      <tr>
                        <td colSpan={5} className="p-10 text-center text-[var(--text-muted)]">
                          Chưa có FTP Profile nào. Hãy tạo ở tab &quot;Cấu hình Site Profiles&quot;.
                        </td>
                      </tr>
                    ) : browseLoading ? (
                      <tr>
                        <td colSpan={5} className="p-10 text-center text-[var(--text-muted)]">
                          <Loader2 className="w-5 h-5 animate-spin inline mr-2 text-[var(--accent)]" />
                          Đang tải danh sách từ {browseProfile.host}...
                        </td>
                      </tr>
                    ) : filteredBrowseEntries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-10 text-center text-[var(--text-muted)]">
                          Thư mục trống hoặc chưa bấm &quot;Tải&quot; để kết nối.
                        </td>
                      </tr>
                    ) : (
                      filteredBrowseEntries.map((entry) => {
                        const checked = browseSelectedPaths.includes(entry.full_path);
                        return (
                          <tr
                            key={entry.full_path}
                            onDoubleClick={() => {
                              if (entry.is_dir) handleLoadBrowseDir(entry.full_path);
                            }}
                            className="border-b border-[var(--border-subtle)]/60 hover:bg-[var(--bg-hover)]"
                          >
                            <td className="p-2 text-center">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setBrowseSelectedPaths((prev) =>
                                    prev.includes(entry.full_path)
                                      ? prev.filter((x) => x !== entry.full_path)
                                      : [...prev, entry.full_path],
                                  )
                                }
                                className="accent-[var(--accent)] cursor-pointer"
                              />
                            </td>
                            <td className="p-2">
                              <div
                                className={`flex items-center gap-2 ${
                                  entry.is_dir ? 'cursor-pointer font-medium text-[var(--text-primary)]' : 'text-[var(--text-primary)]'
                                }`}
                                onClick={() => {
                                  if (entry.is_dir) handleLoadBrowseDir(entry.full_path);
                                }}
                              >
                                {entry.is_dir ? (
                                  <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                                ) : (
                                  <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                                )}
                                <span className="truncate">{entry.name}</span>
                              </div>
                            </td>
                            <td className="p-2 text-right font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap">
                              {entry.is_dir
                                ? '—'
                                : entry.size >= 1024 * 1024
                                  ? `${(entry.size / (1024 * 1024)).toFixed(2)} MB`
                                  : `${(entry.size / 1024).toFixed(1)} KB`}
                            </td>
                            <td className="p-2 font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap">
                              {entry.modified_display}
                            </td>
                            <td className="p-2 text-right">
                              <button
                                type="button"
                                disabled={busyMode !== 'idle'}
                                onClick={() =>
                                  handleDownloadBrowseItems([
                                    { full_path: entry.full_path, is_dir: entry.is_dir },
                                  ])
                                }
                                title={`Tải ${entry.name}`}
                                className="p-1.5 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-active)] text-sky-400 disabled:opacity-40 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Collapsible Log Panel */}
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setLogsExpanded((v) => !v)}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>Nhật ký tải xuống ({logs.length})</span>
                    {progress && !progress.done && (
                      <span className="text-[11px] text-amber-400 ml-2 truncate max-w-[420px]">
                        {progress.message}
                      </span>
                    )}
                  </span>
                  {logsExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                {logsExpanded && (
                  <div className="h-24 overflow-y-auto px-3 py-2 bg-black/25 font-mono text-[11px] space-y-0.5">
                    {logs.length === 0 ? (
                      <div className="text-[var(--text-muted)]">Sẵn sàng...</div>
                    ) : (
                      logs.map((l) => (
                        <div
                          key={l.id}
                          className={
                            l.level === 'error'
                              ? 'text-rose-400'
                              : l.level === 'warn'
                                ? 'text-amber-400'
                                : l.level === 'success'
                                  ? 'text-emerald-400'
                                  : 'text-[var(--text-secondary)]'
                          }
                        >
                          <span className="text-[var(--text-muted)] mr-2">[{l.time}]</span>
                          <span>{l.message}</span>
                        </div>
                      ))
                    )}
                    <div ref={logsEndRef} />
                  </div>
                )}
              </div>

              {/* Download Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                <div className="flex items-center gap-2 flex-1 min-w-[260px]">
                  <span className="text-[var(--text-secondary)] shrink-0">Lưu vào:</span>
                  <input
                    type="text"
                    value={browseDestDir}
                    onChange={(e) => setBrowseDestDir(e.target.value)}
                    placeholder="D:\Downloads"
                    className="flex-1 px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={handlePickBrowseDestDir}
                    className="px-2.5 py-1.5 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] cursor-pointer shrink-0"
                  >
                    Chọn...
                  </button>
                  <label className="flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer shrink-0 ml-1">
                    <input
                      type="checkbox"
                      checked={browseOverwrite}
                      onChange={(e) => setBrowseOverwrite(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    <span>Ghi đè</span>
                  </label>
                </div>

                {busyMode === 'downloading' ? (
                  <button
                    type="button"
                    onClick={handleCancelOp}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500 cursor-pointer"
                  >
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Dừng tải</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleDownloadBrowseItems()}
                    disabled={busyMode !== 'idle' || browseSelectedPaths.length === 0}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] text-slate-950 hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Tải về đã chọn ({browseSelectedPaths.length})</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: PROFILES CONFIG */}
          {activeTab === 'profiles' && (
            <div className="flex-1 min-h-0 flex overflow-hidden">
              {/* Left List */}
              <div className="w-64 border-r border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-col p-3 gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleAddProfile}
                    className="flex-1 flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm Profile</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDuplicateProfile}
                    disabled={!editingProfile}
                    title="Nhân bản Profile"
                    className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto space-y-1">
                  {profiles.map((p) => (
                    <div
                      key={p.id}
                      onClick={() => {
                        setEditingProfileId(p.id);
                        setPickerProfileId(p.id);
                      }}
                      className={`group flex items-center justify-between px-2.5 py-2 rounded-lg text-xs cursor-pointer border ${
                        editingProfileId === p.id
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                          : 'border-transparent hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate">{p.name || '(Chưa đặt tên)'}</div>
                        <div className="text-[10px] text-[var(--text-muted)] truncate">
                          {p.host || 'chưa có host'}:{p.port} · {p.encryption_mode}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteProfile(p.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                        title="Xóa Profile"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right Form */}
              <div className="flex-1 min-w-0 overflow-y-auto p-4">
                {!editingProfile ? (
                  <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                    Chọn hoặc tạo mới một FTP Profile để cấu hình.
                  </div>
                ) : (
                  <div className="max-w-3xl space-y-4 text-xs">
                    {/* Connection Settings */}
                    <div className="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                          <Wifi className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>Kết nối FTP / FTPS</span>
                        </h3>
                        <span className="flex items-center gap-1 text-[11px] text-emerald-400">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Mã hóa DPAPI</span>
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <label className="space-y-1">
                          <span className="text-[var(--text-secondary)]">Tên Profile</span>
                          <input
                            type="text"
                            value={editingProfile.name}
                            onChange={(e) => updateEditingProfile({ name: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[var(--text-secondary)]">Host / IP</span>
                          <input
                            type="text"
                            value={editingProfile.host}
                            onChange={(e) => updateEditingProfile({ host: e.target.value })}
                            placeholder="ftp.example.com"
                            className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="space-y-1">
                            <span className="text-[var(--text-secondary)]">Port</span>
                            <input
                              type="number"
                              value={editingProfile.port}
                              onChange={(e) =>
                                updateEditingProfile({ port: Number(e.target.value) || 21 })
                              }
                              className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[var(--text-secondary)]">TLS Mode</span>
                            <select
                              value={editingProfile.encryption_mode}
                              onChange={(e) =>
                                updateEditingProfile({
                                  encryption_mode: e.target.value as FtpEncryptionMode,
                                })
                              }
                              className="w-full px-2 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                            >
                              <option value="Plain">Plain</option>
                              <option value="Explicit">Explicit FTPS</option>
                              <option value="Implicit">Implicit FTPS</option>
                            </select>
                          </label>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-[var(--text-secondary)]">Username</span>
                          <input
                            type="text"
                            value={editingProfile.username}
                            onChange={(e) => updateEditingProfile({ username: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[var(--text-secondary)]">Password</span>
                          <div className="relative">
                            <input
                              type={showFtpPass ? 'text' : 'password'}
                              value={editingProfile.password}
                              onChange={(e) => updateEditingProfile({ password: e.target.value })}
                              className="w-full pl-2.5 pr-8 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowFtpPass((v) => !v)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              {showFtpPass ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </label>
                      </div>

                      {/* HTTP Proxy */}
                      <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editingProfile.use_proxy}
                            onChange={(e) =>
                              updateEditingProfile({ use_proxy: e.target.checked })
                            }
                            className="accent-[var(--accent)]"
                          />
                          <span className="font-medium text-[var(--text-primary)]">
                            Sử dụng HTTP CONNECT Proxy
                          </span>
                        </label>
                        {editingProfile.use_proxy && (
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                            <label className="space-y-1">
                              <span className="text-[var(--text-secondary)]">Proxy Host</span>
                              <input
                                type="text"
                                value={editingProfile.proxy_host}
                                onChange={(e) =>
                                  updateEditingProfile({ proxy_host: e.target.value })
                                }
                                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-[var(--text-secondary)]">Proxy Port</span>
                              <input
                                type="number"
                                value={editingProfile.proxy_port}
                                onChange={(e) =>
                                  updateEditingProfile({
                                    proxy_port: Number(e.target.value) || 8080,
                                  })
                                }
                                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-[var(--text-secondary)]">Proxy User</span>
                              <input
                                type="text"
                                value={editingProfile.proxy_user}
                                onChange={(e) =>
                                  updateEditingProfile({ proxy_user: e.target.value })
                                }
                                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-[var(--text-secondary)]">Proxy Pass</span>
                              <div className="relative">
                                <input
                                  type={showProxyPass ? 'text' : 'password'}
                                  value={editingProfile.proxy_password}
                                  onChange={(e) =>
                                    updateEditingProfile({ proxy_password: e.target.value })
                                  }
                                  className="w-full pl-2.5 pr-8 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowProxyPass((v) => !v)}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  {showProxyPass ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </label>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Retention & Filters */}
                    <div className="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-3">
                      <h3 className="font-semibold text-[var(--text-primary)]">
                        Quy tắc lọc & Retention (SystemDate &gt; ModifiedDate + RetentionDays)
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-[var(--text-secondary)]">
                            Số ngày giữ mặc định (RetentionDays)
                          </span>
                          <input
                            type="number"
                            min={0}
                            value={editingProfile.retention_days}
                            onChange={(e) =>
                              updateEditingProfile({
                                retention_days: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[var(--text-secondary)]">
                            Dung lượng tối thiểu (MB)
                          </span>
                          <input
                            type="number"
                            min={0}
                            step={0.1}
                            value={editingProfile.min_file_size_mb}
                            onChange={(e) =>
                              updateEditingProfile({
                                min_file_size_mb: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[var(--text-secondary)]">
                            Loại trừ (ExcludePatterns: *.bak;keep)
                          </span>
                          <input
                            type="text"
                            value={editingProfile.exclude_patterns}
                            onChange={(e) =>
                              updateEditingProfile({ exclude_patterns: e.target.value })
                            }
                            placeholder="*.bak;important;keep"
                            className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[var(--text-secondary)]">
                            Chỉ lấy đuôi file (IncludeExtensions: .log;.zip)
                          </span>
                          <input
                            type="text"
                            value={editingProfile.include_extensions}
                            onChange={(e) =>
                              updateEditingProfile({ include_extensions: e.target.value })
                            }
                            placeholder="Để trống = tất cả"
                            className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                          />
                        </label>
                      </div>

                      {/* Remote Paths & Per-folder Retention */}
                      <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[var(--text-secondary)] font-medium">
                            Thư mục FTP quét (RemotePaths &amp; Override RetentionDays)
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setPickerProfileId(editingProfile.id);
                              setActiveTab('folders');
                            }}
                            className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                          >
                            Mở cây thư mục FTP →
                          </button>
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={newPathInput}
                            onChange={(e) => setNewPathInput(e.target.value)}
                            placeholder="/logs/2026"
                            className="flex-1 px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const cleaned = newPathInput.trim();
                              if (!cleaned) return;
                              if (!editingProfile.remote_paths.includes(cleaned)) {
                                updateEditingProfile({
                                  remote_paths: [...editingProfile.remote_paths, cleaned],
                                });
                              }
                              setNewPathInput('');
                            }}
                            className="px-3 py-1.5 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] cursor-pointer"
                          >
                            + Thêm Path
                          </button>
                        </div>
                        <div className="space-y-1.5 max-h-40 overflow-y-auto">
                          {editingProfile.remote_paths.map((rp) => {
                            const overrideVal =
                              editingProfile.remote_path_retention_days[rp] ?? '';
                            return (
                              <div
                                key={rp}
                                className="flex items-center gap-2 px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
                              >
                                <span className="font-mono flex-1 truncate">{rp}</span>
                                <span className="text-[11px] text-[var(--text-muted)]">
                                  Giữ (ngày):
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  placeholder={String(editingProfile.retention_days)}
                                  value={overrideVal}
                                  onChange={(e) => {
                                    const nextMap = {
                                      ...editingProfile.remote_path_retention_days,
                                    };
                                    if (e.target.value === '') {
                                      delete nextMap[rp];
                                    } else {
                                      nextMap[rp] = Math.max(0, Number(e.target.value) || 0);
                                    }
                                    updateEditingProfile({
                                      remote_path_retention_days: nextMap,
                                    });
                                  }}
                                  className="w-16 px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-center"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateEditingProfile({
                                      remote_paths: editingProfile.remote_paths.filter(
                                        (x) => x !== rp,
                                      ),
                                    })
                                  }
                                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Fail-safe Backup */}
                    <div className="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-2.5">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editingProfile.enable_backup}
                          onChange={(e) =>
                            updateEditingProfile({ enable_backup: e.target.checked })
                          }
                          className="accent-[var(--accent)]"
                        />
                        <span className="font-semibold text-[var(--text-primary)]">
                          Bật Fail-safe Backup về máy trước khi xóa trên FTP
                        </span>
                      </label>
                      {editingProfile.enable_backup && (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={editingProfile.local_backup_path}
                            onChange={(e) =>
                              updateEditingProfile({ local_backup_path: e.target.value })
                            }
                            placeholder="Mặc định: Documents\XExplorer_FTP_Backup"
                            className="flex-1 px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                          />
                          <button
                            type="button"
                            onClick={handlePickBackupDir}
                            className="px-3 py-1.5 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] cursor-pointer"
                          >
                            Chọn thư mục...
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Profile Actions */}
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleTestConnection}
                        disabled={busyMode !== 'idle' || !editingProfile.host}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                      >
                        {busyMode === 'testing' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Wifi className="w-3.5 h-3.5 text-sky-400" />
                        )}
                        <span>Test kết nối</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => persistProfiles(profiles)}
                        className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>Lưu cấu hình</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: REMOTE FOLDER PICKER */}
          {activeTab === 'folders' && (
            <div className="flex-1 min-h-0 flex flex-col p-4 gap-3 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-[var(--text-secondary)]">Site Profile:</span>
                  <select
                    value={pickerProfile?.id ?? ''}
                    onChange={(e) => {
                      setPickerProfileId(e.target.value);
                      setTreeChildren({});
                      setExpandedNodes({});
                    }}
                    className="px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.host})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => loadFolderNode('/')}
                    disabled={!pickerProfile || Boolean(loadingNodes['/'])}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                  >
                    {loadingNodes['/'] ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5 text-[var(--accent)]" />
                    )}
                    <span>Tải cây thư mục (/)</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => persistProfiles(profiles)}
                  disabled={!pickerProfile}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent)] text-white hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Lưu thư mục đã chọn ({pickerProfile?.remote_paths.length ?? 0})</span>
                </button>
              </div>

              <div className="flex-1 min-h-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-y-auto p-2">
                {!pickerProfile ? (
                  <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                    Chưa có FTP Profile nào.
                  </div>
                ) : !treeChildren['/'] ? (
                  <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                    Bấm &quot;Tải cây thư mục (/)&quot; để duyệt thư mục từ server FTP.
                  </div>
                ) : treeChildren['/'].length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                    Thư mục gốc (/) không có thư mục con.
                  </div>
                ) : (
                  treeChildren['/'].map((entry) => renderTreeNode(entry, 0))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Dialog for Cleanup */}
      {confirmDeleteOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Xác nhận Backup &amp; Xóa FTP
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Bạn sắp xử lý{' '}
              <strong className="text-[var(--text-primary)]">
                {selectedCandidates.length} file
              </strong>{' '}
              ({selectedTotalMb.toFixed(2)} MB). Các profile bật Backup sẽ tải file về máy
              và kiểm tra tồn tại trước khi xóa trên server FTP.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border-subtle)] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleExecuteCleanup}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500 cursor-pointer"
              >
                Xác nhận thực thi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
