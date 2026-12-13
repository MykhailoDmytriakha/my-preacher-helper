/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { createCommitCollectionWindow } from '@/data-engine/retention.client';
import { requestOwnerJson } from '@/services/ownerHttpTransport.client';

/**
 * BUG-20261202-settled-series-removal-still-offered. Series -> a sermon is taken out of its series. The server writes it, the answer is
 * lost, the page is reloaded. A saved removal must not stay on offer as «Open edit -> Cancel this action» (which would put the
 * sermon back): the engine settles it by reading what the server holds. `others` further series change in between.
 */
const series = { userId: 'owner', title: 'Series', theme: 'Series', bookOrTopic: 'John', status: 'draft', createdAt: '2026-11-12', updatedAt: '2026-11-12', items: [], sermonIds: [] };
const item = { type: 'sermon' as const, refId: sermonRef.id };

async function play(others: number, lostAnswer: boolean) {
  const world = new DeviceWorld();
  const source = { collection: 'series', id: 'first' };
  await world.seed(sermonRef, sermonValue());
  await world.seed(source, { ...series, items: [{ ...item, id: 'opening', position: 1 }], sermonIds: [sermonRef.id] });
  const mac = await world.device('mac'), phone = await world.device('phone');
  const scope = await mac.run(() => mac.engine.beginMembership());
  const { scopeId } = scope.getState().record;
  const http = jest.mocked(requestOwnerJson).mockClear();
  mac.goOffline();
  const ids = await mac.run(async () => {
    await scope.update({ kind: 'remove', refs: [item] });
    const saved = await scope.save(mac.clock.capture('owner') ?? null);
    mac.engine.releaseMembership(scopeId);
    return saved;
  });
  await world.settle();
  if (lostAnswer) {
    const send = http.getMockImplementation()!;
    http.mockImplementation(async (...args) => {
      const response = await send(...args);
      if (args[0].endsWith('/commands')) { mac.goOffline(); throw Object.assign(new Error('Lost the answer'), { code: 'unavailable' }); }
      return response;
    });
    await mac.goOnline();
    http.mockImplementation(send);
  }
  // Other series change meanwhile, on the other device.
  for (let index = 0; index < others; index++) {
    const other = { collection: 'series', id: 'other-' + index };
    await world.seed(other, { ...series, title: 'Other ' + index });
    await phone.run(async () => { const editor = await phone.engine.openEditor(other, 'phone-' + index);
      await editor.commit(value => ({ ...value!, title: 'Renamed ' + index })); editor.close(); });
    await world.settle();
  }
  // The delivered requests leave the queue, and the page restarts: only the saved copies can still say the removal happened.
  await mac.goOnline();
  await world.settle();
  await mac.run(() => createCommitCollectionWindow().begin('owner')());
  await mac.reload();
  await mac.goOnline();
  await world.settle();
  const offers = await mac.run(() => mac.engine.listMembershipRecovery());
  const stored = (await world.snapshot(source)).value?.sermonIds;
  return { world, offers, stored, ids };
}

it.each([
  ['answer arrives', 0, false], ['answer lost', 0, true], ['answer lost, 3 other series changed', 3, true], ['answer lost, 10 other series changed', 10, true],
] as const)('does not offer to cancel a removal the server already holds (%s)', async (_name, others, lost) => {
  const { world, offers, stored } = await play(others, lost);
  try {
    expect(stored).toEqual([]);
    expect(offers).toEqual([]);
  } finally { world.dispose(); }
}, 60000);

