import { InputRule } from '@tiptap/core';
import { BulletList, OrderedList } from '@tiptap/extension-list';
import { closeHistory } from '@tiptap/pm/history';
import { NodeRange } from '@tiptap/pm/model';
import { liftTarget } from '@tiptap/pm/transform';

import { LINE_INDENT_STEP } from '@/utils/lineIndent';

import { carryingLines, chosenUnits, countOnAfterSplit, enterList, isItem, itemIndent, joinLists, linesOfBlock, placeOf, runAt, shift, unitNow, type Unit } from './blockIndent';

import type { Node as ProseNode, NodeType } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';

/*
 * A LINE BECOMES AN ITEM, AN ITEM BECOMES A LINE — the bullet and the number buttons, their shortcuts, and «- » or «1. »
 * typed at the start of a line. The owner's way to an outline (2026-12-27): move right all that belongs to a title, press
 * the number on that title, then on the next one, and have «1.» and «2.» with everything under its own number. So what
 * already stands under a line on the screen goes into the item the line becomes, and the numbers run on over it. The
 * other way round, the lines of an item whose mark is taken off stay where they stand.
 */

const STEP = LINE_INDENT_STEP.length;

/** Blocks after the item's list that stand under its words go into it, each keeping its place. */
function takeIn(tr: Transaction, at: number): void {
  for (;;) {
    const $line = tr.doc.resolve(at), item = $line.node(-1), list = $line.node(-2), end = $line.after(-2);
    if (list.lastChild !== item) return;
    const next = tr.doc.resolve(end).nodeAfter;
    // A heading stays a heading of the text, and what carries no indent of its own shows no place under the item.
    if (!next || next.type.name === 'heading') return;
    const inside = itemIndent(item) + STEP;
    const lines = linesOfBlock(next, end);
    if (!lines.length || lines.some(({ indent }) => indent < inside)) return;
    shift(tr, lines, -inside);
    enterList(tr, end, end + tr.doc.nodeAt(end)!.nodeSize);
  }
}

/** The paragraph or heading at this line becomes an item of a list of this kind; a list of the same kind beside it runs on. */
function makeItem(tr: Transaction, at: number, type: NodeType, start = 1): void {
  const { listItem, paragraph } = type.schema.nodes;
  if (tr.doc.resolve(at).parent.type !== paragraph) tr.setNodeMarkup(tr.doc.resolve(at).before(), paragraph);
  const $line = tr.doc.resolve(at), before = $line.before();
  const above = tr.doc.resolve(before).nodeBefore;
  const runsOn = above?.type === type;
  const mark = tr.mapping.maps.length;
  tr.wrap(new NodeRange($line, $line, $line.depth - 1), [{ type, attrs: type.name === 'orderedList' && !runsOn ? { start } : {} }, { type: listItem }]);
  if (runsOn) joinLists(tr, before);
  const now = tr.mapping.slice(mark).map(at);
  takeIn(tr, now);
  joinLists(tr, tr.doc.resolve(now).after(-2));
}

/** The item gives its lines back to the text around its list, each where it stood. */
export function unmakeItem(tr: Transaction, at: number): void {
  const $line = tr.doc.resolve(at), item = $line.node(-1);
  shift(tr, carryingLines(item, $line.start(-1), 1), itemIndent(item) + STEP);
  runAt(tr, at, (state, dispatch) => {
    const { $from } = state.selection;
    const range = new NodeRange($from, state.doc.resolve($from.end(-1)), $from.depth - 1);
    const target = liftTarget(range);
    if (target === null) return false;
    const lifted = state.tr.lift(range, target);
    countOnAfterSplit(state, lifted);
    dispatch?.(lifted);
    return true;
  });
}

const listOf = (doc: ProseNode, unit: Unit) => {
  const $line = doc.resolve(unit.lines[0].at);
  return { list: $line.node(-2), pos: $line.before(-2) };
};

/** The kind of list the caret's own line is an item of: the marks around it, further out, are not its own. */
export function listAt(state: EditorState): string | null {
  const units = chosenUnits(state);
  const names = new Set(units.map(unit => (unit.kind === 'item' ? listOf(state.doc, unit).list.type.name : null)));
  return names.size === 1 ? [...names][0] : null;
}

/** Every chosen line becomes an item of this kind of list; where all of them are already, they become plain lines. */
export function toggleListOfLines(state: EditorState, tr: Transaction, type: NodeType, dispatch: boolean): boolean {
  const units = chosenUnits(state).filter(unit => unit.kind === 'item' || unit.kind === 'lines');
  if (!units.length) return false;
  if (!dispatch) return true;
  closeHistory(tr);
  const off = listAt(state) === type.name;
  const mark = tr.mapping.maps.length;
  for (const unit of units) {
    const { lines, kind } = unitNow(tr, unit, mark), at = lines[0].at;
    // A unit before it may have taken it in; it is still a line, or still an item.
    if (kind === 'lines') { if (!isItem(tr.doc.resolve(at).node(-1)) || placeOf(tr.doc.resolve(at), unit).index > 0) makeItem(tr, tr.doc.resolve(at).start(), type); continue; }
    if (off) { unmakeItem(tr, at); continue; }
    const { list, pos } = listOf(tr.doc, { ...unit, lines });
    if (list.type === type) continue;
    tr.setNodeMarkup(pos, type);
    joinLists(tr, pos + list.nodeSize);
    joinLists(tr, pos);
  }
  return true;
}

/** «- » or «1. » typed at the start of a line, which may be moved right. */
const typedMark = (find: RegExp, type: NodeType) => new InputRule({
  find,
  handler: ({ state, range, match }) => {
    const { tr } = state, $from = tr.doc.resolve(range.from);
    if ($from.parent.type.name !== 'paragraph' || isItem($from.node(-1)) && $from.index(-1) === 0) return null;
    tr.delete(range.from + match[1].length, range.to);
    makeItem(tr, $from.start(), type, Number(match[2]) || 1);
  },
});

export const LineBulletList = BulletList.extend({
  addCommands() {
    return { toggleBulletList: () => ({ state, tr, dispatch }) => toggleListOfLines(state, tr, this.type, Boolean(dispatch)) };
  },
  addInputRules() { return [typedMark(/^(\u2003*)[-+*]\s$/, this.type)]; },
});

export const LineOrderedList = OrderedList.extend({
  addCommands() {
    return { toggleOrderedList: () => ({ state, tr, dispatch }) => toggleListOfLines(state, tr, this.type, Boolean(dispatch)) };
  },
  addInputRules() { return [typedMark(/^(\u2003*)(\d+)\.\s$/, this.type)]; },
});
