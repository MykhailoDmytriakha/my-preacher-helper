/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { createEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';

import type { DataCommand } from '@/data-engine/types';
import type { Thought } from '@/models/models';

const numbered = { id: 'thought', text: 'Opening thought', tags: [], date: '2026-11-12',
  outlinePointId: 'opening', subPointId: null, position: 1000 };
const unnumbered = { id: numbered.id, text: numbered.text, tags: [], date: numbered.date,
  outlinePointId: 'grace', subPointId: null };
const structure = { introduction: [numbered.id], main: [], conclusion: [], ambiguous: [] };

describe('moving a thought and clearing its position', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());

  const open = async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, { ...sermonValue(), thoughts: [numbered], structure, thoughtsBySection: structure,
      outline: { introduction: [{ id: 'opening', text: 'Opening' }], main: [{ id: 'grace', text: 'Grace' }],
        conclusion: [{ id: 'close', text: 'Close' }] } });
    const mac = await world.device('mac'), tablet = await world.device('tablet');
    const editor = await mac.open(sermonRef);
    await tablet.open(sermonRef);
    const send = jest.spyOn(mac.transport, 'send');
    // Mirror the document facade's placement capture before explicitly saving the draft.
    const writer = createEngineStructureWriter({ update: (updater, options) => {
      const shown = editor.getState().checkpoint;
      const action = options?.action;
      return editor.edit(updater(shown.draft), shown,
        action && typeof action === 'object' && action.kind === 'thought-placement'
          ? { field: action.kind, ...('rowIds' in action ? { rowIds: action.rowIds } : { rowId: action.rowId }),
            time: mac.clock.capture('owner') ?? null } : undefined);
    } }, 'owner');
    const move = (after: Thought, before: Thought) => mac.run(() => writer.updateThought(sermonRef.id, after, before));
    const save = () => mac.run(() => editor.save());
    return { mac, tablet, editor, send, move, save };
  };

  const expectMove = (command: DataCommand, before: Thought, after: Thought) => {
    expect(command.kind).toBe('update');
    if (command.kind !== 'update') throw new Error('Expected an update command');
    expect(command.changes.find(change => change.path[0] === 'thoughts')).toStrictEqual({
      path: ['thoughts'], before: { exists: true, value: [before] }, after: { exists: true, value: [after] },
    });
  };

  it.each(['online', 'offline'])('stores the move with no position and shows it on a second device (%s)', async mode => {
    const { mac, tablet, editor, send, move, save } = await open();
    if (mode === 'offline') mac.goOffline();

    await move({ ...unnumbered, position: undefined }, numbered);
    const draft = editor.getState().checkpoint.draft;
    await save();

    if (mode === 'offline') {
      await world.settle();
      expect(Object.keys(editor.getState().checkpoint.pending)).toHaveLength(1);
      expect(send).not.toHaveBeenCalled();
      expect((await world.snapshot(sermonRef)).value?.thoughts).toStrictEqual([numbered]);
      await mac.goOnline();
    } else await world.settle();
    await tablet.refresh(sermonRef);

    expect(send).toHaveBeenCalledTimes(1);
    expect(await send.mock.results[0].value).toMatchObject({ kind: 'acknowledged' });
    expect(await world.questions()).toEqual([]);
    expectMove(send.mock.calls[0][0], numbered, unnumbered);
    expect(draft?.thoughts).toStrictEqual([unnumbered]);
    expect((await world.snapshot(sermonRef)).value?.thoughts).toStrictEqual([unnumbered]);
    expect(tablet.shown(sermonRef).draft?.thoughts).toStrictEqual([unnumbered]);
  });

  it('keeps the new number from the second of two queued moves of the same thought', async () => {
    const { mac, tablet, editor, send, move, save } = await open();
    mac.goOffline();
    const first = await move({ ...unnumbered, position: undefined }, numbered);
    await save();
    const renumbered = { ...unnumbered, outlinePointId: 'close', position: 3000 };
    await move(renumbered, first);
    await save();
    await world.settle();

    expect(Object.keys(editor.getState().checkpoint.pending)).toHaveLength(2);
    expect(send).not.toHaveBeenCalled();
    await mac.goOnline();
    await tablet.refresh(sermonRef);

    expect(send).toHaveBeenCalledTimes(2);
    const [firstReceipt, secondReceipt] = await Promise.all(send.mock.results.map(result => result.value));
    expect(firstReceipt.kind).toBe('acknowledged');
    expect(firstReceipt.snapshot.value?.thoughts).toStrictEqual([unnumbered]);
    expect(secondReceipt.kind).toBe('acknowledged');
    expect(await world.questions()).toEqual([]);
    expectMove(send.mock.calls[0][0], numbered, unnumbered);
    expectMove(send.mock.calls[1][0], unnumbered, renumbered);
    expect((await world.snapshot(sermonRef)).value?.thoughts).toStrictEqual([renumbered]);
    expect(tablet.shown(sermonRef).draft?.thoughts).toStrictEqual([renumbered]);
  });
});
