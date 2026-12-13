/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { processCommand } from '@/data-engine/server';

import type { ActionTime } from '@/data-engine/actionClock';
import type { DataCommand, DocumentData } from '@/data-engine/types';

/**
 * ONE PERSON, TWO DEVICES IN TURN: two different cards of one plan point are moved inside it, one on each device, both without
 * the network. Every pair of cards × every other place of each × both orders of delivery is delivered to the server.
 *
 * A board is written as its sections, `introduction|main|conclusion|ambiguous`, one letter for a card. `abcde` are the five cards of
 * the point; `x` is a card of another point (introduction), `w` and `v` are cards of the points before and after this one, and `y`
 * belongs to no point.
 */
const OPENING = 'x|wabcdev||y';
const SECTIONS = ['introduction', 'main', 'conclusion', 'ambiguous'] as const;
const GROUP = [...'abcde'];
const DATE = '2026-12-07';
const POINT = { a: 'point', b: 'point', c: 'point', d: 'point', e: 'point', x: 'other', w: 'before', v: 'after' } as Record<string, string>;
type Place = { id: string; after: string };

const board = (shape: string) => Object.fromEntries(shape.split('|').map((part, index) => [SECTIONS[index], [...part]])) as DocumentData;
const shapeOf = (value: DocumentData) => SECTIONS.map(section => (value.structure as Record<string, string[]>)[section].join('')).join('|');
const group = (shape: string) => [...shape.split('|')[1]].filter(id => GROUP.includes(id));
const withGroup = (shape: string, order: string[]) => {
  const parts = shape.split('|');
  const rest = [...parts[1]].filter(id => !GROUP.includes(id)), at = [...parts[1]].findIndex(id => GROUP.includes(id));
  parts[1] = [...rest.slice(0, at), ...order, ...rest.slice(at)].join('');
  return parts.join('|');
};
/** The two neighbours of a card inside its point; the edge of the point is `|`. */
const around = (shape: string, id: string) => { const list = group(shape), at = list.indexOf(id); return [list[at - 1] ?? '|', list[at + 1] ?? '|']; };

/** Every move of one card inside the point to another of its five places. */
const places: Place[] = GROUP.flatMap(id => {
  const rest = group(OPENING).filter(item => item !== id);
  return rest.map((_, at) => withGroup(OPENING, [...rest.slice(0, at), id, ...rest.slice(at)])).concat(withGroup(OPENING, [...rest, id]))
    .filter(after => after !== OPENING).map(after => ({ id, after }));
});

const thoughts = (): DocumentData[] => [...'xwabcdevy'].map(id => ({ id, text: `Words of ${id}`, tags: [], date: DATE, ...(POINT[id] && { outlinePointId: POINT[id] }) }));
const opening = (): DocumentData => ({ ...sermonValue(), structure: board(OPENING), thoughtsBySection: board(OPENING), thoughts: thoughts(),
  outline: { introduction: [{ id: 'other', text: 'Other' }], main: [{ id: 'before', text: 'Before' }, { id: 'point', text: 'Point' }, { id: 'after', text: 'After' }], conclusion: [] } });

/** The command a device sends for a move: the one `cardOrderByTime.test.ts` shows the engine sending (checked below). */
function moveCommand({ id, after }: Place, generation: string, operationId: string, time: ActionTime | null): DataCommand {
  const changes = ['structure', 'thoughtsBySection'].map(path => ({ path: [path], before: { exists: true, value: board(OPENING) }, after: { exists: true, value: board(after) } }));
  const rows = { exists: true as const, value: thoughts() };
  return { protocol: 1, owner: 'owner', resource: sermonRef, operationId, generation, dependsOn: [], kind: 'update',
    changes: [...changes, { path: ['thoughts'], before: rows, after: rows }],
    thoughtPlacementActions: [{ rowId: id, rowCreatedAt: DATE, before: { outlinePointId: 'point', subPointId: null }, after: { outlinePointId: 'point', subPointId: null }, time, observedRevision: 1 }] } as DataCommand;
}

type Times = 'known' | 'unknown' | 'overlapping';
type Aged = Place & { age: number };
const timeOf = (times: Times, world: DeviceWorld, age: number): ActionTime | null =>
  times === 'unknown' ? null : times === 'overlapping' ? { earliestMs: world.now - 5, latestMs: world.now } : { earliestMs: world.now - age - 5, latestMs: world.now - age };

/** One world serves every delivery: the stored document is dropped and the opening is created again. */
let world: DeviceWorld;
beforeAll(() => { world = new DeviceWorld(); });
afterAll(() => world.dispose());

/** The moves are delivered in the order listed; `age` says how long ago each was made, so the order of delivery is free of the order made. */
async function deliver(moves: readonly Aged[], times: Times) {
  world.server.documents.clear();
  await world.seed(sermonRef, opening());
  const { generation } = (await world.snapshot(sermonRef)).metadata!;
  const kinds: string[] = [];
  for (const move of moves) {
    const { kind } = await processCommand('owner', moveCommand(move, generation, `place-${move.id}`, timeOf(times, world, move.age)));
    kinds.push(kind);
  }
  const value = (await world.snapshot(sermonRef)).value!;
  return { kinds, end: shapeOf(value), value };
}

/** Everything the person has must still be there, and what is outside the point where it was. */
function damage(end: DocumentData, endShape: string) {
  const lost: string[] = [];
  const rows = end.thoughts as DocumentData[];
  if (JSON.stringify(rows) !== JSON.stringify(thoughts())) lost.push('a card or its words changed');
  if ([...endShape.replace(/\|/g, '')].sort().join('') !== [...OPENING.replace(/\|/g, '')].sort().join('')) lost.push('a card is lost or doubled');
  if (JSON.stringify(end.structure) !== JSON.stringify(end.thoughtsBySection)) lost.push('the two boards differ');
  const blank = (shape: string) => shape.replace(/[abcde]/g, '.');
  if (blank(endShape) !== blank(OPENING)) lost.push('a card outside the point moved');
  return lost;
}

/** Whether one order of the five cards puts both moved cards exactly between the two neighbours each was put between. */
const bothFit = (earlier: Place, later: Place) => {
  const wanted = [earlier, later].map(move => [move.id, around(move.after, move.id)] as const);
  const perms = (list: string[]): string[][] => list.length < 2 ? [list] : list.flatMap((item, at) => perms([...list.slice(0, at), ...list.slice(at + 1)]).map(rest => [item, ...rest]));
  return perms(GROUP).some(order => wanted.every(([id, [before, next]]) => { const at = order.indexOf(id); return (order[at - 1] ?? '|') === before && (order[at + 1] ?? '|') === next; }));
};

type Report = { pairs: number; askedBoth: string[]; askedOne: string[]; differentEnds: string[]; unstood: string[]; damaged: string[]; silent: string[]; needless: string[]; agreed: string[] };
async function everyPair(times: Times, sample = 1): Promise<Report> {
  const report: Report = { pairs: 0, askedBoth: [], askedOne: [], differentEnds: [], unstood: [], damaged: [], silent: [], needless: [], agreed: [] };
  let counter = 0;
  for (const earlier of places) for (const later of places.filter(place => place.id !== earlier.id)) {
    if (counter++ % sample) continue;
    report.pairs += 1;
    const first = { ...earlier, age: 5000 }, second = { ...later, age: 10 };
    const label = `${group(earlier.after).join('')} then ${group(later.after).join('')} (${earlier.id} moved, then ${later.id})`;
    const runs = [await deliver([first, second], times), await deliver([second, first], times)];
    const asked = runs.map(({ kinds }) => kinds[1] !== 'acknowledged');
    for (const run of runs) for (const problem of damage(run.value, run.end)) report.damaged.push(`${label}: ${problem}`);
    const story = `${label}: ${runs.map(run => `${run.kinds[1]} ${group(run.end).join('')}`).join(' / ')}`;
    if (asked[0] && asked[1]) { report.askedBoth.push(story); if (bothFit(earlier, later)) report.needless.push(story); continue; }
    if (asked[0] !== asked[1]) { report.askedOne.push(story); continue; }
    if (runs[0].end !== runs[1].end) { report.differentEnds.push(story); continue; }
    report.agreed.push(story);
    // Not asked, and both orders agree: each card must stand by a neighbour it was put beside.
    if (times === 'known') {
      const got = around(runs[0].end, later.id);
      if (!around(later.after, later.id).some((neighbour, side) => neighbour === got[side])) report.unstood.push(story);
    } else {
      const bad = [earlier, later].filter(move => !around(move.after, move.id).some((neighbour, side) => neighbour === around(runs[0].end, move.id)[side]));
      if (bad.length) report.silent.push(story);
    }
  }
  return report;
}
const few = (list: string[]) => list.slice(0, 10);

it('builds the command the engine sends for a move', async () => {
  world.server.documents.clear();
  await world.seed(sermonRef, opening());
  const phone = await world.device('phone'), editor = await phone.open(sermonRef);
  const sent: DataCommand[] = [];
  const send = phone.transport.send.bind(phone.transport);
  jest.spyOn(phone.transport, 'send').mockImplementation(async command => { sent.push(command); return send(command); });
  await phone.run(async () => {
    const shown = editor.getState().checkpoint, time = phone.clock.capture('owner') ?? null;
    await editor.storeStructureEdit!(current => {
      const after = board('x|wbacdev||y');
      return { ...current!, structure: after, thoughtsBySection: after };
    }, shown, { field: 'thought-placement', rowIds: ['a'], time });
    await editor.save();
  });
  await world.advance(65_000);
  const real = sent.find(command => command.kind === 'update')!;
  const { generation } = (await world.snapshot(sermonRef)).metadata!;
  const mine = moveCommand({ id: 'a', after: 'x|wbacdev||y' }, generation, real.operationId, null);
  const bare = (command: DataCommand) => { const { operationId: _id, thoughtPlacementActions, ...rest } = command as DataCommand & { thoughtPlacementActions: { time: unknown }[] };
    return { ...rest, thoughtPlacementActions: thoughtPlacementActions.map(({ time: _time, ...action }) => action) }; };
  expect(bare(mine)).toEqual(bare(real));
});

// THE KNOWN TIMES: the earlier move is older by seconds, the later one is newer.
describe('both moves have a time', () => {
  let report: Report;
  beforeAll(async () => { report = await everyPair('known'); });
  it('covers every pair', () => { expect(report.pairs).toBe(GROUP.length * 4 * (GROUP.length - 1) * 4); });
  it('loses no card and no word, and the cards outside the point keep their places', () => { expect(few(report.damaged)).toEqual([]); });
  it('ends the same whichever device is heard first, unless it asks', () => { expect(few(report.differentEnds)).toEqual([]); });
  it('keeps the later move beside at least one neighbour it was put beside', () => { expect(few(report.unstood)).toEqual([]); });
  // 30 pairs are asked in one order of delivery only, e.g. `bacde` (a after b) then `acbde` (b after c): acknowledged when `a` is
  // heard first and asked when `b` is. The end is the same, `acbde`.
  it('asks in both orders of delivery or in neither', () => { expect(few(report.askedOne)).toEqual([]); });
  it('is asked in both orders for 138 pairs and agrees without asking for 182', () => {
    expect([report.askedBoth.length, report.askedOne.length, report.agreed.length]).toEqual([138, 0, 182]);
  });
});

// UNKNOWN TIMES: a device without a clock, or two clocks whose intervals overlap. No order is known, so every pair is asked or agrees.
describe.each([['unknown', 1], ['overlapping', 4]] as const)('the times are %s', (times, sample) => {
  let report: Report;
  beforeAll(async () => { report = await everyPair(times, sample); });
  it('loses nothing and moves nothing outside the point', () => { expect(few(report.damaged)).toEqual([]); });
  it('asks in both orders of delivery or agrees, and never decides silently', () => {
    expect(few(report.askedOne)).toEqual([]);
    expect(few(report.differentEnds)).toEqual([]);
    expect(few(report.silent)).toEqual([]);
  });
  if (sample === 1) it('agrees without asking only where both orders end with both cards where they were put', () => { expect(report.agreed.length).toBe(8); });
});
