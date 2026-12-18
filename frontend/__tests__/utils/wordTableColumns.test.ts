import { WORD_CELL_PADDING_TWIPS, WORD_LETTER_TWIPS, wordTableColumnWidths, wordTableGrid } from '../../utils/wordTableColumns';

const cell = (text: string, more: { columnSpan?: number; rowSpan?: number } = {}) => ({ text, ...more });
const sum = (widths: number[]) => widths.reduce((total, width) => total + width, 0);

// BUG-20261121-word-html-table-flattened, the owner's check 17.12: a table's columns must come out of the export with real widths.
describe('wordTableColumnWidths — a Word table laid out as a browser lays out a table of a given width', () => {
  const owner = [
    [cell(''), cell(''), cell('Братьям'), cell('Сёстрам')],
    [cell(''), cell('Порядок'), cell('1 Кор. 11:3: «всякому мужу глава Христос» — пример Иосифа'), cell('Еф. 5:22: «повинуйтесь своим мужьям, как Господу»')],
    [cell(''), cell('Обязанности'), cell('Еф. 5:25: «любите своих жён, как и Христос возлюбил Церковь»;'), cell('Еф 5:22: "Жены, повинуйтесь своим мужьям, как Господу,"')],
  ];

  it('fills exactly the width it is given, in whole twips', () => {
    const widths = wordTableColumnWidths(owner, 7122);
    expect(widths).toHaveLength(4);
    expect(sum(widths)).toBe(7122);
    widths.forEach(width => expect(Number.isInteger(width)).toBe(true));
  });

  it('keeps an empty column narrow and gives each column at least its longest word', () => {
    const [empty, names, brothers, sisters] = wordTableColumnWidths(owner, 7122);
    expect(empty).toBe(WORD_CELL_PADDING_TWIPS);
    expect(names).toBeGreaterThanOrEqual('Обязанности'.length * WORD_LETTER_TWIPS + WORD_CELL_PADDING_TWIPS);
    expect(brothers).toBeGreaterThan(names);
    expect(sisters).toBeGreaterThan(names);
  });

  it('gives short columns their whole line and shares the room left among the columns with words', () => {
    const widths = wordTableColumnWidths([[cell('A'), cell('Bb')]], 6000);
    expect(sum(widths)).toBe(6000);
    expect(widths[1]).toBeGreaterThan(widths[0]);
  });

  it('shares the width in proportion to the longest words when not even they fit', () => {
    const widths = wordTableColumnWidths([[cell('a'.repeat(40)), cell('b'.repeat(40))]], 4000);
    expect(widths).toEqual([2000, 2000]);
  });

  it('shares an even width among the columns of a table with no words', () => {
    expect(wordTableColumnWidths([[cell(''), cell('')]], 1000)).toEqual([500, 500]);
    expect(wordTableColumnWidths([], 1000)).toEqual([]);
  });

  it('places the cells of a row below a cell spanning rows after the column it keeps', () => {
    const rows = [[cell('A', { rowSpan: 2 }), cell('B')], [cell('C')], [cell('Wide', { columnSpan: 2 })]];
    expect(wordTableGrid(rows)).toEqual({ columns: 2, starts: [[0, 1], [1], [0]], gaps: [[], [], []] });
    const widths = wordTableColumnWidths(rows, 3000);
    expect(sum(widths)).toBe(3000);
  });

  // Codex review, 17.12 — the edges that broke or squeezed the first version.
  it('reads spans as a browser does: «2.5» is 2, a span past the HTML limit is the limit, and nothing throws', () => {
    expect(wordTableGrid([[cell('A', { columnSpan: 2.5 }), cell('B')]]).starts).toEqual([[0, 2]]);
    const huge = wordTableColumnWidths([[cell('A', { columnSpan: 150000 }), cell('B')]], 7000);
    expect(huge).toHaveLength(1001);
    expect(sum(huge)).toBe(7000);
  });

  it('names the columns a short row leaves empty, beside a cell spanning rows from above', () => {
    const rows = [[cell('A'), cell('B'), cell('C', { rowSpan: 3 })], [cell('D')], [cell('E'), cell('F')]];
    const grid = wordTableGrid(rows);
    expect(grid.columns).toBe(3);
    expect(grid.gaps).toEqual([[], [1], []]);
  });

  it('does not let one long unbroken string squeeze its neighbours below their words', () => {
    const [left, long, right] = wordTableColumnWidths([[cell('X'), cell('y'.repeat(1000)), cell('Normal')]], 7122);
    expect(left).toBeGreaterThanOrEqual(WORD_LETTER_TWIPS + WORD_CELL_PADDING_TWIPS);
    expect(right).toBeGreaterThanOrEqual('Normal'.length * WORD_LETTER_TWIPS + WORD_CELL_PADDING_TWIPS);
    expect(long).toBeLessThan(7122);
  });

  it('widens the columns under a merged cell to its longest word', () => {
    const merged = 'Объединённая';
    const widths = wordTableColumnWidths([[cell(merged, { columnSpan: 2 }), cell('c')], [cell(''), cell(''), cell('d')]], 7000);
    expect(widths[0] + widths[1]).toBeGreaterThanOrEqual(merged.length * WORD_LETTER_TWIPS + WORD_CELL_PADDING_TWIPS);
  });
});

