const VOID = /^<(?:area|br|col|embed|hr|img|input|link|meta|source|track|wbr)\b/i;
/** The markup of a line of Markdown: escapes, comments, tags, code and emphasis marks. */
export const MARKUP = /\\[\s\S]|<!--[\s\S]*?-->|<\/?[a-z][^>]*>|`+[^`]*`+|\*\*|__|~~|\*|_/gi;

/** What is still open after this much of a block: tags and emphasis, the outermost first. */
export function openAfter(source: string): string[] {
    const open: string[] = [];
    for (const [token] of source.matchAll(MARKUP)) {
        if (token.startsWith('\\') || token.startsWith('`') || token.startsWith('<!--') || VOID.test(token) || token.endsWith('/>')) continue;
        if (token.startsWith('</')) {
            const name = token.slice(2, -1).trim().toLowerCase();
            const at = open.findLastIndex(item => item.startsWith('<') && /^<([a-z][\w-]*)/i.exec(item)?.[1].toLowerCase() === name);
            if (at >= 0) open.splice(at, 1);
        } else if (token.startsWith('<')) open.push(token);
        else {
            const at = open.lastIndexOf(token);
            if (at >= 0) open.splice(at, 1); else open.push(token);
        }
    }
    return open;
}
export const closing = (open: readonly string[]) => open.map(item => item.startsWith('<') ? `</${/^<([a-z][\w-]*)/i.exec(item)![1]}>` : item).reverse().join('');

/** Stands where words were taken out, until the markup left empty around them is gone. */
export const TAKEN = '\uE000';

/** Without the tags and the emphasis marks that held only the words taken out. The ones that were empty before (an anchor) stay. */
export function withoutEmptied(source: string): string {
    for (let before = source, next: string; ; before = next) {
        next = before.replace(new RegExp(`<([a-z][\\w-]*)\\b[^>]*>${TAKEN}+</\\1>`, 'gi'), TAKEN).replace(new RegExp(`(\\*\\*|__|~~|\\*|_)${TAKEN}+\\1`, 'g'), TAKEN);
        if (next === before) return next.split(TAKEN).join('');
    }
}
