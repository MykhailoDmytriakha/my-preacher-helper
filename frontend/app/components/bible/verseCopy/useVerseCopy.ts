'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { toast } from 'sonner';


import { hasOpenLayer } from '@/hooks/useModalLayer';
import { recordDiagnostic } from '@/utils/appDiagnostics';
import { resolveAppLocale } from '@/utils/appLocale';
import { getLocalizedAbbrev } from '@/utils/bibleBooks';
import { BIBLES, bibleForLocale, type BibleId } from '@/utils/bibles';
import { verseWords, type BookText } from '@/utils/bibleText';
import { copyPlainText } from '@/utils/clipboard';
import { isAvailableFocusTarget } from '@/utils/focusableElements';
import { isTypingIn } from '@/utils/typingTarget';
import { copiedPlace, DEFAULT_COPY_FORMAT, verseCopyText, type CopyFormat, type CopyNames } from '@/utils/verseCopy';
import { useTranslation } from '@locales/useTranslation';

import { VERSE_CHOSEN_ATTRIBUTE, VERSE_HELD_ATTRIBUTE, type RibbonCrossRefs, type RibbonVerseMenu } from '../BookRibbon';

import { bookIndex, inOneRun, pickedPassage, pulledPiece, stretchPassage, versesBetween, type ChosenPiece, type PickedPassage } from './passagePick';
import { selectedVerses, verseKey, type VerseAt } from './selectedVerses';

import type { TFunction } from 'i18next';

/**
 * Where the verse's menu was asked for: the press, the row as it stood, whether a finger asked, and whether a hold
 * opened it — the click that ends a hold may land on the menu. `chosen` — the menu is of the verses chosen, as they were
 * when it opened, not of the verse pressed (a right button while choosing).
 */
export type VerseMenuAt = VerseAt & {
  x: number; y: number; touch: boolean; held: boolean; keyboard: boolean; opener?: HTMLElement | null;
  row: { top: number; left: number; width: number; height: number }; chosen?: VerseAt[];
  /** Brought back at a grip's lift (`pullEnded`): when, so the click that lift may send presses nothing in it. */
  afterPull?: number;
};

/**
 * The book named in the Bible's own language, whatever the interface speaks: the words copied are that Bible's. The Bible
 * itself is named — by its short mark in the interface's language — only when it is not the Bible of the interface's
 * language (the owner, 2026-10-27), like every reference mark in the app.
 */
export function copyNamesOf(bible: BibleId, bookId: string, interfaceLanguage: string, t: TFunction): CopyNames {
  const book = getLocalizedAbbrev(bookId, BIBLES[bible].language);
  return bibleForLocale(resolveAppLocale(interfaceLanguage)) === bible ? { book } : { book, mark: t(`bible.translations.${bible}.short`) };
}

/** `copyNamesOf` for the book being read. */
export function useCopyNames(bible: BibleId, bookId: string): CopyNames {
  const { t, language } = useTranslation();
  return useMemo(() => copyNamesOf(bible, bookId, language, t), [bible, bookId, language, t]);
}

const subscribeNever = () => () => undefined;
const PASSAGE_HINT = 'analysis-passage-hint';
/** One toast for the passage's rule, however many presses or pulls run into it. */
const PASSAGE_LIMIT = 'passage-limit';

/** What a passage is chosen for: an analysis, or a comment — a paragraph when it runs over more than one verse. */
export type PassagePurpose = 'analysis' | 'comment';
type PassageStart = { to?: VerseAt; purpose?: PassagePurpose; asParagraph?: boolean; returnToVerse?: boolean };
const PASSAGE_HINTS: Record<PassagePurpose, string> = { analysis: 'analysis.pick.hint', comment: 'comment.pick.hint' };
/** A paragraph's verses are chosen up to its last one. */
const PARAGRAPH_HINT = 'comment.pick.paragraphHint';
/**
 * A rule a passage keeps beside running on (`commentParagraphs.ts` for a comment): given the verses a press made and the
 * end it moved, the verses allowed and, when they differ, what to say.
 */
/** `asParagraph` — what the window whose verses are chosen says the comment is now; undefined — no window yet. */
export type PassageLimit = (verses: VerseAt[], end: 'first' | 'last' | null, before: VerseAt[], asParagraph?: boolean) => { verses: VerseAt[]; said?: string };
const canShareNow = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

function setOnRows(root: HTMLElement | null, attribute: string, keys: ReadonlySet<string>) {
  if (!root) return;
  for (const row of root.querySelectorAll(`[${attribute}]`)) {
    if (!keys.has(row.getAttribute('data-verse') ?? '')) row.removeAttribute(attribute);
  }
  for (const key of keys) root.querySelector(`[data-verse="${key}"]`)?.setAttribute(attribute, '');
}

/**
 * TAKING VERSES OUT OF THE READER (the owner, 2026-10-27, canvas «Копировать стих»): a verse held — or pressed
 * with the right mouse button — opens its menu; «Выбрать несколько» turns presses into choosing verses for the
 * bar; a selection copied by the system's own Copy carries the clean words and the place. The text a copy holds
 * is `utils/verseCopy.ts`. The rows' lights are set on the rows themselves, like the arrival: the ribbon is not
 * drawn again for a choice.
 */
/**
 * How long after a grip is let go a click is still that pull's. Safari on the owner's iPad sent it 39 ms after the
 * Pencil's lift (technical report, 01.11); a click a person makes half a second later, with no press before it (an
 * assistive device's), is that person's (Codex review, 01.11). Any new press or key on the text ends the wait at once.
 */
const PULL_CLICK_MS = 500;

/**
 * The technical report's line for a change of the chosen passage (`appDiagnostics`, «verse-pick»): what changed it and
 * how each end went — «first-later-last-same» — and how long after a grip was let go; never which verses.
 */
function recordPick(text: BookText, source: string, before: readonly VerseAt[], after: readonly VerseAt[], sincePull: number) {
  const ends = (verses: readonly VerseAt[]) => (verses.length ? [Math.min(...verses.map((at) => bookIndex(text, at))), Math.max(...verses.map((at) => bookIndex(text, at)))] : null);
  const was = ends(before);
  const now = ends(after);
  if (!was || !now || (was[0] === now[0] && was[1] === now[1])) return;
  const way = (from: number, to: number) => (to === from ? 'same' : to > from ? 'later' : 'earlier');
  recordDiagnostic('verse-pick', { source, result: `first-${way(was[0], now[0])}-last-${way(was[1], now[1])}`, ...(sincePull < 10_000 ? { elapsedMs: sincePull } : {}) });
}

export function useVerseCopy({ textRef, text, bible, bookId, drawn, crossRefs, enabled, onActed, limitComment }: {
  textRef: RefObject<HTMLElement | null>;
  text: BookText | null;
  bible: BibleId;
  bookId: string;
  /** The chapters drawn of a big book: rows come and go, and their lights are set again. */
  drawn?: unknown;
  crossRefs?: RibbonCrossRefs;
  /** Off while a mark tool is in hand: a press then paints. */
  enabled: boolean;
  /** Verses acted on — a menu opened, copied, sent — in the order chosen (the reader puts them on the trail). */
  onActed?: (verses: VerseAt[]) => void;
  /** The paragraphs' rule while verses are chosen for a comment. */
  limitComment?: PassageLimit;
}) {
  const { t, language } = useTranslation();
  const locale = resolveAppLocale(language);
  const names = useCopyNames(bible, bookId);
  const canShare = useSyncExternalStore(subscribeNever, canShareNow, () => false);
  const [menu, setMenu] = useState<VerseMenuAt | null>(null);
  const [picked, setPicked] = useState<VerseAt[] | null>(null);
  // The verses a comment's window over the text moves it to (`ReaderCommentDialog`): lit as chosen ones are, and nothing
  // more — no grips, no bar, no press on the text. A choice made in the text has the light first.
  const [previewed, setPreviewed] = useState<VerseAt[] | null>(null);
  const pickedRef = useRef<VerseAt[] | null>(null);
  const publishChoice = useCallback((next: VerseAt[] | null) => {
    pickedRef.current = next;
    setPicked(next);
  }, []);
  // What the verses are chosen for: a copy, or a passage to analyse — one running piece of text (case
  // 2026-10-12-block-diagram, 3.4). One choosing for both, so the rows' lights and the presses are the same.
  const [purpose, setPurpose] = useState<'copy' | PassagePurpose>('copy');
  const [held, setHeld] = useState<VerseAt | null>(null);
  // What the comment whose verses are chosen is: a paragraph, a comment, or not said (an analysis, a copy).
  const [asParagraph, setAsParagraph] = useState<boolean | undefined>(undefined);

  const purposeRef = useRef(purpose);
  purposeRef.current = purpose;
  // A pull projects from the same choice each frame, so moving back can unjoin a neighbour intact. Remember explicit
  // changes separately, even inside that run, so a later frame cannot undo a press or a hold.
  const pulling = useRef<{
    start: VerseAt[];
    edits: Map<number, VerseAt | null>;
    last: { end: 'first' | 'last'; verses: VerseAt[] } | null;
  } | null>(null);
  const editChoice = useCallback((next: VerseAt[] | null) => {
    const pull = pulling.current;
    if (pull && text) {
      const before = new Set((pickedRef.current ?? []).map((at) => bookIndex(text, at)));
      const after = new Map((next ?? []).map((at) => [bookIndex(text, at), at]));
      if (purposeRef.current === 'copy') {
        for (const index of before) {
          if (!after.has(index)) pull.edits.set(index, null);
        }
        for (const [index, at] of after) {
          if (!before.has(index)) pull.edits.set(index, at);
        }
      } else if (before.size !== after.size || [...before].some((index) => !after.has(index))) {
        // Analysis and comments act on a single passage. A new press that changes it sets it as a whole.
        pulling.current = null;
      }
    }
    publishChoice(next);
  }, [publishChoice, text]);

  // The pointer's click after the lift can be the pull's (the owner, 01.11, iPad: Safari's removed the first verse).
  const pullClick = useRef<{ liftTime: number; handledAt: number } | null>(null);
  // When the grip was taken, and when the text was last pressed or keyed: a press made while the grip was held (a second
  // finger) clicks after the lift itself, so that pull waits for no click of its own (Codex review, 01.11).
  const pullStartedAt = useRef(Number.NEGATIVE_INFINITY);
  const textPressedAt = useRef(Number.NEGATIVE_INFINITY);
  const forgetPull = useCallback(() => { pulling.current = null; pullClick.current = null; }, []);
  // The chapter window can replace a verse's button while its selection bar stays open.
  const selectionOrigin = useRef<{ at: VerseAt; bible: BibleId; bookId: string } | null>(null);
  const rememberSelectionOrigin = useCallback((at: VerseAt, returnToVerse: boolean) => {
    selectionOrigin.current = returnToVerse ? { at, bible, bookId } : null;
  }, [bible, bookId]);
  const clear = useCallback(() => {
    selectionOrigin.current = null;
    // The hint for choosing a passage goes with that choice: it must not stand over the analysis screen.
    if (purposeRef.current !== 'copy') toast.dismiss(PASSAGE_HINT);
    forgetPull();
    publishChoice(null);
    setPurpose('copy');
    setAsParagraph(undefined);
  }, [forgetPull, publishChoice]);
  const cancelSelection = useCallback(() => {
    const origin = selectionOrigin.current;
    clear();
    if (!origin || origin.bookId !== bookId || origin.bible !== bible) return;
    const opener = textRef.current?.querySelector<HTMLElement>(`[data-verse="${verseKey(origin.at)}"] > [data-verse-menu]`);
    if (opener?.isConnected && isAvailableFocusTarget(opener)) opener.focus();
  }, [bible, bookId, clear, textRef]);
  const actedRef = useRef(onActed);
  actedRef.current = onActed;
  const acted = useCallback((verses: VerseAt[]) => actedRef.current?.(verses), []);
  // Pointer and keyboard doors share the same row snapshot and menu state.
  const openMenu = useCallback((at: VerseAt, row: HTMLElement, pointer?: Pick<VerseMenuAt, 'x' | 'y' | 'touch' | 'held'>, keyboard = false) => {
    if (!enabled) return;
    const box = row.getBoundingClientRect();
    const position = pointer ?? { x: box.left + Math.min(24, box.width / 2), y: box.top + Math.min(24, box.height / 2), touch: false, held: false };
    const opener = row.querySelector<HTMLElement>('[data-verse-menu]') ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setMenu({ chapter: at.chapter, verse: at.verse, ...position, keyboard, opener, row: { top: box.top, left: box.left, width: box.width, height: box.height } });
    acted([{ chapter: at.chapter, verse: at.verse }]);
  }, [acted, enabled]);
  /**
   * The menu of the verses chosen, opened over one of the rows (a right button while choosing): it acts on all of them,
   * whichever verse was pressed — one outside the choice too, so a stray press never lets a choice go. The verses are
   * taken as they stand now.
   */
  const openChosenMenu = useCallback((at: VerseAt, row: HTMLElement, pointer?: Pick<VerseMenuAt, 'x' | 'y' | 'touch' | 'held' | 'afterPull'>, keyboard = false) => {
    // A Pencil's hold with a tool in hand chooses all the same (`VerseHoldSurface`): its menu comes with it.
    const chosen = pickedRef.current;
    if (!chosen?.length) return;
    const box = row.getBoundingClientRect();
    const position = pointer ?? { x: box.left + Math.min(24, box.width / 2), y: box.top + Math.min(24, box.height / 2), touch: false, held: false };
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMenu({ chapter: at.chapter, verse: at.verse, ...position, keyboard, opener, row: { top: box.top, left: box.left, width: box.width, height: box.height }, chosen: [...chosen] });
    // Nothing goes on the trail for a look at the menu: a hold reopens it as often as the person likes, and the trail and
    // Back would fill with the same verses (Codex review r2, 2026-12-14). The choice's first verse went there when it began,
    // and what the menu does — copy, send, write — puts its verses there.
  }, []);
  // The choice changed under its menu — a copy that answered late let it go, a grip still held moved it: the menu goes,
  // so it never acts on verses no longer chosen (Codex review, 2026-12-14). A menu opened by the very press that chose
  // (a hold) holds the choice as it is and stays.
  useEffect(() => {
    const now = new Set((picked ?? []).map(verseKey));
    setMenu((open) => (open?.chosen && (open.chosen.length !== now.size || open.chosen.some((at) => !now.has(verseKey(at)))) ? null : open));
  }, [picked]);
  const done = useCallback(() => {
    setMenu(null);
    clear();
  }, [clear]);
  // Another book or Bible, or a tool taken in hand: nothing stays chosen.
  useEffect(done, [bible, bookId, done]);
  useEffect(() => { if (!enabled) done(); }, [enabled, done]);

  const wordsOf = useCallback((at: VerseAt) => {
    const raw = text?.chapters[at.chapter - 1]?.[at.verse - 1];
    return raw ? verseWords(raw) : '';
  }, [text]);
  const chapterLength = useCallback((chapter: number) => text?.chapters[chapter - 1]?.length, [text]);
  const textOf = useCallback(
    (verses: VerseAt[], chosen: CopyFormat) => verseCopyText(verses.map((at) => ({ ...at, words: wordsOf(at) })), chosen, names, chapterLength),
    [chapterLength, names, wordsOf]
  );
  const placeOf = useCallback((verses: VerseAt[]) => copiedPlace(names.book, verses), [names.book]);
  /**
   * The verses as one passage, when they make one — the one rule for every door that writes on verses in a row (a comment,
   * a paragraph, an analysis, the word for the occasion): the bar and the menu alike. Verses with a gap make none: no
   * door fills the gap for them (the owner, 2026-12-14: «не подменяй несмежный выбор непрерывным»).
   */
  const runOf = useCallback((verses: readonly VerseAt[]): PickedPassage | null => (
    text && verses.length && inOneRun(text, verses) ? pickedPassage(text, [...verses]) : null
  ), [text]);
  /** The verse as the interface names it, for its menu. */
  const labelOf = useCallback((at: VerseAt) => `${getLocalizedAbbrev(bookId, locale)} ${at.chapter}:${at.verse}`, [bookId, locale]);

  // Expose the reader capability; each row owns space for its visible keyboard button. While verses are chosen to copy, the
  // button is the keyboard's way to their menu — the bar's place since it went (Codex review r2, 2026-12-14): that menu then
  // offers to add or take off the verse whose button it is.
  const ribbonMenu = useMemo<RibbonVerseMenu>(() => ({
    enabled,
    label: (chapter, verse) => t('bible.copy.menu', { place: labelOf({ chapter, verse }) }),
    open: (chapter, verse, row, keyboard) => (pickedRef.current && purposeRef.current === 'copy'
      ? openChosenMenu({ chapter, verse }, row, undefined, true)
      : openMenu({ chapter, verse }, row, undefined, keyboard)),
  }), [enabled, labelOf, openChosenMenu, openMenu, t]);

  // The choice as it is now: a copy or a send that answers late lets go only the choice it was made from.
  const clearIfStill = useCallback((from: VerseAt[] | null) => {
    if (pickedRef.current === from) clear();
  }, [clear]);

  // The menu goes at the press; the verses chosen stay until the clipboard took them, so a failed copy can be tried
  // again — and a copy still under way never closes a menu opened after it.
  const copy = useCallback(async (verses: VerseAt[], chosen: CopyFormat) => {
    const from = pickedRef.current;
    setMenu(null);
    // The act is the press: a clipboard that answers late must not put these verses after a newer act.
    acted(verses);
    try {
      await copyPlainText(textOf(verses, chosen));
      toast.success(t('bible.copy.copied', { place: placeOf(verses) }));
      clearIfStill(from);
    } catch {
      toast.error(t('bible.copy.failed'));
    }
  }, [acted, clearIfStill, placeOf, t, textOf]);

  // The system's share window must be asked for in the press itself: nothing awaited before it.
  const share = useCallback(async (verses: VerseAt[], chosen: CopyFormat) => {
    const from = pickedRef.current;
    const sending = navigator.share({ text: textOf(verses, chosen) });
    setMenu(null);
    acted(verses);
    try {
      await sending;
      clearIfStill(from);
    } catch (error) {
      if ((error as { name?: string } | null)?.name !== 'AbortError') toast.error(t('bible.copy.shareFailed'));
    }
  }, [acted, clearIfStill, t, textOf]);

  // The choice started on a verse — by a hold, or the menu's «Выбрать несколько» — is an act on it: the verse goes on the
  // trail, as its menu opened did before a hold chose (case 2026-11-06-comment-paragraph). How to add more is said in the
  // bar, under the place, while one verse is chosen (`byTouch` picks the words): a toast said it at every hold, over the
  // phone's header and the verse just chosen, and stayed over the window opened from the bar (visual pass, 2026-11-07).
  const [byTouch, setByTouch] = useState(false);
  const startPicking = useCallback((at: VerseAt, touch: boolean, returnToVerse = false) => {
    rememberSelectionOrigin(at, returnToVerse);
    setMenu(null);
    forgetPull();
    publishChoice([at]);
    setPurpose('copy');
    setAsParagraph(undefined);
    setByTouch(touch);
    acted([{ chapter: at.chapter, verse: at.verse }]);
  }, [acted, forgetPull, publishChoice, rememberSelectionOrigin]);
  const limitRef = useRef(limitComment);
  limitRef.current = limitComment;
  // What the comment whose verses are chosen is, as its window says now — handed to the paragraphs' rule, which is a
  // paragraph's alone (`useCommentLimit`): a new comment stretched over a paragraph took that paragraph whole, a written one
  // switched to a paragraph kept none (Codex review of the visual pass, 2026-11-07).
  const commentKindRef = useRef<boolean | undefined>(undefined);
  /**
   * Verses for an analysis or a comment, starting with this one (the verse menu's «Разобрать отрывок», «Комментарий»), or
   * all of an analysis's or a comment's own to change its ends.
   */
  const startPassage = useCallback((at: VerseAt, { to, purpose: forWhat = 'analysis', asParagraph, returnToVerse = false }: PassageStart = {}) => {
    rememberSelectionOrigin(at, returnToVerse);
    forgetPull();
    commentKindRef.current = asParagraph;
    setAsParagraph(forWhat === 'comment' ? asParagraph : undefined);
    setMenu(null);
    publishChoice(to && text ? versesBetween(text, at, to) : [at]);
    setPurpose(forWhat);
    toast(t(forWhat === 'comment' && asParagraph ? PARAGRAPH_HINT : PASSAGE_HINTS[forWhat]), { id: PASSAGE_HINT });
  }, [forgetPull, publishChoice, rememberSelectionOrigin, t, text]);
  /**
   * A grip pulled while the menu of the verses chosen is open (the owner, 2026-12-18: the grips pulled at once, the menu open —
   * «а», as the system's own menu steps aside for its selection handles): the menu goes for the pull and comes back at its
   * lift, beside the pointer, for the verses chosen then. A pull the browser broke off brings no menu back.
   */
  const menuAfterPull = useRef<{ touch: boolean } | null>(null);
  const menuNow = useRef<VerseMenuAt | null>(null);
  useLayoutEffect(() => { menuNow.current = menu; });
  /**
   * A grip let go: the pull goes into the report as one line, and the click the browser may send after the lift is its
   * own; a pull the browser broke off sends none.
   */
  const pullEnded = useCallback((liftTime: number | null, lift?: { at: VerseAt; x: number; y: number }) => {
    const pull = pulling.current;
    pulling.current = null;
    if (pull?.last && text) recordPick(text, `pull-${pull.last.end}`, pull.start, pull.last.verses, Number.POSITIVE_INFINITY);
    pullClick.current = liftTime !== null && textPressedAt.current < pullStartedAt.current
      ? { liftTime, handledAt: performance.now() }
      : null;
    const back = menuAfterPull.current;
    menuAfterPull.current = null;
    const row = back && liftTime !== null && lift ? textRef.current?.querySelector<HTMLElement>(`[data-verse="${verseKey(lift.at)}"]`) : null;
    if (back && lift && row) openChosenMenu(lift.at, row, { x: lift.x, y: lift.y, touch: back.touch, held: false, afterPull: performance.now() });
  }, [openChosenMenu, text, textRef]);
  /** A grip taken: the pull starts — and the menu of the verses chosen, open, steps aside until its lift. */
  const pullStarted = useCallback(() => {
    pullStartedAt.current = performance.now();
    pulling.current = { start: pickedRef.current ?? [], edits: new Map(), last: null };
    const open = menuNow.current;
    menuAfterPull.current = open?.chosen ? { touch: open.touch } : null;
    if (open?.chosen) setMenu(null);
  }, []);
  const isPulling = useCallback(() => pulling.current !== null, []);
  /** A new press or a key on the text: no click after it is a pull's. */
  const forgetPullClick = useCallback(() => {
    pullClick.current = null;
    textPressedAt.current = performance.now();
  }, []);
  /**
   * Whether this click is the one a grip's pull sends after the lift: the first click on the text since the pull was let
   * go, before any new press or key there (each ends the wait — `forgetPullClick`); it then presses nothing. Use the time
   * the event occurred, without matching pointer IDs: Safari on the owner's iPad sent it 39 ms after the lift naming another pointer
   * (technical report, 01.11), and a click a browser makes up need not count its clicks either.
   */
  const takesPullClick = useCallback((onVerse: boolean, clickTime: number) => {
    const pending = pullClick.current;
    if (!pending) return false;
    const since = clickTime - pending.liftTime;
    if (since < 0) return false;
    pullClick.current = null;
    if (since > PULL_CLICK_MS) return false;
    if (onVerse) recordDiagnostic('verse-pick', { source: 'click', result: 'taken-by-pull', elapsedMs: since });
    return true;
  }, []);
  // A passage stays one piece: a press below or above stretches it, an end verse comes off, one in the middle brings the
  // nearer end to it; a comment's keeps the paragraphs' rule too.
  const stretch = useCallback((at: VerseAt, by: 'press' | 'hold') => {
    if (!text) return;
    const before = pickedRef.current ?? [];
    const { verses, end } = stretchPassage(text, before, at);
    const limit = purposeRef.current === 'comment' ? limitRef.current : undefined;
    const kept = limit ? limit(verses, end, before, commentKindRef.current) : { verses };
    if (kept.said) toast(kept.said, { id: PASSAGE_LIMIT });
    recordPick(text, by, before, kept.verses, pullClick.current ? performance.now() - pullClick.current.handledAt : Number.POSITIVE_INFINITY);
    editChoice(kept.verses);
  }, [editChoice, text]);
  /**
   * A grip of a piece of the choice pulled to a verse, or moved by an arrow (`PassageGrips`): that end of the piece moves —
   * past the piece's other end the piece flips — or joins a neighbour. Explicit choices made during a pull stay in place.
   * One rule for every choice: a copy's, an analysis's, a comment's,
   * which keeps the paragraphs' rule besides. No piece named — the whole choice is one.
   */
  const moveEnd = useCallback((end: 'first' | 'last', at: VerseAt, by: 'pull' | 'arrow' = 'pull', piece?: ChosenPiece) => {
    const before = pickedRef.current ?? [];
    if (!text || !before.length) return;
    const pull = by === 'pull' ? pulling.current : null;
    if (by === 'pull' && !pull) return;
    const from = pull?.start ?? before;
    const whole = piece ? null : pickedPassage(text, from);
    const span = piece ?? (whole ? { first: { chapter: whole.chapter, verse: whole.fromVerse }, last: { chapter: whole.toChapter, verse: whole.toVerse } } : null);
    if (!span) return;
    const { verses, moved } = pulledPiece(text, from, span, end, at, pull?.edits);
    const limit = purposeRef.current === 'comment' ? limitRef.current : undefined;
    const kept = limit ? limit(verses, moved, before, commentKindRef.current) : { verses };
    if (kept.said) toast(kept.said, { id: PASSAGE_LIMIT });
    // A pull goes into the report once, when it is let go; an arrow at once.
    if (pull) {
      pull.last = { end, verses: kept.verses };
      publishChoice(kept.verses);
    } else {
      recordPick(text, `${by}-${end}`, before, kept.verses, Number.POSITIVE_INFINITY);
      editChoice(kept.verses);
    }
  }, [editChoice, publishChoice, text]);
  const toggle = useCallback((at: VerseAt) => {
    if (purposeRef.current !== 'copy') { stretch(at, 'press'); return; }
    const chosen = pickedRef.current ?? [];
    const rest = chosen.filter((verse) => verseKey(verse) !== verseKey(at));
    const next = rest.length === chosen.length ? [...rest, at] : rest;
    editChoice(next.length ? next : null);
  }, [editChoice, stretch]);
  /** From the chosen verse nearest to this one, to this one: a passage. */
  const rangeTo = useCallback((at: VerseAt) => {
    if (purposeRef.current !== 'copy') { stretch(at, 'hold'); return; }
    const chosen = pickedRef.current ?? [];
    if (!chosen.length || !text) { editChoice([at]); return; }
    const target = bookIndex(text, at);
    const near = chosen.reduce((best, verse) => (Math.abs(bookIndex(text, verse) - target) < Math.abs(bookIndex(text, best) - target) ? verse : best), chosen[0]);
    const added = bookIndex(text, near) < target ? versesBetween(text, near, at) : versesBetween(text, at, near);
    const keys = new Set(chosen.map(verseKey));
    const more = added.filter((verse) => !keys.has(verseKey(verse)));
    // Nothing new (a hold on a verse already chosen): the choice stays the very one it was, so a copy under way still lets it
    // go when it answers (Codex review r2).
    if (!more.length) return;
    editChoice([...chosen, ...more]);
  }, [editChoice, stretch, text]);
  /** How many links the verse's menu offers: null — the verse has none. */
  const linksOf = useCallback((at: VerseAt) => {
    const count = crossRefs?.counts.get(verseKey(at));
    if (!crossRefs || !count || count.total === 0) return null;
    return crossRefs.mode === 'all' ? count.total : count.main;
  }, [crossRefs]);
  const openLinks = useCallback((at: VerseAt) => {
    setMenu(null);
    crossRefs?.onOpen(at.chapter, at.verse);
  }, [crossRefs]);

  // The lights on the rows: the verses chosen, and the one held or whose menu is open — a menu of the verses chosen lights
  // none of its own: they are lit already.
  // A verse already chosen keeps the chosen light while it is held: the paler held light over it turned bright again at the
  // lift, and the owner's iPad read that as a blink (2026-12-18).
  const heldAt = held ?? (menu && !menu.chosen ? menu : null);
  const heldKey = heldAt && !(picked ?? []).some((one) => verseKey(one) === verseKey(heldAt)) ? verseKey(heldAt) : null;
  useEffect(() => {
    setOnRows(textRef.current, VERSE_CHOSEN_ATTRIBUTE, new Set((picked ?? previewed ?? []).map(verseKey)));
  }, [picked, previewed, drawn, text, textRef]);
  useEffect(() => {
    setOnRows(textRef.current, VERSE_HELD_ATTRIBUTE, new Set(heldKey ? [heldKey] : []));
  }, [heldKey, drawn, text, textRef]);

  // Match menu accessibility state without redrawing the book for each menu action.
  useEffect(() => {
    for (const button of textRef.current?.querySelectorAll('[data-verse-menu]') ?? []) {
      const row = button.closest('[data-verse]');
      button.setAttribute('aria-expanded', String(Boolean(menu && !menu.chosen && row?.getAttribute('data-verse') === verseKey(menu))));
    }
  }, [menu, drawn, text, textRef]);

  // Escape lets the choice go, unless a window above it takes the key.
  const choosing = picked !== null;
  useLayoutEffect(() => {
    if (!choosing) selectionOrigin.current = null;
  }, [choosing]);
  useEffect(() => {
    if (!choosing) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || hasOpenLayer()) return;
      const active = document.activeElement;
      if (active === document.body || textRef.current?.contains(active) || active?.closest('[data-verse-bar]')) {
        cancelSelection();
      } else {
        clear();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [cancelSelection, choosing, clear, textRef]);

  // A selection copied by the system (⌘C, Ctrl+C, the browser's Copy): the words without the numbers and chips
  // drawn among them, with the place and the Bible.
  const copyRef = useRef({ names, chapterLength, t });
  copyRef.current = { names, chapterLength, t };
  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      const root = textRef.current;
      const selection = window.getSelection();
      if (!root || !event.clipboardData || event.defaultPrevented || !selection || selection.isCollapsed || selection.rangeCount === 0) return;
      // A field being typed in keeps its own selection apart from the page's (Firefox): its copy is its own.
      if (isTypingIn(document.activeElement)) return;
      const range = selection.getRangeAt(0);
      if (!root.contains(range.commonAncestorContainer)) return;
      const verses = selectedVerses(root, range);
      if (!verses.length) return;
      const now = copyRef.current;
      event.preventDefault();
      event.clipboardData.setData('text/plain', verseCopyText(verses, DEFAULT_COPY_FORMAT, now.names, now.chapterLength));
      toast.success(now.t('bible.copy.copiedWithPlace', { place: copiedPlace(now.names.book, verses) }));
      actedRef.current?.(verses);
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  }, [textRef]);

  return {
    enabled,
    ribbonMenu,
    menu, openMenu, openChosenMenu, closeMenu: useCallback(() => setMenu(null), []),
    hold: setHeld,
    picked, previewed, preview: setPreviewed, picking: choosing, byTouch, startPicking, toggle, rangeTo, clear, cancelSelection,
    purpose, asParagraph, startPassage, moveEnd, pullStarted, pullEnded, isPulling, takesPullClick, forgetPullClick, passage: purpose !== 'copy' && picked && text ? pickedPassage(text, picked) : null,
    copy, share, canShare,
    wordsOf, labelOf, placeOf, runOf, linksOf, openLinks,
  };
}

export type VerseCopy = ReturnType<typeof useVerseCopy>;
