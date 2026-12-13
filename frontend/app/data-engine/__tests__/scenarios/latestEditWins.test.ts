/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { everyField, fieldResource, initial, openField, seedField, writeEdit, type Field } from '@test-utils/newDocumentFields';

import { equalValues, object } from '@/data-engine/fieldValues';
import { resourceFields } from '@/data-engine/resourceSchemas';

import type { DocumentData } from '@/data-engine/types';

/**
 * ONE PERSON, DEVICES IN TURN, EVERY FIELD. With clocks the latest edit stays, nobody is asked, and what gave way is in the history.
 * Every field plays one story: an edit on the Mac without a network, then one on the phone, then one more on the Mac, which comes online.
 * So an earlier edit arrives late, a later edit arrives late, and the device carries two edits of its own.
 * A field that does something else today is in `known`, with the reason. A stored field without a row is in `withoutRow`, with the reason.
 * EVERY_STORY=1 plays seven stories (several minutes) and prints the table; FIELD=<part of a name> narrows it.
 */
const right = 'right';
const asks = 'a needless question';
const forgotten = 'right, but the earlier is not in the history';
const joined = 'both put together';
const noTime = 'the command of this edit carries no time';
const reviewed = 'a decision of the council changes only after a look at the recorded one: BUG-20261109-council-outcome-guard-gaps-without-proof';
const known: Record<string, { verdict: string; because: string }> = {
  'the words of a sketch': { verdict: asks, because: noTime },
  'the old reminder of a point': { verdict: asks, because: noTime },
  'the old reminder of a sub-point': { verdict: asks, because: noTime },
  'the plan text of a point': { verdict: asks, because: noTime },
  'the key fragments of a thought': { verdict: asks, because: noTime },
  'the name of an own topic': { verdict: asks, because: noTime },
  'the passages of an own place': { verdict: asks, because: noTime },
  'the order of the groups of a theme': { verdict: asks, because: noTime },
  'the order of the bases of a theme': { verdict: asks, because: noTime },
  'the outcome of a council section': { verdict: asks, because: reviewed },
  'the option a council accepted': { verdict: asks, because: reviewed },
  'the order of the thoughts of a point': { verdict: forgotten, because: 'no history keeps the place of a card within its point' },
  'the place of a sketch': { verdict: forgotten, because: 'no history keeps the place of a sketch' },
  'the group of a question': { verdict: forgotten, because: 'no history keeps the place of a question' },
  'the order of the questions': { verdict: forgotten, because: 'no history keeps the place of a question' },
  'the repeated words': { verdict: joined, because: 'a list of words keeps what either device added' },
  'another wording of a question': { verdict: joined, because: 'a list of wordings keeps what either device added' },
  'the Scripture of a question': { verdict: joined, because: 'a list of references keeps what either device added' },
  'the Scripture of a basis': { verdict: joined, because: 'a list of references keeps what either device added' },
};

const identity = 'says which row or document this is', made = 'written once, when the row or the document is made';
const byServer = 'written by the server', byAi = 'written by a generation, not typed', noScreen = 'no screen changes it';
const derived = 'follows from another field', written = 'written together with a field that has a row';
/** Stored fields a person cannot edit in an existing document. A path covers everything inside it. */
const withoutRow: Record<string, Record<string, readonly string[]>> = {
  studyNoteShareLinks: { [byServer]: ['ownerId', 'noteId', 'token', 'viewCount', 'authorLanguage'] },
  sermons: {
    [identity]: ['thoughts.id', 'scratch.id', 'preachDates.id'],
    [made]: ['date', 'thoughts.date', 'scratch.createdAt', 'scratch.source', 'preachDates.createdAt'],
    [written]: ['thoughts.outlinePointId', 'thoughts.subPointId', 'thoughts.position', 'scratch.section', 'scratch.subPointId',
      'outline.main.subPoints.position', 'thoughtsBySection', 'seriesId', 'seriesPosition'],
    [byAi]: ['insights', 'draft', 'plan'],
    [byServer]: ['audioChunks', 'audioMetadata', 'audioSources'],
    [derived]: ['isPreached'],
    [noScreen]: ['outline.main.isReviewed', 'preparation.textContext.passage', 'preachDates.outcome'],
  },
  studyNotes: { [derived]: ['isDraft'], [written]: ['dictationSourceIds', 'recordingSourceIds'], [noScreen]: ['materialIds'] },
  studyMaterials: { [noScreen]: ['title', 'description', 'type', 'noteIds', 'sections'] },
  groups: {
    [identity]: ['templates.id', 'flow.templateId', 'meetingDates.id'],
    [made]: ['templates.type', 'templates.createdAt', 'meetingDates.createdAt'],
    [written]: ['templates.updatedAt', 'flow.order', 'seriesId', 'seriesPosition'],
    [noScreen]: ['templates.summary', 'templates.scriptureRefs', 'templates.questions', 'meetingDates.notes', 'meetingDates.outcome'],
  },
  series: { [identity]: ['items.type'], [derived]: ['theme', 'sermonIds', 'seriesKind'], [written]: ['items.position'],
    [noScreen]: ['items.plannedDate', 'items.completedAt', 'startDate', 'duration'] },
  prayerRequests: { [made]: ['updates'], [written]: ['answeredAt'], [noScreen]: ['categoryId'] },
  prayerCategories: { [noScreen]: ['name', 'color'] },
  serviceOrders: { [made]: ['catalogKey'], [noScreen]: ['summary'] },
  councils: {
    [identity]: ['topics.questions.id', 'topics.options.id'],
    [written]: ['status', 'topics.discussed', 'topics.resolution', 'topics.decision', 'topics.changes'],
    [made]: ['topics.carriedToCouncilId'],
  },
  planTemplates: { [written]: ['structure.main.subPoints.position'],
    [noScreen]: ['structure.main.isReviewed', 'structure.main.note', 'structure.main.subPoints.note'] },
  bibleMarks: { [identity]: ['bible', 'book'] },
  tags: { [identity]: ['name'], [made]: ['required'] },
  occasionPlaces: { [identity]: ['occasionId'], [written]: ['ref'] },
  occasionWords: { [made]: ['words', 'topics', 'source', 'asked', 'askedAt', 'target', 'replaces', 'clears'] },
  hardQuestionThemes: { [noScreen]: ['bases.label'] },
  hardQuestions: { [written]: ['themeId'] },
  users: { [byServer]: ['lastSeenAt', 'email', 'displayName'],
    [noScreen]: ['enablePrepMode', 'enableStructurePreview', 'enableGroups', 'preferredProviderId', 'preferredModelId'] },
};

type Step = 'mac' | 'phone';
interface Story { name: string; clocks: boolean; steps: Step[] }
const turns: Story = { name: 'one edit on each side of the other', clocks: true, steps: ['mac', 'phone', 'mac'] };
const moreStories: Story[] = [
  { name: 'the earlier edit arrives late', clocks: true, steps: ['mac', 'phone'] },
  { name: 'the later edit arrives late', clocks: true, steps: ['phone', 'mac'] },
  { name: 'two earlier edits arrive late', clocks: true, steps: ['mac', 'mac', 'phone'] },
  { name: 'two later edits arrive late', clocks: true, steps: ['phone', 'mac', 'mac'] },
  { name: 'no clocks, the earlier edit arrives late', clocks: false, steps: ['mac', 'phone'] },
  { name: 'no clocks, the later edit arrives late', clocks: false, steps: ['phone', 'mac'] },
];

/** The value somewhere in a history entry, outside what it says about the winner. */
function holds(entry: unknown, value: unknown, keeps: Field['keeps']): boolean {
  if (keeps ? object(entry) && keeps(entry as DocumentData, value) : equalValues(entry, value)) return true;
  if (Array.isArray(entry)) return entry.some(item => holds(item, value, keeps));
  return object(entry) && Object.entries(entry).some(([key, item]) => !key.startsWith('winner') && key !== 'path' && holds(item, value, keeps));
}

/** A series asks in its own window, not in the editor of a document. */
async function seriesQuestions(device: WorldDevice): Promise<number> {
  return device.run(async () => {
    let asked = 0;
    for (const { scopeId } of await device.engine.listMembershipRecovery()) {
      if (['conflict', 'refused'].includes((await device.engine.membershipDelivery(scopeId)).phase)) asked += 1;
    }
    return asked;
  });
}

let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

async function play(field: Field, { clocks, steps }: Story): Promise<string> {
  const ref = fieldResource(field), opening = field.opening ?? initial[field.collection];
  world = new DeviceWorld();
  await seedField(world, field);
  const devices = { mac: await world.device('mac'), phone: await world.device('phone') };
  for (const device of Object.values(devices)) {
    await openField(world, device, field);
    if (!clocks) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  }
  devices.mac.goOffline();
  // A field with two values is changed there and back, so that every edit is a real one and the devices end on different values.
  const twoValues = equalValues(field.read(field.at(2)(opening)), field.read(field.at(0)(opening)));
  const thereAndBack = twoValues && steps.filter(step => step === 'mac').length === 1;
  const shown: Record<Step, unknown[]> = { mac: [], phone: [] };
  const edits: { name: Step; value: unknown }[] = [];
  for (const name of steps) {
    const device = devices[name], turn = edits.filter(edit => edit.name === name).length;
    const values = !twoValues ? [name === 'phone' ? 2 : [1, 3][turn]] : thereAndBack && name === 'phone' ? [1, 2] : [turn % 2 ? 2 : 1];
    for (const index of values) {
      await writeEdit(device, device.editors.get(`${ref.collection}/${ref.id}`)!, field, index);
      await world.settle();
      shown[name].push(field.read(field.apart ? field.at(index)(opening) : device.shown(ref).draft!));
      await world.advance(1_500);
    }
    edits.push({ name, value: shown[name].at(-1) });
    await world.advance(65_000);
  }
  await devices.mac.goOnline();
  await world.settle();
  for (const device of Object.values(devices)) { await device.refresh(ref); await world.settle(); }

  const stored = field.read((await world.snapshot(ref)).value!), history = world.history();
  const winner = edits.at(-1)!, loser = edits.findLast(edit => edit.name !== winner.name)!;
  const inHistory = (value: unknown) => history.some(entry => holds(entry, value, field.keeps));
  // A value the later device had also written itself has not been lost by anybody.
  const kept = shown[winner.name].some(value => equalValues(value, loser.value)) || inHistory(loser.value);
  if ((await world.questions()).length + await seriesQuestions(devices.mac) + await seriesQuestions(devices.phone)) return clocks ? asks : right;
  if (equalValues(stored, winner.value)) {
    if (!clocks) return kept ? 'taken without an order, the other is kept' : 'TAKEN WITHOUT AN ORDER, THE OTHER IS GONE';
    const same = Object.values(devices).every(device => equalValues(field.read(device.shown(ref).draft!), stored));
    return (kept ? right : forgotten) + (same ? '' : ', a screen shows something else');
  }
  if (equalValues(stored, loser.value)) return inHistory(winner.value) ? 'THE EARLIER STAYS' : 'SILENT LOSS OF THE LATER';
  return joined;
}

const chosen = everyField.filter(({ name }) => name.includes(process.env.FIELD ?? ''));
it.each(chosen.map(field => ({ field, name: field.name })))('$name', async ({ field }) => {
  expect(await play(field, turns)).toBe(known[field.name]?.verdict ?? right);
});

if (process.env.EVERY_STORY) describe.each(moreStories)('$name', story => {
  it.each(chosen.map(field => ({ field, name: field.name })))('$name', async ({ field }) => {
    const verdict = await play(field, story);
    process.stdout.write([field.collection, field.name, story.name, verdict].join('\t') + '\n');
    if (verdict !== right && verdict !== known[field.name]?.verdict) expect([field.name, verdict]).toEqual([field.name, joined]);
  });
});

/** `outline.main.id:point.text` is the stored field `outline.main.text`; the three sections of a sermon are alike. */
const alike = (path: string) => path.split('.').filter(part => !part.includes(':')).join('.')
  .replace(/^(outline|structure|thoughtsBySection)\.(introduction|conclusion|ambiguous)\b/, '$1.main');
const inside = (leaf: string, path: string) => leaf === path || leaf.startsWith(`${path}.`);
it('gives every stored field a row, or a reason to have none', () => {
  const missing: string[] = [], stale: string[] = [];
  for (const [collection, leaves] of Object.entries(resourceFields())) {
    const rows = everyField.filter(field => field.collection === collection)
      .map(({ name, path }) => ({ path: alike(path), order: name.startsWith('the order of') }));
    const reasons = Object.values(withoutRow[collection] ?? {}).flat();
    for (const leaf of leaves.map(alike)) {
      // The order of a list is the place of its `id`s; what its rows hold needs rows of its own.
      const covered = rows.some(({ path, order }) => order ? leaf === `${path}.id` || leaf === path : inside(leaf, path) || inside(path, leaf));
      if (!covered && !['userId', 'createdAt', 'updatedAt'].includes(leaf) && !reasons.some(path => inside(leaf, alike(path)))) missing.push(`${collection}: ${leaf}`);
    }
    for (const path of reasons) if (!leaves.some(leaf => inside(alike(leaf), alike(path)))) stale.push(`${collection}: ${path}`);
  }
  const names = new Set(everyField.map(({ name }) => name));
  expect({ missing, stale, twice: everyField.length - names.size, unknown: Object.keys(known).filter(name => !names.has(name)) })
    .toEqual({ missing: [], stale: [], twice: 0, unknown: [] });
});
