/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { captureOutlinePointPlacement } from '@/data-engine/outlinePointPlacement';
import { captureOutlineSubpointMove } from '@/data-engine/outlineSubpointMove';
import { placeOutlineSubpoint } from '@/utils/outlineDnd';

import type { DocumentData } from '@/data-engine/types';
import type { SermonOutline } from '@/models/models';

// An existing sermon. The preacher is still arranging the plan when the connection comes back.
describe.each(['points', 'subpoints'])('another move during delivery of earlier %s', kind => {
  let world: DeviceWorld;
  afterEach(() => { world.dispose(); jest.restoreAllMocks(); });
  const nested = kind === 'subpoints';
  const rows = (plan: SermonOutline) => nested ? plan.main[0].subPoints! : plan.main;
  const read = (value: DocumentData | null) => value!.outline as unknown as SermonOutline;
  const order = (value: DocumentData | null) => rows(read(value)).map(row => row.id).join('');

  it.each([1, 2, 3])('keeps the fifth move while waiting for answer %i', async answer => {
    world = new DeviceWorld();
    const points = [...'abcd'].map(id => ({ id, text: id }));
    const main = nested ? [{ id: 'p', text: 'A point', subPoints: points.map((point, i) => ({ ...point, position: (i + 1) * 1000 })) }] : points;
    await world.seed(sermonRef, { ...sermonValue(), outline: { introduction: [], main, conclusion: [] } });
    const mac = await world.device('mac');
    const editor = await mac.open(sermonRef);
    mac.goOffline();
    const move = (id: string, to: number) => mac.run(async () => {
      const { draft, confirmed } = editor.getState().checkpoint;
      const before = read(draft);
      const others = rows(before).filter(row => row.id !== id);
      const after = nested ? placeOutlineSubpoint(before, id, { parentId: 'p',
        previous: others[to - 1]?.id ?? null, next: others[to]?.id ?? null })!
        : { ...before, main: [...others.slice(0, to), before.main.find(point => point.id === id)!, ...others.slice(to)] };
      const { generation, revision } = confirmed.metadata!;
      const time = mac.clock.capture('owner') ?? null;
      await editor.commit(value => ({ ...value, outline: after as unknown as DocumentData }), nested
        ? { storeBeforeShowing: true, kind: 'outline-subpoint-placement', move: captureOutlineSubpointMove(before, after, id, revision, time)! }
        : { storeBeforeShowing: true, kind: 'outline-point-placement', move: captureOutlinePointPlacement(before, after, id, generation, revision, time)! });
    });
    for (const [id, to] of [['a', 3], ['b', 2], ['a', 0], ['d', 1]] as const) {
      await move(id, to);
      await world.advance(1500);
    }
    expect(order(editor.getState().checkpoint.draft)).toBe('adcb');
    const send = mac.transport.send.bind(mac.transport);
    let sent = 0;
    let failure: unknown;
    jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
      const result = await send(command);
      if (++sent === answer) await move('a', 3).catch(error => { failure = error; });
      return result;
    });
    await mac.goOnline();
    await world.settle();
    expect(failure).toBeUndefined();
    expect(order((await world.snapshot(sermonRef)).value)).toBe('dcba');
    expect(order(editor.getState().checkpoint.draft)).toBe('dcba');
    expect(editor.getState().checkpoint.pending).toEqual({});
    expect(await world.questions()).toEqual([]);
  });
});
