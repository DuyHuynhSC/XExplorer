import type { LayoutNode, WorkspaceConfig, WorkspaceIconId } from '../types/explorer';
import { getAllPanes } from './layoutTree';

export const WORKSPACE_COLORS = [
  '#38BDF8', // Sky
  '#22C55E', // Emerald
  '#F59E0B', // Amber
  '#F43F5E', // Rose
  '#A855F7', // Purple
  '#6366F1', // Indigo
  '#14B8A6', // Teal
  '#94A3B8', // Slate
] as const;

export const WORKSPACE_ICONS: WorkspaceIconId[] = [
  'bookmark',
  'briefcase',
  'code',
  'folder',
  'globe',
  'layers',
  'terminal',
  'sparkles',
];

export const DEFAULT_WORKSPACE_COLOR = WORKSPACE_COLORS[0];
export const DEFAULT_WORKSPACE_ICON: WorkspaceIconId = 'bookmark';

export function cloneLayoutTree(tree: LayoutNode): LayoutNode {
  return JSON.parse(JSON.stringify(tree)) as LayoutNode;
}

export function normalizeWorkspace(ws: WorkspaceConfig): WorkspaceConfig {
  const icon = WORKSPACE_ICONS.includes(ws.icon as WorkspaceIconId)
    ? (ws.icon as WorkspaceIconId)
    : DEFAULT_WORKSPACE_ICON;
  const color = ws.color || DEFAULT_WORKSPACE_COLOR;
  const snapshot = ws.snapshot
    ? ws.snapshot
    : {
        layoutTree: cloneLayoutTree(ws.layoutTree),
        activePaneId: ws.activePaneId,
        savedAt: ws.updatedAt || Date.now(),
      };
  return {
    ...ws,
    color,
    icon,
    snapshot,
  };
}

export function getWorkspaceCounts(tree: LayoutNode): { panes: number; tabs: number } {
  const panes = getAllPanes(tree);
  const tabs = panes.reduce((acc, p) => acc + p.tabs.length, 0);
  return { panes: panes.length, tabs };
}
