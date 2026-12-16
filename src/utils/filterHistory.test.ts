import { describe, expect, it } from 'vitest';
import type { FilterCriteria } from '../types/explorer';
import { DEFAULT_TAGS } from './fileTags';
import {
  clearFilterHistory,
  formatFilterSummary,
  removeFilterHistoryItem,
  upsertFilterHistory,
} from './filterHistory';
import { DEFAULT_FILTER } from './layoutTree';

describe('filterHistory', () => {
  it('bỏ qua không lưu khi bộ lọc đang rỗng (DEFAULT_FILTER)', () => {
    const next = upsertFilterHistory([], DEFAULT_FILTER, { now: 1000 });
    expect(next).toEqual([]);
  });

  it('gộp bộ lọc trùng lặp, tăng useCount và đưa lên đầu danh sách', () => {
    const c1: FilterCriteria = { ...DEFAULT_FILTER, query: 'ext:ts', filesOnly: true };
    const c2: FilterCriteria = { ...DEFAULT_FILTER, datePreset: 'after_today' };

    let list = upsertFilterHistory([], c1, { now: 1000 });
    list = upsertFilterHistory(list, c2, { now: 2000 });
    expect(list.length).toBe(2);
    expect(list[0].criteria.datePreset).toBe('after_today');

    // Dùng lại c1 với khoảng trắng khác nhau -> vẫn gộp
    list = upsertFilterHistory(list, { ...c1, query: '  EXT:TS ' }, { now: 3000 });
    expect(list.length).toBe(2);
    expect(list[0].useCount).toBe(2);
    expect(list[0].lastUsedAt).toBe(3000);
  });

  it('giới hạn tối đa maxItems mục lịch sử', () => {
    let list = upsertFilterHistory([], { ...DEFAULT_FILTER, query: 'q0' }, { now: 1, maxItems: 3 });
    list = upsertFilterHistory(list, { ...DEFAULT_FILTER, query: 'q1' }, { now: 2, maxItems: 3 });
    list = upsertFilterHistory(list, { ...DEFAULT_FILTER, query: 'q2' }, { now: 3, maxItems: 3 });
    list = upsertFilterHistory(list, { ...DEFAULT_FILTER, query: 'q3' }, { now: 4, maxItems: 3 });

    expect(list.length).toBe(3);
    expect(list.map((i) => i.criteria.query)).toEqual(['q3', 'q2', 'q1']);
  });

  it('xóa từng mục và xóa toàn bộ lịch sử', () => {
    let list = upsertFilterHistory([], { ...DEFAULT_FILTER, query: 'a' }, { now: 100 });
    list = upsertFilterHistory(list, { ...DEFAULT_FILTER, query: 'b' }, { now: 200 });
    const idToRemove = list[0].id;

    list = removeFilterHistoryItem(list, idToRemove);
    expect(list.length).toBe(1);
    expect(list[0].criteria.query).toBe('a');

    expect(clearFilterHistory()).toEqual([]);
  });

  it('formatFilterSummary hiển thị đầy đủ các tiêu chí đang bật', () => {
    const summary = formatFilterSummary({
      ...DEFAULT_FILTER,
      query: 'ext:pdf',
      filesOnly: true,
      deepSearch: true,
      datePreset: 'after_today',
    });
    expect(summary).toContain('ext:pdf');
    expect(summary).toContain('Chỉ file');
    expect(summary).toContain('Sau hôm nay');
  });

  it('lưu và deduplicate lịch sử lọc có tagIds', () => {
    const c1: FilterCriteria = { ...DEFAULT_FILTER, tagIds: ['tag-work', 'tag-important'] };
    const c2: FilterCriteria = { ...DEFAULT_FILTER, tagIds: ['tag-important', 'tag-work'] };

    let list = upsertFilterHistory([], c1, { now: 100, tags: DEFAULT_TAGS });
    list = upsertFilterHistory(list, c2, { now: 200, tags: DEFAULT_TAGS });
    expect(list.length).toBe(1);
    expect(list[0].useCount).toBe(2);
    expect(list[0].summary).toContain('Tag:');
  });
});
