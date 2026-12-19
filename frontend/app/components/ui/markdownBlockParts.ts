import { alignSequences } from '@/utils/alignSequences';

import { locate, spliceBlock, visibleOfJson, visibleOfNode } from './markdownInlineChanges';
import { closing, MARKUP, openAfter } from './markdownOpenMarkup';

import type { Node as DocumentNode } from '@tiptap/pm/model';

/**
 * ENTER AND BACKSPACE KEEP WHAT THE EDITOR CANNOT DRAW. Enter makes two blocks of one, Backspace at the start of a block makes one of two. The source of
 * the block is cut at the same place, or the two sources are put together, and every part is proved by reading: it is used only when it reads as the block
 * now in the document. A part that cannot be proved is null, and the serializer writes it.
 */
export interface PartTools {
    read: (head: string) => string[];
    escape: (text: string) => string;
    serialize: (block: DocumentNode | string) => string;
}

type Json = { type?: string; text?: string; content?: Json[] };

/**
 * A block as Markdown gives it back. Where a cut between two words or a deleted word leaves a space at the edge of the block or two of them in a row,
 * Markdown reads none at the edge and one between the words.
 */
export function readableKey(node: DocumentNode): string {
    const json = node.toJSON() as Json;
    if (!node.isTextblock || node.type.spec.code || !json.content) return JSON.stringify(json);
    let spaced = true;
    const content = json.content.flatMap(item => {
        if (item.type !== 'text') { spaced = false; return [item]; }
        const text = item.text!.replace(/[ \t]+/g, ' ').replace(spaced ? /^ / : /^$/, '');
        if (text) spaced = text.endsWith(' ');
        return text ? [{ ...item, text }] : [];
    });
    for (let last = content[content.length - 1]; last?.type === 'text' && last.text!.endsWith(' '); last = content[content.length - 1]) {
        last.text = last.text!.slice(0, -1);
        if (last.text) break;
        content.pop();
    }
    const { content: _content, ...block } = json;
    return JSON.stringify(content.length ? { ...block, content } : block);
}

// Spaces at the start of a line can turn it into code; the ones at its end are written as the serializer writes them.
const tidy = (head: string) => head.replace(/^[ \t]+/, '');

/** The source cut before the visible character `index`; where markup stands between the two characters, every place in it, the one with least left open first. */
function cuts(head: string, visible: string, index: number): Array<[string, string]> {
    if (index <= 0) return [['', head]];
    if (index >= visible.length) return [[head, '']];
    const places = locate(head, visible);
    if (!places) return [];
    const from = places[index - 1][1], to = places[index][0], between = head.slice(from, to), at = [from];
    for (const match of between.matchAll(MARKUP)) at.push(from + match.index, from + match.index + match[0].length);
    at.push(to);
    return [...new Set(at)].map(place => ({ place, open: openAfter(head.slice(0, place)) })).sort((first, second) => first.open.length - second.open.length)
        .map(({ place, open }) => [head.slice(0, place) + closing(open), open.join('') + tidy(head.slice(place))]);
}

function fit(head: string, node: DocumentNode, tools: PartTools): string | null {
    if (!head) return null;
    const expected = readableKey(node), [key, ...others] = tools.read(head);
    if (key === undefined || others.length) return null;
    const found = key === expected ? head : spliceBlock({ head }, key, node, expected, tools.read, tools.escape, old => tools.serialize(old ?? node));
    return found && (node.type.spec.code ? found : tidy(found));
}

/** Where in the words of the source the first of these parts ends: exactly when only one side was edited since, else by aligning the words. */
function endsOfFirst(visible: string, first: string, rest: string): number[] {
    if (visible.endsWith(rest)) return [visible.length - rest.length];
    if (visible.startsWith(first)) return [first.length];
    let shift = 0;
    for (const { oldFrom, oldTo, newFrom, newTo } of alignSequences(visible.split(''), (first + rest).split(''), (one, other) => one === other)) {
        if (first.length < newFrom) break;
        if (first.length <= newTo) return [...new Set([oldFrom, oldTo])];
        shift = oldTo - newTo;
    }
    return [first.length + shift];
}

/** The source of each of these blocks, all made of the one block this source was read as. */
export function partsOfBlock(head: string, nodes: readonly DocumentNode[], tools: PartTools): Array<string | null> {
    if (nodes.length === 1) return [fit(head, nodes[0], tools)];
    const nothing = nodes.map(() => null), [key, ...others] = tools.read(head);
    if (key === undefined || others.length) return nothing;
    const visible = visibleOfJson(JSON.parse(key)), first = visibleOfNode(nodes[0]), rest = nodes.slice(1).map(visibleOfNode).join('');
    let best = nothing as Array<string | null>;
    for (const [before, after] of endsOfFirst(visible, first, rest).flatMap(index => cuts(head, visible, index))) {
        const found = [fit(before, nodes[0], tools), ...after ? partsOfBlock(after, nodes.slice(1), tools) : nothing.slice(1)];
        const proved = (parts: ReadonlyArray<string | null>) => parts.filter((part, at) => part !== null || !nodes[at].content.size).length;
        if (proved(found) > proved(best)) best = found;
        if (proved(best) === nodes.length) break;
    }
    return best;
}

/** Two sources as one, after Backspace: a heading brought into another block leaves its mark behind. */
export const joinedSource = (heads: readonly string[]): string => heads.map((head, index) => index ? head.replace(/^ {0,3}#{1,6}[ \t]+/, '') : head).join('');
