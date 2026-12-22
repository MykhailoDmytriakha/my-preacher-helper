'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { hasOpenLayer } from '@/hooks/useModalLayer';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { canTakeWord } from '@/utils/bibleSearch/verseWords';
import { wordsOfText } from '@/utils/bibleSearch/words';
import { verseWords, type BookText } from '@/utils/bibleText';
import { cssHighlightRegistry } from '@/utils/cssHighlights';
import { FOUND_WORD_TONES } from '@/utils/themeColors';

import { longestPart, VERSE_TEXT_ATTRIBUTE, wordLettersRange, wordPressedAt } from '../marks/verseWordDom';
import { verseKey, type VerseAt } from '../verseCopy/selectedVerses';

/** A word of the verses: where it stands, how it is printed, and how the search compares it. */
export type PickWord = { verse: string; index: number; shown: string; term: string };

/** The row the words are taken from wears the light of a verse chosen (`BookRibbon`). */
export const WORDS_VERSE_ATTRIBUTE = 'data-verse-words';
const CAN = 'bible-word-can';
/** A light for each word taken, in its own colour: the one it will have in the list (`FOUND_WORD_TONES`). */
const takenLight = (at: number) => `bible-word-taken-${at % FOUND_WORD_TONES.length}`;
/** What is pressed in a verse is its own: a number, a chip, a badge, a comment. */
const OWN_PRESS = 'button, a, input, [role="button"], [data-comment]';
/** How far a press may travel and still be a press: the hold's own allowance (`useLongPress`). */
const TAP_SLOP_PX = 10;

/** Words are lit by the browser's own highlights; without them nothing would show which words are taken. */
export const canPickWords = (): boolean => cssHighlightRegistry() !== null;

/** The words of a verse a press may take. A word joined by hyphens is taken by its longest part, and shown as that part. */
export function takeableWords(raw: string, verse: string, bible: BibleId): PickWord[] {
  const { language } = BIBLES[bible];
  return verseWords(raw).split(/\s+/).filter(Boolean).flatMap((printed, index) => {
    const part = longestPart(printed)?.text;
    const [term] = part ? wordsOfText(part) : [];
    return part && term && canTakeWord(term, language) ? [{ verse, index, term, shown: part }] : [];
  });
}

/**
 * TAKING WORDS OUT OF A VERSE FOR A SEARCH (the owner, 2026-12-19, canvas «От стиха к слову», the third way: «слова
 * нажимаются в самом стихе»). The verse's menu opens it for the verses it stands for. While it is open a press on a word of
 * those verses takes the word or lets it go; the rest of the text only scrolls. The choice of verses, the marks and the
 * holds are put by the reader meanwhile: one press has one meaning.
 *
 * The words keep their place in the text: no element is made for them. Which word is under a press is the marks' own look-up
 * (`wordPressedAt`), and the lights are the browser's highlights. A press is heard by its pointer, not by its click: the text
 * takes a Pencil's touch from the system at its start, and no click follows it (`VerseHoldSurface`).
 */
export function useWordPick({ textRef, text, bible, bookId, drawn }: {
  textRef: RefObject<HTMLElement | null>;
  text: BookText | null;
  bible: BibleId;
  bookId: string;
  /** The chapters drawn of a big book: rows come and go, and their lights are set again. */
  drawn?: unknown;
}) {
  const [verses, setVerses] = useState<VerseAt[] | null>(null);
  const [taken, setTaken] = useState<readonly string[]>([]);
  // Opened from the keyboard: the bar takes the focus, and its closing gives it back to the verse.
  const [byKeyboard, setByKeyboard] = useState(false);
  const close = useCallback(() => { setVerses(null); setTaken([]); }, []);
  /** Closed by the person: the focus that was in the bar goes back to the verse it was opened from, whose button is drawn again only then. */
  const leave = useCallback(() => {
    const last = verses?.[verses.length - 1];
    const inside = document.activeElement?.closest('[data-word-bar]');
    close();
    if (inside && last) requestAnimationFrame(() => textRef.current?.querySelector<HTMLElement>(`[data-verse="${verseKey(last)}"] > [data-verse-menu]`)?.focus({ preventScroll: true }));
  }, [close, textRef, verses]);
  const open = useCallback((from: readonly VerseAt[], keyboard = false) => {
    setTaken([]);
    setByKeyboard(keyboard);
    setVerses(from.map(({ chapter, verse }) => ({ chapter, verse })).sort((a, b) => a.chapter - b.chapter || a.verse - b.verse));
  }, []);
  // Another book or Bible: its verses are no longer the ones on the page.
  useEffect(close, [bible, bookId, close]);

  const words = useMemo(() => (verses && text
    ? verses.flatMap((at) => takeableWords(text.chapters[at.chapter - 1]?.[at.verse - 1] ?? '', verseKey(at), bible))
    : []), [bible, text, verses]);
  /** A word said twice in the verses is one word of the search: it is taken, and lit, wherever it stands. */
  const toggle = useCallback((term: string) => setTaken((now) => (now.includes(term) ? now.filter((one) => one !== term) : [...now, term])), []);

  const live = useRef({ words, toggle });
  useLayoutEffect(() => { live.current = { words, toggle }; });
  const picking = verses !== null;
  useEffect(() => {
    const root = textRef.current;
    if (!picking || !root) return undefined;
    let press: { id: number; x: number; y: number } | null = null;
    const down = (event: PointerEvent) => {
      if (press || (event.pointerType === 'mouse' && event.button !== 0)) return;
      if (event.target instanceof Element && event.target.closest(OWN_PRESS)) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const moved = (event: PointerEvent) => press !== null && Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP_PX;
    // Once drawn away a press is a pull or a scroll, even if it comes back.
    const move = (event: PointerEvent) => { if (press?.id === event.pointerId && moved(event)) press = null; };
    const up = (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return;
      const away = moved(event);
      press = null;
      if (away) return;
      const at = wordPressedAt(root, event.clientX, event.clientY);
      const word = at && live.current.words.find((one) => one.verse === at.verse && one.index === at.index);
      if (word) live.current.toggle(word.term);
    };
    // The browser took the touch for a scroll.
    const gone = (event: PointerEvent) => { if (press?.id === event.pointerId) press = null; };
    // A press begins on the text; its move and its lift are heard wherever they happen.
    root.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', gone);
    return () => {
      root.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', gone);
    };
  }, [picking, textRef]);

  useEffect(() => {
    if (!picking) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || hasOpenLayer()) return;
      event.preventDefault();
      leave();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [leave, picking]);

  // The verses' light and the words' own, set again as chapters are drawn.
  useLayoutEffect(() => {
    const root = textRef.current;
    const api = cssHighlightRegistry();
    if (!root || !verses || !api) return undefined;
    const rows = verses.map((at) => root.querySelector<HTMLElement>(`[data-verse="${verseKey(at)}"]`)).filter((row): row is HTMLElement => row !== null);
    // A big book draws the chapters around the place read: gone far from the verse, its words are no longer on the page to press.
    if (!rows.length) { close(); return undefined; }
    rows.forEach((row) => row.setAttribute(WORDS_VERSE_ATTRIBUTE, ''));
    const ranges = (some: readonly PickWord[]) => some.flatMap((word) => {
      const container = root.querySelector(`[data-verse="${word.verse}"] [${VERSE_TEXT_ATTRIBUTE}]`);
      return (container && wordLettersRange(container, word.index)) ?? [];
    });
    api.highlights.set(CAN, new api.Highlight(...ranges(words.filter((word) => !taken.includes(word.term)))));
    FOUND_WORD_TONES.forEach((_, tone) => api.highlights.set(takenLight(tone), new api.Highlight(...ranges(words.filter((word) => taken.includes(word.term) && taken.indexOf(word.term) % FOUND_WORD_TONES.length === tone)))));
    return () => {
      rows.forEach((row) => row.removeAttribute(WORDS_VERSE_ATTRIBUTE));
      api.highlights.delete(CAN);
      FOUND_WORD_TONES.forEach((_, tone) => api.highlights.delete(takenLight(tone)));
    };
  }, [close, drawn, taken, textRef, verses, words]);

  return { picking, verses, words, taken, toggle, byKeyboard, open, close, leave };
}

export type WordPick = ReturnType<typeof useWordPick>;
