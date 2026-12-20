import React, { useEffect } from 'react';
import { AiDiffModal } from './components/AI/AiDiffModal';
import { AiSettingsModal } from './components/AI/AiSettingsModal';
import { BatchRenameModal } from './components/Common/BatchRenameModal';
import { FileDragOverlay } from './components/Common/FileDragOverlay';
import { SystemSettingsModal } from './components/Common/SystemSettingsModal';
import { ToastContainer } from './components/Common/ToastContainer';
import { FolderDiffModal } from './components/Diff/FolderDiffModal';
import { DiskAnalyzerModal } from './components/DiskAnalyzer/DiskAnalyzerModal';
import { FtpManagerModal } from './components/Ftp/FtpManagerModal';
import { LayoutRenderer } from './components/Layout/LayoutRenderer';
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
    initialize,
    openTab,
    triggerRefresh,
    setActiveOp,
    openDiskAnalyzer,
    openUpdater,
    openFtpManager,
    openAppUninstaller,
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
  }, [triggerRefresh, setActiveOp, openDiskAnalyzer, openUpdater, openFtpManager, openAppUninstaller]);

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
    <div className="h-screen w-screen flex flex-col overflow-hidden">
      <Toolbar />
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {sidebarVisible && <Sidebar />}
        <main className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
          <LayoutRenderer node={layoutTree} />
        </main>
        {previewVisible && <PreviewPanel />}
      </div>
      <DiskAnalyzerModal />
      <SystemUpdaterModal />
      <AiSettingsModal />
      <AiDiffModal />
      <BatchRenameModal />
      <SystemSettingsModal />
      <FolderDiffModal />
      <FtpManagerModal />
      <AppUninstallerModal />
      <FileDragOverlay />
      <ToastContainer />
    </div>
  );
};

export default App;
