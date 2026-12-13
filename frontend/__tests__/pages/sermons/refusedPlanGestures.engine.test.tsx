import { addSketch, gestures, lay, openBoard, ORIGINAL, pause, planShape, shownShape, SKETCH, sketches, toast } from '@test-utils/refusedPlanGesturesStand';

describe.each(gestures)('$name', ({ make, moved, name }) => {
  it('is stored when the device takes it', async () => {
    const { saved, settle } = await openBoard();
    await make();
    await settle();
    await pause(900);
    expect(planShape(saved().outline!)).toEqual(moved);
    expect(shownShape()).toEqual(moved);
  });

  it('leaves the board when the device refused it, and is said once', async () => {
    const { refuse } = await openBoard();
    await refuse(make);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(shownShape()).toEqual(ORIGINAL);
  });

  it('is not stored by the background retry after the device refused it', async () => {
    const { refuse, saved, commands, settle } = await openBoard();
    await refuse(make);
    await settle();
    await pause(900);
    await settle();
    expect(commands().map(command => command.changes)).toEqual([]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
  });

  it('is not carried by the next independent words', async () => {
    const { refuse, saved, settle } = await openBoard();
    await refuse(make);
    if (name.includes('carried')) lay();
    await addSketch();
    await settle();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
  });

  it('does not take along the words written just before it', async () => {
    const { refuse, saved, settle } = await openBoard();
    await addSketch();
    if (name.includes('carried')) lay();
    await refuse(make);
    await settle();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
    expect(shownShape()).toEqual(ORIGINAL);
  });

  it('does not come back after the page is left and opened again', async () => {
    const { refuse, saved, settle, leave, comeBack } = await openBoard();
    await refuse(make);
    await leave();
    await settle();
    await comeBack();
    await settle();
    await pause(900);
    expect(shownShape()).toEqual(ORIGINAL);
    expect(planShape(saved().outline!)).toEqual(ORIGINAL);
  });

  it('is stored once when the person makes it again', async () => {
    const { refuse, saved, commands, settle } = await openBoard();
    await refuse(make);
    expect(shownShape()).toEqual(ORIGINAL);
    await make();
    await settle();
    await pause(900);
    await settle();
    expect(commands()).toHaveLength(1);
    expect(planShape(saved().outline!)).toEqual(moved);
    expect(shownShape()).toEqual(moved);
  });
});
