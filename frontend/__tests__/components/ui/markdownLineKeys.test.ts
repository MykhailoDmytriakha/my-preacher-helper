import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';

import { richMarkdownExtensions } from '@/components/ui/richMarkdownExtensions';
import { LINE_INDENT_STEP as STEP } from '@/utils/lineIndent';

/*
 * The keys at the edges of a line, as in Google Docs and Notion (owner, 2026-12-27: «нажмешь backspace, и он удалит пункт,
 * а он вместо этого возвращает на строку назад»). `|` is the caret, before a press and after it.
 */
const markdownOf = (editor: Editor) => (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();

function open(text: string) {
  const editor = new Editor({ extensions: richMarkdownExtensions(), content: text });
  let at = -1;
  editor.state.doc.descendants((node, pos) => { if (at < 0 && node.text?.includes('|')) at = pos + node.text.indexOf('|'); });
  const tr = editor.state.tr.delete(at, at + 1);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at)).setMeta('addToHistory', false));
  return editor;
}
const press = (editor: Editor, key: string, shiftKey = false) => {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
  return Boolean(editor.view.someProp('handleKeyDown', handle => handle(editor.view, event)));
};
/** The document with the caret in it; empty lines between blocks say nothing here. */
const shown = (editor: Editor) => {
  const { from } = editor.state.selection;
  const copy = new Editor({ extensions: richMarkdownExtensions(), content: '' });
  copy.view.dispatch(copy.state.tr.replaceWith(0, copy.state.doc.content.size, copy.schema.nodeFromJSON(editor.getJSON()).content));
  copy.view.dispatch(copy.state.tr.insertText('|', from));
  return markdownOf(copy).split('\n').filter(line => line.trim());
};
const rows = (text: string) => text.split('\n').filter(line => line.trim());

it.each([
  // Backspace: the mark, then the place, then the line itself.
  ['Backspace', 'the mark of an empty item goes, the caret stays on its line', '- One\n- |', ['- One\n|', '- One|']],
  ['Backspace', 'an item with words becomes a plain line, then joins the one above', '- One\n- |Two\n- Three', ['- One\n\n|Two\n\n- Three', '- One|Two\n- Three']],
  ['Backspace', 'the first item becomes a line above its list', 'Label\n\n- |One\n- Two', ['Label\n\n|One\n\n- Two', 'Label|One\n\n- Two']],
  ['Backspace', 'the numbers run on over a line taken out and over the line gone', '1. One\n2. |\n3. Three', ['1. One\n\n|\n\n2. Three', '1. One|\n2. Three']],
  ['Backspace', 'what stands under an item keeps its place', '1. |One\n\n   Verse\n\n2. Two', [`|One\n\n${STEP}Verse\n\n1. Two`]],
  ['Backspace', 'an item of an item becomes a line of that item', '- One\n  - |Two', ['- One\n\n  |Two', '- One\n\n|Two', '- One|Two']],
  ['Backspace', 'a line moved right goes back a step a press', `One\n\n${STEP}${STEP}|Two`, [`One\n\n${STEP}|Two`, 'One\n\n|Two', 'One|Two']],
  ['Backspace', 'an empty line moved right goes at once', `One\n\n${STEP}|`, ['One|']],
  // Delete: only the words of the next line come up.
  ['Delete', 'the next item\'s words come up without its mark', '- One|\n- Two\n- Three', ['- One|Two\n- Three']],
  ['Delete', 'a line under a list comes up into the item', '- One|\n\nTwo\n\n- Three', ['- One|Two\n- Three']],
  ['Delete', 'the first item comes up into the label', 'Label|\n\n- One\n- Two', ['Label|One\n\n- Two']],
  ['Delete', 'what stood under the next item keeps its place', '- One|\n- Two\n  - Under', [`- One|Two\n- ${STEP}Under`]],
  ['Delete', 'the place of the next line does not come with its words', `One|\n\n${STEP}Two`, ['One|Two']],
  ['Delete', 'an empty item goes, and the next one stays an item', '- One\n- |\n- Two', ['- One\n- |Two']],
  // Enter goes on with the same kind of line at the same place; an empty one ends the level.
  ['Enter', 'the next item', '- One|', ['- One\n- |', '- One\n\n|']],
  ['Enter', 'the first item moved right goes on moved right', `- ${STEP}One|`, [`- ${STEP}One\n- ${STEP}|`, `- ${STEP}One\n- |`]],
  ['Enter', 'a line moved right goes on moved right', `${STEP}One|`, [`${STEP}One\n\n${STEP}|`, `${STEP}One\n\n|`]],
  ['Enter', 'a new line under a step, not a new step', '1. One\n\n   Verse|\n\n   Next\n\n2. Two', ['1. One\n\n   Verse\n\n   |\n\n   Next\n\n2. Two']],
  ['Enter', 'after the last line of a step the step ends', '1. One\n\n   Verse|\n\n2. Two', ['1. One\n\n   Verse\n\n   |\n\n2. Two', '1. One\n\n   Verse\n\n|\n\n2. Two']],
  ['Enter', 'after the name of a step its lines stay under it', '1. One|\n\n   Verse\n\n2. Two', ['1. One\n\n   |\n\n   Verse\n\n2. Two']],
  ['Enter', 'after an item with items under it the new one is the first of them', '- One|\n  - Under\n- Two', ['- One\n  - |\n  - Under\n- Two']],
  ['Enter', 'an empty item of an item goes a level up', '- One\n  - Two\n  - |', ['- One\n  - Two\n- |', '- One\n  - Two\n\n|']],
  ['Backspace', 'a line after a break in an item goes back, and the item keeps its mark', `- One\\\n  ${STEP}|Two`, ['- One\\\n  |Two']],
  ['Enter', 'before the first word an empty item comes above', '- |One\n  - Under', ['- \n- |One\n  - Under']],
])('%s: %s', (key, _about, before, after) => {
  const editor = open(before), start = shown(editor);
  for (const expected of after) {
    expect(press(editor, key)).toBe(true);
    expect(shown(editor)).toEqual(rows(expected));
  }
  after.forEach(() => editor.commands.undo());
  expect(shown(editor).join('\n').replace('|', '')).toBe(start.join('\n').replace('|', ''));
});

it('Tab and Shift+Tab are the two buttons, for any line', () => {
  const editor = open('Label|');
  expect(press(editor, 'Tab')).toBe(true);
  expect(shown(editor)).toEqual([`${STEP}Label|`]);
  expect(press(editor, 'Tab', true)).toBe(true);
  expect(shown(editor)).toEqual(['Label|']);
  // At the edge the key is the browser's again: the way out of the text by the keyboard.
  expect(press(editor, 'Tab', true)).toBe(false);
});

it('keeps the caret out of the spaces of a line\'s place, and goes back over them to the line above', () => {
  const editor = open(`One\n\n${STEP}|Two`);
  const { from } = editor.state.selection;
  const put = (at: number) => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
  put(from - 1);
  expect(shown(editor)).toEqual(['One|', `${STEP}Two`]);
  put(from - 2);
  expect(shown(editor)).toEqual(['One', `${STEP}|Two`]);
});

it('leaves a line break moved right as its line is', () => {
  const editor = open(`${STEP}One|`);
  press(editor, 'Enter', true);
  expect(shown(editor)).toEqual([`${STEP}One\\`, `${STEP}|`]);
  // Saved and opened again before a word is typed.
  const again = new Editor({ extensions: richMarkdownExtensions(), content: markdownOf(editor) });
  expect(again.getJSON()).toEqual(editor.getJSON());
});
