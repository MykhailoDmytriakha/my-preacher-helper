import { __resetConnectivityForTests, reportServerReachable, reportServerUnreachable } from '@/utils/connectivity';

import { keepUndeliveredWork } from '../undeliveredStorage.client';

import type { JournalEntry } from '../types';

/**
 * WORK THAT WAITS FOR A CONNECTION IS WORTH KEEPING (BUG-20261203-undelivered-work-waits-for-the-app-to-be-opened).
 * It leaves this device only from the open app, so until then the browser's storage holds its only copy. A browser may clear
 * that storage when the disk is short or the site has not been visited; a promise to keep it is asked for once, at the first
 * edit that cannot leave.
 */
function fakeEngine(initial: JournalEntry[] = []) {
  let pending = initial;
  const listeners = new Set<() => void>();
  return {
    getPending: jest.fn(() => pending),
    subscribePending: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    set(next: JournalEntry[]) { pending = next; listeners.forEach(listener => listener()); },
    listeners,
  };
}
const entry = (state: JournalEntry['state']) => ({ command: { operationId: state, resource: { collection: 'sermons', id: 's' } }, state, createdAt: 1, attempts: 0 }) as unknown as JournalEntry;
const setStorage = (value: unknown) => Object.defineProperty(navigator, 'storage', { configurable: true, value });
const browser = (agent: string) => Object.defineProperty(navigator, 'userAgent', { configurable: true, value: agent });
const settle = async () => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); };
const offline = () => reportServerUnreachable();
let persist: jest.Mock, stop: (() => void) | undefined;

beforeEach(() => {
  __resetConnectivityForTests();
  persist = jest.fn(async () => true);
  setStorage({ persisted: jest.fn(async () => false), persist });
});
afterEach(() => {
  stop?.();
  stop = undefined;
  Reflect.deleteProperty(navigator, 'storage');
  Reflect.deleteProperty(navigator, 'userAgent');
  __resetConnectivityForTests();
});

it('asks once for the storage to be kept when an edit cannot leave the device', async () => {
  const engine = fakeEngine();
  stop = keepUndeliveredWork(engine);
  offline();
  await settle();
  expect(persist).not.toHaveBeenCalled();
  engine.set([entry('queued')]);
  engine.set([entry('queued'), entry('blocked')]);
  await settle();
  expect(persist).toHaveBeenCalledTimes(1);
  expect(engine.listeners.size).toBe(0);
});

it('asks for work left by an earlier visit, and for an edit whose connection broke on the way', async () => {
  stop = keepUndeliveredWork(fakeEngine([entry('queued')]));
  await settle();
  expect(persist).not.toHaveBeenCalled();
  offline();
  await settle();
  expect(persist).toHaveBeenCalledTimes(1);
});

it('asks nothing while edits reach the server, nor for an edit the server has already answered', async () => {
  const engine = fakeEngine();
  stop = keepUndeliveredWork(engine);
  engine.set([entry('sending')]);
  await settle();
  engine.set([entry('acknowledged')]);
  offline();
  await settle();
  expect(persist).not.toHaveBeenCalled();
  reportServerReachable();
});

it('leaves a storage that is already kept alone', async () => {
  setStorage({ persisted: async () => true, persist });
  stop = keepUndeliveredWork(fakeEngine([entry('queued')]));
  offline();
  await settle();
  expect(persist).not.toHaveBeenCalled();
});

it('does not let Firefox put a question about storage in front of the person', async () => {
  browser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0');
  stop = keepUndeliveredWork(fakeEngine([entry('queued')]));
  offline();
  await settle();
  expect(persist).not.toHaveBeenCalled();
});

it.each([
  ['has no storage manager', undefined],
  ['has no such request', {}],
  ['refuses', { persisted: async () => false, persist: async () => false }],
  ['throws', { persisted: () => { throw new Error('private mode'); }, persist: () => { throw new Error('private mode'); } }],
  ['fails', { persisted: async () => { throw new TypeError('no shelf'); }, persist: async () => { throw new TypeError('no shelf'); } }],
])('changes nothing for the person when the browser %s', async (_, storage) => {
  setStorage(storage);
  const engine = fakeEngine();
  stop = keepUndeliveredWork(engine);
  offline();
  expect(() => engine.set([entry('queued')])).not.toThrow();
  await settle();
});

it('listens to nothing after the engine is gone', async () => {
  const engine = fakeEngine([entry('queued')]);
  keepUndeliveredWork(engine)();
  offline();
  await settle();
  expect(engine.listeners.size).toBe(0);
  expect(persist).not.toHaveBeenCalled();
});
