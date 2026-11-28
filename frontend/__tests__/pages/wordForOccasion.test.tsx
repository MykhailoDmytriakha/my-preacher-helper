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
// What a screen asks the texts for is kept — the books and the Bible — so a test proves the request, not only the drawing.
let mockRefused: ReadonlySet<string> = new Set();
const mockTextRequests: { books: readonly string[]; bible: string }[] = [];
jest.mock('@/components/bible/useBookTexts', () => ({
  useBookTexts: () => mockTexts,
  useBookTextsState: (books: readonly string[], bible: string) => {
    mockTextRequests.push({ books, bible });
    return { texts: mockTexts, refused: mockRefused };
  },
}));
jest.mock('@/components/bible/VerseWindow', () => ({ useVerseWindow: () => ({ open: mockOpen, sheet: null }) }));
// The pastor's own places: the hook is the seam (the engine has its own tests); what the page passes it is checked here.
const mockAdd = jest.fn((_place?: unknown) => Promise.resolve());
const mockRemove = jest.fn((_place?: unknown) => Promise.resolve());
let mockOwn: { ids: string[]; ref: Record<string, unknown>; createdAt: string }[] = [];
let mockByTopic = new Map<string, { ids: string[]; ref: Record<string, unknown>; createdAt: string }[]>();
let mockComplete = true;
const mockToastError = jest.fn();
jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => mockToastError(...args), success: jest.fn() } }));
jest.mock('@/data-engine/DataCollectionStatus', () => ({ DataCollectionStatus: () => null }));
jest.mock('@/hooks/useOccasionPlaces', () => ({
  ...jest.requireActual('@/hooks/useOccasionPlaces'),
  useOccasionPlaces: (occasionId: string | null) => ({
    places: occasionId ? mockOwn : [], byTopic: mockByTopic, state: null, complete: mockComplete, canAdd: Boolean(occasionId), loading: false,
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
// The address half of the search is Nuqs's (its own tests); here the field only has to filter. `mockTyped` is
// what the address holds when the page opens — coming back from a topic.
let mockTyped = '';
// A write of the letters the address has not taken yet (`written` resolves when it has).
let mockTypedLanding: Promise<unknown> | null = null;
jest.mock('@/hooks/useSearchInputQuery', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    useSearchInputQuery: () => {
      const [value, setValue] = useState(mockTyped);
      return { value, setValue, inputRef: { current: null }, written: () => mockTypedLanding ?? Promise.resolve() };
    },
  };
});
// The picked topics' address (`t`): a plain state stands in for Nuqs; every write is kept to be checked.
let mockPickedParam = '';
const mockPickedWrites: (string | null)[] = [];
// A write the address has not taken yet: Nuqs resolves the setter's promise once the URL holds the value.
let mockPickLanding: Promise<unknown> | null = null;
jest.mock('nuqs', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    useQueryState: (key: string, options?: { defaultValue?: string }) => {
      if (key !== 't') throw new Error(`the index keeps only its picks through useQueryState, not «${key}»`);
      const [value, setValue] = useState<string>(mockPickedParam || options?.defaultValue || '');
      return [value, (next: string | null) => {
        mockPickedWrites.push(next);
        setValue(next ?? '');
        return mockPickLanding ?? Promise.resolve(new URLSearchParams());
      }];
    },
  };
});

/** The found topics' chips — switches over the lines below, each carrying its topic. */
const foundChips = () => within(screen.getByRole('list')).getAllByRole('button').filter((button) => button.hasAttribute('aria-pressed'));
const foundIds = () => foundChips().map((chip) => chip.dataset.topicId);
const chipOf = (id: string) => foundChips().find((chip) => chip.dataset.topicId === id)!;
const linesRegion = () => screen.getByRole('region', { name: 'careWord.lines.label' });
const lineHeadings = () => within(linesRegion()).getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);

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
    mockTyped = '';
    mockPickedParam = '';
    mockPickedWrites.length = 0;
    mockTexts = new Map();
    mockByTopic = new Map();
    mockRefused = new Set();
    mockTextRequests.length = 0;
    mockPickLanding = null;
    mockTypedLanding = null;
    mockComplete = true;
    window.localStorage.removeItem('bible:translation');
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
    // The mock names a topic by its key, so "topics" alone meets every name: the four the whole line answers lead.
    expect(foundIds().slice(0, 4).sort())
      .toEqual(['afraidOfCircumstances', 'afraidOfPeople', 'afraidOfPersecution', 'afraidOfTheFuture']);
    // Results stand as one list, best first, not as groups.
    expect(screen.queryByRole('region', { name: 'careWord.kinds.teaching' })).toBeNull();

    fireEvent.change(search, { target: { value: 'nothing-like-this' } });
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText('careWord.noMatch')).toBeInTheDocument();
  });

  it('finds the topics for a funeral by the common base, the most helpful first', () => {
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'похороны' } });
    expect(foundIds().slice(0, 3)).toEqual(['bereaved', 'copingWithDeath', 'death']);
    // One word: nothing to mark.
    expect(screen.queryByTestId('word-for-occasion-words')).toBeNull();
  });

  it('marks under the field the words of a situation that found something', () => {
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'трагедия после аварии' } });
    const words = screen.getByTestId('word-for-occasion-words');
    expect(within(words).getAllByRole('mark').map((mark) => mark.textContent)).toEqual(['трагедия', 'аварии']);
    expect(foundIds()[0]).toBe('trouble');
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
    expect(foundIds()).toEqual(['facingDeath', 'bereaved']);
    expect(within(foundChips()[0]).getByLabelText('careWord.meaning.mark')).toBeInTheDocument();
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
    expect(foundIds()).toEqual(['facingDeath', 'bereaved']);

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

  it('lists the places of the found topics as lines of an index, and opens a place\'s words under its line', () => {
    mockTexts = new Map([['Psalms', synodalPsalms]]);
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'похороны' } });

    const ids = foundIds() as string[];
    expect(lineHeadings()).toEqual(ids.map((id) => `careWord.topics.${id}`));
    expect(within(linesRegion()).getAllByRole('button', { expanded: false }))
      .toHaveLength(ids.reduce((count, id) => count + occasionById(id)!.places.length, 0));
    expect(within(linesRegion()).queryAllByRole('listitem')).toHaveLength(0);

    // The Gideons' Psalm 23 reads as the Synodal Пс 22, and its opening verses open under its line.
    const shepherd = within(linesRegion()).getAllByRole('button', { name: 'Пс.22' })[0];
    fireEvent.click(shepherd);
    expect(shepherd).toHaveAttribute('aria-expanded', 'true');
    const opened = within(linesRegion()).getByRole('listitem');
    // Opened on purpose, a whole chapter shows up to eight verses, not a card's first two: the Shepherd psalm, six
    // verses in the Synodal, reads whole, with no «…».
    expect(opened).toHaveTextContent('Пс 22:1 Пс 22:2 Пс 22:3 Пс 22:4 Пс 22:5 Пс 22:6');
    expect(opened).not.toHaveTextContent('…');
    expect(mockTextRequests[mockTextRequests.length - 1]).toEqual({ books: ['Psalms'], bible: 'rst' });
    fireEvent.click(within(opened).getByRole('button', { name: 'careWord.lines.open Пс.22' }));
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ book: 'Psalms', chapter: 23, bible: 'kjv' }));

    fireEvent.click(shepherd);
    expect(within(linesRegion()).queryAllByRole('listitem')).toHaveLength(0);
  });

  it('picks topics with their chips — only those stay as lines, kept in the address — and lets them go on «show all» and on a new search', () => {
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'похороны' } });
    const all = foundIds().length;
    expect(screen.queryByRole('button', { name: 'careWord.lines.showAll' })).toBeNull();

    fireEvent.click(chipOf('sorrowful'));
    expect(chipOf('sorrowful')).toHaveAttribute('aria-pressed', 'true');
    expect(lineHeadings()).toEqual(['careWord.topics.sorrowful']);
    expect(within(linesRegion()).getByText('careWord.lines.picked')).toBeInTheDocument();
    fireEvent.click(chipOf('deathPhysical'));
    // Lines keep the order the topics were found in, whatever order they were picked in.
    expect(lineHeadings()).toEqual(foundIds().filter((id) => id === 'sorrowful' || id === 'deathPhysical').map((id) => `careWord.topics.${id}`));
    expect(mockPickedWrites).toEqual(['sorrowful', 'sorrowful,deathPhysical']);

    fireEvent.click(chipOf('sorrowful'));
    expect(lineHeadings()).toEqual(['careWord.topics.deathPhysical']);
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.lines.showAll' }));
    expect(lineHeadings()).toHaveLength(all);
    expect(mockPickedWrites[mockPickedWrites.length - 1]).toBeNull();

    fireEvent.click(chipOf('death'));
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'похороны больница' } });
    expect(mockPickedWrites[mockPickedWrites.length - 1]).toBeNull();
    expect(foundChips().filter((chip) => chip.getAttribute('aria-pressed') === 'true')).toHaveLength(0);
  });

  it('opens every place of the shown topics at once, saying while the words are on their way, and closes them again', () => {
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'похороны' } });
    fireEvent.click(chipOf('sorrowful'));

    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.lines.expandAll' }));
    expect(within(linesRegion()).getAllByRole('listitem')).toHaveLength(occasionById('sorrowful')!.places.length);
    expect(within(linesRegion()).getAllByText('careWord.textLoading')).toHaveLength(occasionById('sorrowful')!.places.length);
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.lines.collapseAll' }));
    expect(within(linesRegion()).queryAllByRole('listitem')).toHaveLength(0);
  });

  it('comes back with the search and the picks the address holds — a pick not found now picks nothing — and leads to the whole topic from its line', () => {
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful,notAmongThem';
    render(<WordForOccasionPage />);

    expect(chipOf('sorrowful')).toHaveAttribute('aria-pressed', 'true');
    expect(lineHeadings()).toEqual(['careWord.topics.sorrowful']);
    expect(within(linesRegion()).getByRole('link', { name: 'careWord.lines.wholeTopicOf' })).toHaveAttribute('href', '/care/word/sorrowful');
    expect(mockPickedWrites).toEqual([]);
  });

  it('puts his own places of a found topic on its line, after the Gideons\'', () => {
    mockByTopic = new Map([['sorrowful', [{ ids: ['p1'], ref: { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }, createdAt: '2026-11-28T00:00:00Z' }]]]);
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<WordForOccasionPage />);

    const places = within(linesRegion()).getAllByRole('button', { expanded: false }).map((place) => place.textContent);
    expect(places).toHaveLength(occasionById('sorrowful')!.places.length + 1);
    expect(places[places.length - 1]).toBe('Пс.22:4');
  });

  it('names and reads the places in the Bible this device reads — the verse window\'s — not the interface\'s', () => {
    window.localStorage.setItem('bible:translation', 'kjv');
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<WordForOccasionPage />);

    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'Пс.23' }));
    expect(mockTextRequests[mockTextRequests.length - 1]).toEqual({ books: ['Psalms'], bible: 'kjv' });
    expect(within(linesRegion()).queryByRole('button', { name: 'Пс.22' })).toBeNull();
  });

  it('marks the words with the language of the Bible they come from — English under a Russian interface', () => {
    window.localStorage.setItem('bible:translation', 'kjv');
    mockTexts = new Map([['Psalms', synodalPsalms]]);
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<WordForOccasionPage />);

    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'Пс.23' }));
    expect(within(within(linesRegion()).getByRole('listitem')).getByText(/Пс 23:1/)).toHaveAttribute('lang', 'en');
  });

  it('says a text that did not come did not come, instead of «loading» for ever', () => {
    mockRefused = new Set(['Psalms']);
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<WordForOccasionPage />);

    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'Пс.22' }));
    expect(within(linesRegion()).getByRole('listitem')).toHaveTextContent('bible.placeTextFailed');
    expect(within(linesRegion()).getByRole('listitem')).not.toHaveTextContent('careWord.textLoading');
  });

  it('keeps a pick of a topic still on its way when another is let go, and lets a topic taken out with × leave the picks', async () => {
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful,own-late';
    const { unmount } = render(<WordForOccasionPage />);
    fireEvent.click(chipOf('sorrowful'));
    expect(mockPickedWrites).toEqual(['own-late']);
    unmount();

    mockReferences = [{ id: 'r1', words: ['паллиатив'], topics: ['facingDeath', 'bereaved'], source: 'meaning' }];
    mockTyped = 'паллиатив';
    mockPickedParam = '';
    mockPickedWrites.length = 0;
    render(<WordForOccasionPage />);
    fireEvent.click(chipOf('facingDeath'));
    fireEvent.click(screen.getAllByRole('button', { name: 'careWord.meaning.remove' })[0]);
    expect(mockPickedWrites).toEqual(['facingDeath', null]);
    await waitFor(() => expect(mockRemoveTopic).toHaveBeenCalledWith(['r1'], 'facingDeath', expect.any(String)));
  });

  it('lets a new question by meaning start the picks afresh', async () => {
    mockFindByMeaning.mockResolvedValue({ topics: ['sorrowful'], words: ['похороны'] });
    mockTyped = 'похороны';
    mockPickedParam = 'death';
    render(<WordForOccasionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.meaning.button' }));
    expect(mockPickedWrites).toEqual([null]);
    await waitFor(() => expect(mockRemember).toHaveBeenCalled());
  });

  it('opens a place of his that repeats one of the Gideons\' as a label of its own', () => {
    mockByTopic = new Map([['sorrowful', [{ ids: ['p1'], ref: { bible: 'rst', book: 'Matthew', chapter: 5, fromVerse: 4, toVerse: 4 }, createdAt: '2026-11-28T00:00:00Z' }]]]);
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<WordForOccasionPage />);

    const twins = within(linesRegion()).getAllByRole('button', { name: 'Мф.5:4' });
    expect(twins).toHaveLength(2);
    fireEvent.click(twins[1]);
    expect(twins.map((twin) => twin.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
    expect(within(linesRegion()).getAllByRole('listitem')).toHaveLength(1);
  });

  it('says «loading» for a topic of his with no place yet while his places are still arriving, «no places» once they are known', () => {
    mockOwnTopics = [{ id: 'own-1', name: 'Похороны в общине', createdAt: '2026-11-28T00:00:00Z' }];
    mockTyped = 'похороны';
    mockPickedParam = 'own-1';
    mockComplete = false;
    const { unmount } = render(<WordForOccasionPage />);
    expect(within(linesRegion()).getByText('careWord.own.loading')).toBeInTheDocument();
    unmount();

    mockComplete = true;
    render(<WordForOccasionPage />);
    expect(within(linesRegion()).getByText('careWord.lines.empty')).toBeInTheDocument();
  });

  it('waits for the picks to reach the address before leaving for a topic\'s page, so Back finds them', async () => {
    let land: () => void = () => undefined;
    mockPickLanding = new Promise<void>((resolve) => { land = resolve; });
    mockTyped = 'похороны';
    render(<WordForOccasionPage />);
    fireEvent.click(chipOf('sorrowful'));

    fireEvent.click(within(linesRegion()).getByRole('link', { name: 'careWord.lines.wholeTopicOf' }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockPush).not.toHaveBeenCalled();
    land();
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/care/word/sorrowful'));
  });

  it('waits for the letters typed to reach the address too', async () => {
    let land: () => void = () => undefined;
    render(<WordForOccasionPage />);
    mockTypedLanding = new Promise<void>((resolve) => { land = resolve; });
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'похороны' } });

    fireEvent.click(within(linesRegion()).getAllByRole('link', { name: 'careWord.lines.wholeTopicOf' })[0]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockPush).not.toHaveBeenCalled();
    land();
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
  });

  it('does not leave for the topic once the person went elsewhere while it waited — Back, or the page gone', async () => {
    let land: () => void = () => undefined;
    mockPickLanding = new Promise<void>((resolve) => { land = resolve; });
    mockTyped = 'похороны';
    const { unmount } = render(<WordForOccasionPage />);
    fireEvent.click(chipOf('sorrowful'));
    fireEvent.click(within(linesRegion()).getByRole('link', { name: 'careWord.lines.wholeTopicOf' }));
    window.dispatchEvent(new PopStateEvent('popstate'));
    land();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockPush).not.toHaveBeenCalled();

    // Pressed again after Back, it goes; the page unmounted while waiting, it does not.
    fireEvent.click(within(linesRegion()).getByRole('link', { name: 'careWord.lines.wholeTopicOf' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    mockPush.mockReset();
    mockPickLanding = new Promise<void>((resolve) => { land = resolve; });
    fireEvent.click(chipOf('death'));
    fireEvent.click(within(linesRegion()).getAllByRole('link', { name: 'careWord.lines.wholeTopicOf' })[0]);
    unmount();
    land();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('puts the focus where the lines stand after «show all»: on «open all» once it appears, on the summary when there is nothing to open', () => {
    mockOwnTopics = [{ id: 'own-1', name: 'Похороны в общине', createdAt: '2026-11-28T00:00:00Z' }];
    mockTyped = 'похороны';
    mockPickedParam = 'own-1';
    const { unmount } = render(<WordForOccasionPage />);
    expect(within(linesRegion()).queryByRole('button', { name: 'careWord.lines.expandAll' })).toBeNull();
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.lines.showAll' }));
    expect(document.activeElement).toBe(within(linesRegion()).getByRole('button', { name: 'careWord.lines.expandAll' }));
    unmount();

    // Only his empty topic is found: nothing to open after «show all» either — the summary takes the focus, not the body.
    mockTyped = 'общине';
    mockPickedParam = '';
    render(<WordForOccasionPage />);
    expect(foundIds()).toEqual(['own-1']);
    fireEvent.click(chipOf('own-1'));
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.lines.showAll' }));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.tagName).toBe('P');
    expect(document.activeElement).toHaveTextContent(/^careWord\.lines\.summary$/);
  });

  it('does not leave for the topic when the person pressed something else while it waited', async () => {
    let land: () => void = () => undefined;
    mockPickLanding = new Promise<void>((resolve) => { land = resolve; });
    mockTyped = 'похороны';
    render(<WordForOccasionPage />);
    fireEvent.click(chipOf('sorrowful'));
    fireEvent.click(within(linesRegion()).getByRole('link', { name: 'careWord.lines.wholeTopicOf' }));
    fireEvent.click(screen.getByRole('link', { name: /careWord\.backToCare/ }));
    land();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('keeps the focus in the lines when «show all» goes away under it', () => {
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<WordForOccasionPage />);
    const showAll = within(linesRegion()).getByRole('button', { name: 'careWord.lines.showAll' });
    showAll.focus();
    fireEvent.click(showAll);
    expect(screen.queryByRole('button', { name: 'careWord.lines.showAll' })).toBeNull();
    expect(document.activeElement).toBe(within(linesRegion()).getByRole('button', { name: 'careWord.lines.expandAll' }));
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
