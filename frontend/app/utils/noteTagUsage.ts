import { markdownPreviewText } from '@/utils/markdownPlainText';

import type { StudyNote } from '@/models/models';

/*
 * WHERE ELSE A NOTE'S TAG IS — the one rule behind a tag's number on the note page, the tags overview it opens and the
 * arrows that then go through the tag's notes. A tag is matched by its exact text, as the Studies list's tag filter has
 * always matched it: «Христос» and «христос» are two tags. Everything is counted from the notes the page already holds,
 * so nothing here reads the server.
 */

/** How several chosen tags combine: a note that carries every one of them, or one that carries at least one. */
export type TagMatch = 'all' | 'any';

/** The notes a note's arrows go through after it was opened from a tag: the tags chosen and how they combine. */
export interface TagLens {
  tags: string[];
  match: TagMatch;
}

type TaggedNote = Pick<StudyNote, 'id' | 'tags'>;
type DatedNote = TaggedNote & Pick<StudyNote, 'updatedAt'>;

/** The address carries a lens as `tag` (once per tag, the Studies list's own filter key) and `tagMatch=any`. */
export const TAG_LENS_PARAM = 'tag';
export const TAG_MATCH_PARAM = 'tagMatch';

/** Does a note carry the chosen tags? No tag chosen leaves every note in. */
export function carriesTags(noteTags: readonly string[], tags: readonly string[], match: TagMatch = 'all'): boolean {
  if (tags.length === 0) return true;
  return match === 'any' ? tags.some(tag => noteTags.includes(tag)) : tags.every(tag => noteTags.includes(tag));
}

/**
 * For each tag, how many notes OTHER than the open one carry it — the number on a tag's chip. A tag no other note
 * carries is absent from the map: it is a tag of this note only. A note naming a tag twice counts once.
 */
export function otherNotesPerTag(notes: readonly TaggedNote[], currentId: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const note of notes) {
    if (note.id === currentId) continue;
    for (const tag of new Set(note.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return counts;
}

/** The order of the Studies list and of a note's arrows: the note changed last comes first. */
export function newestChangeFirst(a: Pick<StudyNote, 'updatedAt'>, b: Pick<StudyNote, 'updatedAt'>): number {
  return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
}

/**
 * The notes the overview lists for the chosen tags, newest change first, the open note left out. Nothing chosen lists
 * nothing: the overview then asks for a tag instead of showing every note.
 */
export function notesWithTags<T extends DatedNote>(notes: readonly T[], tags: readonly string[], match: TagMatch, excludeId?: string): T[] {
  if (tags.length === 0) return [];
  return notes.filter(note => note.id !== excludeId && carriesTags(note.tags, tags, match)).sort(newestChangeFirst);
}

/**
 * The tags the overview offers: the open note's own first, in the note's order; then every tag another note carries,
 * alphabetically in the reader's language. A tag only the open note carries is among its own, never among the others.
 */
export function tagsToOffer(ownTags: readonly string[], counts: ReadonlyMap<string, number>, locale: string): { own: string[]; others: string[] } {
  const own = [...new Set(ownTags)];
  const others = [...counts.keys()].filter(tag => !own.includes(tag)).sort((a, b) => a.localeCompare(b, locale));
  return { own, others };
}

/** Tags whose text holds the typed words, case aside — as the tag catalog searches. */
export function tagsMatchingQuery(tags: readonly string[], query: string): string[] {
  const words = query.trim().toLowerCase();
  return words ? tags.filter(tag => tag.toLowerCase().includes(words)) : [...tags];
}

/** The tags a listed note shares with the open one besides the chosen: what else ties the two. In the open note's order. */
export function sharedTagsBeyond(noteTags: readonly string[], ownTags: readonly string[], chosen: readonly string[]): string[] {
  return ownTags.filter(tag => noteTags.includes(tag) && !chosen.includes(tag));
}

/** The lens an address carries; none when it names no tag. */
export function readTagLens(params: Pick<URLSearchParams, 'get' | 'getAll'>): TagLens | null {
  const tags = [...new Set(params.getAll(TAG_LENS_PARAM).filter(tag => tag !== ''))];
  if (tags.length === 0) return null;
  return { tags, match: params.get(TAG_MATCH_PARAM) === 'any' ? 'any' : 'all' };
}

/**
 * The same address with this lens in place of any it had (none: the lens taken off). One tag is written exactly as the
 * Studies list writes its filter, `?tag=…`; `tagMatch=any` only where it changes anything — two tags or more.
 */
export function withTagLens(params: URLSearchParams | string, lens: TagLens | null): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete(TAG_LENS_PARAM);
  next.delete(TAG_MATCH_PARAM);
  for (const tag of new Set(lens?.tags ?? [])) next.append(TAG_LENS_PARAM, tag);
  if (lens && new Set(lens.tags).size > 1 && lens.match === 'any') next.set(TAG_MATCH_PARAM, 'any');
  return next;
}

/** How much of a note's source its listed opening reads: two shown lines need a few hundred words at most. */
export const OPENING_SOURCE_CHARS = 800;

/**
 * The opening words a listed note shows under its title — read from the start of its source only, never the whole body:
 * three hundred notes of several thousand characters each, parsed whole, cost the overview seconds on every keystroke.
 */
export function noteOpening(content: string): string {
  return markdownPreviewText(content.slice(0, OPENING_SOURCE_CHARS)).slice(0, 280);
}
