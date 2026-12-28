'use client';

import { useEffect, useSyncExternalStore } from 'react';

import { matchesSurface, type WordMatcher } from '@/utils/bibleSearch/wordForms';
import { lineKey, piecesOfText } from '@/utils/bibleSearch/words';
import { forgetBetweenVisits } from '@/utils/guestVisit';

import { rememberWords } from '../searchHistoryStore';

import { keepOverReload, takeOverReload, whenOwnerChanges } from './overReload';

import type { FoundGroup } from './searchModel';
import type { BibleId } from '@/utils/bibles';
import type { VerseHit } from '@/utils/bibleSearch/searchIndex';

/*
 * THE FOUND VERSES SHOWN IN THE BIBLE (the owner's choice on the canvas «Путь в Библию», 30.10, «Поиск → Библия»): a
 * search opened in the reader keeps its verses beside the text — the list instead of the trail, a mark on the minimap,
 * a frame round each found verse — until the person closes it; «К поиску» brings back the same search window on the
 * verse stood at. The search is kept here, in the page's memory, and over a reload of it (`overReload.ts`): the reader is made anew for each book, and the found
 * verses go from book to book with the person. What a line finds is the search's own (`utils/bibleSearch`).
 */

/**
 * Words taken from a verse (`wordPick/`): the search is these words, not a line typed. `offered` — every word of the verses they
 * were taken from, so another can join in the list itself.
 */
export type FoundWordsSearch = {
  terms: readonly string[];
  /** `verse` — where each stands, «Revelation 3:19»: its sense is asked there. */
  offered: readonly OfferedWord[];
  /** The close words the person asked for too. */
  close: readonly string[];
};
export type OfferedWord = { term: string; shown: string; verse: string };
/** A search shown in the Bible: its line, as typed, and whether its first word was searched as a word. */
export type FoundSearch = { bible: BibleId; line: string; asWords: boolean; words?: FoundWordsSearch; byThought?: FoundByThought };
/**
 * Found by more than the words of the line — by its thought, or as verses like it: its words alone would find others, so the verses go
 * with the search, in the Bible's order; `windowOrder` — their keys as the search window listed them, `groups` — its headings over them.
 */
export type FoundByThought = { verses: readonly FoundVerse[]; windowOrder: readonly string[]; groups?: readonly FoundGroup[]; matchers: readonly WordMatcher[] };
/** The search a verse is opened from, with the verses its window lists beyond the words of the line, as they stand at that moment. */
export type FromSearch = Pick<FoundSearch, 'line' | 'asWords' | 'byThought'>;
/** A found verse in Bible order: `key` as the search window keys it, «John 6:35». */
export type FoundVerse = { key: string; bookId: string; chapter: number; verse: number; text: string };

/** The found verses drawn in the list beside the text: from the `from`-th up to, not including, the `to`-th. */
export type FoundRange = { from: number; to: number };

/**
 * Where the person scrolled the list beside the text: the verses drawn and how far it is scrolled, with the verse last
 * pressed in it. `of` — the search it lists (`foundListKey`).
 */
export type FoundListPlace = {
  of: string; range: FoundRange; top: number; pressed: string | null;
  /** The verses as the list had them, when it has an order of its own, and how tall the row over them stood. */
  list?: readonly FoundVerse[];
  lead?: number;
  /** From before a reload: taken once the verses are all here again and the reading stands at its place, and nothing is brought over it. */
  reloaded?: boolean;
};
/** How far a list may be scrolled and still stand at its top: there a new order is taken at once. */
export const LIST_TOP_PX = 24;

/** The search as a reload keeps it: a matcher is a function, so the words it lit in these verses go instead. */
type HeldSearch = Omit<FoundSearch, 'byThought'> & { byThought?: Omit<FoundByThought, 'matchers'> & { lit: string[] } };
/** What changes while he reads is kept apart: a long list is not written again with each scroll of it. */
type HeldPlace = { chosen: string | null; place: FoundListPlace | null; sheet: boolean };

const litKey = (word: string, surface: string) => `${word} ${surface}`;

function litIn({ verses, matchers }: FoundByThought): string[] {
  const lit = new Set<string>();
  verses.forEach(({ text }) => piecesOfText(text).forEach((piece) => {
    const { word } = piece;
    if (word !== null && matchers.some((matcher) => matchesSurface(matcher, word, piece.text))) lit.add(litKey(word, piece.text));
  }));
  return [...lit];
}

const matcherOfLit = (lit: ReadonlySet<string>): WordMatcher => ({
  term: '', pattern: false, tooShort: false, key: 'lit', test: (word) => lit.has(litKey(word, word)), testSurface: (word, surface) => lit.has(litKey(word, surface)),
});

let shown: FoundSearch | null = null;
/**
 * THE FOUND VERSE THE PERSON CHOSE (the owner, 2026-12-26): opened from the search, pressed in the list or stepped to with
 * ‹ ›. It stays marked — framed in the list, its number filled in the text — while he reads up and down around it and in
 * other books, until he chooses another; reading never moves it. Kept with the search, as the list's place is.
 */
let chosen: string | null = null;
let listPlace: FoundListPlace | null = null;
/** The list stands open as a sheet, where no column fits. */
let sheet = false;
let sheetBack = false;
const listeners = new Set<() => void>();

let searchKept: FoundSearch | null = null;
let keeping: ReturnType<typeof setTimeout> | undefined;
const KEEP_AFTER_MS = 250;
function keep(): void {
  clearTimeout(keeping);
  keeping = undefined;
  if (shown !== searchKept) {
    searchKept = shown;
    const { byThought, ...search } = shown ?? { byThought: undefined };
    keepOverReload('found', shown && ({
      ...search, ...(byThought && { byThought: { verses: byThought.verses, windowOrder: byThought.windowOrder, groups: byThought.groups, lit: litIn(byThought) } }),
    } as HeldSearch));
  }
  const place = listPlace && { of: listPlace.of, range: listPlace.range, top: listPlace.top, pressed: listPlace.pressed };
  keepOverReload('place', shown && ({ chosen, place, sheet } satisfies HeldPlace));
}
const keepSoon = () => { keeping ??= setTimeout(keep, KEEP_AFTER_MS); };
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { if (keeping) keep(); });

const tell = () => {
  if (shown) keepSoon();
  else keep();
  listeners.forEach((listener) => listener());
};

/** After a reload, once the screen is up and the account known: what was shown is shown again (`overReload.ts`). */
export function takeFoundBack(): void {
  const search = takeOverReload<HeldSearch>('found');
  const at = takeOverReload<HeldPlace>('place');
  if (!search || shown) return;
  const { byThought, ...rest } = search;
  shown = { ...rest, ...(byThought && { byThought: { verses: byThought.verses, windowOrder: byThought.windowOrder, groups: byThought.groups, matchers: [matcherOfLit(new Set(byThought.lit))] } }) };
  searchKept = shown;
  chosen = at?.chosen ?? null;
  listPlace = at?.place ? { ...at.place, reloaded: true } : null;
  sheet = at?.sheet ?? false;
  sheetBack = sheet;
  tell();
}

/** The list opened as a sheet, or closed: closed, it goes from the verse read at its next opening. */
export function setFoundSheet(open: boolean): void {
  if (sheet === open) return;
  sheet = open;
  if (!open && listPlace?.of.endsWith(SHEET)) listPlace = null;
  keepSoon();
}
/** Whether it stood open as the page was reloaded: said once. */
export function takeSheetBack(): boolean {
  const back = sheetBack;
  sheetBack = false;
  return back;
}
/** A sheet's list has a place of its own, for a reload alone. */
const SHEET = ' sheet';
export const sheetPlaceOf = (list: string): string => `${list}${SHEET}`;

/**
 * The search whose verses the reader shows beside the text, and the verse of it chosen (`foundKey`); of words taken from a
 * verse, that verse unless another is named.
 */
export function showFound(search: FoundSearch, verse: string | null = null): void {
  // Words of a verse asked for, though the same ones again: their list is read from its first verse.
  if (search.words) listPlace = null;
  shown = search;
  chosen = verse ?? search.words?.offered.find((word) => word.term === search.words?.terms[0])?.verse ?? null;
  tell();
}

/** Another found verse chosen: the marks go to it. */
export function chooseFound(verse: string): void {
  if (!shown || chosen === verse) return;
  chosen = verse;
  tell();
}

/** The words of the search shown changed in its list: one more, one less, a close word asked for. The text stays where it is. */
export function changeFoundWords(change: Partial<Omit<FoundWordsSearch, 'offered'>>): void {
  if (!shown?.words) return;
  const words = { ...shown.words, ...change };
  rememberWords(words, shown.bible, shown.words);
  shown = { ...shown, words, line: words.terms.join(' ') };
  tell();
}

let listAsked = false;
/** The list of the search just shown is wanted open where no column fits: asked before the reader of its book is made, taken by it. */
export const askForList = (): void => { listAsked = true; };
export function takeListAsked(): boolean {
  const asked = listAsked;
  listAsked = false;
  return asked;
}

/** The search shown beside the text, for whoever is not drawn by it. */
export const foundNow = (): FoundSearch | null => shown;

/** The verse the search window stands on when it opens again, and how many verses it must show for it. */
let stand: { of: FoundSearch; key: string; limit: number } | null = null;
export function standOn(key: string, limit: number): void {
  stand = shown && { of: shown, key, limit };
}
export const foundStand = (): { key: string; limit: number } | null => (stand && stand.of === shown ? stand : null);

/** The found verses closed: the trail is back beside the text. */
export function closeFound(): void {
  if (!shown) return;
  shown = null;
  chosen = null;
  listPlace = null;
  sheet = false;
  sheetBack = false;
  tell();
}

const forget = () => {
  listAsked = false;
  closeFound();
};
forgetBetweenVisits(forget);
whenOwnerChanges(forget);

/** One search, one list: its Bible, its line and whether its first word was searched as a word. */
export const foundListKey = (search: FoundSearch) => (search.words
  // Words of one verse are one list, whatever is added or put away in it: made anew, it would lose the button just pressed.
  ? `${search.bible}:words:${search.words.offered.map((word) => `${word.verse} ${word.term}`).join()}`
  : `${search.bible}:${search.asWords}:${search.line}${search.byThought ? `:${search.byThought.verses.length}` : ''}`);

/**
 * THE LIST STAYS WHERE THE PERSON SCROLLED IT FROM BOOK TO BOOK (BUG-20261219-found-column-jumps): the reader is made
 * anew for each book, and its list with it — a verse pressed in another book came back at the list's start or in its
 * middle, not where the finger had pressed it. Kept here beside the search, as it changes: the new reader draws its list
 * before the old one is taken away.
 */
export function keepFoundList(place: FoundListPlace): void {
  listPlace = place;
  keepSoon();
}

/** The order the list still has while the person reads further down, though a newer one has come: the steps of the bar go by it too. */
export function heldOrder(of: string): readonly FoundVerse[] | undefined {
  const place = foundListPlace(of);
  return place && place.top > LIST_TOP_PX ? place.list : undefined;
}

/** Where the list of the search `of` was left; null for another search's, or one not listed yet. */
export function foundListPlace(of: string | undefined): FoundListPlace | null {
  return of !== undefined && listPlace?.of === of ? listPlace : null;
}

/**
 * A verse opened alone from a line (`fromSearch` — the search it was found by): a verse of ANOTHER search puts away
 * the search kept beside the text, so its verses never stand beside a later search's verse (Codex review, 30.10); a
 * verse of the same search — in the same Bible, back through Back to search or from the history — keeps them, and is the one
 * chosen now (`verse`, by `foundKey`). The list beside the text is then the one it was opened from: the window's may have
 * grown since — verses like the found came, the AI answered (BUG-20261226-found-list-older-than-search). A place typed keeps
 * them. The lines that choose a place for something (a comment moved) do not call this: choosing is not reading.
 */
export function openedAlone(bible: BibleId, fromSearch: FromSearch | undefined, verse: string): void {
  if (!fromSearch || !shown) return;
  // Words taken from a verse are another search than a line of the same letters: their list is made and ordered by its own rule.
  if (!shown.words && shown.bible === bible && lineKey(shown.line) === lineKey(fromSearch.line) && shown.asWords === fromSearch.asWords) {
    const byThought = listWith(verse, fromSearch.byThought, shown.byThought);
    if (byThought !== shown.byThought) {
      shown = { ...shown, byThought };
      chosen = verse;
      tell();
      return;
    }
    chooseFound(verse);
    return;
  }
  closeFound();
}

/** The list that holds the verse opened: the window's, else the one shown; by neither it was found, so by the words of the line. */
function listWith(verse: string, now: FoundByThought | undefined, was: FoundByThought | undefined): FoundByThought | undefined {
  const holds = (list: FoundByThought | undefined) => Boolean(list?.verses.some(({ key }) => key === verse));
  if (!now || !holds(now)) return holds(was) ? was : undefined;
  const listed = ({ windowOrder, groups = [] }: FoundByThought) => JSON.stringify([windowOrder, groups]);
  return was && was.verses.length === now.verses.length && was.verses.every(({ key }, index) => key === now.verses[index].key) && listed(was) === listed(now) ? was : now;
}

const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const nothing = () => null;

export function useFoundSearch(): FoundSearch | null {
  useEffect(takeFoundBack, []);
  return useSyncExternalStore(listen, () => shown, nothing);
}

/** The found verse chosen last, «John 14:9»; null — none yet. */
export function useChosenFound(): string | null {
  return useSyncExternalStore(listen, () => chosen, nothing);
}

/** The place a key names, «1 Corinthians 16:12». */
export function foundPlaceOf(key: string): { bookId: string; chapter: number; verse: number } {
  const at = key.lastIndexOf(' ');
  const [chapter, verse] = key.slice(at + 1).split(':').map(Number);
  return { bookId: key.slice(0, at), chapter, verse };
}

export const foundKey = (bookId: string, chapter: number, verse: number) => `${bookId} ${chapter}:${verse}`;

/** The verses a search found, in the order of the Bible's books (`order`), chapters and verses — the order they are read in. */
export function foundInOrder(hits: readonly VerseHit[], order: readonly string[]): FoundVerse[] {
  const rank = new Map(order.map((bookId, index) => [bookId, index]));
  return hits
    .map((hit) => ({ key: foundKey(hit.book, hit.chapter, hit.verse), bookId: hit.book, chapter: hit.chapter, verse: hit.verse, text: hit.text }))
    .sort((a, b) => (rank.get(a.bookId) ?? 0) - (rank.get(b.bookId) ?? 0) || a.chapter - b.chapter || a.verse - b.verse);
}

/**
 * The found verse the reading stands at: the last one at or above the verse read in this book; before the first of the
 * book, its first. Null — none of them is in this book.
 */
export function foundAt(verses: readonly FoundVerse[], bookId: string, chapter: number, verse: number): FoundVerse | null {
  const here = verses.filter((one) => one.bookId === bookId);
  if (!here.length) return null;
  const above = here.filter((one) => one.chapter < chapter || (one.chapter === chapter && one.verse <= verse));
  return above.length ? above[above.length - 1] : here[0];
}

/**
 * THE STEPS THROUGH THE FOUND VERSES from where the reading stands — the narrow screen's ‹ › (the owner's choice on the
 * canvas «Отзыв 29.11 — поиск на Fold», 2026-11-29): `prev` the found verse nearest before the verse read, `next` the
 * nearest after it, in the Bible's order (`order` — the books' ids as the Bible orders them); null past the ends. Standing
 * on a found verse, the steps go to its neighbours; read on past it, ‹ comes back to it first.
 */
export function foundSteps(verses: readonly FoundVerse[], order: readonly string[], bookId: string, chapter: number, verse: number): { prev: number | null; next: number | null } {
  const rank = new Map(order.map((id, index) => [id, index]));
  const here = rank.get(bookId) ?? -1;
  const compare = (one: FoundVerse) => ((rank.get(one.bookId) ?? -1) - here) || (one.chapter - chapter) || (one.verse - verse);
  let prev: number | null = null;
  let next: number | null = null;
  verses.forEach((one, index) => {
    const side = compare(one);
    if (side < 0) prev = index;
    else if (side > 0 && next === null) next = index;
  });
  return { prev, next };
}

/**
 * The same steps through a list that has an order of its own (the nearest first): `key` — the verse of it stood at, null before
 * the first of them.
 */
export function listSteps(list: readonly FoundVerse[], key: string | null): { at: number; prev: number | null; next: number | null } {
  const at = key === null ? -1 : list.findIndex((one) => one.key === key);
  return { at, prev: at > 0 ? at - 1 : null, next: at + 1 < list.length ? at + 1 : null };
}

/**
 * How many verses the search window must show for the verse `key` to be among them: it lists the window's own order
 * (`windowOrder`), `step` at a time.
 */
export function shownFor(windowOrder: readonly string[], key: string, step: number): number {
  const at = windowOrder.indexOf(key);
  return at < 0 ? step : Math.ceil((at + 1) / step) * step;
}

/**
 * Which found verses the list draws while the reading stands at the `at`-th (-1 — at none), `step` at a time: the
 * step that holds it, at first; reading on or back into the next step draws that step too, the list as scrolled; a
 * jump further draws the step it landed in, alone. So a word on every page never draws thousands of verses, and the
 * verse read is always among those drawn; a list grown shorter than the range starts again. The same range back —
 * nothing to change.
 */
export function drawnAround(range: FoundRange | null, at: number, step: number, count: number): FoundRange {
  const stepOf = (index: number) => Math.floor(index / step) * step;
  if (!range || (range.from > 0 && range.from >= count)) return at < 0 ? { from: 0, to: step } : { from: stepOf(at), to: stepOf(at) + step };
  if (at < 0 || (at >= range.from && at < range.to)) return range;
  if (at >= range.from - step && at < range.from) return { from: stepOf(at), to: range.to };
  if (at >= range.to && at < range.to + step) return { from: range.from, to: stepOf(at) + step };
  return { from: stepOf(at), to: stepOf(at) + step };
}
