/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { placeOutlineSubpoint } from '@/utils/outlineDnd';

import { captureOutlineSubpointMove } from '../../outlineSubpointMove';
import { processCommand } from '../../server';

import type { DocumentData, OutlineSubpointMove } from '../../types';
import type { SermonOutline } from '@/models/models';

const children = (...ids: string[]) => ids.map((id, index) => ({ id, text: id, position: (index + 1) * 1000 }));
const opening: SermonOutline = {
  introduction: [{ id: 'a', text: 'Start', subPoints: children('first', 'moving').reverse() }],
  main: [{ id: 'b', text: 'Middle', subPoints: children('left', 'right') }],
  conclusion: [{ id: 'c', text: 'End', subPoints: children('end') }],
};
const destination = { parentId: 'b', previous: 'left', next: 'right' };
const other = { parentId: 'c', previous: 'end', next: null };
// Before 7bf1a2142, this row was second on screen but first in the command's opening.
const stored = { parentId: 'a', previous: null, next: 'first' };

let world: DeviceWorld;
afterEach(() => world.dispose());

async function start() {
  world = new DeviceWorld();
  await world.seed(sermonRef, { ...sermonValue(), outline: opening as unknown as DocumentData });
  const { metadata } = await world.snapshot(sermonRef);
  const send = (operationId: string, after: SermonOutline, move: OutlineSubpointMove) =>
    processCommand('owner', { protocol: 1, kind: 'update', owner: 'owner', operationId, resource: sermonRef,
      generation: metadata!.generation, dependsOn: [], sermonTextObservedRevision: 1, outlineSubpointMoves: [move],
      changes: [{ path: ['outline'], before: { exists: true, value: opening as unknown as DocumentData },
        after: { exists: true, value: after as unknown as DocumentData } }] });
  const stamp = (age: number) => ({ earliestMs: world.now - age, latestMs: world.now - age + 1 });
  const saved = placeOutlineSubpoint(opening, 'moving', other)!;
  const first = captureOutlineSubpointMove(opening, saved, 'moving', 1, stamp(3000))!;
  expect((await send('phone', saved, first)).kind).toBe('acknowledged');
  const after = placeOutlineSubpoint(opening, 'moving', destination)!;
  const queued = (age: number) => ({ subPointId: 'moving', opening: stored, destination, observedRevision: 1, time: stamp(age) });
  const read = async () => (await world.snapshot(sermonRef)).value!.outline;
  return { send, read, saved, after, queued };
}

it.each([1000, 5000])('orders an old queued move by action time when only its opening uses storage order (%i ms ago)', async age => {
  const { send, read, saved, after, queued } = await start();
  expect((await send('laptop', after, queued(age))).kind).toBe('acknowledged');
  expect(await read()).toEqual(age < 3000 ? after : saved);
});

it.each(['unknown opening', 'different sibling position'])('requires an exact match for older moves (%s)', async reason => {
  const { send, read, saved, after, queued } = await start();
  const move = queued(1000);
  if (reason === 'unknown opening') move.opening = { ...stored, next: 'other' };
  else after.main[0].subPoints![0].position = 777;
  expect((await send('laptop', after, move)).kind).toBe('conflict');
  expect(await read()).toEqual(saved);
});
