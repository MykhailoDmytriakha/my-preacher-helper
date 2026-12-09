import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import { BibleIcon } from '@/components/bible/BibleIcon';
import { VerseSheet } from '@/components/bible/VerseSheet';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { useKeyboardShortcut } from '@hooks/useKeyboardShortcut';
import { fetchBookText } from '@/utils/bibleText';
import { BIBLE_ASSET_NETWORK_FAILURE_HEADER } from '@/utils/bibleAssetResponse';
import { __resetConnectivityForTests, getConnectivityStatus, reportServerReachable, reportServerUnreachable } from '@/utils/connectivity';
import { PLACE_DOOR_TONES } from '@/utils/themeColors';
import { verseCount } from '@/utils/versification';

jest.mock('@/utils/bibleText', () => ({ ...jest.requireActual('@/utils/bibleText'), fetchBookText: jest.fn() }));

// Ruth with fewer verses than the real book: a row the passage names and the file lacks is simply not lit.
const ruth = { id: 'Ruth', chapters: [['¶Первый', 'Второй', 'Третий'], ['¶Глава два'], ['¶Глава три'], ['¶Глава четыре']] };
const lit = (dialog: HTMLElement) => Array.from(dialog.querySelectorAll('[data-arrival="on"]')).map((row) => row.getAttribute('data-verse'));

beforeEach(() => {
  window.localStorage.setItem('bible:translation', 'rst');
  __resetConnectivityForTests();
  jest.mocked(fetchBookText).mockReset();
  jest.mocked(fetchBookText).mockResolvedValue(ruth as never);
});

describe('VerseSheet — the passage over the screen', () => {
  it('shows nothing while no reference is open', () => {
    render(<VerseSheet reference={null} onClose={jest.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens with the place as its title, the passage lit and its neighbours dark', async () => {
    render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 2, toVerse: 3 }} onClose={jest.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:2-3' });
    await waitFor(() => expect(lit(dialog)).toEqual(['1:2', '1:3']));
    expect(within(dialog).getByText('bible.translations.rst.name')).toBeInTheDocument();
    expect(fetchBookText).toHaveBeenCalledWith('Ruth', 'rst', expect.objectContaining({ fetchFn: expect.any(Function) }));
  });

  it('reads a copied quote in its recorded Bible and takes the same visit to the full reader', async () => {
    const reference = { bible: 'ubio', book: 'Ruth', chapter: 1, fromVerse: 2, visitBible: 'ubio' } as const;
    const openInBible = jest.fn();
    render(<VerseSheet reference={reference} onClose={jest.fn()} openInBible={openInBible} />);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(lit(dialog)).toEqual(['1:2']));
    expect(fetchBookText).toHaveBeenCalledWith('Ruth', 'ubio', expect.objectContaining({ fetchFn: expect.any(Function) }));
    expect(within(dialog).getByText('bible.translations.ubio.name')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'bible.sheet.openInBible' }));
    expect(openInBible).toHaveBeenCalledWith(reference);
    expect(window.localStorage.getItem('bible:translation')).toBe('rst');
  });

  it('keeps both endpoint chapters in the verse window', async () => {
    render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 2, endChapter: 2, toVerse: 1 }} onClose={jest.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:2-2:1' });
    await waitFor(() => expect(lit(dialog)).toEqual(['1:2', '1:3', '2:1']));
  });

  it('opens the passage in the Bible by a door in the Bible\'s colour and sign — one door look for every way into the Bible', async () => {
    const { container: sign } = render(<BibleIcon />);
    const bibleSign = sign.querySelector('path')?.getAttribute('d');
    const openInBible = jest.fn();
    render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 2, toVerse: 3 }} onClose={jest.fn()} openInBible={openInBible} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:2-3' });
    const door = within(dialog).getByRole('button', { name: 'bible.sheet.openInBible' });
    expect(door).toHaveClass(...PLACE_DOOR_TONES.bible.split(' '));
    expect(door.querySelector('path')?.getAttribute('d')).toBe(bibleSign);
    fireEvent.click(door);
    expect(openInBible).toHaveBeenCalledWith(expect.objectContaining({ book: 'Ruth', chapter: 1, fromVerse: 2 }));
  });

  it('lights every verse of a chapter named whole', async () => {
    render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1 }} onClose={jest.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1' });
    await waitFor(() => expect(lit(dialog)).toEqual(['1:1', '1:2', '1:3']));
  });

  it.each([
    {
      reference: { bible: 'rst', book: 'Psalms', chapter: 50, fromVerse: 12 } as const,
      reading: 'kjv', firstVerse: '51:10', title: 'Ps.51:10', wholeChapter: false,
    },
    {
      reference: { bible: 'kjv', book: 'Psalms', chapter: 23 } as const,
      reading: 'rst', firstVerse: '22:1', title: 'Ps.22', wholeChapter: true,
    },
  ] as const)('names the held passage in the Bible being read ($title)', async ({ reference, reading, firstVerse, title, wholeChapter }) => {
    window.localStorage.setItem('bible:translation', reading);
    const psalms = { id: 'Psalms', chapters: Array.from({ length: 150 }, (_, index) => Array.from({ length: verseCount(reading, 'Psalms', index + 1) }, (__, verse) => `Psalm ${index + 1}:${verse + 1}`)) };
    jest.mocked(fetchBookText).mockResolvedValue(psalms as never);
    const openInBible = jest.fn();
    render(<VerseSheet reference={reference} onClose={jest.fn()} openInBible={openInBible} />);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(lit(dialog)[0]).toBe(firstVerse));
    expect(lit(dialog)).toHaveLength(wholeChapter ? 6 : 1);
    expect(fetchBookText).toHaveBeenCalledWith('Psalms', reading, expect.objectContaining({ fetchFn: expect.any(Function) }));
    expect(dialog).toHaveAccessibleName(title);
    expect(within(dialog).getByRole('heading', { name: title })).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'bible.sheet.openInBible' }));
    expect(openInBible).toHaveBeenCalledWith(reference);
  });

  // The owner chose this, 2026-11-10 (BUG-20261110-verse-window-label-numbering-vs-reading-bible): a
  // Russian reader of the King James pressed "Пс 22" and saw "Пс.22" over Psalm 23. The title follows the
  // text, not the Bible of the interface's language — here the mirror: English words, the Synodal read.
  it('names the place as the Bible it reads numbers it when that is not the Bible of the interface', async () => {
    const psalms = { id: 'Psalms', chapters: Array.from({ length: 150 }, (_, index) => Array.from({ length: verseCount('rst', 'Psalms', index + 1) }, (__, verse) => `Псалом ${index + 1}:${verse + 1}`)) };
    jest.mocked(fetchBookText).mockResolvedValue(psalms as never);
    render(<VerseSheet reference={{ bible: 'kjv', book: 'Psalms', chapter: 23 }} onClose={jest.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ps.22' });
    expect(dialog.querySelector('h2')).toHaveTextContent('Ps.22');
    expect(within(dialog).getByText('bible.translations.rst.name')).toBeInTheDocument();
    await waitFor(() => expect(lit(dialog)[0]).toBe('22:1'));
    expect(fetchBookText).toHaveBeenCalledWith('Psalms', 'rst', expect.objectContaining({ fetchFn: expect.any(Function) }));
  });

  // A big book is drawn around the passage, as in the reader: a psalm in a meeting does not build the
  // whole Psalter (the owner's iPad, 2026-10-16).
  it('draws only the psalms around the passage of a big book; the others stand as boxes', async () => {
    window.localStorage.setItem('bible:translation', 'kjv');
    const psalms = { id: 'Psalms', chapters: Array.from({ length: 150 }, (_, index) => Array.from({ length: verseCount('kjv', 'Psalms', index + 1) }, (__, verse) => `Psalm ${index + 1}:${verse + 1}`)) };
    jest.mocked(fetchBookText).mockResolvedValue(psalms as never);
    render(<VerseSheet reference={{ bible: 'kjv', book: 'Psalms', chapter: 120, fromVerse: 2, toVerse: 3 }} onClose={jest.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ps.120:2-3' });
    await waitFor(() => expect(lit(dialog)).toEqual(['120:2', '120:3']));
    expect(dialog.querySelector('[data-verse="1:1"]')).toBeNull();
    expect(dialog.querySelector('section[data-chapter="1"]')).toHaveAttribute('data-box');
    expect(dialog.querySelectorAll('section[data-chapter]')).toHaveLength(150);
  });

  it.each([[8, false], [15, false], [8, true]] as const)('keeps the last deliberate reading verse when native scroll arrives before width recalibration: offset %i, new input %s', async (heldOffset, newInput) => {
    const order = ['1:1', '1:2', '1:3', '2:1', '3:1', '4:1'];
    let width = 100;
    let pane: HTMLElement | null = null;
    const callbacks = new Set<() => void>();
    const originalRect = Element.prototype.getBoundingClientRect;
    const originalObserver = globalThis.ResizeObserver;
    Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this === pane) return { top: 0, bottom: 600, height: 600, left: 0, right: width, width, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      const verse = this.dataset?.verse;
      const top = verse ? 8 + order.indexOf(verse) * 40 - (pane?.scrollTop ?? 0) : 0;
      if (verse || this.matches('article')) return { top, bottom: top + 40, height: 40, left: 0, right: width, width, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
      return originalRect.call(this);
    };
    globalThis.ResizeObserver = class {
      private readonly run: () => void;
      constructor(callback: ResizeObserverCallback) { this.run = () => callback([], this as unknown as ResizeObserver); }
      observe() { callbacks.add(this.run); }
      unobserve() { callbacks.delete(this.run); }
      disconnect() { callbacks.delete(this.run); }
    } as unknown as typeof ResizeObserver;
    const view = render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 1 }} onClose={jest.fn()} />);
    try {
      const dialog = await screen.findByRole('dialog');
      await waitFor(() => expect(lit(dialog)).toEqual(['1:1']));
      pane = dialog.querySelector('div[tabindex="0"]');
      expect(pane).not.toBeNull();
      Object.defineProperty(pane, 'clientHeight', { configurable: true, value: 600 });
      Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 1000 });
      const reading = (key: string) => dialog.querySelector<HTMLElement>(`[data-verse="${key}"]`)!.getBoundingClientRect().top;
      // Deliver the initial pane geometry before this later deliberate reading input.
      act(() => { for (const callback of [...callbacks]) callback(); });
      // The person reads chapter 3. Reflow then makes native anchoring expose chapter 2,
      // and its scroll event arrives before ResizeObserver's recalibration callback.
      pane!.scrollTop = 168 - heldOffset;
      fireEvent.scroll(pane!);
      expect(reading('3:1')).toBe(heldOffset);
      width = 200;
      if (newInput) fireEvent.wheel(pane!, { deltaY: 40 });
      pane!.scrollTop = newInput ? 200 : 120;
      fireEvent.scroll(pane!);
      act(() => { for (const callback of [...callbacks]) callback(); });
      expect(reading(newInput ? '4:1' : '3:1')).toBe(heldOffset);
      // After restoration, a real later scroll owns the place for the next resize.
      pane!.scrollTop = (newInput ? 168 : 208) - heldOffset;
      fireEvent.scroll(pane!);
      expect(reading(newInput ? '3:1' : '4:1')).toBe(heldOffset);
      width = 100;
      pane!.scrollTop = 120;
      fireEvent.scroll(pane!);
      act(() => { for (const callback of [...callbacks]) callback(); });
      expect(reading(newInput ? '3:1' : '4:1')).toBe(heldOffset);
    } finally {
      view.unmount();
      Element.prototype.getBoundingClientRect = originalRect;
      if (originalObserver) globalThis.ResizeObserver = originalObserver;
      else Reflect.deleteProperty(globalThis, 'ResizeObserver');
    }
  });

  it('closes by its button, by Escape and by a press beside it', async () => {
    const onClose = jest.fn();
    render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 1 }} onClose={onClose} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:1' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'bible.sheet.close' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    const beside = screen.getAllByRole('button', { name: 'bible.sheet.close', hidden: true }).find((button) => !dialog.contains(button));
    fireEvent.click(beside as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('keeps Tab inside the window: Shift+Tab from its first control does not reach the screen under it', async () => {
    render(
      <>
        <button type="button">Next block</button>
        <VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 1 }} onClose={jest.fn()} />
      </>
    );
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:1' });
    const close = within(dialog).getByRole('button', { name: 'bible.sheet.close' });
    expect(dialog).toHaveFocus();
    close.focus();
    // Round to the last control of the window — the text itself — and not out of it.
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(dialog.querySelector('[tabindex="0"]')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Next block' })).not.toHaveFocus();
  });

  it('leaves focus where the person put it when the screen under it renders again', async () => {
    // A meeting renders every second for its timer, with a new close callback each time.
    const reference = { bible: 'rst' as const, book: 'Ruth', chapter: 1, fromVerse: 1 };
    const { rerender } = render(<VerseSheet reference={reference} onClose={() => undefined} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:1' });
    await waitFor(() => expect(lit(dialog)).toEqual(['1:1']));
    const text = dialog.querySelector<HTMLElement>('[tabindex="0"]') as HTMLElement;
    text.focus();
    rerender(<VerseSheet reference={reference} onClose={() => undefined} />);
    expect(text).toHaveFocus();
  });

  it('lets Escape close the window only — the page under it does not leave', async () => {
    // The preaching timer answers Escape by going to the sermon list (PreachingTimer, useKeyboardShortcut).
    const leave = jest.fn();
    const close = jest.fn();
    function PreachingPage() {
      useKeyboardShortcut({ onEscape: leave, onBackspace: leave });
      return <VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 1 }} onClose={close} />;
    }
    render(<PreachingPage />);
    await screen.findByRole('dialog', { name: 'Ruth.1:1' });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.keyDown(document.body, { key: 'Backspace' });
    expect(close).toHaveBeenCalledTimes(1);
    expect(leave).not.toHaveBeenCalled();
  });

  it('gives the keyboard to a question asked over it', async () => {
    // The question comes later, as in life: the timer's ✕ pressed while the text is open.
    const page = (asking: boolean) => (
      <>
        <VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 1 }} onClose={jest.fn()} />
        <ConfirmModal isOpen={asking} onClose={jest.fn()} onConfirm={jest.fn()} title="End the sermon?" cancelText="Stay" />
      </>
    );
    const { rerender } = render(page(false));
    await screen.findByRole('dialog', { name: 'Ruth.1:1' });
    rerender(page(true));
    const stay = screen.getByRole('button', { name: 'Stay' });
    stay.focus();
    fireEvent.keyDown(stay, { key: 'Tab' });
    expect(screen.getAllByRole('button', { name: 'bible.sheet.close' }).some((button) => button === document.activeElement)).toBe(false);
  });

  it('says the text could not be read and reads it again on request', async () => {
    jest.mocked(fetchBookText).mockRejectedValueOnce(new Error('offline'));
    render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 1 }} onClose={jest.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:1' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'bible.retry' }));
    await waitFor(() => expect(lit(dialog)).toEqual(['1:1']));
  });

  // BUG-20261112-link-texts-stay-dots-after-reconnect, the same illness in the passage window: the text that
  // did not come is read again when the server is back in reach, without the person pressing the button.
  it('reports an isolated worker failure and fills the open passage when health answers', async () => {
    jest.mocked(fetchBookText).mockImplementation(jest.requireActual('@/utils/bibleText').fetchBookText);
    const fetchBook = jest.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503, headers: { [BIBLE_ASSET_NETWORK_FAILURE_HEADER]: '1' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify(ruth), { status: 200 }));
    const originalFetch = global.fetch;
    global.fetch = fetchBook as unknown as typeof fetch;
    try {
      render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 1 }} onClose={jest.fn()} />);
      const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:1' });
      await within(dialog).findByRole('button', { name: 'bible.retry' });
      expect(getConnectivityStatus()).toBe(false);
      act(() => reportServerReachable());
      await waitFor(() => expect(lit(dialog)).toEqual(['1:1']));
      expect(fetchBook.mock.calls.filter(([url]) => url === '/bible-text/rst/v1/ruth.json')).toHaveLength(2);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('reads the text again by itself when the server answers again', async () => {
    jest.mocked(fetchBookText).mockRejectedValueOnce(new Error('offline'));
    render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 1 }} onClose={jest.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:1' });
    await within(dialog).findByRole('button', { name: 'bible.retry' });
    act(() => reportServerUnreachable());
    act(() => reportServerReachable());
    await waitFor(() => expect(lit(dialog)).toEqual(['1:1']));
    expect(fetchBookText).toHaveBeenCalledTimes(2);
  });

  // Codex review, round 2, 2026-11-12: a return of the server lost again before the window acted on it.
  it('does not read the text when the server comes back and at once goes out of reach again', async () => {
    jest.mocked(fetchBookText).mockRejectedValue(new Error('offline'));
    render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 1 }} onClose={jest.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:1' });
    await within(dialog).findByRole('button', { name: 'bible.retry' });
    act(() => { reportServerUnreachable(); reportServerReachable(); reportServerUnreachable(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(fetchBookText).toHaveBeenCalledTimes(1);
  });

  it('does not read an opened passage again when the server comes back', async () => {
    render(<VerseSheet reference={{ bible: 'rst', book: 'Ruth', chapter: 1, fromVerse: 1 }} onClose={jest.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Ruth.1:1' });
    await waitFor(() => expect(lit(dialog)).toEqual(['1:1']));
    act(() => reportServerUnreachable());
    act(() => reportServerReachable());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(lit(dialog)).toEqual(['1:1']);
    expect(fetchBookText).toHaveBeenCalledTimes(1);
  });
});
