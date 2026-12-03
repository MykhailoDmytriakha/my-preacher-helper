import { useCallback, useEffect, useRef, useState } from 'react';

import { useOnlineStatus } from '@/hooks/useOnlineStatus';

import { equalValues, readField } from './fieldValues';

import type { RecoveryChoice } from '@/data-engine/DataSyncStatus';
import type { StoredManualScope } from '@/data-engine/manualScopes.client';
import type { ResourceSnapshot } from '@/data-engine/types';

type ClosedManualSave = { source: StoredManualScope; revision: number };
type ManualRecoveryChoice = RecoveryChoice & { closedManual?: ClosedManualSave };
type Attempt = { observation: string };
type Checks = { identity: object; attempts: Map<string, Attempt> };
type Matches = { checks: Checks; copies: ReadonlyMap<string, Attempt> };

const captureKey = (save?: ClosedManualSave) => save?.source.recoveryVersion
  ? JSON.stringify([save.source.scopeId, save.source.recoveryVersion, save.revision]) : undefined;

function fieldObservation(snapshot: ResourceSnapshot | null, source: StoredManualScope) {
  const { baseline, resource, selection, stage } = source.record;
  const titleIndex = selection.findIndex(path => path.length === 1 && path[0] === 'title');
  const newTitle = stage[titleIndex];
  const renamingSeries = resource.collection === 'series' && newTitle?.exists
    && !equalValues(newTitle, readField(baseline.value ?? {}, ['title']));
  const fields = selection.flatMap((path, index) => {
    const [field] = path;
    if (path.length !== 1 || typeof field !== 'string') return [];
    const intended = stage[index];
    if (!intended || (!(field === 'theme' && renamingSeries)
      && equalValues(intended, readField(baseline.value ?? {}, [field])))) return [];
    return [{ intended, current: readField(snapshot?.value ?? {}, [field]) }];
  });
  const matches = Boolean(snapshot?.value && !snapshot.metadata?.deleted && fields.length
    && fields.every(({ intended, current }) => equalValues(intended, current)));
  // A newer differing observation can skip an intermediate match. The same differing text at an older revision cannot vouch for it.
  const key = JSON.stringify([snapshot?.metadata?.generation, snapshot?.metadata?.deleted, fields.map(({ current }) => current),
    matches ? undefined : snapshot?.metadata?.revision]);
  return { key, matches };
}

/** A slow proof keeps ordinary recovery visible. Only a successful read adds the shortcut. */
export function useMatchingSavedManualCopy(identity: object, choices: readonly ManualRecoveryChoice[],
  confirmed: ResourceSnapshot | null, remote: ResourceSnapshot | null,
  check: (source: StoredManualScope, revision: number) => Promise<boolean>, keep: (source: StoredManualScope, revision: number) => Promise<void>): RecoveryChoice[] {
  const online = useOnlineStatus();
  const checker = useRef(check);
  useEffect(() => { checker.current = check; }, [check]);
  const running = useRef<Checks | null>(null);
  const [matches, setMatches] = useState<Matches | null>(null);
  const forget = useCallback((checks: Checks, key: string, attempt: Attempt) => {
    setMatches(previous => {
      if (previous?.checks !== checks || previous.copies.get(key) !== attempt) return previous;
      const copies = new Map(previous.copies);
      copies.delete(key);
      return { checks, copies };
    });
  }, []);
  useEffect(() => () => { running.current = null; }, []);

  const observed = remote?.metadata && (!confirmed?.metadata || remote.metadata.generation !== confirmed.metadata.generation
    || remote.metadata.revision >= confirmed.metadata.revision) ? remote : confirmed;
  useEffect(() => {
    if (!online) {
      running.current = null;
      setMatches(null);
      return;
    }
    if (!running.current || running.current.identity !== identity) running.current = { identity, attempts: new Map() };
    const checks = running.current;
    const active = new Set<string>();
    const read = checker.current;
    for (const { closedManual } of choices) {
      const key = captureKey(closedManual);
      if (!closedManual || !key) continue;
      active.add(key);
      const { key: observation, matches } = fieldObservation(observed, closedManual.source);
      const previous = checks.attempts.get(key);
      if (previous?.observation === observation) continue;
      const attempt = { observation };
      checks.attempts.set(key, attempt);
      if (previous) {
        forget(checks, key, previous);
        if (!matches) continue;
      }
      const current = () => running.current === checks && checks.attempts.get(key) === attempt;
      void Promise.resolve().then(() => current() && read(closedManual.source, closedManual.revision)).then(matches => {
        if (matches && current()) setMatches(previous => ({ checks,
          copies: new Map([...(previous?.checks === checks ? previous.copies : []), [key, attempt]]) }));
      }).catch(() => undefined);
    }
    for (const [key, attempt] of checks.attempts) {
      if (active.has(key)) continue;
      checks.attempts.delete(key);
      forget(checks, key, attempt);
    }
  }, [choices, forget, identity, observed, online]);

  const current = online && matches?.checks.identity === identity ? matches : null;
  return choices.map(choice => {
    const save = choice.closedManual;
    const key = captureKey(save);
    const attempt = key ? current?.copies.get(key) : undefined;
    if (!current || !save || !key || !attempt || attempt.observation !== fieldObservation(observed, save.source).key) return choice;
    return { ...choice, keepServer: async () => {
      try { await keep(save.source, save.revision); }
      catch (error) {
        forget(current.checks, key, attempt);
        throw error;
      }
    } };
  });
}
