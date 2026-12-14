/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { captureOutlineSubpointMove } from '@/data-engine/outlineSubpointMove';

import type { ActionTime } from '@/data-engine/actionClock';
import type { DocumentData, ResourceRef } from '@/data-engine/types';
import type { SermonOutline } from '@/models/models';

const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };

let world: DeviceWorld;
afterEach(() => {
  world?.dispose();
  jest.restoreAllMocks();
});

const pastTime = (offsetMs: number): ActionTime => ({
  earliestMs: world.now - 600_000 + offsetMs,
  latestMs: world.now - 600_000 + offsetMs + 10,
});

async function saveWhileDirty(device: Awaited<ReturnType<DeviceWorld['device']>>, ref: ResourceRef) {
  for (let i = 0; i < 6 && device.shown(ref).status.canSave; i += 1) {
    await device.save(ref);
    await world.settle();
    await world.advance(5000);
  }
}

describe('own accepted Saves do not vouch for what another device did between them', () => {
  it.each(['timed', 'untimed'] as const)('a sub-point moved on an old board does not undo the later order of the phone (%s)', async mode => {
    world = new DeviceWorld();
    const outlineOf = (subIds: string[]): SermonOutline => ({
      introduction: [],
      main: [{
        id: 'p1',
        text: 'Point 1',
        subPoints: subIds.map((id, idx) => ({ id, text: `Sub ${id}`, position: (idx + 1) * 1000 })),
      }],
      conclusion: [],
    });
    const subOrder = (doc: DocumentData | null) =>
      ((doc?.outline as unknown as SermonOutline).main[0].subPoints ?? [])
        .slice()
        .sort((a, b) => a.position - b.position)
        .map(s => s.id)
        .join(',');

    await world.seed(sermonRef, { ...sermonValue(), outline: outlineOf(['s1', 's2', 's3']) as unknown as DocumentData, thoughts: [] });
    const laptop = await world.device('laptop');
    const phone = await world.device('phone');
    const laptopEditor = await laptop.open(sermonRef);
    const phoneEditor = await phone.open(sermonRef);

    // Capture Laptop's stale board view at rev 1 (subpoints [s1, s2, s3]) BEFORE Phone's edits
    const staleRev = laptopEditor.getState().checkpoint.confirmed.metadata!.revision;
    const staleOutline = laptopEditor.getState().checkpoint.draft!.outline as unknown as SermonOutline;
    expect(staleRev).toBe(1);

    // Laptop goes offline and makes an unrelated Save 1 (title edit) from rev 1
    laptop.goOffline();
    await laptop.run(async () => {
      const cp = laptopEditor.getState().checkpoint;
      await laptopEditor.edit({ ...cp.draft!, title: 'Laptop title' }, cp);
      await laptopEditor.save();
    });

    // Meanwhile Phone moves s1 away ([s2, s3, s1]) at rev 2, then moves s1 BACK ([s1, s2, s3]) at rev 3 (LATER @ t3=300s, or untimed!)
    const phoneMove = async (order: string[], time: ActionTime | null) => {
      await phone.run(async () => {
        const cp = phoneEditor.getState().checkpoint;
        const rev = cp.confirmed.metadata!.revision;
        const before = cp.draft!.outline as unknown as SermonOutline;
        const after = outlineOf(order);
        const move = captureOutlineSubpointMove(before, after, 's1', rev, time)!;
        await phoneEditor.commit(cur => ({ ...cur!, outline: after as unknown as DocumentData }), {
          kind: 'outline-subpoint-placement',
          move,
        });
      });
      await world.settle();
    };
    await phoneMove(['s2', 's3', 's1'], mode === 'timed' ? pastTime(200_000) : null);
    await phoneMove(['s1', 's2', 's3'], mode === 'timed' ? pastTime(300_000) : null);

    // Laptop reconnects: Save 1 (title) lands at rev 4 (prior=rev 1 -> head=rev 4, NON-ADJACENT because Phone wrote rev 2 & 3!)
    await laptop.goOnline();
    await world.settle();
    await world.advance(2000);
    expect(laptopEditor.getState().checkpoint.confirmed.metadata?.revision).toBe(4);

    // Now a board gesture on Laptop that was signed with stale rev 1 (earlier @ t1=100s, or untimed!) commits moving s1 to [s2, s1, s3]
    const laptopAfter = outlineOf(['s2', 's1', 's3']);
    const staleMove = captureOutlineSubpointMove(
      staleOutline,
      laptopAfter,
      's1',
      staleRev,
      mode === 'timed' ? pastTime(100_000) : null,
    )!;
    await laptop.run(() => laptopEditor.commit(cur => ({ ...cur!, outline: laptopAfter as unknown as DocumentData }), {
      kind: 'outline-subpoint-placement',
      move: staleMove,
    }));
    await world.settle();
    await world.advance(3000);

    const serverOrder = subOrder((await world.snapshot(sermonRef)).value);
    const questions = await world.questions();
    if (mode === 'timed') {
      // Phone's LATER move @300s ([s1, s2, s3]) MUST win over Laptop's EARLIER move @100s ([s2, s1, s3])!
      expect({ serverOrder, questions }).toEqual({ serverOrder: 's1,s2,s3', questions: [] });
    } else {
      // Without clocks, concurrent rev-1 move vs rev-3 move MUST ask, NOT silently overwrite Phone's [s1, s2, s3]!
      expect({ serverOrder, questionCount: questions.length }).toEqual({ serverOrder: 's1,s2,s3', questionCount: 1 });
    }
  }, 30_000);
});
