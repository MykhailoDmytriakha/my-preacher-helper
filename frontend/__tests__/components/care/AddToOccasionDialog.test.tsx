import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import { AddToOccasionDialog, placeOfPassage } from '@/components/care/word/AddToOccasionDialog';
import { lineIdentity } from '@/utils/wordForOccasionSearch';
import '@testing-library/jest-dom';

/**
 * The Bible's door into the word for the occasion. The global i18n mock answers with the KEY, so a
 * Gideons' topic reads here as `careWord.topics.<id>`; the hooks are the seams (the engine, the search
 * module and the AI route have their own tests) — what the window passes them is checked here.
 */
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn() }) }));
jest.mock('@/hooks/useAppLocale', () => ({ useAppLocale: () => ({ locale: 'ru' }) }));
const mockToastSuccess = jest.fn();
const mockToastError = jest.fn();
jest.mock('sonner', () => ({ toast: { success: (...args: unknown[]) => mockToastSuccess(...args), error: (...args: unknown[]) => mockToastError(...args) } }));

const mockAddTo = jest.fn((_topic: string, _place: unknown) => Promise.resolve());
let mockByTopic = new Map<string, { ids: string[]; ref: Record<string, unknown>; refs?: Record<string, unknown>[]; createdAt: string }[]>();
jest.mock('@/hooks/useOccasionPlaces', () => ({
  ...jest.requireActual('@/hooks/useOccasionPlaces'),
  useOccasionPlaces: () => ({ places: [], byTopic: new Map([...mockByTopic].map(([topic, held]) => [topic, held.map((place) => ({ ...place, refs: (place as { refs?: unknown[] }).refs ?? [place.ref] }))])), state: null, complete: true, canAdd: false, canAddAnywhere: true, loading: false, add: jest.fn(), addTo: mockAddTo, remove: jest.fn() }),
}));
let mockOwnTopics: { id: string; name: string; createdAt: string }[] = [];
const mockCreateTopic = jest.fn(async (_name: string) => 'new-topic');
jest.mock('@/hooks/useOccasionTopics', () => ({
  ...jest.requireActual('@/hooks/useOccasionTopics'),
  useOccasionTopics: () => ({
    topics: mockOwnTopics, state: null, complete: true, loading: false, canCreate: true,
    byId: (id: string) => mockOwnTopics.find((topic) => topic.id === id), create: mockCreateTopic, rename: jest.fn(), remove: jest.fn(),
  }),
}));
const mockLearn = jest.fn((_words: string[], _topics: string[]) => ({ id: 'learned', write: Promise.resolve() }));
jest.mock('@/hooks/useOccasionWords', () => ({
  useOccasionWords: () => ({ references: [], answerOf: () => null, state: null, complete: true, canLearn: true, learn: mockLearn, remember: jest.fn(() => ({ id: 'answer', write: Promise.resolve() })), removeTopic: jest.fn(), holds: () => false, notsSeen: () => new Set(), outOf: () => new Set(), answerHeads: () => new Set(), refused: () => false }),
}));
const mockFindByMeaning = jest.fn();
jest.mock('@/services/wordForOccasionMeaning.service', () => ({ findByMeaning: (...args: unknown[]) => mockFindByMeaning(...args) }));

// Heb 9:27, «человекам положено однажды умереть» — read in the Synodal; the Gideons print it under «Смерть» and «Смерть телесная».
const hebrews = placeOfPassage({ chapter: 9, fromVerse: 27, toChapter: 9, toVerse: 27 }, 'Hebrews', 'rst');
const search = () => screen.getByLabelText('careWord.door.searchLabel');
const row = (id: string) => screen.getByRole('button', { name: new RegExp(`careWord\\.topics\\.${id}\\b`) });

describe('placeOfPassage — the verses chosen in the reader as a place', () => {
  it('keeps one verse, a run in a chapter and a run past its chapter, in the Bible they were read in', () => {
    expect(hebrews).toEqual({ bible: 'rst', book: 'Hebrews', chapter: 9, fromVerse: 27 });
    expect(placeOfPassage({ chapter: 15, fromVerse: 53, toChapter: 15, toVerse: 55 }, '1 Corinthians', 'rst')).toEqual({ bible: 'rst', book: '1 Corinthians', chapter: 15, fromVerse: 53, toVerse: 55 });
    expect(placeOfPassage({ chapter: 4, fromVerse: 13, toChapter: 5, toVerse: 2 }, '1 Thessalonians', 'ubio')).toEqual({ bible: 'ubio', book: '1 Thessalonians', chapter: 4, fromVerse: 13, endChapter: 5, toVerse: 2 });
  });
});

describe('AddToOccasionDialog — the Bible\'s door into the word for the occasion', () => {
  beforeEach(() => {
    mockAddTo.mockClear();
    mockLearn.mockClear();
    mockCreateTopic.mockClear();
    mockFindByMeaning.mockReset();
    mockToastSuccess.mockClear();
    mockPush.mockClear();
    mockOwnTopics = [];
    mockByTopic = new Map();
  });

  it('says first where the place already stands, and lets no topic take it twice', () => {
    mockOwnTopics = [{ id: 'own-1', name: 'Похороны в общине', createdAt: '' }];
    mockByTopic = new Map([['own-1', [{ ids: ['p'], ref: { bible: 'rst', book: 'Hebrews', chapter: 9, fromVerse: 27, toVerse: 28 }, createdAt: '' }]]]);
    render(<AddToOccasionDialog place={hebrews} locale="ru" onClose={jest.fn()} />);
    const already = screen.getByTestId('occasion-place-already');
    expect(already).toHaveTextContent('careWord.door.already');
    expect(already).toHaveTextContent('careWord.door.alreadyOwn');
    // The Gideons hold exactly Heb 9:27 under «Смерть»: that row cannot take it again; «Утрата близкого» can.
    expect(row('death')).toBeDisabled();
    expect(row('death')).toHaveTextContent('careWord.door.here');
    expect(row('bereaved')).toBeEnabled();
  });

  it('sees the place inside a chain of his: the topic holding the chain says so and cannot take the place twice', () => {
    mockOwnTopics = [{ id: 'own-1', name: 'Похороны в общине', createdAt: '' }];
    const romans = { bible: 'rst', book: 'Romans', chapter: 8, fromVerse: 16 };
    mockByTopic = new Map([['own-1', [{ ids: ['chain'], ref: romans, refs: [romans, hebrews as unknown as Record<string, unknown>], createdAt: '' }]]]);
    render(<AddToOccasionDialog place={hebrews} locale="ru" onClose={jest.fn()} />);
    expect(screen.getByTestId('occasion-place-already')).toHaveTextContent('careWord.door.alreadyOwn');
    expect(screen.getByRole('button', { name: /Похороны в общине/ })).toBeDisabled();
  });

  it('offers to add the first verse when the topic holds only the separately numbered psalm title', async () => {
    const title = { bible: 'rst', book: 'Psalms', chapter: 3, fromVerse: 1 } as const;
    const verse = { ...title, fromVerse: 2 };
    mockOwnTopics = [{ id: 'own-1', name: 'Psalm visit', createdAt: '' }];
    mockByTopic = new Map([['own-1', [{ ids: ['title'], ref: title, createdAt: '' }]]]);

    render(<AddToOccasionDialog place={verse} locale="ru" onClose={jest.fn()} />);
    const topic = screen.getByRole('button', { name: /Psalm visit/ });
    expect(screen.queryByText(/careWord\.door\.alreadyOwn/)).not.toBeInTheDocument();
    expect(topic).toBeEnabled();
    fireEvent.click(topic);
    await waitFor(() => expect(mockAddTo).toHaveBeenCalledWith('own-1', verse));
  });

  it('finds the topic by the section\'s search and puts the place there, without teaching what the words already found', async () => {
    const onClose = jest.fn();
    render(<AddToOccasionDialog place={hebrews} locale="ru" onClose={onClose} />);
    fireEvent.change(search(), { target: { value: 'похороны' } });
    const topics = within(screen.getByRole('list', { name: 'careWord.door.topicsLabel' })).getAllByRole('button');
    expect(topics[0]).toHaveTextContent('careWord.topics.bereaved');
    fireEvent.click(topics[0]);
    await waitFor(() => expect(mockAddTo).toHaveBeenCalledWith('bereaved', hebrews));
    expect(mockLearn).not.toHaveBeenCalled();
    expect(mockToastSuccess).toHaveBeenCalledWith('careWord.door.added', expect.objectContaining({ action: expect.objectContaining({ label: 'careWord.door.open' }) }));
    expect(onClose).toHaveBeenCalled();
  });

  it('clears its search with the field\'s own «×»', () => {
    render(<AddToOccasionDialog place={hebrews} locale="ru" onClose={jest.fn()} />);
    fireEvent.change(search(), { target: { value: 'похороны' } });
    fireEvent.click(screen.getByRole('button', { name: 'careWord.clearSearch' }));
    expect(search()).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'careWord.clearSearch' })).toBeNull();
  });

  it('keeps the whole index under the results, and remembers the topic he chose there for the words', async () => {
    render(<AddToOccasionDialog place={hebrews} locale="ru" onClose={jest.fn()} />);
    fireEvent.change(search(), { target: { value: 'проводы в последний путь' } });
    // The whole index stays under whatever the words found (live, «путь» meets «Выбор пути»); a topic chosen there is learned for them.
    expect(screen.getByText('careWord.door.otherTopics')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('list', { name: 'careWord.door.allTopics' })).getByRole('button', { name: /careWord\.topics\.copingWithDeath\b/ }));
    await waitFor(() => expect(mockAddTo).toHaveBeenCalledWith('copingWithDeath', hebrews));
    // By the line's identity — that line finds it next time; no word of it is kept.
    expect(mockLearn).toHaveBeenCalledWith(lineIdentity('проводы в последний путь'), ['copingWithDeath']);
  });

  it('shows the words\' hint when they found nothing at all', () => {
    render(<AddToOccasionDialog place={hebrews} locale="ru" onClose={jest.fn()} />);
    fireEvent.change(search(), { target: { value: 'абракадабра невиданная' } });
    expect(screen.getByText('careWord.door.browse')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'careWord.door.topicsLabel' })).toBeNull();
  });

  it('after the AI answered, makes a topic of his own and puts the place into it at once', async () => {
    mockFindByMeaning.mockResolvedValue({ topics: ['bereaved'], words: ['проводы'] });
    render(<AddToOccasionDialog place={hebrews} locale="ru" onClose={jest.fn()} />);
    fireEvent.change(search(), { target: { value: 'проводы в последний путь' } });
    expect(screen.queryByRole('button', { name: /careWord\.door\.create/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'careWord.meaning.button' }));
    fireEvent.click(await screen.findByRole('button', { name: /careWord\.door\.create/ }));
    await waitFor(() => expect(mockCreateTopic).toHaveBeenCalledWith('проводы в последний путь'));
    await waitFor(() => expect(mockAddTo).toHaveBeenCalledWith('new-topic', hebrews));
  });
});
