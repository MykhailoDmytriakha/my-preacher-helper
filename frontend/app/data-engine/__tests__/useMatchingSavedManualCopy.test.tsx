import { act, renderHook, waitFor } from '@testing-library/react';

import { useMatchingSavedManualCopy } from '@/data-engine/useMatchingSavedManualCopy';

import type { ClosedManualMatch } from '@/data-engine/closedManualSave';
import type { StoredManualScope } from '@/data-engine/manualScopes.client';
import type { ResourceSnapshot } from '@/data-engine/types';

const resource = { collection: 'sermons', id: 'sermon' };
const identity = {};
const observed = (revision: number, verse: string): ResourceSnapshot => ({
  resource, metadata: { protocol: 1, generation: 'g', revision, deleted: false }, value: { userId: 'owner', verse },
});
const proofAt = (revision: number): ClosedManualMatch => ({ generation: 'g', revision });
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
const fields = [{ path: ['verse'], after: savedSelection[0] }];
const choices = [{ id: source.scopeId, title: 'Sermon', closedManual: { source, revision: 3, fields } }];
const keep = jest.fn(async () => undefined);

it('withdraws an earlier match when the observer skips it and returns the original text at a later revision', async () => {
  const check = jest.fn(async () => proofAt(2));
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, keep),
    { initialProps: observed(1, originalVerse) });
  // The additional read can see revision 2 while the normal observer still shows revision 1.
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  rerender(observed(3, originalVerse));
  expect(result.current[0].keepServer).toBeUndefined();
  expect(check).toHaveBeenCalledTimes(1);
});

it('ignores a successful older read after a subsequent match is checked and found no longer current', async () => {
  let finishOld!: (matches: ClosedManualMatch | null) => void;
  const old = new Promise<ClosedManualMatch | null>(resolve => { finishOld = resolve; });
  const check = jest.fn().mockResolvedValueOnce(null).mockReturnValueOnce(old).mockResolvedValueOnce(null);
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, keep),
    { initialProps: observed(1, originalVerse) });
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1));

  rerender(observed(2, refusedVerse));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
  rerender(observed(3, originalVerse));
  rerender(observed(4, refusedVerse));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(3));

  await act(async () => { finishOld(proofAt(2)); });
  expect(result.current[0].keepServer).toBeUndefined();
});

it('rechecks the authored day when the same calendar entry arrives with an independent note', async () => {
  const row = { id: 'first', createdAt: 'old entry', date: '2099-10-03' };
  const wantedDay = '2099-10-06';
  const opening = { ...observed(1, originalVerse), value: { userId: 'owner', preachDates: [row] } };
  const selection = [{ exists: true, value: [{ ...row, date: wantedDay }] }];
  const retained = { ...source, slot: 'sermon-metadata', record: { ...source.record, baseline: opening,
    selection: [['preachDates']], stage: selection, savedSelection: selection } };
  const available = [{ id: retained.scopeId, title: 'Sermon', closedManual: { source: retained, revision: 3, fields: [
    { path: ['preachDates', 'id:first', 'date'], after: { exists: true, value: wantedDay },
      calendarRow: { id: row.id, createdAt: row.createdAt, field: 'date' as const } },
  ] } }];
  const check = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(proofAt(2));
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, available, snapshot, null, check, keep),
    { initialProps: opening as ResourceSnapshot });
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
  const last = { ...opening, metadata: { ...opening.metadata!, revision: 2 },
    value: { userId: 'owner', preachDates: [{ ...row, date: wantedDay, notes: 'Calendar text' }] } };
  rerender(last);
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  rerender({ ...last, metadata: { ...last.metadata, revision: 3 },
    value: { ...last.value, preachDates: [{ ...last.value.preachDates[0], notes: 'Newer calendar text' }] } });
  expect(result.current[0].keepServer).toBeDefined();
  expect(check).toHaveBeenCalledTimes(2);
});


it('only reads an eligible request and ignores a result for a superseded revision of the same copy', async () => {
  let finishOld!: (matches: ClosedManualMatch | null) => void;
  const old = new Promise<ClosedManualMatch | null>(resolve => { finishOld = resolve; });
  const check = jest.fn().mockReturnValueOnce(old).mockResolvedValueOnce(null).mockResolvedValueOnce(proofAt(4));
  const stored = observed(4, refusedVerse);
  const { result, rerender } = renderHook((revision?: number) => useMatchingSavedManualCopy(identity,
    [{ id: source.scopeId, title: 'Sermon', ...(revision === undefined ? {} : { closedManual: { source, revision, fields } }) }],
    stored, null, check, keep), { initialProps: undefined as number | undefined });
  expect(check).not.toHaveBeenCalled();

  rerender(4);
  await waitFor(() => expect(check).toHaveBeenNthCalledWith(1, source, 4));
  rerender(5);
  await waitFor(() => expect(check).toHaveBeenNthCalledWith(2, source, 5));
  await act(async () => { finishOld(proofAt(2)); });
  expect(result.current[0].keepServer).toBeUndefined();
  rerender(6);
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  await act(async () => { await result.current[0].keepServer?.(); });
  expect(keep).toHaveBeenLastCalledWith(source, 6);
});

it('keeps the proof at revision 3 when a late observation still shows revision 2', async () => {
  // The direct read saw the intended words at 3 while the ordinary observer still showed 1.
  const check = jest.fn(async () => proofAt(3));
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, keep),
    { initialProps: observed(1, originalVerse) });
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  rerender(observed(2, originalVerse));
  expect(result.current[0].keepServer).toBeDefined();
  expect(check).toHaveBeenCalledTimes(1);

  rerender(observed(4, originalVerse));
  expect(result.current[0].keepServer).toBeUndefined();
});

it.each([true, false])('rechecks a delayed matching observation after Keep fails (still saved: %s)', async stillSaved => {
  const check = jest.fn().mockResolvedValueOnce(proofAt(3)).mockResolvedValueOnce(stillSaved ? proofAt(3) : null);
  const failedKeep = jest.fn().mockRejectedValueOnce(new Error('Could not complete the check'));
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, failedKeep),
    { initialProps: observed(1, originalVerse) });
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  await act(async () => { await expect(result.current[0].keepServer!()).rejects.toThrow('Could not complete the check'); });
  expect(result.current[0].keepServer).toBeUndefined();

  rerender(observed(2, refusedVerse));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
  if (stillSaved) await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  else expect(result.current[0].keepServer).toBeUndefined();
});

it('waits for another observation before retrying the same matching words after Keep fails', async () => {
  const check = jest.fn(async () => proofAt(3));
  const failedKeep = jest.fn().mockRejectedValueOnce(new Error('Could not complete the check'));
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, failedKeep),
    { initialProps: observed(1, refusedVerse) });
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  await act(async () => { await expect(result.current[0].keepServer!()).rejects.toThrow('Could not complete the check'); });

  await act(async () => { rerender(observed(1, refusedVerse)); });
  expect(check).toHaveBeenCalledTimes(1);
  expect(result.current[0].keepServer).toBeUndefined();

  rerender(observed(2, refusedVerse));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
});

it('keeps ordinary recovery when a matching revision 2 follows a failed choice on revision 3 but the fresh check differs', async () => {
  const check = jest.fn().mockResolvedValueOnce(proofAt(3)).mockResolvedValueOnce(null);
  const failedKeep = jest.fn().mockRejectedValueOnce(new Error('Could not complete the check'));
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, failedKeep),
    { initialProps: observed(3, refusedVerse) });
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  await act(async () => { await expect(result.current[0].keepServer!()).rejects.toThrow('Could not complete the check'); });

  rerender(observed(2, refusedVerse));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
  expect(result.current[0]).toMatchObject({ id: source.scopeId, title: 'Sermon' });
  expect(result.current[0].keepServer).toBeUndefined();
});

it('rechecks a matching observation that arrived while the failed Keep was still in flight', async () => {
  let failKeep!: (error: Error) => void;
  const saving = new Promise<void>((_, reject) => { failKeep = reject; });
  const check = jest.fn(async () => proofAt(3));
  const pendingKeep = jest.fn(() => saving);
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, pendingKeep),
    { initialProps: observed(1, refusedVerse) });
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  const pending = result.current[0].keepServer!();

  rerender(observed(2, refusedVerse));
  expect(check).toHaveBeenCalledTimes(1);
  await act(async () => {
    failKeep(new Error('Could not complete the check'));
    await expect(pending).rejects.toThrow('Could not complete the check');
  });
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
});

it('keeps a new direct proof when an earlier Keep fails late', async () => {
  let rejectEarlier!: (error: Error) => void;
  const earlier = new Promise<void>((_, reject) => { rejectEarlier = reject; });
  const check = jest.fn().mockResolvedValueOnce(proofAt(3)).mockResolvedValueOnce(proofAt(4));
  const overlappingKeep = jest.fn().mockReturnValueOnce(earlier).mockResolvedValueOnce(undefined);
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, overlappingKeep),
    { initialProps: observed(1, originalVerse) });
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  const priorKeep = result.current[0].keepServer!();

  rerender(observed(4, refusedVerse));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  await act(async () => {
    rejectEarlier(new Error('The earlier check failed'));
    await expect(priorKeep).rejects.toThrow('The earlier check failed');
  });
  expect(result.current[0].keepServer).toBeDefined();
  await act(async () => { await result.current[0].keepServer!(); });
  expect(overlappingKeep).toHaveBeenCalledTimes(2);
});

it('uses a proved match when an older observation arrived while the proof was in flight', async () => {
  let finishRead!: (proof: ClosedManualMatch) => void;
  const read = new Promise<ClosedManualMatch>(resolve => { finishRead = resolve; });
  const check = jest.fn(() => read);
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, keep),
    { initialProps: observed(1, originalVerse) });
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
  rerender(observed(2, originalVerse));
  await act(async () => { finishRead(proofAt(3)); });
  expect(result.current[0].keepServer).toBeDefined();
  expect(check).toHaveBeenCalledTimes(1);
});

it.each([true, false])('keeps a newer negative check authoritative over an earlier proof (negative first: %s)', async negativeFirst => {
  let finishEarlier!: (proof: ClosedManualMatch) => void;
  let finishLater!: (proof: null) => void;
  const earlier = new Promise<ClosedManualMatch>(resolve => { finishEarlier = resolve; });
  const later = new Promise<null>(resolve => { finishLater = resolve; });
  const check = jest.fn().mockReturnValueOnce(earlier).mockReturnValueOnce(later);
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, keep),
    { initialProps: observed(1, originalVerse) });
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
  rerender(observed(2, refusedVerse));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2));

  if (negativeFirst) await act(async () => { finishLater(null); });
  await act(async () => { finishEarlier(proofAt(3)); });
  expect(result.current[0].keepServer).toBeUndefined();
  if (!negativeFirst) await act(async () => { finishLater(null); });
  expect(result.current[0].keepServer).toBeUndefined();
});

it('does not restore a proof older than a different observation already seen', async () => {
  let finishRead!: (proof: ClosedManualMatch) => void;
  const read = new Promise<ClosedManualMatch>(resolve => { finishRead = resolve; });
  const check = jest.fn(() => read);
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, keep),
    { initialProps: observed(1, originalVerse) });
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
  rerender(observed(4, 'Newer verse'));
  rerender(observed(2, originalVerse));
  await act(async () => { finishRead(proofAt(3)); });
  expect(result.current[0].keepServer).toBeUndefined();
});

it('withdraws the earlier match when a lower revision belongs to a replacement', async () => {
  const check = jest.fn(async () => proofAt(3));
  const { result, rerender } = renderHook(snapshot => useMatchingSavedManualCopy(identity, choices, snapshot, null, check, keep),
    { initialProps: observed(1, originalVerse) });
  await waitFor(() => expect(result.current[0].keepServer).toBeDefined());
  const replacement = observed(2, originalVerse);
  rerender({ ...replacement, metadata: { ...replacement.metadata!, generation: 'replacement' } });
  expect(result.current[0].keepServer).toBeUndefined();
  expect(check).toHaveBeenCalledTimes(1);
});
