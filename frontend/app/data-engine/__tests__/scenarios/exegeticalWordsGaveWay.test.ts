/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { everyField, writeEdit } from '@test-utils/newDocumentFields';

/**
 * Words of an exegetical point that gave way to later ones leave the page together with their action.
 * An action left behind describes a title the page no longer holds: the checkpoint drops it, and `jest.setup.js` fails the test.
 */
const field = everyField.find(({ name }) => name === 'the words of an exegetical point')!;
const sermon = { collection: 'sermons', id: 'document' };
let world: DeviceWorld;
afterEach(() => { world.dispose(); });

it('keeps no action of a late title that gave way', async () => {
  world = new DeviceWorld();
  for (const { ref, value } of field.beside ?? []) await world.seed(ref, value);
  await world.seed(sermon, field.opening!);
  const mac = await world.device('mac'), phone = await world.device('phone');
  for (const device of [mac, phone]) { await device.open(sermon); await world.settle(); }
  mac.goOffline();
  for (const [device, index] of [[mac, 1], [phone, 2]] as const) {
    await writeEdit(device, device.editors.get('sermons/document')!, field, index);
    await world.advance(65_000);
  }
  await mac.goOnline();
  await world.settle();
  expect({ words: field.read(mac.shown(sermon).draft!), questions: await world.questions() }).toEqual({ words: 'Words 2', questions: [] });
});
