import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';

import { indentBlock, outdentBlock } from '@/components/ui/blockIndent';
import { richMarkdownExtensions } from '@/components/ui/richMarkdownExtensions';
import { trimKeepingIndent } from '@/utils/lineIndent';
import { trimMarkdownProseEdges } from '@/utils/markdownUtils';

/*
 * Owner, 2026-11-22: a step's verses fell out of the step and the numbered steps restarted at «1.» — «как мне из них
 * сделать двоечки». Move right puts a block back into the step above and lets the numbering run on; move left takes it out.
 */
const markdownOf = (editor: Editor) => (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();

function editorAt(markdown: string, words: string) {
  const editor = new Editor({ extensions: richMarkdownExtensions(), content: markdown });
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(words)) at = pos + node.text.indexOf(words);
  });
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
  return editor;
}
const run = (editor: Editor, command: typeof indentBlock) => command(editor.state, editor.view.dispatch);
/** The saved text opened again: what each top-level block is, and what each numbered item holds. */
function reopened(markdown: string) {
  const editor = new Editor({ extensions: richMarkdownExtensions(), content: markdown });
  const blocks: string[] = [];
  editor.state.doc.forEach((node) => {
    if (node.type.name !== 'orderedList') { blocks.push(`${node.type.name}: ${node.textContent}`); return; }
    node.forEach((item, _offset, index) => blocks.push(`${Number(node.attrs.start ?? 1) + index}. ${[...Array(item.childCount).keys()].map((at) => item.child(at).textContent).join(' | ')}`));
  });
  return blocks;
}

it('puts a verse that fell out of a step back into it, and the steps count on', () => {
  const editor = editorAt('1. **Created**\n\n*Gen 1:26: «image»*\n\n1. **Crowned**', 'Gen 1:26');
  expect(run(editor, indentBlock)).toBe(true);
  expect(reopened(markdownOf(editor))).toEqual(['1. Created | Gen 1:26: «image»', '2. Crowned']);
});

it('moves a list of thoughts under the step above it', () => {
  const editor = editorAt('1. **Crowned**\n\n   *Ps 8:6: «crowned»*\n\n- God gave him dominion', 'God gave');
  expect(run(editor, indentBlock)).toBe(true);
  expect(markdownOf(editor)).toBe('1. **Crowned**\n\n   *Ps 8:6: «crowned»*\n\n   - God gave him dominion');
});

it('nests a thought under the one above it, as the list\'s own indent does', () => {
  const editor = editorAt('- First\n- Second', 'Second');
  expect(run(editor, indentBlock)).toBe(true);
  expect(markdownOf(editor)).toBe('- First\n  - Second');
});

it('takes a verse out of a step: the list splits, and the next step keeps its number', () => {
  const editor = editorAt('1. **Created**\n\n   *Gen 1:26: «image»*\n\n2. **Crowned**', 'Gen 1:26');
  expect(run(editor, outdentBlock)).toBe(true);
  expect(reopened(markdownOf(editor))).toEqual(['1. Created', 'paragraph: Gen 1:26: «image»', '2. Crowned']);
});

it('says when there is nothing to move', () => {
  expect(indentBlock(editorAt('```\ncode\n```', 'code').state)).toBe(false);
  expect(outdentBlock(editorAt('# Heading', 'Heading').state)).toBe(false);
  expect(outdentBlock(editorAt('Just a paragraph', 'Just').state)).toBe(false);
});

describe('move left keeps every list\'s own numbers (Codex check)', () => {
  it('leaves a separate list that follows as written', () => {
    const editor = editorAt('1. Step A\n\n   Verse A\n\n8) Other A', 'Verse A');
    expect(run(editor, outdentBlock)).toBe(true);
    // Its own start stays; the editor writes every ordered list with «.», this one included.
    expect(reopened(markdownOf(editor))).toEqual(['1. Step A', 'paragraph: Verse A', '8. Other A']);
  });

  it('counts on after a step taken out of the middle', () => {
    const editor = editorAt('1. Step A\n2. Step B\n3. Step C', 'Step B');
    expect(run(editor, outdentBlock)).toBe(true);
    expect(reopened(markdownOf(editor))).toEqual(['1. Step A', 'paragraph: Step B', '2. Step C']);
  });
});

/*
 * Owner, 2026-12-25: three plain lines in a paragraph's window, and both indent buttons grey. A plain line moves right by
 * em spaces the saved Markdown keeps (`lineIndent.ts`).
 */
describe('plain lines', () => {
  const STEP = '\u2003\u2003';
  const select = (editor: Editor, from: string, to: string) => {
    const at = (words: string) => {
      let found = -1;
      editor.state.doc.descendants((node, pos) => { if (found < 0 && node.text?.includes(words)) found = pos + node.text.indexOf(words); });
      return found;
    };
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at(from), at(to) + to.length)));
  };

  it('moves the line right, keeps it after saving and opening again, and moves it back', () => {
    const editor = editorAt('Peoples\n\nFrom Esau: Edom\n\nFrom Lot', 'Esau');
    expect(run(editor, indentBlock)).toBe(true);
    const saved = markdownOf(editor);
    expect(saved).toBe(`Peoples\n\n${STEP}From Esau: Edom\n\nFrom Lot`);
    const again = editorAt(saved, 'Esau');
    expect(again.state.doc.child(1).textContent).toBe(`${STEP}From Esau: Edom`);
    expect(markdownOf(again)).toBe(saved);
    expect(run(again, outdentBlock)).toBe(true);
    expect(markdownOf(again)).toBe('Peoples\n\nFrom Esau: Edom\n\nFrom Lot');
    expect(outdentBlock(again.state)).toBe(false);
  });

  it('moves every chosen line, and only those', () => {
    const editor = editorAt('One\n\nTwo\n\n**Three**\n\nFour', 'Two');
    select(editor, 'Two', 'Three');
    run(editor, indentBlock);
    run(editor, indentBlock);
    expect(markdownOf(editor)).toBe(`One\n\n${STEP}${STEP}Two\n\n${STEP}${STEP}**Three**\n\nFour`);
  });

  it('moves one line of a paragraph written with line breaks', () => {
    const editor = editorAt('One\\\nTwo\\\nThree', 'Two');
    run(editor, indentBlock);
    const saved = markdownOf(editor);
    expect(saved).toBe(`One\\\n${STEP}Two\\\nThree`);
    expect(editorAt(saved, 'Two').state.doc.textContent).toBe(`One${STEP}TwoThree`);
  });

  it('keeps the first line\'s indent and what the editor cannot draw when its words change', () => {
    const editor = editorAt(`${STEP}One <!-- note --> two`, 'two');
    editor.commands.insertContent('and ');
    expect(markdownOf(editor)).toBe(`${STEP}One <!-- note --> and two`);
  });

  it('stops at the sixth step', () => {
    const editor = editorAt('One', 'One');
    for (let step = 0; step < 6; step += 1) expect(run(editor, indentBlock)).toBe(true);
    expect(indentBlock(editor.state)).toBe(false);
  });

  // The rest: Codex review, 2026-12-25.
  it('leaves a line the selection only touches', () => {
    const editor = editorAt('1. First\n2. Second\n\nBar', 'First');
    const from = editor.state.selection.from;
    let bar = 0;
    editor.state.doc.descendants((node, pos) => { if (node.text === 'Bar') bar = pos; });
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, bar)));
    run(editor, indentBlock);
    expect(markdownOf(editor)).toBe(`1. ${STEP}First\n2. ${STEP}Second\n\nBar`);
  });

  it('puts the indent ahead of a marked first word and rewrites nothing after it', () => {
    const source = '**Foo**  \r\n[Bar][ref]\r\n\r\n[ref]: /url';
    const editor = editorAt(source, 'Foo');
    run(editor, indentBlock);
    expect(markdownOf(editor)).toBe(STEP + source);
    const soft = editorAt('**Foo**\n**Bar**', 'Foo');
    run(soft, indentBlock);
    expect(markdownOf(soft)).toBe(`${STEP}**Foo**\n**Bar**`);
  });

  it('moves lines of one paragraph without rewriting any of them', () => {
    const intro = editorAt('Intro\n**Foo**\n**Bar**', 'Intro');
    run(intro, indentBlock);
    expect(markdownOf(intro)).toBe(`${STEP}Intro\n**Foo**\n**Bar**`);
    const lines = editorAt('**Foo**  \n[Bar][ref]  \n[Baz][ref]\n\n[ref]: /url', 'Foo');
    select(lines, 'Foo', 'Bar');
    run(lines, indentBlock);
    expect(markdownOf(lines)).toBe(`${STEP}**Foo**  \n${STEP}[Bar][ref]  \n[Baz][ref]\n\n[ref]: /url`);
    run(lines, outdentBlock);
    expect(markdownOf(lines)).toBe('**Foo**  \n[Bar][ref]  \n[Baz][ref]\n\n[ref]: /url');
  });

  it.each([
    ['<span lang="fr">&emsp;Foo</span>', '<span lang="fr">Foo</span>'],
    ['One  \n<span lang="fr">\u2003Foo</span>', 'One  \n<span lang="fr">Foo</span>'],
  ])('keeps a tag that stands before the deleted space: %s', (source, left) => {
    const editor = editorAt(source, '\u2003Foo');
    // The caret stands behind the space: it is no word.
    const at = editor.state.selection.from;
    editor.view.dispatch(editor.state.tr.delete(at - 1, at));
    expect(markdownOf(editor)).toBe(left);
  });

  it('takes into the list above only the block that has chosen words', () => {
    const editor = editorAt(`1. Step\n\nFoo\n\n${STEP}Bar`, 'Foo');
    let bar = 0;
    editor.state.doc.descendants((node, pos) => { if (node.text?.includes('Bar')) bar = pos; });
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.selection.from, bar)));
    run(editor, indentBlock);
    expect(markdownOf(editor)).toBe(`1. Step\n\n   Foo\n\n${STEP}Bar`);
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to)).toBe('Foo');
  });

  it('pastes an indented line with one indent, not two', () => {
    const editor = new Editor({ extensions: richMarkdownExtensions(), content: '' });
    const parser = (editor.storage as unknown as { markdown: { parser: { parse(text: string, options?: { inline?: boolean }): string } } }).markdown.parser;
    expect(parser.parse(`${STEP}**Foo**`, { inline: true })).toBe(`${STEP}<strong>Foo</strong>`);
    expect(parser.parse(`Foo\n\n${STEP}Bar`, { inline: true })).toContain(`${STEP}Bar`);
    expect(parser.parse(`${STEP}Foo`)).toBe(`<p>${STEP}Foo</p>`);
  });

  it('keeps a moved line plain under a list, where its indent is read back', () => {
    const editor = editorAt(`1. Step\n\n${STEP}Bar`, 'Bar');
    run(editor, indentBlock);
    expect(markdownOf(editor)).toBe(`1. Step\n\n${STEP}${STEP}Bar`);
  });

  it('is undone alone: the words typed just before stay', () => {
    const editor = new Editor({ extensions: richMarkdownExtensions(), content: '' });
    editor.commands.insertContent('New words');
    run(editor, indentBlock);
    editor.commands.undo();
    expect(editor.state.doc.textContent).toBe('New words');
  });

  it('is kept at the start of a text when its edges are trimmed', () => {
    expect(trimKeepingIndent(`\n ${STEP}Foo \n`)).toBe(`${STEP}Foo`);
    expect(trimMarkdownProseEdges(`${STEP}- Foo\n`)).toBe(`${STEP}- Foo`);
    expect(trimKeepingIndent(STEP)).toBe('');
  });
});
