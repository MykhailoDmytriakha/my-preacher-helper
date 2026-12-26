import { ReaderShell } from '../../../test-utils/reader-shell';
import { act, fireEvent, render as renderUI, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { BibleBookReader } from '@/components/bible/BibleBookReader';
import { resetCrossReferencePrefsForTests, saveCrossReferencePrefs } from '@/components/bible/crossReferencePrefs';
import { wordPressedAt } from '@/components/bible/marks/verseWordDom';
import { readPlaceTrail, resetPlaceTrailForTests } from '@/components/bible/placeTrailStore';
import { closeFound } from '@/components/bible/search/foundInBible';
import { foundOrder } from '@/components/bible/search/foundOrder';
import { takeableWords } from '@/components/bible/wordPick/useWordPick';
import { resetThoughtsForTests } from '@/components/bible/search/thoughts';
import { resetWordSensesForTests } from '@/components/bible/wordPick/wordSenses';
import { LONG_PRESS_MS } from '@/hooks/useLongPress';
import { fetchBibleThought } from '@/services/bibleThought.service';
import { askWordSense } from '@/services/bibleWordSense.service';
import { resetSearchIndexesForTests } from '@/utils/bibleSearch/searchIndexStore';
import { verseWords, type BookText } from '@/utils/bibleText';
import { forgetLoadedCrossRefs } from '@/utils/crossReferences';

/** The person's documents, in memory: what he writes is there for every screen that reads the collection. */
const mockKept = { rows: [] as { resource: { collection: string; id: string }; value: unknown; deleting: boolean }[], listeners: new Set<() => void>(), state: { complete: true, documents: [] as unknown[] }, refuses: false };
const mockKeep = (rows: typeof mockKept.rows) => { mockKept.rows = rows; mockKept.state = { complete: true, documents: rows }; mockKept.listeners.forEach((listener) => listener()); };
jest.mock('@/data-engine/react.client', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  const write = async (change: () => void) => { if (mockKept.refuses) throw new Error('the device refused'); change(); };
  return {
    ...jest.requireActual('@/data-engine/react.client'),
    useDataDocument: () => ({ data: null, loading: true, commit: jest.fn(), status: null, recoveryIdentity: {} }),
    useDataCollection: (collection: string | null) => {
      const state = useSyncExternalStore((listener: () => void) => { mockKept.listeners.add(listener); return () => { mockKept.listeners.delete(listener); }; }, () => mockKept.state);
      return { state: collection === 'bibleOwnWords' ? state : null, loading: false };
    },
    useDocumentActions: () => ({
      captureActionTime: () => undefined,
      create: (resource: { collection: string; id: string }, value: unknown) => write(() => mockKeep([...mockKept.rows, { resource, value, deleting: false }])),
      remove: ({ id }: { id: string }) => write(() => mockKeep(mockKept.rows.filter((row) => row.resource.id !== id))),
    }),
  };
});
jest.mock('@/providers/AuthProvider', () => ({ ...jest.requireActual('@/providers/AuthProvider'), useAuth: () => ({ user: { uid: 'owner' } }) }));
// jsdom lays nothing out: which word a press is on is told to it. The look-up itself is covered with the marks.
jest.mock('@/components/bible/marks/verseWordDom', () => ({
  ...jest.requireActual('@/components/bible/marks/verseWordDom'),
  wordPressedAt: jest.fn(),
}));

jest.mock('idb-keyval', () => ({ ...jest.requireActual('idb-keyval'), entries: jest.fn(async () => []), setMany: jest.fn(async () => undefined) }));
jest.mock('@/services/bibleWordSense.service', () => ({ askWordSense: jest.fn(), fetchSensesSince: jest.fn(async () => ({ senses: [], next: null })) }));
jest.mock('@/services/bibleThought.service', () => ({ fetchBibleThought: jest.fn() }));
const askSense = jest.mocked(askWordSense);
const askThought = jest.mocked(fetchBibleThought);

/*
 * «Найти слово» in the menu of a verse (the owner's canvas «От стиха к слову», the third way, 2026-12-19), through the real
 * reader, menu and search over the real Synodal text: Titus 2:14, «народ особенный, ревностный к добрым делам».
 */
const publicFile = (path: string) => JSON.parse(readFileSync(join(__dirname, '../../../public', path), 'utf8'));
const titus: BookText = publicFile('bible-text/rst/v1/titus.json');
const printed = verseWords(titus.chapters[1][13]).split(/\s+/);
const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body, clone() { return this; }, headers: new Headers({ 'content-type': 'application/json' }) });

type Lit = { ranges: Range[] };
const highlights = new Map<string, Lit>();
const litWords = (name: string) => (highlights.get(name)?.ranges ?? []).map((range) => range.toString());
/** The words taken, each lit in its own colour: in the order they were taken. */
const takenWords = () => [0, 1, 2, 3, 4].flatMap((tone) => litWords(`bible-word-taken-${tone}`));
let screenWidth = 1280;
const opened = jest.fn();

beforeEach(() => {
  screenWidth = 1280;
  opened.mockReset();
  highlights.clear();
  Object.defineProperty(window, 'CSS', { configurable: true, value: { highlights, escape: (text: string) => text, supports: () => false } });
  Object.defineProperty(window, 'Highlight', { configurable: true, value: class { ranges: Range[]; constructor(...ranges: Range[]) { this.ranges = ranges; } add(range: Range) { this.ranges.push(range); } delete(range: Range) { this.ranges = this.ranges.filter((one) => one !== range); } } });
  window.matchMedia = jest.fn((query: string) => {
    const from = /\(min-width: (\d+)px\)/.exec(query);
    return { matches: from ? screenWidth >= Number(from[1]) : false, media: query, onchange: null, addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn() };
  }) as unknown as typeof window.matchMedia;
  window.history.replaceState(null, '');
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetCrossReferencePrefsForTests();
  saveCrossReferencePrefs({ show: false });
  resetPlaceTrailForTests();
  forgetLoadedCrossRefs();
  closeFound();
  mockKeep([]);
  mockKept.refuses = false;
  resetWordSensesForTests();
  foundOrder.resetForTests();
  // The model's answer is on its way until a test gives one.
  askSense.mockReset().mockReturnValue(new Promise(() => undefined));
  askThought.mockReset().mockReturnValue(new Promise(() => undefined));
  resetThoughtsForTests();
  global.fetch = jest.fn(async (url: string) => answer(publicFile(url.slice(1)))) as unknown as typeof fetch;
  Element.prototype.scrollIntoView = jest.fn();
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
});
afterAll(() => { closeFound(); });

const verseText = (key: string) => document.querySelector(`[data-verse="${key}"] [data-verse-text]`) as HTMLElement;
/** One pointer event at a point of the page. */
function point(target: EventTarget, type: string, pointerType: string, x = 40) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 40, button: 0 });
  Object.defineProperties(event, { pointerType: { value: pointerType }, pointerId: { value: 1 }, isPrimary: { value: true } });
  fireEvent(target as Element, event);
}
function press(word: string, pointerType: 'touch' | 'pen' = 'touch', verse = '2:14') {
  const index = verse === '2:14' ? printed.findIndex((one) => one.startsWith(word)) : 0;
  jest.mocked(wordPressedAt).mockReturnValue({ verse, index });
  for (const type of ['pointerdown', 'pointerup']) point(verseText(verse), type, pointerType);
}
async function takeWords({ keyboard = false } = {}) {
  renderUI(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId="Titus" initialPlace={{ chapter: 2, verse: 14 }} onOpenBook={opened} />, { wrapper: ReaderShell });
  await waitFor(() => expect(verseText('2:14')).toBeInTheDocument());
  if (keyboard) {
    (document.querySelector('[data-verse="2:14"] > [data-verse-menu]') as HTMLElement).focus();
    await userEvent.keyboard('{Enter}');
  } else fireEvent.contextMenu(verseText('2:14'), { clientX: 200, clientY: 300 });
  await userEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'bible.wordPick.take' }));
  return screen.findByRole('region', { name: 'bible.wordPick.group' });
}
const searchButton = (bar: HTMLElement) => within(bar).getByRole('button', { name: /^bible\.wordPick\.search/ });
const rows = (list: HTMLElement) => Array.from(list.querySelectorAll('[data-found-row]')).map((row) => row.getAttribute('data-found-row'));
/**
 * The parts of the list over its verses. A button is looked for in its part, not in the list: a query by role works out the name of
 * every verse drawn, a hundred long buttons, and on the test server that took the minute a test has.
 */
const part = (selector: string) => (list: HTMLElement) => within(list.querySelector(selector) as HTMLElement);
const wordsOf = part('[data-found-words]');
const ordersOf = part('[role="group"]');
const leadOf = part('[data-found-lead]');
const ZEAL_VERSES = 83; // Includes the four forms of «ревнования» in Numbers 5.
const ITSELF = ['2 Chronicles 31:4', 'Nehemiah 3:20', '2 Corinthians 5:9', 'Titus 2:14', 'Revelation 3:19'];
/** The search of «ревностный» opened beside the text, its verses there. */
async function findZealous() {
  const bar = await takeWords();
  press('ревностный');
  await userEvent.click(searchButton(bar));
  const list = await screen.findByRole('navigation', { name: '«ревностный»' });
  await waitFor(() => expect(rows(list)).toHaveLength(ZEAL_VERSES), { timeout: 20000 });
  return list;
}

describe('words of a verse taken for a search', () => {
  it('the menu opens the verse for its words: those a press takes are dotted, a press takes one and lets it go', async () => {
    const bar = await takeWords();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.querySelector('[data-verse="2:14"]')).toHaveAttribute('data-verse-words');
    expect(litWords('bible-word-can')).toContain('ревностный');
    // A joining word is not offered, and a word is lit without its comma.
    expect(litWords('bible-word-can')).not.toContain('к');
    expect(litWords('bible-word-can')).toContain('особенный');
    expect(searchButton(bar)).toBeDisabled();

    press('ревностный');
    expect(takenWords()).toEqual(['ревностный']);
    expect(bar).toHaveTextContent('«ревностный»');
    expect(searchButton(bar)).toBeEnabled();
    press('ревностный');
    expect(takenWords()).toEqual([]);
  });

  it('a Pencil presses words as a finger does; a press on another verse or on a joining word takes nothing', async () => {
    await takeWords();
    press('ревностный', 'pen');
    expect(takenWords()).toEqual(['ревностный']);
    press('к');
    press('', 'touch', '2:15');
    expect(takenWords()).toEqual(['ревностный']);
  });

  it('while words are taken the text opens no menu and chooses no verses; Escape lets it all go', async () => {
    await takeWords();
    fireEvent.contextMenu(verseText('2:14'), { clientX: 200, clientY: 300 });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.querySelector('[data-verse-chosen]')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'bible.wordPick.group' })).toBeNull();
    expect(document.querySelector('[data-verse-words]')).toBeNull();
    expect(highlights.has('bible-word-can')).toBe(false);
    fireEvent.contextMenu(verseText('2:14'), { clientX: 200, clientY: 300 });
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  // Codex review, 2026-12-19: the neighbour verse was chosen and its menu opened over the words.
  it('a Pencil held on a verse meanwhile chooses nothing and opens no menu', async () => {
    await takeWords();
    press('ревностный');
    jest.mocked(wordPressedAt).mockReturnValue({ verse: '2:15', index: 0 });
    point(verseText('2:15'), 'pointerdown', 'pen');
    await act(async () => { await new Promise((done) => setTimeout(done, LONG_PRESS_MS + 60)); });
    point(verseText('2:15'), 'pointerup', 'pen');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.querySelector('[data-verse-chosen]')).toBeNull();
    expect(takenWords()).toEqual(['ревностный']);
  });

  it('a press drawn away and back takes nothing, and a lift outside the text leaves the next press its own', async () => {
    await takeWords();
    jest.mocked(wordPressedAt).mockReturnValue({ verse: '2:14', index: printed.findIndex((one) => one.startsWith('ревностный')) });
    point(verseText('2:14'), 'pointerdown', 'mouse');
    point(verseText('2:14'), 'pointermove', 'mouse', 90);
    point(verseText('2:14'), 'pointermove', 'mouse', 40);
    point(verseText('2:14'), 'pointerup', 'mouse');
    expect(takenWords()).toEqual([]);
    point(verseText('2:14'), 'pointerdown', 'mouse');
    point(document.body, 'pointerup', 'mouse', 400);
    press('ревностный');
    expect(takenWords()).toEqual(['ревностный']);
  });

  it('opened from the keyboard, the words are the next thing to press; closed, the verse has the focus again', async () => {
    const bar = await takeWords({ keyboard: true });
    expect(within(bar).getByRole('button', { name: 'Который' })).toHaveFocus();
    await userEvent.click(within(bar).getByRole('button', { name: 'ревностный' }));
    expect(takenWords()).toEqual(['ревностный']);
    await userEvent.click(within(bar).getByRole('button', { name: 'bible.wordPick.close' }));
    await waitFor(() => expect(document.querySelector('[data-verse="2:14"] > [data-verse-menu]')).toHaveFocus());
  });

  it('several words: each has its own light, and the bar says how many verses have them all', async () => {
    const bar = await takeWords();
    press('ревностный');
    press('делам');
    expect(litWords('bible-word-taken-0')).toEqual(['ревностный']);
    expect(litWords('bible-word-taken-1')).toEqual(['делам']);
    expect(await within(bar).findByText('bible.wordPick.togetherFirst', undefined, { timeout: 20000 })).toBeInTheDocument();
    // Let go, the first word gives its colour to the next one: the list will show them so.
    press('ревностный');
    expect(litWords('bible-word-taken-0')).toEqual(['делам']);
  }, 40000);

  it('the search stands beside the text as one list, the word itself first, and the reading stays at the verse', async () => {
    const bar = await takeWords();
    press('ревностный');
    const before = readPlaceTrail();
    await userEvent.click(searchButton(bar));
    const list = await screen.findByRole('navigation', { name: '«ревностный»' });
    await waitFor(() => expect(rows(list).slice(0, 5)).toEqual(ITSELF), { timeout: 20000 });
    expect(within(list).queryByText('bible.found.back')).toBeNull();
    expect(document.querySelector('[data-verse="2:14"]')).toHaveAttribute('data-found', 'at');
    expect(opened).not.toHaveBeenCalled();
    expect(readPlaceTrail()).toEqual(before);
    expect(screen.queryByRole('region', { name: 'bible.wordPick.group' })).toBeNull();
  }, 40000);

  // The owner, 2026-12-20: «нужен вариант поиска по порядку как в Библии, по книгам, или по смыслу».
  it('the person chooses the order, by meaning or by the books, and the next search keeps it', async () => {
    const list = await findZealous();
    const byBooks = ordersOf(list).getByRole('button', { name: 'bible.wordPick.orders.books' });
    await userEvent.click(byBooks);
    expect(rows(list).slice(0, 3)).toEqual(['Exodus 20:5', 'Exodus 34:14', 'Numbers 5:14']);
    expect(rows(list)).toHaveLength(ZEAL_VERSES);
    expect(rows(list)).toEqual(expect.arrayContaining([15, 18, 25, 29].map(verse => 'Numbers 5:' + verse)));
    expect(byBooks).toHaveAttribute('aria-pressed', 'true');
    // The list is the same one: the switch just pressed keeps the keyboard.
    expect(byBooks).toHaveFocus();
    expect(foundOrder.read()).toEqual({ by: 'books' });
    await userEvent.click(ordersOf(list).getByRole('button', { name: 'bible.wordPick.orders.meaning' }));
    expect(rows(list).slice(0, 5)).toEqual(ITSELF);
  }, 40000);

  const told = ({ bible, verse, term, others }: Parameters<typeof askWordSense>[0]) => ({ bible, verse, term, sense: 'усердный для добра', same: [] as string[], other: [] as string[], close: [] as string[], asked: others.length, at: 1 });
  const zealForGod = (question: Parameters<typeof askWordSense>[0]) => ({ ...told(question), same: ['Revelation 3:19', 'John 2:17'], other: ['Numbers 5:14'], close: ['усердие', 'энтузиазм'] });

  it('what the word means here orders the list; a close word is searched when pressed', async () => {
    let give: (answer: Awaited<ReturnType<typeof askWordSense>>) => void = () => undefined;
    askSense.mockImplementation(() => new Promise((resolve) => { give = resolve; }));
    const list = await findZealous();
    // What is found by form and root does not wait for the answer.
    await within(list).findByText('bible.wordPick.asking');
    const question = askSense.mock.calls[0][0];
    expect({ shown: question.shown, verse: question.verse }).toEqual({ shown: 'ревностный', verse: 'Titus 2:14' });
    await act(async () => { give(zealForGod(question)); });
    await waitFor(() => expect(rows(list).slice(0, 3)).toEqual(['John 2:17', 'Titus 2:14', 'Revelation 3:19']));
    expect(rows(list).at(-1)).toBe('Numbers 5:14');
    expect(within(list).getByText('усердный для добра')).toBeInTheDocument();
    // A word this Bible does not have is not offered.
    expect(leadOf(list).queryByRole('button', { name: /энтузиазм/ })).toBeNull();
    const close = leadOf(list).getByRole('button', { name: /^усердие\s?\d/ });
    expect(close).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(close);
    await waitFor(() => expect(rows(list).length).toBeGreaterThan(ZEAL_VERSES));
    expect(leadOf(list).getByRole('button', { name: /^усердие\s?\d/ })).toHaveAttribute('aria-pressed', 'true');
    expect(rows(list).slice(0, 3)).toEqual(['John 2:17', 'Titus 2:14', 'Revelation 3:19']);
    expect(askSense).toHaveBeenCalledTimes(1);
  }, 40000);

  // The owner, 2026-12-20: «не могу перезапустить поиск… чтобы проверить или добавить какие-то новые, или я бы хотел сам иметь возможность добавлять слова».
  describe('more close words, by «+» after the last of them', () => {
    const openPlus = async (list: HTMLElement) => userEvent.click(await waitFor(() => leadOf(list).getByRole('button', { name: 'bible.wordPick.near.add' })));
    const field = (list: HTMLElement) => leadOf(list).getByRole('textbox', { name: 'bible.wordPick.near.own' });
    const names = (list: HTMLElement) => leadOf(list).getAllByRole('button', { pressed: undefined }).filter((one) => one.hasAttribute('aria-pressed')).map((one) => `${one.textContent}${one.getAttribute('aria-pressed') === 'true' ? ' on' : ''}`);
    const zealousTold = async () => {
      askSense.mockImplementation(async (question) => zealForGod(question));
      const list = await findZealous();
      await within(list).findByText('усердный для добра');
      return list;
    };

    it('his own word is kept and searched at once, and stands after the others; removed, it is gone with its verses', async () => {
      const list = await zealousTold();
      await openPlus(list);
      expect(field(list)).toHaveFocus();
      await userEvent.type(field(list), 'Старание{Enter}');
      await waitFor(() => expect(names(list)).toEqual([expect.stringMatching(/^\+усердие\d+$/), expect.stringMatching(/^✓старание\d+ on$/)]));
      expect(rows(list).length).toBeGreaterThan(ZEAL_VERSES);
      expect(mockKept.rows.map((row) => row.value)).toEqual([expect.objectContaining({ userId: 'owner', bible: 'rst', verse: 'Titus 2:14', term: 'ревностный', word: 'старание' })]);
      // Added, the field has done its work; the keyboard stays at «+».
      expect(leadOf(list).queryByRole('textbox')).toBeNull();
      expect(leadOf(list).getByRole('button', { name: 'bible.wordPick.near.add' })).toHaveFocus();
      // The model's words are everyone's: only his own is removed.
      await userEvent.click(leadOf(list).getByRole('button', { name: 'bible.wordPick.drop' }));
      await waitFor(() => expect(rows(list)).toHaveLength(ZEAL_VERSES));
      await waitFor(() => expect(mockKept.rows.map(row => row.value)).toEqual([
        expect.objectContaining({ removedKey: expect.any(String), verse: 'Titus 2:14' }),
      ]));
      expect(mockKept.rows[0].value).not.toHaveProperty('word');
      expect(leadOf(list).queryByRole('button', { name: 'bible.wordPick.drop' })).toBeNull();
      expect(askSense).toHaveBeenCalledTimes(1);
    }, 40000);

    it('several words dictated at once are taken each; one this Bible lacks stays in the field with its reason', async () => {
      const list = await zealousTold();
      await openPlus(list);
      await userEvent.type(field(list), 'старание и энтузиазм, ревность{Enter}');
      await within(list).findByText('bible.wordPick.near.absent');
      expect(within(list).getByText('bible.wordPick.near.covered')).toBeInTheDocument();
      expect(within(list).queryByText('bible.wordPick.near.short')).toBeNull();
      expect(field(list)).toHaveValue('энтузиазм ревность');
      await waitFor(() => expect(names(list)).toHaveLength(2));
      expect(mockKept.rows).toHaveLength(1);
      // A word that stands there already is only switched on: nothing is kept twice.
      await userEvent.clear(field(list));
      await userEvent.type(field(list), 'усердием{Enter}');
      await waitFor(() => expect(names(list)).toEqual([expect.stringMatching(/^✓усердие\d+ on$/), expect.stringMatching(/^✓старание\d+ on$/)]));
      expect(mockKept.rows).toHaveLength(1);
    }, 40000);

    it('asked once more, the model adds words and takes none away, his own among them; nothing new is said', async () => {
      const list = await zealousTold();
      await openPlus(list);
      await userEvent.type(field(list), 'старание{Enter}');
      await waitFor(() => expect(names(list)).toHaveLength(2));
      askSense.mockImplementationOnce(async (question) => ({ ...zealForGod(question), sense: 'горячий к добру', close: ['стремление'], at: 2 }));
      await openPlus(list);
      await userEvent.click(leadOf(list).getByRole('button', { name: 'bible.wordPick.near.ask' }));
      await within(list).findByText('горячий к добру');
      expect(askSense.mock.calls[1][0]).toMatchObject({ again: { verse: 'Titus 2:14', term: 'ревностный' } });
      await waitFor(() => expect(names(list).map((name) => name.replace(/\d+/, ''))).toEqual(['+усердие', '+стремление', '✓старание on']));
      expect(within(list).queryByText('bible.wordPick.near.nothing')).toBeNull();
      askSense.mockImplementationOnce(async (question) => ({ ...zealForGod(question), close: ['усердие'], at: 3 }));
      await openPlus(list);
      await userEvent.click(leadOf(list).getByRole('button', { name: 'bible.wordPick.near.ask' }));
      await within(list).findByText('bible.wordPick.near.nothing');
      expect(names(list)).toHaveLength(3);
    }, 40000);

    it('a dozen of the model\'s words do not push the verses down: six, what is searched, and the rest by a press', async () => {
      const dozen = ['усердный', 'попечение', 'тщательный', 'пламенный', 'скорый', 'искать', 'бодрствовать', 'подвизаться', 'томиться', 'алкать'];
      askSense.mockImplementation(async (question) => ({ ...zealForGod(question), close: dozen }));
      const list = await findZealous();
      await waitFor(() => expect(names(list)).toHaveLength(6));
      await openPlus(list);
      await userEvent.type(field(list), 'алкать{Enter}');
      await waitFor(() => expect(names(list)).toHaveLength(7));
      expect(names(list)[6]).toMatch(/^✓алкать\d+ on$/);
      await userEvent.click(leadOf(list).getByRole('button', { name: 'bible.wordPick.near.more' }));
      expect(names(list).map((name) => name.replace(/[^а-я]/g, ''))).toEqual(dozen);
      expect(leadOf(list).queryByRole('button', { name: 'bible.wordPick.near.more' })).toBeNull();
    }, 40000);

    it('written before the whole Bible is here, the word waits in the field, said so, and is taken when it comes', async () => {
      mockKeep([{ resource: { collection: 'bibleOwnWords', id: 'kept' }, value: { userId: 'owner', bible: 'rst', verse: 'Titus 2:14', term: 'ревностный', word: 'старание' }, deleting: false }]);
      const served = global.fetch as jest.Mock;
      let arrive: () => void = () => undefined;
      const late = new Promise<void>((resolve) => { arrive = resolve; });
      global.fetch = jest.fn(async (url: string) => { if (/jude\.json/.test(url)) await late; return served(url); }) as unknown as typeof fetch;
      resetSearchIndexesForTests();
      const bar = await takeWords();
      press('ревностный');
      await userEvent.click(searchButton(bar));
      const list = await screen.findByRole('navigation', { name: '«ревностный»' });
      await openPlus(list);
      await userEvent.type(field(list), 'усердие{Enter}');
      await within(list).findByText('bible.wordPick.near.waits');
      expect(field(list)).toHaveValue('усердие');
      await act(async () => { arrive(); });
      await waitFor(() => expect(mockKept.rows).toHaveLength(2), { timeout: 20000 });
      expect(leadOf(list).queryByRole('textbox')).toBeNull();
    }, 40000);

    it('without the model\'s answer his word can still be added; a word that was not kept is said', async () => {
      askSense.mockRejectedValue(new Error('no network'));
      const list = await findZealous();
      await openPlus(list);
      mockKept.refuses = true;
      await userEvent.type(field(list), 'старание{Enter}');
      await within(list).findByText('bible.wordPick.near.failed');
      // The word is in the field again: nothing is typed twice.
      expect(field(list)).toHaveValue('старание');
      mockKept.refuses = false;
      await userEvent.type(field(list), '{Enter}');
      await waitFor(() => expect(names(list)).toEqual([expect.stringMatching(/^✓старание\d+ on$/)]));
    }, 40000);
  });

  it('a sense that comes while the person reads further down waits until he is back at the top', async () => {
    let give: (answer: Awaited<ReturnType<typeof askWordSense>>) => void = () => undefined;
    askSense.mockImplementation(() => new Promise((resolve) => { give = resolve; }));
    const list = await findZealous();
    await within(list).findByText('bible.wordPick.asking');
    const scroller = within(list).getByRole('list');
    scroller.scrollTop = 600;
    fireEvent.scroll(scroller);
    await act(async () => { give(zealForGod(askSense.mock.calls[0][0])); });
    expect(rows(list).slice(0, 5)).toEqual(ITSELF);
    // Nor does what stands over the first verse grow and push the verses he reads.
    expect(within(list).queryByText('усердный для добра')).toBeNull();
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    expect(within(list).getByText('усердный для добра')).toBeInTheDocument();
    expect(rows(list).slice(0, 3)).toEqual(['John 2:17', 'Titus 2:14', 'Revelation 3:19']);
  }, 40000);

  it('a sense that did not come is said, the verses stay, and asking again brings it', async () => {
    askSense.mockRejectedValueOnce(new Error('no network'));
    const list = await findZealous();
    const again = await waitFor(() => leadOf(list).getByRole('button', { name: 'bible.wordPick.again' }), { timeout: 20000 });
    expect(rows(list).slice(0, 5)).toEqual(ITSELF);
    askSense.mockImplementationOnce(async (question) => told(question));
    await userEvent.click(again);
    await within(list).findByText('усердный для добра');
    expect(leadOf(list).queryByRole('button', { name: 'bible.wordPick.again' })).toBeNull();
  }, 40000);

  it('another word of the verse joins in the list: the verses with both stand first, and a press lets a word go', async () => {
    const list = await findZealous();
    await userEvent.click(wordsOf(list).getByRole('button', { name: 'bible.wordPick.addWord' }));
    const deeds = wordsOf(list).getAllByRole('button', { name: 'bible.wordPick.add' }).find((button) => button.textContent === 'делам');
    await userEvent.click(deeds as HTMLElement);
    const both = await screen.findByRole('navigation', { name: '«ревностный делам»' });
    await waitFor(() => expect(rows(both)[0]).toBe('Titus 2:14'));
    // Each word has its own line under it.
    const lines = Array.from(both.querySelectorAll('[data-found-row="Titus 2:14"] .underline')).map((node) => [node.textContent, /decoration-(amber|sky)-500/.exec(node.className)?.[1]]);
    expect(lines).toEqual([['ревностный', 'amber'], ['делам', 'sky']]);
    await userEvent.click(wordsOf(both).getAllByRole('button', { name: 'bible.wordPick.drop' })[1]);
    await waitFor(() => expect(rows(both)).toHaveLength(ZEAL_VERSES));
    expect(opened).not.toHaveBeenCalled();
  }, 40000);

  it('a phone opens the list at once, over the verse', async () => {
    screenWidth = 390;
    const bar = await takeWords();
    press('ревностный');
    await userEvent.click(searchButton(bar));
    const sheet = await screen.findByRole('dialog', { name: '«ревностный»' });
    await waitFor(() => expect(rows(sheet)).toHaveLength(ZEAL_VERSES), { timeout: 20000 });
    expect(opened).not.toHaveBeenCalled();
  }, 40000);

  // Codex review, 2026-12-20: the sheet showed the nearest first, and ‹ › went by the books.
  it('on a phone ‹ › go as the list goes, from its first verse', async () => {
    screenWidth = 390;
    const bar = await takeWords();
    press('ревностный');
    await userEvent.click(searchButton(bar));
    const sheet = await screen.findByRole('dialog', { name: '«ревностный»' });
    await waitFor(() => expect(rows(sheet)).toHaveLength(ZEAL_VERSES), { timeout: 20000 });
    await userEvent.keyboard('{Escape}');
    const next = await screen.findByRole('button', { name: 'bible.found.next' });
    expect(screen.getByRole('button', { name: 'bible.found.previous' })).toBeDisabled();
    await userEvent.click(next);
    await waitFor(() => expect(opened).toHaveBeenCalledWith('2-chronicles', expect.objectContaining({ chapter: 31, verse: 4 })));
  }, 40000);

  // The owner, 2026-12-20: «а в историю этот поиск не вошёл, а думаю, что должен был быть в истории».
  describe('in the search history', () => {
    // Found by their labels: a query by role over the page works out the name of every verse drawn.
    const region = () => document.querySelector<HTMLElement>('section[aria-label="bible.search.history"]') as HTMLElement;
    const lines = () => Array.from(region().querySelectorAll('li')).map((row) => row.textContent);
    const openHistory = async () => {
      await userEvent.click(document.querySelector('button[aria-label="bible.search.openSearch"]') as HTMLElement);
      await waitFor(() => expect(region()).toBeInTheDocument(), { timeout: 20000 });
      return region();
    };

    it('stands with its verse and its count, one row while words are added and let go in the list', async () => {
      const list = await findZealous();
      await openHistory();
      await waitFor(() => expect(lines()).toEqual([expect.stringMatching(/^ревностный.*2:14.*bible\.search\.verses/)]), { timeout: 20000 });
      await userEvent.keyboard('{Escape}');
      await userEvent.click(wordsOf(list).getByRole('button', { name: 'bible.wordPick.addWord' }));
      await userEvent.click(wordsOf(list).getAllByRole('button', { name: 'bible.wordPick.add' }).find((button) => button.textContent === 'делам') as HTMLElement);
      await openHistory();
      await waitFor(() => expect(lines()).toEqual([expect.stringMatching(/^ревностныйделам.*2:14/)]));
    }, 60000);

    it('pressed, it brings the same words back beside the verse they were taken from, with the close words asked for', async () => {
      askSense.mockImplementation(async (question) => ({ bible: question.bible, verse: question.verse, term: question.term, sense: 'с', same: [], other: [], close: ['усердие'], asked: question.others.length, at: 1 }));
      const list = await findZealous();
      const close = await waitFor(() => leadOf(list).getByRole('button', { name: /^усердие\s?\d/ }));
      await userEvent.click(close);
      await waitFor(() => expect(rows(list).length).toBeGreaterThan(ZEAL_VERSES));
      const found = rows(list).length;
      await userEvent.click(within(list.firstElementChild as HTMLElement).getByRole('button', { name: 'bible.found.close' }));
      expect(screen.queryByRole('navigation', { name: '«ревностный»' })).toBeNull();
      const history = await openHistory();
      await userEvent.click(history.querySelector('li button') as HTMLElement);
      const again = await screen.findByRole('navigation', { name: '«ревностный»' });
      await waitFor(() => expect(rows(again)).toHaveLength(found), { timeout: 20000 });
      expect(wordsOf(again).getByText('ревностный')).toBeInTheDocument();
      expect(document.querySelector('[data-verse="2:14"]')).toHaveAttribute('data-found', 'at');
    }, 60000);
  });
});

describe('the words a verse offers', () => {
  it.each([
    ['rst' as const, 'Итак <i>будь</i> ревностен и покайся.', ['итак', 'будь', 'ревностен', 'покайся']],
    ['ubio' as const, 'Будь же ревний і покайся!', ['будь', 'ревний', 'покайся']],
    ['kjv' as const, 'be zealous therefore, and repent.', ['zealous', 'therefore', 'and', 'repent']],
    // Joined by hyphens: the longest part is what is searched, and what is lit and shown.
    ['kjv' as const, 'and Sarai his daughter-in-law, his', ['and', 'sarai', 'his', 'daughter', 'his']],
  ])('%s: «%s»', (bible, raw, terms) => {
    expect(takeableWords(raw, '3:19', bible).map((word) => word.term)).toEqual(terms);
  });
});

// The owner, 2026-12-25: «сам спасется, но так, как бы из огня» stood three hundredth beside «головня из огня».
it('several words are searched by what they say together: those verses first, though they have none of the words', async () => {
  askThought.mockResolvedValue({ thought: 'Бог очищает людей для добра.', shades: [{ says: 'Очищенный народ', places: ['Ephesians 2:10', 'Titus 2:14'] }], ideas: [{ name: 'Ревность', words: ['ревностный', 'усердный'] }], sets: [] });
  const bar = await takeWords();
  press('ревностный');
  press('делам');
  await userEvent.click(searchButton(bar));
  const list = await screen.findByRole('navigation', { name: '«ревностный делам»' });
  expect(await within(list).findByText('Бог очищает людей для добра.', {}, { timeout: 20000 })).toBeInTheDocument();
  expect(rows(list).slice(0, 2)).toEqual(['Titus 2:14', 'Ephesians 2:10']);
  expect(askThought.mock.calls).toEqual([[expect.objectContaining({ bible: 'rst', phrase: 'ревностный делам', found: ['Titus 2:14'] }), 'owner']]);
  expect(within(list).getByText(/^bible\.wordPick\.thoughtFirst/)).toBeInTheDocument();
}, 30000);

it('one word is asked its sense, not a thought', async () => {
  await findZealous();
  expect(askSense).toHaveBeenCalled();
  expect(askThought).not.toHaveBeenCalled();
}, 30000);
