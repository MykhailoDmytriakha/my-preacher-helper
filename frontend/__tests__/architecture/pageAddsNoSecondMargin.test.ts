import fs from 'fs';
import path from 'path';

import * as phoneWidth from '@/utils/phoneWidth';

/**
 * A private page stands in the shell's 16px margin (`PrivateChrome`). A page container that adds its own side padding on a
 * phone pays twice, and the text comes out narrow: the plan had 210px of 368 that way (the owner, 2026-12-19 and 20).
 * The rule and its classes: `app/utils/phoneWidth.ts`.
 */
const PAGES = path.join(process.cwd(), 'app/(pages)/(private)');

const sources = (folder: string): string[] => fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(folder, entry.name);
  if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(full);
  return entry.name.endsWith('.tsx') ? [full] : [];
});

/** A page's container centres itself and limits its width; a side padding without a breakpoint is the second margin. */
export const secondMargins = (source: string): string[] =>
  Array.from(source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g), match => match[1] ?? match[2])
    .filter(classes => {
      const list = classes.split(/\s+/);
      return list.includes('mx-auto') && list.some(item => item.startsWith('max-w-')) && !list.includes('fixed')
        // A framed card on the page keeps its padding: that is the card's, not the page's.
        && !list.includes('border')
        && (list.some(item => /^(px|pl|pr)-[1-9]/.test(item)) || (list.some(item => /^p-[1-9]/.test(item)) && !list.includes('px-0')));
    });

describe('a page adds no side margin of its own on a phone', () => {
  it('finds a second margin, and leaves a margin that starts at a breakpoint alone', () => {
    expect(secondMargins('<div className="mx-auto max-w-3xl px-4 py-6">')).toHaveLength(1);
    expect(secondMargins('<div className="max-w-2xl mx-auto p-8 text-center">')).toHaveLength(1);
    expect(secondMargins('<div className="mx-auto max-w-3xl pl-4 pr-4">')).toHaveLength(1);
    expect(secondMargins('<div className={`mx-auto max-w-3xl ${PAGE_SIDE[4]} py-6`}>')).toEqual([]);
    expect(secondMargins('<div className="mx-auto max-w-3xl p-10 px-0">')).toEqual([]);
    expect(secondMargins('<div className="mx-auto max-w-3xl py-6 sm:px-4">')).toEqual([]);
  });

  it('has no page container with one', () => {
    const found = sources(PAGES).flatMap(file => secondMargins(fs.readFileSync(file, 'utf8')).map(classes => `${path.relative(PAGES, file)}: ${classes}`));
    expect(found).toEqual([]);
  });
});

describe('the classes of the rule', () => {
  const px = (classes: string, name: string): number => {
    const found = classes.split(' ').find(item => new RegExp(`^${name}-[\\d.]+$`).test(item));
    return found ? Number(found.slice(name.length + 1)) * 4 : 0;
  };
  const SHELL = 16;

  it('leave at most 32px of emptiness on one side of a text, however the frames are nested', () => {
    const card = SHELL + px(phoneWidth.CARD_SIDE[5], 'px');
    const board = SHELL - px(phoneWidth.BOARD_EDGE, '-mx') + px(phoneWidth.OUTER_FRAME_SIDE[3], 'px') + 2 * px(phoneWidth.INNER_FRAME_SIDE[4], 'px');
    const framesInCard = card - px(phoneWidth.FRAMES_IN_CARD, '-mx') + px(phoneWidth.INNER_FRAME_SIDE[4], 'px');
    const boxInCard = card - px(phoneWidth.BOX_IN_CARD[4], '-mx') + px(phoneWidth.BOX_IN_CARD[4], 'px');
    const boxInBox = card - px(phoneWidth.BOX_OF_BOXES[3], '-mx') + px(phoneWidth.BOX_OF_BOXES[3], 'px') - px(phoneWidth.BOX_IN_CARD[3], '-mx') + px(phoneWidth.BOX_IN_CARD[3], 'px');
    expect({ card, board, framesInCard, boxInCard, boxInBox }).toEqual({ card: 32, board: 28, framesInCard: 28, boxInCard: 32, boxInBox: 32 });
  });

  it('keep 4px between the line of a frame and the line of what steps out inside it', () => {
    expect(px(phoneWidth.CARD_SIDE[5], 'px') - px(phoneWidth.FRAMES_IN_CARD, '-mx')).toBe(4);
    expect(px(phoneWidth.CARD_SIDE[5], 'px') - px(phoneWidth.BOX_OF_BOXES[3], '-mx')).toBe(4);
    expect(px(phoneWidth.BOX_OF_BOXES[3], 'px') - px(phoneWidth.BOX_IN_CARD[3], '-mx')).toBe(4);
  });

  it('give every place back its own step from 640px up', () => {
    const steps = Object.values(phoneWidth).flatMap(entry => (typeof entry === 'string' ? [] : Object.entries(entry)));
    expect(steps.length).toBeGreaterThan(0);
    steps.forEach(([step, classes]) => expect(classes.split(' ')).toContain(`sm:px-${step}`));
    [phoneWidth.BOARD_EDGE, phoneWidth.WORDS_IN_OUTER_FRAME, phoneWidth.FRAMES_IN_CARD, ...Object.values(phoneWidth.BOX_IN_CARD)]
      .forEach(classes => expect(classes.split(' ')).toContain('sm:mx-0'));
    // A background to the window's edges: it steps over the shell's margin (`PrivateChrome`) and gives the same back to its words.
    expect(phoneWidth.FULL_BLEED.split(' ')).toEqual(['-mx-4', 'sm:-mx-6', 'sm:px-6', 'lg:-mx-8', 'lg:px-8']);
  });
});
