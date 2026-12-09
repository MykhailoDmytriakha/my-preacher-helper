'use client';

import React, { useEffect } from 'react';

import FormDialog from '@/components/ui/FormDialog';
import { findSubPointParent, outlinePointText, outlineSubpointPlaces, outlineSubpointPromotionPlaces, SECTION_KEYS, type OutlinePointGap, type OutlineSubpointGap } from '@/utils/outlineDnd';
import { canPromoteOutlineSubPoint } from '@/utils/outlineLocks';
import { getSectionLabel } from '@lib/sections';
import { useTranslation } from '@locales/useTranslation';

import type { SermonOutline } from '@/models/models';

interface MoveSubPointDialogProps {
  outline: SermonOutline;
  subPointId: string;
  /** The points that take no sub-point: a lock pins what a point holds. */
  lockedPointIds: ReadonlySet<string>;
  /** The place the person chose; the caller writes the move and closes the window. */
  onMove: (gap: OutlineSubpointGap) => void;
  onPromote: (gap: OutlinePointGap) => void;
  onClose: () => void;
}

const PLACE = 'flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2 text-left text-sm text-gray-800 transition-colors hover:border-blue-300 hover:bg-blue-50 disabled:cursor-default disabled:border-dashed disabled:bg-gray-50 disabled:text-gray-400 dark:border-gray-700 dark:text-gray-100 dark:hover:border-blue-500 dark:hover:bg-blue-900/30 dark:disabled:bg-gray-800/40 dark:disabled:text-gray-500';

/**
 * «Переместить…» for a sub-point: every place the plan has for it — under any point of any section. One press
 * chooses a place. The list is read from the plan as it is shown now, so a place offered is a place that exists;
 * a locked point is named and offers none.
 */
export default function MoveSubPointDialog({ outline, subPointId, lockedPointIds, onMove, onPromote, onClose }: MoveSubPointDialogProps) {
  const { t } = useTranslation();
  const home = findSubPointParent(outline, subPointId);
  // The sub-point was removed, or became a point, while the window stood open: there is nothing left to move.
  useEffect(() => { if (!home) onClose(); }, [home, onClose]);
  if (!home) return null;
  const points = outlineSubpointPlaces(outline, subPointId);
  const promotion = outlineSubpointPromotionPlaces(outline, subPointId);
  const canPromote = canPromoteOutlineSubPoint(home.point.id, lockedPointIds);
  const subPoint = home.point.subPoints![home.index];

  return (
    <FormDialog title={t('structure.moveSubPointTitle', { subPoint: subPoint.text })} onClose={onClose} size="compact" dismissOnBackdrop>
      <div className="mt-4 space-y-5">
        {SECTION_KEYS.map(section => {
          const here = points.filter(entry => entry.section === section);
          return (
            <section key={section} aria-label={getSectionLabel(t, section)}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{getSectionLabel(t, section)}</h3>
              <div className="mt-2 space-y-3">
                {here.map(({ point, places }) => {
                  // Two points with the same words are told apart by their order, as the point's own window tells them.
                  const name = outlinePointText(outline, point.id);
                  return (
                    <div key={point.id} role="group" aria-label={name}>
                      <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{name}</p>
                      {lockedPointIds.has(point.id)
                        ? <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('structure.moveSubPointLocked')}</p>
                        : <ul className="mt-1.5 space-y-1">
                          {places.map(place => (
                            <li key={`${place.gap.previous ?? ''}|${place.gap.next ?? ''}`}>
                              <button type="button" disabled={place.current} onClick={() => onMove(place.gap)} className={PLACE}>
                                <span className="min-w-0 break-words">
                                  {place.after ? t('structure.moveSubPointAfter', { subPoint: outlinePointText(outline, place.after.id, { fullText: true }) })
                                    : places.length > 1 ? t('structure.movePointToStart') : t('structure.moveSubPointIntoPoint')}
                                </span>
                                {place.current && <span className="shrink-0 text-xs">{t('structure.movePointHere')}</span>}
                              </button>
                            </li>
                          ))}
                        </ul>}
                    </div>
                  );
                })}
              </div>
              <div role="group" aria-label={t('structure.moveSubPointPromote')} className="mt-3">
                <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{t('structure.moveSubPointPromote')}</p>
                {!canPromote ? <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('structure.pointLocked')}</p>
                  : <ul className="mt-1.5 space-y-1">
                    {promotion.filter(place => place.gap.section === section).map(place => (
                      <li key={place.gap.previous ?? ''}>
                        <button type="button" onClick={() => onPromote(place.gap)} className={PLACE}>
                          <span className="min-w-0 break-words">
                            {place.after ? t('structure.movePointAfter', { point: outlinePointText(outline, place.after.id) })
                              : t('structure.moveSubPointPromoteToStart')}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>}
              </div>
            </section>
          );
        })}
      </div>
    </FormDialog>
  );
}
