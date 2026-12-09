import { act, renderHook, waitFor } from '@testing-library/react';

import { useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { captureOutlinePointRemoval } from '@/utils/outlinePointRemoval';
import { outlineWithoutPoint } from '@/utils/scratchPlacement';

import { settleEngine } from '../../../test-utils/documentEngineHarness';
import { membershipEngineHarness } from '../../../test-utils/membershipEngineHarness';

import type { DataCommand, ResourceSnapshot } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

/**
 * «Отменить» after a point was removed on the structure page, on the production writer and a real engine with
 * the server's own planning: the removal is one command, the way back is one command, and the stored sermon
 * is again what it was — the point in its gap, its thoughts under it and its sub-points, its sketches on it.
 */
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 'sermon' };
const outline: SermonOutline = {
  introduction: [{ id: 'welcome', text: 'Welcome' }],
  main: [{ id: 'law', text: 'Law' }, { id: 'grace', text: 'Grace', subPoints: [{ id: 'given', text: 'Given', position: 0 }] }, { id: 'faith', text: 'Faith' }],
  conclusion: [],
};
const thought = (id: string, outlinePointId: string, subPointId?: string) => ({ id, text: `Thought ${id}`, tags: [], date: '2026-12-07', outlinePointId, ...(subPointId && { subPointId }) });
const thoughts = [thought('w1', 'welcome'), thought('l1', 'law'), thought('g1', 'grace', 'given'), thought('g2', 'grace'), thought('f1', 'faith')];
const placed = { introduction: ['w1'], main: ['l1', 'g1', 'g2', 'f1'], conclusion: [], ambiguous: [] };
const scratch = [{ id: 'sketch', text: 'A sketch on the point', createdAt: '2026-12-01T00:00:00.000Z', section: 'main', outlinePointId: 'grace' }];
// Plan text is written under the point and under its sub-point: the server retires both cells when the point leaves.
const planText = { law: 'Law words', grace: 'Main words', given: 'Sub-point words' };
const initial: ResourceSnapshot = { resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value: {
  userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: '2026-12-07', thoughts, structure: placed, thoughtsBySection: placed, outline, scratch, planText,
} as unknown as ResourceSnapshot['value'] };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons';
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

it('removes a point in one command and puts it back whole in one more', async () => {
  const harness = membershipEngineHarness([initial]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const { result } = renderHook(() => useEngineStructureWriter(resource.id, 'owner'), {
    wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider>,
  });
  await waitFor(() => expect(result.current.document.state?.durable).toBe(true));
  const deliver = async () => { await act(async () => { await result.current.document.save(); await harness.engine.retry(); await settleEngine(); }); };
  const stored = () => harness.read(resource).value as unknown as Sermon;
  const links = (sermon: Sermon) => sermon.thoughts.map(item => [item.id, item.outlinePointId ?? null, item.subPointId ?? null]);

  // The page remembers what the point held, then the removal is written.
  const removed = captureOutlinePointRemoval(initial.value as unknown as Sermon, 'grace')!;
  await act(async () => { await result.current.writer.updateSermonOutline(resource.id, outlineWithoutPoint(outline, 'grace'), outline); });
  await deliver();
  expect(stored().outline!.main.map(point => point.id)).toEqual(['law', 'faith']);
  expect(links(stored()).filter(([id]) => String(id).startsWith('g'))).toEqual([['g1', null, null], ['g2', null, null]]);
  // The removal retires the words written under the point and under its sub-point.
  expect(stored().planText).toEqual({ law: 'Law words', grace: '', given: '' });

  // «Отменить».
  let restored = false;
  await act(async () => { restored = await result.current.writer.restoreOutlinePoint!(removed); });
  await deliver();

  expect(restored).toBe(true);
  const sent = jest.mocked(harness.transport.send).mock.calls.map(([command]) => command as Extract<DataCommand, { kind: 'update' }>);
  expect(sent).toHaveLength(2);
  expect(stored().outline).toEqual(outline);
  expect(links(stored())).toEqual(links(initial.value as unknown as Sermon));
  expect(stored().structure).toEqual(placed);
  expect(stored().scratch).toEqual(scratch);
  expect(stored().planText).toEqual(planText);

  // A second «Отменить» of the same removal finds the point in the plan and writes nothing.
  await act(async () => { restored = await result.current.writer.restoreOutlinePoint!(removed); });
  await deliver();
  expect(restored).toBe(false);
  expect(harness.transport.send).toHaveBeenCalledTimes(2);
});

it('brings the plan text back even when «Отменить» is pressed before the server has answered the removal', async () => {
  const harness = membershipEngineHarness([initial]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  // The answer to every command waits behind this gate, as on a slow connection.
  let open!: () => void;
  const gate = new Promise<void>(resolve => { open = resolve; });
  const send = jest.mocked(harness.transport.send).getMockImplementation()!;
  jest.mocked(harness.transport.send).mockImplementation(async (...sent) => { await gate; return send(...sent); });
  const { result } = renderHook(() => useEngineStructureWriter(resource.id, 'owner'), {
    wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider>,
  });
  await waitFor(() => expect(result.current.document.state?.durable).toBe(true));
  const stored = () => harness.read(resource).value as unknown as Sermon;

  const removed = captureOutlinePointRemoval(initial.value as unknown as Sermon, 'grace')!;
  await act(async () => { await result.current.writer.updateSermonOutline(resource.id, outlineWithoutPoint(outline, 'grace'), outline); });
  // The removal is on its way and unanswered: this device still shows the words, so «Отменить» has nothing to write.
  await act(async () => { void result.current.document.save(); await settleEngine(); });
  expect((result.current.document.data as unknown as Sermon).planText).toEqual(planText);
  expect(stored().planText).toEqual(planText);

  await act(async () => { await result.current.writer.restoreOutlinePoint!(removed); });
  open();
  await act(async () => { await harness.engine.retry(resource); await settleEngine(); });
  await waitFor(() => expect(harness.read(resource).metadata?.revision).toBe(3));

  expect(stored().outline).toEqual(outline);
  expect(stored().planText).toEqual(planText);
  expect(harness.transport.send).toHaveBeenCalledTimes(2);
  expect(stored().thoughts.map(item => [item.id, item.outlinePointId ?? null])).toEqual(thoughts.map(item => [item.id, item.outlinePointId]));
});

it('brings the plan text back after the page that pressed «Отменить» is closed', async () => {
  const harness = membershipEngineHarness([initial]);
  let offline = false;
  jest.mocked(createBrowserDataEngine).mockImplementation(() => {
    const browser = harness.createBrowser();
    browser.engine.setOnline(!offline);
    return browser;
  });
  const open = () => renderHook(() => useEngineStructureWriter(resource.id, 'owner'), {
    wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider>,
  });
  const page = open();
  await waitFor(() => expect(page.result.current.document.state?.durable).toBe(true));
  offline = true;
  act(() => harness.engine.setOnline(false));

  const removed = captureOutlinePointRemoval(initial.value as unknown as Sermon, 'grace')!;
  await act(async () => {
    await page.result.current.writer.updateSermonOutline(resource.id, outlineWithoutPoint(outline, 'grace'), outline);
    await page.result.current.document.save();
  });
  await act(async () => {
    expect(await page.result.current.writer.restoreOutlinePoint!(removed)).toBe(true);
  });
  expect(page.result.current.document.data?.planText).toEqual(planText);
  expect(harness.transport.send).not.toHaveBeenCalled();
  page.unmount();
  await act(settleEngine);

  // Return to the app at another screen, with no structure writer to put words back.
  renderHook(() => null, { wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider> });
  await waitFor(() => expect(jest.mocked(createBrowserDataEngine)).toHaveBeenCalledTimes(2));
  await act(async () => {
    harness.engine.setOnline(true);
    await harness.engine.retry(resource);
    await settleEngine();
  });
  await waitFor(() => expect(harness.read(resource).metadata?.revision).toBe(3));
  expect(harness.read(resource).value?.outline).toEqual(outline);
  expect(harness.read(resource).value?.planText).toEqual(planText);
  expect(harness.transport.send).toHaveBeenCalledTimes(2);
});
