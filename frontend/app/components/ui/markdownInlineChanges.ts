import { alignSequences } from '@/utils/alignSequences';
import { lineIndentOf } from '@/utils/lineIndent';

import { openAfter, TAKEN, withoutEmptied } from './markdownOpenMarkup';

import type { Node as DocumentNode } from '@tiptap/pm/model';

/** What a node shows, in order: its text, with a line break where it has one. */
export function visibleOfJson(node: { type?: string; text?: string; content?: unknown[] }): string {
    if (node.type === 'text') return node.text ?? '';
    if (node.type === 'hardBreak') return '\n';
    return (node.content ?? []).map(child => visibleOfJson(child as { type?: string; text?: string; content?: unknown[] })).join('');
}
export function visibleOfNode(node: DocumentNode): string {
    let text = '';
    node.descendants(child => { if (child.isText) text += child.text; else if (child.type.name === 'hardBreak') text += '\n'; });
    return text;
}

const ENTITY = /^&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/i;
const TAG = /^(?:<!--[\s\S]*?-->|<\/?[a-z][^>]*>)/i;
const LINK_TAIL = /^\](?:\((?:[^()\\]|\\.)*\)|\[[^\]]*\])/;
const MARKUP_CHARACTERS = '*_~`[]()!#>-+|:=';

/**
 * Where each visible character stands in the source: its first and last-plus-one index. Markup between characters (tags,
 * comments, entities that stand for one character, escapes, link and emphasis marks) is walked over, never guessed at as
 * words. This is a map for choosing places to try, nothing relies on it: the result is always proved by reading.
 */
export function locate(source: string, visible: string): Array<[number, number]> | null {
    const places: Array<[number, number]> = [];
    let at = 0;
    // ProseMirror, String.slice and the source offsets all count UTF-16 units.
    for (let index = 0; index < visible.length; index++) {
        const want = visible[index];
        for (;;) {
            if (at >= source.length) return null;
            const ch = source[at];
            const rest = source.slice(at, at + 400);
            if (ch === '\\' && rest[1] === want) { places.push([at, at + 2]); at += 2; break; }
            if (ch === '\r' && rest[1] === '\n' && want === '\n') { places.push([at, at + 2]); at += 2; break; }
            if (ch === '<' && want !== '<') { const tag = TAG.exec(rest); if (tag) { at += tag[0].length; continue; } }
            if (ch === '&') {
                const entity = ENTITY.exec(rest);
                if (entity && (want !== '&' || entity[0] === '&amp;')) { places.push([at, at + entity[0].length]); at += entity[0].length; break; }
            }
            if (ch === ']' && want !== ']') { const tail = LINK_TAIL.exec(rest); if (tail) { at += tail[0].length; continue; } }
            // A line of the source that goes on in the next one reads as a space.
            if (ch === want || (ch === '\n' && want === ' ')) { places.push([at, at + 1]); at += 1; break; }
            if (MARKUP_CHARACTERS.includes(ch) || /\s/.test(ch) || ch === '\\') { at += 1; continue; }
            return null;
        }
    }
    return places;
}

/** What stays in the source of these visible characters when they are taken out: the markup between them, with a mark where each of them stood. */
function markupLeft(source: string, places: Array<[number, number]>, first: number, last: number): string {
    let left = TAKEN;
    for (let index = first; index < last; index++) left += source.slice(places[index][1], places[index + 1][0]) + TAKEN;
    return left;
}

/** Compare the serializer's own output on either side of an edit. A run may only
 * replace visible, contiguous text. Never interpret a gap in the source as text
 * to be overwritten: it may contain an attribute, a link target or a comment. */
function scatteredChanges(source: string, visible: string, places: Array<[number, number]>, old: string, next: string) {
    if (old === source || old === next || source.includes(TAKEN)) return null;
    const canonical = locate(old, visible);
    if (!canonical || canonical.length !== places.length) return null;
    const edits = alignSequences(old.split(''), next.split(''), (a, b) => a === b);
    if (!edits.length || edits.length > 16) return null;
    const starts = new Map(canonical.map(([start], i) => [start, i]));
    const ends = new Map(canonical.map(([, end], i) => [end, i]));
    const parts: string[] = [];
    let cursor = 0;
    for (const { oldFrom, oldTo, newFrom, newTo } of edits) {
        const first = starts.get(oldFrom), previous = ends.get(oldFrom);
        let start: number, end: number, left = '';
        if (oldFrom === oldTo) {
            if (previous !== undefined) start = places[previous][1];
            else if (first !== undefined) start = places[first][0];
            else return null;
            end = start;
        } else {
            const last = ends.get(oldTo);
            if (first === undefined || last === undefined || first > last) return null;
            start = places[first][0];
            end = places[last][1];
            // Markup the serializer writes itself belongs to the normal block writer.
            if (old.slice(oldFrom, oldTo) !== visible.slice(first, last + 1)) return null;
            // Markup it cannot write stays when words on both sides of it are taken out.
            if (source.slice(start, end) !== visible.slice(first, last + 1)) left = markupLeft(source, places, first, last);
        }
        if (start < cursor) return null;
        parts.push(source.slice(cursor, start), next.slice(newFrom, newTo), left);
        cursor = end;
    }
    return withoutEmptied(parts.join('') + source.slice(cursor));
}

type Shown = { type?: string; text?: string; content?: Shown[] };

/** The lines a block shows: each with the place of its first character among the visible ones, and whether it opens a paragraph. */
function linesOfJson(block: Shown): Array<{ start: number; text: string; opens: boolean }> {
    const lines: Array<{ start: number; text: string; opens: boolean }> = [];
    let at = 0;
    const visit = (node: Shown): void => {
        if (!node.content?.some(child => child.type === 'text' || child.type === 'hardBreak')) { node.content?.forEach(visit); return; }
        visibleOfJson(node).split('\n').forEach((text, index) => {
            if (index) at += 1;
            lines.push({ start: at, text, opens: index === 0 });
            at += text.length;
        });
    };
    visit(block);
    return lines;
}

/** What may stand on a source line before the words of an item, a quote or a heading. */
const LINE_MARKS = /^(?:[ \t>]|[-*+](?=[ \t])|\d+[.)](?=[ \t])|#{1,6}(?=[ \t]))*/;

/** The source with only its lines' indents changed (`lineIndent.ts`), however many lines moved; null when more than that did. */
function movedLines(source: string, places: Array<[number, number]>, before: Shown, after: Shown): string | null {
    const old = linesOfJson(before), next = linesOfJson(after);
    if (old.length !== next.length) return null;
    let result = '', cursor = 0;
    for (let line = 0; line < old.length; line++) {
        const { start, text, opens } = old[line];
        const was = lineIndentOf(text), now = lineIndentOf(next[line].text);
        if (text.slice(was) !== next[line].text.slice(now) || opens !== next[line].opens) return null;
        if (was === now) continue;
        // Ahead of the line's own marks: right after the break before it, or after the marks of its item, quote or heading.
        let from = 0;
        if (!opens) from = places[start - 1][1];
        else if (before.type !== 'paragraph') {
            if (!places[start]) return null;
            const lineStart = source.lastIndexOf('\n', places[start][0] - 1) + 1;
            from = lineStart + LINE_MARKS.exec(source.slice(lineStart, places[start][0]))![0].length;
        }
        const to = was ? places[start + was - 1][1] : from;
        // Only the bare spaces are taken: a tag or an entity among them is left to the general way.
        if (from < cursor || source.slice(from, to) !== text.slice(0, was)) return null;
        result += source.slice(cursor, from) + next[line].text.slice(0, now);
        cursor = to;
    }
    return result + source.slice(cursor);
}

const PARSES_PER_BLOCK = 8;

/**
 * Put the one range a person changed inside a block into that block's own source. The old and the new visible text are
 * cut at their common beginning and end; the old range is found in the source; the new words go there, as written and
 * as the serializer would escape them. The first result that READS exactly as the node now in the document is the
 * answer; none proves itself, then null, and the serializer writes the block as it always did.
 */
export function spliceBlock(piece: { head: string }, oldKey: string, node: DocumentNode, expected: string, readHead: (text: string) => string[],
    escape: (text: string) => string, serialize: (old?: string) => string): string | null {
    const before = visibleOfJson(JSON.parse(oldKey)), after = visibleOfNode(node);
    let prefix = 0;
    while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
    let suffix = 0;
    while (suffix < before.length - prefix && suffix < after.length - prefix
        && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    const removed = before.length - prefix - suffix, added = after.slice(prefix, after.length - suffix);
    const places = locate(piece.head, before);
    if (!places) return null;
    const moved = movedLines(piece.head, places, JSON.parse(oldKey) as Shown, node.toJSON() as Shown);
    if (moved !== null && moved !== piece.head) {
        const read = readHead(moved);
        if (read.length === 1 && read[0] === expected) return moved;
    }
    const startOf = (index: number) => places[index]?.[0], endOf = (index: number) => places[index]?.[1];
    // Tight to the changed characters first, then widened over the markup around them.
    // A style-only edit, or a range reaching across hidden source, can be several
    // separate changes. Accept a projection only after reopening it as the requested node.
    const changedSpan = removed && places[prefix + removed - 1][1] - places[prefix][0] > removed;
    if ((!removed && !added) || changedSpan) {
        const projected = scatteredChanges(piece.head, before, places, serialize(oldKey), serialize());
        if (projected !== null) {
            const read = readHead(projected);
            if (read.length === 1 && read[0] === expected) return projected;
        }
        if (!removed && !added) return null;
    }
    const starts = removed
        ? [startOf(prefix), prefix > 0 ? endOf(prefix - 1) : undefined]
        : [prefix > 0 ? endOf(prefix - 1) : undefined, prefix < before.length ? startOf(prefix) : undefined];
    const ends = removed
        ? [endOf(prefix + removed - 1), prefix + removed < before.length ? startOf(prefix + removed) : undefined]
        : starts;
    const escaped = added ? escape(added) : added;
    const variants = [added, ...(escaped !== added ? [escaped] : [])];
    const tried = new Set<string>();
    let parses = 0;
    const unclosed = openAfter(piece.head).length;
    const reads = (head: string) => { const read = readHead(head); return read.length === 1 && read[0] === expected; };
    if (changedSpan && !piece.head.includes(TAKEN)) {
        const left = markupLeft(piece.head, places, prefix, prefix + removed - 1);
        for (const text of variants) {
            const head = withoutEmptied(piece.head.slice(0, places[prefix][0]) + text + left + piece.head.slice(places[prefix + removed - 1][1]));
            tried.add(head);
            if (parses++ < PARSES_PER_BLOCK && openAfter(head).length === unclosed && reads(head)) return head;
        }
    }
    for (const [from, to] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const start = starts[from], end = removed ? ends[to] : start;
        if (start === undefined || end === undefined || end < start) continue;
        for (const text of variants) {
            const head = piece.head.slice(0, start) + text + piece.head.slice(end);
            if (tried.has(head)) continue;
            tried.add(head);
            // A tag left open reads the same, yet it is broken source.
            if (openAfter(head).length !== unclosed) continue;
            if (parses++ >= PARSES_PER_BLOCK) return null;
            if (reads(head)) return head;
        }
    }
    return null;
}
