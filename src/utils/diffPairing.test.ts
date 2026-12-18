import { describe, expect, it } from 'vitest';
import type { FolderDiffEntry } from '../types/explorer';
import {
  buildCustomPairKey,
  createPairedDiffEntry,
  isCustomPairTabKey,
  resolvePairFromChecked,
} from './diffPairing';

function makeEntry(overrides: Partial<FolderDiffEntry> = {}): FolderDiffEntry {
  const rel = overrides.rel_path ?? 'src/XXX1.vb';
  return {
    rel_path: rel,
    name: rel.split('/').pop() ?? rel,
    extension: rel.split('.').pop() ?? 'vb',
    status: 'modified',
    left_path: `C:\\Left\\${rel.replace(/\//g, '\\')}`,
    right_path: `C:\\Right\\${rel.replace(/\//g, '\\')}`,
    left_size: 1024,
    right_size: 1100,
    left_modified_ms: 1_700_000_000_000,
    right_modified_ms: 1_700_000_100_000,
    ...overrides,
  };
}

describe('diffPairing helpers', () => {
  it('builds and detects custom pair tab keys', () => {
    const key = buildCustomPairKey('a/XXX1.vb', 'b/XXX2.vb');
    expect(key).toBe('pair:a/XXX1.vb||b/XXX2.vb');
    expect(isCustomPairTabKey(key)).toBe(true);
    expect(isCustomPairTabKey('a/XXX1.vb')).toBe(false);
  });

  it('resolves left_only + right_only regardless of selection order', () => {
    const leftOnly = makeEntry({
      rel_path: 'XXX1.vb',
      status: 'left_only',
      right_path: null,
      right_size: null,
    });
    const rightOnly = makeEntry({
      rel_path: 'XXX2.vb',
      status: 'right_only',
      left_path: null,
      left_size: null,
    });

    expect(resolvePairFromChecked([leftOnly, rightOnly])).toEqual({
      left: leftOnly,
      right: rightOnly,
    });
    expect(resolvePairFromChecked([rightOnly, leftOnly])).toEqual({
      left: leftOnly,
      right: rightOnly,
    });
  });

  it('returns null when count is not 2 or both entries are on the same side', () => {
    const left1 = makeEntry({ rel_path: 'A.vb', status: 'left_only', right_path: null });
    const left2 = makeEntry({ rel_path: 'B.vb', status: 'left_only', right_path: null });
    const right1 = makeEntry({ rel_path: 'C.vb', status: 'right_only', left_path: null });
    const right2 = makeEntry({ rel_path: 'D.vb', status: 'right_only', left_path: null });

    expect(resolvePairFromChecked([])).toBeNull();
    expect(resolvePairFromChecked([left1])).toBeNull();
    expect(resolvePairFromChecked([left1, left2, right1])).toBeNull();
    expect(resolvePairFromChecked([left1, left2])).toBeNull();
    expect(resolvePairFromChecked([right1, right2])).toBeNull();
  });

  it('resolves single-side + modified and two modified entries', () => {
    const leftOnly = makeEntry({ rel_path: 'Old.vb', status: 'left_only', right_path: null });
    const rightOnly = makeEntry({ rel_path: 'New.vb', status: 'right_only', left_path: null });
    const modA = makeEntry({ rel_path: 'ModA.vb', status: 'modified' });
    const modB = makeEntry({ rel_path: 'ModB.vb', status: 'modified' });

    expect(resolvePairFromChecked([leftOnly, modA])).toEqual({
      left: leftOnly,
      right: modA,
    });
    expect(resolvePairFromChecked([rightOnly, modA])).toEqual({
      left: modA,
      right: rightOnly,
    });
    expect(resolvePairFromChecked([modA, modB])).toEqual({
      left: modA,
      right: modB,
    });
  });

  it('creates a paired FolderDiffEntry preserving original paths and metadata', () => {
    const leftOnly = makeEntry({
      rel_path: 'dir1/XXX1.vb',
      name: 'XXX1.vb',
      status: 'left_only',
      left_path: 'C:\\Old\\dir1\\XXX1.vb',
      right_path: null,
      left_size: 512,
      right_size: null,
    });
    const rightOnly = makeEntry({
      rel_path: 'dir2/XXX2.vb',
      name: 'XXX2.vb',
      status: 'right_only',
      left_path: null,
      right_path: 'C:\\New\\dir2\\XXX2.vb',
      left_size: null,
      right_size: 768,
    });

    const paired = createPairedDiffEntry(leftOnly, rightOnly);
    expect(paired.rel_path).toBe('pair:dir1/XXX1.vb||dir2/XXX2.vb');
    expect(paired.name).toBe('XXX1.vb ↔ XXX2.vb');
    expect(paired.extension).toBe('vb');
    expect(paired.status).toBe('modified');
    expect(paired.left_path).toBe('C:\\Old\\dir1\\XXX1.vb');
    expect(paired.right_path).toBe('C:\\New\\dir2\\XXX2.vb');
    expect(paired.left_size).toBe(512);
    expect(paired.right_size).toBe(768);
  });
});
