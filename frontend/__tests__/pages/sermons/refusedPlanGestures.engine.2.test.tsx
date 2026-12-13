import { act, addSketch, gestures, membershipEngineHarness, openBoard, ORIGINAL, pause, place, planShape, pointer, rect, screen, settleEngine, shownShape, SKETCH, sketches, toast } from '@test-utils/refusedPlanGesturesStand';

describe('what the refusal of a gesture must not change', () => {
  it('takes the move immediately after the device recovers from a refused sketch save', async () => {
    const { harness, saved, commands, settle } = await openBoard();
    let refused = 0;
    harness.disk.writeFailureFor = (key, value) => {
      if (refused || !Array.isArray(key) || key[0] !== 'request' || !JSON.stringify(value)?.includes(SKETCH)) return false;
      refused += 1;
      return true;
    };
    await addSketch();
    await pause(900);
    expect(refused).toBe(1);
    harness.disk.writeFailureFor = undefined;
    jest.mocked(toast.error).mockClear();
    await gestures[0].make();
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(gestures[0].moved);
    expect(commands().map(command => command.outlinePointPlacement?.pointId)).toEqual([undefined, 'grace']);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('delivers the preceding sketch without a manual retry if only the point request was refused', async () => {
    const { harness, saved, commands } = await openBoard();
    await addSketch();
    let refused = 0;
    harness.disk.writeFailureFor = (key, value) => {
      if (refused || !Array.isArray(key) || key[0] !== 'request' || !JSON.stringify(value)?.includes('outlinePointPlacement')) return false;
      refused += 1;
      return true;
    };
    await gestures[0].make();
    await act(async () => { await settleEngine(); });
    expect(refused).toBe(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    await pause(900);
    await act(async () => { await settleEngine(); });
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
    expect(commands()).toHaveLength(1);
    expect(commands()[0].outlinePointPlacement).toBeUndefined();
  });

  it('stores independent words', async () => {
    const { saved, settle } = await openBoard();
    await addSketch();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
  });

  it('keeps refused WORDS and stores them once the device takes them', async () => {
    const { refuse, saved, settle } = await openBoard();
    await refuse(addSketch);
    expect(screen.getByText(SKETCH)).toBeInTheDocument();
    await settle();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
  });

  it.each(gestures)('$name: keeps it without the network and delivers it later', async ({ make, moved }) => {
    const { harness, saved, settle } = await openBoard();
    act(() => { harness.engine.setOnline(false); });
    await make();
    await settle();
    expect(shownShape()).toEqual(moved);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
    await act(async () => { harness.engine.setOnline(true); await settleEngine(); });
    await settle();
    await pause(900);
    await settle();
    expect(planShape(saved().outline!)).toEqual(moved);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('gestures one right after another', () => {
  const [, pointMove, subPointMove, nesting, promotion] = gestures;
  /** The first write attempt fails, everything after it is taken. */
  const refuseFirstWrite = (harness: ReturnType<typeof membershipEngineHarness>) => {
    let refused = 0;
    harness.disk.writeFailureFor = () => { if (refused) return false; refused += 1; return true; };
    return () => refused;
  };
  it.each([
    { title: 'a refused point, then an accepted sub-point', first: pointMove, second: subPointMove, result: [['welcome'], ['grace(free)', 'faith(gift)', 'works'], []] },
    { title: 'a refused sub-point, then an accepted point', first: subPointMove, second: pointMove, result: [['welcome'], ['grace(gift,free)', 'works', 'faith'], []] },
    { title: 'a refused nesting, then an accepted sub-point', first: nesting, second: subPointMove, result: [['welcome'], ['grace(free)', 'faith(gift)', 'works'], []] },
    { title: 'a refused promotion, then an accepted point', first: promotion, second: pointMove, result: [['welcome'], ['grace(gift,free)', 'works', 'faith'], []] },
  ])('$title: only the second is stored', async ({ first, second, result }) => {
    const { harness, saved, settle } = await openBoard();
    const refused = refuseFirstWrite(harness);
    await first.make();
    await second.make();
    await settle();
    await pause(900);
    await settle();
    expect(refused()).toBe(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(planShape(saved().outline!)).toEqual(result);
    expect(shownShape()).toEqual(result);
  });
});

// Both carries taken: `app/data-engine/__tests__/scenarios/ownPointMoveTwice.test.ts`, on the real command server.
describe('the same point carried twice, the second time before the device answered the first', () => {
  /** A carry with nothing awaited: the second one starts while the first write is still on its way. */
  function carryAtOnce(id: string, order: string[], to: number) {
    place('[data-mover-container="points/main"]', rect(0, 0, 300, 300));
    order.forEach((node, index) => place(`[data-mover-item="${node}"]`, rect(0, index * 100, 300, 90)));
    const y = order.indexOf(id) * 100 + 10;
    act(() => { screen.getByTestId(`point-grip-${id}`).dispatchEvent(pointer('pointerdown', 10, y)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 18, y + 8)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 10, to)); });
    act(() => { window.dispatchEvent(pointer('pointerup', 10, to)); });
  }
  it.each([
    { refusals: 1, main: ['faith', 'grace(gift,free)', 'works'] },
    { refusals: 2, main: ['grace(gift,free)', 'faith', 'works'] },
  ])('stores where the hand left it last, and names no place that was never stored (refused: $refusals)', async ({ refusals, main }) => {
    const { harness, saved, commands, settle } = await openBoard();
    let refused = 0;
    harness.disk.writeFailureFor = () => { if (refused >= refusals) return false; refused += 1; return true; };
    // «Grace» to the end, and at once from there between «Faith» and «Works».
    carryAtOnce('grace', ['grace', 'faith', 'works'], 295);
    expect(shownShape()[1]).toEqual(['faith', 'works', 'grace(gift,free)']);
    carryAtOnce('grace', ['faith', 'works', 'grace'], 120);
    expect(shownShape()[1]).toEqual(['faith', 'grace(gift,free)', 'works']);
    await act(async () => { await settleEngine(); await new Promise(resolve => setTimeout(resolve, 0)); });
    harness.disk.writeFailureFor = undefined;
    await settle();
    await pause(900);
    await settle();
    expect(refused).toBe(refusals);
    expect(toast.error).toHaveBeenCalledTimes(refusals);
    expect(planShape(saved().outline!)).toEqual([['welcome'], main, []]);
    expect(shownShape()).toEqual([['welcome'], main, []]);
    // Every opening the server heard is a place the point had in the document before that command.
    expect(commands().map(command => command.outlinePointPlacement?.opening)).toEqual(
      refusals === 1 ? [{ section: 'main', previous: null, next: 'faith' }] : []);
  });
});

describe('«Отменить» the device refused', () => {
  it.each(gestures.filter(gesture => !gesture.name.includes('carried')))('$name: the accepted gesture stays, its way back is not stored', async ({ make, moved }) => {
    const success = jest.spyOn(toast, 'success').mockReturnValue('offer');
    const message = jest.spyOn(toast, 'message').mockReturnValue('offer');
    const { refuse, saved, settle } = await openBoard();
    await make();
    await settle();
    await pause(900);
    await settle();
    expect(planShape(saved().outline!)).toEqual(moved);
    const offer = [...success.mock.calls, ...message.mock.calls].map(([, options]) => options as { action?: { onClick: () => void } } | undefined)
      .findLast(options => options?.action)!;
    await refuse(async () => { await act(async () => { offer.action!.onClick(); }); });
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(shownShape()).toEqual(moved);
    await settle();
    await pause(900);
    await settle();
    expect(planShape(saved().outline!)).toEqual(moved);
  });
});

describe('the page is left before the device answered', () => {
  it.each(gestures)('$name: reports a refused move even after navigating away, without replaying it', async ({ make, moved }) => {
    const { harness, saved, settle, leaveAtWrite, comeBack } = await openBoard();
    let refused = 0;
    harness.disk.writeFailureFor = () => {
      if (refused) return false;
      refused += 1;
      leaveAtWrite();
      return true;
    };
    await make();
    expect(refused).toBe(1);
    expect(screen.getByText('List of sermons')).toBeInTheDocument();
    harness.disk.writeFailureFor = undefined;
    await settle();
    await pause(900);
    await settle();
    await comeBack();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('structure.moveNotSavedAfterLeaving');
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
    expect(shownShape()).toEqual(ORIGINAL);
  });
});
