'use client';

import { PencilSquareIcon } from '@heroicons/react/24/outline';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { BookNavigator } from '@/components/bible/BiblePicker';
import { useBookTexts } from '@/components/bible/useBookTexts';
import { VerseRuler } from '@/components/bible/VerseRuler';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { resolveAppLocale, type AppLocale } from '@/utils/appLocale';
import { isBibleId, type BibleId } from '@/utils/bibles';
import { verseWords, type BookText } from '@/utils/bibleText';
import { placeLine, placeShown } from '@/utils/placeText';
import { chaptersAround, movedReference, passageReference } from '@/utils/scriptureNeighbours';
import { passagesIn, referenceBibleFor, sameScriptureReference, scriptureReferencesOverlap, versesHeldIn, withStoredBible } from '@/utils/scriptureReferenceNumbering';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import type { ScriptureReference, StudyNote } from '@/models/models';
import type { PickedPassage } from '@/utils/passagePick';

/** A place of one book a comment can stand on: a verse, or a whole chapter when `verse` is absent. */
export type CommentSpot = { book: string; chapter: number; verse?: number };

/** The verses an end was moved to, as the paragraphs' rule lets them stand, and what is said when it changed them. */
export type FitVerses = (asked: { book: string; bible: BibleId; passage: PickedPassage }, end: 'first' | 'last', before: PickedPassage) => { passage: PickedPassage; said?: string };

const sameSpot = (a: CommentSpot, b: CommentSpot) => a.book === b.book && a.chapter === b.chapter && a.verse === b.verse;

/** The place a reference stands on in its first chapter: a verse, or the chapter when it has none. */
const spotOf = (ref: ScriptureReference): CommentSpot => ({ book: ref.book, chapter: ref.chapter ?? 1, ...(ref.fromVerse !== undefined ? { verse: ref.fromVerse } : {}) });
/**
 * Where a place stands in another Bible's numbers — where it begins there: the list marks «here» in the numbers it counts
 * in (Codex review r3: verses chosen again in the reader's Bible, it marked the row of the old ones — King James 10:1 for
 * Synodal 9:22).
 */
const firstPieceIn = (ref: ScriptureReference, bible: BibleId): ScriptureReference => {
  if (ref.bible === bible) return ref;
  const [first] = passagesIn(ref, bible);
  return first ? { ...ref, bible, chapter: first.chapter, fromVerse: first.fromVerse } : ref;
};

/**
 * WHERE A COMMENT STANDS AND WHERE IT MOVES (case 2026-10-12-block-diagram; the owner, 2026-10-28): its place in the Bible
 * of the screen under the window, the place chosen to move it to until «Готово», the list of places around it, and the
 * words under the title, which follow the place. The window asks it and writes `moved` on save; nothing here is stored.
 */
export function useCommentPlace({ standing, newPlace, choosesOwn, restoreOwn, bible, placeOf, context, openingPlace, notes, ownId, fitVerses, draftPlace }: {
  /** The reference the comment stands on: a written one's first, a new one's own. */
  standing: ScriptureReference | undefined;
  /** A new comment's own place (null while not chosen); undefined for a written one. */
  newPlace: ScriptureReference | null | undefined;
  /** The window chooses a new comment's place its own way (Studies): no move here, and it brings a kept place back itself. */
  choosesOwn: boolean;
  /** With `choosesOwn`: how that window takes a place brought back with the words. */
  restoreOwn?: (reference: ScriptureReference) => void;
  /** The Bible the screen under the window reads; a place with no Bible of its own is counted in it. By default, the interface's. */
  bible?: BibleId;
  /** How that screen names a place, in the Bible it is handed — the screen's own; by default as Studies name it. */
  placeOf?: (reference: ScriptureReference, bible: BibleId) => string;
  /** The words of the place it stands on, as that screen gave them. */
  context?: string;
  /** The exact occurrence opened on the screen, until the comment's place changes. */
  openingPlace?: string;
  /** Every study note: where other comments stand. */
  notes: readonly StudyNote[];
  /** The comment itself, not counted as another one at its place. */
  ownId?: string;
  /** The paragraphs' rule for an end moved on the ruler (`CommentDialogProps.fitVerses`). */
  fitVerses?: FitVerses;
  /** The document session owns both the moved reference and the command that saves it. */
  draftPlace?: { moved: ScriptureReference | null; homeChanged?: boolean; change: (reference: ScriptureReference | null) => void };
}) {
  const { t, language } = useTranslation();
  const locale = resolveAppLocale(language);
  const screenBible = bible ?? referenceBibleFor(locale);
  /*
   * A COMMENT MOVES IN THE BIBLE IT WAS WRITTEN IN. Read in another Bible, a place loses what it is: Synodal Psalms 114 and
   * 115 are both King James 116, Synodal Psalm 9 is King James 9–10, Synodal Psalm 9:20–25 runs over a chapter's edge
   * there. Three rounds of review found moves lost or reshaped by such readings (Codex review, 2026-10-28), so the list, the
   * reader's window and a save count in the comment's own Bible — the one the person reads, but for a translation switched
   * since — and the place under the title is shown in the screen's Bible: its name and its words (`placeShown`; the owner,
   * 2026-11-11 — as the verse window, a place is numbered as the words beside it number it).
   */
  const home = standing?.chapter !== undefined ? withStoredBible(standing, locale) : null;
  const onChapter = home !== null && home.fromVerse === undefined;
  const spotIn = (ref: ScriptureReference): CommentSpot => (onChapter ? { book: ref.book, chapter: ref.chapter ?? 1 } : spotOf(ref));
  // Where it moves on «Готово», exactly as chosen or brought back — what is saved; null — it stays.
  const [localMoved, setLocalMoved] = useState<ScriptureReference | null>(null);
  // The verses under the finger on the ruler: shown at once, and written to the draft when let go of.
  const [pulled, setPulled] = useState<ScriptureReference | null>(null);
  // Why the rule let the end stand elsewhere than pulled, with the passage it was said of: another passage, and it is past.
  const [fitted, setFitted] = useState<{ said: string; passage: string } | null>(null);
  const kept = draftPlace ? draftPlace.moved : localMoved;
  // Back at its own place, read in the Bible the choice was made in. Read in one common Bible two places may fall together —
  // Synodal Psalm 12:1 and 12:1–2 are both King James 13:1 — and a real change was dropped (Codex review, 2026-12-25).
  const isHome = (ref: ScriptureReference) => home !== null && sameScriptureReference(ref, home, isBibleId(ref.bible) ? ref.bible : screenBible);
  const moved = pulled ? (isHome(pulled) ? null : pulled) : kept;
  const setMoved = (reference: ScriptureReference | null) => {
    setPulled(null);
    (draftPlace?.change ?? setLocalMoved)(reference);
  };
  // When the saved reference changes, name its new place instead of the reader's initial occurrence.
  const namesStoredPlace = draftPlace?.homeChanged;
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLDivElement | null>(null);
  const here = moved ?? home;
  // Counted in the Bible of the place it stands at now: verses chosen again in the reader are the reader's (Codex review r3:
  // Synodal Psalm 9:38–10:2 chosen, then moved by the list in the King James numbering, went to one verse).
  const placeBible: BibleId = here && isBibleId(here.bible) ? here.bible : screenBible;
  const texts = useBookTexts(here && (open || moved || namesStoredPlace) ? [here.book] : [], placeBible);
  const text = here ? texts.get(here.book) ?? null : null;
  // The place under the title and its words, in the Bible the screen shows: its text too, where the comment counts in another.
  const named = moved ?? (namesStoredPlace || open ? home : null);
  const renamed = moved ?? (namesStoredPlace ? home : null);
  const screenTexts = useBookTexts(named && screenBible !== placeBible ? [named.book] : [], screenBible);
  const screenText = named ? (screenBible === placeBible ? texts : screenTexts).get(named.book) : undefined;
  const shownOf = (ref: ScriptureReference) => placeShown(ref, screenBible, { text: screenText, locale, name: placeOf });
  const labelOf = (ref: ScriptureReference) => shownOf(ref).name;

  const moveTo = (ref: ScriptureReference) => setMoved(isHome(ref) ? null : ref);
  /**
   * Moves it to a place, covering what it covers now — the verses chosen again in this window too (Codex review r2: the
   * list moved the comment as it was written, and a 1:16–18 just chosen went to 1:19 alone); its own place is no move.
   */
  const placeAt = (spot: CommentSpot) => {
    if (!here) return;
    moveTo(movedReference(here, placeBible, spot.book, { chapter: spot.chapter, verse: onChapter ? undefined : spot.verse }));
  };
  /** A place chosen in the list or the reader's window: moved there, the list closed, the focus back on its button. */
  const pick = (spot: CommentSpot) => {
    placeAt(spot);
    // The verses' ruler stays, standing at the new place: its ends may be changed there at once.
    if (onChapter) setOpen(false);
    buttonRef.current?.querySelector('button')?.focus();
  };
  // Another comment stands there: a verse — a comment on that verse; a chapter — one on that whole chapter. Remembered by
  // verse: the ruler asks for every verse in sight at each move of the finger.
  const book = here?.book;
  const taken = useMemo(() => {
    const others = notes.filter((other) => other.type === 'comment' && other.id !== ownId).flatMap((other) => other.scriptureRefs.filter((ref) => ref.book === book));
    const answers = new Map<string, boolean>();
    return (spot: CommentSpot, countedIn: BibleId = placeBible) => {
      const key = JSON.stringify([countedIn, spot.book, spot.chapter, spot.verse]);
      const known = answers.get(key);
      if (known !== undefined) return known;
      const there = { bible: countedIn, book: spot.book, chapter: spot.chapter, ...(spot.verse !== undefined ? { fromVerse: spot.verse } : {}) };
      const answer = others.some((ref) => (ref.fromVerse !== undefined) === (spot.verse !== undefined) && scriptureReferencesOverlap(ref, there));
      answers.set(key, answer);
      return answer;
    };
  }, [notes, ownId, placeBible, book]);
  // The words under the title follow the place the window names, in the same Bible: the verse says its own, a chapter says it
  // is whole.
  const wordsOf = (ref: ScriptureReference) => {
    const shown = shownOf(ref);
    if (onChapter || ref.fromVerse === undefined) {
      const chapters = ref.toChapter !== undefined && ref.toChapter > (ref.chapter ?? 0);
      return t(chapters ? 'comment.wholeChapters' : 'comment.wholeChapter', { place: shown.name });
    }
    return placeLine(shown.verses);
  };
  // A screen that says how it names places has the window name its own — every piece of it, where its Bible parts it
  // (Codex review r4, 2026-10-28) — and so does the window that took another device's place.
  const homeLabel = (place: string) => ((namesStoredPlace || placeOf) && home ? labelOf(home) : place);

  // A new comment keeps the place it is written to; a written one, only a place it is moving to.
  const keptPlace = newPlace !== undefined ? moved ?? newPlace : moved;
  const waits = (kept: ScriptureReference | null | undefined) => !choosesOwn && Boolean(kept) && !(keptPlace && sameScriptureReference(kept!, keptPlace));
  const list = here && home ? {
    bible: placeBible, locale, at: spotIn(here), home: spotIn(firstPieceIn(home, placeBible)), text, taken, onPick: pick, onHide: () => setOpen(false),
    // Its numbers are the comment's own Bible's: said where the screen reads another.
    writtenIn: placeBible !== screenBible ? placeBible : undefined,
  } : null;

  // On verses: the passage as it stands on the ruler, its first verse to its last in the Bible it is counted in.
  // Counted as the title and the text behind the window count it: a King James place read in the Synodal stands on the
  // Synodal's numbers, and moved there it is written in them, as verses chosen in the text are. Where it is not one run in
  // that Bible, its own numbers stay, and the panel says whose they are.
  const onScreen = here && !onChapter ? passagesIn(here, screenBible) : [];
  // Under the finger the numbers never change: shortened, a place may become one run here in the middle of a pull.
  const readsAsOne = onScreen.length === 1 && onScreen[0].fromVerse !== undefined;
  const settledBible = readsAsOne ? screenBible : placeBible;
  const rulerBible = pulled && isBibleId(pulled.bible) ? pulled.bible : settledBible;
  const held = here && !onChapter ? versesHeldIn(here, rulerBible) : [];
  const from = held[0];
  const to = held[held.length - 1];
  const passage: PickedPassage | null = from && to ? { chapter: from.chapter, fromVerse: from.verse, toChapter: to.chapter, toVerse: to.verse } : null;
  const ruler = list && here && passage ? {
    bible: rulerBible, book: here.book, count: held.length, passage,
    marked: (at: { chapter: number; verse: number }) => taken({ book: here.book, ...at }, rulerBible),
    writtenIn: rulerBible !== screenBible ? rulerBible : undefined,
    said: fitted?.passage === JSON.stringify(passage) ? fitted.said : null,
    fit: fitVerses && ((asked: PickedPassage, end: 'first' | 'last', before: PickedPassage) => {
      const answer = fitVerses({ book: here.book, bible: rulerBible, passage: asked }, end, before);
      setFitted(answer.said ? { said: answer.said, passage: JSON.stringify(answer.passage) } : null);
      return answer.passage;
    }),
    onPull: (passage: PickedPassage) => setPulled(passageReference(passage, here.book, rulerBible, here.id)),
    // Let go of where it was taken: the reference stays as written, not written anew in other numbers.
    onChange: (passage: PickedPassage | null) => (passage ? moveTo(passageReference(passage, here.book, rulerBible, here.id)) : setPulled(null)),
  } : null;
  // The words of its two ends, each to be shown on lines of its own while the passage changes; the text not here yet — none.
  const ends = () => {
    const verses = here && !onChapter ? shownOf(here).verses : [];
    return verses.length ? { first: verses[0].words, last: verses.length > 1 ? verses[verses.length - 1].words : null } : null;
  };

  return {
    labelOf,
    moved,
    keptPlace,
    /** The button beside the place shows where the window shows a place and does not choose it its own way. */
    movable: Boolean(list) && !choosesOwn,
    /** Where it stood when the window opened, or the other device's place taken since: «Было у …». */
    homeLabel,
    /** The place the title names: the one moved to, else where it stands. */
    shown: (place: string) => {
      if (moved) return labelOf(moved);
      if (!namesStoredPlace && openingPlace !== undefined) return openingPlace;
      return homeLabel(place);
    },
    /** A place kept on the device that differs from the one held now: it waits to be brought back with the words. */
    waits,
    /** The place an offer of words from last time brings back, named; null where it brings none. */
    offered: (kept: ScriptureReference | null | undefined) => (kept && (choosesOwn || waits(kept)) ? labelOf(kept) : null),
    /**
     * What a save of a written comment writes for its place: moving changes its first reference, any others stay; the list
     * the window opened with is the baseline — the very list read, so a reference given its Bible on reading compares as stored.
     */
    write: (openedRefs: ScriptureReference[]) => (moved
      ? { updates: { scriptureRefs: [moved, ...openedRefs.slice(1)] }, baseline: { scriptureRefs: openedRefs } }
      : { updates: {}, baseline: {} }),
    open,
    buttonRef,
    toggle: () => setOpen((now) => !now),
    putBack: () => setMoved(null),
    /** A place a draft kept, brought back with the words as it was chosen; the window choosing its own place takes it its own way. */
    bringBack: (ref: ScriptureReference, restoredHome?: ScriptureReference | null) => {
      if (choosesOwn) { restoreOwn?.(ref); return; }
      const origin = restoredHome === undefined ? home : restoredHome && withStoredBible(restoredHome, locale);
      setMoved(origin && sameScriptureReference(ref, origin) ? null : ref);
    },
    /** Where it stands now: the place moved to, else its own. */
    here,
    /** Moves it to a place chosen whole — its verses chosen again in the reader (phase 9); its own place is no move. */
    moveTo,
    /** The words under the title: of the place moved to or taken from another device, else as the screen gave them. */
    context: renamed ? wordsOf(renamed) : context,
    /** What the list of places is drawn with; null where the comment stands on no verse or chapter. */
    list,
    /** What the ruler of its verses is drawn with; null for a comment on whole chapters. */
    ruler,
    /** The verses are under the finger: what is shown is not in the draft yet. */
    pulling: pulled !== null,
    ends,
  };
}

const PLACE_BUTTON_CLASS = 'min-h-11 rounded-lg px-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 dark:text-indigo-300 dark:hover:bg-indigo-950/50';

/**
 * In the window's body: «Было у Ис 40:31 — перенесётся по «Готово»» with «Вернуть» once it is moved, and the words of the
 * place it stands on now. While its verses are on the ruler, the ruler says where it was, and the words keep one height —
 * two lines for each end — so the window does not jump under the finger.
 */
export function CommentPlaceShown({ where, place, busy, deciding, refusal }: {
  where: ReturnType<typeof useCommentPlace>;
  /** Where it stood when the window opened, as the screen under it names it. */
  place: string;
  busy: boolean;
  /** Words from last time wait for an answer: they may bring their own place back, so no place is chosen meanwhile. */
  deciding: boolean;
  /** Why it cannot be saved where it stands now — a paragraph across another; said while it can still be moved on. */
  refusal?: string | null;
}) {
  const { t } = useTranslation();
  const onRuler = where.movable && where.open && where.ruler && !deciding && !busy;
  const ends = onRuler ? where.ends() : null;
  if (onRuler) {
    // What the ruler has to say takes the words' own room, a line of each end left: the ruler never moves from the finger.
    const said = refusal ?? where.ruler?.said;
    const lines = said ? 'line-clamp-1' : 'line-clamp-2';
    return (
      <div className="h-[6.125rem] font-serif text-[15px] leading-relaxed text-gray-600 dark:text-gray-400" data-testid="comment-passage-ends">
        {said ? <p role="status" className="mb-1 line-clamp-2 font-sans text-sm font-medium leading-5 text-amber-800 dark:text-amber-300">{said}</p> : null}
        {ends ? <p className={lines}>{ends.first}</p> : <p className="line-clamp-4">{where.context}</p>}
        {ends?.last ? <p className={lines}>… {ends.last}</p> : null}
      </div>
    );
  }
  return (
    <>
      {where.moved ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600 dark:text-gray-300" data-testid="comment-moved">
          <span>{t('comment.movedFrom', { place: where.homeLabel(place) })}</span>
          <button type="button" onClick={where.putBack} disabled={busy} className="min-h-8 rounded-lg bg-indigo-50 px-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950">
            {t('comment.moveBack')}
          </button>
        </div>
      ) : null}
      {where.movable && where.open && where.list && !deciding && !busy ? <CommentPlaceList {...where.list} /> : null}
      {refusal ? <p role="status" className="text-sm font-medium text-amber-800 dark:text-amber-300">{refusal}</p> : null}
      {where.context ? <p className="font-serif text-[15px] leading-relaxed text-gray-600 dark:text-gray-400">{where.context}</p> : null}
    </>
  );
}

/**
 * WHAT THE PENCIL BESIDE THE PLACE OPENS, right under it (the owner, 2026-12-25: «сразу под местом, где нажал»): the ruler
 * of its verses. (For a comment on whole chapters it opens the chapters around, in the window's body.) The one door to its place: its verses chosen
 * in the text and another book or chapter are reached from here too.
 */
export function CommentPlacePanel({ where, place, onChooseVerses, versesRefusal }: {
  where: ReturnType<typeof useCommentPlace>;
  /** Where it stood when the window opened, as the screen under it names it. */
  place: string;
  /**
   * The reader's «Выбрать в тексте» (phase 9): the window steps aside and the verses are chosen again in the text — a
   * comment on one verse becomes a paragraph, and back. Given where it stands now and how to move it; absent where the
   * screen has no text to choose them in.
   */
  onChooseVerses?: (here: ScriptureReference, moveTo: (reference: ScriptureReference) => void) => void;
  /** Why its verses cannot be chosen there now — moved to another book, or not one run in this Bible. Null — they can. */
  versesRefusal?: (here: ScriptureReference) => string | null;
}) {
  const { t } = useTranslation();
  const wide = useMediaQuery('(min-width: 640px)', false);
  const { here, list, ruler } = where;
  if (!here || !list || !ruler) return null;
  const refused = onChooseVerses ? versesRefusal?.(here) ?? null : null;
  return (
    <div data-testid="comment-place-panel">
      <VerseRuler
        // Another place chosen by its book is another ruler.
        key={`${ruler.bible}:${ruler.book}`}
        bible={ruler.bible} book={ruler.book} passage={ruler.passage} cell={wide ? 34 : 28}
        marked={ruler.marked}
        fit={ruler.fit} onPull={ruler.onPull} onChange={ruler.onChange}
      />
      {ruler.writtenIn ? <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">{t('bible.writtenIn', { translation: t(`bible.translations.${ruler.writtenIn}.name`) })}</p> : null}
      {/* Two lines on a phone, one on a wider window, the same moved or not: nothing shifts under the finger. */}
      <div className="-mb-2 mt-1 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex min-h-11 items-center pl-2 text-sm text-gray-600 dark:text-gray-300">
        {where.moved ? (
          <span className="inline-flex items-center" data-testid="comment-moved">
            {t('comment.ruler.was', { place: where.homeLabel(place) })}
            <button type="button" onClick={where.putBack} className={PLACE_BUTTON_CLASS}>{t('comment.moveBack')}</button>
          </span>
        ) : <span className="tabular-nums">{t('bible.verseCount', { count: ruler.count })}</span>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-1">
        {refused ? (
          <p data-testid="comment-verses-why" className="w-full px-2 text-sm text-gray-600 dark:text-gray-400">{refused}</p>
        ) : onChooseVerses ? (
          <button type="button" onClick={() => onChooseVerses(here, where.moveTo)} data-testid="comment-choose-verses" className={PLACE_BUTTON_CLASS}>
            {t('comment.chooseInText')}
          </button>
        ) : null}
        <AnotherPlace {...list} className={PLACE_BUTTON_CLASS} />
      </div>
      </div>
    </div>
  );
}

/**
 * THE BUTTON BESIDE A COMMENT'S PLACE (the owner, 2026-10-28: placement A, «карандаш в квадрате»): the sign of «edit the
 * entry», not the reader's pencil of marks. Lit while what it opens is there.
 */
export function MovePlaceButton({ open, disabled, onToggle, verses }: { open: boolean; disabled?: boolean; onToggle: () => void; /** It opens the ruler of its verses, not the list of chapters. */ verses?: boolean }) {
  const { t } = useTranslation();
  const label = t(verses ? 'comment.changeVerses' : 'comment.move');
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-expanded={open}
      aria-label={label}
      title={label}
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition disabled:opacity-50 ${open
        ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
        : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200'}`}
    >
      <PencilSquareIcon className="h-[18px] w-[18px]" aria-hidden="true" />
    </button>
  );
}

type PlaceListProps = {
  /** The Bible the places are counted in and shown by. */
  bible: BibleId;
  /** The comment's own Bible, named where the screen under the window reads another. */
  writtenIn?: BibleId;
  locale: AppLocale;
  /** The place chosen now. */
  at: CommentSpot;
  /** Where the comment stands until «Готово». */
  home: CommentSpot;
  /** The text of `at`'s book, for what each place says; absent while it comes. */
  text: BookText | null;
  /** Whether another comment stands at this place. */
  taken: (spot: CommentSpot) => boolean;
  onPick: (spot: CommentSpot) => void;
  onHide: () => void;
};

/**
 * «Другое место…»: the reader's own window of books, chapters and verses, choosing instead of opening — «книгу, главу и
 * стих, клац-клац-клац» (the owner, 2026-10-28). The comment keeps its own length where it moves.
 */
function AnotherPlace({ bible, locale, at, text, onPick, className }: Pick<PlaceListProps, 'bible' | 'locale' | 'at' | 'text' | 'onPick'> & { className: string }) {
  const { t } = useTranslation();
  const wide = useMediaQuery('(min-width: 768px)', false);
  const [choosing, setChoosing] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const byChapter = at.verse === undefined;
  return (
    <>
      <button ref={buttonRef} type="button" aria-haspopup="dialog" aria-expanded={choosing} onClick={() => setChoosing(true)} className={className}>
        {t(byChapter ? 'comment.moveElsewhereChapter' : 'comment.moveElsewhere')}
      </button>
      {choosing ? (
        <BookNavigator
          start="books"
          bookId={at.book}
          bible={bible}
          currentChapter={at.chapter}
          currentVerse={at.verse ?? 1}
          text={text}
          locale={locale}
          wide={wide}
          anchorRef={buttonRef}
          choosing={byChapter ? 'chapter' : 'verse'}
          // One verse is chosen, the chapter shows it lit alone.
          chooseOne
          layerClassName="z-[120]"
          centered
          label={t('comment.moveElsewhereLabel')}
          actionLabel={t('comment.moveHere')}
          onClose={() => {
            setChoosing(false);
            buttonRef.current?.focus();
          }}
          onOpen={(book, place) => {
            setChoosing(false);
            onPick(byChapter ? { book, chapter: place.chapter } : { book, chapter: place.chapter, verse: place.verse });
          }}
        />
      ) : null}
    </>
  );
}

/**
 * THE CHAPTERS A COMMENT ON A CHAPTER MAY MOVE TO (case 2026-10-12-block-diagram; the owner, 2026-10-28: five up, five down):
 * the chapters around the one chosen now, with their first words. Where it stands and where another comment already is are
 * said on their rows. A comment on verses has the ruler instead (`CommentPlacePanel`).
 */
function CommentPlaceList({ bible, locale, at, home, text, taken, onPick, onHide, writtenIn }: PlaceListProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const atRef = useRef<HTMLButtonElement | null>(null);
  const rows = chaptersAround(bible, at.book, at.chapter).map((chapter) => {
    const raw = text?.chapters[chapter - 1]?.[0];
    return { spot: { book: at.book, chapter }, words: raw ? verseWords(raw) : '' };
  });

  // Opened with the chapter chosen now in the middle of the list: five above it are there to scroll to.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    const row = atRef.current;
    if (box && row) box.scrollTop = row.offsetTop - box.clientHeight / 2 + row.offsetHeight / 2;
  }, [at.book, at.chapter]);

  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900" data-testid="comment-place-list">
      <div className="flex items-center gap-2 border-b border-gray-100 py-1.5 pl-3 pr-1.5 dark:border-gray-800">
        <span className="flex-1 text-xs font-semibold text-gray-500 dark:text-gray-400">
          {t('comment.moveToChapter')}
          {writtenIn ? ` · ${t('bible.writtenIn', { translation: t(`bible.translations.${writtenIn}.name`) })}` : null}
        </span>
        <button type="button" onClick={onHide} className="min-h-8 rounded-lg px-2 text-sm font-semibold text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800">
          {t('comment.moveHide')}
        </button>
      </div>
      <div ref={scrollRef} className="relative max-h-72 overflow-y-auto">
        {rows.map(({ spot, words }) => {
          const current = sameSpot(spot, at);
          const note = sameSpot(spot, home) ? t('comment.placeHere') : taken(spot) ? t('comment.placeTaken') : '';
          return (
            <button
              key={spot.chapter}
              ref={current ? atRef : undefined}
              type="button"
              aria-current={current ? 'true' : undefined}
              onClick={() => onPick(spot)}
              className={`flex min-h-11 w-full items-center gap-2.5 border-b border-gray-100 px-3 text-left last:border-b-0 dark:border-gray-800 ${current
                ? 'bg-indigo-50 dark:bg-indigo-900/50'
                : 'hover:bg-gray-50 dark:hover:bg-gray-800/60'}`}
            >
              <span className={`shrink-0 text-xs font-bold tabular-nums ${NEUTRAL_CAPTION}`}>{t(at.book === 'Psalms' ? 'bible.psalm' : 'bible.chapter', { number: spot.chapter })}</span>
              <span className="min-w-0 flex-1 truncate font-serif text-sm text-gray-700 dark:text-gray-300">{words}</span>
              {note ? <span className="shrink-0 text-[11px] font-semibold text-gray-500 dark:text-gray-400">{note}</span> : null}
            </button>
          );
        })}
      </div>
      <AnotherPlace bible={bible} locale={locale} at={at} text={text} onPick={onPick}
        className="block min-h-11 w-full border-t border-gray-100 px-3 text-left text-sm font-semibold text-indigo-600 hover:bg-indigo-50 dark:border-gray-800 dark:text-indigo-300 dark:hover:bg-indigo-950/40" />
    </div>
  );
}
