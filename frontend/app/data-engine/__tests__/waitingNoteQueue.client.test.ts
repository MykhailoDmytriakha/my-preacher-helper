import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { waitingNoteQueue } from '../blockedNoteQueue';
import { createIndexedDbCommitStore } from '../commits.client';
import { commitDependencyKey, commitRowKey } from '../retention.client';

import type { CommitRequest } from '../commits';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'long-note' };
const date = '2026-12-19T12:00:00.000Z';
const opening = { resource, value: { userId: 'owner', content: 'First words', title: 'Opening', tags: [], scriptureRefs: [],
  isDraft: false, createdAt: date, updatedAt: date }, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };

const previousIndexes = {
  'request-owner-state': (value: unknown) => {
    const row = value as Partial<CommitRequest>;
    return row.owner && row.state ? [row.owner, row.state] : undefined;
  },
  'request-owner-atomic-kind': (value: unknown) => {
    const row = value as Partial<CommitRequest>;
    return row.owner && row.atomic?.kind ? [row.owner, row.atomic.kind] : undefined;
  },
};

const indexes = {
  ...previousIndexes,
  'request-owner-state-revision': (value: unknown) => {
    const row = value as Partial<CommitRequest>;
    return row.owner && row.state && row.revision !== undefined ? [row.owner, row.state, row.revision] : undefined;
  },
};

async function fixture(indexed: boolean | 'previous' = true) {
  const h = documentEngineHarness(opening, { storageIndexes: indexed === 'previous' ? previousIndexes : indexed ? indexes : undefined });
  const errors: unknown[] = [];
  const tab = h.createBrowser({ onError: error => errors.push(error) });
  const { engine } = tab;
  engine.setOnline(false);
  engine.setOwner('owner');
  const editor = await engine.openEditor(resource, tab.editorId(resource));
  const type = async (patch: { title: string } | { content: string }) => {
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft!, ...patch }, shown);
    await editor.save();
    await settleEngine();
  };
  return { h, engine, errors, tab, type };
}

async function firstSaves(type: Awaited<ReturnType<typeof fixture>>['type']) {
  for (let i = 1; i <= 30; i++) await type({ content: 'Paragraph ' + i });
  await type({ title: 'Bread for the crowd' });
}

// BUG-20261213-long-offline-queue-reread-on-every-write. A title change must not break the link
// between two body edits. Capture still needs the history, but preparation can prove who is waiting.
it.each([true, false])('keeps the body history across a title edit and restart (indexes: %s)', async indexed => {
  const { h, tab, errors, type } = await fixture(indexed);
  let reopened: ReturnType<typeof h.createBrowser> | undefined;
  try {
    await firstSaves(type);
    const scans: number[] = [];
    h.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readonly') scans.push(count); };
    await type({ content: 'The last words' });
    h.storage.onFullRead = undefined;
    const queued = (await h.commits.list('owner')).sort((a, b) => a.editGeneration - b.editGeneration);
    expect(queued).toHaveLength(32);
    expect(queued[31].studyNoteContentAction?.predecessorOperationId).toBe(queued[29].id);
    expect(h.transport.send).not.toHaveBeenCalled();
    tab.dispose();
    reopened = h.createBrowser({ onError: error => errors.push(error) });
    reopened.engine.setOwner('owner');
    await reopened.engine.retry();
    await settleEngine();
    expect(h.server.value).toMatchObject({ title: 'Bread for the crowd', content: 'The last words' });
    expect(h.transport.send).toHaveBeenCalledTimes(32);
    expect(errors).toEqual([]);
    if (indexed) expect(scans).toEqual([31]);
    else expect(scans).toEqual([31]);
  } finally { if (reopened) reopened.dispose(); else tab.dispose(); }
});

it('uses verified waiting edits across a title change without reading the whole queue on every pause', async () => {
  const { h, tab, type, errors } = await fixture();
  let reopened: ReturnType<typeof h.createBrowser> | undefined;
  try {
    await firstSaves(type);
    await type({ content: 'Before the title' });
    const scans: number[] = [];
    h.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readonly') scans.push(count); };
    await type({ title: 'Enough for everyone' });
    await type({ content: 'After the title' });
    await type({ content: 'The last words' });
    h.storage.onFullRead = undefined;
    const queued = (await h.commits.list('owner')).sort((a, b) => a.editGeneration - b.editGeneration);
    expect(queued).toHaveLength(35);
    expect(queued[33].studyNoteContentAction?.predecessorOperationId).toBe(queued[31].id);
    expect(queued[34].studyNoteContentAction?.predecessorOperationId).toBe(queued[33].id);
    expect(h.transport.send).not.toHaveBeenCalled();
    expect(scans).toEqual([]);
    tab.dispose();
    reopened = h.createBrowser({ onError: error => errors.push(error) });
    reopened.engine.setOwner('owner');
    await reopened.engine.retry();
    await settleEngine();
    expect(h.transport.send).toHaveBeenCalledTimes(35);
    expect(h.server.value).toMatchObject({ content: 'The last words', title: 'Enough for everyone' });
    expect(errors).toEqual([]);
  } finally { if (reopened) reopened.dispose(); else tab.dispose(); }
});

it.each(['previous', 'revised'] as const)('loads the queue when waiting revisions cannot be proven (%s)', async reason => {
  const { h, tab, type, errors } = await fixture(reason === 'previous' ? 'previous' : true);
  try {
    await firstSaves(type);
    await type({ content: 'Penultimate words' });
    const rows = (await h.commits.list('owner')).sort((a, b) => a.editGeneration - b.editGeneration);
    if (reason === 'previous') {
      // A previous writer replaces the link without the fresh capture witness.
      h.storage.rows.set(JSON.stringify(commitDependencyKey('owner', rows[17].id)), { commitReferences: [rows[16].id] });
    }
    if (reason === 'revised') {
      // Another tab writes the same generation. Neither its state nor its dependency changes.
      const other = createIndexedDbCommitStore();
      const edited = await other.compareAndSet(rows[17], rows[17]);
      expect(edited).toMatchObject({ id: rows[17].id, state: 'queued', revision: 1 });
    }
    const scans: number[] = [];
    h.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readonly') scans.push(count); };
    await type({ content: 'Final words' });
    h.storage.onFullRead = undefined;
    // Both need a fresh capture. The revised row also invalidates the preparation hint.
    expect(scans).toEqual(reason === 'revised' ? [32, 33] : [32]);
    const next = (await h.commits.list('owner')).find(row => row.predecessor === rows[31].id);
    expect(next?.studyNoteContentAction?.predecessorOperationId).toBe(rows[31].id);
    expect(errors).toEqual([]);
  } finally { tab.dispose(); }
});

it.each([true, 'previous', false] as const)('reads other editors freshly without reloading the waiting note (indexes: %s)', async indexed => {
  const { h, tab, type, errors } = await fixture(indexed);
  try {
    await firstSaves(type);
    await type({ content: 'First long chain' });
    const [first] = await h.commits.list('owner');
    const other = { ...first, id: 'another-save', editorId: 'another-editor', state: 'refused' as const, command: null,
      result: { kind: 'refused' as const, operationId: 'another-save', code: 'not-allowed' } };
    const key = commitRowKey(other);
    h.storage.rows.set(JSON.stringify(key), other);
    h.storage.rows.set(JSON.stringify(['identity', 'owner', other.id]), key);
    const scans: number[] = [], bodies: unknown[] = [];
    h.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readonly') scans.push(count); };
    h.storage.onGet = (address, keyOnly) => {
      if (!keyOnly && Array.isArray(address) && address[0] === 'request') bodies.push(address);
    };
    await type({ content: 'Last words' });
    expect(errors).toEqual([]);
    expect(scans).toEqual([]);
    expect(bodies.filter(address => JSON.stringify(address) === JSON.stringify(key)).length).toBeGreaterThanOrEqual(2);
    expect(bodies.length).toBeLessThan(12);
    expect((await h.commits.list('owner')).find(row => row.id === other.id)?.state).toBe('refused');
  } finally { tab.dispose(); }
});

it('requires fresh evidence for every waiting Save even if the editor has already read the chain', async () => {
  const { h, tab, type } = await fixture();
  try {
    await firstSaves(type);
    await type({ content: 'The last words' });
    const rows = (await h.commits.list('owner')).sort((a, b) => a.editGeneration - b.editGeneration);
    const hint = waitingNoteQueue(rows.slice(0, -1), rows.at(-1)!)!;
    const probe = () => h.commits.readWaitingNoteRoot!('owner', hint);
    expect((await probe())?.id).toBe(rows[0].id);
    const check = async (key: IDBValidKey, value?: unknown) => {
      // Restore the complete map. The harness enumerates array keys in insertion order.
      const original = h.storage.rows;
      const disk = new Map(original);
      h.storage.rows = disk;
      const address = JSON.stringify(key);
      if (value === undefined) disk.delete(address); else disk.set(address, value);
      try { expect(await probe()).toBeNull(); }
      finally { h.storage.rows = original; }
      expect((await probe())?.id).toBe(rows[0].id);
    };
    const middle = rows[15];
    await check(['identity', 'owner', 'another-tab'], ['request', 'owner', 'other-editor', 1]);
    await check(['identity', 'owner', middle.id]);
    await check(commitRowKey(middle));
    await check(commitRowKey(middle), { ...middle, state: 'cancelled' });
    await check(commitRowKey(rows[0]), { ...rows[0], state: 'acknowledged' });
    // Initialization may leave a request queued. The dependency is already gone in that transaction.
    await check(commitDependencyKey('owner', middle.id));
    await check(commitDependencyKey('owner', middle.id), { commitReferences: [rows[0].id] });
  } finally { tab.dispose(); }
});

it('returns to the full queue if the connection comes back while the keys are being checked', async () => {
  const { h, tab, engine, errors, type } = await fixture();
  try {
    await firstSaves(type);
    const read = h.commits.readWaitingNoteRoot!.bind(h.commits);
    const checking = jest.spyOn(h.commits, 'readWaitingNoteRoot').mockImplementationOnce(async (owner, hint) => {
      const head = await read(owner, hint);
      engine.setOnline(true);
      return head;
    });
    await type({ content: 'Written before reconnect' });
    // Going online alone must be enough. An explicit Retry could hide a lost delivery request.
    for (let i = 0; i < 100 && h.server.value?.content !== 'Written before reconnect'; i++) await settleEngine();
    await settleEngine();
    expect(checking).toHaveBeenCalledTimes(1);
    expect(h.server.value).toMatchObject({ title: 'Bread for the crowd', content: 'Written before reconnect' });
    expect(h.transport.send).toHaveBeenCalledTimes(32);
    expect(errors).toEqual([]);
  } finally { tab.dispose(); }
});
