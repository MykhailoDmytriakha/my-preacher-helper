import { act, renderHook, waitFor } from '@testing-library/react';

import { useSermonClosedHeaderProof } from '../useSermonClosedHeaderProof';

import type { StoredManualScope } from '@/data-engine/manualScopes.client';
import type { ResourceSnapshot } from '@/data-engine/types';

const resource = { collection: 'sermons', id: 'sermon' };
const identity = {};
const observed = (revision: number, verse: string): ResourceSnapshot => ({
  resource, metadata: { protocol: 1, generation: 'g', revision, deleted: false }, value: { userId: 'owner', verse },
});
const refusedVerse = 'Ruth 1:2';
const originalVerse = 'Ruth 1:1';
const savedSelection = [{ exists: true, value: refusedVerse }];
const source: StoredManualScope = {
  scopeId: 'retained-scope', parentEditorId: 'source-editor', owner: 'owner', slot: 'verse',
  recoveryVersion: 'retained-version', commitReferences: ['refused-save'],
  record: { kind: 'manual', version: 1, owner: 'owner', resource, scopeId: 'retained-scope',
    selection: [['verse']], baseline: observed(1, originalVerse), predecessor: null,
    stage: savedSelection, savedSelection, generation: 1, savedGeneration: 1, active: false },
};
const choices = [{ id: source.scopeId, title: 'Sermon', closedHeader: source }];
const keep = jest.fn(async () => undefined);

it('withdraws an earlier match when the observer skips it and returns the original text at a later revision', async () => {
  const check = jest.fn(async () => true);
  const { result, rerender } = renderHook(snapshot => useSermonClosedHeaderProof(identity, choices, snapshot, null, check, keep),
    { initialProps: observed(1, originalVerse) });
  // The additional read can see revision 2 while the normal observer still shows revision 1.
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  rerender(observed(3, originalVerse));
  expect(result.current[0].keepServer).toBeUndefined();
  expect(check).toHaveBeenCalledTimes(1);
});

it('ignores a successful older read after a subsequent match is checked and found no longer current', async () => {
  let finishOld!: (matches: boolean) => void;
  const old = new Promise<boolean>(resolve => { finishOld = resolve; });
  const check = jest.fn().mockResolvedValueOnce(false).mockReturnValueOnce(old).mockResolvedValueOnce(false);
  const { result, rerender } = renderHook(snapshot => useSermonClosedHeaderProof(identity, choices, snapshot, null, check, keep),
    { initialProps: observed(1, originalVerse) });
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1));

  rerender(observed(2, refusedVerse));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
  rerender(observed(3, originalVerse));
  rerender(observed(4, refusedVerse));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(3));

  await act(async () => { finishOld(true); });
  expect(result.current[0].keepServer).toBeUndefined();
});
