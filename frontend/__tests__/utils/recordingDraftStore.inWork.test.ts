import { claimRecordingDraftWork, isRecordingDraftInWork, listUnfinishedRecordingDrafts, saveRecordingDraft, subscribeRecordingDrafts } from '@/utils/recordingDraftStore';

/*
 * BUG-20261117-recording-card-during-transcription: every microphone parks its take before the
 * provider works on it, and the «unfinished recording» card listed that take from the first second of
 * «Processing…» — as if the transcription had already failed. A take some tab is working on is not
 * unfinished; it becomes unfinished when the work ends without making it text.
 */

const mockRows = new Map<string, Record<string, unknown>>();
jest.mock('idb-keyval', () => ({
  createStore: jest.fn(() => ({})),
  get: jest.fn(async (key: string) => mockRows.get(key)),
  entries: jest.fn(async () => Array.from(mockRows.entries())),
  update: jest.fn(async (key: string, change: (old: unknown) => unknown) => {
    const next = change(mockRows.get(key));
    if (next === undefined) mockRows.delete(key); else mockRows.set(key, next as Record<string, unknown>);
  }),
}));

const blob = new Blob(['a thought'], { type: 'audio/webm' });
const park = (id: string) => saveRecordingDraft({ id, ownerId: 'alice', blob, mimeType: 'audio/webm', context: 'sermon', contextId: 'sermon-a' });
const unfinished = async () => (await listUnfinishedRecordingDrafts({ ownerId: 'alice', context: 'sermon', contextId: 'sermon-a' })).map(draft => draft.id);

/** Web Locks shared by every tab of the browser: `held` is what all tabs hold together. */
function installLocks(heldElsewhere: string[] = []) {
  const held = new Map<string, number>();
  const locks = {
    request: jest.fn(async (name: string, options: LockOptions, callback: (lock: { name: string } | null) => Promise<void> | undefined) => {
      if (options.ifAvailable && (held.has(name) || heldElsewhere.includes(name))) return callback(null);
      held.set(name, (held.get(name) ?? 0) + 1);
      return Promise.resolve(callback({ name })).finally(() => {
        const count = (held.get(name) ?? 1) - 1;
        if (count) held.set(name, count); else held.delete(name);
      });
    }),
    query: jest.fn(async () => ({ held: [...heldElsewhere, ...held.keys()].map(name => ({ name })) })),
  };
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
  return locks;
}

beforeEach(() => {
  mockRows.clear();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
});
afterEach(() => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
});

it('does not offer a take as unfinished while this tab works on it, and offers it once the work ends without text', async () => {
  installLocks();
  const release = await claimRecordingDraftWork('take-1');
  expect(release).not.toBeNull();
  await park('take-1');
  expect(isRecordingDraftInWork('take-1')).toBe(true);
  expect(await unfinished()).toEqual([]);
  await release!();
  expect(isRecordingDraftInWork('take-1')).toBe(false);
  expect(await unfinished()).toEqual(['take-1']);
});

it('refuses a second claim on the same take in this tab until the first work ends', async () => {
  installLocks();
  const first = claimRecordingDraftWork('take-1');
  expect(await claimRecordingDraftWork('take-1')).toBeNull();
  const release = (await first)!;
  await release();
  await release();
  const again = await claimRecordingDraftWork('take-1');
  expect(again).not.toBeNull();
  await again!();
});

it('does not offer a take another tab of this browser is working on, so it is not sent twice', async () => {
  installLocks(['recording-draft-in-work:take-2']);
  await park('take-2');
  await park('take-3');
  expect(await unfinished()).toEqual(['take-3']);
});

it('refuses work from a stale recovery card while another tab owns the same take', async () => {
  const id = 'take-stale-card';
  const name = 'recording-draft-in-work:' + id;
  const request = jest.fn(async (_name: string, optionsOrWork: LockOptions | (() => Promise<void>),
    callback?: (lock: { name: string } | null) => Promise<void> | undefined) => {
    if (typeof optionsOrWork === 'function') return optionsOrWork();
    return callback?.(optionsOrWork.ifAvailable ? null : { name });
  });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
  const release = await claimRecordingDraftWork(id);
  try {
    expect(request).toHaveBeenCalledWith(name, { ifAvailable: true }, expect.any(Function));
    expect(release).toBeNull();
    expect(isRecordingDraftInWork(id)).toBe(false);
  } finally { await release?.(); }
});

function waitOnForeignTake(id: string) {
  const name = 'recording-draft-in-work:' + id;
  let free!: () => void;
  const available = new Promise<void>(resolve => { free = resolve; });
  const query = jest.fn(async () => ({ held: [{ name }] }));
  const request = jest.fn(async (_name: string, _options: LockOptions, onAvailable: () => boolean) => {
    await available;
    return onAvailable();
  });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { query, request } });
  return { query, request, free, name };
}

it('asks an already-open reader to refresh when another tab closes with a parked take', async () => {
  const lock = waitOnForeignTake('take-closed');
  await park('take-closed');
  let refresh!: () => void;
  const notified = new Promise<void>(resolve => { refresh = resolve; });
  const listener = jest.fn(refresh);
  const unsubscribe = subscribeRecordingDrafts(listener);
  try {
    expect(await unfinished()).toEqual([]);
    expect(await unfinished()).toEqual([]);
    expect(lock.request).toHaveBeenCalledTimes(1);
    expect(lock.request).toHaveBeenCalledWith(lock.name, expect.objectContaining({ mode: 'shared' }), expect.any(Function));
    lock.query.mockResolvedValue({ held: [] });
    lock.free();
    await notified;
    expect(await unfinished()).toEqual(['take-closed']);
    expect(listener).toHaveBeenCalledTimes(1);
  } finally { unsubscribe(); }
});

it('cancels its lock observation when the last recording reader leaves', async () => {
  const lock = waitOnForeignTake('take-left');
  await park('take-left');
  const listener = jest.fn();
  const unsubscribe = subscribeRecordingDrafts(listener);
  try { expect(await unfinished()).toEqual([]); } finally { unsubscribe(); }
  expect(lock.request).toHaveBeenCalledTimes(1);
  expect(lock.request.mock.calls[0][1].signal?.aborted).toBe(true);
  lock.free();
  await lock.request.mock.results[0].value;
  expect(listener).not.toHaveBeenCalled();
});

it('still tells this tab its own work without the Web Locks API', async () => {
  const release = await claimRecordingDraftWork('take-4');
  await park('take-4');
  expect(await unfinished()).toEqual([]);
  await release!();
  expect(await unfinished()).toEqual(['take-4']);
});
