/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { ownWordHistory, ownWordKey } from '@/data-engine/ownWordHistory';

import type { DocumentData } from '@/data-engine/types';

const ref = (id: string) => ({ collection: 'bibleOwnWords', id });
const place = { bible: 'rst' as const, verse: 'Revelation 3:19', term: 'ревностен' };
const choice = { ...place, word: 'рвение' };
const removedKey = ownWordKey('owner', choice);
let world: DeviceWorld;
afterEach(() => world?.dispose());

it.each([true, false])('keeps a word removed after both devices reconnect (iPad first: %s)', async first => {
  world = new DeviceWorld();
  const tablet = await world.device('tablet', 300_000);
  const phone = await world.device('phone', -300_000);
  const create = async (device: WorldDevice, id: string, fields: DocumentData) => {
    const now = new Date(world.now + device.skew).toISOString();
    await device.open(ref(id), true);
    await device.save(ref(id), () => ({ userId: 'owner', ...fields, createdAt: now, updatedAt: now }));
  };
  tablet.goOffline();
  phone.goOffline();
  await create(tablet, 'tablet', choice);
  await world.advance(1000);
  await create(phone, 'phone', choice);
  await world.advance(1000);
  await create(phone, 'removed', { ...place, removedKey });
  await phone.remove(ref('phone'));
  for (const device of first ? [tablet, phone] : [phone, tablet]) await device.goOnline();

  const visible = async () => {
    const docs = await Promise.all(['tablet', 'phone', 'removed', 'again'].map(id => world.snapshot(ref(id))));
    return ownWordHistory('owner', docs.flatMap(({ resource, value }) => value ? [{ resource, value }] : [])).words;
  };
  expect((await world.snapshot(ref('tablet'))).value?.word).toBe(choice.word);
  expect((await world.snapshot(ref('phone'))).value).toBeNull();
  expect((await world.snapshot(ref('removed'))).value?.removedKey).toBe(removedKey);
  expect(await visible()).toEqual([]);
  await create(phone, 'again', { ...choice, afterRemovals: ['removed'] });
  await world.settle();
  expect(await visible()).toEqual([{ ...choice, id: 'again' }]);
  expect(await world.questions()).toEqual([]);
});
