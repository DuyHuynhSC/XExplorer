import React, { useCallback, useEffect, useState } from 'react';
import { open as openFolderDialog } from '@tauri-apps/plugin-dialog';
import {
  Bot,
  Bug,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  ExternalLink,
  FileText,
  FolderCode,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Menu,
  MessageSquare,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  RedmineAgentMode,
  RedmineAnalyzedScopeState,
  RedmineAnalyzedStore,
  RedmineAttachment,
  RedmineAttachmentContent,
  RedmineFilterPreset,
  RedmineFilterRule,
  RedmineIssueDetail,
  RedmineIssueSummary,
  RedmineMetadata,
  RedmineProfile,
  RedmineProjectContext,
} from '../../types/explorer';
import { findPane } from '../../utils/layoutTree';
import {
  buildIssueWebUrl,
  classifyIssueKind,
  createDefaultFilters,
  formatFileBytes,
  formatRedmineDate,
  getAnalyzedScopeKey,
  getIssueAnalyzedStatus,
  partitionAnalyzedIssues,
} from '../../utils/redmineHelpers';
import { RedmineAgentPanel } from './RedmineAgentPanel';
import { RedmineFilterBuilder } from './RedmineFilterBuilder';
import { RedmineProfileModal } from './RedmineProfileModal';

export const RedmineAiHub: React.FC<{ embedded?: boolean }> = () => {
  const aiConfig = useExplorerStore((s) => s.aiConfig);
  const aiProviderConfigs = useExplorerStore((s) => s.aiProviderConfigs);
  const aiProfiles = useExplorerStore((s) => s.aiProfiles);
  const activeAiProfileId = useExplorerStore((s) => s.activeAiProfileId);
  const switchAiProvider = useExplorerStore((s) => s.switchAiProvider);
  const selectAiProfile = useExplorerStore((s) => s.selectAiProfile);
  const openAiSettings = useExplorerStore((s) => s.openAiSettings);
  const pushToast = useExplorerStore((s) => s.pushToast);

  const [profiles, setProfiles] = useState<RedmineProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string>('');
  const [profileRevision, setProfileRevision] = useState(0);
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  const [metadata, setMetadata] = useState<RedmineMetadata | null>(null);
  const [projectContext, setProjectContext] = useState<RedmineProjectContext | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [selectedQueryId, setSelectedQueryId] = useState<number | null>(null);

  const [filters, setFilters] = useState<RedmineFilterRule[]>(createDefaultFilters);
  const [presets, setPresets] = useState<RedmineFilterPreset[]>([]);
  const [searchText, setSearchText] = useState('');

  const [issues, setIssues] = useState<RedmineIssueSummary[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const limit = 25;
  const [loadingList, setLoadingList] = useState(false);

  const [selectedIssueId, setSelectedIssueId] = useState<number | null>(null);
  const [issueDetail, setIssueDetail] = useState<RedmineIssueDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [workspacePath, setWorkspacePath] = useState<string>('');
  const [useWorkspace, setUseWorkspace] = useState<boolean>(true);
  const [batchTriggerCount, setBatchTriggerCount] = useState(0);
  const [issueTabTriggerCount, setIssueTabTriggerCount] = useState(0);
  const [batchAllIssues, setBatchAllIssues] = useState<RedmineIssueSummary[] | null>(null);
  const [batchIncremental, setBatchIncremental] = useState(false);
  const [fetchingBatchAll, setFetchingBatchAll] = useState(false);
  const [analyzedStore, setAnalyzedStore] = useState<RedmineAnalyzedStore>({});
  const [hideAnalyzed, setHideAnalyzed] = useState(false);

  const [listCollapsed, setListCollapsed] = useState(false);
  const [detailCollapsed, setDetailCollapsed] = useState(false);

  // Attachment preview modal state
  const [previewAttachment, setPreviewAttachment] = useState<RedmineAttachment | null>(null);
  const [attText, setAttText] = useState<RedmineAttachmentContent | null>(null);
  const [attImageUrl, setAttImageUrl] = useState<string | null>(null);
  const [loadingAtt, setLoadingAtt] = useState(false);

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? null;

  useEffect(() => {
    if (!isTauri()) return;
    Promise.all([
      tauriApi.loadRedmineProfiles(),
      tauriApi.loadRedmineFilterPresets(),
      tauriApi.loadAppData('redmine_analyzed_state'),
    ])
      .then(([loadedProfiles, loadedPresets, analyzedRaw]) => {
        if (analyzedRaw) {
          try {
            setAnalyzedStore(JSON.parse(analyzedRaw) as RedmineAnalyzedStore);
          } catch {
            // ignore corrupted json
          }
        }
        setProfiles(loadedProfiles);
        setPresets(loadedPresets);
        if (loadedProfiles.length > 0) {
          setActiveProfileId(loadedProfiles[0].id);
          if (loadedProfiles[0].default_project_id) {
            setSelectedProjectId(loadedProfiles[0].default_project_id);
          }
          if (loadedProfiles[0].linked_workspace_path) {
            setWorkspacePath(loadedProfiles[0].linked_workspace_path);
          }
        }
      })
      .catch((err) => pushToast('error', String(err)));
  }, [pushToast]);

  const fetchIssues = useCallback(
    async (
      prof: RedmineProfile,
      projId: string,
      activeFilters: RedmineFilterRule[],
      qText: string,
      qId: number | null,
      nextOffset: number,
    ) => {
      if (!isTauri()) return;
      setLoadingList(true);
      try {
        const res = await tauriApi.redmineListIssues(prof, {
          project_id: projId || null,
          query_id: qId,
          search_text: qText.trim() || null,
          filters: activeFilters,
          sort: 'updated_on:desc',
          offset: nextOffset,
          limit,
        });
        setIssues(res.issues);
        setTotalCount(res.total_count);
        setOffset(res.offset);
      } catch (err) {
        pushToast('error', String(err));
      } finally {
        setLoadingList(false);
      }
    },
    [pushToast],
  );

  // Load metadata & issues when profile changes
  useEffect(() => {
    if (!activeProfile || !isTauri()) return;
    let cancelled = false;
    (async () => {
      let targetProj = selectedProjectId || activeProfile.default_project_id || '';
      try {
        const meta = await tauriApi.redmineFetchMetadata(activeProfile);
        if (cancelled) return;
        setMetadata(meta);
        if (!targetProj && meta.projects[0]) {
          targetProj = meta.projects[0].identifier || String(meta.projects[0].id);
        }
        if (targetProj !== selectedProjectId) {
          setSelectedProjectId(targetProj);
        }
      } catch (err) {
        if (!cancelled) pushToast('error', String(err));
      }

      if (cancelled) return;
      await fetchIssues(
        activeProfile,
        targetProj,
        filters,
        searchText,
        selectedQueryId,
        0,
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProfile?.id, profileRevision]);

  // Load project context (versions, categories, members, discovered custom fields)
  useEffect(() => {
    if (!activeProfile || !selectedProjectId || !isTauri()) {
      setProjectContext(null);
      return;
    }
    let cancelled = false;
    tauriApi
      .redmineFetchProjectContext(activeProfile, selectedProjectId)
      .then((ctx) => {
        if (!cancelled) setProjectContext(ctx);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeProfile?.id, selectedProjectId]);

  const handleSelectIssue = async (issueId: number) => {
    if (!activeProfile || !isTauri()) return;
    setSelectedIssueId(issueId);
    setLoadingDetail(true);
    try {
      const detail = await tauriApi.redmineGetIssueDetail(activeProfile, issueId);
      setIssueDetail(detail);
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleUseExplorerFolder = () => {
    const st = useExplorerStore.getState();
    const pane = findPane(st.layoutTree, st.activePaneId);
    const tab = pane?.tabs.find((t) => t.id === pane.activeTabId);
    if (tab?.path) {
      setWorkspacePath(tab.path);
      setUseWorkspace(true);
      pushToast('success', `Đã gắn workspace: ${tab.path}`);
    } else {
      pushToast('info', 'Không tìm thấy thư mục đang mở trên Explorer.');
    }
  };

  const handleBrowseWorkspace = async () => {
    if (!isTauri()) return;
    try {
      const picked = await openFolderDialog({
        directory: true,
        multiple: false,
        title: 'Chọn thư mục Source Code local cho AI Agent',
      });
      if (typeof picked === 'string' && picked.trim()) {
        setWorkspacePath(picked);
        setUseWorkspace(true);
      }
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const handleSaveProfiles = async (next: RedmineProfile[], selectId?: string) => {
    await tauriApi.saveRedmineProfiles(next);
    setProfiles(next);
    setProfileRevision((r) => r + 1);
    if (selectId) {
      setActiveProfileId(selectId);
      const found = next.find((p) => p.id === selectId);
      if (found?.linked_workspace_path) {
        setWorkspacePath(found.linked_workspace_path);
      }
      if (found?.default_project_id !== undefined) {
        setSelectedProjectId(found.default_project_id);
      }
    }
  };

  const handleSavePreset = async (name: string) => {
    const preset: RedmineFilterPreset = {
      id: `rmp_${Date.now().toString(36)}`,
      name,
      project_id: selectedProjectId,
      filters,
    };
    const next = [...presets, preset];
    setPresets(next);
    await tauriApi.saveRedmineFilterPresets(next).catch(() => {});
    pushToast('success', `Đã lưu preset "${name}"`);
  };

  const handleDeletePreset = async (id: string) => {
    const next = presets.filter((p) => p.id !== id);
    setPresets(next);
    await tauriApi.saveRedmineFilterPresets(next).catch(() => {});
  };

  const handleOpenAttachment = async (att: RedmineAttachment) => {
    if (!activeProfile || !isTauri()) return;
    setPreviewAttachment(att);
    setAttText(null);
    setAttImageUrl(null);
    setLoadingAtt(true);
    try {
      if (att.content_type.toLowerCase().startsWith('image/')) {
        const dataUrl = await tauriApi.redmineFetchAttachmentDataUrl(
          activeProfile,
          att.content_url,
          att.content_type,
        );
        setAttImageUrl(dataUrl);
      } else {
        const res = await tauriApi.redmineReadAttachmentText(
          activeProfile,
          att.content_url,
          att.filename,
          att.content_type,
          131_072,
        );
        setAttText(res);
      }
    } catch (err) {
      pushToast('error', String(err));
    } finally {
      setLoadingAtt(false);
    }
  };

  const scopeKey = activeProfile
    ? getAnalyzedScopeKey(activeProfile.id, selectedProjectId)
    : '__none__';
  const currentScopeState: RedmineAnalyzedScopeState = analyzedStore[scopeKey] ?? {
    issues: {},
    last_batch_report: null,
    last_batch_at: null,
    last_batch_count: 0,
  };

  const persistAnalyzedStore = useCallback(
    (next: RedmineAnalyzedStore) => {
      setAnalyzedStore(next);
      if (isTauri()) {
        tauriApi
          .saveAppData('redmine_analyzed_state', JSON.stringify(next))
          .catch(() => {});
      }
    },
    [],
  );

  const handleAnalysisCompleted = useCallback(
    (info: {
      mode: RedmineAgentMode;
      issueId: number | null;
      batchIssues: RedmineIssueSummary[];
      finalMarkdown: string;
    }) => {
      if (!activeProfile) return;
      const now = Date.now();
      const prevScope: RedmineAnalyzedScopeState = analyzedStore[scopeKey] ?? {
        issues: {},
        last_batch_report: null,
        last_batch_at: null,
        last_batch_count: 0,
      };
      const nextIssues = { ...prevScope.issues };

      if (info.mode === 'batch_triage') {
        for (const it of info.batchIssues) {
          nextIssues[String(it.id)] = {
            issue_id: it.id,
            updated_on: it.updated_on,
            analyzed_at: now,
            mode: 'batch_triage',
          };
        }
        const prevHist = prevScope.batch_history ?? [];
        const newEntry = {
          id: `bh_${now.toString(36)}`,
          created_at: now,
          issue_count: Object.keys(nextIssues).length,
          incremental: batchIncremental,
          report_markdown: info.finalMarkdown,
        };
        persistAnalyzedStore({
          ...analyzedStore,
          [scopeKey]: {
            issues: nextIssues,
            last_batch_report: info.finalMarkdown,
            last_batch_at: now,
            last_batch_count: Object.keys(nextIssues).length,
            batch_history: [newEntry, ...prevHist].slice(0, 20),
            issue_history: prevScope.issue_history ?? {},
          },
        });
      } else if (info.issueId) {
        const found =
          (issueDetail?.summary.id === info.issueId ? issueDetail.summary : null) ??
          issues.find((x) => x.id === info.issueId) ??
          batchAllIssues?.find((x) => x.id === info.issueId);
        nextIssues[String(info.issueId)] = {
          issue_id: info.issueId,
          updated_on: found?.updated_on ?? '',
          analyzed_at: now,
          mode: info.mode,
        };
        const prevIssueHistMap = prevScope.issue_history ?? {};
        const prevList = prevIssueHistMap[String(info.issueId)] ?? [];
        const newIssueEntry = {
          id: `ih_${now.toString(36)}`,
          issue_id: info.issueId,
          mode: info.mode,
          created_at: now,
          report_markdown: info.finalMarkdown,
        };
        persistAnalyzedStore({
          ...analyzedStore,
          [scopeKey]: {
            ...prevScope,
            issues: nextIssues,
            issue_history: {
              ...prevIssueHistMap,
              [String(info.issueId)]: [newIssueEntry, ...prevList].slice(0, 5),
            },
          },
        });
      }
    },
    [
      activeProfile,
      analyzedStore,
      scopeKey,
      persistAnalyzedStore,
      issueDetail,
      issues,
      batchAllIssues,
      batchIncremental,
    ],
  );

  const handleDeleteBatchHistory = useCallback(
    (id: string) => {
      const prevScope = analyzedStore[scopeKey];
      if (!prevScope) return;
      const nextHist = (prevScope.batch_history ?? []).filter((h) => h.id !== id);
      persistAnalyzedStore({
        ...analyzedStore,
        [scopeKey]: {
          ...prevScope,
          batch_history: nextHist,
          last_batch_report: nextHist[0]?.report_markdown ?? null,
          last_batch_at: nextHist[0]?.created_at ?? null,
        },
      });
    },
    [analyzedStore, scopeKey, persistAnalyzedStore],
  );

  const handleResetAnalyzed = async () => {
    const count = Object.keys(currentScopeState.issues).length;
    if (count === 0 && !currentScopeState.last_batch_report) return;
    const ok = await useExplorerStore.getState().confirmAction({
      title: 'Xóa dấu đã phân tích',
      message: `Xóa trạng thái đã phân tích (${count} issues) và báo cáo tổng kết cũ cho project này?`,
      confirmLabel: 'Xóa dấu',
      variant: 'danger',
    });
    if (!ok) return;
    const next = { ...analyzedStore };
    delete next[scopeKey];
    persistAnalyzedStore(next);
    pushToast('info', 'Đã xóa dấu các issues đã phân tích.');
  };

  const handleRunBatchAll = async (forceFull = false) => {
    if (!activeProfile || !isTauri() || fetchingBatchAll) return;

    let allList: RedmineIssueSummary[] = issues;
    if (totalCount > issues.length) {
      setFetchingBatchAll(true);
      try {
        const res = await tauriApi.redmineListAllIssues(
          activeProfile,
          {
            project_id: selectedProjectId || null,
            query_id: selectedQueryId,
            search_text: searchText.trim() || null,
            filters,
            sort: 'updated_on:desc',
            offset: 0,
            limit: 100,
          },
          20,
        );
        allList = res.issues;
        pushToast(
          res.truncated ? 'info' : 'success',
          res.truncated
            ? `Đã gom ${res.issues.length}/${res.total_count} issues (${res.requests_made} requests — đạt giới hạn an toàn 20 requests).`
            : `Đã gom toàn bộ ${res.issues.length} issues (${res.requests_made} requests).`,
        );
      } catch (err) {
        pushToast('error', String(err));
        setFetchingBatchAll(false);
        return;
      } finally {
        setFetchingBatchAll(false);
      }
    }

    if (forceFull || !currentScopeState.last_batch_report) {
      setBatchIncremental(false);
      setBatchAllIssues(allList);
      setBatchTriggerCount((c) => c + 1);
      return;
    }

    const { pendingIssues, newCount, updatedCount, analyzedCount } =
      partitionAnalyzedIssues(allList, currentScopeState);

    if (pendingIssues.length === 0) {
      const ok = await useExplorerStore.getState().confirmAction({
        title: 'Tất cả issues đã được phân tích',
        message: `Toàn bộ ${allList.length} issues hiện tại đều đã có trong báo cáo tổng kết gần nhất. Bạn có muốn phân tích lại toàn bộ từ đầu không?`,
        confirmLabel: 'Phân tích lại toàn bộ',
      });
      if (!ok) return;
      setBatchIncremental(false);
      setBatchAllIssues(allList);
      setBatchTriggerCount((c) => c + 1);
      return;
    }

    if (analyzedCount > 0) {
      setBatchIncremental(true);
      setBatchAllIssues(pendingIssues);
      pushToast(
        'info',
        `Phát hiện ${newCount} issue mới, ${updatedCount} issue cập nhật (giữ nguyên ${analyzedCount} đã phân tích) — đang tổng kết gộp...`,
      );
      setBatchTriggerCount((c) => c + 1);
    } else {
      setBatchIncremental(false);
      setBatchAllIssues(allList);
      setBatchTriggerCount((c) => c + 1);
    }
  };

  const activeIssueSummary =
    issueDetail?.summary ??
    issues.find((i) => i.id === selectedIssueId) ??
    null;

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)] overflow-hidden">
      {/* Top Header Bar */}
      <header className="shrink-0 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 pr-2 border-r border-[var(--border-subtle)]">
            <Bug className="w-4 h-4 text-pink-400" />
            <span className="text-xs font-semibold">Redmine AI</span>
          </div>

          {/* Profile selector */}
          <select
            value={activeProfile?.id ?? ''}
            onChange={(e) => {
              const id = e.target.value;
              setActiveProfileId(id);
              const found = profiles.find((p) => p.id === id);
              if (found?.default_project_id) {
                setSelectedProjectId(found.default_project_id);
              }
              if (found?.linked_workspace_path) {
                setWorkspacePath(found.linked_workspace_path);
              }
            }}
            className="px-2 py-1 rounded-md text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
          >
            {profiles.length === 0 && <option value="">(Chưa có Profile)</option>}
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setProfileModalOpen(true)}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Kết nối Redmine
          </button>

          {/* Project selector */}
          <select
            value={selectedProjectId}
            onChange={(e) => {
              const pid = e.target.value;
              setSelectedProjectId(pid);
              if (activeProfile) {
                fetchIssues(activeProfile, pid, filters, searchText, selectedQueryId, 0);
              }
            }}
            className="min-w-[260px] max-w-[320px] px-2 py-1 rounded-md text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
          >
            <option value="">Tất cả Projects</option>
            {(metadata?.projects ?? []).map((p) => {
              const val = p.identifier || String(p.id);
              return (
                <option key={`${p.id}-${val}`} value={val}>
                  {p.name}
                </option>
              );
            })}
          </select>
        </div>

        {/* Right: Workspace context + AI Model + Batch Triage */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--bg-app)] border border-[var(--border-subtle)]">
            <input
              type="checkbox"
              checked={useWorkspace}
              onChange={(e) => setUseWorkspace(e.target.checked)}
              title="Bật/tắt ngữ cảnh Source Code local cho AI Agent"
              className="cursor-pointer"
            />
            <FolderCode className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span
              className="text-[11px] max-w-[180px] truncate text-[var(--text-secondary)]"
              title={workspacePath || 'Chưa chọn thư mục source code'}
            >
              {workspacePath || 'Chưa gắn code local'}
            </span>
            <button
              type="button"
              onClick={handleUseExplorerFolder}
              title="Lấy thư mục đang mở trên tab Explorer hiện tại"
              className="px-1.5 py-0.5 rounded text-[10px] bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/25 cursor-pointer"
            >
              Tab hiện tại
            </button>
            <button
              type="button"
              onClick={handleBrowseWorkspace}
              title="Chọn thư mục khác..."
              className="px-1.5 py-0.5 rounded text-[10px] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              Chọn...
            </button>
          </div>

          <div className="flex items-center gap-1">
            <select
              value={
                activeAiProfileId
                  ? `profile:${activeAiProfileId}`
                  : `provider:${aiConfig.provider}`
              }
              onChange={(e) => {
                const val = e.target.value;
                if (val.startsWith('profile:')) {
                  selectAiProfile(val.slice('profile:'.length));
                } else if (val.startsWith('provider:')) {
                  switchAiProvider(
                    val.slice('provider:'.length) as 'openai_compatible' | 'gemini' | 'claude',
                  );
                }
              }}
              title="Chuyển nhanh Nhà cung cấp AI hoặc AI Profile"
              className="max-w-[200px] px-2 py-1 rounded-md text-[11px] bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
            >
              <optgroup label="Nhà cung cấp (Providers)">
                <option value="provider:openai_compatible">
                  Local / OpenAI ({aiProviderConfigs.openai_compatible.model || 'chưa đặt model'})
                </option>
                <option value="provider:gemini">
                  Google Gemini ({aiProviderConfigs.gemini.model || 'chưa đặt model'})
                </option>
                <option value="provider:claude">
                  Anthropic Claude ({aiProviderConfigs.claude.model || 'chưa đặt model'})
                </option>
              </optgroup>
              {aiProfiles.length > 0 && (
                <optgroup label="AI Profiles đã lưu">
                  {aiProfiles.map((p) => (
                    <option key={p.id} value={`profile:${p.id}`}>
                      {p.name} ({p.config.model || p.config.provider})
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button
              type="button"
              onClick={openAiSettings}
              title="Cấu hình chi tiết AI (Base URL, API Key, Model, Proxy)"
              className="p-1.5 rounded-md bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Cpu className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleRunBatchAll(false)}
              disabled={(issues.length === 0 && totalCount === 0) || fetchingBatchAll}
              title="Chỉ phân tích các issues mới/cập nhật và tổng kết gộp với báo cáo trước (tối đa 20 requests)"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-pink-600/90 text-white hover:bg-pink-600 cursor-pointer disabled:opacity-40"
            >
              {fetchingBatchAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {currentScopeState.last_batch_report
                ? `Phân tích mới & Tổng kết (${totalCount || issues.length})`
                : `Phân tích tất cả (${totalCount || issues.length})`}
            </button>
            {(Object.keys(currentScopeState.issues).length > 0 ||
              currentScopeState.last_batch_report) && (
              <button
                type="button"
                onClick={handleResetAnalyzed}
                title="Xóa dấu đã phân tích để phân tích lại từ đầu"
                className="p-1.5 rounded-md border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-rose-400 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Empty state if no profiles */}
      {!activeProfile ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <Bot className="w-12 h-12 text-pink-400 mb-3 opacity-80" />
          <h3 className="text-base font-semibold mb-1">Kết nối Redmine để bắt đầu</h3>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mb-4">
            Thêm Redmine Profile (URL + API Key hoặc Username/Password) để duyệt issue với bộ lọc động, xem log/ảnh đính kèm và để AI Agent tự động phân tích lỗi & soạn Q&A kết hợp source code local.
          </p>
          <button
            type="button"
            onClick={() => setProfileModalOpen(true)}
            className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer"
          >
            Cấu hình Redmine Profile
          </button>
        </div>
      ) : (
        <>
          {/* Dynamic Redmine-style Filter Builder */}
          <RedmineFilterBuilder
            filters={filters}
            onChange={setFilters}
            onApply={(override) =>
              fetchIssues(
                activeProfile,
                selectedProjectId,
                override ?? filters,
                searchText,
                selectedQueryId,
                0,
              )
            }
            metadata={metadata}
            projectContext={projectContext}
            presets={presets}
            onSavePreset={handleSavePreset}
            onSelectPreset={(preset) => {
              setFilters(preset.filters);
              if (preset.project_id) setSelectedProjectId(preset.project_id);
              fetchIssues(
                activeProfile,
                preset.project_id || selectedProjectId,
                preset.filters,
                searchText,
                null,
                0,
              );
            }}
            onDeletePreset={handleDeletePreset}
            selectedQueryId={selectedQueryId}
            onSelectSavedQuery={(qid) => {
              setSelectedQueryId(qid);
              fetchIssues(activeProfile, selectedProjectId, filters, searchText, qid, 0);
            }}
          />

          {/* 3-Column Workspace: Left (Collapsible Issues) | Center (Max-Width AI) | Right (Collapsible Detail) */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* Left Column: Issue List (Hamburger Collapsible) */}
            {listCollapsed ? (
              <aside className="w-11 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 flex flex-col items-center py-2 gap-3 select-none">
                <button
                  type="button"
                  onClick={() => setListCollapsed(false)}
                  title="Mở rộng danh sách Issues"
                  className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <span
                  className="text-[10px] font-medium text-[var(--text-muted)] tracking-wider"
                  style={{ writingMode: 'vertical-rl' }}
                >
                  Issues ({totalCount || issues.length})
                </span>
              </aside>
            ) : (
              <section className="w-[320px] shrink-0 border-r border-[var(--border-subtle)] flex flex-col bg-[var(--bg-elevated)]/40 overflow-hidden">
                <div className="px-2.5 py-1.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0 bg-[var(--bg-elevated)]">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setListCollapsed(true)}
                      title="Thu gọn danh sách Issues"
                      className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <Menu className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-semibold truncate">
                      Issues ({totalCount || issues.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setHideAnalyzed((v) => !v)}
                    title="Ẩn/hiện các issues đã phân tích"
                    className={`px-1.5 py-0.5 rounded text-[10px] border cursor-pointer shrink-0 ${
                      hideAnalyzed
                        ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)] font-medium'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {hideAnalyzed ? 'Đang ẩn đã xong' : 'Chưa xong'}
                  </button>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    fetchIssues(
                      activeProfile,
                      selectedProjectId,
                      filters,
                      searchText,
                      selectedQueryId,
                      0,
                    );
                  }}
                  className="p-2 border-b border-[var(--border-subtle)] flex items-center gap-1.5"
                >
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="Tìm tiêu đề hoặc #ID..."
                      className="w-full pl-8 pr-2 py-1 rounded-md text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      fetchIssues(
                        activeProfile,
                        selectedProjectId,
                        filters,
                        searchText,
                        selectedQueryId,
                        offset,
                      )
                    }
                    title="Làm mới"
                    className="p-1.5 rounded-md border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                  </button>
                </form>

                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--border-subtle)]/60">
                  {loadingList && issues.length === 0 ? (
                    <div className="flex items-center justify-center py-10 text-xs text-[var(--text-secondary)] gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Đang tải issues...
                    </div>
                  ) : issues.length === 0 ? (
                    <div className="py-10 px-4 text-center text-xs text-[var(--text-muted)]">
                      Không có issue nào khớp bộ lọc hiện tại.
                    </div>
                  ) : (
                    issues
                      .filter(
                        (it) =>
                          !hideAnalyzed ||
                          getIssueAnalyzedStatus(it, currentScopeState) !== 'analyzed',
                      )
                      .map((it) => {
                      const kind = classifyIssueKind(it);
                      const analyzedStatus = getIssueAnalyzedStatus(it, currentScopeState);
                      const active = selectedIssueId === it.id;
                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => handleSelectIssue(it.id)}
                          className={`w-full text-left px-3 py-2.5 transition-colors cursor-pointer ${
                            active
                              ? 'bg-[var(--bg-active)]'
                              : analyzedStatus === 'analyzed'
                              ? 'opacity-70 hover:opacity-100 hover:bg-[var(--bg-hover)]'
                              : 'hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5 mb-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[11px] font-mono font-semibold text-[var(--accent)]">
                                #{it.id}
                              </span>
                              {analyzedStatus === 'analyzed' && (
                                <span
                                  title="Đã phân tích"
                                  className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[9px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                                >
                                  <CheckCircle2 className="w-2.5 h-2.5" />
                                  Đã xong
                                </span>
                              )}
                              {analyzedStatus === 'updated' && (
                                <span
                                  title="Có cập nhật mới từ sau lần phân tích trước"
                                  className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[9px] bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                >
                                  <Clock className="w-2.5 h-2.5" />
                                  Mới sửa
                                </span>
                              )}
                              <span
                                className={`px-1.5 py-0.2 rounded text-[10px] font-medium ${
                                  kind === 'bug'
                                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                    : kind === 'qa'
                                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                    : 'bg-slate-500/20 text-[var(--text-secondary)]'
                                }`}
                              >
                                {it.tracker?.name ?? 'Issue'}
                              </span>
                              <span className="px-1.5 py-0.2 rounded text-[10px] bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-secondary)] truncate">
                                {it.status?.name ?? '-'}
                              </span>
                            </div>
                            <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                              {it.priority?.name ?? ''}
                            </span>
                          </div>
                          <div className="text-xs font-medium text-[var(--text-primary)] line-clamp-2 mb-1">
                            {it.subject}
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                            <span className="truncate">
                              {it.assigned_to?.name ?? 'Unassigned'}
                            </span>
                            <span>{formatRedmineDate(it.updated_on)}</span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Pagination */}
                <div className="shrink-0 px-3 py-1.5 border-t border-[var(--border-subtle)] flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>
                    {totalCount > 0
                      ? `${offset + 1}-${Math.min(offset + issues.length, totalCount)} / ${totalCount}`
                      : '0 kết quả'}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={offset === 0 || loadingList}
                      onClick={() =>
                        fetchIssues(
                          activeProfile,
                          selectedProjectId,
                          filters,
                          searchText,
                          selectedQueryId,
                          Math.max(0, offset - limit),
                        )
                      }
                      className="p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={offset + limit >= totalCount || loadingList}
                      onClick={() =>
                        fetchIssues(
                          activeProfile,
                          selectedProjectId,
                          filters,
                          searchText,
                          selectedQueryId,
                          offset + limit,
                        )
                      }
                      className="p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* Center Column: AI Agent Panel (Max Width) */}
            <main className="flex-1 min-w-0 overflow-hidden">
              <RedmineAgentPanel
                profile={activeProfile}
                selectedIssue={activeIssueSummary}
                batchIssues={batchAllIssues ?? issues}
                workspaceRoot={useWorkspace && workspacePath.trim() ? workspacePath.trim() : null}
                batchTriggerCount={batchTriggerCount}
                fetchingBatchAll={fetchingBatchAll}
                onInspectIssue={handleSelectIssue}
                previousBatchSummary={currentScopeState.last_batch_report}
                alreadyAnalyzedCount={Object.keys(currentScopeState.issues).length}
                batchIncremental={batchIncremental}
                batchHistory={currentScopeState.batch_history ?? []}
                issueHistory={
                  activeIssueSummary
                    ? currentScopeState.issue_history?.[String(activeIssueSummary.id)] ?? []
                    : []
                }
                issueTabTriggerCount={issueTabTriggerCount}
                onDeleteBatchHistory={handleDeleteBatchHistory}
                onAnalysisCompleted={handleAnalysisCompleted}
              />
            </main>

            {/* Right Column: Issue Detail Inspector (Hamburger Collapsible) */}
            {detailCollapsed ? (
              <aside className="w-11 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 flex flex-col items-center py-2 gap-3 select-none">
                <button
                  type="button"
                  onClick={() => setDetailCollapsed(false)}
                  title="Mở rộng Chi tiết Issue"
                  className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <span
                  className="text-[10px] font-medium text-[var(--text-muted)] tracking-wider"
                  style={{ writingMode: 'vertical-rl' }}
                >
                  {issueDetail ? `Chi tiết #${issueDetail.summary.id}` : 'Chi tiết Issue'}
                </span>
              </aside>
            ) : (
              <section className="w-[420px] xl:w-[460px] shrink-0 border-l border-[var(--border-subtle)] flex flex-col overflow-hidden bg-[var(--bg-app)]">
                <div className="px-2.5 py-1.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0 bg-[var(--bg-elevated)]">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setDetailCollapsed(true)}
                      title="Thu gọn Chi tiết Issue"
                      className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <Menu className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-semibold truncate">
                      {issueDetail ? `Chi tiết #${issueDetail.summary.id}` : 'Chi tiết Issue'}
                    </span>
                  </div>
                  {issueDetail && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setIssueTabTriggerCount((c) => c + 1)}
                        title="Mở tab Hỏi đáp AI riêng cho issue này"
                        className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/30 hover:bg-[var(--accent)]/25 cursor-pointer"
                      >
                        <Bot className="w-3 h-3" />
                        Hỏi AI
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          tauriApi
                            .openPath(
                              buildIssueWebUrl(
                                activeProfile.base_url,
                                issueDetail.summary.id,
                              ),
                            )
                            .catch(() => {})
                        }
                        title="Mở Issue trên trình duyệt"
                        className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Mở Web
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
                  {loadingDetail ? (
                    <div className="flex items-center justify-center py-16 text-xs text-[var(--text-secondary)] gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Đang tải chi tiết Issue...
                    </div>
                  ) : !issueDetail ? (
                    <div className="h-full flex flex-col items-center justify-center text-center text-[var(--text-muted)]">
                      <Layers className="w-10 h-10 mb-2 opacity-30" />
                      <p className="text-xs">Chọn một Issue bên trái để xem chi tiết, attachments và lịch sử trao đổi.</p>
                    </div>
                  ) : (
                    <>
                      {/* Issue Title */}
                      <div className="space-y-2">
                        <h2 className="text-sm font-semibold text-[var(--text-primary)] leading-snug">
                          <span className="font-mono text-[var(--accent)] mr-2">
                            #{issueDetail.summary.id}
                          </span>
                          {issueDetail.summary.subject}
                        </h2>

                        <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs">
                          <div>
                            <span className="text-[10px] text-[var(--text-muted)] block">Tracker</span>
                            <span className="font-medium">{issueDetail.summary.tracker?.name ?? '-'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-[var(--text-muted)] block">Status</span>
                            <span className="font-medium">{issueDetail.summary.status?.name ?? '-'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-[var(--text-muted)] block">Priority</span>
                            <span className="font-medium">{issueDetail.summary.priority?.name ?? '-'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-[var(--text-muted)] block">Assignee</span>
                            <span className="font-medium">{issueDetail.summary.assigned_to?.name ?? 'Unassigned'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-[var(--text-muted)] block">Author</span>
                            <span>{issueDetail.summary.author?.name ?? '-'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-[var(--text-muted)] block">Version</span>
                            <span>{issueDetail.summary.fixed_version?.name ?? '-'}</span>
                          </div>
                          <div className="col-span-2">
                            <span className="text-[10px] text-[var(--text-muted)] block">Cập nhật</span>
                            <span>{formatRedmineDate(issueDetail.summary.updated_on)}</span>
                          </div>
                        </div>

                        {/* Custom Fields */}
                        {issueDetail.summary.custom_fields.some((c) => c.value.trim()) && (
                          <div className="flex flex-wrap gap-1.5">
                            {issueDetail.summary.custom_fields
                              .filter((c) => c.value.trim())
                              .map((cf) => (
                                <span
                                  key={cf.id}
                                  className="px-2 py-1 rounded-md text-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]"
                                >
                                  <span className="text-[var(--text-muted)] mr-1">{cf.name}:</span>
                                  <span className="font-medium text-[var(--text-primary)]">{cf.value}</span>
                                </span>
                              ))}
                          </div>
                        )}
                      </div>

                      {/* Description */}
                      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                          Mô tả (Description)
                        </div>
                        <pre className="whitespace-pre-wrap break-words text-xs font-sans leading-relaxed text-[var(--text-primary)]">
                          {issueDetail.summary.description || '(Không có mô tả)'}
                        </pre>
                      </div>

                      {/* Relations */}
                      {issueDetail.relations.length > 0 && (
                        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                            <Link2 className="w-3.5 h-3.5" />
                            Related Issues
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {issueDetail.relations.map((r) => {
                              const targetId =
                                r.issue_id === issueDetail.summary.id ? r.issue_to_id : r.issue_id;
                              return (
                                <button
                                  key={r.id}
                                  type="button"
                                  onClick={() => handleSelectIssue(targetId)}
                                  className="px-2 py-1 rounded-md text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] hover:border-[var(--accent)] cursor-pointer"
                                >
                                  <span className="text-[var(--text-muted)] mr-1">{r.relation_type}</span>
                                  <span className="font-mono text-[var(--accent)]">#{targetId}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Attachments */}
                      {issueDetail.attachments.length > 0 && (
                        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                            <Paperclip className="w-3.5 h-3.5" />
                            File đính kèm ({issueDetail.attachments.length})
                          </div>
                          <div className="grid grid-cols-1 gap-1.5">
                            {issueDetail.attachments.map((att) => {
                              const isImg = att.content_type.toLowerCase().startsWith('image/');
                              return (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => handleOpenAttachment(att)}
                                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[var(--bg-app)] border border-[var(--border-subtle)] hover:border-[var(--accent)] text-left cursor-pointer"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    {isImg ? (
                                      <ImageIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                    ) : (
                                      <FileText className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                    )}
                                    <span className="text-xs truncate">{att.filename}</span>
                                  </div>
                                  <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                                    {formatFileBytes(att.filesize)}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Journals / Comments */}
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          <MessageSquare className="w-3.5 h-3.5" />
                          Lịch sử trao đổi ({issueDetail.journals.length})
                        </div>
                        {issueDetail.journals.map((j) => (
                          <div
                            key={j.id}
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-2.5 text-xs space-y-1.5"
                          >
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                                <User className="w-3 h-3 text-[var(--accent)]" />
                                {j.user}
                                {j.private_notes && (
                                  <span className="px-1.5 py-0.2 rounded text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                    Private
                                  </span>
                                )}
                              </span>
                              <span className="text-[var(--text-muted)]">
                                {formatRedmineDate(j.created_on)}
                              </span>
                            </div>
                            {j.details.length > 0 && (
                              <ul className="text-[11px] text-[var(--text-secondary)] list-disc list-inside">
                                {j.details.map((d, di) => (
                                  <li key={di}>
                                    <span className="font-medium">{d.name}</span>:{' '}
                                    {d.old_value ?? '(trống)'} → {d.new_value ?? '(trống)'}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {j.notes.trim() && (
                              <pre className="whitespace-pre-wrap break-words font-sans text-xs text-[var(--text-primary)]">
                                {j.notes}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </section>
            )}
          </div>
        </>
      )}

      {/* Profile Modal */}
      <RedmineProfileModal
        open={profileModalOpen}
        profiles={profiles}
        activeProfileId={activeProfile?.id ?? null}
        onClose={() => setProfileModalOpen(false)}
        onSaveProfiles={handleSaveProfiles}
      />

      {/* Attachment Preview Modal */}
      {previewAttachment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
          <div className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-2xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <span className="text-xs font-semibold truncate">
                {previewAttachment.filename} ({formatFileBytes(previewAttachment.filesize)})
              </span>
              <button
                type="button"
                onClick={() => setPreviewAttachment(null)}
                className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-auto p-4">
              {loadingAtt ? (
                <div className="flex items-center justify-center py-12 gap-2 text-xs text-[var(--text-secondary)]">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Đang tải nội dung file đính kèm...
                </div>
              ) : attImageUrl ? (
                <img
                  src={attImageUrl}
                  alt={previewAttachment.filename}
                  className="max-w-full mx-auto rounded border border-[var(--border-subtle)]"
                />
              ) : attText?.is_binary ? (
                <div className="text-xs text-[var(--text-secondary)] py-8 text-center">
                  File nhị phân ({attText.content_type}), không hỗ trợ xem trước dạng text.
                </div>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[var(--text-primary)]">
                  {attText?.text ?? ''}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
