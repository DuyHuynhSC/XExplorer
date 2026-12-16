export interface ParsedTable {
  rows: string[][];
  totalRows: number;
  truncated: boolean;
  delimiter: string;
}

function detectDelimiter(text: string, preferred?: ',' | '\t'): string {
  if (preferred === '\t') return '\t';
  const firstBreak = text.search(/\r?\n/);
  const firstLine = firstBreak >= 0 ? text.slice(0, firstBreak) : text;
  if (firstLine.includes(';') && !firstLine.includes(',')) {
    return ';';
  }
  return preferred ?? ',';
}

export function parseDelimitedText(
  text: string,
  preferredDelimiter?: ',' | '\t',
  maxRows = 500,
): ParsedTable {
  const cleaned = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const delimiter = detectDelimiter(cleaned, preferredDelimiter);

  if (!cleaned) {
    return { rows: [], totalRows: 0, truncated: false, delimiter };
  }

  const rows: string[][] = [];
  let totalRows = 0;
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const pushRowIfNonEmpty = (row: string[]) => {
    if (row.length === 1 && row[0] === '' && totalRows > 0) {
      return;
    }
    totalRows += 1;
    if (rows.length < maxRows) {
      rows.push(row);
    }
  };

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"' && currentField.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentField);
      pushRowIfNonEmpty(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      pushRowIfNonEmpty(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    pushRowIfNonEmpty(currentRow);
  }

  return {
    rows,
    totalRows,
    truncated: totalRows > maxRows,
    delimiter,
  };
}
