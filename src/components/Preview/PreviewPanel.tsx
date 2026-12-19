import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  File as FileIcon,
  Info,
  Loader2,
  Send,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { isTauri, tauriApi, toAssetUrl } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { AiMessage, FilePreview, FolderStats, OfficePreview } from '../../types/explorer';
import { highlightCode, resolveHighlightLanguage } from '../../utils/codeHighlight';
import { formatBytes, getBaseName, getFileCategory, getParentPath } from '../../utils/format';
import { findPane, genId } from '../../utils/layoutTree';
import { parseDelimitedText } from '../../utils/tableParser';
import { renderWindowsFileIcon, WinFolderIcon } from '../Common/WindowsIcons';
import { DataTablePreview } from './DataTablePreview';
import { JsonTreePreview } from './JsonTreePreview';
import { MarkdownPreview } from './MarkdownPreview';

export const PreviewPanel: React.FC = () => {
  const {
    layoutTree,
    activePaneId,
    previewWidth,
    setPreviewWidth,
    setPreviewVisible,
    aiConfig,
    openAiSettings,
    pushToast,
  } = useExplorerStore();

  const activePane = findPane(layoutTree, activePaneId);
  const activeTab = activePane?.tabs.find((t) => t.id === activePane.activeTabId);
  const targetPath =
    activeTab && activeTab.selectedPaths.length === 1
      ? activeTab.selectedPaths[0]
      : null;

  const [preview, setPreview] = useState<FilePreview | null>(null);
  const [officePreview, setOfficePreview] = useState<OfficePreview | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [folderStats, setFolderStats] = useState<FolderStats | null>(null);
  const [mdRaw, setMdRaw] = useState(false);
  const [csvMode, setCsvMode] = useState<'table' | 'raw'>('table');
  const [jsonMode, setJsonMode] = useState<'tree' | 'pretty' | 'raw'>('tree');
  const [loading, setLoading] = useState(false);
  const [panelTab, setPanelTab] = useState<'view' | 'ai'>('view');
  const [chatHistory, setChatHistory] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [chatInput, setChatInput] = useState('');
  const [aiStreaming, setAiStreaming] = useState(false);
  const activeAiReqRef = useRef<string | null>(null);

  const resizingRef = useRef(false);

  const ext = useMemo(() => {
    if (!targetPath) return '';
    const base = getBaseName(targetPath);
    const dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  }, [targetPath]);

  const category = useMemo(() => {
    if (!targetPath) return 'file';
    return getFileCategory(ext, false);
  }, [targetPath, ext]);

  const isPdf = ext === 'pdf';
  const isMarkdown = ext === 'md' || ext === 'markdown';
  const isCsv = ext === 'csv' || ext === 'tsv';
  const isJson = ext === 'json';
  const isExcel = ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods'].includes(ext);
  const isWord = ext === 'docx';
  const isOffice = isExcel || isWord;
  const isImage = category === 'image';
  const isTextLike =
    category === 'code' ||
    isMarkdown ||
    isCsv ||
    ['txt', 'log', 'ini', 'cfg', 'env', 'gitignore', 'lock'].includes(ext);

  useEffect(() => {
    setPreview(null);
    setOfficePreview(null);
    setActiveSheetIdx(0);
    setFolderStats(null);
    setChatHistory([]);
    setPanelTab('view');
    setMdRaw(false);
    setCsvMode('table');
    setJsonMode('tree');
    if (activeAiReqRef.current && isTauri()) {
      tauriApi.aiCancelStream(activeAiReqRef.current).catch(() => {});
      setAiStreaming(false);
    }
    if (!targetPath || !isTauri()) return;

    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        // Try folder stats first; if it fails, it's a file
        try {
          const stats = await tauriApi.getFolderStats(targetPath);
          if (!cancelled) {
            setFolderStats(stats);
            setLoading(false);
          }
          return;
        } catch {
          // Not a folder, continue as file
        }

        if (isOffice) {
          const officeData = await tauriApi.readOfficePreview(targetPath);
          if (!cancelled) setOfficePreview(officeData);
        } else if (isTextLike) {
          const data = await tauriApi.readFilePreview(targetPath);
          if (!cancelled) setPreview(data);
        }
      } catch {
        // Ignore
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();

    return () => {
      cancelled = true;
    };
  }, [targetPath, isTextLike, isOffice]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    tauriApi
      .onAiStreamChunk((chunk) => {
        if (chunk.request_id !== activeAiReqRef.current) return;
        if (chunk.delta) {
          setChatHistory((prev) => {
            if (prev.length === 0) return prev;
            const last = prev[prev.length - 1];
            if (last.role !== 'assistant') return prev;
            return [...prev.slice(0, -1), { ...last, content: last.content + chunk.delta }];
          });
        }
        if (chunk.error) pushToast('error', chunk.error);
        if (chunk.done) setAiStreaming(false);
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [pushToast]);

  const aiSourceContent = useMemo(() => {
    if (preview?.kind === 'text' && preview.content) return preview.content;
    if (officePreview?.ai_text) return officePreview.ai_text;
    return null;
  }, [preview, officePreview]);

  const askAi = async (question: string) => {
    if (!isTauri() || !aiSourceContent || !targetPath) return;
    if (!aiConfig.model.trim()) {
      openAiSettings();
      return;
    }
    const q = question.trim();
    if (!q) return;

    const snippet = aiSourceContent.slice(0, aiConfig.max_chars);
    const sysMsg: AiMessage = {
      role: 'system',
      content: `Bạn là trợ lý AI phân tích tệp tin trong XExplorer. Hãy trả lời ngắn gọn, chính xác bằng tiếng Việt (Markdown) dựa trên nội dung tệp "${getBaseName(targetPath)}":\n\n\`\`\`\n${snippet}\n\`\`\``,
    };
    const nextHistory = [
      ...chatHistory,
      { role: 'user' as const, content: q },
      { role: 'assistant' as const, content: '' },
    ];
    setChatHistory(nextHistory);
    setChatInput('');
    setPanelTab('ai');

    const reqId = genId('aichat');
    activeAiReqRef.current = reqId;
    setAiStreaming(true);

    const apiMessages: AiMessage[] = [
      sysMsg,
      ...chatHistory.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: q },
    ];

    try {
      await tauriApi.aiChatStream(reqId, aiConfig, apiMessages);
    } catch (err) {
      pushToast('error', String(err));
      setAiStreaming(false);
    }
  };

  const parsedCsv = useMemo(() => {
    if (!isCsv || !preview?.content) return null;
    return parseDelimitedText(preview.content, ext === 'tsv' ? '\t' : ',');
  }, [isCsv, preview?.content, ext]);

  const parsedJson = useMemo<
    { ok: true; value: unknown; pretty: string } | { ok: false; error: string } | null
  >(() => {
    if (!isJson || !preview?.content) return null;
    try {
      const value = JSON.parse(preview.content);
      return { ok: true, value, pretty: JSON.stringify(value, null, 2) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }, [isJson, preview?.content]);

  const langInfo = useMemo(() => resolveHighlightLanguage(ext), [ext]);

  const highlightedHtml = useMemo(() => {
    const src =
      isJson && jsonMode === 'pretty' && parsedJson?.ok
        ? parsedJson.pretty
        : preview?.content;
    if (!src || isMarkdown) return '';
    return highlightCode(src, ext);
  }, [preview?.content, ext, isMarkdown, isJson, jsonMode, parsedJson]);

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    resizingRef.current = true;
    const startX = e.clientX;
    const startW = previewWidth;

    const onMove = (ev: PointerEvent) => {
      if (!resizingRef.current) return;
      setPreviewWidth(startW + (startX - ev.clientX));
    };

    const onUp = () => {
      resizingRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <aside
      className="shrink-0 border-l flex relative"
      style={{
        width: previewWidth,
        maxWidth: '80vw',
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Left resize handle */}
      <div
        onPointerDown={startResize}
        className="w-1 shrink-0 cursor-col-resize hover:bg-[var(--accent)] transition-colors"
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Header */}
        <div
          className="h-9 shrink-0 px-3 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-xs font-semibold truncate">
            {targetPath ? getBaseName(targetPath) : 'Xem trước (Preview)'}
          </span>
          <div className="flex items-center gap-1">
            {aiSourceContent && (
              <div className="flex items-center bg-[var(--bg-muted)] p-0.5 rounded border border-[var(--border-subtle)] mr-1">
                <button
                  type="button"
                  onClick={() => setPanelTab('view')}
                  className={`px-1.5 py-0.5 rounded text-[0.6875rem] cursor-pointer ${
                    panelTab === 'view'
                      ? 'bg-[var(--bg-app)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Xem
                </button>
                <button
                  type="button"
                  onClick={() => setPanelTab('ai')}
                  className={`px-1.5 py-0.5 rounded text-[0.6875rem] flex items-center gap-1 cursor-pointer ${
                    panelTab === 'ai'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  AI
                </button>
              </div>
            )}
            {panelTab === 'view' && isMarkdown && preview?.content && (
              <button
                type="button"
                onClick={() => setMdRaw((v) => !v)}
                className="px-1.5 py-0.5 rounded text-[0.6875rem] bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              >
                {mdRaw ? 'Rendered' : 'Raw'}
              </button>
            )}
            {panelTab === 'view' && isCsv && preview?.content && (
              <div className="flex items-center bg-[var(--bg-muted)] p-0.5 rounded border border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => setCsvMode('table')}
                  className={`px-1.5 py-0.5 rounded text-[0.6875rem] cursor-pointer ${
                    csvMode === 'table'
                      ? 'bg-[var(--bg-app)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Bảng
                </button>
                <button
                  type="button"
                  onClick={() => setCsvMode('raw')}
                  className={`px-1.5 py-0.5 rounded text-[0.6875rem] cursor-pointer ${
                    csvMode === 'raw'
                      ? 'bg-[var(--bg-app)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Raw
                </button>
              </div>
            )}
            {panelTab === 'view' && isJson && preview?.content && (
              <div className="flex items-center bg-[var(--bg-muted)] p-0.5 rounded border border-[var(--border-subtle)]">
                {(['tree', 'pretty', 'raw'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setJsonMode(mode)}
                    className={`px-1.5 py-0.5 rounded text-[0.6875rem] capitalize cursor-pointer ${
                      jsonMode === mode
                        ? 'bg-[var(--bg-app)] text-[var(--text-primary)] font-medium'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {mode === 'tree' ? 'Tree' : mode === 'pretty' ? 'Pretty' : 'Raw'}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => setPreviewVisible(false)}
              title="Đóng Preview (Space)"
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto p-3">
          {!targetPath ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-xs text-[var(--text-muted)] gap-2">
              <FileIcon className="w-8 h-8 opacity-40" />
              <span>Chọn một tệp hoặc thư mục để xem trước</span>
            </div>
          ) : loading ? (
            <div className="text-xs text-[var(--text-muted)]">Đang tải nội dung...</div>
          ) : folderStats ? (
            <div className="space-y-3 text-xs">
              <div className="flex flex-col items-center py-6 bg-[var(--bg-app)] rounded-lg border border-[var(--border-subtle)]">
                <WinFolderIcon className="w-12 h-12 mb-2" />
                <div className="font-semibold text-sm">{getBaseName(targetPath)}</div>
                <div className="text-[0.6875rem] text-[var(--text-secondary)] mt-1 font-mono-tabular">
                  {folderStats.folders} thư mục con • {folderStats.files} tệp tin
                </div>
              </div>
              <div className="text-[0.6875rem] font-mono-tabular break-all text-[var(--text-secondary)]">
                {targetPath}
              </div>
            </div>
          ) : isImage ? (
            <div className="h-full flex flex-col items-center justify-center gap-2">
              <img
                src={toAssetUrl(targetPath)}
                alt={getBaseName(targetPath)}
                className="max-w-full max-h-[70vh] object-contain rounded border border-[var(--border-subtle)] bg-[var(--bg-app)]"
              />
            </div>
          ) : isPdf ? (
            <iframe
              src={toAssetUrl(targetPath)}
              title={getBaseName(targetPath)}
              className="w-full h-full min-h-[400px] rounded border border-[var(--border-subtle)] bg-white"
            />
          ) : panelTab === 'ai' && aiSourceContent ? (
            <div className="h-full flex flex-col gap-2">
              <div className="flex flex-wrap gap-1 shrink-0">
                <button
                  type="button"
                  disabled={aiStreaming}
                  onClick={() => askAi('Hãy tóm tắt ngắn gọn các ý chính của tệp này.')}
                  className="px-2 py-1 rounded text-[0.6875rem] bg-[var(--bg-app)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] cursor-pointer disabled:opacity-40"
                >
                  Tóm tắt
                </button>
                <button
                  type="button"
                  disabled={aiStreaming}
                  onClick={() => askAi('Giải thích cấu trúc và logic chính trong tệp này.')}
                  className="px-2 py-1 rounded text-[0.6875rem] bg-[var(--bg-app)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] cursor-pointer disabled:opacity-40"
                >
                  Giải thích
                </button>
                <button
                  type="button"
                  disabled={aiStreaming}
                  onClick={() => askAi('Kiểm tra xem tệp này có lỗi, cảnh báo hoặc vấn đề gì đáng chú ý không.')}
                  className="px-2 py-1 rounded text-[0.6875rem] bg-[var(--bg-app)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] cursor-pointer disabled:opacity-40"
                >
                  Tìm lỗi
                </button>
                {chatHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setChatHistory([])}
                    title="Xóa hội thoại"
                    className="ml-auto p-1 rounded hover:text-[var(--destructive)] text-[var(--text-muted)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1">
                {chatHistory.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                    Chọn một tác vụ nhanh ở trên hoặc đặt câu hỏi về tệp <strong>{getBaseName(targetPath)}</strong>.
                  </div>
                ) : (
                  chatHistory.map((m, i) => (
                    <div
                      key={i}
                      className={`p-2 rounded-lg text-xs ${
                        m.role === 'user'
                          ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] ml-4'
                          : 'bg-[var(--bg-app)] border border-[var(--border-subtle)]'
                      }`}
                    >
                      {m.role === 'user' ? (
                        <div>{m.content}</div>
                      ) : (
                        <MarkdownPreview
                          content={m.content || 'Đang suy nghĩ...'}
                          filePath={targetPath}
                        />
                      )}
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  askAi(chatInput);
                }}
                className="shrink-0 flex gap-1.5 pt-1 border-t border-[var(--border-subtle)]"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Hỏi AI về tệp này..."
                  className="flex-1 min-w-0 h-7 px-2 rounded text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
                {aiStreaming ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (activeAiReqRef.current) {
                        tauriApi.aiCancelStream(activeAiReqRef.current).catch(() => {});
                        setAiStreaming(false);
                      }
                    }}
                    className="h-7 px-2 rounded bg-[var(--destructive)] text-white cursor-pointer flex items-center"
                  >
                    <Square className="w-3 h-3 fill-current" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!chatInput.trim()}
                    className="h-7 px-2.5 rounded bg-[var(--accent)] text-slate-950 font-medium cursor-pointer disabled:opacity-40 flex items-center"
                  >
                    {aiStreaming ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </form>
            </div>
          ) : isOffice && officePreview ? (
            officePreview.kind === 'too_large' ? (
              <div className="space-y-3 text-xs">
                <div className="flex flex-col items-center py-6 bg-[var(--bg-app)] rounded-lg border border-[var(--border-subtle)] text-center px-3">
                  <FileIcon className="w-10 h-10 text-amber-400 mb-2" />
                  <div className="font-medium break-all">{getBaseName(targetPath)}</div>
                  <div className="text-[0.6875rem] text-amber-400 mt-1">
                    Tệp Office vượt quá giới hạn xem trước 20 MB ({formatBytes(officePreview.total_bytes)})
                  </div>
                </div>
              </div>
            ) : officePreview.kind === 'error' ? (
              <div className="p-3 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive-soft)] text-xs text-[var(--destructive)]">
                {officePreview.error || 'Không thể đọc nội dung tệp Office.'}
              </div>
            ) : officePreview.kind === 'excel' ? (
              <div className="space-y-2.5">
                {officePreview.sheets.length > 1 && (
                  <div className="flex items-center gap-1 overflow-x-auto pb-1">
                    {officePreview.sheets.map((sh, idx) => (
                      <button
                        key={sh.name}
                        type="button"
                        onClick={() => setActiveSheetIdx(idx)}
                        className={`px-2 py-1 rounded text-[0.6875rem] whitespace-nowrap cursor-pointer border ${
                          idx === activeSheetIdx
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium'
                            : 'bg-[var(--bg-app)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {sh.name}
                      </button>
                    ))}
                  </div>
                )}
                {(() => {
                  const sheet =
                    officePreview.sheets[activeSheetIdx] || officePreview.sheets[0];
                  if (!sheet) return null;
                  return (
                    <DataTablePreview
                      mode="excel"
                      rows={sheet.rows}
                      totalRows={sheet.total_rows}
                      totalCols={sheet.total_cols}
                      truncated={sheet.truncated}
                    />
                  );
                })()}
              </div>
            ) : (
              <div className="space-y-2">
                {officePreview.truncated && (
                  <div className="px-2 py-1 rounded text-[0.6875rem] bg-amber-500/15 text-amber-400 border border-amber-500/30">
                    Nội dung AI được tóm lược 24.000 ký tự đầu (Tổng {formatBytes(officePreview.total_bytes)})
                  </div>
                )}
                <MarkdownPreview
                  content={officePreview.markdown || '*Tệp Word trống.*'}
                  filePath={targetPath}
                />
              </div>
            )
          ) : isCsv && csvMode === 'table' && parsedCsv ? (
            <div className="space-y-2">
              {preview?.truncated && (
                <div className="px-2 py-1 rounded text-[0.6875rem] bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  Đang đọc 512 KB đầu tiên (Tổng {formatBytes(preview.total_bytes)})
                </div>
              )}
              <DataTablePreview
                mode="csv"
                rows={parsedCsv.rows}
                totalRows={parsedCsv.totalRows}
                truncated={parsedCsv.truncated}
              />
            </div>
          ) : isJson && jsonMode === 'tree' && parsedJson?.ok ? (
            <div className="space-y-2">
              {preview?.truncated && (
                <div className="px-2 py-1 rounded text-[0.6875rem] bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  Tệp JSON lớn hơn 512 KB nên không thể parse toàn bộ ({formatBytes(preview.total_bytes)})
                </div>
              )}
              <JsonTreePreview data={parsedJson.value} />
            </div>
          ) : isMarkdown && preview?.content && !mdRaw ? (
            <MarkdownPreview content={preview.content} filePath={targetPath} />
          ) : preview?.kind === 'text' && preview.content !== null ? (
            <div className="space-y-2">
              {langInfo && (
                <div className="flex items-center justify-between text-[0.6875rem] text-[var(--text-muted)]">
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 border border-sky-500/30 font-medium">
                    {langInfo.label}
                  </span>
                  <span>{preview.line_count} dòng</span>
                </div>
              )}
              {preview.truncated && (
                <div className="px-2 py-1 rounded text-[0.6875rem] bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  Hiển thị 512 KB đầu tiên (Tổng {formatBytes(preview.total_bytes)})
                </div>
              )}
              {isJson && jsonMode !== 'raw' && parsedJson && !parsedJson.ok && (
                <div className="px-2 py-1 rounded text-[0.6875rem] bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  JSON không hợp lệ ({parsedJson.error}) — đang hiển thị dạng Raw.
                </div>
              )}
              <pre className="p-2.5 rounded bg-[var(--bg-app)] border border-[var(--border-subtle)] overflow-x-auto text-[0.6875rem] font-mono-tabular leading-relaxed">
                {highlightedHtml ? (
                  <code
                    className="hljs"
                    dangerouslySetInnerHTML={{ __html: highlightedHtml }}
                  />
                ) : (
                  <code>
                    {isJson && jsonMode === 'pretty' && parsedJson?.ok
                      ? parsedJson.pretty
                      : preview.content}
                  </code>
                )}
              </pre>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex flex-col items-center py-6 bg-[var(--bg-app)] rounded-lg border border-[var(--border-subtle)]">
                <div className="mb-2">
                  {renderWindowsFileIcon(
                    {
                      name: getBaseName(targetPath),
                      path: targetPath,
                      extension: ext,
                      is_dir: false,
                      is_symlink: false,
                      size: preview?.total_bytes ?? 0,
                      modified_ms: 0,
                      created_ms: 0,
                      is_hidden: false,
                      is_system: false,
                      is_readonly: false,
                    },
                    'w-12 h-12',
                  )}
                </div>
                <div className="font-medium text-center px-2 break-all">
                  {getBaseName(targetPath)}
                </div>
                {preview && (
                  <div className="text-[0.6875rem] text-[var(--text-muted)] mt-1 font-mono-tabular">
                    {formatBytes(preview.total_bytes)}
                  </div>
                )}
              </div>
              <div className="text-[0.6875rem] font-mono-tabular break-all text-[var(--text-secondary)]">
                {targetPath}
              </div>
            </div>
          )}
        </div>

        {/* Footer Quick Actions */}
        {targetPath && isTauri() && (
          <div
            className="shrink-0 p-2 border-t flex items-center gap-1.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => tauriApi.openPath(targetPath).catch(() => {})}
              className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Mở
            </button>
            <button
              type="button"
              onClick={() => {
                const dir = folderStats ? targetPath : getParentPath(targetPath);
                if (dir) tauriApi.openInTerminal(dir).catch(() => {});
              }}
              className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <Terminal className="w-3.5 h-3.5" />
              Terminal
            </button>
            <button
              type="button"
              onClick={() => tauriApi.showProperties(targetPath).catch(() => {})}
              className="px-2.5 py-1.5 rounded text-xs font-medium bg-[var(--bg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
              title="Properties"
            >
              <Info className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
