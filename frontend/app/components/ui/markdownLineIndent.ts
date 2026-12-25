import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

import { hangingIndentStyle, lineIndentOf } from '@/utils/lineIndent';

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
      if (token.type !== 'paragraph_open' || token.level !== 0 || !token.map) return;
      if (at === 0 && pasting.has(md)) return;
      const line = lines[token.map[0]].replace(/^ {1,3}/, '');
      const inline = state.tokens[at + 1];
      if (!lineIndentOf(inline.content)) inline.content = line.slice(0, lineIndentOf(line)) + inline.content;
    });
  });
}

function hangingLines(doc: ProseNode): DecorationSet {
  const found: Decoration[] = [];
  doc.forEach((node, offset) => {
    if (node.type.name !== 'paragraph') return;
    const width = lineIndentOf(node.firstChild?.text ?? '');
    let broken = false;
    node.forEach(child => { broken ||= child.type.name === 'hardBreak'; });
    if (width && !broken) found.push(Decoration.node(offset, offset + node.nodeSize, { style: hangingIndentStyle(width) }));
  });
  return DecorationSet.create(doc, found);
}

/** Plain lines moved right (`lineIndent.ts`) read back into the editor and drawn as they are read. */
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
