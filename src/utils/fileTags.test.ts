import { describe, expect, it } from 'vitest';
import type { FileTagMap } from '../types/explorer';
import {
  clearTagsOnPaths,
  DEFAULT_TAGS,
  getTagsForPath,
  matchesTagFilter,
  normalizeTagPath,
  remapTaggedPath,
  removeTagDefinitionFromMap,
  toggleTagOnPaths,
} from './fileTags';

describe('fileTags', () => {
  it('normalizeTagPath chuẩn hóa slash và chữ hoa/thường', () => {
    expect(normalizeTagPath('C:/Docs/Sub/')).toBe('c:\\docs\\sub');
    expect(normalizeTagPath('C:\\')).toBe('c:\\');
  });

  it('toggleTagOnPaths gắn và gỡ tag đồng bộ cho nhiều file', () => {
    let map: FileTagMap = {};
    const p1 = 'C:\\Work\\a.txt';
    const p2 = 'C:\\Work\\b.txt';

    const r1 = toggleTagOnPaths(map, [p1, p2], 'tag-important');
    expect(r1.added).toBe(true);
    map = r1.next;
    expect(getTagsForPath(map, p1)).toEqual(['tag-important']);
    expect(getTagsForPath(map, p2)).toEqual(['tag-important']);

    // Khi tất cả đã có tag -> gỡ tag khỏi tất cả
    const r2 = toggleTagOnPaths(map, [p1, p2], 'tag-important');
    expect(r2.added).toBe(false);
    expect(r2.next).toEqual({});

    // Khi chỉ 1 file có tag -> gắn thêm cho file còn lại
    map = toggleTagOnPaths({}, [p1], 'tag-work').next;
    const r3 = toggleTagOnPaths(map, [p1, p2], 'tag-work');
    expect(r3.added).toBe(true);
    expect(getTagsForPath(r3.next, p2)).toEqual(['tag-work']);
  });

  it('clearTagsOnPaths và removeTagDefinitionFromMap dọn sạch tag', () => {
    let map = toggleTagOnPaths({}, ['C:\\a.txt'], 'tag-important').next;
    map = toggleTagOnPaths(map, ['C:\\a.txt', 'C:\\b.txt'], 'tag-work').next;

    const afterRemoveDef = removeTagDefinitionFromMap(map, 'tag-work');
    expect(getTagsForPath(afterRemoveDef, 'C:\\a.txt')).toEqual(['tag-important']);
    expect(getTagsForPath(afterRemoveDef, 'C:\\b.txt')).toEqual([]);

    const afterClear = clearTagsOnPaths(map, ['C:\\a.txt']);
    expect(getTagsForPath(afterClear, 'C:\\a.txt')).toEqual([]);
    expect(getTagsForPath(afterClear, 'C:\\b.txt')).toEqual(['tag-work']);
  });

  it('remapTaggedPath cập nhật cả file và thư mục con khi rename/move', () => {
    let map = toggleTagOnPaths({}, ['C:\\OldDir\\sub\\file.txt'], 'tag-personal').next;
    map = toggleTagOnPaths(map, ['C:\\OldDir'], 'tag-todo').next;

    const remapped = remapTaggedPath(map, 'C:\\OldDir', 'D:\\NewDir');
    expect(getTagsForPath(remapped, 'D:\\NewDir')).toEqual(['tag-todo']);
    expect(getTagsForPath(remapped, 'D:\\NewDir\\sub\\file.txt')).toEqual(['tag-personal']);
    expect(getTagsForPath(remapped, 'C:\\OldDir')).toEqual([]);
  });

  it('matchesTagFilter hỗ trợ OR nhiều màu và tagQueries', () => {
    let map = toggleTagOnPaths({}, ['C:\\a.txt'], 'tag-important').next;
    map = toggleTagOnPaths(map, ['C:\\b.txt'], 'tag-work').next;

    expect(matchesTagFilter('C:\\a.txt', ['tag-important', 'tag-work'], map)).toBe(true);
    expect(matchesTagFilter('C:\\b.txt', ['tag-important', 'tag-work'], map)).toBe(true);
    expect(matchesTagFilter('C:\\c.txt', ['tag-important', 'tag-work'], map)).toBe(false);

    expect(
      matchesTagFilter('C:\\a.txt', undefined, map, ['quan'], DEFAULT_TAGS),
    ).toBe(true);
    expect(
      matchesTagFilter('C:\\b.txt', undefined, map, ['quan'], DEFAULT_TAGS),
    ).toBe(false);
  });
});
