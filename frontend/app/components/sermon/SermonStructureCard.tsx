'use client';

import { ChevronRight } from 'lucide-react';
import React, { useId, useRef, useState } from 'react';

import { useAiUsage } from '@/hooks/useAiUsage';
import { useRecordingDrafts } from '@/hooks/useRecordingDrafts';
import { SECTION_KEYS } from '@/utils/outlineDnd';
import { countOutlinePoints, outlineWithTemplate } from '@/utils/outlineTemplates';
import { cleanStructure, outlineOfStructure, pointsBesideStructure, pointsHoldNothing, sameStructure, STRUCTURE_THOUGHTS_MIN, structureOfOutline, thoughtsForStructure } from '@/utils/sermonStructure';
import { useTranslation } from '@locales/useTranslation';

import SermonStructureWindow from './SermonStructureWindow';
import { useSermonStructure } from './useSermonStructure';
import { useWholePlanChange } from './useWholePlanChange';

import type { Sermon } from '@/models/models';

/** The structure drawn small: the introduction, three points, the conclusion. */
const POINT_BARS = (colour: string) => [colour, colour, colour];
const BARS = {
  onBlue: ['w-5 bg-amber-400', ...POINT_BARS('bg-blue-200'), 'w-5 bg-green-400'],
  plain: ['w-5 bg-amber-500 dark:bg-amber-400', ...POINT_BARS('bg-blue-500 dark:bg-blue-300'), 'w-5 bg-green-600 dark:bg-green-400'],
};

/**
 * The way to the structure of the whole sermon, over the list where its points stand. Offered while the points hold nothing:
 * once thoughts lie under them, a new structure would take the points from under the thoughts, and that is another question.
 * What he left inside without sending — words, or a recording — keeps the card: there is no other way to them.
 * The whole card is one button (his choice of five, 2026-12-29).
 */
export default function SermonStructureCard({ sermon }: { sermon: Sermon }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [nameId, aboutId] = [useId(), useId()];
  const { run, busy, available } = useWholePlanChange();
  const { aiBlocked } = useAiUsage();
  const work = useSermonStructure(sermon, aiBlocked);
  const { drafts: takes } = useRecordingDrafts('structure-edit', sermon.id);
  const free = pointsHoldNothing(sermon);
  const left = Boolean(work.text.trim()) || takes.length > 0;
  const offered = available && ((free && thoughtsForStructure(sermon).length >= STRUCTURE_THOUGHTS_MIN) || left);
  /** The points that stood on the page when he opened the window: only these he agrees to replace. */
  const seen = useRef<ReadonlySet<string>>(new Set());
  if (!offered && !open) return null;

  const points = countOutlinePoints(sermon.outline);
  const show = () => {
    seen.current = new Set(SECTION_KEYS.flatMap(section => (sermon.outline?.[section] ?? []).map(({ id }) => id)));
    setOpen(true);
    work.begin();
  };
  const accept = () => {
    if (!work.round) return;
    const structure = cleanStructure(work.round.structure);
    const done = () => setOpen(false);
    if (sameStructure(structure, structureOfOutline(sermon.outline))) { done(); return; }
    // The points he saw go; one added on another device meanwhile, or given a thought there, stays.
    run(current => outlineWithTemplate(current.outline, outlineOfStructure(structure), 'replace', pointsBesideStructure(current, seen.current)),
      t('structure.overview.accepted'), seen.current.size, done);
  };

  const built = structureOfOutline(sermon.outline);
  // His points in a row are the sermon said in one breath; before them — what the structure is made of, or that it waits for his word.
  const about = points ? (built.main.length ? built.main : [...built.introduction, ...built.conclusion]).map(({ name }) => name).join(', ')
    : work.rounds.length ? t('structure.overview.waiting') : t('structure.overview.fromThoughts', { count: thoughtsForStructure(sermon).length });

  return (
    <>
      <button type="button" onClick={show} aria-labelledby={nameId} aria-describedby={aboutId}
        className={`flex min-h-[4.75rem] w-full items-center gap-4 rounded-xl border px-4 py-3 text-left shadow-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900 ${points
          ? 'border-gray-200 bg-white text-gray-900 hover:border-blue-400 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 dark:hover:border-blue-400'
          : 'border-transparent bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-900 dark:hover:bg-blue-800'}`}>
        <span aria-hidden="true" className="grid w-9 shrink-0 gap-1">
          {(points ? BARS.plain : BARS.onBlue).map((bar, at) => <span key={at} className={`h-[5px] rounded-sm ${bar}`} />)}
        </span>
        <span className="min-w-0 flex-1">
          <span id={nameId} className="block text-lg font-bold leading-snug">{t(points ? 'structure.overview.open' : 'structure.overview.build')}</span>
          <span id={aboutId} className={`mt-0.5 block break-words text-[0.9375rem] leading-snug ${points ? 'text-gray-600 dark:text-gray-300' : 'text-blue-100'}`}>{about}</span>
        </span>
        <ChevronRight className="h-6 w-6 shrink-0" aria-hidden="true" />
      </button>
      {open && <SermonStructureWindow sermonId={sermon.id} title={sermon.title} work={work} inUse={!free} accepting={busy} onAccept={accept} onClose={() => setOpen(false)} />}
    </>
  );
}
