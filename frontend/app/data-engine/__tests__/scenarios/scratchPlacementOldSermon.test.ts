/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { outlinePointGap, outlinePointOrder, projectOutlinePoint, type OutlinePointGap } from '@/utils/outlineDnd';
import { placeScratchNotes, type ScratchPlace } from '@/utils/scratchPlacement';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import type { DocumentData, Json, OutlinePointPlacementCapture } from '@/data-engine/types';
import type { ScratchNote, Sermon, SermonOutline } from '@/models/models';

/**
 * A SERMON WRITTEN BEFORE THE DATA ENGINE: the stored document has no service fields, and its plan may carry shapes the
 * app no longer writes. A sketch moved in it behaves as in a new sermon, and leaves the person's next moves alone.
 */
const notes: ScratchNote[] = [{ id: 'sketch', text: 'A sketch', createdAt: '2026-12-05T12:00:00.000Z' }];
const outline = { introduction: [{ id: 'opening', text: 'Opening' }], main: [{ id: 'grace', text: 'Grace' }, { id: 'faith', text: 'Faith' }], conclusion: [] };
const underGrace: ScratchPlace = { section: 'main', pointId: 'grace', subPointId: null };
const first: OutlinePointGap = { section: 'introduction', previous: null, next: 'opening' };

describe('a sketch moved in a sermon stored before the engine', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());

  async function openOffline(plan: unknown = outline) {
    world = new DeviceWorld();
    const lists = { introduction: [], main: [], conclusion: [], ambiguous: [] };
    world.server.documents.set('sermons/sermon-x', JSON.parse(JSON.stringify({ ...sermonValue(), createdAt: '2026-01-01',
      thoughts: [], structure: lists, thoughtsBySection: lists, outline: plan, scratch: notes })));
    const phone = await world.device('phone');
    const editor = await phone.open(sermonRef);
    expect(editor.getState().checkpoint.confirmed.metadata).toBeNull();
    phone.goOffline();
    const time = () => phone.clock.capture('owner') ?? null;
    const next = <T>(act: () => Promise<T>) => phone.run(act).then(() => world.advance(1500));
    return { phone, title: () => next(() => editor.commit(value => ({ ...value!, title: 'Typed without the network' }))),
      sketch: () => next(() => editor.commit(value => ({ ...value!,
        scratch: placeScratchNotes(value!.scratch as unknown as ScratchNote[], ['sketch'], underGrace) as unknown as Json }),
      { kind: 'sermon-scratch-placement', move: { ids: ['sketch'], place: underGrace, beforeId: null, time: time() } })),
      point: () => next(() => {
        const before = editor.getState().checkpoint.draft!.outline as unknown as SermonOutline;
        const move: OutlinePointPlacementCapture = { generation: null, before: outlinePointOrder(before), after: outlinePointOrder(projectOutlinePoint(before, 'faith', first)!),
          placement: { pointId: 'faith', opening: outlinePointGap(before, 'faith')!, destination: first, observedRevision: 0, time: time() } };
        return editor.commit(value => {
          const sermon = value as unknown as Sermon;
          return replaceSermonOutline(sermon, projectOutlinePoint(sermon.outline!, 'faith', first)!) as unknown as DocumentData;
        }, { kind: 'outline-point-placement', move });
      }) };
  }

  it.each([
    { chain: ['title', 'point'] }, { chain: ['sketch', 'point'] }, { chain: ['title', 'sketch', 'point'] }, { chain: ['sketch', 'title', 'point'] },
  ] as const)('asks nothing about the person\'s own offline chain: $chain', async ({ chain }) => {
    const opened = await openOffline();
    for (const step of chain) await opened[step]();
    await opened.phone.goOnline();
    await world.settle();
    expect(await world.questions()).toEqual([]);
    const saved = (await world.snapshot(sermonRef)).value as unknown as Sermon;
    expect(saved.outline!.introduction.map(point => point.id)).toEqual(['faith', 'opening']);
    if ((chain as readonly string[]).includes('sketch')) expect(saved.scratch).toEqual([expect.objectContaining({ id: 'sketch', outlinePointId: 'grace' })]);
    if ((chain as readonly string[]).includes('title')) expect(saved.title).toBe('Typed without the network');
  });

  it.each([
    { stored: 'sub-points of a point', plan: { ...outline, introduction: [{ ...outline.introduction[0], subPoints: null }] } },
    { stored: 'sub-points of the point the sketch goes to', plan: { ...outline, main: [{ ...outline.main[0], subPoints: null }, outline.main[1]] } },
    { stored: 'a section', plan: { ...outline, conclusion: null } },
  ])('moves a sketch in a plan that stores an empty list as null ($stored)', async ({ plan }) => {
    const opened = await openOffline(plan);
    await opened.sketch();
    await opened.phone.goOnline();
    await world.settle();
    expect(await world.questions()).toEqual([]);
    const saved = (await world.snapshot(sermonRef)).value as unknown as Sermon;
    expect(saved.scratch).toEqual([expect.objectContaining({ id: 'sketch', outlinePointId: 'grace' })]);
  });
});
