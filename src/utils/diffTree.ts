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
  hasLeft: boolean;
  hasRight: boolean;
  leftSize: number;
  rightSize: number;
  leftModifiedMs: number | null;
  rightModifiedMs: number | null;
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

function emptyCounts(): DiffTreeCounts {
  return { total: 0, modified: 0, left_only: 0, right_only: 0, identical: 0 };
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

function finalizeFolder(folder: DiffTreeFolderNode): void {
  const counts = emptyCounts();
  const descendants: string[] = [];
  let hasLeft = false;
  let hasRight = false;
  let leftSize = 0;
  let rightSize = 0;
  let leftMod: number | null = null;
  let rightMod: number | null = null;

  for (const child of folder.children) {
    if (child.kind === 'folder') {
      finalizeFolder(child);
      counts.total += child.counts.total;
      counts.modified += child.counts.modified;
      counts.left_only += child.counts.left_only;
      counts.right_only += child.counts.right_only;
      counts.identical += child.counts.identical;
      descendants.push(...child.descendantRelPaths);

      if (child.hasLeft) hasLeft = true;
      if (child.hasRight) hasRight = true;
      leftSize += child.leftSize;
      rightSize += child.rightSize;
      leftMod = maxNullable(leftMod, child.leftModifiedMs);
      rightMod = maxNullable(rightMod, child.rightModifiedMs);
    } else {
      const e = child.entry;
      counts.total += 1;
      counts[e.status] += 1;
      descendants.push(e.rel_path);

      if (e.left_path) {
        hasLeft = true;
        leftSize += e.left_size ?? 0;
        leftMod = maxNullable(leftMod, e.left_modified_ms);
      }
      if (e.right_path) {
        hasRight = true;
        rightSize += e.right_size ?? 0;
        rightMod = maxNullable(rightMod, e.right_modified_ms);
      }
    }
  }

  folder.counts = counts;
  folder.hasLeft = hasLeft;
  folder.hasRight = hasRight;
  folder.leftSize = leftSize;
  folder.rightSize = rightSize;
  folder.leftModifiedMs = leftMod;
  folder.rightModifiedMs = rightMod;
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

  // Sắp xếp chuẩn Beyond Compare: Thư mục trước, File sau, cùng loại theo A-Z
  folder.children.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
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
    hasLeft: false,
    hasRight: false,
    leftSize: 0,
    rightSize: 0,
    leftModifiedMs: null,
    rightModifiedMs: null,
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
          hasLeft: false,
          hasRight: false,
          leftSize: 0,
          rightSize: 0,
          leftModifiedMs: null,
          rightModifiedMs: null,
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
