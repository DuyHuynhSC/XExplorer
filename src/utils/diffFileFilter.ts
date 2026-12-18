import type { FolderDiffEntry } from '../types/explorer';

export type DiffFileFilterScope = 'name' | 'path';

export function wildcardMatch(pattern: string, text: string): boolean {
  const p = Array.from(pattern.toLowerCase());
  const t = Array.from(text.toLowerCase());
  let pi = 0;
  let ti = 0;
  let starIdx = -1;
  let matchIdx = 0;

  while (ti < t.length) {
    if (pi < p.length && (p[pi] === '?' || p[pi] === t[ti])) {
      pi += 1;
      ti += 1;
    } else if (pi < p.length && p[pi] === '*') {
      starIdx = pi;
      matchIdx = ti;
      pi += 1;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx += 1;
      ti = matchIdx;
    } else {
      return false;
    }
  }

  while (pi < p.length && p[pi] === '*') {
    pi += 1;
  }

  return pi === p.length;
}

function matchesToken(token: string, targetLower: string): boolean {
  const lower = token.toLowerCase();
  if (lower.includes('*') || lower.includes('?')) {
    return wildcardMatch(lower, targetLower);
  }
  return targetLower.includes(lower);
}

export function matchesDiffFileFilter(
  entry: Pick<FolderDiffEntry, 'name' | 'rel_path' | 'right_name' | 'right_rel_path'>,
  query: string,
  scope: DiffFileFilterScope,
): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;

  const tokens = trimmed
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) return true;

  const includeTokens: string[] = [];
  const excludeTokens: string[] = [];

  for (const tok of tokens) {
    if ((tok.startsWith('!') || tok.startsWith('-')) && tok.length > 1) {
      const cleaned = tok.slice(1).trim();
      if (cleaned) excludeTokens.push(cleaned);
    } else if (tok !== '!' && tok !== '-') {
      includeTokens.push(tok);
    }
  }

  const targets: string[] =
    scope === 'name'
      ? [entry.name.toLowerCase(), ...(entry.right_name ? [entry.right_name.toLowerCase()] : [])]
      : [
          entry.rel_path.toLowerCase(),
          ...(entry.right_rel_path ? [entry.right_rel_path.toLowerCase()] : []),
        ];

  if (
    includeTokens.length > 0 &&
    !includeTokens.some((tok) => targets.some((t) => matchesToken(tok, t)))
  ) {
    return false;
  }

  if (excludeTokens.some((tok) => targets.some((t) => matchesToken(tok, t)))) {
    return false;
  }

  return true;
}

export function getTopDiffExtensions(
  entries: FolderDiffEntry[],
  limit = 6,
): Array<{ ext: string; count: number }> {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const ext = e.extension.trim().toLowerCase();
    if (!ext) continue;
    counts.set(ext, (counts.get(ext) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .map(([ext, count]) => ({ ext, count }))
    .sort((a, b) => b.count - a.count || a.ext.localeCompare(b.ext))
    .slice(0, limit);
}
