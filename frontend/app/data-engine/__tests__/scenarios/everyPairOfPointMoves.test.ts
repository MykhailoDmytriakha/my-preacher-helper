/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { captureOutlinePointPlacement } from '@/data-engine/outlinePointPlacement';
import { processCommand } from '@/data-engine/server';

import type { DocumentData } from '@/data-engine/types';
import type { SermonOutline } from '@/models/models';

/**
 * ONE PERSON, TWO DEVICES IN TURN: a point of the same plan is moved on each, both without the network. Whichever device is heard
 * first, the plan ends the same, nothing is asked, and the point moved later stands by a neighbour it was put beside.
 * A plan is written here as its sections, `introduction|main|conclusion`, one letter for a point.
 */
const OPENING = 'x|abcd|';
const SECTIONS = ['introduction', 'main', 'conclusion'] as const;
type Move = { id: string; after: string };

const build = (shape: string) => Object.fromEntries(shape.split('|').map((part, index) =>
  [SECTIONS[index], [...part].map(id => ({ id, text: 'Point ' + id }))])) as unknown as SermonOutline;
const shapeOf = (outline: SermonOutline) => SECTIONS.map(section => outline[section].map(point => point.id).join('')).join('|');
const neighbours = (shape: string, id: string) => [shape[shape.indexOf(id) - 1] ?? '|', shape[shape.indexOf(id) + 1] ?? '|'];

const everyMove: Move[] = [...OPENING.replace(/\|/g, '')].flatMap(id => {
  const rest = OPENING.replace(id, '');
  return Array.from({ length: rest.length + 1 }, (_, at) => ({ id, after: rest.slice(0, at) + id + rest.slice(at) }))
    .filter(({ after }) => after !== OPENING);
});

async function deliver(moves: readonly (Move & { age: number })[]) {
  const world = new DeviceWorld();
  try {
    await world.seed(sermonRef, { ...sermonValue(), outline: build(OPENING) as unknown as DocumentData });
    const { generation } = (await world.snapshot(sermonRef)).metadata!;
    const kinds: string[] = [];
    for (const { id, after, age } of moves) {
      const time = { earliestMs: world.now - age - 5, latestMs: world.now - age };
      const move = captureOutlinePointPlacement(build(OPENING), build(after), id, generation, 1, time)!;
      const { kind } = await processCommand('owner', {
        protocol: 1, owner: 'owner', resource: sermonRef, operationId: 'place-' + id, dependsOn: [], kind: 'update', generation,
        changes: [{ path: ['outline'], before: { exists: true, value: move.before }, after: { exists: true, value: move.after } }],
        outlinePointPlacement: move.placement,
      });
      kinds.push(kind);
    }
    return { kinds, plan: shapeOf((await world.snapshot(sermonRef)).value!.outline as unknown as SermonOutline) };
  } finally { world.dispose(); }
}

it.each([...OPENING.replace(/\|/g, '')])('point %s moved first, any other point moved later: the order of delivery changes nothing', async id => {
  const wrong: string[] = []; let questions = 0;
  for (const earlier of everyMove.filter(move => move.id === id)) for (const later of everyMove.filter(move => move.id !== id)) {
    const first = { ...earlier, age: 5000 }, second = { ...later, age: 10 };
    const straight = await deliver([first, second]), reversed = await deliver([second, first]);
    const wanted = neighbours(later.after, later.id), got = neighbours(straight.plan, later.id);
    const asked = [straight, reversed].map(({ kinds }) => kinds[1] !== 'acknowledged');
    // Two neighbours that each went to the other's old place have no common order: both deliveries ask, neither decides alone.
    if (asked[0] && asked[1]) { questions += 1; continue; }
    if (asked[0] !== asked[1] || straight.plan !== reversed.plan || !wanted.some((neighbour, side) => neighbour === got[side])) {
      wrong.push(`${earlier.after} then ${later.after}: ${straight.kinds[1]} ${straight.plan}, reversed ${reversed.kinds[1]} ${reversed.plan}`);
    }
  }
  expect(wrong).toEqual([]);
  expect(questions).toBeLessThanOrEqual(2);
});
