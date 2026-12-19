import type {
  DatePreset,
  DeepSearchCriteria,
  FileCategory,
  FileEntry,
  FileTagMap,
  FilterCriteria,
  SortField,
  SortOrder,
  TagDefinition,
} from '../types/explorer';
import { matchesTagFilter } from './fileTags';
import { getFileCategory } from './format';

export interface ParsedSmartQuery {
  textQuery: string;
  extensions: string[];
  excludeExtensions: string[];
  excludeTerms: string[];
  tagQueries: string[];
  minSize: number | null;
  maxSize: number | null;
  modifiedAfterMs: number | null;
  modifiedBeforeMs: number | null;
  isFolderOnly: boolean | null;
  isHiddenOnly: boolean;
  isReadonlyOnly: boolean;
}

export function parseSizeLiteral(raw: string): number | null {
  const m = raw.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(b|kb|k|mb|m|gb|g|tb|t)?$/);
  if (!m) return null;
  const num = parseFloat(m[1]);
  const unit = m[2] || 'b';
  const mult: Record<string, number> = {
    b: 1,
    k: 1024,
    kb: 1024,
    m: 1024 ** 2,
    mb: 1024 ** 2,
    g: 1024 ** 3,
    gb: 1024 ** 3,
    t: 1024 ** 4,
    tb: 1024 ** 4,
  };
  return Math.round(num * (mult[unit] || 1));
}

export function parseDateStartMs(raw: string): number | null {
  const m = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

export function parseDateEndMs(raw: string): number | null {
  const m = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

export function datePresetToMs(preset: DatePreset, now = Date.now()): number | null {
  const day = 86_400_000;
  switch (preset) {
    case 'today': {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    case '7d':
      return now - 7 * day;
    case '30d':
      return now - 30 * day;
    case '1y':
      return now - 365 * day;
    case 'after_today': {
      const d = new Date(now);
      d.setHours(23, 59, 59, 999);
      return d.getTime() + 1;
    }
    default:
      return null;
  }
}

export function parseSmartQuery(raw: string, now = Date.now()): ParsedSmartQuery {
  const result: ParsedSmartQuery = {
    textQuery: '',
    extensions: [],
    excludeExtensions: [],
    excludeTerms: [],
    tagQueries: [],
    minSize: null,
    maxSize: null,
    modifiedAfterMs: null,
    modifiedBeforeMs: null,
    isFolderOnly: null,
    isHiddenOnly: false,
    isReadonlyOnly: false,
  };

  const normalized = raw.trim().replace(/\s*;\s*/g, ';');
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const textTokens: string[] = [];

  for (const tok of tokens) {
    const lower = tok.toLowerCase();

    if (lower.startsWith('ext:')) {
      const exts = lower
        .slice(4)
        .split(',')
        .map((s) => s.replace(/^\./, '').trim())
        .filter(Boolean);
      result.extensions.push(...exts);
      continue;
    }

    if (lower.startsWith('-ext:')) {
      const exts = lower
        .slice(5)
        .split(',')
        .map((s) => s.replace(/^\./, '').trim())
        .filter(Boolean);
      result.excludeExtensions.push(...exts);
      continue;
    }

    if (lower.startsWith('size:')) {
      const expr = lower.slice(5);
      if (expr.includes('..')) {
        const [lo, hi] = expr.split('..');
        if (lo) result.minSize = parseSizeLiteral(lo);
        if (hi) result.maxSize = parseSizeLiteral(hi);
      } else if (expr.startsWith('>=')) {
        result.minSize = parseSizeLiteral(expr.slice(2));
      } else if (expr.includes('..') || expr.includes('~')) {
        const sep = expr.includes('..') ? '..' : '~';
        const [lo, hi] = expr.split(sep);
        if (lo) {
          const ms = parseDateStartMs(lo) ?? Date.parse(lo);
          if (!Number.isNaN(ms)) result.modifiedAfterMs = ms;
        }
        if (hi) {
          const ms = parseDateEndMs(hi) ?? Date.parse(hi);
          if (!Number.isNaN(ms)) result.modifiedBeforeMs = ms;
        }
      } else if (expr.startsWith('>')) {
        const v = parseSizeLiteral(expr.slice(1));
        if (v !== null) result.minSize = v + 1;
      } else if (expr.startsWith('<=')) {
        result.maxSize = parseSizeLiteral(expr.slice(2));
      } else if (expr.startsWith('<')) {
        const v = parseSizeLiteral(expr.slice(1));
        if (v !== null) result.maxSize = Math.max(0, v - 1);
      } else {
        const v = parseSizeLiteral(expr);
        if (v !== null) {
          result.minSize = v;
          result.maxSize = v;
        }
      }
      continue;
    }

    if (lower.startsWith('mod:')) {
      const expr = lower.slice(4);
      const day = 86_400_000;
      if (expr === 'today') {
        result.modifiedAfterMs = datePresetToMs('today', now);
      } else if (expr === '>today') {
        result.modifiedAfterMs = datePresetToMs('after_today', now);
      } else if (expr === '>now') {
        result.modifiedAfterMs = now + 1;
      } else if (/^\d+d$/.test(expr)) {
        const days = parseInt(expr.slice(0, -1), 10);
        result.modifiedAfterMs = now - days * day;
      } else if (/^\d+y$/.test(expr)) {
        const yrs = parseInt(expr.slice(0, -1), 10);
        result.modifiedAfterMs = now - yrs * 365 * day;
      } else if (expr.includes('..') || expr.includes('~')) {
        const sep = expr.includes('..') ? '..' : '~';
        const [lo, hi] = expr.split(sep);
        if (lo) {
          const ms = parseDateStartMs(lo) ?? Date.parse(lo);
          if (!Number.isNaN(ms)) result.modifiedAfterMs = ms;
        }
        if (hi) {
          const ms = parseDateEndMs(hi) ?? Date.parse(hi);
          if (!Number.isNaN(ms)) result.modifiedBeforeMs = ms;
        }
      } else if (expr.startsWith('>=')) {
        const rawDate = expr.slice(2);
        const ms = parseDateStartMs(rawDate) ?? Date.parse(rawDate);
        if (!Number.isNaN(ms)) result.modifiedAfterMs = ms;
      } else if (expr.startsWith('>')) {
        const rawDate = expr.slice(1);
        const endMs = parseDateEndMs(rawDate);
        const ms = endMs !== null ? endMs + 1 : Date.parse(rawDate);
        if (!Number.isNaN(ms)) result.modifiedAfterMs = ms;
      } else if (expr.startsWith('<=')) {
        const rawDate = expr.slice(2);
        const ms = parseDateEndMs(rawDate) ?? Date.parse(rawDate);
        if (!Number.isNaN(ms)) result.modifiedBeforeMs = ms;
      } else if (expr.startsWith('<')) {
        const rawDate = expr.slice(1);
        const startMs = parseDateStartMs(rawDate);
        const ms = startMs !== null ? startMs - 1 : Date.parse(rawDate);
        if (!Number.isNaN(ms)) result.modifiedBeforeMs = ms;
      }
      continue;
    }

    if (lower.startsWith('tag:')) {
      const tagTokens = lower
        .slice(4)
        .split(/[,;]/)
        .map((s) => s.trim())
        .filter(Boolean);
      result.tagQueries.push(...tagTokens);
      continue;
    }

    if (lower === 'is:folder' || lower === 'is:dir') {
      result.isFolderOnly = true;
      continue;
    }
    if (lower === 'is:file') {
      result.isFolderOnly = false;
      continue;
    }
    if (lower === 'is:hidden') {
      result.isHiddenOnly = true;
      continue;
    }
    if (lower === 'is:readonly') {
      result.isReadonlyOnly = true;
      continue;
    }

    const groupExcludeMatch = tok.match(/^!\((.+)\)$/);
    if (groupExcludeMatch) {
      const terms = groupExcludeMatch[1]
        .split(';')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      result.excludeTerms.push(...terms);
      continue;
    }

    if (tok.startsWith('!') && tok.length > 1) {
      const terms = tok
        .slice(1)
        .split(';')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      result.excludeTerms.push(...terms);
      continue;
    }

    textTokens.push(tok);
  }

  result.textQuery = textTokens.join(' ');
  return result;
}

export function globToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

function matchPattern(name: string, query: string, mode: FilterCriteria['mode']): boolean {
  const q = query.trim();
  if (!q) return true;

  if (mode === 'glob') {
    const parts = q.split(',').map((s) => s.trim()).filter(Boolean);
    const includes = parts.filter((p) => !p.startsWith('!'));
    const excludes = parts.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
    for (const ex of excludes) {
      if (globToRegex(ex).test(name)) return false;
    }
    if (includes.length === 0) return true;
    return includes.some((inc) => globToRegex(inc).test(name));
  }

  if (mode === 'regex') {
    try {
      const re = new RegExp(q, 'i');
      return re.test(name);
    } catch {
      return false;
    }
  }

  // Substring / multi-word fuzzy match (supports A;B as OR within a token)
  const lower = name.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((word) => {
      const alts = word.split(';').filter(Boolean);
      if (alts.length === 0) return true;
      return alts.some((alt) => lower.includes(alt));
    });
}

export function applyLocalFilter(
  entries: FileEntry[],
  criteria: FilterCriteria,
  now = Date.now(),
  fileTags?: FileTagMap,
  tags?: TagDefinition[],
): FileEntry[] {
  const parsed =
    criteria.mode === 'substring'
      ? parseSmartQuery(criteria.query, now)
      : {
          textQuery: criteria.query,
          extensions: [],
          excludeExtensions: [],
          excludeTerms: [],
          tagQueries: [],
          minSize: null,
          maxSize: null,
          modifiedAfterMs: null,
          modifiedBeforeMs: null,
          isFolderOnly: null,
          isHiddenOnly: false,
          isReadonlyOnly: false,
        };

  const minSize = criteria.minSize ?? parsed.minSize;
  const maxSize = criteria.maxSize ?? parsed.maxSize;
  const dateMs = datePresetToMs(criteria.datePreset, now);
  const fromMs = criteria.dateFrom ? parseDateStartMs(criteria.dateFrom) : null;
  const toMs = criteria.dateTo ? parseDateEndMs(criteria.dateTo) : null;
  const afterCandidates = [dateMs, fromMs, parsed.modifiedAfterMs].filter(
    (v): v is number => v !== null,
  );
  const beforeCandidates = [toMs, parsed.modifiedBeforeMs].filter(
    (v): v is number => v !== null,
  );
  const modAfter = afterCandidates.length > 0 ? Math.max(...afterCandidates) : null;
  const modBefore = beforeCandidates.length > 0 ? Math.min(...beforeCandidates) : null;

  return entries.filter((entry) => {
    if (!criteria.includeHidden && entry.is_hidden && !parsed.isHiddenOnly) return false;
    if (!criteria.includeSystem && entry.is_system) return false;
    if (parsed.isHiddenOnly && !entry.is_hidden) return false;
    if (parsed.isReadonlyOnly && !entry.is_readonly) return false;

    if (criteria.filesOnly && entry.is_dir) return false;

    if (parsed.isFolderOnly === true && !entry.is_dir) return false;
    if (parsed.isFolderOnly === false && entry.is_dir) return false;

    if (criteria.category !== 'all') {
      if (criteria.category === 'folder' && !entry.is_dir) return false;
      if (criteria.category === 'file' && entry.is_dir) return false;
      if (
        criteria.category !== 'folder' &&
        criteria.category !== 'file' &&
        getFileCategory(entry.extension, entry.is_dir) !== criteria.category
      ) {
        return false;
      }
    }

    if (parsed.extensions.length > 0) {
      if (entry.is_dir || !parsed.extensions.includes(entry.extension.toLowerCase())) {
        return false;
      }
    }
    if (parsed.excludeExtensions.length > 0 && !entry.is_dir) {
      if (parsed.excludeExtensions.includes(entry.extension.toLowerCase())) {
        return false;
      }
    }

    const lowerName = entry.name.toLowerCase();
    for (const ex of parsed.excludeTerms) {
      if (lowerName.includes(ex)) return false;
    }

    if (minSize !== null && (entry.is_dir || entry.size < minSize)) return false;
    if (maxSize !== null && (entry.is_dir || entry.size > maxSize)) return false;
    if (modAfter !== null && entry.modified_ms < modAfter) return false;
    if (modBefore !== null && entry.modified_ms > modBefore) return false;
    if (!matchesTagFilter(entry.path, criteria.tagIds, fileTags, parsed.tagQueries, tags)) {
      return false;
    }

    return matchPattern(entry.name, parsed.textQuery, criteria.mode);
  });
}

export function sortEntries(
  entries: FileEntry[],
  sortBy: SortField,
  sortOrder: SortOrder,
): FileEntry[] {
  const dir = sortOrder === 'asc' ? 1 : -1;
  return [...entries].sort((a, b) => {
    // Folders always first
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;

    switch (sortBy) {
      case 'size':
        return (a.size - b.size) * dir || a.name.localeCompare(b.name) * dir;
      case 'modified':
        return (a.modified_ms - b.modified_ms) * dir || a.name.localeCompare(b.name) * dir;
      case 'extension':
        return (
          a.extension.localeCompare(b.extension) * dir ||
          a.name.localeCompare(b.name) * dir
        );
      case 'type': {
        const ca = getFileCategory(a.extension, a.is_dir);
        const cb = getFileCategory(b.extension, b.is_dir);
        return ca.localeCompare(cb) * dir || a.name.localeCompare(b.name) * dir;
      }
      case 'name':
      default:
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * dir;
    }
  });
}

export function toDeepSearchCriteria(criteria: FilterCriteria): DeepSearchCriteria {
  const parsed =
    criteria.mode === 'substring'
      ? parseSmartQuery(criteria.query)
      : {
          textQuery: criteria.query,
          extensions: [],
          excludeExtensions: [],
          excludeTerms: [],
          minSize: null,
          maxSize: null,
          modifiedAfterMs: null,
          modifiedBeforeMs: null,
          isFolderOnly: null,
          isHiddenOnly: false,
          isReadonlyOnly: false,
        };

  let kindFilter: string | null = criteria.category === 'all' ? null : criteria.category;
  if (criteria.filesOnly) {
    if (!kindFilter || kindFilter === 'folder') {
      kindFilter = 'file';
    }
  } else {
    if (!kindFilter && parsed.isFolderOnly === true) kindFilter = 'folder';
    if (!kindFilter && parsed.isFolderOnly === false) kindFilter = 'file';
  }

  const dateMs = datePresetToMs(criteria.datePreset);
  const fromMs = criteria.dateFrom ? parseDateStartMs(criteria.dateFrom) : null;
  const toMs = criteria.dateTo ? parseDateEndMs(criteria.dateTo) : null;
  const afterCandidates = [dateMs, fromMs, parsed.modifiedAfterMs].filter(
    (v): v is number => v !== null,
  );
  const beforeCandidates = [toMs, parsed.modifiedBeforeMs].filter(
    (v): v is number => v !== null,
  );
  const modAfter = afterCandidates.length > 0 ? Math.max(...afterCandidates) : null;
  const modBefore = beforeCandidates.length > 0 ? Math.min(...beforeCandidates) : null;

  return {
    query: parsed.textQuery,
    mode: criteria.mode,
    extensions: parsed.extensions,
    exclude_extensions: parsed.excludeExtensions,
    exclude_terms: parsed.excludeTerms,
    min_size: criteria.minSize ?? parsed.minSize,
    max_size: criteria.maxSize ?? parsed.maxSize,
    modified_after_ms: modAfter,
    modified_before_ms: modBefore,
    kind_filter: kindFilter,
    include_hidden: criteria.includeHidden || parsed.isHiddenOnly,
    include_system: criteria.includeSystem,
  };
}

export function hasActiveFilter(criteria: FilterCriteria): boolean {
  return (
    criteria.query.trim() !== '' ||
    Boolean(criteria.filesOnly) ||
    criteria.category !== 'all' ||
    criteria.minSize !== null ||
    criteria.maxSize !== null ||
    criteria.datePreset !== 'all' ||
    Boolean(criteria.dateFrom || criteria.dateTo) ||
    (criteria.tagIds?.length ?? 0) > 0
  );
}

export const CATEGORY_LABELS: Record<FileCategory, string> = {
  all: 'Tất cả',
  folder: 'Thư mục',
  file: 'Tệp tin',
  image: 'Hình ảnh',
  video: 'Video',
  audio: 'Âm thanh',
  document: 'Tài liệu',
  code: 'Mã nguồn',
  archive: 'Tệp nén',
  executable: 'Thực thi',
};
