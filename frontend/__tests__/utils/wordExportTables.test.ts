import { Document, Packer, Table } from 'docx';
import { saveAs } from 'file-saver';
import JSZip from 'jszip';
import { exportToWord, parseMarkdownToParagraphs, parseTable } from '../../utils/wordExport';
import { readMarkdownHtml } from '../../app/utils/markdownHtml';
import { getSermonPlanData } from '../../app/utils/sermonPlanAccess';

import type { Sermon } from '../../app/models/models';

jest.mock('file-saver', () => ({ saveAs: jest.fn() }));

async function wordXml(markdown: string): Promise<string> {
  const document = new Document({ sections: [{ children: parseMarkdownToParagraphs(markdown) as never[] }] });
  const zip = await JSZip.loadAsync(await Packer.toBuffer(document));
  return zip.file('word/document.xml')!.async('string');
}

function wordTables(xml: string): string[][][] {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  return Array.from(document.getElementsByTagNameNS(ns, 'tbl')).map(table =>
    Array.from(table.getElementsByTagNameNS(ns, 'tr')).map(row =>
      Array.from(row.getElementsByTagNameNS(ns, 'tc')).map(cell =>
        Array.from(cell.getElementsByTagNameNS(ns, 't')).map(text => text.textContent ?? '').join(''),
      ),
    ),
  );
}

function safeTables(markdown: string): string[][][] {
  const tables: string[][][] = [];
  const textOf = (node: any): string => node.type === 'text' ? node.value : (node.children ?? []).map(textOf).join('');
  const visit = (node: any): void => {
    if (node.type === 'element' && node.tagName === 'table') {
      const rows: string[][] = [];
      const rowsIn = (parent: any): void => {
        for (const child of parent.children ?? []) {
          if (child.type === 'element' && child.tagName === 'tr') {
            rows.push((child.children ?? []).filter((cell: any) => cell.type === 'element' && ['th', 'td'].includes(cell.tagName)).map(textOf));
          } else if (child.type === 'element') rowsIn(child);
        }
      };
      rowsIn(node);
      tables.push(rows);
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(readMarkdownHtml(markdown));
  return tables;
}

async function actualTables(markdown: string): Promise<string[][][]> {
  return wordTables(await wordXml(markdown));
}

const cases: Array<[string, string]> = [
  ['escaped pipe in header', '| Left \\| literal | Right |\n| --- | --- |\n| A | B |'],
  ['escaped pipe in body', '| Left | Right |\n| --- | --- |\n| A \\| literal | B |'],
  ['escaped pipe inside inline code', '| Code | Other |\n| --- | --- |\n| `x\\|y` | z |'],
  ['unescaped pipe in backtick-looking text follows GFM delimiters', '| Code | Other |\n| --- | --- |\n| `x|y` | z |'],
  ['GFM table without outer pipes', 'A | B\n--- | ---\nOne | Two'],
  ['uneven GFM rows', '| A | B |\n| --- | --- |\n| One |\n| Two | Three | Four |'],
  ['empty GFM row', '| A | B |\n| --- | --- |\n|  |  |'],
  ['header-only GFM table', '| A | B |\n| --- | --- |'],
  ['quoted GFM table', '> | A | B |\n> | --- | --- |\n> | x\\|y | z |'],
  ['list-contained GFM table', '- | A | B |\n  | --- | --- |\n  | x\\|y | z |'],
];

describe('table-211 Word pipe parsing against safe GFM', () => {
  it.each(cases)('exports the safe-reader cell matrix for %s', async (_label, markdown) => {
    const expected = safeTables(markdown);
    expect(expected).toHaveLength(1);
    expect(await actualTables(markdown)).toEqual(expected);
  });

  it('keeps ordinary two-column table structure as a passing control', async () => {
    const markdown = '| A | B |\n| --- | --- |\n| One | Two |';
    expect(await actualTables(markdown)).toEqual(safeTables(markdown));
    expect(await actualTables(markdown)).toEqual([[['A', 'B'], ['One', 'Two']]]);
  });

  it('does not turn a standalone prose pipe into a table', async () => {
    const markdown = 'Outside prose | stays prose.';
    expect(safeTables(markdown)).toEqual([]);
    const xml = await wordXml(markdown);
    expect(wordTables(xml)).toEqual([]);
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    expect(Array.from(document.getElementsByTagNameNS(ns, 't')).map(node => node.textContent ?? '').join('')).toContain(markdown);
  });
});


describe('Word table source and formatting boundaries', () => {
  it('keeps blank-line-separated tables as separate tables', async () => {
    const markdown = '| A |\n| --- |\n| a |\n\n| B |\n| --- |\n| b |';
    expect(await actualTables(markdown)).toEqual([[['A'], ['a']], [['B'], ['b']]]);
  });

  it('retains prose containing several pipes as prose', async () => {
    const markdown = 'first | middle | last\nnext | middle | last';
    expect(safeTables(markdown)).toEqual([]);
    expect(await actualTables(markdown)).toEqual([]);
  });

  it.each([['CRLF', '\r\n'], ['bare CR', '\r']])('recognizes %s table boundaries', async (_name, ending) => {
    const markdown = ['| A | B |', '| --- | --- |', '| x\\|y | z |'].join(ending);
    expect(await actualTables(markdown)).toEqual([[['A', 'B'], ['x|y', 'z']]]);
  });

  it('preserves legacy Word scripts, nested formatting and literal code in cells', async () => {
    const markdown = '| Scripts | Formatted | Code |\n| --- | --- | --- |\n| x^2^ H~2~O <sup>3</sup><sub>4</sub> | **<u>both</u>** | `<u>literal</u> **stars** a\\|b` |';
    const xml = await wordXml(markdown);
    expect(wordTables(xml)).toEqual([[['Scripts', 'Formatted', 'Code'], ['x2 H2O 34', 'both', '<u>literal</u> **stars** a|b']]]);
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const cells = document.getElementsByTagNameNS(ns, 'tc');
    const scripts = Array.from(cells[3].getElementsByTagNameNS(ns, 'vertAlign')).map(n => n.getAttributeNS(ns, 'val'));
    expect(scripts).toEqual(['superscript', 'subscript', 'superscript', 'subscript']);
    expect(cells[4].getElementsByTagNameNS(ns, 'b')).toHaveLength(1);
    expect(cells[4].getElementsByTagNameNS(ns, 'u')).toHaveLength(1);
    expect(cells[5].getElementsByTagNameNS(ns, 'b')).toHaveLength(0);
    expect(cells[5].getElementsByTagNameNS(ns, 'u')).toHaveLength(0);
    expect(cells[5].getElementsByTagNameNS(ns, 'rFonts')[0].getAttributeNS(ns, 'ascii')).toBe('Courier New');
  });

  it('keeps original source offsets through recursive emphasis around table code', async () => {
    const markdown = '| A |\n| --- |\n| **before `x\\|y **inside**` after** |';
    expect(await actualTables(markdown)).toEqual([[['A'], ['before x|y **inside** after']]]);
  });

  it('decodes prose entities once and preserves literal code entity spelling', async () => {
    const markdown = '| Prose | Code |\n| --- | --- |\n| Tom &amp; Jerry; &amp;gt; | `&gt; &amp;gt; a\\|b` |';
    expect(await actualTables(markdown)).toEqual([[['Prose', 'Code'], ['Tom & Jerry; &gt;', '&gt; &amp;gt; a|b']]]);
  });

  it('keeps the explicit malformed-table compatibility entry point', () => {
    expect(parseTable(['| Column 1 | Column 2', '|----------|', '| Row 1 |'])).toBeInstanceOf(Table);
  });

  it('does not convert table-looking literal block code into a table', async () => {
    const markdown = '```text\n| A | B |\n| --- | --- |\n| a | b |\n```';
    expect(await actualTables(markdown)).toEqual([]);
  });
});

// BUG-20261121-word-html-table-flattened: the owner's plan table, as the editor saved it (an empty first column, a
// `&nbsp;` heading cell, a cell of two paragraphs), comes out of real DOCX as the same table, cell for cell.
it('writes a table the editor saved as HTML as the same Word table', async () => {
  const html = '<table><tbody>'
    + '<tr><th><p></p></th><td><p>&nbsp;</p></td><td><p>Братьям</p></td><td><p>Сёстрам</p></td></tr>'
    + '<tr><td><p></p></td><td><p>Дети</p></td><td><p>Евр. 11:7</p></td><td><p>2 Тим. 1:5</p><p>вера матери</p></td></tr>'
    + '<tr><td colspan="2"><p>Вместе</p></td><td><p>Еф. 5:21</p></td><td><p>Еф. 5:21</p></td></tr>'
    + '</tbody></table>';
  const tables = await actualTables(`Отдельно братьям и сёстрам.\n\n${html}`);
  expect(tables).toEqual([[
    ['', '', 'Братьям', 'Сёстрам'],
    ['', 'Дети', 'Евр. 11:7', '2 Тим. 1:5вера матери'],
    ['Вместе', 'Еф. 5:21', 'Еф. 5:21'],
  ]]);
  const xml = await wordXml(html);
  expect(xml).not.toContain('&amp;nbsp;');
  expect(xml).toMatch(/<w:gridSpan w:val="2"\/>/);
});

// The owner's check of the same table in Word, 17.12: the heading row came out black, the table ran past the right edge
// of its column and cut the last words, and Quick Look on a Mac (as Files on an iPad) drew every column one letter wide.
describe('a table in the downloaded plan fits its column of the page', () => {
  const ownerTable = '<table><tbody>'
    + '<tr><th><p></p></th><td><p>&nbsp;</p></td><td><p>Братьям</p></td><td><p>Сёстрам</p></td></tr>'
    + '<tr><td><p></p></td><td><p>Порядок</p></td><td><p>1 Кор. 11:3: «всякому мужу глава Христос» — пример Иосифа</p></td><td><p>Еф. 5:22: «повинуйтесь своим мужьям, как Господу»</p></td></tr>'
    + '<tr><td><p></p></td><td><p>Обязанности</p></td><td><p>Еф. 5:25: «любите своих жён, как и Христос возлюбил Церковь»;</p></td><td><p>Еф 5:22: "Жены, повинуйтесь своим мужьям, как Господу,"</p></td></tr>'
    + '</tbody></table>';

  async function downloadedXml(): Promise<string> {
    const sermon: Sermon = {
      id: 'word-column-fit', userId: 'word-fixture-owner', date: '2026-12-17', title: 'Table fit', verse: 'Ам. 3:3',
      planText: { application: `Что это значит для нас?\n\n${ownerTable}\n\nВывод.` },
      outline: { introduction: [], main: [], conclusion: [{ id: 'application', text: 'Применение', subPoints: [] }] },
      thoughts: [],
    };
    await exportToWord({ data: getSermonPlanData(sermon)!, focusedSection: 'conclusion' });
    const [download] = jest.mocked(saveAs).mock.calls.at(-1) ?? [];
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(download as Blob);
    });
    return (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string');
  }

  it('paints the heading row light grey: a clear fill, never the solid pattern Word draws black', async () => {
    const xml = await downloadedXml();
    expect(xml).toMatch(/<w:shd [^>]*w:fill="f8f9fa"[^>]*w:val="clear"/);
    expect(xml).not.toMatch(/<w:shd [^>]*w:val="solid"/);
  });

  it('is as wide as one text column less its indent, in twips, and its columns add up to that width', async () => {
    const xml = await downloadedXml();
    const page = Number(xml.match(/<w:pgSz w:w="(\d+)"/)![1]);
    const margin = Number(xml.match(/<w:pgMar [^>]*w:left="(\d+)"/)![1]);
    const space = Number(xml.match(/<w:cols w:space="(\d+)" w:num="2"/)![1]);
    const column = (page - 2 * margin - space) / 2;
    const table = xml.match(/<w:tblW w:type="(\w+)" w:w="(\d+)"\/><w:tblInd w:type="dxa" w:w="(\d+)"\/>/)!;
    expect(table[1]).toBe('dxa');
    expect(Number(table[2]) + Number(table[3])).toBeLessThanOrEqual(column);
    const grid = Array.from(xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g), match => Number(match[1]));
    expect(grid).toHaveLength(4);
    expect(grid.reduce((total, width) => total + width, 0)).toBe(Number(table[2]));
    expect(Math.min(...grid.slice(1))).toBeGreaterThan(1000);
    expect(grid[0]).toBeLessThan(grid[1]);
  });
});

// Codex review, 17.12: the edges of a table laid out to its column.
describe('a table laid out to its column keeps its shape at the edges', () => {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const rowsOf = (xml: string) => Array.from(new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagNameNS(ns, 'tr'));

  it('keeps a cell spanning rows in its column below a short row, filling the row with an empty cell', async () => {
    const xml = await wordXml('<table><tr><td>A</td><td>B</td><td rowspan="3">C</td></tr><tr><td>D</td></tr><tr><td>E</td><td>F</td></tr></table>');
    expect(wordTables(xml)).toEqual([[['A', 'B', 'C'], ['D', '', ''], ['E', 'F', '']]]);
    rowsOf(xml).slice(1).forEach((row) => {
      const cells = row.getElementsByTagNameNS(ns, 'tc');
      expect(cells[2].getElementsByTagNameNS(ns, 'vMerge')).toHaveLength(1);
      expect(cells[1].getElementsByTagNameNS(ns, 'vMerge')).toHaveLength(0);
    });
  });

  it('writes whole spans to Word and does not fail on a fractional or huge one', async () => {
    const xml = await wordXml('<table><tr><td colspan="2.5">A</td><td>B</td></tr><tr><td colspan="150000">C</td></tr></table>');
    expect(xml).toMatch(/<w:gridSpan w:val="2"\/>/);
    expect(xml).not.toMatch(/<w:gridSpan w:val="2\.5"\/>/);
  });

  it('never runs past its column, however deep in quotes', async () => {
    const table = parseTable(['| a | b |', '| --- | --- |', '| c | d |'], 7 * 720)!;
    const xml = await (async () => {
      const zip = await JSZip.loadAsync(await Packer.toBuffer(new Document({ sections: [{ children: [table] }] })));
      return zip.file('word/document.xml')!.async('string');
    })();
    const [, width] = xml.match(/<w:tblW w:type="dxa" w:w="(\d+)"\/>/)!;
    const [, indent] = xml.match(/<w:tblInd w:type="dxa" w:w="(\d+)"\/>/)!;
    expect(Number(width) + Number(indent)).toBeLessThanOrEqual(7482);
    expect(Number(width)).toBeGreaterThanOrEqual(2880);
  });

  // Codex review, second round, 17.12.
  const placed = (xml: string) => rowsOf(xml).map((row) => {
    let column = 0;
    return Array.from(row.getElementsByTagNameNS(ns, 'tc')).map((cell) => {
      const start = column;
      const span = cell.getElementsByTagNameNS(ns, 'gridSpan')[0];
      column += span ? Number(span.getAttribute('w:val')) : 1;
      return { start, merged: cell.getElementsByTagNameNS(ns, 'vMerge').length > 0 && !cell.getElementsByTagNameNS(ns, 't').length };
    });
  });

  it('reads a fractional span as the browser does, so a merge below an empty row stays in its column', async () => {
    const xml = await wordXml('<table><tr><td colspan="2.9">a</td><td colspan="2.9">b</td><td rowspan="2">C</td><td>D</td></tr><tr></tr></table>');
    const rows = placed(xml);
    expect(rows[0].map(cell => cell.start)).toEqual([0, 2, 4, 5]);
    expect(rows[1].find(cell => cell.merged)?.start).toBe(4);
    expect(Array.from(xml.matchAll(/<w:gridCol /g))).toHaveLength(6);
  });

  it('fills a short row with one empty cell per run of empty columns, not one per column', async () => {
    const xml = await wordXml('<table><tr><td colspan="1000">A</td></tr><tr><td>b</td></tr></table>');
    expect(Array.from(xml.matchAll(/<w:tc>/g))).toHaveLength(3);
  });

  it('measures a link and the inside of a code span whole, as Word writes them', async () => {
    const link = await wordXml('| [A](https://example.com/extra-long-link-target) | b |\n| --- | --- |\n| c | d |');
    const code = await wordXml('| `<strong>A</strong>` | b |\n| --- | --- |\n| c | d |');
    for (const xml of [link, code]) {
      const grid = Array.from(xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g), match => Number(match[1]));
      expect(grid[0]).toBeGreaterThan(grid[1]);
    }
  });

  it('measures a cell by the words it shows, not by its marks', async () => {
    const xml = await wordXml('| <strong>A</strong> | Useful content here |\n| --- | --- |\n| **B** | More useful content |');
    const grid = Array.from(xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g), match => Number(match[1]));
    expect(grid[0]).toBeLessThan(grid[1] / 3);
  });
});

// Codex ship check, 2026-11-21: what an HTML table must keep in Word besides its cells.
describe('a table written as HTML keeps everything around and inside it', () => {
  it('skips an empty table instead of failing the whole export', async () => {
    const xml = await wordXml('Before\n\n<table></table>\n\nAfter');
    expect(xml).toContain('Before');
    expect(xml).toContain('After');
  });

  it('keeps the words written before the table on its line, and its caption', async () => {
    const xml = await wordXml('Keep me <table><caption>Topic</caption><tr><td>Inside</td></tr></table> after');
    expect(xml).toContain('Keep me');
    expect(xml).toContain('Topic');
    expect(wordTables(xml)).toEqual([[['Inside']]]);
  });

  it('keeps literal marks and decodes the editor\'s entities once', async () => {
    const tables = await actualTables('<table><tr><td><p>Keep *these* and `these`</p></td><td><code>&lt;tag&gt;&amp;</code></td></tr></table>');
    expect(tables).toEqual([[['Keep *these* and `these`', '<tag>&']]]);
  });

  it('puts rows where the browser draws them: head, body, foot, with a span to the end of its group', async () => {
    const tables = await actualTables('<table><tfoot><tr><td>Foot</td><td>F</td></tr></tfoot><tbody><tr><td rowspan="0">A</td><td>B</td></tr><tr><td>C</td></tr></tbody></table>');
    expect(tables[0][0]).toEqual(['A', 'B']);
    expect(tables[0][1][1]).toBe('C');
    expect(tables[0][2]).toEqual(['Foot', 'F']);
  });
});

describe('an HTML table, the second look (Codex re-check)', () => {
  it('keeps a caption with its marked words', async () => {
    const xml = await wordXml('<table><caption>Read <strong>this</strong> now.</caption><tr><td>Cell</td></tr></table>');
    expect(xml).toContain('Read this now.');
  });

  it('keeps a merge inside its own group of rows', async () => {
    const tables = await actualTables('<table><tbody><tr><td rowspan="2">A</td><td>B</td></tr></tbody><tbody><tr><td>C</td><td>D</td></tr></tbody></table>');
    expect(tables[0][1]).toEqual(['C', 'D']);
  });
});

it('downloads a plan without letting the open table in one card consume its neighbor', async () => {
  const sermon: Sermon = {
    id: 'table-boundary',
    userId: 'word-fixture-owner',
    date: '2026-11-26',
    title: 'Plan card boundary',
    verse: 'John 3:16',
    planText: { first: '<table><tr><td>Unclosed cell', next: '<table>Before <tr><td>Next cell</td></tr> After</table>' },
    outline: {
      introduction: [{ id: 'first', text: 'First card', subPoints: [] }, { id: 'next', text: 'Second card', subPoints: [] }],
      main: [], conclusion: [],
    },
    thoughts: [],
  };
  const data = getSermonPlanData(sermon);
  expect(data).toBeDefined();
  await exportToWord({ data: data!, focusedSection: 'introduction' });
  const [download] = jest.mocked(saveAs).mock.calls.at(-1) ?? [];
  expect(download).toBeInstanceOf(Blob);
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(download as Blob);
  });
  const packed = await JSZip.loadAsync(bytes);
  const xml = await packed.file('word/document.xml')!.async('string');
  expect(wordTables(xml)).toEqual([[['Unclosed cell']], [['Next cell']]]);
  const rendered = new DOMParser().parseFromString(xml, 'application/xml');
  const words = Array.from(rendered.getElementsByTagName('w:t')).map(run => run.textContent).join(' ');
  expect(words.replace(/\s+/g, ' ')).toContain('First card Unclosed cell Second card Before After Next cell');
  expect(words.match(/Unclosed cell/g)).toHaveLength(1);
});

it.each([
  '<h2>Separate heading</h2>\n<table><tr><td>Table remains</td></tr></table>',
  '<table><tr><td>Table remains</td></tr></table><h2>Separate heading</h2>',
])('preserves the Word heading style for a heading outside the table', async markdown => {
  const xml = await wordXml(markdown);
  expect(wordTables(xml)).toEqual([[['Table remains']]]);
  const rendered = new DOMParser().parseFromString(xml, 'application/xml');
  const heading = Array.from(rendered.getElementsByTagName('w:p')).find(p => p.textContent === 'Separate heading');
  expect(heading?.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val')).toBe('Heading2');
});

it('gives the blank row a visible cell alongside a continuing vertical merge', async () => {
  const xml = await wordXml('<table><tr><td rowspan="0">Tall</td><td>First</td></tr><tr></tr><tr><td>Third</td></tr></table>');
  expect(wordTables(xml)).toEqual([[['Tall', 'First'], ['', ''], ['', 'Third']]]);
});

it('gives a fully covered empty row height without adding a column', async () => {
  const xml = await wordXml('<table><tr><td rowspan="0">Tall</td></tr><tr></tr></table>');
  expect(wordTables(xml)).toEqual([[['Tall'], ['']]]);
  expect(xml).toMatch(/<w:trHeight\b[^>]*w:hRule="atLeast"/);
});
