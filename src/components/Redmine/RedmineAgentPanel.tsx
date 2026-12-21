import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileSearch,
  Layers,
  Loader2,
  MessageSquareText,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type {
  AiMessage,
  RedmineAgentMode,
  RedmineIssueSummary,
  RedmineProfile,
} from '../../types/explorer';
import { genId } from '../../utils/layoutTree';
import { linkifyRedmineTickets } from '../../utils/redmineHelpers';
import { MarkdownPreview } from '../Preview/MarkdownPreview';

export interface AgentTraceStep {
  step: number;
  kind: 'thinking' | 'tool_call' | 'tool_result';
  toolName?: string | null;
  summary: string;
}

export interface IssueAgentSession {
  trace: AgentTraceStep[];
  messages: AiMessage[];
  streamingText: string;
  running: boolean;
  error: string | null;
}

interface RedmineAgentPanelProps {
  profile: RedmineProfile | null;
  selectedIssue: RedmineIssueSummary | null;
  batchIssues: RedmineIssueSummary[];
  workspaceRoot: string | null;
  batchTriggerCount: number;
  fetchingBatchAll?: boolean;
  onInspectIssue?: (issueId: number) => void;
  previousBatchSummary?: string | null;
  alreadyAnalyzedCount?: number;
  batchIncremental?: boolean;
  onAnalysisCompleted?: (info: {
    mode: RedmineAgentMode;
    issueId: number | null;
    batchIssues: RedmineIssueSummary[];
    finalMarkdown: string;
  }) => void;
}

function emptySession(): IssueAgentSession {
  return {
    trace: [],
    messages: [],
    streamingText: '',
    running: false,
    error: null,
  };
}

export const RedmineAgentPanel: React.FC<RedmineAgentPanelProps> = ({
  profile,
  selectedIssue,
  batchIssues,
  workspaceRoot,
  batchTriggerCount,
  fetchingBatchAll = false,
  onInspectIssue,
  previousBatchSummary = null,
  alreadyAnalyzedCount = 0,
  batchIncremental = false,
  onAnalysisCompleted,
}) => {
  const aiConfig = useExplorerStore((s) => s.aiConfig);
  const openAiSettings = useExplorerStore((s) => s.openAiSettings);
  const pushToast = useExplorerStore((s) => s.pushToast);

  const [sessions, setSessions] = useState<Record<string, IssueAgentSession>>({});
  const [traceOpen, setTraceOpen] = useState(true);
  const [promptInput, setPromptInput] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [viewScope, setViewScope] = useState<'issue' | 'batch'>('issue');

  const activeRequestsRef = useRef<Map<string, string>>(new Map());
  const requestMetaRef = useRef<
    Map<
      string,
      {
        mode: RedmineAgentMode;
        issueId: number | null;
        batchIssues: RedmineIssueSummary[];
      }
    >
  >(new Map());
  const onAnalysisCompletedRef = useRef(onAnalysisCompleted);
  onAnalysisCompletedRef.current = onAnalysisCompleted;
  const lastBatchTriggerRef = useRef<number>(0);

  const sessionKey =
    viewScope === 'batch'
      ? 'batch_triage'
      : selectedIssue
      ? `issue_${selectedIssue.id}`
      : 'none';

  const currentSession = sessions[sessionKey] ?? emptySession();

  useEffect(() => {
    if (selectedIssue && viewScope === 'batch' && batchTriggerCount === lastBatchTriggerRef.current) {
      setViewScope('issue');
    }
  }, [selectedIssue, viewScope, batchTriggerCount]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onRedmineAgentEvent((ev) => {
        const targetKey = activeRequestsRef.current.get(ev.request_id);
        if (!targetKey) return;

        setSessions((prev) => {
          const cur = prev[targetKey] ?? emptySession();
          if (ev.kind === 'thinking' || ev.kind === 'tool_call' || ev.kind === 'tool_result') {
            return {
              ...prev,
              [targetKey]: {
                ...cur,
                trace: [
                  ...cur.trace,
                  {
                    step: ev.step,
                    kind: ev.kind,
                    toolName: ev.tool_name,
                    summary: ev.summary || ev.tool_name || 'Đang xử lý...',
                  },
                ],
              },
            };
          }
          if (ev.kind === 'delta') {
            return {
              ...prev,
              [targetKey]: {
                ...cur,
                streamingText: cur.streamingText + ev.content,
              },
            };
          }
          if (ev.kind === 'error') {
            activeRequestsRef.current.delete(ev.request_id);
            requestMetaRef.current.delete(ev.request_id);
            return {
              ...prev,
              [targetKey]: {
                ...cur,
                running: false,
                error: ev.error || 'Lỗi không xác định từ AI Agent',
              },
            };
          }
          if (ev.kind === 'done') {
            activeRequestsRef.current.delete(ev.request_id);
            const meta = requestMetaRef.current.get(ev.request_id);
            requestMetaRef.current.delete(ev.request_id);
            const finalText = cur.streamingText.trim();
            if (meta && finalText) {
              setTimeout(() => {
                onAnalysisCompletedRef.current?.({
                  mode: meta.mode,
                  issueId: meta.issueId,
                  batchIssues: meta.batchIssues,
                  finalMarkdown: finalText,
                });
              }, 0);
            }
            const nextMsgs = finalText
              ? [...cur.messages, { role: 'assistant' as const, content: finalText }]
              : cur.messages;
            return {
              ...prev,
              [targetKey]: {
                ...cur,
                running: false,
                streamingText: '',
                messages: nextMsgs,
              },
            };
          }
          return prev;
        });
      })
      .then((fn) => {
        unlisten = fn;
      });

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const runAgent = async (
    mode: RedmineAgentMode,
    targetKey: string,
    customPrompt?: string,
  ) => {
    if (!isTauri()) return;
    if (!profile) {
      pushToast('error', 'Vui lòng chọn hoặc cấu hình Redmine Profile trước.');
      return;
    }
    if (!aiConfig.model.trim()) {
      openAiSettings();
      return;
    }

    const existingReq = Array.from(activeRequestsRef.current.entries()).find(
      ([, k]) => k === targetKey,
    )?.[0];
    if (existingReq) {
      await tauriApi.redmineCancelAgent(existingReq).catch(() => {});
      activeRequestsRef.current.delete(existingReq);
    }

    const reqId = genId('rm-agent');
    activeRequestsRef.current.set(reqId, targetKey);
    requestMetaRef.current.set(reqId, {
      mode,
      issueId: mode === 'batch_triage' ? null : selectedIssue?.id ?? null,
      batchIssues: mode === 'batch_triage' ? batchIssues : [],
    });

    const prevSession = sessions[targetKey] ?? emptySession();
    const historyToSend = mode === 'chat' ? prevSession.messages : [];
    const nextMessages: AiMessage[] =
      mode === 'chat' && customPrompt
        ? [...prevSession.messages, { role: 'user', content: customPrompt }]
        : customPrompt
        ? [{ role: 'user', content: customPrompt }]
        : [];

    setSessions((prev) => ({
      ...prev,
      [targetKey]: {
        trace: [],
        messages: nextMessages,
        streamingText: '',
        running: true,
        error: null,
      },
    }));

    try {
      await tauriApi.redmineRunAgent({
        request_id: reqId,
        profile,
        ai_config: aiConfig,
        mode,
        issue_id: mode === 'batch_triage' ? null : selectedIssue?.id ?? null,
        batch_issues: mode === 'batch_triage' ? batchIssues : [],
        workspace_root: workspaceRoot,
        user_prompt: customPrompt ?? null,
        history: historyToSend,
        max_steps: mode === 'batch_triage' ? 4 : 8,
        previous_summary:
          mode === 'batch_triage' && batchIncremental ? previousBatchSummary : null,
        already_analyzed_count:
          mode === 'batch_triage' && batchIncremental ? alreadyAnalyzedCount : null,
      });
    } catch (err) {
      activeRequestsRef.current.delete(reqId);
      requestMetaRef.current.delete(reqId);
      setSessions((prev) => ({
        ...prev,
        [targetKey]: {
          ...(prev[targetKey] ?? emptySession()),
          running: false,
          error: String(err),
        },
      }));
    }
  };

  useEffect(() => {
    if (batchTriggerCount > lastBatchTriggerRef.current) {
      lastBatchTriggerRef.current = batchTriggerCount;
      setViewScope('batch');
      if (batchIssues.length > 0) {
        runAgent('batch_triage', 'batch_triage');
      } else {
        pushToast('info', 'Chưa có danh sách issue nào để phân tích hàng loạt.');
      }
    }
  }, [batchTriggerCount]);

  const handleStop = () => {
    const reqId = Array.from(activeRequestsRef.current.entries()).find(
      ([, k]) => k === sessionKey,
    )?.[0];
    if (reqId && isTauri()) {
      tauriApi.redmineCancelAgent(reqId).catch(() => {});
      activeRequestsRef.current.delete(reqId);
    }
    setSessions((prev) => ({
      ...prev,
      [sessionKey]: {
        ...(prev[sessionKey] ?? emptySession()),
        running: false,
      },
    }));
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const q = promptInput.trim();
    if (!q || currentSession.running) return;
    setPromptInput('');
    runAgent(viewScope === 'batch' ? 'batch_triage' : 'chat', sessionKey, q);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      pushToast('error', 'Không copy được vào clipboard');
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--bg-elevated)] overflow-hidden">
      {/* Header */}
      <div className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Bot className="w-4 h-4 text-pink-400 shrink-0" />
          <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
            {viewScope === 'batch'
              ? `Batch Triage (${batchIssues.length} issues)`
              : selectedIssue
              ? `AI Agent — #${selectedIssue.id}`
              : 'Redmine AI Agent'}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {viewScope === 'batch' && selectedIssue && (
            <button
              type="button"
              onClick={() => setViewScope('issue')}
              className="px-2 py-1 rounded text-[11px] bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Về #{selectedIssue.id}
            </button>
          )}
          {currentSession.messages.length > 0 && !currentSession.running && (
            <button
              type="button"
              onClick={() =>
                setSessions((prev) => ({
                  ...prev,
                  [sessionKey]: emptySession(),
                }))
              }
              title="Xóa lịch sử phân tích"
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Quick Action Modes */}
      {selectedIssue && viewScope === 'issue' && (
        <div className="px-3 py-2 border-b border-[var(--border-subtle)] grid grid-cols-2 gap-1.5 shrink-0 bg-[var(--bg-app)]/40">
          <button
            type="button"
            disabled={currentSession.running}
            onClick={() => runAgent('analyze_bug', sessionKey)}
            className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium bg-rose-500/12 text-rose-300 border border-rose-500/25 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
          >
            <Bug className="w-3.5 h-3.5" />
            Phân tích Lỗi
          </button>
          <button
            type="button"
            disabled={currentSession.running}
            onClick={() => runAgent('qa_assist', sessionKey)}
            className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium bg-sky-500/12 text-sky-300 border border-sky-500/25 hover:bg-sky-500/20 cursor-pointer disabled:opacity-50"
          >
            <MessageSquareText className="w-3.5 h-3.5" />
            Trả lời Q&A
          </button>
          <button
            type="button"
            disabled={currentSession.running}
            onClick={() => runAgent('find_similar', sessionKey)}
            className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium bg-amber-500/12 text-amber-300 border border-amber-500/25 hover:bg-amber-500/20 cursor-pointer disabled:opacity-50"
          >
            <Search className="w-3.5 h-3.5" />
            Issue tương tự
          </button>
          <button
            type="button"
            disabled={currentSession.running}
            onClick={() => runAgent('summarize', sessionKey)}
            className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium bg-emerald-500/12 text-emerald-300 border border-emerald-500/25 hover:bg-emerald-500/20 cursor-pointer disabled:opacity-50"
          >
            <Layers className="w-3.5 h-3.5" />
            Tóm tắt luồng
          </button>
        </div>
      )}

      {/* Body: Trace + Chat Messages */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {!selectedIssue && viewScope === 'issue' && (
          <div className="h-full flex flex-col items-center justify-center text-center text-[var(--text-muted)] px-4">
            <Sparkles className="w-8 h-8 mb-2 opacity-40 text-pink-400" />
            <p className="text-xs">
              Chọn một Issue ở danh sách bên trái để AI Agent phân tích lỗi, đọc log đính kèm, đối chiếu source code local hoặc soạn câu trả lời Q&A.
            </p>
          </div>
        )}

        {/* Agent Trace Timeline */}
        {currentSession.trace.length > 0 && (
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]/60 overflow-hidden">
            <button
              type="button"
              onClick={() => setTraceOpen((v) => !v)}
              className="w-full px-2.5 py-1.5 flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                {traceOpen ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                <Wrench className="w-3 h-3 text-amber-400" />
                Quá trình điều tra của Agent ({currentSession.trace.length} bước)
              </span>
              {currentSession.running && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
              )}
            </button>

            {traceOpen && (
              <div className="px-2.5 pb-2 pt-1 space-y-1 border-t border-[var(--border-subtle)]/60 max-h-48 overflow-y-auto">
                {currentSession.trace.map((t, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-1.5 text-[11px] text-[var(--text-secondary)]"
                  >
                    <span className="shrink-0 mt-0.5">
                      {t.kind === 'tool_call' ? (
                        <FileSearch className="w-3 h-3 text-sky-400" />
                      ) : t.kind === 'tool_result' ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Sparkles className="w-3 h-3 text-amber-400" />
                      )}
                    </span>
                    <span className="break-words">
                      {t.toolName && (
                        <code className="px-1 py-0.2 rounded bg-[var(--bg-elevated)] text-[10px] mr-1 text-[var(--accent)]">
                          {t.toolName}
                        </code>
                      )}
                      {t.summary}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {currentSession.error && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400 break-words">
            {currentSession.error}
          </div>
        )}

        {/* Messages */}
        {currentSession.messages.map((msg, idx) => (
          <div
            key={idx}
            className={`rounded-lg p-2.5 text-xs ${
              msg.role === 'user'
                ? 'bg-[var(--accent)]/12 border border-[var(--accent)]/25 text-[var(--text-primary)] ml-4'
                : 'bg-[var(--bg-app)] border border-[var(--border-subtle)]'
            }`}
          >
            {msg.role === 'assistant' ? (
              <div>
                <div className="flex items-center justify-between mb-1.5 pb-1 border-b border-[var(--border-subtle)]/50">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-pink-400">
                    AI Agent
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(`msg-${idx}`, msg.content)}
                    className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    {copiedId === `msg-${idx}` ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        Đã copy
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy Markdown
                      </>
                    )}
                  </button>
                </div>
                <MarkdownPreview
                  content={linkifyRedmineTickets(msg.content, profile?.base_url ?? '')}
                  filePath={workspaceRoot ? `${workspaceRoot}/README.md` : 'redmine-agent.md'}
                  onLinkClick={(href) => {
                    const m = /\/issues\/(\d+)\b/.exec(href);
                    if (m) onInspectIssue?.(Number(m[1]));
                  }}
                />
              </div>
            ) : (
              <div className="whitespace-pre-wrap">{msg.content}</div>
            )}
          </div>
        ))}

        {/* Streaming output */}
        {currentSession.streamingText && (
          <div className="rounded-lg p-2.5 bg-[var(--bg-app)] border border-[var(--border-subtle)] text-xs">
            <MarkdownPreview
              content={linkifyRedmineTickets(currentSession.streamingText, profile?.base_url ?? '')}
              filePath={workspaceRoot ? `${workspaceRoot}/README.md` : 'redmine-agent.md'}
              onLinkClick={(href) => {
                const m = /\/issues\/(\d+)\b/.exec(href);
                if (m) onInspectIssue?.(Number(m[1]));
              }}
            />
          </div>
        )}

        {(currentSession.running || fetchingBatchAll) && !currentSession.streamingText && (
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] py-2">
            <Loader2 className="w-4 h-4 animate-spin text-pink-400" />
            <span>
              {fetchingBatchAll
                ? 'Đang tải toàn bộ issues từ Redmine (tối đa 20 requests)...'
                : 'AI Agent đang phân tích...'}
            </span>
          </div>
        )}
      </div>

      {/* Chat input */}
      <form
        onSubmit={handleSendChat}
        className="p-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-app)]/50 shrink-0"
      >
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            disabled={!selectedIssue && viewScope !== 'batch'}
            placeholder={
              workspaceRoot
                ? 'Hỏi tiếp AI (đã kết nối source code)...'
                : 'Hỏi tiếp AI về issue này...'
            }
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] disabled:opacity-50"
          />
          {currentSession.running ? (
            <button
              type="button"
              onClick={handleStop}
              title="Dừng AI Agent"
              className="p-1.5 rounded-lg bg-rose-600 text-white hover:opacity-90 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!promptInput.trim() || (!selectedIssue && viewScope !== 'batch')}
              title="Gửi câu hỏi"
              className="p-1.5 rounded-lg bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer disabled:opacity-40"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </form>
    </div>
  );
};
