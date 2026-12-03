import { act, renderHook, waitFor } from '@testing-library/react';

import { useMatchingSavedManualCopy } from '@/data-engine/useMatchingSavedManualCopy';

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
const choices = [{ id: source.scopeId, title: 'Sermon', closedManual: { source, revision: 3 } }];
const keep = jest.fn(async () => undefined);

it('withdraws an earlier match when the observer skips it and returns the original text at a later revision', async () => {
  const check = jest.fn(async () => true);
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, keep),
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
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, keep),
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


it('only reads an eligible request and ignores a result for a superseded revision of the same copy', async () => {
  let finishOld!: (matches: boolean) => void;
  const old = new Promise<boolean>(resolve => { finishOld = resolve; });
  const check = jest.fn().mockReturnValueOnce(old).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const stored = observed(4, refusedVerse);
  const { result, rerender } = renderHook((revision?: number) => useMatchingSavedManualCopy(identity,
    [{ id: source.scopeId, title: 'Sermon', ...(revision === undefined ? {} : { closedManual: { source, revision } }) }],
    stored, null, check, keep), { initialProps: undefined as number | undefined });
  expect(check).not.toHaveBeenCalled();

  rerender(4);
  await waitFor(() => expect(check).toHaveBeenNthCalledWith(1, source, 4));
  rerender(5);
  await waitFor(() => expect(check).toHaveBeenNthCalledWith(2, source, 5));
  await act(async () => { finishOld(true); });
  expect(result.current[0].keepServer).toBeUndefined();
  rerender(6);
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  await act(async () => { await result.current[0].keepServer?.(); });
  expect(keep).toHaveBeenLastCalledWith(source, 6);
});
