import type { FileTagMap, TagDefinition } from '../types/explorer';

export const DEFAULT_TAGS: TagDefinition[] = [
  { id: 'tag-important', name: 'Quan trọng', color: '#EF4444' },
  { id: 'tag-work', name: 'Công việc', color: '#F97316' },
  { id: 'tag-personal', name: 'Cá nhân', color: '#22C55E' },
  { id: 'tag-todo', name: 'Cần làm', color: '#3B82F6' },
  { id: 'tag-later', name: 'Xem sau', color: '#A855F7' },
];

export const TAG_COLOR_PALETTE: string[] = [
  '#EF4444',
  '#F97316',
  '#F59E0B',
  '#22C55E',
  '#14B8A6',
  '#3B82F6',
  '#6366F1',
  '#A855F7',
  '#EC4899',
  '#64748B',
];

export function normalizeTagPath(path: string): string {
  const trimmed = path.trim().replace(/\//g, '\\');
  if (/^[a-zA-Z]:\\?$/.test(trimmed)) {
    return `${trimmed[0].toLowerCase()}:\\`;
  }
  return trimmed.replace(/\\+$/, '').toLowerCase();
}

export function getTagsForPath(fileTags: FileTagMap | undefined, path: string): string[] {
  if (!fileTags) return [];
  return fileTags[normalizeTagPath(path)] ?? [];
}

export function resolveTagDefinitions(
  tagIds: string[],
  tags: TagDefinition[],
): TagDefinition[] {
  if (tagIds.length === 0 || tags.length === 0) return [];
  const map = new Map(tags.map((t) => [t.id, t]));
  return tagIds.map((id) => map.get(id)).filter((t): t is TagDefinition => Boolean(t));
}

export function toggleTagOnPaths(
  fileTags: FileTagMap,
  paths: string[],
  tagId: string,
): { next: FileTagMap; added: boolean } {
  const keys = Array.from(new Set(paths.map(normalizeTagPath).filter(Boolean)));
  if (keys.length === 0) return { next: fileTags, added: false };

  const allHaveTag = keys.every((k) => (fileTags[k] ?? []).includes(tagId));
  const next: FileTagMap = { ...fileTags };

  if (allHaveTag) {
    for (const k of keys) {
      const filtered = (next[k] ?? []).filter((id) => id !== tagId);
      if (filtered.length === 0) {
        delete next[k];
      } else {
        next[k] = filtered;
      }
    }
    return { next, added: false };
  }

  for (const k of keys) {
    const existing = next[k] ?? [];
    if (!existing.includes(tagId)) {
      next[k] = [...existing, tagId];
    }
  }
  return { next, added: true };
}

export function clearTagsOnPaths(fileTags: FileTagMap, paths: string[]): FileTagMap {
  const keys = paths.map(normalizeTagPath).filter(Boolean);
  if (keys.length === 0) return fileTags;
  const next: FileTagMap = { ...fileTags };
  let changed = false;
  for (const k of keys) {
    if (k in next) {
      delete next[k];
      changed = true;
    }
  }
  return changed ? next : fileTags;
}

export function removeTagDefinitionFromMap(fileTags: FileTagMap, tagId: string): FileTagMap {
  const next: FileTagMap = {};
  for (const [k, ids] of Object.entries(fileTags)) {
    const filtered = ids.filter((id) => id !== tagId);
    if (filtered.length > 0) {
      next[k] = filtered;
    }
  }
  return next;
}

export function remapTaggedPath(
  fileTags: FileTagMap,
  oldPath: string,
  newPath: string,
): FileTagMap {
  const oldKey = normalizeTagPath(oldPath);
  const newKey = normalizeTagPath(newPath);
  if (!oldKey || !newKey || oldKey === newKey) return fileTags;

  const prefix = oldKey.endsWith('\\') ? oldKey : `${oldKey}\\`;
  const next: FileTagMap = {};
  let changed = false;

  for (const [k, ids] of Object.entries(fileTags)) {
    if (k === oldKey) {
      next[newKey] = ids;
      changed = true;
    } else if (k.startsWith(prefix)) {
      const suffix = k.slice(prefix.length);
      next[newKey.endsWith('\\') ? `${newKey}${suffix}` : `${newKey}\\${suffix}`] = ids;
      changed = true;
    } else {
      next[k] = ids;
    }
  }

  return changed ? next : fileTags;
}

export function matchesTagFilter(
  entryPath: string,
  filterTagIds: string[] | undefined,
  fileTags: FileTagMap | undefined,
  tagQueries: string[] = [],
  tags: TagDefinition[] = [],
): boolean {
  const hasIds = Boolean(filterTagIds && filterTagIds.length > 0);
  const hasQueries = tagQueries.length > 0;
  if (!hasIds && !hasQueries) return true;

  const itemTags = getTagsForPath(fileTags, entryPath);
  if (itemTags.length === 0) return false;

  if (hasIds && !filterTagIds!.some((id) => itemTags.includes(id))) {
    return false;
  }

  if (hasQueries) {
    for (const q of tagQueries) {
      const lowerQ = q.trim().toLowerCase();
      if (!lowerQ) continue;
      const matchedIds = tags
        .filter(
          (t) =>
            t.name.toLowerCase().includes(lowerQ) || t.id.toLowerCase() === lowerQ,
        )
        .map((t) => t.id);
      if (matchedIds.length === 0 || !matchedIds.some((id) => itemTags.includes(id))) {
        return false;
      }
    }
  }

  return true;
}
