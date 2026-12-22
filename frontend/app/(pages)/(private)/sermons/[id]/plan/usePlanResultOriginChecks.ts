import { useEffect, useRef, useState } from 'react';

import { serializeContent } from '@/utils/contentFingerprint';

import { planResultDigest } from './planResultInbox.client';

export type PlanOriginCheck = {
  id: string;
  cells: Record<string, string>;
  /** Other cells whose fingerprint also stands for an unchanged opening (`answerOpenings`). */
  alternatives?: Record<string, string>[];
  context: string;
  openingKey: string;
  contextKey: string;
};
export type PlanOriginMatch = {
  /** The text the answer was asked over still stands. */
  opening: boolean;
  /** So do the thoughts and the structure it was made from. */
  context: boolean;
  /** Read from the text as it is now, not as it was a moment ago while a newer reading is on its way. */
  current: boolean;
};
type Found = Record<string, { signature: string; opening: boolean; context: boolean }>;

/** What each answer was asked from, against what stands now. Each answer is read by itself: typing in one point does not unsettle another. */
export function usePlanResultOriginChecks(checks: PlanOriginCheck[]): Readonly<Record<string, PlanOriginMatch | undefined>> {
  // The words and structure, rather than the current object identity, define a reproducible check.
  const signatures = Object.fromEntries(checks.map((check) => [check.id, serializeContent(check)]));
  const signature = serializeContent(signatures);
  const [found, setFound] = useState<Found>({});
  const known = useRef(found);
  known.current = found;
  useEffect(() => {
    let active = true;
    const pending = Object.entries(JSON.parse(signature) as Record<string, string>).filter(([id, own]) => known.current[id]?.signature !== own);
    for (const [id, own] of pending) {
      const { cells, alternatives = [], context, openingKey, contextKey } = JSON.parse(own) as PlanOriginCheck;
      void Promise.all([
        Promise.all([cells, ...alternatives].map((opening) => planResultDigest(serializeContent(opening)))),
        planResultDigest(context),
      ]).then(([openings, contextDigest]) => {
        if (active) setFound((previous) => ({ ...previous, [id]: { signature: own, opening: openings.includes(openingKey), context: contextDigest === contextKey } }));
      });
    }
    return () => { active = false; };
  }, [signature]);
  return Object.fromEntries(checks.flatMap(({ id }) => found[id]
    ? [[id, { opening: found[id].opening, context: found[id].context, current: found[id].signature === signatures[id] }]] : []));
}
