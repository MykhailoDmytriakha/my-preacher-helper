/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { commitGenerationKey, createCommitCollectionWindow } from '@/data-engine/retention.client';
import { requestOwnerJson } from '@/services/ownerHttpTransport.client';

it.each(['normal', 'lost answer'])('delivers one offline transfer between series across collection and restarts (%s)', async mode => {
  const world = new DeviceWorld();
  try {
    const source = { collection: 'series', id: 'first' }, target = { ...source, id: 'second' };
    const series = { userId: 'owner', title: 'Series', theme: 'Series', bookOrTopic: 'John', status: 'draft',
      createdAt: '2026-11-12', updatedAt: '2026-11-12', items: [], sermonIds: [] };
    const item = { type: 'sermon' as const, refId: sermonRef.id };
    await world.seed(sermonRef, sermonValue());
    await world.seed(source, { ...series, items: [{ ...item, id: 'opening', position: 1 }], sermonIds: [sermonRef.id] });
    await world.seed(target, { ...series, title: 'Second' });
    const mac = await world.device('mac');
    const scope = await mac.run(() => mac.engine.beginMembership());
    const { scopeId } = scope.getState().record;
    const requests = () => mac.run(() => createIndexedDbCommitStore().list('owner'));
    const offers = () => mac.run(() => mac.engine.listMembershipRecovery());
    const collect = () => mac.run(() => createCommitCollectionWindow().begin('owner')());
    const delivery = () => mac.run(() => mac.engine.membershipDelivery(scopeId));
    const http = jest.mocked(requestOwnerJson).mockClear();
    const sent = () => http.mock.calls.flatMap(([url, options]) =>
      url.endsWith('/commands') ? [(options.payload as { operationId: string }).operationId] : []);
    mac.goOffline();
    const ids = await mac.run(async () => {
      await scope.update({ kind: 'assign', targetId: target.id, refs: [item] });
      const saved = await scope.save(mac.clock.capture('owner') ?? null);
      mac.engine.releaseMembership(scopeId);
      return saved;
    });
    await world.settle();
    expect(ids).toHaveLength(2);
    await collect();
    const pending = await requests();
    expect(pending.map(row => row.id)).toEqual(ids);
    await mac.reload();
    expect(await offers()).toMatchObject([{ scopeId, phase: 'submitted', requestIds: ids }]);
    expect((await requests()).map(row => row.id)).toEqual(ids);
    expect(sent()).toEqual([]);
    expect((await world.snapshot(source)).value?.sermonIds).toEqual([sermonRef.id]);

    if (mode === 'lost answer') {
      const send = http.getMockImplementation()!;
      http.mockImplementation(async (...args) => {
        const response = await send(...args);
        if (args[0].endsWith('/commands')) {
          mac.goOffline();
          throw Object.assign(new Error('Lost the answer after the server wrote both series'), { code: 'unavailable' });
        }
        return response;
      });
      await mac.goOnline();
      http.mockImplementation(send);
      expect(sent()).toEqual([ids[0]]);
      const saved = await world.snapshot(target);
      expect(saved.value?.sermonIds).toEqual([sermonRef.id]);
      await collect();
      await mac.reload();
      expect((await requests()).map(row => row.id)).toEqual(ids);
      await mac.goOnline();
      expect(await world.snapshot(target)).toEqual(saved);
    } else await mac.goOnline();
    expect(await offers()).toEqual([]);
    await collect();
    await mac.reload();
    expect(await delivery()).toMatchObject({ phase: 'acknowledged' });
    await mac.run(() => mac.engine.retryMembership(scopeId));
    await world.settle();
    expect(sent()).toEqual(mode === 'lost answer' ? [ids[0], ids[0]] : [ids[0]]);
    expect((await world.snapshot(source)).value?.sermonIds).toEqual([]);
    expect((await world.snapshot(target)).value?.sermonIds).toEqual([sermonRef.id]);
    expect((await world.snapshot(sermonRef)).value?.title).toBe('Original');
    expect(await requests()).toEqual([]);
    const rows = mac.storage.databases.get('preacher-data-engine-state-v1')!;
    for (const row of pending) expect(rows.has(JSON.stringify(commitGenerationKey(row)))).toBe(false);
  } finally { world.dispose(); }
});
