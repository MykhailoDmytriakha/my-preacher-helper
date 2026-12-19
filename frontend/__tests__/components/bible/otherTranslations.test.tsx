import { ReaderShell } from '../../../test-utils/reader-shell';
import { act, fireEvent, render as renderUI, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { BibleBookReader } from '@/components/bible/BibleBookReader';
import { resetCrossReferencePrefsForTests, saveCrossReferencePrefs } from '@/components/bible/crossReferencePrefs';
import { resetPlaceTrailForTests } from '@/components/bible/placeTrailStore';
import { LONG_PRESS_MS } from '@/hooks/useLongPress';
import { fetchBookText, verseWords, type BookText } from '@/utils/bibleText';
import { forgetLoadedCrossRefs } from '@/utils/crossReferences';
import { verseCopyText } from '@/utils/verseCopy';

import type { BibleId } from '@/utils/bibles';

jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataDocument: () => ({ data: null, loading: true, commit: jest.fn(), status: null, recoveryIdentity: {} }),
}));
jest.mock('sonner', () => ({ toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() }) }));
jest.mock('@/utils/bibleText', () => ({
  ...jest.requireActual('@/utils/bibleText'),
  fetchBookText: jest.fn(),
}));

const render = (ui: React.ReactNode) => renderUI(ui, { wrapper: ReaderShell });

/*
 * «Переводы» in the menu of a verse: the same place in the other Bibles of the app, through the real reader and the real
 * menu. The test's interface speaks English, so King James is the interface's own Bible (its quote is unmarked) and the
 * Ohienko Bible is marked with its short name; the mock answers a key with the key.
 */
const publicFile = (path: string) => JSON.parse(readFileSync(join(__dirname, '../../../public', path), 'utf8'));
const bookOf = (bible: BibleId, slug: string): BookText => publicFile(`bible-text/${bible}/v1/${slug}.json`);
const ruth = { rst: bookOf('rst', 'ruth'), ubio: bookOf('ubio', 'ruth'), kjv: bookOf('kjv', 'ruth') };
const psalms = { rst: bookOf('rst', 'psalms'), ubio: bookOf('ubio', 'psalms'), kjv: bookOf('kjv', 'psalms') };
const wordsIn = (book: BookText, chapter: number, verse: number) => verseWords(book.chapters[chapter - 1][verse - 1]);

const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body, clone() { return this; }, headers: new Headers({ 'content-type': 'application/json' }) });
let writeText: jest.Mock;
let failing: BibleId[];

beforeEach(() => {
  window.matchMedia = jest.fn((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  window.history.replaceState(null, '');
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetCrossReferencePrefsForTests();
  saveCrossReferencePrefs({ show: false });
  resetPlaceTrailForTests();
  forgetLoadedCrossRefs();
  global.fetch = jest.fn(async (url: string) => answer(publicFile(url.slice(1)))) as unknown as typeof fetch;
  failing = [];
  const real = jest.requireActual('@/utils/bibleText').fetchBookText as typeof fetchBookText;
  jest.mocked(fetchBookText).mockReset().mockImplementation((book, bible, options) => (
    failing.includes(bible) ? Promise.reject(new Error('offline')) : real(book, bible, options)
  ));
  Element.prototype.scrollIntoView = jest.fn();
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
  writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
});

const row = (key: string) => document.querySelector(`[data-verse="${key}"]`) as HTMLElement;
const verseText = (key: string) => document.querySelector(`[data-verse="${key}"] [data-verse-text]`) as HTMLElement;
const renderBook = async (bookId: 'Ruth' | 'Psalms', place: { chapter: number; verse: number }, key: string) => {
  render(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId={bookId} initialPlace={place} onOpenBook={jest.fn()} />);
  await waitFor(() => expect(row(key)).toBeInTheDocument());
};
const menuItem = (name: string) => within(screen.getByRole('menu')).getByRole('menuitem', { name });
const openMenu = (key: string) => fireEvent.contextMenu(verseText(key), { clientX: 200, clientY: 300 });
const openTranslations = async () => {
  await userEvent.click(menuItem('bible.copy.translations'));
  return screen.findByRole('dialog', { name: 'bible.otherTranslations.title' });
};

function pointer(target: Element, type: 'pointerdown' | 'pointerup') {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 0 });
  Object.defineProperties(event, { pointerType: { value: 'touch' }, pointerId: { value: 1 } });
  fireEvent(target, event);
}
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
async function hold(target: Element) {
  pointer(target, 'pointerdown');
  await wait(LONG_PRESS_MS + 30);
  pointer(target, 'pointerup');
  await wait(460);
}
const chosenKeys = () => Array.from(document.querySelectorAll('[data-verse-chosen]')).map((node) => node.getAttribute('data-verse'));

describe('«Переводы» in the verse menu', () => {
  it('is a row of the menu of one verse and of the verses chosen, and opens exactly the two other Bibles', async () => {
    await renderBook('Ruth', { chapter: 1, verse: 16 }, '1:16');
    openMenu('1:16');
    expect(screen.getByRole('menu', { name: 'bible.copy.menu' })).toBeInTheDocument();
    const dialog = await openTranslations();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(within(dialog).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual([
      'bible.translations.ubio.name · Рут 1:16',
      'bible.translations.kjv.name · Ruth 1:16',
    ]);
    expect(await within(within(dialog).getByTestId('translation-kjv')).findByText(wordsIn(ruth.kjv, 1, 16))).toBeInTheDocument();
    expect(within(dialog).getByTestId('translation-ubio')).toHaveTextContent(wordsIn(ruth.ubio, 1, 16));
    // The verse's own words in the Bible being read stand under the title.
    expect(within(dialog).getByText(wordsIn(ruth.rst, 1, 16))).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();

    await hold(verseText('1:16'));
    await userEvent.keyboard('{Escape}');
    await userEvent.click(verseText('1:17'));
    openMenu('1:17');
    expect(screen.getByRole('menu', { name: 'bible.copy.chosenMenu' })).toBeInTheDocument();
    expect(menuItem('bible.copy.translations')).toBeInTheDocument();
  });

  it('shows a place numbered differently in the other Bible: Synodal Ps 22:1 is Ps 23:1 in the King James', async () => {
    await renderBook('Psalms', { chapter: 22, verse: 1 }, '22:1');
    openMenu('22:1');
    const dialog = await openTranslations();
    const kjv = within(dialog).getByTestId('translation-kjv');
    expect(kjv).toHaveTextContent('bible.translations.kjv.name · Ps 23:1');
    expect(await within(kjv).findByText(wordsIn(psalms.kjv, 23, 1))).toBeInTheDocument();
    expect(kjv).not.toHaveTextContent(wordsIn(psalms.kjv, 22, 1));
    expect(within(dialog).getByTestId('translation-ubio')).toHaveTextContent('bible.translations.ubio.name · Пс 22:1');
  });

  it('takes all verses chosen, gaps included, and the choice stays when the window closes', async () => {
    await renderBook('Ruth', { chapter: 1, verse: 16 }, '1:16');
    await hold(verseText('1:16'));
    await userEvent.keyboard('{Escape}');
    await userEvent.click(verseText('1:18'));
    openMenu('1:18');
    const dialog = await openTranslations();
    const kjv = within(dialog).getByTestId('translation-kjv');
    expect(kjv).toHaveTextContent('bible.translations.kjv.name · Ruth 1:16, 18');
    await waitFor(() => expect(kjv).toHaveTextContent(wordsIn(ruth.kjv, 1, 18)));
    expect(kjv).toHaveTextContent(wordsIn(ruth.kjv, 1, 16));
    expect(kjv).not.toHaveTextContent(wordsIn(ruth.kjv, 1, 17));
    expect(kjv.querySelectorAll('sup')).toHaveLength(2);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chosenKeys()).toEqual(['1:16', '1:18']);
  });

  it('reads in the Bible’s order the verses pressed in another, each under its number in every Bible', async () => {
    await renderBook('Ruth', { chapter: 1, verse: 16 }, '1:16');
    await hold(verseText('1:18'));
    await userEvent.keyboard('{Escape}');
    await userEvent.click(verseText('1:16'));
    openMenu('1:16');
    const dialog = await openTranslations();
    const own = within(dialog).getByText(wordsIn(ruth.rst, 1, 16)).closest('p');
    expect(own).toHaveTextContent(`16${wordsIn(ruth.rst, 1, 16)} 18${wordsIn(ruth.rst, 1, 18)}`);
    const kjv = within(dialog).getByTestId('translation-kjv');
    await waitFor(() => expect(kjv).toHaveTextContent(`16${wordsIn(ruth.kjv, 1, 16)} 18${wordsIn(ruth.kjv, 1, 18)}`));
  });

  it('copies the other Bible’s quote with its own place and mark', async () => {
    await renderBook('Ruth', { chapter: 1, verse: 16 }, '1:16');
    openMenu('1:16');
    const dialog = await openTranslations();
    const ubio = within(dialog).getByTestId('translation-ubio');
    await within(ubio).findByText(wordsIn(ruth.ubio, 1, 16));
    await userEvent.click(within(ubio).getByRole('button', { name: 'bible.copy.copyVerse' }));
    expect(writeText).toHaveBeenCalledWith(verseCopyText([{ chapter: 1, verse: 16, words: wordsIn(ruth.ubio, 1, 16) }], 'quote', { book: 'Рут', mark: 'bible.translations.ubio.short' }));
    const kjv = within(dialog).getByTestId('translation-kjv');
    await userEvent.click(within(kjv).getByRole('button', { name: 'bible.copy.copyVerse' }));
    expect(writeText).toHaveBeenLastCalledWith(verseCopyText([{ chapter: 1, verse: 16, words: wordsIn(ruth.kjv, 1, 16) }], 'quote', { book: 'Ruth' }));
  });

  it('says so when one text did not come, and shows the other all the same', async () => {
    failing = ['kjv'];
    await renderBook('Ruth', { chapter: 1, verse: 16 }, '1:16');
    openMenu('1:16');
    const dialog = await openTranslations();
    expect(await within(within(dialog).getByTestId('translation-kjv')).findByText('bible.placeTextFailed')).toBeInTheDocument();
    expect(await within(within(dialog).getByTestId('translation-ubio')).findByText(wordsIn(ruth.ubio, 1, 16))).toBeInTheDocument();
  });
});
