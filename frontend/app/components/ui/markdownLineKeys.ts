import { Extension } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { Plugin, Selection, TextSelection } from '@tiptap/pm/state';

import { LINE_INDENT_STEP } from '@/utils/lineIndent';

import { chosenUnits, indentBlock, isItem, joinLists, linesOf, outdentBlock } from './blockIndent';
import { unmakeItem } from './listToggle';

import type { Editor } from '@tiptap/core';
import type { ResolvedPos } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';

/*
 * THE KEYS OF A LINE, as in Google Docs and Notion (owner, 2026-12-27: «нажмешь backspace, и он удалит пункт, а он вместо
 * этого возвращает на строку назад»). A line is its mark, its place and its words, and a key at its edge takes them off one
 * by one, from the outside in:
 *  - Backspace at the start: first the mark of the item, then the place, one step a press, then the line joins the one above.
 *    An empty line without a mark goes at once.
 *  - Delete at the end brings up the words of the next line alone, without its mark and its place.
 *  - Enter goes on with a line of the same kind at the same place; on an empty one it ends the level.
 *  - Tab and Shift+Tab are the two buttons (`blockIndent.ts`).
 * Lines below never move with the one the key is pressed in.
 */

const isPlain = ($at: ResolvedPos) => $at.parent.type.name === 'paragraph' || $at.parent.type.name === 'heading';
/** The first line of an item: the one its mark belongs to. */
const isOwnLine = ($at: ResolvedPos) => $at.depth > 1 && isItem($at.node(-1)) && $at.index(-1) === 0;
/** Which line of its paragraph the caret is in, and how far that line stands to the right. */
const lineAt = ($at: ResolvedPos) => {
  const lines = linesOf($at.parent, $at.before());
  const index = lines.findLastIndex(({ at }) => at <= $at.pos);
  return { ...lines[index], first: index === 0, last: index === lines.length - 1, textAt: lines[index].at + lines[index].indent };
};
const isEmptyLine = ($at: ResolvedPos) => { const { textAt, end, first, last } = lineAt($at); return first && last && textAt === end; };

/** The words of the block at `at` go to the end of the line at `to`; the block goes, and lists that now meet become one. */
function bringWords(tr: Transaction, at: number, to: number): void {
  while (isOwnLine(tr.doc.resolve(at))) {
    const mark = tr.mapping.maps.length;
    unmakeItem(tr, at);
    at = tr.mapping.slice(mark).map(at);
  }
  const $from = tr.doc.resolve(at), start = $from.before();
  const words = $from.parent.content.cut(linesOf($from.parent, start)[0].indent);
  // A quote whose only line this was goes with it.
  let depth = $from.depth;
  while (depth > 1 && $from.node(depth - 1).childCount === 1) depth -= 1;
  const from = $from.before(depth);
  tr.delete(from, $from.after(depth));
  tr.insert(to, words);
  const place = from + words.size;
  joinLists(tr, place);
  tr.setSelection(TextSelection.create(tr.doc, to));
}

/** The nearest text line on this side, when nothing but the borders of blocks stands between. */
function neighbour($at: ResolvedPos, side: -1 | 1): ResolvedPos | null {
  const edge = side < 0 ? $at.before() : $at.after();
  const found = Selection.findFrom($at.doc.resolve(edge), side, true);
  if (!found || !isPlain(found.$from)) return null;
  const [from, to] = side < 0 ? [found.from, edge] : [edge, found.from];
  let clear = true;
  $at.doc.nodesBetween(from, to, (node, pos) => { if (pos >= from && pos + node.nodeSize <= to) clear = false; });
  return clear && !$at.doc.resolve(from).parent.type.spec.code && !insideTable(found.$from) ? found.$from : null;
}
const insideTable = ($at: ResolvedPos) => [...Array($at.depth).keys()].some(depth => $at.node(depth + 1).type.spec.tableRole);

const caretIn = (editor: Editor): ResolvedPos | null => {
  const { selection } = editor.state;
  if (!editor.isEditable || editor.view.composing || !(selection instanceof TextSelection) || !selection.empty) return null;
  return isPlain(selection.$from) && !insideTable(selection.$from) ? selection.$from : null;
};
const send = (editor: Editor, change: (tr: Transaction) => void): true => {
  // A key's own step for Undo, as the buttons have.
  const tr = closeHistory(editor.state.tr);
  change(tr);
  editor.view.dispatch(tr.scrollIntoView());
  return true;
};

function backspace(editor: Editor): boolean {
  const $caret = caretIn(editor);
  if (!$caret) return false;
  const line = lineAt($caret);
  if ($caret.pos > line.textAt) return false;
  if (editor.commands.undoInputRule()) return true;
  if (!line.first) return line.indent > 0 && send(editor, tr => tr.delete(line.at, line.at + Math.min(line.indent, LINE_INDENT_STEP.length)));
  if (isOwnLine($caret)) return send(editor, tr => unmakeItem(tr, $caret.pos));
  const above = neighbour($caret, -1);
  if (isEmptyLine($caret) && above) return send(editor, tr => bringWords(tr, $caret.pos, above.end()));
  if (line.indent > 0 || isItem($caret.node(-1))) return outdentBlock(editor.state, editor.view.dispatch);
  // Two plain lines side by side, a quote, a picture: the editor's own way.
  return Boolean(above && isOwnLineOrInside(above)) && send(editor, tr => bringWords(tr, $caret.pos, above!.end()));
}
const isOwnLineOrInside = ($at: ResolvedPos) => $at.depth > 1 && isItem($at.node(-1));

function forwardDelete(editor: Editor): boolean {
  const $caret = caretIn(editor);
  if (!$caret || $caret.pos !== $caret.end()) return false;
  const below = neighbour($caret, 1);
  if (!below) return false;
  const line = lineAt($caret), sameKind = !isOwnLineOrInside($caret) && !isOwnLineOrInside(below) && $caret.sharedDepth(below.pos) === $caret.depth - 1;
  if (sameKind && !linesOf(below.parent, below.before())[0].indent) return false;
  // An empty line goes itself, and the next one stays what it is.
  if (isEmptyLine($caret) && !(isOwnLine($caret) && $caret.node(-1).childCount > 1)) {
    return send(editor, tr => {
      const depth = isOwnLine($caret) ? $caret.depth - ($caret.node(-2).childCount === 1 ? 2 : 1) : $caret.depth;
      const from = $caret.before(depth);
      tr.delete(from, $caret.after(depth));
      tr.setSelection(Selection.near(tr.doc.resolve(from), 1));
      joinLists(tr, from);
    });
  }
  return send(editor, tr => bringWords(tr, below.pos, line.end));
}

/** The indent goes on in the line the key has made. */
const carryIndent = (editor: Editor, indent: number): void => {
  if (!indent) return;
  const { $from } = editor.state.selection;
  if (lineAt($from).indent) return;
  editor.view.dispatch(editor.state.tr.insertText('\u2003'.repeat(indent), lineAt($from).at));
};

function enter(editor: Editor): boolean {
  const { selection } = editor.state, { $from, $to } = selection;
  if (!editor.isEditable || editor.view.composing || !(selection instanceof TextSelection) || !$from.sameParent($to)) return false;
  if ($from.parent.type.name !== 'paragraph' || insideTable($from)) return false;
  const line = lineAt($from), item = $from.depth > 1 && isItem($from.node(-1)) ? $from.node(-1) : null;
  if (isEmptyLine($from)) {
    if (line.indent) return outdentBlock(editor.state, editor.view.dispatch);
    if (!item) return false;
    // The last line of an item, left empty: the item has ended.
    if (!isOwnLine($from)) return $from.index(-1) === item.childCount - 1 ? outdentBlock(editor.state, editor.view.dispatch) : editor.commands.splitBlock();
    return item.childCount > 1 ? editor.commands.splitBlock() : send(editor, tr => { if (!outdentInto(editor.state, tr)) unmakeItem(tr, $from.pos); });
  }
  if (item && (!isOwnLine($from) || item.childCount > 1 && $from.pos > line.textAt)) {
    // What stands under the item stays under it: the new line is the first of them, of their own kind.
    const inList = isOwnLine($from) && /List$/.test(item.child(1).type.name);
    const { indent } = isOwnLine($from) ? { indent: 0 } : line;
    if (!inList) { editor.commands.splitBlock(); carryIndent(editor, indent); return true; }
    return send(editor, tr => {
      tr.deleteSelection();
      const words = tr.doc.slice($from.pos, tr.mapping.map($from.end())).content;
      const list = tr.mapping.map($from.after());
      const { listItem, paragraph } = editor.state.schema.nodes;
      tr.insert(list + 1, listItem.create(null, paragraph.create(null, words)));
      tr.setSelection(TextSelection.create(tr.doc, list + 3));
      tr.delete($from.pos, $from.pos + words.size);
    });
  }
  if (!line.indent) return false;
  if (item) editor.commands.splitListItem('listItem'); else editor.commands.splitBlock();
  carryIndent(editor, line.indent);
  return true;
}
/** An empty item inside another item becomes an item one level up. */
const outdentInto = (state: EditorState, tr: Transaction): boolean => {
  const { $from } = state.selection;
  return $from.depth > 3 && isItem($from.node(-3)) && outdentBlock(state, own => own.steps.forEach(step => tr.step(step)));
};

function lineBreak(editor: Editor): boolean {
  const $caret = caretIn(editor);
  if (!$caret || isOwnLine($caret)) return false;
  const { indent } = lineAt($caret);
  if (!indent) return false;
  editor.commands.setHardBreak();
  carryIndent(editor, indent);
  return true;
}

const tab = (editor: Editor, command: typeof indentBlock): boolean => {
  const { $from } = editor.state.selection;
  if (!editor.isEditable || insideTable($from) || !chosenUnits(editor.state).length) return false;
  // At the furthest place the key does nothing, rather than take the caret out of the text.
  return command(editor.state, editor.view.dispatch) || command === indentBlock;
};

export const MarkdownLineKeys = Extension.create({
  name: 'markdownLineKeys',
  // Ahead of the stock keys of lists (100) and of the break that replaces a chosen range (110), which it leaves alone.
  priority: 120,
  addKeyboardShortcuts() {
    const back = () => backspace(this.editor), forward = () => forwardDelete(this.editor);
    return {
      Backspace: back, 'Mod-Backspace': back, 'Shift-Backspace': back, 'Alt-Backspace': back,
      Delete: forward, 'Mod-Delete': forward, 'Alt-Delete': forward, 'Ctrl-d': forward,
      Enter: () => enter(this.editor),
      'Shift-Enter': () => lineBreak(this.editor),
      Tab: () => tab(this.editor, indentBlock),
      'Shift-Tab': () => tab(this.editor, outdentBlock),
    };
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      /** The spaces of a line's place are no words: the caret steps over them, to the line above when it goes back. */
      appendTransaction(transactions, before, { selection, doc, tr }) {
        if (!(selection instanceof TextSelection) || !selection.empty || !transactions.some(({ selectionSet }) => selectionSet) || !isPlain(selection.$from)) return null;
        const { at, textAt, first } = lineAt(selection.$from);
        if (selection.from >= textAt) return null;
        const back = before.doc.eq(doc) && before.selection.empty && before.selection.from === textAt && selection.from === textAt - 1;
        const above = back ? (first ? Selection.findFrom(doc.resolve(selection.$from.before()), -1, true) : TextSelection.create(doc, at - 1)) : null;
        return tr.setSelection(above ?? TextSelection.create(doc, textAt));
      },
    })];
  },
});

