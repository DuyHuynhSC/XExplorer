import type { LayoutNode } from '../types/explorer';
import { getBaseName } from './format';
import { getAllPanes } from './layoutTree';

export interface FolderCompareMenuPlan {
  compareAction: {
    label: string;
    left: string;
    right: string;
    clearPendingLeft: boolean;
  } | null;
  selectLeftAction: {
    label: string;
    path: string;
  } | null;
}

export interface ResolveFolderCompareMenuParams {
  layoutTree: LayoutNode;
  currentPaneId: string;
  currentTabId: string;
  targetPaths: string[];
  targetAreDirs: boolean;
  tabSelectedDir: Record<string, string | null>;
  pendingLeftDir: string | null;
}

function normalizeWinPath(p: string): string {
  const trimmed = p.trim().replace(/\//g, '\\');
  if (/^[a-zA-Z]:\\?$/.test(trimmed)) {
    return `${trimmed.slice(0, 2).toLowerCase()}\\`;
  }
  return trimmed.replace(/\\+$/, '').toLowerCase();
}

export function resolveFolderCompareMenu(
  params: ResolveFolderCompareMenuParams,
): FolderCompareMenuPlan {
  const {
    layoutTree,
    currentPaneId,
    currentTabId,
    targetPaths,
    targetAreDirs,
    tabSelectedDir,
    pendingLeftDir,
  } = params;

  if (!targetAreDirs || targetPaths.length === 0 || targetPaths.length > 2) {
    return { compareAction: null, selectLeftAction: null };
  }

  if (targetPaths.length === 2) {
    if (normalizeWinPath(targetPaths[0]) === normalizeWinPath(targetPaths[1])) {
      return { compareAction: null, selectLeftAction: null };
    }
    return {
      compareAction: {
        label: 'So sánh thư mục',
        left: targetPaths[0],
        right: targetPaths[1],
        clearPendingLeft: false,
      },
      selectLeftAction: null,
    };
  }

  const currentDir = targetPaths[0];
  const currentNorm = normalizeWinPath(currentDir);
  const selectLeftAction = {
    label: 'Chọn làm Thư mục Trái để so sánh...',
    path: currentDir,
  };

  // Priority 1: Explicit 2-step pendingLeftDir
  if (pendingLeftDir && normalizeWinPath(pendingLeftDir) !== currentNorm) {
    return {
      compareAction: {
        label: `So sánh với "${getBaseName(pendingLeftDir)}"`,
        left: pendingLeftDir,
        right: currentDir,
        clearPendingLeft: true,
      },
      selectLeftAction,
    };
  }

  const panes = getAllPanes(layoutTree);
  const currentPaneIdx = panes.findIndex((p) => p.id === currentPaneId);

  // Priority 2: Other panes' active tabs
  for (let i = 0; i < panes.length; i++) {
    if (i === currentPaneIdx) continue;
    const otherPane = panes[i];
    const otherDir = tabSelectedDir[otherPane.activeTabId];
    if (otherDir && normalizeWinPath(otherDir) !== currentNorm) {
      const otherIsLeft = currentPaneIdx === -1 ? true : i < currentPaneIdx;
      return {
        compareAction: {
          label: `So sánh với "${getBaseName(otherDir)}"`,
          left: otherIsLeft ? otherDir : currentDir,
          right: otherIsLeft ? currentDir : otherDir,
          clearPendingLeft: false,
        },
        selectLeftAction,
      };
    }
  }

  // Priority 3: Other open tabs (prefer sibling tabs in currentPaneId first)
  if (currentPaneIdx !== -1) {
    const currentPane = panes[currentPaneIdx];
    for (const t of currentPane.tabs) {
      if (t.id === currentTabId) continue;
      const otherDir = tabSelectedDir[t.id];
      if (otherDir && normalizeWinPath(otherDir) !== currentNorm) {
        return {
          compareAction: {
            label: `So sánh với "${getBaseName(otherDir)}"`,
            left: otherDir,
            right: currentDir,
            clearPendingLeft: false,
          },
          selectLeftAction,
        };
      }
    }
  }

  for (let i = 0; i < panes.length; i++) {
    if (i === currentPaneIdx) continue;
    const otherPane = panes[i];
    for (const t of otherPane.tabs) {
      if (t.id === otherPane.activeTabId) continue;
      const otherDir = tabSelectedDir[t.id];
      if (otherDir && normalizeWinPath(otherDir) !== currentNorm) {
        const otherIsLeft = currentPaneIdx === -1 ? true : i < currentPaneIdx;
        return {
          compareAction: {
            label: `So sánh với "${getBaseName(otherDir)}"`,
            left: otherIsLeft ? otherDir : currentDir,
            right: otherIsLeft ? currentDir : otherDir,
            clearPendingLeft: false,
          },
          selectLeftAction,
        };
      }
    }
  }

  return { compareAction: null, selectLeftAction };
}
