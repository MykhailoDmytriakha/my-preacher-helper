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
    complete: true, canCreate: true, create: mockCreateTopic, remove: mockRemoveTopic, rename: (...args: unknown[]) => mockRenameTopic(...args),
  }),
}));
jest.mock('@/hooks/useOccasionPlaces', () => ({
  ...jest.requireActual('@/hooks/useOccasionPlaces'),
  useOccasionPlaces: () => ({
    places: mockPlaces, byTopic: mockByTopic, complete: mockComplete, canAdd: true, addTo: mockAdd, remove: mockRemovePlace,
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

const fact = (id: string, value: Record<string, unknown>) => ({ id, words: [], topics: [], askedAt: '', ...value }) as unknown as Parameters<typeof referencesOf>[0][number];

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

it('reads "not this one" against the answers asked before it — and a later press may bring the topic back', () => {
  const asked = lineIdentity('palliative');
  const answer = fact('answer', { source: 'meaning', asked, askedAt: '2026-11-28T09:00:00.000Z', words: ['palliative'], topics: ['sick', 'death'] });
  const not = fact('not', { source: 'not', asked, askedAt: '2026-11-28T09:30:00.000Z', topics: ['sick'] });
  expect(referencesOf([answer, not])[0].topics).toEqual(['death']);
  const pressAgain = fact('again', { source: 'meaning', asked, askedAt: '2026-11-28T10:00:00.000Z', words: ['palliative'], topics: ['sick', 'pain'] });
  expect(referencesOf([answer, not, pressAgain])[0].topics).toEqual(['sick', 'pain']);
  // Two devices taking out the last two topics meet on nothing, not on a refused change.
  const both = [answer, not, fact('not-2', { source: 'not', asked, askedAt: '2026-11-28T09:40:00.000Z', topics: ['death'] })];
  expect(referencesOf(both)).toEqual([]);
  // A choice is taken out by its own id.
  const choice = fact('choice', { source: 'choice', askedAt: '2026-11-28T08:00:00.000Z', words: ['farewell'], topics: ['bereaved'] });
  expect(referencesOf([choice, fact('not-choice', { source: 'not', target: 'choice', askedAt: '2026-11-28T08:10:00.000Z', topics: ['bereaved'] })])).toEqual([]);
});

it('tells apart lines that differ in a sign the model reads — «HIV+» and «HIV-», «we\'ll» and «well»', () => {
  expect(lineIdentity('HIV+')).not.toBe(lineIdentity('HIV-'));
  expect(lineIdentity("we'll care")).not.toBe(lineIdentity('well care'));
  expect(lineIdentity('похороны  бабушки ')).toBe(lineIdentity('похороны бабушки'));
  // The case is the model's too: Job the book is not a job.
  expect(lineIdentity('Job')).not.toBe(lineIdentity('job'));
});

it('keeps out a topic taken out of the line while its answer was on its way — on any screen', async () => {
  mockWordDocuments = [reference('not-sick', [], ['sick'], { source: 'not', asked: lineIdentity('palliative'), askedAt: '2999-01-01T00:00:00.000Z' })];
  mockAsk.mockResolvedValue({ words: ['palliative'], topics: ['sick', 'death'] });
  const { result } = renderHook(() => useOccasionSearch('palliative'));
  await act(() => result.current.ask());
  expect(mockCreate.mock.calls.at(-1)![1]).toEqual(expect.objectContaining({ topics: ['death'] }));
  expect(result.current.asked).toMatchObject({ topics: ['death'] });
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

it('says "not remembered" when no word it may keep would find the line again', async () => {
  mockAsk.mockResolvedValue({ words: ['amyotrophic', 'neurological'], topics: ['sick'] });
  const { result } = renderHook(() => useOccasionSearch('ALS'));
  await act(() => result.current.ask());
  expect(result.current.asked).toMatchObject({ status: 'answered', topics: ['sick'], kept: false });
});

it('keeps no name of the line — repeated in lower case, inside a compound word, or written in quotes', async () => {
  mockAsk.mockResolvedValue({ words: ['avery', 'avery-example', 'blair', 'grief'], topics: ['bereaved'] });
  const { result } = renderHook(() => useOccasionSearch("grief for Avery and 'Blair'"));
  await act(() => result.current.ask());
  const words = mockCreate.mock.calls[0][1].words as string[];
  expect(words).toContain('grief');
  expect(words).not.toEqual(expect.arrayContaining(['avery']));
  expect(words.some((word) => word.includes('avery') || word.includes('blair'))).toBe(false);
});

it('lets no title of his own vouch for a name at the start of a line', async () => {
  mockMine = { id: 'probe-own', name: 'Visit Avery at home', createdAt: '' };
  render(<AddToOccasionDialog place={probePlace} locale="en" onClose={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('careWord.door.searchLabel'), { target: { value: 'Avery farewell' } });
  fireEvent.click(within(screen.getByRole('list', { name: 'careWord.door.allTopics' })).getByRole('button', { name: /careWord.topics.bereaved/ }));
  await waitFor(() => expect(mockCreate).toHaveBeenCalledWith(
    expect.objectContaining({ collection: 'occasionWords' }),
    expect.objectContaining({ words: ['farewell'], source: 'choice' }),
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
  const learned = [{ id: 'reference', words: ['transition'], topics: ['learned'], source: 'choice' as const }];
  const result = searchOccasions('transition planning', topics, learned);
  expect(result.hits.map(({ id, via }) => [id, via])).toEqual([['learned', 'choice'], ['name-only', 'name']]);
});

// ── Codex round 4 (2026-11-28) ─────────────────────────────────────────────────────────────────────────────────────

it('takes a topic his choice brought out of the line\'s answers too — an answer on its way must not bring it back', async () => {
  mockWordDocuments = [{ resource: { collection: 'occasionWords', id: 'choice-1' }, value: { words: ['palliative'], topics: ['sick'], source: 'choice' } }];
  const { result } = renderHook(() => useOccasionSearch('palliative'));
  const sick = result.current.hits.find((hit) => hit.id === 'sick')!;
  await act(() => result.current.remove(sick));
  const nots = mockCreate.mock.calls.map(([, value]) => value).filter((value) => value.source === 'not');
  expect(nots).toEqual(expect.arrayContaining([
    expect.objectContaining({ target: 'choice-1', topics: ['sick'] }),
    expect.objectContaining({ asked: lineIdentity('palliative'), topics: ['sick'] }),
  ]));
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

it('keeps showing an answer it could not keep as a reference, and says it was not remembered', async () => {
  mockAsk.mockResolvedValue({ words: [], topics: ['bereaved'] });
  const { result, rerender } = renderHook(() => useOccasionSearch("'Blair'"));
  await act(() => result.current.ask());
  const [resource, value] = mockCreate.mock.calls[0];
  mockWordDocuments = [{ resource, value }];
  rerender();
  expect(result.current.hits.map((hit) => hit.id)).toContain('bereaved');
  expect(result.current.asked).toMatchObject({ status: 'answered', topics: ['bereaved'], kept: false });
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

it('ties an answer to the exact line asked — «we\'ll care» answered is not «well care»', async () => {
  mockAsk.mockResolvedValue({ words: ['care'], topics: ['sick'] });
  const { result, rerender } = renderHook(({ typed }) => useOccasionSearch(typed), { initialProps: { typed: "we'll care" } });
  await act(() => result.current.ask());
  expect(result.current.asked).toMatchObject({ status: 'answered' });
  rerender({ typed: 'well care' });
  expect(result.current.asked).toBeNull();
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
  const words = mockCreate.mock.calls[0][1].words as string[];
  expect(words).toContain('горе');
  expect(words).not.toContain('иван');
  expect(words).not.toContain('averys');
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
  await waitFor(() => expect(mockRemoveTopic).toHaveBeenCalledWith('probe-own'));
  expect(mockRemovePlace).toHaveBeenCalledWith(mockKnownPlace);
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

it('says "remembered" only for what the kept fact itself brings back — a name finding the topic does not count', async () => {
  mockMine = { id: 'probe-own', name: 'ALS Support', createdAt: '' };
  mockAsk.mockResolvedValue({ words: ['neurological'], topics: ['probe-own'] });
  const { result } = renderHook(() => useOccasionSearch('ALS'));
  await act(() => result.current.ask());
  expect(result.current.asked).toMatchObject({ status: 'answered', kept: false });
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
  // «pal» being typed meets «palliative»; «pal » finished does not — so «pal» itself is kept beside the answer's word.
  const [resource, value] = mockCreate.mock.calls[0];
  expect(value.words).toEqual(['palliative', 'pal']);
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

it('adds no word of the line that finds its own topic by name — «faith» does not become a key to «sick»', async () => {
  mockAsk.mockResolvedValue({ words: ['palliative', 'hospice'], topics: ['sick'] });
  const { result } = renderHook(() => useOccasionSearch('Faith is in pal'));
  await act(() => result.current.ask());
  const words = mockCreate.mock.calls[0][1].words as string[];
  expect(words).toContain('pal');
  expect(words).not.toContain('faith');
});
