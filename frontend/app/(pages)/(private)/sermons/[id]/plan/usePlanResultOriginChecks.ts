import { useEffect, useState } from 'react';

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

export function usePlanResultOriginChecks(checks: PlanOriginCheck[]) {
  // The words and structure, rather than the current object identity, define a reproducible check.
  const signature = serializeContent(checks);
  const [result, setResult] = useState<{ signature: string; matches: Record<string, boolean> }>();
  useEffect(() => {
    const inputs = JSON.parse(signature) as PlanOriginCheck[];
    if (!inputs.length) return;
    let active = true;
    void Promise.all(inputs.map(async ({ id, cells, alternatives = [], context, openingKey, contextKey }) => {
      const [openings, contextDigest] = await Promise.all([
        Promise.all([cells, ...alternatives].map((opening) => planResultDigest(serializeContent(opening)))),
        planResultDigest(context),
      ]);
      return [id, openings.includes(openingKey) && contextDigest === contextKey] as const;
    })).then(entries => {
      if (active) setResult({ signature, matches: Object.fromEntries(entries) });
    });
    return () => { active = false; };
  }, [signature]);
  return result?.signature === signature ? result.matches : undefined;
}
