/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { outlinePointGap, outlinePointOrder, projectOutlinePoint, type OutlinePointGap } from '@/utils/outlineDnd';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import type { DocumentData, OutlinePointPlacementCapture } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

/**
 * ONE DEVICE, THE SAME POINT CARRIED TWICE AT ONCE. The board stores a gesture before the document shows it, so the
 * second one is signed with the version the first was signed with. The person's own order must stand, with no question.
 */
const outline: SermonOutline = { introduction: [], main: ['grace', 'faith', 'works'].map(id => ({ id, text: id })), conclusion: [] };
const toEnd: OutlinePointGap = { section: 'main', previous: 'works', next: null };
const between: OutlinePointGap = { section: 'main', previous: 'faith', next: 'works' };

describe('the same point carried twice before the first answer', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());

  it.each([
    { network: 'online', staged: true }, { network: 'offline', staged: true },
    { network: 'online', staged: false }, { network: 'offline', staged: false },
  ])('keeps the last place ($network, stored before showing: $staged)', async ({ network, staged }) => {
    world = new DeviceWorld();
    await world.seed(sermonRef, { ...sermonValue(), outline: outline as unknown as DocumentData, thoughts: [] });
    const mac = await world.device('mac');
    const editor = await mac.open(sermonRef);
    if (network === 'offline') mac.goOffline();
    const revision = editor.getState().checkpoint.confirmed.metadata!.revision;
    const generation = editor.getState().checkpoint.confirmed.metadata!.generation;
    const move = (before: SermonOutline, destination: OutlinePointGap) => {
      const after = projectOutlinePoint(before, 'grace', destination)!;
      const captured: OutlinePointPlacementCapture = { generation, before: outlinePointOrder(before), after: outlinePointOrder(after),
        placement: { pointId: 'grace', opening: outlinePointGap(before, 'grace')!, destination, observedRevision: revision, time: mac.clock.capture('owner') ?? null } };
      const write = editor.commit(current => {
        const sermon = current as unknown as Sermon;
        return replaceSermonOutline(sermon, projectOutlinePoint(sermon.outline!, 'grace', destination)!) as unknown as DocumentData;
      }, { kind: 'outline-point-placement', move: captured, ...(staged && { storeBeforeShowing: true as const }) });
      return { after, write };
    };
    await mac.run(async () => {
      const first = move(outline, toEnd);
      const second = move(first.after, between);
      await Promise.all([first.write, second.write]);
    });
    if (network === 'offline') await mac.goOnline();
    await mac.run(() => mac.engine.retry());
    expect(await world.questions()).toEqual([]);
    const saved = (await world.snapshot(sermonRef)).value?.outline as unknown as SermonOutline;
    expect(saved.main.map(point => point.id)).toEqual(['faith', 'grace', 'works']);
  });
});
