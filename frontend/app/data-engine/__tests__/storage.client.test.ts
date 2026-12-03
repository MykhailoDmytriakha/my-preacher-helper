import { refusalWords } from '@/utils/actionFailureMessage';
import { createEngineStorageTransaction, engineOwnerRange, validateCommitReferences } from '../storage.client';
import { installStorageHarness } from './storageHarness';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
let storage: ReturnType<typeof installStorageHarness>;
beforeEach(() => { jest.clearAllMocks(); storage = installStorageHarness(); });

it('shares owner-scoped rows between adapters and resolves only after transaction commit', async () => {
  const write = createEngineStorageTransaction(), read = createEngineStorageTransaction();
  storage.holdCommit = true;
  let committed = false;
  const pending = write<string>('readwrite', (store, next, done) => {
    next(store.get(['manual', 'owner', 'scope']), () => { store.put({ content: 'mine' }, ['manual', 'owner', 'scope']); done('saved'); });
  }).then(value => { committed = true; return value; });
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  expect(committed).toBe(false); storage.finishCommit!(); expect(await pending).toBe('saved'); storage.holdCommit = false;
  expect(await read('readonly', (store, next, done) => { next(store.getAll(engineOwnerRange('manual', 'owner')), done); })).toEqual([{ content: 'mine' }]);
  expect(await read('readonly', (store, next, done) => { next(store.getAll(engineOwnerRange('manual', 'another')), done); })).toEqual([]);
});

it('returns on abort before a queued choice can open storage', async () => {
  const transaction = createEngineStorageTransaction();
  storage.holdCommit = true;
  const blocker = transaction('readonly', (store, read, done) => read(store.get('existing'), done));
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  expect(storage.finishCommit).toBeDefined();
  const cancelling = new AbortController();
  const reason = new Error('The shown choice expired');
  const write = jest.fn((store: IDBObjectStore) => store.put('late value', 'late'));
  const choice = transaction('readwrite', write, cancelling.signal);

  cancelling.abort(reason);
  await expect(choice).rejects.toBe(reason);
  expect(write).not.toHaveBeenCalled();
  storage.holdCommit = false;
  storage.finishCommit!();
  await blocker;
  expect(await transaction('readonly', (store, read, done) => read(store.get('late'), done))).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
});

it('waits for the confirmed abort when the choice transaction already opened', async () => {
  const transaction = createEngineStorageTransaction();
  storage.holdCommit = true;
  const cancelling = new AbortController();
  const reason = new Error('The shown choice expired');
  const write = jest.fn((store: IDBObjectStore) => store.put('not committed', 'late'));
  const choice = transaction('readwrite', write, cancelling.signal);
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  expect(write).toHaveBeenCalledTimes(1);

  cancelling.abort(reason);
  await expect(choice).rejects.toBe(reason);
  storage.finishCommit?.();
  expect(storage.rows.size).toBe(0);
});

it('validates each direct reference once and rejects missing or already collected payloads', async () => {
  const transaction = createEngineStorageTransaction();
  const validate = (ids: string[]) => transaction('readwrite', (store, read, done) => validateCommitReferences(store, read, 'owner', ids, () => done('valid')));
  expect(await validate([])).toBe('valid');
  await expect(validate(['missing'])).rejects.toMatchObject({ code: 'commit-reference-changed' });
  storage.rows.set('["identity","owner","gone"]', ['request', 'owner', 'editor', 1]);
  await expect(validate(['gone'])).rejects.toMatchObject({ code: 'commit-reference-changed' });
  storage.rows.set('["request","owner","editor",1]', { id: 'gone' });
  expect(await validate(['gone', 'gone'])).toBe('valid');
});

it('aborts a synchronous write failure without publishing partial state', async () => {
  const transaction = createEngineStorageTransaction();
  await expect(transaction('readwrite', (store) => {
    store.put({ content: 'partial' }, ['manual', 'owner', 'scope']); throw new Error('abort this write');
  })).rejects.toThrow('abort this write');
  expect(storage.rows.size).toBe(0);
});


describe('storage adapter fallback failures', () => {
  it.each(['abort', 'error', 'read'] as const)('keeps the %s fallback technical instead of showing its developer sentence', async kind => {
    const transaction = createEngineStorageTransaction();
    const failure = await transaction('readwrite', (store, read) => {
      if (kind === 'abort') store.transaction.abort();
      else if (kind === 'error') store.transaction.onerror?.call(store.transaction, new Event('error'));
      else {
        const request = { error: null } as IDBRequest<unknown>;
        read(request, () => undefined);
        request.onerror?.call(request, new Event('error'));
      }
    }).catch(error => error as Error);
    expect(failure).toBeInstanceOf(Error);
    expect(refusalWords(failure, 'dataSync.documentFailed')).toEqual({ key: 'dataSync.documentFailed' });
    expect(storage.rows.size).toBe(0);
  });

  it('keeps an actionable refusal thrown by the transaction callback', async () => {
    const transaction = createEngineStorageTransaction();
    const instruction = new Error('Read the current document first');
    const failure = await transaction('readwrite', () => { throw instruction; }).catch(error => error as Error);
    expect(failure).toBe(instruction);
    expect(refusalWords(failure, 'dataSync.documentFailed')).toEqual({ said: instruction.message });
  });
});
