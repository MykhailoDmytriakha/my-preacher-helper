/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { outlineSubpointGap, placeOutlineSubpoint } from '@/utils/outlineDnd';

import { captureOutlineSubpointMove } from '../../outlineSubpointMove';
import { processCommand } from '../../server';

import type { DocumentData, OutlineSubpointMove } from '../../types';
import type { SermonOutline } from '@/models/models';
import type { OutlineSubpointGap } from '@/utils/outlineDnd';

const children = (...ids: string[]) => ids.map((id, i) => ({ id, text: id, position: (i + 1) * 1000 }));
const opening: SermonOutline = { introduction: [{ id: 'a', text: 'Start', subPoints: children('moving') }],
  main: [{ id: 'b', text: 'Middle', subPoints: children('first', 'left', 'right', 'last') }],
  conclusion: [{ id: 'c', text: 'End', subPoints: children('end') }] };
const chosen = { parentId: 'b', previous: 'left', next: 'right' };
const away = { parentId: 'c', previous: 'end', next: null };

let world: DeviceWorld;
afterEach(() => world.dispose());

async function start() {
  world = new DeviceWorld();
  await world.seed(sermonRef, { ...sermonValue(), outline: opening as unknown as DocumentData });
  const { metadata } = await world.snapshot(sermonRef);
  const read = async () => (await world.snapshot(sermonRef)).value!.outline as unknown as SermonOutline;
  const submit = (operationId: string, before: SermonOutline, after: SermonOutline, revision: number, moves?: OutlineSubpointMove[]) =>
    processCommand('owner', { protocol: 1, kind: 'update', owner: 'owner', operationId, resource: sermonRef,
      generation: metadata!.generation, dependsOn: [], sermonTextObservedRevision: revision, ...(moves && { outlineSubpointMoves: moves }),
      changes: [{ path: ['outline'], before: { exists: true, value: before as unknown as DocumentData },
        after: { exists: true, value: after as unknown as DocumentData } }] });
  const send = (operationId: string, before: SermonOutline, revision: number, id: string, gap: OutlineSubpointGap, age: number) => {
    const after = placeOutlineSubpoint(before, id, gap)!;
    const time = { earliestMs: world.now - age, latestMs: world.now - age + 1 };
    const move = captureOutlineSubpointMove(before, after, id, revision, time);
    expect(move).toBeDefined();
    return submit(operationId, before, after, revision, [move!]);
  };
  return { read, send, submit };
}

it.each([
  ['left', 'first', 'right'],
  ['right', 'left', 'last'],
])('uses the original side of the remaining neighbour when %s moved to another point', async (departed, previous, next) => {
  const { read, send } = await start();
  expect((await send('phone', opening, 1, departed, away, 1500)).kind).toBe('acknowledged');
  const before = await read();
  expect((await send('laptop', opening, 1, 'moving', chosen, 4000)).kind).toBe('acknowledged');
  const after = await read();
  expect(outlineSubpointGap(after, 'moving')).toEqual({ parentId: 'b', previous, next });
  expect(after.main[0].subPoints!.filter(row => row.id !== 'moving')).toEqual(before.main[0].subPoints);
  expect(after.conclusion).toEqual(before.conclusion);
  // A third, earlier move of this child cannot undo the accepted placement.
  expect((await send('late', opening, 1, 'moving', { parentId: 'c', previous: null, next: 'end' }, 7000)).kind).toBe('acknowledged');
  expect(await read()).toEqual(after);
});

it('still asks if neither neighbour remains in the chosen point', async () => {
  const { read, send } = await start();
  expect((await send('phone', opening, 1, 'right', away, 3000)).kind).toBe('acknowledged');
  expect((await send('again', await read(), 2, 'left', { ...away, previous: 'right' }, 1500)).kind).toBe('acknowledged');
  const before = await read();
  expect((await send('laptop', opening, 1, 'moving', chosen, 4000)).kind).toBe('conflict');
  expect(await read()).toEqual(before);
});

it.each([7000, 1000])('orders a delayed move after one neighbour left the accepted gap (%i ms old)', async age => {
  const { read, send } = await start();
  expect((await send('laptop', opening, 1, 'moving', chosen, 4000)).kind).toBe('acknowledged');
  expect((await send('phone', await read(), 2, 'right', away, 1500)).kind).toBe('acknowledged');
  const saved = await read();
  const laterGap = { parentId: 'c', previous: null, next: 'end' };
  expect((await send('late', opening, 1, 'moving', laterGap, age)).kind).toBe('acknowledged');
  if (age > 4000) expect(await read()).toEqual(saved);
  else expect(outlineSubpointGap(await read(), 'moving')).toEqual(laterGap);
});

it.each([false, true])('asks when the other neighbour moved too (returned: %s)', async returned => {
  const { read, send } = await start();
  expect((await send('phone', opening, 1, 'right', away, 3500)).kind).toBe('acknowledged');
  const gap = returned ? { ...away, previous: 'right' } : { parentId: 'b', previous: 'last', next: null };
  expect((await send('again', await read(), 2, 'left', gap, 1500)).kind).toBe('acknowledged');
  if (returned) {
    const earlier = { parentId: 'b', previous: 'first', next: 'last' };
    expect((await send('return', await read(), 3, 'left', earlier, 1100)).kind).toBe('acknowledged');
  }
  const saved = await read();
  expect((await send('laptop', opening, 1, 'moving', chosen, 4000)).kind).toBe('conflict');
  expect(await read()).toEqual(saved);
});

it('does not project a gesture older than an unsigned change in the outline', async () => {
  const { read, send, submit } = await start();
  const edited = structuredClone(opening);
  edited.conclusion[0].subPoints!.push({ id: 'unsigned', text: 'Another section', position: 3000 });
  expect((await submit('add', opening, edited, 1)).kind).toBe('acknowledged');
  expect((await send('phone', await read(), 2, 'right', { ...away, next: 'unsigned' }, 1500)).kind).toBe('acknowledged');
  const saved = await read();
  expect((await send('laptop', opening, 1, 'moving', chosen, 4000)).kind).toBe('conflict');
  expect(await read()).toEqual(saved);
});

it('keeps later words on the subpoint that is arriving', async () => {
  const { read, send, submit } = await start();
  expect((await send('phone', opening, 1, 'right', away, 3500)).kind).toBe('acknowledged');
  const before = await read();
  const edited = structuredClone(before);
  edited.introduction[0].subPoints![0].text = 'New words on the phone';
  expect((await submit('text', before, edited, 2)).kind).toBe('acknowledged');
  expect((await send('laptop', opening, 1, 'moving', chosen, 4000)).kind).toBe('acknowledged');
  expect((await read()).main[0].subPoints!.find(row => row.id === 'moving')?.text).toBe('New words on the phone');
});

it('replays two independent moves in one save while keeping an unrelated edit', async () => {
  const { read, send, submit } = await start();
  expect((await send('phone', opening, 1, 'right', away, 3500)).kind).toBe('acknowledged');
  const stage = placeOutlineSubpoint(opening, 'moving', chosen)!;
  const after = placeOutlineSubpoint(stage, 'first', { parentId: 'a', previous: null, next: null })!;
  after.main[0].text = 'Updated on my laptop';
  const time = { earliestMs: world.now - 5000, latestMs: world.now - 4999 };
  const moves = [captureOutlineSubpointMove(opening, stage, 'moving', 1, time)!,
    captureOutlineSubpointMove(stage, after, 'first', 1, time)!];
  expect((await submit('batch', opening, after, 1, moves)).kind).toBe('acknowledged');
  const stored = await read();
  expect(stored.main[0].text).toBe('Updated on my laptop');
  expect(outlineSubpointGap(stored, 'moving')).toEqual({ parentId: 'b', previous: 'left', next: 'last' });
  expect(outlineSubpointGap(stored, 'first')).toEqual({ parentId: 'a', previous: null, next: null });
  expect(outlineSubpointGap(stored, 'right')).toEqual(away);
});
