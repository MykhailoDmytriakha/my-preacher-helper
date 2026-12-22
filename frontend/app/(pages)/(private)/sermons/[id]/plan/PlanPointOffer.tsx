import React, { useMemo, useState } from 'react';

import { PlanChangeCount, PlanComparison, PlanComparisonLegend } from '@/components/plan/PlanComparison';
import PlanMarkdown from '@/components/plan/PlanMarkdown';
import { useDiscardQuestion } from '@/hooks/useConfirm';
import { INNER_FRAME_SIDE } from '@/utils/phoneWidth';
import { countPlanChanges } from '@/utils/planComparison';
import { useTranslation } from '@locales/useTranslation';

import type { PlanNode } from './planNodes';
import type { PlanOffer } from './planOffers';
import type { PlanPointResult } from './planPointResult.client';

/** What the person can do with a text that is not in the plan. */
export type PlanOfferActions = {
  take: (pointId: string, offer: PlanOffer) => Promise<void>;
  keep: (offer: PlanOffer) => void;
  /** Opens one of the texts named by a quiet line; nothing closes it again. */
  show: (pointId: string, offerId?: string) => void;
};

/** The words of an offer: each says what it is and what a press does, by which of the two texts is the later one. */
const WORDS = {
  later: { take: 'plan.offer.takeNew', keep: 'plan.offer.keepOld', offered: 'plan.offer.viewNew', standing: 'plan.offer.viewOld' },
  unknown: { take: 'plan.offer.takeThis', keep: 'plan.offer.keepPlan', offered: 'plan.offer.viewThis', standing: 'plan.offer.viewPlan' },
  earlier: { take: 'plan.offer.takeEarlier', keep: 'plan.offer.dropEarlier', offered: 'plan.offer.viewEarlier', standing: 'plan.offer.viewPlan' },
} as const;
const titleOf = ({ order, kind }: PlanOffer) => order === 'later'
  ? kind === 'ai' ? 'plan.offer.aiTitle' : 'plan.offer.deviceTitle'
  : order === 'unknown' ? 'plan.offer.unknownTitle' : 'plan.offer.earlierTitle';

const QUIET_BUTTON = 'min-h-[44px] rounded px-1 font-medium text-blue-700 underline-offset-4 hover:underline disabled:opacity-50 dark:text-blue-300 sm:min-h-0';
const QUIET_LINE = 'flex flex-wrap items-center gap-x-2 text-sm text-gray-600 dark:text-gray-300';

/** What of the two texts is on the screen: the one that is offered, the one that stands, or one over the other. */
type OfferView = 'offered' | 'standing' | 'difference';

/** One of three, in the look of the plan's own switch (`PlanModeSwitch`). */
function OfferViewSwitch({ view, names, count, onTurn }: {
  view: OfferView;
  names: Readonly<Record<OfferView, string>>;
  count: Parameters<typeof PlanChangeCount>[0];
  onTurn: (view: OfferView) => void;
}) {
  const { t } = useTranslation();
  return <div role="group" aria-label={t('plan.offer.viewLabel')} className="inline-flex max-w-full rounded-lg bg-gray-200/70 p-1 dark:bg-gray-700/50">
    {(['offered', 'standing', 'difference'] as const).map((name) => <button key={name} type="button" aria-pressed={view === name} onClick={() => onTurn(name)}
      className={`flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-sm font-medium transition-colors sm:min-h-[34px] sm:px-3 ${view === name
        ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-600 dark:text-white'
        : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'}`}>
      {names[name]}{name === 'difference' && <>{' '}<PlanChangeCount {...count} /></>}
    </button>)}
  </div>;
}

/**
 * A text of the point that is not in the plan, in the place of the text it is about, and two buttons, either of which
 * finishes the matter (owner, 2026-12-21: «понятные кнопки»).
 *
 * A text he has just asked for stands as a text: he waited for it, not for a comparison. One he left undecided and found
 * on coming back opens as the comparison — what was and what comes (owner, 2026-12-21). The switch shows the other views.
 */
export function PlanPointOffer({ pointId, offer, nodes, visible, format, unsaved, opened, busy, actions, onResize, subheadingClass = '' }: {
  pointId: string;
  offer: PlanOffer;
  nodes: readonly PlanNode[];
  visible: Readonly<Record<string, string>>;
  format: (nodeId: string, markdown: string) => string;
  /** The point holds words that are not saved: the comparison is with them. */
  unsaved: boolean;
  /** Opened from a quiet line: it can be put away without an answer. */
  opened: boolean;
  busy: boolean;
  actions: PlanOfferActions;
  /** Another view is another height: a screen that keeps two cards level measures them anew. */
  onResize?: () => void;
  subheadingClass?: string;
}) {
  const { t } = useTranslation();
  const { askBeforeDiscard, discardDialog } = useDiscardQuestion('text');
  // Words he has typed and not saved are nowhere else: that they would go is what he sees first.
  const [chosen, setChosen] = useState<OfferView>(offer.fresh && !unsaved ? 'offered' : 'difference');
  const [taking, setTaking] = useState(false);
  const words = WORDS[offer.order];
  const standing = nodes.some(({ id }) => visible[id]?.trim());
  // With nothing written in the point there is one text, and nothing to compare it with.
  const view = standing ? chosen : 'offered';
  const pairs = JSON.stringify(Object.entries(offer.cells).map(([id, text]) => [format(id, visible[id] ?? ''), format(id, text)]));
  const count = useMemo(() => countPlanChanges(JSON.parse(pairs) as [string, string][]), [pairs]);
  const take = async () => {
    if (taking) return;
    setTaking(true);
    try { await actions.take(pointId, offer); } finally { setTaking(false); }
  };
  const button = 'min-h-[44px] flex-auto rounded-lg px-3 py-2 text-[15px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50';
  return (
    <section aria-label={t(titleOf(offer))} data-testid="plan-point-offer"
      className="overflow-hidden rounded-md border border-gray-200 bg-gray-50/70 dark:border-gray-600/70 dark:bg-gray-900/20">
      <div className={`py-4 ${INNER_FRAME_SIDE[4]}`}>
        <div className="flex items-start justify-between gap-2">
          <h4 className="text-[15px] font-semibold text-gray-900 dark:text-gray-100">{t(titleOf(offer))}</h4>
          {opened && <button type="button" className={`${QUIET_BUTTON} -my-2 shrink-0 text-sm`} onClick={() => actions.show(pointId)}>{t('plan.offer.hide')}</button>}
        </div>
        {standing && <div className="mb-3 mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <OfferViewSwitch view={view} count={count} names={{ offered: t(words.offered), standing: t(words.standing), difference: t('plan.offer.viewDifference') }}
            onTurn={(next) => { setChosen(next); onResize?.(); }} />
          {view !== 'offered' && <p className="flex flex-wrap items-center gap-x-3 text-[13.5px] leading-5 text-gray-600 dark:text-gray-300">
            {view === 'standing' ? <span>{t(unsaved ? 'plan.offer.standsUnsaved' : 'plan.offer.standsSaved')}</span> : <>
              <span>{t(unsaved ? 'plan.offer.againstUnsaved' : 'plan.offer.againstSaved')}</span>
              <PlanComparisonLegend goes={t('plan.offer.goes')} comes={t('plan.offer.comes')} />
            </>}
          </p>}
        </div>}
        {offer.order === 'unknown' && <p className="mb-2 text-[13.5px] leading-5 text-gray-600 dark:text-gray-300">{t('plan.offer.unknownHint')}</p>}
        {offer.outdated && <p role="status" className="mb-2 text-[13.5px] leading-5 text-amber-700 dark:text-amber-300">{t('plan.offer.outdated')}</p>}
        <div className="space-y-3">
          {nodes.map((node) => {
            const before = format(node.id, visible[node.id] ?? '');
            const changed = node.id in offer.cells;
            const after = changed ? format(node.id, offer.cells[node.id]) : before;
            const text = view === 'standing' ? before : after;
            // The point's own cell has no name of its own: with no words in it there is nothing to show.
            if (node.kind === 'point' && !(view === 'difference' && changed) && !text.trim() && nodes.length > 1) return null;
            return <div key={node.id}>
              {node.kind === 'subPoint' && <h5 className={`mb-1 flex items-baseline gap-2 text-base font-semibold ${subheadingClass}`}>
                <span className="shrink-0 opacity-60">{node.label}</span>
                <span className="min-w-0 flex-1">{node.heading}</span>
              </h5>}
              {changed && view === 'difference' ? <PlanComparison before={before} after={after} />
                : <PlanMarkdown markdown={text.trim() ? text : t('plan.noContentYet')}
                  className="prose prose-sm md:prose-base dark:prose-invert max-w-none prose-scaled" />}
            </div>;
          })}
        </div>
      </div>
      <div className={`flex gap-2 border-t border-gray-200 py-2.5 dark:border-gray-600/70 ${INNER_FRAME_SIDE[4]}`}>
        <button type="button" disabled={busy || taking} onClick={() => void take()} className={`${button} bg-green-700 text-white hover:bg-green-800`}>
          {t(words.take)}
        </button>
        <button type="button" disabled={busy || taking}
          // Words of the AI can be asked for again; words typed by hand are nowhere else.
          onClick={() => void askBeforeDiscard(offer.kind === 'device', () => actions.keep(offer))}
          className={`${button} border border-gray-300 text-gray-800 hover:bg-gray-100 dark:border-gray-500 dark:text-gray-100 dark:hover:bg-gray-700`}>
          {t(words.keep)}
        </button>
      </div>
      {discardDialog}
    </section>
  );
}

const quietWords = ({ order, kind }: PlanOffer) => order === 'earlier' ? 'plan.offer.quietEarlier'
  : order === 'later' && kind === 'ai' ? 'plan.offer.quietNew' : 'plan.offer.quietDevice';

/** Texts of the point that do not stand in it: an earlier one, or a new one that came while the point is being written. */
export function PlanQuietOffers({ pointId, offers, show }: { pointId: string; offers: readonly PlanOffer[]; show: PlanOfferActions['show'] }) {
  const { t } = useTranslation();
  return <>{offers.map((offer) => <p key={offer.id} role="status" className={QUIET_LINE}>
    <span>{t(quietWords(offer))}</span>
    <button type="button" className={QUIET_BUTTON} onClick={() => show(pointId, offer.id)}>{t('plan.offer.show')}</button>
  </p>)}</>;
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
