import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import WordForOccasionSituationPage from '@/(pages)/(private)/care/word/[id]/page';
import WordForOccasionPage from '@/(pages)/(private)/care/word/page';
import { occasionById } from '@/utils/wordForOccasion';
import { lineIdentity } from '@/utils/wordForOccasionSearch';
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
const mockAddTo = jest.fn((_topic?: string, _places?: unknown) => Promise.resolve());
const mockRemove = jest.fn((_place?: unknown) => Promise.resolve());
const mockReplace = jest.fn((_place?: unknown, _refs?: unknown, _seen?: unknown) => Promise.resolve('changed' as string));
const mockToastInfo = jest.fn();
let mockOwn: { ids: string[]; ref: Record<string, unknown>; refs?: Record<string, unknown>[]; createdAt: string }[] = [];
let mockByTopic = new Map<string, { ids: string[]; ref: Record<string, unknown>; refs?: Record<string, unknown>[]; createdAt: string }[]>();
let mockComplete = true;
const mockToastError = jest.fn();
jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => mockToastError(...args), success: jest.fn(), info: (...args: unknown[]) => mockToastInfo(...args) } }));
jest.mock('@/data-engine/DataCollectionStatus', () => ({ DataCollectionStatus: () => null }));
// A place of his is a chain of passages (`refs`); a fixture written with one `ref` is a chain of one.
const mockWithRefs = <T extends { ref: Record<string, unknown>; refs?: Record<string, unknown>[] }>(places: T[]) => places.map((place) => ({ ...place, refs: place.refs ?? [place.ref] }));
jest.mock('@/hooks/useOccasionPlaces', () => ({
  ...jest.requireActual('@/hooks/useOccasionPlaces'),
  useOccasionPlaces: (occasionId: string | null) => ({
    places: occasionId ? mockWithRefs(mockOwn) : [], byTopic: new Map([...mockByTopic].map(([topic, held]) => [topic, mockWithRefs(held)])), state: null, complete: mockComplete, canAdd: Boolean(occasionId), loading: false,
    deletionTargets: occasionId ? mockOwn.flatMap(place => place.ids.map(id => ({ id, opening: JSON.stringify(place.ref) }))) : [],
    add: mockAdd, addTo: mockAddTo, canAddAnywhere: true, remove: mockRemove, replace: mockReplace,
  }),
}));
// His own topics and what his search learned: the hooks are the seam; the engine and the search module have their own tests.
let mockOwnTopics: import('@/hooks/useOccasionTopics').OwnTopic[] = [];
let mockRemovedTopic: string | null = null;
let mockTopicsComplete = true;
const mockCreateTopic = jest.fn(async (_name: string) => 'new-topic');
const mockRenameTopic = jest.fn(async (_id: string, _name: string) => undefined);
const mockRemoveTopic2 = jest.fn(async (_id: string, _name: string, _places: readonly { id: string; opening: string }[]) => undefined);
jest.mock('@/hooks/useOccasionTopics', () => ({
  ...jest.requireActual('@/hooks/useOccasionTopics'),
  useOccasionTopics: () => ({
    topics: mockOwnTopics, state: null, complete: mockTopicsComplete, loading: false, canCreate: true,
    byId: (id: string) => mockOwnTopics.find((topic) => topic.id === id), create: mockCreateTopic, rename: mockRenameTopic, remove: mockRemoveTopic2, removedOnServer: (id: string) => mockRemovedTopic === id,
  }),
}));

let mockReferences: { id: string; words: string[]; topics: string[]; source: 'meaning' | 'choice'; asked?: string }[] = [];
const mockLearn = jest.fn((_words: string[], _topics: string[]) => ({ id: 'learned-choice', write: Promise.resolve() }));
const mockRemember = jest.fn((_asked: string, _askedAt: string, _words: string[], _topics: string[]) => ({ id: 'learned-new', write: Promise.resolve() }));
const mockRemoveTopic = jest.fn(async (_ids: string[], _topic: string) => undefined);
jest.mock('@/hooks/useOccasionWords', () => ({
  useOccasionWords: () => ({ references: mockReferences, answerOf: (asked: string) => mockReferences.find((reference: { asked?: string }) => reference.asked === asked)?.id ?? null, state: null, complete: true, canLearn: true, learn: mockLearn, remember: mockRemember, removeTopic: mockRemoveTopic, holds: () => false, notsSeen: () => new Set(), outOf: () => new Set(), answerHeads: () => new Set(), refused: () => false }),
}));
const mockFindByMeaning = jest.fn();
jest.mock('@/services/wordForOccasionMeaning.service', () => ({ findByMeaning: (...args: unknown[]) => mockFindByMeaning(...args) }));
// The navigation hook has its own tests. This seam picks the query and topics
// restored when the screen opens and lets the navigation tests hold a history write.
let mockTyped = '';
let mockTypedLanding: Promise<unknown> | null = null;
let mockPickedParam = '';
const mockPickedWrites: (string | null)[] = [];
let mockPickLanding: Promise<unknown> | null = null;
jest.mock('@/hooks/useOccasionSearchNavigation', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    useOccasionSearchNavigation: () => {
      const [value, setValue] = useState(mockTyped);
      const [picked, setPicks] = useState<string[]>(() => mockPickedParam ? mockPickedParam.split(',') : []);
      const setPicked = (ids: string[]) => {
        if (ids.join(',') === picked.join(',')) return;
        mockPickedWrites.push(ids.length ? ids.join(',') : null);
        setPicks(ids);
      };
      return {
        search: { value, inputRef: { current: null } },
        picked, setPicked,
        togglePick: (id: string) => setPicked(picked.includes(id) ? picked.filter(other => other !== id) : [...picked, id]),
        typeSearch: (typed: string) => { setValue(typed); setPicked([]); },
        beforeLeave: () => Promise.all([mockTypedLanding, mockPickLanding]),
        flush: jest.fn(),
      };
    },
  };
});

/** The found topics' chips — switches over the lines below, each carrying its topic. */
const foundChips = () => within(screen.getByRole('list')).getAllByRole('button').filter((button) => button.hasAttribute('aria-pressed'));
const foundIds = () => foundChips().map((chip) => chip.dataset.topicId);
const chipOf = (id: string) => foundChips().find((chip) => chip.dataset.topicId === id)!;
const linesRegion = () => screen.getByRole('region', { name: 'careWord.lines.label' });
const lineHeadings = () => within(linesRegion()).getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);

const mockCopy = jest.fn((_text: string) => Promise.resolve());
jest.mock('@/utils/clipboard', () => ({ ...jest.requireActual('@/utils/clipboard'), copyPlainText: (text: string) => mockCopy(text) }));

/** A Synodal Hebrews whose every verse says where it stands. */
const synodalHebrews = {
  id: 'Hebrews',
  chapters: Array.from({ length: 13 }, (_, c) => Array.from({ length: 40 }, (__, v) => `Евр ${c + 1}:${v + 1}`)),
} as unknown as BookText;
const heb927 = { bible: 'rst', book: 'Hebrews', chapter: 9, fromVerse: 27 };
const ps224 = { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 };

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
    mockCopy.mockClear();
    mockAddTo.mockClear();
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
    const unknownLine = 'непривычный распорядок';
    mockFindByMeaning.mockResolvedValue({ topics: ['facingDeath', 'bereaved'], words: ['распорядок'] });
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: unknownLine } });
    expect(screen.getByText('careWord.noMatch')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /careWord\.create\.button/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'careWord.meaning.button' }));
    // By the line's identity, no word of it: the answer helps this line and no other; nothing was asked before.
    await waitFor(() => expect(mockRemember).toHaveBeenCalledWith(lineIdentity(unknownLine), expect.any(String), ['facingDeath', 'bereaved'], [], []));
    const [line, topics] = mockFindByMeaning.mock.calls[0];
    expect(line).toBe(unknownLine);
    expect(topics).toEqual(expect.arrayContaining([{ id: 'bereaved', name: 'careWord.topics.bereaved' }]));
    expect(foundIds()).toEqual(['facingDeath', 'bereaved']);
    expect(within(foundChips()[0]).getByLabelText('careWord.meaning.mark')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('careWord.meaning.answered');
    expect(screen.getByRole('button', { name: 'careWord.meaning.again' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /careWord\.create\.button/ }));
    await waitFor(() => expect(mockCreateTopic).toHaveBeenCalledWith(unknownLine));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/care/word/new-topic'));
  });

  it('takes a topic out of what his search learned when he says "not this one"', async () => {
    mockReferences = [{ id: 'r1', words: ['паллиатив'], topics: ['facingDeath', 'bereaved'], source: 'meaning', asked: lineIdentity('паллиатив') }];
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'паллиатив' } });
    expect(foundIds()).toEqual(['facingDeath', 'bereaved']);

    fireEvent.click(screen.getAllByRole('button', { name: 'careWord.meaning.remove' })[0]);
    await waitFor(() => expect(mockRemoveTopic).toHaveBeenCalledWith(lineIdentity('паллиатив'), 'facingDeath'));
  });

  it('clears the search with its «×» — the line, the picks with it — and shows the whole index again', () => {
    render(<WordForOccasionPage />);
    expect(screen.queryByRole('button', { name: 'careWord.clearSearch' })).toBeNull();
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'похороны' } });
    fireEvent.click(chipOf('sorrowful'));

    fireEvent.click(screen.getByRole('button', { name: 'careWord.clearSearch' }));
    expect(screen.getByLabelText('careWord.searchLabel')).toHaveValue('');
    expect(mockPickedWrites[mockPickedWrites.length - 1]).toBeNull();
    expect(screen.getByRole('region', { name: 'careWord.kinds.situation' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'careWord.clearSearch' })).toBeNull();
  });

  it('asks again, not asks, a line the AI answered before — any visit, any device — and says the answer is kept', () => {
    mockReferences = [{ id: 'r1', words: ['паллиатив'], topics: ['facingDeath'], source: 'meaning', asked: lineIdentity('паллиатив') }];
    render(<WordForOccasionPage />);
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'паллиатив' } });
    expect(screen.getByRole('button', { name: 'careWord.meaning.again' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('careWord.meaning.remembered');

    // Another line, never asked: «find by meaning», with the plain hint.
    fireEvent.change(screen.getByLabelText('careWord.searchLabel'), { target: { value: 'паллиатив дома' } });
    expect(screen.getByRole('button', { name: 'careWord.meaning.button' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('careWord.meaning.hint');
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

  it('comes back with the search and the picks from the previous visit — a pick not found now picks nothing — and leads to the whole topic from its line', () => {
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful,notAmongThem';
    render(<WordForOccasionPage />);

    expect(chipOf('sorrowful')).toHaveAttribute('aria-pressed', 'true');
    expect(lineHeadings()).toEqual(['careWord.topics.sorrowful']);
    expect(within(linesRegion()).getByRole('link', { name: 'careWord.lines.wholeTopicOf' })).toHaveAttribute('href', '/care/word/sorrowful');
    expect(mockPickedWrites).toEqual([]);
  });

  it('puts his own places of a found topic first on its line, before the Gideons\' — as the topic\'s page does', () => {
    mockByTopic = new Map([['sorrowful', [{ ids: ['p1'], ref: { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }, createdAt: '2026-11-28T00:00:00Z' }]]]);
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<WordForOccasionPage />);

    const places = within(linesRegion()).getAllByRole('button', { expanded: false }).map((place) => place.textContent);
    expect(places).toHaveLength(occasionById('sorrowful')!.places.length + 1);
    expect(places[0]).toBe('Пс.22:4');
  });

  it('puts a chain of his on its line as one label — the chain sign and its names, the first two and «more» when long — and opens it as a path', () => {
    const cor = { bible: 'rst', book: '1 Corinthians', chapter: 15, fromVerse: 53 };
    const rev = { bible: 'rst', book: 'Revelation', chapter: 21, fromVerse: 4 };
    mockByTopic = new Map([['sorrowful', [
      { ids: ['pair'], ref: heb927, refs: [heb927, cor], createdAt: '2026-11-28T00:00:00Z' },
      { ids: ['long'], ref: heb927, refs: [heb927, cor, ps224, rev], createdAt: '2026-11-28T00:00:01Z' },
    ]]]);
    mockTexts = new Map([['Psalms', synodalPsalms], ['Hebrews', synodalHebrews]]);
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<WordForOccasionPage />);

    const labels = within(linesRegion()).getAllByRole('button', { expanded: false }).filter((button) => button.textContent?.includes('careWord.chain.sign'));
    expect(labels).toHaveLength(2);
    expect(labels[0]).toHaveTextContent('Евр.9:27; 1Кор.15:53');
    expect(labels[1]).toHaveTextContent('careWord.chain.more');
    expect(labels[1]).not.toHaveTextContent('Откр.21:4');

    fireEvent.click(labels[1]);
    // The opened block is the first item; its places are items of its own path.
    const opened = within(linesRegion()).getAllByRole('listitem')[0];
    expect(opened).toHaveTextContent('Евр.9:27; 1Кор.15:53; Пс.22:4; Откр.21:4');
    expect(within(opened).getAllByRole('listitem')).toHaveLength(4);
    fireEvent.click(within(opened).getByRole('button', { name: 'careWord.lines.open Откр.21:4' }));
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining(rev));
    // The chain counts as one place of the topic, its line as one label.
    expect(within(linesRegion()).getAllByRole('button', { expanded: false }).concat(within(linesRegion()).getAllByRole('button', { expanded: true })))
      .toHaveLength(occasionById('sorrowful')!.places.length + 2);
  });

  it('adds a place into a topic from its line: «+» opens the field under the line, and a place the line holds is said, not kept twice', async () => {
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<WordForOccasionPage />);
    expect(screen.queryByLabelText('careWord.own.fieldLabel')).toBeNull();

    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.lines.addTo' }));
    const field = within(linesRegion()).getByLabelText('careWord.own.fieldLabel');
    // The Gideons give Psalm 23 for sorrow: typed as the Synodal «Пс 22», it is the line's own place.
    fireEvent.change(field, { target: { value: 'Пс 22' } });
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.own.save' }));
    expect(within(linesRegion()).getByText('careWord.own.duplicate')).toBeInTheDocument();

    fireEvent.change(field, { target: { value: 'Евр 9:27; Пс 22:4' } });
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.chain.add' }));
    await waitFor(() => expect(mockAddTo).toHaveBeenCalledWith('sorrowful', [heb927, ps224]));
    await waitFor(() => expect(within(linesRegion()).queryByLabelText('careWord.own.fieldLabel')).toBeNull());
  });

  it('holds the field while a place is being kept — an edit then cannot vanish with the form — and closes after, in development\'s double mount too', async () => {
    let finish!: () => void;
    mockAddTo.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<React.StrictMode><WordForOccasionPage /></React.StrictMode>);
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.lines.addTo' }));
    const field = within(linesRegion()).getByLabelText('careWord.own.fieldLabel');
    fireEvent.change(field, { target: { value: 'Евр 9:27' } });
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.own.save' }));
    await waitFor(() => expect(mockAddTo).toHaveBeenCalledTimes(1));
    expect(field).toHaveAttribute('readonly');
    fireEvent.change(field, { target: { value: 'Ин 5:24' } });
    expect(field).toHaveValue('Евр 9:27');
    await act(async () => { finish(); });
    await waitFor(() => expect(within(linesRegion()).queryByLabelText('careWord.own.fieldLabel')).toBeNull());
  });

  it('keeps what is typed in a line\'s field while the line is hidden for a moment, and drops it when the field is closed', () => {
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful,bereaved';
    render(<WordForOccasionPage />);
    // The field's preview is a list too: the chip is found by its topic, not inside «the» list.
    const topicSwitch = (id: string) => screen.getAllByRole('button').find((button) => button.dataset.topicId === id && button.hasAttribute('aria-pressed'))!;
    // A line is the block around its heading: the heading, its row, the line.
    const sorrowLine = () => within(within(linesRegion()).getByRole('heading', { name: /careWord\.topics\.sorrowful/ }).parentElement!.parentElement!.parentElement!);
    fireEvent.click(sorrowLine().getByRole('button', { name: 'careWord.lines.addTo' }));
    fireEvent.change(within(linesRegion()).getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Евр 9:27; 1 Кор 15:53' } });
    // The line leaves with its chip and comes back: the field comes back as it was.
    fireEvent.click(topicSwitch('sorrowful'));
    expect(within(linesRegion()).queryByLabelText('careWord.own.fieldLabel')).toBeNull();
    fireEvent.click(topicSwitch('sorrowful'));
    expect(within(linesRegion()).getByLabelText('careWord.own.fieldLabel')).toHaveValue('Евр 9:27; 1 Кор 15:53');
    // Closed by its own «+», it forgets what was typed.
    fireEvent.click(sorrowLine().getByRole('button', { name: 'careWord.lines.addTo' }));
    fireEvent.click(sorrowLine().getByRole('button', { name: 'careWord.lines.addTo' }));
    expect(within(linesRegion()).getByLabelText('careWord.own.fieldLabel')).toHaveValue('');
  });

  it('says a chain longer than the engine keeps before saving it — 51 places — and keeps nothing', () => {
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful';
    render(<WordForOccasionPage />);
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.lines.addTo' }));
    const typed = ['Пс 1', ...Array.from({ length: 50 }, (_, index) => String(index + 2))].join('; ');
    fireEvent.change(within(linesRegion()).getByLabelText('careWord.own.fieldLabel'), { target: { value: typed } });
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.chain.add' }));
    expect(within(linesRegion()).getByText('careWord.chain.tooLong')).toBeInTheDocument();
    expect(mockAddTo).not.toHaveBeenCalled();
  });

  it('lets a save finishing late close only its own form — a field opened on another line keeps what is typed in it (Codex acceptance)', async () => {
    let finish!: () => void;
    mockAddTo.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    mockTyped = 'похороны';
    mockPickedParam = 'sorrowful,bereaved';
    render(<WordForOccasionPage />);
    const [first, second] = within(linesRegion()).getAllByRole('button', { name: 'careWord.lines.addTo' });
    fireEvent.click(first);
    fireEvent.change(within(linesRegion()).getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Евр 9:27' } });
    fireEvent.click(within(linesRegion()).getByRole('button', { name: 'careWord.own.save' }));
    await waitFor(() => expect(mockAddTo).toHaveBeenCalledTimes(1));
    // While that place is still on its way, the other line's field opens and he types into it.
    fireEvent.click(second);
    fireEvent.change(within(linesRegion()).getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Пс 22:4' } });
    await act(async () => { finish(); });
    expect(within(linesRegion()).getByLabelText('careWord.own.fieldLabel')).toHaveValue('Пс 22:4');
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

    mockReferences = [{ id: 'r1', words: ['паллиатив'], topics: ['facingDeath', 'bereaved'], source: 'meaning', asked: lineIdentity('паллиатив') }];
    mockTyped = 'паллиатив';
    mockPickedParam = '';
    mockPickedWrites.length = 0;
    render(<WordForOccasionPage />);
    fireEvent.click(chipOf('facingDeath'));
    fireEvent.click(screen.getAllByRole('button', { name: 'careWord.meaning.remove' })[0]);
    expect(mockPickedWrites).toEqual(['facingDeath', null]);
    await waitFor(() => expect(mockRemoveTopic).toHaveBeenCalledWith(lineIdentity('паллиатив'), 'facingDeath'));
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

  it('waits for the private text to be stored in history too', async () => {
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

  it('follows the reading Bible on return without changing the open list in the background', () => {
    const key = 'bible:translation';
    const previous = localStorage.getItem(key);
    localStorage.setItem(key, 'rst');
    const view = render(<WordForOccasionSituationPage />);
    const labels = () => screen.getAllByRole('listitem').map(item => item.textContent);
    try {
      expect(labels()).toEqual(expect.arrayContaining([expect.stringMatching(/Пс\.?\s?22\b/)]));
      const original = screen.getAllByRole('listitem').find(item => /Пс\.?\s?22\b/.test(item.textContent ?? ''));

      localStorage.setItem(key, 'kjv');
      fireEvent(window, new StorageEvent('storage', { key, oldValue: 'rst', newValue: 'kjv', storageArea: localStorage }));
      view.rerender(<WordForOccasionSituationPage />);
      expect(labels()).toEqual(expect.arrayContaining([expect.stringMatching(/Пс\.?\s?22\b/)]));
      expect(labels().join('|')).not.toMatch(/(?:Ps|Пс)\.?\s?23\b/);

      fireEvent(window, new Event('focus'));
      expect(labels()).toEqual(expect.arrayContaining([expect.stringMatching(/(?:Ps|Пс)\.?\s?23\b/)]));
      const psalm = screen.getAllByRole('listitem').find(item => /(?:Ps|Пс)\.?\s?23\b/.test(item.textContent ?? ''))!;
      expect(psalm).toBe(original);
      fireEvent.click(within(psalm).getByRole('button', { name: 'careWord.openPlace' }));
      expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ bible: 'kjv', book: 'Psalms', chapter: 23 }));
    } finally {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    }
  });

  it('opens a pressed place over the page, in the numbering it is kept in', () => {
    render(<WordForOccasionSituationPage />);
    const psalm = screen.getAllByRole('listitem').find((item) => /Пс\.?\s?22\b/.test(item.textContent ?? ''))!;

    fireEvent.click(within(psalm).getByRole('button', { name: 'careWord.openPlace' }));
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

  it('shows nothing of his places while there is none; «add a place» stands at the top, by the title, and opens the field there', () => {
    render(<WordForOccasionSituationPage />);
    // The owner, 2026-11-28: his places on top when there are some, nothing at all when there are none.
    expect(screen.queryByRole('region', { name: 'careWord.own.title' })).toBeNull();
    const add = within(screen.getByRole('banner')).getByRole('button', { name: 'careWord.own.add' });
    fireEvent.click(add);
    const field = screen.getByLabelText('careWord.own.fieldLabel');
    const firstGideons = screen.getAllByRole('listitem')[0];
    expect(field.compareDocumentPosition(firstGideons) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The instruction is the field's own placeholder: no line of hints under it.
    expect(field).toHaveAttribute('placeholder', 'careWord.own.placeholder');
    expect(screen.queryByText('careWord.chain.hint')).toBeNull();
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

  it('puts his places above the Gideons\', under their own heading, the Gideons\' then under theirs', () => {
    mockOwn = [{ ids: ['own-1'], ref: { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }, createdAt: '2026-11-10T00:00:00Z' }];
    render(<WordForOccasionSituationPage />);
    const own = screen.getByRole('region', { name: 'careWord.own.title' });
    const gideonsHeading = screen.getByRole('heading', { level: 2, name: 'careWord.gideonsTitle' });
    expect(own.compareDocumentPosition(gideonsHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps a run of whole chapters whole — Мф 5-7 stays 5 to 7', async () => {
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.add' }));
    fireEvent.change(screen.getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Мф 5-7' } });
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));
    await waitFor(() => expect(mockAdd).toHaveBeenCalledWith([{ bible: 'rst', book: 'Matthew', chapter: 5, toChapter: 7 }]));
  });

  it('keeps a typed place in the reader\'s Bible, as he wrote it — Пс 22:4 stays Synodal 22:4', async () => {
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.add' }));
    fireEvent.change(screen.getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Пс 22:4' } });
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));

    await waitFor(() => expect(mockAdd).toHaveBeenCalledWith([{ bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }]));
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

  it('adds a chain typed with semicolons, showing it under the field first — Евр 9:27; 1 Кор 15:53', async () => {
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.add' }));
    fireEvent.change(screen.getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Евр 9:27; 1 Кор 15:53' } });

    const preview = screen.getByTestId('own-place-preview');
    expect(preview).toHaveTextContent('careWord.chain.preview');
    expect(within(preview).getAllByRole('listitem').map((item) => item.textContent)).toEqual([expect.stringContaining('Евр.9:27'), expect.stringContaining('1Кор.15:53')]);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.chain.add' }));
    await waitFor(() => expect(mockAdd).toHaveBeenCalledWith([
      { bible: 'rst', book: 'Hebrews', chapter: 9, fromVerse: 27 },
      { bible: 'rst', book: '1 Corinthians', chapter: 15, fromVerse: 53 },
    ]));
  });

  it('says a part of a chain that names no place, and keeps nothing until it is fixed', () => {
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.add' }));
    fireEvent.change(screen.getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Евр 9:27; Рим 99:1' } });
    expect(screen.getByTestId('own-place-preview')).toHaveTextContent('careWord.chain.unread');
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));
    expect(screen.getByText('careWord.own.invalid')).toBeInTheDocument();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('shows a chain of his as one card — its places as a path with their words — copies it, opens each, removes it whole', async () => {
    mockOwn = [{ ids: ['chain-1'], ref: heb927, refs: [heb927, ps224], createdAt: '2026-11-28T00:00:00Z' }];
    mockTexts = new Map([['Psalms', synodalPsalms], ['Hebrews', synodalHebrews]]);
    render(<WordForOccasionSituationPage />);
    const own = screen.getByRole('region', { name: 'careWord.own.title' });

    expect(own).toHaveTextContent('careWord.chain.count');
    expect(own).toHaveTextContent('Евр.9:27; Пс.22:4');
    // On the screen a place's words stand as they are; the copy alone marks a quote that stops mid-sentence.
    expect(own).toHaveTextContent('"Евр 9:27"');
    expect(own).toHaveTextContent('"Пс 22:4"');
    fireEvent.click(within(own).getByRole('button', { name: 'careWord.lines.open Пс.22:4' }));
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining(ps224));

    fireEvent.click(within(own).getByRole('button', { name: 'careWord.chain.copy' }));
    await waitFor(() => expect(mockCopy).toHaveBeenCalledTimes(1));
    const lines = mockCopy.mock.calls[0][0].split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Евр 9:27.*: "Евр 9:27…"$/);
    expect(lines[1]).toMatch(/^Пс 22:4.*: "Пс 22:4…"$/);

    fireEvent.click(within(own).getByRole('button', { name: 'careWord.own.remove' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'careWord.own.removeConfirm' }));
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith(expect.objectContaining({ ids: ['chain-1'] })));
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
    mockRemovedTopic = null;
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
    expect(screen.queryByRole('region', { name: 'careWord.ownTopic.placesTitle' })).toBeNull();
    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'careWord.own.add' })).toBeInTheDocument();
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

  it('submits the exact folded place IDs once, waits for both collections, then returns to the index', async () => {
    mockOwn = [{ ids: ['p1', 'p2'], ref: { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }, createdAt: '2026-11-28T00:00:00Z' }];
    const { rerender } = render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.remove' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('careWord.ownTopic.removeDescription');
    fireEvent.click(within(dialog).getByRole('button', { name: 'careWord.ownTopic.removeConfirm' }));
    await waitFor(() => expect(mockRemoveTopic2).toHaveBeenCalledWith('own-1', 'Похороны в общине', [
      expect.objectContaining({ id: 'p1' }), expect.objectContaining({ id: 'p2' }),
    ]));
    expect(mockRemove).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    mockOwnTopics[0].deletion = { operationId: 'topic-delete', phase: 'pending' };
    rerender(<WordForOccasionSituationPage />);
    expect(screen.getByText('careWord.ownTopic.removePending')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'careWord.ownTopic.placesTitle' })).toBeInTheDocument();
    mockRemovedTopic = 'own-1';
    mockOwnTopics = [];
    mockOwn = [];
    rerender(<WordForOccasionSituationPage />);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/care/word'));
  });

  it('shows both places and asks for another confirmation if the server found a different scope', async () => {
    mockOwn = [
      { ids: ['p1'], ref: { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 }, createdAt: '2026-11-28T00:00:00Z' },
      { ids: ['p2'], ref: { bible: 'rst', book: 'John', chapter: 3, fromVerse: 16 }, createdAt: '2026-11-28T00:00:00Z' },
    ];
    const { rerender } = render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.remove' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'careWord.ownTopic.removeConfirm' }));
    await waitFor(() => expect(mockRemoveTopic2).toHaveBeenCalledTimes(1));
    mockOwnTopics[0].deletion = { operationId: 'topic-delete', phase: 'failed', code: 'occasion-topic-places-changed' };
    rerender(<WordForOccasionSituationPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('careWord.ownTopic.removeChanged');
    expect(within(screen.getByRole('region', { name: 'careWord.ownTopic.placesTitle' })).getAllByRole('listitem')).toHaveLength(2);
    expect(mockRemove).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('confirms a large topic as one action and sends every place even when its cards are folded', async () => {
    const ids = Array.from({ length: 150 }, (_, index) => `place-${index}`);
    const ref = { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 4 };
    mockOwn = [{ ids, ref, createdAt: '2026-11-28T00:00:00Z' }];
    render(<WordForOccasionSituationPage />);
    const remove = screen.getByRole('button', { name: 'careWord.ownTopic.remove' });
    expect(remove).toBeEnabled();
    fireEvent.click(remove);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('careWord.ownTopic.removeDescription');
    fireEvent.click(within(dialog).getByRole('button', { name: 'careWord.ownTopic.removeConfirm' }));
    await waitFor(() => expect(mockRemoveTopic2).toHaveBeenCalledWith('own-1', 'Похороны в общине',
      ids.map(id => ({ id, opening: JSON.stringify(ref) }))));
    expect(mockRemove).not.toHaveBeenCalled();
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

/*
 * His places changed by hand (the owner's pick, 2026-11-29) — what the page decides around the chain editor, from the
 * Codex review of the same day: one editor at a time, a Gideons' place left as it was adds nothing, and a place removed
 * on another device while it is being changed keeps the editor and what was done in it.
 */
describe('word for the occasion — changing his places by hand', () => {
  const mat = { bible: 'rst', book: 'Matthew', chapter: 19, fromVerse: 6 };
  const mark = { bible: 'rst', book: 'Mark', chapter: 10, fromVerse: 9 };
  beforeEach(() => {
    mockRouteId = 'lonely';
    mockTexts = new Map([['Psalms', synodalPsalms]]);
    mockOwn = [];
    mockAdd.mockClear();
    mockReplace.mockClear();
    mockToastInfo.mockClear();
  });

  it('adds nothing when a chain begun from a Gideons\' place is left as it was', async () => {
    render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getAllByRole('button', { name: 'careWord.chain.start' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'common.done' }));
    await waitFor(() => expect(screen.queryByTestId('place-chain-editor')).toBeNull());
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('opens one editor at a time: while one is open, no other pencil and no «начать свою цепочку»', () => {
    mockOwn = [{ ids: ['m'], ref: mat, createdAt: '2026-11-01T00:00:00Z' }, { ids: ['k'], ref: mark, createdAt: '2026-11-02T00:00:00Z' }];
    render(<WordForOccasionSituationPage />);
    expect(screen.getAllByRole('button', { name: 'careWord.chain.edit' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'careWord.chain.edit' })[0]);
    expect(screen.getByTestId('place-chain-editor')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: 'careWord.chain.edit' })).toHaveLength(0);
    expect(screen.queryAllByRole('button', { name: 'careWord.chain.start' })).toHaveLength(0);
  });

  it('keeps the editor when the place is removed on another device, and says when his version went in apart', async () => {
    mockOwn = [{ ids: ['m'], ref: mat, createdAt: '2026-11-01T00:00:00Z' }];
    const { rerender } = render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.chain.edit' }));
    fireEvent.change(screen.getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Мк 10:9' } });
    mockOwn = [];
    rerender(<WordForOccasionSituationPage />);
    expect(screen.getByText('careWord.chain.goneWhileEditing')).toBeInTheDocument();
    expect(screen.getByLabelText('careWord.own.fieldLabel')).toHaveValue('Мк 10:9');
    mockReplace.mockImplementationOnce(() => Promise.resolve('apart'));
    fireEvent.click(screen.getByRole('button', { name: 'common.done' }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(
      expect.objectContaining({ ids: ['m'] }),
      [mat, expect.objectContaining({ book: 'Mark', chapter: 10, fromVerse: 9 })],
      [mat],
    ));
    await waitFor(() => expect(mockToastInfo).toHaveBeenCalledWith('careWord.chain.keptApart'));
  });

  it('keeps the editor when his own topic is removed on another device while he changes a place of it', () => {
    mockRouteId = 'my-topic';
    mockOwnTopics = [{ id: 'my-topic', name: 'Моя тема', createdAt: '2026-11-01T00:00:00Z' }];
    mockOwn = [{ ids: ['m'], ref: mat, createdAt: '2026-11-01T00:00:00Z' }];
    const { rerender } = render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.chain.edit' }));
    fireEvent.change(screen.getByLabelText('careWord.own.fieldLabel'), { target: { value: 'Мк 10:9' } });
    mockOwnTopics = [];
    mockOwn = [];
    rerender(<WordForOccasionSituationPage />);
    expect(screen.getByText('careWord.chain.goneWhileEditing')).toBeInTheDocument();
    expect(screen.getByLabelText('careWord.own.fieldLabel')).toHaveValue('Мк 10:9');
  });
});

describe('word for the occasion — a topic of his own that goes while a window is open on it', () => {
  beforeEach(() => {
    mockRouteId = 'own-1';
    mockOwnTopics = [{ id: 'own-1', name: 'Похороны в общине', createdAt: '2026-11-28T00:00:00Z' }];
    mockTopicsComplete = true;
    mockRemovedTopic = null;
    mockOwn = [];
    mockComplete = true;
    mockTexts = new Map();
  });
  const goneThere = (view: ReturnType<typeof render>, removedOnServer: boolean) => {
    mockOwnTopics = [];
    mockRemovedTopic = removedOnServer ? 'own-1' : null;
    view.rerender(<WordForOccasionSituationPage />);
  };
  const windows: [string, () => void, string][] = [
    ['the place being typed', () => {
      fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'careWord.own.add' }));
      fireEvent.change(screen.getByPlaceholderText('careWord.own.placeholder'), { target: { value: 'Иоанна 3:16' } });
    }, 'Иоанна 3:16'],
    ['the new name being typed', () => {
      fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.rename' }));
      fireEvent.change(screen.getByLabelText('careWord.ownTopic.nameLabel'), { target: { value: 'Погребение' } });
    }, 'Погребение'],
  ];

  it.each(windows)('keeps %s on the screen whatever happens to the list', (_name, type, words) => {
    const view = render(<WordForOccasionSituationPage />);
    type();
    goneThere(view, false);
    expect(screen.getByDisplayValue(words)).toBeInTheDocument();
    // Without the server's word that it was removed (the list read again, offline, a failed read), nothing says «removed».
    expect(screen.queryByText('careWord.ownTopic.goneWhileTyping')).toBeNull();
  });

  it.each(windows)('says the topic was removed only when the server says so, with %s still on the screen', (_name, type, words) => {
    const view = render(<WordForOccasionSituationPage />);
    type();
    goneThere(view, true);
    expect(screen.getByDisplayValue(words)).toBeInTheDocument();
    expect(screen.getByText('careWord.ownTopic.goneWhileTyping')).toBeInTheDocument();
  });

  it('refuses «Save» of the place typed into a removed topic, in words, and keeps the place', async () => {
    mockAdd.mockClear(); mockAddTo.mockClear();
    const view = render(<WordForOccasionSituationPage />);
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'careWord.own.add' }));
    fireEvent.change(screen.getByPlaceholderText('careWord.own.placeholder'), { target: { value: 'Иоанна 3:16' } });
    goneThere(view, true);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.own.save' }));
    expect(await screen.findByText('careWord.own.failed')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Иоанна 3:16')).toBeInTheDocument();
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('refuses «Save» of the new name of a removed topic, in words, and keeps the name', async () => {
    mockRenameTopic.mockClear();
    const view = render(<WordForOccasionSituationPage />);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.rename' }));
    fireEvent.change(screen.getByLabelText('careWord.ownTopic.nameLabel'), { target: { value: 'Погребение' } });
    goneThere(view, true);
    fireEvent.click(screen.getByRole('button', { name: 'careWord.ownTopic.save' }));
    expect(await screen.findByText('careWord.ownTopic.renameFailed')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Погребение')).toBeInTheDocument();
    expect(mockRenameTopic).not.toHaveBeenCalled();
  });

  it('never holds the topic of another address', () => {
    const view = render(<WordForOccasionSituationPage />);
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'careWord.own.add' }));
    fireEvent.change(screen.getByPlaceholderText('careWord.own.placeholder'), { target: { value: 'Иоанна 3:16' } });
    mockRouteId = 'own-2';
    mockOwnTopics = [];
    view.rerender(<WordForOccasionSituationPage />);
    expect(screen.queryByRole('heading', { name: 'Похороны в общине' })).toBeNull();
  });
});
