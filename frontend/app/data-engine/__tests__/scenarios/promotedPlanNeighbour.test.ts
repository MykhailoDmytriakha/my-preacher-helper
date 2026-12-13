/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue, type WorldDevice } from '@test-utils/deviceWorld';

import { planCellOpening } from '@/data-engine/sermonPlanCellSession';
import { processCommand } from '@/data-engine/server';
import { DataSession } from '@/data-engine/session';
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

  it.each(['both sent', 'second unsent', 'only unsent', 'different cards', 'clear after send'] as const)(
    'the previous tab keeps both edits after a promotion (%s)', async mode => {
      await seed();
      const phone = await world.device('phone');
      await phone.open(sermonRef);
      phone.goOffline();
      await phone.update(sermonRef, value => ({ ...value, outline: json(promoted) }), { autosave: false });
      await phone.save(sermonRef);
      expect(editor(phone).getState().checkpoint.draft!.planText).toEqual(sent);
      if (mode !== 'only unsent') await type(phone, mode === 'different cards' ? 'cs0' : 'cs1', 'Started');
      const terms = mode === 'clear after send' ? '' : mode === 'different cards' ? 'Added' : 'Started, then finished';
      if (mode === 'both sent') await type(phone, 'cs1', terms);
      else await phone.run(async () => {
        const session = editor(phone);
        const { checkpoint } = session.getState();
        const opening = readPlanText(checkpoint.draft as unknown as Sermon).cs1 ?? '';
        await session.editPlanCell(planCellOpening(checkpoint, 'cs1', opening)!, terms);
      });
      await world.settle();
      await phone.goOnline();
      if (mode !== 'both sent') {
        await phone.run(() => editor(phone).savePlanCells(['cs1']));
        await world.settle();
      }
      const expected = { ...divided, cs1: terms ? `${one}\n\n${terms}` : one, ...(mode === 'different cards' && { cs0: '\nBody zero\n\nStarted' }) };
      expect(await world.questions()).toEqual([]);
      expect(await stored()).toEqual(expected);
      expect(readPlanText(phone.shown(sermonRef).draft as unknown as Sermon)).toEqual(expected);
      await phone.reload();
      await phone.open(sermonRef);
      expect(readPlanText(phone.shown(sermonRef).draft as unknown as Sermon)).toEqual(expected);
    },
  );

  it('keeps a rewritten paragraph in the parent for an explicit decision', async () => {
    await seed();
    const phone = await world.device('phone');
    await phone.open(sermonRef);
    phone.goOffline();
    await phone.update(sermonRef, value => ({ ...value, outline: json(promoted) }), { autosave: false });
    await phone.save(sermonRef);
    const draft = embedded.replace('Body one', 'New private paragraph');
    await phone.run(async () => {
      const session = editor(phone);
      const { checkpoint } = session.getState();
      await session.editPlanCell(planCellOpening(checkpoint, 'c', embedded)!, draft);
    });
    await world.settle();
    await phone.goOnline();
    const current = editor(phone).getState().checkpoint;
    expect(current.conflicts).toEqual([expect.objectContaining({ path: ['planText', 'c'] })]);
    expect(current.planCellDrafts?.c?.text).toBe(draft);
    expect(await stored()).toEqual(divided);
  });

  it.each([true, false])('keeps identical headings together and a separately addressed card with its own ID (%s)', async separate => {
    const same = { ...outline, main: outline.main.map(point => point.id === 'c' ? { ...point,
      subPoints: point.subPoints!.map(sub => ({ ...sub, text: 'Same title' })) } : point) };
    const together = { c: embedded.replace(/Sub (?:zero|one)/g, 'Same title'), d: 'D words',
      ...(separate && { cs0: 'My addressed card' }) };
    await seed({ outline: json(same), planText: together });
    const moved = outdentSubPoint(same, 'cs0', 'main', 1);
    expect(await send('outline', same, moved, 1)).toMatchObject({ kind: 'acknowledged' });
    expect(await stored()).toEqual(together);
    expect(await send('outline', moved, same, 2)).toMatchObject({ kind: 'acknowledged' });
    expect(await stored()).toEqual(together);
  });

  it('saves the route and both cards individually after the promotion arrived', async () => {
    await seed();
    const phone = await world.device('phone');
    await phone.open(sermonRef);
    phone.goOffline();
    await phone.update(sermonRef, value => ({ ...value, outline: json(promoted) }), { autosave: false });
    await phone.save(sermonRef);
    const session = editor(phone);
    for (const [id, text] of [['cs0', 'My first paragraph'], ['cs1', 'My second paragraph'], ['c', embedded.replace('Route', 'New route')]]) {
      await phone.run(async () => {
        const { checkpoint } = session.getState();
        const shown = readPlanText(checkpoint.draft as unknown as Sermon)[id] ?? '';
        await session.editPlanCell(planCellOpening(checkpoint, id, shown)!, text);
      });
    }
    await world.settle();
    await phone.goOnline();
    expect(await stored()).toEqual(divided);
    const expected: Cells = { ...divided };
    for (const [id, text] of [['cs0', '\nBody zero\n\nMy first paragraph'], ['c', 'New route words\n\n'], ['cs1', one + '\n\nMy second paragraph']]) {
      expect(session.getState().checkpoint.planCellDrafts?.[id]?.text).toBe(text);
      await phone.run(() => session.savePlanCells([id]));
      await world.settle();
      expected[id] = text;
      expect(await stored()).toEqual(expected);
      expect(await world.questions()).toEqual([]);
    }
  });

  it.each(['rewrite', 'return', 'replay'] as const)('does not silently take a later phone %s for the receipt of the submitted card', async mode => {
    await seed();
    const session = new DataSession(await world.snapshot(sermonRef));
    const moved = { ...session.checkpoint().draft!, outline: json(promoted) };
    session.edit(moved);
    const promotion = await promote();
    session.registerCommit(promotion.operationId, session.checkpoint().editGeneration, moved);
    session.editPlanCell(planCellOpening(session.checkpoint(), 'cs1', '')!, 'Started');
    const addition = await typeOver({ ...sent, cs1: 'Started' });
    expect(addition.kind).toBe('acknowledged');
    session.registerCommit(addition.operationId, session.checkpoint().editGeneration, session.checkpoint().draft!);
    session.editPlanCell(planCellOpening(session.checkpoint(), 'cs1', 'Started')!, 'Started, then finished');
    session.accept(promotion);

    const delivered = await stored();
    const changed = { ...delivered, cs1: `${one}\n\nChanged later on the phone` };
    expect(await send('planText', delivered, changed, 3, 'cs1')).toMatchObject({ kind: 'acknowledged' });
    if (mode !== 'rewrite') expect(await send('planText', changed, delivered, 4, 'cs1')).toMatchObject({ kind: 'acknowledged' });
    const latest = await world.snapshot(sermonRef);
    if (mode === 'replay' && addition.kind === 'acknowledged') session.accept({ ...addition, snapshot: latest });
    else {
      session.observe(latest, { source: 'server' });
      session.accept(addition);
    }
    const checkpoint = session.checkpoint();
    const mine = `${one}\n\nStarted, then finished`;
    expect(checkpoint.planCellDrafts?.cs1?.text).toBe(mine);
    expect(checkpoint.conflicts).toEqual([expect.objectContaining({ path: ['planText', 'cs1'],
      mine: { exists: true, value: mine }, theirs: { exists: true, value: mode === 'rewrite' ? changed.cs1 : delivered.cs1 } })]);
    expect(session.prepare('wait-for-the-person', owner)).toBeNull();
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
