import { describe, expect, it } from 'vitest';
import type { DiffLine } from '../types/explorer';
import {
  buildSideBySideRows,
  collapseEqualRows,
  computeInlineWordDiff,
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
});
