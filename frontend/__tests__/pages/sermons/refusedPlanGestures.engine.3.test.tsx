import { act, addSketch, carry, fireEvent, gestures, holdPlanWrites, initial, lay, openBoard, openMove, ORIGINAL, pause, place, planShape, press, rect, resource, row, screen, settleEngine, shownShape, SKETCH, sketches, toast, waitFor, within } from '@test-utils/refusedPlanGesturesStand';

import type { SermonOutline } from '@/models/models';

describe('automatic save during a slow move', () => {
  it.each(gestures.slice(1, 3))('$name never reverses on the server when a sketch is corrected during the write', async ({ make, moved }) => {
    const note = { id: 'sketch', text: 'Old sketch', createdAt: '2026-12-07T00:00:00.000Z', outlinePointId: 'welcome' };
    const snapshot = initial();
    const { harness, saved, settle } = await openBoard({ ...snapshot, value: { ...snapshot.value, scratch: [note] } });
    const history: SermonOutline[] = [];
    const send = jest.mocked(harness.transport.send).getMockImplementation()!;
    jest.mocked(harness.transport.send).mockImplementation(async command => {
      const result = await send(command);
      if (result.kind === 'acknowledged') history.push(saved().outline!);
      return result;
    });
    // IndexedDB has committed the drop, but the document has not heard the result yet.
    let held = false;
    harness.disk.holdCompletionAfterCommit = (rows, mode) => {
      if (held || mode !== 'readwrite' || ![...rows.keys()].some(key => JSON.parse(key)[0] === 'request')) return false;
      held = true;
      return true;
    };
    try {
      await make();
      await waitFor(() => expect(held).toBe(true));
      const heading = within(row('welcome'));
      fireEvent.click(heading.getByText(note.text));
      const field = heading.getByDisplayValue(note.text);
      fireEvent.change(field, { target: { value: SKETCH } });
      await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
    } finally {
      harness.disk.holdCompletionAfterCommit = undefined;
      await act(async () => { harness.disk.finishCompletion(); await settleEngine(); });
    }
    await settle();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(history[0])).toEqual(moved);
    // Moving a sub-point also sets its height among the parent's thoughts.
    // Editing words must not renumber it or need another command to put it back.
    for (const received of history.slice(1)) expect(received).toEqual(history[0]);
    expect(history).toHaveLength(2);
    expect(shownShape()).toEqual(moved);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each(gestures)('$name keeps the words and the gesture when the timer fires before storage answers', async ({ make, moved }) => {
    const { harness, saved, settle } = await openBoard();
    await addSketch();
    harness.disk.holdCommit = true;
    harness.disk.finishCommit = undefined;
    try {
      await make();
      await waitFor(() => expect(harness.disk.finishCommit).toEqual(expect.any(Function)));
      await pause(900);
    } finally {
      harness.disk.holdCommit = false;
      await act(async () => { harness.disk.finishCommit?.(); await settleEngine(); });
    }
    await settle();
    await pause(900);
    await settle();
    expect(sketches(saved())).toEqual([SKETCH]);
    expect(planShape(saved().outline!)).toEqual(moved);
    expect(shownShape()).toEqual(moved);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

/** The other device moved Works ahead of Grace while this copy still showed it last. */
it.each(['rest', 'sketch', 'new thought', 'dictation', 'new point'])('waits for the plan comparison and resumes after the choice (%s)', async activity => {
  const offered = jest.spyOn(toast, 'message').mockReturnValue('previous-move');
  const success = jest.spyOn(toast, 'success');
  const dismissed = jest.spyOn(toast, 'dismiss');
  const { harness, saved, settle } = await openBoard();
  const server = await harness.transport.send({
    kind: 'update', operationId: 'move-from-another-device', owner: 'owner', protocol: 1, resource,
    generation: 'g', dependsOn: [],
    // The phone placed Grace last. The laptop puts that very point after Faith, with no clock for either gesture.
    outlinePointPlacement: { pointId: 'grace', observedRevision: 1, time: null,
      opening: { section: 'main', previous: null, next: 'faith' },
      destination: { section: 'main', previous: 'works', next: null } },
    changes: [{ path: ['outline'],
      before: { exists: true, value: { introduction: [{ id: 'welcome' }], main: [{ id: 'grace' }, { id: 'faith' }, { id: 'works' }], conclusion: [] } },
      after: { exists: true, value: { introduction: [{ id: 'welcome' }], main: [{ id: 'faith' }, { id: 'works' }, { id: 'grace' }], conclusion: [] } } }],
  });
  expect(server.kind).toBe('acknowledged');
  const send = jest.mocked(harness.transport.send).getMockImplementation()!;
  let deliver!: () => void;
  const signal = new Promise<void>(resolve => { deliver = resolve; });
  jest.mocked(harness.transport.send).mockImplementationOnce(async command => {
    await signal;
    return send(command);
  });
  await openMove('grace');
  const main = within(within(screen.getByRole('dialog')).getByRole('region', { name: 'structure.mainPart' }));
  await press(main.getAllByRole('button', { name: /structure\.movePointAfter/ })[0]);
  let recorder: HTMLElement | undefined;
  try {
    await waitFor(() => expect(offered).toHaveBeenCalledWith('structure.movePending', expect.objectContaining({
      action: expect.objectContaining({ label: 'structure.undo' }),
    })));
    expect(success).not.toHaveBeenCalled();
    if (activity === 'sketch') {
      const introduction = within(row('welcome'));
      await press(introduction.getAllByRole('button', { name: 'scratch.node.label' })[0]);
      fireEvent.change(introduction.getByPlaceholderText('planEditor.note.placeholder'), { target: { value: SKETCH } });
    } else if (activity === 'dictation') {
      recorder = within(row('welcome')).getAllByTestId('recorder')[0];
      await press(recorder);
    } else if (activity === 'new thought') {
      await press(screen.getAllByRole('button', { name: /structure\.addThoughtToPoint/ })[0]);
      const field = await within(screen.getByRole('dialog')).findByRole('textbox');
      await act(async () => { fireEvent.change(field, { target: { value: SKETCH } }); await settleEngine(); });
    } else if (activity === 'new point') {
      await press(screen.getAllByRole('button', { name: 'structure.addOutlinePoint' })[0]);
      fireEvent.change(screen.getByPlaceholderText('structure.newOutlinePointName'), { target: { value: SKETCH } });
    }
  } finally {
    deliver();
  }
  await settle();
  const answer = await screen.findByRole('button', { name: 'dataSync.useStoredVersion' });
  if (recorder) {
    expect(recorder).toBeVisible();
    expect(recorder.closest('[inert]')).toBeNull();
    expect(recorder).toHaveAttribute('data-active-recorder');
    await press(recorder);
  }
  expect(screen.queryAllByRole('button', { name: 'scratch.node.label' })).toHaveLength(0);
  expect(screen.queryAllByRole('button', { name: 'structure.movePoint' })).toHaveLength(0);
  expect(screen.getByText('structure.answerBeforeEditing')).toBeVisible();
  expect(screen.getAllByText('Thought about grace').find(text => !text.closest('[hidden]'))).toBeVisible();
  expect(dismissed).toHaveBeenCalledWith('previous-move');
  expect(success).not.toHaveBeenCalled();
  expect(sketches(saved())).toEqual([]);
  await press(answer);
  const confirm = await screen.findByRole('dialog');
  await press(within(confirm).getByRole('button', { name: /dataSync.confirmStoredField.confirm|dataSync.useStoredVersion/ }));
  await waitFor(() => expect(screen.queryByText('structure.answerBeforeEditing')).not.toBeInTheDocument());
  if (activity === 'new thought') {
    expect(await within(await screen.findByRole('dialog')).findByDisplayValue(SKETCH)).toBeVisible();
    return;
  }
  if (activity === 'new point') {
    expect(await screen.findByDisplayValue(SKETCH)).toBeVisible();
    return;
  }
  if (activity === 'sketch') {
    const resumed = within(row('welcome')).getByDisplayValue(SKETCH);
    await act(async () => { fireEvent.keyDown(resumed, { key: 'Enter' }); });
  } else {
    await addSketch();
  }
  await waitFor(() => expect(sketches(saved())).toEqual([SKETCH]), { timeout: 3500 });
  expect(saved().outline!.main.map(point => point.id)).toEqual(['faith', 'works', 'grace']);
});

it.each([1, 0, 2])('stores the latest available destination of a sub-point carried twice (refusals %s)', async refusals => {
  const { harness, saved, settle, commands } = await openBoard();
  let refused = 0;
  harness.disk.holdCommit = true;
  harness.disk.writeFailureFor = () => {
    if (refused >= refusals) return false;
    refused += 1;
    return true;
  };
  const placeParents = () => {
    lay();
    row('faith').querySelector<HTMLElement>('[data-mover-band-frame]')!.getBoundingClientRect = () => rect(0, 170, 300, 60);
    row('works').querySelector<HTMLElement>('[data-mover-band-frame]')!.getBoundingClientRect = () => rect(0, 240, 300, 60);
  };
  const latest = ['grace(free)', 'faith', 'works(gift)'];
  let provisional: string[];
  try {
    placeParents();
    place('[data-mover-item="gift"]', rect(41, 52, 259, 31));
    place('[data-mover-item="free"]', rect(41, 95, 259, 31));
    await carry(screen.getByTestId('subpoint-grip-gift'), [61, 62], [100, 193]);
    expect(shownShape()[1]).toEqual(['grace(free)', 'faith(gift)', 'works']);
    placeParents();
    place('[data-mover-item="gift"]', rect(41, 198, 259, 24));
    await carry(screen.getByTestId('subpoint-grip-gift'), [61, 212], [100, 264]);
    provisional = shownShape()[1];
    expect(refused).toBe(0);
  } finally {
    await act(async () => { harness.disk.holdCommit = false; harness.disk.finishCommit?.(); await settleEngine(); });
  }
  harness.disk.writeFailureFor = undefined;
  await settle();
  await pause(900);
  await settle();
  const result = refusals === 2 ? ORIGINAL[1] : latest;
  expect(provisional).toEqual(latest);
  expect(planShape(saved().outline!)[1]).toEqual(result);
  expect(shownShape()[1]).toEqual(result);
  expect(refused).toBe(refusals);
  expect(toast.error).toHaveBeenCalledTimes(refusals);
  if (refusals === 1) {
    expect(commands()).toHaveLength(1);
    expect(commands()[0].outlineSubpointMoves).toEqual([expect.objectContaining({
      subPointId: 'gift', observedRevision: 1,
      opening: { parentId: 'grace', previous: null, next: 'free' },
      destination: { parentId: 'works', previous: null, next: null },
    })]);
  }
});

async function nestThenPromoteWorks() {
  lay();
  row('faith').querySelector<HTMLElement>('[data-mover-band-frame]')!.getBoundingClientRect = () => rect(0, 170, 300, 60);
  await carry(screen.getByTestId('point-grip-works'), [10, 250], [100, 193]);
  expect(shownShape()[1]).toEqual(['grace(gift,free)', 'faith(works)']);
  lay();
  place('[data-mover-container="points/introduction"]', rect(0, 425, 300, 100));
  place('[data-mover-item="welcome"]', rect(0, 425, 300, 75));
  place('[data-mover-item="works"]', rect(41, 198, 259, 24));
  await carry(screen.getByTestId('subpoint-grip-works'), [61, 212], [10, 510]);
  expect(shownShape()).toEqual([['welcome', 'works'], ['grace(gift,free)', 'faith'], []]);
}

it.each(['neither', 'promotion', 'nesting'])('keeps a second change of level on leaving before the first answer (refused %s)', async refusal => {
  const nested = [['welcome'], ['grace(gift,free)', 'faith(works)'], []];
  const promoted = [['welcome', 'works'], ['grace(gift,free)', 'faith'], []];
  const { harness, saved, settle, leave, comeBack } = await openBoard();
  const refused = await holdPlanWrites(harness.disk, async () => {
    await nestThenPromoteWorks();
    await leave();
    expect(screen.getByText('List of sermons')).toBeInTheDocument();
  }, outline => refusal === 'promotion' ? outline.introduction.some(point => point.id === 'works')
    : refusal === 'nesting' && outline.main.some(point => point.id === 'faith' && point.subPoints?.some(sub => sub.id === 'works')));
  await settle();
  await comeBack();
  await pause(900);
  await settle();
  const expected = refusal === 'promotion' ? nested : refusal === 'nesting' ? ORIGINAL : promoted;
  expect(planShape(saved().outline!)).toEqual(expected);
  expect(shownShape()).toEqual(expected);
  if (refusal === 'neither') expect(toast.error).not.toHaveBeenCalled();
  else {
    expect(refused()).toBe(true);
    expect(toast.error).toHaveBeenCalledWith('structure.moveNotSavedAfterLeaving');
  }
});

it('names the refused move when a pending nesting succeeds and the next promotion fails', async () => {
  const { harness, saved, settle } = await openBoard();
  const refused = await holdPlanWrites(harness.disk, nestThenPromoteWorks,
    outline => outline.introduction.some(point => point.id === 'works'));
  await settle();
  await pause(900);
  await settle();
  expect(refused()).toBe(true);
  expect(toast.error).toHaveBeenCalledTimes(1);
  expect(toast.error).toHaveBeenCalledWith('structure.followUpMoveNotSaved');
  expect(planShape(saved().outline!)[1]).toEqual(['grace(gift,free)', 'faith(works)']);
  expect(shownShape()).toEqual(planShape(saved().outline!));
});
