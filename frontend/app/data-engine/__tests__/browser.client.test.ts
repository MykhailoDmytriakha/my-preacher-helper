import { onAuthStateChanged, type User } from 'firebase/auth';

import { newClientId } from '@/utils/clientId';
import { __resetConnectivityForTests, reportServerReachable } from '@/utils/connectivity';

import { createBrowserDataEngine } from '../browser.client';
import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { createMemoryCommitStore } from '../commits';
import { createIndexedDbCommitStore } from '../commits.client';
import { createIndexedDbCollectionCursors } from '../collectionCursors.client';
import { collectionHeadRef } from '../feed';
import { createIndexedDbManualScopes } from '../manualScopes.client';
import { createIndexedDbJournal } from '../journal.client';
import { ResourceObserver } from '../observer';
import { createIndexedDbSnapshots } from '../snapshots.client';
import { createFirestoreObservationSource } from '../source.client';
import { createHttpEngineTransport } from '../transport.client';
import { applyCommand } from '../protocol';
import { installStorageHarness } from './storageHarness';

import type { EditorRecord } from '../controller';
import type { CollectionCursor, CollectionState } from '../collections';
import type { CollectionTransport, EngineTransport, JournalEntry, JournalStore, ResourceSnapshot } from '../types';

jest.mock('firebase/auth', () => ({ onAuthStateChanged: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: {} }));
jest.mock('@/utils/clientId', () => ({ newClientId: jest.fn() }));
jest.mock('../manualScopes.client', () => ({ createIndexedDbManualScopes: jest.fn() }));
jest.mock('../journal.client', () => ({ createIndexedDbJournal: jest.fn() }));
jest.mock('../checkpoint.client', () => ({ createIndexedDbCheckpoints: jest.fn() }));
jest.mock('../commits.client', () => ({ createIndexedDbCommitStore: jest.fn() }));
jest.mock('../collectionCursors.client', () => ({ createIndexedDbCollectionCursors: jest.fn() }));
jest.mock('../snapshots.client', () => ({ createIndexedDbSnapshots: jest.fn() }));
jest.mock('../source.client', () => ({ createFirestoreObservationSource: jest.fn() }));
jest.mock('../transport.client', () => ({ ...jest.requireActual('../transport.client'), createHttpEngineTransport: jest.fn() }));

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const resource = { collection: 'studyNotes', id: 'note' };
const snapshot: ResourceSnapshot = { resource, value: { userId: 'owner', content: 'base' }, metadata: { protocol: 1, generation: 'gen', revision: 1, deleted: false } };
const settle = async () => { for (let i = 0; i < 100; i += 1) await Promise.resolve(); };
function setup() {
  jest.mocked(createIndexedDbManualScopes).mockReturnValue({ read: jest.fn(async () => undefined), list: jest.fn(async () => []), create: jest.fn(async () => undefined), put: jest.fn(async () => undefined), compact: jest.fn(async () => undefined) });
  jest.mocked(createIndexedDbCommitStore).mockReturnValue(createMemoryCommitStore());
  const records = new Map<string, JournalEntry>();
  const checkpoints = new Map<string, EditorRecord>();
  const collectionCursors = new Map<string, CollectionCursor>();
  const snapshotRows = new Map<string, ResourceSnapshot>([[JSON.stringify(['owner', resource.collection, resource.id]), copy(snapshot)]]);
  let serverSnapshot = copy(snapshot), headVersion = 0;
  const journal: JournalStore = {
    list: jest.fn(async owner => copy([...records.values()].filter(entry => entry.command.owner === owner))),
    put: jest.fn(async entry => { records.set(entry.command.operationId, copy(entry)); }),
    remove: jest.fn(async (_owner, id) => { records.delete(id); }),
  };
  const transport: EngineTransport & CollectionTransport = {
    list: jest.fn(async () => ({ snapshots: [copy(serverSnapshot)], nextCursor: null, version: headVersion })),
    changes: jest.fn(async (_owner, _collection, after) => ({ snapshots: after < headVersion ? [copy(serverSnapshot)] : [], cursor: headVersion, version: headVersion, hasMore: false })),
    read: jest.fn(async (owner, ref): Promise<ResourceSnapshot> => ref.collection === '_dataEngineHeads'
      ? { resource: ref, value: { userId: owner, collection: resource.collection, version: headVersion }, metadata: { protocol: 1, generation: ref.id, revision: headVersion + 1, deleted: false } }
      : copy(serverSnapshot)),
    send: jest.fn(async command => {
      serverSnapshot = { ...snapshot, value: { userId: 'owner', content: 'mine' }, metadata: { ...snapshot.metadata!, revision: 2 } };
      headVersion += 1;
      return { kind: 'acknowledged' as const, operationId: command.operationId, snapshot: copy(serverSnapshot) };
    }),
  };
  jest.mocked(createIndexedDbJournal).mockReturnValue(journal);
  jest.mocked(createHttpEngineTransport).mockReturnValue(transport);
  jest.mocked(createIndexedDbCheckpoints).mockReturnValue({
    read: jest.fn(async (_owner, id) => checkpoints.get(id)),
    put: jest.fn(async record => { checkpoints.set(record.editorId, copy(record)); }),
    listRecoverable: jest.fn(async (owner, ref) => [...checkpoints.values()].filter(record => record.owner === owner
      && (!ref || (record.checkpoint.confirmed.resource.collection === ref.collection && record.checkpoint.confirmed.resource.id === ref.id)))
      .map(record => ({ id: record.editorId, record: copy(record) }))),
    create: jest.fn(async record => {
      if (checkpoints.has(record.editorId)) throw new Error('Checkpoint already exists');
      checkpoints.set(record.editorId, copy(record));
    }),
  });
  jest.mocked(createIndexedDbCollectionCursors).mockReturnValue({
    read: jest.fn(async (owner, collection) => collectionCursors.get(JSON.stringify([owner, collection]))),
    put: jest.fn(async (owner, collection, expected, next) => {
      const key = JSON.stringify([owner, collection]);
      if (JSON.stringify(collectionCursors.get(key)) !== JSON.stringify(expected)) throw Object.assign(new Error('Cursor changed'), { code: 'cursor-changed' });
      const committed = { ...next, revision: (expected?.revision ?? 0) + 1 };
      collectionCursors.set(key, committed); return committed;
    }),
  });
  jest.mocked(createIndexedDbSnapshots).mockReturnValue({
    read: jest.fn(async (owner, ref) => snapshotRows.get(JSON.stringify([owner, ref.collection, ref.id]))),
    put: jest.fn(async (owner, snapshot) => { snapshotRows.set(JSON.stringify([owner, snapshot.resource.collection, snapshot.resource.id]), copy(snapshot)); }),
    list: jest.fn(async (owner, collection) => [...snapshotRows.entries()].filter(([key]) => {
      const [rowOwner, rowCollection] = JSON.parse(key); return rowOwner === owner && rowCollection === collection;
    }).map(([, value]) => copy(value))),
  });
  const stopSource = jest.fn();
  jest.mocked(createFirestoreObservationSource).mockReturnValue({ listen: jest.fn(() => stopSource) });
  const authCallbacks: { next: (user: User | null) => void; error: (error: Error) => void; stop: jest.Mock }[] = [];
  jest.mocked(onAuthStateChanged).mockImplementation((_auth, next, error) => {
    const stop = jest.fn(); authCallbacks.push({ next: next as (user: User | null) => void, error: error as (error: Error) => void, stop }); return stop;
  });
  return { journal, records, checkpoints, transport, authCallbacks, stopSource, collectionCursors, snapshotRows };
}
function setOnline(online: boolean) { Object.defineProperty(navigator, 'onLine', { configurable: true, value: online }); }
function setVisible(visible: boolean) { Object.defineProperty(document, 'visibilityState', { configurable: true, value: visible ? 'visible' : 'hidden' }); }
const user = (uid: string) => ({ uid } as User);

describe('Browser DataEngine lifecycle composition', () => {
  beforeEach(() => {
    jest.useFakeTimers(); jest.clearAllMocks(); setOnline(true); setVisible(true); __resetConnectivityForTests();
    let sequence = 0; jest.mocked(newClientId).mockImplementation(() => `identity-${++sequence}`);
  });
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

  it('rereads accepted local data on focus and pageshow while already visible, and removes both listeners', async () => {
    setOnline(false);
    const s = setup(), browser = createBrowserDataEngine();
    s.authCallbacks[0].next(user('owner'));
    const editor = await browser.engine.openEditor(resource, browser.editorId(resource));
    const key = JSON.stringify(['owner', resource.collection, resource.id]);
    s.snapshotRows.set(key, { ...snapshot, value: { ...snapshot.value, content: 'Accepted elsewhere' }, metadata: { ...snapshot.metadata!, revision: 2 } });
    const visible = jest.spyOn(browser.engine, 'setVisible');
    try {
      window.dispatchEvent(new Event('focus')); await settle(); await settle();
      expect(editor.getState().checkpoint.draft?.content).toBe('Accepted elsewhere');
      s.snapshotRows.set(key, { ...snapshot, value: { ...snapshot.value, content: 'After page return' }, metadata: { ...snapshot.metadata!, revision: 3 } });
      window.dispatchEvent(new Event('pageshow')); await settle(); await settle();
      expect(editor.getState().checkpoint.draft?.content).toBe('After page return');
      expect(s.transport.read).not.toHaveBeenCalled();
      browser.dispose(); visible.mockClear();
      window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('pageshow'));
      expect(visible).not.toHaveBeenCalled();
    } finally { visible.mockRestore(); browser.dispose(); }
  });


  it('allocates a fresh editor lifetime even when revisiting the same resource and slot', () => {
    const s = setup(); const first = createBrowserDataEngine(); const second = createBrowserDataEngine();
    expect(first.editorId(resource)).not.toBe(first.editorId({ ...resource }));
    expect(first.editorId(resource)).not.toBe(second.editorId(resource));
    expect(first.editorId(resource, 'other')).not.toBe(first.editorId(resource));
    expect(first.editorId({ ...resource, id: 'other' })).not.toBe(first.editorId(resource));
    expect(s.authCallbacks).toHaveLength(2);
    first.dispose(); second.dispose();
    expect(s.authCallbacks[0].stop).toHaveBeenCalledTimes(1);
  });

  it('can save again after navigating away from an acknowledged and compacted editor', async () => {
    const s = setup(); const storage = installStorageHarness();
    const previousLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
    Object.defineProperty(navigator, 'locks', { configurable: true, value: {
      request: (_name: string, callback: () => Promise<void>) => callback(),
      query: async () => ({ held: [] }),
    } });
    jest.mocked(createIndexedDbCommitStore).mockReturnValue(jest.requireActual('../commits.client').createIndexedDbCommitStore());
    jest.mocked(createIndexedDbCheckpoints).mockReturnValue(jest.requireActual('../checkpoint.client').createIndexedDbCheckpoints());
    let server = copy(snapshot);
    jest.mocked(s.transport.read).mockImplementation(async () => copy(server));
    jest.mocked(s.transport.send).mockImplementation(async command => {
      const result = applyCommand(command, server);
      if (result.kind === 'acknowledged') server = copy(result.snapshot);
      return result;
    });
    const browser = createBrowserDataEngine();
    try {
      s.authCallbacks[0].next(user('owner')); await settle();
      const editorId = browser.editorId(resource);
      const first = await browser.engine.openEditor(resource, editorId);
      const watermark = JSON.stringify(['generation', 'owner', editorId]);
      const activeOpening = JSON.stringify(['ordinary-editor', 'owner', editorId]);
      await first.commit(value => ({ ...value, content: 'first visit' }));
      await browser.engine.retry(); await settle();
      expect(first.getState().checkpoint.dirty).toBe(false);
      expect(await createIndexedDbCommitStore().list('owner')).toEqual([]);
      expect(storage.rows.has(watermark)).toBe(true);
      // The last draft of this opening is saved by close, even if its first disk attempt fails.
      await first.edit({ ...first.getState().checkpoint.draft!, content: 'Last words before leaving' });
      storage.writeFailureFor = key => Array.isArray(key) && key[0] === 'request' && key[2] === editorId;
      first.close({ flush: true });
      await settle();
      expect(storage.rows.has(activeOpening)).toBe(true);
      storage.writeFailureFor = undefined;
      await browser.engine.retry(); await settle();
      expect(server.value?.content).toBe('Last words before leaving');
      expect(storage.rows.has(activeOpening)).toBe(false);
      expect(storage.rows.has(watermark)).toBe(false);
      const second = await browser.engine.openEditor(resource, browser.editorId(resource));
      await second.commit(value => ({ ...value, content: 'second visit' }));
      await browser.engine.retry(); await settle();
      expect(server.value?.content).toBe('second visit');
      expect(second.getState()).toMatchObject({ durable: true, error: null, checkpoint: { dirty: false } });
    } finally {
      browser.dispose();
      if (previousLocks) Object.defineProperty(navigator, 'locks', previousLocks);
      else Reflect.deleteProperty(navigator, 'locks');
    }
  });

  it('persists offline edits and resumes their journal delivery once a request reaches the server', async () => {
    const s = setup(); setOnline(false);
    const persist = jest.fn(async () => true);
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { persisted: async () => false, persist } });
    const browser = createBrowserDataEngine(); s.authCallbacks[0].next(user('owner')); await settle();
    const editor = await browser.engine.openEditor(resource, browser.editorId(resource));
    await editor.edit({ userId: 'owner', content: 'mine' }); await editor.save(); await settle();
    expect(s.transport.send).not.toHaveBeenCalled();
    expect([...s.records.values()]).toEqual([expect.objectContaining({ state: 'queued' })]);
    // This device now holds the only copy, so the browser is asked to keep its storage.
    expect(persist).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(navigator, 'storage');
    // The phone announcing a network is not yet a connection (owner's rule 2): it makes the app knock.
    setOnline(true); window.dispatchEvent(new Event('online')); await settle();
    expect(s.transport.send).not.toHaveBeenCalled();
    reportServerReachable(); await settle();
    expect(s.transport.send).toHaveBeenCalledTimes(1);
    expect(editor.getState().checkpoint.draft?.content).toBe('mine');
    expect(editor.getState().checkpoint.dirty).toBe(false);
    expect(s.records.size).toBe(0);
    browser.dispose();
  });

  it('constructs collection reads with the shared cache and only one head interest per watched collection', async () => {
    const s = setup(); const browser = createBrowserDataEngine(); s.authCallbacks[0].next(user('owner')); await settle();
    const states: CollectionState[] = [];
    const first = browser.engine.watchCollection(resource.collection, state => states.push(state));
    const second = browser.engine.watchCollection(resource.collection, jest.fn());
    await settle();
    expect(s.transport.list).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toMatchObject({ complete: true, version: 0, freshness: 'server' });
    const source = jest.mocked(createFirestoreObservationSource).mock.results[0].value;
    expect(source.listen).toHaveBeenCalledTimes(1);
    expect(source.listen).toHaveBeenCalledWith('owner', collectionHeadRef('owner', resource.collection), expect.any(Function), expect.any(Function));
    expect(await browser.engine.refreshCollection(resource.collection)).toMatchObject({ complete: true, version: 0 });
    expect(s.transport.list).toHaveBeenCalledTimes(1);
    first(); second(); browser.dispose();
  });

  it('refreshes an active collection head after its own ACK without scanning the whole collection again', async () => {
    const s = setup(); const browser = createBrowserDataEngine(); s.authCallbacks[0].next(user('owner')); await settle();
    const states: CollectionState[] = [];
    const stop = browser.engine.watchCollection(resource.collection, state => states.push(state)); await settle();
    const editor = await browser.engine.openEditor(resource, browser.editorId(resource));
    await editor.edit({ userId: 'owner', content: 'mine' }); await editor.save(); await settle();
    expect(s.transport.read).toHaveBeenCalledWith('owner', collectionHeadRef('owner', resource.collection));
    expect(s.transport.list).toHaveBeenCalledTimes(1);
    expect(s.transport.changes).toHaveBeenCalledWith('owner', resource.collection, 0, { limit: 100 });
    expect(states.at(-1)).toMatchObject({ version: 1, complete: true, snapshots: [{ value: { content: 'mine' } }] });
    setOnline(false); window.dispatchEvent(new Event('offline'));
    const offline = await browser.engine.readCollection(resource.collection);
    expect(offline).toMatchObject({ complete: true, freshness: 'cache' });
    s.authCallbacks[0].next(null);
    expect(states.at(-1)).toMatchObject({ snapshots: [], complete: false });
    expect(() => browser.engine.readCollection(resource.collection)).toThrow('Authentication');
    stop(); browser.dispose();
  });

  // A hidden tab still sends its own edits (BUG-20261006-hidden-tab-holds-last-edit); only the network gates the retry.
  it('sends the edits made offline after a return to the app that slept through the `online` event', async () => {
    // BUG-20261010-engine-online-flag-not-reread-on-return: the engine followed only the phone's events,
    // so an installed app woken on a working network kept every edit on the device.
    const s = setup(); const browser = createBrowserDataEngine(); s.authCallbacks[0].next(user('owner')); await settle();
    const editor = await browser.engine.openEditor(resource, browser.editorId(resource));
    setOnline(false); window.dispatchEvent(new Event('offline')); await settle();
    await editor.edit({ userId: 'owner', content: 'typed offline' }); await editor.save(); await settle();
    expect(s.transport.send).not.toHaveBeenCalled();
    // The network came back while the app was frozen: no `online` event arrives.
    setOnline(true); setVisible(false); document.dispatchEvent(new Event('visibilitychange'));
    setVisible(true); document.dispatchEvent(new Event('visibilitychange')); await settle();
    // The return to the page makes the app knock; the answer is a request that reached our server.
    reportServerReachable(); await settle();
    expect(s.transport.send).toHaveBeenCalledTimes(1);
    expect(editor.getState().checkpoint.dirty).toBe(false);
    browser.dispose();
  });

  it('lets a hidden page with unsent edits ask the server once a minute, and only then', async () => {
    // A hidden page does not knock on schedule; without this, edits typed before the screen went dark
    // would wait for the next look at the page even after the network came back.
    const fetchMock = jest.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    const realFetch = global.fetch; global.fetch = fetchMock as unknown as typeof fetch;
    const health = () => (fetchMock.mock.calls as unknown as [string][]).filter(([url]) => String(url).endsWith('/api/health')).length;
    const s = setup(); const browser = createBrowserDataEngine(); s.authCallbacks[0].next(user('owner')); await settle();
    const editor = await browser.engine.openEditor(resource, browser.editorId(resource));
    setOnline(false); window.dispatchEvent(new Event('offline')); await settle();
    setVisible(false); document.dispatchEvent(new Event('visibilitychange'));
    jest.advanceTimersByTime(60_000); await settle();
    expect(health()).toBe(0);
    await editor.edit({ userId: 'owner', content: 'typed before the screen went dark' }); await editor.save(); await settle();
    jest.advanceTimersByTime(60_000); await settle();
    expect(health()).toBe(1);
    browser.dispose(); global.fetch = realFetch;
  });

  it('retries unknown commands on the minute timer while online, hidden or not', async () => {
    const s = setup(); const browser = createBrowserDataEngine(); s.authCallbacks[0].next(user('owner')); await settle();
    const editor = await browser.engine.openEditor(resource, browser.editorId(resource));
    jest.mocked(s.transport.send).mockRejectedValue(new Error('ACK lost'));
    await editor.edit({ userId: 'owner', content: 'mine' }); await editor.save(); await settle();
    expect(s.transport.send).toHaveBeenCalledTimes(1);
    setVisible(false); document.dispatchEvent(new Event('visibilitychange'));
    jest.advanceTimersByTime(60_000); await settle(); expect(s.transport.send).toHaveBeenCalledTimes(2);
    setVisible(true); document.dispatchEvent(new Event('visibilitychange')); await settle();
    expect(s.transport.send).toHaveBeenCalledTimes(3);
    setOnline(false); window.dispatchEvent(new Event('offline'));
    jest.advanceTimersByTime(60_000); await settle(); expect(s.transport.send).toHaveBeenCalledTimes(3);
    setOnline(true); window.dispatchEvent(new Event('online')); reportServerReachable(); await settle();
    expect(s.transport.send).toHaveBeenCalledTimes(4);
    jest.advanceTimersByTime(60_000); await settle(); expect(s.transport.send).toHaveBeenCalledTimes(5);
    expect([...s.records.values()][0].state).toBe('unknown');
    browser.dispose();
  });

  it('tells the observer nobody is at the screen after ten untouched minutes, and the first touch brings it back', async () => {
    const attended = jest.spyOn(ResourceObserver.prototype, 'setAttended');
    const s = setup(); const browser = createBrowserDataEngine(); s.authCallbacks[0].next(user('owner')); await settle();
    jest.advanceTimersByTime(9 * 60_000); await settle();
    window.dispatchEvent(new Event('keydown'));
    jest.advanceTimersByTime(9 * 60_000); await settle();
    expect(attended).not.toHaveBeenCalled();
    jest.advanceTimersByTime(2 * 60_000); await settle();
    expect(attended.mock.calls).toEqual([[false]]);
    window.dispatchEvent(new Event('pointermove')); window.dispatchEvent(new Event('pointerdown'));
    expect(attended.mock.calls).toEqual([[false], [true]]);
    // Returning to the tab is attention as well.
    jest.advanceTimersByTime(11 * 60_000); await settle();
    setVisible(false); document.dispatchEvent(new Event('visibilitychange'));
    setVisible(true); document.dispatchEvent(new Event('visibilitychange'));
    expect(attended.mock.calls).toEqual([[false], [true], [false], [true]]);
    browser.dispose();
    window.dispatchEvent(new Event('keydown'));
    jest.advanceTimersByTime(11 * 60_000);
    expect(attended).toHaveBeenCalledTimes(4);
    attended.mockRestore();
  });

  it('never pauses on a touch device: its screen goes dark by itself and it is where the preacher reads', async () => {
    const attended = jest.spyOn(ResourceObserver.prototype, 'setAttended');
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 });
    try {
      const s = setup(); const browser = createBrowserDataEngine(); s.authCallbacks[0].next(user('owner')); await settle();
      jest.advanceTimersByTime(60 * 60_000); await settle();
      expect(attended).not.toHaveBeenCalled();
      browser.dispose();
    } finally {
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 0 });
      attended.mockRestore();
    }
  });

  it('fences logout and late auth callbacks and disposes all lifecycle listeners once', async () => {
    const s = setup(); const browser = createBrowserDataEngine(); const retry = jest.spyOn(browser.engine, 'retry');
    s.authCallbacks[0].next(user('owner')); await settle(); s.authCallbacks[0].next(null); await settle();
    expect(() => browser.engine.read(resource)).toThrow('Authentication');
    const beforeDispose = retry.mock.calls.length;
    browser.dispose(); browser.dispose();
    s.authCallbacks[0].next(user('owner')); s.authCallbacks[0].error(new Error('late'));
    window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('offline')); document.dispatchEvent(new Event('visibilitychange'));
    jest.advanceTimersByTime(120_000); await settle();
    expect(retry).toHaveBeenCalledTimes(beforeDispose); expect(s.authCallbacks[0].stop).toHaveBeenCalledTimes(1);
  });

  it('deduplicates periodic retries and suppresses stale-owner errors', async () => {
    const s = setup(); const onError = jest.fn(); const browser = createBrowserDataEngine({ onError });
    s.authCallbacks[0].next(user('owner')); await settle();
    let reject!: (error: Error) => void;
    const retry = jest.spyOn(browser.engine, 'retry').mockImplementationOnce(() => new Promise((_resolve, decline) => { reject = decline; }));
    jest.advanceTimersByTime(120_000); await settle();
    expect(retry).toHaveBeenCalledTimes(1);
    s.authCallbacks[0].next(user('other')); await settle();
    reject(new Error('old owner storage error')); await settle();
    expect(onError).not.toHaveBeenCalled();
    browser.dispose();
  });

  it('reports failures without a supplied callback instead of silently swallowing them', () => {
    const s = setup(); const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const browser = createBrowserDataEngine(); s.authCallbacks[0].error(new Error('auth failed'));
    expect(report).toHaveBeenCalledWith('DataEngine background operation failed', expect.objectContaining({ message: 'auth failed' }));
    browser.dispose(); report.mockRestore();
  });

  it('reports auth and storage errors and cleans up a failed auth registration', async () => {
    const s = setup(); const onError = jest.fn(); const browser = createBrowserDataEngine({ onError });
    s.authCallbacks[0].error(new Error('auth failed')); expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'auth failed' }));
    s.authCallbacks[0].next(user('owner')); await settle();
    jest.mocked(s.journal.list).mockRejectedValue(new Error('disk unavailable'));
    jest.advanceTimersByTime(60_000); await settle();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'disk unavailable' }));
    browser.dispose();
    jest.mocked(onAuthStateChanged).mockImplementationOnce(() => { throw new Error('cannot subscribe'); });
    expect(() => createBrowserDataEngine()).toThrow('cannot subscribe');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('repairs a refused manual stage through provider replacement only for its original owner', async () => {
    const s = setup(); setOnline(false); installStorageHarness();
    const store = jest.requireActual<typeof import('../manualScopes.client')>('../manualScopes.client').createIndexedDbManualScopes();
    jest.mocked(createIndexedDbManualScopes).mockReturnValue(store);
    let available = true;
    const put = store.put.bind(store);
    jest.spyOn(store, 'put').mockImplementation(async record => {
      if (!available) throw new Error('Device storage unavailable');
      await put(record);
    });
    const first = createBrowserDataEngine({ onError: jest.fn() });
    s.authCallbacks[0].next(user('owner')); await settle();
    const editor = await first.engine.openEditor(resource, first.editorId(resource));
    const form = editor.form('content', [['content']]); await form.begin();
    available = false;
    await expect(form.update(current => ({ ...current, content: 'Words across provider replacement' }))).rejects.toThrow();
    first.dispose(); await settle();
    const second = createBrowserDataEngine({ onError: jest.fn() });
    try {
      s.authCallbacks[1].next(user('another-owner')); await settle();
      available = true;
      await second.engine.retry();
      expect(await store.list('another-owner')).toEqual([]);
      expect((await store.list('owner'))[0].record.stage[0]).toEqual({ exists: true, value: 'base' });
      s.authCallbacks[1].next(user('owner')); await second.engine.retry(); await settle();
      expect((await store.list('owner'))[0].record.stage[0]).toEqual({ exists: true, value: 'Words across provider replacement' });
      expect(s.transport.send).not.toHaveBeenCalled();
    } finally { available = true; second.dispose(); await settle(); }
  });

  it('repairs a refused closed checkpoint after its browser provider has been replaced', async () => {
    const s = setup(); setOnline(false);
    const store = createIndexedDbCheckpoints();
    const put = store.put;
    let available = true;
    store.put = jest.fn(async (record: EditorRecord) => {
      if (!available) throw new Error('Device storage unavailable');
      await put(record);
    });
    const first = createBrowserDataEngine({ onError: jest.fn() });
    s.authCallbacks[0].next(user('owner')); await settle();
    const id = first.editorId(resource), editor = await first.engine.openEditor(resource, id);
    available = false;
    void editor.edit({ userId: 'owner', content: 'Checkpoint across provider replacement' }).catch(() => undefined);
    first.dispose(); await settle();
    const second = createBrowserDataEngine({ onError: jest.fn() });
    try {
      available = true;
      s.authCallbacks[1].next(user('owner')); await second.engine.retry(); await settle();
      expect(s.checkpoints.get(id)?.checkpoint.draft?.content).toBe('Checkpoint across provider replacement');
      expect(s.transport.send).not.toHaveBeenCalled();
    } finally { available = true; second.dispose(); await settle(); }
  });
});
