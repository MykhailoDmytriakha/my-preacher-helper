import { waitFor } from '@testing-library/react';
import { createStore, entries } from 'idb-keyval';

import { createIndexedDbJournal } from '../journal.client';
import { DataEngineRuntime } from '../runtime';
import { installStorageHarness } from './storageHarness';

import type { JournalEntry } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn(), entries: jest.fn() }));
// Storage silence handling is tested by deviceStorage.test.ts.
jest.mock('@/utils/deviceStorage', () => ({ watchedStore: (database: string, store: string) => jest.requireMock('idb-keyval').createStore(database, store) }));

const entry = (owner = 'owner'): JournalEntry => ({ command: { protocol: 1, operationId: 'op', owner, resource: { collection: 'studies', id: 'one' }, generation: null, dependsOn: [], kind: 'create', value: { text: 'mine' } }, state: 'queued', attempts: 0, createdAt: 1 });
const evidence: JournalEntry = { ...entry(), command: { ...entry().command, operationId: 'proof',
  resource: { collection: 'hardQuestions', id: 'question' }, generation: 'birth', kind: 'update',
  changes: [{ path: ['title'], before: { exists: true, value: 'Old title' }, after: { exists: true, value: 'New title' } }],
  hardQuestionFieldActions: { title: { observedRevision: 1, time: null } },
} };
const originalKey = ({ command }: JournalEntry) => JSON.stringify([command.owner, command.operationId]);

function setup() {
  const disk = installStorageHarness();
  const stored = () => [...disk.rows].map(([encoded, value]) => [JSON.parse(encoded) as string, value as JournalEntry] as [string, JournalEntry]);
  jest.mocked(entries).mockImplementation(async () => stored());
  const putOld = (value: JournalEntry) => disk.rows.set(JSON.stringify(originalKey(value)), value);
  const listOld = () => stored().filter(([key, row]) => row.command.owner === 'owner' && key === originalKey(row)).map(([, row]) => row);
  return { journal: createIndexedDbJournal(), disk, putOld, listOld };
}

describe('IndexedDB journal boundary', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('publishes an unknown outcome saved by another tab before the retirement completion event', async () => {
    const { journal, disk, putOld } = setup();
    const runtime = new DataEngineRuntime({ journal, transport: { send: jest.fn(), read: jest.fn() } });
    runtime.setOwner('owner');
    const published: JournalEntry[][] = [];
    runtime.subscribe(event => { if (event.kind === 'journal') published.push(event.entries); });
    putOld({ ...entry(), state: 'acknowledged' });
    disk.holdCompletionAfterCommit = (_, mode) => mode === 'readwrite';
    const retiring = runtime.finalize('op');
    await waitFor(() => expect(disk.rows.size).toBe(0));
    const arrived = { ...evidence, state: 'unknown' as const };
    putOld(arrived);
    disk.finishCompletion();
    await retiring;
    expect(published).toEqual([[arrived]]);
  });

  it('enqueues and checks retirement atomically with only the post-commit refresh', async () => {
    const { journal, disk, putOld } = setup();
    const runtime = new DataEngineRuntime({ journal, transport: { send: jest.fn(), read: jest.fn() } });
    runtime.setOwner('owner');
    const published: JournalEntry[][] = [];
    runtime.subscribe(event => { if (event.kind === 'journal') published.push(event.entries); });
    putOld(entry('other'));
    const command = { ...entry().command, resource: { collection: 'studyNotes', id: 'one' }, kind: 'create' as const, value: { content: 'mine' } };
    await runtime.submit(command);
    expect(published[0]).toEqual([expect.objectContaining({ command, state: 'queued' })]);
    await expect(runtime.finalize('op')).rejects.toThrow('unacknowledged');
    const receipt = { ...entry(), command, state: 'acknowledged' as const };
    putOld(receipt);
    await runtime.submit(command);
    expect(published[1]).toEqual([receipt]);
    putOld(evidence);
    const before = disk.counts.transactions;
    await runtime.finalize('op');
    expect(disk.counts.transactions - before).toBe(1);
    expect(published[2]).toEqual([evidence]);
    expect(entries).toHaveBeenCalledTimes(1);
    expect(await journal.list('other')).toEqual([entry('other')]);
    expect(await journal.list('owner')).toEqual([evidence]);
  });

  it('awaits the durable commit and rejects identity reuse atomically', async () => {
    const { journal, disk } = setup();
    disk.holdCommit = true;
    let saved = false;
    const pending = journal.put(entry()).then(() => { saved = true; });
    await waitFor(() => expect(disk.finishCommit).toBeDefined());
    expect(saved).toBe(false);
    disk.holdCommit = false;
    disk.finishCommit!();
    await pending;
    expect(saved).toBe(true);
    await journal.put({ ...entry(), state: 'acknowledged' });
    await journal.put(entry());
    expect(await journal.list('owner')).toEqual([{ ...entry(), state: 'acknowledged' }]);
    await expect(journal.put({ ...entry(), command: { ...entry().command, kind: 'create', value: { text: 'different' } } })).rejects.toThrow('identity');
    expect(createStore).toHaveBeenCalledTimes(1);
  });

  it('partitions owners with collision safe keys and removes only the specified owner', async () => {
    const { journal, disk, putOld } = setup();
    disk.rows.set(JSON.stringify('wrong key'), entry());
    const later = { ...entry(), command: { ...entry().command, operationId: 'later' }, createdAt: 3 };
    putOld(later);
    putOld(entry());
    putOld(entry('other'));
    expect(await journal.list('owner')).toEqual([entry(), later]);
    await journal.remove('owner', 'op');
    expect(await journal.list('owner')).toEqual([later]);
    expect(await journal.list('other')).toEqual([entry('other')]);
  });

  it('propagates storage refusal without reporting durability', async () => {
    const { journal, disk } = setup();
    disk.writeFailure = true;
    await expect(journal.put(entry())).rejects.toThrow('disk full');
    expect(await journal.list('owner')).toEqual([]);
  });

  it('leaves the exact proof invisible to a previous journal reader and keeps one operation identity', async () => {
    const { journal, listOld } = setup();
    await journal.put(entry());
    await journal.put(evidence);
    expect(listOld()).toEqual([entry()]);
    expect(await journal.list('owner')).toEqual([entry(), evidence]);
    const sameIdWithoutProof = { ...evidence, command: { ...entry().command, operationId: evidence.command.operationId } };
    await expect(journal.put(sameIdWithoutProof)).rejects.toThrow('identity');
    await journal.remove('owner', evidence.command.operationId);
    expect(await journal.list('owner')).toEqual([entry()]);
  });

  it('continues a preexisting immutable journal entry without creating a second physical delivery', async () => {
    const { journal, disk, putOld } = setup();
    putOld(evidence);
    const sending = { ...evidence, state: 'sending' as const, attempts: 1 };
    await journal.put(sending);
    expect(await journal.list('owner')).toEqual([sending]);
    expect(disk.rows.size).toBe(1);
  });
});
