import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  Copy,
  FolderPlus,
  LayoutGrid,
  List,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import { isTauri, tauriApi } from '../../services/tauriApi';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { TabState } from '../../types/explorer';
import { getPathSegments } from '../../utils/format';

interface AddressBarProps {
  paneId: string;
  tab: TabState;
  onRefresh: () => void;
}

export const AddressBar: React.FC<AddressBarProps> = ({ paneId, tab, onRefresh }) => {
  const {
    navigateTab,
    goBack,
    goForward,
    goUp,
    updateTabState,
    pushToast,
    draggingFiles,
    performFileDrop,
  } = useExplorerStore();

  const [editing, setEditing] = useState(false);
  const [draftPath, setDraftPath] = useState(tab.path);
  const [dropSegPath, setDropSegPath] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraftPath(tab.path);
  }, [tab.path]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const segments = getPathSegments(tab.path);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (draftPath.trim()) {
      navigateTab(paneId, tab.id, draftPath.trim());
    }
    setEditing(false);
  };

  const handleNewFolder = async () => {
    if (!isTauri()) return;
    const name = window.prompt('Tên thư mục mới:', 'New Folder');
    if (!name?.trim()) return;
    try {
      await tauriApi.createFolder(tab.path, name.trim());
      onRefresh();
    } catch (err) {
      pushToast('error', String(err));
    }
  };

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(tab.path);
      pushToast('info', 'Đã sao chép đường dẫn');
    } catch {
      // Ignore
    }
  };

  return (
    <div
      className="h-8 shrink-0 flex items-center gap-1 px-1.5 border-b"
      style={{
        backgroundColor: 'var(--bg-app)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Navigation controls */}
      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          disabled={tab.historyIndex <= 0}
          onClick={() => goBack(paneId, tab.id)}
          title="Quay lại (Alt+Left)"
          className="p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:cursor-default transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={tab.historyIndex >= tab.history.length - 1}
          onClick={() => goForward(paneId, tab.id)}
          title="Tiến tới (Alt+Right)"
          className="p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:cursor-default transition-colors"
        >
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => goUp(paneId, tab.id)}
          title="Lên thư mục cha (Alt+Up)"
          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <ArrowUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onRefresh}
          title="Làm mới (F5)"
          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Breadcrumb or Editable Path Input */}
      {editing ? (
        <form onSubmit={handleSubmit} className="flex-1 min-w-0">
          <input
            ref={inputRef}
            data-address-input={paneId}
            type="text"
            value={draftPath}
            onChange={(e) => setDraftPath(e.target.value)}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setDraftPath(tab.path);
                setEditing(false);
              }
            }}
            className="w-full h-6 px-2 text-xs font-mono-tabular rounded bg-[var(--bg-surface)] border border-[var(--accent)] text-[var(--text-primary)] focus:outline-none"
          />
        </form>
      ) : (
        <div
          onClick={() => setEditing(true)}
          data-address-trigger={paneId}
          className="flex-1 min-w-0 h-6 px-1.5 rounded flex items-center gap-0.5 overflow-x-auto no-scrollbar bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] cursor-text"
        >
          {segments.map((seg, idx) => (
            <React.Fragment key={seg.path}>
              {idx > 0 && (
                <ChevronRight className="w-3 h-3 shrink-0 text-[var(--text-muted)]" />
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  navigateTab(paneId, tab.id, seg.path);
                }}
                onDragOver={(e) => {
                  if (draggingFiles && draggingFiles.paths.length > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move';
                    setDropSegPath(seg.path);
                  }
                }}
                onDragLeave={() => setDropSegPath(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropSegPath(null);
                  performFileDrop(seg.path, e.ctrlKey ? 'copy' : 'move');
                }}
                className={`px-1 py-0.5 rounded text-xs font-mono-tabular whitespace-nowrap cursor-pointer transition-colors ${
                  dropSegPath === seg.path
                    ? 'bg-[var(--accent-cta-soft)] ring-1 ring-[var(--accent-cta)] text-[var(--accent-cta)] font-semibold'
                    : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                }`}
              >
                {seg.label}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}

      {/* Quick Actions */}
      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={handleCopyPath}
          title="Sao chép đường dẫn"
          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={handleNewFolder}
          title="Tạo thư mục mới"
          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <FolderPlus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => isTauri() && tauriApi.openInTerminal(tab.path).catch(() => {})}
          title="Mở trong Terminal"
          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <Terminal className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() =>
            updateTabState(paneId, tab.id, (t) => {
              t.viewMode = t.viewMode === 'details' ? 'grid' : 'details';
            })
          }
          title={tab.viewMode === 'details' ? 'Chuyển sang Grid View' : 'Chuyển sang Details View'}
          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          {tab.viewMode === 'details' ? (
            <LayoutGrid className="w-3.5 h-3.5" />
          ) : (
            <List className="w-3.5 h-3.5" />
          )}
        </button>
      </div>
    </div>
  );
};
