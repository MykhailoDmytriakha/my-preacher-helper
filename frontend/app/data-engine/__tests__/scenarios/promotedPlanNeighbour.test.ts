/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue, type WorldDevice } from '@test-utils/deviceWorld';

import { planCellOpening } from '@/data-engine/sermonPlanCellSession';
import { processCommand } from '@/data-engine/server';
import { outdentSubPoint } from '@/utils/outlineDnd';
import { readPlanText } from '@/utils/planTextStorage';

import type { CommandResult, DocumentData, Json } from '../../types';
import type { Sermon, SermonOutline } from '@/models/models';

type Cells = Record<string, string>;

const owner = 'owner';
const route = 'Route words\n\n';
const zero = '\nBody zero\n';
const one = '\nBody one';
const embedded = `${route}### Sub zero\n${zero}\n### Sub one\n${one}`;
const divided = { c: route, cs0: zero, cs1: one, d: 'D words' };
const outline: SermonOutline = {
  introduction: [],
  main: [
    { id: 'c', text: 'C', subPoints: [{ id: 'cs0', text: 'Sub zero', position: 1000 }, { id: 'cs1', text: 'Sub one', position: 2000 }] },
    { id: 'd', text: 'D' },
  ],
  conclusion: [],
};
const promoted = outdentSubPoint(outline, 'cs0', 'main', 1);
const json = (value: unknown) => value as Json;

let world: DeviceWorld;
let generation: string;
let sequence = 0;

beforeEach(() => { world = new DeviceWorld(); });
afterEach(() => world.dispose());

async function seed(value: DocumentData = { planText: { c: embedded, d: 'D words' } }) {
  await world.seed(sermonRef, { ...sermonValue(), outline: json(outline), ...value });
  generation = (await world.snapshot(sermonRef)).metadata!.generation;
}

const stored = async () => readPlanText((await world.snapshot(sermonRef)).value as unknown as Sermon);

async function send(field: 'outline' | 'planText', before: unknown, after: unknown, observed: number, cell?: string): Promise<CommandResult> {
  const side = (value: unknown) => value === undefined ? { exists: false } : { exists: true, value };
  return processCommand(owner, {
    protocol: 1, owner, operationId: `old-${++sequence}`, resource: sermonRef, generation, dependsOn: [], kind: 'update',
    changes: [{ path: [field], before: side(before), after: side(after) }],
    sermonTextObservedRevision: observed,
    ...(cell && { sermonTextOpenings: { [JSON.stringify(['planText', cell, null])]: observed } }),
  });
}

/** The promotion as both the previous and the current app send it: the outline alone. */
const promote = (observed = 1) => send('outline', outline, promoted, observed);
const sent = { c: embedded, d: 'D words' };
const changedIn = (after: Cells) => Object.keys(after).find(id => after[id] !== (sent as Cells)[id])!;
const typeOver = (after: Cells, observed = 1) => send('planText', sent, after, observed, changedIn(after));

describe('an edit made before the promotion divided the parent cell', () => {
  it.each<[string, Cells, Cells]>([
    ['the neighbour typed into', { ...sent, cs1: 'Typed later' }, { ...divided, cs1: `${one}\n\nTyped later` }],
    ['the promoted sub-point typed into', { ...sent, cs0: 'Typed later' }, { ...divided, cs0: '\nBody zero\n\nTyped later' }],
    ['the route rewritten', { ...sent, c: embedded.replace('Route', 'New route') }, { ...divided, c: 'New route words\n\n' }],
  ])('keeps both edits without a question: %s', async (_name, after, expected) => {
    await seed();
    expect(await promote()).toMatchObject({ kind: 'acknowledged' });
    expect(await stored()).toEqual(divided);

    expect(await typeOver(after)).toMatchObject({ kind: 'acknowledged' });
    expect(await stored()).toEqual(expected);
  });

  // Nothing in the stored plan proves which sub-point that heading named, so the person decides.
  it.each<[string, Cells]>([
    ['the neighbour’s words rewritten inside the parent cell', { ...sent, c: embedded.replace('Body one', 'Better one') }],
    ['a group rewritten and the neighbour typed into', { ...sent, c: embedded.replace('Body zero', 'Better zero'), cs1: 'Typed later' }],
  ])('asks about words rewritten inside the parent cell: %s', async (_name, after) => {
    await seed();
    await promote();
    const saved = await stored();
    const answer = await typeOver(after);
    expect(answer).toMatchObject({ kind: 'conflict', conflicts: expect.arrayContaining([
      expect.objectContaining({ path: ['planText', 'c'], mine: { exists: true, value: after.c } })]) });
    expect(await stored()).toEqual(saved);
  });

  it('keeps the words of a plan still stored in its earlier section map', async () => {
    await seed({ plan: { introduction: { outline: '' }, main: { outline: '', outlinePoints: sent }, conclusion: { outline: '' } } });
    await promote();

    expect(await send('planText', undefined, { cs1: 'Typed later' }, 1, 'cs1')).toMatchObject({ kind: 'acknowledged' });
    expect(await stored()).toEqual({ ...divided, cs1: `${one}\n\nTyped later` });
  });

  it('adds the typed words after a later edit of the moved words', async () => {
    await seed();
    await promote();
    await send('planText', divided, { ...divided, cs1: '\nBody one, revised on the desk' }, 2, 'cs1');

    expect(await typeOver({ ...sent, cs1: 'Typed later' })).toMatchObject({ kind: 'acknowledged' });
    expect(await stored()).toEqual({ ...divided, cs1: '\nBody one, revised on the desk\n\nTyped later' });
  });

  it('finds the neighbour after the promotion was undone and when another point repeats its title', async () => {
    const repeated = { ...outline, conclusion: [{ id: 'e', text: 'E', subPoints: [{ id: 'es', text: 'Sub one', position: 1000 }] }] };
    await seed({ outline: json(repeated), planText: { ...sent, es: 'Other words' } });
    const moved = outdentSubPoint(repeated, 'cs0', 'main', 1);
    await send('outline', repeated, moved, 1);
    await send('outline', moved, repeated, 2);

    expect(await send('planText', { ...sent, es: 'Other words' }, { ...sent, es: 'Other words', cs1: 'Typed later' }, 1, 'cs1'))
      .toMatchObject({ kind: 'acknowledged' });
    expect(await stored()).toEqual({ ...divided, es: 'Other words', cs1: `${one}\n\nTyped later` });
  });
});

describe('an edit that still needs an answer', () => {
  const rewritten = { ...sent, c: embedded.replace('Body one', 'Phone words') };

  it('asks when both devices rewrote the same words, and each answer writes what it names', async () => {
    await seed();
    await promote();
    await send('planText', divided, { ...divided, cs1: '\nDesk words' }, 2, 'cs1');
    const desk = { ...divided, cs1: '\nDesk words' };

    const result = await typeOver(rewritten);
    expect(result).toMatchObject({ kind: 'conflict', conflicts: [{ path: ['planText', 'c'], mine: { value: rewritten.c }, theirs: { value: route } }] });
    expect(await stored()).toEqual(desk);

    // "Theirs" sends nothing. "Mine" sends the words the question showed, over the copy it was compared with.
    expect(await send('planText', desk, { ...desk, c: rewritten.c }, 3, 'c')).toMatchObject({ kind: 'acknowledged' });
    expect(await stored()).toEqual({ ...desk, c: rewritten.c });
  });

  it.each<[string, Cells, DocumentData]>([
    ['the neighbour already had its own words, so nothing was divided', { ...sent, cs1: 'Desk words' }, {}],
    ['the other device rewrote the parent without giving every sub-point its words', { ...sent, c: 'Route words', cs1: 'Desk words' }, {}],
    ['a sub-point was renamed after the division', { ...divided }, { outline: json({ ...promoted, main: promoted.main.map(point =>
      point.id === 'c' ? { ...point, subPoints: [{ ...point.subPoints![0], text: 'Renamed' }] } : point) }) }],
  ])('keeps asking when %s', async (_name, planText, value) => {
    await seed({ outline: json(promoted), planText, ...value });

    expect(await typeOver({ ...sent, cs1: 'Typed later' })).toMatchObject({ kind: 'conflict', conflicts: [{ path: ['planText', 'cs1'] }] });
    expect(await stored()).toEqual(planText);
  });

  it.each([
    ['added a heading of its own', `${embedded}\n\n### My heading\nWords`],
    ['added a reference that the divided cells would not share', `${embedded}\n\n[ref]: https://example.test`],
  ])('keeps asking when the edit %s', async (_name, c) => {
    await seed();
    await promote();

    expect(await typeOver({ ...sent, c })).toMatchObject({ kind: 'conflict', conflicts: [{ path: ['planText', 'c'] }] });
    expect(await stored()).toEqual(divided);
  });
});

describe('on real devices', () => {
  const editor = (device: WorldDevice) => device.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!;
  const type = (device: WorldDevice, cell: string, text: string) => device.run(async () => {
    const { checkpoint } = editor(device).getState();
    const shown = readPlanText(checkpoint.draft as unknown as Sermon)[cell] ?? '';
    await editor(device).editPlanCell(planCellOpening(checkpoint, cell, shown)!, text);
    await editor(device).savePlanCells([cell]);
  });

  /** The previous version saved the promotion without dividing the plan on the device. */
  async function previousVersionQueue(cell: string, text: string) {
    await seed();
    const device = await world.device('phone');
    await device.open(sermonRef);
    device.goOffline();
    await device.update(sermonRef, value => ({ ...value, outline: json(promoted) }));
    await device.save(sermonRef);
    expect(editor(device).getState().checkpoint.draft!.planText).toEqual(sent);
    await type(device, cell, text);
    await world.settle();
    await device.reload();
    await device.open(sermonRef);
    await device.goOnline();
    return device;
  }

  it.each<[string, string, string, Cells]>([
    ['the neighbour’s own cell', 'cs1', 'Typed later', { ...divided, cs1: `${one}\n\nTyped later` }],
    ['the parent cell', 'c', embedded.replace('Route', 'New route'), { ...divided, c: 'New route words\n\n' }],
  ])('the updated app delivers the previous version’s queue without a question: an edit of %s', async (_name, cell, text, expected) => {
    const device = await previousVersionQueue(cell, text);

    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(expected);
    expect((await world.snapshot(sermonRef)).value!.outline).toEqual(promoted);
    expect(readPlanText(device.shown(sermonRef).draft as unknown as Sermon)).toEqual(expected);
  });

  async function promotedWhileOffline(cell: string, text: string) {
    await seed();
    const phone = await world.device('phone'), desk = await world.device('desk');
    await phone.open(sermonRef);
    await desk.open(sermonRef);
    phone.goOffline();
    await type(phone, cell, text);
    await desk.save(sermonRef, value => ({ ...value, outline: json(promoted) }));
    expect(await stored()).toEqual(divided);
    return { phone, desk };
  }

  it('keeps an offline edit when another device promoted the sub-point first', async () => {
    const { phone } = await promotedWhileOffline('cs1', 'Typed later');
    await phone.goOnline();

    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual({ ...divided, cs1: `${one}\n\nTyped later` });
  });

  it.each([
    ['keepLocal', { ...divided, c: embedded.replace('Body one', 'Phone words'), cs1: '\nDesk words' }],
    ['acceptRemote', { ...divided, cs1: '\nDesk words' }],
  ] as const)('asks about words both devices rewrote and leaves the neighbour whole after %s', async (answer, expected) => {
    const { phone, desk } = await promotedWhileOffline('c', embedded.replace('Body one', 'Phone words'));
    await type(desk, 'cs1', '\nDesk words');
    await world.settle();
    await phone.goOnline();

    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'phone', kind: 'conflict', fields: ['planText.c'] })]);
    await phone.run(() => editor(phone)[answer]());
    await world.settle();
    // Keeping the card's words leaves them for the card's own save.
    if (answer === 'keepLocal') await phone.run(() => editor(phone).savePlanCells(['c']));
    await world.settle();
    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(expected);
  });
});

describe('a queued edit when the arrangement no longer identifies one set of cells', () => {
  it('does not append the same complete addition twice', async () => {
    await seed();
    await promote();
    const earlier = { ...sent, cs1: 'Typed later' };
    expect(await typeOver(earlier)).toMatchObject({ kind: 'acknowledged' });
    const once = await stored();
    await typeOver(earlier);
    expect(await stored()).toEqual(once);
  });

  it('does not redirect a paragraph to a new sub-point using the old heading', async () => {
    const changed = { ...promoted, main: promoted.main.map(point => point.id === 'c' ? {
      ...point, subPoints: [{ id: 'fresh', text: 'Sub one', position: 1000 }]
    } : point) };
    const cs1 = divided.cs1;
    await seed();
    expect(await promote()).toMatchObject({ kind: 'acknowledged' });
    expect(await send('outline', promoted, changed, 2)).toMatchObject({ kind: 'acknowledged' });
    const snapshot = await stored();
    expect(await send('planText', snapshot, { ...snapshot, fresh: cs1 }, 3, 'fresh')).toMatchObject({ kind: 'acknowledged' });
    const received = await typeOver({ ...sent, c: embedded.replace('Body one', 'Changed first draft') });
    expect((await stored()).fresh).toBe(cs1);
    expect(received.kind).toBe('conflict');
  });
});
