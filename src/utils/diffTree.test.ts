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
  left_size = 100,
  right_size = 100,
  left_modified_ms = 1000,
  right_modified_ms = 1000,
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
    left_size: status === 'right_only' ? null : left_size,
    right_size: status === 'left_only' ? null : right_size,
    left_modified_ms: status === 'right_only' ? null : left_modified_ms,
    right_modified_ms: status === 'left_only' ? null : right_modified_ms,
  };
}

describe('diffTree utilities', () => {
  it('builds nested folder tree sorted A-Z with folder sizes and timestamps', () => {
    const entries = [
      makeEntry('readme.txt', 'identical'),
      makeEntry('src/app.ts', 'modified', 200, 350, 2000, 3000),
      makeEntry('src/nested/only_l.ts', 'left_only', 50, 0, 2500, 0),
      makeEntry('docs/guide.md', 'identical', 120, 120, 1500, 1500),
    ];

    const tree = buildDiffTree(entries);
    expect(tree.map((n) => n.name)).toEqual(['docs', 'src', 'readme.txt']);

    const docs = tree[0];
    if (docs.kind === 'folder') {
      expect(docs.status).toBe('identical');
      expect(docs.hasLeft).toBe(true);
      expect(docs.hasRight).toBe(true);
      expect(docs.leftSize).toBe(120);
      expect(docs.rightSize).toBe(120);
    }

    const src = tree[1];
    expect(src.kind).toBe('folder');
    if (src.kind === 'folder') {
      expect(src.status).toBe('modified');
      expect(src.hasLeft).toBe(true);
      expect(src.hasRight).toBe(true);
      expect(src.leftSize).toBe(250);
      expect(src.rightSize).toBe(350);
      expect(src.leftModifiedMs).toBe(2500);
      expect(src.rightModifiedMs).toBe(3000);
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
  });

  it('flattens tree respecting expandedFolders and collects changed paths', () => {
    const entries = [
      makeEntry('src/a.ts', 'modified'),
      makeEntry('docs/b.md', 'identical'),
    ];
    const tree = buildDiffTree(entries);
    expect(collectAllFolderPaths(tree)).toEqual(['docs', 'src']);
    expect(collectChangedFolderPaths(tree)).toEqual(['src']);

    const collapsed = flattenDiffTree(tree, new Set());
    expect(collapsed.map((r) => r.node.name)).toEqual(['docs', 'src']);

    const expanded = flattenDiffTree(tree, new Set(['src']));
    expect(expanded.map((r) => `${r.depth}:${r.node.name}`)).toEqual([
      '0:docs',
      '0:src',
      '1:a.ts',
    ]);
  });
});
