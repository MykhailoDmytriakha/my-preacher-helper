'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { DraftStorageNotice } from '@/components/DraftStorageNotice';
import { outlineWords } from '@/components/plan-editor/OutlineEditReview';
import SavedDraftCopyPicker from '@/components/SavedDraftCopyPicker';
import { deferOutlineAnswer, runOutlineAnswer, useOutlineAnswerWork } from '@/components/sermon/outlineAnswerWork';
import { FieldComparison } from '@/data-engine/DataSyncStatus';
import { isOutlineCollisionError } from '@/services/sermons.client';
import { serializeContent } from '@/utils/contentFingerprint';
import { OutlineCapture } from '@/utils/outlineCapture';
import { chooseOutlineLocalChanges, OutlineChoiceReviewRequiredError, readOutlineTextChoice } from '@/utils/outlineChoice';
import { SECTION_KEYS } from '@/utils/outlineDnd';
import { outlineOrEmpty } from '@/utils/scratchPlacement';
import { sortSubPointsByPosition } from '@/utils/subPoints';
import { writeFailureTranslationKey } from '@/utils/writeRecovery';
import { useTranslation } from '@locales/useTranslation';

import type { OutlineConflictController, OutlineConflictRecord } from '@/components/plan-editor/useOutlineConflict';
import type { StructureWriter } from '@/components/sermon/structureWriter';
import type { OutlinePoint, SermonOutline } from '@/models/models';
import type { OutlineTitleOpening } from '@/utils/sermonNoteText';

const PLAN_LABEL = 'structure.planQuestion.plan';
const ALERT = 'mx-3 mt-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10';
const PRIMARY = 'rounded-lg bg-amber-700 px-3 py-1.5 font-medium text-white transition-colors hover:bg-amber-800 disabled:opacity-50';
const SECONDARY = 'rounded-lg border border-amber-300 px-3 py-1.5 font-medium text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-50 dark:border-amber-500/40 dark:text-amber-200 dark:hover:bg-amber-500/20';

interface OutlineConflictQuestionProps {
  sermonId: string;
  writer: Pick<StructureWriter, 'updateSermonOutline'>;
  recovery: OutlineConflictController;
  /** The document holds a question of the engine's own: that one is answered first, and nothing is written past it. */
  engineQuestionOpen: boolean;
  /** Tells the page that the person has the question open here: the record is held by this question itself. */
  onAnswering?: (answering: boolean) => void;
}

const nodeIds = (outline: SermonOutline) => new Set(SECTION_KEYS.flatMap(section => outline[section] ?? [])
  .flatMap(point => [point.id, ...(point.subPoints ?? []).map(sub => sub.id)]));

/**
 * «My plan whole», without taking away what this side never had. A saved point that is neither in this plan nor
 * in its ancestor is not this side's deletion: it was added elsewhere, or — for a refused write of one column,
 * which carries only that column's section — it stands in a section the write did not hold. Such points stay,
 * after this side's own; a point this side deleted, moved or rewrote is this side's, wherever the saved plan has it.
 * Without the ancestor nothing can be told apart, and the plan is taken as it was kept.
 */
export function wholeOutlineChoice(mine: SermonOutline, base: SermonOutline | null | undefined, stored: SermonOutline | null): SermonOutline {
  if (base === undefined) return mine;
  const own = outlineOrEmpty(mine), known = new Set([...nodeIds(own), ...nodeIds(outlineOrEmpty(base ?? undefined))]), saved = outlineOrEmpty(stored ?? undefined);
  const unseen = (section: (typeof SECTION_KEYS)[number]): OutlinePoint[] => saved[section].filter(point => !known.has(point.id))
    .map(point => point.subPoints?.some(sub => known.has(sub.id)) ? { ...point, subPoints: point.subPoints.filter(sub => !known.has(sub.id)) } : point);
  // A sub-point added elsewhere under a point this side keeps stays under it, after this side's own.
  const savedPoints = new Map(SECTION_KEYS.flatMap(section => saved[section]).map(point => [point.id, point]));
  const withUnseenChildren = (point: OutlinePoint): OutlinePoint => {
    const added = sortSubPointsByPosition(savedPoints.get(point.id)?.subPoints).filter(sub => !known.has(sub.id));
    if (!added.length) return point;
    const last = (point.subPoints ?? []).reduce((max, sub) => Math.max(max, sub.position), 0);
    return { ...point, subPoints: [...(point.subPoints ?? []), ...added.map((sub, index) => ({ ...sub, position: last + index + 1 }))] };
  };
  const section = (name: (typeof SECTION_KEYS)[number]) => [...own[name].map(withUnseenChildren), ...unseen(name)];
  return { introduction: section('introduction'), main: section('main'), conclusion: section('conclusion') };
}

/**
 * THE QUESTION ABOUT A REFUSED PLAN, ANSWERED WHERE IT IS ASKED.
 *
 * A write of the plan that the server refused and the engine could not keep as its own comparison is kept on
 * this device with both versions (`useOutlineConflict`). The answer stands in the notice itself, on every page
 * that shows the plan. (Until 2026-12-07 the notice's button opened the «Редактор структуры» window for it.)
 *
 * The rules are the window's, read from the kept record rather than from a board:
 * - one disputed title or reminder is shown as two texts; anything else as two plans — what would be saved, and
 *   what is saved now;
 * - «keep mine» takes this side's changes and keeps what the other side did besides
 *   (`chooseOutlineLocalChanges`), then writes over the version that was shown; a refusal of that write puts a new
 *   question in the place of the answered copy;
 * - a record without its ancestor, or one whose changes cannot be told apart, is a choice between two whole plans
 *   (`wholeOutlineChoice`);
 * - a choice made here is submitted once. A previous page might have been unable to record its
 *   dismissal, so a recovered answer needs confirmation before it can change the plan.
 * Each button acts on the copy it was drawn for, and one write of the plan runs at a time.
 */
export function OutlineConflictQuestion({ sermonId, writer, recovery, engineQuestionOpen, onAnswering }: OutlineConflictQuestionProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { stage, paused, copies } = useOutlineAnswerWork(recovery);
  const busy = Boolean(stage);
  const engineBlocked = useRef(engineQuestionOpen);
  engineBlocked.current = engineQuestionOpen;
  const progress = stage && <p role="status" className="mt-2 text-amber-900 dark:text-amber-200">
    {t(stage === 'waiting' ? 'structure.planQuestion.waiting' : stage === 'anotherTab'
      ? 'structure.planQuestion.anotherTab' : 'structure.planQuestion.writing')}
  </p>;
  const { record, ready, choices, holdSelection } = recovery;
  const cleanup = record && choices.copies.some(copy => copy.value === record && copy.removalBlocked) ? record : null;
  const payload = cleanup ? null : record?.payload;
  const question = payload && payload.resolution !== 'local' ? payload : null;
  // Another copy of a question, kept beside the one in hand (another tab, an earlier refusal).
  const unreviewed = !question ? copies.find(copy => copy.key !== choices.selectedKey && copy.value.payload.resolution !== 'local') : undefined;

  // While the person is answering, nothing arriving from elsewhere may swap the copy under their eyes. (A write on
  // its way holds the copy by itself — see `write`.)
  useEffect(() => {
    if (!open) return;
    const release = holdSelection();
    return release;
  }, [open, holdSelection]);
  // The page hides the notice while something else holds the record; it must not hide it for this question's own hold.
  const answering = open || busy;
  useEffect(() => {
    if (!answering) return;
    onAnswering?.(true);
    return () => onAnswering?.(false);
  }, [answering, onAnswering]);
  // Closed once the question is answered — not while the device's storage is still being read (the record is not there yet).
  useEffect(() => { if (ready && !question) setOpen(false); }, [ready, question]);

  /**
   * Writes the answer `target` — a chosen plan — over the version the person was shown. It acts only while that
   * very copy is the one in hand, and the copy leaves only when the write is taken. Each write has its own capture:
   * what comes back for it cannot be silenced by anything started later.
   */
  const write = (target: OutlineConflictRecord, base: SermonOutline | null, action: 'save' | 'resume' = 'save') => {
    void runOutlineAnswer(recovery, target, action, async () => {
      // A question of the engine's own may have opened while we were checking the device copy.
      if (engineBlocked.current) return;
      const { outline, titleChoice } = target.payload;
      try {
        // This capture has only one input. Its own promise, unlike a shared capture's latest callback, is definitive.
        await new OutlineCapture(writer, sermonId).schedule({ outline, base, titleChoice,
          begin: () => ({ stored: () => undefined, failed: () => undefined }) });
      } catch (error) {
        if (!isOutlineCollisionError(error)) throw error;
        // Replace the answered copy even when another one is being read. The predecessor stays linked
        // until the new question is durable or the person explicitly dismisses it.
        await recovery.reask(target, error.comparison?.local ?? outline, error.baseline ? error.baseline.outline : base,
          error.serverOutline, error.comparison?.reviewWhole);
        return;
      }
      await recovery.retire(target);
    }, error => toast.error(t(writeFailureTranslationKey(error, 'errors.saveOutlineError'))));
  };
  const answer = (outline: SermonOutline, shown: SermonOutline | null, titleChoice?: OutlineTitleOpening) => {
    recovery.select(outline, shown, titleChoice);
    const chosen = recovery.get();
    // A second choice during a long wait is kept now. Its turn comes only after the first outcome.
    if (!chosen) return;
    if (busy) deferOutlineAnswer(chosen);
    else write(chosen, shown);
  };

  // Recheck the exact copy under the tab lock before offering or resuming it.
  const pendingAnswer = record && payload?.resolution === 'local' ? record : null;
  useEffect(() => {
    if (!ready || engineQuestionOpen || !pendingAnswer || paused || busy) return;
    write(pendingAnswer, pendingAnswer.payload.baseOutline ?? null, 'resume');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the write reads the record of this very render
  }, [ready, engineQuestionOpen, pendingAnswer, paused, busy]);

  const copyPicker = () => <SavedDraftCopyPicker className="mt-3 block" selectedKey={choices.selectedKey} onChange={choices.select} disabled={busy && stage !== 'waiting'}
    options={copies.map(copy => ({ key: copy.key, label: SECTION_KEYS.flatMap(section => copy.value.payload.outline[section] ?? [])
      .map(point => point.text).join(' · ') || t('plan.draftRecoveryEmpty') }))} />;
  const reviewOther = unreviewed && <button type="button" className={`mt-3 ${PRIMARY}`}
    onClick={() => choices.select(unreviewed.key)}>{t('freshness.reviewAction')}</button>;
  const heading = (wholeChoiceShown = false) => <>
    <p className="font-medium text-amber-900 dark:text-amber-200">{t('freshness.conflictTitle')}</p>
    <p className="mt-0.5 text-amber-800/80 dark:text-amber-200/70">
      {wholeChoiceShown ? t('structure.planQuestion.wholeDescription') : t('freshness.conflictDescription', { entity: t('freshness.entitySermon') })}
    </p>
  </>;
  if (cleanup) return <section role="alert" className={ALERT}>
    <p className="font-medium text-amber-900 dark:text-amber-200">{t('structure.planQuestion.cannotRemove')}</p>
    <p className="mt-2 whitespace-pre-wrap break-words">{outlineWords(cleanup.payload.outline, t)}</p>
    {copyPicker()}
    <button type="button" className={`mt-3 ${SECONDARY}`} disabled={busy} onClick={() => {
      choices.reload();
      if (recovery.get() === cleanup) recovery.clear();
    }}>{t('structure.planQuestion.removeCopy')}</button>
  </section>;

  if (!question) {
    // A choice that could not be written stays in sight, with a way to try again and a way to the other kept copies.
    if (pendingAnswer && paused) return <KeptPlanAnswer
      answer={pendingAnswer} recovery={recovery} confirm={paused === 'confirm'} disabled={busy || engineQuestionOpen}
      save={() => write(pendingAnswer, pendingAnswer.payload.baseOutline ?? null)}>
      {copyPicker()}
    </KeptPlanAnswer>;
    if (pendingAnswer && busy) return <section className={ALERT}>
      {progress}
      {choices.storageUnconfirmed && <DraftStorageNotice />}
      {copyPicker()}
      {reviewOther}
    </section>;
    if (!unreviewed) return null;
    return <section role="alert" className={ALERT}>
      {heading()}
      {reviewOther}
    </section>;
  }

  const server = question.serverOutline;
  const ancestorKnown = Object.prototype.hasOwnProperty.call(question, 'baseOutline');
  const textChoice = !question.reviewWhole && ancestorKnown ? readOutlineTextChoice(question.baseOutline, question.outline, server) : undefined;
  // What «keep mine» would save: this side's changes laid over the saved plan. `null`: they cannot be told apart.
  const kept = ((): SermonOutline | null => {
    if (question.reviewWhole || !ancestorKnown) return null;
    try { return textChoice?.acceptLocal() ?? chooseOutlineLocalChanges(question.baseOutline, question.outline, server); }
    catch (error) { if (error instanceof OutlineChoiceReviewRequiredError) return null; throw error; }
  })();
  const whole = kept === null;
  // What «my plan whole» would save.
  const mine = kept ?? wholeOutlineChoice(question.outline, ancestorKnown ? question.baseOutline : undefined, server);
  const title = textChoice?.kind === 'title' ? textChoice.opening : undefined;
  // Besides the one disputed text this side changed more: either button writes those changes too, so they are shown.
  const more = Boolean(textChoice) && serializeContent(textChoice!.acceptStored()) !== serializeContent(outlineOrEmpty(server ?? undefined));
  // The copy these buttons were drawn for is still the one in hand.
  const shown = () => {
    recovery.choices.reload();
    return recovery.get() === record;
  };

  const keepMine = () => { if (shown()) answer(mine, server, title); };
  const takeStored = () => {
    if (!shown()) return;
    if (!textChoice) { recovery.clear(); return; }
    // One disputed text: the stored words go into this side's plan, and everything else this side did is written.
    answer(textChoice.acceptStored(), outlineOrEmpty(server ?? undefined), title);
  };
  const waits = (busy && stage !== 'waiting') || engineQuestionOpen;

  return <section role="alert" className={ALERT}>
    {heading(open && whole)}
    {progress}
    {!open ? <button type="button" className={`mt-3 ${PRIMARY}`} onClick={() => setOpen(true)}>{t('freshness.reviewAction')}</button> : <>
      {choices.storageUnconfirmed && <div className="mt-3"><DraftStorageNotice /></div>}
      <div className="mt-3">
        {textChoice
          ? <FieldComparison comparison={{ valueKind: 'field', title: t(textChoice.kind === 'title' ? 'legacyRecovery.field.title' : 'planEditor.note.label'),
            mine: textChoice.mine ?? t('dataSync.emptyField'), stored: textChoice.stored ?? t('dataSync.emptyField') }} />
          : <FieldComparison comparison={{ valueKind: 'field', title: t(PLAN_LABEL),
            mine: outlineWords(mine, t), stored: outlineWords(server, t) }} />}
        {more && <div className="mt-3">
          <p className="mb-2 text-amber-900 dark:text-amber-200">{t('structure.planQuestion.restIsWritten')}</p>
          <FieldComparison comparison={{ valueKind: 'field', title: t(PLAN_LABEL), mine: outlineWords(mine, t), stored: outlineWords(server, t) }} />
        </div>}
      </div>
      {copyPicker()}
      {engineQuestionOpen && <p role="status" className="mt-3 text-amber-900 dark:text-amber-200">{t('structure.planQuestion.afterEngineQuestion')}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={PRIMARY} disabled={waits} onClick={keepMine}>
          {t(whole ? 'planEditor.useWholeLocalStructure' : textChoice?.kind === 'note' ? 'dataSync.useLocalVersion' : 'freshness.conflictKeepMine')}
        </button>
        <button type="button" className={SECONDARY} disabled={waits} onClick={takeStored}>
          {t(textChoice?.kind === 'note' || whole ? 'dataSync.useStoredVersion' : 'freshness.conflictTakeTheirs')}
        </button>
        <button type="button" className={SECONDARY} onClick={() => setOpen(false)}>{t('common.collapse')}</button>
      </div>
    </>}
  </section>;
}

function KeptPlanAnswer({ answer, recovery, confirm, disabled, save, children }: {
  answer: OutlineConflictRecord;
  recovery: OutlineConflictController;
  confirm: boolean;
  disabled: boolean;
  save: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const remove = () => void runOutlineAnswer(recovery, answer, 'remove', async () => {
    await recovery.retire(answer);
  }, () => toast.error(t('legacyRecovery.removeFailed')));

  return <section role="alert" className={ALERT}>
    <p className="font-medium text-amber-900 dark:text-amber-200">{t(confirm ? PLAN_LABEL : 'freshness.conflictTitle')}</p>
    <p className="mt-0.5 text-amber-800/80 dark:text-amber-200/70">{t(confirm ? 'structure.planQuestion.confirmResume' : 'structure.planQuestion.notWritten')}</p>
    {confirm && <p className="mt-2 whitespace-pre-wrap break-words">{outlineWords(answer.payload.outline, t)}</p>}
    {children}
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" className={PRIMARY} disabled={disabled} onClick={save}>
        {t(confirm ? 'buttons.save' : 'dataSync.retry')}
      </button>
      {confirm && <button type="button" className={SECONDARY} disabled={disabled} onClick={remove}>
        {t('structure.planQuestion.removeCopy')}
      </button>}
    </div>
  </section>;
}
