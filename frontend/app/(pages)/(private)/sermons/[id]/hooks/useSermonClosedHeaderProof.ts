import { useEffect, useRef, useState } from 'react';

import { useOnlineStatus } from '@/hooks/useOnlineStatus';

import type { RecoveryChoice } from '@/data-engine/DataSyncStatus';
import type { StoredManualScope } from '@/data-engine/manualScopes.client';

type SermonRecoveryChoice = RecoveryChoice & { closedHeader?: StoredManualScope };
type TitleChecks = { identity: object; keys: Set<string> };
const proofKey = (source?: StoredManualScope) => source?.recoveryVersion ? JSON.stringify([source.scopeId, source.recoveryVersion]) : undefined;

/** A slow proof keeps the normal recovery action visible. Only a successful read adds the shortcut. */
export function useSermonClosedHeaderProof(identity: object, choices: readonly SermonRecoveryChoice[],
  check: (source: StoredManualScope) => Promise<boolean>, keep: (source: StoredManualScope) => Promise<void>): RecoveryChoice[] {
  const online = useOnlineStatus();
  const checker = useRef(check);
  useEffect(() => { checker.current = check; }, [check]);
  const running = useRef<TitleChecks | null>(null);
  const [proofs, setProofs] = useState<{ checks: TitleChecks; keys: ReadonlySet<string> } | null>(null);
  useEffect(() => () => { running.current = null; }, []);
  useEffect(() => {
    if (!online) {
      running.current = null;
      setProofs(null);
      return;
    }
    if (!choices.length) return;
    if (running.current?.identity !== identity) running.current = { identity, keys: new Set() };
    const checks = running.current;
    const read = checker.current;
    for (const { closedHeader } of choices) {
      const key = proofKey(closedHeader);
      if (!closedHeader || !key || checks.keys.has(key)) continue;
      checks.keys.add(key);
      void Promise.resolve().then(() => running.current === checks && read(closedHeader)).then(matches => {
        if (matches && running.current === checks) {
          setProofs(previous => ({ checks, keys: new Set([...(previous?.checks === checks ? previous.keys : []), key]) }));
        }
      }).catch(() => undefined);
    }
  }, [choices, identity, online]);

  const current = online && proofs?.checks.identity === identity ? proofs : null;
  return choices.map(choice => {
    const source = choice.closedHeader;
    const key = proofKey(source);
    if (!source || !key || !current?.keys.has(key)) return choice;
    return { ...choice, keepServer: async () => {
      try { await keep(source); }
      catch (error) {
        setProofs(previous => previous?.checks === current.checks
          ? { ...previous, keys: new Set([...previous.keys].filter(other => other !== key)) } : previous);
        throw error;
      }
    } };
  });
}
