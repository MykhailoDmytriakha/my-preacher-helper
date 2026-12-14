/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { everyField, fieldResource, openField, seedField, writeEdit } from '@test-utils/newDocumentFields';


import type { ActionTime } from '@/data-engine/actionClock';

let world: DeviceWorld;
afterEach(() => {
  world?.dispose();
  jest.restoreAllMocks();
});

const pastTime = (offsetMs: number): ActionTime => ({
  earliestMs: world.now - 600_000 + offsetMs,
  latestMs: world.now - 600_000 + offsetMs + 10,
});

const noteRefField = (() => {
  const found = everyField.find(item => item.name === 'a Scripture reference of a note')!;
  return { ...found, opening: found.at(0)(found.opening!) };
})();

const questionListFields = [
  'another wording of a question',
  'the Scripture of a question',
  'what a question rests on',
].map(name => everyField.find(item => item.name === name)!);

describe('a place of a note in a long sitting without a network', () => {
  it('is not asked about after sixty-five saves of the title', async () => {
    world = new DeviceWorld();
    const ref = fieldResource(noteRefField);
    await seedField(world, noteRefField);
    const mac = await world.device('mac');
    const macEditor = await openField(world, mac, noteRefField);
    jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);

    mac.goOffline();
    // Save 1: edits scriptureRefs (verse 1 -> verse 2)
    await writeEdit(mac, macEditor, noteRefField, 1);
    // Saves 2..66 (65 unrelated title saves — pushes Save 1 past MAX_OWN_ANCESTORS=64!)
    for (let i = 1; i <= 65; i += 1) {
      await mac.run(async () => {
        const cp = macEditor.getState().checkpoint;
        await macEditor.edit({ ...cp.draft!, title: `Title ${i}` }, cp);
        await macEditor.save();
      });
    }
    // Save 67: edits scriptureRefs again (verse 2 -> verse 3)
    await writeEdit(mac, macEditor, noteRefField, 2);

    mac.online = true;
    mac.run(() => mac.engine.setOnline(true));
    await world.settle(60_000);
    await mac.refresh(ref);
    await world.settle(60_000);

    // Single device's own offline queue must NEVER ask about itself!
    expect({ stored: noteRefField.read((await world.snapshot(ref)).value!), questions: await world.questions() })
      .toEqual({ stored: 3, questions: [] });
  }, 60_000);
});
