import { describe, expect, it } from 'vitest';
import type { DiffLine } from '../types/explorer';
import type { CollapsibleRow, SideBySideRow } from './diffView';
import {
  findMatchesInText,
  findSideBySideMatches,
  findUnifiedMatches,
  splitTextByMatches,
} from './diffSearch';

describe('diffSearch', () => {
  it('finds non-overlapping matches with case sensitivity option', () => {
    expect(findMatchesInText('Foo foo FOO', 'foo', false)).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 7 },
      { start: 8, end: 11 },
    ]);
    expect(findMatchesInText('Foo foo FOO', 'foo', true)).toEqual([
      { start: 4, end: 7 },
    ]);
    expect(findMatchesInText('aaaa', 'aa', false)).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);
  });

  it('finds matches in side-by-side rows respecting sideScope and skipping collapsed', () => {
    const rows: Array<CollapsibleRow<SideBySideRow>> = [
      { type: 'collapsed', id: 'c1', count: 5, startIdx: 0, endIdx: 5 },
      {
        type: 'row',
        originalIndex: 5,
        row: {
          kind: 'change',
          hunkIndex: 0,
          leftLine: 6,
          leftText: 'const orderId = 1;',
          leftType: 'removed',
          rightLine: 6,
          rightText: 'const orderId = 2;',
          rightType: 'added',
        },
      },
    ];

    expect(findSideBySideMatches(rows, 'orderId', true, 'both')).toEqual([
      { rowIndex: 1, side: 'left', start: 6, end: 13 },
      { rowIndex: 1, side: 'right', start: 6, end: 13 },
    ]);
    expect(findSideBySideMatches(rows, 'orderId', true, 'left')).toEqual([
      { rowIndex: 1, side: 'left', start: 6, end: 13 },
    ]);
    expect(findSideBySideMatches(rows, 'orderId', true, 'right')).toEqual([
      { rowIndex: 1, side: 'right', start: 6, end: 13 },
    ]);
  });

  it('finds matches in unified rows', () => {
    const rows: Array<CollapsibleRow<DiffLine>> = [
      {
        type: 'row',
        originalIndex: 0,
        row: { kind: 'equal', left_line: 1, right_line: 1, text: 'hello world' },
      },
      {
        type: 'row',
        originalIndex: 1,
        row: { kind: 'added', left_line: null, right_line: 2, text: 'hello again' },
      },
    ];

    expect(findUnifiedMatches(rows, 'hello', false)).toEqual([
      { rowIndex: 0, side: 'unified', start: 0, end: 5 },
      { rowIndex: 1, side: 'unified', start: 0, end: 5 },
    ]);
  });

  it('splits text into highlighted segments with active state', () => {
    const segs = splitTextByMatches(
      'foo bar foo',
      [
        { start: 0, end: 3, matchIndex: 0 },
        { start: 8, end: 11, matchIndex: 1 },
      ],
      1,
    );

    expect(segs).toEqual([
      { text: 'foo', matched: true, active: false },
      { text: ' bar ', matched: false, active: false },
      { text: 'foo', matched: true, active: true },
    ]);
  });
});
