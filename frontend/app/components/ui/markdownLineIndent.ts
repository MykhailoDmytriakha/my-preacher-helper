import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

import { blockIndentStyle, hangingIndentStyle, headingIndentStyle, lineIndentOf } from '@/utils/lineIndent';

import { linesOf, quoteIndent } from './blockIndent';

import type { Editor } from '@tiptap/core';
import type { Node as ProseNode } from '@tiptap/pm/model';

interface MarkdownToken { type: string; level: number; map: [number, number] | null; content: string }
interface MarkdownState { src: string; tokens: MarkdownToken[] }
interface MarkdownIt { core: { ruler: { after(place: string, name: string, rule: (state: MarkdownState) => void): void } } }

interface Parser { md: MarkdownIt; parse(content: string, options?: { inline?: boolean }): string }

// `setup` runs before every parse, on the same parser.
const taught = new WeakSet<MarkdownIt>();
// A paste is parsed "inline": tiptap-markdown gives its first line's spaces back itself.
const pasting = new WeakSet<MarkdownIt>();

/** markdown-it trims every kind of space off a paragraph; the reading side keeps em spaces. Give them back to the editor. */
function keepLineIndent(md: MarkdownIt): void {
  if (taught.has(md)) return;
  taught.add(md);
  md.core.ruler.after('block', 'line_indent', state => {
    if (!state.src.includes('\u2003')) return;
    const lines = state.src.split('\n');
    state.tokens.forEach((token, at) => {
      if ((token.type !== 'paragraph_open' && token.type !== 'heading_open') || !token.map) return;
      if (at === 0 && token.type === 'paragraph_open' && pasting.has(md)) return;
      const inline = state.tokens[at + 1], line = lines[token.map[0]];
      // A line just begun after a break, with nothing but its place yet: trimmed, it would leave the break as a backslash.
      const last = lines[token.map[1] - 1], begun = token.map[1] - token.map[0] > 1 && /^[ \t>]*(\u2003+)$/.exec(last);
      if (begun) inline.content += `\n${begun[1]}`;
      if (lineIndentOf(inline.content)) return;
      // Between the marks of its lists, quotes or heading and its first word.
      const [first] = inline.content.split('\n');
      const head = first ? line.slice(0, line.lastIndexOf(first)) : line;
      inline.content = /\u2003*$/.exec(head)![0] + inline.content;
    });
  });
}

const LIST_NAMES = new Set(['bulletList', 'orderedList']);

/** The spaces of the lines are drawn as the readers draw them (`rehypeLineIndent`): a list item goes with its mark, a quote with its rule. */
function hangingLines(doc: ProseNode): DecorationSet {
  const found: Decoration[] = [];
  const mark = (node: ProseNode, pos: number, style: string) => { found.push(Decoration.node(pos, pos + node.nodeSize, { style })); };
  const visit = (parent: ProseNode, start: number, taken: number, ownLine: boolean): void => parent.forEach((node, offset, index) => {
    const pos = start + offset;
    if (node.type.name === 'paragraph' || node.type.name === 'heading') {
      const lines = linesOf(node, pos), width = lines[0].indent;
      // The spaces a quote has already taken for its own place.
      if (taken) for (const { at } of lines.slice(1)) found.push(Decoration.inline(at, at + taken, { style: 'font-size:0' }));
      if (!width) return;
      if (ownLine && index === 0) mark(node, pos, hangingIndentStyle(width, 0));
      else if (node.type.name === 'heading') mark(node, pos, headingIndentStyle(width));
      else if (lines.length === 1 || taken) mark(node, pos, hangingIndentStyle(width, width - taken));
    } else if (LIST_NAMES.has(node.type.name)) {
      node.forEach((item, itemOffset) => {
        const at = pos + 1 + itemOffset, [{ indent }] = linesOf(item.child(0), at + 1);
        if (indent > taken) mark(item, at, blockIndentStyle(indent - taken));
        visit(item, at + 1, 0, true);
      });
    } else if (node.type.name === 'blockquote') {
      const width = quoteIndent(node, pos + 1);
      if (width > taken) mark(node, pos, blockIndentStyle(width - taken));
      visit(node, pos + 1, width, false);
    }
  });
  visit(doc, 0, 0, false);
  return DecorationSet.create(doc, found);
}

/** Lines moved right (`lineIndent.ts`) read back into the editor and drawn as they are read. */
export const MarkdownLineIndent = Extension.create({
  name: 'markdownLineIndent',
  // After `Markdown` (priority 50), whose parser it tells a paste from a text opened; before the source keeper (40).
  priority: 45,
  addStorage() {
    return { markdown: { parse: { setup: keepLineIndent } } };
  },
  onBeforeCreate() {
    const { parser } = (this.editor as Editor & { storage: { markdown: { parser: Parser } } }).storage.markdown;
    const parse = parser.parse;
    parser.parse = function (this: Parser, content, options) {
      if (options?.inline) pasting.add(this.md);
      try { return parse.call(this, content, options); } finally { pasting.delete(this.md); }
    };
  },
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      state: {
        init: (_config, state) => hangingLines(state.doc),
        apply: (tr, shown) => (tr.docChanged ? hangingLines(tr.doc) : shown),
      },
      props: { decorations(state) { return this.getState(state); } },
    })];
  },
});
