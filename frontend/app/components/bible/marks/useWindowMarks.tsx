'use client';

import { Highlighter } from 'lucide-react';
import { useMemo, useRef, type ReactNode, type RefObject } from 'react';

import Tooltip from '@/components/ui/Tooltip';
import { isLiveCollectionDocument, useDataCollection } from '@/data-engine/react.client';
import { useResolvedUid } from '@/hooks/useResolvedUid';
import { decodeBookMarks, marksKey, type BookMarks } from '@/utils/bibleMarks';
import { useTranslation } from '@locales/useTranslation';

import { saveMinePrefs, useMinePrefs, useMinePrefsWritable } from '../minePrefs';

import { BIBLE_MARKS, marksDocumentId } from './markStore';
import { marksSupported, useMarkHighlights } from './useMarkHighlights';

import type { BibleId } from '@/utils/bibles';
import type { BookText } from '@/utils/bibleText';

const NO_MARKS: BookMarks = {};

/**
 * THE PERSON'S MARKS IN THE VERSE WINDOW, and the switch that shows or hides them (the owner, 2026-12-27: a place opened
 * from a sermon's plan showed bare text, while the same verse was marked in the Bible). Read from the list of marks this
 * device keeps, never through the book's form: that one belongs to the reader, which may stand under this window. The
 * window only shows them; marks are made on the Bible page. The switch is there only while the book has marks to show.
 */
export function useWindowMarks({ textRef, text, bible, bookId, drawn }: {
  textRef: RefObject<HTMLElement | null>;
  text: BookText | null;
  bible: BibleId;
  bookId: string;
  /** The chapters drawn of a big book (`useChapterWindow`). */
  drawn?: unknown;
}): ReactNode {
  const { t } = useTranslation();
  const { uid } = useResolvedUid();
  const { marksInWindow } = useMinePrefs();
  const writable = useMinePrefsWritable();
  const documents = useDataCollection(uid ? BIBLE_MARKS : null).state?.documents;
  const listed = useMemo(() => {
    const id = uid ? marksDocumentId(uid, bible, bookId) : null;
    const row = (documents ?? []).filter(isLiveCollectionDocument).find(({ resource }) => resource.id === id);
    return row ? decodeBookMarks(row.value.verses) : NO_MARKS;
  }, [bible, bookId, documents, uid]);
  // The list comes anew at every step of any save; the same marks stay the same object.
  const same = useRef(listed);
  if (marksKey(same.current) !== marksKey(listed)) same.current = listed;
  const marks = same.current;
  const some = Object.keys(marks).length > 0;
  useMarkHighlights(textRef, Boolean(text) && some && marksInWindow, marks, text, drawn);

  if (!some || !marksSupported()) return null;
  const label = t(marksInWindow ? 'bible.sheet.hideMarks' : 'bible.sheet.showMarks');
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        disabled={!writable}
        onClick={() => saveMinePrefs({ marksInWindow: !marksInWindow }, 'window')}
        data-testid="window-marks-switch"
        data-shown={marksInWindow}
        className={`relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition disabled:cursor-not-allowed disabled:opacity-50 ${marksInWindow
          ? 'border-amber-300 bg-amber-100 text-amber-900 hover:bg-amber-200 dark:border-amber-500/50 dark:bg-amber-500/20 dark:text-amber-200 dark:hover:bg-amber-500/30'
          : 'border-gray-200 bg-gray-50 text-gray-500 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-gray-700'}`}
      >
        <Highlighter className="h-5 w-5" aria-hidden="true" />
        {marksInWindow ? null : <span aria-hidden="true" className="absolute h-0.5 w-7 rotate-45 rounded-full bg-current" />}
      </button>
    </Tooltip>
  );
}
