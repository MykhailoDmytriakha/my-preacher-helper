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
import { resetWordSensesForTests } from '@/components/bible/wordPick/wordSenses';
import { LONG_PRESS_MS } from '@/hooks/useLongPress';
import { askWordSense } from '@/services/bibleWordSense.service';
import { verseWords, type BookText } from '@/utils/bibleText';
import { forgetLoadedCrossRefs } from '@/utils/crossReferences';

jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataDocument: () => ({ data: null, loading: true, commit: jest.fn(), status: null, recoveryIdentity: {} }),
}));
// jsdom lays nothing out: which word a press is on is told to it. The look-up itself is covered with the marks.
jest.mock('@/components/bible/marks/verseWordDom', () => ({
  ...jest.requireActual('@/components/bible/marks/verseWordDom'),
  wordPressedAt: jest.fn(),
}));

jest.mock('@/services/bibleWordSense.service', () => ({ askWordSense: jest.fn() }));
const askSense = jest.mocked(askWordSense);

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
  resetWordSensesForTests();
  foundOrder.resetForTests();
  // The model's answer is on its way until a test gives one.
  askSense.mockReset().mockReturnValue(new Promise(() => undefined));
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
const ITSELF = ['2 Chronicles 31:4', 'Nehemiah 3:20', '2 Corinthians 5:9', 'Titus 2:14', 'Revelation 3:19'];
/** The search of «ревностный» opened beside the text, its verses there. */
async function findZealous() {
  const bar = await takeWords();
  press('ревностный');
  await userEvent.click(searchButton(bar));
  const list = await screen.findByRole('navigation', { name: '«ревностный»' });
  await waitFor(() => expect(rows(list)).toHaveLength(79), { timeout: 20000 });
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
    expect(rows(list)).toHaveLength(79);
    expect(byBooks).toHaveAttribute('aria-pressed', 'true');
    // The list is the same one: the switch just pressed keeps the keyboard.
    expect(byBooks).toHaveFocus();
    expect(foundOrder.read()).toEqual({ by: 'books' });
    await userEvent.click(ordersOf(list).getByRole('button', { name: 'bible.wordPick.orders.meaning' }));
    expect(rows(list).slice(0, 5)).toEqual(ITSELF);
  }, 40000);

  const zealForGod = ({ others }: Parameters<typeof askWordSense>[0]) => {
    const at = (places: string[]) => places.map((one) => others.findIndex((other) => other.place === one));
    return { sense: 'усердный для добра', same: at(['Откр 3:19', 'Ин 2:17']), other: at(['Чис 5:14']), close: ['усердие', 'энтузиазм'] };
  };

  it('what the word means here orders the list; a close word is searched when pressed', async () => {
    let give: (answer: Awaited<ReturnType<typeof askWordSense>>) => void = () => undefined;
    askSense.mockImplementation(() => new Promise((resolve) => { give = resolve; }));
    const list = await findZealous();
    // What is found by form and root does not wait for the answer.
    await within(list).findByText('bible.wordPick.asking');
    const question = askSense.mock.calls[0][0];
    expect({ word: question.word, place: question.place }).toEqual({ word: 'ревностный', place: 'Тит 2:14' });
    await act(async () => { give(zealForGod(question)); });
    await waitFor(() => expect(rows(list).slice(0, 3)).toEqual(['John 2:17', 'Titus 2:14', 'Revelation 3:19']));
    expect(rows(list)[78]).toBe('Numbers 5:14');
    expect(within(list).getByText('усердный для добра')).toBeInTheDocument();
    // A word this Bible does not have is not offered.
    expect(leadOf(list).queryByRole('button', { name: /энтузиазм/ })).toBeNull();
    const close = leadOf(list).getByRole('button', { name: /^усердие\s?\d/ });
    expect(close).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(close);
    await waitFor(() => expect(rows(list).length).toBeGreaterThan(79));
    expect(leadOf(list).getByRole('button', { name: /^усердие\s?\d/ })).toHaveAttribute('aria-pressed', 'true');
    expect(rows(list).slice(0, 3)).toEqual(['John 2:17', 'Titus 2:14', 'Revelation 3:19']);
    expect(askSense).toHaveBeenCalledTimes(1);
  }, 40000);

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
    askSense.mockResolvedValueOnce({ sense: 'усердный для добра', same: [], other: [], close: [] });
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
    await waitFor(() => expect(rows(both)).toHaveLength(79));
    expect(opened).not.toHaveBeenCalled();
  }, 40000);

  it('a phone opens the list at once, over the verse', async () => {
    screenWidth = 390;
    const bar = await takeWords();
    press('ревностный');
    await userEvent.click(searchButton(bar));
    const sheet = await screen.findByRole('dialog', { name: '«ревностный»' });
    await waitFor(() => expect(rows(sheet)).toHaveLength(79), { timeout: 20000 });
    expect(opened).not.toHaveBeenCalled();
  }, 40000);

  // Codex review, 2026-12-20: the sheet showed the nearest first, and ‹ › went by the books.
  it('on a phone ‹ › go as the list goes, from its first verse', async () => {
    screenWidth = 390;
    const bar = await takeWords();
    press('ревностный');
    await userEvent.click(searchButton(bar));
    const sheet = await screen.findByRole('dialog', { name: '«ревностный»' });
    await waitFor(() => expect(rows(sheet)).toHaveLength(79), { timeout: 20000 });
    await userEvent.keyboard('{Escape}');
    const next = await screen.findByRole('button', { name: 'bible.found.next' });
    expect(screen.getByRole('button', { name: 'bible.found.previous' })).toBeDisabled();
    await userEvent.click(next);
    await waitFor(() => expect(opened).toHaveBeenCalledWith('2-chronicles', expect.objectContaining({ chapter: 31, verse: 4 })));
  }, 40000);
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
