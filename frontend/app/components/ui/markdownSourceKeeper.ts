import { commands as coreCommands, createDocument, Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

import type { Editor } from '@tiptap/core';
import type { Node as DocumentNode } from '@tiptap/pm/model';

/**
 * Markdown is the stored form, but the editor can draw only part of it: the serializer rewrites list markers,
 * escapes, entities, footnotes, reference links and unknown HTML. Writing the whole document back after one
 * keystroke would change blocks the person never touched.
 *
 * The keeper remembers the source text of every top-level block of the Markdown the editor was last GIVEN
 * (`setContent`, or the content it was created with). When the document is written back, a block that is still
 * what that source made at its place is written as that source again; only blocks the person changed go through
 * the serializer. A text nobody edited is therefore returned byte for byte.
 *
 * The source belongs to the document the editor holds now, never to what is visible: a new value replaces the
 * remembered source completely, even when it draws the same words, and typing can only keep or drop blocks of the
 * current source, never find a block of an older one. Which source block a block stands for is followed through
 * every transaction by a ProseMirror plugin: an unchanged node keeps its identity, an edited one keeps its place
 * (positions are mapped through the steps), and a node that comes back through Undo is the same object again.
 * A block is written as source only if it still reads exactly as its own source block did.
 *
 * A block may be written by its source only where it still reads as the same block. Wherever the neighbour
 * of a kept block is not its original neighbour (it was rewritten, removed, added or moved) the pair is parsed
 * again, together with the reference definitions of the text, and a block whose reading changed (an indented
 * code block after a list, a list that merges with the one before it, a lazy continuation) goes through the
 * serializer instead.
 *
 * Nothing is paid when a text is opened: only the source and the HTML the editor already made from it are
 * remembered. The work of pairing blocks with their source is done on the first write that differs from it.
 */

/** Transaction meta: the editor was given this text as its whole document. */
export const SOURCE_META = 'markdownSourceEntry';

interface MarkdownIt {
    parse(source: string, env: { references?: Record<string, { href: string; title?: string }> }): Array<{ type: string; level: number; nesting: number; map: [number, number] | null }>;
}
interface Parser { md: MarkdownIt; parse(content: string, options?: { inline?: boolean }): string }
interface Serializer { serialize(content: DocumentNode): string; serializeNormalized?: (content: DocumentNode) => string }
interface MarkdownStorage { parser: Parser; serializer: Serializer }

/** One piece of source: the block the text had at a place, with the nodes it made (`keys`, the first one is node `start`). */
interface Piece { start: number; keys: string[]; lead: string; head: string; tail: string; gap: string; index: number; last: boolean }
interface Registered { byStart: Map<number, Piece>; pieces: Piece[]; definitions: string }
/** One text the editor was given, and the HTML the editor made from it. */
interface Entry { source: string; html: string; eol: string; wholeKeys?: string[]; registered?: Registered }
/** The block at this place of the document stands for node `pos` of what `entry` made. */
interface Slot { entry: Entry; pos: number }
type Slots = ReadonlyArray<Slot | null>;

const newEntry = (source: string, html: string): Entry =>
    ({ source, html, eol: /\r\n/.test(source) && !/(?<!\r)\n/.test(source) ? '\r\n' : '\n' });

const EMPTY_PARAGRAPH = JSON.stringify({ type: 'paragraph' });
const NEWLINES = /(?:\r?\n)*$/;
// Top-level Markdown blocks that always make one node of this kind.
const FAST_NODE: Record<string, string> = {
    paragraph_open: 'paragraph', heading_open: 'heading', fence: 'codeBlock', code_block: 'codeBlock', hr: 'horizontalRule',
    bullet_list_open: 'bulletList', ordered_list_open: 'orderedList', blockquote_open: 'blockquote', table_open: 'table',
};
const nodeType = (key: string | undefined) => key === undefined ? undefined : /^\{"type":"([^"]+)"/.exec(key)?.[1];

// Nodes are immutable and shared between document versions: an unchanged block is keyed once.
const keys = new WeakMap<DocumentNode, string>();
const nodeKey = (node: DocumentNode) => {
    let key = keys.get(node);
    if (key === undefined) keys.set(node, key = JSON.stringify(node.toJSON()));
    return key;
};
const childKeys = (doc: DocumentNode) => { const found: string[] = []; doc.forEach(child => found.push(nodeKey(child))); return found; };
const sameKeys = (first: readonly string[], second: readonly string[]) => first.length === second.length && first.every((key, index) => key === second[index]);
const hasKeysAt = (haystack: readonly string[], at: number, wanted: readonly string[]) => wanted.every((key, index) => haystack[at + index] === key);

function splitTopLevel(parser: Parser, source: string): { segments: string[]; types: string[]; blocks: Array<[number, number]>; definitions: string } | null {
    const env: { references?: Record<string, { href: string; title?: string }> } = {};
    const lines = source.split('\n');
    const tokens = parser.md.parse(source, env).filter(token => token.level === 0 && token.map && (token.nesting === 1 || token.nesting === 0));
    const typeAt = new Map<number, string>();
    const endAt = new Map<number, number>();
    for (const token of tokens) {
        if (!typeAt.has(token.map![0])) typeAt.set(token.map![0], token.type);
        endAt.set(token.map![0], Math.max(endAt.get(token.map![0]) ?? 0, token.map![1]));
    }
    const starts = [...typeAt.keys()].sort((first, second) => first - second);
    if (!starts.length) return null;
    const types = starts.map(start => typeAt.get(start)!);
    const firstLine = starts[0], ends = starts.map(start => endAt.get(start)!);
    starts[0] = 0;
    // Every block is read together with all the reference definitions of the text, as the editor read it.
    const definitions = Object.entries(env.references ?? {})
        .map(([label, { href, title }]) => `[${label}]: <${href}>${title ? ` "${title.replace(/"/g, '\\"')}"` : ''}`).join('\n');
    // Inside a segment, the lines of the block itself: what comes before the first block and what follows each block
    // (blank lines, reference definitions) is no part of it.
    const length = (from: number, to: number) => lines.slice(from, to).join('\n').replace(/\r$/, '').length;
    const blocks = starts.map((start, index): [number, number] => [index === 0 ? (firstLine ? lines.slice(0, firstLine).join('\n').length + 1 : 0) : 0,
        length(start, Math.max(ends[index], index === 0 ? firstLine : start)) ]);
    return { definitions, types, blocks, segments: starts.map((start, index) => lines.slice(start, starts[index + 1] ?? lines.length).join('\n') + (starts[index + 1] === undefined ? '' : '\n')) };
}

const readKeys = (editor: Editor, parser: Parser, parse: Parser['parse'], text: string) =>
    childKeys(createDocument(parse.call(parser, text), editor.schema, editor.options.parseOptions));

/**
 * Pair the top-level blocks of the text with the source each came from, walking the segments against the nodes the
 * editor really got. A segment is trusted only when its source, parsed alone with the text's definitions, gives
 * exactly some following run of those nodes. A segment that does not (its reading depends on its surroundings)
 * costs only itself: the walk goes on with the next one. A segment that draws nothing (a reference definition,
 * a stray closing tag) travels as the tail of the block before it.
 */
function register(editor: Editor, parser: Parser, parse: Parser['parse'], entry: Entry, wholeKeys: string[]): Registered {
    const pieces: Piece[] = [];
    const split = splitTopLevel(parser, entry.source);
    if (!split) return { byStart: new Map(), pieces, definitions: '' };
    const { segments, types, blocks: ranges, definitions } = split;
    const read = (text: string) => readKeys(editor, parser, parse, definitions ? text.replace(NEWLINES, '') + '\n\n' + definitions : text);
    const blocks: Array<{ text: string; keys: string[]; tail: string; start: number; from: number; to: number }> = [];
    let at = 0, lead = '', trusted = true;
    segments.forEach((segment, index) => {
        // A block whose Markdown always makes exactly one node of one kind needs no parse of its own: the
        // node the editor made for it in its place is the one that stands at this point of the walk. Anything
        // else, and everything after a segment that could not be placed, is parsed alone and found again.
        if (trusted && FAST_NODE[types[index]] && nodeType(wholeKeys[at]) === FAST_NODE[types[index]]) {
            blocks.push({ text: lead + segment, keys: [wholeKeys[at]], tail: '', start: at, from: lead.length + ranges[index][0], to: lead.length + ranges[index][1] });
            at += 1; lead = '';
            return;
        }
        const found = read(segment);
        const here = found.length > 0 && hasKeysAt(wholeKeys, at, found);
        let place = here ? at : -1;
        // A segment that draws nothing in its place leaves the next one exactly where it stands.
        const next = index + 1 < segments.length ? read(segments[index + 1]) : [];
        const nothing = !here && (!found.length || (next.length > 0 ? hasKeysAt(wholeKeys, at, next) : at >= wholeKeys.length));
        if (!here && !nothing && found.length) for (let from = at + 1; from + found.length <= wholeKeys.length; from++) if (hasKeysAt(wholeKeys, from, found)) { place = from; break; }
        if (place >= 0) {
            blocks.push({ text: lead + segment, keys: found, tail: '', start: place, from: lead.length + ranges[index][0], to: lead.length + ranges[index][1] });
            at = place + found.length; lead = ''; trusted = true;
        } else if (nothing && blocks.length) blocks[blocks.length - 1].tail += segment;
        else if (nothing) lead += segment;
        else trusted = false;
        // else: this block is read differently in its place. It goes through the serializer; the rest is unaffected.
    });
    blocks.forEach(({ text, keys: blockKeys, tail, start, from, to }, index) => {
        // The block itself, what stood before the first block, and after it the lines that draw nothing (definitions).
        const rest = text.slice(to) + tail;
        pieces.push({ start, keys: blockKeys, lead: text.slice(0, from), head: text.slice(from, to), tail: rest.replace(NEWLINES, ''),
            gap: NEWLINES.exec(rest)![0], index, last: index === blocks.length - 1 && at === wholeKeys.length });
    });
    return { byStart: new Map(pieces.map(piece => [piece.start, piece])), pieces, definitions };
}


/** What a node shows, in order: its text, with a line break where it has one. */
function visibleOfJson(node: { type?: string; text?: string; content?: unknown[] }): string {
    if (node.type === 'text') return node.text ?? '';
    if (node.type === 'hardBreak') return '\n';
    return (node.content ?? []).map(child => visibleOfJson(child as { type?: string; text?: string; content?: unknown[] })).join('');
}
function visibleOfNode(node: DocumentNode): string {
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
function locate(source: string, visible: string): Array<[number, number]> | null {
    const places: Array<[number, number]> = [];
    let at = 0;
    for (const want of visible) {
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
            if (ch === want) { places.push([at, at + 1]); at += 1; break; }
            if (MARKUP_CHARACTERS.includes(ch) || /\s/.test(ch) || ch === '\\') { at += 1; continue; }
            return null;
        }
    }
    return places;
}

const PARSES_PER_BLOCK = 8;

/**
 * Put the one range a person changed inside a block into that block's own source. The old and the new visible text are
 * cut at their common beginning and end; the old range is found in the source; the new words go there, as written and
 * as the serializer would escape them. The first result that READS exactly as the node now in the document is the
 * answer; none proves itself, then null, and the serializer writes the block as it always did.
 */
function spliceBlock(piece: Piece, oldKey: string, node: DocumentNode, readHead: (text: string) => string[],
    escape: (text: string) => string): string | null {
    const before = visibleOfJson(JSON.parse(oldKey)), after = visibleOfNode(node);
    let prefix = 0;
    while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
    let suffix = 0;
    while (suffix < before.length - prefix && suffix < after.length - prefix
        && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    const removed = before.length - prefix - suffix, added = after.slice(prefix, after.length - suffix);
    // Only the marks changed (bold over a word): nothing of the words moved, the serializer knows that syntax.
    if (!removed && !added) return null;
    const places = locate(piece.head, before);
    if (!places) return null;
    const startOf = (index: number) => places[index]?.[0], endOf = (index: number) => places[index]?.[1];
    // Tight to the changed characters first, then widened over the markup around them.
    const starts = removed
        ? [startOf(prefix), prefix > 0 ? endOf(prefix - 1) : undefined]
        : [prefix > 0 ? endOf(prefix - 1) : undefined, prefix < before.length ? startOf(prefix) : undefined];
    const ends = removed
        ? [endOf(prefix + removed - 1), prefix + removed < before.length ? startOf(prefix + removed) : undefined]
        : starts;
    const escaped = added ? escape(added) : added;
    const variants = [added, ...(escaped !== added ? [escaped] : [])];
    const expected = nodeKey(node);
    const tried = new Set<string>();
    let parses = 0;
    for (const [from, to] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const start = starts[from], end = removed ? ends[to] : start;
        if (start === undefined || end === undefined || end < start) continue;
        for (const text of variants) {
            const head = piece.head.slice(0, start) + text + piece.head.slice(end);
            if (tried.has(head)) continue;
            tried.add(head);
            if (parses++ >= PARSES_PER_BLOCK) return null;
            const read = readHead(head);
            if (read.length === 1 && read[0] === expected) return head;
        }
    }
    return null;
}

interface Item { text: string; gap: string; index: number | null; entry?: Entry; last?: boolean; at: number; count: number; piece?: Piece }

/** The whole text of an entry, when the document still is exactly what it made. */
function untouchedSource(doc: DocumentNode, slots: Slots, wholeOf: (entry: Entry) => string[]): string | null {
    const first = slots[0]?.entry;
    if (!first) return null;
    const whole = wholeOf(first);
    if (doc.childCount < whole.length) return null;
    for (let at = 0; at < doc.childCount; at++) {
        const key = nodeKey(doc.child(at));
        if (at < whole.length) {
            if (slots[at]?.entry !== first || slots[at]!.pos !== at || key !== whole[at]) return null;
        // Setting content after a final list or table makes the editor append an empty paragraph the text never had.
        } else if (key !== EMPTY_PARAGRAPH || whole[whole.length - 1] === EMPTY_PARAGRAPH) return null;
    }
    return first.source;
}

/** Joins kept source and serialized blocks; between two neighbours of the original text their original gap stays. */
function write(doc: DocumentNode, slots: Slots, resolve: (entry: Entry) => Registered, wholeOf: (entry: Entry) => string[],
    serializeBlock: (block: DocumentNode) => string, check: (text: string, expected: readonly string[], own: number) => boolean,
    splice: (piece: Piece, entry: Entry, node: DocumentNode) => string | null): string {
    const whole = untouchedSource(doc, slots, wholeOf);
    if (whole !== null) return whole;
    const children: DocumentNode[] = [];
    doc.forEach(child => children.push(child));
    let count = children.length;
    // The empty paragraph the editor adds after a final list or table belongs to no text.
    const last = slots.find(Boolean)?.entry;
    if (last && wholeOf(last)[wholeOf(last).length - 1] !== EMPTY_PARAGRAPH) {
        while (count > 1 && nodeKey(children[count - 1]) === EMPTY_PARAGRAPH && !slots[count - 1]) count -= 1;
    }
    const wanted = children.slice(0, count).map(nodeKey);
    const used = new Set<Piece>();
    const eol = last?.eol ?? '\n';
    const items: Item[] = [];
    // Empty blocks write nothing, like the serializer itself.
    const writeBlock = (at: number, size = 1) => {
        const text = children.slice(at, at + size).map(serializeBlock).join('\n\n').replace(/\n+$/, '');
        return text ? { text: eol === '\n' ? text : text.replace(/\n/g, eol), gap: '', index: null, at, count: size } : undefined;
    };
    for (let at = 0; at < count;) {
        const slot = slots[at];
        const piece = slot && resolve(slot.entry).byStart.get(slot.pos);
        const stands = piece && !used.has(piece) && piece.keys.every((key, step) =>
            wanted[at + step] === key && slots[at + step]?.entry === slot.entry && slots[at + step]!.pos === piece.start + step);
        // A block edited inside is still its own source with the one range the person changed put in.
        const edited = piece && !stands && !used.has(piece) && piece.keys.length === 1 && slot.pos === piece.start
            ? splice(piece, slot.entry, children[at]) : null;
        if (piece && (stands || edited !== null)) {
            used.add(piece);
            items.push({ text: piece.lead + (edited ?? piece.head) + piece.tail, gap: piece.gap, index: piece.index, entry: slot.entry, last: stands ? piece.last : false, at, count: piece.keys.length, piece });
            at += piece.keys.length;
        } else {
            const item = writeBlock(at);
            if (item) items.push(item);
            at += 1;
        }
    }
    // A fragment that draws nothing belongs to the block before it. If that block was edited or removed, the
    // fragment follows whatever now stands at its place instead of disappearing with it.
    const entries = new Set(slots.flatMap(slot => slot ? [slot.entry] : []));
    for (const entry of entries) {
        for (const orphan of resolve(entry).pieces.filter(item => !used.has(item) && item.tail)) {
            let before = -1;
            items.forEach((part, position) => { if (part.index !== null && part.entry === entry && part.index < orphan.index) before = position; });
            const place = before + 1 < items.length && items[before + 1].index === null ? before + 1 : before;
            items.splice(place + 1, 0, { text: orphan.tail.replace(/^(?:\r?\n)+/, ''), gap: '', index: null, at: -1, count: 0 });
        }
    }
    // What stood before the first block (definitions) stays at the start when that block was rewritten.
    for (const entry of entries) {
        const first = resolve(entry).pieces[0];
        if (first && !used.has(first) && first.lead.trim()) items.unshift({ text: first.lead.replace(NEWLINES, ''), gap: '', index: null, at: -1, count: 0 });
    }
    const adjacent = (part: Item, next: Item) => part.index !== null && next.entry === part.entry && next.index === part.index! + 1;
    const separator = (part: Item, next: Item) => adjacent(part, next) && part.gap ? part.gap : eol + eol;
    // Where a kept block no longer stands next to its original neighbour, it must still read as the same block.
    for (let position = 1; position < items.length; position++) {
        const item = items[position], before = items[position - 1];
        if (!item.piece || item.at < 0 || before.at < 0) continue;
        if (before.piece && adjacent(before, item)) continue;
        if (before.at + before.count !== item.at) continue;
        const definitions = resolve(item.entry!).definitions;
        const window = before.text + separator(before, item) + item.text;
        if (check(definitions ? window + eol + eol + definitions : window, wanted.slice(before.at, item.at + item.count), item.count)) continue;
        const demoted = writeBlock(item.at, item.count);
        if (demoted) items[position] = demoted; else items.splice(position--, 1);
    }
    return items.map((part, position) => {
        const next = items[position + 1];
        // The newlines that ended the original text belong to it only while its last block is still the last one.
        if (!next) return part.text + (part.last ? part.gap : '');
        return part.text + separator(part, next);
    }).join('');
}

interface KeeperStorage {
    /** Slots of every document the plugin has seen, by document: `serialize(doc)` can be asked about an older one. */
    docSlots: WeakMap<DocumentNode, Slots>;
    /** Where a block that left the document stood, so that Undo gives it back its place. */
    graveyard: WeakMap<DocumentNode, Slot>;
    /** The last text parsed as a whole document, for content set by code that bypasses `setContent`. */
    lastParse: Entry | null;
    /** The text the editor was created with. */
    initial: Entry | null;
}

const key = new PluginKey<{ slots: Slots }>('markdownSourceKeeper');

/** The slots after `tr`: which block of the current source each block of the new document stands for. */
function followSlots(tr: import('@tiptap/pm/state').Transaction, previous: Slots, before: DocumentNode, after: DocumentNode, store: KeeperStorage): Slots {
    const oldNodes: DocumentNode[] = [], oldStarts: number[] = [], newNodes: DocumentNode[] = [], newStarts: number[] = [];
    before.forEach((node, offset) => { oldNodes.push(node); oldStarts.push(offset); });
    after.forEach((node, offset) => { newNodes.push(node); newStarts.push(offset); });
    const result: Array<Slot | null> = new Array(newNodes.length).fill(null);
    const taken = new Array<boolean>(oldNodes.length).fill(false);
    const placed = new Array<boolean>(newNodes.length).fill(false);
    let prefix = 0;
    while (prefix < oldNodes.length && prefix < newNodes.length && oldNodes[prefix] === newNodes[prefix]) {
        result[prefix] = previous[prefix] ?? null; taken[prefix] = placed[prefix] = true; prefix++;
    }
    let oldEnd = oldNodes.length, newEnd = newNodes.length;
    while (oldEnd > prefix && newEnd > prefix && oldNodes[oldEnd - 1] === newNodes[newEnd - 1]) {
        oldEnd--; newEnd--; result[newEnd] = previous[oldEnd] ?? null; taken[oldEnd] = placed[newEnd] = true;
    }
    // The same node object somewhere else (a block that was moved), then a block that Undo brings back.
    const byNode = new Map<DocumentNode, number[]>();
    for (let i = prefix; i < oldEnd; i++) byNode.set(oldNodes[i], [...(byNode.get(oldNodes[i]) ?? []), i]);
    for (let j = prefix; j < newEnd; j++) {
        const same = byNode.get(newNodes[j])?.shift();
        if (same !== undefined) { result[j] = previous[same] ?? null; taken[same] = placed[j] = true; continue; }
        const returned = store.graveyard.get(newNodes[j]);
        if (returned) { result[j] = returned; placed[j] = true; }
    }
    // An edited block keeps the place of the block it was made from.
    const inverse = tr.mapping.invert();
    for (let j = prefix; j < newEnd; j++) {
        if (placed[j]) continue;
        const origin = inverse.map(newStarts[j] + 1);
        for (let i = prefix; i < oldEnd; i++) {
            if (!taken[i] && oldStarts[i] < origin && origin < oldStarts[i] + oldNodes[i].nodeSize) {
                result[j] = previous[i] ?? null; taken[i] = true; break;
            }
        }
    }
    for (let i = 0; i < oldNodes.length; i++) if (!taken[i] && previous[i]) store.graveyard.set(oldNodes[i], previous[i]!);
    return result;
}

export const MarkdownSourceKeeper = Extension.create<Record<string, never>, KeeperStorage>({
    name: 'markdownSourceKeeper',
    // After `Markdown` (priority 50): its storage exists, and the commands below replace its `setContent`.
    priority: 40,
    addStorage() {
        return { docSlots: new WeakMap(), graveyard: new WeakMap(), lastParse: null, initial: null };
    },
    addCommands() {
        // Markdown's `setContent`, plus the text the editor was given: it becomes the source of the whole document.
        return {
            setContent: (content, options) => props => {
                const parser = (props.editor.storage as unknown as { markdown: MarkdownStorage }).markdown.parser;
                if (typeof content !== 'string') return coreCommands.setContent(content, options)(props);
                const html = parser.parse(content);
                props.tr.setMeta(SOURCE_META, newEntry(content, html));
                return coreCommands.setContent(html, options)(props);
            },
        };
    },
    addProseMirrorPlugins() {
        const store = this.storage;
        const slotsOf = (entry: Entry | null, doc: DocumentNode): Slots => {
            const slots: Array<Slot | null> = [];
            doc.forEach((_node, _offset, index) => { slots.push(entry ? { entry, pos: index } : null); });
            return slots;
        };
        return [new Plugin({
            key,
            state: {
                init: (_config, instance) => {
                    // A screen may give the editor its first content in its own `beforeCreate`, parsed with `parser.parse`.
                    const content = (this.editor.options as { content?: unknown }).content, parsed = store.lastParse;
                    const entry = parsed && typeof content === 'string' && parsed.html === content ? parsed : store.initial;
                    const slots = slotsOf(entry, instance.doc);
                    store.docSlots.set(instance.doc, slots);
                    return { slots };
                },
                apply: (tr, previous, oldState, newState) => {
                    const entry = tr.getMeta(SOURCE_META) as Entry | undefined;
                    if (entry) {
                        oldState.doc.forEach((node, _offset, index) => { if (previous.slots[index]) store.graveyard.set(node, previous.slots[index]!); });
                        const slots = slotsOf(entry, newState.doc);
                        store.docSlots.set(newState.doc, slots);
                        return { slots };
                    }
                    if (!tr.docChanged) return previous;
                    const slots = followSlots(tr, previous.slots, oldState.doc, newState.doc, store);
                    store.docSlots.set(newState.doc, slots);
                    return { slots };
                },
            },
        })];
    },
    onBeforeCreate() {
        const editor = this.editor as Editor;
        const store = this.storage;
        const storage = (editor.storage as unknown as { markdown?: MarkdownStorage }).markdown;
        if (!storage) return;
        const { parser, serializer } = storage;
        const parse = parser.parse;
        const serialize = serializer.serialize;
        let busy = false;
        const spliced = new WeakMap<DocumentNode, Map<Piece, string | null>>();
        const wholeOf = (entry: Entry) => entry.wholeKeys ??= childKeys(createDocument(entry.html, editor.schema, editor.options.parseOptions));
        const resolve = (entry: Entry) => {
            if (!entry.registered) {
                busy = true;
                try { entry.registered = register(editor, parser, parse, entry, wholeOf(entry)); } finally { busy = false; }
            }
            return entry.registered!;
        };
        // Content the editor is created with, or sets by code that does not go through `setContent`.
        parser.parse = function (this: Parser, content: string, options?: { inline?: boolean }) {
            const html = parse.call(this, content, options);
            if (typeof content === 'string' && !options?.inline && !busy) store.lastParse = newEntry(content, html);
            return html;
        };
        /** What the serializer alone writes, ignoring the source the document came from. */
        serializer.serializeNormalized = serialize.bind(serializer);
        serializer.serialize = function (this: Serializer, content: DocumentNode) {
            const slots = content.type.name === 'doc' ? store.docSlots.get(content) : undefined;
            if (!slots || !slots.some(Boolean)) return serialize.call(this, content);
            const escapeText = (text: string) => serialize.call(this, content.type.create(null, editor.schema.nodes.paragraph.create(null, editor.schema.text(text)))).replace(/\n+$/, '');
            const splice = (piece: Piece, entry: Entry, node: DocumentNode) => {
                const known = spliced.get(node) ?? new Map<Piece, string | null>();
                spliced.set(node, known);
                if (!known.has(piece)) {
                    const definitions = resolve(entry).definitions;
                    busy = true;
                    try {
                        known.set(piece, spliceBlock(piece, wholeOf(entry)[piece.start], node,
                            text => readKeys(editor, parser, parse, definitions ? text.replace(NEWLINES, '') + '\n\n' + definitions : text), escapeText));
                    } finally { busy = false; }
                }
                return known.get(piece)!;
            };
            return write(content, slots, resolve, wholeOf, child => serialize.call(this, content.type.create(null, child)),
                (text, expected, own) => {
                    busy = true;
                    try {
                        // The neighbour may read differently once rewritten; what matters is that the kept block, and the
                        // number of blocks around it, read as before.
                        const found = readKeys(editor, parser, parse, text);
                        return found.length === expected.length && sameKeys(found.slice(-own), expected.slice(-own));
                    } finally { busy = false; }
                }, splice);
        };
        const initial = (editor.options as { initialContent?: unknown }).initialContent;
        const opened = (editor.options as { content?: unknown }).content;
        if (typeof initial === 'string' && typeof opened === 'string') store.initial = newEntry(initial, opened);
    },
});
