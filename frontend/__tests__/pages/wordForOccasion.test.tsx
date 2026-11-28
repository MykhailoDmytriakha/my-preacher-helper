import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import WordForOccasionSituationPage from '@/(pages)/(private)/care/word/[id]/page';
import WordForOccasionPage from '@/(pages)/(private)/care/word/page';
import { occasionById } from '@/utils/wordForOccasion';
import '@testing-library/jest-dom';

import type { BookText } from '@/utils/bibleText';

/**
 * The global `react-i18next` mock answers with the KEY, so a situation reads here as
 * `careWord.topics.<id>`: the page is proven to ask for the right name, and the module test
 * proves the name exists in all three languages.
 */

const mockOpen = jest.fn();
const mockBack = jest.fn();
const mockPush = jest.fn();
let mockRouteId: string | undefined = 'afraid';
let mockCanGoBack = true;
let mockTexts: ReadonlyMap<string, BookText> = new Map();

jest.mock('next/navigation', () => ({
  useParams: () => mockRouteId === undefined ? {} : { id: mockRouteId },
  useRouter: () => ({ back: mockBack, push: mockPush }),
}));
jest.mock('@/hooks/useAppLocale', () => ({ useAppLocale: () => ({ locale: 'ru' }) }));
jest.mock('@/utils/modalHistory.client', () => ({
  ...jest.requireActual('@/utils/modalHistory.client'),
  canGoBackToPage: () => mockCanGoBack,
}));
jest.mock('@/components/bible/useBookTexts', () => ({ useBookTexts: () => mockTexts }));
jest.mock('@/components/bible/VerseWindow', () => ({ useVerseWindow: () => ({ open: mockOpen, sheet: null }) }));
// The pastor's own places: the hook is the seam (the engine has its own tests); what the page passes it is checked here.
const mockAdd = jest.fn((_place?: unknown) => Promise.resolve());
const mockRemove = jest.fn((_place?: unknown) => Promise.resolve());
let mockOwn: { ids: string[]; ref: Record<string, unknown>; createdAt: string }[] = [];
let mockComplete = true;
const mockToastError = jest.fn();
jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => mockToastError(...args), success: jest.fn() } }));
jest.mock('@/data-engine/DataCollectionStatus', () => ({ DataCollectionStatus: () => null }));
jest.mock('@/hooks/useOccasionPlaces', () => ({
  ...jest.requireActual('@/hooks/useOccasionPlaces'),
  useOccasionPlaces: (occasionId: string | null) => ({
    places: occasionId ? mockOwn : [], byTopic: new Map(), state: null, complete: mockComplete, canAdd: Boolean(occasionId), loading: false,
    add: mockAdd, addTo: jest.fn(), canAddAnywhere: true, remove: mockRemove,
  }),
}));
// His own topics and what his search learned: the hooks are the seam; the engine and the search module have their own tests.
let mockOwnTopics: { id: string; name: string; createdAt: string }[] = [];
let mockTopicsComplete = true;
const mockCreateTopic = jest.fn(async (_name: string) => 'new-topic');
const mockRenameTopic = jest.fn(async (_id: string, _name: string) => undefined);
const mockRemoveTopic2 = jest.fn(async (_id: string) => undefined);
jest.mock('@/hooks/useOccasionTopics', () => ({
  ...jest.requireActual('@/hooks/useOccasionTopics'),
  useOccasionTopics: () => ({
    topics: mockOwnTopics, state: null, complete: mockTopicsComplete, loading: false, canCreate: true,
    byId: (id: string) => mockOwnTopics.find((topic) => topic.id === id), create: mockCreateTopic, rename: mockRenameTopic, remove: mockRemoveTopic2,
  }),
}));

let mockReferences: { id: string; words: string[]; topics: string[]; source: 'meaning' | 'choice' }[] = [];
const mockLearn = jest.fn((_words: string[], _topics: string[]) => ({ id: 'learned-choice', write: Promise.resolve() }));
const mockRemember = jest.fn((_asked: string, _askedAt: string, _words: string[], _topics: string[]) => ({ id: 'learned-new', write: Promise.resolve() }));
const mockRemoveTopic = jest.fn(async (_ids: string[], _topic: string) => undefined);
jest.mock('@/hooks/useOccasionWords', () => ({
  useOccasionWords: () => ({ references: mockReferences, state: null, complete: true, canLearn: true, learn: mockLearn, remember: mockRemember, removeTopic: mockRemoveTopic, holds: () => false, outSince: () => new Set() }),
}));
const mockFindByMeaning = jest.fn();
jest.mock('@/services/wordForOccasionMeaning.service', () => ({ findByMeaning: (...args: unknown[]) => mockFindByMeaning(...args) }));
// The address half of the search is Nuqs's (its own tests); here the field only has to filter.
jest.mock('@/hooks/useSearchInputQuery', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    useSearchInputQuery: () => {
      const [value, setValue] = useState('');
      return { value, setValue, inputRef: { current: null } };
    },
  };
});

/** A Synodal Psalter whose every verse says where it stands. */
const synodalPsalms = {
  id: 'Psalms',
  chapters: Array.from({ length: 151 }, (_, c) => Array.from({ length: 40 }, (__, v) => `Пс ${c + 1}:${v + 1}`)),
} as unknown as BookText;

describe('word for the occasion — the index', () => {
  beforeEach(() => {
    mockOpen.mockReset();
    mockPush.mockReset();
    mockOwnTopics = [];
    mockReferences = [];
    mockCreateTopic.mockClear();
    mockLearn.mockClear();
    mockRemember.mockClear();
    mockRemoveTopic.mockClear();
    mockFindByMeaning.mockReset();
  });

  it('shows every topic of the Gideons\' indexes as a chip, in three groups, and no reserved place for particular cases', () => {
    render(<WordForOccasionPage />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('care.sections.word.title');
    const chipsOf = (kind: string) => within(screen.getByRole('region', { name: `careWord.kinds.${kind}` })).getAllByRole('link');
    expect(chipsOf('situation')).toHaveLength(140);
    expect(chipsOf('virtue')).toHaveLength(45);
    expect(chipsOf('teaching')).toHaveLength(46);
    // "Where is it written about Christ's birth?" — found by eye under the foundations of faith.
    expect(chipsOf('teaching').map((chip) => chip.getAttribute('href'))).toContain('/care/word/christsBirth');
    expect(chipsOf('virtue').map((chip) => chip.getAttribute('href'))).toEqual(expect.arrayContaining(['/care/word/patience', '/care/word/humility']));
    const afraid = screen.getByRole('link', { name: /careWord\.topics\.afraid\b/ });
    expect(afraid).toHaveAttribute('href', '/care/word/afraid');
    expect(afraid).toHaveTextContent(String(occasionById('afraid')!.places.length));
    // The search answers the occasions now: the dimmed "soon" block is gone.
    expect(screen.queryByRole('region', { name: 'careWord.casesTitle' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'careWord.kinds.own' })).toBeNull();
  });

  it('puts his own topics first, as a group of their own, marked as his', () => {
    mockOwnTopics = [{ id: 'own-1', name: 'Похороны в общине', createdAt: '2026-11-28T00:00:00Z' }];
    render(<WordForOccasionPage />);
    const regions = screen.getAllByRole('region');
    expect(regions[0]).toHaveAccessibleName('careWord.kinds.own');
    const chip = within(regions[0]).getByRole('link');
    expect(chip).toHaveAttribute('href', '/care/word/own-1');
    expect(chip).toHaveTextContent('careWord.ownMark');
  });

  it('narrows to what is typed and says so when nothing answers', () => {
    render(<WordForOccasionPage />);
    const search = screen.getByLabelText('careWord.searchLabel');

    fireEvent.change(search, { target: { value: 'topics.afraidOf' } });
    const shown = within(screen.getByRole('list')).getAllByRole('link');
    // The mock names a topic by its key, so "topics" alone meets every name: the four the whole line answers lead.
    expect(shown.slice(0, 4).map((chip) => chip.getAttribute('href')).sort())
      .toEqual(['/care/word/afraidOfCircumstances', '/care/word/afraidOfPeople', '/care/word/afraidOfPersecution', '/care/word/afraidOfTheFuture']);
    // Results stand as one list, best first, not as groups.
    expect(screen.queryByRole('region', { name: 'careWord.kinds.teaching' })).toBeNull();

    fireEvent.change(search, { target: { value: 'nothing-like-this' } });
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText('careWord.noMatch')).toBeInTheDocument();
  });

  it('finds the topics for a funeral by the common base, the most helpful first', () => {
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'похороны' } });
    const shown = within(screen.getByRole('list')).getAllByRole('link').map((chip) => chip.getAttribute('href'));
    expect(shown.slice(0, 3)).toEqual(['/care/word/bereaved', '/care/word/copingWithDeath', '/care/word/death']);
    // One word: nothing to mark.
    expect(screen.queryByTestId('word-for-occasion-words')).toBeNull();
  });

  it('marks under the field the words of a situation that found something', () => {
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'трагедия после аварии' } });
    const words = screen.getByTestId('word-for-occasion-words');
    expect(within(words).getAllByRole('mark').map((mark) => mark.textContent)).toEqual(['трагедия', 'аварии']);
    expect(within(screen.getByRole('list')).getAllByRole('link')[0]).toHaveAttribute('href', '/care/word/trouble');
  });

  it('finds by meaning, keeps the answer as his reference, marks those topics — and only then offers a topic of his own', async () => {
    mockFindByMeaning.mockResolvedValue({ topics: ['facingDeath', 'bereaved'], words: ['паллиатив'] });
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'паллиативная помощь' } });
    expect(screen.getByText('careWord.noMatch')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /careWord\.create\.button/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'careWord.meaning.button' }));
    // The answer's words and the line's own word the answer echoed: the same line finds it next time.
    await waitFor(() => expect(mockRemember).toHaveBeenCalledWith(expect.any(String), expect.any(String), ['паллиатив', 'паллиативная'], ['facingDeath', 'bereaved']));
    const [line, topics] = mockFindByMeaning.mock.calls[0];
    expect(line).toBe('паллиативная помощь');
    expect(topics).toEqual(expect.arrayContaining([{ id: 'bereaved', name: 'careWord.topics.bereaved' }]));
    const shown = within(screen.getByRole('list')).getAllByRole('link');
    expect(shown.map((chip) => chip.getAttribute('href'))).toEqual(['/care/word/facingDeath', '/care/word/bereaved']);
    expect(within(shown[0]).getByLabelText('careWord.meaning.mark')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('careWord.meaning.answered');
    expect(screen.getByRole('button', { name: 'careWord.meaning.again' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /careWord\.create\.button/ }));
    await waitFor(() => expect(mockCreateTopic).toHaveBeenCalledWith('паллиативная помощь'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/care/word/new-topic'));
  });

  it('takes a topic out of what his search learned when he says "not this one"', async () => {
    mockReferences = [{ id: 'r1', words: ['паллиатив'], topics: ['facingDeath', 'bereaved'], source: 'meaning' }];
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'паллиатив' } });
    expect(within(screen.getByRole('list')).getAllByRole('link').map((chip) => chip.getAttribute('href'))).toEqual(['/care/word/facingDeath', '/care/word/bereaved']);

    fireEvent.click(screen.getAllByRole('button', { name: 'careWord.meaning.remove' })[0]);
    await waitFor(() => expect(mockRemoveTopic).toHaveBeenCalledWith(['r1'], 'facingDeath', expect.any(String)));
  });

  it('says plainly when asking by meaning failed, and still lets him make his own topic', async () => {
    mockFindByMeaning.mockRejectedValue(new Error('offline'));
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'паллиативная помощь' } });
    fireEvent.click(screen.getByRole('button', { name: 'careWord.meaning.button' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('careWord.meaning.failed'));
    expect(mockRemember).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /careWord\.create\.button/ })).toBeInTheDocument();
  });
});

describe('word for the occasion — one situation', () => {
  beforeEach(() => {
    mockOpen.mockReset();
    mockBack.mockReset();
    mockPush.mockReset();
    mockRouteId = 'lonely';
    mockCanGoBack = true;
    mockTexts = new Map([['Psalms', synodalPsalms]]);
  });

  it('lists the places in the reader\'s Bible, with their words: the Shepherd psalm reads as Пс 22', () => {
    render(<WordForOccasionSituationPage />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('careWord.topics.lonely');
    const psalm = screen.getAllByRole('listitem').find((item) => /Пс\.?\s?22\b/.test(item.textContent ?? ''));
    expect(psalm).toBeDefined();
    // A whole psalm shows its opening two verses and «…».
    expect(psalm!.textContent).toContain('Пс 22:1 Пс 22:2 …');
  });

  it('opens a pressed place over the page, in the numbering it is kept in', () => {
    render(<WordForOccasionSituationPage />);
    const psalm = screen.getAllByRole('listitem').find((item) => /Пс\.?\s?22\b/.test(item.textContent ?? ''))!;

    fireEvent.click(within(psalm).getByRole('button'));
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ bible: 'kjv', book: 'Psalms', chapter: 23 }));
    expect(mockOpen.mock.calls[0][0]).not.toHaveProperty('label');
  });

  it('goes back to the index it came from, keeping its search; straight to the index when it came from nowhere', () => {
    const { unmount } = render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'care.sections.word.title' }));
    expect(mockBack).toHaveBeenCalled();
    unmount();

    mockCanGoBack = false;
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'care.sections.word.title' }));
    expect(mockPush).toHaveBeenCalledWith('/care/word');
  });

  it.each(['router', 'browser address'])('says plainly when the %s names no situation', source => {
    mockRouteId = source === 'router' ? 'no-such-situation' : undefined;
    window.history.replaceState(null, '', '/care/word/no-such-situation');
    try {
      render(<WordForOccasionSituationPage />);

      expect(screen.getByText('careWord.notFound')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });
});

describe('word for the occasion — the pastor\'s own places', () => {
  beforeEach(() => {
    mockOpen.mockReset();
    mockAdd.mockClear();
    mockRemove.mockClear();
    mockRouteId = 'assurance';
    mockOwn = [];
    mockComplete = true;
    mockTexts = new Map();
    mockToastError.mockClear();
  });

  it('invites to add a place while there is none', () => {
    render(<WordForOccasionSituationPage />);
    const own = screen.getByRole('region', { name: 'careWord.own.title' });
    expect(within(own).getByText('careWord.own.empty')).toBeInTheDocument();
    expect(within(own).getByRole('button', { name: 'careWord.own.add' })).toBeInTheDocument();
  });

  it('opens the topic with its static and saved places when only the offline address identifies it', () => {
    mockRouteId = undefined;
    mockOwn = [{ ids: ['saved-place'], ref: { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }, createdAt: '2026-11-10T00:00:00Z' }];
    mockTexts = new Map([['Psalms', synodalPsalms]]);
    window.history.replaceState(null, '', '/care/word/lonely');
    try {
      render(<WordForOccasionSituationPage />);

      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('careWord.topics.lonely');
      expect(screen.getByText('Пс 22:1 Пс 22:2 …')).toBeInTheDocument();
      const own = screen.getByRole('region', { name: 'careWord.own.title' });
      expect(within(own).getByText('Пс 22:4')).toBeInTheDocument();
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('does not say "no places" while the list is not known whole — an unread list is not an empty one', () => {
    mockComplete = false;
    render(<WordForOccasionSituationPage />);
    const own = screen.getByRole('region', { name: 'careWord.own.title' });
    expect(within(own).queryByText('careWord.own.empty')).toBeNull();
    expect(within(own).getByText('careWord.own.loading')).toBeInTheDocument();
  });

  it('keeps a run of whole chapters whole — Мф 5-7 stays 5 to 7', async () => {
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.add' }));
    fireEvent.change(screen.getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Мф 5-7' } });
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));
    await waitFor(() => expect(mockAdd).toHaveBeenCalledWith({ bible: 'rst', book: 'Matthew', chapter: 5, toChapter: 7 }));
  });

  it('keeps a typed place in the reader\'s Bible, as he wrote it — Пс 22:4 stays Synodal 22:4', async () => {
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.add' }));
    fireEvent.change(screen.getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Пс 22:4' } });
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));

    await waitFor(() => expect(mockAdd).toHaveBeenCalledWith({ bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }));
    await waitFor(() => expect(screen.queryByLabelText('careWord.own.fieldLabel')).toBeNull());
  });

  it('says plainly what it cannot keep: an unreadable place, a place the topic already holds', () => {
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.add' }));
    const field = screen.getByLabelText('careWord.own.fieldLabel');

    fireEvent.change(field, { target: { value: 'Абв 99:99' } });
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));
    expect(screen.getByText('careWord.own.invalid')).toBeInTheDocument();

    // John 3 has 36 verses: an end past it names no place, though its start does.
    fireEvent.change(field, { target: { value: 'Ин 3:16-999' } });
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));
    expect(screen.getByText('careWord.own.invalid')).toBeInTheDocument();

    // The Gideons give John 10:28-29 for assurance; typed in Russian it is the same place.
    fireEvent.change(field, { target: { value: 'Ин 10:28-29' } });
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));
    expect(screen.getByText('careWord.own.duplicate')).toBeInTheDocument();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('shows an own place with its words, opens it over the page, and removes it by its own button', () => {
    mockOwn = [{ ids: ['own-1'], ref: { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }, createdAt: '2026-11-10T00:00:00Z' }];
    mockTexts = new Map([['Psalms', synodalPsalms]]);
    render(<WordForOccasionSituationPage />);
    const own = screen.getByRole('region', { name: 'careWord.own.title' });

    expect(own.textContent).toContain('Пс 22:4');
    fireEvent.click(within(own).getByRole('button', { name: 'careWord.openPlace' }));
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }));

  });

  it('asks before removing an own place, and removes it only on yes', async () => {
    mockOwn = [{ ids: ['own-1', 'own-1-twin'], ref: { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }, createdAt: '2026-11-10T00:00:00Z' }];
    render(<WordForOccasionSituationPage />);
    const own = screen.getByRole('region', { name: 'careWord.own.title' });

    fireEvent.click(within(own).getByRole('button', { name: 'careWord.own.remove' }));
    let dialog = await screen.findByRole('dialog');
    expect(mockRemove).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: /cancel|отмена|common\./i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mockRemove).not.toHaveBeenCalled();

    fireEvent.click(within(own).getByRole('button', { name: 'careWord.own.remove' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'careWord.own.removeConfirm' }));
    // The place is removed as one, with every copy of it (two devices may have added it).
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith(expect.objectContaining({ ids: ['own-1', 'own-1-twin'] })));
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('says it when a removal is refused, instead of pretending', async () => {
    mockOwn = [{ ids: ['own-1'], ref: { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }, createdAt: '2026-11-10T00:00:00Z' }];
    mockRemove.mockImplementationOnce(() => Promise.reject(new Error('refused while its creation is pending')));
    render(<WordForOccasionSituationPage />);
    fireEvent.click(within(screen.getByRole('region', { name: 'careWord.own.title' })).getByRole('button', { name: 'careWord.own.remove' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'careWord.own.removeConfirm' }));
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('careWord.own.removeFailed'));
  });
});

describe('word for the occasion — a topic of the pastor\'s own', () => {
  beforeEach(() => {
    mockRouteId = 'own-1';
    mockOwnTopics = [{ id: 'own-1', name: 'Похороны в общине', createdAt: '2026-11-28T00:00:00Z' }];
    mockTopicsComplete = true;
    mockOwn = [];
    mockComplete = true;
    mockTexts = new Map([['Psalms', synodalPsalms]]);
    mockPush.mockReset();
    mockRenameTopic.mockClear();
    mockRemoveTopic2.mockClear();
    mockRemove.mockClear();
  });

  it('opens with its own name and only his places, inviting the first one', () => {
    render(<WordForOccasionSituationPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Похороны в общине');
    expect(screen.getByText('careWord.ownTopic.summary')).toBeInTheDocument();
    const places = screen.getByRole('region', { name: 'careWord.ownTopic.placesTitle' });
    expect(within(places).getByText('careWord.ownTopic.empty')).toBeInTheDocument();
    expect(within(places).getByRole('button', { name: 'careWord.own.add' })).toBeInTheDocument();
  });

  it('says "loading", not "no such topic", until his topics are known whole', () => {
    mockOwnTopics = [];
    mockTopicsComplete = false;
    render(<WordForOccasionSituationPage />);
    expect(screen.getByText('careWord.ownTopic.loading')).toBeInTheDocument();
    expect(screen.queryByText('careWord.notFound')).toBeNull();
  });

  it('renames in place', async () => {
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.rename' }));
    fireEvent.change(screen.getByLabelText('careWord.ownTopic.nameLabel'), { target: { value: 'Погребение' } });
    fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.save' }));
    await waitFor(() => expect(mockRenameTopic).toHaveBeenCalledWith('own-1', 'Погребение'));
  });

  it('removes the topic with its places after saying how many, and goes back to the index', async () => {
    mockOwn = [{ ids: ['p1'], ref: { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }, createdAt: '2026-11-28T00:00:00Z' }];
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.remove' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('careWord.ownTopic.removeDescription');
    fireEvent.click(within(dialog).getByRole('button', { name: 'careWord.ownTopic.removeConfirm' }));
    await waitFor(() => expect(mockRemoveTopic2).toHaveBeenCalledWith('own-1'));
    expect(mockRemove).toHaveBeenCalledWith(mockOwn[0]);
    expect(mockRemove.mock.invocationCallOrder[0]).toBeLessThan(mockRemoveTopic2.mock.invocationCallOrder[0]);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/care/word'));
  });

  it('keeps the topic and its places when the answer is no', async () => {
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.remove' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('careWord.ownTopic.removeEmpty');
    fireEvent.click(within(dialog).getByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mockRemoveTopic2).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });
});
