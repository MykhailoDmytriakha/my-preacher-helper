import { ReaderShell } from '../../../test-utils/reader-shell';
import { act, fireEvent, render as renderUI, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useRef } from 'react';

import { BibleBookReader } from '@/components/bible/BibleBookReader';
import { resetCrossReferencePrefsForTests, saveCrossReferencePrefs } from '@/components/bible/crossReferencePrefs';
import { readPlaceTrail, resetPlaceTrailForTests } from '@/components/bible/placeTrailStore';
import { useVerseCopy } from '@/components/bible/verseCopy/useVerseCopy';
import { VerseHoldSurface } from '@/components/bible/verseCopy/VerseHoldSurface';
import { LONG_PRESS_MS } from '@/hooks/useLongPress';
import { diagnosticEvents } from '@/utils/appDiagnostics';
import { verseWords, type BookText } from '@/utils/bibleText';
import { forgetLoadedCrossRefs } from '@/utils/crossReferences';
import { TEXT_UNSELECTABLE, TEXT_UNSELECTABLE_BY_TOUCH } from '@/utils/systemSelection';
import { verseCopyText } from '@/utils/verseCopy';

jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataDocument: () => ({ data: null, loading: true, commit: jest.fn(), status: null, recoveryIdentity: {} }),
}));
jest.mock('sonner', () => ({ toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() }) }));

const render = (ui: React.ReactNode) => renderUI(ui, { wrapper: ReaderShell });

/*
 * Taking verses out of the reader (case 2026-10-12-block-diagram, 4.7; the owner's board «Копировать стих»), on the
 * real Synodal Ruth and its links: a verse held opens its menu, a computer's right button too; «Выбрать несколько»
 * chooses verses for the bar; the links window copies its verse; a selection copied by the system is clean.
 */
const publicFile = (path: string) => JSON.parse(readFileSync(join(__dirname, '../../../public', path), 'utf8'));
const ruth: BookText = publicFile('bible-text/rst/v1/ruth.json');
const words = (chapter: number, verse: number) => verseWords(ruth.chapters[chapter - 1][verse - 1]);
// The test's interface speaks English (jest.setup.js), so the Synodal Bible is not its own and is marked with its short
// name — the mock answers a key with the key. The unmarked case is the King James test below.
const MARK = 'bible.translations.rst.short';
const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim();
const NAMES = { book: 'Руф', mark: MARK };
/** The quote of a verse as `utils/verseCopy.ts` makes it (its own test holds the form). */
const quote = (...verses: number[]) => verseCopyText(verses.map((verse) => ({ chapter: 1, verse, words: words(1, verse) })), 'quote', NAMES);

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
  global.fetch = jest.fn(async (url: string) => answer(publicFile(url.slice(1)))) as unknown as typeof fetch;
  Element.prototype.scrollIntoView = jest.fn();
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
  writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
});

const renderRuth = async (showReferences = true) => {
  if (!showReferences) saveCrossReferencePrefs({ show: false });
  render(<BibleBookReader bible="rst" initialBible="rst" onChangeBible={jest.fn()} bookId="Ruth" initialPlace={{ chapter: 1, verse: 16 }} onOpenBook={jest.fn()} />);
  if (showReferences) await screen.findByTestId('cross-refs-1:16');
  else await waitFor(() => expect(row('1:16')).toBeInTheDocument());
};
const verseText = (key: string) => document.querySelector(`[data-verse="${key}"] [data-verse-text]`) as HTMLElement;
const row = (key: string) => document.querySelector(`[data-verse="${key}"]`) as HTMLElement;
/** The verses chosen, by their rows' lights. */
const chosenKeys = () => Array.from(document.querySelectorAll('[data-verse-chosen]')).map((node) => node.getAttribute('data-verse'));
/** The place the menu of the verses chosen names at its top. */
const menuPlace = () => screen.getByRole('menu', { name: 'bible.copy.chosenMenu' }).querySelector('[data-menu-place]')?.textContent;
const menuItem = (name: string) => within(screen.getByRole('menu')).getByRole('menuitem', { name });
/** The menu a hold opened let go — a tap beside it, Escape here — before more verses are pressed; the choice stays. */
const dismiss = async () => { await userEvent.keyboard('{Escape}'); expect(screen.queryByRole('menu')).toBeNull(); };

function pointer(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', pointerType: 'touch' | 'mouse' | 'pen' = 'touch', clientY = 40, pointerId = 1) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 40, clientY, button: 0 });
  Object.defineProperties(event, { pointerType: { value: pointerType }, pointerId: { value: pointerId } });
  fireEvent(target, event);
}
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
/** A finger held on a verse until its time has run, then lifted; then the moment in which a click is not a choice passes. */
async function hold(target: Element) {
  pointer(target, 'pointerdown');
  await wait(LONG_PRESS_MS + 30);
  pointer(target, 'pointerup');
  await wait(460);
}

describe('a Pencil\'s hold and the system\'s selection (the owner\'s iPad, 31.10)', () => {
  it('a Pencil held still on a verse starts the choice as a finger does: the verse chosen, its menu open', async () => {
    await renderRuth();
    pointer(verseText('1:16'), 'pointerdown', 'pen');
    await wait(LONG_PRESS_MS + 30);
    pointer(verseText('1:16'), 'pointerup', 'pen');
    await wait(460);
    expect(menuPlace()).toBe('Руф 1:16');
    expect(row('1:16')).toHaveAttribute('data-verse-chosen');
  });

  // Codex, 02.11: a second finger on a chip took the Pencil's hold over.
  it('another finger touching while the Pencil is held does not take the hold over', async () => {
    await renderRuth();
    pointer(verseText('1:16'), 'pointerdown', 'pen');
    const chip = screen.getByTestId('cross-refs-1:16');
    pointer(chip, 'pointerdown', 'touch', 40, 2);
    pointer(chip, 'pointerup', 'touch', 40, 2);
    await wait(LONG_PRESS_MS + 30);
    pointer(verseText('1:16'), 'pointerup', 'pen');
    await wait(460);
    expect(menuPlace()).toBe('Руф 1:16');
    expect(row('1:19')).not.toHaveAttribute('data-verse-chosen');
  });

  const pencilRefusals = () => diagnosticEvents().filter(event => event.name === 'pen-hold').map(event => event.data);

  it('reports movement when a sustained Pencil hold gives up, even if a finger touches before the Pencil lifts', async () => {
    await renderRuth();
    const before = pencilRefusals().length;
    pointer(verseText('1:16'), 'pointerdown', 'pen', 40);
    pointer(verseText('1:16'), 'pointermove', 'pen', 80);
    await wait(LONG_PRESS_MS + 30);
    pointer(verseText('1:16'), 'pointerdown', 'touch', 40, 2);
    pointer(verseText('1:16'), 'pointerup', 'pen', 80);
    pointer(verseText('1:16'), 'pointerup', 'touch', 40, 2);
    expect(row('1:16')).not.toHaveAttribute('data-verse-chosen');
    const entries = pencilRefusals().slice(before);
    expect(entries).toEqual([{ source: 'pen', result: 'movement-refused', driftPx: 40, elapsedMs: expect.any(Number) }]);
    expect(entries[0].elapsedMs).toBeLessThan(LONG_PRESS_MS);
  });

  // BUG-20261215-pencil-hold-dropped-at-lift, the owner's report 18.12: three holds, each given up at 10.1–14.3 px as he lifted.
  it('opens the menu for a Pencil held a second that drifts as it lifts, and reports no refusal', async () => {
    await renderRuth();
    const before = pencilRefusals().length;
    pointer(verseText('1:16'), 'pointerdown', 'pen', 40);
    await wait(LONG_PRESS_MS + 30);
    pointer(verseText('1:16'), 'pointermove', 'pen', 54);
    pointer(verseText('1:16'), 'pointerup', 'pen', 54);
    await wait(460);
    expect(menuPlace()).toBe('Руф 1:16');
    expect(pencilRefusals().slice(before)).toEqual([]);
  });

  // The owner, 2026-12-17: the menu opens while the Pencil still touches, and its moving after that means nothing.
  it('opens the menu while the Pencil is still down, and keeps it however far the Pencil goes before the lift', async () => {
    await renderRuth();
    const before = pencilRefusals().length;
    pointer(verseText('1:16'), 'pointerdown', 'pen', 40);
    await wait(LONG_PRESS_MS + 30);
    await wait(460);
    expect(menuPlace()).toBe('Руф 1:16');
    pointer(verseText('1:16'), 'pointermove', 'pen', 120);
    pointer(verseText('1:16'), 'pointerup', 'pen', 120);
    await wait(460);
    expect(menuPlace()).toBe('Руф 1:16');
    expect(pencilRefusals().slice(before)).toEqual([]);
  });

  it('reports the stroke gate separately even when the Pencil stayed within the movement limit', async () => {
    function Reader() {
      const textRef = useRef<HTMLElement | null>(null);
      const copy = useVerseCopy({ textRef, text: ruth, bible: 'rst', bookId: 'Ruth', enabled: true });
      return <VerseHoldSurface copy={copy} articleRef={textRef} className="" onPenHold={() => false}>
        <div data-verse="1:16"><span data-testid="held-verse">The verse words</span></div>
      </VerseHoldSurface>;
    }
    render(<Reader />);
    const before = pencilRefusals().length;
    const verse = screen.getByTestId('held-verse');
    pointer(verse, 'pointerdown', 'pen', 40);
    pointer(verse, 'pointermove', 'pen', 44);
    await wait(LONG_PRESS_MS + 30);
    pointer(verse, 'pointerup', 'pen', 44);
    const entries = pencilRefusals().slice(before);
    expect(entries).toEqual([{ source: 'pen', result: 'stroke-refused', driftPx: 4, elapsedMs: expect.any(Number) }]);
    expect(entries[0].elapsedMs).toBeGreaterThanOrEqual(LONG_PRESS_MS - 1);
  });

  it('leaves brief Pencil strokes and finger movement out of the hold report', async () => {
    await renderRuth();
    const before = pencilRefusals().length;
    const verse = verseText('1:16');
    pointer(verse, 'pointerdown', 'pen', 40);
    pointer(verse, 'pointermove', 'pen', 60);
    pointer(verse, 'pointerup', 'pen', 60);
    pointer(verse, 'pointerdown', 'touch', 40);
    pointer(verse, 'pointermove', 'touch', 60);
    await wait(LONG_PRESS_MS + 30);
    pointer(verse, 'pointerup', 'touch', 60);
    expect(pencilRefusals()).toHaveLength(before);
  });

  it('after a finger\'s press the system never starts a selection on the text; after a mouse\'s it does', async () => {
    await renderRuth();
    const selectStart = () => {
      const event = new Event('selectstart', { bubbles: true, cancelable: true });
      verseText('1:16').dispatchEvent(event);
      return event.defaultPrevented;
    };
    pointer(verseText('1:16'), 'pointerdown', 'touch');
    expect(selectStart()).toBe(true);
    pointer(verseText('1:16'), 'pointerup', 'touch');
    pointer(verseText('1:16'), 'pointerdown', 'mouse');
    expect(selectStart()).toBe(false);
    pointer(verseText('1:16'), 'pointerup', 'mouse');
  });

  // WebKit paints no highlight on unselectable words (bug 278455), and from 27.3 Safari hears the plain property too: one
  // bare `select-none` on the text or above it would put out every line of the Pencil. What the classes say to Safari:
  // `__tests__/styles/systemSelectionCss.test.ts`.
  it('makes the text unselectable only by the classes Safari does not take, reading and choosing: the Pencil\'s lines are drawn on it', async () => {
    await renderRuth();
    const classes = () => {
      const found: string[] = [];
      for (let at: Element | null = verseText('1:16'); at; at = at.parentElement) {
        found.push(...Array.from(at.classList).filter((name) => /select-none|user-select:none/.test(name)));
        if ((at as HTMLElement).style.userSelect === 'none') found.push(`style of ${at.tagName}`);
      }
      return found.sort();
    };
    expect(classes()).toEqual([TEXT_UNSELECTABLE_BY_TOUCH]);
    await hold(verseText('1:16'));
    await dismiss();
    expect(chosenKeys()).toEqual(['1:16']);
    expect(classes()).toEqual([TEXT_UNSELECTABLE, TEXT_UNSELECTABLE_BY_TOUCH].sort());
  });
});

describe('taking verses out of the reader', () => {
  it.each([
    { references: true, key: '{Enter}', keyName: 'Enter' },
    { references: true, key: ' ', keyName: 'Space' },
    { references: false, key: '{Enter}', keyName: 'Enter' },
    { references: false, key: ' ', keyName: 'Space' },
  ])('the verse menu button opens by $keyName when cross-reference badges are $references', async ({ references, key }) => {
    const user = userEvent.setup();
    await renderRuth(references);
    const verseRow = within(row('1:16'));
    const menuButton = verseRow.getByRole('button', { name: 'bible.copy.menu' });
    expect(menuButton).toHaveAttribute('aria-haspopup', 'menu');
    for (let i = 0; i < 180 && !menuButton.matches(':focus'); i++) await user.tab();
    expect(menuButton).toHaveFocus();
    await user.keyboard(key);
    const menu = await screen.findByRole('menu', { name: 'bible.copy.menu' });
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    expect(within(menu).getByRole('menuitem', { name: 'bible.copy.copyQuote' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: 'bible.copy.menu' })).toBeNull();
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    expect(menuButton).toHaveFocus();
  }, 15000);

  // The owner, 2026-11-06: «долгий тап на стихе начинает выбирать»; since 2026-12-14 the menu of the verses chosen, not a
  // bar, says what to do with them («убери это меню… проверь, что для телефона и iPad будет похожее»).
  it('a verse held is chosen and its menu opens; its Copy puts the verse, its place and its Bible in the clipboard', async () => {
    await renderRuth();
    await hold(verseText('1:16'));
    expect(menuPlace()).toBe('Руф 1:16');
    expect(screen.queryByRole('region', { name: /Руф/ })).toBeNull();
    // The phone has no share window here, so no «Отправить».
    expect(within(screen.getByRole('menu')).queryByRole('menuitem', { name: 'bible.copy.share' })).toBeNull();
    await userEvent.click(menuItem('bible.copy.copyQuote'));
    expect(writeText).toHaveBeenCalledWith(quote(16));
    // Ruth 1:16 stops at a semicolon, so the quote ends with «…».
    expect(writeText.mock.calls[0][0]).toBe(`Руф 1:16 (${MARK}): "${words(1, 16).slice(0, -1)}…"`);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(row('1:16')).not.toHaveAttribute('data-verse-chosen');
  });

  // The owner, 2026-10-27: the Bible is not named when it is the interface's own (the test's interface is English).
  it('a verse of the interface’s own Bible is copied with no mark: the place, a colon, the words', async () => {
    const kjvRuth: BookText = publicFile('bible-text/kjv/v1/ruth.json');
    render(<BibleBookReader bible="kjv" initialBible="kjv" onChangeBible={jest.fn()} bookId="Ruth" initialPlace={{ chapter: 1, verse: 16 }} onOpenBook={jest.fn()} />);
    await screen.findByTestId('cross-refs-1:16');
    await hold(verseText('1:16'));
    expect(menuPlace()).toBe('Ruth 1:16');
    await userEvent.click(menuItem('bible.copy.copyQuote'));
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toBe(verseCopyText([{ chapter: 1, verse: 16, words: verseWords(kjvRuth.chapters[0][15]) }], 'quote', { book: 'Ruth' }));
    expect(copied.startsWith('Ruth 1:16: "')).toBe(true);
    expect(copied).not.toContain('bible.translations');
  });

  it('a touch that moves is a scroll, and a press on a verse’s chip is the chip’s: no menu', async () => {
    await renderRuth();
    pointer(verseText('1:16'), 'pointerdown');
    pointer(verseText('1:16'), 'pointermove', 'touch', 90);
    await wait(LONG_PRESS_MS + 30);
    pointer(verseText('1:16'), 'pointerup');
    expect(screen.queryByRole('menu')).toBeNull();
    await hold(screen.getByTestId('cross-refs-1:16'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  // A delayed browser click still belongs to the lift that generated it.
  it('keeps the held verse when the lift’s click is processed late, then adds a new press', async () => {
    await renderRuth();
    jest.useFakeTimers();
    try {
      const first = verseText('1:16');
      pointer(first, 'pointerdown');
      act(() => jest.advanceTimersByTime(LONG_PRESS_MS));
      // The hold chose it: one light, the chosen one, from the hold's time on — no paler held light to turn bright at the lift
      // (the owner's iPad, 18.12: a blink).
      expect(row('1:16')).toHaveAttribute('data-verse-chosen');
      expect(row('1:16')).not.toHaveAttribute('data-verse-held');

      const lift = new MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 });
      Object.defineProperty(lift, 'pointerId', { value: 1 });
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
      Object.defineProperty(click, 'timeStamp', { value: lift.timeStamp });
      fireEvent(first, lift);
      expect(row('1:16')).toHaveAttribute('data-verse-chosen');
      act(() => jest.advanceTimersByTime(650));
      fireEvent(first, click);
      expect(row('1:16')).toHaveAttribute('data-verse-chosen');
      // The menu the hold opened is let go before the next press; the choice stays.
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      expect(screen.queryByRole('menu')).toBeNull();

      const second = verseText('1:17');
      pointer(second, 'pointerdown');
      pointer(second, 'pointerup');
      fireEvent.click(second, { detail: 1 });
      expect(chosenKeys()).toEqual(['1:16', '1:17']);
    } finally {
      jest.useRealTimers();
    }
  });

  // Codex review r2: the lift's click may go to the verse (its press's target); a press begun in the menu is a choice.
  it('a press begun in the menu right after a hold is a choice', async () => {
    await renderRuth();
    pointer(verseText('1:16'), 'pointerdown');
    await wait(LONG_PRESS_MS + 30);
    pointer(verseText('1:16'), 'pointerup');
    const copyItem = menuItem('bible.copy.copyQuote');
    pointer(copyItem, 'pointerdown', 'mouse');
    fireEvent.click(copyItem, { detail: 1 });
    expect(writeText).toHaveBeenCalledWith(quote(16));
  });

  // The lift's own click lands on the menu the hold opened: it chooses nothing there.
  it('the click that ends a hold chooses nothing in the menu it opened', async () => {
    await renderRuth();
    pointer(verseText('1:16'), 'pointerdown');
    await wait(LONG_PRESS_MS + 30);
    pointer(verseText('1:16'), 'pointerup');
    fireEvent.click(menuItem('bible.copy.copyQuote'), { detail: 1 });
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('after the right button the menu answers at once — a click, or Enter on its first item', async () => {
    await renderRuth();
    fireEvent.contextMenu(verseText('1:17'), { clientX: 200, clientY: 300 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'bible.copy.copyQuote' }), { detail: 1 });
    expect(writeText).toHaveBeenCalledWith(quote(17));
    fireEvent.contextMenu(verseText('1:18'), { clientX: 200, clientY: 300 });
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'bible.copy.copyQuote' })).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    expect(writeText).toHaveBeenLastCalledWith(quote(18));
  });

  it('a computer’s right button opens the same menu; over selected text the browser keeps its own', async () => {
    await renderRuth();
    pointer(verseText('1:17'), 'pointerdown', 'mouse');
    pointer(verseText('1:17'), 'pointerup', 'mouse');
    expect(fireEvent.contextMenu(verseText('1:17'), { clientX: 200, clientY: 300 })).toBe(false);
    expect(screen.getByRole('menu', { name: 'bible.copy.menu' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();

    const range = document.createRange();
    range.selectNodeContents(verseText('1:17'));
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    expect(fireEvent.contextMenu(verseText('1:17'), { clientX: 200, clientY: 300 })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    window.getSelection()!.removeAllRanges();
  });

  it('a hold chooses, presses add verses, Shift chooses a passage, the menu copies them as a quote', async () => {
    await renderRuth();
    await hold(verseText('1:16'));
    await dismiss();
    await userEvent.click(verseText('1:17'));
    // A press on a verse's number chooses it too, and does not open its links.
    await userEvent.click(screen.getByTestId('cross-refs-1:19'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chosenKeys()).toEqual(['1:16', '1:17', '1:19']);
    await userEvent.click(screen.getByTestId('cross-refs-1:19'));
    fireEvent.click(verseText('1:20'), { shiftKey: true });
    expect(chosenKeys()).toEqual(['1:16', '1:17', '1:18', '1:19', '1:20']);
    fireEvent.contextMenu(verseText('1:20'), { clientX: 200, clientY: 300 });
    expect(menuPlace()).toBe('Руф 1:16–20');
    await userEvent.click(menuItem('bible.copy.copyQuote'));
    // The owner, 2026-10-27: a quote by default, several verses too.
    expect(writeText).toHaveBeenCalledWith(quote(16, 17, 18, 19, 20));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.querySelector('[data-verse-chosen]')).toBeNull();
  });

  // Codex review, 2026-10-27: choosing several, a press is the hold's to judge, on the words and on the controls alike.
  it('choosing several, a press given up chooses nothing, and a hold on a chip chooses the passage', async () => {
    await renderRuth();
    await hold(verseText('1:16'));
    await dismiss();
    pointer(verseText('1:18'), 'pointerdown', 'mouse');
    pointer(verseText('1:18'), 'pointermove', 'mouse', 80);
    pointer(verseText('1:18'), 'pointerup', 'mouse');
    fireEvent.click(verseText('1:18'), { detail: 1 });
    expect(row('1:18')).not.toHaveAttribute('data-verse-chosen');
    await hold(screen.getByTestId('cross-refs-1:20'));
    expect(chosenKeys()).toEqual(['1:16', '1:17', '1:18', '1:19', '1:20']);
    // A hold that takes the passage opens the menu of all of it.
    expect(menuPlace()).toBe('Руф 1:16–20');
  });

  // Codex review r2: a copy that answers late lets go only the choice it was made from; a key on a chip chooses.
  it('a late clipboard leaves a newer choice alone, and Enter on a chip chooses its verse', async () => {
    let answer: () => void = () => undefined;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { answer = resolve; }));
    await renderRuth();
    await hold(verseText('1:16'));
    await userEvent.click(menuItem('bible.copy.copyQuote'));
    screen.getByTestId('cross-refs-1:19').focus();
    fireEvent.keyDown(screen.getByTestId('cross-refs-1:19'), { key: 'Enter' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(row('1:19')).toHaveAttribute('data-verse-chosen');
    await act(async () => { answer(); });
    expect(chosenKeys()).toEqual(['1:16', '1:19']);
  });

  it('chooses the next verse with a new tap immediately after the menu’s «Выбрать несколько»', async () => {
    await renderRuth();
    fireEvent.contextMenu(verseText('1:16'), { clientX: 200, clientY: 300 });
    const several = screen.getByRole('menuitem', { name: 'bible.copy.several' });
    pointer(several, 'pointerdown');
    pointer(several, 'pointerup');
    fireEvent.click(several, { detail: 1 });
    pointer(verseText('1:17'), 'pointerdown');
    pointer(verseText('1:17'), 'pointerup');
    fireEvent.click(verseText('1:17'), { detail: 1 });
    expect(chosenKeys()).toEqual(['1:16', '1:17']);
    expect(row('1:16')).toHaveAttribute('data-verse-chosen');
    expect(row('1:17')).toHaveAttribute('data-verse-chosen');
  });

  it('the menu copies numbered, and Escape lets the menu go, then the choice', async () => {
    await renderRuth();
    await hold(verseText('1:16'));
    await dismiss();
    await userEvent.click(verseText('1:17'));
    await hold(verseText('1:17'));
    expect(menuPlace()).toBe('Руф 1:16–17');
    await userEvent.click(menuItem('bible.copy.copyNumbered'));
    expect(writeText).toHaveBeenCalledWith([`Руф 1:16–17 (${MARK}):`, `16 ${words(1, 16)}`, `17 ${words(1, 17)}`].join('\n'));

    await hold(verseText('1:16'));
    expect(row('1:16')).toHaveAttribute('data-verse-chosen');
    await dismiss();
    expect(row('1:16')).toHaveAttribute('data-verse-chosen');
    await userEvent.keyboard('{Escape}');
    expect(row('1:16')).not.toHaveAttribute('data-verse-chosen');
  });

  it('Send hands the verse to the device’s share window', async () => {
    const share = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    await renderRuth();
    await hold(verseText('1:16'));
    await userEvent.click(menuItem('bible.copy.share'));
    expect(share).toHaveBeenCalledWith({ text: quote(16) });
  });

  it('the links window copies its verse, and its sign turns into a tick', async () => {
    await renderRuth();
    await userEvent.click(screen.getByTestId('cross-refs-1:16'));
    const dialog = await screen.findByRole('dialog');
    // Every link's row has a copy sign too, and the test's keys carry no place: the verse's own is found by its line,
    // after the rows have their texts — the order of the build machine, where a query over the whole window found
    // several (2026-10-27).
    await waitFor(() => expect(within(dialog).getAllByRole('button', { name: 'bible.copy.copyVerse' }).length).toBeGreaterThan(1));
    const line = within(dialog).getByText((_, element) => element?.tagName === 'P' && squeeze(element.textContent ?? '') === squeeze(words(1, 16)));
    await userEvent.click(within(line).getByRole('button', { name: 'bible.copy.copyVerse' }));
    expect(writeText).toHaveBeenCalledWith(quote(16));
    await waitFor(() => expect(within(line).getByRole('button', { name: 'bible.copy.copiedVerse' })).toBeInTheDocument());
  });

  // Codex review, 2026-10-27: a field keeps its own selection apart from the page's (Firefox).
  it('a copy from a field being typed in is the field’s, even with verses selected on the page', async () => {
    await renderRuth();
    const range = document.createRange();
    range.selectNodeContents(verseText('1:16'));
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const field = document.createElement('textarea');
    document.body.appendChild(field);
    field.focus();
    const setData = jest.fn();
    const event = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { setData } });
    field.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(setData).not.toHaveBeenCalled();
    field.remove();
    window.getSelection()!.removeAllRanges();
  });

  // The owner, 2026-10-27: an act on a verse is a point of the trail; several verses leave one point a run, in the
  // order they were chosen.
  it('a verse’s menu, its links window and a copy of several put their verses on the trail', async () => {
    await renderRuth();
    const points = () => readPlaceTrail().links.map((link) => `${link.chapter}:${link.verse}`);
    expect(points()).toEqual(['1:16']);
    await hold(verseText('1:18'));
    expect(points()).toEqual(['1:16', '1:18']);
    // Escape lets the menu go, then the choice.
    await dismiss();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByTestId('cross-refs-1:19'));
    expect(points()).toEqual(['1:16', '1:18', '1:19']);
    await userEvent.keyboard('{Escape}');
    await hold(verseText('2:3'));
    await dismiss();
    await userEvent.click(verseText('1:5'));
    await userEvent.click(verseText('1:6'));
    fireEvent.contextMenu(verseText('1:6'), { clientX: 200, clientY: 300 });
    await userEvent.click(menuItem('bible.copy.copyQuote'));
    expect(points()).toEqual(['1:16', '1:18', '1:19', '2:3', '1:5']);
  });

  // Codex review, 2026-10-27: a copy that answered late put its verse on the trail after a newer act.
  it('a copy that answers late leaves the newer act where it is on the trail', async () => {
    let answer: () => void = () => undefined;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { answer = resolve; }));
    await renderRuth();
    await hold(verseText('1:18'));
    await userEvent.click(menuItem('bible.copy.copyQuote'));
    expect(writeText).toHaveBeenCalledTimes(1);
    // The copy is still on its way, so the choice is still up: a hold on it brings its menu back; let go, a new hold is a
    // new act on 1:20.
    await hold(verseText('1:18'));
    await userEvent.click(menuItem('bible.copy.clear'));
    await hold(verseText('1:20'));
    expect(menuPlace()).toBe('Руф 1:20');
    await act(async () => { answer(); });
    const trail = readPlaceTrail();
    expect(`${trail.links[trail.at].chapter}:${trail.links[trail.at].verse}`).toBe('1:20');
  });

  it('a selection copied by the system carries the words alone, with the place and the Bible', async () => {
    await renderRuth();
    const from = document.createTreeWalker(verseText('1:16'), NodeFilter.SHOW_TEXT).nextNode() as Text;
    const to = document.createTreeWalker(verseText('1:17'), NodeFilter.SHOW_TEXT).nextNode() as Text;
    const range = document.createRange();
    range.setStart(from, 4);
    range.setEnd(to, 12);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const setData = jest.fn();
    const event = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { setData } });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    // A quote, as every copy by default: cut at both ends, and so said.
    const copied = setData.mock.calls[0][1] as string;
    expect(copied.startsWith(`Руф 1:16–17 (${MARK}): "…${squeeze(verseText('1:16').textContent!.slice(4))}`)).toBe(true);
    expect(copied.endsWith(`${squeeze(to.data.slice(0, 12))}…"`)).toBe(true);
    window.getSelection()!.removeAllRanges();
  });
});
