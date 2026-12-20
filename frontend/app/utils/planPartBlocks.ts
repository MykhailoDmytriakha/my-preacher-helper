import { planPartOfName, type PlanPart } from '@/utils/planLaw';

import type { Element, ElementContent, Root, RootContent } from 'hast';

/** A name stands at the beginning of its line, before a colon: «Пример: …», whoever wrote it and however bold. */
const NAME = /^\s*([^:：]{2,30})[:：]\s*/u;

const isElement = (node: RootContent | ElementContent): node is Element => node.type === 'element';
export const textOf = (node: RootContent | ElementContent): string =>
  node.type === 'text' ? node.value : node.type === 'element' ? node.children.map(textOf).join('') : '';

export type PlanBlock = {
  /** The line: a paragraph, or an item of a tight list. */
  node: Element;
  text: string;
  /** The part it names, when it begins with a part's name. */
  part: PlanPart | null;
  /** Whether anything is said under that name: after it, or in the list below it. */
  filled: boolean;
};

/** The lines of a plan with the part each of them opens, read from rendered Markdown: his own typing counts like any other. */
export function planBlocks(tree: Root | Element): PlanBlock[] {
  const blocks: PlanBlock[] = [];
  const read = (parent: Root | Element) => {
    const children = (parent.children as RootContent[]).filter(isElement);
    children.forEach((node, index) => {
      const line = node.tagName === 'p' || (node.tagName === 'li' && !node.children.some((child) => isElement(child) && child.tagName === 'p'));
      if (line) {
        const own = node.children.filter((child) => !(isElement(child) && /^[ou]l$/.test(child.tagName)));
        const text = own.map(textOf).join('');
        const name = NAME.exec(text);
        const part = name ? planPartOfName(name[1]) : null;
        const below = node.tagName === 'li' ? node.children.filter(isElement).find(({ tagName }) => /^[ou]l$/.test(tagName)) : children[index + 1];
        const filled = Boolean(name && text.slice(name[0].length).trim()) || Boolean(below && /^[ou]l$/.test(below.tagName) && textOf(below).trim());
        blocks.push({ node, text, part, filled: Boolean(part) && filled });
      }
      read(node);
    });
  };
  read(tree);
  return blocks;
}
