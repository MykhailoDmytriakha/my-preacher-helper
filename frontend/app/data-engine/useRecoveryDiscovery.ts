'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useFailureNotice } from '@/hooks/useFailureNotice';
import { failureWords, type FailureWords } from '@/utils/actionFailureMessage';


import type { RecoveryCheck } from './recovery.client';

export interface RecoveryDiscoveryOptions<T> {
  identity: object;
  enabled: boolean;
  version: string;
  list: (check?: RecoveryCheck) => Promise<T[]>;
  recover: (id: string) => Promise<void>;
}

/** Discover previous work automatically; only an explicit action may restore it. */
export function useRecoveryDiscovery<T>({ identity, enabled, version, list, recover }: RecoveryDiscoveryOptions<T>) {
  // The list's failure is kept as words and said when shown; silent device storage keeps its own
  // explanation (BUG-20261003-engine-error-sentence-on-screen).
  const say = useFailureNotice();
  const latest = useRef({ identity, enabled, list, recover });
  latest.current = { identity, enabled, list, recover };
  const mounted = useRef(false);
  const sequence = useRef(0);
  const [state, setState] = useState<{ identity: object; choices: T[]; loading: boolean; error: FailureWords | null } | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; sequence.current += 1; }; }, []);
  const current = useCallback(() => mounted.current && latest.current.identity === identity && latest.current.enabled, [identity]);
  const refresh = useCallback(async () => {
    if (!current()) return;
    const request = ++sequence.current;
    setState(previous => ({ identity, choices: previous?.identity === identity ? previous.choices : [], loading: true, error: null }));
    try {
      let pending: Promise<void> | undefined;
      const choices = await latest.current.list({ recheckAfter: ready => { pending = ready; } });
      if (!current() || sequence.current !== request) return;
      setState({ identity, choices, loading: false, error: null });
      if (!pending || !choices.length) return;
      // A timeout leaves every possible draft visible. Read again from disk once, never from the late snapshot.
      // A silent journal must not hold up refresh(), restore() or discard().
      void pending.then(async () => {
        if (!current() || sequence.current !== request) return;
        const checked = await latest.current.list('recheck');
        if (current() && sequence.current === request) setState({ identity, choices: checked, loading: false, error: null });
      }).catch(() => { /* The optional check leaves the choices we already read available. */ });
    } catch (error) {
      if (!current() || sequence.current !== request) return;
      // Outside the updater: React may call an updater twice, and the console hears a failure once.
      const words = failureWords(error, 'dataSync.documentFailed');
      setState(previous => ({ identity, choices: previous?.identity === identity ? previous.choices : [], loading: false, error: words }));
    }
  }, [current, identity]);
  useEffect(() => { if (enabled) void refresh(); }, [enabled, version, refresh]);
  const restore = useCallback(async (id: string) => {
    if (!current()) throw new Error('The active recovery document changed');
    await latest.current.recover(id);
    if (current()) await refresh();
  }, [current, refresh]);
  const discard = useCallback(async (action: () => Promise<void>) => {
    if (!current()) throw new Error('The active recovery document changed');
    await action();
    if (current()) await refresh();
  }, [current, refresh]);
  const shown = state?.identity === identity ? state : null;
  return { choices: shown?.choices ?? [], loading: enabled && (shown?.loading ?? true), error: say(shown?.error), refresh, recover: restore, discard };
}
