import React, { useEffect, useState } from 'react';
import { open as openFolderDialog } from '@tauri-apps/plugin-dialog';
import {
  CheckCircle2,
  FolderOpen,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { AiProxyMode, RedmineAuthMode, RedmineProfile } from '../../types/explorer';

interface RedmineProfileModalProps {
  open: boolean;
  profiles: RedmineProfile[];
  activeProfileId: string | null;
  onClose: () => void;
  onSaveProfiles: (next: RedmineProfile[], selectId?: string) => Promise<void>;
}

function emptyProfile(): RedmineProfile {
  return {
    id: `rm_${Date.now().toString(36)}`,
    name: 'Redmine Công ty',
    base_url: 'https://redmine.example.com',
    auth_mode: 'api_key',
    api_key: '',
    username: '',
    password: '',
    default_project_id: '',
    proxy_mode: 'system',
    proxy_url: '',
    ignore_tls_errors: false,
    linked_workspace_path: '',
  };
}

export const RedmineProfileModal: React.FC<RedmineProfileModalProps> = ({
  open,
  profiles,
  activeProfileId,
  onClose,
  onSaveProfiles,
}) => {
  const pushToast = useExplorerStore((s) => s.pushToast);
  const [selectedId, setSelectedId] = useState<string>('');
  const [draft, setDraft] = useState<RedmineProfile>(emptyProfile);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setTestResult(null);
    const target =
      profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? emptyProfile();
    setSelectedId(target.id);
    setDraft({ ...target });
  }, [open, profiles, activeProfileId]);

  if (!open) return null;

  const handleSelectProfile = (p: RedmineProfile) => {
    setSelectedId(p.id);
    setDraft({ ...p });
    setTestResult(null);
  };

  const handleCreateNew = () => {
    const fresh = emptyProfile();
    setSelectedId(fresh.id);
    setDraft(fresh);
    setTestResult(null);
  };

  const handleBrowseWorkspace = async () => {
    if (!isTauri()) return;
    try {
      const picked = await openFolderDialog({
        directory: true,
        multiple: false,
        title: 'Chọn thư mục Source Code mặc định cho Redmine Profile',
      });
      if (typeof picked === 'string' && picked.trim()) {
        setDraft((d) => ({ ...d, linked_workspace_path: picked }));
      }
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const handleTest = async () => {
    if (!isTauri()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const msg = await tauriApi.redmineTestConnection(draft);
      setTestResult({ ok: true, msg });
    } catch (err) {
      setTestResult({ ok: false, msg: String(err) });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim() || !draft.base_url.trim()) {
      pushToast('error', 'Vui lòng nhập Tên Profile và URL Redmine.');
      return;
    }
    setSaving(true);
    try {
      const exists = profiles.some((p) => p.id === draft.id);
      const next = exists
        ? profiles.map((p) => (p.id === draft.id ? { ...draft } : p))
        : [...profiles, { ...draft }];
      await onSaveProfiles(next, draft.id);
      pushToast('success', `Đã lưu Redmine Profile "${draft.name}"`);
      onClose();
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const exists = profiles.some((p) => p.id === draft.id);
    if (!exists) {
      handleCreateNew();
      return;
    }
    const next = profiles.filter((p) => p.id !== draft.id);
    await onSaveProfiles(next, next[0]?.id);
    if (next[0]) {
      setSelectedId(next[0].id);
      setDraft({ ...next[0] });
    } else {
      handleCreateNew();
    }
    pushToast('info', 'Đã xóa Redmine Profile');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-pink-400" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Quản lý Kết nối Redmine (Profiles)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left profile list */}
          <div className="w-56 shrink-0 border-r border-[var(--border-subtle)] p-2.5 flex flex-col gap-2 bg-[var(--bg-base)]/40 overflow-y-auto">
            <button
              type="button"
              onClick={handleCreateNew}
              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm Profile mới
            </button>

            <div className="space-y-1">
              {profiles.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectProfile(p)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                    selectedId === p.id
                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="truncate">{p.name}</div>
                  <div className="text-[10px] opacity-70 truncate">{p.base_url}</div>
                </button>
              ))}
              {profiles.length === 0 && (
                <div className="text-[11px] text-[var(--text-muted)] px-2 py-4 text-center">
                  Chưa có profile nào. Điền thông tin bên phải để tạo mới.
                </div>
              )}
            </div>
          </div>

          {/* Right form */}
          <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-4 space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Tên Profile
                </label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder="vd: Redmine Dự án A"
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Base URL Redmine
                </label>
                <input
                  type="text"
                  value={draft.base_url}
                  onChange={(e) => setDraft((d) => ({ ...d, base_url: e.target.value }))}
                  placeholder="https://redmine.company.com"
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Phương thức xác thực (mã hóa DPAPI trên Windows)
              </label>
              <div className="flex gap-2">
                {(['api_key', 'basic'] as RedmineAuthMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, auth_mode: mode }))}
                    className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${
                      draft.auth_mode === mode
                        ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)] font-medium'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {mode === 'api_key' ? 'REST API Key (Khuyên dùng)' : 'Basic Auth (User / Pass)'}
                  </button>
                ))}
              </div>
            </div>

            {draft.auth_mode === 'api_key' ? (
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Redmine API Key (My account → API access key)
                </label>
                <input
                  type="password"
                  value={draft.api_key}
                  onChange={(e) => setDraft((d) => ({ ...d, api_key: e.target.value }))}
                  placeholder="Nhập X-Redmine-API-Key..."
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    value={draft.username}
                    onChange={(e) => setDraft((d) => ({ ...d, username: e.target.value }))}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    value={draft.password}
                    onChange={(e) => setDraft((d) => ({ ...d, password: e.target.value }))}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Default Project Identifier / ID (tùy chọn)
                </label>
                <input
                  type="text"
                  value={draft.default_project_id}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, default_project_id: e.target.value }))
                  }
                  placeholder="vd: core-app hoặc 12"
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Thư mục Source Code liên kết (tùy chọn)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={draft.linked_workspace_path}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, linked_workspace_path: e.target.value }))
                    }
                    placeholder="C:\SourceCode\..."
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={handleBrowseWorkspace}
                    title="Chọn thư mục"
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                <Globe className="w-3.5 h-3.5 text-sky-400" />
                Mạng, Proxy & SSL nội bộ
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                    Chế độ Proxy
                  </label>
                  <select
                    value={draft.proxy_mode}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, proxy_mode: e.target.value as AiProxyMode }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                  >
                    <option value="system">Theo hệ thống (System Proxy)</option>
                    <option value="direct">Bỏ qua Proxy (Kết nối trực tiếp)</option>
                    <option value="custom">Proxy tùy chỉnh</option>
                  </select>
                </div>

                {draft.proxy_mode === 'custom' && (
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Proxy URL
                    </label>
                    <input
                      type="text"
                      value={draft.proxy_url}
                      onChange={(e) => setDraft((d) => ({ ...d, proxy_url: e.target.value }))}
                      placeholder="http://127.0.0.1:8080"
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-base)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                    />
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.ignore_tls_errors}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, ignore_tls_errors: e.target.checked }))
                  }
                />
                <span>Bỏ qua lỗi chứng chỉ SSL tự ký (Self-signed / Redmine nội bộ)</span>
              </label>
            </div>

            {testResult && (
              <div
                className={`flex items-start gap-2 p-2.5 rounded-lg text-xs border ${
                  testResult.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span className="break-words">{testResult.msg}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={testing}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                >
                  {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Kiểm tra kết nối
                </button>
                {profiles.some((p) => p.id === draft.id) && (
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Xóa
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Đang lưu...' : 'Lưu Profile'}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
