/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { everyField, fieldResource, openField, seedField, writeEdit } from '@test-utils/newDocumentFields';

/**
 * A VALUE EQUAL TO THE STORED ONE IS NOT NOTHING. The Mac is offline and edits the words of an exegetical point to "1" (first), the phone
 * writes "2" (second), the Mac then types "2" - the very words the phone saved - and "1" again (last). The latest edit is the Mac's "1" and
 * nobody has to be asked: the Mac's "2" must not become a refused save only because the saved copy already holds "2", and the "1" behind it
 * must not wait for a decision about it.
 */
const field = (() => { const found = everyField.find(item => item.name === 'the words of an exegetical point')!; return { ...found, opening: found.at(0)(found.opening!) }; })();
let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

it.each([true, false])('the Mac returns to its own words behind a save equal to the phone\'s (clocks %s)', async clocks => {
  const ref = fieldResource(field);
  world = new DeviceWorld();
  await seedField(world, field);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const macEditor = await openField(world, mac, field), phoneEditor = await openField(world, phone, field);
  if (!clocks) for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  mac.goOffline();
  for (const [device, editor, index] of [[mac, macEditor, 1], [phone, phoneEditor, 2], [mac, macEditor, 2], [mac, macEditor, 1]] as const) {
    await writeEdit(device, editor, field, index);
    await world.settle();
    await world.advance(65_000);
  }
  await mac.goOnline();
  await world.settle();
  await mac.refresh(ref);
  await world.settle();
  const stored = field.read((await world.snapshot(ref)).value!);
  if (clocks) expect({ stored, questions: await world.questions() }).toEqual({ stored: 'Words 1', questions: [] });
  // Without times the order of the two devices is not known: the person may be asked, but about the two devices, not about a save refused for nothing.
  else expect((await world.questions()).filter(({ kind }) => kind === 'refused')).toEqual([]);
});
