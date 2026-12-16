import React, { useEffect, useRef, useState } from 'react';
import { GitCompareArrows, Loader2, Play, Settings, Square, X } from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import { genId, getAllPanes } from '../../utils/layoutTree';
import { MarkdownPreview } from '../Preview/MarkdownPreview';

export const AiDiffModal: React.FC = () => {
  const {
    aiDiffOpen,
    aiDiffPresetPaths,
    closeAiDiff,
    layoutTree,
    aiConfig,
    openAiSettings,
    pushToast,
  } = useExplorerStore();

  const [pathA, setPathA] = useState('');
  const [pathB, setPathB] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [result, setResult] = useState('');
  const activeReqRef = useRef<string | null>(null);

  useEffect(() => {
    if (!aiDiffOpen) return;
    if (aiDiffPresetPaths) {
      setPathA(aiDiffPresetPaths.pathA);
      setPathB(aiDiffPresetPaths.pathB);
      setResult('');
      return;
    }
    const panes = getAllPanes(layoutTree);
    const p1Tab = panes[0]?.tabs.find((t) => t.id === panes[0].activeTabId);
    const p2Tab = panes[1]?.tabs.find((t) => t.id === panes[1].activeTabId);

    const selA = p1Tab?.selectedPaths[0] || '';
    const selB = p2Tab?.selectedPaths[0] || p1Tab?.selectedPaths[1] || '';
    setPathA(selA);
    setPathB(selB);
    setResult('');
  }, [aiDiffOpen, aiDiffPresetPaths, layoutTree]);

  useEffect(() => {
    if (!aiDiffOpen || !isTauri()) return;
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
    };
  }, [aiDiffOpen, pushToast]);

  if (!aiDiffOpen) return null;

  const handleCompare = async () => {
    if (!isTauri()) return;
    if (!aiConfig.model.trim()) {
      openAiSettings();
      return;
    }
    if (!pathA.trim() || !pathB.trim()) {
      pushToast('error', 'Vui lòng nhập đầy đủ đường dẫn Tệp A và Tệp B');
      return;
    }
    const reqId = genId('aidiff');
    activeReqRef.current = reqId;
    setResult('');
    setStreaming(true);
    try {
      await tauriApi.aiCompareFiles(reqId, aiConfig, pathA.trim(), pathB.trim());
    } catch (err) {
      pushToast('error', String(err));
      setStreaming(false);
    }
  };

  const handleStop = () => {
    if (activeReqRef.current && isTauri()) {
      tauriApi.aiCancelStream(activeReqRef.current).catch(() => {});
      setStreaming(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4">
      <div
        className="w-[90vw] max-w-4xl h-[82vh] rounded-xl border shadow-2xl flex flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
      >
        <div
          className="shrink-0 px-4 py-3 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <GitCompareArrows className="w-4 h-4 text-[var(--accent)]" />
            <div>
              <h2 className="text-sm font-semibold">AI So sánh 2 Tệp (Dual-Pane Diff)</h2>
              <p className="text-[0.6875rem] text-[var(--text-secondary)]">
                Chọn 2 tệp ở Panel 1 & Panel 2 (hoặc chọn 2 tệp cùng lúc) để AI phân tích khác biệt
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={openAiSettings}
              title="Cài đặt AI"
              className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={closeAiDiff}
              className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inputs */}
        <div
          className="shrink-0 p-3 border-b grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-2 items-end"
          style={{
            backgroundColor: 'var(--bg-app)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div>
            <label className="block text-[0.6875rem] text-[var(--text-secondary)] mb-1">
              Tệp A (Panel 1)
            </label>
            <input
              type="text"
              value={pathA}
              onChange={(e) => setPathA(e.target.value)}
              placeholder="Đường dẫn tệp thứ nhất..."
              className="w-full h-8 px-2.5 rounded text-xs font-mono-tabular bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div>
            <label className="block text-[0.6875rem] text-[var(--text-secondary)] mb-1">
              Tệp B (Panel 2)
            </label>
            <input
              type="text"
              value={pathB}
              onChange={(e) => setPathB(e.target.value)}
              placeholder="Đường dẫn tệp thứ hai..."
              className="w-full h-8 px-2.5 rounded text-xs font-mono-tabular bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div>
            {streaming ? (
              <button
                type="button"
                onClick={handleStop}
                className="h-8 px-3 rounded text-xs font-medium bg-[var(--destructive-soft)] border border-[var(--destructive)] text-[var(--destructive)] flex items-center gap-1.5 cursor-pointer"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <Square className="w-3 h-3 fill-current" />
                <span>Dừng</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCompare}
                className="h-8 px-3.5 rounded text-xs font-semibold bg-[var(--accent)] text-slate-950 hover:opacity-90 flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>So sánh</span>
              </button>
            )}
          </div>
        </div>

        {/* Result */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4">
          {!result && !streaming ? (
            <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
              Nhấn <strong>So sánh</strong> để Local AI phân tích sự khác biệt giữa 2 tệp.
            </div>
          ) : (
            <MarkdownPreview content={result || 'Đang phân tích...'} filePath={pathA || 'diff.md'} />
          )}
        </div>
      </div>
    </div>
  );
};
