'use client';

import { Plus, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { openedPlaceWords } from '@/components/bible/PlaceCard';
import { useBookTextsState } from '@/components/bible/useBookTexts';
import { ReorderArrows } from '@/components/ui/ReorderArrows';
import { DragHandle, SortableList } from '@/components/ui/SortableList';
import { chainKey, type OwnPlaceRef } from '@/hooks/useOccasionPlaces';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { CHAIN_PLACES_MAX, readTypedChain } from '@/utils/occasionChain';
import { placeShown } from '@/utils/placeText';
import { EMERALD_ACTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import { AddPlaceForm } from './AddPlaceForm';

import type { AppLocale } from '@/utils/appLocale';

type Step = { id: string; ref: OwnPlaceRef };

/**
 * What the editor holds until «Готово», kept by its caller: the editor may be drawn anew elsewhere on the page (its
 * place removed on another device moves it above the list), and a draft kept inside it would go with the old drawing
 * (Codex review, 2026-11-29). `pending` — what stands in the add field, not added yet.
 */
export type ChainDraft = { steps: Step[]; adding: boolean; pending: string; next: number; saving: boolean };

/** A fresh draft of the passages a place holds: a single place opens with the field ready for the next one. */
export function chainDraftOf(start: readonly OwnPlaceRef[]): ChainDraft {
  return { steps: start.map((ref, index) => ({ id: `step-${index + 1}`, ref })), adding: start.length < 2, pending: '', next: start.length + 1, saving: false };
}

const withSteps = (draft: ChainDraft, refs: readonly OwnPlaceRef[]): ChainDraft => ({
  ...draft,
  steps: [...draft.steps, ...refs.map((ref, index) => ({ id: `step-${draft.next + index}`, ref }))],
  next: draft.next + refs.length,
});

/** Moves a step to stand just before or just after another — what the eye saw at the drop. */
export function movedSteps<T extends { id: string }>(steps: readonly T[], id: string, ontoId: string, side: 'before' | 'after'): T[] {
  const moving = steps.find((step) => step.id === id);
  if (!moving || id === ontoId) return [...steps];
  const rest = steps.filter((step) => step.id !== id);
  const at = rest.findIndex((step) => step.id === ontoId);
  if (at < 0) return [...steps];
  rest.splice(side === 'before' ? at : at + 1, 0, moving);
  return rest;
}

/**
 * A CHAIN CHANGED IN PLACE — the owner's pick from the boards, 2026-11-29: «Карандаш — правка на месте» with drag and
 * drop. The pencil turns a chain (or a single place) into its steps: each is dragged by its grip, moved by its arrows,
 * taken out by its cross; «Добавить место в цепочку» opens the same field a place is added with. Nothing is written
 * until «Готово», and then once (`onDone`), so a drag back and forth costs nothing and «Отмена» leaves the place as it
 * was. One step left makes a plain place; none left is not kept — removing a place is its bin's.
 */
export function PlaceChainEditor({ start, draft, onDraft, readingBible, typedBible, locale, onDone, onCancel }: {
  /** The passages the place held when it was opened. */
  start: readonly OwnPlaceRef[];
  draft: ChainDraft;
  /** Each change as a step from the draft as it then is: an add and the field closing come one after another. */
  onDraft: (change: (draft: ChainDraft) => ChainDraft) => void;
  /** The Bible the steps are named and read in — the one this device reads. */
  readingBible: BibleId;
  /** The Bible a typed place is read in — the one he writes in. */
  typedBible: BibleId;
  locale: AppLocale;
  /** Keeps the changed passages; rejects when it could not. */
  onDone: (refs: OwnPlaceRef[]) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  // `saving` lives in the draft too: an editor drawn anew while «Готово» is being kept stays still (Codex review, round 3).
  const { steps, adding, pending, saving } = draft;
  const [problem, setProblem] = useState<string | null>(null);
  const books = useMemo(() => [...new Set(steps.map((step) => step.ref.book))], [steps]);
  const { texts, refused } = useBookTextsState(books, readingBible);
  const keys = new Set(steps.map((step) => chainKey([step.ref])));
  const nameOf = (ref: OwnPlaceRef) => placeShown(ref, readingBible, { text: texts.get(ref.book), locale }).name;

  const change = (next: (steps: Step[]) => Step[]) => { onDraft((now) => ({ ...now, steps: next(now.steps) })); setProblem(null); };
  const move = (index: number, by: number) => change((now) => {
    const next = [...now];
    const [moved] = next.splice(index, 1);
    next.splice(index + by, 0, moved);
    return next;
  });
  const done = () => {
    if (saving) return;
    // What stands in the add field is taken too, rather than dropping a place in sight (Codex review, 2026-11-29).
    const typed = adding ? readTypedChain(pending, typedBible, locale) : { places: [], unread: [] };
    if (typed.unread.length) { setProblem(t('careWord.chain.finishField')); return; }
    // The same answer as the field's own «Добавить»: a place already in the chain is said, not silently left out.
    if (typed.places.some((place) => keys.has(chainKey([place])))) { setProblem(t('careWord.chain.duplicate')); return; }
    const refs = [...steps.map((step) => step.ref), ...typed.places];
    // Emptying a place is the bin's: a removal is never made from a view that may be older than the place.
    if (!refs.length) { setProblem(t('careWord.chain.emptyUseBin')); return; }
    if (refs.length > CHAIN_PLACES_MAX) { setProblem(t('careWord.chain.tooLong', { count: CHAIN_PLACES_MAX })); return; }
    onDraft((now) => ({ ...now, saving: true }));
    // Kept: the page closes this editor. Refused: it stays, still, with what was in it.
    onDone(refs).catch(() => { onDraft((now) => ({ ...now, saving: false })); setProblem(t('careWord.chain.saveFailed')); });
  };

  return (
    // While «Готово» is being kept nothing in it changes: a change made then would be lost when it closes (Codex review, 2026-11-29).
    <fieldset disabled={saving} aria-busy={saving} className="m-0 min-w-0 border-0 p-0" data-testid="place-chain-editor">
      <SortableList
        items={steps}
        className="flex flex-col"
        onMove={(id, ontoId, side) => { change((now) => movedSteps(now, id, ontoId, side)); return Promise.resolve(); }}
        renderItem={(step, index, handle, overlay) => {
          const shown = placeShown(step.ref, readingBible, { text: texts.get(step.ref.book), locale });
          const words = openedPlaceWords(shown.verses);
          return (
            <div className={`flex items-start gap-1.5 py-1.5 ${overlay ? 'rounded-xl bg-white shadow-lg dark:bg-gray-900' : ''}`}>
              <DragHandle label={t('careWord.chain.drag', { place: shown.name })} handle={handle} />
              <span aria-hidden="true" className="mt-2.5 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-emerald-700 text-xs font-bold text-white dark:bg-emerald-600">{index + 1}</span>
              <div className="min-w-0 flex-1 pl-1.5 pt-3">
                <span className="text-sm font-bold text-emerald-700 dark:text-emerald-300">{shown.name}</span>
                <p lang={words ? BIBLES[readingBible].language : undefined} className="mt-1 font-serif text-[17px] leading-relaxed text-gray-800 dark:text-gray-200">
                  {words ? `"${words}"` : (
                    <span className="font-sans text-sm text-gray-500 dark:text-gray-400">
                      {t(refused.has(step.ref.book) ? 'bible.placeTextFailed' : 'careWord.textLoading')}
                    </span>
                  )}
                </p>
              </div>
              {!overlay && (
                <>
                  <ReorderArrows
                    canMoveUp={index > 0}
                    canMoveDown={index < steps.length - 1}
                    onMoveUp={() => move(index, -1)}
                    onMoveDown={() => move(index, 1)}
                    upLabel={t('common.moveUp')}
                    downLabel={t('common.moveDown')}
                  />
                  <button
                    type="button"
                    onClick={() => change((now) => now.filter((other) => other.id !== step.id))}
                    aria-label={t('careWord.chain.removeStep', { place: shown.name })}
                    title={t('careWord.chain.removeStep', { place: shown.name })}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-gray-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                  >
                    <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          );
        }}
      />

      {adding ? (
        <AddPlaceForm
          bible={typedBible}
          readingBible={readingBible}
          locale={locale}
          isKnown={(places) => places.some((place) => keys.has(chainKey([place])))}
          duplicateKey="careWord.chain.duplicate"
          onAdd={(places) => { onDraft((now) => ({ ...withSteps(now, places), pending: '' })); setProblem(null); return Promise.resolve(); }}
          onClose={() => onDraft((now) => ({ ...now, adding: false, pending: '' }))}
          draft={pending}
          onDraft={(typed) => onDraft((now) => ({ ...now, pending: typed }))}
        />
      ) : (
        <button
          type="button"
          onClick={() => onDraft((now) => ({ ...now, adding: true }))}
          className="mt-1 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200"
        >
          <span aria-hidden="true" className="flex h-[26px] w-[26px] items-center justify-center rounded-full border-2 border-dashed border-emerald-600 dark:border-emerald-700">
            <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
          </span>
          {t('careWord.chain.addStep')}
        </button>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
        <button type="button" onClick={done} disabled={saving} className={`${EMERALD_ACTION} inline-flex min-h-11 items-center rounded-full px-5 text-sm font-bold transition disabled:opacity-60`}>
          {t('common.done')}
        </button>
        <button type="button" onClick={onCancel} className="min-h-11 rounded-full px-3 text-sm font-semibold text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800">
          {t('common.cancel')}
        </button>
        {steps.length === 1 && start.length > 1 && <span className="text-xs text-gray-500 dark:text-gray-400">{t('careWord.chain.oneLeft', { place: nameOf(steps[0].ref) })}</span>}
      </div>
      {problem && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{problem}</p>}
    </fieldset>
  );
}
