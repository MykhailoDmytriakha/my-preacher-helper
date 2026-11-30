'use client';

import { BookOpenIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';

import { BookNavigator, type NavigatorProps } from '@/components/bible/BiblePicker';
import { useBookTextsState } from '@/components/bible/useBookTexts';
import { useRoomyHeader } from '@/hooks/useWideViewport';
import { CHAIN_PLACES_MAX, readTypedChain, searchableWords, withChosenPlace } from '@/utils/occasionChain';
import { placeShown } from '@/utils/placeText';
import { formatScriptureReference } from '@/utils/scriptureReference';
import { EMERALD_ACTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import type { OwnPlaceRef } from '@/hooks/useOccasionPlaces';
import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';

/**
 * «ADD A PLACE» — the field where the pastor types a place as he writes it, or a chain of places separated by
 * semicolons in the order they are read («Евр 9:27; 1 Кор 15:53»; `utils/occasionChain.ts`). What will be added
 * stands under the field as he types: the places in order, named and read in the Bible this device reads, and
 * every part that names no place. A place or chain the topic already holds, or a part his Bible does not have,
 * is said plainly instead of being kept.
 *
 * One form wherever a place is added (the owner, 2026-11-28): at the top of a topic's page and under a topic's
 * line in the index, so a place goes into a topic from where he is looking at it.
 *
 * ONE FIELD FOR A PLACE OR ITS WORDS (the owner's pick from the boards, 2026-11-29: «не всегда ссылку помнишь на
 * память»). «Выбрать в Библии» opens the app's one window for choosing a place (`BookNavigator`: the Bible's search
 * line, by words or by reference, and book → chapter → verses); words typed in the field that name no place offer
 * that window already searched for them. The place chosen there is written into the field, so the field stays the
 * one list of what will be added — a chain grows in it in the order the places were chosen.
 */
export function AddPlaceForm({ bible, readingBible, locale, isKnown, onAdd, onClose, draft = '', onDraft, duplicateKey = 'careWord.own.duplicate' }: {
  /** The Bible a typed place is read in — the one he writes in, the interface's. */
  bible: BibleId;
  /** The Bible the preview names and reads the places in — the one this device reads. */
  readingBible: BibleId;
  locale: AppLocale;
  isKnown: (places: readonly OwnPlaceRef[]) => boolean;
  onAdd: (places: readonly OwnPlaceRef[]) => Promise<void>;
  onClose: () => void;
  /** What was typed here before the field left the screen — a line of the index the search hid for a moment. */
  draft?: string;
  onDraft?: (typed: string) => void;
  /** What a place already there is called: in the topic, or in the chain being changed (`PlaceChainEditor`). */
  duplicateKey?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const wide = useRoomyHeader();
  const bibleButton = useRef<HTMLButtonElement>(null);
  // The Bible's window, open at its books or already searched for the words in the field.
  const [choosing, setChoosing] = useState<null | 'books' | { line: string; asWords: boolean }>(null);
  const [typed, setTyped] = useState(draft);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const read = useMemo(() => readTypedChain(typed, bible, locale), [typed, bible, locale]);
  const { texts } = useBookTextsState(read.places.map((place) => place.book), readingBible);
  const chain = read.places.length > 1;
  // The last words in the line that name no place — a mistyped place after them does not hide them (Codex review, round 4).
  const wordsAt = read.unread.reduce((found, part, index) => (searchableWords(part) ? index : found), -1);
  const words = wordsAt >= 0 ? read.unread[wordsAt].trim() : null;
  const write = (next: string) => { setTyped(next); onDraft?.(next); setProblem(null); };
  // A verse or a passage comes with its last verse; a whole chapter (or a book of one chapter) comes without one — it is
  // kept whole, never as its first verse (Codex review, 2026-11-29).
  const choose: NavigatorProps['onOpen'] = (book, { chapter, verse, toVerse }) => {
    const place = toVerse === undefined ? { bible, book, chapter }
      : { bible, book, chapter, fromVerse: verse, ...(toVerse !== verse ? { toVerse } : {}) };
    write(withChosenPlace(typed, formatScriptureReference(place, { locale, style: 'short', bible }), choosing === 'books' ? null : words, bible, locale));
    setChoosing(null);
  };
  // Open while mounted — set again on each mount, as development mounts twice (Codex acceptance, 2026-11-28).
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!read.places.length || read.unread.length) { setProblem(t('careWord.own.invalid')); return; }
    if (read.places.length > CHAIN_PLACES_MAX) { setProblem(t('careWord.chain.tooLong', { count: CHAIN_PLACES_MAX })); return; }
    if (isKnown(read.places)) { setProblem(t(duplicateKey)); return; }
    setSaving(true);
    // A save that finishes after this form was closed — or another one opened in its place — closes nothing: it would
    // take that form's draft with it (Codex acceptance, 2026-11-28).
    onAdd(read.places).then(() => { if (open.current) onClose(); }, () => setProblem(t('careWord.own.failed'))).finally(() => setSaving(false));
  };

  return (
    <form onSubmit={submit} className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-place`} className="sr-only">{t('careWord.own.fieldLabel')}</label>
        <input
          id={`${id}-place`}
          autoFocus
          value={typed}
          // While a place is being kept the field holds what is being kept: an edit then would close with the form unseen.
          readOnly={saving}
          onChange={(event) => { if (saving) return; setTyped(event.target.value); onDraft?.(event.target.value); setProblem(null); }}
          onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}
          // The instruction lives in the field itself (the owner, 2026-11-28: compact, and said so it cannot be misread);
          // once he types, the preview below says what will be added.
          placeholder={t('careWord.own.placeholder')}
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          className="h-11 min-w-0 flex-[1_1_220px] rounded-xl border border-gray-300 bg-white px-3.5 text-[15px] text-gray-900 placeholder:text-gray-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
        />
        <button
          ref={bibleButton}
          type="button"
          onClick={() => setChoosing('books')}
          disabled={saving}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-emerald-700 px-4 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-60 dark:border-emerald-500 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
        >
          <BookOpenIcon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          {t('careWord.own.fromBible')}
        </button>
        <button
          type="submit"
          disabled={saving || !typed.trim()}
          className={`${EMERALD_ACTION} inline-flex min-h-11 items-center rounded-full px-5 text-sm font-bold transition disabled:opacity-60`}
        >
          {chain ? t('careWord.chain.add', { count: read.places.length }) : t('careWord.own.save')}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 rounded-full px-3 text-sm font-semibold text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          {t('careWord.own.cancel')}
        </button>
      </div>
      {(read.places.length > 0 || read.unread.length > 0) && (
        <div className="mt-3 rounded-xl bg-gray-50 px-4 py-3 dark:bg-gray-800/60" aria-live="polite" data-testid="own-place-preview">
          {read.places.length > 0 && (
            <>
              <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                {chain ? t('careWord.chain.preview', { count: read.places.length }) : t('careWord.chain.previewOne')}
              </p>
              <ol className="mt-2 flex flex-col gap-1.5">
                {read.places.map((place, index) => {
                  const shown = placeShown(place, readingBible, { text: texts.get(place.book), locale });
                  return (
                    <li key={`${index}:${shown.name}`} className="flex items-baseline gap-3 text-sm">
                      {chain && <span className="w-5 shrink-0 text-right text-xs font-semibold tabular-nums text-gray-400">{index + 1}</span>}
                      <span className="shrink-0 font-semibold text-emerald-700 dark:text-emerald-300">{shown.name}</span>
                      <span className="min-w-0 flex-1 truncate font-serif text-gray-700 dark:text-gray-300">{shown.verses.map((verse) => verse.words).join(' ')}</span>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
          {read.unread.map((part, index) => (words && index === wordsAt ? (
            // Words, not a place: the Bible's search for them, one press away.
            <button
              key={part}
              type="button"
              onClick={() => setChoosing({ line: words, asWords: true })}
              className={`${read.places.length ? 'mt-2' : ''} inline-flex min-h-11 items-center gap-2 rounded-full border border-emerald-700 px-4 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-50 dark:border-emerald-500 dark:text-emerald-300 dark:hover:bg-emerald-950/40`}
            >
              <MagnifyingGlassIcon className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              {t('careWord.own.searchWords', { words })}
            </button>
          ) : (
            <p key={part} className="mt-2 text-sm text-red-700 dark:text-red-400">{t('careWord.chain.unread', { part })}</p>
          )))}
        </div>
      )}
      {problem && <p id={`${id}-problem`} role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{problem}</p>}
      {choosing && (
        <BookNavigator
          start="books" bookId="Genesis" bible={bible} currentChapter={1} currentVerse={1} text={null}
          locale={locale} wide={wide} anchorRef={bibleButton} choosing="verse" centered layerClassName="z-[140]"
          actionLabel={t('careWord.own.pickPlace')}
          autoFocusSearch={choosing !== 'books' || wide}
          startSearch={choosing === 'books' ? null : choosing}
          onClose={() => setChoosing(null)}
          onOpen={choose}
        />
      )}
    </form>
  );
}
