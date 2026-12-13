/** @jest-environment node */
// One person, devices in turn: adding or removing a row on the phone must not turn an untouched move on the tablet into a question.
// BUG-20261212-subpoint-move-after-row-added.
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { outlineSubpointGap, placeOutlineSubpoint } from '@/utils/outlineDnd';

import { captureOutlineSubpointMove } from '../../outlineSubpointMove';
import { processCommand } from '../../server';

import type { DocumentData, OutlineSubpointMove } from '../../types';
import type { SermonOutline } from '@/models/models';
import type { OutlineSubpointGap } from '@/utils/outlineDnd';

type Gesture = [id: string, gap: OutlineSubpointGap];
const children = (...ids: string[]) => ids.map((id, i) => ({ id, text: id, position: (i + 1) * 1000 }));
const opening: SermonOutline = { introduction: [{ id: 'a', text: 'Start', subPoints: children('moving') }],
  main: [{ id: 'b', text: 'Middle', subPoints: children('first', 'left', 'right', 'last') }],
  conclusion: [{ id: 'c', text: 'End', subPoints: children('end') }] };
const chosen = { parentId: 'b', previous: 'left', next: 'right' };
const away = { parentId: 'c', previous: 'end', next: null };
const inMain = (change: (rows: ReturnType<typeof children>) => ReturnType<typeof children>) => (outline: SermonOutline): SermonOutline =>
  ({ ...outline, main: outline.main.map(point => ({ ...point, subPoints: change(point.subPoints as ReturnType<typeof children>) })) });
const without = (id: string) => inMain(rows => rows.filter(row => row.id !== id));
const added = { id: 'added', text: 'added', position: 2750 };

const onPhone: Record<string, ((outline: SermonOutline) => SermonOutline) | Gesture> = {
  'adds a sub-point': inMain(rows => [...rows, added]),
  'adds a point': outline => ({ ...outline, main: [...outline.main, { id: 'point', text: 'New point', subPoints: children('inside') }] }),
  'removes the right neighbour': without('right'),
  'removes the left neighbour': without('left'),
  'renames the sub-point': outline => ({ ...outline, introduction: outline.introduction.map(point => ({ ...point,
    subPoints: point.subPoints!.map(row => row.id === 'moving' ? { ...row, text: 'New words' } : row) })) }),
  'moves the right neighbour away': ['right', away],
  'moves the left neighbour away': ['left', away],
  'moves another sub-point beside it': ['end', { parentId: 'b', previous: 'left', next: 'right' }],
};
const places: Record<string, OutlineSubpointGap> = { 'another point': away, 'the gap': chosen, 'the top': { parentId: 'b', previous: null, next: 'first' },
  'the bottom': { parentId: 'b', previous: 'last', next: null } };

let world: DeviceWorld;
afterEach(() => world.dispose());

async function start() {
  world = new DeviceWorld();
  await world.seed(sermonRef, { ...sermonValue(), outline: opening as unknown as DocumentData });
  const { metadata } = await world.snapshot(sermonRef);
  let revision = 1;
  const read = async () => (await world.snapshot(sermonRef)).value!.outline as unknown as SermonOutline;
  const submit = async (operationId: string, before: SermonOutline, after: SermonOutline, seen = revision, moves?: OutlineSubpointMove[]) => {
    const result = await processCommand('owner', { protocol: 1, kind: 'update', owner: 'owner', operationId, resource: sermonRef,
      generation: metadata!.generation, dependsOn: [], sermonTextObservedRevision: seen, ...(moves && { outlineSubpointMoves: moves }),
      changes: [{ path: ['outline'], before: { exists: true, value: before as unknown as DocumentData },
        after: { exists: true, value: after as unknown as DocumentData } }] });
    revision = (await world.snapshot(sermonRef)).metadata!.revision;
    return result.kind;
  };
  const move = (operationId: string, before: SermonOutline, seen: number, [id, gap]: Gesture, age: number, timed = true) => {
    const after = placeOutlineSubpoint(before, id, gap)!;
    const stamp = captureOutlineSubpointMove(before, after, id, seen, timed ? { earliestMs: world.now - age, latestMs: world.now - age + 1 } : null)!;
    return submit(operationId, before, after, seen, [stamp]);
  };
  const act = async (name: string) => {
    const change = onPhone[name], before = await read();
    expect(await (Array.isArray(change) ? move('phone', before, revision, change, 30_000) : submit('phone', before, change(before)))).toBe('acknowledged');
  };
  return { read, submit, move, act, place: async () => outlineSubpointGap(await read(), 'moving') };
}

describe.each(Object.keys(onPhone))('the phone %s', name => {
  it.each(Object.keys(places).flatMap(place => [60_000, 10_000].map(age => [place, age] as const)))(
    'and the only move of another sub-point goes to %s without a question (%i ms ago)', async (place, age) => {
      const { move, act, read } = await start();
      await act(name);
      const before = await read();
      expect(await move('tablet', opening, 1, ['moving', places[place]], age)).toBe('acknowledged');
      const after = await read();
      expect(outlineSubpointGap(after, 'moving')?.parentId).toBe(places[place].parentId);
      const others = (outline: SermonOutline) => [...outline.introduction, ...outline.main, ...outline.conclusion]
        .map(point => [point.id, point.subPoints?.filter(row => row.id !== 'moving').map(row => [row.id, row.position] as const).sort(([, first], [, second]) => first - second)]);
      expect(others(after)).toEqual(others(before));
    });

  it.each([[90_000, false], [45_000, true], [10_000, true]])('and the latest of two moves keeps the place (%i ms ago wins: %s)', async (age, wins) => {
    const { move, act, place } = await start();
    expect(await move('laptop', opening, 1, ['moving', chosen], 60_000)).toBe('acknowledged');
    await act(name);
    const before = await place();
    expect(await move('tablet', opening, 1, ['moving', away], age)).toBe('acknowledged');
    const after = await place();
    if (wins) expect(after?.parentId).toBe('c');
    else expect(after).toEqual(before);
  });

  it('and two moves without a clock still ask', async () => {
    const { move, act, place } = await start();
    expect(await move('laptop', opening, 1, ['moving', chosen], 60_000, false)).toBe('acknowledged');
    await act(name);
    const before = await place();
    expect(await move('tablet', opening, 1, ['moving', away], 10_000, false)).toBe('conflict');
    expect(await place()).toEqual(before);
  });
});

it('puts the sub-point beside the neighbour that stayed', async () => {
  const { move, act, place } = await start();
  await act('removes the left neighbour');
  expect(await move('tablet', opening, 1, ['moving', chosen], 10_000)).toBe('acknowledged');
  expect(await place()).toEqual({ parentId: 'b', previous: 'first', next: 'right' });
});

it('keeps the end of the list as the chosen place when the last neighbour left', async () => {
  const { submit, move, place } = await start();
  expect(await submit('phone', opening, without('last')(opening))).toBe('acknowledged');
  expect(await move('tablet', opening, 1, ['moving', places['the bottom']], 10_000)).toBe('acknowledged');
  expect(await place()).toEqual({ parentId: 'b', previous: 'right', next: null });
});

it('asks when both neighbours are gone', async () => {
  const { submit, move, read } = await start();
  expect(await submit('phone', opening, without('left')(without('right')(opening)))).toBe('acknowledged');
  const saved = await read();
  expect(await move('tablet', opening, 1, ['moving', chosen], 10_000)).toBe('conflict');
  expect(await read()).toEqual(saved);
});

it('asks about a sub-point that was removed and brought back meanwhile', async () => {
  const { submit, move, read } = await start();
  const removed = { ...opening, introduction: opening.introduction.map(point => ({ ...point, subPoints: [] })) };
  const restored = { ...removed, conclusion: removed.conclusion.map(point => ({ ...point, subPoints: [{ id: 'moving', text: 'moving', position: 500 }, ...point.subPoints!] })) };
  expect(await submit('remove', opening, removed)).toBe('acknowledged');
  expect(await submit('restore', removed, restored)).toBe('acknowledged');
  const saved = await read();
  expect(await move('tablet', opening, 1, ['moving', chosen], 10_000)).toBe('conflict');
  expect(await read()).toEqual(saved);
});

it('asks after a sub-point changed its place without a signed move', async () => {
  const { submit, move, read } = await start();
  const unsigned = placeOutlineSubpoint(opening, 'first', away)!;
  expect(await submit('older-client', opening, unsigned)).toBe('acknowledged');
  const saved = await read();
  expect(await move('tablet', opening, 1, ['moving', chosen], 10_000)).toBe('conflict');
  expect(await read()).toEqual(saved);
});
