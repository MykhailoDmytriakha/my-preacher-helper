/**
 * THE WIDTH OF EACH COLUMN OF A WORD TABLE, in twips (1/1440 inch), laid out the way a browser lays out a table whose
 * width is given (CSS 2.1 §17.5.2.2, automatic layout): a column needs at least its longest word and would like its
 * longest line; the width between the two is shared in proportion to what each column would still like. A merged cell
 * that needs more than the columns it covers widens them evenly.
 *
 * Word could size a table by itself, but other readers do not: Quick Look on a Mac and Files on an iPad draw a table by
 * its declared column widths (the owner's sermon, 17.12: with no real widths its columns came out one letter wide). So the
 * export declares them, and every reader draws the same table.
 */

/** About the width of one letter of the body text (12 pt serif), in twips, a little generous: a word that does not fit breaks. */
export const WORD_LETTER_TWIPS = 125;
/** A cell's left and right padding together, as the export sets them (100 twips each side), plus its border. */
export const WORD_CELL_PADDING_TWIPS = 220;
/** One word may claim at most this share of the table: a long unbroken string must not squeeze its neighbours to nothing. */
const WIDEST_WORD_SHARE = 0.6;
/** The largest spans HTML reads (the table processing model): a larger number counts as this. */
const MAX_COLUMN_SPAN = 1000;
const MAX_ROW_SPAN = 65534;

export interface WordTableCellText {
  /** The words the cell shows; a line break where the cell breaks its line. */
  text: string;
  columnSpan?: number;
  rowSpan?: number;
}

/** A span as a browser reads it: a whole number from 1 up to the HTML limit («2.5» is 2, nonsense is 1). */
const spanOf = (value: number | undefined, most: number): number => {
  const whole = Math.floor(Number(value ?? 1));
  return Number.isFinite(whole) && whole > 1 ? Math.min(whole, most) : 1;
};
export const wordColumnSpan = (cell: Pick<WordTableCellText, 'columnSpan'>) => spanOf(cell.columnSpan, MAX_COLUMN_SPAN);
export const wordRowSpan = (cell: Pick<WordTableCellText, 'rowSpan'>) => spanOf(cell.rowSpan, MAX_ROW_SPAN);

interface WordTableGrid {
  columns: number;
  /** Where each cell of each row starts. */
  starts: number[][];
  /** The columns each row leaves empty at its end — neither its own cells nor a cell above spanning into it. */
  gaps: number[][];
}

/**
 * Where each cell of each row stands in the table's grid. A cell spanning rows keeps its columns in the rows below it, as
 * the Word table builder (`docx`) does: it inserts a continuation there by column number, and at the end of a row too
 * short to reach that column — so a short row is to be filled up to the table's width (`gaps`) before it is built.
 */
export function wordTableGrid(rows: ReadonlyArray<ReadonlyArray<WordTableCellText>>): WordTableGrid {
  let covered = new Map<number, number>();
  const ends: number[] = [];
  const coveredPerRow: Set<number>[] = [];
  const starts = rows.map((row) => {
    const takenFromAbove = new Set(covered.keys());
    coveredPerRow.push(takenFromAbove);
    const next = new Map<number, number>();
    for (const [column, left] of covered) if (left > 1) next.set(column, left - 1);
    let column = 0;
    const rowStarts = row.map((cell) => {
      while (takenFromAbove.has(column)) column += 1;
      const start = column;
      const span = wordColumnSpan(cell);
      const down = wordRowSpan(cell);
      for (let offset = 0; offset < span; offset += 1) if (down > 1) next.set(start + offset, down - 1);
      column += span;
      return start;
    });
    ends.push(column);
    covered = next;
    return rowStarts;
  });
  const columns = coveredPerRow.reduce(
    (widest, set) => [...set].reduce((most, column) => Math.max(most, column + 1), widest),
    ends.reduce((widest, end) => Math.max(widest, end), 0),
  );
  const gaps = ends.map((end, rowIndex) => {
    const free: number[] = [];
    for (let column = end; column < columns; column += 1) if (!coveredPerRow[rowIndex].has(column)) free.push(column);
    return free;
  });
  return { columns, starts, gaps };
}

interface ColumnNeed {
  /** The longest word, with the cell's padding: narrower than this the word breaks. */
  least: number;
  /** The longest line, with the padding: wider than this nothing in the column gains. */
  most: number;
  /** Some cell over it shows words. */
  filled: boolean;
}

const letters = (text: string) => Array.from(text).length;
const longest = (parts: string[]) => parts.reduce((widest, part) => Math.max(widest, letters(part)), 0);
const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

/** What one cell asks of the columns it stands on: its longest word and its longest line, in twips with padding. */
function cellNeed(text: string, available: number): { least: number; most: number } | null {
  const lines = text.split('\n');
  const line = longest(lines);
  if (!line) return null;
  const word = longest(lines.flatMap(each => each.split(/\s+/)));
  const least = Math.min(word * WORD_LETTER_TWIPS + WORD_CELL_PADDING_TWIPS, available * WIDEST_WORD_SHARE);
  return { least, most: Math.max(least, line * WORD_LETTER_TWIPS + WORD_CELL_PADDING_TWIPS) };
}

/** The columns' widths in twips, summing exactly to `available` (rounded to whole twips). */
export function wordTableColumnWidths(rows: ReadonlyArray<ReadonlyArray<WordTableCellText>>, available: number): number[] {
  const { columns, starts } = wordTableGrid(rows);
  if (columns === 0) return [];
  const needs: ColumnNeed[] = Array.from({ length: columns }, () => ({ least: WORD_CELL_PADDING_TWIPS, most: WORD_CELL_PADDING_TWIPS, filled: false }));
  const merged: { start: number; span: number; least: number; most: number }[] = [];
  rows.forEach((row, rowIndex) => row.forEach((cell, cellIndex) => {
    const need = cellNeed(cell.text, available);
    if (!need) return;
    const start = starts[rowIndex][cellIndex];
    const span = Math.min(wordColumnSpan(cell), columns - start);
    if (span > 1) {
      merged.push({ start, span, ...need });
      return;
    }
    const column = needs[start];
    column.filled = true;
    column.least = Math.max(column.least, need.least);
    column.most = Math.max(column.most, need.most);
  }));
  // A merged cell second, as a browser does: what it needs beyond its columns is spread over them evenly.
  for (const cell of merged) {
    const covered = needs.slice(cell.start, cell.start + cell.span);
    covered.forEach(column => { column.filled = true; });
    const leastShort = cell.least - total(covered.map(column => column.least));
    const mostShort = cell.most - total(covered.map(column => column.most));
    covered.forEach((column) => {
      if (leastShort > 0) column.least += leastShort / cell.span;
      if (mostShort > 0) column.most += mostShort / cell.span;
      column.most = Math.max(column.most, column.least);
    });
  }

  const least = total(needs.map(need => need.least));
  const most = total(needs.map(need => need.most));
  let widths: number[];
  if (most <= available) {
    // Everything fits on its line: the room left goes to the columns with words, in proportion to their lines.
    const room = available - most;
    const filledMost = total(needs.map(need => (need.filled ? need.most : 0)));
    widths = filledMost
      ? needs.map(need => need.most + (need.filled ? room * need.most / filledMost : 0))
      : needs.map(() => available / columns);
  } else if (least >= available) {
    // Not even the longest words fit: every column gives up the same share.
    widths = needs.map(need => need.least * available / least);
  } else {
    const share = (available - least) / (most - least);
    widths = needs.map(need => need.least + (need.most - need.least) * share);
  }

  const rounded = widths.map(Math.floor);
  const widest = rounded.reduce((best, width, index) => (width > rounded[best] ? index : best), 0);
  rounded[widest] += available - total(rounded);
  return rounded;
}
