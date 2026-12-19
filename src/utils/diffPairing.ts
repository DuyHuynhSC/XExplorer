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
  const ab = Boolean(a.left_path && b.right_path);
  const ba = Boolean(b.left_path && a.right_path);
  if (!ab && !ba) return null;
  if (ab && !ba) return { left: a, right: b };
  if (ba && !ab) return { left: b, right: a };
  const aLeftOnly = Boolean(a.left_path && !a.right_path);
  const bLeftOnly = Boolean(b.left_path && !b.right_path);
  if (bLeftOnly && !aLeftOnly) return { left: b, right: a };
  const aRightOnly = Boolean(a.right_path && !a.left_path);
  const bRightOnly = Boolean(b.right_path && !b.left_path);
  if (aRightOnly && !bRightOnly) return { left: b, right: a };
  return { left: a, right: b };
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
