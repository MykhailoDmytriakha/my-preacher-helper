/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import { requestOwnerJson } from '@/services/ownerHttpTransport.client';

import type { ActionTime } from '@/data-engine/actionClock';
import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };

let world: DeviceWorld;
afterEach(() => {
  world?.dispose();
  jest.restoreAllMocks();
});

const pastTime = (offsetMs: number, widthMs = 10): ActionTime => ({
  earliestMs: world.now - 600_000 + offsetMs,
  latestMs: world.now - 600_000 + offsetMs + widthMs,
});

describe('a document created offline and changed from a list before its creation is answered', () => {
  it('a service order created offline and renamed from the list keeps the time of the rename, so a later rename on the phone wins without a question', async () => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'serviceOrders', id: 'so-3d1' };
    const laptop = await world.device('laptop');
    const phone = await world.device('phone');

    const oneShotCreate = async (device: typeof laptop, value: DocumentData) => {
      await device.run(async () => {
        const ed = await device.engine.createEditor(ref, `action-create:${ref.id}:${Math.random()}`);
        try { await ed.commit(() => value); } finally { await ed.close({ flush: false }); }
      });
    };
    const oneShotCommit = async (device: typeof laptop, updater: (cur: DocumentData | null) => DocumentData, action?: Parameters<ManagedEditor['commit']>[1]) => {
      await device.run(async () => {
        const ed = await device.engine.openEditor(ref, `action-commit:${ref.id}:${Math.random()}`);
        try { await ed.commit(updater, action); } finally { await ed.close({ flush: false }); }
      });
    };

    laptop.goOffline();
    await oneShotCreate(laptop, { ...base, title: 'Order 0', rank: 1000, steps: [] });
    await world.settle();

    // What the list shows for an order whose creation is still queued: the rename must be made on that order's first version.
    const view = await laptop.run(() => laptop.engine.readCollection('serviceOrders'));
    const row = view.documents?.find(d => d.resource.id === ref.id);
    expect(row?.value?.title).toBe('Order 0');

    // The list renames through the title the row shows (`useServiceOrdersEngine.shownTitle`).
    const seen = row?.submittedTitle;
    await oneShotCommit(laptop, cur => ({ ...cur!, title: 'Order Laptop' }),
      seen ? { kind: 'service-order-title', title: { seen, time: pastTime(100_000) } } : undefined);

    // The creation reaches the server, its answer is lost.
    const orig = jest.mocked(requestOwnerJson).getMockImplementation()!;
    let dropped = false;
    jest.mocked(requestOwnerJson).mockImplementation(async (url: string, init?: unknown) => {
      const res = await orig(url, init as never);
      if (!dropped && url.includes('/commands') && (init as { method?: string } | undefined)?.method === 'POST') {
        dropped = true;
        throw new Error('network lost after create');
      }
      return res;
    });
    await laptop.goOnline();
    await world.settle();
    laptop.goOffline();
    jest.mocked(requestOwnerJson).mockImplementation(orig);

    // The phone renames the order later.
    const phoneEditor = await phone.open(ref);
    await phone.run(() => {
      const meta = phoneEditor.getState().checkpoint.confirmed.metadata!;
      return phoneEditor.commit(cur => ({ ...cur!, title: 'Order Phone Later' }), {
        kind: 'service-order-title',
        title: { seen: { title: 'Order 0', generation: meta.generation, revision: meta.revision }, time: pastTime(300_000) },
      });
    });
    await world.settle();

    await laptop.goOnline();
    await world.settle();
    await world.advance(5000);

    // The laptop's rename is older than the phone's: the phone's stands and nobody is asked.
    expect(await world.questions()).toEqual([]);
    expect((await world.snapshot(ref)).value!.title).toBe('Order Phone Later');
  });

  it('a prayer created offline and given a second status from the list keeps the order of both, so a later status on the phone wins without a question', async () => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'prayerRequests', id: 'pr-3d2' };
    const laptop = await world.device('laptop');
    const phone = await world.device('phone');

    const oneShotCreate = async (device: typeof laptop, value: DocumentData) => {
      await device.run(async () => {
        const ed = await device.engine.createEditor(ref, `action-create:${ref.id}:${Math.random()}`);
        try { await ed.commit(() => value); } finally { await ed.close({ flush: false }); }
      });
    };
    const oneShotCommit = async (device: typeof laptop, updater: (cur: DocumentData | null) => DocumentData, action?: Parameters<ManagedEditor['commit']>[1]) => {
      await device.run(async () => {
        const ed = await device.engine.openEditor(ref, `action-commit:${ref.id}:${Math.random()}`);
        try { await ed.commit(updater, action); } finally { await ed.close({ flush: false }); }
      });
    };

    laptop.goOffline();
    // The prayer is created offline.
    await oneShotCreate(laptop, { ...base, title: 'Prayer 0', status: 'active', updates: [] });
    await world.settle();
    // From the list: marked answered.
    const answeredAt = '2026-11-12T13:00:00.000Z';
    await oneShotCommit(laptop, cur => ({ ...cur!, status: 'answered', answeredAt }), {
      kind: 'prayer-status',
      status: { time: pastTime(100_000), fields: ['status', 'answeredAt'] },
    });
    await world.settle();

    // Check what the list view exposes for submittedPrayerStatus!
    const view = await laptop.run(() => laptop.engine.readCollection('prayerRequests'));
    const row = view.documents?.find(d => d.resource.id === ref.id);
    expect(row?.value?.status).toBe('answered');
    // From the list again: marked not answered, on the opening the row shows.
    await oneShotCommit(laptop, cur => ({ ...cur!, status: 'not_answered' }), {
      kind: 'prayer-status',
      status: { time: pastTime(200_000), fields: ['status'], ...(row?.submittedPrayerStatus && { opening: row.submittedPrayerStatus }) },
    });
    const orig = jest.mocked(requestOwnerJson).getMockImplementation()!;
    let dropped = false;
    jest.mocked(requestOwnerJson).mockImplementation(async (url: string, init?: unknown) => {
      const res = await orig(url, init as never);
      if (!dropped && url.includes('/commands') && (init as { method?: string } | undefined)?.method === 'POST') {
        dropped = true;
        throw new Error('network lost after create');
      }
      return res;
    });
    await laptop.goOnline();
    await world.settle();
    laptop.goOffline();
    jest.mocked(requestOwnerJson).mockImplementation(orig);

    const phoneEditor = await phone.open(ref);
    await phone.run(() => phoneEditor.commit(cur => ({ ...cur!, status: 'answered', answeredAt: '2026-11-12T14:00:00.000Z' }), {
      kind: 'prayer-status',
      status: { time: pastTime(300_000), fields: ['status', 'answeredAt'] },
    }));
    await world.settle();

    await laptop.goOnline();
    await world.settle();
    await world.advance(5000);

    // Order holds for a prayer made offline although its row shows no submitted status: the status chain follows the queued Save itself.
    expect(await world.questions()).toEqual([]);
    expect((await world.snapshot(ref)).value!.status).toBe('answered');
  });
});
