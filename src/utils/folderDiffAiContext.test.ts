import { describe, expect, it } from 'vitest';
import type {
  FileDiffResult,
  FolderDiffEntry,
  FolderDiffReport,
} from '../types/explorer';
import {
  buildFolderDiffAiMessages,
  formatFileDiffSnippet,
  selectEntriesForSnippet,
} from './folderDiffAiContext';

function makeEntry(overrides: Partial<FolderDiffEntry> = {}): FolderDiffEntry {
  const rel = overrides.rel_path ?? 'src/index.ts';
  return {
    rel_path: rel,
    name: rel.split('/').pop() ?? rel,
    extension: rel.split('.').pop() ?? 'ts',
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

describe('selectEntriesForSnippet', () => {
  it('prioritizes checked entries, skips binaries and files > 256KB, sorts remaining by size', () => {
    const binEntry = makeEntry({ rel_path: 'assets/logo.png', extension: 'png', left_size: 100 });
    const hugeEntry = makeEntry({ rel_path: 'data/dump.json', extension: 'json', left_size: 300_000 });
    const smallMod = makeEntry({ rel_path: 'src/small.ts', left_size: 200, right_size: 220 });
    const medMod = makeEntry({ rel_path: 'src/med.ts', left_size: 2000, right_size: 2200 });
    const checkedMod = makeEntry({ rel_path: 'src/checked.ts', left_size: 5000, right_size: 5200 });
    const identicalEntry = makeEntry({ rel_path: 'src/same.ts', status: 'identical', left_size: 50 });

    const all = [binEntry, hugeEntry, medMod, smallMod, checkedMod, identicalEntry];
    const picked = selectEntriesForSnippet(all, [checkedMod], 'overview', 2);

    expect(picked.map((e) => e.rel_path)).toEqual(['src/checked.ts', 'src/small.ts']);
  });

  it('includes single-side checked entries when mode is selected', () => {
    const leftOnly = makeEntry({
      rel_path: 'src/new.ts',
      status: 'left_only',
      right_path: null,
      right_size: null,
      left_size: 300,
    });
    const picked = selectEntriesForSnippet([leftOnly], [leftOnly], 'selected', 5);
    expect(picked.map((e) => e.rel_path)).toEqual(['src/new.ts']);
  });
});

describe('formatFileDiffSnippet', () => {
  it('extracts hunks with context lines and ... separators', () => {
    const res: FileDiffResult = {
      status: 'ok',
      message: null,
      left_size: 100,
      right_size: 100,
      stats: { added: 1, removed: 1, unchanged: 8, hunk_count: 2 },
      lines: [
        { kind: 'equal', left_line: 1, right_line: 1, text: 'line1\n' },
        { kind: 'removed', left_line: 2, right_line: null, text: 'old2\n' },
        { kind: 'equal', left_line: 3, right_line: 2, text: 'line3\n' },
        { kind: 'equal', left_line: 4, right_line: 3, text: 'line4\n' },
        { kind: 'equal', left_line: 5, right_line: 4, text: 'line5\n' },
        { kind: 'equal', left_line: 6, right_line: 5, text: 'line6\n' },
        { kind: 'equal', left_line: 7, right_line: 6, text: 'line7\n' },
        { kind: 'added', left_line: null, right_line: 7, text: 'new8\n' },
        { kind: 'equal', left_line: 8, right_line: 8, text: 'line9\n' },
      ],
    };

    const { snippet, truncated } = formatFileDiffSnippet(res, 2000, 1);
    expect(truncated).toBe(false);
    expect(snippet).toContain('  line1');
    expect(snippet).toContain('- old2');
    expect(snippet).toContain('...');
    expect(snippet).toContain('+ new8');
    expect(snippet).not.toContain('line5');
  });

  it('handles binary/too_large/identical and truncates long snippets', () => {
    const bin: FileDiffResult = {
      status: 'binary',
      message: 'binary file',
      left_size: 10,
      right_size: 10,
      stats: { added: 0, removed: 0, unchanged: 0, hunk_count: 0 },
      lines: [],
    };
    expect(formatFileDiffSnippet(bin).snippet).toContain('binary');

    const identical: FileDiffResult = {
      ...bin,
      status: 'identical',
      message: null,
    };
    expect(formatFileDiffSnippet(identical).snippet).toContain('giống nhau');

    const longOk: FileDiffResult = {
      status: 'ok',
      message: null,
      left_size: 500,
      right_size: 500,
      stats: { added: 1, removed: 0, unchanged: 0, hunk_count: 1 },
      lines: [{ kind: 'added', left_line: null, right_line: 1, text: 'A'.repeat(200) }],
    };
    const truncatedRes = formatFileDiffSnippet(longOk, 80, 1);
    expect(truncatedRes.truncated).toBe(true);
    expect(truncatedRes.snippet).toContain('đã cắt bớt');
  });
});

describe('buildFolderDiffAiMessages', () => {
  const report: FolderDiffReport = {
    left_dir: 'C:\\Left',
    right_dir: 'C:\\Right',
    summary: {
      total: 3,
      modified: 1,
      left_only: 1,
      right_only: 0,
      identical: 1,
      duration_ms: 15,
    },
    entries: [
      makeEntry({ rel_path: 'src/app.ts', status: 'modified' }),
      makeEntry({ rel_path: 'src/extra.ts', status: 'left_only', right_path: null, right_size: null }),
      makeEntry({ rel_path: 'README.md', status: 'identical' }),
    ],
    cancelled: false,
  };

  it('builds overview, sync_risk, selected, single_file and custom messages', () => {
    const overviewMsgs = buildFolderDiffAiMessages({
      report,
      checkedEntries: [],
      mode: 'overview',
      snippets: [{ relPath: 'src/app.ts', status: 'modified', snippet: '+ const x = 1;', truncated: false }],
    });
    expect(overviewMsgs).toHaveLength(2);
    expect(overviewMsgs[0].role).toBe('system');
    expect(overviewMsgs[1].content).toContain('C:\\Left');
    expect(overviewMsgs[1].content).toContain('+ const x = 1;');

    const syncMsgs = buildFolderDiffAiMessages({
      report,
      checkedEntries: [],
      mode: 'sync_risk',
      snippets: [],
    });
    expect(syncMsgs[0].content).toContain('rủi ro đồng bộ');

    const singleMsgs = buildFolderDiffAiMessages({
      report,
      checkedEntries: [],
      mode: 'single_file',
      snippets: [{ relPath: 'src/app.ts', status: 'modified', snippet: '- a\n+ b', truncated: false }],
      singleFileTarget: { relPath: 'src/app.ts', leftPath: 'C:\\Left\\src\\app.ts', rightPath: 'C:\\Right\\src\\app.ts' },
    });
    expect(singleMsgs[1].content).toContain('SO SÁNH CẶP TỆP: src/app.ts');

    const customMsgs = buildFolderDiffAiMessages({
      report,
      checkedEntries: [],
      mode: 'custom',
      snippets: [],
      customPrompt: 'File nào nên giữ lại?',
      maxChars: 4000,
    });
    expect(customMsgs[1].content).toContain('File nào nên giữ lại?');
  });
});
