/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import type { RowFieldStamp } from '../../rowFieldAutosave';
import type { DocumentData } from '../../types';

const day = '2026-11-12T12:00:00.000Z';
const shared = { userId: 'owner', title: 'Example', createdAt: day, updatedAt: day };
const topic = { kind: 'decision', questions: [], options: [] };
const council = { ...shared, status: 'preparing', date: day, topics: [] };
const group = { ...shared, status: 'draft', templates: [], flow: [] };
const outline = { introduction: [], main: [], conclusion: [] };
const sermon = { ...shared, verse: 'John 1:1', date: '2026-11-12', thoughts: [] };
type Surface = {
  collection: string; opening: DocumentData; field: RowFieldStamp['field'];
  put: (id: string, words: string) => DocumentData;
};
const surfaces: Surface[] = [
  { collection: 'councils', opening: council, field: 'council-topic-title',
    put: (id, title) => ({ ...council, topics: [{ id, ...topic, title }] }) },
  { collection: 'groups', opening: group, field: 'group-block-title',
    put: (id, title) => ({ ...group, templates: [{ id, title, type: 'topic', content: '', status: 'draft', createdAt: day, updatedAt: day }] }) },
  { collection: 'sermons', opening: { ...sermon, outline }, field: 'outline-title',
    put: (id, text) => ({ ...sermon, outline: { ...outline, main: [{ id, text }] } }) },
  { collection: 'sermons', opening: { ...sermon, outline: { ...outline, main: [{ id: 'point', text: 'Point', subPoints: [] }] } },
    field: 'outline-title', put: (id, text) => ({ ...sermon,
      outline: { ...outline, main: [{ id: 'point', text: 'Point', subPoints: [{ id, text, position: 0 }] }] } }) },
  { collection: 'sermons', opening: sermon, field: 'thought-text',
    put: (id, text) => ({ ...sermon, thoughts: [{ id, text, tags: [], date: day }] }) },
];

describe('words typed into a new row before its first save', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());

  async function start({ collection, opening, field, put }: Surface) {
    world = new DeviceWorld();
    const resource = { collection, id: 'new-row' };
    await world.seed(resource, opening);
    const desktop = await world.device('desktop');
    const editor = await desktop.open(resource);
    const current = () => editor.getState().checkpoint;
    const write = (words: string) => ({ ...current().draft, ...put('first', words) });
    const type = (words: string) => desktop.run(() => editor.edit(write(words), current(),
      { field, rowId: 'first', time: desktop.clock.capture('owner') ?? null }));
    await desktop.run(() => editor.edit(write(''), current()));
    await type('Welcome');
    const save = () => desktop.save(resource);
    const stored = async () => (await world.snapshot(resource)).value;
    return { desktop, editor, current, type, save, stored, resource };
  }

  it.each(surfaces)('retires the $field draft included in addition $#', async surface => {
    const { current, save, stored } = await start(surface);
    await save();
    expect(await stored()).toMatchObject(surface.put('first', 'Welcome'));
    expect(current()).toMatchObject({ dirty: false, pending: {}, conflicts: [] });
  });

  it('saves the next section without reopening the council', async () => {
    const { desktop, editor, current, save, stored } = await start(surfaces[0]);
    await save();
    const add = (title: string) => ({ ...current().draft, topics: [
      { id: 'first', ...topic, title: 'Welcome' }, { id: 'second', ...topic, title },
    ] });
    await desktop.run(() => editor.edit(add(''), current()));
    await desktop.run(() => editor.edit(add('Harvest'), current(),
      { field: 'council-topic-title', rowId: 'second', time: desktop.clock.capture('owner') ?? null }));
    await save();
    expect((await stored())?.topics).toEqual(add('Harvest').topics);
    expect(current().councilTopicTitleDrafts).toBeUndefined();
    expect(current().dirty).toBe(false);
  });

  it('keeps typing that follows a queued addition', async () => {
    const { desktop, current, type, save, stored } = await start(surfaces[0]);
    desktop.goOffline();
    await save();
    await world.advance(1_500);
    await type('Revised');
    await desktop.goOnline();
    expect((await stored())?.topics).toEqual(surfaces[0].put('first', 'Welcome').topics);
    expect(current().councilTopicTitleDrafts?.first.action).toMatchObject({ before: 'Welcome', after: 'Revised' });
    await save();
    expect((await stored())?.topics).toEqual(surfaces[0].put('first', 'Revised').topics);
    expect(current().dirty).toBe(false);
  });

  it('keeps a later choice of the same title when the initial save arrives', async () => {
    const { desktop, current, type, save } = await start(surfaces[2]);
    desktop.goOffline();
    await save();
    await world.advance(1_500);
    await type('Welcome');
    const choice = current().outlineTitleDrafts?.first.action;
    expect(choice).toMatchObject({ before: 'Welcome', after: 'Welcome' });
    await desktop.goOnline();
    expect(current().outlineTitleDrafts?.first.action).toEqual(choice);
    expect(current().dirty).toBe(true);
    await save();
    expect(current().dirty).toBe(false);
  });

  it('does not offer the submitted title as a draft after reopening offline', async () => {
    const { desktop, save, resource } = await start(surfaces[0]);
    desktop.goOffline();
    await save();
    await desktop.reload();
    const reopened = await desktop.open(resource);
    await desktop.goOnline();
    await desktop.refresh(resource);
    expect(reopened.getState().checkpoint).toMatchObject({ dirty: false, conflicts: [], pending: {} });
    expect(reopened.getState().checkpoint.draft).toMatchObject(surfaces[0].put('first', 'Welcome'));
    expect(await desktop.engine.listRecoverable()).toEqual([]);
  });
});
