/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue, type WorldDevice } from '@test-utils/deviceWorld';

import { planCellOpening } from '@/data-engine/sermonPlanCellSession';
import { outdentSubPoint } from '@/utils/outlineDnd';
import { captureOutlinePointRemoval, restoreOutlinePoint, type RemovedOutlinePoint } from '@/utils/outlinePointRemoval';
import { liveNodeIds, readPlanText } from '@/utils/planTextStorage';
import { outlineWithoutPoint } from '@/utils/scratchPlacement';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import type { DataCommand, DocumentData, Json } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

/**
 * THE TEXT OF A POINT OF THE PLAN, WRITTEN ON TWO DEVICES IN TURN: the latest words stay, the words that gave way are in the history, and nobody is
 * asked while the moments are known. `a` has a sub-point `a1`, `b` is a point of its own.
 */
type Name = 'mac' | 'phone';
type Step = [Name, string, string, 'unsaved'?] | [Name, 'online' | 'offline' | 'another field' | 'removes b' | 'brings b back' | 'promotes a1' | 'reloads' | 'loses the next answer' | 'meets a sermon of an earlier server'];
const outline: SermonOutline = { introduction: [], main: [{ id: 'a', text: 'A', subPoints: [{ id: 'a1', text: 'A1', position: 1000 }, { id: 'a2', text: 'A2', position: 2000 }] }, { id: 'b', text: 'B' }], conclusion: [] };
const embedded = 'Route\n\n### A1\n\nBody one\n\n### A2\n\nBody two';
const cells = ['a', 'a1', 'b'], json = (value: unknown) => value as Json;
const words = (document: DocumentData | null) => { const text = readPlanText(document as unknown as Sermon); return Object.fromEntries(cells.map(id => [id, text[id] ?? ''])); };
type Conditions = { clocks?: boolean; moments?: boolean; page?: (command: DataCommand) => DataCommand; plan?: Record<string, string> };
let world: DeviceWorld;
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });

let moments = true;
const type = (device: WorldDevice, cell: string, text: string, save = true) => device.run(async () => {
  const editor = device.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!, { checkpoint } = editor.getState();
  await editor.editPlanCell(planCellOpening(checkpoint, cell, words(checkpoint.draft)[cell])!, text, undefined, undefined, moments ? device.clock.capture('owner') ?? null : undefined);
  if (save) await editor.savePlanCells([cell]);
});
/** «Create again» on the plan page: new words for every cell, put there at one moment. */
const rebuild = (device: WorldDevice, text: string) => device.run(async () => {
  const editor = device.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!, { checkpoint } = editor.getState(), time = device.clock.capture('owner') ?? null;
  const { checkpoint: staged } = await editor.stagePlanCells(cells.map(id => ({ opening: planCellOpening(checkpoint, id, words(checkpoint.draft)[id])!, text: `${text} ${id}`, time })));
  await editor.savePlanCells(cells, staged);
});
/** Nothing on the page is compared before this: the server puts the words in order. */
const saveTyped = (device: WorldDevice) => device.run(async () => {
  const editor = device.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!, { planCellDrafts, conflicts } = editor.getState().checkpoint;
  const typed = Object.keys(planCellDrafts ?? {}).filter(id => !conflicts.some(({ path }) => path[1] === id));
  if (typed.length) await editor.savePlanCells(typed);
  await world.settle();
});

const comparisons = (device: WorldDevice) => device.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!.getState().checkpoint.conflicts;

async function open({ clocks = true, moments: named = true, page, plan }: Conditions = {}) {
  moments = named;
  world = new DeviceWorld();
  await world.seed(sermonRef, { ...sermonValue(), outline: json(outline), ...(plan && { planText: plan }) });
  const devices = { mac: await world.device('mac'), phone: await world.device('phone') };
  for (const device of Object.values(devices)) {
    await device.open(sermonRef);
    if (!clocks) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  }
  const { transport } = devices.mac, send = transport.send.bind(transport);
  if (page) transport.send = command => send(page(command));
  return devices;
}

async function play(devices: Record<Name, WorldDevice>, steps: readonly Step[]) {
  const removals: Partial<Record<Name, RemovedOutlinePoint>> = {}, latest = words((await world.snapshot(sermonRef)).value);
  let known = !steps.some(([, what]) => what === 'meets a sermon of an earlier server');
  for (const [name, where, typed, unsaved] of steps) {
    const device = devices[name], whole = words(device.shown(sermonRef).draft).a, parts = whole.indexOf('### ');
    // The words of `a` before its first sub-point, and inside its last one while the text still holds them.
    const [what, text] = where === 'route' ? ['a', `${typed}\n\n${parts < 0 ? '' : whole.slice(parts)}`]
      : where === 'body' ? ['a', parts < 0 ? whole : whole.replace(/Body two.*$/, `Body two ${typed}`)] : [where, typed];
    const editor = device.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!;
    if (what === 'online') await device.goOnline();
    else if (what === 'offline') device.goOffline();
    else if (what === 'rebuilds') {
      for (const id of cells) latest[id] = `${text} ${id}`;
      known &&= device.clock.capture('owner') !== undefined;
      await rebuild(device, text!).catch((error: object) => { throw Object.assign(error, { known }); });
    } else if (what === 'reloads') { await saveTyped(device); await device.reload(); await device.open(sermonRef); }
    else if (what === 'loses the next answer') {
      const { transport } = device, send = transport.send;
      transport.send = async command => { transport.send = send; await send(command); throw Object.assign(new Error('The answer is lost'), { code: 'unavailable' }); };
    } else if (what === 'meets a sermon of an earlier server') {
      // That server kept which words left a cell (`sermonTextReturn`), and no moment of any edit of it.
      const path = `${sermonRef.collection}/${sermonRef.id}`, { _dataEngine: proofs, ...sermon } = world.server.documents.get(path)!, { planCellProofs: _cells, ...earlier } = proofs as DocumentData;
      world.server.documents.set(path, { ...sermon, _dataEngine: earlier });
    } else if (what === 'another field') await device.run(() => editor.commit(sermon => ({ ...sermon!, verse: `Words at ${world.now}` }), { kind: 'document-metadata', time: device.clock.capture('owner') ?? null }));
    else if (what === 'removes b') await device.run(async () => {
      removals[name] = captureOutlinePointRemoval(device.shown(sermonRef).draft as unknown as Sermon, 'b')!;
      await editor.commit(sermon => replaceSermonOutline(sermon as unknown as Sermon, outlineWithoutPoint((sermon as unknown as Sermon).outline, 'b')) as unknown as DocumentData);
    });
    else if (what === 'brings b back') await device.run(() => editor.commit(sermon => (restoreOutlinePoint(sermon as unknown as Sermon, removals[name]!) ?? sermon) as unknown as DocumentData,
      { kind: 'sermon-plan-text', openings: {}, undoWords: removals[name]!.planText, time: device.clock.capture('owner') ?? null }));
    else if (what === 'promotes a1') await device.save(sermonRef, sermon => ({ ...sermon!, outline: json(outdentSubPoint(outline, 'a1', 'main', 1)) }));
    else if (words(device.shown(sermonRef).draft)[what] !== text && liveNodeIds((device.shown(sermonRef).draft as unknown as Sermon).outline).has(what)) {
      latest[what] = text!;
      known &&= device.clock.capture('owner') !== undefined;
      await type(device, what, text!, !unsaved).catch((error: object) => { throw Object.assign(error, { known }); });
    }
    await world.settle();
    if (what !== 'online' && what !== 'offline') await world.advance(65_000);
  }
  for (const device of Object.values(devices)) { await device.goOnline(); await world.settle(); }
  for (const device of Object.values(devices)) { await device.refresh(sermonRef); await saveTyped(device); }
  // A lost answer is asked for again after a pause, so the pages are looked at once more after it.
  await world.advance(30_000);
  for (const device of [...Object.values(devices), ...Object.values(devices)]) { await device.refresh(sermonRef); await world.settle(); }
  const stored = (await world.snapshot(sermonRef)).value!;
  return { latest, known, stored: words(stored), outline: stored.outline as unknown as SermonOutline, raw: stored.planText as Record<string, string>, shown: Object.values(devices).map(device => words(device.shown(sermonRef).draft)),
    questions: (await world.questions()).map(({ device, fields }) => `${device}: ${fields}`), history: JSON.stringify(world.history(sermonRef)) };
}

const plan = { a: 'A0', b: 'B0' };
it.each<[string, Step[], Record<string, string>, string[]]>([
  ['the later words arrive first', [['mac', 'offline'], ['mac', 'b', 'early'], ['phone', 'b', 'late']], { a: 'A0', a1: '', b: 'late' }, ['early']],
  ['the later words arrive last', [['mac', 'offline'], ['phone', 'b', 'early'], ['mac', 'b', 'late']], { a: 'A0', a1: '', b: 'late' }, ['early']],
  ['another field saved first', [['mac', 'another field'], ['mac', 'offline'], ['phone', 'another field'], ['mac', 'b', 'one'], ['mac', 'a', 'two'], ['phone', 'b', 'late'], ['mac', 'a1', 'three']],
    { a: 'two', a1: 'three', b: 'late' }, ['one']],
  ['the first words of both devices in a plan without any text', [['mac', 'offline'], ['mac', 'a1', 'early'], ['phone', 'b', 'mine'], ['phone', 'a1', 'late']], { a: '', a1: 'late', b: 'mine' }, ['early']],
  ['words typed back to nothing later, in a plan without any text', [['phone', 'offline'], ['phone', 'a1', 'mine'], ['phone', 'b', 'one'], ['mac', 'b', 'early'], ['phone', 'b', '']],
    { a: '', a1: 'mine', b: '' }, ['early']],
  ['a cell emptied again before another field is saved, in a plan without any text', [['mac', 'offline'], ['phone', 'offline'], ['phone', 'b', 'one'], ['phone', 'b', ''], ['phone', 'another field'], ['mac', 'b', 'late']],
    { a: '', a1: '', b: 'late' }, []],
  ['a cell emptied later on the other device, and the sermon edited after that', [['mac', 'offline'], ['mac', 'b', 'early'], ['phone', 'b', ''], ['phone', 'another field'], ['phone', 'another field']], { a: 'A0', a1: '', b: '' }, ['early']],
  ['words put back later on the other device', [['mac', 'offline'], ['mac', 'b', 'early'], ['phone', 'b', 'between'], ['phone', 'b', 'B0']], { a: 'A0', a1: '', b: 'B0' }, ['early']],
  ['the page is reloaded before the early words are delivered', [['mac', 'offline'], ['mac', 'b', 'early'], ['mac', 'reloads'], ['phone', 'b', 'late']], { a: 'A0', a1: '', b: 'late' }, ['early']],
  ['the answer to the early words is lost, and the page is reloaded', [['mac', 'loses the next answer'], ['mac', 'b', 'early'], ['mac', 'reloads'], ['mac', 'offline'], ['phone', 'b', 'late']], { a: 'A0', a1: '', b: 'late' }, []],
  ['the answer to the late words is lost', [['mac', 'offline'], ['mac', 'b', 'early'], ['phone', 'loses the next answer'], ['phone', 'b', 'late']], { a: 'A0', a1: '', b: 'late' }, ['early']],
  ['words typed early and saved only after the later ones', [['mac', 'offline'], ['mac', 'b', 'early', 'unsaved'], ['mac', 'a', 'beside'], ['phone', 'b', 'late'], ['mac', 'online']], { a: 'beside', a1: '', b: 'late' }, ['early']],
  ['unsaved words older than a foreign write, after an own Save that came later', [['mac', 'offline'], ['mac', 'b', 'early', 'unsaved'], ['mac', 'another field'], ['mac', 'another field'], ['phone', 'b', 'late'], ['mac', 'online']],
    { a: 'A0', a1: '', b: 'late' }, ['early']],
  ['words typed on before they are saved', [['mac', 'offline'], ['mac', 'b', 'early', 'unsaved'], ['phone', 'b', 'between'], ['mac', 'online'], ['mac', 'b', 'late', 'unsaved']], { a: 'A0', a1: '', b: 'late' }, ['between']],
  ['the plan is created again, and one point is written later elsewhere', [['mac', 'offline'], ['mac', 'rebuilds', 'new'], ['phone', 'b', 'late']], { a: 'new a', a1: 'new a1', b: 'late' }, ['new b']],
  ['the plan is created again later than a point was written elsewhere', [['mac', 'offline'], ['phone', 'b', 'early'], ['mac', 'rebuilds', 'new']], { a: 'new a', a1: 'new a1', b: 'new b' }, ['early']],
  ['a page that typed and emptied a cell still follows the other device', [['mac', 'offline'], ['phone', 'offline'], ['mac', 'a1', 'one'], ['mac', 'a1', ''], ['mac', 'online'], ['phone', 'b', 'late']],
    { a: 'A0', a1: '', b: 'late' }, []],
  ['a cell emptied later', [['mac', 'offline'], ['phone', 'b', 'early'], ['mac', 'b', '']], { a: 'A0', a1: '', b: '' }, ['early']],
  ['a cell of a sermon edited elsewhere meanwhile', [['mac', 'offline'], ['mac', 'b', 'early'], ['phone', 'another field'], ['phone', 'another field'], ['mac', 'online'], ['mac', 'offline'], ['phone', 'offline'],
    ['phone', 'b', 'middle'], ['mac', 'b', 'late'], ['mac', 'online']], { a: 'A0', a1: '', b: 'late' }, ['middle']],
])('%s: the latest words stay, the others are in the history', async (name, steps, expected, kept) => {
  const result = await play(await open({ plan: name.includes('without any text') ? undefined : plan }), steps);
  expect(result).toMatchObject({ stored: expected, shown: [expected, expected], questions: [] });
  for (const text of kept) expect(result.history).toContain(text);
});

it.each([true, false])('words typed on before a lost answer is asked for again follow the own words (clocks known: %s)', async clocks => {
  const steps: Step[] = [['mac', 'offline'], ['mac', 'loses the next answer'], ['mac', 'a', 'one'], ['phone', 'a1', 'other'], ['mac', 'online'], ['mac', 'a', 'two']], expected = { a: 'two', a1: 'other', b: 'B0' };
  expect(await play(await open({ clocks, plan }), steps)).toMatchObject({ stored: expected, shown: [expected, expected], questions: [] });
});

it.each([true, false].flatMap(clocks => [1, 2, 3, 4].map(answer => [clocks, answer] as const)))(
  'words typed while the own queue is on its way follow the own words (clocks known: %s, after answer %s)', async (clocks, answer) => {
    const devices = await open({ clocks, plan }), { mac } = devices, send = mac.transport.send.bind(mac.transport);
    await play(devices, [['mac', 'another field']]);
    mac.goOffline();
    for (const text of ['one', 'two', 'three', 'four']) { await type(mac, 'b', text); await world.advance(1_500); }
    let sent = 0, typed: Promise<void> | undefined;
    const compared: unknown[] = [];
    mac.transport.send = async command => {
      compared.push(...comparisons(mac));
      const result = await send(command);
      sent += 1;
      if (sent === answer) { typed = type(mac, 'b', 'five'); for (let turn = 0; turn < 200; turn += 1) await Promise.resolve(); }
      return result;
    };
    const result = await play(devices, [['mac', 'online']]);
    await expect(typed).resolves.toBeUndefined();
    expect(result).toMatchObject({ stored: { b: 'five' }, shown: [{ b: 'five' }, { b: 'five' }], questions: [] });
    expect(compared).toEqual([]);
  });

// The server cannot order words without a moment, so it has to know that the person saw what his own Save had put there.
it.each([true, false].flatMap(clocks => ([['one'], ['']] as const).map(([saved]) => [clocks, saved] as const)))(
  'words typed over an own Save while the sermon is edited elsewhere follow the own words (clocks known: %s, saved: "%s")', async (clocks, saved) => {
    const result = await play(await open({ clocks, plan }), [['mac', 'offline'], ['mac', 'b', saved], ['phone', 'another field'], ['mac', 'b', 'two', 'unsaved'], ['mac', 'online']]);
    expect(result).toMatchObject({ stored: { b: 'two' }, shown: [{ b: 'two' }, { b: 'two' }], questions: [] });
  });

// Equal words do not say whose they are: the phone wrote the same ones later, and the draft typed before that must not win over them.
it.each(['same', ''])('keeps the same words written later on the other device over an earlier unsaved draft (%j)', async saved => {
  const steps: Step[] = [['mac', 'offline'], ['mac', 'b', saved], ['mac', 'b', 'earlier draft', 'unsaved'], ['phone', 'b', saved], ['mac', 'online']];
  const result = await play(await open({ plan }), steps);
  expect(result).toMatchObject({ stored: { b: saved }, shown: [{ b: saved }, { b: saved }], questions: [] });
  expect(result.history).toContain('earlier draft');
  world.dispose();
  // Nobody knows the order without the clocks: the person is asked, and nothing is written over.
  expect(await play(await open({ clocks: false, plan }), steps)).toMatchObject({ stored: { b: saved }, questions: ['mac: planText.b'] });
});

// A page opened before the update names the version it saw, and no moment.
const olderPage = (command: DataCommand) => Object.fromEntries(Object.entries(command).filter(([key]) => key !== 'planCellActions')) as DataCommand;
it('shows no comparison while the own later words are still on their way', async () => {
  const devices = await open({ plan }), { mac } = devices, send = mac.transport.send.bind(mac.transport), compared: unknown[] = [];
  mac.transport.send = async command => { compared.push(comparisons(mac)); return send(command); };
  const result = await play(devices, [['mac', 'offline'], ['mac', 'b', 'one'], ['phone', 'b', 'early'], ['mac', 'b', 'two'], ['mac', 'b', 'late']]);
  expect(result).toMatchObject({ stored: { b: 'late' }, questions: [] });
  expect(compared).toEqual([[], [], []]);
});

it.each<[string, Step[], string]>([
  ['nobody touched the part', [['mac', 'offline'], ['phone', 'promotes a1'], ['mac', 'a1', 'mine']], '\nBody one\n\nmine'],
  ['after another Save of this device', [['mac', 'offline'], ['phone', 'promotes a1'], ['mac', 'b', 'beside'], ['mac', 'a1', 'mine']], '\nBody one\n\nmine'],
  ['the other device wrote in the part', [['mac', 'offline'], ['phone', 'promotes a1'], ['phone', 'a1', 'Theirs'], ['mac', 'a1', 'mine']], 'Theirs\n\nmine'],
])('words typed into an empty sub-point follow the part another device put there: %s', async (_name, steps, a1) => {
  expect(await play(await open({ plan: { a: embedded, b: 'B0' } }), steps)).toMatchObject({ raw: { a: 'Route\n\n', a1, a2: '\nBody two' }, shown: [{ a1 }, { a1 }], questions: [] });
});

it('keeps the parts of a text this device divided itself, when an earlier Save of it gives way', async () => {
  const steps: Step[] = [['mac', 'offline'], ['phone', 'offline'], ['phone', 'promotes a1'], ['phone', 'b', 'early'], ['mac', 'b', 'late'], ['phone', 'a', embedded.replace('Route', 'Mine')]];
  const expected = { a: 'Mine\n\n', a1: '\nBody one\n', b: 'late' };
  expect(await play(await open({ plan: { a: embedded, b: 'B0' } }), steps)).toMatchObject({ stored: expected, shown: [expected, expected], questions: [] });
});

it('asks where an earlier server kept no moment, and never brings early words back in silence', async () => {
  const returned: Step[] = [['mac', 'offline'], ['mac', 'b', 'early'], ['phone', 'b', 'between'], ['phone', 'b', 'B0'], ['phone', 'meets a sermon of an earlier server']];
  expect(await play(await open({ plan }), returned)).toMatchObject({ stored: { b: 'B0' }, questions: ['mac: planText.b'] });
  world.dispose();
  // A cell no words have left is the one the person saw, whoever wrote the sermon: an ordinary first edit asks nothing.
  const untouched: Step[] = [['mac', 'offline'], ['mac', 'b', 'mine'], ['phone', 'a', 'other'], ['phone', 'another field'], ['phone', 'meets a sermon of an earlier server']];
  expect(await play(await open({ plan }), untouched)).toMatchObject({ stored: { a: 'other', b: 'mine' }, questions: [] });
});

it.each([['this page', undefined], ['an older page', olderPage]])('asks without clocks about words that had left the cell and come back elsewhere, whatever the own queue saved before (%s)', async (_name, page) => {
  const steps: Step[] = [['mac', 'offline'], ['mac', 'another field'], ['mac', 'another field'], ['mac', 'b', 'mine'], ['phone', 'b', 'between'], ['phone', 'b', 'B0']];
  expect(await play(await open({ plan, clocks: false, page }), steps)).toMatchObject({ stored: { b: 'B0' }, questions: ['mac: planText.b'] });
});

it('keeps the moment of the words a person chose', async () => {
  const devices = await open({ plan }), { mac, phone } = devices, third = await world.device('third');
  await third.open(sermonRef);
  mac.goOffline(); third.goOffline();
  jest.spyOn(phone.clock, 'capture').mockReturnValue(undefined);
  await type(phone, 'b', 'of an unknown moment');
  await type(third, 'b', 'early');
  await world.advance(65_000);
  expect(await play(devices, [['mac', 'b', 'late']])).toMatchObject({ questions: ['mac: planText.b'] });
  const editor = mac.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!;
  await mac.run(async () => { await editor.keepLocal(); await editor.savePlanCells(['b']); });
  await world.settle();
  await third.goOnline();
  await world.settle();
  expect(await play(devices, [])).toMatchObject({ stored: { b: 'late' }, questions: [] });
});

it('an older page is asked about, once', async () => {
  const devices = await open({ plan, page: olderPage });
  const asked = await play(devices, [['mac', 'offline'], ['mac', 'b', 'early'], ['phone', 'b', 'late']]);
  expect(asked).toMatchObject({ stored: { b: 'late' }, questions: ['mac: planText.b'] });
  const editor = devices.mac.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!;
  await devices.mac.run(async () => { await editor.keepLocal(); await editor.savePlanCells(['b']); });
  expect(await play(devices, [])).toMatchObject({ stored: { b: 'early' }, shown: [{ b: 'early' }, { b: 'early' }], questions: [] });
});

it('words over an edit of an older page ask once, for its moment is not known', async () => {
  const devices = await open({ plan, page: olderPage });
  const result = await play(devices, [['phone', 'offline'], ['mac', 'b', 'from the older page'], ['phone', 'b', 'late']]);
  expect(result).toMatchObject({ stored: { b: 'from the older page' }, questions: ['phone: planText.b'] });
});

// A removal knows only the words the person saw, and a divided text is laid over its parts by the merge. The moment changes nothing in either.
it.each<[string, Step[], Record<string, string>]>([
  ['a point removed before the late words came', [['mac', 'offline'], ['mac', 'b', 'mine'], ['phone', 'removes b']], plan],
  ['a point removed over words it did not see', [['phone', 'offline'], ['mac', 'b', 'mine'], ['phone', 'removes b']], plan],
  ['a sub-point promoted out of the text being edited', [['mac', 'offline'], ['mac', 'a', `${embedded}, longer`], ['phone', 'promotes a1']], { a: embedded, b: 'B0' }],
  ['a sub-point promoted out of a text whose opening words are edited', [['mac', 'offline'], ['mac', 'a', embedded.replace('Route', 'Route, longer')], ['phone', 'promotes a1']], { a: embedded, b: 'B0' }],
  ['new words inside a sub-point, after the rest of the divided text was written elsewhere', [['mac', 'offline'], ['phone', 'promotes a1'], ['phone', 'a', 'Phone\n\n'], ['mac', 'a', `${embedded}, longer`]], { a: embedded, b: 'B0' }],
])('%s: the same as without a moment', async (_name, steps, opening) => {
  const timed = await play(await open({ plan: opening }), steps);
  world.dispose();
  const plain = await play(await open({ plan: opening, page: olderPage }), steps);
  expect({ raw: timed.raw, questions: timed.questions, shown: timed.shown }).toEqual({ raw: plain.raw, questions: plain.questions, shown: plain.shown });
  expect(JSON.stringify([timed.raw, timed.shown])).toMatch(/mine|longer/);
});

/** `wasAndIsWhole`: a text that holds its sub-points, and the parts it is divided into, go the way they went before the moments. */
describe('a text that holds its sub-points ends the same as without moments', () => {
  const away: Step = ['mac', 'offline'], divides: Step = ['phone', 'promotes a1'], back: Step = ['mac', 'online'];
  const ends = async (steps: readonly Step[], named: boolean) => {
    const { raw, shown, questions } = await play(await open({ plan: { a: embedded, b: 'B0' }, moments: named }), steps);
    world.dispose();
    return { steps, raw, shown, questions };
  };
  it.each<[string, Step[]]>([
    ['nobody divides it', [away, ['mac', 'route', 'Mac'], ['phone', 'route', 'Phone']]],
    ['the words before the sub-points, divided elsewhere', [away, divides, ['phone', 'route', 'Phone'], ['mac', 'route', 'Mac']]],
    ['words inside a sub-point', [away, divides, ['phone', 'route', 'Phone'], ['mac', 'body', 'Mac']]],
    ['the second Save of the device', [away, divides, ['mac', 'b', 'beside'], ['phone', 'route', 'Phone'], ['mac', 'route', 'Mac']]],
    ['unsaved words before the sub-points', [away, ['mac', 'route', 'Mac', 'unsaved'], divides, ['phone', 'route', 'Phone'], back]],
    ['unsaved words inside a sub-point', [away, divides, ['phone', 'route', 'Phone'], ['mac', 'body', 'Mac', 'unsaved'], back]],
    ['unsaved words inside a sub-point, another Save before them', [away, divides, ['phone', 'route', 'Phone'], ['mac', 'another field'], ['mac', 'body', 'Mac', 'unsaved'], back]],
    ['unsaved words inside a sub-point, divided by the same device', [away, ['mac', 'promotes a1'], ['mac', 'body', 'Mac', 'unsaved'], back]],
    ['words in an empty sub-point', [away, divides, ['phone', 'a1', 'Theirs'], ['mac', 'a1', 'mine']]],
  ])('%s', async (_name, steps) => {
    const end = await ends(steps, true);
    expect(end).toEqual(await ends(steps, false));
    // Its words never stand whole beside their own parts.
    expect(Object.values(end.raw).join('\n').match(/Body two/g)).toHaveLength(1);
  });

  it('in random queues', async () => {
    for (const { steps } of queues(Number(process.env.PLAN_N ?? 8), 'divided')) {
      const end = await ends(steps, true);
      expect(end).toEqual(await ends(steps, false));
      expect(Object.values(end.raw).join('\n').match(/Body two/g) ?? []).toHaveLength(1);
    }
  }, 900_000);
});

it('leaves unsaved words of a removed point to a question', async () => {
  const removed = await play(await open({ plan }), [['mac', 'offline'], ['mac', 'b', 'mine', 'unsaved'], ['mac', 'a', 'beside'], ['phone', 'removes b'], ['mac', 'online']]);
  expect(removed).toMatchObject({ raw: { a: 'beside', b: '' }, shown: [{ b: 'mine' }, { b: '' }], questions: ['mac: planText.b'] });
});

it('keeps a question the server asked while the person types on and the sermon changes elsewhere', async () => {
  const devices = await open({ plan }), { mac, phone } = devices, compared = () => comparisons(mac).map(({ path, mine, theirs }) => [path[1], mine.value, theirs.value]);
  jest.spyOn(phone.clock, 'capture').mockReturnValue(undefined);
  expect(await play(devices, [['mac', 'offline'], ['mac', 'b', 'mine'], ['phone', 'b', 'theirs']])).toMatchObject({ questions: ['mac: planText.b'] });
  expect(compared()).toEqual([['b', 'mine', 'theirs']]);
  await type(mac, 'b', 'mine, typed on', false);
  await world.settle();
  expect(compared()).toEqual([['b', 'mine, typed on', 'theirs']]);
  await phone.save(sermonRef, sermon => ({ ...sermon!, verse: 'Words of the phone' }));
  await mac.refresh(sermonRef);
  expect(compared()).toEqual([['b', 'mine, typed on', 'theirs']]);
});

it('compares words that were typed over a text nobody can name, even after they have a moment', async () => {
  const devices = await open({ plan }), { mac } = devices, editor = mac.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!;
  mac.goOffline();
  await mac.run(() => editor.editUnverifiedPlanCell!('b', 'mine', 'a text nobody can name'));
  await type(mac, 'b', 'mine, typed on', false).catch(() => undefined);
  await world.settle();
  expect(editor.getState().checkpoint.planCellDrafts!.b).toMatchObject({ unverified: true, text: 'mine, typed on' });
  expect(comparisons(mac)).toHaveLength(1);
});

describe('«Undo» of a removed point brings its words back with their own moment', () => {
  const away: Step = ['mac', 'offline'], back: Step = ['mac', 'online'], mine: Step = ['mac', 'b', 'mine'], late: Step = ['phone', 'b', 'late'], removes: Step = ['phone', 'removes b'], undoes: Step = ['phone', 'brings b back'];
  it.each<[string, Step[], string, string[]]>([
    ['typing after Undo and a verse change while offline', [['phone', 'offline'], removes, undoes, ['phone', 'another field'], late, ['phone', 'online']], 'late', []],
    ['typed between the two', [away, removes, mine, undoes, back], 'mine', []],
    ['typed before both', [away, mine, removes, undoes, back], 'mine', []],
    ['typed before both, the sermon edited often', [['phone', 'another field'], away, ['phone', 'another field'], mine, ['phone', 'another field'], removes, ['phone', 'another field'], undoes, back], 'mine', []],
    ['the removed words are the later ones', [away, mine, late, removes, ['phone', 'another field'], undoes, back], 'late', ['mine']],
    ['typed after both, without seeing them', [away, late, removes, undoes, mine, back], 'mine', ['late']],
    ['typed on where the point came back', [away, mine, removes, undoes, ['phone', 'b', 'last'], back], 'last', ['mine']],
    ['delivered to the removed point before «Undo»', [away, removes, mine, back, undoes], 'mine', ['B0']],
    ['two Saves delivered to the removed point before «Undo»', [away, removes, ['mac', 'b', 'first'], mine, back, undoes], 'mine', ['B0']],
    ['delivered to the removed point, over words it had not seen', [away, late, removes, mine, back, undoes], 'mine', ['late']],
    ['the cell was emptied elsewhere before a second removal', [['phone', 'offline'], removes, undoes, removes, ['mac', 'b', ''], ['phone', 'online'], undoes], '', ['B0']],
    ['typed on after an offline «Undo», and later words are typed elsewhere', [['mac', 'another field'], away, ['phone', 'offline'], removes, undoes, ['phone', 'b', 'early'], mine], 'mine', ['early']],
    ['in a sermon of an earlier server, the point untouched since it was seen', [['phone', 'another field'], ['phone', 'meets a sermon of an earlier server'], away, ['phone', 'another field'], mine, removes, undoes, back], 'mine', []],
    ['all of it offline on the phone', [['phone', 'offline'], mine, late, removes, undoes], 'late', ['mine']],
  ])('%s', async (_name, steps, expected, kept) => {
    const result = await play(await open({ plan }), steps);
    expect(result).toMatchObject({ stored: { b: expected }, shown: [{ b: expected }, { b: expected }], questions: [] });
    expect(liveNodeIds(result.outline).has('b')).toBe(true);
    for (const text of kept) expect(result.history).toContain(text);
  });

  it('asks in a sermon of an earlier server, where the words had left the point and come back unseen', async () => {
    const steps: Step[] = [away, ['phone', 'b', 'between'], ['phone', 'b', 'B0'], ['phone', 'meets a sermon of an earlier server'], mine, removes, undoes, back];
    expect(await play(await open({ plan }), steps)).toMatchObject({ stored: { b: 'B0' }, questions: ['mac: planText.b'] });
  });
});

/** `rough`: pages are reloaded, answers are lost, and the sermon comes from an earlier server. `divided`: the phone divides the text of a point. `undo`: the phone removes a point and brings it back, on the page of the
 * structure, where no text is being typed. */
type Kind = 'plain' | 'rough' | 'undo' | 'divided';
function* queues(count: number, played: Kind): Generator<{ steps: Step[]; opening?: Record<string, string> }> {
  let seed = Number(process.env.PLAN_SEED ?? 5) + (played === 'rough' ? 1000 : 0), written = 0;
  const random = (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % below; };
  const cell = () => played === 'divided' ? ['route', 'route', 'body', 'a1'][random(4)] : cells[random(cells.length)], text = () => random(8) ? `words ${++written}` : '';
  const troubles = ['reloads', 'loses the next answer', 'reloads', 'loses the next answer', 'meets a sermon of an earlier server'] as const;
  for (let made = 0; made < count; made += 1) {
    // Half of the sittings begin with another field, or with a cell, saved and accepted before the network goes.
    const online = { mac: false, phone: random(2) === 0 }, steps: Step[] = [...(random(2) ? [['mac', 'another field'] as Step] : []), ...(random(3) ? [] : [['mac', cell(), text()] as Step]),
      ['mac', 'offline'], ...(online.phone ? [] : [['phone', 'offline'] as Step])];
    let removed = false, divided = false;
    for (let length = 4 + random(5); length > 0; length -= 1) {
      const name: Name = random(2) ? 'mac' : 'phone', kind = random(8);
      if (kind === 0 && played !== 'divided') steps.push([name, (online[name] = !online[name]) ? 'online' : 'offline']);
      else if (played === 'undo' && random(3) === 0) steps.push(['phone', (removed = !removed) ? 'removes b' : 'brings b back']);
      else if (played === 'divided' && !divided && random(3) === 0) steps.push(['phone', (divided = true) && 'promotes a1']);
      else if (played === 'rough' && random(3) === 0) steps.push([name, troubles[random(troubles.length)]]);
      else if (played === 'plain' && kind === 2) steps.push([name, 'rebuilds', `plan ${++written}`]);
      else steps.push(kind === 1 ? ['phone', 'another field'] : played === 'undo' || random(4) ? [name, cell(), text()] : [name, cell(), text(), 'unsaved']);
    }
    if (removed) steps.push(['phone', 'brings b back']);
    if (played === 'divided' && !divided) steps.push(['phone', 'promotes a1']);
    yield { steps, opening: random(3) ? plan : undefined };
  }
}

/** PLAN_N=200 PLAN_SEED=7 plays more. Where the order is not known a question is right, and typing on waits for the answer: words put there in silence have to be the right ones. */
it.each<[Kind, boolean]>([['plain', true], ['plain', false], ['rough', true], ['undo', true]])('keeps the latest words of every cell in random queues (%s, clocks: %s)', async (played, clocks) => {
  for (const { steps, opening } of queues(Number(process.env.PLAN_N ?? 6), played)) {
    const result = await play(await open({ plan: opening, clocks }), steps).catch((error: { code?: string; known?: boolean }) => {
      if (error.code !== 'resolve-version-first' || error.known) throw error;
      return undefined;
    });
    world.dispose();
    if (!result || (result.questions.length && !result.known)) continue;
    const { latest, stored, shown, questions } = result;
    expect({ steps, stored, shown, questions }).toEqual({ steps, stored: latest, shown: [latest, latest], questions: [] });
  }
}, 900_000);

describe('Undo offline while another device edits the sermon', () => {
  const away: Step = ['mac', 'offline'], back: Step = ['mac', 'online'];
  const remove: Step = ['mac', 'removes b'], undo: Step = ['mac', 'brings b back'];
  const draft: Step = ['mac', 'b', 'local words', 'unsaved'], other: Step = ['phone', 'another field'];
  const phone: Step = ['phone', 'b', 'phone words'];

  it.each<[string, Step[], string, string]>([
    ['a draft before removal', [draft, remove, other, ['mac', 'a', 'beside'], undo], 'local words', 'beside'],
    ['a draft after Undo', [remove, undo, other, draft], 'local words', 'A0'],
    ['the phone wrote last during removal', [draft, remove, phone, undo], 'phone words', 'A0'],
    ['the phone wrote last after Undo', [remove, undo, draft, phone], 'phone words', 'A0'],
    ['the laptop wrote last', [remove, phone, undo, draft], 'local words', 'A0'],
    ['a later clearing on the phone', [draft, remove, ['phone', 'b', ''], undo], '', 'A0'],
  ])('keeps the last words and their history for %s', async (_label, steps, b, a) => {
    const result = await play(await open({ plan }), [away, ...steps, back]);
    expect(result).toMatchObject({ stored: { a, b }, shown: [{ a, b }, { a, b }], questions: [] });
    if (b !== 'local words') expect(result.history).toContain('local words');
    else if (steps.includes(phone)) expect(result.history).toContain('phone words');
  });

  it.each<[string, Step[], string, boolean]>([
    ['another field before Undo', [draft, remove, other, undo], 'local words', false],
    ['another field after Undo', [remove, undo, other, draft], 'local words', false],
    ['the same point', [remove, undo, phone, draft], 'phone words', true],
    ['a return to the opening words', [remove, undo, phone, ['phone', 'b', 'B0'], draft], 'B0', true],
    ['an explicit clearing', [remove, undo, ['phone', 'b', ''], draft], '', true],
    ['a change to the point during removal', [draft, remove, phone, undo], 'phone words', true],
  ])('without a clock compares only changes to this point for %s', async (_label, steps, b, ask) => {
    const devices = await open({ plan });
    jest.spyOn(devices.mac.clock, 'capture').mockReturnValue(undefined);
    const result = await play(devices, [away, ...steps, back]);
    expect(result).toMatchObject({ stored: { b }, shown: [{ b: 'local words' }, { b }], questions: ask ? ['mac: planText.b'] : [] });
  });
});
