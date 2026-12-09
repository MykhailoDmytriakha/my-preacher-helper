import { act, renderHook, waitFor } from '@testing-library/react';

import { useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { placeNestedPoint, placePromotedSubpoint } from '@/utils/outlineDnd';
import { readPlanText } from '@/utils/planTextStorage';
import { getVisualOrderedThoughtsBySection } from '@/utils/sermonVisualOrder';

import { settleEngine } from '../../../test-utils/documentEngineHarness';
import { membershipEngineHarness } from '../../../test-utils/membershipEngineHarness';

import type { DataCommand, ResourceSnapshot } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';
import type { OutlineInputSequence } from '@/utils/outlineCapture';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 'sermon' };
const date = '2026-12-07';
const question = { id: 'question', text: 'Question', note: 'Ask first', position: 2750 };
const welcome = { id: 'welcome', text: 'Welcome', isReviewed: true, note: 'Greet everyone', subPoints: [question] };
const faith = { id: 'faith', text: 'Faith', subPoints: [{ id: 'example', text: 'Example', position: 4000 }] };
const outline = { introduction: [welcome], main: [faith], conclusion: [] } satisfies SermonOutline;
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
    result,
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

describe('a level gesture captured on a newer local draft', () => {
  const gap = { parentId: 'faith', previous: null, next: 'example' };
  const after = placeNestedPoint(outline, 'welcome', gap)!;
  const liveInput = () => {
    const apply = jest.fn();
    const input: OutlineInputSequence = {
      apply: (base, _input, edit) => { apply(); return edit(base); },
      projectLive: jest.fn((current: Sermon) => current.outline && placeNestedPoint(current.outline, 'welcome', gap)),
    };
    return { input, apply };
  };

  it('refuses a removed target without staging a change or reporting a document failure', async () => {
    const { result, read, sent } = await openWriter();
    const draft = { ...outline, main: [] };
    await act(async () => { await result.current.document.edit({ ...result.current.document.data!, outline: draft }); });
    const generation = result.current.document.state?.checkpoint.editGeneration;
    const { input, apply } = liveInput();
    await act(async () => {
      await expect(result.current.writer.updateSermonOutline(resource.id, after, outline, undefined, input))
        .rejects.toMatchObject({ code: 'decision-changed', message: 'The outline placement changed' });
    });
    expect(input.projectLive).toHaveBeenCalledWith(expect.objectContaining({ outline: draft }));
    expect(apply).not.toHaveBeenCalled();
    expect(result.current.document.error).toBeNull();
    expect(result.current.document.state?.checkpoint.editGeneration).toBe(generation);
    expect(result.current.document.data?.outline).toEqual(draft);
    expect(sent()).toEqual([]);
    expect(read().outline).toEqual(outline);
  });

  it('nests the point and keeps the title edited independently in the capturing draft', async () => {
    const { result, read, sent } = await openWriter();
    const draft = { ...outline, main: [{ ...faith, text: 'Faith revised locally' }] };
    const expected = placeNestedPoint(draft, 'welcome', gap)!;
    await act(async () => { await result.current.document.edit({ ...result.current.document.data!, outline: draft }); });
    const { input, apply } = liveInput();
    await act(async () => {
      await expect(result.current.writer.updateSermonOutline(resource.id, after, outline, undefined, input)).resolves.toEqual(expected);
      await result.current.document.save();
      await settleEngine();
    });
    expect(input.projectLive).toHaveBeenCalledWith(expect.objectContaining({ outline: draft }));
    expect(apply).not.toHaveBeenCalled();
    expectOrdinaryWrites(sent(), 1);
    expect(read().outline).toEqual(expected);
  });
});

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

it.each(['add then nest', 'nest then promote'])('captures offline changes by hand through reload and reconnect (%s)', async chain => {
  const planText = { welcome: 'Welcome plan text', question: 'Question plan text' };
  const harness = membershipEngineHarness([{ ...initial, value: { ...initial.value, planText } }]);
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
  const stage = async (before: SermonOutline, after: SermonOutline, projectLive?: OutlineInputSequence['projectLive']) => {
    const input: OutlineInputSequence | undefined = projectLive ? { apply: (base, _input, edit) => edit(base), projectLive } : undefined;
    await act(async () => {
      await page.result.current.writer.updateSermonOutline(resource.id, after, before, undefined, input);
      await page.result.current.document.save();
    });
  };
  const gap = { parentId: 'faith', previous: null, next: 'example' };
  let expected: SermonOutline;
  if (chain === 'add then nest') {
    const added = { ...outline, introduction: [...outline.introduction, { id: 'new', text: 'New' }] };
    await stage(outline, added);
    expected = placeNestedPoint(added, 'new', gap)!;
    await stage(added, expected, current => current.outline && placeNestedPoint(current.outline, 'new', gap));
  } else {
    const nested = placeNestedPoint(outline, 'welcome', gap)!;
    await stage(outline, nested, current => current.outline && placeNestedPoint(current.outline, 'welcome', gap));
    const rootGap = { section: 'introduction', previous: null, next: null } as const;
    expected = placePromotedSubpoint(nested, 'welcome', rootGap)!;
    await stage(nested, expected, current => current.outline && placePromotedSubpoint(current.outline, 'welcome', rootGap));
  }
  expect(page.result.current.document.data?.outline).toEqual(expected);
  expect(harness.transport.send).not.toHaveBeenCalled();
  page.unmount();
  await act(settleEngine);

  const reopened = open();
  await waitFor(() => expect(reopened.result.current.document.data?.outline).toEqual(expected));
  await act(async () => { harness.engine.setOnline(true); await harness.engine.retry(resource); await settleEngine(); });
  await waitFor(() => expect(harness.read(resource).value?.outline).toEqual(expected));
  const sent = jest.mocked(harness.transport.send).mock.calls.map(([command]) => command as Extract<DataCommand, { kind: 'update' }>);
  expectOrdinaryWrites(sent, 2);
  const stored = harness.read(resource).value as unknown as Sermon;
  expect(readPlanText(stored)).toEqual(planText);
  expect(links(stored, ['w1', 'q1', 'q2'])).toEqual(chain === 'add then nest'
    ? [['welcome', null], ['welcome', 'question'], ['welcome', 'question']]
    : [['welcome', null], ['faith', 'question'], ['faith', 'question']]);
  expect(stored.scratch?.[0]).toMatchObject({ id: 'sketch', outlinePointId: chain === 'add then nest' ? 'welcome' : 'faith' });
  expect(reopened.result.current.document.state?.checkpoint.conflicts).toEqual([]);
});
