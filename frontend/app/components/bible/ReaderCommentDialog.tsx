'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { CommentDialog, type CommentDialogProps, type CommentTarget } from '@/components/CommentDialog';
import { CommentIcon, ParagraphIcon } from '@/components/Icons';
import { getLocalizedAbbrev } from '@/utils/bibleBooks';
import { passageWords, type BookText } from '@/utils/bibleText';
import { newClientId } from '@/utils/clientId';
import { passageReference } from '@/utils/scriptureNeighbours';
import { passagesIn, samePassage, versesHeldIn, withStoredBible } from '@/utils/scriptureReferenceNumbering';
import { useTranslation } from '@locales/useTranslation';

import { paragraphName, paragraphPlaceRefusal, sayFit, type BookCommentLayout } from './commentParagraphPlacement';
import { fitCommentPassage, isParagraph, paragraphRefusal, versePosition, type LaidParagraph } from './commentParagraphs';
import { passageLabel, type CommentDoorKind, type MinePlace } from './useBookUsage';
import { pickedPassage, versesBetween } from './verseCopy/passagePick';
import { PassagePickBar } from './verseCopy/PassagePickBar';

import type { RibbonChapterComment } from './BookRibbon';
import type { VerseWriting } from './verseCopy/passageDoings';
import type { PickedPassage } from './verseCopy/passagePick';
import type { PassageLimit, VerseCopy } from './verseCopy/useVerseCopy';
import type { VerseComment } from './verseCopy/VerseMenu';
import type { ScriptureReference } from '@/models/models';
import type { FailureWords } from '@/utils/actionFailureMessage';
import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';
import type { Passage } from '@/utils/scriptureReferenceNumbering';

/**
 * A comment's place as the reader names its places — «Ис 41:2», in the Bible being read; every piece of it where a gap parts
 * it there: King James Romans 16 is Synodal 14:24–26 and 16 (Codex review r3–r4, 2026-10-28).
 */
export function readerPlaceName(reference: ScriptureReference, bible: BibleId, locale: AppLocale): string {
  const name = getLocalizedAbbrev(reference.book, locale);
  const [first, ...rest] = passagesIn(reference, bible);
  return first ? [passageLabel(name, first), ...rest.map((piece) => passageLabel('', piece).trim())].join(', ') : name;
}

/** The displayed occurrence that opened a written comment, scoped to its reader. */
type ReaderCommentOpening = { bookId: string; bible: BibleId; passage: Passage };
/**
 * What the reader asked to open: a comment already written, or a new one on a verse or a chapter — a new one written from
 * the chosen verses' bar knows what the person made it (`paragraph`, the owner, 2026-11-06).
 */
export type ReaderCommenting = ({ kind: 'edit'; id: string; opening?: ReaderCommentOpening } | { kind: 'new'; reference: ScriptureReference; paragraph?: boolean }) & { opener?: HTMLElement | null };

/** Display provenance stays in the reader: the comment's target remains its stored id. */
function editingComment(id: string, bookId: string, bible: BibleId, passage?: Passage, opener?: HTMLElement | null): ReaderCommenting {
  return { kind: 'edit', id, ...(passage ? { opening: { bookId, bible, passage } } : {}), ...(opener ? { opener } : {}) };
}

/**
 * THE COMMENT'S WINDOW OPENED FROM THE READER (case 2026-10-12-block-diagram, 3.2): names it by its place as the reader
 * numbers it — «Ис 40:31», «Ис 40–41» — and shows the verse's own words over the editor, or that it is on whole chapters.
 * And its verses: a new comment opens on its verse at once, a new paragraph's are chosen in the text first — the bar's
 * «Написать абзац» opens the window on them (the verse menu, 2026-11-12); verses chosen by a hold are written on from their
 * bar; a written one's are chosen again from its window («Изменить стихи»), the window stepping aside meanwhile with
 * everything typed in it, the bar's «Готово» bringing it back with the new place.
 */
export function ReaderCommentDialog(props: {
  commenting: ReaderCommenting | null;
  setCommenting: (commenting: ReaderCommenting) => void;
  text: BookText | null;
  bookId: string;
  bible: BibleId;
  locale: AppLocale;
  passageOf: (id: string) => Passage | undefined;
  onClose: () => void;
  /** A comment saved here, by id: the reader brings it into sight (`readerSight.ts`). */
  onSaved?: (id: string) => void;
  copy: VerseCopy;
  wide: boolean;
  /** Cached owned comments projected into the destination book; null means the collection is not known yet. */
  paragraphsForBook: (bookId: string) => BookCommentLayout | null;
  /** Writing on the verses just chosen (`useWriteOnVerses`): a new paragraph's, chosen from the verse menu's «Абзац». */
  onWrite?: (kind: VerseWriting, passage: PickedPassage) => void;
}) {
  const { commenting, setCommenting, text, bookId, bible, copy, wide, paragraphsForBook, onWrite } = props;
  const { t } = useTranslation();
  const key = commenting ? (commenting.kind === 'new' ? commenting.reference.id : commenting.id) : null;
  // The window whose verses are being chosen again — its key, the verses it offered, how it takes new ones; a choice let
  // go of brings it back as it was, and so does another window opened meanwhile (a heading pressed): the choice goes.
  const [choosing, setChoosing] = useState<{ key: string; id: string; offered: PickedPassage; moveTo: (reference: ScriptureReference) => void } | null>(null);
  useEffect(() => { if (!copy.picking) setChoosing(null); }, [copy.picking]);
  const clearChoice = copy.clear;
  useEffect(() => {
    if (choosing && choosing.key !== key) { setChoosing(null); clearChoice(); }
  }, [choosing, key, clearChoice]);
  // A new one's verses chosen first are a paragraph's (the verse menu's «Абзац»): written through the bar's check of the
  // paragraphs' rule, which keeps the verses chosen when it says no.
  const newParagraph = !choosing && copy.asParagraph === true;
  const chosen = (passage: PickedPassage) => {
    if (choosing) {
      copy.clear();
      // The verses it offered, taken back as they were: its place stays as written — in its own Bible, every piece of it.
      if (!samePassage(passage, choosing.offered)) choosing.moveTo(passageReference(passage, bookId, bible, choosing.id));
      setChoosing(null);
      return;
    }
    if (onWrite) { onWrite(newParagraph ? 'paragraph' : 'comment', passage); return; }
    copy.clear();
    setCommenting({ kind: 'new', reference: passageReference(passage, bookId, bible, newClientId()), paragraph: newParagraph });
  };
  // The verses the window moves its comment to, lit in the text behind it; the comment itself moves on «Готово» alone.
  const { preview } = copy;
  const showPlace = useCallback((reference: ScriptureReference | null) => {
    preview(reference?.book === bookId ? versesHeldIn(reference, bible) : null);
  }, [preview, bookId, bible]);
  const editing = commenting?.kind === 'edit' ? commenting.id : undefined;
  // The ruler's ends keep the paragraphs' rule as the choice in the text does; in another book or Bible «Готово» checks alone.
  const fitVerses: NonNullable<CommentDialogProps['fitVerses']> = ({ book, bible: counted, passage }, end, before, paragraph) => {
    const layout = paragraph && text && book === bookId && counted === bible ? paragraphsForBook(bookId) : null;
    if (!layout || !text) return { passage };
    const verses = (one: PickedPassage) => versesBetween(text, { chapter: one.chapter, verse: one.fromVerse }, { chapter: one.toChapter, verse: one.toVerse });
    const fit = fitCommentPassage(text, layout.laid, verses(passage), end, verses(before), editing);
    return { passage: pickedPassage(text, fit.verses) ?? passage, ...(fit.said ? { said: sayFit(fit.said, (id) => paragraphName(layout.bodyOf(id)), t) } : {}) };
  };
  const runHere = (here: ScriptureReference) => choosableRun(here, bookId, bible);
  // Said where «Изменить стихи» would stand: the comment's own Bible, where its verses are one run again.
  const versesRefusal = (here: ScriptureReference) => {
    const why = versesNotChoosable(here, bookId, bible);
    return why ? t(`comment.verses.${why}`, { translation: t(`bible.translations.${here.bible ?? bible}.short`) }) : null;
  };
  const chooseVerses = (here: ScriptureReference, moveTo: (reference: ScriptureReference) => void, asParagraph?: boolean) => {
    const run = runHere(here);
    if (!run || !key) return;
    const offered = { chapter: run.chapter, fromVerse: run.fromVerse!, toChapter: run.toChapter, toVerse: run.toVerse ?? run.fromVerse! };
    setChoosing({ key, id: here.id, offered, moveTo });
    copy.startPassage({ chapter: offered.chapter, verse: offered.fromVerse }, {
      to: { chapter: offered.toChapter, verse: offered.toVerse }, purpose: 'comment', asParagraph,
    });
  };
  // Every projected piece follows the destination book's same rule — the paragraphs' rule, a paragraph's alone: a comment
  // on several verses crosses nothing (the owner, 2026-11-06). Never chosen, the kind is read from the length as before.
  const placeRefusal = (reference: ScriptureReference, paragraph?: boolean) =>
    paragraphPlaceRefusal(reference, bible, paragraph, editing, paragraphsForBook);
  return (
    <>
      {copy.purpose === 'comment' && text ? (
        <PassagePickBar
          copy={copy} wide={wide} onOpen={chosen}
          action={t(choosing ? 'common.done' : newParagraph ? 'comment.pick.writeParagraph' : 'comment.pick.write')}
          icon={newParagraph ? <ParagraphIcon className="h-5 w-5" /> : <CommentIcon className="h-5 w-5" />}
          cancelLabel={t('comment.pick.cancel')}
        />
      ) : null}
      {commenting && text && key ? (
        <OpenReaderCommentDialog key={key} {...props} commenting={commenting} text={text} away={choosing?.key === key} onChooseVerses={chooseVerses} onPlacePreview={showPlace} fitVerses={fitVerses} versesRefusal={versesRefusal} placeRefusal={placeRefusal} />
      ) : null}
    </>
  );
}

/**
 * A comment's verses are chosen again in this book's text, read here as one run: moved to another book, or falling into
 * two pieces in this Bible (King James Romans 16 in the Synodal), they are not offered to be chosen here; nor is a comment
 * on a whole chapter, though its chapter reads as verses in another Bible (Codex review r3: Synodal Psalm 114 is King
 * James 116:1–9). Null — not offered.
 */
export function choosableRun(here: ScriptureReference, bookId: string, bible: BibleId): Passage | null {
  const pieces = here.book === bookId && here.fromVerse !== undefined ? passagesIn(here, bible) : [];
  return pieces.length === 1 && pieces[0].fromVerse !== undefined ? pieces[0] : null;
}

/** Why a comment's verses are not chosen again here (`choosableRun`): moved to another book, or not one run in this Bible. */
export function versesNotChoosable(here: ScriptureReference, bookId: string, bible: BibleId): 'otherBook' | 'notOneRun' | null {
  if (choosableRun(here, bookId, bible)) return null;
  return here.book === bookId ? 'notOneRun' : 'otherBook';
}

function OpenReaderCommentDialog({ commenting, text, bookId, bible, locale, passageOf, onClose, onSaved, away, onChooseVerses, onPlacePreview, fitVerses, versesRefusal, placeRefusal }: {
  commenting: ReaderCommenting;
  text: BookText;
  bookId: string;
  /** The Bible being read: a place the comment moves to is counted and named in it. */
  bible: BibleId;
  locale: AppLocale;
  /** Where a written comment stands in the Bible being read (`useBookUsage().commentPassage`). */
  passageOf: (id: string) => Passage | undefined;
  onClose: () => void;
  onSaved?: (id: string) => void;
  away: boolean;
  onChooseVerses: (here: ScriptureReference, moveTo: (reference: ScriptureReference) => void, asParagraph?: boolean) => void;
  onPlacePreview: (reference: ScriptureReference | null) => void;
  fitVerses: CommentDialogProps['fitVerses'];
  versesRefusal: (here: ScriptureReference) => string | null;
  placeRefusal: (reference: ScriptureReference, paragraph?: boolean) => FailureWords | null;
}) {
  const { t } = useTranslation();
  const returnFocusTo = useRef<HTMLElement | null>(commenting.opener ?? null);
  const abbrev = getLocalizedAbbrev(bookId, locale);
  const opening = commenting.kind === 'edit' && commenting.opening?.bookId === bookId && commenting.opening.bible === bible
    ? commenting.opening.passage : undefined;
  const passage: Passage | undefined = commenting.kind === 'edit'
    ? opening ?? passageOf(commenting.id)
    : passagesIn(commenting.reference, bible)[0];
  const place = passage ? passageLabel(abbrev, passage) : abbrev;
  const onVerses = passage?.fromVerse !== undefined;
  const context = onVerses
    ? passageWords(text, { chapter: passage.chapter, verse: passage.fromVerse! }, { chapter: passage.toChapter, verse: passage.toVerse ?? passage.fromVerse! })
    : t(passage && passage.toChapter > passage.chapter ? 'comment.wholeChapters' : 'comment.wholeChapter', { place });
  const target: CommentTarget = commenting.kind === 'edit' ? { kind: 'edit', id: commenting.id } : { kind: 'new', reference: commenting.reference };
  const placeOf = (one: ScriptureReference, shownIn: BibleId) => readerPlaceName(one, shownIn, locale);
  // A comment on whole chapters keeps its chapter doors: its verses are not chosen in the text. On verses, the window says
  // what it is — a comment or a paragraph — and lets it be changed: a new one as the bar's button chose, a written one as
  // it was saved or, never chosen, as its length reads (the owner, 2026-11-06).
  const paragraphChoice = onVerses ? {
    initial: commenting.kind === 'new' ? commenting.paragraph ?? false : isParagraph(passage),
    inferFromReference: (reference: ScriptureReference) => {
      const pieces = passagesIn(withStoredBible(reference, locale), bible);
      // An unchanged occurrence keeps the kind the reader shows at that piece of a split reference.
      const shown = reference.book === bookId && passage ? pieces.find(piece => samePassage(piece, passage)) : undefined;
      return shown ? isParagraph(shown) : pieces.some(isParagraph);
    },
  } : undefined;
  return <CommentDialog target={target} place={place} context={context} bible={bible} placeOf={placeOf} onClose={onClose} onSaved={onSaved} returnFocusTo={returnFocusTo} openingPlace={opening ? place : undefined} away={away} onChooseVerses={onVerses ? onChooseVerses : undefined} onPlacePreview={onPlacePreview} fitVerses={fitVerses} versesRefusal={versesRefusal} placeRefusal={placeRefusal} paragraphChoice={paragraphChoice} />;
}

/**
 * THE PARAGRAPHS' RULE WHILE A COMMENT'S VERSES ARE CHOSEN (`commentParagraphs.ts`): the reader's verse choice keeps it,
 * the comment whose verses are chosen again left out of the paragraphs it is checked against. The rule is a paragraph's:
 * what the comment is, its window says now (`asParagraph`) — a comment crosses nothing, one switched to a paragraph keeps
 * the rule before it is saved as one (Codex review, 2026-11-07); with no window yet, a written one as it is laid.
 */
export function useCommentLimit({ text, laid, bodyOf, commenting }: {
  text: BookText | null;
  laid: readonly LaidParagraph[];
  bodyOf: (id: string) => string;
  commenting: ReaderCommenting | null;
}): PassageLimit {
  const { t } = useTranslation();
  const editing = commenting?.kind === 'edit' ? commenting.id : undefined;
  return useCallback((verses, end, before, asParagraph) => {
    // A comment that is no paragraph keeps no paragraphs' rule: its verses are chosen freely.
    const paragraph = asParagraph ?? !(editing && !laid.some((laidOne) => laidOne.owner === editing));
    if (!text || !paragraph) return { verses };
    const fit = fitCommentPassage(text, laid, verses, end, before, editing);
    return { verses: fit.verses, ...(fit.said ? { said: sayFit(fit.said, (id) => paragraphName(bodyOf(id)), t) } : {}) };
  }, [text, laid, bodyOf, editing, t]);
}

/** The window's state in the reader: which comment is open, and opening a written one by its id. */
export function useReaderCommenting(bookId: string, bible: BibleId) {
  const [commenting, setOpen] = useState<ReaderCommenting | null>(null);
  // One window at a time: while one is open — stepped aside too, while its verses are chosen — another does not take its
  // place, which would close it with its words unasked and leave them to be «found» later (the owner, 01.11: closing is
  // the person's, and asks first). Only its own close lets it go.
  const setCommenting = useCallback((next: ReaderCommenting) => setOpen((now) => now ?? next), []);
  const edit = useCallback((id: string, passage?: Passage) => setCommenting(editingComment(id, bookId, bible, passage)), [bookId, bible, setCommenting]);
  const close = useCallback(() => setOpen(null), []);
  return { commenting, setCommenting, edit, close };
}

/**
 * A COMMENT'S WINDOW HOLDS THE READER: while it is open — stepped aside too, its verses being chosen in the text — leaving
 * the book or the translation brings it back instead, and it asks itself before its words go (Codex review r3: the page
 * opens a new reader for another Bible or book, and the window went with the old one unasked). True — the reader stays.
 */
export function useCommentHoldsReader(commenting: ReaderCommenting | null, bringBack: () => void): () => boolean {
  return useCallback(() => {
    if (!commenting) return false;
    bringBack();
    return true;
  }, [commenting, bringBack]);
}

/**
 * THE READER'S DOORS TO A COMMENT — the verse menu's «Комментарий» and «Абзац», and a chapter heading's. Three things the
 * person does, three ways in (the owner, 2026-11-12: «три разных действия и, соответственно, три разных механики»):
 * «Комментарий» opens its window at once on the verse; «Абзац» chooses its verses from this one first — a paragraph runs
 * along verses, and the paragraphs' rule is kept while they are chosen — and «Написать абзац» opens its window; a chapter
 * heading's opens the comment on that whole chapter. Where one of that kind is written — starting at the verse, as the
 * reader draws it — the door opens it and says so: «Изменить комментарий», «Изменить абзац».
 */
export function useCommentDoors({ ready, commentOn, commentPassage, setCommenting, bookId, bible, chooseParagraph }: {
  /** The comments are known (`useBookUsage().commentsReady`): before, a door would not see the one written there. */
  ready: boolean;
  commentOn: (chapter: number, verse: number | null, kind?: CommentDoorKind) => string | undefined;
  commentPassage: (id: string, at: MinePlace) => Passage | undefined;
  setCommenting: (commenting: ReaderCommenting) => void;
  bookId: string;
  bible: BibleId;
  /** A new paragraph's verses chosen from this verse (`useVerseCopy().startPassage` for a paragraph); none — its window at once. */
  chooseParagraph?: (chapter: number, verse: number, returnToVerse?: boolean) => void;
}): { verse?: VerseComment; paragraph?: VerseComment; chapter?: RibbonChapterComment } {
  const { t } = useTranslation();
  const open = useCallback((chapter: number, verse: number | null, kind: CommentDoorKind | undefined, opener?: HTMLElement | null, returnToVerse?: boolean) => {
    const id = commentOn(chapter, verse, kind);
    if (id) { setCommenting(editingComment(id, bookId, bible, commentPassage(id, { chapter, verse }), opener)); return; }
    if (kind === 'paragraph' && verse !== null && chooseParagraph) { chooseParagraph(chapter, verse, returnToVerse); return; }
    const reference: ScriptureReference = { id: newClientId(), bible, book: bookId, chapter, ...(verse !== null ? { fromVerse: verse } : {}) };
    setCommenting({ kind: 'new', reference, ...(kind ? { paragraph: kind === 'paragraph' } : {}), ...(opener ? { opener } : {}) });
  }, [commentOn, commentPassage, setCommenting, bible, bookId, chooseParagraph]);
  return useMemo(() => (!ready ? {} : {
    verse: {
      labelOf: ({ chapter, verse }) => t(commentOn(chapter, verse, 'comment') ? 'comment.verseMenuEdit' : 'comment.verseMenu'),
      open: ({ chapter, verse }, entry) => open(chapter, verse, 'comment', entry?.opener),
    },
    paragraph: {
      labelOf: ({ chapter, verse }) => t(commentOn(chapter, verse, 'paragraph') ? 'comment.verseMenuEditParagraph' : 'comment.verseMenuParagraph'),
      open: ({ chapter, verse }, entry) => open(chapter, verse, 'paragraph', entry?.opener, entry?.keyboard),
    },
    chapter: {
      labelOf: (chapter) => t(commentOn(chapter, null) ? 'comment.chapterMenuEdit' : 'comment.chapterMenu'),
      open: (chapter) => open(chapter, null, undefined),
    },
  }), [ready, commentOn, open, t]);
}

/**
 * WRITING ON THE CHOSEN VERSES (case 2026-11-06-comment-paragraph): the bar's «Комментарий» or «Абзац» opens a new
 * comment's window on them, of the kind pressed. A paragraph that would cross another, be another's very verses or lie
 * three deep is said at once, the verses kept chosen to be changed; a comment on any verses in a row may stand.
 */
export function useWriteOnVerses({ setCommenting, bookId, bible, laid, bodyOf, clear }: {
  setCommenting: (commenting: ReaderCommenting) => void;
  bookId: string;
  bible: BibleId;
  laid: readonly LaidParagraph[];
  bodyOf: (id: string) => string;
  clear: () => void;
}): (kind: VerseWriting, passage: PickedPassage) => void {
  const { t } = useTranslation();
  return useCallback((kind, passage) => {
    if (kind === 'paragraph') {
      const span = { from: versePosition(passage.chapter, passage.fromVerse), to: versePosition(passage.toChapter, passage.toVerse) };
      const refusal = paragraphRefusal(span, laid);
      if (refusal) { toast.error(sayFit(refusal, (id) => paragraphName(bodyOf(id)), t)); return; }
    }
    clear();
    setCommenting({ kind: 'new', reference: passageReference(passage, bookId, bible, newClientId()), paragraph: kind === 'paragraph' });
  }, [setCommenting, bookId, bible, laid, bodyOf, clear, t]);
}
