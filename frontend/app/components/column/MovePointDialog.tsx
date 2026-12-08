'use client';

import React, { useEffect } from 'react';

import FormDialog from '@/components/ui/FormDialog';
import { outlinePointNestingPlaces, outlinePointPlaces, outlinePointText, SECTION_KEYS, type OutlinePointGap, type OutlineSubpointGap } from '@/utils/outlineDnd';
import { canNestOutlinePoint } from '@/utils/outlineLocks';
import { getSectionLabel } from '@lib/sections';
import { useTranslation } from '@locales/useTranslation';

import type { SermonOutline } from '@/models/models';

interface MovePointDialogProps {
  outline: SermonOutline;
  pointId: string;
  lockedPointIds: ReadonlySet<string>;
  /** The place the person chose; the caller writes the move and closes the window. */
  onMove: (gap: OutlinePointGap) => void;
  onNest: (gap: OutlineSubpointGap) => void;
  onClose: () => void;
}

const PLACE = 'flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2 text-left text-sm text-gray-800 transition-colors hover:border-blue-300 hover:bg-blue-50 disabled:cursor-default disabled:border-dashed disabled:bg-gray-50 disabled:text-gray-400 dark:border-gray-700 dark:text-gray-100 dark:hover:border-blue-500 dark:hover:bg-blue-900/30 dark:disabled:bg-gray-800/60 dark:disabled:text-gray-500';

/**
 * «Переместить…» for a point of the plan: every place the plan has for it, section by section. One press
 * chooses a place. The list is read from the plan as it is shown now, so a place offered is a place that exists.
 */
export default function MovePointDialog({ outline, pointId, lockedPointIds, onMove, onNest, onClose }: MovePointDialogProps) {
  const { t } = useTranslation();
  const point = SECTION_KEYS.flatMap(section => outline[section]).find(candidate => candidate.id === pointId);
  // The point was removed on another device while the window stood open: there is nothing left to move.
  useEffect(() => { if (!point) onClose(); }, [point, onClose]);
  if (!point) return null;
  const places = outlinePointPlaces(outline, pointId);
  const nesting = outlinePointNestingPlaces(outline, pointId);

  return (
    <FormDialog title={t('structure.movePointTitle', { point: outlinePointText(outline, pointId) })} onClose={onClose} size="compact" dismissOnBackdrop>
      <div className="mt-4 space-y-4">
        {SECTION_KEYS.map(section => {
          const here = places.filter(place => place.gap.section === section);
          return (
            <section key={section} aria-label={getSectionLabel(t, section)}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{getSectionLabel(t, section)}</h3>
              <ul className="mt-1.5 space-y-1">
                {here.map(place => {
                  // Two points with the same words are told apart by their order («Grace (2)»), as a drag announces them.
                  const label = place.after ? t('structure.movePointAfter', { point: outlinePointText(outline, place.after.id) })
                    : here.length > 1 ? t('structure.movePointToStart') : t('structure.movePointIntoSection');
                  return (
                    <li key={`${place.gap.previous ?? ''}|${place.gap.next ?? ''}`}>
                      <button type="button" disabled={place.current} onClick={() => onMove(place.gap)}
                        className={PLACE}>
                        <span className="min-w-0 break-words">{label}</span>
                        {place.current && <span className="shrink-0 text-xs">{t('structure.movePointHere')}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {nesting.filter(entry => entry.section === section).map(({ point: parent, places }) => {
                const label = t('structure.movePointNestUnder', { point: outlinePointText(outline, parent.id) });
                const canNest = canNestOutlinePoint(pointId, parent.id, lockedPointIds);
                return (
                  <div key={parent.id} role="group" aria-label={label} className="mt-3">
                    <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{label}</p>
                    {!canNest ? <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      {t(lockedPointIds.has(parent.id) ? 'structure.moveSubPointLocked' : 'structure.pointLocked')}
                    </p> : <>
                      {!!point.subPoints?.length && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('structure.movePointNestChildren')}</p>}
                      <ul className="mt-1.5 space-y-1">
                        {places.map(place => (
                          <li key={place.gap.previous ?? ''}>
                            <button type="button" onClick={() => onNest(place.gap)} className={PLACE}>
                              <span className="min-w-0 break-words">
                                {place.after ? t('structure.moveSubPointAfter', { subPoint: outlinePointText(outline, place.after.id) })
                                  : place.gap.next !== null ? t('structure.movePointToStart') : t('structure.moveSubPointIntoPoint')}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>}
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
    </FormDialog>
  );
}
