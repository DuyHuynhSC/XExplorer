import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  FileDiff,
  Loader2,
  Send,
  Settings,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { FolderDiffEntry, FolderDiffReport } from '../../types/explorer';
import {
  buildFolderDiffAiMessages,
  formatFileDiffSnippet,
  selectEntriesForSnippet,
  type FileDiffSnippet,
  type FolderDiffAiMode,
} from '../../utils/folderDiffAiContext';
import { genId } from '../../utils/layoutTree';
import { MarkdownPreview } from '../Preview/MarkdownPreview';

export interface AiFileTarget {
  relPath: string;
  leftPath: string;
  rightPath: string;
  triggerId: number;
}

interface FolderDiffAiDrawerProps {
  report: FolderDiffReport | null;
  checkedEntries: FolderDiffEntry[];
  ignoreWhitespace: boolean;
  fileTarget: AiFileTarget | null;
  onClearFileTarget: () => void;
  onClose: () => void;
}

export const FolderDiffAiDrawer: React.FC<FolderDiffAiDrawerProps> = ({
  report,
  checkedEntries,
  ignoreWhitespace,
  fileTarget,
  onClearFileTarget,
  onClose,
}) => {
  const aiConfig = useExplorerStore((s) => s.aiConfig);
  const openAiSettings = useExplorerStore((s) => s.openAiSettings);
  const pushToast = useExplorerStore((s) => s.pushToast);

  const [mode, setMode] = useState<FolderDiffAiMode>('overview');
  const [preparing, setPreparing] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [snippetCount, setSnippetCount] = useState(0);
  const [result, setResult] = useState('');
  const [customPrompt, setCustomPrompt] = useState('');
  const [copied, setCopied] = useState(false);

  const activeReqRef = useRef<string | null>(null);
  const lastTriggerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onAiStreamChunk((chunk) => {
        if (chunk.request_id !== activeReqRef.current) return;
        if (chunk.delta) setResult((prev) => prev + chunk.delta);
        if (chunk.error) pushToast('error', chunk.error);
        if (chunk.done) setStreaming(false);
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
      if (activeReqRef.current) {
        tauriApi.aiCancelStream(activeReqRef.current).catch(() => {});
        activeReqRef.current = null;
      }
    };
  }, [pushToast]);

  const stopStream = useCallback(() => {
    if (activeReqRef.current && isTauri()) {
      tauriApi.aiCancelStream(activeReqRef.current).catch(() => {});
      activeReqRef.current = null;
    }
    setPreparing(false);
    setStreaming(false);
  }, []);

  const runAnalysis = useCallback(
    async (
      targetMode: FolderDiffAiMode,
      promptOverride?: string,
      targetFile?: AiFileTarget | null,
    ) => {
      if (!isTauri()) return;
      if (!aiConfig.model.trim()) {
        openAiSettings();
        return;
      }

      if (activeReqRef.current) {
        tauriApi.aiCancelStream(activeReqRef.current).catch(() => {});
        activeReqRef.current = null;
      }

      setMode(targetMode);
      setResult('');
      setPreparing(true);
      setStreaming(false);
      setSnippetCount(0);

      try {
        const maxChars = Math.max(aiConfig.max_chars || 12000, 4000);
        const snippets: FileDiffSnippet[] = [];

        if (targetMode === 'single_file' && targetFile) {
          const res = await tauriApi.computeFileDiff(
            targetFile.leftPath || null,
            targetFile.rightPath || null,
            ignoreWhitespace,
            262_144,
          );
          const formatted = formatFileDiffSnippet(
            res,
            Math.max(Math.floor(maxChars * 0.75), 4000),
          );
          snippets.push({
            relPath: targetFile.relPath,
            status: 'modified',
            snippet: formatted.snippet,
            truncated: formatted.truncated,
          });
        } else if (report) {
          const maxFiles = targetMode === 'selected' ? 8 : 5;
          const selected = selectEntriesForSnippet(
            report.entries,
            checkedEntries,
            targetMode,
            maxFiles,
          );
          if (selected.length > 0) {
            const perFileBudget = Math.max(
              Math.floor((maxChars * 0.5) / selected.length),
              1200,
            );
            const settled = await Promise.allSettled(
              selected.map(async (entry) => {
                const res = await tauriApi.computeFileDiff(
                  entry.left_path,
                  entry.right_path,
                  ignoreWhitespace,
                  262_144,
                );
                const formatted = formatFileDiffSnippet(res, perFileBudget);
                return {
                  relPath: entry.rel_path,
                  status: entry.status,
                  snippet: formatted.snippet,
                  truncated: formatted.truncated,
                } satisfies FileDiffSnippet;
              }),
            );
            for (const item of settled) {
              if (item.status === 'fulfilled') {
                snippets.push(item.value);
              }
            }
          }
        }

        setSnippetCount(snippets.length);

        const messages = buildFolderDiffAiMessages({
          report,
          checkedEntries,
          mode: targetMode,
          snippets,
          customPrompt: promptOverride,
          singleFileTarget: targetFile ?? null,
          maxChars,
        });

        const reqId = genId('folder-aidiff');
        activeReqRef.current = reqId;
        setPreparing(false);
        setStreaming(true);
        await tauriApi.aiChatStream(reqId, aiConfig, messages);
      } catch (err) {
        pushToast('error', String(err));
        setPreparing(false);
        setStreaming(false);
      }
    },
    [aiConfig, checkedEntries, ignoreWhitespace, openAiSettings, pushToast, report],
  );

  useEffect(() => {
    if (!fileTarget) return;
    if (lastTriggerRef.current === fileTarget.triggerId) return;
    lastTriggerRef.current = fileTarget.triggerId;
    runAnalysis('single_file', undefined, fileTarget);
  }, [fileTarget, runAnalysis]);

  const handleCopyMarkdown = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      pushToast('error', 'Không thể copy kết quả vào Clipboard');
    }
  };

  const handleSubmitCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const q = customPrompt.trim();
    if (!q || (!report && !fileTarget)) return;
    if (fileTarget) {
      onClearFileTarget();
    }
    runAnalysis('custom', q, null);
    setCustomPrompt('');
  };

  const canAnalyzeFolder = Boolean(report) && !preparing && !streaming;
  const canSubmitInput = Boolean(report || fileTarget) && customPrompt.trim().length > 0 && !preparing;

  return (
    <aside
      className="w-[420px] xl:w-[480px] shrink-0 border-l flex flex-col min-h-0"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Drawer Header */}
      <div
        className="shrink-0 px-3 py-2 border-b flex items-center justify-between gap-2"
        style={{
          backgroundColor: 'var(--bg-muted)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
            AI Phân tích Diff
          </span>
          <span
            className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-secondary)] truncate max-w-[140px]"
            title={aiConfig.model || 'Chưa cấu hình model'}
          >
            {aiConfig.model || 'Chưa chọn model'}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleCopyMarkdown}
            disabled={!result}
            title="Copy Markdown"
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={openAiSettings}
            title="Cài đặt AI"
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose();
            }}
            title="Đóng bảng AI"
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Preset Action Bar */}
      <div
        className="shrink-0 px-3 py-2 border-b space-y-2"
        style={{
          backgroundColor: 'var(--bg-app)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!canAnalyzeFolder}
            onClick={() => {
              if (fileTarget) onClearFileTarget();
              runAnalysis('overview');
            }}
            className={`px-2 py-1 rounded border text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
              mode === 'overview' && !fileTarget
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            Tổng quan
          </button>

          <button
            type="button"
            disabled={!canAnalyzeFolder}
            onClick={() => {
              if (fileTarget) onClearFileTarget();
              runAnalysis('sync_risk');
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
              mode === 'sync_risk' && !fileTarget
                ? 'bg-amber-500/15 border-amber-500/60 text-amber-400'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            <span>Rủi ro Sync</span>
          </button>

          <button
            type="button"
            disabled={!canAnalyzeFolder || checkedEntries.length === 0}
            onClick={() => {
              if (fileTarget) onClearFileTarget();
              runAnalysis('selected');
            }}
            className={`px-2 py-1 rounded border text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${
              mode === 'selected' && !fileTarget
                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            Tệp đã chọn ({checkedEntries.length})
          </button>
        </div>

        {fileTarget && (
          <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[var(--accent-soft)] border border-[var(--accent)]/40 text-[11px] text-[var(--accent)]">
            <div className="flex items-center gap-1.5 min-w-0">
              <FileDiff className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate font-mono" title={fileTarget.relPath}>
                Tệp đơn: {fileTarget.relPath}
              </span>
            </div>
            <button
              type="button"
              onClick={onClearFileTarget}
              title="Quay lại ngữ cảnh thư mục"
              className="p-0.5 rounded hover:bg-black/15 shrink-0 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      {/* Result Area */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5">
        {preparing ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
            <span>Đang trích xuất diff các tệp...</span>
          </div>
        ) : !result && !streaming ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 gap-2 text-xs text-[var(--text-muted)]">
            <Sparkles className="w-7 h-7 opacity-35" />
            {!report && !fileTarget ? (
              <p>
                Hãy nhấn <strong>So sánh</strong> ở thanh trên trước, sau đó chọn chế độ phân tích AI tại đây.
              </p>
            ) : (
              <p>
                Chọn <strong>Tổng quan</strong>, <strong>Rủi ro Sync</strong>, <strong>Tệp đã chọn</strong> hoặc đặt câu hỏi bên dưới để Local AI phân tích.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {snippetCount > 0 && (
              <div className="text-[10px] text-[var(--text-muted)]">
                Đã đính kèm trích đoạn diff của {snippetCount} tệp.
              </div>
            )}
            <MarkdownPreview
              content={result || 'Đang phân tích...'}
              filePath={fileTarget?.relPath || 'folder-diff-ai.md'}
            />
          </div>
        )}
      </div>

      {/* Streaming Indicator / Stop Bar */}
      {streaming && (
        <div
          className="shrink-0 px-3 py-1.5 border-t flex items-center justify-between text-xs"
          style={{
            backgroundColor: 'var(--bg-app)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
            <span>AI đang trả lời...</span>
          </span>
          <button
            type="button"
            onClick={stopStream}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--destructive-soft)] border border-[var(--destructive)] text-[var(--destructive)] text-[11px] font-medium cursor-pointer"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            <span>Dừng</span>
          </button>
        </div>
      )}

      {/* Custom Prompt Footer */}
      <form
        onSubmit={handleSubmitCustom}
        className="shrink-0 p-2.5 border-t flex items-center gap-1.5"
        style={{
          backgroundColor: 'var(--bg-muted)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <input
          type="text"
          value={customPrompt}
          onChange={(e) => setCustomPrompt(e.target.value)}
          disabled={!report && !fileTarget}
          placeholder={
            report || fileTarget
              ? 'Hỏi AI thêm về kết quả diff này...'
              : 'Chạy So sánh trước để hỏi AI...'
          }
          className="flex-1 min-w-0 h-8 px-2.5 rounded text-xs bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!canSubmitInput}
          title="Gửi câu hỏi"
          className="h-8 px-2.5 rounded bg-[var(--accent)] text-slate-950 text-xs font-semibold flex items-center gap-1 cursor-pointer hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </aside>
  );
};
