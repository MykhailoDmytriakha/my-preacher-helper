/**
 * An edit inside a block (BUG-20261114-editor-drops-unshown-markdown-on-edit, second half): the one range a person changes in
 * a block is put into that block's own source, so what the editor cannot draw in the same block stays. The saved text must
 * always read as the document on the screen.
 */
import { Editor } from '@tiptap/core';

import { richMarkdownExtensions } from '@/components/ui/richMarkdownExtensions';
import { markdown } from '@test-utils/richMarkdownHistory';

const plainExtensions = () => richMarkdownExtensions().filter(extension => extension.name !== 'markdownSourceKeeper');
const open = (content: string) => new Editor({ extensions: richMarkdownExtensions(), content });
const docOf = (editor: Editor) => JSON.stringify(editor.state.doc.toJSON());
const reload = (text: string) => { const reopened = new Editor({ extensions: plainExtensions(), content: text }); const json = docOf(reopened); reopened.destroy(); return json; };
const findText = (editor: Editor, needle: string) => {
  let found = -1;
  editor.state.doc.descendants((node, at) => { if (node.isText && found < 0 && node.text!.includes(needle)) found = at + node.text!.indexOf(needle); });
  if (found < 0) throw new Error('No text ' + needle);
  return found;
};
const insertAfter = (editor: Editor, needle: string, text: string) => editor.view.dispatch(editor.state.tr.insertText(text, findText(editor, needle) + needle.length));
it.each(['bold', 'two edits', 'two with save', 'italic', 'link'])('untouched inline title, %s', kind => {
  const editor = open('Start <span title="a">one</span> middle <!-- note --> end');
  try {
    if (kind.startsWith('two')) {
      insertAfter(editor, 'Start ', 'Q');
      if (kind.includes('save')) expect(markdown(editor)).toContain('title="a"');
      insertAfter(editor, ' end', 'Z');
    } else {
      const p = findText(editor,'middle'), s=editor.chain().setTextSelection({from:p, to:p+3});
      if(kind==='bold')s.toggleBold().run();
      else if(kind==='italic')s.toggleItalic().run();
      else s.setLink({href:'https://example.com'}).run();
    }
    const text=markdown(editor);
    expect(reload(text)).toEqual(docOf(editor));
    expect(text).toContain('<span title="a">one</span>');
    expect(text).toContain('<!-- note -->');
  } finally { editor.destroy(); }
});

it.each(['🌿', '🎵 😀', '😃😃'])('keeps inline source after an astral character %s', symbol => {
  const source = symbol + ' <span title="a">one</span> middle end';
  const editor = open(source);
  try {
    insertAfter(editor, ' end', 'Z');
    expect(markdown(editor)).toBe(source + 'Z');
    insertAfter(editor, symbol, ' Q');
    expect(markdown(editor)).toBe(source.replace(symbol, symbol + ' Q') + 'Z');
    expect(reload(markdown(editor))).toEqual(docOf(editor));
  } finally { editor.destroy(); }
});

const insertBefore = (editor: Editor, needle: string, text: string) => editor.view.dispatch(editor.state.tr.insertText(text, findText(editor, needle)));
const removeWord = (editor: Editor, word: string) => { const from = findText(editor, word); editor.view.dispatch(editor.state.tr.delete(from, from + word.length)); };
const readsAsShown = (editor: Editor) => expect(reload(markdown(editor))).toBe(docOf(editor));

describe('one letter typed inside a block keeps what the editor cannot draw in that block', () => {
  it.each([
    ['hidden note', 'A <!-- private reminder -->final word', 'A ', 'A x<!-- private reminder -->final word'],
    ['inline HTML', 'A <span title="keep this">different</span> final word', 'A ', 'A x<span title="keep this">different</span> final word'],
    ['HTML block', '<details>\n<summary>Sunday</summary>\n\nKeep this\n\n</details>\n\nOther words', 'Sunday', '<details>\n<summary>Sundayx</summary>\n\nKeep this\n\n</details>\n\nOther words'],
    ['footnote', 'A first footnote[^1].\n\n[^1]: Seven words to keep.', 'A ', 'A x first footnote[^1].\n\n[^1]: Seven words to keep.'.replace('A x first', 'A xfirst')],
    ['link and its definition', 'A [test][rom] before this.\n\n[rom]: /bible "Romans"', 'A ', 'A x[test][rom] before this.\n\n[rom]: /bible "Romans"'],
    ['definition only', 'A first sentence.\n\n[rom]: /bible "Romans"', 'A ', 'A xfirst sentence.\n\n[rom]: /bible "Romans"'],
    ['abbreviation', 'A <abbr title="first five books">Pentateuch</abbr> sentence.', 'A ', 'A x<abbr title="first five books">Pentateuch</abbr> sentence.'],
    ['entity', 'Tom &amp; Jerry <span title="t">talk</span>', 'Tom', 'Tomx &amp; Jerry <span title="t">talk</span>'],
    ['escape', 'Not \\*this\\* but <span title="t">that</span>', 'Not ', 'Not x\\*this\\* but <span title="t">that</span>'],
  ])('%s', (_name, content, after, expected) => {
    const editor = open(content);
    try {
      insertAfter(editor, after, 'x');
      expect(markdown(editor)).toBe(expected);
      readsAsShown(editor);
    } finally { editor.destroy(); }
  });
});

describe('a plain word typed or removed around every piece of markup', () => {
  const content = 'Start <span title="a">one</span> middle <!-- note --> **bold** and [link][r] end &amp; done\n\n[r]: /x "t"';
  it.each(['Start ', 'one', ' middle ', 'bold', ' and ', 'link', ' end ', 'done'])('typing right after "%s" and right before it keeps the markup', needle => {
    const editor = open(content);
    try {
      insertAfter(editor, needle, 'Q');
      const saved = markdown(editor);
      readsAsShown(editor);
      for (const hidden of ['<span title="a">', '<!-- note -->', '[r]: /x "t"']) expect(saved).toContain(hidden);
      expect(saved).toContain('Q');
    } finally { editor.destroy(); }
    const second = open(content);
    try {
      insertBefore(second, needle, 'Q');
      const saved = markdown(second);
      readsAsShown(second);
      for (const hidden of ['<span title="a">', '<!-- note -->', '[r]: /x "t"']) expect(saved).toContain(hidden);
    } finally { second.destroy(); }
  });

  it('deleting a neighbouring word keeps the markup around it', () => {
    const editor = open(content);
    try {
      removeWord(editor, 'middle ');
      const saved = markdown(editor);
      readsAsShown(editor);
      for (const hidden of ['<span title="a">one</span>', '<!-- note -->', '[r]: /x "t"']) expect(saved).toContain(hidden);
      expect(saved).not.toContain('middle');
    } finally { editor.destroy(); }
  });

  it('deleting the marked word itself may take its markup, and nothing else', () => {
    const editor = open(content.replace('Start <span title="a">one</span> middle', 'Start (<span title="a">one</span>) middle'));
    try {
      removeWord(editor, 'one');
      const saved = markdown(editor);
      readsAsShown(editor);
      expect(saved).toContain('<!-- note -->');
      expect(saved).toContain('[r]: /x "t"');
      expect(saved).toContain('**bold**');
      expect(saved).not.toContain('one</span>');
    } finally { editor.destroy(); }
  });

  it('keeps the hidden parts when a part of the paragraph becomes bold, and the text reads as shown', () => {
    const editor = open('Start <span title="a">one</span> middle <!-- note --> end\n\n[r]: /x "t"');
    try {
      const from = findText(editor, 'middle');
      editor.chain().setTextSelection({ from, to: from + 3 }).toggleBold().run();
      const saved = markdown(editor);
      readsAsShown(editor);
      expect(saved).toContain('[r]: /x "t"');
    } finally { editor.destroy(); }
  });

  it('keeps the hidden parts when the paragraph is split with Enter and joined back', () => {
    const source = 'Start <span title="a">one</span> middle <!-- note --> end\n\nNext';
    const editor = open(source);
    try {
      const at = findText(editor, 'middle') + 3;
      editor.chain().setTextSelection(at).splitBlock().run();
      readsAsShown(editor);
      expect(markdown(editor)).toContain('<span title="a">one</span>');
      editor.chain().setTextSelection(findText(editor, 'dle')).joinBackward().run();
      readsAsShown(editor);
      expect(markdown(editor)).toContain('<!-- note -->');
      expect(markdown(editor)).toContain('<span title="a">one</span>');
    } finally { editor.destroy(); }
  });

  it('gives the source back byte for byte after Undo to the original', () => {
    const source = 'Start <span title="a">one</span> middle <!-- note --> end\n\n[r]: /x "t"\n\nNext';
    const editor = open(source);
    try {
      insertAfter(editor, 'Start ', 'Q');
      expect(markdown(editor)).toContain('<span title="a">one</span>');
      editor.commands.undo();
      expect(markdown(editor)).toBe(source);
    } finally { editor.destroy(); }
  });

  it('puts two edits in different places of one block in the block, and it reads as shown', () => {
    const editor = open('Start <span title="a">one</span> middle <!-- note --> end');
    try {
      insertAfter(editor, 'Start ', 'Q');
      insertAfter(editor, ' end', 'Z');
      readsAsShown(editor);
      expect(markdown(editor)).toContain('Q');
      expect(markdown(editor)).toContain('Z');
    } finally { editor.destroy(); }
  });
});

describe('blocks that are not a paragraph', () => {
  it.each([
    ['list item', '- first <span title="a">one</span>\n- second item', 'first'],
    ['table cell', '| a | b |\n| - | - |\n| first <span title="a">one</span> | second |', 'first'],
    ['quote', '> quoted <span title="a">one</span> words\n> more', 'quoted'],
    ['heading', '## Heading <span title="a">one</span> words', 'Heading'],
  ])('%s: an edit reads as shown and the rest of the text stays', (_name, content, needle) => {
    const editor = open(content + '\n\nLast');
    try {
      insertAfter(editor, needle, 'Q');
      readsAsShown(editor);
      expect(markdown(editor).endsWith('\n\nLast')).toBe(true);
      expect(markdown(editor)).toContain(needle + 'Q');
    } finally { editor.destroy(); }
  });

  it('writes the edited block of a text with Windows line ends with the same line ends', () => {
    const editor = open('A <span title="a">one</span> end\r\n\r\nSecond\r\n');
    try {
      insertAfter(editor, 'A ', 'Q');
      expect(markdown(editor)).toBe('A Q<span title="a">one</span> end\r\n\r\nSecond\r\n');
      readsAsShown(editor);
    } finally { editor.destroy(); }
  });
});

describe('random walks over blocks with markup', () => {
  const PARTS = [
    'Start <span title="a">one</span> middle <!-- note --> end', 'A [link][r] and **bold** text &amp; more', 'Not \\*this\\* but <abbr title="t">that</abbr> word',
    'Footnote here[^1] and a <!-- hidden --> comment', '- item <span title="b">one</span>\n- item two', '> quote <!-- q --> words here', '## Heading <span title="h">x</span> text',
    '| a | b |\n| - | - |\n| cell <span title="c">one</span> | two |', 'Plain words only here', '<details>\n<summary>Open <span title="s">me</span></summary>\n\nBody text\n\n</details>',
    'Line one  \nline two <!-- br --> end', 'Tom &amp; Jerry &copy; <span title="t">talk</span>',
  ];
  const DEFINITIONS = '\n\n[r]: /x "t"\n\n[^1]: Note words.';
  const makeRandom = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const textSpots = (editor: Editor) => { const spots: Array<[number, number]> = []; editor.state.doc.descendants((node, at) => { if (node.isText) spots.push([at, at + node.nodeSize]); }); return spots; };

  it.each([11, 22, 33, 44])('seed %i: the written text always reads as the shown one, wherever the plain serializer\'s text would', seed => {
    const random = makeRandom(seed);
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
    const failures: string[] = [];
    for (let walk = 0; walk < 40; walk++) {
      const blocks = Array.from({ length: 2 + Math.floor(random() * 3) }, () => pick(PARTS));
      const source = blocks.join('\n\n') + DEFINITIONS;
      const editor = open(source);
      try {
        const serializer = (editor.storage as unknown as { markdown: { serializer: { serializeNormalized(doc: unknown): string } } }).markdown.serializer;
        for (let step = 0; step < 10; step++) {
          const spots = textSpots(editor);
          if (!spots.length) break;
          const [from, to] = pick(spots);
          const at = from + Math.floor(random() * (to - from + 1));
          const kind = Math.floor(random() * 6);
          try {
            if (kind <= 1) editor.view.dispatch(editor.state.tr.insertText(pick(['x', 'Q ', 'word', '&', '*']), at));
            else if (kind === 2) editor.view.dispatch(editor.state.tr.delete(at, Math.min(to, at + 1 + Math.floor(random() * 3))));
            else if (kind === 3) editor.chain().setTextSelection({ from: at, to: Math.min(to, at + 3) }).toggleBold().run();
            else if (kind === 4) editor.chain().setTextSelection(at).splitBlock().run();
            else editor.commands.undo();
          } catch { continue; }
          const live = docOf(editor);
          const written = markdown(editor);
          if (markdown(editor) !== written) failures.push('unstable ' + JSON.stringify([source, step]));
          const plain = serializer.serializeNormalized(editor.state.doc);
          if (reload(written) !== live && reload(plain) === live) failures.push('reads differently ' + JSON.stringify({ source, step, kind, written }));
        }
      } finally { editor.destroy(); }
    }
    expect(failures.slice(0, 3)).toEqual([]);
  }, 120000);
});
