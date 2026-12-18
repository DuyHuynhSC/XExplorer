import { describe, expect, it } from 'vitest';
import type { LayoutNode } from '../types/explorer';
import { resolveFolderCompareMenu } from './folderCompareContext';
import { createDefaultTab } from './layoutTree';

function makeDualLayout(): {
  layoutTree: LayoutNode;
  pane1Id: string;
  pane2Id: string;
  p1t1Id: string;
  p1t2Id: string;
  p2t1Id: string;
} {
  const p1t1 = { ...createDefaultTab('C:\\Left'), id: 'p1t1' };
  const p1t2 = { ...createDefaultTab('C:\\Left2'), id: 'p1t2' };
  const p2t1 = { ...createDefaultTab('C:\\Right'), id: 'p2t1' };

  return {
    pane1Id: 'pane-1',
    pane2Id: 'pane-2',
    p1t1Id: p1t1.id,
    p1t2Id: p1t2.id,
    p2t1Id: p2t1.id,
    layoutTree: {
      type: 'split',
      id: 'split-1',
      direction: 'vertical',
      ratio: 0.5,
      first: {
        type: 'pane',
        id: 'pane-1',
        tabs: [p1t1, p1t2],
        activeTabId: 'p1t1',
      },
      second: {
        type: 'pane',
        id: 'pane-2',
        tabs: [p2t1],
        activeTabId: 'p2t1',
      },
    },
  };
}

describe('resolveFolderCompareMenu', () => {
  it('returns compareAction when 2 folders are selected in the same tab', () => {
    const { layoutTree, pane1Id, p1t1Id } = makeDualLayout();
    const plan = resolveFolderCompareMenu({
      layoutTree,
      currentPaneId: pane1Id,
      currentTabId: p1t1Id,
      targetPaths: ['C:\\FolderA', 'C:\\FolderB'],
      targetAreDirs: true,
      tabSelectedDir: {},
      pendingLeftDir: null,
    });

    expect(plan.compareAction).toEqual({
      label: 'So sánh thư mục',
      left: 'C:\\FolderA',
      right: 'C:\\FolderB',
      clearPendingLeft: false,
    });
    expect(plan.selectLeftAction).toBeNull();
  });

  it('returns null actions when selection contains non-folders', () => {
    const { layoutTree, pane1Id, p1t1Id } = makeDualLayout();
    const plan = resolveFolderCompareMenu({
      layoutTree,
      currentPaneId: pane1Id,
      currentTabId: p1t1Id,
      targetPaths: ['C:\\FolderA', 'C:\\file.txt'],
      targetAreDirs: false,
      tabSelectedDir: {},
      pendingLeftDir: null,
    });

    expect(plan).toEqual({ compareAction: null, selectLeftAction: null });
  });

  it('assigns Left/Right by panel position when comparing across 2 panels', () => {
    const { layoutTree, pane1Id, pane2Id, p1t1Id, p2t1Id } = makeDualLayout();

    // Right-click in pane 2 while pane 1 active tab has C:\Alpha selected
    const planFromRight = resolveFolderCompareMenu({
      layoutTree,
      currentPaneId: pane2Id,
      currentTabId: p2t1Id,
      targetPaths: ['C:\\Beta'],
      targetAreDirs: true,
      tabSelectedDir: { [p1t1Id]: 'C:\\Alpha' },
      pendingLeftDir: null,
    });

    expect(planFromRight.compareAction).toEqual({
      label: 'So sánh với "Alpha"',
      left: 'C:\\Alpha',
      right: 'C:\\Beta',
      clearPendingLeft: false,
    });

    // Right-click in pane 1 while pane 2 active tab has C:\Beta selected -> pane 1 is still Left
    const planFromLeft = resolveFolderCompareMenu({
      layoutTree,
      currentPaneId: pane1Id,
      currentTabId: p1t1Id,
      targetPaths: ['C:\\Alpha'],
      targetAreDirs: true,
      tabSelectedDir: { [p2t1Id]: 'C:\\Beta' },
      pendingLeftDir: null,
    });

    expect(planFromLeft.compareAction).toEqual({
      label: 'So sánh với "Beta"',
      left: 'C:\\Alpha',
      right: 'C:\\Beta',
      clearPendingLeft: false,
    });
  });

  it('pairs with another tab in the same panel when no other panel has a selected folder', () => {
    const { layoutTree, pane1Id, p1t1Id, p1t2Id } = makeDualLayout();

    const plan = resolveFolderCompareMenu({
      layoutTree,
      currentPaneId: pane1Id,
      currentTabId: p1t2Id,
      targetPaths: ['C:\\TabTwoDir'],
      targetAreDirs: true,
      tabSelectedDir: { [p1t1Id]: 'C:\\TabOneDir' },
      pendingLeftDir: null,
    });

    expect(plan.compareAction).toEqual({
      label: 'So sánh với "TabOneDir"',
      left: 'C:\\TabOneDir',
      right: 'C:\\TabTwoDir',
      clearPendingLeft: false,
    });
  });

  it('prioritizes 2-step pendingLeftDir and marks clearPendingLeft', () => {
    const { layoutTree, pane2Id, p1t1Id, p2t1Id } = makeDualLayout();

    const plan = resolveFolderCompareMenu({
      layoutTree,
      currentPaneId: pane2Id,
      currentTabId: p2t1Id,
      targetPaths: ['C:\\TargetDir'],
      targetAreDirs: true,
      tabSelectedDir: { [p1t1Id]: 'C:\\OtherTabDir' },
      pendingLeftDir: 'C:\\PinnedLeft',
    });

    expect(plan.compareAction).toEqual({
      label: 'So sánh với "PinnedLeft"',
      left: 'C:\\PinnedLeft',
      right: 'C:\\TargetDir',
      clearPendingLeft: true,
    });
    expect(plan.selectLeftAction).toEqual({
      label: 'Chọn làm Thư mục Trái để so sánh...',
      path: 'C:\\TargetDir',
    });
  });

  it('prevents comparing a folder against itself (case-insensitive & trailing slash)', () => {
    const { layoutTree, pane2Id, p1t1Id, p2t1Id } = makeDualLayout();

    const plan = resolveFolderCompareMenu({
      layoutTree,
      currentPaneId: pane2Id,
      currentTabId: p2t1Id,
      targetPaths: ['c:\\SameDir\\'],
      targetAreDirs: true,
      tabSelectedDir: { [p1t1Id]: 'C:\\SameDir' },
      pendingLeftDir: 'C:\\SameDir',
    });

    expect(plan.compareAction).toBeNull();
    expect(plan.selectLeftAction).toEqual({
      label: 'Chọn làm Thư mục Trái để so sánh...',
      path: 'c:\\SameDir\\',
    });
  });
});
