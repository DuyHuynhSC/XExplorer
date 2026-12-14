import { describe, expect, it } from 'vitest';
import {
  clearDiffHistory,
  normalizeDirKey,
  removeDiffHistoryItem,
  togglePinDiffHistory,
  upsertDiffHistory,
} from './diffHistory';

describe('diffHistory utilities', () => {
  it('deduplicates Windows directory pairs case-insensitively and preserves pin', () => {
    let list = upsertDiffHistory([], {
      id: 'h1',
      leftDir: 'C:\\Project\\V1\\',
      rightDir: 'D:\\Project\\V2',
      recursive: true,
      includeHidden: false,
      compareMode: 'content',
      ignoreCommonDirs: true,
      ignoreWhitespace: false,
      pinned: true,
      name: 'Release v1 vs v2',
      lastComparedAt: 1000,
    });

    list = upsertDiffHistory(list, {
      leftDir: 'c:/project/v1',
      rightDir: 'd:/project/v2/',
      recursive: false,
      includeHidden: true,
      compareMode: 'quick',
      ignoreCommonDirs: false,
      ignoreWhitespace: true,
      lastComparedAt: 2000,
      lastSummary: { total: 10, modified: 2, left_only: 1, right_only: 0, identical: 7 },
    });

    expect(list).toHaveLength(1);
    expect(list[0].id).toBe('h1');
    expect(list[0].pinned).toBe(true);
    expect(list[0].name).toBe('Release v1 vs v2');
    expect(list[0].lastComparedAt).toBe(2000);
    expect(list[0].lastSummary?.modified).toBe(2);
    expect(normalizeDirKey('C:/Foo/Bar\\')).toBe('c:\\foo\\bar');
  });

  it('caps unpinned items while keeping pinned items on clear and toggle', () => {
    let list = upsertDiffHistory(
      [],
      {
        id: 'pin1',
        leftDir: 'C:\\Pinned\\A',
        rightDir: 'C:\\Pinned\\B',
        recursive: true,
        includeHidden: false,
        compareMode: 'content',
        ignoreCommonDirs: true,
        ignoreWhitespace: false,
        pinned: true,
        lastComparedAt: 100,
      },
      2,
    );

    for (let i = 1; i <= 4; i++) {
      list = upsertDiffHistory(
        list,
        {
          id: `u${i}`,
          leftDir: `C:\\L\\${i}`,
          rightDir: `C:\\R\\${i}`,
          recursive: true,
          includeHidden: false,
          compareMode: 'content',
          ignoreCommonDirs: true,
          ignoreWhitespace: false,
          lastComparedAt: 1000 + i,
        },
        2,
      );
    }

    expect(list).toHaveLength(3); // 1 pinned + 2 newest unpinned
    expect(list[0].id).toBe('pin1');
    expect(list.slice(1).map((x) => x.id)).toEqual(['u4', 'u3']);

    list = togglePinDiffHistory(list, 'u3', 'Important');
    expect(list.find((x) => x.id === 'u3')?.pinned).toBe(true);
    expect(list.find((x) => x.id === 'u3')?.name).toBe('Important');

    list = removeDiffHistoryItem(list, 'u4');
    expect(list).toHaveLength(2);

    const clearedUnpinned = clearDiffHistory(list, false);
    expect(clearedUnpinned).toHaveLength(2);

    const clearedAll = clearDiffHistory(list, true);
    expect(clearedAll).toHaveLength(0);
  });
});
