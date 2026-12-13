/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { everyField, fieldResource, openField, seedField, writeEdit } from '@test-utils/newDocumentFields';

/**
 * AN OLDER REPLACEMENT OF A LIST IS SUPERSEDED, NOT ASKED ABOUT. The Mac is offline and replaces the Scripture of a service step with
 * "John 1:2"; the phone writes the same "John 1:2" and then goes on to "John 1:3". With known times the phone's later edit stays and the
 * Mac, whose removed reference "John 1:1" is already gone from the saved list, is asked nothing.
 */
const field = (() => { const found = everyField.find(item => item.name === 'the Scripture of a service step')!; return { ...found, opening: found.at(0)(found.opening!) }; })();
let world: DeviceWorld;
afterEach(() => world?.dispose());

it('keeps the later list of the phone without a question', async () => {
  const ref = fieldResource(field);
  world = new DeviceWorld();
  await seedField(world, field);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const macEditor = await openField(world, mac, field), phoneEditor = await openField(world, phone, field);
  mac.goOffline();
  for (const [device, editor, index] of [[mac, macEditor, 1], [phone, phoneEditor, 1], [phone, phoneEditor, 2]] as const) {
    await writeEdit(device, editor, field, index);
    await world.settle();
    await world.advance(65_000);
  }
  await mac.goOnline();
  await world.settle();
  await mac.refresh(ref);
  await world.settle();
  expect({ stored: field.read((await world.snapshot(ref)).value!), questions: await world.questions(), shown: field.read(mac.shown(ref).draft!) })
    .toEqual({ stored: ['John 1:3'], questions: [], shown: ['John 1:3'] });
});
