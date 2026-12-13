/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { droppedProof } from '@test-utils/droppedEvidence';
import { initial } from '@test-utils/newDocumentFields';

import type { DocumentData } from '@/data-engine/types';

const ref = { collection: 'sermons', id: 'sermon' };
const thought = (doc: DocumentData | null) => (doc!.thoughts as DocumentData[])[0];
const editor = (device: WorldDevice) => device.editors.get('sermons/sermon')!;
let world: DeviceWorld;
afterEach(() => { world.dispose(); jest.restoreAllMocks(); });

/** The first click of a quick pair is not yet due for autosave. */
async function lock(device: WorldDevice, isLocked: boolean, save = true) {
  await device.run(async () => {
    const shown = editor(device).getState().checkpoint;
    expect(Boolean(thought(shown.draft).isLocked)).toBe(!isLocked);
    await editor(device).edit({ ...shown.draft!, thoughts: [{ ...thought(shown.draft), isLocked }] }, shown,
      { field: 'thought-lock', rowIds: ['card'], time: device.clock.capture('owner') ?? null });
    if (save) await editor(device).save();
  });
  await world.settle();
  await world.advance(save ? 1500 : 240);
}

async function deliverOne(mac: WorldDevice) {
  const send = mac.transport.send.bind(mac.transport);
  let delivered = false;
  const network = jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
    if (delivered) throw new TypeError('Failed to fetch');
    delivered = true;
    return send(command);
  });
  try { await mac.goOnline(); } finally { mac.goOffline(); network.mockRestore(); }
  expect(delivered).toBe(true);
}

it.each(['laptop last', 'phone last', 'before autosave', 'already explicit', 'unknown time'])(
  'preserves the last lock through an earlier receipt and a restart (%s)', async mode => {
    world = new DeviceWorld();
    const sermon = initial.sermons;
    await world.seed(ref, mode === 'already explicit' ? { ...sermon, thoughts: [{ ...thought(sermon), isLocked: false }] } : sermon);
    const mac = await world.device('mac');
    await mac.open(ref);
    mac.goOffline();
    await lock(mac, true, false);
    await lock(mac, false);
    await lock(mac, true);
    await lock(mac, false);
    await deliverOne(mac);
    const phone = await world.device('phone');
    await phone.open(ref);
    if (mode === 'phone last') await lock(mac, true);
    await lock(phone, true, false);
    await lock(phone, false);
    if (mode !== 'already explicit') expect(thought((await world.snapshot(ref)).value)).not.toHaveProperty('isLocked');
    if (mode === 'unknown time') jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
    if (mode !== 'phone last') await lock(mac, true, mode !== 'before autosave');
    const proof = editor(mac).getState().checkpoint.thoughtLockDrafts!.card;
    expect(proof.action).toMatchObject({ before: false, after: true });
    // An answer to the earlier lock now arrives. The queued unlock still separates it from the last lock.
    await deliverOne(mac);
    expect(thought(mac.shown(ref).draft).isLocked).toBe(true);
    expect(droppedProof()).toEqual([]);
    await mac.reload();
    if (mode === 'before autosave') {
      const copies = await mac.run(() => mac.engine.listRecoverable());
      const copy = copies.find(item => item.record.checkpoint.thoughtLockDrafts?.card);
      expect(copy?.record.checkpoint.thoughtLockDrafts?.card).toEqual(proof);
      expect(thought(copy!.record.checkpoint.draft).isLocked).toBe(true);
      return;
    }
    await mac.open(ref);
    await mac.goOnline();
    await mac.refresh(ref);
    await world.settle();
    if (mode === 'unknown time') {
      expect(mac.shown(ref).status.phase).toBe('conflict');
      expect(thought(mac.shown(ref).draft).isLocked).toBe(true);
      expect(Boolean(thought((await world.snapshot(ref)).value).isLocked)).toBe(false);
      return;
    }
    const saved = (await world.snapshot(ref)).value;
    expect(Boolean(thought(saved).isLocked)).toBe(mode !== 'phone last');
    expect(thought(saved).text).toBe(thought(sermon).text);
    expect(await world.questions()).toEqual([]);
  });
