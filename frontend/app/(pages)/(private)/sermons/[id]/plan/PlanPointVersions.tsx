import { ChevronLeft, ChevronRight } from 'lucide-react';
import React from 'react';

import { PlanComparison, PlanComparisonLegend } from '@/components/plan/PlanComparison';
import { formatDateForLocale, formatDateTimeForLocale } from '@/utils/dateFormatter';
import { useTranslation } from '@locales/useTranslation';

import type { PlanPointResult } from './planPointResult.client';
import type { PlanVersionActions, ShownVersions } from './usePlanPointVersions';

const QUIET_BUTTON = 'min-h-[44px] rounded px-1 font-medium text-blue-700 underline-offset-4 hover:underline disabled:opacity-50 dark:text-blue-300 sm:min-h-0';
const QUIET_LINE = 'flex flex-wrap items-center gap-x-2 text-sm text-gray-600 dark:text-gray-300';
/** Under a finger each part of the turner is taller than it looks. */
const TALL_FOR_TOUCH = "relative before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[''] sm:before:hidden";
const TURN_BUTTON = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-gray-600 transition-colors hover:bg-gray-200 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-30 disabled:hover:bg-transparent dark:text-gray-300 dark:hover:bg-gray-700 dark:hover:text-white dark:disabled:hover:bg-transparent sm:w-7';

/**
 * ‹ 2 of 3 › — the texts of the point in the order they were made (owner, 2026-12-22, variant 3 of the board: «листать
 * во времени»). The count itself shows the difference from the text that stands. Beside it the point has one button more,
 * its Save: it saves the version on the screen.
 */
export function PlanVersionTurn({ pointId, versions, actions, ...said }: { pointId: string; versions: ShownVersions; actions: PlanVersionActions;
  /** False where the difference is shown another way. */
  comparable?: boolean }) {
  const { t } = useTranslation();
  const { list, at, compared, settling } = versions;
  const comparable = versions.comparable && said.comparable !== false;
  if (list.length < 2) return null;
  const count = t('plan.versions.count', { at: at + 1, all: list.length });
  return <span role="group" aria-label={t('plan.versions.label')} className="inline-flex shrink-0 items-center rounded-md ring-1 ring-gray-300 dark:ring-gray-600">
    <button type="button" className={`${TURN_BUTTON} ${TALL_FOR_TOUCH}`} disabled={at === 0 || settling} onClick={() => actions.turn(pointId, -1)}
      title={t('plan.versions.earlier')} aria-label={t('plan.versions.earlier')}><ChevronLeft className="h-4 w-4" /></button>
    <button type="button" disabled={!comparable || settling} aria-pressed={compared} onClick={() => actions.compare(pointId)}
      title={comparable ? t('plan.versions.difference') : undefined} aria-label={comparable ? `${count}. ${t('plan.versions.difference')}` : count}
      className={`${TALL_FOR_TOUCH} h-8 whitespace-nowrap rounded px-1.5 text-[13px] font-semibold tabular-nums transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${compared
        ? 'bg-gray-200 text-gray-900 dark:bg-gray-600 dark:text-white'
        : 'text-gray-700 enabled:hover:bg-gray-200 dark:text-gray-200 dark:enabled:hover:bg-gray-700'}`}>{count}</button>
    <button type="button" className={`${TURN_BUTTON} ${TALL_FOR_TOUCH}`} disabled={at === list.length - 1 || settling} onClick={() => actions.turn(pointId, 1)}
      title={t('plan.versions.later')} aria-label={t('plan.versions.later')}><ChevronRight className="h-4 w-4" /></button>
    {/* The focus stays on the arrow, whose name does not change: where the turn has led is said aloud. */}
    <span aria-live="polite" className="sr-only">{count}</span>
  </span>;
}

/** What the Save of the point does while there are versions to choose from. */
export const versionSaveLabel = ({ shown }: ShownVersions) => shown.kind === 'ai' || shown.kind === 'device' ? 'plan.versions.save' : 'plan.versions.keep';

/** The day it was made, and for today the hour: «с 19 декабря», «с 10:05». */
function useSince(madeAtMs: number | undefined): string | undefined {
  const { language } = useTranslation();
  if (madeAtMs === undefined) return undefined;
  const made = new Date(madeAtMs), now = new Date();
  if (made.toDateString() === now.toDateString()) return formatDateTimeForLocale(made, language, { hour: 'numeric', minute: '2-digit' });
  return formatDateForLocale(made, language, { day: 'numeric', month: 'long', ...(made.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
}

/** What has waited, and for how long: the choice between texts, a text for an empty point, or his own words. */
function reminder({ list, shown, comparable }: ShownVersions, kind: string, date: string | undefined): { key: string; date?: string } | undefined {
  // Unknown is its order against the words that stand; in an empty point there are none, and answers know their own order.
  if (shown.order === 'unknown' && comparable) return { key: 'plan.versions.unknown' };
  if (list.some(({ fresh }) => fresh)) return undefined;
  if (list.length > 1) return date ? { key: 'plan.versions.undecidedSince', date } : { key: 'plan.versions.undecided' };
  if (kind === 'ai') return date ? { key: 'plan.versions.newSince', date } : { key: 'plan.versions.new' };
  return date ? { key: 'plan.versions.yoursSince', date } : { key: 'plan.versions.yours' };
}

/**
 * One line under the name of the point: he came back to a text he had not decided about, and since when it waits. Of one
 * he has just asked for there is nothing to remind him.
 */
export function PlanVersionNotes({ versions }: { versions: ShownVersions }) {
  const { t } = useTranslation();
  const { list, shown, writing } = versions;
  const waiting = list.filter(({ kind }) => kind === 'ai' || kind === 'device').sort((a, b) => (b.madeAtMs ?? 0) - (a.madeAtMs ?? 0))[0];
  const date = useSince(waiting?.madeAtMs);
  if (writing || !waiting) return null;
  const said = reminder(versions, waiting.kind, date);
  return <>
    {said && <p role="status" className="-mt-1 mb-2 text-[13.5px] font-medium leading-5 text-amber-800 dark:text-amber-300">{said.date ? t(said.key, { date: said.date }) : t(said.key)}</p>}
    {shown.outdated && <p role="status" className="mb-2 text-[13.5px] leading-5 text-amber-800 dark:text-amber-300">{t('plan.versions.outdated')}</p>}
  </>;
}

/** The words of one cell in the version on the screen: as a text, or over the words that stand in the plan. */
export function PlanVersionCell({ nodeId, versions, format, legend, children }: {
  nodeId: string;
  versions: ShownVersions;
  format: (nodeId: string, markdown: string) => string;
  /** What the two colours mean: said once a point. */
  legend: boolean;
  /** Draws a text the way the screen draws every other. */
  children: (markdown: string) => React.ReactNode;
}) {
  const { t } = useTranslation();
  const { shown, compared } = versions;
  const standing = versions.standing[nodeId] ?? '';
  const words = shown.cells[nodeId] ?? standing;
  if (!compared || !(nodeId in shown.cells)) return <>{children(format(nodeId, words))}</>;
  return <>
    {legend && <p className="mb-2 text-[13.5px] leading-5 text-gray-600 dark:text-gray-300"><PlanComparisonLegend goes={t('plan.versions.goes')} comes={t('plan.versions.comes')} /></p>}
    <PlanComparison before={format(nodeId, standing)} after={format(nodeId, words)} />
  </>;
}

/** A request for the point's text that has no answer: on its way, late, never started or not worked out. */
export function PlanPointRequest({ result, waiting, busy, onCheck, onResume, onDismiss }: {
  result: Exclude<PlanPointResult, { kind: 'ready' }>;
  /** The screen is still waiting for the answer by itself (`useRunningResultWait`). */
  waiting: boolean;
  busy: boolean;
  onCheck: () => void;
  onResume: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  // While the screen waits for the answer there is nothing to press.
  if (result.kind === 'pending' && waiting) return <p role="status" className={QUIET_LINE}>
    <span aria-hidden="true" className="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-solid border-blue-200 border-t-blue-600 dark:border-blue-800 dark:border-t-blue-300" />
    {t('plan.pointResultWaiting')}
  </p>;
  return <p role="status" className={QUIET_LINE}>
    <span>{t(result.kind === 'failed' ? result.message : result.receiptMissing ? 'plan.pointResultNotStarted' : 'plan.pointResultLate')}</span>
    {result.kind === 'failed' ? <button type="button" className={QUIET_BUTTON} disabled={busy} onClick={onDismiss}>{t('plan.pointResultDismiss')}</button> : <>
      <button type="button" className={QUIET_BUTTON} disabled={busy} onClick={onCheck}>{t('plan.pointResultCheck')}</button>
      {result.receiptMissing && <button type="button" className={QUIET_BUTTON} disabled={busy} onClick={onResume}>{t('plan.pointResultResume')}</button>}
    </>}
  </p>;
}
