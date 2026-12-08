'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';

import { DraftStorageNotice } from '@/components/DraftStorageNotice';
import { outlineWords } from '@/components/plan-editor/OutlineEditReview';
import SavedDraftCopyPicker from '@/components/SavedDraftCopyPicker';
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

import type { OutlineConflictController } from '@/components/plan-editor/OutlineConflictScope';
import type { OutlineConflictPayload, OutlineConflictRecord } from '@/components/plan-editor/useOutlineConflict';
import type { StructureWriter } from '@/components/sermon/structureWriter';
import type { OutlinePoint, SermonOutline } from '@/models/models';
import type { OutlineTitleOpening } from '@/utils/sermonNoteText';

const ALERT = 'mx-3 mt-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10';
const PRIMARY = 'rounded-lg bg-amber-600 px-3 py-1.5 font-medium text-white transition-colors hover:bg-amber-700 disabled:opacity-50';
const SECONDARY = 'rounded-lg border border-amber-300 px-3 py-1.5 font-medium text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-50 dark:border-amber-500/40 dark:text-amber-200 dark:hover:bg-amber-500/20';

/**
 * WHAT HAS BEEN DONE WITH EACH KEPT ANSWER SINCE THE PAGE LOADED: on its way, or failed for a reason other than a
 * refusal. Kept beside the component and named by the sermon and the answer's own words, not by an object: the
 * question is mounted anew (a quiet screen ending, another page of the same sermon) and a copy is read again from
 * storage, while the answer stays the same answer — it must not be sent twice, nor lose its «retry».
 * One write of a sermon's plan at a time: while one is on its way, nothing else about that sermon is answered or sent.
 */
const attempts = new Map<string, 'sending' | 'failed'>(), sending = new Map<string, number>(), watchers = new Set<() => void>();
let version = 0;
const changed = () => { version += 1; watchers.forEach(watch => watch()); };
const watch = (onChange: () => void) => { watchers.add(onChange); return () => { watchers.delete(onChange); }; };
const answerKey = (sermonId: string, payload: OutlineConflictPayload) => `${sermonId}\n${JSON.stringify(payload)}`;

interface OutlineConflictQuestionProps {
  sermonId: string;
  writer: Pick<StructureWriter, 'updateSermonOutline'>;
  recovery: OutlineConflictController;
  /** The document holds a question of the engine's own: that one is answered first, and nothing is written past it. */
  engineQuestionOpen: boolean;
  /** Tells the page that the person has the question open here (the page hides it while the plan editor window holds it). */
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
 * this device with both versions (`useOutlineConflict`). The pages used to show only a notice whose button opened
 * the plan editor window, the one place with the answer. The answer now stands in the notice itself, so no page
 * depends on that window.
 *
 * The rules are the window's, read from the kept record rather than from a board:
 * - one disputed title or reminder is shown as two texts; anything else as two plans — what would be saved, and
 *   what is saved now;
 * - «keep mine» takes this side's changes and keeps what the other side did besides
 *   (`chooseOutlineLocalChanges`), then writes over the version that was shown; a refusal of that write puts a new
 *   question in the place of the answered copy;
 * - a record without its ancestor, or one whose changes cannot be told apart, is a choice between two whole plans
 *   (`wholeOutlineChoice`);
 * - a choice made but not yet written (`resolution: 'local'`) is written without asking, as the window did on
 *   opening; one that could not be written says so and offers to try again.
 * Each button acts on the copy it was drawn for, and one write of the plan runs at a time.
 */
export function OutlineConflictQuestion({ sermonId, writer, recovery, engineQuestionOpen, onAnswering }: OutlineConflictQuestionProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useSyncExternalStore(watch, () => version, () => version);
  const busy = (sending.get(sermonId) ?? 0) > 0;
  const { record, ready, choices, holdSelection } = recovery;
  const payload = record?.payload;
  const question = payload && payload.resolution !== 'local' ? payload : null;
  // Another copy of a question, kept beside the one in hand (another tab, an earlier refusal).
  const unreviewed = !question ? choices.copies.find(copy => copy.key !== choices.selectedKey && copy.value.payload.resolution !== 'local') : undefined;

  // While the person is answering, nothing arriving from elsewhere may swap the copy under their eyes. (A write on
  // its way holds the copy by itself — see `write`.)
  useEffect(() => {
    if (!open) return;
    const release = holdSelection();
    return release;
  }, [open, holdSelection]);
  // The page hides the notice while the plan editor window holds the record; it must not hide it for its own hold.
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
  const write = (target: OutlineConflictRecord, base: SermonOutline | null) => {
    const key = answerKey(sermonId, target.payload);
    if (recovery.get() !== target || attempts.get(key) === 'sending' || (sending.get(sermonId) ?? 0) > 0) return;
    attempts.set(key, 'sending');
    sending.set(sermonId, (sending.get(sermonId) ?? 0) + 1);
    // The copy stays the one in hand until its write is back, whether or not this notice is still on the screen.
    const release = holdSelection();
    changed();
    let settled = false;
    const settle = (outcome?: 'failed') => {
      if (settled) return;
      settled = true;
      if (outcome) attempts.set(key, outcome); else attempts.delete(key);
      sending.set(sermonId, Math.max(0, (sending.get(sermonId) ?? 1) - 1));
      release();
      changed();
    };
    try {
      void new OutlineCapture(writer, sermonId).schedule({ outline: target.payload.outline, base, titleChoice: target.payload.titleChoice, begin: () => ({
        // Whatever goes wrong while the outcome is put away, the lock is released and the answer stays in sight.
        stored: () => { try { recovery.retire(target); settle(); } catch { settle('failed'); } },
        failed: (error, refused, baseAtRequest) => {
          if (!isOutlineCollisionError(error)) {
            toast.error(t(writeFailureTranslationKey(error, 'errors.saveOutlineError')));
            settle('failed');
            return;
          }
          try {
            // The plan changed again: the same words become a question again.
            const local = error.comparison?.local ?? refused, ancestor = error.baseline ? error.baseline.outline : baseAtRequest;
            // In the place of the answered copy while it is still the one in hand; the store keeps it until the new one is durable.
            if (recovery.get() === target) recovery.reask(target, local, ancestor, error.serverOutline, error.comparison?.reviewWhole);
            // Another copy is in hand (another tab took this one away): the new question is kept beside it without
            // taking its place, and the answered copy goes only once the question is safely stored.
            else if (recovery.retain(local, ancestor, error.serverOutline, error.comparison?.reviewWhole)) recovery.retire(target);
            settle();
          } catch { settle('failed'); }
        },
      }) }).catch(() => undefined);
    } catch {
      toast.error(t('errors.saveOutlineError'));
      settle('failed');
    }
  };
  const answer = (outline: SermonOutline, shown: SermonOutline | null, titleChoice?: OutlineTitleOpening) => {
    recovery.select(outline, shown, titleChoice);
    const chosen = recovery.get();
    if (chosen) write(chosen, shown);
  };

  // A choice already made and not yet written is written now — once per page load; after that it is offered below.
  const pendingAnswer = record && payload?.resolution === 'local' ? record : null;
  const attempt = pendingAnswer ? attempts.get(answerKey(sermonId, pendingAnswer.payload)) : undefined;
  useEffect(() => {
    if (!ready || engineQuestionOpen || !pendingAnswer || attempt || busy) return;
    write(pendingAnswer, pendingAnswer.payload.baseOutline ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the write reads the record of this very render
  }, [ready, engineQuestionOpen, pendingAnswer, attempt, busy]);

  const copyPicker = () => <SavedDraftCopyPicker className="mt-3 block" selectedKey={choices.selectedKey} onChange={choices.select} disabled={busy}
    options={choices.copies.map(copy => ({ key: copy.key, label: SECTION_KEYS.flatMap(section => copy.value.payload.outline[section] ?? [])
      .map(point => point.text).join(' · ') || t('plan.draftRecoveryEmpty') }))} />;
  const heading = (wholeChoiceShown = false) => <>
    <p className="font-medium text-amber-900 dark:text-amber-200">{t('freshness.conflictTitle')}</p>
    <p className="mt-0.5 text-amber-800/80 dark:text-amber-200/70">
      {wholeChoiceShown ? t('structure.planQuestion.wholeDescription') : t('freshness.conflictDescription', { entity: t('freshness.entitySermon') })}
    </p>
  </>;
  if (!question) {
    // A choice that could not be written stays in sight, with a way to try again and a way to the other kept copies.
    if (pendingAnswer && attempt === 'failed') {
      return <section role="alert" className={ALERT}>
        <p className="font-medium text-amber-900 dark:text-amber-200">{t('freshness.conflictTitle')}</p>
        <p className="mt-0.5 text-amber-800/80 dark:text-amber-200/70">{t('structure.planQuestion.notWritten')}</p>
        {copyPicker()}
        <button type="button" className={`mt-3 ${PRIMARY}`} disabled={busy || engineQuestionOpen}
          onClick={() => write(pendingAnswer, pendingAnswer.payload.baseOutline ?? null)}>{t('dataSync.retry')}</button>
      </section>;
    }
    if (!unreviewed) return null;
    return <section role="alert" className={ALERT}>
      {heading()}
      <button type="button" className={`mt-3 ${PRIMARY}`} onClick={() => choices.select(unreviewed.key)}>{t('freshness.reviewAction')}</button>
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
  const shown = () => recovery.get() === record;

  const keepMine = () => { if (shown()) answer(mine, server, title); };
  const takeStored = () => {
    if (!shown()) return;
    if (!textChoice) { recovery.clear(); return; }
    // One disputed text: the stored words go into this side's plan, and everything else this side did is written.
    answer(textChoice.acceptStored(), outlineOrEmpty(server ?? undefined), title);
  };
  const waits = busy || engineQuestionOpen;

  return <section role="alert" className={ALERT}>
    {heading(open && whole)}
    {!open ? <button type="button" className={`mt-3 ${PRIMARY}`} onClick={() => setOpen(true)}>{t('freshness.reviewAction')}</button> : <>
      {choices.storageUnconfirmed && <div className="mt-3"><DraftStorageNotice /></div>}
      <div className="mt-3">
        {textChoice
          ? <FieldComparison comparison={{ valueKind: 'field', title: t(textChoice.kind === 'title' ? 'legacyRecovery.field.title' : 'planEditor.note.label'),
            mine: textChoice.mine ?? t('dataSync.emptyField'), stored: textChoice.stored ?? t('dataSync.emptyField') }} />
          : <FieldComparison comparison={{ valueKind: 'field', title: t('structure.planQuestion.plan'),
            mine: outlineWords(mine, t), stored: outlineWords(server, t) }} />}
        {more && <div className="mt-3">
          <p className="mb-2 text-amber-900 dark:text-amber-200">{t('structure.planQuestion.restIsWritten')}</p>
          <FieldComparison comparison={{ valueKind: 'field', title: t('structure.planQuestion.plan'), mine: outlineWords(mine, t), stored: outlineWords(server, t) }} />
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
