import { describe, expect, it } from 'vitest';
import type { FolderDiffEntry } from '../types/explorer';
import { buildSmartSyncPlan, summarizeSyncPlan } from './diffSyncPlan';

const SAMPLE_ENTRIES: FolderDiffEntry[] = [
  {
    rel_path: 'same.txt',
    name: 'same.txt',
    extension: 'txt',
    status: 'identical',
    left_path: 'C:\\L\\same.txt',
    right_path: 'D:\\R\\same.txt',
    left_size: 100,
    right_size: 100,
    left_modified_ms: 10000,
    right_modified_ms: 10000,
  },
  {
    rel_path: 'left-only.txt',
    name: 'left-only.txt',
    extension: 'txt',
    status: 'left_only',
    left_path: 'C:\\L\\left-only.txt',
    right_path: null,
    left_size: 200,
    right_size: null,
    left_modified_ms: 20000,
    right_modified_ms: null,
  },
  {
    rel_path: 'right-only.txt',
    name: 'right-only.txt',
    extension: 'txt',
    status: 'right_only',
    left_path: null,
    right_path: 'D:\\R\\right-only.txt',
    left_size: null,
    right_size: 300,
    left_modified_ms: null,
    right_modified_ms: 30000,
  },
  {
    rel_path: 'mod-left-newer.txt',
    name: 'mod-left-newer.txt',
    extension: 'txt',
    status: 'modified',
    left_path: 'C:\\L\\mod-left-newer.txt',
    right_path: 'D:\\R\\mod-left-newer.txt',
    left_size: 400,
    right_size: 350,
    left_modified_ms: 50000,
    right_modified_ms: 40000,
  },
  {
    rel_path: 'mod-right-newer.txt',
    name: 'mod-right-newer.txt',
    extension: 'txt',
    status: 'modified',
    left_path: 'C:\\L\\mod-right-newer.txt',
    right_path: 'D:\\R\\mod-right-newer.txt',
    left_size: 500,
    right_size: 520,
    left_modified_ms: 40000,
    right_modified_ms: 60000,
  },
  {
    rel_path: 'mod-tie.txt',
    name: 'mod-tie.txt',
    extension: 'txt',
    status: 'modified',
    left_path: 'C:\\L\\mod-tie.txt',
    right_path: 'D:\\R\\mod-tie.txt',
    left_size: 10,
    right_size: 12,
    left_modified_ms: 50500,
    right_modified_ms: 50000, // within 1000ms tolerance
  },
];

describe('diffSyncPlan', () => {
  it('builds mirror_l2r and mirror_r2l plans including Recycle Bin deletions', () => {
    const l2r = buildSmartSyncPlan(SAMPLE_ENTRIES, 'C:\\L', 'D:\\R', 'mirror_l2r');
    expect(summarizeSyncPlan(l2r)).toEqual({
      total: 5,
      copyNew: 1,
      overwrite: 3,
      deleteRecycle: 1,
      totalBytes: 200 + 300 + 400 + 500 + 10,
    });
    expect(l2r.find((o) => o.rel_path === 'right-only.txt')).toMatchObject({
      action: 'delete_recycle',
      direction: 'delete_right',
      dst_path: 'D:\\R\\right-only.txt',
    });

    const r2l = buildSmartSyncPlan(SAMPLE_ENTRIES, 'C:\\L', 'D:\\R', 'mirror_r2l');
    expect(summarizeSyncPlan(r2l)).toEqual({
      total: 5,
      copyNew: 1,
      overwrite: 3,
      deleteRecycle: 1,
      totalBytes: 200 + 300 + 350 + 520 + 12,
    });
    expect(r2l.find((o) => o.rel_path === 'left-only.txt')).toMatchObject({
      action: 'delete_recycle',
      direction: 'delete_left',
    });
  });

  it('builds update_l2r, update_r2l, and update_both plans respecting timestamps and 1s tolerance', () => {
    const uL2R = buildSmartSyncPlan(SAMPLE_ENTRIES, 'C:\\L', 'D:\\R', 'update_l2r');
    expect(uL2R.map((o) => o.rel_path)).toEqual(['left-only.txt', 'mod-left-newer.txt']);

    const uR2L = buildSmartSyncPlan(SAMPLE_ENTRIES, 'C:\\L', 'D:\\R', 'update_r2l');
    expect(uR2L.map((o) => o.rel_path)).toEqual(['right-only.txt', 'mod-right-newer.txt']);

    const uBoth = buildSmartSyncPlan(SAMPLE_ENTRIES, 'C:\\L', 'D:\\R', 'update_both');
    expect(uBoth.map((o) => [o.rel_path, o.direction])).toEqual([
      ['left-only.txt', 'left_to_right'],
      ['right-only.txt', 'right_to_left'],
      ['mod-left-newer.txt', 'left_to_right'],
      ['mod-right-newer.txt', 'right_to_left'],
    ]);
  });
});
