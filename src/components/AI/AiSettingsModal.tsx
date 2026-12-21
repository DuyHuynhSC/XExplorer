import React, { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  CheckCircle2,
  Globe,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { AiConfig, AiProvider, AiProxyMode } from '../../types/explorer';

const PROVIDER_DEFAULTS: Record<
  AiProvider,
  { label: string; baseUrl: string; placeholderModel: string }
> = {
  openai_compatible: {
    label: 'Local / OpenAI',
    baseUrl: 'http://localhost:11434/v1',
    placeholderModel: 'vd: qwen2.5-coder:7b, gpt-4o-mini',
  },
  gemini: {
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    placeholderModel: 'vd: gemini-2.5-flash, gemini-2.5-pro',
  },
  claude: {
    label: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    placeholderModel: 'vd: claude-sonnet-4-5, claude-3-5-haiku-latest',
  },
};

export const AiSettingsModal: React.FC<{ embedded?: boolean }> = ({
  embedded = false,
}) => {
  const {
    aiSettingsOpen,
    closeAiSettings,
    aiConfig,
    aiProviderConfigs,
    saveAiProviderConfigs,
    aiProfiles,
    activeAiProfileId,
    saveAiProfile,
    selectAiProfile,
    deleteAiProfile,
    pushToast,
  } = useExplorerStore();

  const [providerDrafts, setProviderDrafts] = useState<Record<AiProvider, AiConfig>>(aiProviderConfigs);
  const [draft, setDraft] = useState<AiConfig>(aiConfig);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [profileName, setProfileName] = useState('');

  useEffect(() => {
    if (embedded || aiSettingsOpen) {
      setProviderDrafts({
        ...aiProviderConfigs,
        [aiConfig.provider]: { ...aiConfig },
      });
      setDraft(aiConfig);
      setTestResult(null);
      setModels([]);
    }
  }, [embedded, aiSettingsOpen, aiConfig, aiProviderConfigs]);

  if (!embedded && !aiSettingsOpen) return null;

  const handleSwitchProvider = (nextProvider: AiProvider) => {
    if (nextProvider === draft.provider) return;
    const updatedDrafts: Record<AiProvider, AiConfig> = {
      ...providerDrafts,
      [draft.provider]: { ...draft },
    };
    setProviderDrafts(updatedDrafts);
    const target = updatedDrafts[nextProvider] ?? {
      ...draft,
      provider: nextProvider,
      base_url: PROVIDER_DEFAULTS[nextProvider].baseUrl,
    };
    setDraft({ ...target, provider: nextProvider });
    setModels([]);
    setTestResult(null);
  };

  const handleLoadModels = async () => {
    if (!isTauri()) return;
    setLoadingModels(true);
    try {
      const list = await tauriApi.aiListModels(draft);
      setModels(list);
      if (list.length > 0 && !draft.model) {
        setDraft((d) => ({ ...d, model: list[0] }));
      }
      pushToast('success', `Đã tải ${list.length} model từ server`);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTest = async () => {
    if (!isTauri()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const msg = await tauriApi.aiTestConnection(draft);
      setTestResult({ ok: true, msg });
    } catch (err) {
      setTestResult({ ok: false, msg: String(err) });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const nextDrafts: Record<AiProvider, AiConfig> = {
      ...providerDrafts,
      [draft.provider]: { ...draft },
    };
    setProviderDrafts(nextDrafts);
    saveAiProviderConfigs(nextDrafts, draft.provider);
    pushToast('success', 'Đã lưu cấu hình AI cho các nhà cung cấp');
    if (!embedded) {
      closeAiSettings();
    }
  };

  return (
    <div
      className={
        embedded
          ? 'w-full'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4'
      }
    >
      <form
        onSubmit={handleSave}
        className={
          embedded
            ? 'w-full rounded-lg border flex flex-col overflow-hidden'
            : 'w-full max-w-xl rounded-xl border shadow-2xl flex flex-col overflow-hidden'
        }
        style={{
          backgroundColor: embedded ? 'var(--bg-app)' : 'var(--bg-surface)',
          borderColor: embedded ? 'var(--border-subtle)' : 'var(--border-strong)',
        }}
      >
        {/* Header */}
        <div
          className="px-4 py-3 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--accent)]" />
            <h2 className="text-sm font-semibold">Cấu hình AI (Local / Gemini / Claude)</h2>
          </div>
          {!embedded && (
            <button
              type="button"
              onClick={closeAiSettings}
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div
          className={
            embedded
              ? 'p-4 space-y-3.5 text-xs'
              : 'p-4 space-y-3.5 text-xs max-h-[75vh] overflow-y-auto'
          }
        >
          {/* Saved Profiles */}
          <div className="p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] space-y-2">
            <div className="text-[0.6875rem] font-semibold text-[var(--text-secondary)]">
              AI Profiles (Chuyển nhanh cấu hình)
            </div>
            {aiProfiles.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {aiProfiles.map((p) => (
                  <div
                    key={p.id}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[0.6875rem] ${
                      p.id === activeAiProfileId
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        selectAiProfile(p.id);
                        setDraft(p.config);
                      }}
                      className="cursor-pointer"
                    >
                      {p.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteAiProfile(p.id)}
                      className="text-[var(--text-muted)] hover:text-[var(--destructive)] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-1.5">
              <input
                type="text"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Tên profile mới (vd: Local AI Direct, Gemini Proxy...)"
                className="flex-1 h-7 px-2 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                disabled={!profileName.trim()}
                onClick={() => {
                  saveAiProfile(profileName, draft);
                  setProfileName('');
                }}
                className="h-7 px-2.5 rounded bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <BookmarkPlus className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Lưu Profile</span>
              </button>
            </div>
          </div>

          {/* Provider Switcher */}
          <div>
            <label className="block text-[0.6875rem] font-semibold text-[var(--text-secondary)] mb-1">
              Nhà cung cấp AI (Provider)
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(Object.keys(PROVIDER_DEFAULTS) as AiProvider[]).map((prov) => {
                const cfg = prov === draft.provider ? draft : providerDrafts[prov];
                const configured = Boolean(cfg?.model?.trim());
                return (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => handleSwitchProvider(prov)}
                    className={`py-1.5 px-2 rounded text-[0.6875rem] font-medium border cursor-pointer transition-colors flex items-center justify-center gap-1.5 ${
                      draft.provider === prov
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                        : 'bg-[var(--bg-app)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        configured ? 'bg-emerald-500' : 'bg-[var(--border-strong)]'
                      }`}
                    />
                    <span>{PROVIDER_DEFAULTS[prov].label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-[0.6875rem] font-semibold text-[var(--text-secondary)] mb-1">
              Base URL
            </label>
            <input
              type="text"
              required
              value={draft.base_url}
              onChange={(e) => setDraft({ ...draft, base_url: e.target.value })}
              className="w-full h-8 px-2.5 rounded font-mono-tabular bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="block text-[0.6875rem] font-semibold text-[var(--text-secondary)] mb-1">
              API Key{' '}
              {draft.provider === 'openai_compatible'
                ? '(tùy chọn với Local AI)'
                : draft.provider === 'gemini'
                  ? '(Google AI Studio API Key)'
                  : '(Anthropic API Key)'}
            </label>
            <input
              type="password"
              value={draft.api_key}
              onChange={(e) => setDraft({ ...draft, api_key: e.target.value })}
              placeholder={
                draft.provider === 'gemini'
                  ? 'AIza...'
                  : draft.provider === 'claude'
                    ? 'sk-ant-...'
                    : 'sk-...'
              }
              className="w-full h-8 px-2.5 rounded font-mono-tabular bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[0.6875rem] font-semibold text-[var(--text-secondary)]">
                Model Name
              </label>
              <button
                type="button"
                onClick={handleLoadModels}
                disabled={loadingModels}
                className="text-[0.6875rem] text-[var(--accent)] hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loadingModels ? 'animate-spin' : ''}`} />
                Tải danh sách Model
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={draft.model}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                placeholder={PROVIDER_DEFAULTS[draft.provider].placeholderModel}
                className="flex-1 h-8 px-2.5 rounded font-mono-tabular bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              {models.length > 0 && (
                <select
                  value={models.includes(draft.model) ? draft.model : ''}
                  onChange={(e) => e.target.value && setDraft({ ...draft, model: e.target.value })}
                  className="h-8 px-2 rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] max-w-[190px]"
                >
                  <option value="">Chọn model...</option>
                  {models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Proxy Config */}
          <div className="p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] space-y-2.5">
            <div className="flex items-center gap-1.5 text-[0.6875rem] font-semibold text-[var(--text-primary)]">
              <Globe className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>Cấu hình Proxy kết nối AI Server</span>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'direct', label: 'Bỏ qua Proxy (Trực tiếp)' },
                  { id: 'system', label: 'Proxy hệ thống' },
                  { id: 'custom', label: 'Proxy tùy chỉnh' },
                ] as Array<{ id: AiProxyMode; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDraft({ ...draft, proxy_mode: opt.id })}
                  className={`py-1.5 px-2 rounded text-[0.6875rem] font-medium border cursor-pointer transition-colors ${
                    draft.proxy_mode === opt.id
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {draft.proxy_mode === 'custom' && (
              <input
                type="text"
                value={draft.proxy_url}
                onChange={(e) => setDraft({ ...draft, proxy_url: e.target.value })}
                placeholder="http://proxy.company.local:8080 hoặc socks5://127.0.0.1:1080"
                className="w-full h-8 px-2.5 rounded font-mono-tabular bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            )}

            <label className="flex items-center gap-2 text-[0.6875rem] text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.ignore_tls_errors}
                onChange={(e) => setDraft({ ...draft, ignore_tls_errors: e.target.checked })}
                className="accent-[var(--accent)]"
              />
              <span>Bỏ qua lỗi chứng chỉ SSL tự ký (Self-signed HTTPS nội bộ)</span>
            </label>
          </div>

          {/* Limits */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[0.6875rem] font-semibold text-[var(--text-secondary)] mb-1">
                Giới hạn ký tự đọc từ file
              </label>
              <input
                type="number"
                min={2000}
                max={200000}
                step={1000}
                value={draft.max_chars}
                onChange={(e) =>
                  setDraft({ ...draft, max_chars: Number(e.target.value) || 24000 })
                }
                className="w-full h-8 px-2.5 rounded font-mono-tabular bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-[0.6875rem] font-semibold text-[var(--text-secondary)] mb-1">
                Temperature (0.0 – 1.0)
              </label>
              <input
                type="number"
                min={0}
                max={1}
                step={0.1}
                value={draft.temperature}
                onChange={(e) =>
                  setDraft({ ...draft, temperature: Number(e.target.value) || 0.2 })
                }
                className="w-full h-8 px-2.5 rounded font-mono-tabular bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
              />
            </div>
          </div>

          {testResult && (
            <div
              className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                testResult.ok
                  ? 'bg-[var(--accent-cta-soft)] border-[var(--accent-cta)]/40 text-[var(--accent-cta)]'
                  : 'bg-[var(--destructive-soft)] border-[var(--destructive)]/40 text-[var(--destructive)]'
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
        </div>

        {/* Footer */}
        <div
          className="px-4 py-2.5 border-t flex items-center justify-between"
          style={{
            backgroundColor: 'var(--bg-app)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="px-3 py-1.5 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Kiểm tra kết nối</span>
          </button>

          <div className="flex items-center gap-2">
            {!embedded && (
              <button
                type="button"
                onClick={closeAiSettings}
                className="px-3 py-1.5 rounded text-xs bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                Hủy
              </button>
            )}
            <button
              type="submit"
              className="px-4 py-1.5 rounded text-xs font-semibold bg-[var(--accent)] text-slate-950 hover:opacity-90 cursor-pointer"
            >
              Lưu cấu hình
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
