import { readMarkdownHtml } from '@/utils/markdownHtml';
import { preparePlanMarkdown } from '@/utils/planHierarchy';
import { planPartOfName, type LabelledPart } from '@/utils/planLaw';
import { textOf } from '@/utils/planPartBlocks';
import { alignSequences } from '@/utils/textAlignment';

import type { Element, Root, RootContent } from 'hast';

/**
 * TWO TEXTS OF ONE PLAN CELL, LINE UNDER LINE (owner, 2026-12-21: «не в горизонтали, а в вертикали. И как у GitHub»).
 *
 * The lines are the lines a person reads — a verse, the name of a part, a line of a list — not the lines of Markdown:
 * the same thought typed as «**Пример:** …» and as a list under «**Пример:**» is the same thought. A line that only
 * changed its words stands twice, the one that goes over the one that comes, with the changed words marked.
 */
export type PlanLineKind = 'heading' | 'step' | 'verse' | 'part' | 'text';

/** Words of a line with one look: bold, slanted, and — on a line that changed — whether they are the change. */
export type PlanWords = { text: string; strong?: true; slanted?: true; changed?: true };

export type PlanLine = {
  kind: PlanLineKind;
  text: string;
  words: PlanWords[];
  /** How many lines of his it hangs on: «Когда помогаем ближнему:» with «Молимся за него» inside it is not two lines side by side. */
  under: number;
  /** The number a step wears. It is not compared: a step that only moved down is the same step. */
  number?: number;
  part?: LabelledPart;
};

export type ComparisonLine = PlanLine & { op: ' ' | '-' | '+' };

const isElement = (node: RootContent | Element): node is Element => node.type === 'element';
const isList = (node: RootContent): boolean => isElement(node) && /^[ou]l$/.test(node.tagName);
const HEADING = /^h[1-6]$/;

/** The words of a line with their look, one run per look. */
function wordsOf(nodes: readonly RootContent[], look: Omit<PlanWords, 'text'> = {}): PlanWords[] {
  return nodes.flatMap((node): PlanWords[] => {
    if (node.type === 'text') return [{ ...look, text: node.value }];
    if (!isElement(node)) return [];
    if (node.tagName === 'br') return [{ ...look, text: ' ' }];
    // Where a link leads and what a picture is cannot be seen in the words: they are said beside them.
    if (node.tagName === 'img') return [{ ...look, text: `${node.properties.alt ?? ''} (${node.properties.src ?? ''})` }];
    const leads = node.tagName === 'a' ? String(node.properties.href ?? '') : '';
    if (leads && leads !== textOf(node)) return [...wordsOf(node.children, look), { ...look, text: ` (${leads})` }];
    const inner = node.tagName === 'strong' ? { ...look, strong: true as const } : node.tagName === 'em' ? { ...look, slanted: true as const } : look;
    return wordsOf(node.children, inner);
  });
}

/** One space between words, none at the ends: how a line is typed is not what it says. */
function tidy(words: readonly PlanWords[]): PlanWords[] {
  const runs: PlanWords[] = [];
  for (const { text, ...look } of words) {
    const before = runs[runs.length - 1]?.text ?? ' ';
    const clean = text.replace(/\s+/g, ' ');
    const kept = before.endsWith(' ') ? clean.replace(/^ /, '') : clean;
    if (kept) runs.push({ ...look, text: kept });
  }
  const last = runs[runs.length - 1];
  if (last) last.text = last.text.replace(/ $/, '');
  return runs.filter(({ text }) => text);
}

const lineText = (words: readonly PlanWords[]) => words.map(({ text }) => text).join('');
const line = (kind: PlanLineKind, words: PlanWords[], rest: Partial<PlanLine> = {}): PlanLine[] =>
  words.length ? [{ kind, words, text: lineText(words), under: 0, ...rest }] : [];

const partName = (node: RootContent | undefined): LabelledPart | undefined => {
  const part = node && isElement(node) && node.tagName === 'strong' && /[:：]\s*$/.test(textOf(node)) ? planPartOfName(textOf(node)) : null;
  return part && part !== 'text' ? part : undefined;
};

/** One line of the page: the name of a part leaves its words on a line of their own, however they were typed. */
function readLine(nodes: readonly RootContent[], number?: number): PlanLine[] {
  const content = nodes.filter((node) => !(node.type === 'text' && !node.value.trim()));
  const part = partName(content[0]);
  if (part) {
    const name = tidy([{ text: textOf(content[0] as Element) }]);
    const said = tidy(wordsOf(nodes.slice(nodes.indexOf(content[0]) + 1)));
    return [...line('part', name, { part }), ...line('text', said)];
  }
  const only = content.length === 1 && isElement(content[0]) ? content[0].tagName : undefined;
  const words = tidy(wordsOf(nodes));
  if (number !== undefined) return line(only === 'strong' ? 'step' : 'text', words, { number });
  return line(only === 'em' ? 'verse' : 'text', words);
}

/** The lines a person reads in the text of one cell. */
export function planLines(markdown: string): PlanLine[] {
  const lines: PlanLine[] = [];
  const read = (parent: Root | Element, number?: number, under = 0) => {
    const first = lines.length;
    const add = (found: PlanLine[]) => { lines.push(...found.map((item) => ({ ...item, under }))); };
    let marker = number;
    let loose: RootContent[] = [];
    const flush = () => {
      if (!loose.length) return;
      const found = readLine(loose, marker);
      if (found.length) marker = undefined;
      add(found);
      loose = [];
    };
    for (const node of parent.children as RootContent[]) {
      if (node.type === 'text' || (isElement(node) && !/^(p|h[1-6]|[ou]l|li|blockquote|pre|table|thead|tbody|tr|div|section|hr)$/.test(node.tagName))) {
        loose.push(node);
        continue;
      }
      flush();
      if (!isElement(node)) continue;
      if (node.tagName === 'p') {
        const found = readLine(node.children, marker);
        if (found.length) marker = undefined;
        add(found);
      } else if (HEADING.test(node.tagName)) add(line('heading', tidy(wordsOf(node.children))));
      else if (isList(node)) {
        const start = typeof node.properties.start === 'number' ? node.properties.start : 1;
        // A list under the name of a part or under a step holds its lines side by side; a list inside a line hangs on it.
        const own = lines.slice(first);
        const hangs = 'tagName' in parent && parent.tagName === 'li' && own.length > 0 && own[0].kind !== 'step' && own[0].kind !== 'part' && own[own.length - 1].kind !== 'part';
        node.children.filter(isElement).forEach((item, index) => read(item, node.tagName === 'ol' ? start + index : undefined, under + (hangs ? 1 : 0)));
      } else if (node.tagName === 'tr') add(line('text', tidy(node.children.filter(isElement).flatMap((cell, index) => [...(index ? [{ text: ' · ' }] : []), ...wordsOf(cell.children)]))));
      else if (node.tagName === 'pre') node.children.map(textOf).join('').split('\n').forEach((text) => add(line('text', tidy([{ text }]))));
      else read(node, undefined, under);
    }
    flush();
  };
  read(readMarkdownHtml(preparePlanMarkdown(markdown)));
  return lines;
}

/** A place in Scripture is one word: «Мф 21:28» against «Мф 21:28–29» is another place, not a longer number. */
const TOKENS = /(?:[1-3]\s?)?\p{Lu}\p{Ll}+\.?\s\d+:\d+(?:[–—-]\d+(?::\d+)?)?(?:,\s?\d+(?:[–—-]\d+)?)*|[\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}\s]|\s+/gu;
const SAYS = /[\p{L}\p{N}]/u;
const tokens = (text: string): string[] => text.match(TOKENS) ?? [];
/** Punctuation and spaces hold words together but never outweigh one. */
const sameWord = (left: string, right: string) => (left !== right ? 0 : SAYS.test(left) ? 1 : 0.01);

/** From this share of common words two lines are one line said anew; below it they are two lines. */
const ONE_LINE = 0.5;
/** A cell longer than this is compared by whole lines only. */
const MAX_LINES = 200;

function alikeLines(left: PlanLine, right: PlanLine, exact: boolean): number {
  if (left.kind !== right.kind) return 0;
  if (left.kind === 'part') return left.part === right.part ? 1.5 : 0;
  if (left.text === right.text) return 1.5;
  if (exact) return 0;
  const a = tokens(left.text).filter((word) => SAYS.test(word)), b = tokens(right.text).filter((word) => SAYS.test(word));
  if (!a.length || !b.length) return 0;
  const common = alignSequences(a, b, (x, y) => (x === y ? 1 : 0)).filter(([x, y]) => x !== null && y !== null).length;
  const share = (2 * common) / (a.length + b.length);
  return share >= ONE_LINE ? share : 0;
}

/** The runs of a line cut where its changed stretches begin and end. */
function markChanged(words: readonly PlanWords[], stretches: readonly { from: number; to: number }[]): PlanWords[] {
  const cuts = [...new Set(stretches.flatMap(({ from, to }) => [from, to]))].sort((x, y) => x - y);
  const marked: PlanWords[] = [];
  let at = 0;
  for (const { text, ...look } of words) {
    const end = at + text.length;
    const points = [at, ...cuts.filter((cut) => cut > at && cut < end), end];
    for (let index = 0; index + 1 < points.length; index += 1) {
      const from = points[index], to = points[index + 1];
      const changed = stretches.some((stretch) => stretch.from <= from && to <= stretch.to);
      marked.push({ ...look, text: text.slice(from - at, to - at), ...(changed && { changed: true as const }) });
    }
    at = end;
  }
  return marked;
}

/** The changed words of each side. A stretch does not begin or end with a space: a mark lies on words. */
function changedWords(left: PlanLine, right: PlanLine): [PlanWords[], PlanWords[]] {
  const sides = [{ at: 0, stretches: [] as { from: number; to: number }[] }, { at: 0, stretches: [] as { from: number; to: number }[] }];
  const step = (side: (typeof sides)[number], word: string, changed: boolean) => {
    const last = side.stretches[side.stretches.length - 1];
    if (changed && last?.to === side.at) last.to += word.length;
    else if (changed) side.stretches.push({ from: side.at, to: side.at + word.length });
    side.at += word.length;
  };
  for (const [x, y] of alignSequences(tokens(left.text), tokens(right.text), sameWord)) {
    if (x !== null) step(sides[0], x, y === null);
    if (y !== null) step(sides[1], y, x === null);
  }
  const trimmed = (text: string, stretches: { from: number; to: number }[]) => stretches.flatMap(({ from, to }) => {
    const inside = text.slice(from, to);
    const start = from + (inside.length - inside.trimStart().length), end = to - (inside.length - inside.trimEnd().length);
    return end > start ? [{ from: start, to: end }] : [];
  });
  return [markChanged(left.words, trimmed(left.text, sides[0].stretches)), markChanged(right.words, trimmed(right.text, sides[1].stretches))];
}

/** What stands, what goes and what comes when `after` takes the place of `before`, in the order of the page. */
export function comparePlanTexts(before: string, after: string): ComparisonLine[] {
  const left = planLines(before), right = planLines(after);
  const exact = left.length > MAX_LINES || right.length > MAX_LINES;
  return alignSequences(left, right, (x, y) => alikeLines(x, y, exact)).flatMap(([x, y]): ComparisonLine[] => {
    if (y === null) return [{ ...(x as PlanLine), op: '-' }];
    if (x === null) return [{ ...y, op: '+' }];
    if (x.kind === 'part' || (x.text === y.text && x.under === y.under)) return [{ ...y, op: ' ' }];
    // The same words in another place among the lines: the indent is what changed.
    if (x.text === y.text) return [{ ...x, op: '-' }, { ...y, op: '+' }];
    const [gone, came] = changedWords(x, y);
    return [{ ...x, op: '-', words: gone }, { ...y, op: '+', words: came }];
  });
}

/** How many lines go and how many come over all the cells of a point. */
export function countPlanChanges(pairs: readonly (readonly [before: string, after: string])[]): { goes: number; comes: number } {
  const lines = pairs.flatMap(([before, after]) => comparePlanTexts(before, after));
  return { goes: lines.filter(({ op }) => op === '-').length, comes: lines.filter(({ op }) => op === '+').length };
}

/** What a text says, line by line, whatever the Markdown it is typed in. */
export const planReading = (markdown: string): string =>
  planLines(markdown).map(({ kind, part, text, under }) => `${kind}${under || ''} ${part ?? text}`).join('\n');

/** Two texts that read the same, however they are typed. */
export const readsTheSame = (left: string, right: string): boolean => left === right || planReading(left) === planReading(right);
