import { describe, expect, it } from 'vitest';
import type { DiffLine } from '../types/explorer';
import {
  applyHunkMerge,
  buildSideBySideRows,
  collapseEqualRows,
  computeDiffStatsFromLines,
  computeInlineWordDiff,
  extractSideTextFromLines,
  formatWhitespaceText,
  formatWhitespaceTokens,
} from './diffView';

describe('diffView utilities', () => {
  it('builds side-by-side rows and assigns hunkIndex', () => {
    const lines: DiffLine[] = [
      { kind: 'equal', left_line: 1, right_line: 1, text: 'a' },
      { kind: 'removed', left_line: 2, right_line: null, text: 'old1' },
      { kind: 'added', left_line: null, right_line: 2, text: 'new1' },
      { kind: 'added', left_line: null, right_line: 3, text: 'new2' },
      { kind: 'equal', left_line: 3, right_line: 4, text: 'b' },
    ];

    const rows = buildSideBySideRows(lines);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ kind: 'equal', leftText: 'a', rightText: 'a' });
    expect(rows[1]).toMatchObject({
      kind: 'change',
      hunkIndex: 0,
      leftType: 'removed',
      leftText: 'old1',
      rightType: 'added',
      rightText: 'new1',
    });
    expect(rows[2]).toMatchObject({
      kind: 'change',
      hunkIndex: 0,
      leftType: 'empty',
      leftText: null,
      rightType: 'added',
      rightText: 'new2',
    });
  });

  it('computes inline word diff highlights', () => {
    const res = computeInlineWordDiff('const port = 3000;', 'const port = 8080;');
    expect(res.left).toEqual([
      { text: 'const port = ', changed: false },
      { text: '3000', changed: true },
      { text: ';', changed: false },
    ]);
    expect(res.right).toEqual([
      { text: 'const port = ', changed: false },
      { text: '8080', changed: true },
      { text: ';', changed: false },
    ]);
  });

  it('collapses long equal runs and preserves context', () => {
    const items = Array.from({ length: 12 }, (_, idx) => ({
      eq: idx !== 10,
      idx,
    }));
    const collapsed = collapseEqualRows(items, (x) => x.eq, 2);
    // index 0..7 are >2 lines away from change at 10 -> collapsed (8 items)
    expect(collapsed[0]).toMatchObject({ type: 'collapsed', count: 8 });
    expect(collapsed.filter((x) => x.type === 'row')).toHaveLength(4); // indices 8,9,10,11
  });

  it('merges a hunk left-to-right and right-to-left with line renumbering and text extraction', () => {
    const lines: DiffLine[] = [
      { kind: 'equal', left_line: 1, right_line: 1, text: 'head' },
      { kind: 'removed', left_line: 2, right_line: null, text: 'left-only' },
      { kind: 'added', left_line: null, right_line: 2, text: 'right-1' },
      { kind: 'added', left_line: null, right_line: 3, text: 'right-2' },
      { kind: 'equal', left_line: 3, right_line: 4, text: 'tail' },
    ];

    const l2r = applyHunkMerge(lines, 0, 'left_to_right');
    expect(extractSideTextFromLines(l2r, 'left')).toBe('head\nleft-only\ntail');
    expect(extractSideTextFromLines(l2r, 'right')).toBe('head\nleft-only\ntail');
    expect(computeDiffStatsFromLines(l2r)).toEqual({
      added: 0,
      removed: 0,
      unchanged: 3,
      hunk_count: 0,
    });
    expect(l2r.map((l) => [l.left_line, l.right_line])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);

    const r2l = applyHunkMerge(lines, 0, 'right_to_left');
    expect(extractSideTextFromLines(r2l, 'left')).toBe('head\nright-1\nright-2\ntail');
    expect(extractSideTextFromLines(r2l, 'right')).toBe('head\nright-1\nright-2\ntail');
    expect(r2l.map((l) => [l.left_line, l.right_line])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 4],
    ]);
  });

  it('formats whitespace markers for text and inline tokens while preserving changed flags', () => {
    expect(formatWhitespaceText('  a\tb', false)).toBe('  a\tb');
    expect(formatWhitespaceText('  a\tb', true)).toBe('··a→   b');

    const tokens = [
      { text: '  if ', changed: false },
      { text: 'a b', changed: true },
    ];
    expect(formatWhitespaceTokens(tokens, false)).toEqual(tokens);
    expect(formatWhitespaceTokens(tokens, true)).toEqual([
      { text: '··if·', changed: false },
      { text: 'a·b', changed: true },
    ]);
  });
});
