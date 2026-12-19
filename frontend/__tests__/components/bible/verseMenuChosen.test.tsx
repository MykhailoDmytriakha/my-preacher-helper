import { ReaderShell } from '../../../test-utils/reader-shell';
import { act, fireEvent, render as renderUI, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { BibleBookReader } from '@/components/bible/BibleBookReader';
import { resetCrossReferencePrefsForTests, saveCrossReferencePrefs } from '@/components/bible/crossReferencePrefs';
import { resetPlaceTrailForTests } from '@/components/bible/placeTrailStore';
import { LONG_PRESS_MS } from '@/hooks/useLongPress';
import { verseWords, type BookText } from '@/utils/bibleText';
import { forgetLoadedCrossRefs } from '@/utils/crossReferences';
import { verseCopyText, type CopyFormat } from '@/utils/verseCopy';

jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataDocument: () => ({ data: null, loading: true, commit: jest.fn(), status: null, recoveryIdentity: {} }),
}));
jest.mock('sonner', () => ({ toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn(), dismiss: jest.fn() }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'pastor', resolved: true }) }));
// The window of the word for the occasion is its own suite's; here only the place it is handed is looked at.
jest.mock('@/components/care/word/AddToOccasionDialog', () => ({
  ...jest.requireActual('@/components/care/word/AddToOccasionDialog'),
  AddToOccasionDialog: ({ place }: { place: unknown }) => <div data-testid="occasion-window">{JSON.stringify(place)}</div>,
}));

const render = (ui: React.ReactNode) => renderUI(ui, { wrapper: ReaderShell });

/*
 * The verse's menu and the menu of the verses chosen (the owner, 2026-12-14): the right button over verses chosen opens
 * the app's menu, not the browser's, and it acts on all of them — the place exact, a gap kept as a gap (Притч 16:21–22,
 * 24); copying as a quote or numbered, «На случай» and the bar's other doors; those that need verses in a row stand
 * greyed, with the reason, when the choice has a gap. On the real Synodal Proverbs.
 */
const publicFile = (path: string) => JSON.parse(readFileSync(join(__dirname, '../../../public', path), 'utf8'));
const proverbs: BookText = publicFile('bible-text/rst/v1/proverbs.json');
const words = (verse: number) => verseWords(proverbs.chapters[15][verse - 1]);
// The test's interface speaks English (jest.setup.js), so the Synodal Bible is marked with its short name.
const NAMES = { book: 'Притч', mark: 'bible.translations.rst.short' };
const copied = (format: CopyFormat, ...verses: number[]) => verseCopyText(verses.map((verse) => ({ chapter: 16, verse, words: words(verse) })), format, NAMES);

const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body, clone() { return this; }, headers: new Headers({ 'content-type': 'application/json' }) });
let writeText: jest.Mock;

beforeEach(() => {
  window.matchMedia = jest.fn((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  window.history.replaceState(null, '');
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetCrossReferencePrefsForTests();
  resetPlaceTrailForTests();
  forgetLoadedCrossRefs();
  saveCrossReferencePrefs({ show: false });
  global.fetch = jest.fn(async (url: string) => answer(publicFile(url.slice(1)))) as unknown as typeof fetch;
  Element.prototype.scrollIntoView = jest.fn();
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
  writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
});

const row = (verse: number) => document.querySelector(`[data-verse="16:${verse}"]`) as HTMLElement;
const verseText = (verse: number) => row(verse).querySelector('[data-verse-text]') as HTMLElement;
const renderProverbs = async () => {
  render(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId="Proverbs" initialPlace={{ chapter: 16, verse: 21 }} onOpenBook={jest.fn()} />);
  await waitFor(() => expect(row(24)).toBeInTheDocument());
};
function pointer(target: Element, type: 'pointerdown' | 'pointerup') {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 0 });
  Object.defineProperties(event, { pointerType: { value: 'touch' }, pointerId: { value: 1 } });
  fireEvent(target, event);
}
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
/** A finger held on a verse until its time has run, then lifted; then the moment in which a click is not a choice passes. */
async function hold(verse: number) {
  pointer(verseText(verse), 'pointerdown');
  await wait(LONG_PRESS_MS + 30);
  pointer(verseText(verse), 'pointerup');
  await wait(460);
}
/** Verses chosen as a hand chooses them: a hold on the first — its menu let go — then a press on each of the others. */
async function choose(first: number, ...more: number[]) {
  await hold(first);
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  for (const verse of more) await userEvent.click(verseText(verse));
}
/** The right button on a verse; whether the browser's own menu may come (the event not cancelled). */
const rightClick = (verse: number) => fireEvent.contextMenu(verseText(verse), { clientX: 200, clientY: 300 });
const item = (name: string) => within(screen.getByRole('menu')).getByRole('menuitem', { name });
const press = (element: HTMLElement) => fireEvent.click(element, { detail: 1 });
const chosenRows = () => Array.from(document.querySelectorAll('[data-verse-chosen]')).map((node) => node.getAttribute('data-verse'));

describe('the menu of one verse', () => {
  it('copies as a quote or numbered, and puts the verse into the word for the occasion', async () => {
    await renderProverbs();
    expect(rightClick(21)).toBe(false);
    const menu = screen.getByRole('menu', { name: 'bible.copy.menu' });
    expect(menu).toHaveAttribute('data-verse-menu-of', 'verse');
    press(item('bible.copy.copyNumbered'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(copied('numbered', 21)));
    expect(screen.queryByRole('menu')).toBeNull();

    rightClick(21);
    press(item('bible.copy.copyQuote'));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(copied('quote', 21)));

    rightClick(21);
    expect(item('bible.copy.several')).toBeInTheDocument();
    expect(item('careWord.door.action')).not.toHaveAttribute('aria-disabled');
    press(item('careWord.door.action'));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(JSON.parse(screen.getByTestId('occasion-window').textContent!)).toEqual({ bible: 'rst', book: 'Proverbs', chapter: 16, fromVerse: 21 });
  });
});

describe('the menu of the verses chosen', () => {
  it('the right button over verses chosen in a row opens the app’s menu for all of them, not the browser’s', async () => {
    await renderProverbs();
    await choose(21, 22);
    expect(rightClick(22)).toBe(false);
    const menu = screen.getByRole('menu', { name: 'bible.copy.chosenMenu' });
    expect(menu).toHaveAttribute('data-verse-menu-of', 'chosen');
    expect(menu.querySelector('[data-menu-place]')).toHaveTextContent(/^Притч 16:21–22$/);
    // What only a single verse has stays out; the choice can be let go from here, as by the bar's ✕.
    expect(within(menu).queryByRole('menuitem', { name: 'bible.copy.several' })).toBeNull();
    expect(item('bible.copy.clear')).toBeInTheDocument();
    for (const name of ['bible.copy.writeComment', 'bible.copy.writeParagraph', 'bible.copy.analyse', 'careWord.door.action']) {
      expect(item(name)).not.toHaveAttribute('aria-disabled');
    }
    // The verse pressed is not lit apart from the others: the menu is about all of them.
    expect(document.querySelector('[data-verse-held]')).toBeNull();

    press(item('bible.copy.copyQuote'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(copied('quote', 21, 22)));
    // As by the bar: copied, the choice is let go.
    await waitFor(() => expect(chosenRows()).toEqual([]));
  });

  it('«На случай» from the menu hands the window the passage, and the verses stay chosen under it', async () => {
    await renderProverbs();
    await choose(21, 22);
    rightClick(21);
    press(item('careWord.door.action'));
    expect(screen.queryByRole('menu')).toBeNull();
    const fromMenu = JSON.parse(screen.getByTestId('occasion-window').textContent!);
    expect(fromMenu).toEqual({ bible: 'rst', book: 'Proverbs', chapter: 16, fromVerse: 21, toVerse: 22 });
    expect(chosenRows()).toEqual(['16:21', '16:22']);
    // No bar of the verses chosen stands under the window (the owner, 2026-12-14: «убери это меню»).
    expect(screen.queryByRole('region', { name: /Притч/ })).toBeNull();
  });

  // A finger has no right button: a hold on a verse chosen opens the same menu (the owner, 2026-12-14: «проверь, что для
  // телефона и iPad будет похожее»).
  it('a hold on a verse chosen opens the same menu of all of them; a hold beside them takes the passage up to it first', async () => {
    await renderProverbs();
    await choose(21, 22, 24);
    await hold(22);
    expect(chosenRows()).toEqual(['16:21', '16:22', '16:24']);
    expect(screen.getByRole('menu', { name: 'bible.copy.chosenMenu' }).querySelector('[data-menu-place]')).toHaveTextContent(/^Притч 16:21–22, 24$/);
    expect(item('careWord.door.action')).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{Escape}');
    await hold(26);
    expect(chosenRows()).toEqual(['16:21', '16:22', '16:24', '16:25', '16:26']);
    expect(screen.getByRole('menu', { name: 'bible.copy.chosenMenu' }).querySelector('[data-menu-place]')).toHaveTextContent(/^Притч 16:21–22, 24–26$/);
  });

  it('verses with a gap: the exact place, copies without the verse left out, and the doors that need verses in a row greyed with the reason', async () => {
    await renderProverbs();
    await choose(21, 22, 24);
    expect(rightClick(24)).toBe(false);
    const menu = screen.getByRole('menu', { name: 'bible.copy.chosenMenu' });
    expect(menu.querySelector('[data-menu-place]')).toHaveTextContent(/^Притч 16:21–22, 24$/);

    press(item('bible.copy.copyQuote'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const quote = writeText.mock.calls[0][0] as string;
    expect(quote).toBe(copied('quote', 21, 22, 24));
    expect(quote.startsWith('Притч 16:21–22, 24 (bible.translations.rst.short): "')).toBe(true);
    expect(quote).toContain(' … ');
    expect(quote).not.toContain(words(23).slice(0, 20));

    await choose(21, 22, 24);
    rightClick(21);
    press(item('bible.copy.copyNumbered'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    const numbered = writeText.mock.calls[1][0] as string;
    expect(numbered).toBe(copied('numbered', 21, 22, 24));
    expect(numbered.split('\n').map((line) => line.split(' ')[0])).toEqual(['Притч', '21', '22', '…', '24']);

    await choose(21, 22, 24);
    rightClick(22);
    const note = within(screen.getByRole('menu')).getByText('bible.copy.onlyInRow');
    for (const name of ['bible.copy.writeComment', 'bible.copy.writeParagraph', 'bible.copy.analyse', 'careWord.door.action']) {
      expect(item(name)).toHaveAttribute('aria-disabled', 'true');
      expect(item(name)).toHaveAttribute('aria-describedby', note.id);
    }
    // A greyed door does nothing: the menu stays, no window, nothing filled into the gap.
    press(item('careWord.door.action'));
    press(item('bible.copy.analyse'));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.queryByTestId('occasion-window')).toBeNull();
    expect(chosenRows()).toEqual(['16:21', '16:22', '16:24']);
  });

  it('the right button on a verse outside the choice opens the menu of the choice and never lets it go', async () => {
    await renderProverbs();
    await choose(21, 22, 24);
    expect(rightClick(23)).toBe(false);
    expect(screen.getByRole('menu', { name: 'bible.copy.chosenMenu' }).querySelector('[data-menu-place]')).toHaveTextContent(/^Притч 16:21–22, 24$/);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(chosenRows()).toEqual(['16:21', '16:22', '16:24']);
  });

  it('“Clear selection” lets the choice go, as the bar’s ✕ did', async () => {
    await renderProverbs();
    await choose(21, 22);
    rightClick(22);
    press(item('bible.copy.clear'));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(chosenRows()).toEqual([]);
  });

  it('“Clear selection” is red, under a mouse and under a finger alike, and no other item is', async () => {
    await renderProverbs();
    await choose(21, 22);
    rightClick(22);
    // A deeper red on its light tint when pointed at or focused: red-600 on red-50 is under WCAG AA.
    expect(item('bible.copy.clear')).toHaveClass('text-red-600', 'dark:text-red-400', 'hover:text-red-700', 'focus-visible:text-red-700');
    expect(screen.getAllByRole('menuitem').filter((one) => one.className.includes('text-red-600'))).toHaveLength(1);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    pointer(verseText(21), 'pointerdown');
    await wait(LONG_PRESS_MS + 30);
    pointer(verseText(21), 'pointerup');
    expect(item('bible.copy.clear')).toHaveClass('text-red-600', 'active:bg-red-50', 'active:text-red-700');
  });

  it('verses chosen for an analysis keep their own bar: the right button there is still the browser’s', async () => {
    await renderProverbs();
    rightClick(21);
    press(item('analysis.verseMenu'));
    await userEvent.click(verseText(22));
    expect(chosenRows()).toEqual(['16:21', '16:22']);
    expect(rightClick(22)).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('the menu of the verses chosen keeps to the choice as it is', () => {
  it('a copy that answers late and lets the choice go takes its menu away with it', async () => {
    await renderProverbs();
    await choose(21, 22);
    let answer!: () => void;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { answer = resolve; }));
    rightClick(22);
    press(item('bible.copy.copyQuote'));
    expect(screen.queryByRole('menu')).toBeNull();
    // The copy still on its way, the choice is up: its menu comes again.
    rightClick(22);
    expect(screen.getByRole('menu', { name: 'bible.copy.chosenMenu' })).toBeInTheDocument();
    await act(async () => { answer(); });
    await waitFor(() => expect(chosenRows()).toEqual([]));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('the right button on a grip of the choice opens the menu of the choice; its press pulls nothing', async () => {
    await renderProverbs();
    await choose(21, 22, 24);
    const grip = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-passage-grip="last"]');
      expect(found).not.toBeNull();
      return found!;
    });
    const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 2 });
    Object.defineProperties(down, { pointerType: { value: 'mouse' }, pointerId: { value: 3 } });
    fireEvent(grip, down);
    expect(down.defaultPrevented).toBe(false);
    expect(fireEvent.contextMenu(grip, { clientX: 220, clientY: 320 })).toBe(false);
    expect(screen.getByRole('menu', { name: 'bible.copy.chosenMenu' }).querySelector('[data-menu-place]')).toHaveTextContent(/^Притч 16:21–22, 24$/);
    expect(chosenRows()).toEqual(['16:21', '16:22', '16:24']);
  });

  it('the menu key after a touch still opens the verse’s menu, by the verse', async () => {
    await renderProverbs();
    pointer(verseText(21), 'pointerdown');
    pointer(verseText(21), 'pointerup');
    expect(fireEvent.contextMenu(verseText(21))).toBe(false);
    expect(screen.getByRole('menu', { name: 'bible.copy.menu' })).toBeInTheDocument();
  });
});

describe('the keyboard and the menu of the verses chosen (Codex review r2: the bar was its way)', () => {
  it('chooses, adds a verse and copies them from the keyboard alone, by the verses’ own menu buttons', async () => {
    const user = userEvent.setup();
    // user-event's setup puts its own clipboard on the page: the copy is watched on ours.
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await renderProverbs();
    const button = (verse: number) => within(row(verse)).getByRole('button', { name: 'bible.copy.menu' });
    const to = async (name: string) => {
      const menu = screen.getByRole('menu');
      const wanted = within(menu).getByRole('menuitem', { name });
      for (const _ of within(menu).getAllByRole('menuitem')) {
        if (document.activeElement === wanted) break;
        await user.keyboard('{ArrowDown}');
      }
      expect(wanted).toHaveFocus();
      await user.keyboard('{Enter}');
    };
    button(21).focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu', { name: 'bible.copy.menu' });
    await to('bible.copy.several');
    expect(chosenRows()).toEqual(['16:21']);

    button(22).focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menu', { name: 'bible.copy.chosenMenu' })).toBeInTheDocument();
    await to('bible.copy.addVerse');
    expect(chosenRows()).toEqual(['16:21', '16:22']);

    button(22).focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menu', { name: 'bible.copy.chosenMenu' })).toBeInTheDocument();
    expect(item('bible.copy.dropVerse')).toBeInTheDocument();
    await waitFor(() => expect(item('bible.copy.copyQuote')).toHaveFocus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(copied('quote', 21, 22)));
  });

  it('a hold that reopens the menu while a copy is on its way leaves that copy its choice to let go', async () => {
    await renderProverbs();
    await choose(21, 22);
    let answer!: () => void;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { answer = resolve; }));
    rightClick(22);
    press(item('bible.copy.copyQuote'));
    await hold(22);
    expect(chosenRows()).toEqual(['16:21', '16:22']);
    expect(screen.getByRole('menu', { name: 'bible.copy.chosenMenu' })).toBeInTheDocument();
    await act(async () => { answer(); });
    await waitFor(() => expect(chosenRows()).toEqual([]));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('the grips of the verses chosen under their menu', () => {
  // The owner, 2026-12-18: the grips pulled at once, the menu open — «а»: the backdrop leaves a hole over each grip, the menu
  // steps aside for the pull and comes back at its lift, as the system's menu does for its selection handles.
  const backdrop = () => document.querySelector<HTMLElement>('.fixed.inset-0 > button[aria-hidden="true"]')!;
  const grip = () => document.querySelector<HTMLElement>('[data-passage-grip="last"]')!;
  const at = (target: EventTarget, type: string, id: number, y = 40) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 40, clientY: y, button: 0 });
    Object.defineProperties(event, { pointerType: { value: 'touch' }, pointerId: { value: id }, isPrimary: { value: true } });
    if (target === window) act(() => { window.dispatchEvent(event); }); else fireEvent(target as Element, event);
  };
  const heldOpen = async () => {
    await renderProverbs();
    pointer(verseText(21), 'pointerdown');
    await wait(LONG_PRESS_MS + 30);
    pointer(verseText(21), 'pointerup');
    expect(screen.getByRole('menu', { name: /bible\.copy\.chosenMenu/ })).toBeInTheDocument();
  };

  it('puts the menu aside while a grip is pulled and brings it back at the lift, deaf to that lift\'s click', async () => {
    await heldOpen();
    at(grip(), 'pointerdown', 7);
    expect(screen.queryByRole('menu')).toBeNull();
    at(window, 'pointerup', 7, 60);
    expect(screen.getByRole('menu', { name: /bible\.copy\.chosenMenu/ })).toBeInTheDocument();
    fireEvent.click(backdrop(), { detail: 1 });
    expect(screen.getByRole('menu', { name: /bible\.copy\.chosenMenu/ })).toBeInTheDocument();
  });

  it('takes a new press in the menu brought back for a choice, however soon after the lift', async () => {
    await heldOpen();
    at(grip(), 'pointerdown', 10);
    at(window, 'pointerup', 10, 60);
    expect(screen.getByRole('menu', { name: /bible\.copy\.chosenMenu/ })).toBeInTheDocument();
    fireEvent.pointerDown(backdrop());
    fireEvent.click(backdrop(), { detail: 1 });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('brings no menu back after a pull the browser broke off', async () => {
    await heldOpen();
    at(grip(), 'pointerdown', 8);
    at(window, 'pointercancel', 8);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('leaves a hole in the backdrop over each grip, so a finger takes the grip itself', async () => {
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (!this.hasAttribute('data-passage-grip')) return real.call(this);
      const top = this.getAttribute('data-passage-grip') === 'first' ? 100 : 160;
      return { left: 200, top, right: 244, bottom: top + 12, width: 44, height: 12, x: 200, y: top, toJSON: () => ({}) } as DOMRect;
    };
    try {
      await heldOpen();
      await waitFor(() => expect(backdrop().style.clipPath).toContain('evenodd'));
      // Each hole the grip's own pill: its rounded ends let nothing through to the verse under their corners.
      expect(backdrop().style.clipPath).toContain('M206 100h32a6 6 0 0 1 0 12h-32a6 6 0 0 1 0 -12Z');
      expect(backdrop().style.clipPath).toContain('M206 160h32a6 6 0 0 1 0 12h-32a6 6 0 0 1 0 -12Z');
      // The layer itself takes no press, so the hole reaches the grip; the backdrop and the menu take theirs.
      expect(backdrop().parentElement).toHaveClass('pointer-events-none');
      expect(backdrop()).toHaveClass('pointer-events-auto');
      expect(screen.getByRole('menu')).toHaveClass('pointer-events-auto');
    } finally {
      Element.prototype.getBoundingClientRect = real;
    }
  });

  // BUG-20261218-second-finger-pulls-grip-during-hold: a second finger must not pull a grip under a menu the first one still holds.
  it('opens the way to the grips only after the contact that holds the menu has lifted', async () => {
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      return this.hasAttribute('data-passage-grip') ? { left: 200, top: 100, right: 244, bottom: 112, width: 44, height: 12, x: 200, y: 100, toJSON: () => ({}) } as DOMRect : real.call(this);
    };
    try {
      await renderProverbs();
      pointer(verseText(21), 'pointerdown');
      await wait(LONG_PRESS_MS + 30);
      expect(screen.getByRole('menu', { name: /bible\.copy\.chosenMenu/ })).toBeInTheDocument();
      await wait(60);
      expect(backdrop().style.clipPath).toBe('');
      pointer(verseText(21), 'pointerup');
      await waitFor(() => expect(backdrop().style.clipPath).toContain('evenodd'));
    } finally {
      Element.prototype.getBoundingClientRect = real;
    }
  });

  it('brings no menu back for a pull begun without one open', async () => {
    await heldOpen();
    fireEvent.click(backdrop(), { detail: 1 });
    await wait(10);
    fireEvent.pointerDown(backdrop());
    fireEvent.click(backdrop(), { detail: 1 });
    expect(screen.queryByRole('menu')).toBeNull();
    at(grip(), 'pointerdown', 9);
    at(window, 'pointerup', 9, 60);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
