/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { captureOutlinePointPlacement } from '@/data-engine/outlinePointPlacement';
import { processCommand } from '@/data-engine/server';

import type { DocumentData } from '@/data-engine/types';
import type { SermonOutline } from '@/models/models';

const point = (id: string) => ({ id, text: 'Point ' + id, note: 'Keep ' + id });
const plan = (main: string, intro = ''): SermonOutline => ({
  introduction: [...intro].map(point), main: [...main].map(point), conclusion: [],
});
const opening = plan('abcde');
const first = { id: 'd', after: plan('dabce') };
const other = { id: 'e', after: plan('eabcd') };
const between = { id: 'e', after: plan('abecd') };
const crossing = { id: 'c', after: plan('cabde') };
const leaving = { id: 'c', after: plan('abde', 'c') };

const cases = [
  { name: 'the beginning', earlier: first, later: other, expected: plan('edabc') },
  { name: 'after A', earlier: { id: 'd', after: plan('adbce') }, later: { id: 'e', after: plan('aebcd') }, expected: plan('aedbc') },
  { name: 'the end', earlier: { id: 'a', after: plan('bcdea') }, later: { id: 'b', after: plan('acdeb') }, expected: plan('cdeab') },
  { name: 'a neighbor crosses the gap', earlier: between, later: crossing, expected: plan('cabed') },
  { name: 'a neighbor changes section', earlier: between, later: leaving, expected: plan('abed', 'c') },
].flatMap(pair => [false, true].map(reverse => ({ ...pair, reverse })));

describe('two different points moved from the same sermon outline', () => {
  let world: DeviceWorld;
  beforeEach(async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, { ...sermonValue(), outline: opening as unknown as DocumentData });
  });
  afterEach(() => world.dispose());
  const send = async ({ id, after }: typeof first, offset: number | null) => {
    const { generation } = (await world.snapshot(sermonRef)).metadata!;
    const time = offset === null ? null : { earliestMs: world.now - offset - 5, latestMs: world.now - offset };
    const move = captureOutlinePointPlacement(opening, after, id, generation, 1, time)!;
    return processCommand('owner', {
      protocol: 1, owner: 'owner', resource: sermonRef, operationId: 'place-' + id, dependsOn: [], kind: 'update', generation,
      changes: [{ path: ['outline'], before: { exists: true, value: move.before }, after: { exists: true, value: move.after } }],
      outlinePointPlacement: move.placement,
    });
  };

  it.each(cases)('follows the gestures at $name, reverse delivery $reverse', async ({ earlier, later, reverse, expected }) => {
    expect((await send(reverse ? later : earlier, reverse ? 10 : 200)).kind).toBe('acknowledged');
    expect((await send(reverse ? earlier : later, reverse ? 200 : 10)).kind).toBe('acknowledged');
    expect((await world.snapshot(sermonRef)).value?.outline).toEqual(expected);
  });

  it.each([false, true])('applies both moves without clocks if both orders give the same outline, reverse %s', async reverse => {
    const afterB = { id: 'a', after: plan('bacde') };
    expect((await send(reverse ? afterB : crossing, null)).kind).toBe('acknowledged');
    expect((await send(reverse ? crossing : afterB, null)).kind).toBe('acknowledged');
    expect((await world.snapshot(sermonRef)).value?.outline).toEqual(plan('cbade'));
  });

  it.each([null, 198])('holds two moves to the beginning without a reliable order (%s)', async offset => {
    expect((await send(first, 200)).kind).toBe('acknowledged');
    expect(await send(other, offset)).toMatchObject({ kind: 'conflict', conflicts: [{ path: ['outline', 'id:e', 'position'],
      mine: { value: { section: 'main', previous: null, next: 'd' } } }] });
    expect((await world.snapshot(sermonRef)).value?.outline).toEqual(first.after);
  });

  it.each([true, false])('offers a real choice of places without clocks, keep mine %s', async mine => {
    const device = await world.device('laptop');
    const editor = await device.open(sermonRef);
    device.goOffline();
    const { generation } = editor.getState().checkpoint.confirmed.metadata!;
    const move = captureOutlinePointPlacement(opening, other.after, other.id, generation, 1, null)!;
    await device.run(() => editor.commit(value => ({ ...value, outline: other.after as unknown as DocumentData }),
      { storeBeforeShowing: true, kind: 'outline-point-placement', move }));
    expect((await send(first, null)).kind).toBe('acknowledged');
    await device.goOnline();
    await world.settle();
    expect(await world.questions()).toHaveLength(1);
    const shown = editor.getState().checkpoint;
    expect(device.shown(sermonRef).status.canKeepLocal).toBe(true);
    await device.run(() => mine ? editor.keepLocal(undefined, shown) : editor.acceptRemote(undefined, shown));
    if (device.shown(sermonRef).status.canSave) await device.save(sermonRef);
    await world.settle();
    expect(await world.questions()).toEqual([]);
    expect((await world.snapshot(sermonRef)).value?.outline).toEqual(mine ? plan('edabc') : first.after);
  });

  it.each([
    { removed: 'b', restored: 'abcde', expected: 'bacde' },
    { removed: 'c', restored: 'abcde', expected: 'bacde' },
    { removed: 'bc', restored: 'abcde', expected: null },
    { removed: 'c', restored: 'abdce', expected: null },
  ])('requires a continuous side of the original gap after removing $removed and restoring $restored', async ({ removed, restored, expected }) => {
    const phone = await world.device('phone');
    await phone.open(sermonRef);
    const restoredPlan = (ids: string) => {
      const outline = plan(ids);
      for (const point of outline.main) if (removed.includes(point.id)) point.text = 'Restored ' + point.id;
      return outline;
    };
    for (const outline of [plan('abcde'.replace(removed, '')), restoredPlan(restored)]) {
      await phone.save(sermonRef, doc => ({ ...doc, outline: outline as unknown as DocumentData }));
      await world.settle();
      expect((await world.snapshot(sermonRef)).value?.outline).toEqual(outline);
    }
    const answer = await send({ id: 'a', after: plan('bacde') }, 200);
    expect(answer.kind).toBe(expected ? 'acknowledged' : 'conflict');
    expect((await world.snapshot(sermonRef)).value?.outline).toEqual(restoredPlan(expected ?? restored));
  });

  it('does not use a new point with a reused ID as proof of the shared gap', async () => {
    expect((await send(first, 200)).kind).toBe('acknowledged');
    const device = await world.device('phone');
    await device.open(sermonRef);
    const replacement = plan('dabce');
    replacement.main[1].text = 'A different point';
    for (const outline of [plan('dbce'), replacement]) {
      await device.save(sermonRef, doc => ({ ...doc, outline: outline as unknown as DocumentData }));
      await world.settle();
      expect((await world.snapshot(sermonRef)).value?.outline).toEqual(outline);
    }
    expect((await send(other, 10)).kind).toBe('conflict');
    expect((await world.snapshot(sermonRef)).value?.outline).toEqual(replacement);
  });

  it.each([false, true])('places A after C, then C first and keeps a later title, reverse delivery %s', async reverse => {
    const a = { id: 'a', after: plan('bcade') };
    const c = { id: 'c', after: plan('cabde') };
    const delivered = reverse ? c : a;
    expect((await send(delivered, reverse ? 10 : 200)).kind).toBe('acknowledged');
    const device = await world.device('second');
    await device.open(sermonRef);
    const edited = plan(reverse ? 'cabde' : 'bcade');
    edited.main.find(row => row.id === 'c')!.text = 'Charles from the phone';
    await device.save(sermonRef, doc => ({ ...doc, outline: edited as unknown as DocumentData }));
    await world.settle();
    expect((await world.snapshot(sermonRef)).value?.outline).toEqual(edited);
    expect((await send(reverse ? a : c, reverse ? 200 : 10)).kind).toBe('acknowledged');
    const expected = plan('cbade');
    expected.main[0].text = 'Charles from the phone';
    expect((await world.snapshot(sermonRef)).value?.outline).toEqual(expected);
  });

  it.each([false, true])('asks when both interior gaps turn inside-out, reverse delivery %s', async reverse => {
    const a = { id: 'a', after: plan('bcade') };
    const d = { id: 'd', after: plan('adbce') };
    const delivered = reverse ? d : a;
    expect((await send(delivered, reverse ? 10 : 200)).kind).toBe('acknowledged');
    expect((await send(reverse ? a : d, reverse ? 200 : 10)).kind).toBe('conflict');
    expect((await world.snapshot(sermonRef)).value?.outline).toEqual(delivered.after);
  });

  it('preserves later words while projecting a delayed earlier move', async () => {
    expect((await send(leaving, 10)).kind).toBe('acknowledged');
    const device = await world.device('phone');
    await device.open(sermonRef);
    const edited = plan('abde', 'c');
    edited.main[1].text = 'A new heading';
    await device.save(sermonRef, doc => ({ ...doc, outline: edited as unknown as DocumentData }));
    await world.settle();
    expect((await send(between, 200)).kind).toBe('acknowledged');
    const expected = plan('abed', 'c');
    expected.main[1].text = 'A new heading';
    expect((await world.snapshot(sermonRef)).value?.outline).toEqual(expected);
  });

  it.each(cases)(
    'delivers offline choices at $name (reversed $reverse) with no question after reloading',
    async ({ earlier, later, expected, reverse }) => {
      const devices = [await world.device('phone'), await world.device('laptop')];
      const editors = [await devices[0].open(sermonRef), await devices[1].open(sermonRef)];
      for (const [index, device] of devices.entries()) {
        device.goOffline();
        const { id, after } = index === 0 ? earlier : later;
        const editor = editors[index];
        const { generation, revision } = editor.getState().checkpoint.confirmed.metadata!;
        const move = captureOutlinePointPlacement(opening, after, id, generation, revision, device.clock.capture('owner') ?? null)!;
        expect(move.placement.time).toBeTruthy();
        await device.run(() => editor.commit(value => ({ ...value, outline: after as unknown as DocumentData }),
          { storeBeforeShowing: true, kind: 'outline-point-placement', move }));
        await world.advance(9000);
      }
      for (const device of reverse ? devices.reverse() : devices) {
        await device.goOnline();
        await world.settle();
      }
      expect((await world.snapshot(sermonRef)).value?.outline).toEqual(expected);
      expect(await world.questions()).toEqual([]);
      for (const device of devices) {
        await device.reload();
        await device.open(sermonRef);
        await device.refresh(sermonRef);
        expect(device.shown(sermonRef).draft?.outline).toEqual(expected);
      }
    });
});
