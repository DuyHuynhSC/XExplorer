import type {
  DatePreset,
  FilterCriteria,
  FilterHistoryItem,
  TagDefinition,
} from '../types/explorer';
import { CATEGORY_LABELS, hasActiveFilter } from './filterEngine';
import { formatBytes } from './format';
import { DEFAULT_FILTER } from './layoutTree';

const DATE_SUMMARY_LABELS: Record<DatePreset, string> = {
  all: '',
  today: 'Hôm nay',
  '7d': '7 ngày qua',
  '30d': '30 ngày qua',
  '1y': '1 năm qua',
  after_today: 'Sau hôm nay (> hiện tại)',
};

export function normalizeFilterCriteria(criteria: FilterCriteria): FilterCriteria {
  return {
    ...DEFAULT_FILTER,
    ...criteria,
    query: criteria.query.trim(),
    filesOnly: Boolean(criteria.filesOnly),
    deepSearch: Boolean(criteria.deepSearch),
    dateFrom: criteria.dateFrom || null,
    dateTo: criteria.dateTo || null,
    tagIds: Array.isArray(criteria.tagIds) ? [...criteria.tagIds] : [],
  };
}

export function normalizeFilterKey(criteria: FilterCriteria): string {
  const c = normalizeFilterCriteria(criteria);
  return JSON.stringify({
    query: c.query.toLowerCase(),
    mode: c.mode,
    filesOnly: Boolean(c.filesOnly),
    deepSearch: c.deepSearch,
    category: c.category,
    minSize: c.minSize,
    maxSize: c.maxSize,
    datePreset: c.datePreset,
    dateFrom: c.dateFrom ?? null,
    dateTo: c.dateTo ?? null,
    tagIds: [...(c.tagIds ?? [])].sort(),
    includeHidden: c.includeHidden,
    includeSystem: c.includeSystem,
  });
}

export function formatFilterSummary(
  criteria: FilterCriteria,
  tags: TagDefinition[] = [],
): string {
  const c = normalizeFilterCriteria(criteria);
  const parts: string[] = [];

  if (c.query) {
    parts.push(c.mode === 'substring' ? c.query : `[${c.mode}] ${c.query}`);
  }
  if (c.filesOnly) {
    parts.push('Chỉ file');
  }
  if (c.deepSearch && !c.filesOnly) {
    parts.push('Deep');
  }
  if (c.category !== 'all') {
    parts.push(`Loại: ${CATEGORY_LABELS[c.category]}`);
  }
  if (c.minSize !== null || c.maxSize !== null) {
    const minStr = c.minSize !== null ? `>= ${formatBytes(c.minSize)}` : '';
    const maxStr = c.maxSize !== null ? `<= ${formatBytes(c.maxSize)}` : '';
    parts.push(`Size: ${[minStr, maxStr].filter(Boolean).join(' ')}`);
  }
  if (c.datePreset !== 'all') {
    parts.push(DATE_SUMMARY_LABELS[c.datePreset]);
  }
  if (c.dateFrom || c.dateTo) {
    parts.push(
      `Ngày: ${(c.dateFrom || '...').replace(/-/g, '/')} ~ ${(c.dateTo || '...').replace(/-/g, '/')}`,
    );
  }
  if (c.tagIds && c.tagIds.length > 0) {
    const tagMap = new Map(tags.map((t) => [t.id, t.name]));
    const names = c.tagIds.map((id) => tagMap.get(id) ?? id);
    parts.push(`Tag: ${names.join(', ')}`);
  }

  return parts.join(' • ') || 'Bộ lọc';
}

export function upsertFilterHistory(
  list: FilterHistoryItem[],
  criteria: FilterCriteria,
  options?: { now?: number; aiPrompt?: string; maxItems?: number; tags?: TagDefinition[] },
): FilterHistoryItem[] {
  const normalized = normalizeFilterCriteria(criteria);
  if (!hasActiveFilter(normalized)) {
    return list;
  }

  const now = options?.now ?? Date.now();
  const maxItems = options?.maxItems ?? 30;
  const key = normalizeFilterKey(normalized);
  const existing = list.find((item) => normalizeFilterKey(item.criteria) === key);

  const entry: FilterHistoryItem = {
    id: existing?.id ?? `fh_${now}_${Math.random().toString(36).slice(2, 7)}`,
    criteria: normalized,
    summary: formatFilterSummary(normalized, options?.tags),
    lastUsedAt: now,
    useCount: (existing?.useCount ?? 0) + 1,
    aiPrompt: options?.aiPrompt?.trim() || existing?.aiPrompt,
  };

  const withoutExisting = list.filter((item) => normalizeFilterKey(item.criteria) !== key);
  return [entry, ...withoutExisting].slice(0, maxItems);
}

export function removeFilterHistoryItem(
  list: FilterHistoryItem[],
  id: string,
): FilterHistoryItem[] {
  return list.filter((item) => item.id !== id);
}

export function clearFilterHistory(): FilterHistoryItem[] {
  return [];
}
