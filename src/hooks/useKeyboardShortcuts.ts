import { useEffect } from 'react';
import { isTauri, tauriApi } from '../services/tauriApi';
import { useExplorerStore } from '../store/useExplorerStore';
import type { AppView } from '../types/explorer';
import { findPane } from '../utils/layoutTree';

const VIEW_BY_DIGIT: Record<string, AppView> = {
  '1': 'explorer',
  '2': 'folder_diff',
  '3': 'ftp',
  '4': 'disk_analyzer',
  '5': 'updater',
  '6': 'uninstaller',
  '7': 'devkit',
  '8': 'redmine',
  '9': 'projects',
  '0': 'settings',
};

function isTypingInInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || target.isContentEditable;
}

export function useKeyboardShortcuts() {
  useEffect(() => {
    const onKeyDown = async (e: KeyboardEvent) => {
      const store = useExplorerStore.getState();
      const pane = findPane(store.layoutTree, store.activePaneId);
      const tab = pane?.tabs.find((t) => t.id === pane.activeTabId);
      const typing = isTypingInInput(e.target);

      // Ctrl shortcuts work globally
      if (e.ctrlKey && !e.altKey) {
        const keyLower = e.key.toLowerCase();
        if (keyLower === 'k') {
          e.preventDefault();
          store.toggleCommandPalette();
          return;
        }
        if (!e.shiftKey && VIEW_BY_DIGIT[e.key]) {
          e.preventDefault();
          store.setActiveView(VIEW_BY_DIGIT[e.key]);
          return;
        }
        switch (keyLower) {
          case 't':
            if (pane) {
              e.preventDefault();
              store.openTab(pane.id);
            }
            return;
          case 'w':
            if (pane && tab) {
              e.preventDefault();
              store.closeTab(pane.id, tab.id);
            }
            return;
          case 'tab':
            e.preventDefault();
            store.cycleActiveTab(e.shiftKey ? -1 : 1);
            return;
          case '\\':
            if (pane) {
              e.preventDefault();
              store.splitActiveOrTargetPane(
                pane.id,
                e.shiftKey ? 'horizontal' : 'vertical',
              );
            }
            return;
          case 'f':
            if (!store.folderDiffOpen && pane) {
              e.preventDefault();
              const input = document.querySelector<HTMLInputElement>(
                `[data-filter-input="${pane.id}"]`,
              );
              input?.focus();
              input?.select();
            }
            return;
          case 'l':
            if (pane) {
              e.preventDefault();
              const trigger = document.querySelector<HTMLElement>(
                `[data-address-trigger="${pane.id}"]`,
              );
              trigger?.click();
            }
            return;
          case 'h':
            e.preventDefault();
            store.toggleShowHiddenFiles();
            return;
          case 'a':
            if (!typing && pane) {
              e.preventDefault();
              window.dispatchEvent(
                new CustomEvent('xexplorer:select-all', { detail: { paneId: pane.id } }),
              );
            }
            return;
          case 'c':
            if (!typing && tab && tab.selectedPaths.length > 0) {
              e.preventDefault();
              store.setClipboard({ mode: 'copy', paths: tab.selectedPaths });
              store.pushToast('info', `Đã copy ${tab.selectedPaths.length} mục`);
            }
            return;
          case 'x':
            if (!typing && tab && tab.selectedPaths.length > 0) {
              e.preventDefault();
              store.setClipboard({ mode: 'cut', paths: tab.selectedPaths });
              store.pushToast('info', `Đã cut ${tab.selectedPaths.length} mục`);
            }
            return;
          case 'v':
            if (!typing && tab && store.clipboard && isTauri()) {
              e.preventDefault();
              try {
                if (store.clipboard.mode === 'copy') {
                  await tauriApi.copyItems(store.clipboard.paths, tab.path, false);
                } else {
                  await tauriApi.moveItems(store.clipboard.paths, tab.path, false);
                  store.setClipboard(null);
                }
                store.triggerRefresh(tab.path);
              } catch (err) {
                store.pushToast('error', String(err));
              }
            }
            return;
          case '=':
          case '+':
            e.preventDefault();
            store.adjustFontScale(0.05);
            return;
          case '-':
            e.preventDefault();
            store.adjustFontScale(-0.05);
            return;
          case '0':
            e.preventDefault();
            store.resetFontScale();
            return;
          case 'd':
            if (e.shiftKey && !store.folderDiffOpen) {
              e.preventDefault();
              store.openFolderDiff();
            }
            return;
        }
      }

      if (e.altKey && pane && tab) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          store.goBack(pane.id, tab.id);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          store.goForward(pane.id, tab.id);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          store.goUp(pane.id, tab.id);
          return;
        }
      }

      if (typing) return;

      if (e.key === 'F5' && tab) {
        e.preventDefault();
        store.triggerRefresh(tab.path);
      } else if (e.key === 'F2' && pane && tab && tab.selectedPaths.length === 1) {
        e.preventDefault();
        store.setRenamingTarget({ paneId: pane.id, path: tab.selectedPaths[0] });
      } else if (e.key === 'F2' && pane && tab && tab.selectedPaths.length > 1) {
        e.preventDefault();
        store.openBatchRename(tab.selectedPaths);
      } else if (e.key === ' ' && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        store.setPreviewVisible(!store.previewVisible);
      } else if (e.key === 'Delete' && tab && tab.selectedPaths.length > 0 && isTauri()) {
        e.preventDefault();
        try {
          if (e.shiftKey) {
            const ok = await store.confirmAction({
              title: 'Xóa vĩnh viễn',
              message: `Xóa vĩnh viễn ${tab.selectedPaths.length} mục đã chọn?\nThao tác này không thể hoàn tác qua Recycle Bin.`,
              confirmLabel: 'Xóa vĩnh viễn',
              variant: 'danger',
            });
            if (!ok) return;
            await tauriApi.deletePermanent(tab.selectedPaths);
          } else {
            await tauriApi.deleteToTrash(tab.selectedPaths);
          }
          store.setSelectedPaths(pane!.id, tab.id, []);
          store.triggerRefresh(tab.path);
        } catch (err) {
          store.pushToast('error', String(err));
        }
      } else if (
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        tab &&
        tab.selectedPaths.length > 0 &&
        !store.folderDiffOpen &&
        !store.diskAnalyzerOpen &&
        !store.updaterOpen &&
        !store.aiSettingsOpen &&
        !store.aiDiffOpen
      ) {
        if (e.key >= '1' && e.key <= '9') {
          const idx = Number(e.key) - 1;
          const tag = store.tags[idx];
          if (tag) {
            e.preventDefault();
            const added = store.togglePathsTag(tab.selectedPaths, tag.id);
            store.pushToast(
              'info',
              added
                ? `Đã gắn tag "${tag.name}" cho ${tab.selectedPaths.length} mục`
                : `Đã gỡ tag "${tag.name}" khỏi ${tab.selectedPaths.length} mục`,
            );
          }
        } else if (e.key === '0') {
          e.preventDefault();
          store.clearPathsTags(tab.selectedPaths);
          store.pushToast('info', `Đã gỡ toàn bộ tag khỏi ${tab.selectedPaths.length} mục`);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || e.deltaY === 0) return;
      e.preventDefault();
      const store = useExplorerStore.getState();
      store.adjustFontScale(e.deltaY < 0 ? 0.05 : -0.05);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);
}
