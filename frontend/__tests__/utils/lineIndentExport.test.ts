import { Document, Packer, Paragraph, Table } from 'docx';
import JSZip from 'jszip';

import { LINE_INDENT_STEP as STEP } from '@/utils/lineIndent';
import { planMarkdownToPlainText } from '@/utils/planHierarchy';

import { parseMarkdownToParagraphs } from '../../utils/wordExport';

/* A structure built in the editor is the same structure on paper (owner, 2026-12-27). */
const placesInWord = async (markdown: string) => {
  const children = parseMarkdownToParagraphs(markdown) as Array<Paragraph | Table>;
  const zip = await JSZip.loadAsync(await Packer.toBuffer(new Document({ sections: [{ children }] })));
  const xml = await zip.file('word/document.xml')!.async('string');
  return [...xml.matchAll(/<w:p>.*?<\/w:p>/g)].map(([paragraph]) => [
    [...paragraph.matchAll(/<w:t[^>]*>([^<]*)/g)].map(match => match[1]).join(''),
    Number(/w:left="(\d+)"/.exec(paragraph)?.[1] ?? 0),
  ] as [string, number]);
};

const PLAIN = '**Label:**\n\n- One\n- Two\n\n1. Step\n\n   Verse\n\n## Title\n\n> Quote';
const MOVED = `${STEP}**Label:**\n\n- ${STEP}One\n- ${STEP}Two\n\n1. ${STEP}Step\n\n   Verse\n\n## ${STEP}Title\n\n> ${STEP}Quote`;

it('Word: every moved line stands one level further, with its marker and what it holds', async () => {
  const [before, after] = [await placesInWord(PLAIN), await placesInWord(MOVED)];
  expect(after.map(([words]) => words)).toEqual(before.map(([words]) => words));
  expect(after.map(([words, left], at) => [words, left - before[at][1]])).toEqual(before.map(([words]) => [words, 200]));
});

it('Word: a quote, code and a table under a moved item go with it', async () => {
  const under = '\n\n  Verse\n\n  > Quote\n\n  ```\n  Code\n  ```\n\n- Next';
  const [before, after] = [await placesInWord(`- Head${under}`), await placesInWord(`- ${STEP}Head${under}`)];
  expect(after.map(([words, left], at) => [words, left - before[at][1]])).toEqual([['• Head', 200], ['Verse', 200], ['Quote', 200], ['Code', 200], ['• Next', 0]]);
});

it('plain text: the marker goes with its item', () => {
  expect(planMarkdownToPlainText(`Label\n\n- ${STEP}One\n  - Under\n- Two`)).toBe(`Label\n\n${STEP}- One\n${STEP}  - Under\n- Two`);
});
