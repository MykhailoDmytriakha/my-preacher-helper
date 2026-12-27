import type { Element, ElementContent, Root, RootContent } from 'hast';

/*
 * A LINE MOVED RIGHT (owner, 2026-12-25: the indent buttons did nothing on plain lines; 2026-12-27: list items, headings
 * and quotes too, for any structure with two buttons). Markdown has no indent for a plain line, and none for a list item
 * without an item above it, so it is stored as em spaces before the line's first word: Markdown keeps them, HTML does not collapse them, and every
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
export const hangingIndentStyle = (width: number, shown = width): string => `padding-inline-start:${shown}em;text-indent:-${width}em`;

/** A whole block — a list item with its mark, a quote with its rule — moved right. */
export const blockIndentStyle = (width: number): string => `margin-inline-start:${width}em`;

/** A heading has letters of its own size: `--line-indent-em` (globals.css) is one em of the text around it. */
const headingPadding = (width: number): string => `padding-inline-start:calc(var(--line-indent-em, 1em) * ${width})`;
export const headingIndentStyle = (width: number): string => `${headingPadding(width)};text-indent:-${width}em`;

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
const without = (line: readonly ElementContent[], width: number): ElementContent[] => {
  const [first, ...rest] = line;
  return width && first?.type === 'text' ? [{ ...first, value: first.value.slice(width) }, ...rest] : [...line];
};

const HEADING = /^h[1-6]$/;
const LIST = /^[uo]l$/;
const isGap = (node: ElementContent): boolean => node.type === 'text' && !node.value.trim() && !lineIndentOf(node.value);

/** The element a list item's own line is in: the item itself, or its first paragraph when its lines stand apart. */
const lineHolder = (item: Element): Element => {
  const first = item.children.find(child => !isGap(child));
  return first?.type === 'element' && first.tagName === 'p' ? first : item;
};

const ownLine = (item: Element): ElementContent[] => {
  const { children } = lineHolder(item), at = children.findIndex(child => !isGap(child));
  return at < 0 ? [] : children.slice(at);
};

/** The indents of the lines that carry a quote's place — the same lines the editor's buttons move (`carryingLines`). */
function quoteWidths(quote: Element): number[] {
  return quote.children.flatMap(child => {
    if (child.type !== 'element') return [];
    if (child.tagName === 'p') return linesOf(child.children).map(widthOf);
    if (HEADING.test(child.tagName)) return [widthOf(child.children)];
    if (LIST.test(child.tagName)) return child.children.flatMap(item => (item.type === 'element' && item.tagName === 'li' ? [widthOf(ownLine(item))] : []));
    return child.tagName === 'blockquote' ? quoteWidths(child) : [];
  });
}

const addStyle = (node: Element, style: string): void => { node.properties.style = [node.properties.style, style].filter(Boolean).join(';'); };

function placeParagraph(node: Element, taken: number): void {
  const lines = linesOf(node.children);
  const widths = lines.map(line => widthOf(line) - taken);
  if (!lines.some(line => widthOf(line))) return;
  const shown = lines.map(line => without(line, taken));
  if (lines.length === 1) {
    node.children = shown[0];
    if (widths[0]) node.properties.style = hangingIndentStyle(widths[0]);
    return;
  }
  node.children = shown.map((line, at): Element => ({
    type: 'element', tagName: 'span',
    properties: { style: `display:block;${widths[at] ? hangingIndentStyle(widths[at]) : ''}` },
    // An empty line keeps its height.
    children: line.length ? line : [{ type: 'element', tagName: 'br', properties: {}, children: [] }],
  }));
}

/**
 * A line moved right wraps under its own start: a paragraph as it is, a line among line breaks in a block of its own. A
 * list item goes right with its mark and all it holds, a quote with its rule, by the leftmost of its lines.
 */
export function rehypeLineIndent() {
  return (tree: Root): void => {
    const visit = (node: Root | RootContent, taken = 0): void => {
      if (!('children' in node)) return;
      const name = node.type === 'element' ? node.tagName : '';
      // Only the lists of a quote stand on the place the quote took.
      let inner = LIST.test(name) ? taken : 0;
      if (node.type === 'element') {
        if (name === 'p') { placeParagraph(node, taken); return; }
        if (HEADING.test(name)) {
          const width = widthOf(node.children);
          node.children = without(node.children, width);
          if (width > taken) addStyle(node, headingPadding(width - taken));
          return;
        }
        if (name === 'li') {
          const line = ownLine(node), width = widthOf(line), holder = lineHolder(node);
          if (width) holder.children = without(line, width);
          if (width > taken) addStyle(node, blockIndentStyle(width - taken));
        } else if (name === 'blockquote') {
          const widths = quoteWidths(node);
          inner = widths.length ? Math.min(...widths) : 0;
          if (inner > taken) addStyle(node, blockIndentStyle(inner - taken));
        }
      }
      node.children.forEach(child => visit(child, inner));
    };
    visit(tree);
  };
}
