import { beforeEach, describe, expect, it } from 'vitest';
import { useExplorerStore } from '../store/useExplorerStore';
import type { WorkspaceConfig } from '../types/explorer';
import { createPresetLayout, getAllPanes } from './layoutTree';
import {
  DEFAULT_WORKSPACE_COLOR,
  DEFAULT_WORKSPACE_ICON,
  getWorkspaceCounts,
  normalizeWorkspace,
} from './workspaceMeta';

describe('workspaceMeta & Live Workspace store', () => {
  beforeEach(() => {
    const initial = createPresetLayout('single', 'C:\\');
    useExplorerStore.setState({
      layoutTree: initial.tree,
      activePaneId: initial.activePaneId,
      workspaces: [],
      activeWorkspaceId: null,
      toasts: [],
    });
  });

  it('normalizes legacy workspace configs with default color, icon, and snapshot', () => {
    const { tree, activePaneId } = createPresetLayout('dual-v', 'D:\\');
    const legacy: WorkspaceConfig = {
      id: 'ws_legacy',
      name: 'Legacy',
      layoutTree: tree,
      activePaneId,
      updatedAt: 123456,
    };

    const normalized = normalizeWorkspace(legacy);
    expect(normalized.color).toBe(DEFAULT_WORKSPACE_COLOR);
    expect(normalized.icon).toBe(DEFAULT_WORKSPACE_ICON);
    expect(normalized.snapshot).toBeDefined();
    expect(normalized.snapshot?.activePaneId).toBe(activePaneId);
    expect(getWorkspaceCounts(normalized.layoutTree)).toEqual({ panes: 2, tabs: 2 });
  });

  it('preserves live layout changes when switching between workspaces and supports snapshot restore', () => {
    const store = useExplorerStore.getState();

    // Create Workspace A with 1 pane / 1 tab
    store.saveWorkspace('Dev', { color: '#22C55E', icon: 'code' });
    const wsAId = useExplorerStore.getState().activeWorkspaceId!;
    expect(wsAId).toBeTruthy();

    // Mutate Workspace A live: open a second tab
    const paneA = useExplorerStore.getState().activePaneId;
    useExplorerStore.getState().openTab(paneA, 'D:\\Projects');
    expect(getWorkspaceCounts(useExplorerStore.getState().layoutTree).tabs).toBe(2);

    // Create Workspace B (flushes WS A live state before switching)
    useExplorerStore.getState().saveWorkspace('Media', { color: '#F43F5E', icon: 'sparkles' });
    const wsBId = useExplorerStore.getState().activeWorkspaceId!;
    expect(wsBId).not.toBe(wsAId);

    // Mutate Workspace B: apply quad layout (4 panes / 4 tabs)
    useExplorerStore.getState().applyLayoutPreset('quad');
    expect(getWorkspaceCounts(useExplorerStore.getState().layoutTree).panes).toBe(4);

    // Switch back to Workspace A -> must still have 2 tabs!
    useExplorerStore.getState().loadWorkspace(wsAId);
    expect(getWorkspaceCounts(useExplorerStore.getState().layoutTree)).toEqual({
      panes: 1,
      tabs: 2,
    });

    // Switch back to Workspace B -> must still have 4 panes!
    useExplorerStore.getState().loadWorkspace(wsBId);
    expect(getWorkspaceCounts(useExplorerStore.getState().layoutTree).panes).toBe(4);

    // Restore Workspace A to its initial baseline snapshot (1 pane / 1 tab)
    useExplorerStore.getState().loadWorkspace(wsAId);
    useExplorerStore.getState().restoreWorkspaceSnapshot(wsAId);
    expect(getWorkspaceCounts(useExplorerStore.getState().layoutTree)).toEqual({
      panes: 1,
      tabs: 1,
    });

    // Save a new snapshot after opening 2 tabs
    const paneAfterRestore = getAllPanes(useExplorerStore.getState().layoutTree)[0].id;
    useExplorerStore.getState().openTab(paneAfterRestore, 'E:\\Docs');
    useExplorerStore.getState().saveWorkspaceSnapshot(wsAId);
    const updatedWsA = useExplorerStore
      .getState()
      .workspaces.find((w) => w.id === wsAId)!;
    expect(getWorkspaceCounts(updatedWsA.snapshot!.layoutTree).tabs).toBe(2);
  });

  it('supports updateWorkspaceMeta, duplicateWorkspace, and reorderWorkspace', () => {
    const store = useExplorerStore.getState();
    store.saveWorkspace('First');
    store.saveWorkspace('Second');

    const [first, second] = useExplorerStore.getState().workspaces;
    store.updateWorkspaceMeta(first.id, { name: 'Alpha', color: '#A855F7', icon: 'terminal' });
    store.reorderWorkspace(second.id, 'up');

    const reordered = useExplorerStore.getState().workspaces;
    expect(reordered[0].name).toBe('Second');
    expect(reordered[1].name).toBe('Alpha');
    expect(reordered[1].color).toBe('#A855F7');
    expect(reordered[1].icon).toBe('terminal');

    store.duplicateWorkspace(reordered[0].id);
    const afterDup = useExplorerStore.getState().workspaces;
    expect(afterDup).toHaveLength(3);
    expect(afterDup[1].name).toBe('Second (Copy)');
  });
});
