/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { fields, initial, typedFields, writeEdit, type Field } from '@test-utils/newDocumentFields';

import { editorIdentity } from '../../editorIdentity';

/**
 * WORDS THAT WAITED BEHIND AN ANSWER. One field asks, because its edit has no time. The words saved after it in another field
 * were never sent. When nobody else touched that field they simply stay. When another device did, they wait as a copy, and
 * «Restore» compares them: the later action stands without a question, and without a time both versions are shown.
 */
const named = (name: string): Field => [...fields, ...typedFields].find(field => field.name === name)!;
const pairs = [
  ['the title of a block', 'the content of a block'], ['the title of a block', 'the duration of a step'], ['the content of a block', 'the title of a group'],
  ['the title of a council section', 'the summary of a council section'], ['the summary of a council section', 'the title of a council'],
  ['the title of a council section', 'the date of a council'], ['the text of a thought', 'the title of a point'], ['the title of a point', 'the text of a thought'],
  ['the title of a template point', 'the title of a template sub-point'], ['the title of a note', 'the text of a note'], ['the text of a note', 'the title of a note'],
].map(([asked, waiting]) => ({ asked: named(asked), waiting: named(waiting), first: asked, second: waiting }));
const outcomes = {
  'nobody touched it': 'mine, no question',
  'the phone changed it later': 'theirs, no question',
  'the phone changed it earlier': 'mine, no question',
  'the phone changed it, no time is known': 'theirs, a question',
};
type Story = keyof typeof outcomes;

async function play({ asked, waiting }: typeof pairs[number], story: Story, choice: 'keep' | 'take') {
  const world = new DeviceWorld();
  try {
    const ref = { collection: asked.collection, id: 'document' };
    await world.seed(ref, initial[asked.collection]);
    const mac = await world.device('mac'), phone = await world.device('phone');
    await mac.open(ref);
    await phone.open(ref);
    const write = async (device: WorldDevice, field: Field, index: number) => {
      await writeEdit(device, device.editors.get(`${ref.collection}/${ref.id}`)!, field, index);
      await world.advance(1500);
    };
    mac.goOffline();
    const clock = jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
    await write(mac, asked, 1);
    if (story !== 'the phone changed it, no time is known') clock.mockRestore();
    await write(mac, waiting, 1);
    if (story === 'the phone changed it earlier') await write(phone, waiting, 3);
    await write(mac, waiting, 2);
    await write(phone, asked, 4);
    if (story !== 'nobody touched it' && story !== 'the phone changed it earlier') await write(phone, waiting, 3);
    await mac.goOnline();
    await world.settle();

    const editor = mac.editors.get(`${ref.collection}/${ref.id}`)!, compared = editor.getState().checkpoint;
    expect(compared.conflicts).toHaveLength(1);
    await mac.run(() => choice === 'keep' ? editor.keepLocal(undefined, compared) : editor.acceptRemote(undefined, compared));
    if (editor.getState().checkpoint.dirty) await mac.run(() => editor.save());
    await world.settle();
    const copies = await mac.run(() => mac.engine.listRecoverable(ref));
    if (story !== 'nobody touched it') expect(copies).toHaveLength(1);
    for (const copy of copies) {
      const restored = await mac.run(() => mac.engine.recoverEditor(ref, editorIdentity('mac', ref, 'default', 'restored'), copy.id));
      await mac.run(() => restored.save());
      await world.settle();
    }

    const document = (await world.snapshot(ref)).value!;
    const reads = (field: Field, index: number) => field.read(document) === field.read(field.at(index)(document));
    const words = reads(waiting, 2) ? 'mine' : reads(waiting, 3) ? 'theirs' : String(waiting.read(document));
    return { answered: reads(asked, choice === 'keep' ? 1 : 4), waiting: `${words}, ${(await world.questions()).length ? 'a' : 'no'} question` };
  } finally {
    jest.restoreAllMocks();
    world.dispose();
  }
}

describe.each(pairs)('$second waits behind $first', pair => {
  it.each((Object.keys(outcomes) as Story[]).flatMap(story => (['keep', 'take'] as const).map(choice => ({ story, choice }))))(
    '$story, answer: $choice', async ({ story, choice }) => {
      expect(await play(pair, story, choice)).toEqual({ answered: true, waiting: outcomes[story] });
    });
});
