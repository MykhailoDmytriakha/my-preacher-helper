/** @jest-environment node */
/**
 * BUG-20261213-long-offline-queue-reread-on-every-write. One sermon, a chain of queued Saves made without a connection,
 * the page restarted, the connection back. Count the range reads performed by write transactions.
 */
import { DeviceWorld } from '@test-utils/deviceWorld';

import { createIndexedDbCommitStore } from '@/data-engine/commits.client';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

const day = '2026-11-12T12:00:00.000Z';
const ref: ResourceRef = { collection: 'sermons', id: 'long' };
const thoughts = Array.from({ length: 40 }, (_, index) => ({ id: 't' + index, text: 'w'.repeat(1024), tags: [], date: day }));
const opening: DocumentData = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts };
const n = 12;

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
    let sweeps = 0;
    mac.storage.onFullRead = (kind, mode) => { if (kind === 'request' && mode === 'readwrite') sweeps++; };
    const save = (i: number) => mac.run(async () => {
      const shown = editor.getState().checkpoint;
      const id = thoughts[i].id;
      const rows = (shown.draft!.thoughts as DocumentData[]).map(row =>
        row.id === id ? { ...row, text: 'edit ' + i + ' ' + row.text } : row);
      await editor.edit({ ...shown.draft!, thoughts: rows }, shown, { field: 'thought-text', rowId: id, time: mac.clock.capture('owner') ?? null });
      await editor.save();
    });
    for (let i = 0; i < n; i++) { await save(i); await world.settle(); }
    const duringTyping = sweeps;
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
  } finally { world.dispose(); }
});

it.each([false, true])('sweeps at most once for offline thought dialogs and delivers each edit after a restart (place the cards too: %s)', async place => {
  const world = new DeviceWorld();
  const count = 5;
  const rows = thoughts.slice(0, count + 2).map(row => ({ ...row, text: 'words' }));
  try {
    const structure = { introduction: [], main: [], conclusion: [], ambiguous: place ? [] : rows.map(row => row.id) };
    await world.seed(ref, { ...opening, thoughts: rows, structure, thoughtsBySection: structure });
    const mac = await world.device('mac', 0, { recoveryPresence: { hold: () => () => undefined, held: async () => false } });
    const editor = await mac.open(ref);
    mac.goOffline();
    let sweeps = 0;
    mac.storage.onFullRead = (kind, mode) => { if (kind === 'request' && mode === 'readwrite') sweeps++; };
    const save = (i: number) => mac.run(async () => {
      const id = rows[i].id;
      const form = editor.form('thought:' + id, [['thoughts', { id }], ['structure'], ['thoughtsBySection']]);
      await form.begin();
      // Editing a thought without a section also places it on the board. This links consecutive dialog Saves.
      await form.update(value => {
        const board = value.structure as typeof structure;
        const placed = { ...board, ambiguous: [...board.ambiguous, id] };
        return { ...value, ...(place && { structure: placed, thoughtsBySection: placed }),
          thoughts: (value.thoughts as DocumentData[]).map(row => row.id === id ? { ...row, text: 'edit ' + i + ' ' + row.text } : row) };
      });
      await form.save(undefined, { documentMetadata: { thoughtTextId: id, thoughtTagId: id, time: mac.clock.capture('owner') ?? null } });
    });
    for (let i = 0; i < count; i++) { await save(i); await world.settle(); }
    const duringTyping = sweeps;
    const requests = () => mac.run(() => createIndexedDbCommitStore().list('owner'));
    const queued = await requests();
    expect(queued).toHaveLength(count);
    expect(queued.filter(request => request.predecessor)).toHaveLength(place ? count - 1 : 0);
    await mac.leave(ref);
    await mac.reload();
    await world.advance(1000);
    const sent = jest.spyOn(mac.transport, 'send');
    await mac.goOnline();
    expect(sent).toHaveBeenCalledTimes(count);
    const server = (await world.snapshot(ref)).value!;
    const placed = place ? rows.slice(0, count) : rows;
    expect(server.structure).toEqual({ ...structure, ambiguous: placed.map(row => row.id) });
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
  } finally { world.dispose(); }
});
