import { planMarkdownToPlainText } from '@/utils/planHierarchy';

/**
 * HOW MUCH OF A PRINTED COLUMN A SECTION OF A PLAN TAKES, estimated without Word.
 *
 * The owner prints a plan as a booklet (2026-12-20/21): the first page is its cover, the conclusion on the back (left
 * column), the introduction on the front (right column). Whether the introduction starts the right column depends on
 * where the conclusion ends, and only Word knows that when it lays the page out. This counts the plan's own lines —
 * their letters, their indent, the type they are set in — as `wordExport.ts` prints them (ten-point serif body,
 * eleven-point heading, ten points a level).
 *
 * Calibrated 2026-12-21 against a CoreText layout of the exported file on 15 real plan sections of 0.4–3.8 columns
 * (`.howto/check-a-word-export.md`): it never ran short, and ran long by 0.03–0.09 of a column near one column.
 */
export const WORD_COLUMN = { widthPt: 373.8, heightPt: 583.2 } as const;

const BODY = { size: 10, lineGap: 1.15, letterEm: 0.47 } as const;
const HEADING = { size: 11, lineGap: 1.15, letterEm: 0.56 } as const;
const LEVEL_PT = 10;
const MARKER = /^(-|\d+\.)\s/;

/** What Word prints of a line: no HTML markup, no link address, no emphasis marks. */
const printed = (markdown: string): string => markdown
  .replace(/<[^>]+>/g, ' ')
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
const plainHeading = (text: string): string => text.replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim();

const lineCount = (text: string, widthPt: number, type: { size: number; letterEm: number }): number => {
  const perLine = Math.max(8, Math.floor(widthPt / (type.size * type.letterEm)));
  // Words wrap whole: a line holds a little less than its letters allow.
  return Math.max(1, Math.ceil(text.length / (perLine * 0.94)));
};

/** Columns the section's body takes, its own label not counted. */
export const estimateWordColumns = (markdown: string): number => {
  const source = printed(markdown);
  // A heading is a line the Markdown marks as one; a verse or a sentence at the edge is body text.
  const headings = new Set(Array.from(source.matchAll(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/gm), ([, text]) => plainHeading(text)));
  let heightPt = 0;
  for (const raw of planMarkdownToPlainText(source).split('\n')) {
    const text = raw.trim();
    if (!text) continue;
    const depth = Math.floor((raw.length - raw.trimStart().length) / 2);
    const type = depth === 0 && headings.has(plainHeading(text)) ? HEADING : BODY;
    const indentPt = depth * LEVEL_PT + (MARKER.test(text) ? LEVEL_PT : 0);
    heightPt += lineCount(text, WORD_COLUMN.widthPt - indentPt, type) * type.size * type.lineGap;
  }
  return heightPt / WORD_COLUMN.heightPt;
};

/**
 * Whether the conclusion surely ends in the right column of the cover, where the introduction can follow it. Its
 * label takes about 0.06 of the left column, and the estimate runs long by up to 0.09 there, so only a body estimated
 * past 1.1 columns has left the left column at the longest error seen. Below that the export keeps the column break:
 * an introduction under a short conclusion would start on the back of the booklet, which is worse than starting it a
 * page later. Past two columns the cover is full anyway, and the break keeps the introduction at a column's top.
 */
export const conclusionLeavesLeftColumn = (conclusion: string): boolean => {
  const columns = estimateWordColumns(conclusion);
  return columns > 1.1 && columns <= 2;
};
