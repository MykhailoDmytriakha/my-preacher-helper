import { ListItem } from '@tiptap/extension-list';

import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

interface MarkdownListWriter {
  out: string;
  write(text: string): void;
  render(node: ProseMirrorNode, parent: ProseMirrorNode, index: number): void;
  renderContent(node: ProseMirrorNode): void;
  closeBlock(node: ProseMirrorNode): void;
}

const EMPTY_LINE = '<span></span>';

/** Bridge CommonMark block-first items to the editor's required leading paragraph. */
export const MarkdownListItem = ListItem.extend({
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        parse: {
          updateDOM(this: { editor: Editor }, element: HTMLElement) {
            const blockSelector = Object.values(this.editor.schema.nodes)
              .filter(node => node.isBlock && node.name !== 'paragraph')
              .flatMap(node => node.spec.parseDOM?.map(rule => rule.tag) ?? [])
              .filter(Boolean)
              .join(',');
            if (!blockSelector) return;
            for (const item of element.querySelectorAll('li')) {
              const first = Array.from(item.childNodes).find(node => node.nodeType === 1
                || (node.nodeType === 3 && node.textContent?.trim()));
              if (first?.nodeType === 1 && (first as Element).matches(blockSelector)) {
                // Supply the required paragraph before normal parsing, keeping ancestor marks
                // in the same parser context instead of rebuilding the item in isolation.
                item.prepend(item.ownerDocument.createElement('p'));
              }
            }
          },
        },
        serialize(state: MarkdownListWriter, node: ProseMirrorNode, _parent: ProseMirrorNode, index: number) {
          const spaces = /^[ \t]+/.exec(node.firstChild?.firstChild?.text ?? '')?.[0].length;
          // Spaces after the marker are read as its own width, and what the item holds would fall out of it.
          if (spaces) node = node.cut(1 + spaces);
          const first = node.firstChild;
          // An empty line of an item that Markdown would lose: «-» right under words makes a heading of them, and what
          // stands under an empty item falls out of it. An empty tag shows nothing and holds the place.
          const lost = node.childCount > 1 ? node.child(1).type.name === 'paragraph' : index === 0 && /\S[^\n]*\n[^\n]*$/.test(state.out);
          if (first?.type.name === 'paragraph' && first.content.size === 0 && lost) {
            state.write(EMPTY_LINE);
            state.closeBlock(first);
            node.forEach((child, _offset, at) => { if (at) state.render(child, node, at); });
            return;
          }
          const placeholder = node.childCount > 1 && first?.type.name === 'paragraph'
            && first.content.size === 0 && node.child(1).type.name !== 'paragraph';
          if (!placeholder) {
            state.renderContent(node);
            return;
          }
          // Put the first real block on the marker line: a bare nested '-' can otherwise
          // underline the preceding paragraph as a Setext heading.
          node.forEach((child, _offset, index) => {
            if (index === 0) return;
            if (index === 1 && child.type.name === 'horizontalRule') {
              // '- ---' is a thematic break outside a list. Underscores cannot merge with
              // any bullet marker, so the same rule remains inside its item.
              state.write('___');
              state.closeBlock(child);
            } else {
              state.render(child, node, index);
            }
          });
        },
      },
    };
  },
});
