import { PlanPointContentResponseSchema, type PlanPointContentResponse } from '@/config/schemas/zod/planPointContent.zod';
import { sortSubPointsByPosition } from '@/utils/subPoints';

import type { OutlinePoint, SubPoint } from '@/models/models';

/**
 * Canonicalize every arrow spelling to a single " → ". The model emits inconsistent
 * separators ("->", "-->", "—>", "=>", "→"), which renders as an ugly mix next to the
 * assembler's own "→" prefix. We normalize deterministically rather than trust the model
 * to pick one glyph. A leading arrow is dropped so the assembler's "→ " prefix never doubles.
 */
function normalizeArrows(text: string): string {
  return text
    .replace(/\s*(?:-{1,2}>|—>|=>|→)\s*/g, " → ")
    .replace(/^\s*→\s*/, "")
    .trim();
}

/**
 * Every field is ONE line of the card: a cue is a short trigger. Kept to one line, the only line that opens with
 * `### ` is a group heading this assembler writes — a model line break inside a cue could otherwise start a heading
 * of its own, on screen and in `planPointContentCells`.
 */
function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}

/**
 * Deterministically assemble the structured cue card (v13) into markdown. The model
 * returns ONLY the filling (turn + per-group cues/refs); the outline-point and sub-point
 * HEADINGS belong to the sermon structure, not to this content.
 *
 * Layout (v13):
 *   **→ turn**            — route arrow, RIGHT under the outline-point heading (arrows → →)
 *   ### {sub-point}       — sub-point heading as a real h3 (only when sub-points exist)
 *   - cue                 — recall triggers that stand on their own
 *   **{set label}**       — names a MOVE the thought already makes, with its items under it
 *   - item                — the members of that move, in one shape
 *   *ref*                 — that group's verses, one per line under its cues
 *
 * A set is NOT a heading: headings belong to the preacher's structure. It is a caption over a
 * handful of cues that belong together — three images of one emptiness, two sides of one faith,
 * then/now — and without it a list of six bullets hides the very shape the preacher wants to see
 * at a glance. Where a thought has no such shape, `sets` is empty and the list stays flat.
 * No anchor/title is emitted: the outline point already provides the heading, and emitting
 * one produced a heading nested inside the outline-point heading. Sub-point headings are h3
 * (matching the structure skeleton in buildSectionOutlineMarkdown) so the UI gives them a
 * marker + indent and the Word export (#..###) nests them under the point.
 */
export function assemblePlanPointMarkdown(data: PlanPointContentResponse): string {
  const lines: string[] = [];

  // Route arrow at the TOP, right under the outline-point heading. All arrows → "→".
  const turn = normalizeArrows(oneLine(data.turn ?? ""));
  if (turn) lines.push(`**→ ${turn}**`);

  for (const group of data.groups ?? []) {
    const heading = oneLine(group.heading ?? "");
    const cues = (group.cues ?? []).map((c) => normalizeArrows(oneLine(c))).filter(Boolean);
    // refs carry recognizable verse text; each renders on its own italic line.
    const refs = (group.refs ?? []).map(oneLine).filter(Boolean);
    const sets = (group.sets ?? []).filter((set) => set?.label?.trim() && (set.items ?? []).some((i) => i.trim()));
    if (!heading && cues.length === 0 && sets.length === 0 && refs.length === 0) continue;

    lines.push(""); // blank line detaches this group from whatever came before
    // Sub-point heading as a real h3 level (no heading when there are no sub-points).
    if (heading) lines.push(`### ${heading}`);
    cues.forEach((c) => lines.push(`- ${c}`));

    // Each set: a bold caption paragraph, then its items as an ordinary list. A blank line
    // before the caption keeps it a paragraph of its own rather than a bullet's continuation.
    for (const set of sets) {
      const label = oneLine(set.label ?? "");
      const items = (set.items ?? []).map((i) => normalizeArrows(oneLine(i))).filter(Boolean);
      if (!label || items.length === 0) continue;
      // Only separate from what came before if something actually came before: a group whose
      // cues all moved into sets would otherwise open with two blank lines.
      if (lines[lines.length - 1] !== "") lines.push("");
      lines.push(`**${label}**`);
      items.forEach((i) => lines.push(`- ${i}`));
    }
    // Each verse on its OWN line: a blank line before every ref makes it a separate
    // paragraph. Without it, "*a*\n*b*\n*c*" is one paragraph (soft breaks collapse to
    // spaces) and the verses render run-together. Works for both the UI markdown render
    // and the line-based Word export.
    refs.forEach((r) => lines.push("", `*${r}*`));
  }

  return lines.join("\n").trim();
}

export function storedPlanPointContent(value: unknown): string {
  return assemblePlanPointMarkdown(PlanPointContentResponseSchema.parse(value));
}

/** The line `assemblePlanPointMarkdown` opens a sub-point group with; nothing else it writes starts this way (`oneLine`). */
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
 * Which sub-point each group belongs to: its exact heading, else its heading's words when only one sub-point has them;
 * a sub-point already taken goes to a later group only when no other has its words. Headings the model reworded pair
 * with the sub-points nobody took, in order, only when their numbers agree.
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
 * The model answers a point with sub-points as one group per sub-point, and the text travels as one Markdown string
 * (stored on the device and on the server so a reply is never lost). Written whole into the point's cell, it showed
 * every sub-point's cues inside the point while the sub-points' own cells said «Пока нет содержания»
 * (BUG-20261201-plan-subpoints-empty-beside-generated-point).
 *
 * Here each group goes to its sub-point's cell without its heading — the cell has the heading already. The route above
 * the groups stays in the point's cell; the point's cell is always part of the answer, so an older text there is
 * replaced, as before. `point` is the structure the model was shown. A group that matches no sub-point stays in the
 * point's cell under its heading; a group with nothing under its heading and a sub-point the answer has nothing for are
 * left out, so a sub-point's own words stay.
 */
export function planPointContentCells(content: string, point: Pick<OutlinePoint, 'id' | 'subPoints'>): Record<string, string> {
  const subPoints = sortSubPointsByPosition(point.subPoints);
  const own: string[] = [];
  const sections: { line: string; heading: string; body: string[] }[] = [];
  for (const line of content.split('\n')) {
    const heading = subPoints.length ? GROUP_HEADING.exec(line) : null;
    if (heading) sections.push({ line, heading: heading[1], body: [] });
    else (sections.length ? sections[sections.length - 1].body : own).push(line);
  }
  if (!sections.length) return { [point.id]: content };

  const block = (lines: string[]) => lines.join('\n').trim();
  // Placed before the empty ones are dropped: a group with only its heading still holds its sub-point's place, so the
  // next group of the same title cannot slide into that sub-point's cell.
  const groups = sections.map(({ line, heading, body }) => ({ line, heading, body: block(body) }));
  const target = placeGroups(groups, subPoints);
  const cells: Record<string, string> = {
    [point.id]: [block(own), ...groups.flatMap((group, index) => (target[index] || !group.body ? [] : [`${group.line}\n${group.body}`]))]
      .filter(Boolean).join('\n\n'),
  };
  groups.forEach((group, index) => {
    const id = target[index];
    if (id && group.body) cells[id] = cells[id] ? `${cells[id]}\n\n${group.body}` : group.body;
  });
  return cells;
}
