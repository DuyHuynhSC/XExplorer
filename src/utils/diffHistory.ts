import type { FolderDiffHistoryItem } from '../types/explorer';

export function normalizeDirKey(path: string): string {
  return path.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

export function sortDiffHistory(
  list: FolderDiffHistoryItem[],
): FolderDiffHistoryItem[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.lastComparedAt - a.lastComparedAt;
  });
}

export function upsertDiffHistory(
  list: FolderDiffHistoryItem[],
  item: Omit<FolderDiffHistoryItem, 'id' | 'pinned'> & {
    id?: string;
    pinned?: boolean;
  },
  maxUnpinned = 30,
): FolderDiffHistoryItem[] {
  const leftKey = normalizeDirKey(item.leftDir);
  const rightKey = normalizeDirKey(item.rightDir);

  const existing = list.find(
    (x) =>
      normalizeDirKey(x.leftDir) === leftKey &&
      normalizeDirKey(x.rightDir) === rightKey,
  );

  const merged: FolderDiffHistoryItem = {
    id: existing?.id ?? item.id ?? `dh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: item.name ?? existing?.name,
    leftDir: item.leftDir.trim(),
    rightDir: item.rightDir.trim(),
    recursive: item.recursive,
    includeHidden: item.includeHidden,
    compareMode: item.compareMode,
    ignoreCommonDirs: item.ignoreCommonDirs,
    ignoreWhitespace: item.ignoreWhitespace,
    pinned: item.pinned ?? existing?.pinned ?? false,
    lastComparedAt: item.lastComparedAt,
    lastSummary: item.lastSummary ?? existing?.lastSummary,
  };

  const withoutExisting = list.filter((x) => x.id !== merged.id);
  const next = [merged, ...withoutExisting];
  const pinned = next.filter((x) => x.pinned);
  const unpinned = next
    .filter((x) => !x.pinned)
    .sort((a, b) => b.lastComparedAt - a.lastComparedAt)
    .slice(0, maxUnpinned);

  return sortDiffHistory([...pinned, ...unpinned]);
}

export function togglePinDiffHistory(
  list: FolderDiffHistoryItem[],
  id: string,
  customName?: string,
): FolderDiffHistoryItem[] {
  const updated = list.map((x) => {
    if (x.id !== id) return x;
    return {
      ...x,
      pinned: !x.pinned,
      name: customName !== undefined ? customName.trim() || undefined : x.name,
    };
  });
  return sortDiffHistory(updated);
}

export function removeDiffHistoryItem(
  list: FolderDiffHistoryItem[],
  id: string,
): FolderDiffHistoryItem[] {
  return list.filter((x) => x.id !== id);
}

export function clearDiffHistory(
  list: FolderDiffHistoryItem[],
  includePinned = false,
): FolderDiffHistoryItem[] {
  if (includePinned) return [];
  return list.filter((x) => x.pinned);
}
