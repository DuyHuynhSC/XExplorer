import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FolderOpen,
  History,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  BackupFileInfo,
  EnvPathItem,
  EnvSnapshot,
  EnvVarChange,
  EnvVarEntry,
} from '../../types/explorer';

interface EditablePathRow {
  id: string;
  raw: string;
  expanded: string;
  exists: boolean;
  is_duplicate: boolean;
}

function buildPathDiagnostics(
  rows: EditablePathRow[],
  envMap: Map<string, string>,
): EditablePathRow[] {
  const seen = new Set<string>();
  return rows.map((r) => {
    const raw = r.raw.trim();
    const norm = raw.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
    const is_duplicate = norm.length > 0 && seen.has(norm);
    if (norm.length > 0) seen.add(norm);

    const expanded = raw.replace(/%([^%]+)%/g, (_, v) => {
      return envMap.get(String(v).toLowerCase()) ?? `%${v}%`;
    });

    return {
      ...r,
      expanded,
      is_duplicate,
    };
  });
}

export const EnvPathTab: React.FC = () => {
  const pushToast = useExplorerStore((s) => s.pushToast);

  const [snapshot, setSnapshot] = useState<EnvSnapshot | null>(null);
  const [scope, setScope] = useState<'user' | 'system'>('user');
  const [subMode, setSubMode] = useState<'path' | 'vars'>('path');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');

  // Editable state for current scope
  const [vars, setVars] = useState<EnvVarEntry[]>([]);
  const [origVarsMap, setOrigVarsMap] = useState<Map<string, EnvVarEntry>>(
    new Map(),
  );
  const [pathRows, setPathRows] = useState<EditablePathRow[]>([]);
  const [origPathRaw, setOrigPathRaw] = useState('');
  const [newPathInput, setNewPathInput] = useState('');

  // New variable form
  const [newVarName, setNewVarName] = useState('');
  const [newVarVal, setNewVarVal] = useState('');
  const [newVarExpand, setNewVarExpand] = useState(false);

  // Backups popover
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [restoring, setRestoring] = useState(false);

  const hydrateScope = useCallback(
    (snap: EnvSnapshot, targetScope: 'user' | 'system') => {
      const list = targetScope === 'system' ? snap.system_vars : snap.user_vars;
      const cloned = list.map((v) => ({ ...v }));
      setVars(cloned);

      const map = new Map<string, EnvVarEntry>();
      for (const v of list) {
        map.set(v.name.toLowerCase(), { ...v });
      }
      setOrigVarsMap(map);

      const rawPath =
        list.find((v) => v.name.toLowerCase() === 'path')?.value ?? '';
      setOrigPathRaw(rawPath);

      const diagItems: EnvPathItem[] =
        targetScope === 'system' ? snap.system_path_items : snap.user_path_items;
      setPathRows(
        diagItems.map((p, i) => ({
          id: `${targetScope}-${i}-${p.raw}`,
          raw: p.raw,
          expanded: p.expanded,
          exists: p.exists,
          is_duplicate: p.is_duplicate,
        })),
      );
    },
    [],
  );

  const loadEnv = useCallback(async () => {
    if (!isTauri()) return;
    setLoading(true);
    try {
      const snap = await tauriApi.devkitLoadEnv();
      setSnapshot(snap);
      hydrateScope(snap, scope);
    } catch (err) {
      pushToast('error', `Lỗi tải biến môi trường: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [hydrateScope, pushToast, scope]);

  useEffect(() => {
    loadEnv();
  }, [loadEnv]);

  const handleSwitchScope = (nextScope: 'user' | 'system') => {
    setScope(nextScope);
    if (snapshot) {
      hydrateScope(snapshot, nextScope);
    }
  };

  const envLookupMap = useMemo(() => {
    const map = new Map<string, string>();
    if (snapshot) {
      for (const v of snapshot.system_vars) {
        map.set(v.name.toLowerCase(), v.value);
      }
      for (const v of snapshot.user_vars) {
        map.set(v.name.toLowerCase(), v.value);
      }
    }
    for (const v of vars) {
      map.set(v.name.toLowerCase(), v.value);
    }
    return map;
  }, [snapshot, vars]);

  const currentPathString = useMemo(
    () =>
      pathRows
        .map((r) => r.raw.trim())
        .filter(Boolean)
        .join(';'),
    [pathRows],
  );

  const pathDirty = currentPathString !== origPathRaw.trim().replace(/;+$/, '');

  const pendingChanges = useMemo((): EnvVarChange[] => {
    const changes: EnvVarChange[] = [];
    const currentMap = new Map<string, EnvVarEntry>();

    for (const v of vars) {
      const key = v.name.trim().toLowerCase();
      if (!key) continue;
      if (key === 'path') {
        currentMap.set(key, {
          ...v,
          value: currentPathString,
        });
      } else {
        currentMap.set(key, v);
      }
    }

    if (!currentMap.has('path') && pathRows.length > 0) {
      currentMap.set('path', {
        name: 'Path',
        value: currentPathString,
        scope,
        is_expand_sz: currentPathString.includes('%'),
      });
    }

    for (const [key, cur] of currentMap.entries()) {
      const orig = origVarsMap.get(key);
      if (
        !orig ||
        orig.value !== cur.value ||
        orig.is_expand_sz !== cur.is_expand_sz
      ) {
        changes.push({
          name: cur.name.trim(),
          value: cur.value,
          is_expand_sz: cur.is_expand_sz,
        });
      }
    }

    for (const [key, orig] of origVarsMap.entries()) {
      if (!currentMap.has(key)) {
        changes.push({
          name: orig.name,
          value: null,
          is_expand_sz: orig.is_expand_sz,
        });
      }
    }

    return changes;
  }, [vars, origVarsMap, currentPathString, pathRows.length, scope]);

  const brokenCount = useMemo(
    () => pathRows.filter((r) => !r.exists).length,
    [pathRows],
  );
  const dupCount = useMemo(
    () => pathRows.filter((r) => r.is_duplicate).length,
    [pathRows],
  );

  const handleAddPath = () => {
    const clean = newPathInput.trim();
    if (!clean) return;
    setPathRows((prev) =>
      buildPathDiagnostics(
        [
          ...prev,
          {
            id: `new-${Date.now()}`,
            raw: clean,
            expanded: clean,
            exists: true,
            is_duplicate: false,
          },
        ],
        envLookupMap,
      ),
    );
    setNewPathInput('');
  };

  const handleBrowsePathFolder = async () => {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: 'Chọn thư mục thêm vào PATH',
      });
      if (typeof selected === 'string' && selected) {
        setPathRows((prev) =>
          buildPathDiagnostics(
            [
              ...prev,
              {
                id: `pick-${Date.now()}`,
                raw: selected,
                expanded: selected,
                exists: true,
                is_duplicate: false,
              },
            ],
            envLookupMap,
          ),
        );
      }
    } catch {
      // cancelled
    }
  };

  const handleMovePath = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= pathRows.length) return;
    setPathRows((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return buildPathDiagnostics(copy, envLookupMap);
    });
  };

  const handleUpdatePathRow = (id: string, nextRaw: string) => {
    setPathRows((prev) =>
      buildPathDiagnostics(
        prev.map((r) => (r.id === id ? { ...r, raw: nextRaw } : r)),
        envLookupMap,
      ),
    );
  };

  const handleRemovePathRow = (id: string) => {
    setPathRows((prev) =>
      buildPathDiagnostics(
        prev.filter((r) => r.id !== id),
        envLookupMap,
      ),
    );
  };

  const handleCleanBrokenAndDuplicates = () => {
    setPathRows((prev) =>
      buildPathDiagnostics(
        prev.filter((r) => r.exists && !r.is_duplicate),
        envLookupMap,
      ),
    );
    pushToast('info', 'Đã loại bỏ các đường dẫn hỏng/trùng khỏi danh sách nháp. Bấm Lưu để áp dụng.');
  };

  const handleAddVar = () => {
    const name = newVarName.trim();
    if (!name) return;
    if (vars.some((v) => v.name.toLowerCase() === name.toLowerCase())) {
      pushToast('info', `Biến "${name}" đã tồn tại trong scope này.`);
      return;
    }
    setVars((prev) => [
      ...prev,
      {
        name,
        value: newVarVal,
        scope,
        is_expand_sz: newVarExpand || newVarVal.includes('%'),
      },
    ]);
    setNewVarName('');
    setNewVarVal('');
    setNewVarExpand(false);
  };

  const handleSaveAll = async () => {
    if (pendingChanges.length === 0) return;
    setSaving(true);
    try {
      const res = await tauriApi.devkitSaveEnv(scope, pendingChanges);
      pushToast('success', res.message);
      await loadEnv();
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleOpenBackups = async () => {
    setBackupsOpen((prev) => !prev);
    if (!backupsOpen && isTauri()) {
      try {
        const list = await tauriApi.devkitListEnvBackups();
        setBackups(list);
      } catch (err) {
        pushToast('error', String(err));
      }
    }
  };

  const handleRestoreBackup = async (b: BackupFileInfo) => {
    const ok = await useExplorerStore.getState().confirmAction({
      title: 'Khôi phục biến môi trường',
      message: `Khôi phục biến môi trường từ bản backup "${b.name}"?\nBản hiện tại vẫn sẽ được tự động backup trước khi ghi đè.`,
      confirmLabel: 'Khôi phục',
      variant: 'warning',
    });
    if (!ok) return;
    setRestoring(true);
    try {
      const res = await tauriApi.devkitRestoreEnvBackup(b.path);
      pushToast('success', res.message);
      setBackupsOpen(false);
      await loadEnv();
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setRestoring(false);
    }
  };

  const q = search.trim().toLowerCase();

  const filteredPathRows = useMemo(() => {
    if (!q) return pathRows;
    return pathRows.filter(
      (r) =>
        r.raw.toLowerCase().includes(q) ||
        r.expanded.toLowerCase().includes(q),
    );
  }, [pathRows, q]);

  const filteredVars = useMemo(() => {
    const nonPath = vars.filter((v) => v.name.toLowerCase() !== 'path');
    if (!q) return nonPath;
    return nonPath.filter(
      (v) =>
        v.name.toLowerCase().includes(q) || v.value.toLowerCase().includes(q),
    );
  }, [vars, q]);

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 p-4 overflow-hidden">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          {/* Scope switcher */}
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
            <button
              type="button"
              onClick={() => handleSwitchScope('user')}
              className={`px-3 py-1.5 text-xs rounded-md font-medium cursor-pointer transition-colors ${
                scope === 'user'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              User (HKCU)
            </button>
            <button
              type="button"
              onClick={() => handleSwitchScope('system')}
              className={`px-3 py-1.5 text-xs rounded-md font-medium cursor-pointer transition-colors inline-flex items-center gap-1 ${
                scope === 'system'
                  ? 'bg-amber-600 text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              System (HKLM · UAC)
            </button>
          </div>

          {/* Sub-mode */}
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
            <button
              type="button"
              onClick={() => setSubMode('path')}
              className={`px-3 py-1.5 text-xs rounded-md font-medium cursor-pointer transition-colors ${
                subMode === 'path'
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Trình sửa PATH ({pathRows.length})
            </button>
            <button
              type="button"
              onClick={() => setSubMode('vars')}
              className={`px-3 py-1.5 text-xs rounded-md font-medium cursor-pointer transition-colors ${
                subMode === 'vars'
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Biến môi trường ({Math.max(0, vars.length - 1)})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 relative">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Lọc đường dẫn / tên biến..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] w-56 focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <button
            type="button"
            onClick={handleOpenBackups}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            Backup / Khôi phục
          </button>

          <button
            type="button"
            onClick={loadEnv}
            disabled={loading}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Tải lại
          </button>

          <button
            type="button"
            onClick={handleSaveAll}
            disabled={saving || pendingChanges.length === 0}
            className="px-3 py-1.5 text-xs rounded-lg bg-[var(--accent)] hover:opacity-90 text-white font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5" />
            {saving
              ? 'Đang lưu...'
              : pendingChanges.length > 0
                ? `Lưu (${pendingChanges.length} thay đổi)${scope === 'system' ? ' · UAC' : ''}`
                : 'Đã đồng bộ'}
          </button>

          {backupsOpen && (
            <div className="absolute right-0 top-10 z-30 w-96 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-xl p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Bản Backup Env (Documents\XExplorer_DevKit_Backup)
                </span>
                <button
                  type="button"
                  onClick={() => setBackupsOpen(false)}
                  className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Đóng
                </button>
              </div>
              {backups.length === 0 ? (
                <div className="text-xs text-[var(--text-secondary)] py-4 text-center">
                  Chưa có file backup nào. Hệ thống tự tạo khi bạn bấm Lưu.
                </div>
              ) : (
                <div className="max-h-64 overflow-y-auto space-y-1.5">
                  {backups.map((b) => (
                    <div
                      key={b.path}
                      className="flex items-center justify-between gap-2 p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {b.name}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          {b.modified_display}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={restoring}
                        onClick={() => handleRestoreBackup(b)}
                        className="px-2 py-1 text-[11px] rounded bg-[var(--accent)] text-white hover:opacity-90 shrink-0 cursor-pointer"
                      >
                        Khôi phục
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Main Content */}
      {subMode === 'path' ? (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          {/* Health banner & Add bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
            <div className="flex items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Hợp lệ: {pathRows.length - brokenCount}
              </span>
              {brokenCount > 0 && (
                <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Không tồn tại: {brokenCount}
                </span>
              )}
              {dupCount > 0 && (
                <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Trùng lặp: {dupCount}
                </span>
              )}
              {(brokenCount > 0 || dupCount > 0) && (
                <button
                  type="button"
                  onClick={handleCleanBrokenAndDuplicates}
                  className="px-2.5 py-1 rounded-md bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Dọn trùng & hỏng
                </button>
              )}
              {pathDirty && (
                <span className="text-[11px] text-[var(--accent)] font-medium">
                  • Đã chỉnh sửa (chưa lưu)
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newPathInput}
                onChange={(e) => setNewPathInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddPath();
                }}
                placeholder="Nhập đường dẫn mới (vd: C:\Tools\bin)..."
                className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] w-64 focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={handleBrowsePathFolder}
                title="Chọn thư mục từ Explorer"
                className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Chọn...
              </button>
              <button
                type="button"
                onClick={handleAddPath}
                className="px-2.5 py-1.5 text-xs rounded-lg bg-[var(--accent)] text-white hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Thêm
              </button>
            </div>
          </div>

          {/* PATH rows */}
          <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
            {filteredPathRows.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--text-secondary)]">
                Không có mục PATH nào phù hợp.
              </div>
            ) : (
              filteredPathRows.map((row) => {
                const realIdx = pathRows.findIndex((r) => r.id === row.id);
                return (
                  <div
                    key={row.id}
                    className="flex items-center gap-2 px-3 py-2 hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    <span className="w-7 text-[11px] font-mono text-[var(--text-secondary)] shrink-0">
                      #{realIdx + 1}
                    </span>

                    <div className="flex-1 min-w-0 space-y-0.5">
                      <input
                        type="text"
                        value={row.raw}
                        onChange={(e) =>
                          handleUpdatePathRow(row.id, e.target.value)
                        }
                        className="w-full px-2 py-1 text-xs font-mono rounded border border-transparent focus:border-[var(--accent)] bg-transparent text-[var(--text-primary)] focus:bg-[var(--bg-app)] focus:outline-none"
                      />
                      {row.expanded !== row.raw && (
                        <div className="px-2 text-[11px] font-mono text-[var(--text-secondary)] truncate">
                          → {row.expanded}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!row.exists && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-rose-500/15 text-rose-400">
                          Không tồn tại
                        </span>
                      )}
                      {row.is_duplicate && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/15 text-amber-400">
                          Trùng lặp
                        </span>
                      )}
                      {row.exists && !row.is_duplicate && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/12 text-emerald-400">
                          Hợp lệ
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => handleMovePath(realIdx, -1)}
                        disabled={realIdx <= 0}
                        title="Đưa lên"
                        className="p-1 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMovePath(realIdx, 1)}
                        disabled={realIdx >= pathRows.length - 1}
                        title="Đưa xuống"
                        className="p-1 rounded hover:bg-[var(--bg-active)] text-[var(--text-secondary)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemovePathRow(row.id)}
                        title="Xóa dòng này"
                        className="p-1 rounded hover:bg-rose-500/15 text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          {/* Add new var */}
          <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
            <input
              type="text"
              value={newVarName}
              onChange={(e) => setNewVarName(e.target.value)}
              placeholder="Tên biến (vd: JAVA_HOME)"
              className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] w-48 focus:outline-none focus:border-[var(--accent)]"
            />
            <input
              type="text"
              value={newVarVal}
              onChange={(e) => setNewVarVal(e.target.value)}
              placeholder="Giá trị..."
              className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={newVarExpand}
                onChange={(e) => setNewVarExpand(e.target.checked)}
              />
              EXPAND_SZ
            </label>
            <button
              type="button"
              onClick={handleAddVar}
              className="px-3 py-1.5 text-xs rounded-lg bg-[var(--accent)] text-white hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm biến
            </button>
          </div>

          {/* Env vars table */}
          <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                <tr>
                  <th className="py-2 px-3 font-medium w-56">Tên biến</th>
                  <th className="py-2 px-3 font-medium">Giá trị</th>
                  <th className="py-2 px-3 font-medium w-28">Loại</th>
                  <th className="py-2 px-3 font-medium w-16 text-right">Xóa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredVars.map((v) => (
                  <tr key={v.name} className="hover:bg-[var(--bg-hover)]">
                    <td className="py-1.5 px-3 font-mono font-semibold text-[var(--text-primary)]">
                      {v.name}
                    </td>
                    <td className="py-1.5 px-3">
                      <input
                        type="text"
                        value={v.value}
                        onChange={(e) => {
                          const val = e.target.value;
                          setVars((prev) =>
                            prev.map((item) =>
                              item.name === v.name
                                ? { ...item, value: val }
                                : item,
                            ),
                          );
                        }}
                        className="w-full px-2 py-1 font-mono text-xs rounded border border-transparent focus:border-[var(--accent)] bg-transparent text-[var(--text-primary)] focus:bg-[var(--bg-app)] focus:outline-none"
                      />
                    </td>
                    <td className="py-1.5 px-3 text-[11px] font-mono text-[var(--text-secondary)]">
                      {v.is_expand_sz ? 'EXPAND_SZ' : 'REG_SZ'}
                    </td>
                    <td className="py-1.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setVars((prev) =>
                            prev.filter((item) => item.name !== v.name),
                          )
                        }
                        title={`Xóa ${v.name}`}
                        className="p-1 rounded hover:bg-rose-500/15 text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
