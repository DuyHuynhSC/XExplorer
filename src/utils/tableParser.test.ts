import { describe, expect, it } from 'vitest';
import { parseDelimitedText } from './tableParser';

describe('parseDelimitedText', () => {
  it('parses standard CSV with quoted commas and escaped quotes', () => {
    const csv = 'name,note,price\n"Alice, A.","Says ""Hi""",100\nBob,Simple,200\n';
    const res = parseDelimitedText(csv);
    expect(res.delimiter).toBe(',');
    expect(res.totalRows).toBe(3);
    expect(res.truncated).toBe(false);
    expect(res.rows[0]).toEqual(['name', 'note', 'price']);
    expect(res.rows[1]).toEqual(['Alice, A.', 'Says "Hi"', '100']);
    expect(res.rows[2]).toEqual(['Bob', 'Simple', '200']);
  });

  it('parses TSV when tab delimiter is preferred', () => {
    const tsv = 'col1\tcol2\nval1\tval2';
    const res = parseDelimitedText(tsv, '\t');
    expect(res.delimiter).toBe('\t');
    expect(res.rows).toEqual([
      ['col1', 'col2'],
      ['val1', 'val2'],
    ]);
  });

  it('auto-detects semicolon-delimited CSV when no comma exists on header', () => {
    const csv = 'id;title;qty\n1;Widget;5';
    const res = parseDelimitedText(csv);
    expect(res.delimiter).toBe(';');
    expect(res.rows[1]).toEqual(['1', 'Widget', '5']);
  });

  it('truncates rows beyond maxRows while keeping totalRows count', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `r${i},v${i}`).join('\n');
    const res = parseDelimitedText(lines, ',', 5);
    expect(res.rows).toHaveLength(5);
    expect(res.totalRows).toBe(12);
    expect(res.truncated).toBe(true);
  });
});
