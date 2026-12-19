/**
 * BUG-20261114-editor-drops-unshown-markdown-on-edit: Enter and Backspace, and a selection deleted across two paragraphs, must not take away the markup
 * the editor cannot draw. Written against the real editor.
 */
import { Editor } from '@tiptap/core';
import { joinBackward } from '@tiptap/pm/commands';

import { richMarkdownExtensions } from '@/components/ui/richMarkdownExtensions';
import { markdown } from '@test-utils/richMarkdownHistory';

const open = (content: string) => new Editor({ extensions: richMarkdownExtensions(), content });
const plain = () => richMarkdownExtensions().filter(extension => extension.name !== 'markdownSourceKeeper');
/** The blocks that show something, as text; Markdown keeps neither the spaces at an edge nor two of them in a row. */
const shown = (editor: Editor) => { const blocks: string[] = []; editor.state.doc.forEach(node => { if (node.content.size) blocks.push(node.textContent.replace(/\s+/g, ' ').trim()); }); return blocks.filter(Boolean); };
const reopened = (text: string) => { const editor = new Editor({ extensions: plain(), content: text }), blocks = shown(editor); editor.destroy(); return blocks; };
const placeOf = (editor: Editor, words: string) => {
  let at = -1; editor.state.doc.descendants((node, pos) => { if (at < 0 && node.isText && node.text!.includes(words)) at = pos + node.text!.indexOf(words); });
  expect(at).toBeGreaterThan(-1); return at;
};
const enter = (editor: Editor, before: string) => editor.chain().setTextSelection(placeOf(editor, before)).splitBlock().run();
const backspace = (editor: Editor, block: number) => {
  let at = 0; editor.state.doc.forEach((_node, offset, index) => { if (index === block) at = offset + 1; });
  editor.commands.setTextSelection(at); joinBackward(editor.state, editor.view.dispatch, editor.view);
};

const type = (editor: Editor, text: string, at = editor.state.selection.from) => editor.view.dispatch(editor.state.tr.insertText(text, at));

const HIDDEN: Array<[string, string]> = [
  ['a coloured word', '<span style="color:red">red words</span>'], ['a key', '<kbd>red words</kbd>'], ['a raised word', '<sup>red words</sup>'],
  ['a tag around bold', '<span class="a">red **bold** words</span>'], ['an entity', 'red &copy; words'],
];
const NOTE = '\n\n[^1]: The note.';

describe.each(HIDDEN)('%s', (_name, part) => {
  const source = `One two ${part} three four`;

  it('stays when Enter is pressed before it, after it, or at either end of the paragraph', () => {
    for (const [words, at, expected] of [['two', 0, `One \n\ntwo ${part} three four`], ['four', 0, `One two ${part} three \n\nfour`], ['One', 0, source], ['four', 4, source]] as const) {
      const editor = open(`Before\n\n${source}\n\nAfter`);
      editor.chain().setTextSelection(placeOf(editor, words) + at).splitBlock().run();
      expect(markdown(editor)).toBe(`Before\n\n${expected}\n\nAfter`);
      editor.destroy();
    }
  });

  it('stays when words are typed in either part afterwards', () => {
    const editor = open(source);
    enter(editor, 'four'); type(editor, 'and ');
    type(editor, 'again ', placeOf(editor, 'two'));
    expect(markdown(editor)).toBe(`One again two ${part} three \n\nand four`);
    editor.destroy();
  });

  it('stays when its paragraph is joined to the one before it, and when the two are divided again', () => {
    const editor = open(`Before \n\n${source}\n\nAfter`);
    backspace(editor, 1);
    expect(markdown(editor)).toBe(`Before${source}\n\nAfter`);
    type(editor, ' ');
    expect(markdown(editor)).toBe(`Before ${source}\n\nAfter`);
    enter(editor, 'two');
    expect(markdown(editor)).toBe(`Before One \n\ntwo ${part} three four\n\nAfter`);
    editor.destroy();
  });

  it('stays in both paragraphs when a selection across them is deleted', () => {
    const editor = open(`One ${part} two\n\nThree ${part} four`);
    editor.commands.deleteRange({ from: placeOf(editor, 'two'), to: placeOf(editor, 'ree') });
    expect(markdown(editor)).toBe(`One ${part} ree ${part} four`);
    editor.destroy();
  });

  it('comes back byte for byte with Undo', () => {
    const text = `Before\n\n\n${source}\n\n* After`, editor = open(text);
    enter(editor, 'three'); type(editor, 'x'); backspace(editor, 1);
    while (editor.can().undo()) editor.commands.undo();
    expect(markdown(editor)).toBe(text);
    editor.destroy();
  });
});

it('keeps a footnote a footnote, and not brackets, in the part it goes to', () => {
  const editor = open(`One two[^1] three four${NOTE}`);
  enter(editor, 'two');
  expect(markdown(editor)).toBe(`One \n\ntwo[^1] three four${NOTE}`);
  editor.destroy();
});

it('divides a tag when Enter is pressed inside it', () => {
  const editor = open('One <span style="color:red">red words</span> two');
  enter(editor, 'words');
  expect(markdown(editor)).toBe('One <span style="color:red">red </span>\n\n<span style="color:red">words</span> two');
  editor.destroy();
});

it('leaves the first line of a list and the neighbours alone when the paragraph over them is divided', () => {
  const editor = open('One <kbd>k</kbd> two\n\n* a\n* b\n\nTitle\n=====\n');
  enter(editor, 'two');
  expect(markdown(editor)).toBe('One <kbd>k</kbd> \n\ntwo\n\n* a\n* b\n\nTitle\n=====\n');
  editor.destroy();
});

it('does not take text pasted into the middle of a paragraph for a part of it', () => {
  const editor = open('One <kbd>k</kbd> two three');
  editor.commands.insertContentAt(placeOf(editor, 'two'), [{ type: 'paragraph', content: [{ type: 'text', text: 'pasted *stars*' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'more' }] }]);
  expect(reopened(markdown(editor))).toEqual(shown(editor));
  expect(markdown(editor)).toContain('<kbd>k</kbd>');
  editor.destroy();
});

it.each([
  ['a word and the space after its tag', 'words ', 'One <kbd>red </kbd>two'], ['the space before a tag and a word in it', ' red', 'One <kbd>words</kbd> two'],
  ['the whole tag with the words around it', 'ne red words t', 'Owo'],
])('keeps the tags whole when %s are deleted', (_name, words, expected) => {
  const editor = open('One <kbd>red words</kbd> two'), from = 1 + 'One red words two'.indexOf(words);
  editor.commands.deleteRange({ from, to: from + words.length });
  expect(markdown(editor)).toBe(expected);
  editor.destroy();
});

it('keeps the markup when a word taken out leaves two spaces in a row', () => {
  const editor = open('One <kbd>red words</kbd> two three'), from = placeOf(editor, 'two');
  editor.commands.deleteRange({ from, to: from + 3 });
  expect(markdown(editor)).toBe('One <kbd>red words</kbd>  three');
  editor.destroy();
});

describe('random walks with Enter, Backspace, typing, deleting and Undo', () => {
  it.each([5, 17, 29, 43, 71, 97])('seed %i: the written text always reads as the shown one, and nothing hidden is lost while its words stay', seed => {
    let state = seed; const random = (below: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % below; };
    for (let walk = 0; walk < 12; walk += 1) {
      const parts = Array.from({ length: 2 + random(3) }, (_, index) => `w${index}a ${HIDDEN[random(3)][1].replace('red words', `h${index}h`)} w${index}b end${index}`);
      const editor = open(parts.join('\n\n')), log: string[] = [];
      for (let step = 0; step < 10; step += 1) {
        const size = editor.state.doc.content.size, at = 1 + random(size - 1), kind = random(6);
        if (kind < 2) { editor.chain().setTextSelection(at).splitBlock().run(); log.push(`enter ${at}`); }
        else if (kind === 2) { const block = 1 + random(Math.max(1, editor.state.doc.childCount - 1)); if (block < editor.state.doc.childCount) { backspace(editor, block); log.push(`backspace ${block}`); } }
        else if (kind === 3) { editor.commands.setTextSelection(at); type(editor, `t${step}`); log.push(`type ${at}`); }
        else if (kind === 4) { const to = Math.min(size, at + 1 + random(4)); editor.commands.deleteRange({ from: at, to }); log.push(`delete ${at}-${to}`); }
        else { editor.commands.undo(); log.push('undo'); }
        const text = markdown(editor);
        expect({ log, text, reads: reopened(text) }).toEqual({ log, text, reads: shown(editor) });
        // A word cut in two by Enter is no longer that word.
        const whole = (word: string) => shown(editor).some(block => block.includes(word));
        for (let index = 0; index < parts.length; index += 1) if (whole(`h${index}h`)) expect({ log, text, kept: new RegExp(`<(?:span|kbd|sup)[^>]*>[^<]*h${index}h[^<]*</`).test(text) }).toEqual({ log, text, kept: true });
      }
      editor.destroy();
    }
  });
});
