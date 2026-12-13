/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { editorIdentity } from '@/data-engine/editorIdentity';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

/** The council rule for a reopened queue holds for a group title as well: the later own save continues the earlier one. */
const day = '2026-11-12T12:00:00.000Z';
const ref: ResourceRef = { collection: 'groups', id: 'group' };
const initial: DocumentData = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Opening', status: 'draft', templates: [], flow: [], meetingDates: [] };

describe('a group title saved again by the reopened editor', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });
  const open = (device: WorldDevice, name: string) => device.run(() =>
    device.engine.openEditor(ref, editorIdentity('tab-1', ref, 'group', name), { autoSaveOnResume: true }));
  const type = (device: WorldDevice, editor: ManagedEditor, title: string, save = true) => device.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft, title }, shown, { field: 'title', time: device.clock.capture('owner') ?? null });
    if (save) await editor.save();
  });
  const offered = async (device: WorldDevice) =>
    (await device.run(() => device.engine.listRecoveryChoices(ref))).map(choice => choice.record.checkpoint.draft?.title);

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

  it('does not offer the earlier save, after the reopen, the later save, another reload and delivery', async () => {
    const mac = await firstSaveThenReload();
    const editor = await open(mac, 'second');
    expect(await offered(mac)).toEqual([]);
    await type(mac, editor, 'Title two');
    await world.advance(1500);
    expect(await offered(mac)).toEqual([]);
    await mac.reload();
    mac.goOffline();
    await open(mac, 'third');
    expect(await offered(mac)).toEqual([]);
    await mac.goOnline();
    await world.settle();
    expect((await world.snapshot(ref)).value?.title).toBe('Title two');
    expect(await offered(mac)).toEqual([]);
  });

  it('still offers words typed after the last submitted save, when the page closed before Save', async () => {
    const mac = await firstSaveThenReload();
    const editor = await open(mac, 'second');
    await type(mac, editor, 'Title two');
    await world.advance(1500);
    await type(mac, editor, 'Title typed last', false);
    await world.advance(1500);
    await mac.reload();
    mac.goOffline();
    await open(mac, 'third');
    expect(await offered(mac)).toEqual(['Title typed last']);
  });

  it('lets a later timed title of another device win without a question and offers no earlier words of this device', async () => {
    const mac = await firstSaveThenReload();
    const editor = await open(mac, 'second');
    await type(mac, editor, 'Title two');
    await world.advance(60000);
    const phone = await world.device('phone');
    const other = await phone.open(ref);
    await type(phone, other, 'Phone title');
    await world.settle();
    await mac.goOnline();
    await world.settle();
    expect((await world.snapshot(ref)).value?.title).toBe('Phone title');
    expect(await world.questions()).toEqual([]);
    expect(await offered(mac)).toEqual([]);
  });
});
