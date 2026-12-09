import { act, renderHook, waitFor } from '@testing-library/react';

import { useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { outlineCleared, outlineWithTemplate } from '@/utils/outlineTemplates';

import type { OutlinePlanChange } from '@/utils/outlinePointRemoval';

import { settleEngine } from '../../../test-utils/documentEngineHarness';
import { membershipEngineHarness } from '../../../test-utils/membershipEngineHarness';

import type { DataCommand, ResourceSnapshot } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

/**
 * «Отменить» after a command of the whole plan on the structure page, on the production writer and a real engine
 * with the server's own planning: clearing the plan is one command, a template in its place is one command, and
 * each way back is one command after which the stored sermon is again what it was.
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
const template: SermonOutline = {
  introduction: [{ id: 't-hook', text: 'Hook' }],
  main: [{ id: 't-text', text: 'Text', subPoints: [{ id: 't-context', text: 'Context', position: 1 }] }],
  conclusion: [{ id: 't-call', text: 'Call' }],
};
const thought = (id: string, outlinePointId: string, subPointId?: string) => ({ id, text: `Thought ${id}`, tags: [], date: '2026-12-07', outlinePointId, ...(subPointId && { subPointId }) });
const thoughts = [thought('w1', 'welcome'), thought('l1', 'law'), thought('g1', 'grace', 'given'), thought('g2', 'grace'), thought('f1', 'faith')];
const placed = { introduction: ['w1'], main: ['l1', 'g1', 'g2', 'f1'], conclusion: [], ambiguous: [] };
const scratch = [{ id: 'sketch', text: 'A sketch on the point', createdAt: '2026-12-01T00:00:00.000Z', section: 'main', outlinePointId: 'grace' }];
const planText = { welcome: 'Opening words', grace: 'Main words', given: 'Sub-point words' };
const initial: ResourceSnapshot = { resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value: {
  userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: '2026-12-07', thoughts, structure: placed, thoughtsBySection: placed, outline, scratch, planText,
} as unknown as ResourceSnapshot['value'] };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons';
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

it('clears the plan and replaces it with a template in one command each, and takes each back whole in one more', async () => {
  const harness = membershipEngineHarness([initial]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const { result } = renderHook(() => useEngineStructureWriter(resource.id, 'owner'), {
    wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider>,
  });
  await waitFor(() => expect(result.current.document.state?.durable).toBe(true));
  const deliver = async () => { await act(async () => { await result.current.document.save(); await harness.engine.retry(); await settleEngine(); }); };
  const stored = () => harness.read(resource).value as unknown as Sermon;
  const links = (sermon: Sermon) => sermon.thoughts.map(item => [item.id, item.outlinePointId ?? null, item.subPointId ?? null]);
  const sent = () => jest.mocked(harness.transport.send).mock.calls.map(([command]) => command as Extract<DataCommand, { kind: 'update' }>);
  const asItWas = () => {
    expect(stored().outline).toEqual(outline);
    expect(links(stored())).toEqual(links(initial.value as unknown as Sermon));
    expect(stored().structure).toEqual(placed);
    expect(stored().scratch).toEqual(scratch);
    expect(stored().planText).toEqual(planText);
  };
  // The command is one edit of the sermon as the writer holds it; what it took and brought comes back from that edit.
  const command = async (plan: (current: Sermon) => SermonOutline) => {
    let change: OutlinePlanChange | undefined;
    await act(async () => { change = await result.current.writer.changeOutlinePlan!(plan); });
    await deliver();
    return change!;
  };
  const undo = async (change: OutlinePlanChange) => {
    let restored = false;
    await act(async () => { restored = await result.current.writer.restoreOutlinePlanChange!(change); });
    await deliver();
    return restored;
  };

  // «Очистить структуру».
  const clearing = await command(current => outlineCleared(current.outline, new Set()));
  expect(clearing.removed.map(taken => taken.point.id)).toEqual(['welcome', 'law', 'grace', 'faith']);
  expect(stored().outline).toEqual({ introduction: [], main: [], conclusion: [] });
  expect(links(stored()).every(([, pointId]) => pointId === null)).toBe(true);
  // The words written under the removed points are retired with them.
  expect(stored().planText).toEqual({ welcome: '', grace: '', given: '' });

  expect(await undo(clearing)).toBe(true);
  expect(sent()).toHaveLength(2);
  asItWas();

  // «Заменить структуру» with a template.
  const replacing = await command(current => outlineWithTemplate(current.outline, template, 'replace', new Set()));
  expect(replacing.added.map(point => point.text)).toEqual(['Hook', 'Text', 'Call']);
  expect(stored().outline!.main.map(point => point.text)).toEqual(['Text']);
  expect(links(stored()).every(([, pointId]) => pointId === null)).toBe(true);

  expect(await undo(replacing)).toBe(true);
  expect(sent()).toHaveLength(4);
  asItWas();

  // A second «Отменить» finds nothing left to undo and writes nothing; so does a command that changes nothing.
  expect(await undo(replacing)).toBe(false);
  expect(await command(current => current.outline!)).toBeUndefined();
  expect(harness.transport.send).toHaveBeenCalledTimes(4);
});

// Proven on the plan editor window until it left (2026-12-07): a template goes into a plan that holds nothing.
it('puts a template into an empty plan in one command, with ids of its own, and takes it back in one more', async () => {
  const bare: ResourceSnapshot = { ...initial, value: { ...initial.value, outline: { introduction: [], main: [], conclusion: [] },
    thoughts: [{ id: 'loose', text: 'A thought without a point', tags: [], date: '2026-12-07' }],
    structure: { introduction: [], main: [], conclusion: [], ambiguous: ['loose'] }, thoughtsBySection: { introduction: [], main: [], conclusion: [], ambiguous: ['loose'] },
    scratch: [], planText: {} } as unknown as ResourceSnapshot['value'] };
  const harness = membershipEngineHarness([bare]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const { result } = renderHook(() => useEngineStructureWriter(resource.id, 'owner'), {
    wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider>,
  });
  await waitFor(() => expect(result.current.document.state?.durable).toBe(true));
  const deliver = async () => { await act(async () => { await result.current.document.save(); await harness.engine.retry(); await settleEngine(); }); };
  const stored = () => harness.read(resource).value as unknown as Sermon;

  let change: OutlinePlanChange | undefined;
  await act(async () => { change = await result.current.writer.changeOutlinePlan!(current => outlineWithTemplate(current.outline, template, 'append', new Set())); });
  await deliver();

  expect(harness.transport.send).toHaveBeenCalledTimes(1);
  const plan = stored().outline!;
  expect([plan.introduction, plan.main, plan.conclusion].map(points => points.map(point => point.text))).toEqual([['Hook'], ['Text'], ['Call']]);
  expect(plan.main[0].subPoints!.map(sub => sub.text)).toEqual(['Context']);
  // The points are the sermon's own: none carries an id of the template.
  const ids = [...plan.introduction, ...plan.main, ...plan.conclusion].flatMap(point => [point.id, ...(point.subPoints ?? []).map(sub => sub.id)]);
  expect(ids.some(id => id.startsWith('t-'))).toBe(false);
  expect(new Set(ids).size).toBe(ids.length);
  expect(stored().thoughts.map(item => item.id)).toEqual(['loose']);
  expect(change!.added.map(point => point.text)).toEqual(['Hook', 'Text', 'Call']);

  let restored = false;
  await act(async () => { restored = await result.current.writer.restoreOutlinePlanChange!(change!); });
  await deliver();
  expect(restored).toBe(true);
  expect(harness.transport.send).toHaveBeenCalledTimes(2);
  expect(stored().outline).toEqual({ introduction: [], main: [], conclusion: [] });
});

it.each(['clear', 'replace'])('keeps the plan text when Undo of %s is delivered after leaving Structure', async kind => {
  const harness = membershipEngineHarness([initial]);
  let offline = false;
  jest.mocked(createBrowserDataEngine).mockImplementation(() => {
    const browser = harness.createBrowser();
    browser.engine.setOnline(!offline);
    return browser;
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => <DataEngineProvider>{children}</DataEngineProvider>;
  const page = renderHook(() => useEngineStructureWriter(resource.id, 'owner'), { wrapper });
  await waitFor(() => expect(page.result.current.document.state?.durable).toBe(true));
  offline = true;
  act(() => harness.engine.setOnline(false));

  await act(async () => {
    const change = await page.result.current.writer.changeOutlinePlan!(current => kind === 'clear'
      ? outlineCleared(current.outline, new Set()) : outlineWithTemplate(current.outline, template, 'replace', new Set()));
    expect(change?.removed).toHaveLength(4);
    await page.result.current.document.save();
    expect(await page.result.current.writer.restoreOutlinePlanChange!(change!)).toBe(true);
  });
  expect(harness.transport.send).not.toHaveBeenCalled();
  page.unmount();
  await act(settleEngine);

  renderHook(() => null, { wrapper });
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
