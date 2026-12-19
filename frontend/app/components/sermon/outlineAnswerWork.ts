import { useSyncExternalStore } from 'react';

import { serializeContent } from '@/utils/contentFingerprint';
import { tryHoldUntilReleased, waitForTabLockRelease } from '@/utils/openInTab';

import type { OutlineConflictController, OutlineConflictRecord } from '@/components/plan-editor/useOutlineConflict';

type Stage = 'writing' | 'anotherTab' | 'waiting';
// A notice can remount in the same tab, and the same sermon can open in a second tab. The page owns
// retry state. The browser releases its lock even if the writing tab closes without an answer.
const active = new Map<string, Stage>();
const retry = new Map<string, 'failed' | 'confirm'>();
// Only this exact answer, chosen here while another write was in flight, may wait its turn.
// A persisted choice alone cannot prove that it was not dismissed during a storage failure.
const waitingForTurn = new WeakSet<OutlineConflictRecord>();
export function deferOutlineAnswer(answer: OutlineConflictRecord) {
  waitingForTurn.add(answer);
}

const watchers = new Set<() => void>();
let version = 0;
const changed = () => { version += 1; watchers.forEach(watch => watch()); };
const watch = (onChange: () => void) => { watchers.add(onChange); return () => { watchers.delete(onChange); }; };
const answerKey = (key: string, value: OutlineConflictRecord) => JSON.stringify([key, serializeContent(value)]);

export function useOutlineAnswerStage(identity: string) {
  useSyncExternalStore(watch, () => version, () => version);
  return active.get(identity);
}

export function useOutlineAnswerWork({ identity, record, choices }: OutlineConflictController) {
  const stage = useOutlineAnswerStage(identity);
  const paused = record?.payload.resolution === 'local' && choices.selectedKey && retry.get(answerKey(choices.selectedKey, record));
  // Only identical answers (including ancestor, title choice and revision) are one decision.
  const selected = record && serializeContent(record);
  const seen = new Set<string>();
  const copies = choices.copies.filter(copy => {
    if (copy.value.payload.resolution !== 'local') return true;
    const value = serializeContent(copy.value);
    if (selected === value) return copy.key === choices.selectedKey;
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
  return { stage, paused, copies };
}

/** Never treat a missing answer as permission to send a second write. A late outcome still owns its copy. */
export async function runOutlineAnswer(recovery: OutlineConflictController, target: OutlineConflictRecord,
  action: 'resume' | 'save' | 'remove', run: () => Promise<void>, onError: (error: unknown) => void) {
  const { identity, choices } = recovery;
  const held = choices.capture();
  if (held?.value !== target || active.has(identity)) return;
  const key = answerKey(held.key, target);
  const release = recovery.holdSelection();
  const lock = 'outline-answer:' + identity;
  const stage = (next: Stage) => { active.set(identity, next); changed(); };
  retry.delete(key);
  stage('writing');
  const timer = setTimeout(() => stage('waiting'), 15_000);
  let unlock: (() => Promise<void>) | null = null;
  let verified = false;
  try {
    let localOnly = false;
    unlock = await tryHoldUntilReleased(lock, () => { localOnly = true; });
    // Without a lock this page cannot know if a neighbouring tab already submitted an old answer.
    if (localOnly && action === 'resume') {
      retry.set(key, 'confirm');
      return;
    }
    if (!unlock) {
      stage('anotherTab');
      await waitForTabLockRelease(lock, new AbortController().signal);
      await choices.recheck();
      // If the other tab closed before the outcome was kept, leave this exact copy for an explicit retry.
      if (recovery.get() === target) retry.set(key, 'confirm');
      return;
    }
    // Storage events can arrive after the lock, and IndexedDB sends none.
    await choices.recheck();
    verified = true;
    if (recovery.get() !== target) return;
    if (action === 'resume' && !waitingForTurn.delete(target)) {
      retry.set(key, 'confirm');
      return;
    }
    await run();
  } catch (error) {
    retry.set(key, verified && action !== 'remove' ? 'failed' : 'confirm');
    onError(error);
  } finally {
    clearTimeout(timer);
    await unlock?.();
    active.delete(identity);
    release();
    changed();
  }
}
