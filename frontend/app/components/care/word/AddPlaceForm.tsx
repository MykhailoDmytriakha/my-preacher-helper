'use client';

import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';

import { useBookTextsState } from '@/components/bible/useBookTexts';
import { CHAIN_PLACES_MAX, readTypedChain } from '@/utils/occasionChain';
import { placeShown } from '@/utils/placeText';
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
 */
export function AddPlaceForm({ bible, readingBible, locale, isKnown, onAdd, onClose, draft = '', onDraft }: {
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
}) {
  const { t } = useTranslation();
  const id = useId();
  const [typed, setTyped] = useState(draft);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const read = useMemo(() => readTypedChain(typed, bible, locale), [typed, bible, locale]);
  const { texts } = useBookTextsState(read.places.map((place) => place.book), readingBible);
  const chain = read.places.length > 1;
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
    if (isKnown(read.places)) { setProblem(t('careWord.own.duplicate')); return; }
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
          {read.unread.map((part) => (
            <p key={part} className="mt-2 text-sm text-red-700 dark:text-red-400">{t('careWord.chain.unread', { part })}</p>
          ))}
        </div>
      )}
      {problem && <p id={`${id}-problem`} role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{problem}</p>}
    </form>
  );
}
