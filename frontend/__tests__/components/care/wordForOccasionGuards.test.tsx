/**
 * Guards of the word for the occasion's search, written from the Codex refutation of 2026-11-28 (case
 * 2026-11-28-umnyj-poisk-slova-na-sluchai): each test asserts the safe behaviour where Codex's probe proved the
 * defect on the code before the fix. The engine, the AI route and the hooks around are the seams.
 */
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';

import TopicPage from '@/(pages)/(private)/care/word/[id]/page';
import { AddToOccasionDialog } from '@/components/care/word/AddToOccasionDialog';
import { useOccasionSearch } from '@/hooks/useOccasionSearch';
import { referencesOf } from '@/hooks/useOccasionWords';
import { lineIdentity, searchOccasions } from '@/utils/wordForOccasionSearch';

const probePlace = { bible: 'rst' as const, book: 'Hebrews', chapter: 9, fromVerse: 27 };
const mockPush = jest.fn();
const mockRemovePlace = jest.fn();
const mockRemoveTopic = jest.fn();
const mockCreateTopic = jest.fn<Promise<string>, [string]>();
const mockRenameTopic = jest.fn();
const mockAdd = jest.fn();
const mockCommit = jest.fn();
const mockDelete = jest.fn();
const mockCreate = jest.fn();
const mockAsk = jest.fn();
let mockMine = { id: 'probe-own', name: 'Bereavement visit', createdAt: '' };
let mockRouteId = 'probe-own';
let mockTopicsKnown = true;
const mockKnownPlace = { ids: ['known-place'], ref: probePlace, createdAt: '' };
let mockPlaces: (typeof mockKnownPlace)[];
let mockComplete: boolean;
let mockWordDocuments: unknown[];
let mockByTopic: Map<string, (typeof mockKnownPlace)[]>;

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: mockRouteId }),
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('@/hooks/useAppLocale', () => ({ useAppLocale: () => ({ locale: 'en' }) }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'probe-owner' } }) }));
jest.mock('@/components/bible/useBookTexts', () => ({ useBookTexts: () => new Map(), useBookTextsState: () => ({ texts: new Map(), refused: new Set() }) }));
jest.mock('@/components/bible/VerseWindow', () => ({ useVerseWindow: () => ({ open: jest.fn(), sheet: null }) }));
jest.mock('@/data-engine/DataCollectionStatus', () => ({ DataCollectionStatus: () => null }));
jest.mock('@/data-engine/react.client', () => ({
  isLiveCollectionDocument: () => true,
  useDataCollection: () => ({ state: { documents: mockWordDocuments, complete: true } }),
  useDocumentActions: () => ({ commit: mockCommit, remove: mockDelete, create: mockCreate }),
}));
jest.mock('@/hooks/useOccasionTopics', () => ({
  ...jest.requireActual('@/hooks/useOccasionTopics'),
  useOccasionTopics: () => ({
    topics: mockTopicsKnown ? [mockMine] : [], byId: (id: string) => (mockTopicsKnown && id === mockMine.id ? mockMine : undefined),
    complete: true, canCreate: true, create: mockCreateTopic, remove: mockRemoveTopic, removedOnServer: () => false,
    rename: (...args: unknown[]) => mockRenameTopic(...args),
  }),
}));
jest.mock('@/hooks/useOccasionPlaces', () => ({
  ...jest.requireActual('@/hooks/useOccasionPlaces'),
  // A place of his is a chain of passages (`refs`); a fixture written with one `ref` is a chain of one.
  useOccasionPlaces: () => ({
    places: mockPlaces.map((place: { ref: unknown; refs?: unknown[] }) => ({ ...place, refs: place.refs ?? [place.ref] })),
    byTopic: new Map([...mockByTopic].map(([topic, held]: [string, { ref: unknown; refs?: unknown[] }[]]) => [topic, held.map((place) => ({ ...place, refs: place.refs ?? [place.ref] }))])),
    deletionTargets: mockPlaces.flatMap(place => place.ids.map(id => ({ id, opening: JSON.stringify(place.ref) }))),
    complete: mockComplete, canAdd: true, addTo: mockAdd, remove: mockRemovePlace,
  }),
}));
jest.mock('@/services/wordForOccasionMeaning.service', () => ({ findByMeaning: (...args: unknown[]) => mockAsk(...args) }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

function reference(id: string, words: string[], topics: string[], extra: Record<string, unknown> = {}) {
  return { resource: { collection: 'occasionWords', id }, value: { words, topics, source: 'meaning', ...extra } };
}
beforeEach(() => {
  jest.clearAllMocks();
  mockRouteId = 'probe-own';
  mockTopicsKnown = true;
  mockMine = { id: 'probe-own', name: 'Bereavement visit', createdAt: '' };
  mockAsk.mockReset();
  mockCreateTopic.mockReset();
  mockWordDocuments = [];
  mockPlaces = [];
  mockComplete = true;
  mockByTopic = new Map();
  mockCreate.mockResolvedValue(undefined);
  mockDelete.mockResolvedValue(undefined);
  mockCommit.mockResolvedValue(undefined);
  mockAdd.mockResolvedValue(undefined);
  mockRemovePlace.mockResolvedValue(undefined);
  mockRemoveTopic.mockResolvedValue(undefined);
});



it('does not delete a topic while its places are not known whole — unseen places would lose their topic', async () => {
  mockComplete = false;
  render(<TopicPage />);
  const remove = screen.getByRole('button', { name: 'careWord.ownTopic.remove' });
  expect(remove).toBeDisabled();
  fireEvent.click(remove);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mockRemoveTopic).not.toHaveBeenCalled();
});

it('shows his places under a topic that is gone, instead of losing them', () => {
  mockRouteId = 'gone-topic';
  mockTopicsKnown = false;
  mockPlaces = [mockKnownPlace];
  render(<TopicPage />);
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('careWord.orphans.title');
  expect(screen.getByText('careWord.orphans.note')).toBeTruthy();
  expect(screen.getByRole('region', { name: 'careWord.ownTopic.placesTitle' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'careWord.own.add' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'careWord.ownTopic.remove' })).toBeNull();
});

const fact = (id: string, value: Record<string, unknown>) => ({ id, words: [], lineWords: [], topics: [], askedAt: '', ...value }) as unknown as Parameters<typeof referencesOf>[0][number];

it('adds every answer as a fact of its own and never edits or removes one — nothing for the engine to refuse', async () => {
  mockWordDocuments = [reference('earlier', ['kitchen'], ['sick'], { asked: lineIdentity('kitchen accident'), askedAt: '2026-11-01T00:00:00.000Z' })];
  mockAsk.mockResolvedValue({ words: ['kitchen', 'burn'], topics: ['pain'] });
  const { result } = renderHook(() => useOccasionSearch('kitchen accident'));
  await act(() => result.current.ask());
  expect(mockCommit).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(mockCreate.mock.calls[0][1]).toEqual(expect.objectContaining({ source: 'meaning', asked: lineIdentity('kitchen accident'), topics: ['pain'] }));
  expect(result.current.asked).toMatchObject({ status: 'answered', topics: ['pain'], kept: true });
});

it('reads a line\'s latest answer as what holds — a later press wins, though its fact arrived first', () => {
  const asked = lineIdentity('palliative');
  const references = referencesOf([
    fact('later-press', { source: 'meaning', asked, askedAt: '2026-11-28T10:00:00.000Z', words: ['palliative'], topics: ['sick'] }),
    fact('earlier-press-arrived-late', { source: 'meaning', asked, askedAt: '2026-11-28T09:00:00.000Z', words: ['palliative'], topics: ['death'] }),
    fact('other-line', { source: 'meaning', asked: lineIdentity('road accident'), askedAt: '2026-11-28T08:00:00.000Z', words: ['accident'], topics: ['trouble'] }),
  ]);
  expect(references.map((reference) => [reference.id, reference.topics])).toEqual([['later-press', ['sick']], ['other-line', ['trouble']]]);
});

it('reads an answer with no topic as the line now pointing nowhere', () => {
  const asked = lineIdentity('palliative');
  expect(referencesOf([
    fact('first', { source: 'meaning', asked, askedAt: '2026-11-28T09:00:00.000Z', words: ['palliative'], topics: ['sick'] }),
    fact('empty', { source: 'meaning', asked, askedAt: '2026-11-28T10:00:00.000Z', words: ['palliative'], topics: [] }),
  ])).toEqual([]);
});

it('reads "not this one" for the line — until a press that saw it brings the topic back', () => {
  const asked = lineIdentity('palliative');
  const answer = fact('answer', { source: 'meaning', asked, askedAt: '2026-11-28T09:00:00.000Z', words: ['palliative'], topics: ['sick', 'death'] });
  const not = fact('not', { source: 'not', asked, askedAt: '2026-11-28T09:30:00.000Z', topics: ['sick'] });
  expect(referencesOf([answer, not])[0].topics).toEqual(['death']);
  // A press of an older app, which kept no `clears`, brings nothing back; a press that saw it does.
  const olderPress = fact('older', { source: 'meaning', asked, askedAt: '2026-11-28T10:00:00.000Z', topics: ['sick', 'pain'] });
  expect(referencesOf([answer, not, olderPress])[0].topics).toEqual(['pain']);
  const pressAgain = fact('again', { source: 'meaning', asked, askedAt: '2026-11-28T10:00:00.000Z', topics: ['sick', 'pain'], replaces: ['answer'], clears: ['not'] });
  expect(referencesOf([answer, not, pressAgain])[0].topics).toEqual(['sick', 'pain']);
  // Two devices taking out the last two topics meet on nothing, not on a refused change.
  const both = [answer, not, fact('not-2', { source: 'not', asked, askedAt: '2026-11-28T09:40:00.000Z', topics: ['death'] })];
  expect(referencesOf(both)).toEqual([]);
});

it('tells apart lines that differ in a sign the model reads — «HIV+» and «HIV-», «we\'ll» and «well»', () => {
  expect(lineIdentity('HIV+')).not.toBe(lineIdentity('HIV-'));
  expect(lineIdentity("we'll care")).not.toBe(lineIdentity('well care'));
  expect(lineIdentity('похороны  бабушки ')).toBe(lineIdentity('похороны бабушки'));
  // The case is the model's too: Job the book is not a job.
  expect(lineIdentity('Job')).not.toBe(lineIdentity('job'));
});

it('keeps out a topic taken out of the line while its answer was on its way — on any screen — and lets a new question bring back one taken out before', async () => {
  // Taken out before the press (of an earlier answer): a new question may bring it back.
  mockWordDocuments = [reference('not-before', [], ['pain'], { source: 'not', asked: lineIdentity('palliative'), askedAt: '2999-01-01T00:00:00.000Z' })];
  let arrive!: (value: { words: string[]; topics: string[] }) => void;
  mockAsk.mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
  const { result, rerender } = renderHook(() => useOccasionSearch('palliative'));
  let pending!: Promise<void>;
  act(() => { pending = result.current.ask(); });
  // Taken out while the answer is on its way (another screen or device): it stays out, whatever the clocks say.
  mockWordDocuments = [...mockWordDocuments, reference('not-while', [], ['sick'], { source: 'not', asked: lineIdentity('palliative'), askedAt: '2000-01-01T00:00:00.000Z' })];
  rerender();
  await act(async () => { arrive({ words: [], topics: ['sick', 'death', 'pain'] }); await pending; });
  // Kept whole, with the «not» he saw at the press given way; shown less the one said meanwhile.
  expect(mockCreate.mock.calls.at(-1)![1]).toEqual(expect.objectContaining({ topics: ['sick', 'death', 'pain'], clears: ['not-before'] }));
  expect(result.current.asked).toMatchObject({ topics: ['death', 'pain'] });
});

it('takes a topic out of the line\'s answer just kept, though the list has not shown it yet', async () => {
  mockAsk.mockResolvedValue({ words: ['palliative'], topics: ['bereaved', 'sick'] });
  const { result, rerender } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  const first = result.current.hits.find(hit => hit.id === 'bereaved')!;
  await act(() => result.current.remove(first));
  const not = mockCreate.mock.calls.at(-1)!;
  expect(not[1]).toEqual(expect.objectContaining({ source: 'not', asked: lineIdentity('palliative'), topics: ['bereaved'] }));
  // The topic leaves once the fact is kept — the screen keeps no copy of its own.
  mockWordDocuments = [{ resource: not[0], value: not[1] }];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).not.toContain('bereaved');
});

it('keeps the old answer and says the new one was not remembered when keeping it fails', async () => {
  mockAsk.mockResolvedValue({ words: ['kitchen'], topics: ['pain'] });
  mockCreate.mockRejectedValue(new Error('Local storage refused the answer'));
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    const { result } = renderHook(() => useOccasionSearch('kitchen accident'));
    await act(() => result.current.ask());
    expect(mockDelete).not.toHaveBeenCalled();
    expect(result.current.asked).toMatchObject({ status: 'answered', topics: ['pain'], kept: false });
  } finally {
    warning.mockRestore();
  }
});

it('lets a late answer to an earlier press change neither the screen nor what is kept', async () => {
  let finishOld!: (value: { words: string[]; topics: string[] }) => void;
  mockAsk.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
    .mockResolvedValueOnce({ words: ['unrelated'], topics: [] })
    .mockResolvedValueOnce({ words: ['palliative'], topics: ['sick'] });
  const { result, rerender } = renderHook(({ typed }) => useOccasionSearch(typed), { initialProps: { typed: 'palliative' } });
  let pendingOld!: Promise<void>;
  act(() => { pendingOld = result.current.ask(); });
  rerender({ typed: 'unrelated' });
  await act(() => result.current.ask());
  rerender({ typed: 'palliative' });
  await act(() => result.current.ask());
  await act(async () => {
    finishOld({ words: ['palliative'], topics: ['death'] });
    await pendingOld;
  });
  expect(result.current.asked).toMatchObject({ status: 'answered', topics: ['sick'] });
  expect(mockCreate.mock.calls.map(([, value]) => value.topics)).not.toContainEqual(['death']);
});

it('keeps words that bring the same line back to its answer after reopening', async () => {
  const typed = 'child has gone missing';
  mockAsk.mockResolvedValue({ words: ['disappearance', 'anxiety'], topics: ['probe-own'] });
  const open = renderHook(() => useOccasionSearch(typed));
  await act(() => open.result.current.ask());
  const [resource, value] = mockCreate.mock.calls[0];
  mockWordDocuments = [{ resource, value }];
  open.unmount();
  const reopened = renderHook(() => useOccasionSearch(typed));
  expect(reopened.result.current.hits.map(hit => hit.id)).toContain('probe-own');
});

it('keeps no word of a line that is only a name, and still holds the answer for that exact line by its identity', async () => {
  mockAsk.mockResolvedValue({ words: ['amyotrophic', 'neurological'], topics: ['sick'] });
  const { result } = renderHook(() => useOccasionSearch('ALS'));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls[0];
  expect(value).toEqual(expect.objectContaining({ words: [], topics: ['sick'], asked: lineIdentity('ALS') }));
  expect(value.lineWords).toBeUndefined();
  expect(result.current.asked).toMatchObject({ status: 'answered', topics: ['sick'], kept: true });
  mockWordDocuments = [{ resource, value }];
  const reopened = renderHook(() => useOccasionSearch('ALS'));
  expect(reopened.result.current.hits.map((hit) => hit.id)).toContain('sick');
});

it('keeps no name of the line — repeated in lower case, inside a compound word, or written in quotes', async () => {
  mockAsk.mockResolvedValue({ words: ['avery', 'avery-example', 'blair', 'grief'], topics: ['bereaved'] });
  const { result } = renderHook(() => useOccasionSearch("grief for Avery and 'Blair'"));
  await act(() => result.current.ask());
  // No word of the line is kept, nor the model's: the line's identity alone.
  const value = mockCreate.mock.calls[0][1];
  expect(value).toEqual(expect.objectContaining({ words: [], asked: lineIdentity("grief for Avery and 'Blair'") }));
  expect(JSON.stringify(value)).not.toMatch(/avery|blair|grief/i);
});

it('lets no title of his own vouch for a name at the start of a line', async () => {
  mockMine = { id: 'probe-own', name: 'Visit Avery at home', createdAt: '' };
  render(<AddToOccasionDialog place={probePlace} locale="en" onClose={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('careWord.door.searchLabel'), { target: { value: 'Avery farewell' } });
  fireEvent.click(within(screen.getByRole('list', { name: 'careWord.door.allTopics' })).getByRole('button', { name: /careWord.topics.bereaved/ }));
  await waitFor(() => expect(mockCreate).toHaveBeenCalledWith(
    expect.objectContaining({ collection: 'occasionWords' }),
    expect.objectContaining({ words: [], source: 'choice', asked: lineIdentity('Avery farewell') }),
  ));
});

it('takes "create the topic and put the place" once, however fast the second click', async () => {
  let finishFirst!: (id: string) => void;
  mockCreateTopic.mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }));
  mockAsk.mockResolvedValue({ words: [], topics: [] });
  render(<AddToOccasionDialog place={probePlace} locale="en" onClose={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('careWord.door.searchLabel'), { target: { value: 'Unique topic' } });
  fireEvent.click(screen.getByRole('button', { name: 'careWord.meaning.button' }));
  const create = await screen.findByRole('button', { name: 'careWord.door.create' });
  fireEvent.click(create);
  fireEvent.click(create);
  expect(mockCreateTopic).toHaveBeenCalledTimes(1);
  await act(async () => { finishFirst('first'); });
  expect(mockAdd.mock.calls.map(([id]) => id)).toEqual(['first']);
});

it('puts the place into the topic it made when the first put failed — the same name in other spacing too', async () => {
  mockCreateTopic.mockResolvedValueOnce('made-topic').mockResolvedValueOnce('another-topic');
  mockAdd.mockRejectedValueOnce(new Error('Local storage refused the place'));
  mockAsk.mockResolvedValue({ words: [], topics: [] });
  render(<AddToOccasionDialog place={probePlace} locale="en" onClose={jest.fn()} />);
  const field = screen.getByLabelText('careWord.door.searchLabel');
  fireEvent.change(field, { target: { value: 'Unique  topic' } });
  fireEvent.click(screen.getByRole('button', { name: 'careWord.meaning.button' }));
  // The window draws the whole index (231 rows): wait for the answer before looking for what it brings.
  await screen.findByText('careWord.meaning.none', {}, { timeout: 4000 });
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'careWord.door.create' })); });
  // The same line in other spacing: the answer stands, and the retry finds the topic it made.
  fireEvent.change(field, { target: { value: 'Unique topic' } });
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'careWord.door.create' })); });
  expect(mockCreateTopic).toHaveBeenCalledTimes(1);
  expect(mockAdd.mock.calls.map(([id]) => id)).toEqual(['made-topic', 'made-topic']);
});

it('keeps no name of a person when he chooses a topic from the index for his words', async () => {
  render(<AddToOccasionDialog place={probePlace} locale="en" onClose={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('careWord.door.searchLabel'), { target: { value: 'Avery Example' } });
  fireEvent.click(within(screen.getByRole('list', { name: 'careWord.door.allTopics' })).getByRole('button', { name: /careWord.topics.bereaved/ }));
  await waitFor(() => expect(mockAdd).toHaveBeenCalledWith('bereaved', probePlace));
  expect(mockCreate).not.toHaveBeenCalledWith(expect.objectContaining({ collection: 'occasionWords' }), expect.anything());
});

it('names his own place under a Gideons\' topic among the places where the verse already stands', () => {
  mockByTopic = new Map([['bereaved', [{ ...mockKnownPlace, ref: { ...probePlace, fromVerse: 26 } }]]]);
  render(<AddToOccasionDialog place={{ ...probePlace, fromVerse: 26 }} locale="en" onClose={jest.fn()} />);
  expect(screen.getByTestId('occasion-place-already')).toHaveTextContent('careWord.door.alreadyOwn');
  expect(screen.getByRole('button', { name: /careWord.topics.bereaved.*careWord.door.here/ })).toBeDisabled();
});

it('in a line of several words, ranks what his references found before a name one word met', () => {
  const topics = [
    { id: 'name-only', name: 'A transition' },
    { id: 'learned', name: 'Transition checklist' },
  ];
  // His choice made for this very line: it helps this line — a choice made for «transition» alone would not.
  const learned = [{ id: 'reference', words: [], topics: ['learned'], source: 'choice' as const, asked: lineIdentity('transition planning') }];
  const result = searchOccasions('transition planning', topics, learned);
  expect(result.hits.map(({ id, via }) => [id, via])).toEqual([['learned', 'choice'], ['name-only', 'name']]);
});

// ── Codex round 4 (2026-11-28) ─────────────────────────────────────────────────────────────────────────────────────

it('takes a topic out for the line — out of a choice made for it and of an answer on its way alike', async () => {
  const asked = lineIdentity('palliative');
  mockWordDocuments = [{ resource: { collection: 'occasionWords', id: 'choice-1' }, value: { words: [], topics: ['sick'], source: 'choice', asked } }];
  let arrive!: (value: { words: string[]; topics: string[] }) => void;
  mockAsk.mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
  const { result, rerender } = renderHook(() => useOccasionSearch('palliative'));
  let pending!: Promise<void>;
  act(() => { pending = result.current.ask(); });
  const sick = result.current.hits.find((hit) => hit.id === 'sick')!;
  await act(() => result.current.remove(sick));
  const [notResource, not] = mockCreate.mock.calls.at(-1)!;
  // One fact, for the line: no answer or choice to name — nothing for clocks to order.
  expect(not).toEqual(expect.objectContaining({ source: 'not', asked, topics: ['sick'] }));
  expect(not).not.toHaveProperty('target');
  mockWordDocuments = [...mockWordDocuments, { resource: notResource, value: not }];
  rerender();
  await act(async () => { arrive({ words: [], topics: ['sick', 'death'] }); await pending; });
  expect(result.current.hits.map((hit) => hit.id)).not.toContain('sick');
  expect(result.current.hits.map((hit) => hit.id)).toContain('death');
});

it('shows an answer\'s topics as they hold now, and counts what is on the screen', async () => {
  mockAsk.mockResolvedValue({ words: ['palliative'], topics: ['sick', 'death'] });
  const { result, rerender } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  // A "not this one" for the line, said after the press, reaches the list before the answer's own fact.
  mockWordDocuments = [reference('not-sick', [], ['sick'], { source: 'not', asked: lineIdentity('palliative'), askedAt: '2999-01-01T00:00:00.000Z' })];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).not.toContain('sick');
  expect(result.current.asked).toMatchObject({ status: 'answered', topics: ['death'] });
});

it('keeps an answer to a line that is only a name for that line, by its identity — shown and remembered', async () => {
  mockAsk.mockResolvedValue({ words: [], topics: ['bereaved'] });
  const { result, rerender } = renderHook(() => useOccasionSearch("'Blair'"));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls[0];
  mockWordDocuments = [{ resource, value }];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).toContain('bereaved');
  expect(result.current.asked).toMatchObject({ status: 'answered', topics: ['bereaved'], kept: true });
});

it('says a failure when an answer with no topic could not be kept — the earlier answer still stands', async () => {
  mockAsk.mockResolvedValue({ words: ['palliative'], topics: [] });
  mockCreate.mockRejectedValue(new Error('Local storage refused the answer'));
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    const { result } = renderHook(() => useOccasionSearch('palliative'));
    await act(() => result.current.ask());
    expect(result.current.asked).toMatchObject({ status: 'failed' });
  } finally {
    warning.mockRestore();
  }
});

it('ties an answer to the exact line asked — «we\'ll care» answered is not «well care», now and once kept', async () => {
  mockAsk.mockResolvedValue({ words: ['care'], topics: ['probe-own'] });
  const { result, rerender } = renderHook(({ typed }) => useOccasionSearch(typed), { initialProps: { typed: "we'll care" } });
  await act(() => result.current.ask());
  expect(result.current.asked).toMatchObject({ status: 'answered' });
  rerender({ typed: 'well care' });
  expect(result.current.asked).toBeNull();
  // Reopened with the fact as it was kept: its own line finds it, the other does not.
  const [resource, value] = mockCreate.mock.calls.at(-1)!;
  mockWordDocuments = [{ resource, value }];
  expect(renderHook(() => useOccasionSearch("we'll care")).result.current.hits.map((hit) => hit.id)).toContain('probe-own');
  expect(renderHook(() => useOccasionSearch('well care')).result.current.hits.map((hit) => hit.id)).not.toContain('probe-own');
});

it('keeps a topic\'s name whole: refuses one over the limit instead of cutting it, and never lets a capital grow it', async () => {
  const { ownTopicName, OWN_TOPIC_NAME_LIMIT } = jest.requireActual('@/hooks/useOccasionTopics');
  expect(ownTopicName('ßtraße'.padEnd(OWN_TOPIC_NAME_LIMIT, 'a'))).toHaveLength(OWN_TOPIC_NAME_LIMIT);
  expect(ownTopicName('похороны  в общине')).toBe('Похороны в общине');
});

it('keeps no pasted run of letters as a word — it is no word, and would exceed what the engine takes', () => {
  const { keptWords } = jest.requireActual('@/utils/wordForOccasionSearch');
  expect(keptWords(['похороны', 'a'.repeat(5000)])).toEqual(['похороны']);
});

it('keeps no form of a name of the line — «Ивану» keeps out «иван», «Avery» keeps out «averys»', async () => {
  mockAsk.mockResolvedValue({ words: ['иван', 'averys', 'горе'], topics: ['bereaved'] });
  const { result } = renderHook(() => useOccasionSearch('горе Ивану и Avery'));
  await act(() => result.current.ask());
  // Neither the model's words nor the line's are kept: no form of a name can be read in his data.
  const value = mockCreate.mock.calls[0][1];
  expect(value.words).toEqual([]);
  expect(JSON.stringify(value)).not.toMatch(/иван|avery/i);
});

// ── Codex round 5 (2026-11-28) ─────────────────────────────────────────────────────────────────────────────────────

it('asks again when the places changed while the question was open — the yes holds only for the places it named', async () => {
  const { rerender } = render(<TopicPage />);
  fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.remove' }));
  const first = await screen.findByRole('dialog');
  expect(first).toHaveTextContent('careWord.ownTopic.removeEmpty');
  mockPlaces = [mockKnownPlace];
  rerender(<TopicPage />);
  fireEvent.click(within(first).getByRole('button', { name: 'careWord.ownTopic.removeConfirm' }));
  await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('careWord.ownTopic.removeDescription'));
  expect(mockRemoveTopic).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'careWord.ownTopic.removeConfirm' }));
  await waitFor(() => expect(mockRemoveTopic).toHaveBeenCalledWith('probe-own', mockMine.name, [{ id: 'known-place', opening: JSON.stringify(mockKnownPlace.ref) }]));
  expect(mockRemovePlace).not.toHaveBeenCalled();
});

it('lets nothing be typed into a name while it is being kept', async () => {
  mockRenameTopic.mockImplementationOnce(() => new Promise(() => undefined));
  render(<TopicPage />);
  fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.rename' }));
  const field = screen.getByLabelText('careWord.ownTopic.nameLabel');
  fireEvent.change(field, { target: { value: 'First title' } });
  fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.save' }));
  expect(field).toHaveAttribute('readonly');
});

it('keeps the line\'s answer on the screen when its words do not match the line', async () => {
  mockAsk.mockResolvedValue({ words: ['grief', 'mourning'], topics: ['bereaved'] });
  const { result, rerender } = renderHook(() => useOccasionSearch("'Blair'"));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls[0];
  mockWordDocuments = [{ resource, value }];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).toContain('bereaved');
  expect(result.current.asked).toMatchObject({ topics: ['bereaved'] });
});

it('says "remembered" for what the kept fact itself brings back — the line by its identity, not a name finding the topic', async () => {
  mockMine = { id: 'probe-own', name: 'ALS Support', createdAt: '' };
  mockAsk.mockResolvedValue({ words: ['neurological'], topics: ['probe-own', 'sick'] });
  const { result } = renderHook(() => useOccasionSearch('ALS'));
  await act(() => result.current.ask());
  expect(result.current.asked).toMatchObject({ status: 'answered', kept: true });
  // «Болезнь» no name of «ALS» finds: the fact alone brings it back.
  const [resource, value] = mockCreate.mock.calls[0];
  mockWordDocuments = [{ resource, value }];
  const reopened = renderHook(() => useOccasionSearch('ALS'));
  expect(reopened.result.current.hits.find((hit) => hit.id === 'sick')).toEqual(expect.objectContaining({ via: 'meaning' }));
});

it('keeps apart lines that differ by «е» and «ё» — for the model they are different words', () => {
  expect(lineIdentity('они все простили')).not.toBe(lineIdentity('они всё простили'));
});

it('keeps a topic on the screen when its "not this one" could not be kept — and a newer answer is never overwritten', async () => {
  mockAsk.mockResolvedValue({ words: ['palliative'], topics: ['bereaved'] });
  const { result } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  mockCreate.mockRejectedValue(new Error('Local storage refused'));
  const hit = result.current.hits.find((one) => one.id === 'bereaved')!;
  await act(async () => { await result.current.remove(hit).catch(() => undefined); });
  expect(result.current.asked).toMatchObject({ topics: ['bereaved'] });
});

it('shows no count for a topic of his own while its places are still arriving — unknown is not zero', () => {
  mockComplete = false;
  render(<AddToOccasionDialog place={probePlace} locale="en" onClose={jest.fn()} />);
  const own = screen.getByRole('button', { name: /Bereavement visit/ });
  expect(own.textContent).not.toMatch(/\d/);
});

it('judges "remembered" by the line as finished — and then keeps the line\'s own word, so it holds after reopening', async () => {
  mockAsk.mockResolvedValue({ words: ['palliative'], topics: ['sick'] });
  const { result } = renderHook(() => useOccasionSearch('pal'));
  await act(() => result.current.ask());
  // Kept by the line's identity — «pal » finished is the same line — so it finds the answer again.
  const [resource, value] = mockCreate.mock.calls[0];
  expect(value).toEqual(expect.objectContaining({ words: [], asked: lineIdentity('pal') }));
  expect(result.current.asked).toMatchObject({ status: 'answered', kept: true });
  mockWordDocuments = [{ resource, value }];
  const reopened = renderHook(() => useOccasionSearch('pal '));
  expect(reopened.result.current.hits.map((hit) => hit.id)).toContain('sick');
});

it('closes only the rename it was saved from — a save finishing late leaves a newer rename open', async () => {
  let finish!: () => void;
  mockRenameTopic.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  render(<TopicPage />);
  fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.rename' }));
  fireEvent.change(screen.getByLabelText('careWord.ownTopic.nameLabel'), { target: { value: 'First title' } });
  fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.save' }));
  fireEvent.keyDown(screen.getByLabelText('careWord.ownTopic.nameLabel'), { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.rename' }));
  fireEvent.change(screen.getByLabelText('careWord.ownTopic.nameLabel'), { target: { value: 'Second title' } });
  await act(async () => { finish(); });
  expect(screen.getByLabelText('careWord.ownTopic.nameLabel')).toHaveValue('Second title');
});

it('lets no word of the line become a key to its answer elsewhere — «faith» alone does not bring «sick»', async () => {
  mockAsk.mockResolvedValue({ words: ['palliative', 'hospice'], topics: ['sick'] });
  const { result } = renderHook(() => useOccasionSearch('Faith is in pal'));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls[0];
  mockWordDocuments = [{ resource, value }];
  expect(renderHook(() => useOccasionSearch('faith ')).result.current.hits.map((hit) => hit.id)).not.toContain('sick');
  expect(renderHook(() => useOccasionSearch('Faith is in pal')).result.current.hits.map((hit) => hit.id)).toContain('sick');
});

// ── Codex acceptance (2026-11-28, the own-line rule) ──────────────────────────────────────────────────────────────

it('lets «ask again» replace the answer he saw, though another device stamped that answer later', async () => {
  const asked = lineIdentity('palliative');
  // An answer from a device whose clock ran ahead: its press looks later than any press here.
  mockWordDocuments = [reference('ahead', [], ['death'], { asked, askedAt: '2999-01-01T00:00:00.000Z' })];
  mockAsk.mockResolvedValue({ words: [], topics: ['sick'] });
  const { result } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls.at(-1)!;
  expect(value).toEqual(expect.objectContaining({ source: 'meaning', asked, topics: ['sick'], replaces: ['ahead'] }));
  // Reopened with both facts: the answer he asked for holds, the one he replaced gives way.
  mockWordDocuments = [...mockWordDocuments, { resource, value }];
  const reopened = renderHook(() => useOccasionSearch('palliative'));
  const ids = reopened.result.current.hits.map((hit) => hit.id);
  expect(ids).toContain('sick');
  expect(ids).not.toContain('death');
  expect(referencesOf([
    fact('ahead', { source: 'meaning', asked, askedAt: '2999-01-01T00:00:00.000Z', topics: ['death'] }),
    fact('asked-again', { source: 'meaning', asked, askedAt: '2026-11-28T10:00:00.000Z', topics: ['sick'], replaces: ['ahead'] }),
  ]).map((one) => one.id)).toEqual(['asked-again']);
});

it('says a line was answered before though its answer named no topic, or he took each out — «ask again», not a first question', () => {
  const asked = lineIdentity('palliative');
  mockWordDocuments = [reference('empty', [], [], { asked, askedAt: '2026-11-28T10:00:00.000Z' })];
  expect(renderHook(() => useOccasionSearch('palliative')).result.current.remembered).toBe('none');
  mockWordDocuments = [
    reference('answer', [], ['sick'], { asked, askedAt: '2026-11-28T10:00:00.000Z' }),
    reference('not-sick', [], ['sick'], { source: 'not', asked, askedAt: '2026-11-28T10:05:00.000Z' }),
  ];
  expect(renderHook(() => useOccasionSearch('palliative')).result.current.remembered).toBe('none');
  mockWordDocuments = [reference('answer', [], ['sick'], { asked, askedAt: '2026-11-28T10:00:00.000Z' })];
  expect(renderHook(() => useOccasionSearch('palliative')).result.current.remembered).toBe('topics');
  expect(renderHook(() => useOccasionSearch('palliative care')).result.current.remembered).toBeNull();
});

// ── Codex acceptance, round 2 (2026-11-28) ────────────────────────────────────────────────────────────────────────


it('holds a «not this one» for the line whatever the clocks say, until a question asked having seen it brings the topic back', () => {
  const asked = lineIdentity('palliative');
  const ahead = fact('ahead', { source: 'meaning', asked, askedAt: '2999-01-01T00:00:00.000Z', topics: ['sick', 'death'], clears: [] });
  const not = fact('not', { source: 'not', asked, askedAt: '2026-11-28T10:00:00.000Z', topics: ['sick'] });
  expect(referencesOf([ahead, not])[0].topics).toEqual(['death']);
  const again = fact('again', { source: 'meaning', asked, askedAt: '2026-11-28T09:00:00.000Z', topics: ['sick', 'death'], replaces: ['ahead'], clears: ['not'] });
  expect(referencesOf([ahead, not, again])[0].topics).toEqual(['sick', 'death']);
  // An answer an older app kept (no `clears`) clears nothing, whatever its clock — even one far ahead.
  const older = fact('older', { source: 'meaning', asked, askedAt: '2999-01-01T00:00:00.000Z', topics: ['sick'] });
  expect(referencesOf([not, older])).toEqual([]);
});

it('lets an answer asked again on another device replace this visit\'s answer here too, once that answer is in the list', async () => {
  const asked = lineIdentity('palliative');
  mockAsk.mockResolvedValue({ words: [], topics: ['sick'] });
  const { result, rerender } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls.at(-1)!;
  mockWordDocuments = [{ resource, value }];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).toContain('sick');
  // Another device asked again, replacing the answer it saw — this one.
  mockWordDocuments = [...mockWordDocuments, reference('elsewhere', [], ['death'], { asked, askedAt: '2026-11-28T09:00:00.000Z', replaces: [resource.id] })];
  rerender();
  const ids = result.current.hits.map((hit) => hit.id);
  expect(ids).toContain('death');
  expect(ids).not.toContain('sick');
});

// ── Codex acceptance, round 3 (2026-11-28) ────────────────────────────────────────────────────────────────────────

it('lets a new question keep a topic he took out of the earlier answer — that «not this one» was said of the answer he saw', async () => {
  const asked = lineIdentity('palliative');
  mockWordDocuments = [
    reference('earlier', [], ['sick'], { asked, askedAt: '2026-11-28T10:00:00.000Z' }),
    // Said of the earlier answer on a device whose clock ran ahead.
    reference('not-earlier', [], ['sick'], { source: 'not', asked, target: 'earlier', askedAt: '2999-01-01T00:00:00.000Z' }),
  ];
  mockAsk.mockResolvedValue({ words: [], topics: ['sick'] });
  const { result } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls.at(-1)!;
  expect(value).toEqual(expect.objectContaining({ topics: ['sick'], replaces: ['earlier'] }));
  mockWordDocuments = [...mockWordDocuments, { resource, value }];
  expect(renderHook(() => useOccasionSearch('palliative')).result.current.hits.map((hit) => hit.id)).toContain('sick');
});

it('drops from an open search a topic taken out of this very answer on another device, once the answer is in the list', async () => {
  mockAsk.mockResolvedValue({ words: [], topics: ['sick', 'death'] });
  const { result, rerender } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls.at(-1)!;
  mockWordDocuments = [{ resource, value }];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).toContain('sick');
  // Synced from another device, stamped by a clock behind: it names this answer.
  mockWordDocuments = [...mockWordDocuments, reference('not-there', [], ['sick'], { source: 'not', asked: lineIdentity('palliative'), target: resource.id, askedAt: '2000-01-01T00:00:00.000Z' })];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).not.toContain('sick');
  expect(result.current.asked).toMatchObject({ status: 'answered', topics: ['death'] });
});

it('offers a topic of his own for a line whose answer is kept from before, though it named no topic', () => {
  mockWordDocuments = [reference('empty', [], [], { asked: lineIdentity('palliative'), askedAt: '2026-11-28T10:00:00.000Z' })];
  expect(renderHook(() => useOccasionSearch('palliative')).result.current.offerOwn).toBe(true);
});

it('drops from an open search a topic taken out of the line on another device, delivered late — as the list does', async () => {
  mockAsk.mockResolvedValue({ words: [], topics: ['sick', 'death'] });
  const { result, rerender } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls.at(-1)!;
  mockWordDocuments = [{ resource, value }];
  rerender();
  mockWordDocuments = [...mockWordDocuments, reference('not-late', [], ['sick'], { source: 'not', asked: lineIdentity('palliative'), askedAt: '2026-11-28T09:00:00.000Z' })];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).not.toContain('sick');
  expect(result.current.asked).toMatchObject({ status: 'answered', topics: ['death'] });
  expect(renderHook(() => useOccasionSearch('palliative')).result.current.hits.map((hit) => hit.id)).not.toContain('sick');
});

// ── Codex acceptance, round 4 (2026-11-28) ────────────────────────────────────────────────────────────────────────

it('keeps a topic out that he took out while the new answer was being kept — it does not come back with that answer', async () => {
  const asked = lineIdentity('palliative');
  mockWordDocuments = [reference('old', [], ['sick', 'death'], { asked, askedAt: '2026-11-28T10:00:00.000Z' })];
  mockAsk.mockResolvedValue({ words: [], topics: ['sick', 'death'] });
  let kept!: () => void;
  mockCreate.mockImplementationOnce(() => new Promise<void>((resolve) => { kept = resolve; }));
  const { result } = renderHook(() => useOccasionSearch('palliative'));
  let pending!: Promise<void>;
  act(() => { pending = result.current.ask(); });
  await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
  // The new answer is being kept; he takes «sick» out of the old one still on the screen.
  const sick = result.current.hits.find((hit) => hit.id === 'sick')!;
  await act(() => result.current.remove(sick));
  await act(async () => { kept(); await pending; });
  mockWordDocuments = [...mockWordDocuments, ...mockCreate.mock.calls.map(([resource, value]) => ({ resource, value }))];
  expect(renderHook(() => useOccasionSearch('palliative')).result.current.hits.map((hit) => hit.id)).not.toContain('sick');
});

it('keeps the answer whole as the model gave it and leaves out what the line took out meanwhile — the same before and after it is kept', async () => {
  const asked = lineIdentity('palliative');
  let arrive!: (value: { words: string[]; topics: string[] }) => void;
  mockAsk.mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
  const { result, rerender } = renderHook(() => useOccasionSearch('palliative'));
  let pending!: Promise<void>;
  act(() => { pending = result.current.ask(); });
  mockWordDocuments = [reference('not-meanwhile', [], ['sick'], { source: 'not', asked, askedAt: '2000-01-01T00:00:00.000Z' })];
  rerender();
  await act(async () => { arrive({ words: [], topics: ['sick', 'death'] }); await pending; });
  const [resource, value] = mockCreate.mock.calls.at(-1)!;
  expect(value).toEqual(expect.objectContaining({ source: 'meaning', topics: ['sick', 'death'], clears: [] }));
  expect(result.current.asked).toMatchObject({ topics: ['death'] });
  mockWordDocuments = [...mockWordDocuments, { resource, value }];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).not.toContain('sick');
  expect(renderHook(() => useOccasionSearch('palliative')).result.current.hits.map((hit) => hit.id)).not.toContain('sick');
});

// ── Codex acceptance, round 6 (2026-11-28) ────────────────────────────────────────────────────────────────────────

it('replaces every answer of the line he could see when he asks again — a runner-up with a clock ahead does not come back', async () => {
  const asked = lineIdentity('palliative');
  mockWordDocuments = [
    reference('ahead', [], ['pain'], { asked, askedAt: '2999-01-01T00:00:00.000Z' }),
    reference('other', [], ['sick'], { asked, askedAt: '2026-11-28T10:00:00.000Z' }),
  ];
  mockAsk.mockResolvedValue({ words: [], topics: ['afraid'] });
  const { result } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls.at(-1)!;
  expect(new Set(value.replaces)).toEqual(new Set(['ahead', 'other']));
  mockWordDocuments = [...mockWordDocuments, { resource, value }];
  const ids = renderHook(() => useOccasionSearch('palliative')).result.current.hits.map((hit) => hit.id);
  expect(ids).toContain('afraid');
  expect(ids).not.toContain('pain');
});

it('replaces this visit\'s answer on a quick second press, before its fact reaches the list', async () => {
  mockAsk.mockResolvedValue({ words: [], topics: ['sick'] });
  const { result } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  const [first] = mockCreate.mock.calls.at(-1)!;
  await act(() => result.current.ask());
  expect(mockCreate.mock.calls.at(-1)![1].replaces).toContain(first.id);
});

it('lifts no «not this one» for an answer that was not kept, and goes by no refused write', async () => {
  const asked = lineIdentity('palliative');
  mockWordDocuments = [reference('not-sick', [], ['sick'], { source: 'not', asked, askedAt: '2026-11-28T10:00:00.000Z' })];
  mockAsk.mockResolvedValue({ words: [], topics: ['sick', 'death'] });
  mockCreate.mockRejectedValue(new Error('Local storage refused the answer'));
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    const { result } = renderHook(() => useOccasionSearch('palliative'));
    await act(() => result.current.ask());
    expect(result.current.asked).toMatchObject({ kept: false, topics: ['death'] });
    expect(result.current.hits.map((hit) => hit.id)).not.toContain('sick');
  } finally {
    warning.mockRestore();
  }
  // A refused write stays as a recovery record: no answer the search goes by.
  mockWordDocuments = [{ ...reference('refused', [], ['pain'], { asked, askedAt: '2026-11-28T10:00:00.000Z' }), needsAttention: true }];
  expect(renderHook(() => useOccasionSearch('palliative')).result.current.hits.map((hit) => hit.id)).not.toContain('pain');
});

it('clears only the «not this one» in force he could see — one cleared before is not carried again', async () => {
  const asked = lineIdentity('palliative');
  mockWordDocuments = [
    reference('not-old', [], ['pain'], { source: 'not', asked, askedAt: '2026-11-28T09:00:00.000Z' }),
    reference('cleared-by', [], ['pain'], { asked, askedAt: '2026-11-28T09:30:00.000Z', clears: ['not-old'] }),
    reference('not-new', [], ['sick'], { source: 'not', asked, askedAt: '2026-11-28T10:00:00.000Z' }),
  ];
  mockAsk.mockResolvedValue({ words: [], topics: ['sick'] });
  const { result } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  expect(mockCreate.mock.calls.at(-1)![1].clears).toEqual(['not-new']);
});

// ── Codex acceptance, round 7 (2026-11-28) ────────────────────────────────────────────────────────────────────────

it('says an answer the server turned down was not remembered, and lifts no «not this one» for it', async () => {
  const asked = lineIdentity('palliative');
  mockWordDocuments = [reference('not-sick', [], ['sick'], { source: 'not', asked, askedAt: '2026-11-28T10:00:00.000Z' })];
  mockAsk.mockResolvedValue({ words: [], topics: ['sick', 'death'] });
  const { result, rerender } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls.at(-1)!;
  // Kept on the device, then turned down by the server: a recovery record.
  mockWordDocuments = [...mockWordDocuments, { resource, value, needsAttention: true }];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).not.toContain('sick');
  expect(result.current.asked).toMatchObject({ status: 'answered', kept: false, topics: ['death'] });
});
