/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { ManagedEditor } from '../../engine';
import type { DocumentData } from '../../types';

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'sermons', id: 'plan' };
const opening = { userId: 'owner', title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', createdAt: day, updatedAt: day,
  thoughts: [{ id: 'card', text: 'Opening', tags: [], date: day, outlinePointId: 'a' }],
  outline: { introduction: [], main: [{ id: 'a', text: 'Beginning' }, { id: 'c', text: 'End' }], conclusion: [] } };

async function write(device: WorldDevice, editor: ManagedEditor, id: string, text: string) {
  const shown = editor.getState().checkpoint;
  const draft = shown.draft!;
  const outline = draft.outline as typeof opening.outline;
  const field = id === 'card' ? 'thought-text' : 'outline-title';
  const after: DocumentData = id === 'card' ? { thoughts: [{ ...(draft.thoughts as DocumentData[])[0], text }] }
    : { outline: { ...outline, main: outline.main.map(point => point.id === id ? { ...point, text } : point) } };
  await device.run(async () => {
    await editor.edit({ ...draft, ...after }, shown, { field, rowId: id, time: device.clock.capture('owner') ?? null });
    await editor.save();
  });
}

it('saves a heading once an earlier question about a different field has cleared', async () => {
  const world = new DeviceWorld();
  try {
    await world.seed(resource, opening);
    const laptop = await world.device('laptop');
    const editor = await laptop.open(resource);
    laptop.goOffline();
    await write(laptop, editor, 'a', 'First heading');
    await world.advance(1_500);
    await write(laptop, editor, 'card', 'First text');
    await world.advance(1_500);
    await write(laptop, editor, 'card', 'Second text');
    await world.advance(1_500);
    const phone = await world.device('phone');
    const other = await phone.open(resource);
    await write(phone, other, 'card', 'Latest text');
    await world.settle();
    const send = laptop.transport.send.bind(laptop.transport);
    let count = 0, blocked: string | undefined;
    let conflicts: string[][] = [];
    laptop.transport.send = async command => {
      const result = await send(command);
      if (++count === 2) {
        conflicts = editor.getState().checkpoint.conflicts.map(item => item.path);
        try { await write(laptop, editor, 'c', 'Final heading'); }
        catch (error) { blocked = (error as { code?: string }).code; }
      }
      return result;
    };
    await laptop.goOnline();
    expect(conflicts).toEqual([['thoughts', 'id:card', 'text']]);
    expect(blocked).toBe('resolve-version-first');
    expect(editor.getState().checkpoint.conflicts).toEqual([]);
    await laptop.save(resource);
    const expected = { thoughts: [{ text: 'Latest text' }],
      outline: { main: [{ text: 'First heading' }, { text: 'Final heading' }] } };
    expect((await world.snapshot(resource)).value).toMatchObject(expected);
    await laptop.reload();
    const reopened = await laptop.open(resource);
    expect(reopened.getState().checkpoint.draft).toMatchObject(expected);
    await phone.refresh(resource);
    expect(other.getState().checkpoint.draft).toMatchObject(expected);
    expect(await laptop.engine.listRecoverable()).toEqual([]);
  } finally { world.dispose(); }
});
