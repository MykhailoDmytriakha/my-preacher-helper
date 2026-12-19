import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { waitingNoteQueue } from '../blockedNoteQueue';
import { commitDependencyKey, commitRowKey } from '../retention.client';

import type { CommitRequest } from '../commits';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'long-note' };
const date = '2026-12-19T12:00:00.000Z';
const opening = { resource, value: { userId: 'owner', content: 'First words', title: 'Opening', tags: [], scriptureRefs: [],
  isDraft: false, createdAt: date, updatedAt: date }, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };

const indexes = {
  'request-owner-state': (value: unknown) => {
    const row = value as Partial<CommitRequest>;
    return row.owner && row.state ? [row.owner, row.state] : undefined;
  },
  'request-owner-atomic-kind': (value: unknown) => {
    const row = value as Partial<CommitRequest>;
    return row.owner && row.atomic?.kind ? [row.owner, row.atomic.kind] : undefined;
  },
};

async function fixture(indexed = true) {
  const h = documentEngineHarness(opening, { storageIndexes: indexed ? indexes : undefined });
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
    else expect(scans).toContain(32);
  } finally { if (reopened) reopened.dispose(); else tab.dispose(); }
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
