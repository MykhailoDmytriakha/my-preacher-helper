import { planPartOfName, type LabelledPart } from '@/utils/planLaw';
import { shareFrom } from '@/utils/planWords';

/**
 * HIS EDITS CHANGE ONLY THE LINES THEY SPEAK OF (owner, 2026-12-27: «это убери, это добавь, тут нужно поменять»).
 *
 * The plan on the screen goes to the model line by line, each under an address («L7»). The answer names the lines of the
 * new plan: one that stays is named by its address and copied HERE, letter for letter; only a changed or a new line comes
 * with words; a line that goes is named among the removed. A line the answer has forgotten is put back in its place, so
 * nothing he did not speak of can be lost or reworded. The form (numbers, labels, indents) is this module's.
 */
export type PlanEditCell = { nodeId: string; title: string; text: string };

type LineKind = 'step' | 'verse' | 'part' | 'item' | 'text' | 'raw';
export type AddressedLine = {
  /** «L7» — counted through all the cells of the point. */
  id: string;
  /** The place of its cell among the cells. */
  cell: number;
  kind: LineKind;
  /** Without the number of a step, the mark of a list item and the indent under a step. */
  words: string;
  /** The name of a part as it is written: «Пример». */
  label?: string;
  part?: LabelledPart;
  /** The mark and the indent of a list item, as he wrote them. */
  mark?: string;
  /** Not under a step, though it stands after one. */
  outside: boolean;
  /** Lines with no empty line between them share their block. */
  block: number;
  /** As it was written: the breaks before it, its number («7) »), its indent. A line that stays is printed by them. */
  gap: string;
  number?: string;
  lead: string;
};

/** What the answer may make of a line; `item` goes on with the part above, `closing` stands after the last step. */
export const PLAN_EDIT_KINDS = ['step', 'verse', 'explanation', 'example', 'argument', 'application', 'bridge', 'recap', 'keyPhrase', 'item', 'plain', 'closing'] as const;
export type PlanEditKind = (typeof PLAN_EDIT_KINDS)[number];
export type EditedLine = { from: string | null; kind: PlanEditKind | null; place: string | null; text: string | null };
export type EditedPlan = { cells: { cell: number; lines: EditedLine[] }[]; removed: string[] };

export type PlanEditWriter = {
  label: (part: LabelledPart) => string;
  /** A verse in the Bible's own words; null when the place is not one of his. */
  verse: (place: string, words: string | null) => string | null;
  /** Which share of the words is his: said in an edit, in his thoughts or in the plan. */
  his: (words: string) => number;
};

/**
 * Asked for a shorter ending where the plan has none, the model wrote one of its own («иди за светом, а не просто
 * любуйся», lab of 2026-12-27). A new line is his words but for one of five; a changed one may be said anew by half.
 */
const HIS_IN_NEW = 0.8;
const HIS_IN_CHANGED = 0.5;

const NUMBERED = /^(\d+[.)]\s+)(\S.*)$/;
const ITEM = /^(\s*[-*+]\s+)(\S.*)$/;
const PART = /^\*\*([^*]+?):\*\*\s*(.*)$/;
const BOLD_LINE = /^\*\*[^*]+\*\*$/;
const VERSE_LINE = /^\*[^*\s](?:[^*]*[^*\s])?\*$/;
const RAW = /^(?:#{1,6}\s|\||>|```|\s*\d+[.)]\s)/;

function kindOf(written: string): Pick<AddressedLine, 'kind' | 'words' | 'label' | 'part' | 'mark'> {
  const item = ITEM.exec(written);
  if (item) return { kind: 'item', mark: item[1], words: item[2] };
  // Two spaces at the end of a line are a break he made: they stay with its words.
  const words = written.trimEnd();
  const named = PART.exec(words);
  const part = named && planPartOfName(named[1]);
  if (named && part && part !== 'text') return { kind: 'part', label: named[1], part, words: written.slice(words.length - named[2].length) };
  if (BOLD_LINE.test(words)) return { kind: 'step', words: written };
  if (VERSE_LINE.test(words)) return { kind: 'verse', words: written };
  return { kind: RAW.test(words) ? 'raw' : 'text', words: written };
}

const FENCE = /^\s*(```+|~~~+)/;

/** The lines of a cell with the breaks before each; a block of code is one line, whatever stands in it. */
function writtenLines(text: string): { gap: string; written: string }[] {
  const lines: { gap: string; written: string }[] = [];
  let gap = '';
  let fence: string | null = null;
  text.split('\n').forEach((written, index) => {
    if (fence) {
      lines[lines.length - 1].written += `\n${written}`;
      if (written.trim().startsWith(fence)) fence = null;
      return;
    }
    if (index) gap += '\n';
    if (!written.trim()) { gap += written; return; }
    lines.push({ gap, written });
    gap = '';
    fence = FENCE.exec(written)?.[1] ?? null;
  });
  return lines;
}

/** The plan of a point line by line, every line under its address. */
export function addressPlan(cells: readonly PlanEditCell[]): AddressedLine[] {
  const lines: AddressedLine[] = [];
  let block = 0;
  cells.forEach(({ text }, cell) => {
    let indent = 0;
    block += 1;
    writtenLines(text).forEach(({ gap, written }, index) => {
      const apart = !index || gap.split('\n').length > 2;
      if (apart) block += 1;
      const base = { id: `L${lines.length + 1}`, cell, block, gap };
      const numbered = NUMBERED.exec(written);
      if (numbered) {
        indent = numbered[1].length;
        lines.push({ ...base, kind: 'step', words: numbered[2], number: numbered[1], lead: '', outside: false });
        return;
      }
      // What hangs on a line that stands outside the steps stands there with it.
      const hangs = !apart && lines[lines.length - 1]?.outside;
      const under = indent > 0 && !hangs && (/^\s{2,}/.test(written) || !apart);
      const lead = under ? /^\s*/.exec(written)![0].slice(0, indent) : '';
      lines.push({ ...base, ...kindOf(written.slice(lead.length)), lead, outside: indent > 0 && !under });
    });
  });
  return lines;
}

/** Words of the answer as the words of ONE line: they open no heading, no list and no tag of their own. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
  .replace(/^(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)+/, '').replace(/</g, '&lt;').trim();
const bare = (text: string): string => oneLine(text).replace(/\*\*/g, '').replace(/^\*(.*)\*$/, '$1').trim();

type Laid = Omit<AddressedLine, 'id' | 'cell' | 'block' | 'gap' | 'lead'> & { from?: string; block?: number; gap?: string; lead?: string;
  /** It stands letter for letter as it stood. */
  kept?: true };

/** A line of the answer with words of its own; undefined when it says nothing that can be printed. */
function written({ kind, place, text }: EditedLine, old: AddressedLine | undefined, writer: PlanEditWriter): Laid | undefined {
  const words = text === null ? '' : bare(text);
  const base = { outside: old?.outside ?? false, ...(old && { from: old.id, block: old.block, gap: old.gap, lead: old.lead }) };
  if (kind === 'verse' || (kind === null && old?.kind === 'verse')) {
    const quoted = place ? writer.verse(place, words || null) : null;
    return quoted ? { ...base, kind: 'verse', words: `*${oneLine(quoted).replace(/\*/g, '')}*` } : old;
  }
  // What cannot be printed leaves the line as it was, or no line at all.
  if (!words || writer.his(words) < (old ? HIS_IN_CHANGED : HIS_IN_NEW)) return old;
  if (kind === null) {
    if (!old) return { ...base, kind: 'text', words };
    return { ...old, from: old.id, words: old.kind === 'step' && BOLD_LINE.test(old.words) ? `**${words}**` : words };
  }
  switch (kind) {
    case 'step': return { ...base, kind: 'step', outside: false, words: `**${words}**` };
    case 'item': return { ...base, kind: 'item', mark: old?.mark ?? '- ', words };
    case 'plain': return { ...base, kind: 'text', words };
    case 'closing': return { ...base, kind: 'text', outside: true, words };
    default: return { ...base, kind: 'part', part: kind, outside: kind === 'bridge' || base.outside, words,
      label: old?.part === kind && old.label ? old.label : writer.label(kind) };
  }
}

/** Every line of a cell that the answer neither kept, nor changed, nor removed goes back behind the line it stood after. */
function withForgotten(lines: readonly Laid[], own: readonly AddressedLine[], known: ReadonlySet<string>): Laid[] {
  const all = [...lines];
  own.forEach((line, index) => {
    if (known.has(line.id)) return;
    const before = own.slice(0, index).reverse().find(({ id }) => all.some(({ from }) => from === id));
    all.splice(before ? all.findIndex(({ from }) => from === before.id) + 1 : 0, 0, { ...line, from: line.id, kept: true });
  });
  return all;
}

const isBareName = ({ kind, words }: Laid) => kind === 'part' && !words;

/** A name whose lines are all gone goes too; one with words of its own over a list becomes the first line of it. */
function tidyParts(lines: readonly Laid[], own: readonly AddressedLine[]): Laid[] {
  return lines.flatMap((line, index): Laid[] => {
    const next = lines[index + 1];
    // A lead-in leads out of the point: put before its steps, it is the question he begins with, not a lead-in.
    if (!line.kept && line.part === 'bridge' && line.words && lines.slice(index).some(({ kind }) => kind === 'step')) return [{ ...line, kind: 'text' }];
    if (isBareName(line) && next?.kind !== 'item') {
      const stood = own[own.findIndex(({ id }) => id === line.from) + 1];
      return line.kept && stood?.kind !== 'item' ? [line] : [];
    }
    if (line.kind === 'part' && line.words && next?.kind === 'item' && !next.kept) {
      return [{ ...line, kept: undefined, words: '' }, { kind: 'item', mark: '- ', words: line.words, outside: line.outside }];
    }
    return [line];
  });
}

function bodyOf(line: Laid): string {
  if (line.kind === 'item') return `${line.mark ?? '- '}${line.words}`;
  if (line.kind === 'part') return `**${line.label}:**${line.words ? ` ${line.words}` : ''}`;
  return line.words;
}

const joined = (line: Laid, before: Laid): boolean => (line.block !== undefined && line.block === before.block)
  || (line.kind === 'item' && (before.kind === 'item' || isBareName(before)));

function cellText(lines: readonly Laid[], own: readonly AddressedLine[]): string {
  const steps = lines.filter(({ kind }) => kind === 'step');
  const wereNumbered = own.filter(({ number }) => number);
  // The same steps in their order keep the numbers they were written with; any other plan is counted from its first one.
  const asWritten = steps.length === wereNumbered.length && steps.every(({ from }, index) => from === wereNumbered[index].id);
  const numbers = asWritten ? steps.length > 0 : steps.length > 1 || steps.some(({ words }) => !BOLD_LINE.test(words.trimEnd()));
  const [, start, sign] = /^(\d+)([.)])/.exec(wereNumbered[0]?.number ?? '1.')!;
  let number = Number(start) - 1;
  let indent = '';
  let sameStep = false;
  return lines.reduce((text, line, index) => {
    let body = bodyOf(line);
    if (line.kind === 'step' && numbers) {
      number += 1;
      const mark = asWritten && line.number ? line.number : `${number}${sign} `;
      sameStep = mark.length === line.number?.length;
      indent = ' '.repeat(mark.length);
      body = `${mark}${body}`;
    } else if (indent && !line.outside) {
      const lead = line.kept && sameStep && line.lead !== undefined ? line.lead : indent;
      body = `${lead}${lead === indent && line.kind === 'raw' && line.lead === '' ? body.replace(/\n/g, `\n${indent}`) : body}`;
    }
    const before = lines[index - 1];
    if (!before) return `${line.kept && line.from === own[0]?.id ? line.gap : ''}${body}`;
    const follows = line.kept && before.from !== undefined && own[own.findIndex(({ id }) => id === line.from) - 1]?.id === before.from;
    return `${follows ? text : text.trimEnd()}${follows ? line.gap : joined(line, before) ? '\n' : '\n\n'}${body}`;
  }, '');
}

/**
 * A line moved or made shorter is often written anew without its address, and the old one is left standing or removed:
 * the question stood in the plan twice. Words that stand in a line of the plan ARE that line. One that goes or is
 * forgotten is taken by its shorter form; one that stays, only by the whole of it.
 */
function addressed(given: readonly EditedLine[], own: readonly AddressedLine[]): EditedLine[] {
  const kept = new Set(given.map(({ from }) => from));
  const taken = new Set<string>();
  return given.map((line) => {
    if (line.from !== null || !line.text || line.kind === 'verse') return line;
    const text = line.text;
    const same = own.find(({ id, kind, words }) => !taken.has(id) && kind !== 'verse' && shareFrom(words, text) >= SAME_LINE
      && (!kept.has(id) || shareFrom(text, words) >= SAME_LINE));
    if (!same) return line;
    taken.add(same.id);
    return { ...line, from: same.id, kind: line.kind === 'plain' || line.kind === 'closing' ? null : line.kind };
  });
}
const SAME_LINE = 0.8;

/** The new plan of every cell, in the order of the cells. */
export function applyPlanEdit(cells: readonly PlanEditCell[], lines: readonly AddressedLine[], answer: EditedPlan, writer: PlanEditWriter): string[] {
  const byId = new Map(lines.map((line) => [line.id, line]));
  const removed = new Set(answer.removed.map((id) => id.trim()));
  const used = new Set<string>();
  const ownOf = (cell: number) => lines.filter((line) => line.cell === cell);
  const laid = cells.map((_, cell) => addressed(answer.cells.filter((given) => given.cell === cell).flatMap(({ lines: given }) => given), ownOf(cell)).flatMap((line): Laid[] => {
    const old = line.from === null ? undefined : byId.get(line.from.trim());
    // An address said twice is one line. One of another cell is a line he moves only when it is told to go from there.
    if (old && (used.has(old.id) || (old.cell !== cell && !removed.has(old.id)))) return [];
    if (old) used.add(old.id);
    const asItStands = line.text === null && line.place === null && line.kind === null;
    if (asItStands) return old ? [{ ...old, from: old.id, ...(old.cell === cell && { kept: true as const }) }] : [];
    const made = written(line, old, writer);
    if (!made) return [];
    return [made === old ? { ...old, from: old.id, kept: true } : { ...made, ...(old && { from: old.id }) }];
  }));
  const known = new Set([...used, ...removed]);
  return laid.map((given, cell) => {
    const own = ownOf(cell);
    const all = withForgotten(given, own, known);
    // Nothing in this cell was spoken of: it is what it was, to the last space.
    if (all.length === own.length && all.every(({ kept, from }, index) => kept && from === own[index].id)) return cells[cell].text;
    return cellText(tidyParts(all, own), own);
  });
}
