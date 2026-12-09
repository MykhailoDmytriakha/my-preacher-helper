import { act, renderHook, waitFor } from '@testing-library/react';

import { createEnginePlanWriter } from '@/(pages)/(private)/sermons/[id]/plan/useEnginePlanWriter';
import { useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { placeNestedPoint, placePromotedSubpoint } from '@/utils/outlineDnd';
import { renderPlanForReading } from '@/utils/planText';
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

async function openWriter(snapshot = initial) {
  const harness = membershipEngineHarness([snapshot]);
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
    replace: harness.replace,
    setOnline: (online: boolean) => act(() => harness.engine.setOnline(online)),
    retry: async () => { await act(async () => { await harness.engine.retry(); await settleEngine(); }); },
    holdSend: (matches: (command: DataCommand) => boolean) => {
      const send = jest.mocked(harness.transport.send);
      const run = send.getMockImplementation()!;
      let release: () => void = () => undefined;
      const blocked = new Promise<void>(resolve => { release = resolve; });
      send.mockImplementation(async command => {
        if (matches(command)) await blocked;
        return run(command);
      });
      return release;
    },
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

it('moves the former embedded plan words into the promoted cell once and keeps them there through Undo', async () => {
  const nextSub = { id: 'next', text: 'Next', position: 3500 };
  const before = { ...outline, introduction: [{ ...welcome, subPoints: [question, nextSub] }] };
  const parentWords = 'Welcome words\n\n### Question\n- Question words\n\n### Next\n- Next words';
  const planText = { welcome: parentWords, faith: 'Faith words' };
  const { write, read } = await openWriter({ ...initial, value: { ...initial.value, outline: before, planText } });
  const after = placePromotedSubpoint(before, 'question', { section: 'main', previous: 'faith', next: null })!;
  await write(before, after);

  const promoted = read();
  expect(promoted.planText).toEqual({
    welcome: 'Welcome words\n\n',
    question: '- Question words\n',
    next: '- Next words',
    faith: 'Faith words',
  });
  expect(renderPlanForReading(promoted)).toEqual({
    introduction: '## Welcome\n\nWelcome words\n\n### Next\n\n- Next words',
    main: '## Faith\n\nFaith words\n\n## Question\n\n- Question words',
    conclusion: '',
  });

  await write(after, before);
  expect(read().outline).toEqual(before);
  expect(read().planText).toEqual(promoted.planText);
  const restored = renderPlanForReading(read());
  expect(restored.introduction.match(/### Question\n\n- Question words/g)).toHaveLength(1);
  expect(restored.introduction.indexOf('### Question')).toBeLessThan(restored.introduction.indexOf('### Next'));
  expect(restored.main).not.toContain('Question');
});

it('splits the current stored text when an older promotion arrives after a newer plan edit', async () => {
  const planText = { welcome: 'Welcome words\n\n### Question\nEarlier question words' };
  const { write, read, replace, sent } = await openWriter({ ...initial, value: { ...initial.value, planText } });
  const updated = 'Revised welcome\n\n### Question\nRevised question words';
  replace({ ...initial, metadata: { ...initial.metadata!, revision: 2 },
    value: { ...initial.value, planText: { welcome: updated } } });
  const after = placePromotedSubpoint(outline, 'question', { section: 'main', previous: 'faith', next: null })!;

  await write(outline, after);
  const saved = read();
  expect(saved.outline).toEqual(after);
  expect(readPlanText(saved)).toEqual({ welcome: 'Revised welcome\n\n', question: 'Revised question words' });
  expect(saved.rev).toEqual(expect.objectContaining({ outline: 1, plan: 1 }));
  expect(sent()[0].changes.map(change => change.path[0])).not.toContain('planText');
});

it('shows the promoted words offline and delivers the preacher’s next edit after the promotion', async () => {
  const planText = { welcome: 'Welcome words\n\n### Question\nQuestion words' };
  const { result, write, read, sent, setOnline, retry } = await openWriter({ ...initial, value: { ...initial.value, planText } });
  const after = placePromotedSubpoint(outline, 'question', { section: 'main', previous: 'faith', next: null })!;
  setOnline(false);
  await write(outline, after);

  expect(readPlanText(result.current.document.data as unknown as Sermon)).toEqual({ welcome: 'Welcome words\n\n', question: 'Question words' });
  const revision = result.current.document.confirmed!.metadata!.revision;
  const plan = createEnginePlanWriter(result.current.document, 'owner', result.current.writer);
  await act(async () => {
    await plan.savePlanText(resource.id, { question: 'Question words, then my offline addition' }, [], {
      baselineByNodeId: { question: 'Question words' }, revisionsByNodeId: { question: revision },
    });
    await result.current.document.save();
  });
  expect(read().planText).toEqual(planText);
  expect(sent()).toHaveLength(0);
  setOnline(true);
  await retry();
  await waitFor(() => expect(readPlanText(read())).toEqual({
    welcome: 'Welcome words\n\n', question: 'Question words, then my offline addition',
  }));
  expect(sent().map(command => command.changes.map(change => change.path[0]))).toEqual([
    expect.arrayContaining(['outline']), expect.arrayContaining(['planText']),
  ]);
  expect(sent()[0].changes.map(change => change.path[0])).not.toContain('planText');
  expect(result.current.document.state?.checkpoint.conflicts).toEqual([]);
});

it.each([1, 2])('reuses the latest parent text after %i earlier local outline saves', async (earlierSaves) => {
  const planText = { welcome: 'Welcome words\n\n### Question\nEarlier words' };
  const { result, write, read, replace, sent, setOnline, retry, holdSend } =
    await openWriter({ ...initial, value: { ...initial.value, planText } });
  const renamed = { ...outline, main: [{ ...faith, text: 'Faith updated by the preacher' }] };
  const last = earlierSaves === 1 ? renamed : { ...renamed, main: [{ ...faith, text: 'Final title from the preacher' }] };
  const after = placePromotedSubpoint(last, 'question', { section: 'main', previous: 'faith', next: null })!;
  setOnline(false);
  await write(outline, renamed);
  if (last !== renamed) await write(renamed, last);
  await write(last, after);
  expect(sent()).toHaveLength(0);
  expect(readPlanText(result.current.document.data as unknown as Sermon).question).toBe('Earlier words');

  replace({ ...initial, metadata: { ...initial.metadata!, revision: 2 },
    value: { ...initial.value, planText: { welcome: 'Revised welcome\n\n### Question\nNewer words from the phone' } } });
  const release = holdSend(command => command.kind === 'update' && command.changes.some(change =>
    change.path[0] === 'outline' && (change.after.value as unknown as SermonOutline).main.some(point => point.id === 'question')));
  try {
    setOnline(true);
    await waitFor(() => {
      expect(sent()).toHaveLength(earlierSaves + 1);
      expect(result.current.document.confirmed?.metadata?.revision).toBe(2 + earlierSaves);
    });
    expect(read().outline).toEqual(last);
    expect(result.current.document.state?.checkpoint.conflicts).toEqual([]);
    expect(readPlanText(result.current.document.data as unknown as Sermon).question).toBe('Newer words from the phone');
  } finally {
    release();
  }
  await retry();

  await waitFor(() => expect(read().outline).toEqual(after));
  expect(readPlanText(read())).toEqual({ welcome: 'Revised welcome\n\n', question: 'Newer words from the phone' });
  expect(sent()).toHaveLength(earlierSaves + 1);
  expect(sent().at(-1)?.changes.map(change => change.path[0])).not.toContain('planText');
  expect(result.current.document.state?.checkpoint.conflicts).toEqual([]);
});

it('moves literal Markdown from the legacy section map without mistaking a fenced line for a heading', async () => {
  const beforeWords = 'Welcome\n\n```md\n### Question\nCode sample\n```\n\n';
  const questionWords = 'Keep the **whole** paragraph.\n\n    A literal example.';
  const plan = { introduction: { outlinePoints: { welcome: beforeWords + '### Question\n' + questionWords } } };
  const { write, read } = await openWriter({ ...initial, value: { ...initial.value, plan } });
  const after = placePromotedSubpoint(outline, 'question', { section: 'main', previous: 'faith', next: null })!;

  await write(outline, after);
  expect(read().plan).toEqual(plan);
  expect(readPlanText(read())).toEqual({ welcome: beforeWords, question: questionWords });
});

it('does not hide the destination section when its only written plan is an older assembled document', async () => {
  const planText = { welcome: 'Welcome\n\n### Question\nQuestion words' };
  const legacyMain = 'Keep the old plan written for the Main section.';
  const plan = { main: { outline: legacyMain } };
  const { write, read } = await openWriter({ ...initial, value: { ...initial.value, plan, planText } });
  const after = placePromotedSubpoint(outline, 'question', { section: 'main', previous: 'faith', next: null })!;

  await write(outline, after);
  expect(read().outline).toEqual(after);
  expect(read().planText).toEqual(planText);
  expect(renderPlanForReading(read()).main).toBe(legacyMain);
});

it.each([
  ['a cell the preacher already cleared', { welcome: '### Question\nEarlier words', question: '' }, 'Question'],
  ['a cell the preacher wrote', { welcome: '### Question\nEarlier words', question: 'New words' }, 'Question'],
  ['an unmatched heading', { welcome: '### Question\nWords\n\n### My own heading\nKeep this' }, 'Question'],
  ['two headings of the same title', { welcome: '### Question\nFirst\n\n### Question\nSecond' }, 'Next'],
  ['a duplicate sub-point title', { welcome: '### Question\nWords\n\n### Next\nKeep this' }, 'Question'],
  ['a reference defined in the parent cell', { welcome: '[ref]: https://example.test\n\n### Question\n[Read more][ref]' }, 'Next'],
  ['a reference inside a quote in another group', { welcome: 'Welcome [read more][ref]\n\n### Question\nWords\n\n> [ref]: https://example.test' }, 'Next'],
  ['a jump to a local anchor', { welcome: 'Welcome [read more](#ref)\n\n### Question\nWords\n\n<a id="ref"></a>' }, 'Next'],
  ['a sibling that has only an embedded heading', { welcome: 'Welcome\n\n### Question\nWords\n\n### Next' }, 'Next'],
  ['a group starting with an indented code block', { welcome: 'Welcome\n\n### Question\n\n    Code\n    literal' }, 'Next'],
] as const)('preserves the original plan text when there is %s', async (_reason, value, siblingTitle) => {
  const before = { ...outline, introduction: [{ ...welcome, subPoints: [question, { id: 'next', text: siblingTitle, position: 3500 }] }] };
  const planText = { ...value };
  const { write, read } = await openWriter({ ...initial, value: { ...initial.value, outline: before, planText } });
  const after = placePromotedSubpoint(before, 'question', { section: 'main', previous: 'faith', next: null })!;

  await write(before, after);
  expect(read().outline).toEqual(after);
  expect(read().planText).toEqual(planText);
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
