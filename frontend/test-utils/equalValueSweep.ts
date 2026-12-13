import { DeviceWorld, type WorldDevice } from './deviceWorld';
import { everyField, fieldResource, initial, openField, seedField, writeEdit, type Field } from './newDocumentFields';

import { equalValues, object } from '@/data-engine/fieldValues';

import type { DocumentData } from '@/data-engine/types';

/**
 * AN EQUAL VALUE IS NOT THE SAME ACTION, EVERY FIELD. One person, a Mac that works offline and a phone that works in turn.
 * The stored value can equal what the Mac saw, what the Mac wrote, or what the phone wrote earlier, and none of that says which
 * edit was last. With known times the latest edit stays and nobody is asked; without times (`clocks: false`) nobody is asked
 * about what an order proves, and nothing is replaced in silence. A value that is only equal to another is no proof of either.
 * Stories (`m` Mac offline, `p` phone; the number is the value written, 0 is the value the document opened with):
 *   return        p2 m1 m3 p0   the phone's return to the opening is the last edit, the Mac's two edits arrive after it
 *   returned-then-mac   p2 p0 m1      the phone changed and returned; the Mac's later edit must stay
 *   equal-other   m1 p1 p2      the phone repeats the Mac's value and then goes on
 *   equal-late    p1 p2 m1      the Mac repeats the phone's first value after the phone has gone on
 *   own-repeat    m1 p2 m2 m1   the Mac's queue goes back to a value it wrote itself before another device chose a value between
 * A field with two values writes 1 and 0 only: `p1 p0 m1`, `m1 p1 p0`, `m1 p1 m0 m1`, ... The default run plays `return`; EQUAL_SWEEP=1 plays all five.
 * EQUAL_SWEEP=1 prints the table; FIELD=<part of a name> narrows it; TRACE=1 prints the edits and the stored value of each play.
 */
type Step = `${'m' | 'p'}${number}`;
interface Story { name: string; steps: Step[]; two: Step[] }
const stories: Story[] = [
  { name: 'return', steps: ['p2', 'm1', 'm3', 'p0'], two: ['p1', 'm1', 'p0'] },
  { name: 'returned-then-mac', steps: ['p2', 'p0', 'm1'], two: ['p1', 'p0', 'm1'] },
  { name: 'equal-other', steps: ['m1', 'p1', 'p2'], two: ['m1', 'p1', 'p0'] },
  { name: 'equal-late', steps: ['p1', 'p2', 'm1'], two: ['p1', 'p0', 'm1'] },
  { name: 'own-repeat', steps: ['m1', 'p2', 'm2', 'm1'], two: ['m1', 'p1', 'm0', 'm1'] },
];

function holds(entry: unknown, value: unknown, keeps: Field['keeps']): boolean {
  if (keeps ? object(entry) && keeps(entry as DocumentData, value) : equalValues(entry, value)) return true;
  if (Array.isArray(entry)) return entry.some(item => holds(item, value, keeps));
  return object(entry) && Object.entries(entry).some(([key, item]) => !key.startsWith('winner') && key !== 'path' && holds(item, value, keeps));
}
async function seriesQuestions(device: WorldDevice): Promise<number> {
  return device.run(async () => {
    let asked = 0;
    for (const { scopeId } of await device.engine.listMembershipRecovery()) {
      if (['conflict', 'refused'].includes((await device.engine.membershipDelivery(scopeId)).phase)) asked += 1;
    }
    return asked;
  });
}

const right = 'right', asks = 'asks', lost = 'LATEST LOST', lostSilently = 'LATEST LOST SILENTLY', unordered = 'taken without an order, the other is kept';
const unorderedSilent = 'TAKEN WITHOUT AN ORDER, THE OTHER IS GONE', joined = 'both put together', forgotten = 'right, but the earlier is not in the history';

let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

async function play(source: Field, story: Story, clocks: boolean): Promise<string> {
  if (unseedable.has(source.name)) return right;
  const opened = source.opening ?? initial[source.collection];
  // The document opens on the value of index 0, so that a write of 0 is a return to what everybody saw.
  const field: Field = { ...source, opening: source.at(0)(opened) };
  const ref = fieldResource(field), opening = field.opening!;
  const twoValues = equalValues(field.read(field.at(2)(opening)), field.read(field.at(0)(opening)));
  const steps = twoValues ? story.two : story.steps;
  world = new DeviceWorld();
  await seedField(world, field);
  const devices = { m: await world.device('mac'), p: await world.device('phone') };
  for (const device of Object.values(devices)) {
    await openField(world, device, field);
    if (!clocks) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  }
  devices.m.goOffline();
  const shown: Record<'m' | 'p', unknown[]> = { m: [], p: [] };
  const edits: { name: 'm' | 'p'; value: unknown }[] = [];
  for (const step of steps) {
    const name = step[0] as 'm' | 'p', index = Number(step.slice(1)), device = devices[name];
    await writeEdit(device, device.editors.get(`${ref.collection}/${ref.id}`)!, field, index);
    await world.settle();
    const value = field.read(field.apart ? field.at(index)(opening) : device.shown(ref).draft!);
    // An edit that repeats what the device already shows changes nothing, so it is no action to rank.
    const before = shown[name].at(-1) ?? field.read(opening);
    shown[name].push(value);
    if (!equalValues(value, before)) edits.push({ name, value });
    await world.advance(65_000);
  }
  await devices.m.goOnline();
  await world.settle();
  for (const device of Object.values(devices)) { await device.refresh(ref); await world.settle(); }

  const stored = field.read((await world.snapshot(ref)).value!), history = world.history();
  const last = edits.at(-1)!;
  const inHistory = (value: unknown) => history.some(entry => holds(entry, value, field.keeps));
  if (process.env.TRACE) process.stdout.write('TRACE ' + JSON.stringify({ steps, edits, stored, clocks, history: world.history().length, questions: await world.questions() }) + '\n');
  if (field.ownRule === 'merges' || unions.has(field.name)) return right;
  const asked = (await world.questions()).length + await seriesQuestions(devices.m) + await seriesQuestions(devices.p);
  if (asked) return clocks ? asks : right;
  if (equalValues(stored, last.value)) {
    // What gave way: any edit of the other side whose value is not the stored one.
    const other = edits.findLast(edit => edit.name !== last.name), gaveWay = other && !equalValues(other.value, stored) ? [other.value] : [];
    // The opening value existed before everybody; a return to it gives nothing away that is not still known.
    const kept = gaveWay.every(value => equalValues(value, field.read(opening)) || shown[last.name].some(own => equalValues(own, value)) || inHistory(value));
    if (!clocks) return kept ? unordered : unorderedSilent;
    return kept ? right : forgotten;
  }
  return inHistory(last.value) ? lost : (stored !== undefined && edits.some(edit => equalValues(edit.value, stored)) ? lostSilently : joined);
}

/** Fields whose two devices' values are put together by design (lists that keep what either device added), so a value is not lost by being absent. */
const unions = new Set(['the key fragments of a thought', 'the repeated words', 'another wording of a question', 'the Scripture of a question', 'the Scripture of a basis',
  'the Scripture of a service step']);
/** A field whose value this table cannot write for the opening of the document: its own tests play it. */
const unseedable = new Set(['the goal of a sermon']);
type Known = { mode: 'clocks' | 'noclocks'; name: string; stories?: string[]; verdict: string; because: string };
const noTime = 'the command of this edit carries no time and no stamp, so only the stored value is compared';
const reviewed = 'a decision of the council changes only after a look at the recorded one: BUG-20261109-council-outcome-guard-gaps-without-proof';
const noPlace = 'no history keeps the place of a row';
const unclocked = 'without a clock the row policy of this field has no stamp to compare, so a return to the value the Mac saw looks unchanged: BUG-20261204-equal-value-is-taken-for-the-same-action-outside-row-text';
/** What each field does today where it is not `right`. A fix makes its line fail: take the line out. */
const known: Known[] = [
  { mode: 'clocks', name: 'the plan text of a point', verdict: asks, because: noTime },
  { mode: 'clocks', name: 'the outcome of a council section', verdict: asks, because: reviewed },
  { mode: 'clocks', name: 'the option a council accepted', verdict: asks, because: reviewed },
  ...['the group of a question', 'the order of the questions', 'the order of the thoughts of a point', 'the place of a sketch'].map((name): Known =>
    ({ mode: 'clocks', name, stories: ['return', 'equal-late'], verdict: forgotten, because: noPlace })),
  ...['a marker stroke in the Bible', 'a pencil line in the Bible', 'the day of a preaching date',
    'the planned day in the sermon card'].map((name): Known =>
    ({ mode: 'noclocks', name, stories: ['return'], verdict: lostSilently, because: unclocked })),
];
const knownFor = (mode: Known['mode'], name: string, story: string) =>
  known.find(item => item.mode === mode && item.name === name && (!item.stories || item.stories.includes(story)));
/**
 * The default run plays the story `return` for the fields that are not `right` today and one field of every family of rules (a row field with
 * a stamp, a document field, a list, a place, a switch, a date, a stroke). EQUAL_SWEEP=1 plays every field with five stories. The default run
 * does not play: the other members of a family, and the stories in which the phone repeats or the Mac repeats a value.
 */
const wideRun = Boolean(process.env.EQUAL_SWEEP);
const sampled = new Set(['the plan text of a point', 'the outcome of a council section', 'the option a council accepted', 'the group of a question',
  'the order of the questions', 'the order of the thoughts of a point', 'the place of a sketch', 'a marker stroke in the Bible', 'a pencil line in the Bible',
  'a Scripture reference of a note', 'the day of a preaching date', 'the planned day in the sermon card', 'the name of an own topic', 'the lock of a thought',
  'the status of a block', 'the duration of a step', 'the reminder mark of a service step', 'the order of the service steps', 'the title of a point',
  'the title of a template sub-point', 'the Scripture of a service step', 'the words of an exegetical point', 'the text of a thought', 'the title of a sermon',
  'the notes of a preaching date', 'the title of a prayer', 'the setting "language"', 'the colour of a tag', 'the title of a council section']);
const matching = everyField.filter(({ name }) => (wideRun || sampled.has(name)) && name.includes(process.env.FIELD ?? ''));
export function registerEqualValueSweep(part: number, parts: number) {
  const chosen = matching.filter((_, index) => index % parts === part);
  const sweep = Boolean(process.env.EQUAL_SWEEP);
  const pick = sweep ? stories : stories.slice(0, 1);

  describe.each(pick)('$name', story => {
    it.each(chosen.map(field => ({ field, name: field.name })))('$name, with clocks', async ({ field }) => {
      const verdict = await play(field, story, true);
      if (sweep) process.stdout.write(['clocks', field.collection, field.name, story.name, verdict].join('\t') + '\n');
      expect([field.name, verdict]).toEqual([field.name, knownFor('clocks', field.name, story.name)?.verdict ?? right]);
    });
    it.each(chosen.map(field => ({ field, name: field.name })))('$name, without clocks', async ({ field }) => {
      const verdict = await play(field, story, false);
      if (sweep) process.stdout.write(['noclocks', field.collection, field.name, story.name, verdict].join('\t') + '\n');
      const expected = knownFor('noclocks', field.name, story.name)?.verdict;
      if (expected) expect([field.name, verdict]).toEqual([field.name, expected]);
      else expect([field.name, [right, unordered, joined].includes(verdict) ? 'fine' : verdict]).toEqual([field.name, 'fine']);
    });
  });

  it('names a reason for every field that is not right, and plays every one of them', () => {
    const names = new Set(everyField.map(({ name }) => name));
    expect([...known.map(({ name }) => name), ...sampled].filter(name => !names.has(name))).toEqual([]);
    expect(known.map(({ name }) => name).filter(name => !sampled.has(name))).toEqual([]);
  });

}
