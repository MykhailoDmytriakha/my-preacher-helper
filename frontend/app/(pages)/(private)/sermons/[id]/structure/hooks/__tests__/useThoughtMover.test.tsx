import { act, renderHook } from '@testing-library/react';
import React, { useRef, useState } from 'react';
import { toast } from 'sonner';

import { thoughtLaneId } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import { createEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { StructureWriterContext, type StructureWriter } from '@/components/sermon/structureWriter';
import { awaitWriteOperation, type WriteOperation } from '@/utils/recoverableWrite';
import { addSermonThought } from '@/utils/sermonThoughtEdits';
import { canonicalizeStructure } from '@/utils/thoughtOrdering';

import { useThoughtMover } from '../useThoughtMover';

import type { DocumentData } from '@/data-engine/types';
import type { Item, Sermon, SermonOutline, Thought } from '@/models/models';
import type { MoverCarried, MoverPlace } from '@/mover/react';
import type { BoardSection } from '@/utils/thoughtPlace';

jest.mock('sonner');

/** Every write the hook makes goes through the structure writer; these are its recording stand-ins. */
const updateStructure = jest.fn();
const updateThought = jest.fn();
const writer: StructureWriter = {
  updateStructure, updateThought, deleteThought: jest.fn(), updateSermonOutline: jest.fn(),
};
const toastError = toast.error as jest.Mock;

const DATE = '2026-01-15T00:00:00.000Z';
const CUSTOM_TAG = { name: 'custom-tag', color: '#123456' };

/**
 * introduction: intro-1 (sub-points sub-1 at 1000, sub-2 at 3000)
 * main:         main-1
 * conclusion:   conclusion-1
 */
const outline: SermonOutline = {
  introduction: [{ id: 'intro-1', text: 'Introduction point', subPoints: [
    { id: 'sub-1', text: 'Inner one', position: 1000 }, { id: 'sub-2', text: 'Inner two', position: 3000 },
  ] }],
  main: [{ id: 'main-1', text: 'Main point' }],
  conclusion: [{ id: 'conclusion-1', text: 'Conclusion point' }],
};

const item = (id: string, overrides: Partial<Item> = {}): Item => ({ id, content: `Words of ${id}`, requiredTags: [], customTagNames: [], ...overrides });
const thought = (id: string, overrides: Partial<Thought> = {}): Thought => ({ id, text: `Words of ${id}`, tags: [], date: DATE, ...overrides });
const sections = (lists: Partial<Record<BoardSection, Item[]>>): Record<string, Item[]> =>
  ({ introduction: [], main: [], conclusion: [], ambiguous: [], ...lists });
/** The sermon as stored for a board: every card a stored thought with the same place, the lists as the board's. */
const sermonOf = (board: Record<string, Item[]>, overrides: Partial<Sermon> = {}): Sermon => ({
  id: 'sermon-1', title: 'Sermon', verse: 'John 3:16', date: DATE, userId: 'user-1', outline,
  thoughts: Object.values(board).flat().map(card => thought(card.id, {
    outlinePointId: card.outlinePointId, subPointId: card.subPointId, ...(card.position !== undefined && { position: card.position }),
  })),
  structure: {
    introduction: board.introduction.map(card => card.id), main: board.main.map(card => card.id),
    conclusion: board.conclusion.map(card => card.id), ambiguous: board.ambiguous.map(card => card.id),
  },
  ...overrides,
});

const lane = (section: BoardSection, pointId: string | null = null, subPointId: string | null = null) =>
  thoughtLaneId({ section, pointId, subPointId });
const at = (container: string, previous: string | null, next: string | null): MoverPlace => ({ container, previous, next });
const carried = (id: string): MoverCarried => ({ id, kind: 'thought', height: 120, home: at(lane('introduction'), null, null) });
const ids = (board: Record<string, Item[]>) => Object.fromEntries(Object.entries(board).map(([key, list]) => [key, list.map(card => card.id)]));

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};
const nextMacrotask = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** The hook as the page holds it: the board in state and in a ref, the displayed sermon in state. */
function setup(board: Record<string, Item[]>, sermon: Sermon | null = sermonOf(board), structureWriter = writer) {
  const hook = renderHook(() => {
    const [containers, setContainers] = useState(board);
    const containersRef = useRef(containers);
    const [shown, setSermon] = useState<Sermon | null>(sermon);
    const mover = useThoughtMover({ setContainers, containersRef, sermon: shown, setSermon });
    return { mover, containers, containersRef, sermon: shown, setContainers, setSermon };
  }, { wrapper: ({ children }) => <StructureWriterContext.Provider value={structureWriter}>{children}</StructureWriterContext.Provider> });
  /** A release at another place, as `<MoverBoard>` reports it: lift, place, end. */
  const drop = (id: string, place: MoverPlace): WriteOperation => {
    let operation!: WriteOperation;
    act(() => { hook.result.current.mover.onLift(carried(id)); });
    act(() => { operation = hook.result.current.mover.onPlace(carried(id), place); });
    act(() => { hook.result.current.mover.onEnd(carried(id)); });
    return operation;
  };
  const settle = async (operation: WriteOperation) => { await act(async () => { await awaitWriteOperation(operation, () => undefined).catch(() => undefined); }); };
  return { ...hook, drop, settle };
}
const writtenThought = (): Thought => updateThought.mock.calls.at(-1)?.[1]
  ?? updateStructure.mock.calls.at(-1)?.[3]?.thoughtUpdates?.[0]?.thought;

beforeEach(() => {
  jest.clearAllMocks();
  updateStructure.mockResolvedValue(undefined);
  updateThought.mockImplementation(async (_sermonId: string, written: Thought) => written);
});

describe('the thought in the hand', () => {
  it('is none at first, the lifted one while carried, and none again when the hand lets go', () => {
    const { result } = setup(sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1' })] }));
    expect(result.current.mover.carriedThoughtId).toBeNull();
    act(() => { result.current.mover.onLift(carried('thought-1')); });
    expect(result.current.mover.carriedThoughtId).toBe('thought-1');
    act(() => { result.current.mover.onEnd(carried('thought-1')); });
    expect(result.current.mover.carriedThoughtId).toBeNull();
  });

  it('is not a thing of another kind carried on the same board', () => {
    const { result } = setup(sections({}));
    act(() => { result.current.mover.onLift({ ...carried('point-1'), kind: 'point' }); });
    expect(result.current.mover.carriedThoughtId).toBeNull();
  });

  it('changes nothing and writes nothing while it is only carried and then called off', () => {
    const board = sections({ introduction: [item('first', { position: 1000 }), item('last', { position: 3000 })], ambiguous: [item('moving', { position: 2000 })] });
    const { result } = setup(board);
    act(() => { result.current.mover.onLift(carried('moving')); });
    act(() => { result.current.mover.onEnd(carried('moving')); });
    expect(result.current.containers).toBe(board);
    expect(result.current.containersRef.current).toBe(board);
    expect(result.current.mover.carriedThoughtId).toBeNull();
    expect(updateStructure).not.toHaveBeenCalled();
    expect(updateThought).not.toHaveBeenCalled();
  });
});

describe('a release at another place: what the board shows and what is stored', () => {
  it.each([
    { named: ['B'], gap: { previous: 'A', next: null }, expected: ['A', 'B', 'U'] },
    { named: ['B', 'C'], gap: { previous: 'C', next: 'A' }, expected: ['C', 'B', 'A', 'U'] },
  ])('keeps the placed order after reopening when the saved list omits A ($expected)', async ({ named, gap, expected }) => {
    const board = sections({ main: [...named, 'A', 'U'].map(id => item(id, { outlinePointId: id === 'U' ? null : 'main-1' })) });
    const projected = sermonOf(board);
    const opened = { ...projected, structure: { ...projected.structure!, main: ['U', ...named] } };
    let current = opened as unknown as DocumentData | null;
    const engineWriter = createEngineStructureWriter({ update: async apply => { current = apply(current); } }, opened.userId);
    expect(canonicalizeStructure(opened).main).toEqual([...named, 'A', 'U']);
    const { result, drop, settle } = setup(board, opened, engineWriter);

    await settle(drop('B', { ...gap, container: lane('main', 'main-1') }));

    expect(ids(result.current.containers).main).toEqual(expected);
    const saved = current as unknown as Sermon;
    expect(canonicalizeStructure(saved).main).toEqual(expected);
    expect(saved.structure?.main.filter(id => id !== 'B')).toEqual(['U', ...named.filter(id => id !== 'B'), 'A']);
    expect(saved.thoughtsBySection).toEqual(saved.structure);
  });

  it.each([
    { available: ['B', 'A', 'U'], previous: 'A', expected: ['A', 'B', 'U'], storedOrder: ['U', 'A', 'B'] },
    { available: ['B', 'A', 'Z', 'U'], previous: 'Z', expected: ['A', 'Z', 'B', 'U'], storedOrder: ['U', 'A', 'Z', 'B'] },
  ])('keeps the placed order when A is stored in another section ($expected)', async ({ available, previous, expected, storedOrder }) => {
    const board = sections({
      introduction: [item('outside', { outlinePointId: null, subPointId: null })],
      main: available.map(id => item(id, { outlinePointId: id === 'U' ? null : 'main-1', subPointId: null })),
    });
    const projected = sermonOf(board);
    const placement = { ...projected.structure!, introduction: ['outside', 'A'], main: ['U', 'B'] };
    const opened = { ...projected, structure: placement, thoughtsBySection: placement };
    let current = opened as unknown as DocumentData | null;
    const engineWriter = createEngineStructureWriter({ update: async apply => { current = apply(current); } }, opened.userId);
    expect(canonicalizeStructure(opened).main).toEqual(available);
    const { result, drop, settle } = setup(board, opened, engineWriter);

    await settle(drop('B', at(lane('main', 'main-1'), previous, null)));

    expect(ids(result.current.containers).main).toEqual(expected);
    const saved = current as unknown as Sermon;
    expect(canonicalizeStructure(saved).main).toEqual(expected);
    expect(saved.structure).toEqual({ ...placement, introduction: ['outside'], main: storedOrder });
    expect(saved.thoughtsBySection).toEqual(saved.structure);
    expect(saved.thoughts).toEqual(opened.thoughts);
  });

  it('leaves the neighbour at a different live point when it moved after the board opened', async () => {
    const board = sections({ main: ['B', 'A'].map(id => item(id, { outlinePointId: 'main-1', subPointId: null })) });
    const projected = sermonOf(board, { outline: { ...outline, main: [...outline.main, { id: 'alternate', text: 'Another point' }] } });
    const placement = { ...projected.structure!, introduction: ['A'], main: ['B'] };
    const opened = { ...projected, structure: placement, thoughtsBySection: placement };
    const live = { ...opened, thoughts: opened.thoughts.map(row => row.id === 'A' ? { ...row, outlinePointId: 'alternate' } : row) };
    let current = live as unknown as DocumentData | null;
    const engineWriter = createEngineStructureWriter({ update: async apply => { current = apply(current); } }, opened.userId);
    const { drop, settle } = setup(board, opened, engineWriter);

    await settle(drop('B', at(lane('main', 'main-1'), 'A', null)));

    const saved = current as unknown as Sermon;
    expect(saved.structure).toEqual(placement);
    expect(saved.thoughts.find(row => row.id === 'A')?.outlinePointId).toBe('alternate');
  });

  it('keeps the live order of other cards when one arrived between the two shown neighbours', async () => {
    const board = sections({ main: ['Y', 'A', 'C', 'B'].map(id => item(id, { outlinePointId: 'main-1' })) });
    const opened = sermonOf(board);
    const live = { ...opened, structure: { ...opened.structure!, main: ['A', 'Y', 'C', 'B'] } };
    let current = live as unknown as DocumentData | null;
    const engineWriter = createEngineStructureWriter({ update: async apply => { current = apply(current); } }, opened.userId);
    const { drop, settle } = setup(board, opened, engineWriter);

    await settle(drop('B', at(lane('main', 'main-1'), 'A', 'C')));

    const saved = current as unknown as Sermon;
    expect(saved.structure?.main).toEqual(['A', 'Y', 'B', 'C']);
  });

  it('leaves a thought at its newer point if someone reorders the old lane before the board redraws', async () => {
    const board = sections({ main: [item('A', { outlinePointId: 'main-1' }), item('B', { outlinePointId: 'main-1' })] });
    const opened = sermonOf(board);
    const newestThoughts = opened.thoughts.map(row => row.id === 'B' ? { ...row, outlinePointId: 'conclusion-1' } : row);
    const latest = { ...opened, thoughts: newestThoughts, structure: { ...opened.structure!, main: ['A'], conclusion: ['B'] } };
    let saved: Sermon = latest;
    const engineWriter = createEngineStructureWriter({ update: async apply => {
      saved = apply(saved as unknown as DocumentData) as unknown as Sermon;
    } }, opened.userId);
    const { drop } = setup(board, opened, engineWriter);

    await act(async () => {
      await expect(awaitWriteOperation(drop('B', at(lane('main', 'main-1'), null, 'A')), () => undefined)).rejects.toThrow();
    });
    expect(saved).toBe(latest);
  });

  it('stores a second gesture back at an exact gap while the first capture waits', async () => {
    const board = sections({ introduction: ['A', 'B'].map(id => item(id, { outlinePointId: 'intro-1' })),
      main: [item('C', { outlinePointId: 'main-1' })] });
    const opened = sermonOf(board);
    let saved = opened;
    const release = deferred<void>();
    let queue = release.promise;
    const engineWriter = createEngineStructureWriter({ update: apply => {
      queue = queue.then(() => { saved = apply(saved as unknown as DocumentData) as unknown as Sermon; });
      return queue;
    } }, opened.userId);
    const { drop } = setup(board, opened, engineWriter);
    const first = drop('A', at(lane('main', 'main-1'), null, 'C'));
    const second = drop('A', at(lane('introduction', 'intro-1'), null, 'B'));
    await act(async () => {
      release.resolve();
      await Promise.all([first, second].map(operation => awaitWriteOperation(operation, () => undefined)));
    });
    expect(saved.thoughts.find(row => row.id === 'A')?.outlinePointId).toBe('intro-1');
    expect(saved.structure).toEqual(opened.structure);
  });

  it('returns to the saved lane when two quick drops both fail', async () => {
    const board = sections({ introduction: [item('A', { outlinePointId: 'intro-1' })],
      main: [item('B', { outlinePointId: 'main-1' })], conclusion: [item('C', { outlinePointId: 'conclusion-1' })] });
    const opened = sermonOf(board);
    let saved = opened;
    const release = deferred<void>();
    let queue = release.promise;
    let count = 0;
    const engineWriter = createEngineStructureWriter({ update: apply => {
      const next = queue.then(() => {
        if (++count === 1) throw new Error('The first move was not stored');
        saved = apply(saved as unknown as DocumentData) as unknown as Sermon;
      });
      queue = next.catch(() => undefined);
      return next;
    } }, opened.userId);
    const { result, drop } = setup(board, opened, engineWriter);
    const first = drop('A', at(lane('main', 'main-1'), null, 'B'));
    const second = drop('A', at(lane('conclusion', 'conclusion-1'), null, 'C'));
    await act(async () => {
      release.resolve();
      await Promise.all([first, second].map(operation => expect(awaitWriteOperation(operation, () => undefined)).rejects.toThrow()));
    });
    expect(saved).toBe(opened);
    expect(ids(result.current.containers)).toEqual(ids(board));
  });

  it('puts a thought before an earlier thought of its point: the list and the store follow', async () => {
    const board = sections({ introduction: [
      item('thought-1', { outlinePointId: 'main-1' }), item('thought-2', { outlinePointId: 'main-1' }), item('thought-3', { outlinePointId: 'main-1' }),
    ] });
    // A point of the introduction without sub-points for this case.
    const flat = { ...outline, introduction: [{ id: 'main-1', text: 'Flat point' }], main: [] };
    const { result, drop, settle } = setup(board, sermonOf(board, { outline: flat }));
    await settle(drop('thought-3', at(lane('introduction', 'main-1'), null, 'thought-1')));
    expect(ids(result.current.containers).introduction).toEqual(['thought-3', 'thought-1', 'thought-2']);
    expect(updateStructure).toHaveBeenCalledWith('sermon-1', expect.objectContaining({ introduction: ['thought-3', 'thought-1', 'thought-2'] }),
      expect.anything(), expect.objectContaining({ thoughtIds: ['thought-3'] }));
  });

  it('persists a real reorder of two thoughts of a point: the moved one gets a number below its neighbour', async () => {
    const board = sections({ main: [item('thought-1', { outlinePointId: 'main-1', position: 1000 }), item('thought-2', { outlinePointId: 'main-1', position: 2000 })] });
    const sermon = sermonOf(board);
    const { result, drop, settle } = setup(board, sermon);
    await settle(drop('thought-2', at(lane('main', 'main-1'), null, 'thought-1')));
    expect(ids(result.current.containersRef.current).main).toEqual(['thought-2', 'thought-1']);
    expect(updateThought).not.toHaveBeenCalled();
    expect(updateStructure).toHaveBeenCalledWith('sermon-1', { introduction: [], main: ['thought-2', 'thought-1'], conclusion: [], ambiguous: [] },
      sermon.structure, expect.objectContaining({ thoughtIds: ['thought-2'], thoughtUpdates: [
        { thought: expect.objectContaining({ id: 'thought-2', position: 0 }), baseThought: sermon.thoughts[1] },
      ] }));
  });

  it('puts a thought between two thoughts of a sub-point: stored in that lane, the list carries the order', async () => {
    // X comes from another section; nothing has a number. O, earlier in the list, belongs to the other sub-point.
    const board = sections({
      introduction: [item('O', { outlinePointId: 'intro-1', subPointId: 'sub-2' }), item('A', { outlinePointId: 'intro-1', subPointId: 'sub-1' }),
        item('B', { outlinePointId: 'intro-1', subPointId: 'sub-1' })],
      main: [item('X', { outlinePointId: 'main-1' })],
    });
    const { result, drop, settle } = setup(board);
    await settle(drop('X', at(lane('introduction', 'intro-1', 'sub-1'), 'A', 'B')));
    expect(ids(result.current.containers)).toEqual({ introduction: ['O', 'A', 'X', 'B'], main: [], conclusion: [], ambiguous: [] });
    expect(writtenThought()).toEqual(expect.objectContaining({ id: 'X', outlinePointId: 'intro-1', subPointId: 'sub-1' }));
    expect(updateStructure).toHaveBeenCalledWith('sermon-1', { introduction: ['O', 'A', 'X', 'B'], main: [], conclusion: [], ambiguous: [] },
      expect.anything(), expect.objectContaining({ thoughtIds: ['X'] }));
  });

  it('removes a stored number a thought must not carry: `position` is sent, as a key without a value', async () => {
    // Inside a sub-point the list carries the order: neighbours without numbers leave the moved thought none.
    const board = sections({ introduction: [
      item('A', { outlinePointId: 'intro-1', subPointId: 'sub-1' }), item('B', { outlinePointId: 'intro-1', subPointId: 'sub-1' }),
      item('X', { outlinePointId: 'intro-1', position: 2000 }),
    ] });
    const { drop, settle } = setup(board);
    await settle(drop('X', at(lane('introduction', 'intro-1', 'sub-1'), 'A', 'B')));
    const written = writtenThought();
    expect(Object.prototype.hasOwnProperty.call(written, 'position')).toBe(true);
    expect(written.position).toBeUndefined();
    expect(written).toEqual(expect.objectContaining({ outlinePointId: 'intro-1', subPointId: 'sub-1' }));
  });

  it('puts a thought between the two sub-points of a point: its own thought, numbered between their headings', async () => {
    const board = sections({
      introduction: [item('thought-1', { outlinePointId: 'intro-1', subPointId: 'sub-1' }), item('thought-2', { outlinePointId: 'intro-1', subPointId: 'sub-2' })],
      main: [item('thought-3', { outlinePointId: 'main-1', position: 5000 })],
    });
    const { result, drop, settle } = setup(board);
    await settle(drop('thought-3', at(lane('introduction', 'intro-1'), 'sub-1', 'sub-2')));
    expect(writtenThought()).toEqual(expect.objectContaining({ id: 'thought-3', outlinePointId: 'intro-1', subPointId: null, position: 2000, tags: [] }));
    // No thought of that lane to stand beside in the list: it goes after the last thought of its point.
    expect(ids(result.current.containers).introduction).toEqual(['thought-1', 'thought-2', 'thought-3']);
    expect(updateStructure).toHaveBeenCalledWith('sermon-1', { introduction: ['thought-1', 'thought-2', 'thought-3'], main: [], conclusion: [], ambiguous: [] },
      expect.anything(), expect.objectContaining({ thoughtIds: ['thought-3'] }));
  });

  it('puts a thought into a sub-point\'s lane: both the point and the sub-point are stored, the lists stay', async () => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1', subPointId: null })] });
    const { drop, settle } = setup(board);
    await settle(drop('thought-1', at(lane('introduction', 'intro-1', 'sub-1'), null, null)));
    expect(writtenThought()).toEqual(expect.objectContaining({ id: 'thought-1', outlinePointId: 'intro-1', subPointId: 'sub-1' }));
    expect(updateStructure).toHaveBeenCalledWith('sermon-1', expect.anything(), expect.anything(),
      expect.objectContaining({ handMove: expect.objectContaining({ orderChanged: false }) }));
  });

  it('puts an unassigned thought into its section\'s point: the point is stored with the custom tags only, the lists stay', async () => {
    const board = sections({ main: [item('thought-1', { customTagNames: [CUSTOM_TAG], outlinePointId: null })] });
    const { drop, settle } = setup(board, sermonOf(board, { thoughts: [thought('thought-1', { tags: ['main', CUSTOM_TAG.name] })] }));
    await settle(drop('thought-1', at(lane('main', 'main-1'), null, null)));
    expect(writtenThought()).toEqual(expect.objectContaining({ id: 'thought-1', outlinePointId: 'main-1', tags: [CUSTOM_TAG.name] }));
    expect(updateStructure).toHaveBeenCalledWith('sermon-1', expect.anything(), expect.anything(),
      expect.objectContaining({ handMove: expect.objectContaining({ orderChanged: false }) }));
  });

  it('puts a thought into an empty point of another section: the point and the section change', async () => {
    const board = sections({ introduction: [item('thought-1')] });
    const { result, drop, settle } = setup(board);
    await settle(drop('thought-1', at(lane('main', 'main-1'), null, null)));
    expect(result.current.containers.main).toEqual([expect.objectContaining({ id: 'thought-1', outlinePointId: 'main-1', subPointId: null })]);
    expect(writtenThought()).toEqual(expect.objectContaining({ outlinePointId: 'main-1', subPointId: null }));
  });

  it('takes a thought out of its point into the unassigned lane of a section', async () => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1', subPointId: 'sub-1' })], main: [item('thought-2')] });
    const { result, drop, settle } = setup(board);
    await settle(drop('thought-1', at(lane('main'), 'thought-2', null)));
    expect(ids(result.current.containers).main).toEqual(['thought-2', 'thought-1']);
    expect(writtenThought()).toEqual(expect.objectContaining({ id: 'thought-1', outlinePointId: null, subPointId: null }));
  });

  it('puts a thought before a thought of another section\'s point: it takes that point', async () => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1' })], main: [item('thought-2', { outlinePointId: 'main-1' })] });
    const sermon = sermonOf(board);
    const { result, drop, settle } = setup(board, sermon);
    await settle(drop('thought-1', at(lane('main', 'main-1'), null, 'thought-2')));
    expect(writtenThought()).toEqual(expect.objectContaining({ id: 'thought-1', outlinePointId: 'main-1', tags: [] }));
    expect(updateStructure).toHaveBeenCalledWith('sermon-1', { introduction: [], main: ['thought-1', 'thought-2'], conclusion: [], ambiguous: [] },
      sermon.structure, expect.objectContaining({ thoughtIds: ['thought-1'] }));
    expect(ids(result.current.containers).main).toEqual(['thought-1', 'thought-2']);
  });

  it.each(['drop', 'button'])('puts a thought at the end of the ambiguous section by %s', async method => {
    const board = sections({ introduction: [item('thought-1', { customTagNames: [CUSTOM_TAG], outlinePointId: 'intro-1', subPointId: 'sub-1' })],
      ambiguous: [item('already-there')] });
    const opening = sermonOf(board, { thoughts: [thought('thought-1', { tags: ['intro'], outlinePointId: 'intro-1', subPointId: 'sub-1' }), thought('already-there')] });
    const { result, drop, settle } = setup(board, opening);
    let operation!: WriteOperation;
    if (method === 'drop') operation = drop('thought-1', at(lane('ambiguous'), null, null));
    else act(() => { operation = result.current.mover.moveToAmbiguous('thought-1', 'introduction'); });
    await settle(operation);
    expect(ids(result.current.containers).ambiguous).toEqual(['already-there', 'thought-1']);
    expect(writtenThought()).toEqual(expect.objectContaining({ id: 'thought-1', outlinePointId: null, subPointId: null, tags: [CUSTOM_TAG.name] }));
    expect(updateStructure).toHaveBeenCalledWith('sermon-1', { introduction: [], main: [], conclusion: [], ambiguous: ['already-there', 'thought-1'] },
      expect.anything(), expect.objectContaining({ thoughtIds: ['thought-1'] }));
  });

  it('leaves an already ambiguous thought alone when a stale button is invoked', async () => {
    const { result, settle } = setup(sections({ ambiguous: [item('thought-1')] }));
    let operation!: WriteOperation;
    act(() => { operation = result.current.mover.moveToAmbiguous('thought-1', 'ambiguous'); });
    await settle(operation);
    expect(updateStructure).not.toHaveBeenCalled();
    expect(ids(result.current.containers).ambiguous).toEqual(['thought-1']);
  });

  it('puts a thought dropped on a collapsed point after the point\'s last thought', async () => {
    const board = sections({
      introduction: [item('thought-1', { outlinePointId: 'intro-1' })],
      main: [item('thought-2', { outlinePointId: 'main-1' }), item('thought-3', { outlinePointId: 'main-1' }), item('free')],
    });
    const { result, drop, settle } = setup(board);
    // The shell of a collapsed point shows none of its cards: the hand names no neighbour.
    await settle(drop('thought-1', at(lane('main', 'main-1'), null, null)));
    expect(ids(result.current.containers).main).toEqual(['thought-2', 'thought-3', 'thought-1', 'free']);
    expect(writtenThought()).toEqual(expect.objectContaining({ id: 'thought-1', outlinePointId: 'main-1', subPointId: null }));
  });

  it('leaves a thought that stood in two section lists in one of them', async () => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'main-1' })], main: [item('thought-1', { outlinePointId: 'main-1' }), item('thought-2')] });
    const { result, drop, settle } = setup(board);
    await settle(drop('thought-1', at(lane('main'), 'thought-2', null)));
    expect(ids(result.current.containers)).toEqual({ introduction: [], main: ['thought-2', 'thought-1'], conclusion: [], ambiguous: [] });
  });

  it('mirrors the confirmed arrangement and the latest words after a reorder inside one section', async () => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1', position: 500 }), item('thought-3', { outlinePointId: 'intro-1', position: 700 })] });
    const opened = sermonOf(board);
    let saved = { ...opened, thoughts: opened.thoughts.map(row => row.id === 'thought-3' ? { ...row, text: 'Latest words' } : row) };
    const engineWriter = createEngineStructureWriter({ update: async apply => {
      saved = apply(saved as unknown as DocumentData) as unknown as Sermon;
    } }, opened.userId);
    const { result, drop, settle } = setup(board, opened, engineWriter);
    await settle(drop('thought-3', at(lane('introduction', 'intro-1'), null, 'thought-1')));
    expect(result.current.sermon?.structure?.introduction).toEqual(['thought-3', 'thought-1']);
    expect(result.current.sermon?.thoughts.find(row => row.id === 'thought-3')).toEqual(saved.thoughts[1]);
    expect(saved.thoughts[1].text).toBe('Latest words');
  });
});

describe('a release that changes nothing', () => {
  it('writes nothing at the thought\'s own place', () => {
    const board = sections({ main: [item('thought-1', { outlinePointId: 'main-1', position: 1000 }), item('thought-2', { outlinePointId: 'main-1', position: 2000 })] });
    const { result, drop } = setup(board);
    drop('thought-1', at(lane('main', 'main-1'), null, 'thought-2'));
    expect(result.current.containers).toBe(board);
    expect(updateThought).not.toHaveBeenCalled();
    expect(updateStructure).not.toHaveBeenCalled();
  });

  it.each([
    ['a container that is not a lane', 'thought-1', at('points', null, null)],
    ['a thought that is not on the board', 'missing', at(lane('main'), null, null)],
    ['a neighbour that left the lane', 'thought-1', at(lane('main', 'main-1'), 'gone', null)],
    ['a point that is not in that section', 'thought-1', at(lane('main', 'intro-1'), null, null)],
  ])('keeps the board and writes nothing for %s', (_name, id, place) => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1' })], main: [item('thought-2', { outlinePointId: 'main-1' })] });
    const { result, drop } = setup(board);
    drop(id, place);
    expect(result.current.containers).toBe(board);
    expect(updateThought).not.toHaveBeenCalled();
    expect(updateStructure).not.toHaveBeenCalled();
  });

  it('writes nothing without a sermon on the screen', () => {
    const board = sections({ introduction: [item('thought-1')] });
    const { result, drop } = setup(board, null);
    drop('thought-1', at(lane('main'), null, null));
    expect(result.current.containers).toBe(board);
    expect(updateThought).not.toHaveBeenCalled();
    expect(updateStructure).not.toHaveBeenCalled();
  });

  it('states no thought the sermon does not hold, and no lists that did not change', () => {
    const board = sections({ main: [item('thought-1', { outlinePointId: 'main-1' })] });
    const { result, drop } = setup(board, sermonOf(board, { thoughts: [] }));
    // Another point of the same section, the list untouched.
    drop('thought-1', at(lane('main'), null, null));
    expect(result.current.containers.main[0]).toEqual(expect.objectContaining({ outlinePointId: null }));
    expect(updateThought).not.toHaveBeenCalled();
    expect(updateStructure).not.toHaveBeenCalled();
  });
});

describe('the board the release reads', () => {
  it('is the board as it is now: a thought that arrived while the card was in the hand stays', async () => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1' })], main: [item('thought-2', { outlinePointId: 'main-1' })] });
    const { result, settle } = setup(board);
    act(() => { result.current.mover.onLift(carried('thought-1')); });
    // A recording lands in the main point while the card is carried (`handleAudioThoughtCreated` writes the ref and the state).
    const arrived = { ...board, main: [...board.main, item('audio-1', { outlinePointId: 'main-1' })] };
    result.current.containersRef.current = arrived;
    let operation!: WriteOperation;
    act(() => { operation = result.current.mover.onPlace(carried('thought-1'), at(lane('main', 'main-1'), 'thought-2', 'audio-1')); });
    act(() => { result.current.mover.onEnd(carried('thought-1')); });
    await settle(operation);
    expect(ids(result.current.containers).main).toEqual(['thought-2', 'thought-1', 'audio-1']);
    expect(updateStructure).toHaveBeenCalledWith('sermon-1', expect.objectContaining({ main: ['thought-2', 'thought-1', 'audio-1'] }),
      expect.anything(), expect.objectContaining({ thoughtIds: ['thought-1'] }));
  });
});

describe('the place the release reads', () => {
  it('is where the gap stood when a thought arrived after the named card during the carry: between them, and stored', async () => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1' })], main: [item('thought-2', { outlinePointId: 'main-1' })] });
    const { result, settle } = setup(board);
    act(() => { result.current.mover.onLift(carried('thought-1')); });
    // The hand chose the end of the point, after thought-2; then a recording landed there too.
    result.current.containersRef.current = { ...board, main: [...board.main, item('audio-1', { outlinePointId: 'main-1' })] };
    let operation!: WriteOperation;
    act(() => { operation = result.current.mover.onPlace(carried('thought-1'), at(lane('main', 'main-1'), 'thought-2', null)); });
    act(() => { result.current.mover.onEnd(carried('thought-1')); });
    await settle(operation);
    expect(ids(result.current.containers).main).toEqual(['thought-2', 'thought-1', 'audio-1']);
    expect(writtenThought()).toEqual(expect.objectContaining({ id: 'thought-1', outlinePointId: 'main-1' }));
    expect(updateStructure).toHaveBeenCalledWith('sermon-1', expect.objectContaining({ main: ['thought-2', 'thought-1', 'audio-1'] }),
      expect.anything(), expect.objectContaining({ thoughtIds: ['thought-1'] }));
  });
});

describe('a refused or pending write', () => {
  it('keeps the replacement queued for display before a refused AI review drop reaches the page ref', async () => {
    const board = sections({ main: [item('held'), item('last')] });
    const { result } = setup(board);
    updateStructure.mockRejectedValueOnce(new Error('The card has been replaced'));
    const replacement = item('held', { content: 'New words from the phone' });
    await act(async () => {
      const operation = result.current.mover.onPlace(carried('held'), at(lane('main'), 'last', null), true);
      // Releasing a card also unfreezes the review. React can batch that repaint with the refusal.
      result.current.setContainers(current => ({ ...current, main: [replacement, board.main[1]] }));
      await expect(awaitWriteOperation(operation, () => undefined)).rejects.toThrow('The card has been replaced');
    });
    expect(result.current.containers.main).toEqual([replacement, board.main[1]]);
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it('refuses the assignment and its order together without removing a thought that arrived after the drop', async () => {
    const board = sections({
      introduction: [item('moving', { outlinePointId: 'intro-1' })],
      main: [item('anchor', { outlinePointId: 'main-1' })],
    });
    const opened = sermonOf(board);
    let saved = opened;
    const reachedOrder = deferred<void>();
    const release = deferred<void>();
    const engineWriter = createEngineStructureWriter({ update: async apply => {
      const next = apply(saved as unknown as DocumentData) as unknown as Sermon;
      if (next.structure?.main[0] === 'moving') {
        reachedOrder.resolve();
        await release.promise;
        throw new Error('The device refused this save');
      }
      saved = next;
    } }, opened.userId);
    const { result, drop } = setup(board, opened, engineWriter);
    const operation = drop('moving', at(lane('main', 'main-1'), null, 'anchor'));
    await reachedOrder.promise;
    const audio = thought('audio', { outlinePointId: 'main-1' });
    saved = addSermonThought(saved, audio);
    act(() => {
      const live = result.current.containersRef.current;
      const next = { ...live, main: [...live.main, item(audio.id, { outlinePointId: 'main-1' })] };
      result.current.containersRef.current = next;
      result.current.setContainers(next);
      result.current.setSermon(current => current && addSermonThought(current, audio));
    });
    await act(async () => {
      release.resolve();
      await expect(awaitWriteOperation(operation, () => undefined)).rejects.toThrow('The device refused this save');
    });

    expect(result.current.containers.main.map(card => card.id)).toEqual(['anchor', audio.id]);
    expect(result.current.containers.introduction.map(card => card.id)).toEqual(['moving']);
    expect(result.current.sermon?.thoughts).toEqual(saved.thoughts);
    expect(saved.thoughts.find(row => row.id === 'moving')?.outlinePointId).toBe('intro-1');
    expect(canonicalizeStructure(saved)).toEqual(canonicalizeStructure(result.current.sermon!));
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it('puts the card back and says so once when the only change is its assignment', async () => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1' })], main: [item('thought-2', { outlinePointId: 'main-1' })] });
    const sermon = sermonOf(board);
    const refusal = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied', name: 'FirebaseError' });
    updateStructure.mockRejectedValueOnce(refusal);
    const { result, drop } = setup(board, sermon);
    const operation = drop('thought-1', at(lane('introduction', 'intro-1', 'sub-1'), null, null));
    await act(async () => {
      await expect(awaitWriteOperation(operation, () => undefined)).rejects.toMatchObject({ code: 'permission-denied' });
      await nextMacrotask();
    });
    expect(result.current.containersRef.current).toBe(board);
    expect(result.current.containers).toBe(board);
    expect(result.current.sermon).toEqual(sermon);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith('errors.dragDropUpdateFailed');
  });

  it('puts the card back when the combined write is refused', async () => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1' })], main: [] });
    updateStructure.mockRejectedValueOnce(new Error('boom'));
    const { result, drop } = setup(board);
    const operation = drop('thought-1', at(lane('main'), null, null));
    await act(async () => {
      await expect(awaitWriteOperation(operation, () => undefined)).rejects.toThrow('boom');
      await nextMacrotask();
    });
    expect(result.current.containers).toBe(board);
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it('keeps a drop pending until the combined write is captured, the board already showing it', async () => {
    const board = sections({ introduction: [item('thought-1', { outlinePointId: 'intro-1' })], main: [] });
    const structureCapture = deferred<unknown>();
    updateStructure.mockReturnValueOnce(structureCapture.promise);
    const { result, drop } = setup(board);
    const operation = drop('thought-1', at(lane('main'), null, null));
    let captureFinished = false;
    const waiting = awaitWriteOperation(operation, () => undefined).then(() => { captureFinished = true; });
    await act(async () => { await nextMacrotask(); });
    expect(updateThought).not.toHaveBeenCalled();
    expect(updateStructure).toHaveBeenCalledTimes(1);
    expect(captureFinished).toBe(false);
    expect(result.current.containersRef.current.main.map(card => card.id)).toEqual(['thought-1']);
    expect(result.current.containersRef.current.main[0].content).toBe('Words of thought-1');
    await act(async () => {
      structureCapture.resolve(undefined);
      await waiting;
    });
    expect(captureFinished).toBe(true);
  });
});
