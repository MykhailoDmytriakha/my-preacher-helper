import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';

import { indentBlock } from '@/components/ui/blockIndent';
import { listAt } from '@/components/ui/listToggle';
import { richMarkdownExtensions } from '@/components/ui/richMarkdownExtensions';
import { LINE_INDENT_STEP as STEP } from '@/utils/lineIndent';

/*
 * The owner's way to an outline (2026-12-27): «выберу всё, что между ними, и нажму «Сдвинуть вправо»… Потом для первого
 * нажму значок цифр, потом для второго. И должно получиться 1, 2 с отступами».
 */
const markdownOf = (editor: Editor) => (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
/** Its lines without the empty ones between them: a list made by a button is written tight. */
const linesOf = (editor: Editor) => markdownOf(editor).split('\n').filter(line => line.trim());
const open = (markdown: string) => new Editor({ extensions: richMarkdownExtensions(), content: markdown });
function select(editor: Editor, first: string, last?: string) {
  let from = -1, to = -1;
  editor.state.doc.descendants((node, pos) => {
    if (from < 0 && node.text?.includes(first)) from = pos + node.text.indexOf(first);
    if (last && node.text?.includes(last)) to = pos + node.text.indexOf(last) + last.length;
  });
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, last ? to : from)));
}
const type = (editor: Editor, text: string) => {
  for (const letter of text) {
    const { from, to } = editor.state.selection;
    if (!editor.view.someProp('handleTextInput', handle => handle(editor.view, from, to, letter, () => editor.state.tr.insertText(letter, from, to)))) editor.view.dispatch(editor.state.tr.insertText(letter, from, to));
  }
};

const TEXT = [
  '**Хотя свет есть**', '*Ин 1:9: «Был Свет»*', '**Объяснение:**', '- Каждый\n\n- Свет просвещает', '*Ин 3:19: «…свет пришел»*', '**Аргументация:**', '- Последнее время',
  '**Так бывает и с Рождеством**', '*Ин 5:35: «Он был светильник»*', '**Доводы:**', '- Можно быть рядом\n\n- Света много', '**Вывод:** Что же должно произойти?',
].join('\n\n');
const OUTLINE = [
  '1. **Хотя свет есть**', '*Ин 1:9: «Был Свет»*', '**Объяснение:**', '- Каждый', '- Свет просвещает', '*Ин 3:19: «…свет пришел»*', '**Аргументация:**', '- Последнее время',
  '2. **Так бывает и с Рождеством**', '*Ин 5:35: «Он был светильник»*', '**Доводы:**', '- Можно быть рядом', '- Света много', '**Вывод:** Что же должно произойти?',
].map(line => (/^\d/.test(line) ? line : `   ${line}`));

const right = (editor: Editor, first: string, last: string) => { select(editor, first, last); indentBlock(editor.state, editor.view.dispatch); };
const number = (editor: Editor, line: string) => { select(editor, line); editor.commands.toggleOrderedList(); };
const steps: Array<[string, (editor: Editor) => void]> = [
  ['right', editor => right(editor, 'Ин 1:9', 'Последнее время')], ['right', editor => right(editor, 'Ин 5:35', 'произойти?')],
  ['number', editor => number(editor, 'Хотя')], ['number', editor => number(editor, 'Так бывает')],
];

it.each([[[0, 1, 2, 3]], [[2, 3, 0, 1]], [[3, 1, 2, 0]], [[1, 3, 0, 2]], [[2, 0, 3, 1]]])('makes «1.» and «2.» with everything under its own number, whatever is pressed first: %j', order => {
  const editor = open(TEXT);
  order.forEach(at => steps[at][1](editor));
  const saved = markdownOf(editor);
  expect(linesOf(editor)).toEqual(OUTLINE);
  const again = open(saved);
  expect(again.state.doc.child(0).childCount).toBe(2);
  expect(markdownOf(again)).toBe(saved);
  // Undo gives the text back press by press.
  order.forEach(() => editor.commands.undo());
  expect(markdownOf(editor)).toBe(TEXT);
});

it('takes the number off and leaves what was under it where it stood', () => {
  const editor = open('1. One\n\n   Verse\n\n   - thought\n\n2. Two');
  number(editor, 'One');
  expect(markdownOf(editor)).toBe(`One\n\n${STEP}Verse\n\n- ${STEP}thought\n\n1. Two`);
  number(editor, 'One');
  expect(linesOf(editor)).toEqual(['1. One', '   Verse', '   - thought', '2. Two']);
});

it('makes a bullet of a line inside a step and leaves the step its number', () => {
  const editor = open('1. One\n\n   Verse\n\n2. Two');
  select(editor, 'Verse');
  expect(listAt(editor.state)).toBeNull();
  editor.commands.toggleBulletList();
  expect(listAt(editor.state)).toBe('bulletList');
  expect(markdownOf(editor)).toBe('1. One\n\n   - Verse\n\n2. Two');
  editor.commands.toggleBulletList();
  expect(markdownOf(editor)).toBe('1. One\n\n   Verse\n\n2. Two');
});

it('numbers a bullet list and makes one list of the chosen lines', () => {
  const list = open('- One\n- Two');
  select(list, 'One');
  list.commands.toggleOrderedList();
  expect(markdownOf(list)).toBe('1. One\n2. Two');
  const lines = open('One\n\nTwo\n\n## Three');
  select(lines, 'One', 'Three');
  lines.commands.toggleBulletList();
  expect(markdownOf(lines)).toBe('- One\n- Two\n- Three');
});

it('makes an item of «1. » and «- » typed at a line, moved right or not, with what stands under it', () => {
  const editor = open(`Title\n\n${STEP}Verse\n\nNext`);
  select(editor, 'Title');
  type(editor, '1. ');
  expect(markdownOf(editor)).toBe('1. Title\n\n   Verse\n\nNext');
  select(editor, 'Next');
  type(editor, '2. ');
  expect(linesOf(editor)).toEqual(['1. Title', '   Verse', '2. Next']);
  const moved = open(`${STEP}Verse`);
  select(moved, 'Verse');
  type(moved, '- ');
  expect(markdownOf(moved)).toBe(`- ${STEP}Verse`);
});
