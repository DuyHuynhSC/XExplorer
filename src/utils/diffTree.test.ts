import { describe, expect, it } from 'vitest';
import type { FolderDiffEntry } from '../types/explorer';
import {
  buildDiffTree,
  collectAllFolderPaths,
  collectChangedFolderPaths,
  flattenDiffTree,
} from './diffTree';

function makeEntry(
  rel_path: string,
  status: FolderDiffEntry['status'],
): FolderDiffEntry {
  const parts = rel_path.split('/');
  const name = parts[parts.length - 1];
  const dot = name.lastIndexOf('.');
  return {
    rel_path,
    name,
    extension: dot >= 0 ? name.slice(dot + 1) : '',
    status,
    left_path: status === 'right_only' ? null : `L:\\${rel_path}`,
    right_path: status === 'left_only' ? null : `R:\\${rel_path}`,
    left_size: 100,
    right_size: 100,
    left_modified_ms: 1000,
    right_modified_ms: 1000,
  };
}

describe('diffTree utilities', () => {
  it('builds nested folder tree with aggregated statuses and sorts folders first', () => {
    const entries = [
      makeEntry('readme.txt', 'identical'),
      makeEntry('src/app.ts', 'modified'),
      makeEntry('src/nested/only_l.ts', 'left_only'),
      makeEntry('docs/guide.md', 'identical'),
    ];

    const tree = buildDiffTree(entries);
    expect(tree.map((n) => n.name)).toEqual(['src', 'docs', 'readme.txt']);

    const src = tree[0];
    expect(src.kind).toBe('folder');
    if (src.kind === 'folder') {
      expect(src.status).toBe('modified');
      expect(src.counts).toEqual({
        total: 2,
        modified: 1,
        left_only: 1,
        right_only: 0,
        identical: 0,
      });
      expect(new Set(src.descendantRelPaths)).toEqual(
        new Set(['src/nested/only_l.ts', 'src/app.ts']),
      );
    }

    const docs = tree[1];
    if (docs.kind === 'folder') {
      expect(docs.status).toBe('identical');
    }
  });

  it('flattens tree respecting expandedFolders and collects changed paths', () => {
    const entries = [
      makeEntry('src/a.ts', 'modified'),
      makeEntry('docs/b.md', 'identical'),
    ];
    const tree = buildDiffTree(entries);
    expect(collectAllFolderPaths(tree)).toEqual(['src', 'docs']);
    expect(collectChangedFolderPaths(tree)).toEqual(['src']);

    const collapsed = flattenDiffTree(tree, new Set());
    expect(collapsed.map((r) => r.node.name)).toEqual(['src', 'docs']);

    const expanded = flattenDiffTree(tree, new Set(['src']));
    expect(expanded.map((r) => `${r.depth}:${r.node.name}`)).toEqual([
      '0:src',
      '1:a.ts',
      '0:docs',
    ]);
  });
});
