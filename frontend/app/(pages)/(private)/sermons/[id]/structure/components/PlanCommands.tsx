'use client';

import { BookmarkSquareIcon, Cog6ToothIcon, RectangleStackIcon, TrashIcon } from '@heroicons/react/24/outline';
import { useRouter } from 'next/navigation';
import React, { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { ListReadFeedback } from '@/components/ListReadFeedback';
import { useStructureWriter } from '@/components/sermon/structureWriter';
import { ActionsMenu, type MenuAction } from '@/components/ui/ActionsMenu';
import FormDialog, { FormActions, FormButton } from '@/components/ui/FormDialog';
import { FORM_INPUT_CLASS } from '@/components/ui/FormField';
import { useConfirm } from '@/hooks/useConfirm';
import { usePlanTemplates } from '@/hooks/usePlanTemplates';
import { newClientId } from '@/utils/clientId';
import { listReadState } from '@/utils/listReadState';
import { countOutlinePoints, outlineCleared, outlineWithTemplate, planReplacementCost, pointsThatStay, templateFromOutline } from '@/utils/outlineTemplates';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { useTranslation } from '@locales/useTranslation';

import type { SketchMoveLog } from '../sketchMoveLog';
import type { PlanTemplate, Sermon, SermonOutline } from '@/models/models';
import type { OutlinePlanChange } from '@/utils/outlinePointRemoval';

/** How long «Отменить» stays on the screen after a command of the whole plan. */
const UNDO_OFFER_MS = 10_000;
const MENU_BUTTON = 'inline-flex min-h-11 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:cursor-not-allowed disabled:opacity-50 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200';
const TEMPLATE_ROW = 'flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2 text-left text-sm text-gray-800 transition-colors hover:border-blue-300 hover:bg-blue-50 dark:border-gray-700 dark:text-gray-100 dark:hover:border-blue-500 dark:hover:bg-blue-900/30';
const WORDS = 'text-sm text-gray-600 dark:text-gray-300';
/** Longer than any name a person gives a template, far below what one write may carry. */
const TEMPLATE_NAME_MAX = 120;

interface PlanCommandsProps {
  /** The sermon as the board shows it now. */
  sermon: Sermon;
  /** The board is held (an AI sorting review): a command of the whole plan would land under it. */
  disabled?: boolean;
  /** The sketches moved on this board: «Отменить» leaves those moved since the command where they were put. */
  sketchMoves?: SketchMoveLog;
}

/**
 * THE COMMANDS OF THE WHOLE PLAN, behind «⋯» in the structure page's toolbar: start from a template or apply one,
 * save the plan as a template, go to the templates, clear the plan.
 *
 * Whatever takes points away asks first and says what leaves: the points, the thoughts under them and the plan
 * text written under them (owner, 2026-12-07). A lock pins the place, so the locked points stay
 * (`outlineTemplates.ts`). The command then runs as one edit of the sermon as it is at that moment
 * (`changeOutlinePlan`): it takes only the points the question named, leaves a point locked or added since, and
 * hands back what it took — so «Отменить» returns the points with their thoughts, sketches and plan text in one
 * write (`outlinePointRemoval.ts`).
 */
export function PlanCommands({ sermon, disabled = false, sketchMoves }: PlanCommandsProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const writer = useStructureWriter();
  const templateSource = usePlanTemplates(sermon.userId);
  const templatesRead = listReadState(templateSource);
  const { confirm, confirmDialog } = useConfirm();
  const [dialog, setDialog] = useState<'templates' | 'save' | null>(null);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  // One command of the whole plan at a time: the next one must see the plan the first left.
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const nameNow = useRef(name);
  nameNow.current = name;
  // A question is answered some time after it was asked: these are read at the moment of the answer.
  const shown = useRef(sermon);
  shown.current = sermon;
  const held = useRef(disabled);
  held.current = disabled;
  // The offers to undo belong to this open board: they leave the screen with it, and none appears after it.
  const offers = useRef(new Set<string | number>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const made = offers.current;
    return () => { alive.current = false; made.forEach(id => toast.dismiss(id)); };
  }, []);

  const points = countOutlinePoints(sermon.outline);
  // The template the person picked, as the list holds it now: one deleted in the meantime is no longer a choice.
  const chosen = chosenId ? templateSource.templates.find(template => template.id === chosenId) ?? null : null;
  const cost = chosen ? planReplacementCost(sermon) : null;
  const saveFailed = () => { if (alive.current) toast.error(t('errors.saveOutlineError', { defaultValue: 'Failed to save the outline' })); };

  /** No two writes of the whole plan at once, and none under a held board — a command and its «Отменить» alike. */
  const begin = (): boolean => {
    if (running.current) return false;
    if (held.current) { toast.info(t('structure.planCommands.boardHeld')); return false; }
    running.current = true;
    setBusy(true);
    return true;
  };
  const end = () => {
    running.current = false;
    if (alive.current) setBusy(false);
  };

  const undo = (change: OutlinePlanChange) => {
    if (!begin()) return;
    void writer.restoreOutlinePlanChange!(change, sketchMoves?.movedSince(change)).then(restored => {
      if (!alive.current) return;
      if (restored) toast.success(t('structure.planCommands.restored'));
      else toast.info(t('structure.planCommands.nothingToRestore'));
    }, saveFailed).finally(end);
  };

  /**
   * One command of the whole plan: `plan` gives the new plan from the sermon as it is when the edit runs.
   * `named`: how many points the question said would leave; fewer gone means some were locked or gone by then, and
   * the person is told that the command did less than it asked for.
   */
  const run = (plan: (current: Sermon) => SermonOutline, done: string, named = 0) => {
    if (!writer.changeOutlinePlan || !begin()) return;
    void writer.changeOutlinePlan(plan).then(change => {
      if (!alive.current) return;
      if (!change) { toast.info(t('structure.planCommands.unchanged')); return; }
      sketchMoves?.removalMade(change);
      const words = change.removed.length < named ? `${done}. ${t('structure.planCommands.partly')}` : done;
      if (!writer.restoreOutlinePlanChange) { toast.success(words); return; }
      offers.current.add(toast.success(words, { duration: UNDO_OFFER_MS, action: { label: t('structure.undo'), onClick: () => undo(change) } }));
    }, saveFailed).finally(end);
  };

  const closeTemplates = () => { setDialog(null); setChosenId(null); };
  /** `agreed`: the points the question said would leave. Replacing takes those and no other. */
  const apply = (template: PlanTemplate, mode: 'replace' | 'append', agreed: readonly string[]) => {
    closeTemplates();
    const named = new Set(agreed);
    run(current => outlineWithTemplate(current.outline, template.structure, mode, pointsThatStay(current, named)),
      t('structure.planCommands.templateApplied', { name: template.name }), mode === 'replace' ? named.size : 0);
  };
  // An empty plan has nothing to lose: the template goes in at once, added to whatever is there. Otherwise the person is asked first.
  const choose = (template: PlanTemplate) => {
    if (countOutlinePoints(shown.current.outline) === 0) apply(template, 'append', []); else setChosenId(template.id);
  };

  const clear = async () => {
    const asked = planReplacementCost(shown.current);
    if (!asked.points) { toast.info(t('structure.planCommands.nothingToClear')); return; }
    // The numbers go into the words as text: the window re-says them if the language changes while it is open.
    const values = { points: String(asked.points), thoughts: String(asked.thoughts), written: String(asked.written), locked: String(asked.locked) };
    const agreed = await confirm({
      title: { key: 'structure.planCommands.clearTitle' },
      description: { parts: [
        { key: 'structure.planCommands.clearCost', values },
        ...(asked.written ? [{ key: 'structure.planCommands.writtenLeaves', values }] : []),
        ...(asked.locked ? [{ key: 'structure.planCommands.lockedStay', values }] : []),
        { key: 'structure.planCommands.undoAfter' },
      ] },
      confirmText: { key: 'structure.planCommands.clearConfirm' },
    });
    if (!agreed) return;
    const named = new Set(asked.leaving);
    run(current => outlineCleared(current.outline, pointsThatStay(current, named)), t('structure.planCommands.cleared'), named.size);
  };

  const saveAsTemplate = async () => {
    const typed = name, templateName = typed.trim();
    // The plan may have emptied while the window stood open: an empty skeleton is not a template.
    if (!templateName || saving || countOutlinePoints(shown.current.outline) === 0) return;
    setSaving(true);
    const failed = () => { if (alive.current) toast.error(t('planTemplates.createError')); };
    try {
      await awaitWriteOperation(templateSource.createTemplate({
        id: newClientId(), userId: sermon.userId, name: templateName, structure: templateFromOutline(shown.current.outline),
      }), failed);
      // A name typed again while the first was being saved is a new template in the making: the window stays for it.
      if (alive.current && nameNow.current === typed) { setDialog(null); setName(''); }
    } catch {
      failed();
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  if (!writer.changeOutlinePlan) return null;
  const actions: MenuAction[] = [
    { key: 'templates', icon: RectangleStackIcon, onSelect: () => setDialog('templates'),
      label: t(points ? 'structure.planCommands.applyTemplate' : 'structure.planCommands.startFromTemplate') },
    ...(points ? [{ key: 'save', icon: BookmarkSquareIcon, label: t('structure.planCommands.saveAsTemplate'), onSelect: () => { setName(''); setDialog('save'); } }] : []),
    { key: 'manage', icon: Cog6ToothIcon, label: t('structure.planCommands.manageTemplates'), onSelect: () => router.push('/settings/templates') },
    ...(points ? [{ key: 'clear', icon: TrashIcon, label: t('structure.planCommands.clear'), danger: true, onSelect: () => { void clear(); } }] : []),
  ];

  return (
    <>
      <ActionsMenu label={t('structure.planCommands.menu')} disabled={disabled || busy} actions={actions} buttonClassName={MENU_BUTTON} />
      {confirmDialog}
      {dialog === 'templates' && !chosen && (
        <FormDialog title={t('structure.planCommands.templatesTitle')} onClose={closeTemplates} size="compact" dismissOnBackdrop>
          <div className="mt-4">
            <ListReadFeedback state={templatesRead} showIncomplete />
            {templatesRead === 'ready' && templateSource.templates.length === 0 && (
              <p className={WORDS}>{t('structure.planCommands.noTemplates')}</p>
            )}
            <ul className="space-y-1">
              {templateSource.templates.map(template => (
                <li key={template.id}>
                  <button type="button" onClick={() => choose(template)} className={TEMPLATE_ROW}>
                    <span className="min-w-0 break-words">{template.name}</span>
                    <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">
                      {t('structure.planCommands.templatePoints', { number: countOutlinePoints(template.structure) })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </FormDialog>
      )}
      {dialog === 'templates' && chosen && cost && (
        <FormDialog title={t('structure.planCommands.applyTitle', { name: chosen.name })} onClose={closeTemplates} size="form">
          <div className={`mt-4 space-y-2 ${WORDS}`}>
            {cost.points > 0 && <p>{t('structure.planCommands.applyReplaceCost', { points: cost.points, thoughts: cost.thoughts })}</p>}
            {cost.points > 0 && cost.written > 0 && <p>{t('structure.planCommands.writtenLeaves', { written: cost.written })}</p>}
            {cost.locked > 0 && <p>{t('structure.planCommands.lockedStay', { locked: cost.locked })}</p>}
            <p>{t('structure.planCommands.applyAppend')}</p>
            <p>{t('structure.planCommands.undoAfter')}</p>
          </div>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:justify-end">
            <FormButton variant="secondary" onClick={closeTemplates}>{t('common.cancel')}</FormButton>
            <FormButton variant="secondary" onClick={() => apply(chosen, 'append', [])}>{t('structure.planCommands.append')}</FormButton>
            {cost.points > 0 && (
              <button type="button" onClick={() => apply(chosen, 'replace', cost.leaving)}
                className="inline-flex items-center justify-center rounded-xl bg-red-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700">
                {t('structure.planCommands.replace')}
              </button>
            )}
          </div>
        </FormDialog>
      )}
      {dialog === 'save' && (
        <FormDialog title={t('structure.planCommands.saveTitle')} description={t('structure.planCommands.saveHint')} size="compact"
          onClose={() => setDialog(null)} closeDisabled={saving} onSubmit={event => { event.preventDefault(); void saveAsTemplate(); }}
          footer={<FormActions onCancel={() => setDialog(null)} cancelLabel={t('common.cancel')} submitLabel={t('common.save')}
            saving={saving} submitDisabled={!name.trim() || !points} cancelDisabled={saving} />}>
          <input type="text" value={name} onChange={event => setName(event.target.value)} autoFocus maxLength={TEMPLATE_NAME_MAX}
            aria-label={t('structure.planCommands.templateName')} placeholder={t('structure.planCommands.templateName')} className={FORM_INPUT_CLASS} />
        </FormDialog>
      )}
    </>
  );
}
