import React, { useEffect } from 'react';
import { AiDiffModal } from './components/AI/AiDiffModal';
import { AiSettingsModal } from './components/AI/AiSettingsModal';
import { BatchRenameModal } from './components/Common/BatchRenameModal';
import { CommandPalette } from './components/Common/CommandPalette';
import { ConfirmDialog } from './components/Common/ConfirmDialog';
import { FileDragOverlay } from './components/Common/FileDragOverlay';
import { SystemSettingsModal } from './components/Common/SystemSettingsModal';
import { ToastContainer } from './components/Common/ToastContainer';
import { DevKitHub } from './components/DevKit/DevKitHub';
import { RedmineAiHub } from './components/Redmine/RedmineAiHub';
import { ProjectManagerView } from './components/ProjectManager/ProjectManagerView';
import { FolderDiffModal } from './components/Diff/FolderDiffModal';
import { DiskAnalyzerModal } from './components/DiskAnalyzer/DiskAnalyzerModal';
import { FtpManagerModal } from './components/Ftp/FtpManagerModal';
import { LayoutRenderer } from './components/Layout/LayoutRenderer';
import { NavRail } from './components/NavRail/NavRail';
import { PreviewPanel } from './components/Preview/PreviewPanel';
import { Sidebar } from './components/Sidebar/Sidebar';
import { Toolbar } from './components/TitleBar/Toolbar';
import { AppUninstallerModal } from './components/Uninstaller/AppUninstallerModal';
import { SystemUpdaterModal } from './components/Updater/SystemUpdaterModal';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { isTauri, tauriApi } from './services/tauriApi';
import { useExplorerStore } from './store/useExplorerStore';

export const App: React.FC = () => {
  const {
    layoutTree,
    activePaneId,
    initialized,
    sidebarVisible,
    previewVisible,
    activeView,
    visitedViews,
    initialize,
    openTab,
    triggerRefresh,
    setActiveOp,
    openDiskAnalyzer,
    openUpdater,
    openFtpManager,
    openAppUninstaller,
    openDevKit,
    openRedmine,
  } = useExplorerStore();

  useKeyboardShortcuts();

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
        else if (action === 'ftp_manager') openFtpManager();
        else if (action === 'app_uninstaller') openAppUninstaller();
        else if (action === 'devkit') openDevKit();
        else if (action === 'redmine') openRedmine();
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
  }, [triggerRefresh, setActiveOp, openDiskAnalyzer, openUpdater, openFtpManager, openAppUninstaller, openDevKit, openRedmine]);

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

  return (
    <div className="h-screen w-screen flex overflow-hidden">
      <NavRail />

      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        {/* Explorer View (keep-alive) */}
        <div
          className={
            activeView === 'explorer'
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <Toolbar />
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {sidebarVisible && <Sidebar />}
            <main className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
              <LayoutRenderer node={layoutTree} />
            </main>
            {previewVisible && <PreviewPanel />}
          </div>
        </div>

        {/* Embedded Full-Screen Tool Views (lazy-mounted & keep-alive) */}
        {visitedViews.includes('folder_diff') && (
          <div
            className={
              activeView === 'folder_diff'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <FolderDiffModal embedded />
          </div>
        )}

        {visitedViews.includes('ftp') && (
          <div
            className={
              activeView === 'ftp'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <FtpManagerModal embedded />
          </div>
        )}

        {visitedViews.includes('disk_analyzer') && (
          <div
            className={
              activeView === 'disk_analyzer'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <DiskAnalyzerModal embedded />
          </div>
        )}

        {visitedViews.includes('updater') && (
          <div
            className={
              activeView === 'updater'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <SystemUpdaterModal embedded />
          </div>
        )}

        {visitedViews.includes('uninstaller') && (
          <div
            className={
              activeView === 'uninstaller'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <AppUninstallerModal embedded />
          </div>
        )}

        {visitedViews.includes('devkit') && (
          <div
            className={
              activeView === 'devkit'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <DevKitHub embedded />
          </div>
        )}

        {visitedViews.includes('redmine') && (
          <div
            className={
              activeView === 'redmine'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <RedmineAiHub embedded />
          </div>
        )}

        {visitedViews.includes('projects') && (
          <div
            className={
              activeView === 'projects'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <ProjectManagerView />
          </div>
        )}

        {visitedViews.includes('settings') && (
          <div
            className={
              activeView === 'settings'
                ? 'flex-1 min-h-0 flex overflow-hidden'
                : 'hidden'
            }
          >
            <SystemSettingsModal embedded />
          </div>
        )}
      </div>

      {/* Floating Dialog Overlays */}
      <CommandPalette />
      <ConfirmDialog />
      <AiSettingsModal />
      <AiDiffModal />
      <BatchRenameModal />
      <FileDragOverlay />
      <ToastContainer />
    </div>
  );
};

export default App;
