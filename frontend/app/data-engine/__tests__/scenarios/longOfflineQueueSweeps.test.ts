/** @jest-environment node */
/**
 * BUG-20261213-long-offline-queue-reread-on-every-write. One sermon, a chain of queued Saves made without a connection,
 * the page restarted, the connection back. Count full queue reads during capture and after reconnect.
 */
import { DeviceWorld } from '@test-utils/deviceWorld';

import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { readManualScopeIdentity } from '@/data-engine/editorIdentity';
import { patchSermonThought } from '@/utils/sermonThoughtEdits';

import type { DocumentData, ResourceRef } from '@/data-engine/types';
import type { Sermon } from '@/models/models';
import type { DeviceStorage } from '@test-utils/deviceWorld/storage';

const day = '2026-11-12T12:00:00.000Z';
const ref: ResourceRef = { collection: 'sermons', id: 'long' };
const thoughts = Array.from({ length: 40 }, (_, index) => ({ id: 't' + index, text: 'w'.repeat(1024), tags: [], date: day }));
const opening: DocumentData = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts };
const n = 12;

function countQueueReads(storage: DeviceStorage) {
  const reads = { total: 0, sweeps: 0 };
  storage.onFullRead = (kind, mode) => {
    if (kind !== 'request') return;
    reads.total++;
    if (mode === 'readwrite') reads.sweeps++;
  };
  return reads;
}

// On this storage without indexes each capture reads the queue, prepares it, then checks for
// accepted answers. Only the root changes state during preparation and needs another pass.
const chainReadLimit = (count: number) => count * 3 + 1;

it('sweeps at most once during twelve offline Saves, then delivers all the edits after a restart', async () => {
  const world = new DeviceWorld();
  try {
    await world.seed(ref, opening);
    let presence: boolean | null = null;
    const mac = await world.device('mac', 0, { recoveryPresence: {
      hold: () => () => undefined, held: async () => presence,
    } });
    const editor = await mac.open(ref);
    mac.goOffline();
    const reads = countQueueReads(mac.storage);
    const save = (i: number) => mac.run(async () => {
      const shown = editor.getState().checkpoint;
      const id = thoughts[i].id;
      const rows = (shown.draft!.thoughts as DocumentData[]).map(row =>
        row.id === id ? { ...row, text: 'edit ' + i + ' ' + row.text } : row);
      await editor.edit({ ...shown.draft!, thoughts: rows }, shown, { field: 'thought-text', rowId: id, time: mac.clock.capture('owner') ?? null });
      await editor.save();
    });
    for (let i = 0; i < n; i++) { await save(i); await world.settle(); }
    const { sweeps: duringTyping, total: fullReads } = reads;
    await mac.leave(ref);
    await mac.reload();
    await world.advance(1000);
    const sent = jest.spyOn(mac.transport, 'send');
    await mac.goOnline();
    // An unknown tab can still hold these answers. No request should need delivery again.
    const requests = () => mac.run(() => createIndexedDbCommitStore().list('owner'));
    const retained = await requests();
    expect(retained).toHaveLength(n);
    expect(retained.filter(request => request.state !== 'acknowledged' || request.unfinalized.length)).toEqual([]);
    expect(mac.engine.getPending()).toEqual([]);
    // Once the old editor is known to be closed, release its answered payloads on the next pass.
    presence = false;
    await mac.run(() => mac.engine.retry());
    await world.settle();
    expect((await requests()).map(request => request.id)).toEqual([]);
    const sentEdits = sent.mock.calls.map(([command]) => {
      if (command.kind !== 'update') return null;
      const edit = command.changes.find(field => field.path[0] === 'thoughts');
      const before = edit?.before.value as DocumentData[] | undefined;
      const after = edit?.after.value as DocumentData[] | undefined;
      return after?.filter((row, index) => row.text !== before?.[index]?.text).map(row => row.id);
    });
    expect(sentEdits).toEqual(thoughts.slice(0, n).map(row => [row.id]));
    const server = (await world.snapshot(ref)).value!;
    expect((server.thoughts as DocumentData[]).map(row => row.text)).toEqual(thoughts.map((row, index) =>
      index < n ? 'edit ' + index + ' ' + row.text : row.text));
    expect(await world.questions()).toEqual([]);
    expect(mac.errors).toEqual([]);
    expect(duringTyping).toBeLessThanOrEqual(1);
    expect(fullReads).toBeLessThanOrEqual(chainReadLimit(n));
  } finally { world.dispose(); }
});

it.each([false, true])('sweeps at most once for offline thought dialogs and delivers each edit after a restart (place the cards too: %s)', async place => {
  const world = new DeviceWorld();
  // Separate dialogs all start at generation one. IndexedDB returns their keys in
  // lexical order, so deliberately make that different from the order of the edits.
  const count = place ? n : 5;
  const rows = thoughts.slice(0, count + 2).reverse().map(row => ({ ...row, text: 'words' }));
  try {
    const structure = { introduction: [], main: [], conclusion: [], ambiguous: rows.map(row => row.id) };
    const outline = { introduction: [], main: [{ id: 'point', text: 'A new day' }], conclusion: [] };
    await world.seed(ref, { ...opening, outline, thoughts: rows, structure, thoughtsBySection: structure });
    const mac = await world.device('mac', 0, { recoveryPresence: { hold: () => () => undefined, held: async () => false } });
    const editor = await mac.open(ref);
    mac.goOffline();
    const reads = countQueueReads(mac.storage);
    const save = (i: number) => mac.run(async () => {
      const id = rows[i].id;
      const form = editor.form('thought:' + id, [['thoughts', { id }], ['structure'], ['thoughtsBySection']]);
      await form.begin();
      // Choosing a point in the dialog also places this card. Those edits share the board.
      await form.update(value => patchSermonThought(value as unknown as Sermon, id, {
        text: 'edit ' + i + ' ' + rows[i].text, ...(place && { outlinePointId: 'point', subPointId: null }),
      }) as unknown as DocumentData);
      await form.save(undefined, { documentMetadata: { thoughtTextId: id, thoughtTagId: id,
        ...(place && { thoughtPlacementIds: [id] }), time: mac.clock.capture('owner') ?? null } });
    });
    for (let i = 0; i < count; i++) { await save(i); await world.settle(); }
    const { sweeps: duringTyping, total: fullReads } = reads;
    const requests = () => mac.run(() => createIndexedDbCommitStore().list('owner'));
    const queued = await requests();
    expect(queued).toHaveLength(count);
    expect(queued.filter(request => request.predecessor)).toHaveLength(place ? count - 1 : 0);
    await mac.leave(ref);
    await mac.reload();
    await world.advance(1000);
    await mac.open(ref);
    const sent = jest.spyOn(mac.transport, 'send');
    // The workspace notice listens to both journal delivery and the eventual durable answer.
    const notices: Promise<unknown>[] = [];
    const stop = mac.engine.subscribeSavedWork(() => {
      notices.push(mac.run(() => mac.engine.readWorkspaceRecovery()));
    }, { workspaceNotice: true });
    let betweenSends = 0;
    mac.storage.onFullRead = (kind, _mode, size) => {
      // Measure the inner loop only. Opening the queue and retiring the last answers need full reads.
      if (kind === 'request' && size && sent.mock.calls.length > 0 && sent.mock.calls.length < count) betweenSends++;
    };
    try { await mac.goOnline(); } finally { stop(); }
    await Promise.all(notices);
    expect(notices.length).toBeGreaterThan(0);
    expect(sent).toHaveBeenCalledTimes(count);
    if (place) {
      expect(sent.mock.calls.map(([command]) => command.operationId)).toEqual(rows.slice(0, count).map(row =>
        queued.find(request => readManualScopeIdentity(request.editorId)?.slot === 'thought:' + row.id)?.id));
      expect(betweenSends).toBeLessThanOrEqual(1);
    }
    const server = (await world.snapshot(ref)).value!;
    const placed = place ? count : 0;
    expect(server.structure).toEqual({ ...structure, main: rows.slice(0, placed).map(row => row.id),
      ambiguous: rows.slice(placed).map(row => row.id) });
    expect(server.thoughtsBySection).toEqual(server.structure);
    expect((server.thoughts as DocumentData[]).map(row => row.text)).toEqual(rows.map((row, index) =>
      index < count ? 'edit ' + index + ' ' + row.text : row.text));
    expect(await world.questions()).toEqual([]);
    expect(mac.errors).toEqual([]);
    await mac.run(() => mac.engine.retry());
    await world.settle();
    expect(await requests()).toHaveLength(0);
    expect(sent).toHaveBeenCalledTimes(count);
    expect(duringTyping).toBeLessThanOrEqual(1);
    // Every later dialog also looks up earlier requests on storage without indexes.
    // Independent edits each have their own root and cannot share that root's follow-up.
    if (place) expect(fullReads).toBeLessThanOrEqual(chainReadLimit(count) + count - 1);
  } finally { world.dispose(); }
});
