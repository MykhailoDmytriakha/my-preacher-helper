import { request, seedRequest } from '@test-utils/checkpointFixtures';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';
import { STORAGE_SILENCE_MS } from '@/utils/deviceStorage';

import { COLLECTION_COMMIT_INDEX } from '../collectionCommitIndex';
import { createIndexedDbCommitStore } from '../commits.client';
import { editorIdentity, manualScopeIdentity, recoveryEditorIdentity } from '../editorIdentity';
import { commitRowKey } from '../retention.client';
import { installStorageHarness } from './storageHarness';

import type { CommitRequest } from '../commits';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const selected = 'studyNotes';
const localRequest = (id: string, collection = selected, document = id): CommitRequest => {
  const captured = request(id, id);
  const baseline = { ...captured.baseline, resource: { collection, id: document } };
  return { ...captured, baseline, working: baseline, state: 'refused',
    result: { kind: 'refused', operationId: id, code: 'fixture-refusal' } };
};

it.each([0, 100, 1000])('reads only selected or previously unseen request payloads (%i unrelated known rows)', async size => {
  const first = localRequest('first');
  const h = documentEngineHarness(first.baseline), browser = h.createBrowser({ withCollections: true });
  const engine = browser.engine;
  seedRequest(h.storage, first);
  for (let index = 0; index < size; index++) seedRequest(h.storage, localRequest('other-' + index, 'groups'));
  engine.setOnline(false); engine.setOwner('owner');
  try {
    const opening = await engine.readCollection(selected);
    expect(opening.documents?.find(row => row.resource.id === first.id)).toMatchObject({ pending: true, value: first.value });
    await settleEngine();
    const other = localRequest('from-an-older-tab');
    seedRequest(h.storage, other);
    const payloadReads: number[] = [];
    h.storage.onEnumeration = (keys, count) => { if (!keys) payloadReads.push(count); };
    h.storage.resetCounts();
    const next = await engine.readCollection(selected);
    expect(next.documents?.map(row => row.resource.id).sort()).toEqual([first.id, other.id].sort());
    expect(payloadReads.reduce((sum, count) => sum + count, 0)).toBe(size ? 0 : 2);
    expect(h.storage.counts.gets).toBe(size ? 2 : 0);
  } finally { browser.dispose(); }
});

it('does not materialize unrelated canonical requests on a cold open of a database without the index', async () => {
  const storage = installStorageHarness(), store = createIndexedDbCommitStore();
  const scoped = (row: CommitRequest, wrap: (id: string) => string = id => id): CommitRequest => ({
    ...row, editorId: wrap(editorIdentity('tab', row.baseline.resource, 'draft', row.id)),
  });
  const note = scoped(localRequest('visible-study'), id => manualScopeIdentity(recoveryEditorIdentity(id, 'fork'), 'manual'));
  const older = localRequest('unrecognized-old-study');
  seedRequest(storage, note);
  seedRequest(storage, older);
  for (let i = 0; i < 1000; i++) {
    const row = localRequest('unrelated-' + i, 'planTemplates');
    seedRequest(storage, scoped(row, i % 2 ? id => manualScopeIdentity(id, 'manual') : undefined));
  }
  const enumeratedValues: number[] = [];
  storage.onEnumeration = (keys, count) => { if (!keys) enumeratedValues.push(count); };
  storage.resetCounts();
  expect(await store.listForCollection!('owner', selected)).toEqual([note, older]);
  expect(enumeratedValues.reduce((total, count) => total + count, 0)).toBe(0);
  expect(storage.counts.gets).toBe(2);

  const newOther = scoped(localRequest('written-by-a-still-open-old-tab', 'groups'));
  const freshNote = scoped(localRequest('second-study-written-by-the-old-tab'));
  seedRequest(storage, newOther);
  seedRequest(storage, freshNote);
  storage.resetCounts();
  expect(await store.listForCollection!('owner', selected)).toEqual([note, older, freshNote]);
  expect(storage.counts.gets).toBe(3);
});

it.each(['cold', 'warm'])('keeps one bulk read on a %s open when the full legacy range may belong to the selected collection', async opening => {
  const storage = installStorageHarness(), store = createIndexedDbCommitStore();
  const selectedRows = [localRequest('legacy-opaque-study')];
  if (opening === 'warm') {
    seedRequest(storage, selectedRows[0]);
    await store.listForCollection!('owner', selected);
    storage.resetCounts();
  }
  for (let index = 0; index < 1000; index++) {
    const row = localRequest('same-section-' + index);
    selectedRows.push({ ...row, editorId: editorIdentity('tab', row.baseline.resource, 'default', row.id) });
  }
  selectedRows.forEach(row => seedRequest(storage, row));
  const reads: number[] = [];
  storage.onEnumeration = (keys, count) => { if (!keys && count) reads.push(count); };

  expect(await store.listForCollection!('owner', selected)).toEqual(selectedRows);
  expect(reads).toEqual([1001]);
  expect(storage.counts.gets).toBe(0);
});

it('reuses exact legacy request keys from a full queue read while the first list rereads its own values', async () => {
  const storage = installStorageHarness(), store = createIndexedDbCommitStore();
  const note = localRequest('old-study');
  seedRequest(storage, note);
  for (let index = 0; index < 1000; index++) seedRequest(storage, localRequest('old-other-' + index, 'groups'));
  expect(await store.list('owner')).toHaveLength(1001);

  const later = { ...note, revision: 1 };
  seedRequest(storage, later);
  const newNote = localRequest('old-tab-new-study');
  seedRequest(storage, newNote);
  const bulkValues: number[] = [];
  storage.onEnumeration = (keys, count) => { if (!keys) bulkValues.push(count); };
  storage.resetCounts();
  expect(await store.listForCollection!('owner', selected)).toEqual([later, newNote]);
  expect(bulkValues.reduce((total, count) => total + count, 0)).toBe(0);
  expect(storage.counts.gets).toBe(2);
});

it('does not decode the legacy queue twice when a full read completes during the selected open', async () => {
  const storage = installStorageHarness(), store = createIndexedDbCommitStore();
  const note = localRequest('visible-study');
  seedRequest(storage, note);
  for (let index = 0; index < 1000; index++) seedRequest(storage, localRequest('legacy-unrelated-' + index, 'groups'));
  const payloads: number[] = [];
  storage.onEnumeration = (keys, count) => { if (!keys) payloads.push(count); };
  const fullQueue = store.list('owner');
  const noteList = store.listForCollection!('owner', selected);

  expect(await fullQueue).toHaveLength(1001);
  expect(await noteList).toEqual([note]);
  expect(payloads.reduce((sum, count) => sum + count, 0)).toBe(1001);
  expect(storage.counts.gets).toBe(1);
});

it('identifies old keys once even when the full read completion has not reached the app', async () => {
  const storage = installStorageHarness(), store = createIndexedDbCommitStore();
  const note = localRequest('visible-study');
  seedRequest(storage, note);
  for (let index = 0; index < 1000; index++) seedRequest(storage, localRequest('unfinished-signal-' + index, 'groups'));
  const payloads: number[] = [];
  storage.onEnumeration = (keys, count) => { if (!keys) payloads.push(count); };
  let releaseRead!: () => void;
  const completedNativeRead = new Promise<void>(resolve => { releaseRead = resolve; });
  storage.holdCompletionAfterCommit = () => {
    storage.holdCompletionAfterCommit = undefined;
    releaseRead();
    return true;
  };
  let fullReadReturned = false;
  const fullQueue = store.list('owner').then(rows => { fullReadReturned = true; return rows; });
  try {
    await completedNativeRead;
    const fresh = { ...note, revision: 2 };
    seedRequest(storage, fresh);
    expect(await store.listForCollection!('owner', selected)).toEqual([fresh]);
    expect(fullReadReturned).toBe(false);
    expect(payloads.reduce((sum, count) => sum + count, 0)).toBe(1001);
    expect(storage.counts.gets).toBe(1);
  } finally {
    storage.finishCompletion();
    expect(await fullQueue).toContainEqual(note);
  }
});

it('materializes the legacy request payloads once when the same screen opens several collections together', async () => {
  const storage = installStorageHarness(), store = createIndexedDbCommitStore();
  const note = localRequest('visible-study');
  const sermon = localRequest('visible-sermon', 'sermons');
  seedRequest(storage, note);
  seedRequest(storage, sermon);
  for (let i = 0; i < 1000; i++) seedRequest(storage, localRequest('unrelated-' + i, 'planTemplates'));
  const enumeratedValues: number[] = [];
  storage.onEnumeration = (keys, count) => { if (!keys) enumeratedValues.push(count); };
  const [notes, sermons, groups] = await Promise.all([
    store.listForCollection!('owner', selected),
    store.listForCollection!('owner', 'sermons'),
    store.listForCollection!('owner', 'groups'),
  ]);
  expect(notes).toEqual([note]);
  expect(sermons).toEqual([sermon]);
  expect(groups).toEqual([]);
  expect(enumeratedValues.reduce((total, count) => total + count, 0)).toBe(1002);
});

it('reads fresh selected values after a delayed initial legacy read completes', async () => {
  const storage = installStorageHarness(), store = createIndexedDbCommitStore();
  const note = localRequest('visible-study');
  const sermon = localRequest('visible-sermon', 'sermons');
  seedRequest(storage, note);
  seedRequest(storage, sermon);
  let committed!: () => void;
  const firstSnapshotRead = new Promise<void>(resolve => { committed = resolve; });
  storage.holdCompletionAfterCommit = () => {
    storage.holdCompletionAfterCommit = undefined;
    committed();
    return true;
  };
  const first = store.listForCollection!('owner', selected);
  const second = store.listForCollection!('owner', 'sermons');
  await firstSnapshotRead;
  const revised = { ...sermon, revision: 2 };
  const added = localRequest('written-by-an-older-tab', 'sermons');
  seedRequest(storage, revised);
  seedRequest(storage, added);
  storage.finishCompletion();
  expect(await first).toEqual([note]);
  expect(await second).toEqual(expect.arrayContaining([revised, added]));
  expect(await second).toHaveLength(2);
});

it('lets a new legacy read use a responsive store when an old completion is still missing', async () => {
  jest.useFakeTimers();
  const storage = installStorageHarness(), store = createIndexedDbCommitStore();
  const note = localRequest('visible-study');
  const sermon = localRequest('visible-sermon', 'sermons');
  seedRequest(storage, note);
  seedRequest(storage, sermon);
  let committed!: () => void;
  const firstSnapshotRead = new Promise<void>(resolve => { committed = resolve; });
  storage.holdCompletionAfterCommit = () => {
    storage.holdCompletionAfterCommit = undefined;
    committed();
    return true;
  };
  const first = store.listForCollection!('owner', selected);
  let answered: CommitRequest[] | undefined;
  try {
    await firstSnapshotRead;
    const second = store.listForCollection!('owner', 'sermons').then(rows => { answered = rows; });
    await jest.advanceTimersByTimeAsync(STORAGE_SILENCE_MS);
    expect(answered).toEqual([sermon]);
    await second;
  } finally {
    storage.finishCompletion();
    await first;
    jest.useRealTimers();
  }
});

it('allows another read when the first legacy scan fails', async () => {
  const storage = installStorageHarness(), store = createIndexedDbCommitStore();
  const note = localRequest('visible-study');
  seedRequest(storage, note);
  storage.readFailure = true;
  const first = store.listForCollection!('owner', selected);
  const second = store.listForCollection!('owner', 'sermons');
  await expect(first).rejects.toThrow('read failed');
  await expect(second).rejects.toThrow('read failed');
  storage.readFailure = false;
  await expect(store.listForCollection!('owner', selected)).resolves.toEqual([note]);
});

it('reads a changed request at the same key, notices retirement and classifies a new generation written directly', async () => {
  const h = installStorageHarness(), store = createIndexedDbCommitStore();
  const original = localRequest('same-editor');
  seedRequest(h, original);
  expect(await store.listForCollection!('owner', selected)).toEqual([original]);
  const revised = { ...original, revision: 1 };
  seedRequest(h, revised);
  expect(await store.listForCollection!('owner', selected)).toEqual([revised]);
  h.rows.delete(JSON.stringify(commitRowKey(revised)));
  h.rows.delete(JSON.stringify(['identity', revised.owner, revised.id]));
  const next = { ...localRequest('next-save', 'groups'), editorId: original.editorId, editGeneration: 2 };
  seedRequest(h, next);
  expect(await store.listForCollection!('owner', selected)).toEqual([]);
  expect(await store.listForCollection!('owner', 'groups')).toEqual([next]);
  expect(await store.listForCollection!('other-owner', 'groups')).toEqual([]);
});

it('uses the native key kind for classification and refuses an unreadable stored request', async () => {
  const h = installStorageHarness(), store = createIndexedDbCommitStore();
  const legacy = { ...localRequest('legacy'), deleteAfter: [] };
  h.rows.set(JSON.stringify(['request', legacy.owner, legacy.editorId, legacy.editGeneration]), legacy);
  expect(await store.listForCollection!('owner', selected)).toEqual([legacy]);
  h.rows.set(JSON.stringify(['request', 'owner', 'unreadable', 1]), { owner: 'owner' });
  await expect(store.listForCollection!('owner', selected)).rejects.toThrow('Stored request identity changed');
  h.rows.delete(JSON.stringify(['request', 'owner', 'unreadable', 1]));
  expect(await store.listForCollection!('owner', selected)).toEqual([legacy]);
});


it('does not classify a malformed legacy row using the editor identity it claims', async () => {
  const storage = installStorageHarness(), store = createIndexedDbCommitStore();
  const note = localRequest('known-study');
  const invalid = localRequest('different-claimed-editor', 'groups');
  seedRequest(storage, note);
  storage.rows.set(JSON.stringify(['request', 'owner', 'wrong-stored-editor', 1]), invalid);

  expect(await store.list('owner')).toEqual([note, invalid]);
  await expect(store.listForCollection!('owner', selected)).rejects.toThrow('Stored request identity changed');
});

const indexedCommitHarness = () => installStorageHarness({
  [COLLECTION_COMMIT_INDEX]: value => {
    const row = value as Partial<CommitRequest>;
    return row?.owner && row.baseline?.resource?.collection ? [row.owner, row.baseline.resource.collection] : undefined;
  },
});

it('does not enumerate primary keys when the full queue already has a native collection index', async () => {
  const storage = indexedCommitHarness(), store = createIndexedDbCommitStore();
  const note = localRequest('saved-indexed-study');
  seedRequest(storage, note);
  const keyReads: number[] = [];
  storage.onEnumeration = (keys, count) => { if (keys) keyReads.push(count); };
  expect(await store.list('owner')).toEqual([note]);
  expect(keyReads).toEqual([]);
});

it('reads only indexed keys and values on new and repeated opens, with a live legacy-writer update', async () => {
  const storage = indexedCommitHarness();
  const store = createIndexedDbCommitStore();
  const study = localRequest('visible-study');
  const newLegacyStudy = localRequest('written-by-another-version');
  const otherOwner = { ...localRequest('others-study'), owner: 'other-owner' };
  seedRequest(storage, study);
  seedRequest(storage, otherOwner);
  for (let i = 0; i < 1000; i++) seedRequest(storage, localRequest('unrelated-' + i, 'groups'));

  const counts = { keys: 0, values: 0 };
  storage.onEnumeration = (keys, size) => { counts[keys ? 'keys' : 'values'] += size; };
  expect(await store.listForCollection!('owner', selected)).toEqual([study]);
  expect(counts).toEqual({ keys: 1, values: 1 });

  const revised = { ...study, revision: 1 };
  seedRequest(storage, revised);
  seedRequest(storage, newLegacyStudy);
  counts.keys = counts.values = 0;
  expect(await store.listForCollection!('owner', selected)).toEqual([revised, newLegacyStudy]);
  expect(counts).toEqual({ keys: 2, values: 2 });
});

it('ignores an unrelated primary owner even when a corrupt indexed row claims the selected owner', async () => {
  const storage = indexedCommitHarness();
  const store = createIndexedDbCommitStore();
  const study = localRequest('visible-study');
  seedRequest(storage, study);
  const corrupt = localRequest('foreign-study');
  storage.rows.set(JSON.stringify(commitRowKey({ ...corrupt, owner: 'other-owner' })), corrupt);
  expect(await store.listForCollection!('owner', selected)).toEqual([study]);
});
