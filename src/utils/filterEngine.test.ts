import { describe, expect, it } from 'vitest';
import type { FileEntry, FilterCriteria } from '../types/explorer';
import { DEFAULT_TAGS, toggleTagOnPaths } from './fileTags';
import {
  applyLocalFilter,
  parseSizeLiteral,
  parseSmartQuery,
  sortEntries,
  toDeepSearchCriteria,
} from './filterEngine';
import { DEFAULT_FILTER } from './layoutTree';

function makeEntry(overrides: Partial<FileEntry>): FileEntry {
  return {
    name: 'file.txt',
    path: 'C:\\test\\file.txt',
    extension: 'txt',
    is_dir: false,
    is_symlink: false,
    size: 1024,
    modified_ms: Date.UTC(2026, 11, 10),
    created_ms: Date.UTC(2026, 11, 1),
    is_hidden: false,
    is_system: false,
    is_readonly: false,
    ...overrides,
  };
}

describe('filterEngine', () => {
  it('parseSizeLiteral chuyển đổi đúng đơn vị B/KB/MB/GB', () => {
    expect(parseSizeLiteral('512b')).toBe(512);
    expect(parseSizeLiteral('2kb')).toBe(2048);
    expect(parseSizeLiteral('1.5mb')).toBe(Math.round(1.5 * 1024 * 1024));
  });

  it('parseSmartQuery phân tích ext, size, mod, is và !exclude', () => {
    const now = Date.UTC(2026, 11, 12, 12, 0, 0);
    const parsed = parseSmartQuery('ext:ts,rs size:>10kb mod:7d is:file !test main', now);
    expect(parsed.extensions).toEqual(['ts', 'rs']);
    expect(parsed.minSize).toBe(10 * 1024 + 1);
    expect(parsed.modifiedAfterMs).toBe(now - 7 * 86_400_000);
    expect(parsed.isFolderOnly).toBe(false);
    expect(parsed.excludeTerms).toEqual(['test']);
    expect(parsed.textQuery).toBe('main');
  });

  it('applyLocalFilter lọc đúng Smart Query, Glob và Regex', () => {
    const now = Date.UTC(2026, 11, 12, 12, 0, 0);
    const entries: FileEntry[] = [
      makeEntry({ name: 'src', extension: '', is_dir: true, size: 0 }),
      makeEntry({ name: 'app.ts', extension: 'ts', size: 20_000, modified_ms: now - 86_400_000 }),
      makeEntry({ name: 'app.test.ts', extension: 'ts', size: 20_000, modified_ms: now - 86_400_000 }),
      makeEntry({ name: 'notes.md', extension: 'md', size: 500, modified_ms: now - 40 * 86_400_000 }),
      makeEntry({ name: '.env', extension: 'env', is_hidden: true, size: 100 }),
    ];

    const smart: FilterCriteria = {
      ...DEFAULT_FILTER,
      query: 'ext:ts size:>10kb !test',
    };
    expect(applyLocalFilter(entries, smart, now).map((e) => e.name)).toEqual(['app.ts']);

    const glob: FilterCriteria = {
      ...DEFAULT_FILTER,
      mode: 'glob',
      query: '*.ts, !*.test.ts',
    };
    expect(applyLocalFilter(entries, glob, now).map((e) => e.name)).toEqual(['app.ts']);

    const regex: FilterCriteria = {
      ...DEFAULT_FILTER,
      mode: 'regex',
      query: '^app\\.ts$',
    };
    expect(applyLocalFilter(entries, regex, now).map((e) => e.name)).toEqual(['app.ts']);
  });

  it('sortEntries luôn đặt thư mục lên trước', () => {
    const items = [
      makeEntry({ name: 'zeta.txt', is_dir: false, size: 10 }),
      makeEntry({ name: 'alpha', is_dir: true, size: 0 }),
      makeEntry({ name: 'beta.txt', is_dir: false, size: 500 }),
    ];
    const sorted = sortEntries(items, 'size', 'desc');
    expect(sorted.map((i) => i.name)).toEqual(['alpha', 'beta.txt', 'zeta.txt']);
  });

  it('hỗ trợ cú pháp A;B (OR) và !(A;B) (loại trừ nhóm)', () => {
    const entries: FileEntry[] = [
      makeEntry({ name: 'alpha_dir', extension: '', is_dir: true }),
      makeEntry({ name: 'beta_file.txt', extension: 'txt' }),
      makeEntry({ name: 'gamma_file.txt', extension: 'txt' }),
      makeEntry({ name: 'alpha_temp.txt', extension: 'txt' }),
      makeEntry({ name: 'beta_backup.txt', extension: 'txt' }),
    ];

    const orFilter: FilterCriteria = { ...DEFAULT_FILTER, query: 'alpha; beta' };
    expect(applyLocalFilter(entries, orFilter).map((e) => e.name)).toEqual([
      'alpha_dir',
      'beta_file.txt',
      'alpha_temp.txt',
      'beta_backup.txt',
    ]);

    const excludeGroup: FilterCriteria = { ...DEFAULT_FILTER, query: '!(temp; backup)' };
    expect(applyLocalFilter(entries, excludeGroup).map((e) => e.name)).toEqual([
      'alpha_dir',
      'beta_file.txt',
      'gamma_file.txt',
    ]);

    const combined: FilterCriteria = {
      ...DEFAULT_FILTER,
      query: 'alpha;beta !(temp;backup)',
    };
    expect(applyLocalFilter(entries, combined).map((e) => e.name)).toEqual([
      'alpha_dir',
      'beta_file.txt',
    ]);
  });

  it('lọc theo khoảng ngày dateFrom ~ dateTo và Smart Query mod:YYYY/MM/DD~YYYY/MM/DD', () => {
    const entries: FileEntry[] = [
      makeEntry({
        name: 'before.txt',
        modified_ms: new Date(2026, 11, 12, 23, 59, 0).getTime(),
      }),
      makeEntry({
        name: 'start.txt',
        modified_ms: new Date(2026, 11, 13, 0, 1, 0).getTime(),
      }),
      makeEntry({
        name: 'end.txt',
        modified_ms: new Date(2026, 11, 31, 22, 30, 0).getTime(),
      }),
      makeEntry({
        name: 'after.txt',
        modified_ms: new Date(2027, 0, 1, 0, 1, 0).getTime(),
      }),
    ];

    const rangeFilter: FilterCriteria = {
      ...DEFAULT_FILTER,
      dateFrom: '2026-12-13',
      dateTo: '2026-12-31',
    };
    expect(applyLocalFilter(entries, rangeFilter).map((e) => e.name)).toEqual([
      'start.txt',
      'end.txt',
    ]);

    const smartRange: FilterCriteria = {
      ...DEFAULT_FILTER,
      query: 'mod:2026/12/13~2026/12/31',
    };
    expect(applyLocalFilter(entries, smartRange).map((e) => e.name)).toEqual([
      'start.txt',
      'end.txt',
    ]);
  });

  it('lọc filesOnly ẩn thư mục và map đúng kind_filter khi kết hợp ext/category', () => {
    const entries: FileEntry[] = [
      makeEntry({ name: 'docs', extension: '', is_dir: true, size: 0 }),
      makeEntry({ name: 'report.pdf', extension: 'pdf', size: 2048 }),
      makeEntry({ name: 'photo.png', extension: 'png', size: 4096 }),
    ];

    const filesOnlyFilter: FilterCriteria = {
      ...DEFAULT_FILTER,
      filesOnly: true,
      deepSearch: true,
      query: 'ext:pdf',
    };
    expect(applyLocalFilter(entries, filesOnlyFilter).map((e) => e.name)).toEqual(['report.pdf']);
    expect(toDeepSearchCriteria(filesOnlyFilter).kind_filter).toBe('file');

    const withCategory: FilterCriteria = {
      ...DEFAULT_FILTER,
      filesOnly: true,
      category: 'image',
    };
    expect(applyLocalFilter(entries, withCategory).map((e) => e.name)).toEqual(['photo.png']);
    expect(toDeepSearchCriteria(withCategory).kind_filter).toBe('image');
  });

  it('lọc ngày lớn hơn hiện tại với datePreset after_today và mod:>today / mod:>now / mod:>YYYY-MM-DD', () => {
    const now = new Date(2026, 11, 15, 14, 0, 0).getTime();
    const entries: FileEntry[] = [
      makeEntry({
        name: 'yesterday.txt',
        modified_ms: new Date(2026, 11, 14, 10, 0, 0).getTime(),
      }),
      makeEntry({
        name: 'today_earlier.txt',
        modified_ms: new Date(2026, 11, 15, 9, 0, 0).getTime(),
      }),
      makeEntry({
        name: 'today_later.txt',
        modified_ms: new Date(2026, 11, 15, 18, 0, 0).getTime(),
      }),
      makeEntry({
        name: 'tomorrow.txt',
        modified_ms: new Date(2026, 11, 16, 8, 0, 0).getTime(),
      }),
    ];

    const afterToday: FilterCriteria = {
      ...DEFAULT_FILTER,
      datePreset: 'after_today',
    };
    expect(applyLocalFilter(entries, afterToday, now).map((e) => e.name)).toEqual(['tomorrow.txt']);

    expect(
      applyLocalFilter(entries, { ...DEFAULT_FILTER, query: 'mod:>today' }, now).map((e) => e.name),
    ).toEqual(['tomorrow.txt']);

    expect(
      applyLocalFilter(entries, { ...DEFAULT_FILTER, query: 'mod:>now' }, now).map((e) => e.name),
    ).toEqual(['today_later.txt', 'tomorrow.txt']);

    expect(
      applyLocalFilter(entries, { ...DEFAULT_FILTER, query: 'mod:>2026-12-15' }, now).map(
        (e) => e.name,
      ),
    ).toEqual(['tomorrow.txt']);

    expect(
      applyLocalFilter(entries, { ...DEFAULT_FILTER, query: 'mod:>=2026-12-15' }, now).map(
        (e) => e.name,
      ),
    ).toEqual(['today_earlier.txt', 'today_later.txt', 'tomorrow.txt']);
  });

  it('lọc theo tagIds và Smart Query tag:<name> kết hợp filesOnly', () => {
    const entries: FileEntry[] = [
      makeEntry({ name: 'folder_tagged', path: 'C:\\test\\folder_tagged', is_dir: true, extension: '' }),
      makeEntry({ name: 'doc1.pdf', path: 'C:\\test\\doc1.pdf', extension: 'pdf' }),
      makeEntry({ name: 'doc2.pdf', path: 'C:\\test\\doc2.pdf', extension: 'pdf' }),
    ];

    let fileTags = toggleTagOnPaths({}, ['C:\\test\\folder_tagged', 'C:\\test\\doc1.pdf'], 'tag-important').next;
    fileTags = toggleTagOnPaths(fileTags, ['C:\\test\\doc2.pdf'], 'tag-work').next;

    const byTagId: FilterCriteria = {
      ...DEFAULT_FILTER,
      tagIds: ['tag-important'],
      filesOnly: true,
    };
    expect(
      applyLocalFilter(entries, byTagId, Date.now(), fileTags, DEFAULT_TAGS).map((e) => e.name),
    ).toEqual(['doc1.pdf']);

    const bySmartTag: FilterCriteria = {
      ...DEFAULT_FILTER,
      query: 'tag:công',
    };
    expect(
      applyLocalFilter(entries, bySmartTag, Date.now(), fileTags, DEFAULT_TAGS).map((e) => e.name),
    ).toEqual(['doc2.pdf']);
  });
});
