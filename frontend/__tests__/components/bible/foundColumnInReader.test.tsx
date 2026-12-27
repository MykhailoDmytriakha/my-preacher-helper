import { ReaderShell } from '../../../test-utils/reader-shell';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';

import { tellDividerHeld } from '@/components/bible/beside/frame';
import { BibleBookReader } from '@/components/bible/BibleBookReader';
import { arriveOnTrail, resetPlaceTrailForTests } from '@/components/bible/placeTrailStore';
import { closeFound, showFound } from '@/components/bible/search/foundInBible';
import { bookIdFromSlug } from '@/utils/bibleText';

// The words with what they name: «← Ruth 1:4» is told from another place.
const mockT = (key: string, options?: Record<string, unknown>) => (options && 'place' in options ? `${key} ${String(options.place)}` : key);
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT, i18n: { language: 'en', changeLanguage: jest.fn() } }) }));

// The reader's marks keep one form of the data engine per book; these tests mount no engine.
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataDocument: () => ({ data: null, loading: true, commit: jest.fn(), status: null, recoveryIdentity: {} }),
}));

/*
 * BUG-20261219-found-column-jumps (the owner's iPad): «поиск иногда прыгает не на то место» — the found verses beside the
 * text, on the real texts. «моавитянка» is found in Ruth and in other books.
 */
const publicFile = (path: string) => JSON.parse(readFileSync(join(__dirname, '../../../public', path), 'utf8'));
const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body, clone() { return this; }, headers: new Headers({ 'content-type': 'application/json' }) });

const ROW = 40;
const LIST = 100;
const INSET = 16;
const realRect = Element.prototype.getBoundingClientRect;
const realInto = Element.prototype.scrollIntoView;
const realHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

const pane = () => document.querySelector<HTMLElement>('[data-reader-panes] article')?.parentElement as HTMLElement;
const list = () => document.querySelector<HTMLElement>('[data-found-panel] ol') as HTMLElement;
const row = (key: string) => document.querySelector<HTMLElement>(`[data-found-row="${key}"]`) as HTMLElement;
const keys = () => Array.from(document.querySelectorAll<HTMLElement>('[data-found-row]')).map((one) => one.dataset.foundRow ?? '');
const current = () => document.querySelector<HTMLElement>('[data-found-row][aria-current]')?.dataset.foundRow;

beforeEach(() => {
  window.matchMedia = jest.fn((query: string) => ({
    matches: Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? Infinity) <= 1200, media: query, onchange: null,
    addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  window.history.replaceState(null, '');
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetPlaceTrailForTests();
  closeFound();
  global.fetch = jest.fn(async (url: string) => answer(publicFile(url.slice(1)))) as unknown as typeof fetch;
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;

  // What jsdom does not lay out: the verses one under another in the pane, the found rows in a list three rows tall.
  const box = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 200, width: 200, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  const verses = () => Array.from(document.querySelectorAll<HTMLElement>('[data-verse]'));
  const verseTop = (verse: HTMLElement) => verses().indexOf(verse) * ROW;
  Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.matches('[data-found-panel] ol')) return box(0, LIST);
    const item = this.closest('[data-found-panel] li');
    if (item) return box(Array.from(list().children).indexOf(item) * ROW - list().scrollTop, ROW);
    if (this.matches('[data-verse]')) return box(verseTop(this) - pane().scrollTop, ROW);
    const inside = this.matches('section[data-chapter]') ? Array.from(this.querySelectorAll<HTMLElement>('[data-verse]')) : [];
    if (inside.length) return box(verseTop(inside[0]) - pane().scrollTop, inside.length * ROW);
    return realRect.call(this);
  };
  Element.prototype.scrollIntoView = function (this: HTMLElement) {
    pane().scrollTop += this.getBoundingClientRect().top - INSET;
  };
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get(this: HTMLElement) { return this.tagName === 'OL' ? LIST : 0; } });
});

afterEach(() => {
  Element.prototype.getBoundingClientRect = realRect;
  Element.prototype.scrollIntoView = realInto;
  if (realHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', realHeight);
});

/** The page's way with books: each is a reader of its own (`app/(pages)/(private)/bible/page.tsx`). */
function BiblePage({ book: first, place: start }: { book: string; place: { chapter: number; verse: number } }) {
  const [at, setAt] = useState({ book: first, place: start });
  return (
    <BibleBookReader key={at.book} bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId={at.book} initialPlace={at.place}
      onOpenBook={(slug, place) => {
        // A new history entry, as a book opened is: the place kept with the old one is not this book's.
        window.history.pushState(null, '');
        setAt({ book: bookIdFromSlug(slug) ?? slug, place: { chapter: place?.chapter ?? 1, verse: place?.verse ?? 1 } });
      }} />
  );
}

const openFound = async () => {
  render(<BiblePage book="Ruth" place={{ chapter: 1, verse: 4 }} />, { wrapper: ReaderShell });
  act(() => showFound({ bible: 'rst', line: 'моавитянка', asWords: false }));
  await screen.findByRole('navigation', { name: '«моавитянка»' });
  await waitFor(() => expect(keys().length).toBeGreaterThan(4), { timeout: 15000 });
  await waitFor(() => expect(document.querySelector('[data-verse="1:4"]')).toBeInTheDocument());
};

/** The person's finger throws the text; the browser reports where it went. */
const glide = (by: number) => {
  pane().scrollTop += by;
  act(() => { pane().dispatchEvent(new Event('scroll')); });
};

describe('the found verses beside the text, as a person presses them', () => {
  it('a verse pressed in another book keeps the list where the person scrolled it: the row stays under the finger', async () => {
    await openFound();
    const other = keys().find((key) => !key.startsWith('Ruth ')) as string;
    const inList = Array.from(list().children).indexOf(row(other).closest('li') as Element);
    // Scrolled so that the row stands second in sight — neither at the list's start nor in its middle.
    const scrolled = Math.max(0, inList * ROW - 47);
    list().scrollTop = scrolled;
    fireEvent.scroll(list());
    const was = list();
    const stood = row(other).getBoundingClientRect().top;

    fireEvent.click(row(other));
    await waitFor(() => expect(list()).not.toBe(was));
    // Before the book is there as after: no other place is shown on the way.
    expect(list().scrollTop).toBe(scrolled);
    await waitFor(() => expect(current()).toBe(other), { timeout: 15000 });
    expect(row(other).getBoundingClientRect().top).toBe(stood);
  }, 30000);

  it('a book entered at its third found verse never counts from its first on the way', async () => {
    await openFound();
    const other = keys().find((key) => !key.startsWith('Ruth ')) as string;
    fireEvent.click(row(other));
    await waitFor(() => expect(current()).toBe(other), { timeout: 15000 });
    const third = keys().filter((key) => key.startsWith('Ruth '))[2];
    const was = list();
    const counted: string[] = [];
    const watch = new MutationObserver(() => { if (list() && list() !== was) counted.push(current() ?? 'none yet'); });
    watch.observe(document.body, { childList: true, subtree: true, attributes: true });
    fireEvent.click(row(third));
    await waitFor(() => expect(current()).toBe(third), { timeout: 15000 });
    watch.disconnect();
    expect([...new Set(counted)].filter((key) => key !== 'none yet')).toEqual([third]);
  }, 30000);

  // The owner, 2026-12-19: «когда клацаешь, почему-то всё прыгает туда-сюда». Painted frames of one press, before: the notice
  // of a loading text pushed the row down 100 px, the minimap left and the text's pane took its width, the place left the line.
  it('everything around the text keeps its room while another book opens', async () => {
    await openFound();
    const other = keys().find((key) => !key.startsWith('Ruth ')) as string;
    const reader = document.querySelector('[data-reader-panes]') as HTMLElement;
    const parts = (of: Element | null | undefined) => Array.from(of?.children ?? []).filter((part) => part.tagName !== 'DIV' || part.childElementCount > 0).map((part) => part.tagName);
    const stood = { reader: parts(reader), row: parts(pane().parentElement) };
    expect(stood.row).toEqual(['NAV', 'DIV', 'ASIDE']);
    const frame = document.querySelector('aside')?.className ?? '';
    // The next book's text is held on its way, to look at what shows meanwhile.
    let arrives: (() => void) | undefined;
    const onItsWay = new Promise<void>((resolve) => { arrives = resolve; });
    const read = global.fetch;
    global.fetch = jest.fn(async (url: string) => { if (url.includes('/bible-text/')) await onItsWay; return read(url); }) as unknown as typeof fetch;

    fireEvent.click(row(other));
    const notice = await screen.findByText('bible.loading');
    const opening = document.querySelector('[data-reader-panes]') as HTMLElement;
    expect(opening).not.toBe(reader);
    // The notice stands where the text will, in its own pane; the list, the pane and the minimap's frame are all in their places.
    expect(parts(opening)).toEqual(stood.reader);
    expect(parts(notice.parentElement?.parentElement)).toEqual(stood.row);
    expect(document.querySelector('aside')?.className).toContain(frame);
    // The place keeps its room in the line, unsaid until the text is there; the way back already names the verse left.
    expect(opening.querySelector('header .invisible')?.textContent).toBe(other.split(' ').pop());
    const wayBack = () => screen.getByRole('button', { name: /^bible\.backToLabel/ }).textContent;
    expect(wayBack()).toMatch(/Ruth 1:4$/);

    await act(async () => { arrives?.(); });
    await waitFor(() => expect(current()).toBe(other), { timeout: 15000 });
    expect(parts(document.querySelector('[data-reader-panes]'))).toEqual(stood.reader);
    expect(document.querySelector('header .invisible')).toBeNull();
    expect(wayBack()).toMatch(/Ruth 1:4$/);
  }, 30000);

  // Codex review: the second press was lost, and the book opened at the first one's verse.
  it('a second verse pressed while its book is still on its way is where the text opens', async () => {
    await openFound();
    const other = keys().find((key) => !key.startsWith('Ruth ')) as string;
    fireEvent.click(row(other));
    await waitFor(() => expect(current()).toBe(other), { timeout: 15000 });
    const [first, , third] = keys().filter((key) => key.startsWith('Ruth '));
    let arrives: (() => void) | undefined;
    const onItsWay = new Promise<void>((resolve) => { arrives = resolve; });
    const read = global.fetch;
    global.fetch = jest.fn(async (url: string) => { if (url.includes('/bible-text/')) await onItsWay; return read(url); }) as unknown as typeof fetch;
    fireEvent.click(row(first));
    await screen.findByText('bible.loading');
    fireEvent.click(row(third));
    // Asked for, not yet stood at: the list counts from no verse.
    expect(current()).toBeUndefined();
    await act(async () => { arrives?.(); });
    await waitFor(() => expect(current()).toBe(third), { timeout: 15000 });
    expect(Math.round(document.querySelector(`[data-verse="${third.replace('Ruth ', '')}"]`)?.getBoundingClientRect().top ?? NaN)).toBe(INSET);
  }, 30000);

  // Codex review: a link that recovers marks opens the book its own way, and the press waiting there was never made.
  it('a verse pressed while a recovery link opens the book is where the text goes', async () => {
    let arrives: (() => void) | undefined;
    const onItsWay = new Promise<void>((resolve) => { arrives = resolve; });
    const read = global.fetch;
    showFound({ bible: 'rst', line: 'моавитянка', asWords: false });
    // The search's books come; the reader's own text is held: the first read of Ruth with the column already full.
    let hold = false;
    global.fetch = jest.fn(async (url: string) => { if (hold && url.includes('/bible-text/')) await onItsWay; return read(url); }) as unknown as typeof fetch;
    const first = render(<BiblePage book="John" place={{ chapter: 1, verse: 1 }} />, { wrapper: ReaderShell });
    await waitFor(() => expect(keys().length).toBeGreaterThan(4), { timeout: 15000 });
    first.unmount();
    hold = true;
    render(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId="Ruth" initialPlace={null} decideMarksOnArrival onOpenBook={jest.fn()} />, { wrapper: ReaderShell });
    await screen.findByText('bible.loading');
    const third = keys().filter((key) => key.startsWith('Ruth '))[2];
    fireEvent.click(row(third));
    await act(async () => { arrives?.(); });
    await waitFor(() => expect(current()).toBe(third), { timeout: 15000 });
  }, 30000);

  // Codex review: opened from a note, the way back named a verse of the trail until the text came, then the note.
  it('a book opened from another screen names no way back of its own guess while it opens', async () => {
    arriveOnTrail({ book: 'John', chapter: 1, verse: 1, bible: 'rst' });
    arriveOnTrail({ book: 'John', chapter: 3, verse: 16, bible: 'rst' });
    let arrives: (() => void) | undefined;
    const onItsWay = new Promise<void>((resolve) => { arrives = resolve; });
    const read = global.fetch;
    global.fetch = jest.fn(async (url: string) => { if (url.includes('/bible-text/')) await onItsWay; return read(url); }) as unknown as typeof fetch;
    render(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId="Ruth" initialPlace={{ chapter: 1, verse: 4 }} cameFrom="/studies/n1" onOpenBook={jest.fn()} />, { wrapper: ReaderShell });
    await screen.findByText('bible.loading');
    expect(screen.queryByRole('button', { name: /John 3:16/ })).not.toBeInTheDocument();
    await act(async () => { arrives?.(); });
    await waitFor(() => expect(screen.getByRole('button', { name: /^bible\.backToLabel/ }).textContent).toMatch(/bible\.wayBack/), { timeout: 15000 });
  }, 30000);

  it('the text still gliding from the person\'s throw does not carry the verse pressed away; their next touch does', async () => {
    await openFound();
    const [, , third] = keys().filter((key) => key.startsWith('Ruth '));
    const place = third.replace('Ruth ', '');
    const standsAt = () => Math.round(document.querySelector(`[data-verse="${place}"]`)?.getBoundingClientRect().top ?? NaN);
    act(() => { pane().dispatchEvent(new Event('touchstart')); pane().dispatchEvent(new Event('touchmove')); });
    glide(300);
    glide(200);

    fireEvent.click(row(third));
    expect(standsAt()).toBe(INSET);
    // The glide goes on from where the jump put the text, as Chrome's and the iPad's do.
    for (const step of [52, 51, 48, 44, 40]) glide(step);
    expect(standsAt()).toBe(INSET);
    expect(current()).toBe(third);

    act(() => { pane().dispatchEvent(new Event('touchstart')); });
    glide(5 * ROW);
    expect(standsAt()).toBe(INSET - 5 * ROW);
  }, 30000);

  // Measured on an open fold and a phone's bar: the page itself scrolls there, and the press is a touch on it too.
  it('the touch of the press itself does not end the throw', async () => {
    await openFound();
    const [, , third] = keys().filter((key) => key.startsWith('Ruth '));
    const standsAt = () => Math.round(document.querySelector(`[data-verse="${third.replace('Ruth ', '')}"]`)?.getBoundingClientRect().top ?? NaN);
    act(() => { pane().dispatchEvent(new Event('touchstart')); pane().dispatchEvent(new Event('touchmove')); });
    glide(300);
    act(() => { pane().dispatchEvent(new Event('pointerdown')); pane().dispatchEvent(new Event('touchstart')); });
    fireEvent.click(row(third));
    for (const step of [52, 48, 40]) glide(step);
    expect(standsAt()).toBe(INSET);
  }, 30000);

  // The iPad's Safari glides on ahead of what the page was told; the first new width then took the text back to the older place.
  it('the divider taken while the text glides stops it there, and the verse seen is the place (BUG-20261227-divider-takes-gliding-text-back)', async () => {
    await openFound();
    const placeSaid = () => screen.getAllByRole('button').map((button) => button.textContent ?? '').find((text) => /^\d+:\d+$/.test(text));
    act(() => { pane().dispatchEvent(new Event('touchstart')); pane().dispatchEvent(new Event('touchmove')); });
    glide(3 * ROW);
    const told = placeSaid();
    // On by itself, with no report to the page yet, and the page kept busy meanwhile. The clock is the test's own: how long a
    // slow machine takes between two lines is not what is asked here.
    const clock = jest.spyOn(performance, 'now').mockReturnValue(performance.now() + 1500);
    pane().scrollTop += 6 * ROW;
    let free = () => true;
    act(() => { free = tellDividerHeld(window); });
    // The width waits until the text stands: made at once, it would be laid out at the older place.
    expect(free()).toBe(false);
    await waitFor(() => expect(free()).toBe(true));
    await waitFor(() => expect(placeSaid()).not.toBe(told));
    const seen = Array.from(document.querySelectorAll<HTMLElement>('[data-verse]')).find((one) => one.getBoundingClientRect().bottom > INSET + 4);
    expect(placeSaid()).toBe(seen?.dataset.verse);
    clock.mockRestore();
  }, 30000);

  // Codex review: any recent scroll armed the rule, a wheel's too, and find in page was pulled back.
  it('a text scrolled by a wheel before the press is no throw: the next move of the page is let be', async () => {
    await openFound();
    const [, , third] = keys().filter((key) => key.startsWith('Ruth '));
    const standsAt = () => Math.round(document.querySelector(`[data-verse="${third.replace('Ruth ', '')}"]`)?.getBoundingClientRect().top ?? NaN);
    act(() => { pane().dispatchEvent(new Event('wheel')); });
    glide(120);
    fireEvent.click(row(third));
    expect(standsAt()).toBe(INSET);
    glide(5 * ROW);
    expect(standsAt()).toBe(INSET - 5 * ROW);
  }, 30000);

  it('a text at rest when the verse was pressed answers the first move of the page, as before', async () => {
    await openFound();
    const [, , third] = keys().filter((key) => key.startsWith('Ruth '));
    const standsAt = () => Math.round(document.querySelector(`[data-verse="${third.replace('Ruth ', '')}"]`)?.getBoundingClientRect().top ?? NaN);
    fireEvent.click(row(third));
    expect(standsAt()).toBe(INSET);
    // No throw before it and no touch: find in page, a reader's software.
    glide(5 * ROW);
    expect(standsAt()).toBe(INSET - 5 * ROW);
  }, 30000);

  // The owner, 2026-12-26: «я скроллю вверх-вниз, контекст смотрю, и потом понимаю, я искал 14:10» — the marks followed the reading.
  it('the verse chosen stays framed in the list and filled in the text while the person reads around it, until another is chosen', async () => {
    await openFound();
    const chosen = () => Array.from(document.querySelectorAll<HTMLElement>('[data-found-chosen]')).map((one) => one.dataset.foundRow);
    const filled = () => Array.from(document.querySelectorAll<HTMLElement>('[data-found="at"]')).map((one) => `Ruth ${one.dataset.verse}`);
    const [first, second, third] = keys().filter((key) => key.startsWith('Ruth '));
    expect([chosen(), filled()]).toEqual([[], []]);

    fireEvent.click(row(second));
    expect([chosen(), filled()]).toEqual([[second], [second]]);
    expect(row(second).className).toMatch(/ring-amber-500/);
    act(() => { pane().dispatchEvent(new Event('touchstart')); });
    glide(40 * ROW);
    await waitFor(() => expect(current()).not.toBe(second));
    expect([chosen(), filled()]).toEqual([[second], [second]]);
    glide(-60 * ROW);
    await waitFor(() => expect(current()).toBe(first));
    expect([chosen(), filled()]).toEqual([[second], [second]]);

    fireEvent.click(row(third));
    expect([chosen(), filled()]).toEqual([[third], [third]]);

    // In another book too: the row pressed is framed at once, and Ruth's verse no more.
    const other = keys().find((key) => !key.startsWith('Ruth ')) as string;
    fireEvent.click(row(other));
    await waitFor(() => expect(current()).toBe(other), { timeout: 15000 });
    expect(chosen()).toEqual([other]);
    expect(document.querySelector<HTMLElement>('[data-found="at"]')?.dataset.verse).toBe(other.split(' ').pop());
  }, 30000);
});
