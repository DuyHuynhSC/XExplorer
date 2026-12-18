import type { DiffLine } from '../types/explorer';
import type { CollapsibleRow, SideBySideRow } from './diffView';

export type DiffSearchSideScope = 'both' | 'left' | 'right';

export interface DiffSearchMatch {
  rowIndex: number;
  side: 'left' | 'right' | 'unified';
  start: number;
  end: number;
}

export interface TextHighlightSegment {
  text: string;
  matched: boolean;
  active: boolean;
}

export function findMatchesInText(
  text: string,
  query: string,
  caseSensitive: boolean,
): Array<{ start: number; end: number }> {
  if (!query || !text) return [];
  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  if (!needle) return [];

  const results: Array<{ start: number; end: number }> = [];
  let fromIndex = 0;
  while (fromIndex <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) break;
    results.push({ start: idx, end: idx + needle.length });
    fromIndex = idx + needle.length;
  }
  return results;
}

export function findSideBySideMatches(
  rows: Array<CollapsibleRow<SideBySideRow>>,
  query: string,
  caseSensitive: boolean,
  sideScope: DiffSearchSideScope,
): DiffSearchMatch[] {
  if (!query) return [];
  const matches: DiffSearchMatch[] = [];

  rows.forEach((item, rowIndex) => {
    if (item.type === 'collapsed') return;
    const { leftText, rightText } = item.row;

    if ((sideScope === 'both' || sideScope === 'left') && leftText !== null) {
      for (const m of findMatchesInText(leftText, query, caseSensitive)) {
        matches.push({ rowIndex, side: 'left', start: m.start, end: m.end });
      }
    }
    if ((sideScope === 'both' || sideScope === 'right') && rightText !== null) {
      for (const m of findMatchesInText(rightText, query, caseSensitive)) {
        matches.push({ rowIndex, side: 'right', start: m.start, end: m.end });
      }
    }
  });

  return matches;
}

export function findUnifiedMatches(
  rows: Array<CollapsibleRow<DiffLine>>,
  query: string,
  caseSensitive: boolean,
): DiffSearchMatch[] {
  if (!query) return [];
  const matches: DiffSearchMatch[] = [];

  rows.forEach((item, rowIndex) => {
    if (item.type === 'collapsed') return;
    for (const m of findMatchesInText(item.row.text, query, caseSensitive)) {
      matches.push({ rowIndex, side: 'unified', start: m.start, end: m.end });
    }
  });

  return matches;
}

export function splitTextByMatches(
  text: string,
  cellMatches: Array<{ start: number; end: number; matchIndex: number }>,
  activeMatchIndex: number,
): TextHighlightSegment[] {
  if (!cellMatches || cellMatches.length === 0) {
    return [{ text, matched: false, active: false }];
  }

  const segments: TextHighlightSegment[] = [];
  let cursor = 0;

  for (const m of cellMatches) {
    if (m.start > cursor) {
      segments.push({
        text: text.slice(cursor, m.start),
        matched: false,
        active: false,
      });
    }
    segments.push({
      text: text.slice(m.start, m.end),
      matched: true,
      active: m.matchIndex === activeMatchIndex,
    });
    cursor = m.end;
  }

  if (cursor < text.length) {
    segments.push({
      text: text.slice(cursor),
      matched: false,
      active: false,
    });
  }

  return segments;
}
