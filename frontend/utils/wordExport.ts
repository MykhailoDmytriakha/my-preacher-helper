import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, BorderStyle, ShadingType, TableRow, Table, TableCell, WidthType, PageBreak, ColumnBreak, type IRunOptions } from 'docx';
import { saveAs } from 'file-saver';

import { PlanData } from '@/models/models';
import { LINE_INDENT_STEP, lineIndentOf } from '@/utils/lineIndent';
import { markdownCodeRanges, markdownColumn, markdownExportBlocks, maskMarkdownCodeRanges, withoutMarkdownCode, type MarkdownCodeRange, type MarkdownExportBlock, type MarkdownInlineCode } from '@/utils/markdownCode';
import { readMarkdownHtml } from '@/utils/markdownHtml';
import { splitMarkdownSections, type MarkdownSection } from '@/utils/markdownSections';
import { emptyHtmlTableRows, markdownTableBlocks, markdownTableRanges, type CellSpan, type MarkdownTableRange, type MarkdownTableCell } from '@/utils/markdownTables';
import { decodeBasicHtmlEntities } from '@/utils/markdownUtils';
import { planBodyIndent, planHeadingIndent, preparePlanMarkdown } from '@/utils/planHierarchy';
import { planPartOfName } from '@/utils/planLaw';
import { getSectionBaseColor } from '@lib/sections';
import i18n from '@locales/i18n';

import { conclusionLeavesLeftColumn } from './wordBookletFit';
import { wordColumnSpan, wordRowSpan, wordTableColumnWidths, wordTableGrid } from './wordTableColumns';

import type { Root, RootContent } from 'hast';

/**
 * The page every plan is printed on: Letter landscape, narrow margins, two columns of text. A table is laid out to the
 * width of one column (`wordTableColumns.ts`), so the section and the tables read the same numbers.
 */
const PAGE_TWIPS = { width: 15840, height: 12240, margin: 288, columns: 2, columnSpace: 300 } as const;
/**
 * ONE LEVEL OF A PLAN IN WORD, in twips: ten points, one height of the type. The plan is printed in two columns of about five inches and
 * folded into a booklet of two pages (the owner, 2026-12-20: «большие отступы, и текст растягивается на 3 страницы»):
 * the outline is read by its numbers, bold names and labels, so a level steps in this little, and a marker hangs to the
 * left of its text — a wrapped line stands under the text, not under the bullet. Every indent of the export is counted
 * in these levels.
 */
const LEVEL = 200;
/**
 * A marker stays text with its space, and the paragraph hangs by the marker's own width in the plan's ten-point type
 * (a digit is half its height, a point or a space a quarter, a bullet a third): a wrapped line stands under the text.
 * A tab after the marker would land there exactly in Word, but Files on an iPad and Quick Look jump it to the next
 * half inch — the wide gap the owner was printing (checked with `qlmanage`, 2026-12-20).
 */
const markerHang = (marker: string): number => (marker === '•' ? 120 : marker.length * 100);
const hangingMarker = (marker: string, left: number) => ({
  run: new TextRun({ text: `${marker} ` }),
  layout: { indent: { left: left + markerHang(marker), hanging: markerHang(marker) } },
});
const TEXT_COLUMN_TWIPS = (PAGE_TWIPS.width - 2 * PAGE_TWIPS.margin - (PAGE_TWIPS.columns - 1) * PAGE_TWIPS.columnSpace) / PAGE_TWIPS.columns;

/** A line moved right in the editor (`lineIndent.ts`): the levels its em spaces stand for, and the line without them. */
const movedRight = (text: string): { right: number; words: string } => {
  const width = lineIndentOf(text);
  return { right: Math.round(width / LINE_INDENT_STEP.length * LEVEL), words: text.slice(width) };
};

interface WordExportOptions {
  data: PlanData;
  filename?: string;
  focusedSection?: string;
}

const interpolate = (value: string, options?: Record<string, unknown>): string => {
  if (!options) return value;
  return value.replace(/\{\{(\w+)\}\}/g, (_match, optionKey) => {
    const replacement = options[optionKey];
    return replacement === undefined || replacement === null ? '' : String(replacement);
  });
};

const t = (key: string, defaultValue: string, options?: Record<string, unknown>) => {
  const result = i18n.t(key, { defaultValue, ...(options ?? {}) });
  const resolved = result === key ? defaultValue : result;
  return interpolate(resolved, options);
};

// Pick straight from docx's run options so the formats we collect are guaranteed to be
// assignable to TextRun (e.g. `highlight` is a fixed colour union, not an arbitrary string).
type TextRunFormat = Partial<
  Pick<IRunOptions, 'color' | 'bold' | 'italics' | 'strike' | 'font' | 'superScript' | 'subScript' | 'size' | 'underline' | 'highlight'>
>;

const WORD_CODE_FONT = 'Courier New';

const headingMovedRight = (markdown: string): { markdown: string; right: number } => {
  const [, mark, rest] = /^( {0,3}#{1,6}[ \t]+)?([\s\S]*)$/.exec(markdown)!;
  const { right, words } = movedRight(rest);
  return { markdown: (mark ?? '') + words, right };
};

// Read the original heading, preserving code and link labels before Word styling.
const createHeadingParagraph = (markdown: string, level: number, sectionColor?: string): Paragraph => {
  const format: TextRunFormat = {
    bold: true, color: sectionColor || '374151', font: 'Arial',
    size: level === 1 ? 24 : level === 2 ? 22 : 20,
    ...(level === 2 ? { underline: {} } : {}),
  };
  const render = (node: Root | RootContent, inCode = false): TextRun[] => {
    if (node.type === 'text') return [new TextRun({
      ...format, text: node.value, ...(inCode ? { font: WORD_CODE_FONT } : {}),
    })];
    const literal = inCode || (node.type === 'element' && node.tagName === 'code');
    return 'children' in node ? node.children.flatMap(child => render(child, literal)) : [];
  };
  const { markdown: source, right } = headingMovedRight(markdown);
  const left = (level >= 3 ? planHeadingIndent(level) * LEVEL : 0) + right;
  return new Paragraph({
    children: render(readMarkdownHtml(source)),
    spacing: { before: 0, after: 0 },
    heading: level === 1 ? HeadingLevel.HEADING_1 : level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3,
    ...(level >= 3 || right ? { indent: { left } } : {}),
  });
};

// Helper function to parse bullet points
const parseBulletPoint = (trimmedLine: string, indent: number): Paragraph => {
  const bulletContent = trimmedLine.replace(/^[-*] /, '');
  const bulletChildren = parseInlineMarkdown(bulletContent);
  const { run, layout } = hangingMarker('•', indent);
  return new Paragraph({ children: [run, ...bulletChildren], spacing: { after: 0 }, ...layout });
};

// Helper function to parse numbered lists
const parseNumberedList = (trimmedLine: string, indent: number, before = 0): Paragraph => {
  const number = trimmedLine.match(/^(\d+)\. (.*)$/);
  if (!number) throw new Error('Invalid numbered list format');

  const listContent = number[2];
  const listChildren = parseInlineMarkdown(listContent);
  const { run, layout } = hangingMarker(`${number[1]}.`, indent);
  return new Paragraph({ children: [run, ...listChildren], spacing: { ...(before ? { before } : {}), after: 0 }, ...layout });
};

const quoteBorder = {
  left: { color: 'auto', space: 1, style: BorderStyle.SINGLE, size: 6 },
} as const;

// Helper function to parse blockquotes
const quoteParagraph = (content: string, indent: number, marker = '', source?: InlineSourceContext): Paragraph => {
  const quoteChildren = source ? parseInlineInherited(content, {}, source) : parseInlineMarkdown(content);
  return new Paragraph({
    children: marker ? [new TextRun({ text: marker + ' ' }), ...quoteChildren] : quoteChildren,
    spacing: { after: 0 },
    indent: { left: indent },
    border: quoteBorder,
  });
};

// Helper function to parse horizontal rules
const parseHorizontalRule = (indent?: number, quoted = false): Paragraph => {
  return new Paragraph({
    children: [
      new TextRun({
        text: '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
        color: 'e5e7eb',
      }),
    ],
    alignment: AlignmentType.CENTER,
    spacing: { before: 0, after: 0 },
    ...(indent === undefined ? {} : { indent: { left: indent } }),
    ...(quoted ? { border: quoteBorder } : {}),
  });
};

// Helper function to parse regular paragraphs
const parseRegularParagraph = (trimmedLine: string, indent?: number): Paragraph => {
  const children = parseInlineMarkdown(trimmedLine);

  // Check if this looks like a Bible-verse ref line so it can be indented to align with
  // the cues it sits under. Refs render as "*Руф. 1:21: ...*", so strip leading emphasis
  // markers first; the old regex required no markers AND no "." in the book name, so it
  // never matched abbreviated, italic-wrapped refs.
  const refStart = trimmedLine.replace(/^[*_]+\s*/, "");
  const isBibleVerse = /^[А-Яа-яЁёA-Za-z0-9.\s]+\d+:\d+/.test(refStart);

  return new Paragraph({
    children,
    spacing: { after: 0 },
    alignment: AlignmentType.JUSTIFIED,
    // Indent verse refs to align with the bulleted cues of their sub-point.
    indent: indent !== undefined ? { left: indent } : isBibleVerse ? { left: LEVEL } : undefined,
  });
};

/** Split prose lines without splitting a real multiline code span or its literal <br>. */
const wordProseLines = (
  content: string, code: readonly MarkdownInlineCode[] = markdownCodeRanges(content).filter(range => range.kind === 'inline'),
): { text: string; start: number }[] => {
  const lines: { text: string; start: number }[] = [];
  let cursor = 0;
  let codeIndex = 0;
  for (const match of content.matchAll(/<br\s*\/?>|\r\n|\r|\n/gi)) {
    const at = match.index!;
    while (codeIndex < code.length && code[codeIndex].end <= at) codeIndex++;
    if (code[codeIndex] && code[codeIndex].start <= at && at < code[codeIndex].end) continue;
    lines.push({ text: content.slice(cursor, at), start: cursor });
    cursor = at + match[0].length;
  }
  lines.push({ text: content.slice(cursor), start: cursor });
  return lines.filter(line => line.text.trim() !== '');
};

/**
 * The list items the current line may belong to, innermost last: where each is drawn, and the column its own content
 * starts at ("1. " → 3, "10. " → 4) — a line belongs to an item when it is indented at least that far. One body shares
 * it across its code and table splits, so a step's quote after a table still sits under the step.
 */
type ListItemStack = { indent: number; content: number; right: number }[];
/** Where the body starts for what an item holds, the item itself moved right by the editor's buttons. */
const bodyOfItem = (items: ListItemStack, depth: number, bodyIndent?: number): number | undefined => {
  const right = items[Math.min(depth, items.length) - 1]?.right;
  return right ? (bodyIndent ?? LEVEL) + right : bodyIndent;
};

/**
 * Half a line of text, in twips: where a step of a plan ends. The owner asked for room between steps (2026-12-20 01:51); a
 * line and a half of it, as on the screen, cost his booklet a column (12:35).
 */
const STEP_SPACE = 120;
/** Whether a numbered line opens a later step that holds parts of the law: «2. **…**» with «**Пример:** …» under it. */
const opensNextStep = (lines: readonly { text: string }[], at: number): boolean => {
  if (!/^(?!1\.)\d+\. /.test(lines[at].text)) return false;
  const next = lines.findIndex(({ text }, index) => index > at && /^\S/.test(text));
  return lines.slice(at + 1, next < 0 ? undefined : next).some(({ text }) => {
    const name = /^\s+\*\*([^*]+)\*\*/.exec(text);
    return Boolean(name && planPartOfName(name[1]));
  });
};

const parseMarkdownText = (content: string, bodyIndent?: number, items: ListItemStack = []): (Paragraph | Table)[] => {
  if (!content || content.trim() === '') {
    const placeholderText = t('export.planEmptyContent', 'Content will be added later...');
    return [
      new Paragraph({
        children: [
          new TextRun({
            text: placeholderText,
            italics: true,
            color: '666666',
          }),
        ],
        spacing: { after: 100 },
      }),
    ];
  }

  const lines = wordProseLines(content);
  const elements: (Paragraph | Table)[] = [];

  for (const [at, { text: line }] of lines.entries()) {
    // Behind the mark of an item or a quote, or at the start of a plain line.
    const [, spaces, mark, rest] = /^([ \t]*)((?:[-*]|\d+\.|>)[ \t]+)?([\s\S]*)$/.exec(line)!;
    const { right, words } = movedRight(rest);
    const trimmedLine = right ? ((mark ?? '') + words).trim() : line.trim();

    const leading = markdownColumn(spaces);
    while (items.length && leading < items[items.length - 1].content) items.pop();
    const parent = items[items.length - 1];
    // Dashes still present here are inside literal content, such as a raw HTML block.
    const marker = /^([-*_])(\s*\1){2,}\s*$/.test(trimmedLine) ? null : /^([-*]|\d+\.)\s+/.exec(trimmedLine);
    // A list stands at the body's own edge, its marker hanging there; what belongs to an item stands one level in,
    // the same for step 9 and step 10.
    const listIndent = parent
      ? right + parent.indent + LEVEL + Math.floor((leading - parent.content) / 2) * LEVEL
      : right + (bodyIndent ?? LEVEL) + Math.floor(leading / 2) * LEVEL;
    if (marker) items.push({ indent: listIndent, content: markdownColumn(marker[0], leading), right: right + (parent?.right ?? 0) });
    // A paragraph or quote inside a list item — a plan step's verse, its quote — sits where the item's own bullets
    // sit, under its number (owner, 2026-11-21: the structure must show); outside any item it keeps the body indent.
    const nested = !marker && !!parent;

    // Handle different markdown elements using helper functions
    try {
      if (trimmedLine.startsWith('- ') || trimmedLine.startsWith('* ')) {
        elements.push(parseBulletPoint(trimmedLine, listIndent));
      } else if (trimmedLine.match(/^\d+\. /)) {
        elements.push(parseNumberedList(trimmedLine, listIndent, opensNextStep(lines, at) ? STEP_SPACE : 0));
      } else if (trimmedLine.startsWith('> ')) {
        elements.push(quoteParagraph(trimmedLine.slice(2), nested ? listIndent : right + (bodyIndent ?? LEVEL)));
      } else {
        elements.push(parseRegularParagraph(trimmedLine, nested ? listIndent : right ? right + (bodyIndent ?? 0) : bodyIndent));
      }
    } catch {
      // Fallback to regular paragraph if parsing fails
      elements.push(parseRegularParagraph(trimmedLine, bodyIndent));
    }
  }

  return elements;
};

const blockListPrefix = (
  source: string, block: Pick<MarkdownCodeRange, 'listDepth' | 'blockStart' | 'start'>,
): string => {
  const marker = block.listDepth
    ? source.slice(block.blockStart, block.start).match(/([-*+]|\d+[.)])[ \t]+$/)?.[1] : undefined;
  return marker ? (/^\d/.test(marker) ? marker + ' ' : '• ') : '';
};

const wordTableElements = (table: MarkdownTableRange, bodyIndent?: number): (Paragraph | Table)[] => {
  const elements: (Paragraph | Table)[] = [];
  const indent = blockContentLeft(bodyIndent, table.listDepth, table.quoteDepth);
  if (table.caption) elements.push(new Paragraph({
    children: [new TextRun({ text: table.caption, bold: true })], indent: { left: indent },
  }));
  if (table.rows.some(row => row.length)) elements.push(parsedWordTable(table, indent));
  return elements;
};

function indentedBlockLeft(bodyIndent: number | undefined, listDepth: number, quoteDepth: number): number {
  // Where an item of this depth stands: the first at the body's edge, as `parseMarkdownText` puts it.
  const left = listDepth ? (bodyIndent ?? LEVEL) + (listDepth - 1) * LEVEL : bodyIndent ?? 0;
  return quoteDepth ? Math.max(left, bodyIndent ?? LEVEL) + (quoteDepth - 1) * LEVEL : left;
}

/**
 * Where the content of a block stands: inside a list item, one level right of the item's marker, as a step's verse
 * stands (`parseMarkdownText`); outside any item, at the edge of its body or quote. Tables, HTML prose, code and rules
 * all stand here, so a block inside an item never lines up with the same block outside it.
 */
function blockContentLeft(bodyIndent: number | undefined, listDepth: number, quoteDepth: number): number {
  return indentedBlockLeft(bodyIndent, listDepth, quoteDepth) + (listDepth ? LEVEL : 0);
}

function exportMarkdownBlock(block: MarkdownExportBlock, body: number | undefined, items: ListItemStack): Paragraph[] {
  if (block.kind === 'quoteSeparator') return [];
  const establishedDepth = block.listDepth - block.openings.length;
  items.length = Math.min(items.length, establishedDepth);
  const right = items.at(-1)?.right ?? 0, bodyIndent = bodyOfItem(items, establishedDepth, body);
  block.openings.forEach(({ content }, index) => {
    const indent = indentedBlockLeft(bodyIndent, establishedDepth + index + 1, block.quoteDepth);
    items.push({ content, indent, right });
  });

  const left = indentedBlockLeft(bodyIndent, block.listDepth, block.quoteDepth);
  const prefix = block.openings.map(({ marker }) => /^\d/.test(marker) ? marker : '•').join(' ');
  if (block.kind === 'quote') {
    const itemLeft = indentedBlockLeft(bodyIndent, block.listDepth, block.itemQuoteDepth);
    const indent = block.listDepth ? itemLeft + Math.max(1, block.quoteDepth - block.itemQuoteDepth) * LEVEL : left;
    return wordProseLines(block.value, block.code).map(({ text, start }, index) => {
      const marker = index === 0 ? prefix : '';
      const { right } = movedRight(text.replace(/^[ \t]+/, ''));
      const trimmed = text.trimStart();
      const escape = trimmed.startsWith('\\>') ? 1 : 0;
      const offset = start + text.length - trimmed.length + escape;
      return quoteParagraph(trimmed.slice(escape).trimEnd(), (marker ? left : indent) + right, marker, { offset, code: block.code });
    });
  }
  if (block.kind === 'thematicBreak') {
    const indent = items.at(-1)?.indent;
    const content = blockContentLeft(bodyIndent, block.listDepth, block.quoteDepth);
    const rule = parseHorizontalRule(indent === undefined ? content || undefined : indent + LEVEL, block.quoteDepth > 0);
    return prefix ? [new Paragraph({ children: [new TextRun({ text: prefix })], indent: { left } }), rule] : [rule];
  }

  // The line that opens an item carries its marker at the marker's place; the rest stand where the item's text does.
  const content = blockContentLeft(bodyIndent, block.listDepth, block.quoteDepth);
  return block.value.split(/\r\n|\r|\n/).map((line, index) => new Paragraph({
    children: [
      ...(index === 0 && prefix ? [new TextRun({ text: prefix + ' ' })] : []),
      new TextRun({ text: line, font: WORD_CODE_FONT }),
    ],
    spacing: { after: 0 }, alignment: AlignmentType.LEFT, indent: { left: index === 0 && prefix ? left : content },
    ...(block.quoteDepth ? { border: quoteBorder } : {}),
  }));
}

function htmlProseParagraphs(lines: CellSpan[][], indent: number): Paragraph[] {
  return lines.map(line => new Paragraph({
    children: line.map(spanRun), spacing: { after: 0 }, alignment: AlignmentType.JUSTIFIED,
    indent: { left: indent },
  }));
}

const parseMarkdownBody = (
  content: string, bodyIndent?: number, tables = markdownTableBlocks(content),
): (Paragraph | Table)[] => {
  const markdown = markdownExportBlocks(content).filter(range =>
    !tables.some(block => block.kind === 'html' && block.start <= range.start && range.start < block.end));
  const blocks = [
    ...tables.map(block => ({ start: block.kind === 'html' ? block.start : block.table.blockStart, block })),
    ...markdown.map(range => ({ start: range.blockStart, block: { kind: 'markdown' as const, range } })),
  ].sort((left, right) => left.start - right.start);
  if (!blocks.length) return parseMarkdownText(content, bodyIndent);

  const items: ListItemStack = [];
  const elements: (Paragraph | Table)[] = [];
  let cursor = 0;
  const drawTable = (table: MarkdownTableRange) => {
    elements.push(...wordTableElements(table, bodyOfItem(items, table.listDepth, bodyIndent)));
    items.length = Math.min(items.length, table.listDepth);
  };
  for (const { start, block } of blocks) {
    const prose = content.slice(cursor, start);
    if (prose.trim()) elements.push(...parseMarkdownText(prose, bodyIndent, items));
    if (block.kind === 'markdown') {
      elements.push(...exportMarkdownBlock(block.range, bodyIndent, items));
      cursor = block.range.end;
    } else if (block.kind === 'table') {
      const prefix = blockListPrefix(content, block.table);
      if (prefix) elements.push(new Paragraph({
        children: [new TextRun({ text: prefix.trimEnd() })],
        indent: { left: indentedBlockLeft(bodyOfItem(items, block.table.listDepth - 1, bodyIndent), block.table.listDepth, block.table.quoteDepth) },
      }));
      drawTable(block.table);
      cursor = block.table.end;
    } else {
      for (const piece of block.pieces) {
        if (piece.kind === 'table') drawTable(piece.table);
        else {
          elements.push(...htmlProseParagraphs(piece.lines, blockContentLeft(bodyOfItem(items, piece.listDepth, bodyIndent), piece.listDepth, piece.quoteDepth)));
        }
      }
      cursor = block.end;
    }
  }
  const tail = content.slice(cursor);
  if (tail.trim()) elements.push(...parseMarkdownText(tail, bodyIndent, items));
  return elements;
};

export const parseMarkdownToParagraphs = (content: string, sectionColor?: string, bodyIndent?: number): (Paragraph | Table)[] => {
  const prepared = preparePlanMarkdown(content);
  const tables = /<table\b/i.test(prepared) ? markdownTableBlocks(prepared) : undefined;
  const outline = splitMarkdownSections(prepared, {
    preserveBodyWhitespace: true,
    // A heading inside the raw source may draw before a repaired table. Keep the whole fragment intact.
    isSectionBoundary: heading => !tables?.some(block => block.kind === 'html'
      && block.headingCuts.some(cut => cut.start < heading.start && heading.start < cut.end)),
  });
  if (!outline.sections.length) return parseMarkdownBody(outline.intro, bodyIndent, tables);
  const renderSection = (section: MarkdownSection): (Paragraph | Table)[] => [
    createHeadingParagraph(section.headingMarkdown, section.level, sectionColor),
    ...(section.body ? parseMarkdownBody(section.body, planBodyIndent(section.level) * LEVEL) : []),
    ...section.children.flatMap(renderSection),
  ];
  return [
    ...(outline.intro ? parseMarkdownBody(outline.intro, bodyIndent) : []),
    ...outline.sections.flatMap(renderSection),
  ];
};

export const parseTable = (tableLines: string[], indent = 0): Table | null => {
  if (tableLines.length < 2) return null;

  const canonical = markdownTableRanges(tableLines.join('\n'))[0];
  if (canonical) return canonical.rows.some(row => row.length) ? parsedWordTable(canonical, indent) : null;

  // Explicit non-GFM callers retain the existing malformed-input best-effort contract.
  // Parse table rows
  const rows = tableLines
    .filter(line => !line.trim().match(/^[\|\s\-:]*$/)) // Skip separator lines
    .map(line => {
      return line.split('|')
        .map(cell => cell.trim())
        .filter((_, index, array) => index > 0 && index < array.length - 1); // Remove empty first/last cells
    })
    .filter(row => row.length > 0);

  if (rows.length === 0) return null;

  return createWordTable(rows.map(row => row.map(text => ({ runs: parseInlineMarkdown(text), text: shownText(text) }))), indent);
};

/** A run of an HTML cell, with the marks its tags gave it; its text is final — decoded once, not read as Markdown. */
const spanRun = ({ text, code, superScript, subScript, highlight, underline, ...marks }: CellSpan): TextRun => new TextRun({
  text, ...marks,
  ...(underline ? { underline: {} } : {}),
  ...(code ? { font: WORD_CODE_FONT } : {}),
  ...(superScript || subScript ? { superScript, subScript, size: 16 } : {}),
  ...(highlight ? { highlight: 'yellow' } : {}),
});

/** A cell's runs: an HTML cell's lines each start a new line, as on screen. */
const cellRuns = (cell: MarkdownTableCell): TextRun[] => cell.lines
  ? cell.lines.flatMap((line, index) => [...(index ? [new TextRun({ break: 1 })] : []), ...line.map(spanRun)])
  : parseInlineInherited(cell.source, {}, { code: cell.code, offset: 0, unescapePipes: true });

/** Past this many letters a cell's text says nothing more about its column's width. */
const MEASURED_LETTERS = 2000;

/**
 * The words a Markdown cell shows in Word, for laying out its column: the tags and marks the export turns into bold and
 * italics take no room (Codex review, 17.12: `<strong>A</strong>` took three times the width of the words beside it), while
 * what Word writes as it stands — a link, the inside of a code span — is measured whole. A measure, not a renderer.
 */
const shownText = (source: string): string => source.slice(0, MEASURED_LETTERS)
  .split(/(`[^`\n]*`)/)
  .map(part => (part.length > 1 && part.startsWith('`') && part.endsWith('`')
    ? part.slice(1, -1)
    : decodeBasicHtmlEntities(part
      .replace(/<\/?(?:b|strong|i|em|u|s|del|strike|sup|sub|mark|code)(?:\s[^<>]*)?>/gi, '')
      .replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1')
      .replace(/\*\*|__|~~/g, ''))))
  .join('');

/** The words a cell shows, a line each, for laying out its column: an HTML cell's lines, or a Markdown cell's words. */
const cellText = (cell: MarkdownTableCell): string => cell.lines
  ? cell.lines.map(line => line.map(span => span.text).join('')).join('\n')
  : shownText(cell.source);

const parsedWordTable = (table: MarkdownTableRange, indent: number): Table => {
  const emptyRows = table.html && table.rows.some(row => !row.length) ? emptyHtmlTableRows(table.rows) : undefined;
  const rows = table.rows.map((row, index) => {
    const emptySpans = emptyRows?.get(index);
    return emptySpans
      ? emptySpans.map(span => ({ runs: [], text: '', columnSpan: span > 1 ? span : undefined }))
      : row.map(cell => ({ runs: cellRuns(cell), text: cellText(cell), columnSpan: cell.colSpan, rowSpan: cell.rowSpan }));
  });
  return createWordTable(rows, indent, emptyRows && new Set(emptyRows.keys()));
};

type WordTableCell = { runs: TextRun[]; text: string; columnSpan?: number; rowSpan?: number };

/** Empty cells over a row's empty columns: one per run of neighbouring columns (a thousand-column span is one cell). */
const emptyCellsFor = (columns: number[]): WordTableCell[] => {
  const cells: WordTableCell[] = [];
  columns.forEach((column, index) => {
    if (index && column === columns[index - 1] + 1) {
      const last = cells[cells.length - 1];
      last.columnSpan = (last.columnSpan ?? 1) + 1;
    } else {
      cells.push({ runs: [], text: '' });
    }
  });
  return cells;
};

const CELL_BORDER = { style: BorderStyle.SINGLE, size: 1, color: 'd1d5db' } as const;

/**
 * A Word table that fits its column of the page: as wide as the column less the table's own indent, with each column as
 * wide as `wordTableColumnWidths` lays it out. The first row is the heading, on a light grey: CLEAR shading paints the
 * fill — SOLID would paint its pattern colour, black by default (the owner's sermon, 17.12: a black heading row).
 */
const createWordTable = (
  rows: ReadonlyArray<ReadonlyArray<WordTableCell>>, indent: number, emptyRows?: ReadonlySet<number>,
): Table => {
  // A table deep in lists and quotes gives up some of its indent before it gets narrower than two inches, and never runs
  // past its column (Codex review, 17.12: seven quotes deep it did).
  const tableIndent = Math.max(0, Math.min(indent, TEXT_COLUMN_TWIPS - 2880));
  const width = TEXT_COLUMN_TWIPS - tableIndent;
  // A row shorter than the table is filled with empty cells, so a cell spanning rows above keeps its column below it.
  const { gaps } = wordTableGrid(rows);
  const full = rows.map((row, rowIndex) => [...row, ...emptyCellsFor(gaps[rowIndex])]);
  const columnWidths = wordTableColumnWidths(full, width);
  const { starts } = wordTableGrid(full);
  const tableRows = full.map((row, rowIndex) => {
    const cells = row.map((cell, cellIndex) => {
      const columnSpan = wordColumnSpan(cell);
      const rowSpan = wordRowSpan(cell);
      const start = starts[rowIndex][cellIndex];
      const cellWidth = columnWidths.slice(start, start + columnSpan).reduce((sum, each) => sum + each, 0);
      return new TableCell({
        ...(columnSpan > 1 ? { columnSpan } : {}),
        ...(rowSpan > 1 ? { rowSpan } : {}),
        ...(cellWidth ? { width: { size: cellWidth, type: WidthType.DXA } } : {}),
        children: [
          new Paragraph({
            children: cell.runs,
            spacing: { after: 0 },
          }),
        ],
        shading: rowIndex === 0 ? {
          type: ShadingType.CLEAR,
          color: 'auto',
          fill: 'f8f9fa',
        } : undefined,
        borders: { top: CELL_BORDER, bottom: CELL_BORDER, left: CELL_BORDER, right: CELL_BORDER },
      });
    });

    return new TableRow({
      children: cells,
      ...(emptyRows?.has(rowIndex) ? { height: { value: 240, rule: 'atLeast' } } : {}),
    });
  });

  return new Table({
    rows: tableRows,
    indent: { size: tableIndent, type: WidthType.DXA },
    width: { size: width, type: WidthType.DXA },
    columnWidths,
    margins: {
      top: 100,
      bottom: 100,
      left: 100,
      right: 100,
    },
  });
};

// Inline formatting patterns. HTML tags come first so the Word export honors the SAME
// inline formatting the plan UI renders (MarkdownDisplay uses rehype-raw + a sanitize
// schema allowing b/i/em/strong/sub/sup/u/mark/del/code). Without this, "<u>...</u>" and
// friends leak into the document as literal text.
const INLINE_PATTERNS: Array<{ regex: RegExp; format: TextRunFormat }> = [
  { regex: /<(?:b|strong)>([\s\S]*?)<\/(?:b|strong)>/gi, format: { bold: true } },
  { regex: /<(?:i|em)>([\s\S]*?)<\/(?:i|em)>/gi, format: { italics: true } },
  { regex: /<u>([\s\S]*?)<\/u>/gi, format: { underline: {} } },
  { regex: /<(?:s|del|strike)>([\s\S]*?)<\/(?:s|del|strike)>/gi, format: { strike: true } },
  { regex: /<sup>([\s\S]*?)<\/sup>/gi, format: { superScript: true, size: 16 } },
  { regex: /<sub>([\s\S]*?)<\/sub>/gi, format: { subScript: true, size: 16 } },
  { regex: /<mark>([\s\S]*?)<\/mark>/gi, format: { highlight: 'yellow' } },
  { regex: /<code>([\s\S]*?)<\/code>/gi, format: { font: WORD_CODE_FONT } },
  // Markdown emphasis, most specific first.
  { regex: /\*\*\*(.*?)\*\*\*/g, format: { bold: true, italics: true } },
  { regex: /\*\*(.*?)\*\*/g, format: { bold: true } },
  { regex: /__(.*?)__/g, format: { bold: true } },
  { regex: /~~(.*?)~~/g, format: { strike: true } },
  { regex: /\^(.*?)\^/g, format: { superScript: true, size: 16 } },
  { regex: /~(.*?)~/g, format: { subScript: true, size: 16 } },
  { regex: /\*(.*?)\*/g, format: { italics: true } },
  { regex: /_(.*?)_/g, format: { italics: true } },
];

// Remove any inline HTML tag we don't explicitly format (e.g. <a>, <span>) so it never
// leaks as literal text. Requires a letter after "<" so "5 < 10" / "a > b" are untouched.
const stripStrayTags = (s: string): string => s.replace(/<\/?[a-zA-Z][^>]*>/g, '');

// Recursive so nested formatting works: "**<u>X</u>**" -> bold + underline. Each matched
// span inherits the outer format and re-parses its inner content; plain text gets the
// inherited format with stray tags removed.
interface InlineSourceContext {
  code: readonly MarkdownInlineCode[];
  offset: number;
  unescapePipes?: boolean;
}

const inlineCodeInSource = (text: string, source?: InlineSourceContext): MarkdownInlineCode[] => source
  ? source.code.filter(range => range.start >= source.offset && range.end <= source.offset + text.length)
    .map(range => ({ ...range, start: range.start - source.offset, end: range.end - source.offset }))
  : markdownCodeRanges(text).filter(range => range.kind === 'inline');

const parseInlineInherited = (text: string, inherited: TextRunFormat, source?: InlineSourceContext): TextRun[] => {
  // Recompute inside every recursive call: outer prose marks may contain literal code.
  const code = inlineCodeInSource(text, source);
  const candidates: Array<{ start: number; end: number; content: string; format: TextRunFormat; literal?: boolean; captureStart?: number }> =
    code.map(range => ({
      start: range.start, end: range.end, content: range.value,
      format: { font: WORD_CODE_FONT }, literal: true,
    }));
  const masked = (source ? maskMarkdownCodeRanges(text, code) : withoutMarkdownCode(text, true)).replace(/[\r\n]/g, ' ');
  for (const { regex, format } of INLINE_PATTERNS) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(masked)) !== null) {
      const prefix = match[0].startsWith('<') ? match[0].indexOf('>') + 1 : (match[0].length - match[1].length) / 2;
      const captured = text.slice(match.index + prefix, match.index + prefix + match[1].length);
      candidates.push({ start: match.index, end: match.index + match[0].length, content: captured, format, captureStart: match.index + prefix });
      if (match.index === regex.lastIndex) regex.lastIndex++; // guard zero-length matches
    }
  }
  // Prefer the outermost/leftmost span: earliest start, then longest.
  candidates.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));

  const runs: TextRun[] = [];
  const pushPlain = (raw: string) => {
    // Decode after stripping actual tags: escaped tags are authored text, not markup.
    // Table escapes change only emitted text; all captures above use original offsets.
    const original = source?.unescapePipes ? raw.replace(/\\\|/g, '|') : raw;
    const clean = inherited.font === WORD_CODE_FONT ? stripStrayTags(original) : decodeBasicHtmlEntities(stripStrayTags(original));
    if (clean) runs.push(new TextRun({ text: clean, ...inherited }));
  };

  let cursor = 0;
  for (const c of candidates) {
    if (c.start < cursor) continue; // overlaps an already-chosen span
    if (c.start > cursor) pushPlain(text.slice(cursor, c.start));
    if (c.literal) runs.push(new TextRun({ text: c.content, ...inherited, ...c.format }));
    else runs.push(...parseInlineInherited(c.content, { ...inherited, ...c.format },
      source ? { ...source, offset: source.offset + c.captureStart! } : undefined));
    cursor = c.end;
  }
  if (cursor < text.length) pushPlain(text.slice(cursor));

  return runs;
};

export const parseInlineMarkdown = (text: string): TextRun[] => {
  if (!text || text.trim() === '') {
    return [new TextRun('')];
  }
  const runs = parseInlineInherited(text, {});
  return runs.length > 0 ? runs : [new TextRun('')];
};

const wordSection = (
  data: PlanData, section: 'introduction' | 'main' | 'conclusion', color: string,
): (Paragraph | Table)[] => {
  const cells = data.exportCells?.[section];
  if (!cells?.some(({ content }) => /<table\b/i.test(content)
    && markdownTableBlocks(content).some(block => block.kind === 'html'))) {
    return parseMarkdownToParagraphs(data[section], color);
  }
  // Each card is read independently on the plan screen. An open table in one cannot own the next card.
  return cells.flatMap(({ heading, content, level }) => [
    ...(heading ? parseMarkdownToParagraphs(heading, color) : []),
    ...(content ? parseMarkdownToParagraphs(content, color, planBodyIndent(level) * LEVEL) : []),
  ]);
};

export const exportToWord = async (options: WordExportOptions): Promise<void> => {
  try {
    const { data, filename = 'sermon-plan.docx', focusedSection } = options;

    const planDocTitle = t('export.planDocTitle', 'Sermon Plan: {{title}}', { title: data.sermonTitle });
    const planDocDescription = t('export.planDocDescription', 'Auto-generated sermon plan');
    const planFilenamePrefix = t('export.planFilenamePrefix', 'sermon-plan');
    const sectionIntroLabel = t('sections.introduction', 'Introduction').toUpperCase();
    const sectionMainLabel = t('sections.main', 'Main Part').toUpperCase();
    const sectionConclusionLabel = t('sections.conclusion', 'Conclusion').toUpperCase();
    // Resolve canonical section colors (strip leading '#')
    const introHex = getSectionBaseColor('introduction').replace('#', '');
    const mainHex = getSectionBaseColor('main').replace('#', '');
    const conclHex = getSectionBaseColor('conclusion').replace('#', '');

    // Create document
    const doc = new Document({
      creator: 'My Preacher Helper',
      title: planDocTitle,
      description: planDocDescription,
      styles: {
        paragraphStyles: [
          {
            id: 'customHeading1',
            name: 'Custom Heading 1',
            basedOn: 'Heading1',
            next: 'Normal',
            run: {
              size: 32,
              bold: true,
              color: '2563eb',
              font: 'Arial',
            },
            paragraph: {
              spacing: { before: 400, after: 200 },
              alignment: AlignmentType.CENTER,
            },
          },
          {
            id: 'customHeading2',
            name: 'Custom Heading 2',
            basedOn: 'Heading2',
            next: 'Normal',
            run: {
              size: 28,
              bold: true,
              color: '1e40af',
              font: 'Arial',
            },
            paragraph: {
              spacing: { before: 300, after: 200 },
              alignment: AlignmentType.CENTER,
            },
          },
          {
            id: 'sectionHeading',
            name: 'Section Heading',
            basedOn: 'Heading3',
            next: 'Normal',
            run: {
              size: 24,
              bold: true,
              font: 'Arial',
            },
            paragraph: {
              spacing: { before: 0, after: 0 },
              border: {
                bottom: {
                  color: 'auto',
                  space: 1,
                  style: BorderStyle.SINGLE,
                  size: 6,
                },
              },
            },
          },
        ],
      },
      sections: [
        {
          properties: {
            page: {
              margin: {
                top: PAGE_TWIPS.margin,    // 0.2 inch (minimal)
                right: PAGE_TWIPS.margin,
                bottom: PAGE_TWIPS.margin,
                left: PAGE_TWIPS.margin,
              },
              size: {
                width: PAGE_TWIPS.width,   // 11 inches (landscape)
                height: PAGE_TWIPS.height, // 8.5 inches (landscape)
              },
            },
            column: {
              space: PAGE_TWIPS.columnSpace, // 0.2 inch between columns
              count: PAGE_TWIPS.columns,
              equalWidth: true,
            },
          },
          children: [
            // Render different layout based on whether it's a full export (booklet) or focused
            ...(focusedSection ? [
              // Single Section Layout (Linear)
              new Paragraph({
                children: [
                  new TextRun({
                    text: data.sermonTitle,
                    bold: true,
                    size: 28,
                    color: '2563eb',
                    font: 'Arial',
                  }),
                ],
                alignment: AlignmentType.CENTER,
                spacing: { after: 200 },
              }),

              ...(data.sermonVerse ? [
                new Paragraph({
                  children: data.sermonVerse
                    .split('\n')
                    .filter(line => line.trim() !== '')
                    .map((verse, index) =>
                      new TextRun({
                        text: verse.trim(),
                        italics: true,
                        size: 18, // 9pt
                        color: '6b7280',
                        font: 'Arial',
                        break: index > 0 ? 1 : 0,
                      })
                    ),
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 400 },
                }),
              ] : []),

              ...(focusedSection === 'introduction' ? [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: sectionIntroLabel,
                      bold: true,
                      size: 28,
                      color: introHex,
                      font: 'Arial',
                    }),
                  ],
                  alignment: AlignmentType.CENTER,
                  style: 'sectionHeading',
                  spacing: { before: 200, after: 200 },
                }),
                ...wordSection(data, 'introduction', introHex),
              ] : []),

              ...((focusedSection === 'main' || focusedSection === 'mainPart') ? [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: sectionMainLabel,
                      bold: true,
                      size: 28,
                      color: mainHex,
                      font: 'Arial',
                    }),
                  ],
                  alignment: AlignmentType.CENTER,
                  style: 'sectionHeading',
                  spacing: { before: 200, after: 200 },
                }),
                ...wordSection(data, 'main', mainHex),
              ] : []),

              ...(focusedSection === 'conclusion' ? [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: sectionConclusionLabel,
                      bold: true,
                      size: 28,
                      color: conclHex,
                      font: 'Arial',
                    }),
                  ],
                  alignment: AlignmentType.CENTER,
                  style: 'sectionHeading',
                  spacing: { before: 200, after: 200 },
                }),
                ...wordSection(data, 'conclusion', conclHex),
              ] : []),

            ] : [
              // Full Export Layout (Booklet format)

              // Page 1, Left Column (Back Cover): Conclusion
              new Paragraph({
                children: [
                  new TextRun({
                    text: sectionConclusionLabel,
                    bold: true,
                    size: 28,
                    color: conclHex,
                    font: 'Arial',
                  }),
                ],
                alignment: AlignmentType.CENTER,
                style: 'sectionHeading',
                spacing: { before: 200, after: 200 },
              }),
              ...wordSection(data, 'conclusion', conclHex),

              // Break to Right Column (Front Cover) — only while the conclusion ends in the left column. One that already
              // ran into the right column lets the introduction follow it on the same page (owner, 2026-12-21); the
              // break would push the introduction a whole page on.
              ...(conclusionLeavesLeftColumn(data.conclusion) ? [] : [new Paragraph({
                children: [new ColumnBreak()],
              })]),

              // Sermon Title
              new Paragraph({
                children: [
                  new TextRun({
                    text: data.sermonTitle,
                    bold: true,
                    size: 28,
                    color: '2563eb',
                    font: 'Arial',
                  }),
                ],
                alignment: AlignmentType.CENTER,
                spacing: { after: 200 },
              }),

              // Scripture Verse (if provided)
              ...(data.sermonVerse ? [
                new Paragraph({
                  children: data.sermonVerse
                    .split('\n')
                    .filter(line => line.trim() !== '')
                    .map((verse, index) =>
                      new TextRun({
                        text: verse.trim(),
                        italics: true,
                        size: 18, // 9pt
                        color: '6b7280',
                        font: 'Arial',
                        break: index > 0 ? 1 : 0,
                      })
                    ),
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 400 },
                }),
              ] : []),

              // Introduction Section
              new Paragraph({
                children: [
                  new TextRun({
                    text: sectionIntroLabel,
                    bold: true,
                    size: 28,
                    color: introHex,
                    font: 'Arial',
                  }),
                ],
                alignment: AlignmentType.CENTER,
                style: 'sectionHeading',
                spacing: { before: 200, after: 200 },
              }),
              ...wordSection(data, 'introduction', introHex),

              // Break to Next Page (Inner Spread)
              new Paragraph({
                children: [new PageBreak()],
              }),

              // Main Section
              new Paragraph({
                children: [
                  new TextRun({
                    text: sectionMainLabel,
                    bold: true,
                    size: 28,
                    color: mainHex,
                    font: 'Arial',
                  }),
                ],
                alignment: AlignmentType.CENTER,
                style: 'sectionHeading',
                spacing: { before: 200, after: 200 },
              }),
              ...wordSection(data, 'main', mainHex),
            ]),
          ],
        },
      ],
    });

    // Generate buffer
    const buffer = await Packer.toBuffer(doc);

    // Create blob and download
    const blob = new Blob([buffer as unknown as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });

    // Generate filename with timestamp if default
    const finalFilename = filename === 'sermon-plan.docx'
      ? `${planFilenamePrefix}-${data.sermonTitle.replace(/[^a-zA-Zа-яА-Я0-9]/g, '-').toLowerCase()}-${new Date().toISOString().split('T')[0]}.docx`
      : filename;

    saveAs(blob, finalFilename);

  } catch (error) {
    console.error('Error exporting to Word:', error);
    throw new Error('Failed to export to Word document');
  }
};

export type { PlanData, WordExportOptions }; 
