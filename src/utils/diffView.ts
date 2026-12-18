import type { DiffLine, FileDiffStats } from '../types/explorer';

export interface SideBySideRow {
  kind: 'equal' | 'change';
  hunkIndex: number | null;
  leftLine: number | null;
  leftText: string | null;
  leftType: 'equal' | 'removed' | 'empty';
  rightLine: number | null;
  rightText: string | null;
  rightType: 'equal' | 'added' | 'empty';
}

export interface InlineToken {
  text: string;
  changed: boolean;
}

export type CollapsibleRow<T> =
  | { type: 'row'; row: T; originalIndex: number }
  | { type: 'collapsed'; id: string; count: number; startIdx: number; endIdx: number };

export function buildSideBySideRows(lines: DiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let i = 0;
  let hunkCounter = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === 'equal') {
      rows.push({
        kind: 'equal',
        hunkIndex: null,
        leftLine: line.left_line,
        leftText: line.text,
        leftType: 'equal',
        rightLine: line.right_line,
        rightText: line.text,
        rightType: 'equal',
      });
      i += 1;
      continue;
    }

    const hunkIdx = hunkCounter++;
    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (i < lines.length && lines[i].kind !== 'equal') {
      if (lines[i].kind === 'removed') removed.push(lines[i]);
      else added.push(lines[i]);
      i += 1;
    }

    const maxLen = Math.max(removed.length, added.length);
    for (let k = 0; k < maxLen; k++) {
      const rem = removed[k];
      const add = added[k];
      rows.push({
        kind: 'change',
        hunkIndex: hunkIdx,
        leftLine: rem ? rem.left_line : null,
        leftText: rem ? rem.text : null,
        leftType: rem ? 'removed' : 'empty',
        rightLine: add ? add.right_line : null,
        rightText: add ? add.text : null,
        rightType: add ? 'added' : 'empty',
      });
    }
  }

  return rows;
}

function tokenizeLine(text: string): string[] {
  return text.match(/\w+|\s+|[^\w\s]+/g) ?? [];
}

export function computeInlineWordDiff(
  leftText: string,
  rightText: string,
): { left: InlineToken[]; right: InlineToken[] } {
  if (leftText.length > 500 || rightText.length > 500) {
    return {
      left: [{ text: leftText, changed: true }],
      right: [{ text: rightText, changed: true }],
    };
  }

  const a = tokenizeLine(leftText);
  const b = tokenizeLine(rightText);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const buildTokens = (tokens: string[]): InlineToken[] => {
    const out: InlineToken[] = [];
    const pushSeg = (str: string, changed: boolean) => {
      if (!str) return;
      const last = out[out.length - 1];
      if (last && last.changed === changed) {
        last.text += str;
      } else {
        out.push({ text: str, changed });
      }
    };
    const pText = tokens.slice(0, prefix).join('');
    const mText = tokens.slice(prefix, tokens.length - suffix).join('');
    const sText = tokens.slice(tokens.length - suffix).join('');
    pushSeg(pText, false);
    pushSeg(mText, true);
    pushSeg(sText, false);
    return out;
  };

  return {
    left: buildTokens(a),
    right: buildTokens(b),
  };
}

export function collapseEqualRows<T>(
  rows: T[],
  isEqual: (r: T) => boolean,
  contextLines = 3,
  expandedGroups?: Set<string>,
): CollapsibleRow<T>[] {
  if (rows.length === 0) return [];
  const keep = new Array<boolean>(rows.length).fill(false);

  for (let i = 0; i < rows.length; i++) {
    if (!isEqual(rows[i])) {
      const start = Math.max(0, i - contextLines);
      const end = Math.min(rows.length - 1, i + contextLines);
      for (let k = start; k <= end; k++) {
        keep[k] = true;
      }
    }
  }

  const result: CollapsibleRow<T>[] = [];
  let i = 0;
  while (i < rows.length) {
    if (keep[i]) {
      result.push({ type: 'row', row: rows[i], originalIndex: i });
      i += 1;
      continue;
    }

    const start = i;
    while (i < rows.length && !keep[i]) {
      i += 1;
    }
    const count = i - start;
    const groupId = `${start}-${i - 1}`;

    if (count <= 2 || expandedGroups?.has(groupId)) {
      for (let k = start; k < i; k++) {
        result.push({ type: 'row', row: rows[k], originalIndex: k });
      }
    } else {
      result.push({
        type: 'collapsed',
        id: groupId,
        count,
        startIdx: start,
        endIdx: i - 1,
      });
    }
  }

  return result;
}

export function applyHunkMerge(
  lines: DiffLine[],
  targetHunkIndex: number,
  direction: 'left_to_right' | 'right_to_left',
): DiffLine[] {
  const merged: DiffLine[] = [];
  let i = 0;
  let hunkCounter = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === 'equal') {
      merged.push({ ...line });
      i += 1;
      continue;
    }

    const currentHunk = hunkCounter++;
    const hunkLines: DiffLine[] = [];
    while (i < lines.length && lines[i].kind !== 'equal') {
      hunkLines.push(lines[i]);
      i += 1;
    }

    if (currentHunk !== targetHunkIndex) {
      for (const hl of hunkLines) {
        merged.push({ ...hl });
      }
      continue;
    }

    for (const hl of hunkLines) {
      if (direction === 'left_to_right') {
        if (hl.kind === 'removed') {
          merged.push({
            kind: 'equal',
            left_line: hl.left_line,
            right_line: hl.left_line,
            text: hl.text,
          });
        }
      } else {
        if (hl.kind === 'added') {
          merged.push({
            kind: 'equal',
            left_line: hl.right_line,
            right_line: hl.right_line,
            text: hl.text,
          });
        }
      }
    }
  }

  let leftNum = 1;
  let rightNum = 1;
  return merged.map((l) => {
    if (l.kind === 'equal') {
      return {
        ...l,
        left_line: leftNum++,
        right_line: rightNum++,
      };
    }
    if (l.kind === 'removed') {
      return {
        ...l,
        left_line: leftNum++,
        right_line: null,
      };
    }
    return {
      ...l,
      left_line: null,
      right_line: rightNum++,
    };
  });
}

export function computeDiffStatsFromLines(lines: DiffLine[]): FileDiffStats {
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  let hunk_count = 0;
  let inHunk = false;

  for (const l of lines) {
    if (l.kind === 'equal') {
      unchanged += 1;
      inHunk = false;
    } else {
      if (l.kind === 'added') added += 1;
      else if (l.kind === 'removed') removed += 1;
      if (!inHunk) {
        hunk_count += 1;
        inHunk = true;
      }
    }
  }

  return { added, removed, unchanged, hunk_count };
}

export function extractSideTextFromLines(
  lines: DiffLine[],
  side: 'left' | 'right',
): string {
  const out: string[] = [];
  for (const l of lines) {
    if (l.kind === 'equal') {
      out.push(l.text);
    } else if (side === 'left' && l.kind === 'removed') {
      out.push(l.text);
    } else if (side === 'right' && l.kind === 'added') {
      out.push(l.text);
    }
  }
  return out.join('\n');
}

export function formatWhitespaceText(text: string, showWhitespace: boolean): string {
  if (!showWhitespace) return text;
  return text.replace(/[\t ]/g, (ch) => (ch === '\t' ? '→   ' : '·'));
}

export function formatWhitespaceTokens(
  tokens: InlineToken[],
  showWhitespace: boolean,
): InlineToken[] {
  if (!showWhitespace) return tokens;
  return tokens.map((tok) => ({
    ...tok,
    text: formatWhitespaceText(tok.text, true),
  }));
}
