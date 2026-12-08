import { act, renderHook, waitFor } from '@testing-library/react';

import { useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { placeNestedPoint, placePromotedSubpoint } from '@/utils/outlineDnd';
import { getVisualOrderedThoughtsBySection } from '@/utils/sermonVisualOrder';

import { settleEngine } from '../../../test-utils/documentEngineHarness';
import { membershipEngineHarness } from '../../../test-utils/membershipEngineHarness';

import type { DataCommand, ResourceSnapshot } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 'sermon' };
const date = '2026-12-07';
const question = { id: 'question', text: 'Question', note: 'Ask first', position: 2750 };
const welcome = { id: 'welcome', text: 'Welcome', isReviewed: true, note: 'Greet everyone', subPoints: [question] };
const faith = { id: 'faith', text: 'Faith', subPoints: [{ id: 'example', text: 'Example', position: 4000 }] };
const outline: SermonOutline = { introduction: [welcome], main: [faith], conclusion: [] };
const thought = (id: string, outlinePointId: string, subPointId?: string) =>
  ({ id, text: `Thought ${id}`, tags: [], date, outlinePointId, ...(subPointId && { subPointId }) });
const thoughts = [
  thought('q2', 'welcome', 'question'), thought('q1', 'welcome', 'question'),
  { ...thought('w1', 'welcome'), position: 1000 }, thought('f1', 'faith'),
];
const sections = { introduction: ['w1', 'q1', 'q2'], main: ['f1'], conclusion: [], ambiguous: [] };
const scratch = [{ id: 'sketch', text: 'Sketch on Question', createdAt: date, section: 'introduction', outlinePointId: 'welcome', subPointId: 'question' }];
const initial: ResourceSnapshot = {
  resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
  value: { userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date, thoughts, structure: sections, thoughtsBySection: sections, outline, scratch } as unknown as ResourceSnapshot['value'],
};

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons';
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

async function openWriter() {
  const harness = membershipEngineHarness([initial]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const { result } = renderHook(() => useEngineStructureWriter(resource.id, 'owner'), {
    wrapper: ({ children }) => <DataEngineProvider>{children}</DataEngineProvider>,
  });
  await waitFor(() => expect(result.current.document.state?.durable).toBe(true));
  return {
    write: async (before: SermonOutline, after: SermonOutline) => {
      await act(async () => { await result.current.writer.updateSermonOutline(resource.id, after, before); });
      await act(async () => { await result.current.document.save(); await harness.engine.retry(); await settleEngine(); });
      expect(result.current.document.state?.checkpoint.conflicts).toEqual([]);
    },
    read: () => harness.read(resource).value as unknown as Sermon,
    sent: () => jest.mocked(harness.transport.send).mock.calls.map(([command]) => command as Extract<DataCommand, { kind: 'update' }>),
  };
}

function expectOrdinaryWrites(commands: Extract<DataCommand, { kind: 'update' }>[], count: number) {
  expect(commands).toHaveLength(count);
  for (const command of commands) {
    expect(command.kind).toBe('update');
    expect(command.outlinePointPlacement).toBeUndefined();
    expect(command.outlineSubpointMoves).toBeUndefined();
  }
}

const links = (sermon: Sermon, ids: string[]) => ids.map(id => {
  const item = sermon.thoughts.find(thought => thought.id === id)!;
  return [item.outlinePointId, item.subPointId ?? null];
});
const expectSectionLists = (sermon: Sermon, introduction: string[], main: string[]) => {
  const lists = { ...sections, introduction, main };
  expect(sermon.structure).toEqual(lists);
  expect(sermon.thoughtsBySection).toEqual(lists);
};

it('promotes a sub-point into another section and takes back its thoughts and sketch in reading order', async () => {
  const { write, read, sent } = await openWriter();
  const after = placePromotedSubpoint(outline, 'question', { section: 'main', previous: 'faith', next: null })!;
  await write(outline, after);

  expectOrdinaryWrites(sent(), 1);
  const promoted = read();
  expect(promoted.outline).toEqual(after);
  expect(links(promoted, ['q1', 'q2'])).toEqual([['question', null], ['question', null]]);
  expectSectionLists(promoted, ['w1'], ['f1', 'q1', 'q2']);
  expect(promoted.scratch).toEqual([{ id: 'sketch', text: scratch[0].text, createdAt: date, section: 'main', outlinePointId: 'question' }]);

  await write(promoted.outline!, outline);

  expectOrdinaryWrites(sent(), 2);
  const restored = read();
  expect(restored.outline).toEqual(outline);
  expect(links(restored, ['q1', 'q2'])).toEqual([['welcome', 'question'], ['welcome', 'question']]);
  expectSectionLists(restored, ['w1', 'q1', 'q2'], ['f1']);
  expect(restored.scratch).toEqual(scratch);
});

it('nests a point and its child and restores both levels with their thoughts and sketch', async () => {
  const { write, read, sent } = await openWriter();
  const after = placeNestedPoint(outline, 'welcome', { parentId: 'faith', previous: null, next: 'example' })!;
  await write(outline, after);

  expectOrdinaryWrites(sent(), 1);
  const nested = read();
  expect(nested.outline).toEqual(after);
  expect(nested.outline?.main[0].subPoints?.map(sub => [sub.id, sub.position])).toEqual([
    ['welcome', 4000 / 3], ['question', 8000 / 3], ['example', 4000],
  ]);
  expect(links(nested, ['w1', 'q1', 'q2', 'f1'])).toEqual([['faith', 'welcome'], ['faith', 'question'], ['faith', 'question'], ['faith', null]]);
  expectSectionLists(nested, [], ['f1', 'w1', 'q1', 'q2']);
  expect(getVisualOrderedThoughtsBySection(nested, 'main').map(item => item.id).filter(id => id !== 'f1')).toEqual(['w1', 'q1', 'q2']);
  expect(nested.scratch).toEqual([{ ...scratch[0], section: 'main', outlinePointId: 'faith' }]);

  await write(nested.outline!, outline);

  expectOrdinaryWrites(sent(), 2);
  const restored = read();
  expect(restored.outline).toEqual(outline);
  expect(links(restored, ['w1', 'q1', 'q2', 'f1'])).toEqual([['welcome', null], ['welcome', 'question'], ['welcome', 'question'], ['faith', null]]);
  expectSectionLists(restored, ['w1', 'q1', 'q2'], ['f1']);
  expect(restored.scratch).toEqual(scratch);
});
