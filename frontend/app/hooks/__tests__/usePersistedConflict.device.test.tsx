import { act, renderHook, waitFor } from '@testing-library/react';

import { installStorageHarness } from '@/data-engine/__tests__/storageHarness';
import { createComparisonCopyStore } from '@/data-engine/comparisonCopies.client';
import { usePersistedConflict } from '@/hooks/usePersistedConflict';
import { draftKey, readDraft, saveDraft } from '@/utils/durableDraft';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const owner = 'account';
const doc = 'sermon';
const aggregate = 'outline';
const storageSlot = 'conflict:outline';
const makeConflict = (title: string) => ({ payload: { title }, actualRevision: 7 });

beforeEach(() => localStorage.clear());

afterEach(() => jest.restoreAllMocks());

function refuseComparisonWrites() {
  const setItem = Storage.prototype.setItem;
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (key.includes('conflict%3Aoutline')) throw new DOMException('quota', 'QuotaExceededError');
    setItem.call(this, key, value);
  });
}

it('recovers the last edited comparison after a cold reopen when the synchronous reserve refuses it', async () => {
  installStorageHarness();
  const earlier = makeConflict('Earlier words');
  const alternative = makeConflict('Independent words');
  const latest = makeConflict('Last edited words');
  const earlierKey = draftKey(owner, doc, storageSlot, 'earlier');
  saveDraft(earlierKey, earlier);
  saveDraft(draftKey(owner, doc, storageSlot, 'independent'), alternative);
  refuseComparisonWrites();

  const editor = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  await waitFor(() => expect(editor.result.current[2]).toBe(true));
  act(() => editor.result.current[3].select(earlierKey));
  const handoff = jest.fn();
  act(() => {
    editor.result.current[1](makeConflict('First edit'), doc, editor.result.current[0]!);
    editor.result.current[1](latest, doc, editor.result.current[3].capture()!.value, { onDurablyStored: handoff });
  });
  expect(editor.result.current[0]).toEqual(latest);
  await waitFor(() => expect(handoff).toHaveBeenCalledTimes(1));
  editor.unmount();

  const reopened = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  await waitFor(() => expect(reopened.result.current[3].copies.map(copy => copy.value)).toEqual([latest, alternative]));
  expect(reopened.result.current[0]).toEqual(latest);
});

it('discovers a stored comparison by document when no document is selected yet', async () => {
  installStorageHarness();
  refuseComparisonWrites();

  const editor = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  const pending = makeConflict('Find these words from the list');
  const handoff = jest.fn();
  act(() => editor.result.current[1](pending, doc, undefined, { onDurablyStored: handoff }));
  await waitFor(() => expect(handoff).toHaveBeenCalledTimes(1));
  editor.unmount();

  const index = renderHook(({ account }) => usePersistedConflict<{ title: string }>(account, null, aggregate), {
    initialProps: { account: owner },
  });
  await waitFor(() => expect(index.result.current[3].nextDocument()).toBe(doc));
  index.rerender({ account: 'different-account' });
  expect(index.result.current[3].nextDocument()).toBeNull();
});

it('shows the committed edit after a crash while leaving the prior reserve readable by an older client', async () => {
  const device = installStorageHarness();
  const earlier = makeConflict('Old version before the crash');
  const latest = makeConflict('Edit committed before the crash');
  const earlierKey = draftKey(owner, doc, storageSlot, 'old-browser');
  saveDraft(earlierKey, earlier);
  refuseComparisonWrites();
  device.holdCompletionAfterCommit = (rows, mode) => mode === 'readwrite' && rows.size === 1;

  const editor = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  await waitFor(() => expect(editor.result.current[2]).toBe(true));
  const onDurablyStored = jest.fn();
  act(() => editor.result.current[1](latest, doc, editor.result.current[0]!, { onDurablyStored }));
  await waitFor(() => expect(device.rows.size).toBe(1));
  expect(onDurablyStored).not.toHaveBeenCalled();
  expect(editor.result.current[3].storageUnconfirmed).toBe(true);
  expect(localStorage.getItem(earlierKey)).not.toBeNull();
  editor.unmount();

  const reopened = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  await waitFor(() => expect(reopened.result.current[3].copies.map(copy => copy.value)).toEqual([latest]));
  expect(reopened.result.current[0]).toEqual(latest);
  expect(localStorage.getItem(earlierKey)).not.toBeNull();
  await act(async () => device.finishCompletion());
});

it('keeps the last durable choice and the current words when both device stores refuse', async () => {
  const device = installStorageHarness();
  device.writeFailure = true;
  const original = makeConflict('Still durable');
  const latest = makeConflict('Only visible in this opening');
  const earlierKey = draftKey(owner, doc, storageSlot, 'original');
  saveDraft(earlierKey, original);
  refuseComparisonWrites();

  const editor = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  await waitFor(() => expect(editor.result.current[2]).toBe(true));
  const onDurablyStored = jest.fn();
  await act(async () => editor.result.current[1](latest, doc, editor.result.current[0]!, { onDurablyStored }));
  expect(onDurablyStored).not.toHaveBeenCalled();
  expect(editor.result.current[0]).toEqual(latest);
  expect(editor.result.current[3].copies.map(copy => copy.value)).toEqual([latest, original]);
  await waitFor(() => expect(editor.result.current[3].storageUnconfirmed).toBe(true));
  expect(device.rows.size).toBe(0);
});

it('selects the only native comparison on a cold opening even if the editor holds selection', async () => {
  const device = installStorageHarness();
  refuseComparisonWrites();
  const pending = makeConflict('Open with these words');
  const editor = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  const handoff = jest.fn();
  act(() => editor.result.current[1](pending, doc, undefined, { onDurablyStored: handoff }));
  await waitFor(() => expect(handoff).toHaveBeenCalledTimes(1));
  editor.unmount();

  device.holdCompletionAfterCommit = (_rows, mode) => mode === 'readonly';
  const alwaysHold = () => true;
  const reopened = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate, undefined, alwaysHold));
  expect(reopened.result.current[2]).toBe(false);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); device.finishCompletion(); });
  await waitFor(() => expect(reopened.result.current[2]).toBe(true));
  expect(reopened.result.current[0]).toEqual(pending);
});

it('does not bring back the previous native choice when the next edit was saved synchronously', async () => {
  const device = installStorageHarness();
  refuseComparisonWrites();
  const first = makeConflict('Previously stored in IndexedDB');
  const latest = makeConflict('Now stored in the synchronous reserve');
  const editor = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  const handoff = jest.fn();
  act(() => editor.result.current[1](first, doc, undefined, { onDurablyStored: handoff }));
  await waitFor(() => expect(handoff).toHaveBeenCalledTimes(1));

  jest.restoreAllMocks();
  device.writeFailureFor = (_key, value) => value === undefined;
  await act(async () => editor.result.current[1](latest, doc, editor.result.current[0]!));
  expect(device.rows.size).toBe(1);
  editor.unmount();

  const reopened = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  await waitFor(() => expect(reopened.result.current[2]).toBe(true));
  expect(reopened.result.current[3].copies.map(copy => copy.value)).toEqual([latest]);
  device.writeFailureFor = undefined;
  await act(async () => reopened.result.current[1](null, doc, reopened.result.current[0]!));
  await waitFor(() => expect(device.rows.size).toBe(0));
  const holdOpen = () => true;
  const afterChoice = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate, undefined, holdOpen));
  await waitFor(() => expect(afterChoice.result.current[2]).toBe(true));
  expect(afterChoice.result.current[0]).toBeNull();
});

it('keeps a completed choice retired after reload even when native removal fails', async () => {
  const device = installStorageHarness();
  const pending = makeConflict('Discard only these words');
  const other = makeConflict('Keep the independent comparison');
  saveDraft(draftKey(owner, doc, storageSlot, 'independent'), other);
  refuseComparisonWrites();
  const editor = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  const handoff = jest.fn();
  act(() => editor.result.current[1](pending, doc, undefined, { onDurablyStored: handoff }));
  await waitFor(() => expect(handoff).toHaveBeenCalledTimes(1));

  device.writeFailureFor = (_key, value) => value === undefined;
  await act(async () => editor.result.current[1](null, doc, editor.result.current[0]!));
  expect(device.rows.size).toBe(1);
  editor.unmount();

  const reopened = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  await waitFor(() => expect(reopened.result.current[2]).toBe(true));
  expect(reopened.result.current[3].copies.map(copy => copy.value)).toEqual([other]);
  device.writeFailureFor = undefined;
  act(() => { window.dispatchEvent(new Event('focus')); });
  await waitFor(() => expect(device.rows.size).toBe(0));
  expect(reopened.result.current[0]).toEqual(other);
});

it('uses a readable reserve when the first native read does not answer', async () => {
  const device = installStorageHarness();
  const earlier = makeConflict('Readable even if the other storage stays quiet');
  saveDraft(draftKey(owner, doc, storageSlot, 'initial'), earlier);
  device.holdCompletionAfterCommit = (_rows, mode) => mode === 'readonly';
  const editor = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  expect(editor.result.current[2]).toBe(false);
  await waitFor(() => expect(editor.result.current[2]).toBe(true), { timeout: 3800 });
  expect(editor.result.current[0]).toEqual(earlier);
  await act(async () => device.finishCompletion());
});

it('does not accept a synchronous replacement without the proof that retires its native predecessor', async () => {
  const device = installStorageHarness();
  refuseComparisonWrites();
  const first = makeConflict('Native predecessor');
  const latest = makeConflict('Edited native predecessor');
  const editor = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  const firstHandoff = jest.fn();
  act(() => editor.result.current[1](first, doc, undefined, { onDurablyStored: firstHandoff }));
  await waitFor(() => expect(firstHandoff).toHaveBeenCalledTimes(1));

  jest.restoreAllMocks();
  const setItem = Storage.prototype.setItem;
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (key.includes('conflict%3Aoutline') && JSON.parse(value).base?.comparisonRetires) {
      throw new DOMException('remaining quota cannot fit the exact proof', 'QuotaExceededError');
    }
    setItem.call(this, key, value);
  });
  const lastHandoff = jest.fn();
  act(() => editor.result.current[1](latest, doc, editor.result.current[0]!, { onDurablyStored: lastHandoff }));
  await waitFor(() => expect(lastHandoff).toHaveBeenCalledTimes(1));
  expect([...device.rows.values()]).toEqual([expect.objectContaining({ value: latest })]);
  const lastKey = editor.result.current[3].selectedKey!;
  expect(localStorage.getItem(lastKey)).toBeNull();
});

it('retires the exact previous reserve when its native replacement becomes synchronously readable', async () => {
  installStorageHarness();
  const earlier = makeConflict('Temporarily unreadable local copy');
  const latest = makeConflict('Latest version from native storage');
  const earlierKey = draftKey(owner, doc, storageSlot, 'old-browser');
  saveDraft(earlierKey, earlier);
  const editor = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  await waitFor(() => expect(editor.result.current[0]).toEqual(earlier));
  const getItem = Storage.prototype.getItem;
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
    if (key === earlierKey) throw new DOMException('access temporarily denied', 'SecurityError');
    return getItem.call(this, key);
  });
  refuseComparisonWrites();
  const handoff = jest.fn();
  act(() => editor.result.current[1](latest, doc, editor.result.current[0]!, { onDurablyStored: handoff }));
  await waitFor(() => expect(handoff).toHaveBeenCalledTimes(1));
  editor.unmount();

  jest.restoreAllMocks();
  expect(localStorage.getItem(earlierKey)).not.toBeNull();
  const reopened = renderHook(() => usePersistedConflict<{ title: string }>(owner, doc, aggregate));
  await waitFor(() => expect(reopened.result.current[3].copies.map(copy => copy.value)).toEqual([latest]));
  expect(localStorage.getItem(earlierKey)).not.toBeNull();
  const next = makeConflict('Latest version that fits in localStorage');
  await act(async () => reopened.result.current[1](next, doc, reopened.result.current[0]!));
  expect(reopened.result.current[3].copies.map(copy => copy.value)).toEqual([next]);
  expect(localStorage.getItem(reopened.result.current[3].selectedKey!)).not.toBeNull();
  expect(localStorage.getItem(earlierKey)).toBeNull();
});

it('does not offer an older synchronous reserve after the successor committed but its page did not receive completion', async () => {
  const device = installStorageHarness();
  const documentId = 'separate-outline';
  const open = () => createComparisonCopyStore<string>(owner, aggregate, value => typeof value === 'string');
  const store = open();
  const copy = (value: string) => ({ key: store.newKey(documentId), documentId, value });

  const native = copy('The older comparison only IndexedDB could store');
  const setItem = Storage.prototype.setItem;
  const refused = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (key === native.key) throw new DOMException('No room for this reserve', 'QuotaExceededError');
    setItem.call(this, key, value);
  });
  try {
    const first = store.remember(native, [], true);
    expect(first.reserved).toBe(false);
    await first.settled;
  } finally { refused.mockRestore(); }

  device.writeFailureFor = (_key, value) => value === undefined;
  const previous = copy('The previous local reserve');
  const earlier = store.remember(previous, [native], true);
  expect(earlier.reserved).toBe(true);
  await expect(earlier.settled).rejects.toThrow();
  expect(readDraft(previous.key)?.base).toMatchObject({ comparisonRetires: [native.key] });
  expect(device.rows.size).toBe(1);
  device.writeFailureFor = undefined;

  let exitBeforeCallback = true;
  device.holdCompletionAfterCommit = (rows, mode) => {
    if (mode !== 'readwrite' || rows.size || !exitBeforeCallback) return false;
    exitBeforeCallback = false;
    return true;
  };
  const latest = copy('The current local reserve');
  const wrote = store.remember(latest, [previous], true);
  expect(wrote.reserved).toBe(true);
  try {
    await waitFor(() => expect(device.rows.size).toBe(0));
    const reopened = open();
    await reopened.reload();
    expect(reopened.read(documentId).map(row => row.key)).toEqual([latest.key]);
    await reopened.retire(documentId, [latest]);
    expect(reopened.read(documentId)).toEqual([]);
  } finally {
    device.finishCompletion();
    await wrote.settled;
  }
});
