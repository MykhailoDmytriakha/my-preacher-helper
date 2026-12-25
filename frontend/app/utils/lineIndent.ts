import type { Element, ElementContent, Root, RootContent } from 'hast';

/*
 * A LINE MOVED RIGHT (owner, 2026-12-25: the indent buttons did nothing on plain lines). Markdown has no indent for a plain
 * line, so it is stored as em spaces at the line's start: Markdown keeps them, HTML does not collapse them, and every
 * reader that knows nothing about indents — plain text, Word, a preview — still shows the shift or trims it as whitespace.
 */
const EM_SPACE = '\u2003';
export const LINE_INDENT_STEP = EM_SPACE.repeat(2);
export const MAX_LINE_INDENT = LINE_INDENT_STEP.length * 6;

/** How many em spaces the line starts with. */
export const lineIndentOf = (text: string): number => /^\u2003*/.exec(text)![0].length;

/** `trim()` for a text a person wrote in the editor: its first line keeps the indent it was given. */
export const trimKeepingIndent = (text: string): string => text.trimEnd().replace(/^[^\S\u2003]+/, '');

/** The spaces themselves move the first row; the padding with its negative first row brings a wrapped line's other rows under it. */
export const hangingIndentStyle = (width: number): string => `padding-inline-start:${width}em;text-indent:-${width}em`;

const isBreak = (node: ElementContent): boolean => node.type === 'element' && node.tagName === 'br';

/** The lines of a paragraph, the source's own newline after each break left out. */
function linesOf(children: readonly ElementContent[]): ElementContent[][] {
  const lines: ElementContent[][] = [[]];
  for (const child of children) {
    if (isBreak(child)) { lines.push([]); continue; }
    const line = lines[lines.length - 1];
    const opens = lines.length > 1 && !line.length && child.type === 'text' && child.value.startsWith('\n');
    if (!opens) line.push(child);
    else if (child.value.length > 1) line.push({ ...child, value: child.value.slice(1) });
  }
  return lines;
}

const widthOf = ([first]: readonly ElementContent[]): number => (first?.type === 'text' ? lineIndentOf(first.value) : 0);

/** A long indented line wraps under its own start: a paragraph as it is, a line among line breaks in a block of its own. */
export function rehypeLineIndent() {
  return (tree: Root): void => {
    const visit = (node: Root | RootContent): void => {
      if (!('children' in node)) return;
      if (node.type !== 'element' || node.tagName !== 'p') { node.children.forEach(visit); return; }
      const lines = linesOf(node.children);
      const widths = lines.map(widthOf);
      if (!widths.some(Boolean)) return;
      if (lines.length === 1) { node.properties.style = hangingIndentStyle(widths[0]); return; }
      node.children = lines.map((line, at): Element => ({
        type: 'element', tagName: 'span',
        properties: { style: `display:block;${widths[at] ? hangingIndentStyle(widths[at]) : ''}` },
        // An empty line keeps its height.
        children: line.length ? line : [{ type: 'element', tagName: 'br', properties: {}, children: [] }],
      }));
    };
    visit(tree);
  };
}
