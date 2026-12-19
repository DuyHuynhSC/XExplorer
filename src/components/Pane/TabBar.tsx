import React, { useState } from 'react';
import {
  Columns2,
  Folder,
  Lock,
  Pin,
  Plus,
  Rows2,
  X,
} from 'lucide-react';
import { useExplorerStore } from '../../store/useExplorerStore';
import type { PaneNode, TabState } from '../../types/explorer';
import { getAllPanes } from '../../utils/layoutTree';

const TAB_DND_MIME = 'application/x-xexplorer-tab';
let draggedTab: { paneId: string; tabId: string } | null = null;

interface SortableTabProps {
  paneId: string;
  tab: TabState;
  tabIndex: number;
  isActive: boolean;
  isPaneFocused: boolean;
  canClose: boolean;
  isEditing: boolean;
  isDragging: boolean;
  editingTitle: string;
  onChangeEditingTitle: (val: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onSelect: () => void;
  onClose: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onDragStartTab: () => void;
  onDragEndTab: () => void;
  onDropOnTab: (srcPaneId: string, srcTabId: string, targetIndex: number) => void;
}

const SortableTab: React.FC<SortableTabProps> = ({
  paneId,
  tab,
  tabIndex,
  isActive,
  isPaneFocused,
  canClose,
  isEditing,
  isDragging,
  editingTitle,
  onChangeEditingTitle,
  onCommitRename,
  onCancelRename,
  onSelect,
  onClose,
  onContextMenu,
  onDragStartTab,
  onDragEndTab,
  onDropOnTab,
}) => {
  const displayTitle = tab.customTitle || tab.title || tab.path;

  return (
    <div
      draggable={!isEditing}
      style={{ opacity: isDragging ? 0.5 : 1 }}
      onDragStart={(e) => {
        if (isEditing) return;
        draggedTab = { paneId, tabId: tab.id };
        e.dataTransfer.setData(TAB_DND_MIME, JSON.stringify(draggedTab));
        e.dataTransfer.effectAllowed = 'move';
        onDragStartTab();
      }}
      onDragEnd={() => {
        draggedTab = null;
        onDragEndTab();
      }}
      onDragOver={(e) => {
        if (!draggedTab) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      }}
      onDrop={(e) => {
        const raw = e.dataTransfer.getData(TAB_DND_MIME);
        let src = draggedTab;
        if (!src && raw) {
          try {
            src = JSON.parse(raw) as { paneId: string; tabId: string };
          } catch {
            src = null;
          }
        }
        if (!src) return;
        e.preventDefault();
        e.stopPropagation();
        draggedTab = null;
        onDragEndTab();
        if (src.tabId !== tab.id) {
          onDropOnTab(src.paneId, src.tabId, tabIndex);
        }
      }}
      onClick={onSelect}
      onMouseDown={(e) => {
        if (e.button === 1 && canClose && !tab.pinned) {
          e.preventDefault();
          onClose();
        }
      }}
      onContextMenu={onContextMenu}
      title={tab.path}
      className={`group h-7 max-w-[175px] min-w-[80px] flex items-center gap-1.5 px-2 rounded-t text-xs cursor-pointer border-t-2 border-x transition-colors duration-150 ${
        isActive && isPaneFocused
          ? 'bg-[var(--accent-soft)] border-t-[var(--accent)] border-x-[var(--accent)]/40 text-[var(--accent)] font-semibold shadow-sm'
          : isActive
            ? 'bg-[var(--bg-app)] border-t-[var(--border-strong)] border-x-[var(--border-subtle)] text-[var(--text-primary)] font-medium'
            : 'bg-[var(--bg-muted)]/60 border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
      }`}
    >
      {tab.pinned ? (
        <Pin className="w-3 h-3 shrink-0 text-[var(--accent)]" />
      ) : (
        <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
      )}
      {isEditing ? (
        <input
          autoFocus
          type="text"
          value={editingTitle}
          onChange={(e) => onChangeEditingTitle(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          onFocus={(e) => e.target.select()}
          onBlur={onCommitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onCommitRename();
            if (e.key === 'Escape') onCancelRename();
          }}
          className="flex-1 min-w-0 px-1 py-0 text-xs rounded bg-[var(--bg-surface)] border border-[var(--accent)] text-[var(--text-primary)] focus:outline-none"
        />
      ) : (
        <span className="truncate flex-1">{displayTitle}</span>
      )}
      {tab.locked && <Lock className="w-3 h-3 shrink-0 text-amber-400" />}
      {canClose && !tab.pinned && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Đóng tab"
          className="p-0.5 rounded opacity-0 group-hover:opacity-100 hover:bg-[var(--bg-active)] cursor-pointer transition-opacity"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
};

interface TabBarProps {
  pane: PaneNode;
}

export const TabBar: React.FC<TabBarProps> = ({ pane }) => {
  const {
    layoutTree,
    activePaneId,
    selectTab,
    openTab,
    closeTab,
    closeOtherTabs,
    duplicateTab,
    togglePinTab,
    toggleLockTab,
    renameTab,
    moveTab,
    splitActiveOrTargetPane,
    closeTargetPane,
  } = useExplorerStore();

  const [isOver, setIsOver] = useState(false);
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const [menuState, setMenuState] = useState<{
    x: number;
    y: number;
    tab: TabState;
  } | null>(null);
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const totalPanes = getAllPanes(layoutTree).length;
  const isPaneFocused = activePaneId === pane.id;

  return (
    <div
      onDragOver={(e) => {
        if (!draggedTab) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!isOver) setIsOver(true);
      }}
      onDragLeave={() => {
        if (isOver) setIsOver(false);
      }}
      onDrop={(e) => {
        setIsOver(false);
        const raw = e.dataTransfer.getData(TAB_DND_MIME);
        let src = draggedTab;
        if (!src && raw) {
          try {
            src = JSON.parse(raw) as { paneId: string; tabId: string };
          } catch {
            src = null;
          }
        }
        if (!src) return;
        e.preventDefault();
        draggedTab = null;
        setDraggingTabId(null);
        if (src.paneId !== pane.id) {
          moveTab(src.paneId, pane.id, src.tabId);
        }
      }}
      className={`h-8 shrink-0 flex items-end justify-between px-1.5 pt-1 border-b select-none ${
        isOver ? 'ring-1 ring-[var(--accent)]' : ''
      }`}
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex items-end gap-1 flex-1 min-w-0 overflow-x-auto no-scrollbar">
        {pane.tabs.map((tab, tabIndex) => (
          <SortableTab
            key={tab.id}
            paneId={pane.id}
            tab={tab}
            tabIndex={tabIndex}
            isActive={tab.id === pane.activeTabId}
            isPaneFocused={isPaneFocused}
            canClose={pane.tabs.length > 1}
            isEditing={editingTabId === tab.id}
            isDragging={draggingTabId === tab.id}
            editingTitle={editingTitle}
            onChangeEditingTitle={setEditingTitle}
            onCommitRename={() => {
              renameTab(pane.id, tab.id, editingTitle);
              setEditingTabId(null);
            }}
            onCancelRename={() => setEditingTabId(null)}
            onSelect={() => selectTab(pane.id, tab.id)}
            onClose={() => closeTab(pane.id, tab.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuState({ x: e.clientX, y: e.clientY, tab });
            }}
            onDragStartTab={() => setDraggingTabId(tab.id)}
            onDragEndTab={() => setDraggingTabId(null)}
            onDropOnTab={(srcPaneId, srcTabId, targetIndex) => {
              setIsOver(false);
              moveTab(srcPaneId, pane.id, srcTabId, targetIndex);
            }}
          />
        ))}

        <button
          type="button"
          onClick={() => openTab(pane.id)}
          title="Mở tab mới (Ctrl+T)"
          aria-label="Mở tab mới"
          className="h-6 w-6 mb-0.5 shrink-0 flex items-center justify-center rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Pane Split / Close controls */}
      <div className="flex items-center gap-0.5 pb-1 pl-1 shrink-0">
        <button
          type="button"
          onClick={() => splitActiveOrTargetPane(pane.id, 'vertical')}
          title="Chia dọc Panel (Ctrl+\\)"
          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <Columns2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => splitActiveOrTargetPane(pane.id, 'horizontal')}
          title="Chia ngang Panel (Ctrl+Shift+\\)"
          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <Rows2 className="w-3.5 h-3.5" />
        </button>
        {totalPanes > 1 && (
          <button
            type="button"
            onClick={() => closeTargetPane(pane.id)}
            title="Đóng Panel này"
            className="p-1 rounded hover:bg-[var(--destructive-soft)] text-[var(--text-secondary)] hover:text-[var(--destructive)] cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Tab Context Menu */}
      {menuState && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setMenuState(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenuState(null);
            }}
          />
          <div
            className="fixed z-50 w-48 py-1 rounded-md border shadow-xl text-xs"
            style={{
              left: menuState.x,
              top: menuState.y,
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <button
              type="button"
              onClick={() => {
                setEditingTabId(menuState.tab.id);
                setEditingTitle(menuState.tab.customTitle || menuState.tab.title || '');
                setMenuState(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              Đổi tên Tab
            </button>
            {menuState.tab.customTitle && (
              <button
                type="button"
                onClick={() => {
                  renameTab(pane.id, menuState.tab.id, undefined);
                  setMenuState(null);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              >
                Đặt lại tên mặc định
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                duplicateTab(pane.id, menuState.tab.id);
                setMenuState(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              Nhân đôi Tab
            </button>
            <button
              type="button"
              onClick={() => {
                togglePinTab(pane.id, menuState.tab.id);
                setMenuState(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              {menuState.tab.pinned ? 'Bỏ ghim Tab' : 'Ghim Tab'}
            </button>
            <button
              type="button"
              onClick={() => {
                toggleLockTab(pane.id, menuState.tab.id);
                setMenuState(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              {menuState.tab.locked ? 'Mở khóa Tab' : 'Khóa Tab (Lock)'}
            </button>
            <button
              type="button"
              onClick={() => {
                splitActiveOrTargetPane(pane.id, 'vertical', menuState.tab.path);
                setMenuState(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              Mở sang Split Pane mới
            </button>
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              type="button"
              onClick={() => {
                closeOtherTabs(pane.id, menuState.tab.id);
                setMenuState(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              Đóng các Tab khác
            </button>
            {pane.tabs.length > 1 && !menuState.tab.pinned && (
              <button
                type="button"
                onClick={() => {
                  closeTab(pane.id, menuState.tab.id);
                  setMenuState(null);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--destructive-soft)] text-[var(--destructive)] cursor-pointer"
              >
                Đóng Tab
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
};
