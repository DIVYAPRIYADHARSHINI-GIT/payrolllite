// A small CSV reader and writer (RFC 4180): quoted values, doubled quotes, commas and line breaks
// inside quotes, CRLF or LF line ends and an optional byte-order mark.

export class CsvError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(message);
    this.name = 'CsvError';
    this.line = line;
  }
}

export type CsvRow = {
  /** The line of the file on which this row starts (the first line is 1). */
  line: number;
  cells: string[];
};

const DELIMITERS = [',', ';', '\t'] as const;

/** Picks the separator used by the first line: comma, semicolon (some spreadsheet exports) or tab. */
export function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  let best: string = ',';
  let bestCount = 0;
  for (const delimiter of DELIMITERS) {
    let count = 0;
    let inQuotes = false;
    for (const ch of firstLine) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === delimiter && !inQuotes) count++;
    }
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

/** Reads CSV text into rows. Rows in which every value is blank are skipped. */
export function parseCsv(input: string, delimiter: string = detectDelimiter(input)): CsvRow[] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let value = '';
  let inQuotes = false;
  let quoteLine = 0;
  let line = 1;
  let rowLine = 1;

  const endRow = () => {
    cells.push(value);
    if (cells.some((cell) => cell.trim() !== '')) rows.push({ line: rowLine, cells: cells.map((cell) => cell.trim()) });
    cells = [];
    value = '';
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line++;
        value += ch;
      }
      continue;
    }
    if (ch === '"' && value.trim() === '') {
      inQuotes = true;
      quoteLine = line;
      value = '';
    } else if (ch === delimiter) {
      cells.push(value);
      value = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
      line++;
      rowLine = line;
    } else {
      value += ch;
    }
  }
  if (inQuotes) throw new CsvError(`Line ${quoteLine}: a value starts with a double quote that is never closed.`, quoteLine);
  if (value !== '' || cells.length > 0) endRow();
  return rows;
}

/**
 * Makes text safe to open in a spreadsheet: a value that starts like a formula (=, +, -, @) is
 * prefixed with an apostrophe so the spreadsheet shows it as text instead of running it.
 */
export function safeCell(text: string): string {
  // A plain number such as -12.50 starts with a minus sign but is not a formula.
  if (/^-?\d+(\.\d+)?$/.test(text)) return text;
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function quote(value: string): string {
  return /[",;\r\n\t]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Writes rows as CSV text with CRLF line ends. Text is made spreadsheet-safe; numbers are written as they are. */
export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          if (cell === null || cell === undefined) return '';
          if (typeof cell === 'number') return String(cell);
          return quote(safeCell(cell));
        })
        .join(','),
    )
    .join('\r\n')
    .concat('\r\n');
}

/** The byte-order mark that makes spreadsheet programs read a CSV file as UTF-8. */
export const CSV_BOM = '\uFEFF';
