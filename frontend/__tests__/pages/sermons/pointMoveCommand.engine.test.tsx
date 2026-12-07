import { act, renderHook, waitFor } from '@testing-library/react';

import { useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { outlinePointPlaces, projectOutlinePoint } from '@/utils/outlineDnd';

import { settleEngine } from '../../../test-utils/documentEngineHarness';
import { membershipEngineHarness } from '../../../test-utils/membershipEngineHarness';

import type { DataCommand, ResourceSnapshot } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

/**
 * The write behind «Переместить…» on the structure page, on the production writer and a real engine: a point
 * carried to another section goes out as one command that names the point and the gap, and its thoughts go
 * with it in that same command — no second write follows.
 */
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 'sermon' };
const outline: SermonOutline = {
  introduction: [{ id: 'welcome', text: 'Welcome' }],
  main: [{ id: 'grace', text: 'Grace' }, { id: 'faith', text: 'Faith' }],
  conclusion: [{ id: 'call', text: 'Call' }],
};
const thought = (id: string, outlinePointId: string) => ({ id, text: `Thought ${id}`, tags: [], date: '2026-12-07', outlinePointId });
const thoughts = [thought('opening', 'welcome'), thought('first', 'grace'), thought('second', 'faith'), thought('closing', 'call')];
const placed = { introduction: ['opening'], main: ['first', 'second'], conclusion: ['closing'], ambiguous: [] };
const initial: ResourceSnapshot = { resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value: {
  userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: '2026-12-07', thoughts, structure: placed, thoughtsBySection: placed, outline,
} as unknown as ResourceSnapshot['value'] };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons';
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

it('carries a point to another section with its thoughts in one command that names the point and the gap', async () => {
  const harness = membershipEngineHarness([initial]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const { result } = renderHook(() => useEngineStructureWriter(resource.id, 'owner'), {
    wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider>,
  });
  await waitFor(() => expect(result.current.document.state?.durable).toBe(true));

  // The page's command: the place «after Grace» in the main part, chosen for «Welcome» from the introduction.
  const place = outlinePointPlaces(outline, 'welcome').find(candidate => candidate.gap.section === 'main' && candidate.gap.previous === 'grace')!;
  const after = projectOutlinePoint(outline, 'welcome', place.gap)!;
  const version = result.current.writer.outlinePlacementVersion!()!;
  await act(async () => {
    await result.current.writer.updateSermonOutline(resource.id, after, outline, undefined, undefined, { pointId: 'welcome', before: outline, version });
  });
  await act(async () => { await harness.engine.retry(); await settleEngine(); });

  const sent = jest.mocked(harness.transport.send).mock.calls.map(([command]) => command as Extract<DataCommand, { kind: 'update' }>);
  expect(sent).toHaveLength(1);
  expect(sent[0].outlinePointPlacement).toMatchObject({ pointId: 'welcome', observedRevision: 1,
    opening: { section: 'introduction', previous: null, next: null }, destination: { section: 'main', previous: 'grace', next: 'faith' } });

  const stored = harness.read(resource).value as unknown as Sermon;
  expect(stored.outline).toEqual({ introduction: [], main: [outline.main[0], outline.introduction[0], outline.main[1]], conclusion: outline.conclusion });
  // The thought of the moved point left the introduction for the main part; nothing else moved.
  expect(stored.structure).toMatchObject({ introduction: [], conclusion: ['closing'] });
  expect([...stored.structure!.main].sort()).toEqual(['first', 'opening', 'second']);
  expect(stored.thoughts.find(item => item.id === 'opening')).toMatchObject({ outlinePointId: 'welcome' });
});
