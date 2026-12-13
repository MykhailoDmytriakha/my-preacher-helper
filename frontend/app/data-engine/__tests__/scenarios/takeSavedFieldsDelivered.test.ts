/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import type { DocumentData } from '@/data-engine/types';

const at = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: at, updatedAt: at };
const block = { id: 'block', title: 'Welcome', type: 'custom', content: 'Words', status: 'draft', createdAt: at, updatedAt: at };

/**
 * One Save of a form carries two fields; another device saved one of them. The answer decides that field and no other: the other
 * field must reach the SERVER (not only the window), nothing is left as an unsent copy, and the form can be used again.
 */
const places: { name: string; collection: string; initial: DocumentData; first: string; second: string }[] = [
  { name: 'series', collection: 'series', first: 'title', second: 'description', initial: { ...base, title: 'Opening', theme: 'Opening', description: 'Opening', bookOrTopic: 'Romans', status: 'draft', items: [], sermonIds: [], seriesKind: 'sermon' } },
  { name: 'prayer', collection: 'prayerRequests', first: 'title', second: 'description', initial: { ...base, title: 'Opening', description: 'Opening', status: 'active', updates: [] } },
  { name: 'group', collection: 'groups', first: 'title', second: 'description', initial: { ...base, title: 'Opening', description: 'Opening', status: 'draft', templates: [block], flow: [] } },
  { name: 'council', collection: 'councils', first: 'title', second: 'date', initial: { ...base, title: 'Opening', date: 'Opening', status: 'preparing', topics: [] } },
  { name: 'hard question theme', collection: 'hardQuestionThemes', first: 'title', second: 'intro', initial: { ...base, title: 'Opening', intro: 'Opening', rank: 1000 } },
];

let world: DeviceWorld;
afterEach(() => world?.dispose());

async function reach(place: typeof places[number]) {
  const ref = { collection: place.collection, id: 'one' };
  world = new DeviceWorld();
  await world.seed(ref, place.initial);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editor = await mac.open(ref), other = await phone.open(ref);
  const form = editor.form('attack', [[place.first], [place.second]]);
  await mac.run(() => form.begin());
  mac.goOffline();
  await mac.run(async () => {
    await form.update(current => ({ ...current, [place.first]: 'Final', [place.second]: 'MineWords' }));
    await form.save(undefined, { documentMetadata: { time: null } });
  });
  await world.settle();
  const shown = other.getState().checkpoint;
  await phone.run(async () => { await other.edit({ ...shown.draft!, [place.first]: 'Adopted' }, shown); await other.save(); });
  await world.settle();
  await mac.goOnline();
  await world.settle();
  return { ref, mac, editor, form };
}

describe.each(places)('$name', place => {
  it.each(['remote', 'local'] as const)('answer %s: the field that was not compared reaches the server and nothing is left unsent', async choice => {
    const { ref, mac, form } = await reach(place);
    expect(mac.shown(ref).status.phase).toBe('conflict');
    await mac.run(() => form.resolve(choice));
    await world.settle();
    const saved = (await world.snapshot(ref)).value!;
    expect(saved[place.first]).toBe(choice === 'remote' ? 'Adopted' : 'Final');
    expect(saved[place.second]).toBe('MineWords');
    expect(await world.questions()).toEqual([]);
    expect(await mac.run(() => mac.engine.listRecoverable())).toEqual([]);
    expect(mac.engine.getPending()).toEqual([]);
  });
});
