import { describe, expect, it } from 'vitest';
import {
  computeBatchRenamePreview,
  DEFAULT_BATCH_RENAME_OPTIONS,
} from './batchRename';

describe('batchRename', () => {
  it('supports find/replace, prefix/suffix, numbering, and preserves extensions', () => {
    const paths = ['C:\\Photos\\img_a.jpg', 'C:\\Photos\\img_b.jpg'];
    const res = computeBatchRenamePreview(paths, {
      ...DEFAULT_BATCH_RENAME_OPTIONS,
      find: 'img_',
      replace: 'photo_',
      prefix: '2026_',
      numbering: 'suffix',
      startNumber: 1,
      step: 2,
      padLength: 3,
      caseMode: 'upper',
    });

    expect(res.hasErrors).toBe(false);
    expect(res.rows.map((r) => r.newName)).toEqual([
      '2026_PHOTO_A_001.jpg',
      '2026_PHOTO_B_003.jpg',
    ]);
  });

  it('supports regex replace and reports invalid regex cleanly', () => {
    const paths = ['D:\\Docs\\report-2025-v1.pdf'];
    const ok = computeBatchRenamePreview(paths, {
      ...DEFAULT_BATCH_RENAME_OPTIONS,
      find: '-\\d{4}-',
      replace: '_FINAL_',
      useRegex: true,
    });
    expect(ok.regexError).toBeNull();
    expect(ok.rows[0].newName).toBe('report_FINAL_v1.pdf');

    const bad = computeBatchRenamePreview(paths, {
      ...DEFAULT_BATCH_RENAME_OPTIONS,
      find: '[unclosed',
      useRegex: true,
    });
    expect(bad.regexError).toBeTruthy();
    expect(bad.hasErrors).toBe(true);
  });

  it('detects duplicate collisions and invalid Windows characters', () => {
    const res = computeBatchRenamePreview(
      ['C:\\Test\\a.txt', 'C:\\Test\\b.txt'],
      {
        ...DEFAULT_BATCH_RENAME_OPTIONS,
        find: '^(a|b)$',
        replace: 'same',
        useRegex: true,
      },
    );
    expect(res.hasErrors).toBe(true);
    expect(res.rows[0].error).toContain('Trùng tên');
    expect(res.rows[1].error).toContain('Trùng tên');

    const badChar = computeBatchRenamePreview(['C:\\Test\\a.txt'], {
      ...DEFAULT_BATCH_RENAME_OPTIONS,
      prefix: 'bad:name_',
    });
    expect(badChar.hasErrors).toBe(true);
    expect(badChar.rows[0].error).toContain('ký tự không hợp lệ');
  });
});
