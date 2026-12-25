'use client';

import { EngineCommentWindow } from '@/components/EngineCommentWindow';

import type { FitVerses } from '@/components/CommentPlaceMove';
import type { ScriptureReference } from '@/models/models';
import type { FailureWords } from '@/utils/actionFailureMessage';
import type { BibleId } from '@/utils/bibles';
import type { CommentDraftTarget } from '@/utils/commentDrafts';
import type { RefObject } from 'react';

/** Public reader/list target; storage identity belongs to the comment draft adapter. */
export type CommentTarget = CommentDraftTarget;

type ParagraphChoice = {
  initial: boolean;
  inferFromReference?: (reference: ScriptureReference) => boolean;
};

export type CommentDialogProps = {
  target: CommentTarget;
  /** "Ис 40:31", "Ис 40–41": the place the comment is written to; empty while a new one's place is not chosen. */
  place: string;
  /** The Bible the screen under the window reads (the reader's); places it moves to are counted in it. By default, the interface's. */
  bible?: BibleId;
  /** How that screen names a place, so a place moved to reads as `place` does; by default as Studies name it. */
  placeOf?: (reference: ScriptureReference, bible: BibleId) => string;
  /** The verse's words, or "Ис 40–41 — главы целиком" for a comment on whole chapters; empty where the text is not at hand. */
  context?: string;
  /**
   * Where a new comment's place is chosen (Studies, away from the Bible): drawn over the editor. Given the window's own
   * close, which asks before throwing typed text away, so a picker's Cancel never loses it.
   */
  placePicker?: (window: { requestClose: () => void }) => React.ReactNode;
  /** With `placePicker`: words brought back from the device return to the place they were written to. */
  restorePlace?: (reference: ScriptureReference) => void;
  /** After the comment is erased, where the screen under the window shows it still (its own page): leave it. */
  onErased?: () => void;
  onClose: () => void;
  /**
   * Saved as a comment — the device took it — given its id, just before the window closes: the reader brings it into sight
   * (`readerSight.ts`). Not called for one that grew into a note: it leaves the screen under the window.
   */
  onSaved?: (id: string) => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
  /** An explicitly clicked displayed occurrence; it never changes the authored reference. */
  openingPlace?: string;
  /** Stepped aside while its verses are chosen in the reader, kept with everything typed (`FormDialog` `away`). */
  away?: boolean;
  /**
   * The reader's «Изменить стихи» (phase 9): given where the comment stands now, and how to move it once the verses are
   * chosen — the move waits for «Готово», as a move from the list does.
   */
  onChooseVerses?: (here: ScriptureReference, moveTo: (reference: ScriptureReference) => void, asParagraph?: boolean) => void;
  /**
   * The place while it is being changed — under the finger, or changed and not saved yet; null once it is saved, given up or
   * never touched. The screen under the window shows it (the owner, 2026-12-25), and stores nothing.
   */
  onPlacePreview?: (reference: ScriptureReference | null) => void;
  /**
   * The rule the reader keeps while verses are chosen in its text, for the ruler too: an end stops at another paragraph or
   * takes it whole, and says so. Asked with what the comment is now; none — the ends go anywhere, and «Готово» checks.
   */
  fitVerses?: (...asked: [...Parameters<FitVerses>, paragraph?: boolean]) => ReturnType<FitVerses>;
  /** With `onChooseVerses`: why its verses cannot be chosen in the text there (another book, not one run of verses); null — they can. */
  versesRefusal?: (here: ScriptureReference) => string | null;
  /**
   * Why a place chosen in this window cannot be saved — a paragraph that would cross another (phase 9); null where it may.
   * Asked on «Готово» of a new comment's place and of a written one's new place: the list of places and a paragraph
   * arriving from another device after the verses were chosen do not go round the rule.
   */
  placeRefusal?: (reference: ScriptureReference, paragraph?: boolean) => FailureWords | null;
  /**
   * The reader's choice of what the comment is (the owner, 2026-11-06: «комментарий и абзац — разные вещи»): the window
   * shows «Комментарий | Абзац» and saves the one chosen (`StudyNote.paragraph`). `initial` — a new one's kind as its
   * button chose, a written one's as its length reads when it was never chosen. An accepted version can be read from its
   * own reference. Studies supplies no switch.
   */
  paragraphChoice?: ParagraphChoice;
};

export function CommentDialog(props: CommentDialogProps) {
  return <EngineCommentWindow key={props.target.kind === 'edit' ? props.target.id : 'new'} {...props} />;
}
