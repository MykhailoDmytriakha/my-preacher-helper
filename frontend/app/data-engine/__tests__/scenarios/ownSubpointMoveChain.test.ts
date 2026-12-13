/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue, type WorldDevice } from '@test-utils/deviceWorld';

import { captureOutlineSubpointMove } from '@/data-engine/outlineSubpointMove';
import { requestOwnerJson } from '@/services/ownerHttpTransport.client';
import { placeOutlineSubpoint, type OutlineSubpointGap } from '@/utils/outlineDnd';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DataCommand, DocumentData } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

/**
 * ONE DEVICE, ITS OWN CHAIN: a sub-point is moved right after the same person changed the plan, before the
 * server has answered that change — without a network, or faster than the answer. Every step is the person's
 * own, in the order made, so the server takes the chain as it is: no version question, and the sub-points keep
 * the positions the page gave them. Run on the full path: the device's queue, the command server and its stored
 * record of sub-point placements.
 */
const sub = (id: string, position: number) => ({ id, text: id, position });
const outline: SermonOutline = {
  introduction: [{ id: 'welcome', text: 'Welcome', subPoints: [sub('hook', 1000), sub('question', 2750)] }],
  main: [{ id: 'grace', text: 'Grace', subPoints: [sub('given', 1000), sub('received', 4000)] }, { id: 'faith', text: 'Faith' }],
  conclusion: [],
};
const asData = (plan: SermonOutline) => plan as unknown as DocumentData;
// Two thoughts stand under «question»: they go wherever it goes.
const thoughts = [{ id: 'q1', text: 'First', tags: [], date: '2026-11-12', outlinePointId: 'welcome', subPointId: 'question' },
  { id: 'q2', text: 'Second', tags: [], date: '2026-11-12', outlinePointId: 'welcome', subPointId: 'question' }];
const lists = { introduction: ['q1', 'q2'], main: [], conclusion: [], ambiguous: [] };
const seed = (): DocumentData => ({ ...sermonValue(), outline: asData(outline), thoughts, structure: lists, thoughtsBySection: lists });
/** The update commands that reached the server, in order: the revisions their signed moves named. */
const named = () => jest.mocked(requestOwnerJson).mock.calls.flatMap(([url, options]) => {
  const command = String(url).includes('/commands') ? (options as { payload?: DataCommand }).payload : undefined;
  return command?.kind === 'update' ? [(command.outlineSubpointMoves ?? []).map(stamp => stamp.observedRevision)] : [];
});

describe('a sub-point moved right after the person\'s own change of the plan', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());
  const open = async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, seed());
    const mac = await world.device('mac');
    const editor = await mac.open(sermonRef);
    jest.mocked(requestOwnerJson).mock.calls.length = 0;
    return { mac, editor };
  };
  const shownPlan = (editor: ManagedEditor) => editor.getState().checkpoint.draft!.outline as unknown as SermonOutline;
  /** A change of composition, as the page's buttons write it: an ordinary write of the plan, without a signature. */
  const change = (mac: WorldDevice, editor: ManagedEditor, edit: (plan: SermonOutline) => SermonOutline) =>
    mac.run(() => editor.commit(value => replaceSermonOutline(value as unknown as Sermon, edit(value!.outline as unknown as SermonOutline)) as unknown as DocumentData));
  /** The signed move, as the structure writer makes it: the plan shown, the place, and the version of the saved copy. */
  const move = (mac: WorldDevice, editor: ManagedEditor, subPointId: string, gap: OutlineSubpointGap, position?: number) => mac.run(async () => {
    const before = shownPlan(editor), after = placeOutlineSubpoint(before, subPointId, gap, position)!;
    const stamp = captureOutlineSubpointMove(before, after, subPointId, editor.getState().checkpoint.confirmed.metadata?.revision ?? 0, mac.clock.capture('owner') ?? null)!;
    await editor.commit(value => replaceSermonOutline(value as unknown as Sermon, after) as unknown as DocumentData, { kind: 'outline-subpoint-placement', move: stamp });
    return after;
  });
  const stored = async () => (await world.snapshot(sermonRef)).value?.outline as unknown as SermonOutline;
  /** Where the server keeps the thoughts of «question», and how many writes it took since the seed. */
  const kept = async () => {
    const saved = await world.snapshot(sermonRef);
    return { under: (saved.value?.thoughts as { id: string; outlinePointId?: string }[]).map(thought => thought.outlinePointId), writes: saved.metadata!.revision - 1 };
  };
  const swapped = (plan: SermonOutline): SermonOutline => ({ ...plan, introduction: [{ ...plan.introduction[0], subPoints: [sub('question', 1000), sub('hook', 2750)] }] });
  const underGrace: OutlineSubpointGap = { parentId: 'grace', previous: 'given', next: 'received' };

  it.each([false, true])('keeps both moves if a signed arrival sorts the same displayed neighbours (reversed storage %s)', async reversed => {
    world = new DeviceWorld();
    const target = outline.main[0];
    const initial = reversed ? { ...outline, main: [{ ...target, subPoints: [...target.subPoints!].reverse() }, outline.main[1]] } : outline;
    await world.seed(sermonRef, { ...seed(), outline: asData(initial) });
    const mac = await world.device('mac'), phone = await world.device('phone');
    const editor = await mac.open(sermonRef), other = await phone.open(sermonRef);
    mac.goOffline();
    await move(mac, editor, 'question', underGrace);
    await move(mac, editor, 'question', { parentId: 'faith', previous: null, next: null });
    await world.advance(60_000);
    await move(phone, other, 'hook', { parentId: 'grace', previous: 'received', next: null });
    await world.settle();
    await mac.goOnline();

    expect(await world.questions()).toEqual([]);
    expect((await stored()).main[0].subPoints).toEqual([...target.subPoints!, sub('hook', 5000)]);
    expect((await stored()).main[1].subPoints).toEqual([sub('question', 1000)]);
    expect(await kept()).toEqual({ under: ['faith', 'faith'], writes: 3 });
  });

  it('does not assume the shown order held still when only the positions changed without a signed move', async () => {
    const { mac, editor } = await open();
    const phone = await world.device('phone'), other = await phone.open(sermonRef);
    mac.goOffline();
    await move(mac, editor, 'question', underGrace);
    await world.advance(60_000);
    const reordered = { ...outline, introduction: [{ ...outline.introduction[0], subPoints: [sub('hook', 1000), sub('question', 500)] }] };
    await change(phone, other, () => reordered);
    await world.settle();
    expect(await stored()).toEqual(reordered);
    await mac.goOnline();

    expect(await world.questions()).toMatchObject([{ device: 'mac', kind: 'conflict' }]);
    expect(await stored()).toEqual(reordered);
    expect(await kept()).toEqual({ under: ['welcome', 'welcome'], writes: 1 });
  });

  it.each(['old sermon', 'old sermon then reopen', 'move twice', 'new sermon'] as const)(
    'keeps a move made before the answer that first names the sermon (%s)', async mode => {
      world = new DeviceWorld();
      if (mode !== 'new sermon') world.server.documents.set('sermons/sermon-x', JSON.parse(JSON.stringify(seed())));
      const mac = await world.device('mac');
      let editor = await mac.open(sermonRef, mode === 'new sermon');
      expect(editor.getState().checkpoint.confirmed.metadata).toBeNull();
      mac.goOffline();
      jest.mocked(requestOwnerJson).mock.calls.length = 0;
      await mac.run(() => editor.commit(() => ({ ...seed(), title: 'Prepared while offline' })));
      if (mode === 'old sermon then reopen') {
        await mac.leave(sermonRef, false);
        await mac.reload();
        mac.goOffline();
        editor = await mac.open(sermonRef);
      }
      const first = await move(mac, editor, 'question', underGrace);
      const last = mode === 'move twice'
        ? await move(mac, editor, 'question', { parentId: 'faith', previous: null, next: null })
        : first;
      await mac.goOnline();
      expect(await world.questions()).toEqual([]);
      expect(await stored()).toEqual(last);
      expect(await kept()).toEqual({ under: mode === 'move twice' ? ['faith', 'faith'] : ['grace', 'grace'],
        writes: mode === 'move twice' ? 2 : 1 });
      expect(named()).toEqual(mode === 'new sermon' ? [[1]] : mode === 'move twice' ? [[], [1], [2]] : [[], [1]]);
    });

  it.each([true, false])('respects the later move on the phone during the first save of an old sermon (clock %s)', async clock => {
    world = new DeviceWorld();
    world.server.documents.set('sermons/sermon-x', JSON.parse(JSON.stringify(seed())));
    const mac = await world.device('mac');
    const editor = await mac.open(sermonRef);
    expect(editor.getState().checkpoint.confirmed.metadata).toBeNull();
    if (!clock) jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
    mac.goOffline();
    await mac.run(() => editor.commit(value => ({ ...value!, title: 'New heading' })));
    await move(mac, editor, 'question', underGrace);
    // Only the title has reached the server when the phone reads the plan.
    const send = mac.transport.send;
    mac.transport.send = async command => {
      const result = await send(command);
      mac.goOffline();
      mac.transport.send = send;
      return result;
    };
    await mac.goOnline();
    expect((await world.snapshot(sermonRef)).metadata?.revision).toBe(1);
    await world.advance(60_000);
    const phone = await world.device('phone');
    const other = await phone.open(sermonRef);
    phone.goOffline();
    const last = await move(phone, other, 'question', { parentId: 'faith', previous: null, next: null });
    await mac.goOnline();
    expect(await kept()).toEqual({ under: ['grace', 'grace'], writes: 1 });
    await phone.goOnline();
    if (!clock) {
      expect(await world.questions()).toMatchObject([{ device: 'phone', kind: 'conflict' }]);
      expect(await kept()).toEqual({ under: ['grace', 'grace'], writes: 1 });
      return;
    }
    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(last);
    expect(await kept()).toEqual({ under: ['faith', 'faith'], writes: 2 });
  });

  it('does not restore a point removed while an earlier sub-point move was waiting to be delivered', async () => {
    const { mac, editor } = await open();
    const phone = await world.device('phone');
    await phone.open(sermonRef);
    mac.goOffline();
    await move(mac, editor, 'question', underGrace);
    await phone.save(sermonRef, value => replaceSermonOutline(value as unknown as Sermon,
      { ...outline, main: outline.main.filter(point => point.id !== 'grace') }) as unknown as DocumentData);

    await mac.goOnline();

    expect(named()).toEqual([[], [1]]);
    expect(await stored()).toEqual({ ...outline, main: [outline.main[1]] });
    expect(await kept()).toEqual({ under: ['welcome', 'welcome'], writes: 1 });
  });

  it('without a network: two sub-points change places, then one of them goes to another point', async () => {
    const { mac, editor } = await open();
    mac.goOffline();
    await change(mac, editor, swapped);
    const wanted = await move(mac, editor, 'question', underGrace);
    await mac.goOnline();

    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(wanted);
    // Two commands: the ordinary change, then the move — and the move names the answer to the change, revision 2.
    expect(named()).toEqual([[], [2]]);
    expect(await kept()).toEqual({ under: ['grace', 'grace'], writes: 2 });
  });

  it('faster than the answer: the same two steps with the network on', async () => {
    const { mac, editor } = await open();
    await change(mac, editor, swapped);
    const wanted = await move(mac, editor, 'question', underGrace);
    // The move is made while the change is still on its way: the server has not been written yet.
    expect((await world.snapshot(sermonRef)).metadata!.revision).toBe(1);
    await world.settle();

    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(wanted);
    expect(named()).toEqual([[], [2]]);
    expect(await kept()).toEqual({ under: ['grace', 'grace'], writes: 2 });
  });

  it('without a network: a sub-point is added, another is removed, then a third goes to another point', async () => {
    const { mac, editor } = await open();
    mac.goOffline();
    await change(mac, editor, plan => ({ ...plan, main: [{ ...plan.main[0], subPoints: [...plan.main[0].subPoints!, sub('kept', 5000)] }, plan.main[1]] }));
    await change(mac, editor, plan => ({ ...plan, introduction: [{ ...plan.introduction[0], subPoints: plan.introduction[0].subPoints!.filter(entry => entry.id !== 'hook') }] }));
    const wanted = await move(mac, editor, 'question', { parentId: 'faith', previous: null, next: null });
    await mac.goOnline();

    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(wanted);
    // The run reaches back through both ordinary changes: the move names revision 3.
    expect(named()).toEqual([[], [], [3]]);
    expect(await kept()).toEqual({ under: ['faith', 'faith'], writes: 3 });
  });

  it('without a network: a save that changes nothing stands between the change and the move', async () => {
    const { mac, editor } = await open();
    mac.goOffline();
    await change(mac, editor, swapped);
    await change(mac, editor, plan => plan);
    const wanted = await move(mac, editor, 'question', underGrace);
    await mac.goOnline();

    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(wanted);
    // The save that changed nothing wrote no revision; the move names the answer to the change.
    expect(named().at(-1)).toEqual([2]);
    expect(await kept()).toEqual({ under: ['grace', 'grace'], writes: 2 });
  });

  it('without a network: the screen had not yet drawn the own change when the sub-point was moved', async () => {
    const { mac, editor } = await open();
    mac.goOffline();
    // The own change: a sub-point is added at the end of «grace». The board still shows the plan without it.
    const shown = shownPlan(editor);
    await change(mac, editor, plan => ({ ...plan, main: [{ ...plan.main[0], subPoints: [...plan.main[0].subPoints!, sub('kept', 5000)] }, plan.main[1]] }));
    await mac.run(async () => {
      const stamp = captureOutlineSubpointMove(shown, placeOutlineSubpoint(shown, 'question', underGrace)!, 'question', 1, mac.clock.capture('owner') ?? null)!;
      await editor.commit(value => replaceSermonOutline(value as unknown as Sermon, placeOutlineSubpoint(value!.outline as unknown as SermonOutline, 'question', underGrace)!) as unknown as DocumentData,
        { kind: 'outline-subpoint-placement', move: stamp });
    });
    await mac.goOnline();

    // Every step is the person's own: nothing is asked, and both are kept.
    expect(await world.questions()).toEqual([]);
    expect((await stored()).main[0].subPoints!.map(entry => entry.id)).toEqual(['given', 'question', 'received', 'kept']);
    expect(named()).toEqual([[], [2]]);
    expect(await kept()).toEqual({ under: ['grace', 'grace'], writes: 2 });
  });

  it('without a network: the page is reloaded between the change and the move', async () => {
    const { mac, editor } = await open();
    mac.goOffline();
    await change(mac, editor, swapped);
    await mac.reload();
    const reopened = await mac.open(sermonRef);
    const wanted = await move(mac, reopened, 'question', underGrace);
    await mac.goOnline();

    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(wanted);
    expect(named().at(-1)).toEqual([2]);
    expect(await kept()).toEqual({ under: ['grace', 'grace'], writes: 2 });
    void editor;
  });

  it('without a network: a change, a reload, a thought reworded, the sermon closed and opened again, then the move', async () => {
    const { mac } = await open();
    mac.goOffline();
    const first = await mac.open(sermonRef);
    await change(mac, first, swapped);
    await mac.reload();
    const second = await mac.open(sermonRef);
    await mac.run(() => second.commit(value => ({ ...value!, thoughts: (value!.thoughts as DocumentData[]).map(thought => thought.id === 'q1' ? { ...thought, text: 'Reworded' } : thought) })));
    await mac.leave(sermonRef);
    const third = await mac.open(sermonRef);
    const wanted = await move(mac, third, 'question', underGrace);
    await mac.goOnline();

    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(wanted);
    // Three writes — the change, the reworded thought, the move — and the move names the last answer before it.
    expect(named().at(-1)).toEqual([3]);
    expect(await kept()).toEqual({ under: ['grace', 'grace'], writes: 3 });
    expect(((await world.snapshot(sermonRef)).value?.thoughts as { id: string; text: string }[]).find(thought => thought.id === 'q1')?.text).toBe('Reworded');
  });

  it('«Отменить» pressed before the move is answered: the sub-points keep the positions the page gave', async () => {
    const { mac, editor } = await open();
    const home: OutlineSubpointGap = { parentId: 'welcome', previous: 'hook', next: null };
    await move(mac, editor, 'question', underGrace);
    await move(mac, editor, 'question', home, 2750);
    expect((await world.snapshot(sermonRef)).metadata!.revision).toBe(1);
    await world.settle();

    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(outline);
    // Both moves were written, the way back naming the answer to the move; the thoughts went and came back.
    expect(named()).toEqual([[1], [2]]);
    expect(await kept()).toEqual({ under: ['welcome', 'welcome'], writes: 2 });
  });

  it('without a network: a move and its way back', async () => {
    const { mac, editor } = await open();
    mac.goOffline();
    await move(mac, editor, 'question', underGrace);
    await move(mac, editor, 'question', { parentId: 'welcome', previous: 'hook', next: null }, 2750);
    await mac.goOnline();

    expect(await world.questions()).toEqual([]);
    expect(await stored()).toEqual(outline);
    expect(named()).toEqual([[1], [2]]);
    expect(await kept()).toEqual({ under: ['welcome', 'welcome'], writes: 2 });
  });

});

/**
 * THE OTHER SIDE OF THE RULE: when another device wrote in between, the chain is not the person's own any more,
 * and the move is asked about exactly as before — also when the other device's writes leave the sub-points where
 * the gesture found them (it moved one away and back): two of the revisions in between are not this device's.
 */
describe('a sub-point moved right after an own change, while another device changed the plan', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());
  const open = async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, seed());
    const mac = await world.device('mac'), ipad = await world.device('ipad');
    return { mac, editor: await mac.open(sermonRef), ipad, other: await ipad.open(sermonRef) };
  };
  const change = (device: WorldDevice, editor: ManagedEditor, edit: (plan: SermonOutline) => SermonOutline) =>
    device.run(() => editor.commit(value => replaceSermonOutline(value as unknown as Sermon, edit(value!.outline as unknown as SermonOutline)) as unknown as DocumentData));
  const move = (device: WorldDevice, editor: ManagedEditor, subPointId: string, gap: OutlineSubpointGap, position?: number) => device.run(async () => {
    const before = editor.getState().checkpoint.draft!.outline as unknown as SermonOutline, after = placeOutlineSubpoint(before, subPointId, gap, position)!;
    const stamp = captureOutlineSubpointMove(before, after, subPointId, editor.getState().checkpoint.confirmed.metadata!.revision, device.clock.capture('owner') ?? null)!;
    await editor.commit(value => replaceSermonOutline(value as unknown as Sermon, after) as unknown as DocumentData, { kind: 'outline-subpoint-placement', move: stamp });
  });
  const places = async () => {
    const plan = (await world.snapshot(sermonRef)).value?.outline as unknown as SermonOutline;
    return Object.fromEntries([...plan.introduction, ...plan.main].map(point => [point.id, (point.subPoints ?? []).map(entry => entry.id)]));
  };
  // One question, on this device, about the plan (and, where the thoughts would stand elsewhere, about them too).
  const asked = [expect.objectContaining({ device: 'mac', document: 'sermons/sermon-x', kind: 'conflict', fields: expect.arrayContaining(['outline']) })];
  const underGrace: OutlineSubpointGap = { parentId: 'grace', previous: 'given', next: 'received' };
  const underFaith: OutlineSubpointGap = { parentId: 'faith', previous: null, next: null };
  const withKept = (plan: SermonOutline): SermonOutline => ({ ...plan, main: [{ ...plan.main[0], subPoints: [...plan.main[0].subPoints!, sub('kept', 5000)] }, plan.main[1]] });

  it.each(['mine', 'mine twice', 'other', 'other then mine'] as const)(
    'a move on a board still showing the old list after the server answered (%s)', async author => {
      const { mac, editor, ipad, other } = await open();
      const shown = editor.getState().checkpoint.draft!.outline as unknown as SermonOutline;
      if (author.startsWith('other')) {
        await change(ipad, other, withKept);
        await world.settle();
        await mac.refresh(sermonRef);
      } else {
        await change(mac, editor, withKept);
        await world.settle();
      }
      const twice = author === 'mine twice' || author === 'other then mine';
      if (twice) {
        await change(mac, editor, plan => ({ ...plan, main: [plan.main[0], { ...plan.main[1], subPoints: [sub('trust', 1000)] }] }));
        await world.settle();
      }
      const revision = twice ? 3 : 2;
      expect(editor.getState().checkpoint.confirmed.metadata?.revision).toBe(revision);
      await mac.run(async () => {
        const stamp = captureOutlineSubpointMove(shown, placeOutlineSubpoint(shown, 'question', underGrace)!, 'question', 1, mac.clock.capture('owner') ?? null)!;
        await editor.commit(value => replaceSermonOutline(value as unknown as Sermon,
          placeOutlineSubpoint(value!.outline as unknown as SermonOutline, 'question', underGrace)!) as unknown as DocumentData,
        { kind: 'outline-subpoint-placement', move: stamp });
      });
      await world.settle();
      // Nobody else moved this sub-point: a row added on the other device is not a second move.
      expect(await world.questions()).toEqual([]);
      expect((await places()).grace).toEqual(['given', 'question', 'received', 'kept']);
      expect(named().at(-1)).toEqual([author.startsWith('mine') ? revision : 1]);
    },
  );

  it('leaves the sub-point where the other device carried it later', async () => {
    const { mac, editor, ipad, other } = await open();
    mac.goOffline();
    await change(mac, editor, withKept);
    await move(mac, editor, 'question', underGrace);
    await world.advance(60_000);
    await move(ipad, other, 'question', underFaith);
    await world.settle();
    await mac.goOnline();

    expect(await world.questions()).toEqual([]);
    expect(await places()).toEqual({ welcome: ['hook'], grace: ['given', 'received', 'kept'], faith: ['question'] });
  });

  it('leaves the sub-point where the other device brought it back later', async () => {
    const { mac, editor, ipad, other } = await open();
    mac.goOffline();
    await change(mac, editor, withKept);
    await move(mac, editor, 'question', underGrace);
    await world.advance(60_000);
    await move(ipad, other, 'question', underFaith);
    await world.settle();
    await move(ipad, other, 'question', { parentId: 'welcome', previous: 'hook', next: null }, 2750);
    await world.settle();
    await mac.goOnline();

    expect(await world.questions()).toEqual([]);
    expect(await places()).toEqual({ welcome: ['hook', 'question'], grace: ['given', 'received', 'kept'], faith: [] });
  });

  it('asks when the same sub-point was carried on both devices and neither has a clock', async () => {
    const { mac, editor, ipad, other } = await open();
    jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
    jest.spyOn(ipad.clock, 'capture').mockReturnValue(undefined);
    mac.goOffline();
    await change(mac, editor, withKept);
    await move(mac, editor, 'question', underGrace);
    await move(ipad, other, 'question', underFaith);
    await world.settle();
    await mac.goOnline();

    expect(await world.questions()).toEqual(asked);
    expect(await places()).toEqual({ welcome: ['hook'], grace: ['given', 'received', 'kept'], faith: ['question'] });
  });

  it('moves the sub-point although the other device added another one', async () => {
    const { mac, editor, ipad, other } = await open();
    mac.goOffline();
    await change(mac, editor, withKept);
    await move(mac, editor, 'question', underGrace);
    await change(ipad, other, plan => ({ ...plan, main: [plan.main[0], { ...plan.main[1], subPoints: [sub('trust', 1000)] }] }));
    await world.settle();
    await mac.goOnline();

    expect(await world.questions()).toEqual([]);
    expect(await places()).toEqual({ welcome: ['hook'], grace: ['given', 'question', 'received', 'kept'], faith: ['trust'] });
  });
});
