import { act, renderHook, waitFor } from '@testing-library/react';

import { useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { outlineSubpointGap, outlineSubpointPlaces, placeOutlineSubpoint } from '@/utils/outlineDnd';

import { settleEngine } from '../../../test-utils/documentEngineHarness';
import { membershipEngineHarness } from '../../../test-utils/membershipEngineHarness';

import type { DataCommand, ResourceSnapshot } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

/**
 * The write behind «Переместить…» for a sub-point on the structure page, on the production writer and a real
 * engine with the server's own planning: a sub-point carried to a point of another section goes out as one
 * command that names the sub-point and both gaps, its thoughts go with it in that same command, the other
 * sub-points keep their positions — and the way back is the same command to the gap it left.
 */
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 'sermon' };
const sub = (id: string, position: number) => ({ id, text: id, position });
const outline: SermonOutline = {
  introduction: [{ id: 'welcome', text: 'Welcome', subPoints: [sub('hook', 1000), sub('question', 2000)] }],
  main: [{ id: 'grace', text: 'Grace', subPoints: [sub('given', 1000), sub('received', 3000)] }, { id: 'faith', text: 'Faith' }],
  conclusion: [],
};
const thought = (id: string, outlinePointId: string, subPointId?: string) =>
  ({ id, text: `Thought ${id}`, tags: [], date: '2026-12-07', outlinePointId, ...(subPointId && { subPointId }) });
const thoughts = [thought('h1', 'welcome', 'hook'), thought('q1', 'welcome', 'question'), thought('g1', 'grace', 'given'), thought('f1', 'faith')];
const placed = { introduction: ['h1', 'q1'], main: ['g1', 'f1'], conclusion: [], ambiguous: [] };
const initial: ResourceSnapshot = { resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value: {
  userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: '2026-12-07', thoughts, structure: placed, thoughtsBySection: placed, outline,
} as unknown as ResourceSnapshot['value'] };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons';
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

it('carries a sub-point to a point of another section in one signed command, and takes it back in one more', async () => {
  const harness = membershipEngineHarness([initial]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const { result } = renderHook(() => useEngineStructureWriter(resource.id, 'owner'), {
    wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider>,
  });
  await waitFor(() => expect(result.current.document.state?.durable).toBe(true));
  const deliver = async () => { await act(async () => { await result.current.document.save(); await harness.engine.retry(); await settleEngine(); }); };
  const stored = () => harness.read(resource).value as unknown as Sermon;
  const sent = () => jest.mocked(harness.transport.send).mock.calls.map(([command]) => command as Extract<DataCommand, { kind: 'update' }>);
  /** The page's command: the sub-point, the plan the board showed, the place chosen in the window. */
  const move = async (shown: SermonOutline, subPointId: string, gap: Parameters<typeof placeOutlineSubpoint>[2]) => {
    const after = placeOutlineSubpoint(shown, subPointId, gap)!;
    const version = result.current.writer.outlinePlacementVersion!()!;
    await act(async () => {
      await result.current.writer.updateSermonOutline(resource.id, after, shown, undefined,
        { apply: (base, _input, edit) => edit(base), subPointMove: { pointId: subPointId, before: shown, version } });
    });
    await deliver();
  };

  // «Вопрос залу» from the introduction goes under «Grace», between its two sub-points.
  const opening = outlineSubpointGap(outline, 'question')!;
  const place = outlineSubpointPlaces(outline, 'question').find(entry => entry.point.id === 'grace')!.places.find(candidate => candidate.gap.previous === 'given')!;
  await move(outline, 'question', place.gap);

  expect(sent()).toHaveLength(1);
  expect(sent()[0].outlineSubpointMoves).toEqual([expect.objectContaining({ subPointId: 'question', observedRevision: 1,
    opening: { parentId: 'welcome', previous: 'hook', next: null }, destination: { parentId: 'grace', previous: 'given', next: 'received' } })]);
  const moved = stored();
  expect(moved.outline!.introduction[0].subPoints).toEqual([sub('hook', 1000)]);
  // The others keep their positions; the arrival stands between them.
  expect(moved.outline!.main[0].subPoints).toEqual([sub('given', 1000), sub('question', 2000), sub('received', 3000)]);
  // Its thought went with it: the new point, the same sub-point, the main part's list — in that same command.
  expect(moved.thoughts.find(item => item.id === 'q1')).toMatchObject({ outlinePointId: 'grace', subPointId: 'question' });
  expect(moved.structure!.introduction).toEqual(['h1']);
  expect([...moved.structure!.main].sort()).toEqual(['f1', 'g1', 'q1']);

  // «Отменить»: the same command to the gap it left, from the plan as it stands now.
  await move(moved.outline!, 'question', opening);

  expect(sent()).toHaveLength(2);
  expect(sent()[1].outlineSubpointMoves).toEqual([expect.objectContaining({ subPointId: 'question', observedRevision: 2,
    opening: { parentId: 'grace', previous: 'given', next: 'received' }, destination: opening })]);
  expect(stored().outline).toEqual(outline);
  expect(stored().thoughts.find(item => item.id === 'q1')).toMatchObject({ outlinePointId: 'welcome', subPointId: 'question' });
  expect(stored().structure!.introduction).toEqual(expect.arrayContaining(['h1', 'q1']));
  expect(stored().structure!.main.sort()).toEqual(['f1', 'g1']);
});

type Gap = Parameters<typeof placeOutlineSubpoint>[2];
const openHook = (): ReturnType<typeof renderHook<ReturnType<typeof useEngineStructureWriter>, unknown>> =>
  renderHook(() => useEngineStructureWriter(resource.id, 'owner'), { wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider> });

/**
 * A second move made before the first is answered: «Отменить» pressed at once, or two commands made without a
 * network. The first is «Question» carried under «Grace», between its two sub-points; `inFlight` — it is already
 * sent and unanswered when the second is made, otherwise both wait in the queue.
 *
 * What is proved here is the ORDER and the links, through the page's writer. This harness answers with the
 * planner alone; the same chains on the full server path — where the queued move names the answer to the command
 * before it, and the positions are kept — are in
 * `frontend/app/data-engine/__tests__/scenarios/ownSubpointMoveChain.test.ts`.
 */
describe('a second move before the first is answered stores the order the page put, and asks nothing', () => {
  const sequences: [string, boolean, string, Gap, number | undefined][] = [
    ['«Отменить» at once, the first in flight', true, 'question', { parentId: 'welcome', previous: 'hook', next: null }, 2000],
    ['«Отменить» at once, both in the queue', false, 'question', { parentId: 'welcome', previous: 'hook', next: null }, 2000],
    ['a sub-point that stood beside the arrival leaves, the first in flight', true, 'received', { parentId: 'welcome', previous: 'hook', next: null }, undefined],
    ['a sub-point that stood beside the arrival leaves, both in the queue', false, 'received', { parentId: 'welcome', previous: 'hook', next: null }, undefined],
    ['another sub-point goes beside the arrival, the first in flight', true, 'hook', { parentId: 'grace', previous: 'question', next: 'received' }, undefined],
    ['another sub-point goes to the end of the same point, the first in flight', true, 'hook', { parentId: 'grace', previous: 'received', next: null }, undefined],
    ['a sub-point of the receiving point moves within it, the first in flight', true, 'received', { parentId: 'grace', previous: null, next: 'given' }, undefined],
  ];

  it.each(sequences)('%s', async (_name, inFlight, subPointId, gap, position) => {
    const harness = membershipEngineHarness([initial]);
    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    const { result } = openHook();
    await waitFor(() => expect(result.current.document.state?.durable).toBe(true));
    // The first command reaches the server only when released: it is "sent and unanswered" meanwhile.
    const answer = harness.transport.send;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let holdNext = inFlight;
    const send = jest.fn(async (command: DataCommand) => { if (holdNext) { holdNext = false; await held; } return answer(command); });
    harness.transport.send = send;
    const write = (shown: SermonOutline, id: string, to: Gap, at?: number) => {
      const after = placeOutlineSubpoint(shown, id, to, at)!;
      const version = result.current.writer.outlinePlacementVersion!()!;
      return result.current.writer.updateSermonOutline(resource.id, after, shown, undefined,
        { apply: (base, _input, edit) => edit(base), subPointMove: { pointId: id, before: shown, version } }).then(() => after);
    };

    let first!: SermonOutline, wanted!: SermonOutline;
    await act(async () => { first = await write(outline, 'question', { parentId: 'grace', previous: 'given', next: 'received' }); });
    if (inFlight) await act(async () => { void result.current.document.save(); await settleEngine(); });
    await act(async () => { wanted = await write(first, subPointId, gap, position); });
    await act(async () => { release(); await settleEngine(); });
    for (let round = 0; round < 4; round += 1) await act(async () => { await result.current.document.save(); await harness.engine.retry(); await settleEngine(); });

    const stored = harness.read(resource).value as unknown as Sermon;
    const subPoints = (plan: SermonOutline) => [plan.introduction[0].subPoints ?? [], plan.main[0].subPoints ?? []].map(list => list.map(entry => entry.id));
    // Two signed commands, no version question, and the sub-points in the order the page put them.
    expect(send.mock.calls.map(([command]) => ((command as Extract<DataCommand, { kind: 'update' }>).outlineSubpointMoves ?? []).length)).toEqual([1, 1]);
    expect(result.current.document.state?.checkpoint.conflicts).toEqual([]);
    expect(subPoints(stored.outline!)).toEqual(subPoints(wanted));
    // Each thought stands under the point that now holds its sub-point.
    for (const item of stored.thoughts.filter(candidate => candidate.subPointId)) {
      const home = [...stored.outline!.introduction, ...stored.outline!.main].find(point => point.subPoints?.some(entry => entry.id === item.subPointId));
      expect([item.id, item.outlinePointId]).toEqual([item.id, home?.id]);
    }
  });
});

it('carries the thoughts of the sub-point in the order they were read: the store keeps the newest first', async () => {
  // Three thoughts under «Question», written first, second, third: the section list keeps that order, the stored
  // rows are newest first, and none has a stored position — the list is their place on the screen.
  const rows = [thought('q3', 'welcome', 'question'), thought('q2', 'welcome', 'question'), thought('q1', 'welcome', 'question'), thought('f1', 'faith')];
  const lists = { introduction: ['q1', 'q2', 'q3'], main: ['f1'], conclusion: [], ambiguous: [] };
  const harness = membershipEngineHarness([{ ...initial, value: { ...initial.value, thoughts: rows, structure: lists, thoughtsBySection: lists } as unknown as ResourceSnapshot['value'] }]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const { result } = openHook();
  await waitFor(() => expect(result.current.document.state?.durable).toBe(true));
  const stored = () => harness.read(resource).value as unknown as Sermon;
  const move = async (shown: SermonOutline, gap: Gap) => {
    const after = placeOutlineSubpoint(shown, 'question', gap)!;
    const version = result.current.writer.outlinePlacementVersion!()!;
    await act(async () => {
      await result.current.writer.updateSermonOutline(resource.id, after, shown, undefined,
        { apply: (base, _input, edit) => edit(base), subPointMove: { pointId: 'question', before: shown, version } });
    });
    await act(async () => { await result.current.document.save(); await harness.engine.retry(); await settleEngine(); });
  };

  await move(outline, { parentId: 'faith', previous: null, next: null });
  expect(stored().structure!.main).toEqual(['f1', 'q1', 'q2', 'q3']);
  expect(stored().thoughtsBySection!.main).toEqual(['f1', 'q1', 'q2', 'q3']);

  await move(stored().outline!, { parentId: 'welcome', previous: 'hook', next: null });
  expect(stored().structure!.introduction).toEqual(['q1', 'q2', 'q3']);
  expect(stored().structure!.main).toEqual(['f1']);
});
