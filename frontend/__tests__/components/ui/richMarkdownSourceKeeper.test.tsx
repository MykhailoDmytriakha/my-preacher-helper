/**
 * BUG-20261114-editor-drops-unshown-markdown-on-edit: typing in one block must not rewrite the source of any other
 * block, and a text nobody edited must come back byte for byte. Written against the real editor and component.
 */
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { Editor } from '@tiptap/core';

import { RichMarkdownEditor } from '@/components/ui/RichMarkdownEditor';
import { richMarkdownExtensions } from '@/components/ui/richMarkdownExtensions';
import { markdown, mountedEditor, typeAtEnd, undo } from '@test-utils/richMarkdownHistory';

jest.mock('@/components/ui/RichMarkdownToolbar', () => ({ RichMarkdownToolbar: () => null }));
afterEach(cleanup);

// Each construct is something the serializer would rewrite, escape or drop.
const CONSTRUCTS: Array<[string, string]> = [
  ['image', '![alt](http://x/y.png "t")'],
  ['html comment', '<!-- note -->'],
  ['inline html', 'a <span style="color:red">b</span> c'],
  ['html block with closing tag', '<details>\n<summary>S</summary>\n\nBody\n\n</details>'],
  ['gfm table', '| a | b |\n| - | - |\n| 1 | 2 |'],
  ['footnote', 'Text[^1]\n\n[^1]: The note.'],
  ['reference link', '[ref][1]\n\n[1]: http://example.com'],
  ['task list', '- [ ] one\n- [x] two'],
  ['nested list', '- a\n  - b\n    - c'],
  ['star bullets', '* a\n* b'],
  ['paren ordered list', '1) a\n2) b'],
  ['tilde fence', '~~~js\ncode\n~~~'],
  ['indented code', '    indented code'],
  ['hard break', 'line one  \nline two'],
  ['escaped characters', 'a \\* b \\_ c \\# d'],
  ['blockquote soft break', '> quote\n> more'],
  ['setext heading', 'Title\n====='],
  ['nbsp paragraph', '&nbsp;'],
  ['star rule', '***'],
  ['scripture reference', 'See John 3:16 and Rom 8:1-4.'],
  ['underscore emphasis', '__b__ and *i* and ***bi***'],
  ['several blank lines', 'x\n\n\n\ny'],
  ['trailing spaces', 'ends with spaces   '],
  ['entities', 'a &amp; b &copy;'],
  ['definition', 'Term\n: Def'],
];

const direct = (content: string) => new Editor({ extensions: richMarkdownExtensions(), content });
const read = (editor: Editor) => markdown(editor);
const plainExtensions = () => richMarkdownExtensions().filter(extension => extension.name !== 'markdownSourceKeeper');
const docOf = (editor: Editor) => JSON.stringify(editor.state.doc.toJSON());
const reload = (text: string) => { const reopened = new Editor({ extensions: plainExtensions(), content: text }); const json = docOf(reopened); reopened.destroy(); return json; };

describe.each(CONSTRUCTS)('%s', (_name, construct) => {
  const source = 'Hello\n\n' + construct + '\n\nWorld';

  it('comes back byte for byte when nobody edited it, and opening it announces no edit', () => {
    const onUpdate = jest.fn();
    const editor = new Editor({ extensions: richMarkdownExtensions(), content: source, onUpdate });
    try {
      expect(read(editor)).toBe(source);
      expect(onUpdate).not.toHaveBeenCalled();
    } finally { editor.destroy(); }
  });

  it('keeps it when a word before it is typed', () => {
    const editor = direct(source);
    try {
      editor.commands.setTextSelection(6);
      editor.commands.insertContent('x');
      expect(read(editor)).toBe('Hellox\n\n' + construct + '\n\nWorld');
    } finally { editor.destroy(); }
  });

  it('keeps it when a word after it is typed, and again after undo', () => {
    const editor = direct(source);
    try {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent('x');
      expect(read(editor)).toBe('Hello\n\n' + construct + '\n\nWorldx');
      editor.commands.undo();
      expect(read(editor)).toBe(source);
    } finally { editor.destroy(); }
  });
});

it('keeps the tail of the text through the real component after one typed letter', () => {
  const source = 'Intro\n\n* a\n* b\n\n<!-- hidden -->\n\n[ref][1]\n\n[1]: http://example.com\n\nEnd\n';
  const onChange = jest.fn();
  const view = render(<RichMarkdownEditor value={source} onChange={onChange} />);
  const editor = mountedEditor(view.container);
  expect(markdown(editor)).toBe(source);
  expect(onChange).not.toHaveBeenCalled();
  typeAtEnd(editor, 'x');
  expect(onChange).toHaveBeenCalled();
  const saved = onChange.mock.calls[onChange.mock.calls.length - 1][0] as string;
  expect(saved).toBe('Intro\n\n* a\n* b\n\n<!-- hidden -->\n\n[ref][1]\n\n[1]: http://example.com\n\nEndx');
  expect(undo(editor)).toBe(true);
  expect(markdown(editor)).toBe(source);
});

describe('blocks that are edited, added or removed', () => {
  const source = 'One\n\n* a\n* b\n\nThree\n\n***\n\nFive';

  it('rewrites only the edited block', () => {
    const editor = direct(source);
    try {
      editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize + 3);
      editor.commands.insertContent('x');
      // An edit inside the list keeps the list's own markers.
      expect(read(editor)).toBe('One\n\n* xa\n* b\n\nThree\n\n***\n\nFive');
    } finally { editor.destroy(); }
  });

  it('keeps the rest when a block is deleted', () => {
    const editor = direct(source);
    try {
      editor.commands.setNodeSelection(0);
      editor.commands.deleteSelection();
      expect(read(editor)).toBe('* a\n* b\n\nThree\n\n***\n\nFive');
    } finally { editor.destroy(); }
  });

  it('keeps the rest when a paragraph is added', () => {
    const editor = direct(source);
    try {
      editor.commands.insertContentAt(0, { type: 'paragraph', content: [{ type: 'text', text: 'New' }] });
      expect(read(editor)).toBe('New\n\n' + source);
    } finally { editor.destroy(); }
  });

  it('keeps a fragment that draws nothing when the block before it is edited', () => {
    const editor = direct('Hello\n\n<details>\n<summary>S</summary>\n\nBody\n\n</details>\n\nWorld');
    try {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1 - editor.state.doc.lastChild!.nodeSize - 1);
      editor.commands.insertContent('x');
      expect(read(editor)).toContain('</details>');
    } finally { editor.destroy(); }
  });

  it('takes a replaced text as the new source', () => {
    const editor = direct(source);
    try {
      editor.commands.setContent('* other\n* list', { emitUpdate: false });
      expect(read(editor)).toBe('* other\n* list');
    } finally { editor.destroy(); }
  });
});

// A kept block may be written by its source only where it still reads as the same block.
describe('a block kept by its source reads the same in its new place', () => {
  it.each([
    ['indented code after a paragraph that became a list', 'Para\n\n    indented code\n\nEnd', (e: Editor) => { e.commands.setTextSelection(2); e.commands.toggleBulletList(); }],
    ['a list that would merge with the list before it', 'Para\n\n- x\n\nEnd', (e: Editor) => { e.commands.setTextSelection(2); e.commands.toggleBulletList(); }],
    ['an ordered list after a paragraph that became an ordered list', 'Para\n\n1. x\n\nEnd', (e: Editor) => { e.commands.setTextSelection(2); e.commands.toggleOrderedList(); }],
  ])('%s', (_name, source, edit) => {
    const editor = direct(source);
    try {
      edit(editor);
      expect(reload(read(editor))).toBe(docOf(editor));
    } finally { editor.destroy(); }
  });

  it('keeps a reference definition shared by two blocks, or used before it is defined', () => {
    for (const source of [
      'A &amp; b\n\n[r][1]\n\nUses [r][1]\n\n[1]: http://a\n\nEnd &amp;',
      'A &amp; b\n\nUses [r][1]\n\n[r][1]\n\n[1]: http://a\n\nEnd &amp;',
      'A &amp; b\n\n[r][1] and [s][2]\n\n[1]: http://a\n[2]: http://b\n\nUses [r][1]\n\nEnd &amp;',
    ]) {
      const editor = direct(source);
      try {
        editor.commands.setTextSelection(editor.state.doc.content.size - 1);
        editor.commands.insertContent('Q');
        expect(read(editor)).toContain('A &amp; b');
        expect(read(editor)).toContain('[1]: http://a');
        expect(read(editor)).not.toContain('](http://a)');
      } finally { editor.destroy(); }
    }
  });

  it('lets one block that cannot be placed cost only itself', () => {
    // The paragraph after the table is read differently on its own; the blocks around it keep their source.
    const source = '* a\n\nOne &amp;\n\n[x][9]\n\nTwo &amp;\n\n[9]: http://nine\n\nThree &amp;';
    const editor = direct(source);
    try {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent('Q');
      const saved = read(editor);
      for (const kept of ['* a', 'One &amp;', 'Two &amp;', '[9]: http://nine']) expect(saved).toContain(kept);
    } finally { editor.destroy(); }
  });

  it('writes Windows line ends throughout, without an extra empty line at a border', () => {
    const editor = direct('a &amp; b\r\n\r\nc\r\n\r\n* d\r\n* e\r\n');
    try {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent('Q');
      const saved = read(editor);
      expect(saved).toBe('a &amp; b\r\n\r\nc\r\n\r\n* d\r\n* eQ');
      expect(saved.replace(/\r\n/g, '')).not.toContain('\n');
    } finally { editor.destroy(); }
  });

  it('opens without parsing the blocks one by one', () => {
    const source = Array.from({ length: 200 }, (_, index) => `Paragraph ${index} &amp; text.`).join('\n\n');
    const editor = new Editor({ extensions: richMarkdownExtensions(), content: source });
    try {
      const parser = (editor.storage as unknown as { markdown: { parser: { parse: (text: string) => string } } }).markdown.parser;
      const original = parser.parse;
      let calls = 0;
      parser.parse = function (this: unknown, text: string) { calls++; return original.call(this, text); };
      expect(read(editor)).toBe(source);
      expect(calls).toBe(0);
      editor.view.dispatch(editor.state.tr.insertText('Q', 3));
      expect(read(editor).startsWith('PaQragraph 0 &')).toBe(true);
      expect(read(editor).split('\n\n').slice(1).join('\n\n')).toBe(source.split('\n\n').slice(1).join('\n\n'));
      expect(calls).toBeLessThan(10);
    } finally { editor.destroy(); }
  });
});

describe('randomised: edits never rewrite another block, the saved text always reads as the shown one', () => {
  const PARTS = [
    'Plain paragraph here.', 'Second *emph* and **strong** &amp; more.', '# Heading one', 'Title\n=====', '![alt](http://x/y.png "t")', '<!-- note -->',
    'a <span style="color:red">b</span> c', '| a | b |\n| - | - |\n| 1 | 2 |', '[ref][1]\n\n[1]: http://example.com', 'Uses [ref][1] again', '- [ ] one\n- [x] two', '* a\n* b',
    '1) a\n2) b', '~~~js\ncode\n~~~', '    indented code', 'line one  \nline two', 'a \\* b \\_ c', '> quote\n> more', '***', 'Привет, мир', 'Identical block', 'Identical block',
    '<details>\n<summary>S</summary>\n\nBody\n\n</details>',
  ];
  const makeRandom = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const textSpots = (editor: Editor) => { const found: number[] = []; editor.state.doc.descendants((node, pos) => { if (node.isText) for (let i = 0; i <= node.nodeSize; i++) found.push(pos + i); }); return found; };
  const EDITS: Array<(editor: Editor, pick: <T>(items: readonly T[]) => T) => void> = [
    (e, pick) => { const spots = textSpots(e); if (spots.length) { e.commands.setTextSelection(pick(spots)); e.commands.insertContent('Q'); } },
    (e, pick) => { const spots = textSpots(e); if (spots.length) { e.commands.setTextSelection(pick(spots)); e.commands.splitBlock(); } },
    e => { if (e.state.doc.childCount > 1) { e.commands.setNodeSelection(0); e.commands.deleteSelection(); } },
    e => { const doc = e.state.doc; if (doc.childCount > 2) { const first = doc.child(0); const tr = e.state.tr.delete(0, first.nodeSize); tr.insert(tr.doc.content.size, first); e.view.dispatch(tr); } },
    (e, pick) => { const spots = textSpots(e); if (spots.length) { e.commands.setTextSelection(pick(spots)); e.commands.toggleBulletList(); } },
    (e, pick) => { const spots = textSpots(e); if (spots.length) { e.commands.setTextSelection(pick(spots)); e.commands.toggleOrderedList(); } },
  ];
  it.each([101, 202, 303])('seed %i: 120 random documents with one random edit each', seed => {
    const random = makeRandom(seed);
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
    const failures: string[] = [];
    for (let count = 0; count < 120; count++) {
      const blocks = Array.from({ length: 2 + Math.floor(random() * 6) }, () => pick(PARTS));
      const source = blocks.map((block, index) => block + (index < blocks.length - 1 ? pick(['\n\n', '\n\n', '\n\n\n']) : '')).join('') + pick(['', '\n']);
      const edit = pick(EDITS);
      const editor = direct(source);
      try {
        if (read(editor) !== source) failures.push('open ' + JSON.stringify(source));
        edit(editor, pick); const live = docOf(editor);
        const saved = read(editor);
        if (read(editor) !== saved) failures.push('unstable ' + JSON.stringify(source));
        // The saved text must read as the shown document wherever the plain serializer's text would.
        const plainSaved = (editor.storage as unknown as { markdown: { serializer: { serializeNormalized(doc: unknown): string } } }).markdown.serializer.serializeNormalized(editor.state.doc);
        if (reload(saved) !== live && reload(plainSaved) === live) failures.push('reads differently ' + JSON.stringify([source, saved]));
        const again = direct(saved);
        try { if (read(again) !== saved) failures.push('reopen ' + JSON.stringify(saved)); } finally { again.destroy(); }
      } finally { editor.destroy(); }
    }
    expect(failures).toEqual([]);
  }, 120000);
});

// The source belongs to the text the editor was last given, never to what is visible.
describe('the source follows the text the editor was given', () => {
  const insertAt = (editor: Editor, at: number, text: string) => editor.view.dispatch(editor.state.tr.insertText(text, at));
  const given = (first: string, next: string) => { const editor = direct(first); editor.commands.setContent(next, { emitUpdate: false }); return editor; };

  it('does not bring hidden markup of an older text back when the person types until the words equal it', () => {
    const editor = given('<span title="old">First</span>\n\nAfter', 'Firs\n\nAfter');
    try {
      insertAt(editor, 5, 't');
      expect(read(editor)).toBe('First\n\nAfter');
    } finally { editor.destroy(); }
  });

  it('takes the text given last when an earlier one is given again (A, B, A)', () => {
    const first = '<span title="one">First</span>\n\nAfter', next = '<span title="two">First</span>\n\nAfter';
    const editor = given(first, next);
    try {
      expect(read(editor)).toBe(next);
      editor.commands.setContent(first, { emitUpdate: false });
      expect(read(editor)).toBe(first);
      insertAt(editor, editor.state.doc.content.size - 1, '!');
      expect(read(editor)).toBe(first + '!');
    } finally { editor.destroy(); }
  });

  it.each([['bullet marker', '* a', '- a'], ['emphasis marker', '**a**', '__a__'], ['setext to atx', 'a\n===', '# a'], ['reference to inline', '[a][1]\n\n[1]: http://x', '[a](http://x)']])(
    'a new text with the same visible words and other markup (%s) replaces the old one completely, through the component too', (_name, before, after) => {
      const onChange = jest.fn();
      const view = render(<RichMarkdownEditor value={before + '\n\nZ'} onChange={onChange} />);
      const editor = mountedEditor(view.container);
      view.rerender(<RichMarkdownEditor value={after + '\n\nZ'} onChange={onChange} />);
      typeAtEnd(editor, 'x');
      expect(markdown(editor)).toBe(after + '\n\nZx');
    });

  it('keeps the text an editor created empty was given later', () => {
    const editor = given('', '* a\n\nZ');
    try {
      insertAt(editor, editor.state.doc.content.size - 1, 'x');
      expect(read(editor)).toBe('* a\n\nZx');
    } finally { editor.destroy(); }
  });

  it('keeps the two editors of one text apart', () => {
    const one = given('* a\n\nZ', '- a\n\nZ'), two = direct('* a\n\nZ');
    try {
      insertAt(one, one.state.doc.content.size - 1, 'x');
      insertAt(two, two.state.doc.content.size - 1, 'y');
      expect([read(one), read(two)]).toEqual(['- a\n\nZx', '* a\n\nZy']);
    } finally { one.destroy(); two.destroy(); }
  });

  it('lets Undo return to the state of the same text, also across the change of the document', () => {
    const editor = direct('* a\n\nZ');
    try {
      editor.view.dispatch(editor.state.tr.insertText('x', editor.state.doc.content.size - 1));
      expect(read(editor)).toBe('* a\n\nZx');
      editor.commands.undo();
      expect(read(editor)).toBe('* a\n\nZ');
      editor.commands.setContent('- a\n\nZ', { emitUpdate: false });
      expect(read(editor)).toBe('- a\n\nZ');
      editor.commands.undo();
      expect(read(editor)).toBe('* a\n\nZ');
    } finally { editor.destroy(); }
  });

  it('ties a source to its block: two blocks that read the same keep their own markup when one is moved', () => {
    const editor = direct('X\n\n* a\n\nmid\n\n+ a');
    try {
      const doc = editor.state.doc, last = doc.child(doc.childCount - 1);
      const tr = editor.state.tr.delete(doc.content.size - last.nodeSize, doc.content.size);
      tr.insert(doc.child(0).nodeSize, last);
      editor.view.dispatch(tr);
      expect(read(editor)).toBe('X\n\n+ a\n\n* a\n\nmid');
    } finally { editor.destroy(); }
  });

  it('writes an older state of the document from the source of that state (the opening of an edit)', () => {
    const editor = direct('* a\n\nZ');
    try {
      const opening = editor.state.doc;
      editor.view.dispatch(editor.state.tr.insertText('x', editor.state.doc.content.size - 1));
      const serializer = (editor.storage as unknown as { markdown: { serializer: { serialize(doc: unknown): string } } }).markdown.serializer;
      expect(serializer.serialize(opening)).toBe('* a\n\nZ');
      expect(serializer.serialize(editor.state.doc)).toBe('* a\n\nZx');
    } finally { editor.destroy(); }
  });

  it('does not take a pasted block for a block of the source', () => {
    const editor = direct('* a\n\nZ');
    try {
      editor.commands.insertContentAt(editor.state.doc.content.size, '- a');
      const saved = read(editor);
      expect(saved.startsWith('* a\n\nZ')).toBe(true);
    } finally { editor.destroy(); }
  });
});
