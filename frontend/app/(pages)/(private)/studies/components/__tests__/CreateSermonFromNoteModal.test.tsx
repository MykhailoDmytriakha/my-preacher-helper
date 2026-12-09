import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import { cutStudyNoteIntoScratch, CutStudyNoteError, fetchNoteCutOutline } from '@/services/studies.service';
import { fetchBookText } from '@/utils/bibleText';
import { __resetConnectivityForTests, getConnectivityStatus, reportServerReachable } from '@/utils/connectivity';

import CreateSermonFromNoteModal from '../CreateSermonFromNoteModal';

import type { ScratchNote, Sermon } from '@/models/models';

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  createPortal: (node: React.ReactNode) => node,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && typeof options === 'object' && Object.keys(options).length > 0
        ? `${key}:${JSON.stringify(options)}`
        : key,
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/hooks/useResolvedUid', () => ({
  useResolvedUid: () => ({ uid: 'u1', isAuthLoading: false }),
}));

/**
 * Sermons are engine-owned: the sermon is born through the engine's document action
 * `create(resource, value)` under the dialog's one client id. The stand-in records the exact
 * arguments; `mockCreate` receives the value with the resource id folded back in, so the
 * assertions below read as "what sermon was created".
 */
const mockCreate = jest.fn();
const mockCreateResources: unknown[] = [];
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDocumentActions: () => ({
    create: (resource: { collection: string; id: string }, value: Record<string, unknown>) => {
      mockCreateResources.push(resource);
      return mockCreate({ ...value, id: resource.id });
    },
  }),
}));

jest.mock('@/services/studies.service', () => ({
  cutStudyNoteIntoScratch: jest.fn(),
  fetchNoteCutOutline: jest.fn(),
  CutStudyNoteError: class CutStudyNoteError extends Error {
    status: number;
    usageCap: unknown;
    constructor(message: string, status: number, usageCap: unknown = null) {
      super(message);
      this.name = 'CutStudyNoteError';
      this.status = status;
      this.usageCap = usageCap;
    }
  },
}));

/**
 * The Bible's text, as the reader's Bible gives it (English here: King James). Only 1 Chronicles is
 * at hand — any other book is "not cached", which is how a place stays written as a reference.
 */
jest.mock('@/utils/bibleText', () => ({
  ...jest.requireActual('@/utils/bibleText'),
  fetchBookText: jest.fn(),
}));
const CHRONICLES_4 = Array.from({ length: 43 }, (_, index) => `verse ${index + 1}.`);
CHRONICLES_4[8] = 'And Jabez was more honourable than his brethren.';
CHRONICLES_4[9] = 'And Jabez called on the God of Israel, saying, Oh that thou wouldest bless me indeed.';
const mockFetchBookText = fetchBookText as jest.Mock;
const bookTexts = async (book: string) => {
  if (book !== '1 Chronicles') throw new Error('not cached');
  return { id: book, chapters: [['one.'], ['two.'], ['three.'], CHRONICLES_4] };
};
/** The key passage «1 Пар 4:9-10», as the sermon receives it: the place and all its words. */
const KEY_QUOTE = /^1 ?Chr\w* 4:9–10: "And Jabez was more honourable than his brethren\. And Jabez called on the God of Israel, saying, Oh that thou wouldest bless me indeed\."$/u;

const mockCut = cutStudyNoteIntoScratch as jest.Mock;
const mockOutline = fetchNoteCutOutline as jest.Mock;

/** What the outline route answers for a note that fits in one request. */
const oneSliceOutline = {
  noteId: 'n1',
  sourceVersion: 'test-source',
  words: 6300,
  totalSections: 13,
  sections: [],
  slices: [{ offset: 0, limit: 13, words: 6300 }],
  corridor: { min: 16, max: 26 },
};

/** As the page hands them over: every place with its Bible (`useStudyNotesEngine` → `withNoteReferenceBibles`). */
const refs = [
  { book: '1 Chronicles', chapter: 1, toChapter: 9, fromVerse: 1, id: 'range', bible: 'rst' as const },
  { book: '1 Chronicles', chapter: 4, fromVerse: 9, toVerse: 10, id: 'key', bible: 'rst' as const },
];

const atoms: ScratchNote[] = [
  { id: 'a1', text: 'Мысль первая. (1 Пар 4:9)', createdAt: '2026-09-05T00:00:00.000Z', source: { noteId: 'n1', heading: 'Раздел' } },
  { id: 'a2', text: 'Мысль вторая. (1 Пар 4:10)', createdAt: '2026-09-05T00:00:00.001Z', source: { noteId: 'n1', heading: 'Раздел' } },
];

/** The manuscript the corridor was checked against live: 113 paragraphs, ~6,300 words. */
const LONG_NOTE = Array.from({ length: 113 }, () =>
  Array.from({ length: 56 }, () => 'слово').join(' ')
).join('\n\n');

/** A note whose sections name its places: the field lists them under these headings. */
const SECTIONED_NOTE = `## Jabez\n\nHe prayed (1 Chr 4:9-10).\n\n${LONG_NOTE}`;

const cutAnswer = { noteId: 'n1', keyPassage: '1 Пар 4:9-10', sections: [{ heading: 'Раздел', count: 2 }], notes: atoms };

const bornSermon = {
  id: 's-new',
  title: 'Молитва Иависа',
  verse: '1 Пар 4:9-10',
  date: '2026-09-05T00:00:00.000Z',
  thoughts: [],
  userId: 'u1',
  sourceNoteIds: ['n1'],
  scratch: atoms,
} as Sermon;

function renderModal(overrides: Partial<React.ComponentProps<typeof CreateSermonFromNoteModal>> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = jest.fn();
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <CreateSermonFromNoteModal
        noteId="n1"
        noteTitle="Молитва Иависа"
        scriptureRefs={refs}
        noteContent={LONG_NOTE}
        onClose={onClose}
        {...overrides}
      />
    </QueryClientProvider>
  );
  return { ...utils, queryClient, onClose };
}

const createButton = () => screen.getByRole('button', { name: 'studiesWorkspace.createSermon.create' });
const retryButton = () => screen.getByRole('button', { name: 'studiesWorkspace.createSermon.retry' });
const openButton = () => screen.getByTestId('create-sermon-open');
const titleInput = () => screen.getByLabelText('studiesWorkspace.createSermon.titleLabel');
const verseInput = () => screen.getByLabelText('studiesWorkspace.createSermon.verseLabel') as HTMLTextAreaElement;

describe('CreateSermonFromNoteModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateResources.length = 0;
    mockOutline.mockResolvedValue(oneSliceOutline);
    mockCut.mockResolvedValue(cutAnswer);
    mockCreate.mockResolvedValue(bornSermon);
    mockFetchBookText.mockImplementation(bookTexts);
  });

  it('shows what will be created before anything is: title, an empty verse that the cut will fill, and the expected count', () => {
    renderModal();
    expect(titleInput()).toHaveValue('Молитва Иависа');
    // Empty, not a guess (the owner, 2026-12-05): the first attached place put Jonah on a note about Paul.
    expect(verseInput()).toHaveValue('');
    expect(screen.getByTestId('note-verse-hint')).toHaveTextContent('studiesWorkspace.createSermon.verseField.hintEmpty');
    expect(screen.getByRole('button', { name: 'studiesWorkspace.createSermon.verseField.placesButton:{"count":2}' })).toBeInTheDocument();
    expect(screen.getByTestId('create-sermon-expectation')).toHaveTextContent(
      'studiesWorkspace.createSermon.expected:{"count":26,"min":16,"max":26}'
    );
    expect(mockCut).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('measures the note in words and paragraphs, and explains the number only when asked', async () => {
    const user = userEvent.setup();
    renderModal();

    const block = screen.getByTestId('create-sermon-expectation');
    // Units a person can picture — 42 paragraphs and ~5,800 words, never a character count.
    // The counted labels sit INSIDE the line's own interpolation, so the mocked t()
    // serialises them twice and the inner quotes arrive escaped.
    const measured = block.textContent ?? '';
    expect(measured).toContain('measureParagraphs:{\\"count\\":113,\\"formatted\\":\\"113\\"}');
    expect(measured).toContain('measureWords:{\\"count\\":6300,\\"formatted\\":\\"6,300\\"}');
    expect(measured).not.toContain('chars');

    // The reasoning is folded away until the person asks for it.
    expect(screen.queryByTestId('create-sermon-expectation-explainer')).toBeNull();
    const info = screen.getByTestId('create-sermon-expectation-info');
    expect(info).toHaveAttribute('aria-expanded', 'false');

    await user.click(info);
    const explainer = screen.getByTestId('create-sermon-expectation-explainer');
    expect(info).toHaveAttribute('aria-expanded', 'true');
    expect(explainer).toHaveTextContent('studiesWorkspace.createSermon.explainWhat');
    // The rate quoted to the reader comes from the corridor's own constants, not a literal.
    expect(explainer).toHaveTextContent('studiesWorkspace.createSermon.explainHow:{"from":250,"to":400}');
    // The rate in paragraphs is DERIVED from this note (113 paragraphs over 16–26 notes),
    // never a fixed phrase: 56-word paragraphs make it 4–7, not the "one or two" a guess
    // would have promised.
    expect(explainer.textContent).toContain('explainRateParagraphs:{\\"count\\":7,\\"from\\":4,\\"to\\":7}');
    expect(explainer).toHaveTextContent('studiesWorkspace.createSermon.explainHereWithRate');

    await user.click(info);
    expect(screen.queryByTestId('create-sermon-expectation-explainer')).toBeNull();
  });

  it('cuts first, then creates the sermon under one client id with the link and the atoms, then opens the scratch mode', async () => {
    const user = userEvent.setup();
    renderModal();

    await user.clear(titleInput());
    await user.type(titleInput(), 'Рука Господня');
    await user.click(createButton());

    // The dialog STAYS when it is done: what was made is shown, and one button opens it.
    await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByTestId('create-sermon-done')).toHaveTextContent('studiesWorkspace.createSermon.success:{"count":2}');
    expect(openButton()).toHaveFocus();
    await user.click(openButton());
    // The engine returns nothing to navigate by: the page opens the id the dialog minted.
    const mintedId = mockCreate.mock.calls[0][0].id as string;
    expect(mockPush).toHaveBeenCalledWith(`/sermons/${mintedId}?mode=raw`);
    expect(mockCreateResources).toEqual([{ collection: 'sermons', id: mintedId }]);

    expect(mockCut).toHaveBeenCalledWith('n1', { offset: 0, limit: 13, words: 6300, sourceVersion: 'test-source' });
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        title: 'Рука Господня',
        // The field was left empty, so the cutter's key passage is the verse — in full, not a bare reference.
        verse: expect.stringMatching(KEY_QUOTE),
        userId: 'u1',
        thoughts: [],
        sourceNoteIds: ['n1'],
        scratch: atoms,
      })
    );
    expect(mockCreate.mock.calls[0][0].id.length).toBeGreaterThan(0);
    expect(mockCut.mock.invocationCallOrder[0]).toBeLessThan(mockCreate.mock.invocationCallOrder[0]);
    expect(screen.getByTestId('create-sermon-key-passage')).toHaveTextContent(
      'studiesWorkspace.createSermon.keyPassageApplied:{"passage":"1 Пар 4:9-10"}'
    );
    expect(verseInput().value).toMatch(KEY_QUOTE);

    for (const key of ['plan', 'cut:0', 'create']) {
      expect(screen.getByTestId(`create-sermon-step-${key}`)).toHaveAttribute('data-status', 'done');
    }
    expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveTextContent('studiesWorkspace.createSermon.cutDone:{"count":2}');
  });

  it('a verse the person typed and did not pick is never replaced by the key passage, and stays as typed when its words are not at hand', async () => {
    const user = userEvent.setup();
    renderModal();

    await user.clear(verseInput());
    await user.type(verseInput(), 'Ин 15:5');
    await user.click(createButton());

    await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ verse: 'Ин 15:5' }));
    expect(screen.queryByTestId('create-sermon-key-passage')).toBeNull();
  });

  it('a note without attached references can still be cut: the key passage becomes the verse', async () => {
    const user = userEvent.setup();
    renderModal({ scriptureRefs: [] });
    expect(verseInput()).toHaveValue('');
    expect(createButton()).toBeEnabled();

    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ verse: expect.stringMatching(KEY_QUOTE) }));
  });

  it('lists the note\'s places by its sections, lands a picked one in full, and the key passage leaves it alone', async () => {
    const user = userEvent.setup();
    mockCut.mockResolvedValue({ ...cutAnswer, keyPassage: '1 Пар 1:1' });
    renderModal({ noteContent: SECTIONED_NOTE });

    await user.click(verseInput());
    const list = screen.getByRole('listbox', { name: 'studiesWorkspace.createSermon.verseField.listLabel' });
    expect(within(list).getByRole('group', { name: 'Jabez' })).toBeInTheDocument();
    // The stored chapter range is not written in the text: it waits last, as a chapter, never as verse 1:1.
    const others = within(list).getByRole('group', { name: 'studiesWorkspace.createSermon.verseField.unwritten' });
    expect(within(others).getByRole('option')).toHaveTextContent(/1 ?Chr\.? ?1[-–]9/u);
    // The start of each verse, once its book has come.
    await waitFor(() => expect(within(list).getByRole('option', { name: /4:9/ })).toHaveTextContent('And Jabez was more honourable'));

    await user.click(within(list).getByRole('option', { name: /4:9/ }));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(verseInput().tagName).toBe('TEXTAREA');
    expect(verseInput().value).toMatch(KEY_QUOTE);
    expect(screen.getByTestId('note-verse-hint')).toHaveTextContent('studiesWorkspace.createSermon.verseField.hintFromNote:{"section":"Jabez"}');

    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ verse: expect.stringMatching(KEY_QUOTE) }));
    expect(screen.queryByTestId('create-sermon-key-passage')).toBeNull();
  });

  it('narrows the places from the start of a word, and offers a typed place the note lacks from the Bible', async () => {
    const user = userEvent.setup();
    renderModal({ noteContent: SECTIONED_NOTE });

    await user.type(verseInput(), 'jab');
    const list = screen.getByRole('listbox');
    // Both hold Jabez: 4:9-10, and the chapters 1-9 around it.
    await waitFor(() => expect(within(list).getAllByRole('option').map((option) => option.textContent)).toEqual([
      expect.stringMatching(/4:9.*And Jabez was more honourable/u), expect.stringMatching(/1[-–]9/u),
    ]));
    await user.clear(verseInput());
    await user.type(verseInput(), 'abez');
    expect(within(screen.getByRole('listbox')).queryAllByRole('option')).toHaveLength(0);

    await user.clear(verseInput());
    await user.type(verseInput(), '1 Chr 4:12');
    const offered = within(screen.getByRole('listbox')).getByRole('option', { name: /verseField\.takeFromBible/ });
    await user.click(offered);
    expect(verseInput().value).toMatch(/^1 ?Chr\w* 4:12: "…?verse 12\."$/u);
  });

  it.each([
    [{ chapter: 4 }, /^1 ?Chr\w* 4$/u, 'hintChapterReference'],
    [{ chapter: 4, fromVerse: 9, toVerse: 16 }, /^1 ?Chr\w* 4:9–16: "And Jabez/u, 'hintLong'],
  ] as const)('describes what the sermon receives from the selected note reference %j', async (place, verse, hint) => {
    const user = userEvent.setup();
    renderModal({ scriptureRefs: [{ id: 'chosen', book: '1 Chronicles', bible: 'kjv', ...place }] });

    await user.click(verseInput());
    await user.click(within(screen.getByRole('listbox')).getByRole('option'));

    expect(verseInput().value).toMatch(verse);
    expect(screen.getByTestId('note-verse-hint')).toHaveTextContent(`studiesWorkspace.createSermon.verseField.${hint}`);
    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ verse: expect.stringMatching(verse) }));
  });

  it('walks the places with the arrows, takes one with Enter, and Escape closes the list but not the dialog', async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal({ noteContent: SECTIONED_NOTE });

    await user.click(verseInput());
    expect(verseInput()).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard('{ArrowDown}');
    const first = within(screen.getByRole('listbox')).getAllByRole('option')[0];
    expect(verseInput()).toHaveAttribute('aria-activedescendant', first.id);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(verseInput().value).toMatch(KEY_QUOTE));
    expect(mockCut).not.toHaveBeenCalled();
  });

  it('changing a chosen verse keeps it in sight: the places open under it with their own search', async () => {
    const user = userEvent.setup();
    renderModal({ noteContent: SECTIONED_NOTE });
    await user.click(verseInput());
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /4:9/ }));

    await user.click(screen.getByRole('button', { name: 'studiesWorkspace.createSermon.verseField.placesButton:{"count":2}' }));
    expect(verseInput().value).toMatch(KEY_QUOTE);
    const search = screen.getByRole('combobox', { name: 'studiesWorkspace.createSermon.verseField.panelLabel' });
    await user.type(search, 'zzz');
    expect(screen.getByRole('listbox')).toHaveTextContent('studiesWorkspace.createSermon.verseField.noneFound');
    expect(verseInput().value).toMatch(KEY_QUOTE);
  });

  it('with no verse from anywhere, stops before creating and lets the person type one', async () => {
    const user = userEvent.setup();
    mockCut.mockResolvedValue({ ...cutAnswer, keyPassage: '' });
    renderModal({ scriptureRefs: [] });

    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-step-create')).toHaveAttribute('data-status', 'error'));
    expect(mockCreate).not.toHaveBeenCalled();
    expect(screen.getByTestId('create-sermon-step-create')).toHaveTextContent('studiesWorkspace.createSermon.errors.verseRequired');

    await user.type(verseInput(), 'Ин 15:5');
    await user.click(retryButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());
    expect(mockCut).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ verse: 'Ин 15:5' }));
  });

  it('a failed cut writes nothing and offers to try the cut again', async () => {
    const user = userEvent.setup();
    mockCut.mockRejectedValueOnce(new CutStudyNoteError('boom', 500));
    renderModal();

    await user.click(createButton());

    await waitFor(() => expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveAttribute('data-status', 'error'));
    expect(mockCreate).not.toHaveBeenCalled();
    expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveTextContent('studiesWorkspace.createSermon.errors.cutFailed');

    await user.click(retryButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());
    expect(mockCut).toHaveBeenCalledTimes(2);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('a cut that got no answer in the time allowed says so, not a generic failure', async () => {
    const user = userEvent.setup();
    mockCut.mockRejectedValueOnce(new CutStudyNoteError('Cut timed out', 504));
    renderModal();

    await user.click(createButton());

    await waitFor(() => expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveAttribute('data-status', 'error'));
    expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveTextContent('errors.aiOutOfTime');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('a failed create keeps the atoms, does not pay for a second cut, and retries under the SAME id', async () => {
    const user = userEvent.setup();
    const acknowledge = jest.fn();
    mockCut.mockResolvedValueOnce({ ...cutAnswer, acknowledge });
    mockCreate.mockRejectedValueOnce(new Error('network'));
    renderModal();

    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-step-create')).toHaveAttribute('data-status', 'error'));
    expect(screen.getByTestId('create-sermon-step-create')).toHaveTextContent('studiesWorkspace.createSermon.errors.createFailed');
    expect(acknowledge).not.toHaveBeenCalled();

    await user.click(retryButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());
    expect(mockCut).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate.mock.calls[1][0].id).toBe(mockCreate.mock.calls[0][0].id);
    expect(mockCreateResources[1]).toEqual(mockCreateResources[0]);
    expect(acknowledge).toHaveBeenCalledTimes(1);
  });

  it('names a usage cap, an empty cut and an over-long note for what they are', async () => {
    const user = userEvent.setup();
    mockCut.mockRejectedValueOnce(new CutStudyNoteError('cap', 429, { code: 'USAGE_CAP_REACHED' } as never));
    renderModal();
    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveAttribute('data-status', 'error'));
    expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveTextContent('studiesWorkspace.createSermon.errors.usageCap');

    mockCut.mockRejectedValueOnce(new CutStudyNoteError('nothing', 422));
    await user.click(retryButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveTextContent('studiesWorkspace.createSermon.errors.nothingCut'));

    mockCut.mockRejectedValueOnce(new CutStudyNoteError('long', 413));
    await user.click(retryButton());
    await waitFor(() =>
      expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveTextContent('studiesWorkspace.createSermon.errors.noteTooLong:{"limit":"9"}')
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('cuts a long note in slices: a step per slice, in the sections the author wrote', async () => {
    const user = userEvent.setup();
    mockOutline.mockResolvedValue({
      ...oneSliceOutline,
      slices: [
        { offset: 0, limit: 5, words: 2400 },
        { offset: 5, limit: 4, words: 1900 },
        { offset: 9, limit: 4, words: 2000 },
      ],
    });
    mockCut
      .mockResolvedValueOnce({ ...cutAnswer, notes: [atoms[0]] })
      .mockResolvedValueOnce({ ...cutAnswer, keyPassage: '', notes: [atoms[1]] })
      .mockResolvedValueOnce({ ...cutAnswer, keyPassage: '', notes: [atoms[0]] });

    renderModal();
    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-step-create')).toHaveAttribute('data-status', 'done'));

    // Each slice is one request, asked for by section window, in reading order.
    expect(mockCut.mock.calls.map((call) => call[1])).toEqual([
      { offset: 0, limit: 5, words: 2400, sourceVersion: 'test-source' },
      { offset: 5, limit: 4, words: 1900, sourceVersion: 'test-source' },
      { offset: 9, limit: 4, words: 2000, sourceVersion: 'test-source' },
    ]);
    expect(screen.getByTestId('create-sermon-step-cut:1')).toHaveTextContent(
      'studiesWorkspace.createSermon.steps.cutSlice:{"from":6,"to":9,"total":13}'
    );
    // Every slice's atoms reach the sermon, in the order the note is read.
    expect(mockCreate.mock.calls[0][0].scratch).toEqual([atoms[0], atoms[1], atoms[0]]);
  });

  it('a slice that fails is retried alone: what is already cut is not paid for twice', async () => {
    const user = userEvent.setup();
    mockOutline.mockResolvedValue({
      ...oneSliceOutline,
      slices: [
        { offset: 0, limit: 7, words: 3000 },
        { offset: 7, limit: 6, words: 3000 },
      ],
    });
    mockCut
      .mockResolvedValueOnce({ ...cutAnswer, notes: [atoms[0]] })
      .mockRejectedValueOnce(new CutStudyNoteError('503 status code (no body)', 500))
      .mockResolvedValueOnce({ ...cutAnswer, keyPassage: '', notes: [atoms[1]] });

    renderModal();
    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-step-cut:1')).toHaveAttribute('data-status', 'error'));
    expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveAttribute('data-status', 'done');
    expect(mockCreate).not.toHaveBeenCalled();

    await user.click(retryButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-step-create')).toHaveAttribute('data-status', 'done'));

    // Three calls in all: the first slice was cut once, the second twice.
    expect(mockCut).toHaveBeenCalledTimes(3);
    expect(mockCut.mock.calls.map((call) => call[1].offset)).toEqual([0, 7, 7]);
    // The outline is read once — the plan does not change because a slice failed.
    expect(mockOutline).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0].scratch).toEqual([atoms[0], atoms[1]]);
  });

  it('restarts an edited note from its new outline without carrying over old cards or losing typed fields', async () => {
    const user = userEvent.setup();
    const revised = { ...atoms[1], text: 'Карточка из обновлённой заметки' };
    mockOutline.mockResolvedValueOnce({
      ...oneSliceOutline,
      sourceVersion: 'old-source',
      slices: [{ offset: 0, limit: 7, words: 3000 }, { offset: 7, limit: 6, words: 3000 }],
    }).mockResolvedValueOnce({ ...oneSliceOutline, sourceVersion: 'new-source' });
    mockCut
      .mockResolvedValueOnce({ ...cutAnswer, notes: [atoms[0]] })
      .mockRejectedValueOnce(Object.assign(new CutStudyNoteError('The study note changed', 409), { code: 'cut-source-changed' }))
      .mockResolvedValueOnce({ ...cutAnswer, notes: [revised] });

    renderModal();
    await user.clear(titleInput());
    await user.type(titleInput(), 'Моя тема');
    await user.clear(verseInput());
    await user.type(verseInput(), 'Ин 15:5');
    await user.click(createButton());

    const restart = await screen.findByRole('button', { name: 'studiesWorkspace.createSermon.restartCut' });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(screen.getByTestId('create-sermon-step-plan')).toHaveTextContent('studiesWorkspace.createSermon.errors.sourceChanged');
    expect(titleInput()).toHaveValue('Моя тема');
    expect(verseInput()).toHaveValue('Ин 15:5');
    await user.click(restart);

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockOutline).toHaveBeenCalledTimes(2);
    expect(mockCut.mock.calls.map((call) => [call[1].offset, call[1].sourceVersion])).toEqual([
      [0, 'old-source'], [7, 'old-source'], [0, 'new-source'],
    ]);
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({
      title: 'Моя тема', verse: 'Ин 15:5', scratch: [revised],
    }));
  });

  it('a note that cannot even be read says so, and costs no AI call', async () => {
    const user = userEvent.setup();
    mockOutline.mockRejectedValueOnce(new CutStudyNoteError('nope', 500));

    renderModal();
    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-step-plan')).toHaveAttribute('data-status', 'error'));
    expect(screen.getByTestId('create-sermon-step-plan')).toHaveTextContent('studiesWorkspace.createSermon.errors.planFailed');
    expect(mockCut).not.toHaveBeenCalled();
  });

  it('a pick whose words are still loading holds «Создать», and a later act of the person drops it', async () => {
    const user = userEvent.setup();
    renderModal({ noteContent: SECTIONED_NOTE });
    await user.click(verseInput());
    await waitFor(() => expect(within(screen.getByRole('listbox')).getByRole('option', { name: /4:9/ })).toHaveTextContent('Jabez'));

    let release: () => void = () => undefined;
    mockFetchBookText.mockImplementationOnce((book: string) => new Promise((resolve) => { release = () => resolve(bookTexts(book)); }));
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /4:9/ }));
    // The words are on their way: the key passage must not take the field meanwhile.
    expect(createButton()).toBeDisabled();

    // The person goes on typing their own words: the late pick is dropped, theirs stay.
    await user.type(verseInput(), 'Бог есть любовь');
    expect(createButton()).toBeEnabled();
    release();
    await waitFor(() => expect(mockFetchBookText).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(verseInput()).toHaveValue('Бог есть любовь');
  });

  it('Enter in the search of the change list never makes the sermon', async () => {
    const user = userEvent.setup();
    renderModal({ noteContent: SECTIONED_NOTE });
    await user.click(verseInput());
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /4:9/ }));
    await user.click(screen.getByRole('button', { name: 'studiesWorkspace.createSermon.verseField.placesButton:{"count":2}' }));
    await user.type(screen.getByRole('combobox', { name: 'studiesWorkspace.createSermon.verseField.panelLabel' }), 'zzz{Enter}');
    expect(mockOutline).not.toHaveBeenCalled();
    expect(mockCut).not.toHaveBeenCalled();
  });

  it('Enter in the empty field\'s search with nothing chosen only closes the list', async () => {
    const user = userEvent.setup();
    renderModal({ noteContent: SECTIONED_NOTE });
    await user.type(verseInput(), 'jab{Enter}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(mockOutline).not.toHaveBeenCalled();
  });

  it('a place typed over the chosen text is quoted in full when the sermon is made', async () => {
    const user = userEvent.setup();
    mockCut.mockResolvedValue({ ...cutAnswer, keyPassage: '' });
    renderModal({ noteContent: SECTIONED_NOTE });
    await user.click(verseInput());
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /1[-–]9/ }));
    // Typed over the whole chosen text at once: the field stays text all the way (never empty, never a search).
    const chosenText = verseInput().value;
    await user.type(verseInput(), '1 Chr 4:9-10', { initialSelectionStart: 0, initialSelectionEnd: chosenText.length });
    expect(verseInput().tagName).toBe('TEXTAREA');
    expect(verseInput()).toHaveValue('1 Chr 4:9-10');
    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ verse: expect.stringMatching(KEY_QUOTE) }));
  });

  it('a retry after a failed fetch of the words asks for them again', async () => {
    const user = userEvent.setup();
    mockCut.mockResolvedValue({ ...cutAnswer, keyPassage: '' });
    mockOutline.mockRejectedValueOnce(new Error('network')).mockResolvedValue(oneSliceOutline);
    renderModal({ noteContent: SECTIONED_NOTE });
    await user.type(verseInput(), '1 Chr 4:9-10');
    // The list has fetched its books; the next fetch — the quote at «Создать» — fails for a moment.
    await waitFor(() => expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]).toHaveTextContent('Jabez'));
    await user.keyboard('{Escape}');
    mockFetchBookText.mockRejectedValueOnce(new Error('offline for a moment'));
    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-step-plan')).toHaveAttribute('data-status', 'error'));
    await user.click(retryButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());
    expect(mockCreate.mock.calls[0][0]).toEqual(expect.objectContaining({ verse: expect.stringMatching(KEY_QUOTE) }));
  });

  it.each(['recovered', 'edited', 'retry'] as const)('handles a chosen split passage after failed loading: %s', async scenario => {
    const user = userEvent.setup();
    const romans = Array.from({ length: 16 }, () => Array.from({ length: 33 }, () => 'Слова стиха.'));
    romans[13][23] = 'Могущему же утвердить вас.';
    romans[15][23] = 'Благодать Господа нашего Иисуса Христа со всеми вами.';
    let available = false;
    mockFetchBookText.mockImplementation(async (book: string) => {
      if (book !== 'Romans') return bookTexts(book);
      if (!available) throw new Error('Temporary book load failure');
      return { id: book, chapters: romans };
    });
    localStorage.setItem('bible:translation', 'rst');
    try {
      renderModal({ scriptureRefs: [{ id: 'romans', bible: 'kjv', book: 'Romans', chapter: 16, fromVerse: 24, toVerse: 27 }] });
      await user.click(verseInput());
      await user.click(within(screen.getByRole('listbox')).getByRole('option'));
      await waitFor(() => expect(verseInput().value).toMatch(/^Рим 14:24–26 .*; Рим 16:24/u));
      if (scenario === 'edited') {
        await user.clear(verseInput());
        await user.type(verseInput(), 'My own opening words');
      }
      if (scenario === 'retry') {
        mockOutline.mockRejectedValueOnce(new Error('Note outline temporarily unavailable'));
        await user.click(createButton());
        await waitFor(() => expect(screen.getByTestId('create-sermon-step-plan')).toHaveAttribute('data-status', 'error'));
        expect(mockCreate).not.toHaveBeenCalled();
      }
      available = true;
      await user.click(scenario === 'retry' ? retryButton() : createButton());
      await waitFor(() => expect(screen.getByTestId('create-sermon-done')).toBeInTheDocument());

      const savedVerse = mockCreate.mock.calls[0][0].verse;
      if (scenario === 'edited') expect(savedVerse).toBe('My own opening words');
      else expect(savedVerse.split(';\n')).toEqual([
        expect.stringMatching(/^Рим 14:24–26 .*: "Могущему же утвердить вас/u),
        expect.stringMatching(/^Рим 16:24 .*: "Благодать Господа нашего/u),
      ]);
    } finally {
      localStorage.removeItem('bible:translation');
    }
  });

  it('the caret follows the field: into the text after a pick, back into the search after clearing it', async () => {
    const user = userEvent.setup();
    renderModal({ noteContent: SECTIONED_NOTE });
    await user.click(verseInput());
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(verseInput().tagName).toBe('TEXTAREA'));
    expect(verseInput()).toHaveFocus();
    expect(verseInput().selectionStart).toBe(0);
    await user.clear(verseInput());
    expect(verseInput().tagName).toBe('INPUT');
    expect(verseInput()).toHaveFocus();
  });

  it('returns from the list to the existing editing position on Escape', async () => {
    const user = userEvent.setup();
    renderModal({ noteContent: SECTIONED_NOTE });
    await user.click(verseInput());
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /4:9/ }));
    const field = verseInput();
    field.setSelectionRange(18, 24);

    await user.click(screen.getByRole('button', { name: 'studiesWorkspace.createSermon.verseField.placesButton:{"count":2}' }));
    expect(screen.getByRole('combobox', { name: 'studiesWorkspace.createSermon.verseField.panelLabel' })).toHaveFocus();
    await user.keyboard('{Escape}');

    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(18);
    expect(field.selectionEnd).toBe(24);
    expect(field.value).toMatch(KEY_QUOTE);
  });

  it('a note\'s own place typed in another spelling is found in the note, never offered from the Bible', async () => {
    const user = userEvent.setup();
    renderModal({ noteContent: SECTIONED_NOTE });
    await user.type(verseInput(), '1Chr.4:9-10');
    const list = screen.getByRole('listbox');
    await waitFor(() => expect(within(list).getAllByRole('option')[0]).toHaveTextContent(/4:9/));
    expect(within(list).queryByRole('option', { name: /verseField\.takeFromBible/ })).toBeNull();
  });

  it('a pasted verse turns the search into the growing text box, so its beginning stays in sight', async () => {
    const user = userEvent.setup();
    renderModal();

    // A person who pastes the whole verse, not a search. The empty field is a one-line search;
    // a paste longer than a search, or one that quotes, is the verse itself: the field becomes
    // the textarea that wraps, and a pasted newline becomes a space rather than travelling into
    // the sermon.
    expect(verseInput().tagName).toBe('INPUT');
    await user.click(verseInput());
    await user.paste('И воззвал Иавис к Богу Израилеву:\nо, если бы Ты благословил меня!');
    const field = verseInput();
    expect(field.tagName).toBe('TEXTAREA');
    expect(field).toHaveAttribute('rows', '1');
    expect(field.className).toContain('resize-none');
    expect(field.value).toBe('И воззвал Иавис к Богу Израилеву: о, если бы Ты благословил меня!');
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(0);
    expect(screen.getByTestId('note-verse-hint')).toHaveTextContent('studiesWorkspace.createSermon.verseField.hintEdited');

    // A short paste is a search, like typing.
    await user.clear(field);
    await user.click(verseInput());
    await user.paste('Рим 8');
    expect(verseInput().tagName).toBe('INPUT');
    expect(verseInput()).toHaveValue('Рим 8');
  });

  it('will not start without a title, and not at all on an empty note', async () => {
    const user = userEvent.setup();
    const { unmount } = renderModal();
    await user.clear(titleInput());
    expect(createButton()).toBeDisabled();
    unmount();

    renderModal({ noteContent: '' });
    expect(createButton()).toBeDisabled();
    expect(screen.queryByTestId('create-sermon-expectation')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('studiesWorkspace.createSermon.errors.empty');
    expect(mockCut).not.toHaveBeenCalled();
  });

  describe('the phone flag says offline', () => {
    const setPhoneFlag = (value: boolean) =>
      Object.defineProperty(navigator, 'onLine', { configurable: true, value });
    beforeEach(() => {
      __resetConnectivityForTests();
      setPhoneFlag(false);
    });
    afterEach(() => {
      setPhoneFlag(true);
      __resetConnectivityForTests();
    });

    it('will not start while nothing has reached the server, and says why', () => {
      renderModal();
      expect(createButton()).toBeDisabled();
      expect(screen.getByRole('alert')).toHaveTextContent('studiesWorkspace.createSermon.errors.offline');
    });

    it('starts once a request has reached the server, though the flag is stuck (BUG-20261011-raw-phone-flag-in-read-paths)', async () => {
      getConnectivityStatus();
      reportServerReachable();
      const user = userEvent.setup();
      renderModal();
      expect(createButton()).toBeEnabled();
      await user.click(createButton());
      await waitFor(() => expect(mockOutline).toHaveBeenCalled());
    });
  });

  it('can always be closed — while idle on Escape with focus handed back, and while a step is running', async () => {
    const user = userEvent.setup();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    const { onClose, unmount } = renderModal({ returnFocusTo: { current: opener } });

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    // The real parent removes the dialog when onClose runs; focus returns when it leaves.
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();

    let releaseCut: (value: typeof cutAnswer) => void = () => undefined;
    mockCut.mockImplementationOnce(() => new Promise((resolve) => { releaseCut = resolve; }));
    const second = renderModal();
    await user.click(createButton());
    await waitFor(() => expect(screen.getByTestId('create-sermon-step-cut:0')).toHaveAttribute('data-status', 'running'));
    await waitFor(() => expect(screen.getByTestId('create-sermon-steps')).toHaveFocus());
    // Two controls now read "close": the corner X and the footer button. Either works.
    const closers = screen.getAllByRole('button', { name: 'studiesWorkspace.createSermon.close' });
    await user.click(closers[closers.length - 1]);
    expect(second.onClose).toHaveBeenCalledTimes(1);
    releaseCut(cutAnswer);
  });
});
