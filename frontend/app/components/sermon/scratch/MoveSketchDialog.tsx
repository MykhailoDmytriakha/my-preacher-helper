'use client';

import React, { useEffect } from 'react';

import FormDialog from '@/components/ui/FormDialog';
import { outlinePointText, shortSpokenText } from '@/utils/outlineDnd';
import { outlineSketchMovePlaces, type OutlineSketchChoice, type OutlineSketchGap } from '@/utils/scratchPlacement';
import { getSectionLabel } from '@lib/sections';
import { useTranslation } from '@locales/useTranslation';

import type { ScratchNote, SermonOutline } from '@/models/models';

interface MoveSketchDialogProps {
  outline: SermonOutline;
  notes: readonly ScratchNote[];
  sketchId: string;
  lockedPointIds: ReadonlySet<string>;
  onMove: (gap: OutlineSketchGap) => void;
  onClose: () => void;
}

const PLACE = 'flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2 text-left text-sm text-gray-800 transition-colors hover:border-blue-300 hover:bg-blue-50 disabled:cursor-default disabled:border-dashed disabled:bg-gray-50 disabled:text-gray-400 dark:border-gray-700 dark:text-gray-100 dark:hover:border-blue-500 dark:hover:bg-blue-900/30 dark:disabled:bg-gray-800/40 dark:disabled:text-gray-500';

function SketchPlaces({ gaps, onMove }: { gaps: OutlineSketchChoice[]; onMove: MoveSketchDialogProps['onMove'] }) {
  const { t } = useTranslation();
  return (
    <ul className="mt-1.5 space-y-1">
      {gaps.map(({ gap, after, current }) => {
        const label = after ? t('structure.moveSketchAfter', { sketch: shortSpokenText(after.text) })
          : gaps.length > 1 ? t('structure.movePointToStart')
            : t(!gap.place.pointId ? 'structure.moveSketchIntoPart'
              : gap.place.subPointId ? 'structure.moveSketchIntoSubPoint' : 'structure.moveSubPointIntoPoint');
        return (
          <li key={gap.beforeId ?? ''}>
            <button type="button" disabled={current} onClick={() => onMove(gap)} className={PLACE}>
              <span className="min-w-0 break-words">{label}</span>
              {current && <span className="shrink-0 text-xs">{t('structure.movePointHere')}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** One press chooses a gap in a part, under its point or sub-point. The list follows the outline shown on the board. */
export default function MoveSketchDialog({ outline, notes, sketchId, lockedPointIds, onMove, onClose }: MoveSketchDialogProps) {
  const { t } = useTranslation();
  const sections = outlineSketchMovePlaces(notes, outline, sketchId);
  const hasHome = sections.some(({ gaps, points }) => gaps.some(gap => gap.current) || points.some(point =>
    point.gaps.some(gap => gap.current) || point.subPoints.some(sub => sub.gaps.some(gap => gap.current))));
  // The sketch may be removed or leave the structure while the chooser is open.
  useEffect(() => { if (!hasHome) onClose(); }, [hasHome, onClose]);
  if (!hasHome) return null;

  return (
    <FormDialog title={t('structure.moveSketchTitle')} onClose={onClose} size="compact" dismissOnBackdrop>
      <div className="mt-4 space-y-5">
        {sections.map(({ section, gaps: partGaps, points }) => (
          <section key={section} aria-label={getSectionLabel(t, section)}>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{getSectionLabel(t, section)}</h3>
            <div className="mt-2 space-y-3">
              <div role="group" aria-label={t('scratch.sort.partWithoutPoint', { part: getSectionLabel(t, section) })}>
                <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{t('scratch.sort.loose')}</p>
                <SketchPlaces gaps={partGaps} onMove={onMove} />
              </div>
              {points.map(({ id, gaps, subPoints }) => {
                const name = outlinePointText(outline, id);
                const locked = lockedPointIds.has(id);
                return (
                  <div key={id} role="group" aria-label={name}>
                    <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{name}</p>
                    {locked ? <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('structure.moveSubPointLocked')}</p>
                      : <SketchPlaces gaps={gaps} onMove={onMove} />}
                    {subPoints.map(sub => {
                      const subName = outlinePointText(outline, sub.id);
                      return (
                        <div key={sub.id} role="group" aria-label={subName} className="ml-4 mt-2">
                          <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{subName}</p>
                          {!locked && <SketchPlaces gaps={sub.gaps} onMove={onMove} />}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </FormDialog>
  );
}
