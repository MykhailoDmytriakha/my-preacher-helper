import { useEffect, useRef, useState } from 'react';

import { memberKey } from '@/data-engine/membershipIntent';
import { useDataEngine } from '@/data-engine/react.client';

import type { MembershipRef } from '@/data-engine/membershipIntent';
import type { ResourceSnapshot } from '@/data-engine/types';

type Lookup = {
  browser: NonNullable<ReturnType<typeof useDataEngine>['browser']>;
  cached: Set<string>;
  remote: Set<string>;
};
type Labels = { lookup: Lookup; values: ReadonlyMap<string, string | null> };

function ownerTitle(snapshot: ResourceSnapshot | undefined, owner: string): string | null {
  const title = snapshot?.value?.title;
  return snapshot?.value?.userId === owner && !snapshot.metadata?.deleted && typeof title === 'string' ? title.trim() || null : null;
}

/** A label is optional. Read only the referenced items, without opening another collection or observer. */
export function useMembershipRecoveryTitles(refs: readonly MembershipRef[]) {
  const { browser, owner } = useDataEngine({ optional: true });
  const current = useRef<Lookup | null>(null);
  const [labels, setLabels] = useState<Labels | null>(null);
  useEffect(() => () => { current.current = null; }, []);
  const shown = labels?.lookup.browser === browser ? labels.values : undefined;
  useEffect(() => {
    if (!browser || !owner || !refs.length) return;
    if (current.current?.browser !== browser) current.current = { browser, cached: new Set(), remote: new Set() };
    const lookup = current.current;
    const waiting = new Map<string, () => void>();
    const record = (key: string, snapshot?: ResourceSnapshot) => {
      if (current.current !== lookup) return;
      setLabels(previous => ({ lookup, values: new Map([...(previous?.lookup === lookup ? previous.values : []),
        [key, ownerTitle(snapshot, owner)]]) }));
    };
    for (const ref of refs) {
      const key = memberKey(ref), resource = { collection: ref.type === 'sermon' ? 'sermons' : 'groups', id: ref.refId };
      if (!lookup.cached.has(key)) {
        lookup.cached.add(key);
        void browser.engine.peekCached(resource).then(snapshot => record(key, snapshot), () => record(key));
      } else if (shown?.get(key) === null && !lookup.remote.has(key) && !waiting.has(key)) {
        waiting.set(key, browser.engine.onceReachable(() => {
          if (current.current !== lookup) return;
          lookup.remote.add(key);
          void browser.engine.peekRemote(resource).then(snapshot => record(key, snapshot), () => undefined);
        }));
      }
    }
    return () => waiting.forEach(stop => stop());
  }, [browser, owner, refs, shown]);
  return shown;
}
