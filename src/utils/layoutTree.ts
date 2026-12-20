import type {
  FilterCriteria,
  LayoutNode,
  LayoutPreset,
  PaneNode,
  SplitDirection,
  TabState,
} from '../types/explorer';
import { getBaseName } from './format';

export const DEFAULT_FILTER: FilterCriteria = {
  query: '',
  mode: 'substring',
  deepSearch: false,
  filesOnly: false,
  category: 'all',
  minSize: null,
  maxSize: null,
  datePreset: 'all',
  dateFrom: null,
  dateTo: null,
  tagIds: [],
  includeHidden: false,
  includeSystem: false,
};

let uidCounter = 1;
export function genId(prefix = 'id'): string {
  uidCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uidCounter.toString(36)}`;
}

export function createDefaultTab(path = 'C:\\'): TabState {
  return {
    id: genId('tab'),
    path,
    title: getBaseName(path),
    history: [path],
    historyIndex: 0,
    pinned: false,
    locked: false,
    viewMode: 'details',
    sortBy: 'name',
    sortOrder: 'asc',
    filter: { ...DEFAULT_FILTER },
    selectedPaths: [],
  };
}

export function createPaneNode(initialPath = 'C:\\'): PaneNode {
  const tab = createDefaultTab(initialPath);
  return {
    type: 'pane',
    id: genId('pane'),
    tabs: [tab],
    activeTabId: tab.id,
  };
}

export function getAllPanes(node: LayoutNode): PaneNode[] {
  if (node.type === 'pane') return [node];
  return [...getAllPanes(node.first), ...getAllPanes(node.second)];
}

export function findPane(node: LayoutNode, paneId: string): PaneNode | null {
  if (node.type === 'pane') return node.id === paneId ? node : null;
  return findPane(node.first, paneId) || findPane(node.second, paneId);
}

export function updatePane(
  node: LayoutNode,
  paneId: string,
  updater: (pane: PaneNode) => PaneNode,
): LayoutNode {
  if (node.type === 'pane') {
    return node.id === paneId ? updater(node) : node;
  }
  return {
    ...node,
    first: updatePane(node.first, paneId, updater),
    second: updatePane(node.second, paneId, updater),
  };
}

export function splitPane(
  node: LayoutNode,
  paneId: string,
  direction: SplitDirection,
  initialPath?: string,
): { tree: LayoutNode; newPaneId: string } {
  const newPane = createPaneNode(initialPath || 'C:\\');
  const walk = (curr: LayoutNode): LayoutNode => {
    if (curr.type === 'pane') {
      if (curr.id !== paneId) return curr;
      const activeTab = curr.tabs.find((t) => t.id === curr.activeTabId);
      const fallbackPath = initialPath || activeTab?.path || 'C:\\';
      newPane.tabs[0] = createDefaultTab(fallbackPath);
      newPane.activeTabId = newPane.tabs[0].id;
      return {
        type: 'split',
        id: genId('split'),
        direction,
        ratio: 0.5,
        first: curr,
        second: newPane,
      };
    }
    return {
      ...curr,
      first: walk(curr.first),
      second: walk(curr.second),
    };
  };
  return { tree: walk(node), newPaneId: newPane.id };
}

export function closePane(node: LayoutNode, paneId: string): LayoutNode | null {
  if (node.type === 'pane') {
    return node.id === paneId ? null : node;
  }
  const nextFirst = closePane(node.first, paneId);
  const nextSecond = closePane(node.second, paneId);
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  return {
    ...node,
    first: nextFirst,
    second: nextSecond,
  };
}

export function updateSplitRatio(
  node: LayoutNode,
  splitId: string,
  ratio: number,
): LayoutNode {
  const clamped = Math.min(0.85, Math.max(0.15, ratio));
  if (node.type === 'pane') return node;
  if (node.id === splitId) {
    return { ...node, ratio: clamped };
  }
  return {
    ...node,
    first: updateSplitRatio(node.first, splitId, clamped),
    second: updateSplitRatio(node.second, splitId, clamped),
  };
}

export function createPresetLayout(
  preset: LayoutPreset,
  defaultPath = 'C:\\',
): { tree: LayoutNode; activePaneId: string } {
  const p1 = createPaneNode(defaultPath);
  if (preset === 'single') {
    return { tree: p1, activePaneId: p1.id };
  }
  const p2 = createPaneNode(defaultPath);
  if (preset === 'dual-v') {
    return {
      tree: { type: 'split', id: genId('split'), direction: 'vertical', ratio: 0.5, first: p1, second: p2 },
      activePaneId: p1.id,
    };
  }
  if (preset === 'dual-h') {
    return {
      tree: { type: 'split', id: genId('split'), direction: 'horizontal', ratio: 0.5, first: p1, second: p2 },
      activePaneId: p1.id,
    };
  }
  const p3 = createPaneNode(defaultPath);
  if (preset === 'triple') {
    return {
      tree: {
        type: 'split',
        id: genId('split'),
        direction: 'vertical',
        ratio: 0.5,
        first: p1,
        second: {
          type: 'split',
          id: genId('split'),
          direction: 'horizontal',
          ratio: 0.5,
          first: p2,
          second: p3,
        },
      },
      activePaneId: p1.id,
    };
  }
  const p4 = createPaneNode(defaultPath);
  return {
    tree: {
      type: 'split',
      id: genId('split'),
      direction: 'vertical',
      ratio: 0.5,
      first: {
        type: 'split',
        id: genId('split'),
        direction: 'horizontal',
        ratio: 0.5,
        first: p1,
        second: p2,
      },
      second: {
        type: 'split',
        id: genId('split'),
        direction: 'horizontal',
        ratio: 0.5,
        first: p3,
        second: p4,
      },
    },
    activePaneId: p1.id,
  };
}

export function moveTabBetweenPanes(
  root: LayoutNode,
  sourcePaneId: string,
  targetPaneId: string,
  tabId: string,
  targetIndex?: number,
): LayoutNode {
  const sourcePane = findPane(root, sourcePaneId);
  const targetPane = findPane(root, targetPaneId);
  if (!sourcePane || !targetPane) return root;

  const tab = sourcePane.tabs.find((t) => t.id === tabId);
  if (!tab) return root;

  if (sourcePaneId === targetPaneId) {
    return updatePane(root, sourcePaneId, (pane) => {
      const oldIdx = pane.tabs.findIndex((t) => t.id === tabId);
      if (oldIdx === -1) return pane;
      const nextTabs = [...pane.tabs];
      nextTabs.splice(oldIdx, 1);
      const insertAt =
        targetIndex !== undefined
          ? Math.max(0, Math.min(nextTabs.length, targetIndex))
          : nextTabs.length;
      nextTabs.splice(insertAt, 0, tab);
      return { ...pane, tabs: nextTabs };
    });
  }

  // Remove from source (if source becomes empty, create a fallback tab or close pane)
  let nextTree = updatePane(root, sourcePaneId, (pane) => {
    const remaining = pane.tabs.filter((t) => t.id !== tabId);
    if (remaining.length === 0) {
      const fallback = createDefaultTab(tab.path);
      return { ...pane, tabs: [fallback], activeTabId: fallback.id };
    }
    const nextActive =
      pane.activeTabId === tabId ? remaining[remaining.length - 1].id : pane.activeTabId;
    return { ...pane, tabs: remaining, activeTabId: nextActive };
  });

  nextTree = updatePane(nextTree, targetPaneId, (pane) => {
    const nextTabs = [...pane.tabs];
    const insertAt =
      targetIndex !== undefined
        ? Math.max(0, Math.min(nextTabs.length, targetIndex))
        : nextTabs.length;
    nextTabs.splice(insertAt, 0, tab);
    return { ...pane, tabs: nextTabs, activeTabId: tab.id };
  });

  return nextTree;
}

export function detectLayoutPreset(node: LayoutNode): LayoutPreset | null {
  if (node.type === 'pane') return 'single';
  if (
    node.type === 'split' &&
    node.first.type === 'pane' &&
    node.second.type === 'pane'
  ) {
    return node.direction === 'vertical' ? 'dual-v' : 'dual-h';
  }
  if (
    node.type === 'split' &&
    node.direction === 'vertical' &&
    node.first.type === 'pane' &&
    node.second.type === 'split' &&
    node.second.direction === 'horizontal' &&
    node.second.first.type === 'pane' &&
    node.second.second.type === 'pane'
  ) {
    return 'triple';
  }
  if (
    node.type === 'split' &&
    node.direction === 'vertical' &&
    node.first.type === 'split' &&
    node.first.direction === 'horizontal' &&
    node.first.first.type === 'pane' &&
    node.first.second.type === 'pane' &&
    node.second.type === 'split' &&
    node.second.direction === 'horizontal' &&
    node.second.first.type === 'pane' &&
    node.second.second.type === 'pane'
  ) {
    return 'quad';
  }
  return null;
}
