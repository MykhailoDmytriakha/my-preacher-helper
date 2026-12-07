import { act, renderHook, waitFor } from '@testing-library/react';

import { useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';

import { settleEngine } from '../../../test-utils/documentEngineHarness';
import { membershipEngineHarness } from '../../../test-utils/membershipEngineHarness';

import type { DataCommand, ResourceSnapshot } from '@/data-engine/types';
import type { SermonOutline } from '@/models/models';

/**
 * BUG-20261207-subpoint-move-to-other-point-asked-without-divergence, on the production writer and a real engine.
 *
 * One person, one device, one open plan editor: two sub-points of a point change places, the server answers,
 * and then a sub-point is carried to another point. The editor remembers the version it opened with; the carry
 * went out naming that old revision, below the floor the server raised for the unsigned reorder, and the person
 * was asked to choose between two versions of their own plan (`server.test.ts`, «subpoint placement chronology»,
 * proves what the server does with each revision).
 */
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 'sermon' };
const plan = (first: string[], second: string[]): SermonOutline => ({ introduction: [], conclusion: [], main: [
  { id: 'given', text: 'Grace given', subPoints: first.map((id, position) => ({ id, text: id, position })) },
  { id: 'received', text: 'Grace received', subPoints: second.map((id, position) => ({ id, text: id, position })) },
] });
const opened = plan(['by-faith', 'not-by-works', 'a-gift'], ['with-thanks']);
const reordered = plan(['not-by-works', 'by-faith', 'a-gift'], ['with-thanks']);
const carried = plan(['by-faith', 'a-gift'], ['with-thanks', 'not-by-works']);
const empty = { introduction: [], main: [], conclusion: [], ambiguous: [] };
const initial: ResourceSnapshot = { resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value: {
  userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: '2026-12-07', thoughts: [], structure: empty, thoughtsBySection: empty,
  outline: opened as unknown as ResourceSnapshot['value'],
} as ResourceSnapshot['value'] };

async function openEditor() {
  const harness = membershipEngineHarness([initial]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const hook = renderHook(() => useEngineStructureWriter(resource.id, 'owner'), {
    wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider>,
  });
  await waitFor(() => expect(hook.result.current.document.state?.durable).toBe(true));
  // The plan editor reads this once, when it opens, and hands it to every later sub-point move.
  const openedWith = hook.result.current.writer.outlinePlacementVersion!()!;
  const deliver = async () => { await act(async () => { await harness.engine.retry(); await settleEngine(); }); };
  const reorderInsideThePoint = () => act(async () => {
    await hook.result.current.writer.updateSermonOutline(resource.id, reordered, opened);
    await hook.result.current.document.save();
  });
  const carryToTheOtherPoint = () => act(async () => {
    await hook.result.current.writer.updateSermonOutline(resource.id, carried, reordered, undefined,
      { apply: (base, _input, edit) => edit(base), subPointMove: { pointId: 'not-by-works', before: reordered, version: openedWith } });
  });
  const sent = () => jest.mocked(harness.transport.send).mock.calls.map(([command]) => command as Extract<DataCommand, { kind: 'update' }>);
  return { ...hook, harness, openedWith, deliver, reorderInsideThePoint, carryToTheOtherPoint, sent };
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons';
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

it('carries a sub-point after an own answered reorder naming the revision of that reorder', async () => {
  const { harness, openedWith, deliver, reorderInsideThePoint, carryToTheOtherPoint, sent } = await openEditor();
  expect(openedWith).toEqual({ generation: 'g', observedRevision: 1 });

  await reorderInsideThePoint();
  await deliver();
  expect(harness.read(resource)).toMatchObject({ metadata: { revision: 2 }, value: { outline: reordered } });

  await carryToTheOtherPoint();
  await deliver();

  expect(sent()).toHaveLength(2);
  expect(sent()[1].outlineSubpointMoves).toEqual([expect.objectContaining({ subPointId: 'not-by-works', observedRevision: 2,
    opening: { parentId: 'given', previous: null, next: 'by-faith' }, destination: { parentId: 'received', previous: 'with-thanks', next: null } })]);
  expect(harness.read(resource)).toMatchObject({ metadata: { revision: 3 }, value: { outline: carried } });
});

it('keeps the opening revision when the saved copy shows a sub-point somewhere the editor has not shown', async () => {
  const { harness, result, deliver, sent, openedWith } = await openEditor();
  // The phone carried «a-gift» to the other point. This editor learns the new saved copy with the answer to
  // its own rename, and goes on showing the sub-points where it opened them.
  const fromThePhone = plan(['by-faith', 'not-by-works'], ['with-thanks', 'a-gift']);
  harness.replace({ ...initial, metadata: { ...initial.metadata!, revision: 2 }, value: { ...initial.value!, outline: fromThePhone as never } });
  const renamed = { ...opened, main: [{ ...opened.main[0], text: 'Grace freely given' }, opened.main[1]] };
  await act(async () => {
    await result.current.writer.updateSermonOutline(resource.id, renamed, opened);
    await result.current.document.save();
  });
  await deliver();
  expect(result.current.document.confirmed).toMatchObject({ metadata: { revision: 3 },
    value: { outline: { main: [{ text: 'Grace freely given', subPoints: [{ id: 'by-faith' }, { id: 'not-by-works' }] }, { subPoints: [{ id: 'with-thanks' }, { id: 'a-gift' }] }] } } });

  const shown = renamed, carriedOnThisScreen = { ...shown, main: [{ ...shown.main[0], subPoints: [shown.main[0].subPoints![0], shown.main[0].subPoints![2]] },
    { ...shown.main[1], subPoints: [...shown.main[1].subPoints!, shown.main[0].subPoints![1]] }] };
  await act(async () => {
    await result.current.writer.updateSermonOutline(resource.id, carriedOnThisScreen, shown, undefined,
      { apply: (base, _input, edit) => edit(base), subPointMove: { pointId: 'not-by-works', before: shown, version: openedWith } });
  });
  await deliver();

  // Both copies show the same order of points; only where the sub-points are tells them apart.
  expect(sent().at(-1)!.outlineSubpointMoves).toEqual([expect.objectContaining({ subPointId: 'not-by-works', observedRevision: 1 })]);
});
