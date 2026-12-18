import { describe, expect, it } from 'vitest';
import type { FolderDiffEntry } from '../types/explorer';
import {
  getTopDiffExtensions,
  matchesDiffFileFilter,
  wildcardMatch,
} from './diffFileFilter';

function makeEntry(relPath: string): FolderDiffEntry {
  const name = relPath.split('/').pop() || relPath;
  const dotIdx = name.lastIndexOf('.');
  const extension = dotIdx > 0 ? name.slice(dotIdx + 1) : '';
  return {
    rel_path: relPath,
    name,
    extension,
    status: 'modified',
    left_path: `C:\\L\\${relPath}`,
    right_path: `C:\\R\\${relPath}`,
    left_size: 100,
    right_size: 120,
    left_modified_ms: 1000,
    right_modified_ms: 2000,
  };
}

describe('diffFileFilter', () => {
  it('supports wildcard matching including Unicode characters', () => {
    expect(wildcardMatch('*.vb', 'OrderForm.vb')).toBe(true);
    expect(wildcardMatch('*.vb', 'OrderForm.vbproj')).toBe(false);
    expect(wildcardMatch('*Records', 'JUCETF1Records')).toBe(true);
    expect(wildcardMatch('注文_*.cs', '注文_一覧.cs')).toBe(true);
    expect(wildcardMatch('test_?.txt', 'test_1.txt')).toBe(true);
    expect(wildcardMatch('test_?.txt', 'test_12.txt')).toBe(false);
  });

  it('filters by file name vs relative path scope', () => {
    const entry = makeEntry('src/Orders/Invoice.vb');

    // "Orders" is only in the folder path, not in the file name
    expect(matchesDiffFileFilter(entry, 'Orders', 'name')).toBe(false);
    expect(matchesDiffFileFilter(entry, 'Orders', 'path')).toBe(true);
    expect(matchesDiffFileFilter(entry, 'Invoice', 'name')).toBe(true);
  });

  it('supports multiple OR patterns and ! / - exclusions', () => {
    const vb = makeEntry('APP/Order.vb');
    const designer = makeEntry('APP/Order.Designer.vb');
    const xml = makeEntry('APP/config.xml');

    const query = '*.vb, *.xml, !*.designer.vb';
    expect(matchesDiffFileFilter(vb, query, 'name')).toBe(true);
    expect(matchesDiffFileFilter(designer, query, 'name')).toBe(false);
    expect(matchesDiffFileFilter(xml, query, 'name')).toBe(true);
    expect(matchesDiffFileFilter(designer, '*.vb; -*designer*', 'name')).toBe(false);
  });

  it('handles exclusion-only queries', () => {
    const designer = makeEntry('APP/Order.Designer.vb');
    const main = makeEntry('APP/Main.vb');

    expect(matchesDiffFileFilter(designer, '!*.designer.vb', 'name')).toBe(false);
    expect(matchesDiffFileFilter(main, '!*.designer.vb', 'name')).toBe(true);
  });

  it('computes top extensions sorted by frequency then name', () => {
    const entries = [
      makeEntry('a.vb'),
      makeEntry('b.vb'),
      makeEntry('c.vb'),
      makeEntry('d.xml'),
      makeEntry('e.xml'),
      makeEntry('f.cs'),
      makeEntry('Makefile'),
    ];

    expect(getTopDiffExtensions(entries, 3)).toEqual([
      { ext: 'vb', count: 3 },
      { ext: 'xml', count: 2 },
      { ext: 'cs', count: 1 },
    ]);
  });

  it('matches right_name and right_rel_path on fuzzy-paired entries', () => {
    const paired: FolderDiffEntry = {
      ...makeEntry('JUCETF1/HINCD_FF1.vb'),
      right_name: 'HINCD_FU1.Vb',
      right_rel_path: 'JUCETU1/HINCD_FU1.Vb',
      fuzzy_score: 89,
    };

    expect(matchesDiffFileFilter(paired, 'HINCD_FU1', 'name')).toBe(true);
    expect(matchesDiffFileFilter(paired, 'JUCETU1', 'path')).toBe(true);
  });
});
