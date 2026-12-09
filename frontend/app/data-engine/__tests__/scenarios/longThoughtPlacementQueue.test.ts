/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { createEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';

import { prepareDomainCommand } from '../../domainPolicy';
import { processCommand } from '../../server';

import type { DocumentData } from '../../types';

const introduction = [{ id: 'opening', text: 'Opening' }];
const main = [{ id: 'source', text: 'Unsorted' }, { id: 'target', text: 'Sorted' }, { id: 'other', text: 'Another place' }];
const outline = { introduction, main, conclusion: [] };
const thoughts = Array.from({ length: 40 }, (_, index) => ({
  id: `thought-${index}`, date: '2026-12-07', text: `Thought ${index}`, tags: [], outlinePointId: 'source', subPointId: null,
}));
const extra = { ...thoughts[0], id: 'extra', text: 'Independent thought' };
const structure = { introduction: [], main: [...thoughts, extra].map(({ id }) => id), conclusion: [], ambiguous: [] };

describe('a long offline queue of thought placements', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());

  const open = async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, { ...sermonValue(), thoughts: [...thoughts, extra], structure, thoughtsBySection: structure, outline });
    const phone = await world.device('phone');
    const editor = await phone.open(sermonRef);
    const writer = createEngineStructureWriter({ update: (updater, options) => {
      const shown = editor.getState().checkpoint;
      const action = options?.action;
      return editor.edit(updater(shown.draft), shown, action && typeof action === 'object' && action.kind === 'thought-placement'
        ? { field: action.kind, ...('rowIds' in action ? { rowIds: action.rowIds } : { rowId: action.rowId }),
          time: phone.clock.capture('owner') ?? null } : undefined);
    } }, 'owner');
    phone.goOffline();
    const queueMove = (thought: typeof thoughts[number]) => phone.run(async () => {
      await writer.setThoughtPlacement(thought, { outlinePointId: 'target', subPointId: null });
      await editor.save();
    });
    return { phone, editor, queueMove };
  };

  const moveFromDesk = async (ids: readonly string[], destination: string) => {
    const shown = await world.snapshot(sermonRef);
    const moving = new Set(ids);
    const desired = { ...shown.value!, thoughts: (shown.value?.thoughts as DocumentData[]).map(thought =>
      moving.has(String(thought.id)) ? { ...thought, outlinePointId: destination } : thought) };
    const { command } = prepareDomainCommand('owner', world.id('desk-move'), shown, desired);
    expect((await processCommand('owner', command)).kind).toBe('acknowledged');
  };

  it.each([false, true])('delivers all 40 moves after other proofs fill the history (independent move: %s)', async independentMove => {
    const { phone, editor, queueMove } = await open();
    const send = phone.transport.send.bind(phone.transport);
    const wire = jest.spyOn(phone.transport, 'send').mockImplementation(async command => {
      if (independentMove && wire.mock.calls.length === 33) await moveFromDesk([extra.id], 'other');
      return send(command);
    });
    for (const thought of thoughts) {
      await queueMove(thought);
    }
    expect(Object.keys(editor.getState().checkpoint.pending)).toHaveLength(40);
    expect(wire).not.toHaveBeenCalled();
    await phone.goOnline();

    const saved = await world.snapshot(sermonRef);
    expect(saved.value?.thoughts).toEqual([
      ...thoughts.map(thought => ({ ...thought, outlinePointId: 'target' })),
      { ...extra, outlinePointId: independentMove ? 'other' : 'source' },
    ]);
    expect(await world.questions()).toEqual([]);
    expect(wire).toHaveBeenCalledTimes(40);
  }, 20_000);

  it('still compares a competing move whose row returned to its old place before the proof was evicted', async () => {
    const { phone, queueMove } = await open();
    const [competing, ...others] = thoughts;
    await queueMove(competing);
    await moveFromDesk([competing.id], 'other');
    await moveFromDesk([competing.id], 'source');
    await moveFromDesk(others.map(thought => thought.id), 'target');
    await phone.goOnline();

    const saved = await world.snapshot(sermonRef);
    expect((saved.value?.thoughts as DocumentData[])[0]).toEqual(competing);
    expect(await world.questions()).toEqual([expect.objectContaining({
      device: 'phone', kind: 'conflict', fields: [`thoughts.id:${competing.id}.outlineLocation`],
    })]);
  });
});
