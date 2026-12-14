import type { FolderDiffEntry, FolderDiffStatus } from '../types/explorer';

export interface DiffTreeCounts {
  total: number;
  modified: number;
  left_only: number;
  right_only: number;
  identical: number;
}

export interface DiffTreeFolderNode {
  kind: 'folder';
  name: string;
  folderPath: string; // e.g. "src/utils"
  status: FolderDiffStatus;
  counts: DiffTreeCounts;
  descendantRelPaths: string[];
  children: DiffTreeNode[];
}

export interface DiffTreeFileNode {
  kind: 'file';
  name: string;
  entry: FolderDiffEntry;
}

export type DiffTreeNode = DiffTreeFolderNode | DiffTreeFileNode;

export type FlatDiffTreeRow =
  | { kind: 'folder'; depth: number; node: DiffTreeFolderNode }
  | { kind: 'file'; depth: number; node: DiffTreeFileNode };

function statusPriority(status: FolderDiffStatus): number {
  switch (status) {
    case 'modified':
      return 0;
    case 'left_only':
      return 1;
    case 'right_only':
      return 2;
    default:
      return 3;
  }
}

function emptyCounts(): DiffTreeCounts {
  return { total: 0, modified: 0, left_only: 0, right_only: 0, identical: 0 };
}

function finalizeFolder(folder: DiffTreeFolderNode): void {
  const counts = emptyCounts();
  const descendants: string[] = [];

  for (const child of folder.children) {
    if (child.kind === 'folder') {
      finalizeFolder(child);
      counts.total += child.counts.total;
      counts.modified += child.counts.modified;
      counts.left_only += child.counts.left_only;
      counts.right_only += child.counts.right_only;
      counts.identical += child.counts.identical;
      descendants.push(...child.descendantRelPaths);
    } else {
      counts.total += 1;
      counts[child.entry.status] += 1;
      descendants.push(child.entry.rel_path);
    }
  }

  folder.counts = counts;
  folder.descendantRelPaths = descendants;

  if (counts.modified > 0 || (counts.left_only > 0 && counts.right_only > 0)) {
    folder.status = 'modified';
  } else if (counts.left_only > 0 && counts.identical === 0) {
    folder.status = 'left_only';
  } else if (counts.right_only > 0 && counts.identical === 0) {
    folder.status = 'right_only';
  } else if (counts.left_only > 0 || counts.right_only > 0) {
    folder.status = 'modified';
  } else {
    folder.status = 'identical';
  }

  folder.children.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    const sa = a.kind === 'folder' ? a.status : a.entry.status;
    const sb = b.kind === 'folder' ? b.status : b.entry.status;
    const pr = statusPriority(sa) - statusPriority(sb);
    if (pr !== 0) return pr;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

export function buildDiffTree(entries: FolderDiffEntry[]): DiffTreeNode[] {
  const root: DiffTreeFolderNode = {
    kind: 'folder',
    name: '',
    folderPath: '',
    status: 'identical',
    counts: emptyCounts(),
    descendantRelPaths: [],
    children: [],
  };

  const folderMap = new Map<string, DiffTreeFolderNode>();
  folderMap.set('', root);

  for (const entry of entries) {
    const parts = entry.rel_path.split('/').filter(Boolean);
    if (parts.length === 0) continue;

    let parent = root;
    let currentPath = '';
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      let folder = folderMap.get(currentPath);
      if (!folder) {
        folder = {
          kind: 'folder',
          name: seg,
          folderPath: currentPath,
          status: 'identical',
          counts: emptyCounts(),
          descendantRelPaths: [],
          children: [],
        };
        folderMap.set(currentPath, folder);
        parent.children.push(folder);
      }
      parent = folder;
    }

    parent.children.push({
      kind: 'file',
      name: parts[parts.length - 1],
      entry,
    });
  }

  finalizeFolder(root);
  return root.children;
}

export function flattenDiffTree(
  nodes: DiffTreeNode[],
  expandedFolders: Set<string>,
  depth = 0,
): FlatDiffTreeRow[] {
  const rows: FlatDiffTreeRow[] = [];
  for (const node of nodes) {
    if (node.kind === 'folder') {
      rows.push({ kind: 'folder', depth, node });
      if (expandedFolders.has(node.folderPath)) {
        rows.push(...flattenDiffTree(node.children, expandedFolders, depth + 1));
      }
    } else {
      rows.push({ kind: 'file', depth, node });
    }
  }
  return rows;
}

export function collectAllFolderPaths(nodes: DiffTreeNode[]): string[] {
  const paths: string[] = [];
  for (const node of nodes) {
    if (node.kind === 'folder') {
      paths.push(node.folderPath);
      paths.push(...collectAllFolderPaths(node.children));
    }
  }
  return paths;
}

export function collectChangedFolderPaths(nodes: DiffTreeNode[]): string[] {
  const paths: string[] = [];
  for (const node of nodes) {
    if (node.kind === 'folder') {
      if (node.status !== 'identical') {
        paths.push(node.folderPath);
      }
      paths.push(...collectChangedFolderPaths(node.children));
    }
  }
  return paths;
}
