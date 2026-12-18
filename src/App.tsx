import React, { useEffect } from 'react';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { AiDiffModal } from './components/AI/AiDiffModal';
import { AiSettingsModal } from './components/AI/AiSettingsModal';
import { BatchRenameModal } from './components/Common/BatchRenameModal';
import { FileDragOverlay } from './components/Common/FileDragOverlay';
import { SystemSettingsModal } from './components/Common/SystemSettingsModal';
import { ToastContainer } from './components/Common/ToastContainer';
import { FolderDiffModal } from './components/Diff/FolderDiffModal';
import { DiskAnalyzerModal } from './components/DiskAnalyzer/DiskAnalyzerModal';
import { LayoutRenderer } from './components/Layout/LayoutRenderer';
import { PreviewPanel } from './components/Preview/PreviewPanel';
import { Sidebar } from './components/Sidebar/Sidebar';
import { Toolbar } from './components/TitleBar/Toolbar';
import { SystemUpdaterModal } from './components/Updater/SystemUpdaterModal';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { isTauri, tauriApi } from './services/tauriApi';
import { useExplorerStore } from './store/useExplorerStore';
import { findPane } from './utils/layoutTree';

export const App: React.FC = () => {
  const {
    layoutTree,
    activePaneId,
    initialized,
    sidebarVisible,
    previewVisible,
    initialize,
    openTab,
    moveTab,
    triggerRefresh,
    setActiveOp,
    openDiskAnalyzer,
    openUpdater,
  } = useExplorerStore();

  useKeyboardShortcuts();

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  useEffect(() => {
    initialize();
  }, [initialize]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlistenFs: (() => void) | null = null;
    let unlistenOp: (() => void) | null = null;
    let unlistenTray: (() => void) | null = null;
    let unlistenCli: (() => void) | null = null;

    tauriApi
      .onFsChanged((dirs) => {
        for (const d of dirs) {
          triggerRefresh(d);
        }
      })
      .then((fn) => {
        unlistenFs = fn;
      });

    tauriApi
      .onFileOpProgress((progress) => {
        setActiveOp(progress.done ? null : progress);
      })
      .then((fn) => {
        unlistenOp = fn;
      });

    tauriApi
      .onTrayAction((action) => {
        if (action === 'disk_analyzer') openDiskAnalyzer('C:\\');
        else if (action === 'updater') openUpdater();
      })
      .then((fn) => {
        unlistenTray = fn;
      });

    tauriApi
      .onCliOpenPath((dirPath) => {
        const st = useExplorerStore.getState();
        st.openTab(st.activePaneId, dirPath);
      })
      .then((fn) => {
        unlistenCli = fn;
      });

    return () => {
      if (unlistenFs) unlistenFs();
      if (unlistenOp) unlistenOp();
      if (unlistenTray) unlistenTray();
      if (unlistenCli) unlistenCli();
    };
  }, [triggerRefresh, setActiveOp, openDiskAnalyzer, openUpdater]);

  useEffect(() => {
    if (!initialized || !isTauri()) return;
    tauriApi
      .takePendingCliPath()
      .then((dirPath) => {
        if (dirPath) {
          openTab(activePaneId, dirPath);
        }
      })
      .catch(() => {});
  }, [initialized, activePaneId, openTab]);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;

    const activeData = active.data.current as
      | { type: string; paneId: string; tabId: string }
      | undefined;
    if (!activeData || activeData.type !== 'tab') return;

    const overData = over.data.current as
      | { type: string; paneId: string; tabId?: string }
      | undefined;
    if (!overData) return;

    const targetPaneId = overData.paneId;
    const targetPane = findPane(layoutTree, targetPaneId);
    if (!targetPane) return;

    if (overData.type === 'tab' && overData.tabId) {
      if (activeData.tabId === overData.tabId) return;
      const targetIndex = targetPane.tabs.findIndex((t) => t.id === overData.tabId);
      moveTab(activeData.paneId, targetPaneId, activeData.tabId, targetIndex);
    } else if (overData.type === 'pane') {
      if (activeData.paneId === targetPaneId) return;
      moveTab(activeData.paneId, targetPaneId, activeData.tabId);
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden">
      <Toolbar />
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {sidebarVisible && <Sidebar />}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <main className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
            <LayoutRenderer node={layoutTree} />
          </main>
        </DndContext>
        {previewVisible && <PreviewPanel />}
      </div>
      <DiskAnalyzerModal />
      <SystemUpdaterModal />
      <AiSettingsModal />
      <AiDiffModal />
      <BatchRenameModal />
      <SystemSettingsModal />
      <FolderDiffModal />
      <FileDragOverlay />
      <ToastContainer />
    </div>
  );
};

export default App;
