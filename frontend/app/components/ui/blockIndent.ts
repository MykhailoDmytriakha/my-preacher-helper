import { closeHistory } from '@tiptap/pm/history';
import { Fragment, NodeRange, Slice, type Node as ProseNode, type ResolvedPos } from '@tiptap/pm/model';
import { liftListItem, sinkListItem } from '@tiptap/pm/schema-list';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { canJoin, liftTarget, ReplaceAroundStep } from '@tiptap/pm/transform';

import { LINE_INDENT_STEP, lineIndentOf, MAX_LINE_INDENT } from '@/utils/lineIndent';

/*
 * MOVE RIGHT, MOVE LEFT — the editor's indent controls. The owner builds any structure with these two buttons
 * (2026-12-27), so one press moves every chosen line by exactly ONE step on the screen, whatever the line is, and nothing
 * that was not chosen moves; the press the other way gives back the same text.
 *
 * A line's place is made of two things: how deep it stands in list items, and the em spaces at its start (`lineIndent.ts`).
 * Where Markdown has a parent for the line — the item above it, the last item of the list above it — it goes into that
 * parent, so numbers run on and the dependency is real (owner, 2026-11-22: a step's verses). Where it has none — the first
 * item of a list, a line among plain lines — it takes a step of em spaces. The spaces make up the difference whenever the
 * parent itself was moved, so each rule below is the same sum: depth + spaces = the place before, one step further.
 */

type Dispatch = ((tr: Transaction) => void) | undefined;
type Command = (state: EditorState, dispatch: Dispatch) => boolean;

const STEP = LINE_INDENT_STEP.length;

const isList = (node: ProseNode | null | undefined) => node?.type.name === 'bulletList' || node?.type.name === 'orderedList';
export const isItem = (node: ProseNode | null | undefined) => node?.type.name === 'listItem';
const isLineBlock = (node: ProseNode) => node.type.name === 'paragraph' || node.type.name === 'heading';

interface Line { at: number; end: number; indent: number }

/** The lines of a paragraph or a heading that stands at `pos`: one, or several among line breaks. */
export function linesOf(block: ProseNode, pos: number): Line[] {
  const lines = [{ at: pos + 1, end: pos + 1, text: '' }];
  block.forEach((child, offset) => {
    const end = pos + 1 + offset + child.nodeSize;
    if (child.type.name === 'hardBreak') { lines.push({ at: end, end, text: '' }); return; }
    const line = lines[lines.length - 1];
    // Anything that is no text (a picture) ends the line's leading spaces.
    line.text += child.text ?? '\ufffc';
    line.end = end;
  });
  return lines.map(({ at, end, text }) => ({ at, end, indent: lineIndentOf(text) }));
}

const ownLine = (item: ProseNode, pos: number): Line => linesOf(item.child(0), pos + 1)[0];

/** The lines that carry the place of these blocks: their own, and those of the lists' items among them. */
export function carryingLines(parent: ProseNode, start: number, from = 0): Line[] {
  const found: Line[] = [];
  parent.forEach((child, offset, index) => { if (index >= from) found.push(...linesOfBlock(child, start + offset)); });
  return found;
}

export function linesOfBlock(block: ProseNode, pos: number): Line[] {
  if (isLineBlock(block)) return linesOf(block, pos);
  const found: Line[] = [];
  if (isList(block)) block.forEach((item, offset) => { found.push(ownLine(item, pos + 1 + offset)); });
  else if (block.type.name === 'blockquote') found.push(...carryingLines(block, pos + 1));
  return found;
}

/** How far a quote stands to the right as a whole: as far as the leftmost of its lines. */
export function quoteIndent(quote: ProseNode, start: number): number {
  const lines = carryingLines(quote, start);
  return lines.length ? Math.min(...lines.map(({ indent }) => indent)) : 0;
}

/** What one press moves as one thing: an item with all it holds, a quote, or the chosen lines of a paragraph or a heading. */
export interface Unit {
  kind: 'item' | 'quote' | 'lines';
  lines: Line[];
  /** How many levels above its first line's block it stands. */
  up: number;
  whole: boolean;
}

export function chosenUnits(state: EditorState): Unit[] {
  const { from, to, empty, $from, $to } = state.selection;
  const chosen = ({ at, end }: { at: number; end: number }) => (empty ? at <= from && end >= from
    // A selection that only touches a line's edge has none of its words; an empty line inside it is chosen.
    : at < to && (end > from || at === end && at === from));
  const units: Unit[] = [];
  const walk = (node: ProseNode, pos: number): void => {
    if (pos + node.nodeSize <= from || pos >= to + (empty ? 1 : 0)) return;
    if (isLineBlock(node)) {
      const all = linesOf(node, pos), lines = all.filter(chosen);
      if (lines.length) units.push({ kind: 'lines', lines, up: 0, whole: lines.length === all.length });
    } else if (isItem(node)) {
      const first = node.child(0);
      if (chosen({ at: pos + 2, end: pos + 2 + first.content.size })) units.push({ kind: 'item', lines: [ownLine(node, pos)], up: 1, whole: true });
      else node.forEach((child, offset, index) => { if (index) walk(child, pos + 1 + offset); });
    } else if (node.type.name === 'blockquote') {
      const lines = carryingLines(node, pos + 1);
      const depth = state.doc.resolve(pos).depth + 1;
      const inItem = $from.pos > pos && $to.pos < pos + node.nodeSize && [...Array($from.depth).keys()].some(at => at >= depth && isItem($from.node(at + 1)));
      // Among the items of a list in a quote the buttons move the items; otherwise a quote moves whole, with its rule.
      if (inItem) node.forEach((child, offset) => walk(child, pos + 1 + offset));
      else if (lines.some(chosen)) units.push({ kind: 'quote', lines, up: state.doc.resolve(lines[0].at).depth - depth, whole: true });
    } else if (isList(node)) node.forEach((child, offset) => walk(child, pos + 1 + offset));
  };
  state.doc.forEach((node, offset) => walk(node, offset));
  return units;
}

/** Adds or takes em spaces at these lines, from the last one to the first: the places before a change stay as read. */
export function shift(tr: Transaction, lines: readonly Line[], by: number): void {
  for (const { at, indent } of [...lines].reverse()) {
    if (by > 0) tr.insert(at, tr.doc.type.schema.text('\u2003'.repeat(by)));
    else if (by < 0 && indent) tr.delete(at, at + Math.min(indent, -by));
  }
}

/** Runs a ready command of ProseMirror with the caret at `pos`, and takes its steps into this transaction. */
export function runAt(tr: Transaction, pos: number, command: Command): boolean {
  const state = EditorState.create({ doc: tr.doc, selection: TextSelection.create(tr.doc, pos) });
  return command(state, own => own.steps.forEach(step => tr.step(step)));
}

export const joinLists = (tr: Transaction, pos: number): void => {
  const { nodeBefore, nodeAfter } = tr.doc.resolve(pos);
  if (isList(nodeBefore) && nodeBefore!.type === nodeAfter?.type && canJoin(tr.doc, pos)) tr.join(pos);
};

/** The blocks from `start` to `end`, right after a list, go into its last item; the lists that now meet become one. */
export function enterList(tr: Transaction, start: number, end: number): void {
  const list = tr.doc.resolve(start).nodeBefore!;
  // An item begins with a paragraph, and the step below asks for one at the head of what it moves.
  const needsHead = tr.doc.resolve(start).nodeAfter!.type.name !== 'paragraph';
  if (needsHead) { tr.insert(start, tr.doc.type.schema.nodes.paragraph.create()); end += 2; }
  const closings = new Slice(Fragment.from(list.type.create(list.attrs, list.lastChild!.type.create(list.lastChild!.attrs))), 2, 0);
  // Only the closings of the item and the list move behind the blocks: every place inside them can be followed.
  tr.step(new ReplaceAroundStep(start - 2, end, start, end, closings, 0, true));
  if (needsHead) { tr.delete(start - 2, start); end -= 2; }
  // A list of the same kind that follows runs on: 1, 2, 3 instead of 1, 1, 1.
  joinLists(tr, end);
  joinLists(tr, start - 2);
}

/** The place a unit takes among its neighbours. */
export function placeOf($line: ResolvedPos, unit: Unit) {
  const depth = $line.depth - unit.up;
  const parent = $line.node(depth - 1), index = $line.index(depth - 1);
  return { depth, parent, index, start: $line.before(depth), end: $line.after(depth) };
}

const indentOf = (unit: Unit) => Math.min(...unit.lines.map(({ indent }) => indent));
export const itemIndent = (item: ProseNode) => ownLine(item, 0).indent;

/** The indent of the last item of the list right above, when the unit can go into that item. */
function listAbove(tr: Transaction, unit: Unit): number | null {
  const $line = tr.doc.resolve(unit.lines[0].at);
  const { depth, parent, index } = placeOf($line, unit);
  if (unit.kind === 'item') {
    // Only an item that begins its list looks above the list.
    const above = depth >= 2 && index === 0 && $line.index(depth - 2) > 0 ? $line.node(depth - 2).child($line.index(depth - 2) - 1) : null;
    return isList(above) ? itemIndent(above!.lastChild!) : null;
  }
  // A heading stays a heading of the text: inside an item it would open no section.
  if (!unit.whole || index === 0 || $line.parent.type.name === 'heading') return null;
  const above = parent.child(index - 1);
  return isList(above) ? itemIndent(above.lastChild!) : null;
}

function moveRight(tr: Transaction, unit: Unit): void {
  const own = indentOf(unit), $line = tr.doc.resolve(unit.lines[0].at);
  const place = placeOf($line, unit);
  if (unit.kind === 'item' && place.index > 0) {
    const above = itemIndent(place.parent.child(place.index - 1));
    // One already past the item above goes on by spaces, so the press back finds it as it was.
    if (own === above || own > above && own >= MAX_LINE_INDENT) {
      // Under the item above, which stands `above` to the right itself.
      shift(tr, unit.lines, -above);
      runAt(tr, unit.lines[0].at, sinkListItem(tr.doc.type.schema.nodes.listItem));
      return;
    }
  }
  if (listAbove(tr, unit) === own && unit.lines.every(({ indent }) => indent === own || unit.kind === 'quote')) {
    shift(tr, unit.lines, -own);
    const $now = tr.doc.resolve(unit.lines[0].at), now = placeOf($now, unit);
    if (unit.kind !== 'item') { enterList(tr, now.start, now.end); return; }
    // The items after it stay in a list of their own.
    if (now.parent.childCount > 1) tr.split(now.end);
    // Numbers inside another item begin anew; and only a list from 1 may stand right under its words in Markdown.
    if (now.parent.attrs.start > 1) tr.setNodeMarkup(now.start - 1, undefined, { ...now.parent.attrs, start: 1 });
    enterList(tr, now.start - 1, now.end + 1);
    return;
  }
  shift(tr, unit.lines.filter(({ indent }) => indent < MAX_LINE_INDENT), STEP);
}

/**
 * When a lift cuts an ordered list in two, its second part counts on from the first: steps after a verse taken out keep
 * their numbers, steps after a step taken out count on from the ones before it. Only that list's own second part is
 * renumbered — a separate list that merely follows (another start, another delimiter) is left as written.
 */
export function countOnAfterSplit(state: EditorState, tr: Transaction): void {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const list = $from.node(depth);
    if (list.type.name !== 'orderedList') continue;
    const index = $from.index(depth);
    if (index >= list.childCount - 1) return;
    const firstPos = tr.mapping.map($from.before(depth), -1);
    const first = tr.doc.nodeAt(firstPos);
    const $rest = tr.doc.resolve(tr.mapping.map($from.posAtIndex(index + 1, depth), 1));
    let restDepth = $rest.depth;
    while (restDepth > 0 && $rest.node(restDepth).type.name !== 'orderedList') restDepth -= 1;
    if (restDepth === 0) return;
    const restPos = $rest.before(restDepth);
    const rest = $rest.node(restDepth);
    if (restPos === firstPos || first?.type.name !== 'orderedList') return;
    tr.setNodeMarkup(restPos, undefined, { ...rest.attrs, start: Number(first.attrs.start ?? 1) + first.childCount });
    return;
  }
}

const liftItem: Command = (state, dispatch) => liftListItem(state.schema.nodes.listItem)(state,
  dispatch && (tr => { countOnAfterSplit(state, tr); dispatch(tr); }));

/** An item inside another one goes one level up. What followed it keeps its place on the screen: it stands under the item now. */
function leaveParentItem(tr: Transaction, unit: Unit): void {
  const at = unit.lines[0].at;
  const $line = tr.doc.resolve(at);
  const { depth, parent: list, index, end } = placeOf($line, unit);
  const outer = $line.node(depth - 2), outerIndent = itemIndent(outer);
  if (index < list.childCount - 1) {
    const endOfList = $line.end(depth - 1);
    tr.step(new ReplaceAroundStep(end - 1, endOfList, end, endOfList, new Slice(Fragment.from($line.node(depth).type.create(null, list.copy())), 1, 0), 1, true));
    joinLists(tr, end - 1);
  }
  // Blocks of the outer item that stood after the list: left behind, the first of them would become an item itself.
  const $now = tr.doc.resolve(at), afterList = $now.after(depth - 1), outerEnd = $now.end(depth - 2);
  if (afterList < outerEnd) enterList(tr, afterList, outerEnd);
  const before = tr.mapping.maps.length;
  runAt(tr, at, liftItem);
  const now = tr.mapping.slice(before).map(at);
  shift(tr, [{ at: now, end: now, indent: 0 }], outerIndent);
}

/** A later block of an item — a step's verse — leaves the item; the ones after it go out with it and keep their place. */
function leaveItem(tr: Transaction, unit: Unit): void {
  const $line = tr.doc.resolve(unit.lines[0].at);
  const { depth, parent: item, index } = placeOf($line, unit);
  const itemStands = itemIndent(item), start = $line.start(depth - 1);
  shift(tr, carryingLines(item, start, index + 1), itemStands + STEP);
  shift(tr, unit.lines, itemStands);
  runAt(tr, unit.lines[0].at, (state, dispatch) => {
    const { $from } = state.selection;
    const range = new NodeRange($from, state.doc.resolve($from.end(depth - 1)), depth - 1);
    const target = liftTarget(range);
    if (target === null) return false;
    const lifted = state.tr.lift(range, target);
    countOnAfterSplit(state, lifted);
    dispatch?.(lifted);
    return true;
  });
}

/** Whether a unit with no spaces left has an item to leave. */
const standsInItem = (doc: ProseNode, unit: Unit): boolean => {
  const { depth, parent } = placeOf(doc.resolve(unit.lines[0].at), unit);
  return unit.kind === 'item' ? depth >= 2 && isItem(doc.resolve(unit.lines[0].at).node(depth - 2)) : isItem(parent) && unit.whole;
};

function moveLeft(tr: Transaction, unit: Unit): void {
  if (unit.kind === 'quote' ? indentOf(unit) > 0 : unit.lines.some(({ indent }) => indent > 0)) shift(tr, unit.lines, -STEP);
  else if (!standsInItem(tr.doc, unit)) return;
  else if (unit.kind === 'item') leaveParentItem(tr, unit);
  else leaveItem(tr, unit);
}

/** The unit where the changes made since `from` left it. */
export function unitNow(tr: Transaction, unit: Unit, from = 0): Unit {
  return { ...unit, lines: unit.lines.map(({ at }) => {
    const now = tr.mapping.slice(from).map(at), $now = tr.doc.resolve(now);
    // A unit before it may have put spaces here: the line still starts ahead of them.
    return linesOf($now.parent, $now.before()).find(line => line.at <= now && now <= line.at + line.indent)!;
  }) };
}

/** Moves the chosen units one after another in one transaction, each found again where the ones before it left it. */
function move(state: EditorState, dispatch: Dispatch, units: readonly Unit[], one: (tr: Transaction, unit: Unit) => void): boolean {
  // Its own step for Undo: the words typed a moment before stay.
  const tr = closeHistory(state.tr);
  for (const unit of units) one(tr, unitNow(tr, unit));
  if (!tr.docChanged) return false;
  dispatch?.(tr.scrollIntoView());
  return true;
}

/** Move right: every chosen line one step, into the item above it where there is one. */
export function indentBlock(state: EditorState, dispatch?: Dispatch): boolean {
  const units = chosenUnits(state);
  const can = units.some(unit => unit.lines.some(({ indent }) => indent < MAX_LINE_INDENT)
    || unit.kind === 'item' && placeOf(state.doc.resolve(unit.lines[0].at), unit).index > 0);
  if (!can || !dispatch) return can;
  return move(state, dispatch, units, moveRight);
}

/**
 * Move left: every chosen line one step back. Where all of them stand at the edge already, the chosen items leave their
 * list and become plain lines.
 */
export function outdentBlock(state: EditorState, dispatch?: Dispatch): boolean {
  const units = chosenUnits(state);
  const can = units.some(unit => (unit.kind === 'quote' ? indentOf(unit) > 0 : unit.lines.some(({ indent }) => indent > 0)) || standsInItem(state.doc, unit));
  if (!can) return units.length > 0 && units.every(({ kind }) => kind === 'item') && liftItem(state, dispatch);
  if (!dispatch) return true;
  return move(state, dispatch, units, moveLeft);
}
