import { getBaseName, getParentPath } from './format';

export type RenameCaseMode = 'none' | 'lower' | 'upper' | 'title';
export type NumberingPosition = 'none' | 'prefix' | 'suffix';

export interface BatchRenameOptions {
  find: string;
  replace: string;
  useRegex: boolean;
  caseSensitive: boolean;
  prefix: string;
  suffix: string;
  numbering: NumberingPosition;
  startNumber: number;
  step: number;
  padLength: number;
  numberSeparator: string;
  caseMode: RenameCaseMode;
  applyToExtension: boolean;
}

export const DEFAULT_BATCH_RENAME_OPTIONS: BatchRenameOptions = {
  find: '',
  replace: '',
  useRegex: false,
  caseSensitive: false,
  prefix: '',
  suffix: '',
  numbering: 'none',
  startNumber: 1,
  step: 1,
  padLength: 3,
  numberSeparator: '_',
  caseMode: 'none',
  applyToExtension: false,
};

export interface BatchRenamePreviewRow {
  oldPath: string;
  oldName: string;
  newName: string;
  changed: boolean;
  error: string | null;
}

const INVALID_WIN_CHARS = /[<>:"/\\|?*\x00-\x1f]/;

function toTitleCase(input: string): string {
  return input.replace(/\S+/g, (word) => {
    if (!word) return word;
    return word[0].toUpperCase() + word.slice(1).toLowerCase();
  });
}

function applyCaseTransform(input: string, mode: RenameCaseMode): string {
  switch (mode) {
    case 'lower':
      return input.toLowerCase();
    case 'upper':
      return input.toUpperCase();
    case 'title':
      return toTitleCase(input);
    default:
      return input;
  }
}

export function computeBatchRenamePreview(
  paths: string[],
  options: BatchRenameOptions,
): { rows: BatchRenamePreviewRow[]; regexError: string | null; hasErrors: boolean } {
  let regex: RegExp | null = null;
  let regexError: string | null = null;

  if (options.find && options.useRegex) {
    try {
      regex = new RegExp(options.find, options.caseSensitive ? 'g' : 'gi');
    } catch (err) {
      regexError = err instanceof Error ? err.message : String(err);
    }
  } else if (options.find && !options.useRegex) {
    const escaped = options.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    regex = new RegExp(escaped, options.caseSensitive ? 'g' : 'gi');
  }

  const rows: BatchRenamePreviewRow[] = paths.map((oldPath, idx) => {
    const oldName = getBaseName(oldPath);
    const dotIdx = oldName.lastIndexOf('.');
    const hasExt = dotIdx > 0;
    const rawStem = hasExt ? oldName.slice(0, dotIdx) : oldName;
    const rawExt = hasExt ? oldName.slice(dotIdx) : '';

    let stem = rawStem;
    let ext = rawExt;

    if (regex) {
      if (options.applyToExtension) {
        const replacedFull = oldName.replace(regex, options.replace);
        const newDot = replacedFull.lastIndexOf('.');
        if (newDot > 0) {
          stem = replacedFull.slice(0, newDot);
          ext = replacedFull.slice(newDot);
        } else {
          stem = replacedFull;
          ext = '';
        }
      } else {
        stem = stem.replace(regex, options.replace);
      }
    }

    stem = `${options.prefix}${stem}${options.suffix}`;

    if (options.numbering !== 'none') {
      const numVal = options.startNumber + idx * options.step;
      const padded = String(Math.max(0, numVal)).padStart(
        Math.max(1, options.padLength),
        '0',
      );
      if (options.numbering === 'prefix') {
        stem = `${padded}${options.numberSeparator}${stem}`;
      } else {
        stem = `${stem}${options.numberSeparator}${padded}`;
      }
    }

    stem = applyCaseTransform(stem, options.caseMode);
    if (options.applyToExtension && ext) {
      ext = applyCaseTransform(ext, options.caseMode);
    }

    const newName = `${stem}${ext}`.trim();
    let error: string | null = null;
    if (!newName) {
      error = 'Tên mới không được để trống';
    } else if (INVALID_WIN_CHARS.test(newName)) {
      error = 'Chứa ký tự không hợp lệ (< > : " / \\ | ? *)';
    }

    return {
      oldPath,
      oldName,
      newName,
      changed: newName !== oldName,
      error,
    };
  });

  // Detect duplicate target names within the same parent directory (case-insensitive)
  const seenPerParent = new Map<string, number[]>();
  rows.forEach((row, idx) => {
    const parent = (getParentPath(row.oldPath) ?? '').toLowerCase();
    const key = `${parent}::${row.newName.toLowerCase()}`;
    const list = seenPerParent.get(key) ?? [];
    list.push(idx);
    seenPerParent.set(key, list);
  });

  for (const indices of seenPerParent.values()) {
    if (indices.length > 1) {
      for (const idx of indices) {
        if (!rows[idx].error) {
          rows[idx].error = 'Trùng tên đích trong cùng thư mục';
        }
      }
    }
  }

  const hasErrors = Boolean(regexError) || rows.some((r) => Boolean(r.error));
  return { rows, regexError, hasErrors };
}
