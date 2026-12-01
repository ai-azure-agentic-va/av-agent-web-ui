/**
 * The logic behind the details panel's data tables: whether an answer has a
 * table, what kind of values a column holds, how its rows sort, which rows a
 * filter keeps, and the table as CSV or TSV. Pure, so it is tested without a
 * DOM; the component is src/components/thread/data-table.tsx.
 */

export type ColumnKind = "number" | "date" | "text";
export type SortDirection = "ascending" | "descending";

/** One cell as the table reads it. */
export interface CellData {
  /** The cell's text, as the answer wrote it. */
  text: string;
  /** A timestamp's source value, from the `<time dateTime>` the cell holds. */
  dateTime?: string;
}

// What an answer writes for "no value". These sort last in either direction.
const EMPTY_RE = /^(?:|-|–|—|n\/a)$/i;
const isEmpty = (cell: CellData) => EMPTY_RE.test(cell.text.trim());

const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/**
 * The number a cell shows, or null: 1,234.5, -42, −7, $1,200, 12%. Thousands
 * separators must be in threes, so "1,23" stays text.
 */
export function parseNumber(text: string): number | null {
  const plain = text
    .trim()
    .replace(/^−/, "-")
    .replace(/^([+-]?)[$€£¥]/, "$1")
    .replace(/%$/, "")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
  return NUMBER_RE.test(plain) ? Number(plain) : null;
}

// A date a reader would recognise: 2026-11-30, 11/30/2026, Nov 30, 2026 or
// 30 Nov 2026. Date.parse alone takes "1" or "Run 7" for a date.
const DATE_RE =
  /\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}\/\d{2,4}|\b[a-z]{3,9}\.? \d{1,2},? \d{4}|\b\d{1,2} [a-z]{3,9}\.? \d{4}/i;

/** The time a cell shows, in ms since the epoch, or null. */
export function parseDate(cell: CellData): number | null {
  if (cell.dateTime) {
    const time = Date.parse(cell.dateTime);
    if (!Number.isNaN(time)) return time;
  }
  if (!DATE_RE.test(cell.text)) return null;
  const time = Date.parse(cell.text);
  return Number.isNaN(time) ? null : time;
}

/**
 * What a column holds, judged from every filled cell: numbers, dates, or text
 * when they are not all one or the other.
 */
export function columnKind(cells: CellData[]): ColumnKind {
  const filled = cells.filter((cell) => !isEmpty(cell));
  if (filled.length === 0) return "text";
  if (filled.every((cell) => parseNumber(cell.text) !== null)) return "number";
  if (filled.every((cell) => parseDate(cell) !== null)) return "date";
  return "text";
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

/**
 * The row order that sorts a column: the indices of `cells` in sorted order.
 * Numbers and dates compare by value, text with natural numbering ("INC-9"
 * before "INC-10"). Empty cells go last, and equal rows keep their order.
 */
export function sortOrder(
  cells: CellData[],
  kind: ColumnKind,
  direction: SortDirection,
): number[] {
  const factor = direction === "ascending" ? 1 : -1;
  // Each value is read once, not on every comparison.
  const keyed = cells.map((cell, index) => ({
    index,
    empty: isEmpty(cell),
    text: cell.text.trim(),
    value:
      kind === "number"
        ? (parseNumber(cell.text) ?? 0)
        : kind === "date"
          ? (parseDate(cell) ?? 0)
          : 0,
  }));
  keyed.sort((a, b) => {
    if (a.empty || b.empty) return Number(a.empty) - Number(b.empty);
    const order =
      kind === "text" ? collator.compare(a.text, b.text) : a.value - b.value;
    return factor * order;
  });
  return keyed.map((entry) => entry.index);
}

/** Whether a row holds every word of the filter, in any of its cells. */
export function rowMatches(texts: string[], query: string): boolean {
  const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const row = texts.join("\n").toLocaleLowerCase();
  return terms.every((term) => row.includes(term));
}

// A spreadsheet runs a cell that starts with one of these as a formula, and an
// answer's tables carry text from tickets and logs. Such a cell is written
// with a leading apostrophe, unless it is a plain number like -42.
function guardFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) && parseNumber(text) === null
    ? `'${text}`
    : text;
}

/** Rows (the header first) as CSV, for a spreadsheet: RFC 4180, CRLF. */
export function toCsv(rows: string[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const value = guardFormula(cell);
          return /[",\r\n]|^\s|\s$/.test(value)
            ? `"${value.replace(/"/g, '""')}"`
            : value;
        })
        .join(","),
    )
    .join("\r\n");
}

/** Rows (the header first) as TSV, which pastes into a sheet as columns. */
export function toTsv(rows: string[][]): string {
  return rows
    .map((row) => row.map((cell) => cell.replace(/[\t\r\n]+/g, " ")).join("\t"))
    .join("\n");
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const DELIMITER_CELL_RE = /^\s*:?-+:?\s*$/;

function rowCells(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/);
}

/**
 * Whether markdown holds a GFM table: a header row, then a delimiter row
 * (| --- | :---: |) with as many cells, outside fenced code.
 */
export function hasMarkdownTable(source: string): boolean {
  let fence: string | null = null;
  let previous = "";
  for (const line of source.split("\n")) {
    const marker = FENCE_RE.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
        fence = null;
      }
      previous = "";
      continue;
    }
    if (marker) {
      fence = marker;
      previous = "";
      continue;
    }
    if (line.includes("|") && previous.includes("|")) {
      const cells = rowCells(line);
      if (
        cells.every((cell) => DELIMITER_CELL_RE.test(cell)) &&
        cells.length === rowCells(previous).length
      ) {
        return true;
      }
    }
    previous = line;
  }
  return false;
}
