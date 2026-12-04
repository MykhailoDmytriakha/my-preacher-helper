import { useCallback, useEffect, useRef, useState } from 'react';

import { useOnlineStatus } from '@/hooks/useOnlineStatus';

import { readClosedManualField } from './closedManualSave';
import { equalValues } from './fieldValues';

import type { ClosedManualDetails, ClosedManualMatch } from './closedManualSave';
import type { RecoveryChoice } from '@/data-engine/DataSyncStatus';
import type { StoredManualScope } from '@/data-engine/manualScopes.client';
import type { ResourceSnapshot } from '@/data-engine/types';

type ClosedManualSave = { source: StoredManualScope } & ClosedManualDetails;
type ManualRecoveryChoice = RecoveryChoice & { closedManual?: ClosedManualSave };
type Attempt = { observation: string; observed: ResourceSnapshot['metadata']; readToken?: object; proof?: ClosedManualMatch;
  failedKeepAt?: { observation: string; revision: number | undefined } };
type Checks = { identity: object; attempts: Map<string, Attempt> };
type Matches = { checks: Checks; copies: ReadonlyMap<string, Attempt> };

const captureKey = (save?: ClosedManualSave) => save?.source.recoveryVersion
  ? JSON.stringify([save.source.scopeId, save.source.recoveryVersion, save.revision]) : undefined;

function fieldObservation(snapshot: ResourceSnapshot | null, save: ClosedManualSave) {
  const fields = save.fields.map(field => ({ intended: field.after, current: readClosedManualField(snapshot?.value ?? {}, field) }));
  const matches = Boolean(snapshot?.value && !snapshot.metadata?.deleted && fields.length
    && fields.every(({ intended, current }) => equalValues(intended, current)));
  // A newer differing observation can skip an intermediate match. The same differing text at an older revision cannot vouch for it.
  const key = JSON.stringify([snapshot?.metadata?.generation, snapshot?.metadata?.deleted, fields.map(({ current }) => current),
    matches ? undefined : snapshot?.metadata?.revision]);
  return { key, matches };
}

function predatesMatch(metadata: ResourceSnapshot['metadata'] | undefined, proof?: ClosedManualMatch): boolean {
  return Boolean(proof && metadata && !metadata.deleted && metadata.generation === proof.generation && metadata.revision < proof.revision);
}

/** A slow proof keeps ordinary recovery visible. Only a successful read adds the shortcut. */
export function useMatchingSavedManualCopy(identity: object, choices: readonly ManualRecoveryChoice[],
  confirmed: ResourceSnapshot | null, remote: ResourceSnapshot | null,
  check: (source: StoredManualScope, revision: number) => Promise<ClosedManualMatch | null>, keep: (source: StoredManualScope, revision: number) => Promise<void>): RecoveryChoice[] {
  const online = useOnlineStatus();
  const checker = useRef(check);
  useEffect(() => { checker.current = check; }, [check]);
  const running = useRef<Checks | null>(null);
  const [matches, setMatches] = useState<Matches | null>(null);
  const [keepFailures, setKeepFailures] = useState(0);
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
      const { key: observation, matches } = fieldObservation(observed, closedManual);
      const previous = checks.attempts.get(key);
      const currentMetadata = observed?.metadata ?? null, previousMetadata = previous?.observed;
      const sameGeneration = previousMetadata && currentMetadata && previousMetadata.generation === currentMetadata.generation;
      const newest = sameGeneration && previousMetadata.revision > currentMetadata.revision ? previousMetadata : currentMetadata;
      const failedAt = previous?.failedKeepAt;
      const unchanged = failedAt ? failedAt.observation === observation && failedAt.revision === currentMetadata?.revision
        : previous?.observation === observation;
      if (previous && unchanged) {
        previous.observed = newest;
        continue;
      }
      if (predatesMatch(currentMetadata, previous?.proof)) continue;
      const reads = !previous || matches;
      const continuing = currentMetadata && !currentMetadata.deleted && (!previousMetadata || (sameGeneration && !previousMetadata.deleted));
      const readToken = reads ? {} : continuing ? previous?.readToken : undefined;
      const attempt: Attempt = { observation, observed: newest, readToken };
      checks.attempts.set(key, attempt);
      if (previous) forget(checks, key, previous);
      if (!reads) continue;
      const current = () => running.current === checks && checks.attempts.get(key)?.readToken === readToken;
      void Promise.resolve().then(() => current() ? read(closedManual.source, closedManual.revision) : null).then(proof => {
        if (!proof || !current()) return;
        const latest = checks.attempts.get(key);
        // Only an observation that did not start a new read can inherit this direct check.
        if (!latest || (latest !== attempt && !predatesMatch(latest.observed, proof))) return;
        latest.proof = proof;
        setMatches(previous => ({ checks,
          copies: new Map([...(previous?.checks === checks ? previous.copies : []), [key, latest]]) }));
      }).catch(() => undefined);
    }
    for (const [key, attempt] of checks.attempts) {
      if (active.has(key)) continue;
      checks.attempts.delete(key);
      forget(checks, key, attempt);
    }
  }, [choices, forget, identity, keepFailures, observed, online]);

  const current = online && matches?.checks.identity === identity ? matches : null;
  return choices.map(choice => {
    const save = choice.closedManual;
    const key = captureKey(save);
    const attempt = key ? current?.copies.get(key) : undefined;
    if (!current || !save || !key || !attempt) return choice;
    const { key: observation } = fieldObservation(observed, save);
    if (attempt.observation !== observation && !predatesMatch(observed?.metadata, attempt.proof)) return choice;
    return { ...choice, keepServer: async () => {
      try { await keep(save.source, save.revision); }
      catch (error) {
        // The failed Keep no longer proves this copy. A newer check still owns its own result.
        if (running.current === current.checks && current.checks.attempts.get(key) === attempt) {
          attempt.proof = undefined;
          attempt.readToken = undefined;
          attempt.failedKeepAt = { observation, revision: observed?.metadata?.revision };
          setKeepFailures(count => count + 1);
        }
        forget(current.checks, key, attempt);
        throw error;
      }
    } };
  });
}
