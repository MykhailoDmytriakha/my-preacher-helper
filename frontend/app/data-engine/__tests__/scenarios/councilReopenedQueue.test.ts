/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { isOnlyQueuedCopy } from '@/data-engine/recovery.client';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * ONE PERSON, ONE DEVICE, IN TURN: a council section title is saved without the network, the page is reloaded, and the
 * reopened editor saves the title again. The later save continues the earlier one, so the earlier words are not a draft
 * to recover; the later words are what the person sees and what is delivered.
 */
const day = '2026-11-12T12:00:00.000Z';
const ref: ResourceRef = { collection: 'councils', id: 'council' };
const topic = { id: 'topic', title: '', kind: 'decision', summary: '', questions: [], options: [] };
const row = (title: string) => ({ topics: [{ ...topic, title }] });
const initial: DocumentData = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Council', status: 'preparing', date: day, ...row('Opening') };
const titleOf = (value: unknown) => ((value as DocumentData | null)?.topics as DocumentData[] | undefined)?.[0]?.title;

describe('a council title saved again by the reopened editor', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

  const open = (device: WorldDevice, name: string) => device.run(() =>
    device.engine.openEditor(ref, editorIdentity('tab-1', ref, 'council', name), { autoSaveOnResume: true }));
  const type = (device: WorldDevice, editor: ManagedEditor, words: string) => device.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft, ...row(words) }, shown, { field: 'council-topic-title', rowId: 'topic', time: device.clock.capture('owner') ?? null });
    await editor.save();
  });
  const offered = async (device: WorldDevice) =>
    (await device.run(() => device.engine.listRecoveryChoices(ref))).map(choice => titleOf(choice.record.checkpoint.draft));

  it('remembers an unseen change from another tab across a restart before autosave', async () => {
    world = new DeviceWorld();
    await world.seed(ref, initial);
    const mac = await world.device('mac');
    const first = await open(mac, 'first');
    jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
    mac.goOffline();
    await type(mac, first, 'First title');
    const shown = first.getState().checkpoint;
    const other = await mac.run(() => mac.engine.openEditor(ref, editorIdentity('tab-2', ref, 'council', 'other')));
    await type(mac, other, 'Words in another tab');
    await world.settle();
    expect(titleOf(first.getState().checkpoint.draft)).toBe('Words in another tab');
    await mac.run(() => first.edit({ ...shown.draft, ...row('Latest words') }, shown,
      { field: 'council-topic-title', rowId: 'topic', time: null }));
    expect(first.getState().checkpoint.councilTopicTitleDrafts?.topic?.unseenSuccessor).toBe(true);
    await mac.reload();
    const resumed = await open(mac, 'first');
    expect(titleOf(resumed.getState().checkpoint.draft)).toBe('Latest words');
    await mac.run(() => resumed.save());
    await mac.goOnline();
    expect(titleOf((await world.snapshot(ref)).value)).toBe('Words in another tab');
    expect(resumed.getState().checkpoint.conflicts).toMatchObject([{ mine: { value: 'Latest words' }, theirs: { value: 'Words in another tab' } }]);
  });

  it.each([false, true])('keeps the first edit from another tab after a restart before autosave (other pending field: %s)', async otherField => {
    world = new DeviceWorld();
    await world.seed(ref, initial);
    const mac = await world.device('mac');
    const first = await open(mac, 'first');
    mac.goOffline();
    const tab = await world.device('other', 0, { storage: mac.storage });
    tab.goOffline();
    if (otherField) await mac.run(() => first.commit(value => ({ ...value!, title: 'Updated council title' })));
    const shown = first.getState().checkpoint;
    expect(titleOf(shown.draft)).toBe('Opening');
    mac.run(() => mac.engine.setVisible(false));
    jest.spyOn(tab.clock, 'capture').mockReturnValue(undefined);
    const other = await tab.run(() => tab.engine.openEditor(ref, editorIdentity('tab-2', ref, 'council', 'other')));
    await type(tab, other, 'Words in another tab');
    await world.settle();
    mac.run(() => mac.engine.setVisible(true));
    await world.settle();
    // The queue is visible to the engine before the next render replaces the original input.
    expect(titleOf(first.getState().checkpoint.draft)).toBe('Words in another tab');
    await mac.run(() => first.edit({ ...shown.draft, ...row('Latest words') }, shown,
      { field: 'council-topic-title', rowId: 'topic', time: null }));
    await mac.reload();
    const resumed = await open(mac, 'first');
    expect(titleOf(resumed.getState().checkpoint.draft)).toBe('Latest words');
    await mac.run(() => resumed.save());
    await mac.goOnline();
    const saved = (await world.snapshot(ref)).value;
    expect(titleOf(saved)).toBe('Words in another tab');
    expect(saved?.title).toBe(otherField ? 'Updated council title' : 'Council');
    expect(resumed.getState().checkpoint.conflicts).toMatchObject([{ mine: { value: 'Latest words' }, theirs: { value: 'Words in another tab' } }]);
  });

  async function firstSaveThenReload() {
    world = new DeviceWorld();
    await world.seed(ref, initial);
    const mac = await world.device('mac');
    const first = await open(mac, 'first');
    mac.goOffline();
    await type(mac, first, 'Title one');
    await world.advance(1500);
    await mac.reload();
    mac.goOffline();
    return mac;
  }

  it('does not offer the earlier save while the later one is queued', async () => {
    const mac = await firstSaveThenReload();
    const editor = await open(mac, 'second');
    expect(await offered(mac)).toEqual([]);
    await type(mac, editor, 'Title two');
    await world.advance(1500);
    expect(titleOf(editor.getState().checkpoint.draft)).toBe('Title two');
    expect(Object.keys(editor.getState().checkpoint.pending)).toHaveLength(2);
    expect(await offered(mac)).toEqual([]);
  });

  it('does not offer it after both saves are delivered, and the later words are on the server', async () => {
    const mac = await firstSaveThenReload();
    const editor = await open(mac, 'second');
    await type(mac, editor, 'Title two');
    await world.advance(1500);
    await mac.goOnline();
    await world.settle();
    expect(titleOf((await world.snapshot(ref)).value)).toBe('Title two');
    expect(await offered(mac)).toEqual([]);
    expect(await world.questions()).toEqual([]);
  });

  it('does not offer it after another reload either', async () => {
    const mac = await firstSaveThenReload();
    const editor = await open(mac, 'second');
    await type(mac, editor, 'Title two');
    await world.advance(1500);
    await mac.reload();
    mac.goOffline();
    await open(mac, 'third');
    expect(await offered(mac)).toEqual([]);
  });

  it('still offers words typed after the last submitted save, when the page closed before Save', async () => {
    const mac = await firstSaveThenReload();
    const editor = await open(mac, 'second');
    expect(await offered(mac)).toEqual([]);
    await type(mac, editor, 'Title two');
    await world.advance(1500);
    // typed, never saved
    await mac.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft, ...row('Title typed last') }, shown, { field: 'council-topic-title', rowId: 'topic', time: mac.clock.capture('owner') ?? null });
    });
    await world.advance(1500);
    await mac.reload();
    mac.goOffline();
    await open(mac, 'third');
    const words = await offered(mac);
    expect(words).toEqual(['Title typed last']);
  });

  it('keeps both own wordings reachable when the other device changed the same title and the earlier save was answered with a conflict', async () => {
    const mac = await firstSaveThenReload();
    const editor = await open(mac, 'second');
    await type(mac, editor, 'Title two');
    await world.advance(1500);
    const phone = await world.device('phone');
    const other = await phone.open(ref);
    await phone.run(async () => {
      const shown = other.getState().checkpoint;
      await other.edit({ ...shown.draft, ...row('Phone title') }, shown);
      await other.save();
    });
    await world.settle();
    await mac.goOnline();
    await world.settle();
    const states = async () => (await mac.run(() => createIndexedDbCommitStore().list('owner'))).map(request => [request.state, request.result?.kind ?? null]);
    // The earlier save was answered with a conflict, so the continuation does not hide its words; the later one waits behind it.
    expect(await states()).toEqual([['conflict', 'conflict'], ['queued', null]]);
    expect(titleOf((await world.snapshot(ref)).value)).toBe('Phone title');
    expect(await offered(mac)).toEqual(['Title one']);
    await mac.reload();
    mac.goOffline();
    const reopened = await open(mac, 'third');
    expect(titleOf(reopened.getState().checkpoint.draft)).toBe('Title two');
    expect(reopened.getState().checkpoint.conflicts).toHaveLength(1);
    expect((await offered(mac)).sort()).toEqual(['Title one', 'Title two']);
    expect(await world.questions()).toEqual(expect.arrayContaining([expect.objectContaining({ device: 'mac', kind: 'recovery:conflict' })]));
  });

  describe('the rule itself, on the stored copies of the real engine', () => {
    async function copies() {
      const mac = await firstSaveThenReload();
      const closed = (await mac.run(() => mac.engine.listRecoveryChoices(ref)))[0].record;
      const editor = await open(mac, 'second');
      await type(mac, editor, 'Title two');
      const requests = await mac.run(() => createIndexedDbCommitStore().list('owner'));
      const shown = editor.getState().checkpoint;
      const queued = new Map(requests.filter(request => ['queued', 'prepared'].includes(request.state)).map(request => [request.id, request]));
      const all = new Map(requests.map(request => [request.id, request]));
      return { closed, shown, queued, all };
    }
    const ask = (c: Awaited<ReturnType<typeof copies>>, shown = c.shown, queued = c.queued) =>
      isOnlyQueuedCopy(c.closed, shown, queued, c.all, () => false);

    it('hides the earlier save only because the shown copy continues it', async () => {
      const c = await copies();
      expect(ask(c)).toBe(true);
    });
    it('offers the earlier save when no later save continues it (a separate branch)', async () => {
      const c = await copies();
      const separate = { ...c.shown, pending: {} };
      expect(ask(c, separate)).toBe(false);
    });
    it('offers the earlier words when the later save was refused and is no longer waiting', async () => {
      const c = await copies();
      const later = Object.keys(c.shown.pending).find(id => !c.closed.checkpoint.pending[id])!;
      const waiting = new Map([...c.queued].filter(([id]) => id !== later));
      expect(ask(c, c.shown, waiting)).toBe(false);
    });
  });
});
