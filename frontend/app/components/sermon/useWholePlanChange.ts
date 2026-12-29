import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useStructureWriter } from '@/components/sermon/structureWriter';
import { useTranslation } from '@locales/useTranslation';

import type { Sermon, SermonOutline } from '@/models/models';
import type { OutlinePlanChange } from '@/utils/outlinePointRemoval';

/** How long «Отменить» stays on the screen after a command of the whole plan. */
const UNDO_OFFER_MS = 10_000;

export interface WholePlanChangeOptions {
  /** The board is held: a command of the whole plan would land under it. */
  disabled?: boolean;
  /** The sketches moved on this board: «Отменить» leaves those moved since the command where they were put. */
  sketchMoves?: { movedSince(change: OutlinePlanChange): ReadonlySet<string>; removalMade(change: OutlinePlanChange): void };
}

/**
 * ONE COMMAND OF THE WHOLE PLAN AND ITS «ОТМЕНИТЬ» — a template applied, the plan cleared, a structure accepted.
 *
 * The command runs as one edit of the sermon as it is at that moment (`changeOutlinePlan`) and hands back what it took, so
 * the undo returns the points with their thoughts, sketches and plan text in one write. The screens decide what the new
 * plan is and what to ask first; how it is written, said and taken back is here.
 */
export function useWholePlanChange({ disabled = false, sketchMoves }: WholePlanChangeOptions = {}) {
  const { t } = useTranslation();
  const writer = useStructureWriter();
  // One command of the whole plan at a time: the next one must see the plan the first left.
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const held = useRef(disabled);
  held.current = disabled;
  // The offers to undo belong to this open screen: they leave with it, and none appears after it.
  const offers = useRef(new Set<string | number>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const made = offers.current;
    return () => { alive.current = false; made.forEach(id => toast.dismiss(id)); };
  }, []);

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
   * `plan` gives the new plan from the sermon as it is when the edit runs. `named`: how many points the question said
   * would leave; fewer gone means some were locked or gone by then, and the person is told that the command did less
   * than it asked for. `made` is called once the device has taken the change.
   */
  const run = (plan: (current: Sermon) => SermonOutline, done: string, named = 0, made?: () => void) => {
    if (!writer.changeOutlinePlan || !begin()) return;
    void writer.changeOutlinePlan(plan).then(change => {
      if (!alive.current) return;
      made?.();
      if (!change) { toast.info(t('structure.planCommands.unchanged')); return; }
      sketchMoves?.removalMade(change);
      const words = change.removed.length < named ? `${done}. ${t('structure.planCommands.partly')}` : done;
      if (!writer.restoreOutlinePlanChange) { toast.success(words); return; }
      offers.current.add(toast.success(words, { duration: UNDO_OFFER_MS, action: { label: t('structure.undo'), onClick: () => undo(change) } }));
    }, saveFailed).finally(end);
  };

  return { run, busy, available: Boolean(writer.changeOutlinePlan) };
}
