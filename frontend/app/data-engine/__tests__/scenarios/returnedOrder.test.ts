/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { everyField, fieldResource, openField, seedField, writeEdit } from '@test-utils/newDocumentFields';

/**
 * A row carried away and back on a device without a network, with an edit of another device between. The last place is the person's
 * latest choice, although it equals the first one: it is stored, and the page shows it, with nothing left to save.
 */
const names = ['the order of the thoughts of a point', 'the order of the points', 'the order of the sub-points', 'the order of the points in "updatedPlan"',
  'the order of the points in "sermonPlan"', 'the order of the template points', 'the order of the template sub-points', 'the order of the service steps',
  'the Scripture of a service step', 'the order of the steps', 'the order of the council sections'];
let world: DeviceWorld;
afterEach(() => { world.dispose(); });

it.each(names)('%s: the place returned to stays on the page', async name => {
  const field = everyField.find(item => item.name === name)!, ref = fieldResource(field);
  world = new DeviceWorld();
  await seedField(world, field);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const pages = new Map([[mac, await openField(world, mac, field)], [phone, await openField(world, phone, field)]]);
  const edit = async (device: typeof mac, index: number) => {
    await writeEdit(device, pages.get(device)!, field, index);
    await world.settle();
    await world.advance(65_000);
    return JSON.stringify(field.read(device.shown(ref).draft!));
  };
  mac.goOffline();
  const last = await edit(mac, 1);
  await edit(mac, 3);
  await edit(phone, 2);
  expect(await edit(mac, 1)).toBe(last);
  await mac.goOnline();
  await world.settle();
  await mac.refresh(ref);
  const { draft, status } = mac.shown(ref);
  expect({ stored: JSON.stringify(field.read((await world.snapshot(ref)).value!)), shown: JSON.stringify(field.read(draft!)), phase: status.phase, questions: await world.questions() })
    .toEqual({ stored: last, shown: last, phase: 'saved', questions: [] });
});
