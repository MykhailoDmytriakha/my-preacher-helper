/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { fields, initial, typedFields, writeEdit, type Field } from '@test-utils/newDocumentFields';

const named = (name: string) => [...fields, ...typedFields].find(field => field.name === name)!;
const cases = [
  ['the title of a block', 'the content of a block', 'the title of a step'],
  ['the title of a block', 'the title of a group', 'the title of a step'],
  ['the title of a council section', 'the summary of a council section', 'the title of a council'],
  // The first answer here is not a review of texts: the answer goes the ordinary way.
  ['the title of a note', 'the text of a note', 'the type of a note'],
  ['the text of a note', 'the title of a note', 'the type of a note'],
  ['the duration of a step', 'the content of a block', 'the title of a step'],
  ['the status of a block', 'the title of a block', 'the title of a step'],
  ['the title of a group', 'the content of a block', 'the title of a step'],
  ['the title of a council', 'the title of a council section', 'the summary of a council section'],
].map(([first, second, third]) => ({ title: named(first), neighbour: named(second), intervening: named(third), second }));

describe.each(cases)('returning $second to its opening words while a different field waits', ({ title, neighbour, intervening }) => {
  it.each(['laptop last', 'phone last', 'unknown keep', 'unknown take'] as const)('%s', async order => {
    const world = new DeviceWorld();
    try {
      const ref = { collection: title.collection, id: 'waiting' };
      const opening = neighbour.at(0)(initial[title.collection]);
      await world.seed(ref, opening);
      const mac = await world.device('mac'), phone = await world.device('phone');
      const editor = await mac.open(ref), remote = await phone.open(ref);
      const write = async (device: WorldDevice, field: Field, index: number) => {
        await writeEdit(device, device === mac ? editor : remote, field, index);
        await world.advance(1700);
      };
      mac.goOffline();
      const clock = jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
      await write(mac, title, 1);
      const unknown = order.startsWith('unknown');
      if (!unknown) clock.mockRestore();
      await write(mac, neighbour, 1);
      if (order !== 'phone last') await write(phone, neighbour, 3);
      await write(mac, intervening, 6);
      await write(mac, neighbour, 0);
      if (order === 'phone last') await write(phone, neighbour, 3);
      await write(phone, title, 4);
      await mac.goOnline();
      const choose = async (field: Field, keep: boolean) => {
        const shown = editor.getState().checkpoint;
        expect(shown.conflicts.map(conflict => conflict.path.join('.'))).toEqual([field.path]);
        await mac.run(() => keep ? editor.keepLocal(undefined, shown) : editor.acceptRemote(undefined, shown));
        if (editor.getState().checkpoint.dirty) await mac.run(() => editor.save());
        await world.settle();
      };
      const keepTitle = order === 'laptop last' || order === 'unknown take';
      await choose(title, keepTitle);
      if (unknown) {
        const shown = editor.getState().checkpoint;
        expect(neighbour.read(shown.draft!)).toBe(neighbour.read(opening));
        expect(neighbour.read(shown.remoteCandidate!.value!)).toBe(neighbour.read(neighbour.at(3)(opening)));
        await choose(neighbour, order === 'unknown keep');
      }
      const server = (await world.snapshot(ref)).value!;
      const expectEdit = (field: Field, index: number) => expect(field.read(server)).toBe(field.read(field.at(index)(opening)));
      expectEdit(title, keepTitle ? 1 : 4);
      expectEdit(intervening, 6);
      expectEdit(neighbour, order === 'laptop last' || order === 'unknown keep' ? 0 : 3);
      expect(await world.questions()).toEqual([]);
      expect(mac.errors).toEqual([]);
    } finally {
      jest.restoreAllMocks();
      world.dispose();
    }
  });
});
