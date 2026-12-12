/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { processCommand } from '../../server';

import type { DocumentData } from '../../types';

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
});
