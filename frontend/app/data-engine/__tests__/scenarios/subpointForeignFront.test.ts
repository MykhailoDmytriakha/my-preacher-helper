/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { captureOutlineSubpointMove } from '../../outlineSubpointMove';
import { processCommand } from '../../server';

import type { DocumentData } from '../../types';
import type { OutlineSubpointGap } from '@/utils/outlineDnd';

const child = (id: string, position: number) => ({ id, text: id, position });
type Children = ReturnType<typeof child>[];
const outlineOf = (a: Children, b: Children, c: Children) => ({
  introduction: [{ id: 'a', text: 'A', subPoints: a }, { id: 'b', text: 'B', subPoints: b }],
  main: [{ id: 'c', text: 'C', subPoints: c }],
  conclusion: [],
});

let world: DeviceWorld;
afterEach(() => world.dispose());

it.each([
  ['sidebar', [0, 1, 2, 3]],
  ['structure', [1000, 1500, 2000, 3000]],
] as const)('keeps the first sub-point when an older %s move arrives from another device', async (_, positions) => {
  world = new DeviceWorld();
  const a = [child('a0', 1000)], b = [child('b0', 1000)];
  const c = [child('c0', 1000), child('c1', 2000), child('c2', 3000)];
  const opening = outlineOf(a, b, c);
  await world.seed(sermonRef, { ...sermonValue(), outline: opening });
  const { metadata } = await world.snapshot(sermonRef);
  const move = (operationId: string, after: DocumentData, from: string, previous: string | null, next: string, at: number) =>
    processCommand('owner', {
      protocol: 1, kind: 'update', owner: 'owner', operationId, resource: sermonRef,
      generation: metadata!.generation, dependsOn: [], sermonTextObservedRevision: 1,
      changes: [{ path: ['outline'], before: { exists: true, value: opening }, after: { exists: true, value: after } }],
      outlineSubpointMoves: [{
        subPointId: from + '0', opening: { parentId: from, previous: null, next: null },
        destination: { parentId: 'c', previous, next }, observedRevision: 1, time: { earliestMs: at, latestMs: at + 1 },
      }],
    });

  const desk = outlineOf(a, [], [child('b0', 500), ...c]);
  expect((await move('desk', desk, 'b', null, 'c0', world.now - 1000)).kind).toBe('acknowledged');
  const phone = outlineOf([], b, ['c0', 'a0', 'c1', 'c2'].map((id, index) => child(id, positions[index])));
  expect((await move('phone', phone, 'a', 'c0', 'c1', world.now - 5000)).kind).toBe('acknowledged');

  const stored = (await world.snapshot(sermonRef)).value!.outline as ReturnType<typeof outlineOf>;
  const rows = stored.main[0].subPoints;
  const expected = ['b0', 'c0', 'a0', 'c1', 'c2'];
  expect(rows.map(sub => sub.id)).toEqual(expected);
  expect([...rows].sort((x, y) => x.position - y.position).map(sub => sub.id)).toEqual(expected);
  // The sermon may also contain thoughts between these headings.
  expect(rows.map(sub => sub.position)).toEqual([500, 1000, 1500, 2000, 3000]);
});

// The phone sent its earlier move last. It must not undo any part of the
// desktop sequence, even if its sidebar rewrote every sibling index.
it.each([false, true])('keeps the new first row when a late move loses by action time (edited words: %s)', async edit => {
  world = new DeviceWorld();
  const c = [child('c0', 1000), child('c1', 2000)];
  const b = [child('b0', 1000), child('b1', 2000)];
  const opening = outlineOf([child('a0', 1000)], b, c);
  await world.seed(sermonRef, { ...sermonValue(), outline: opening });
  const { metadata } = await world.snapshot(sermonRef);
  const move = (operationId: string, observedRevision: number, before: typeof opening, after: typeof opening,
    subPointId: string, from: OutlineSubpointGap, destination: OutlineSubpointGap, at: number) => processCommand('owner', {
    protocol: 1, kind: 'update', owner: 'owner', operationId, resource: sermonRef,
    generation: metadata!.generation, dependsOn: [], sermonTextObservedRevision: observedRevision,
    changes: [{ path: ['outline'], before: { exists: true, value: before }, after: { exists: true, value: after } }],
    outlineSubpointMoves: [{ subPointId, opening: from, destination, observedRevision, time: { earliestMs: at, latestMs: at + 1 } }],
  });
  const start = { parentId: 'a', previous: null, next: null };
  const one = outlineOf([], [...b, child('a0', 3000)], c);
  expect((await move('desk-1', 1, opening, one, 'a0', start,
    { parentId: 'b', previous: 'b1', next: null }, world.now - 2000)).kind).toBe('acknowledged');
  const two = outlineOf([], [b[1], child('a0', 3000)], [child('b0', 500), ...c]);
  expect((await move('desk-2', 2, one, two, 'b0', { parentId: 'b', previous: null, next: 'b1' },
    { parentId: 'c', previous: null, next: 'c0' }, world.now - 1000)).kind).toBe('acknowledged');

  const text = edit ? 'A clearer title' : 'c0';
  const late = outlineOf([], b, [{ ...child('c0', 0), text }, child('a0', 1), child('c1', 2)]);
  expect((await move('phone', 1, opening, late, 'a0', start,
    { parentId: 'c', previous: 'c0', next: 'c1' }, world.now - 9000)).kind).toBe('acknowledged');
  const stored = (await world.snapshot(sermonRef)).value!.outline as typeof opening;
  const shown = [...stored.main[0].subPoints].sort((x, y) => x.position - y.position);
  expect(shown.map(sub => sub.id)).toEqual(['b0', 'c0', 'c1']);
  expect(stored.main[0].subPoints).toEqual([child('b0', 500), { ...c[0], text }, c[1]]);
  expect(stored.introduction[1].subPoints).toEqual(two.introduction[1].subPoints);
});

// The app may still hold a list in storage order, even though the user placed
// a child between the neighbours shown by position.
it.each([true, false])('uses the displayed gap after other children moved (reversed storage: %s)', async reversed => {
  world = new DeviceWorld();
  const a = [child('a0', 1000), child('a1', 2000)];
  const b = [child('b0', 1000), child('b1', 2000)];
  const c = [child('c0', 1000), child('c1', 2000), child('c2', 3000)];
  const opening = outlineOf(reversed ? [...a].reverse() : a, b, c);
  await world.seed(sermonRef, { ...sermonValue(), outline: opening });
  const { metadata } = await world.snapshot(sermonRef);
  const send = async (operationId: string, revision: number, before: typeof opening, after: typeof opening, subPointId: string) => {
    const at = world.now - (operationId === 'phone' ? 1000 : 4000 - revision * 500);
    const move = captureOutlineSubpointMove(before, after, subPointId, revision, { earliestMs: at, latestMs: at + 1 });
    expect(move).toBeDefined();
    const result = await processCommand('owner', {
      protocol: 1, kind: 'update', owner: 'owner', operationId, resource: sermonRef,
      generation: metadata!.generation, dependsOn: [], sermonTextObservedRevision: revision,
      changes: [{ path: ['outline'], before: { exists: true, value: before }, after: { exists: true, value: after } }],
      outlineSubpointMoves: [move!],
    });
    expect(result.kind).toBe('acknowledged');
  };
  if (reversed) {
    await send('desk', 1, opening, outlineOf([...a].reverse(), [child('b1', 500), b[0]], c), 'b1');
    await send('phone', 1, opening, outlineOf([child('a0', 0), child('a1', 1), child('c1', 2)], b, [child('c0', 0), child('c2', 1)]), 'c1');
  } else {
    const order = [child('a1', 0), child('a0', 1)];
    const first = outlineOf(order, b, c);
    await send('desk-1', 1, opening, first, 'a0');
    await send('desk-2', 2, first, outlineOf([child('c1', -1000), ...order], b, [c[0], c[2]]), 'c1');
    await send('phone', 1, opening, outlineOf([child('c0', 500), ...a], b, [c[1], c[2]]), 'c0');
  }
  const stored = (await world.snapshot(sermonRef)).value!.outline as typeof opening;
  const rows = [...stored.introduction[0].subPoints].sort((l, r) => l.position - r.position);
  if (reversed) {
    expect(rows.map(row => row.id)).toEqual(['a0', 'a1', 'c1']);
  } else {
    expect(rows.map(row => row.id)).toEqual(['c1', 'a1', 'c0', 'a0']);
  }
});
