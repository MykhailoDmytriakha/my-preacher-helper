import { DeviceWorld, type WorldDevice } from './deviceWorld';
import { displacedWords, initial, writeEdit, type Field } from './newDocumentFields';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * ONE PERSON, TWO DEVICES IN TURN. A story is the same for every field and for every way the edited place came to be, so
 * the outcome on a document the server has long known is the measure for all the others.
 */
export const storyDocument = ({ collection }: Field): ResourceRef => ({ collection, id: 'new-document' });

export async function write(world: DeviceWorld, device: WorldDevice, field: Field, index: number) {
  await writeEdit(device, device.editors.get(`${field.collection}/new-document`)!, field, index);
  await world.advance(1500);
}

/** The network is back for `commands` commands and gone again. `lost`: the last of them arrives, its answer does not. */
export async function deliver(world: DeviceWorld, device: WorldDevice, commands: number, lost = false) {
  if (!commands) return;
  const send = device.transport.send.bind(device.transport);
  let sent = 0;
  const network = jest.spyOn(device.transport, 'send').mockImplementation(async command => {
    if (sent === commands) throw new TypeError('Failed to fetch');
    sent += 1;
    const answer = await send(command);
    if (lost && sent === commands) throw new TypeError('Failed to fetch');
    return answer;
  });
  await device.goOnline();
  await world.settle();
  device.goOffline();
  network.mockRestore();
}

/** How the edited place came to be: long known to the server, or made by Saves that were still queued. */
export type Origin = 'known' | 'created' | 'created, its row added by the next Save' | 'known, its row added by a queued Save';

/** The same document before the row of this field was added. */
function beforeRow({ path }: Field, document: DocumentData): DocumentData {
  const [root] = path.split('.');
  if (root === 'topics' || root === 'flow' || root === 'preachDates') return { ...document, [root]: [] };
  if (root === 'templates') return { ...document, templates: [], flow: [] };
  const nowhere = { introduction: [], main: [], conclusion: [], ambiguous: [] };
  const alone = { ...document, ...(document.thoughts ? { thoughts: [], structure: nowhere, thoughtsBySection: nowhere } : {}) };
  if (root === 'thoughts') return alone;
  const outline = document[root] as DocumentData, [point, ...others] = outline.main as DocumentData[];
  return { ...alone, [root]: { ...outline, main: path.includes('subPoints') ? [{ ...point, subPoints: [] }, ...others] : others } };
}

export type Step = ['mac edits' | 'phone edits' | 'mac edits another field', number] | ['mac delivers' | 'mac delivers, the last answer is lost', number]
  | ['mac loses its clock' | 'mac reloads' | 'mac is online' | 'phone is offline' | 'phone is online'];
/** `mac delivers n`: the Saves that made the document and its row, if they were queued, and n edits. */
export async function play(field: Field, origin: Origin, steps: readonly Step[], other?: Field) {
  const world = new DeviceWorld();
  try {
    const ref = storyDocument(field), full = field.opening ?? initial[field.collection];
    const created = origin.startsWith('created'), added = origin.includes('row');
    const opening = added ? beforeRow(field, full) : full;
    if (!created) await world.seed(ref, opening);
    const mac = await world.device('mac');
    await mac.openList(field.collection);
    if (!created) await mac.open(ref);
    mac.goOffline();
    if (created) {
      await mac.open(ref, true);
      await mac.save(ref, () => opening);
    }
    if (added) { await world.advance(1500); await mac.save(ref, document => ({ ...document, ...full })); await world.advance(1500); }
    let phone: WorldDevice | undefined;
    const openPhone = async () => {
      if (!phone) { phone = await world.device('phone'); await phone.open(ref); }
      return phone;
    };
    const online = async (device: WorldDevice) => { await device.goOnline(); await world.settle(); await device.refresh(ref); };
    for (const [step, value = 0] of steps) {
      if (step === 'mac edits') await write(world, mac, field, value);
      else if (step === 'mac edits another field') await write(world, mac, other!, value);
      else if (step === 'phone edits') await write(world, await openPhone(), field, value);
      else if (step === 'mac is online') await online(mac);
      else if (step === 'phone is online') await online(phone!);
      else if (step === 'phone is offline') (await openPhone()).goOffline();
      else if (step === 'mac loses its clock') jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
      else if (step === 'mac reloads') { await mac.reload(); await mac.open(ref); }
      else await deliver(world, mac, value + Number(created) + Number(added), step !== 'mac delivers');
    }
    await world.settle();
    const document = (await world.snapshot(ref)).value!;
    return {
      stored: field.read(document),
      questions: await world.questions(),
      shown: field.read(mac.shown(ref).draft!),
      history: displacedWords(world, ref),
      unsent: mac.engine.getPending().map(entry => entry.state),
      // The field edited in between: what the server has and what the screen shows.
      ...(other && { beside: { stored: other.read(document), shown: other.read(mac.shown(ref).draft!) } }),
      expected: (index: number) => field.read(field.at(index)(document)),
    };
  } finally {
    world.dispose();
  }
}

/**
 * The story on a document the server has long known depends on the field and the steps alone, so one file plays it once for
 * every origin that is compared with it (`created`, `known, its row added by a queued Save`, ...). Nothing is left out: the same
 * result is compared every time, it is only not worked out again. A world is never shared: each play builds and disposes its own.
 */
const knownStories = new Map<string, ReturnType<typeof play>>();
const known = (field: Field, steps: readonly Step[], other?: Field) => {
  const key = JSON.stringify([field.collection, field.name, field.path, steps, other?.name]);
  let result = knownStories.get(key);
  if (!result) { result = play(field, 'known', steps, other); knownStories.set(key, result); }
  return result;
};

/** The story ends as it does on a document the server has long known. */
export async function sameAsKnown(field: Field, origin: Origin, steps: readonly Step[], other?: Field) {
  const { expected, ...result } = await play(field, origin, steps, other);
  const { expected: _known, ...baseline } = await known(field, steps, other);
  expect(result).toEqual(baseline);
  return { ...result, expected };
}

export const stories: { name: string; steps: Step[]; winner: number }[] = [
  { name: 'the other device edits after all of them', winner: 3,
    steps: [['mac edits', 1], ['mac edits', 2], ['mac delivers', 0], ['phone edits', 3], ['mac is online']] },
  { name: 'the other device edits after all of them, one had arrived', winner: 3,
    steps: [['mac edits', 1], ['mac edits', 2], ['mac edits', 4], ['mac delivers', 1], ['phone edits', 3], ['mac is online']] },
  { name: 'the other device edits between two of them', winner: 2,
    steps: [['mac edits', 1], ['mac delivers', 0], ['phone edits', 3], ['mac edits', 2], ['mac is online']] },
  { name: 'the other device edits between two of them, the answer to the creation was lost', winner: 5,
    steps: [['mac edits', 1], ['mac delivers, the last answer is lost', 0], ['phone edits', 3], ['mac edits', 2], ['mac edits', 5], ['mac is online']] },
  { name: 'the earlier edit of the other device arrives last', winner: 2,
    steps: [['mac edits', 1], ['mac delivers', 0], ['phone is offline'], ['phone edits', 3], ['mac edits', 2], ['mac is online'], ['phone is online']] },
  { name: 'the first device is reloaded before its edits are delivered', winner: 3,
    steps: [['mac edits', 1], ['mac edits', 2], ['mac reloads'], ['mac delivers', 0], ['phone edits', 3], ['mac is online']] },
  { name: 'the first device edits last and is reloaded before delivery', winner: 2,
    steps: [['mac edits', 1], ['mac delivers', 0], ['phone edits', 3], ['mac edits', 2], ['mac reloads'], ['mac is online']] },
  { name: 'the first device returns to its own earlier words after the other device edited', winner: 1,
    steps: [['mac edits', 1], ['mac delivers', 0], ['phone edits', 3], ['mac edits', 2], ['mac edits', 1], ['mac is online']] },
  { name: 'one device alone, reloaded between its edits', winner: 5,
    steps: [['mac edits', 1], ['mac edits', 2], ['mac reloads'], ['mac edits', 5], ['mac is online']] },
];
