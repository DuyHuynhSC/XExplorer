import type { FolderDiffEntry } from '../types/explorer';

export const CUSTOM_PAIR_PREFIX = 'pair:';

export function isCustomPairTabKey(tabKey: string): boolean {
  return tabKey.startsWith(CUSTOM_PAIR_PREFIX);
}

export function buildCustomPairKey(leftRelPath: string, rightRelPath: string): string {
  return `${CUSTOM_PAIR_PREFIX}${leftRelPath}||${rightRelPath}`;
}

export function resolvePairFromChecked(
  checkedEntries: FolderDiffEntry[],
): { left: FolderDiffEntry; right: FolderDiffEntry } | null {
  if (checkedEntries.length !== 2) return null;
  const [a, b] = checkedEntries;

  if (a.left_path && !a.right_path && b.right_path && !b.left_path) {
    return { left: a, right: b };
  }
  if (b.left_path && !b.right_path && a.right_path && !a.left_path) {
    return { left: b, right: a };
  }
  if (a.left_path && !a.right_path && b.right_path) {
    return { left: a, right: b };
  }
  if (b.left_path && !b.right_path && a.right_path) {
    return { left: b, right: a };
  }
  if (a.right_path && !a.left_path && b.left_path) {
    return { left: b, right: a };
  }
  if (b.right_path && !b.left_path && a.left_path) {
    return { left: a, right: b };
  }
  if (a.left_path && b.right_path) {
    return { left: a, right: b };
  }
  if (b.left_path && a.right_path) {
    return { left: b, right: a };
  }

  return null;
}

export function createPairedDiffEntry(
  leftEntry: FolderDiffEntry,
  rightEntry: FolderDiffEntry,
): FolderDiffEntry {
  return {
    rel_path: buildCustomPairKey(leftEntry.rel_path, rightEntry.rel_path),
    name: `${leftEntry.name} ↔ ${rightEntry.name}`,
    extension: leftEntry.extension || rightEntry.extension,
    status: 'modified',
    left_path: leftEntry.left_path,
    right_path: rightEntry.right_path,
    left_size: leftEntry.left_size,
    right_size: rightEntry.right_size,
    left_modified_ms: leftEntry.left_modified_ms,
    right_modified_ms: rightEntry.right_modified_ms,
  };
}
