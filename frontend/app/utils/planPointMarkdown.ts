import { storedCueCard } from '@/utils/planCueCard';
import { planSteps, POINT_ITSELF, type PlanItem, type PlanStep, type PlanStepsInput } from '@/utils/planSteps';
import { sortSubPointsByPosition } from '@/utils/subPoints';

import type { PlanPointParts } from '@/config/schemas/zod/planPointParts.zod';
import type { OutlinePoint, SubPoint } from '@/models/models';
import type { LabelledPart } from '@/utils/planLaw';

/**
 * Every field is ONE line of the plan. Kept to one line, the only line that opens with `### ` is a group heading this
 * assembler writes — a line break could otherwise start a heading of its own, on screen and in `planPointContentCells`.
 * A «<» is written as text, so no tag in an answer reaches past its line.
 */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(/</g, '&lt;');

/** What a generated point says under one sub-point. The id says whose cell it is; the title only names it on a page. */
export type PlanPointGroup = { subPointId: string; title: string; text: string };
/**
 * A generated point: the text as one page, and — when the point has sub-points — the same text group by group. A title
 * cannot say whose the words are: two sub-points may both be called «Прощение», and the words of one would be laid over
 * what he wrote by hand under the other. Only an answer generated before 2026-12-20 comes without its groups.
 */
export type PlanPointAnswer = { content: string; /** What stands in the point's own cell beside its groups. */ own?: string; groups?: PlanPointGroup[] };

export interface PlanPointWriter extends PlanStepsInput {
  subPoints?: SubPoint[];
  /** The sub-point each of his thoughts lies under, in their order. */
  thoughtSubPoints?: (string | null | undefined)[];
  /** A part's name in the language of the plan (`plan.law.<part>.name`). */
  label: (part: LabelledPart) => string;
}

/** A verse is an italic line of its own or the end of his — the same verse line a plan made from a note has. */
function itemLine({ text, verse, named }: PlanItem): string {
  const said = text ? `${oneLine(text)}${named.length ? ` (${named.join('; ')})` : ''}` : '';
  return [said, verse ? `*${oneLine(verse)}*` : ''].filter(Boolean).join(' — ');
}

/** One part of a step: its name and its words on one line, or its name over a list. A part with nothing leaves no trace. */
function partBlocks({ part, items }: PlanStep['parts'][number], label: PlanPointWriter['label']): string[] {
  const lines = items.map(itemLine);
  if (part === 'text') return lines;
  return [lines.length === 1 ? `**${label(part)}:** ${lines[0]}` : `**${label(part)}:**\n${lines.map((line) => `- ${line}`).join('\n')}`];
}

const indented = (block: string, by: number): string => block.split('\n').map((line) => `${' '.repeat(by)}${line}`).join('\n');

/** Several steps are numbered, each by its name; a single one has none: the heading above it names it already. */
function numbered(steps: { blocks: string[] }[]): string[] {
  if (steps.length < 2) return steps.flatMap(({ blocks }) => blocks);
  return steps.flatMap(({ blocks }, index) => {
    const marker = `${index + 1}. `;
    return blocks.map((block, at) => (at ? indented(block, marker.length) : `${marker}${indented(block, marker.length).trimStart()}`));
  });
}

/**
 * A PLAN POINT AS MARKDOWN (the law: `utils/planLaw.ts`; who stands where: `utils/planSteps.ts`). The words of every
 * verse are the app's Bible's, and the form is this module's, so every answer reads the same on the page, in
 * «Проповедовать», in print and in Word:
 *
 *   ### {sub-point}                      — only when the point has sub-points of the preacher's own
 *   {what he says before the first text} — only when a thought opens the point without a verse of its own
 *
 *   1. **{step}**                        — only when there are several: a long point is split by its key texts
 *
 *      *{Ис 6:8: "…вот я, пошли меня."}* — the text read
 *
 *      **Объяснение:** {his words}       — a part's name, then its words; several lines stand as a list under the name
 *
 *   **Подводка:** {…}                    — an introduction ends with it; a conclusion ends on its last text and key phrase
 *
 * A part the thoughts do not hold leaves no trace.
 */
export function assemblePlanPoint(answer: PlanPointParts, writer: PlanPointWriter): PlanPointAnswer {
  const subPoints = sortSubPointsByPosition(writer.subPoints);
  const under = (source: number) => subPoints.findIndex(({ id }) => id === writer.thoughtSubPoints?.[source]);
  const point = planSteps(answer, writer, subPoints.length, under);
  const opening = (index: number) => point.entries.filter(({ subPoint }) => subPoint === index).map(({ text }) => oneLine(text));
  const steps = point.steps
    .map((step) => ({ subPoint: step.subPoint, blocks: [...(step.name ? [`**${oneLine(step.name)}**`] : []), ...step.parts.flatMap((part) => partBlocks(part, writer.label))] }));
  const cell = (index: number) => [...opening(index), ...numbered(steps.filter((step) => step.subPoint === index))].join('\n\n');
  if (!subPoints.length) return { content: cell(0) };
  const { all, page, own } = pointPage(cell(POINT_ITSELF), subPoints, cell);
  return { content: page, ...(own && { own }), groups: all.filter(({ text }) => text) };
}

/** The cells of a point with sub-points as one page, and group by group. */
function pointPage(own: string, subPoints: readonly SubPoint[], cell: (index: number) => string): { page: string; own: string; all: PlanPointGroup[] } {
  const all = subPoints.map(({ id, text }, index): PlanPointGroup => ({ subPointId: id, title: text.replace(/\s+/g, ' ').trim(), text: cell(index) }));
  // A tab opened before this version reads the page by its headings: an empty sub-point holds its place before the next
  // one of the same title, or the words of that one would go over what he wrote in it.
  const onPage = all.filter(({ text, title }, index) => text || all.slice(index + 1).some((later) => later.text && later.title === title));
  return { page: [own, ...onPage.map(groupPage)].filter(Boolean).join('\n\n'), own, all };
}

/**
 * The plan of a point after a round of edits (`utils/planLineEdits.ts`), cell by cell: its own, then its sub-points in
 * their order. A sub-point he has emptied stays among the groups with no words, so its cell is emptied too.
 */
export function editedPlanPoint([own, ...rest]: readonly string[], subPoints: SubPoint[] | undefined): PlanPointAnswer {
  const ordered = sortSubPointsByPosition(subPoints);
  if (!ordered.length) return { content: own };
  const { page, all } = pointPage(own, ordered, (index) => rest[index] ?? '');
  return { content: page, ...(own && { own }), groups: all };
}

/** A group as it stands on a page: the cell of the sub-point shows the title itself. */
const groupPage = ({ title, text }: PlanPointGroup): string => `### ${title}${text && `\n\n${text}`}`;

/** What the server keeps of a generated point: the finished text, so it reads the same on whatever device takes it. */
export type PlanPointReceipt = { markdown: string; own?: string; groups?: PlanPointGroup[] };
const isReceipt = (value: unknown): value is PlanPointReceipt =>
  typeof value === 'object' && value !== null && typeof (value as PlanPointReceipt).markdown === 'string';

/** A kept answer: a point of today's form, or a cue card generated before 2026-12-20 and not yet taken. */
export function storedPlanPoint(value: unknown): PlanPointAnswer {
  if (isReceipt(value)) return { content: value.markdown, ...(value.own && { own: value.own }), ...(value.groups && { groups: value.groups }) };
  const content = storedCueCard(value);
  if (content === null) throw new Error('The stored plan point cannot be read');
  return { content };
}

/** The line a sub-point group of an older answer opens with. */
const GROUP_HEADING = /^###\s+(.+?)\s*$/;

/**
 * A heading as a comparison key: the model may change case, quotes, end punctuation or put a list number in front
 * ("1.", "2)"), never the words — "1 Corinthians" and "2 Corinthians" stay apart.
 */
function headingKey(text: string): string {
  // NFD splits a letter from its diaeresis (the two dots of Cyrillic yo), which the key drops.
  return text.normalize('NFD').replace(/\u0308/g, '').toLowerCase()
    .replace(/^\s*\d+[.)]\s+/, '')
    .replace(/[*_`"'«»“”„.,:;!?…()[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

type GeneratedGroup = { line: string; heading: string; body: string };

/**
 * Which sub-point each group of an older answer belongs to: its exact heading, else its heading's words when only one
 * sub-point has them; a sub-point already taken goes to a later group only when no other has its words. Fewer groups
 * than sub-points of that very title do not say whose they are: such a group has no cell. Headings the model reworded
 * pair with the sub-points nobody took, in order, only when their numbers agree.
 */
function placeGroups(groups: GeneratedGroup[], subPoints: SubPoint[]): (string | undefined)[] {
  const taken = new Set<string>();
  const place = (candidates: SubPoint[]) => {
    const choice = candidates.find((subPoint) => !taken.has(subPoint.id)) ?? candidates[0];
    if (choice) taken.add(choice.id);
    return choice?.id;
  };
  const target = groups.map((group) => {
    const exact = subPoints.filter((subPoint) => subPoint.text.trim() === group.heading);
    if (exact.length > groups.filter(({ heading }) => heading === group.heading).length) return undefined;
    if (exact.length) return place(exact);
    const key = headingKey(group.heading);
    const alike = subPoints.filter((subPoint) => headingKey(subPoint.text) === key);
    return alike.length === 1 ? place(alike) : undefined;
  });
  const unplaced = target.flatMap((id, index) => (id ? [] : [index]));
  const untouched = subPoints.filter((subPoint) => !taken.has(subPoint.id));
  if (unplaced.length === untouched.length) unplaced.forEach((index, order) => { target[index] = untouched[order].id; });
  return target;
}

/**
 * A GENERATED POINT, LAID INTO THE CELLS THE PREACHER SEES — the point's own, then one per sub-point.
 *
 * Written whole into the point's cell, an answer showed every sub-point's words inside the point while the sub-points'
 * own cells said «Пока нет содержания» (BUG-20261201-plan-subpoints-empty-beside-generated-point). Here each group goes
 * to the cell of its sub-point, by the sub-point's id, without its heading — the cell has the heading already. The
 * point's own cell is always part of the answer, so an older text there is replaced, as before. A group whose sub-point
 * is no longer there stays in the point's cell under its heading; a sub-point the answer has nothing for is left out,
 * so its own words stay. `point` is the structure the model was shown.
 */
export function planPointContentCells({ content, own, groups }: PlanPointAnswer, point: Pick<OutlinePoint, 'id' | 'subPoints'>): Record<string, string> {
  const subPoints = sortSubPointsByPosition(point.subPoints);
  if (!groups) return cellsByHeadings(content, point.id, subPoints);
  const standing = (group: PlanPointGroup) => subPoints.some(({ id }) => id === group.subPointId);
  return {
    [point.id]: [own ?? '', ...groups.filter((group) => !standing(group)).map(groupPage)].filter(Boolean).join('\n\n'),
    ...Object.fromEntries(groups.filter(standing).map(({ subPointId, text }) => [subPointId, text])),
  };
}

/**
 * An answer generated before 2026-12-20 is one string with a heading for each group. The route above the groups stays in
 * the point's cell; a group that matches no sub-point stays there too, heading and all; a group with nothing under its
 * heading is left out.
 */
function cellsByHeadings(content: string, pointId: string, subPoints: SubPoint[]): Record<string, string> {
  const own: string[] = [];
  const sections: { line: string; heading: string; body: string[] }[] = [];
  for (const line of content.split('\n')) {
    const heading = subPoints.length ? GROUP_HEADING.exec(line) : null;
    if (heading) sections.push({ line, heading: heading[1], body: [] });
    else (sections.length ? sections[sections.length - 1].body : own).push(line);
  }
  if (!sections.length) return { [pointId]: content };

  const block = (lines: string[]) => lines.join('\n').trim();
  // Placed before the empty ones are dropped: a group with only its heading still holds its sub-point's place, so the
  // next group of the same title cannot slide into that sub-point's cell.
  const groups = sections.map(({ line, heading, body }) => ({ line, heading, body: block(body) }));
  const target = placeGroups(groups, subPoints);
  const cells: Record<string, string> = {
    [pointId]: [block(own), ...groups.flatMap((group, index) => (target[index] || !group.body ? [] : [`${group.line}\n${group.body}`]))]
      .filter(Boolean).join('\n\n'),
  };
  groups.forEach((group, index) => {
    const id = target[index];
    if (id && group.body) cells[id] = cells[id] ? `${cells[id]}\n\n${group.body}` : group.body;
  });
  return cells;
}
