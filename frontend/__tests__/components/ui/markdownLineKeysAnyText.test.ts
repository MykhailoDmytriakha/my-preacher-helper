import { Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';

import { indentBlock, outdentBlock } from '@/components/ui/blockIndent';
import { richMarkdownExtensions } from '@/components/ui/richMarkdownExtensions';
import { LINE_INDENT_STEP as STEP } from '@/utils/lineIndent';

/* Any run of keys and buttons over any text: no word is lost, nothing breaks, and what is saved opens with the same words. */
const p = (text?: string) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] });
const markdownOf = (editor: Editor) => (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
const wordsOf = (editor: Editor) => editor.state.doc.textBetween(0, editor.state.doc.content.size).replace(/\u2003/g, '');

it('keeps every word through any run of keys at the edges of lines', () => {
  let seed = 1;
  const random = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  const LINES = ['- A\n- B\n  - C\n- D', '1. E\n\n   F\n\n   - G\n\n2. H', 'I', `${STEP}J`, '> K\n>\n> L', '## M', `- ${STEP}N\n- O`, 'P\\\nQ'];
  const press = (editor: Editor, key: string, shiftKey = false) => {
    const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
    editor.view.someProp('handleKeyDown', handle => handle(editor.view, event));
  };
  for (let round = 0; round < 40; round += 1) {
    seed = round + 1;
    const text = [...Array(4)].map(() => LINES[random(LINES.length)]).join('\n\n');
    const editor = new Editor({ extensions: richMarkdownExtensions(), content: text });
    const words = wordsOf(editor), done: string[] = [];
    for (let step = 0; step < 12; step += 1) {
      const { doc } = editor.state;
      const found = Selection.near(doc.resolve(random(doc.content.size)));
      const key = ['Backspace', 'Delete', 'Enter', 'Tab', 'left', 'right', 'number', 'bullet'][random(8)];
      // A letter beside the caret is what the key is for; here only the edges of lines are pressed.
      const at = key === 'Delete' ? found.$from.end() : found.$from.start();
      editor.commands.setTextSelection(at);
      done.push(`${key}@${at}`);
      const about = `${round}\n${text}\n${done.join(' ')}`;
      try {
        if (key === 'left' || key === 'right') (key === 'left' ? outdentBlock : indentBlock)(editor.state, editor.view.dispatch);
        else if (key === 'number') editor.commands.toggleOrderedList();
        else if (key === 'bullet') editor.commands.toggleBulletList();
        else press(editor, key);
        editor.state.doc.check();
      } catch (error) { throw new Error(`${about}\n${String(error)}`); }
      expect([about, wordsOf(editor)]).toEqual([about, words]);
      const again = new Editor({ extensions: richMarkdownExtensions(), content: markdownOf(editor) });
      expect([about, wordsOf(again), markdownOf(editor)]).toEqual([about, words, markdownOf(editor)]);
      again.destroy();
    }
    editor.destroy();
  }
});

it.each([
  ['an empty item right under words', { type: 'bulletList', content: [{ type: 'listItem', content: [p('One'), { type: 'bulletList', content: [{ type: 'listItem', content: [p()] }, { type: 'listItem', content: [p('Two')] }] }] }] }],
  ['a line under an empty item', { type: 'orderedList', content: [{ type: 'listItem', content: [p(), p('One')] }, { type: 'listItem', content: [p('Two')] }] }],
])('opens %s as it was saved', (_about, block) => {
  const editor = new Editor({ extensions: richMarkdownExtensions(), content: '' });
  editor.commands.setContent({ type: 'doc', content: [block] });
  const again = new Editor({ extensions: richMarkdownExtensions(), content: markdownOf(editor) });
  expect(again.state.doc.child(0).toString()).toBe(editor.state.doc.child(0).toString());
});
