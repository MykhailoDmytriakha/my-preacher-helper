import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useState } from 'react';

import { besideChoice, resetBesideForTests } from '@/components/bible/beside/besideStore';
import { BibleBeside } from '@/components/bible/beside/BibleBeside';
import { FADES_AFTER } from '@/components/bible/beside/BibleSticker';
import { BESIDE_FRAME } from '@/components/bible/beside/frame';
import FormDialog from '@/components/ui/FormDialog';
import { useModalLayer } from '@/hooks/useModalLayer';
import { pageWidth } from '@/utils/pageWidth';

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));

const WIDTH = 1008; // 1000 px without the divider
const HEIGHT = 800;
let width = WIDTH;

const area = () => document.querySelector('[data-bible-beside]') as HTMLElement;
const sticker = () => document.querySelector('[data-sticker]') as HTMLElement;
const divider = () => screen.getByRole('button', { name: 'bible.beside.divider' });
const frame = () => document.querySelector('iframe') as HTMLIFrameElement;
const kept = () => JSON.parse(window.localStorage.getItem('bible:beside') ?? '{}') as Record<string, unknown>;

/** jsdom has no PointerEvent: a mouse event with the pointer's fields. */
function pointer(target: Element | Window, type: string, x: number, y: number, pointerType = 'mouse') {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
  fireEvent(target, event);
}
function drag(target: Element, from: [number, number], ...points: [number, number][]) {
  pointer(target, 'pointerdown', ...from);
  for (const point of points) pointer(window, 'pointermove', ...point);
  last = points[points.length - 1] ?? from;
}
/** Let go where the pointer last was. */
const drop = () => pointer(window, 'pointerup', ...last);
let last: [number, number] = [0, 0];
/** A press of the mouse, whole: down, up, click. */
function press(target: Element) {
  pointer(target, 'pointerdown', 0, 0);
  last = [0, 0];
  drop();
  fireEvent.click(target, { detail: 1 });
}
const say = (word: object) => act(() => {
  window.dispatchEvent(new MessageEvent('message', { data: { from: BESIDE_FRAME, ...word }, origin: window.location.origin, source: frame().contentWindow }));
});

const mounts = jest.fn();
function Page() {
  const [text, setText] = useState('');
  useEffect(() => { mounts(); }, []);
  return <textarea aria-label="typed" value={text} onChange={(event) => setText(event.target.value)} />;
}
const screenOf = (away = false, page = '/sermons/1') => <div><nav data-whole-window="" /><Page /><BibleBeside away={away} page={page} /></div>;

beforeEach(() => {
  jest.useFakeTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.cookie = 'bible-beside=; path=/; max-age=0';
  resetBesideForTests();
  mockPush.mockReset();
  mounts.mockReset();
  width = WIDTH;
  jest.spyOn(document.documentElement, 'clientWidth', 'get').mockImplementation(() => width);
  Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: HEIGHT });
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: HTMLElement) {
    const { left, top, width: wide, height } = this.style;
    if (this.hasAttribute('data-sticker')) return { left: parseFloat(left), top: parseFloat(top) || 0, width: parseFloat(wide), height: parseFloat(height) } as DOMRect;
    const box = this.hasAttribute('data-bible-beside') ? { left: 0, top: 0, width, height: HEIGHT } : { left: 0, top: 0, width: 0, height: 0 };
    return { ...box, x: 0, y: 0, right: box.width, bottom: box.height, toJSON: () => box } as DOMRect;
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('the sticker', () => {
  it('opens the Bible beside the page at half of the window, and the page gets the rest', () => {
    render(screenOf());
    expect(frame()).toBeNull();
    press(sticker());
    expect(area()).toHaveAttribute('data-bible-beside', 'open');
    expect(frame()).toHaveAttribute('name', BESIDE_FRAME);
    expect(pageWidth()).toBe(500);
  });

  it('pulled towards the middle brings the Bible out; let go too early, it stays closed', () => {
    render(screenOf());
    drag(sticker(), [1000, 400], [900, 402]);
    expect(screen.getByText('bible.beside.willClose')).toBeInTheDocument();
    drop();
    expect(area()).toHaveAttribute('data-bible-beside', 'closed');
    drag(sticker(), [1000, 400], [900, 402], [600, 402]);
    drop();
    expect(area()).toHaveAttribute('data-bible-beside', 'open');
    expect(kept().ratio).toBeCloseTo(0.4);
  });

  it('a press whose moves went to the page’s scroll bar drags nothing', () => {
    render(screenOf());
    drag(sticker(), [1000, 400]);
    last = [600, 402];
    drop();
    expect(area()).toHaveAttribute('data-bible-beside', 'closed');
  });

  it('pulled along its edge is carried, turns into a ribbon at the top and does not open', () => {
    render(screenOf());
    drag(sticker(), [1000, 400], [1000, 300], [300, 40]);
    drop();
    fireEvent.click(sticker(), { detail: 1 });
    expect(sticker()).toHaveAttribute('data-sticker', 'top');
    expect(within(sticker()).queryByText('bible.title')).toBeNull();
    expect(area()).toHaveAttribute('data-bible-beside', 'closed');
    expect(kept()).toMatchObject({ edge: 'top', side: 'left' });
    press(sticker());
    expect(area()).toHaveAttribute('data-bible-beside', 'open');
    expect(document.documentElement.style.getPropertyValue('--page-left')).toBe('508px');
  });
});

describe('the sticker let go', () => {
  const wait = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
  const top = () => parseFloat(sticker().style.top);
  const left = () => parseFloat(sticker().style.left);
  /** Every place it is given for two seconds, one after another. */
  const places = (at: () => number) => {
    const all = [at()];
    for (let ms = 0; ms < 2000; ms += 10) {
      wait(10);
      if (at() !== all[all.length - 1]) all.push(at());
    }
    return all;
  };
  const settled = () => {
    render(screenOf());
    wait(2000);
    expect(top()).toBe(336);
  };

  it('after a quick move stays where the hand left it, never back where it was taken', () => {
    settled();
    drag(sticker(), [1000, 400], [1000, 600]);
    const inHand = top();
    expect(inHand).toBe(536);
    drop();
    expect(places(top)).toEqual([inHand]);
    expect(sticker()).not.toHaveAttribute('data-unmeasured');
  });

  it('is where the pointer was let go, even past the last move heard', () => {
    settled();
    drag(sticker(), [1000, 400], [1000, 300]);
    last = [1000, 200];
    drop();
    expect(places(top)).toEqual([136]);
  });

  it('carried to another edge, or again at once, does not come back either', () => {
    settled();
    drag(sticker(), [1000, 400], [1000, 300], [500, 40]);
    drop();
    expect(sticker()).toHaveAttribute('data-sticker', 'top');
    const first = left();
    drag(sticker(), [500, 40], [300, 40]);
    drop();
    expect(left()).toBeLessThan(first);
    expect(places(left)).toHaveLength(1);
  });

  it('on a taken place goes from there to the nearest free one, once', () => {
    settled();
    const button = document.body.appendChild(document.createElement('button'));
    button.getBoundingClientRect = () => ({ left: 900, right: 1008, top: 180, bottom: 220, width: 108, height: 40 }) as DOMRect;
    document.elementsFromPoint = (_x, y) => (y >= 180 && y <= 220 ? [button] : []);
    try {
      drag(sticker(), [1000, 400], [1000, 210]);
      const inHand = top();
      drop();
      const all = places(top);
      expect(all).toHaveLength(1);
      expect(all[0]).not.toBe(inHand);
      expect(Math.abs(all[0] - inHand)).toBeLessThan(100);
    } finally {
      button.remove();
      delete (document as unknown as Record<string, unknown>).elementsFromPoint;
    }
  });

  it('is held by the point it was taken by', () => {
    settled();
    drag(sticker(), [1000, 440], [1000, 430]);
    expect(top()).toBe(326);
    drop();
  });

  it('is no longer carried once the page has gone to a screen without it', () => {
    const { rerender } = render(screenOf());
    wait(2000);
    drag(sticker(), [1000, 400], [1000, 300]);
    const before = kept();
    rerender(screenOf(true, '/groups/1/conduct'));
    pointer(window, 'pointermove', 1000, 600);
    drop();
    expect(kept()).toEqual(before);
  });

  it('at the top is a part of the app’s bar, the same element all the way, and moves with it', () => {
    settled();
    const held = sticker();
    drag(held, [1000, 400], [1000, 300], [500, 40]);
    drop();
    expect(sticker()).toBe(held);
    expect(document.querySelector('[data-whole-window]')).toContainElement(held);
    expect(held.style.top).toBe('');
    drag(held, [500, 20], [500, 60], [1000, 400]);
    drop();
    expect(sticker()).toBe(held);
    expect(held).toHaveAttribute('data-sticker', 'right');
  });
});

describe('the sticker nobody needs', () => {
  const faded = () => sticker().hasAttribute('data-faded');
  const wait = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

  it('fades after a while, and comes back as the pointer nears it or its edge of the window', () => {
    render(screenOf());
    expect(faded()).toBe(false);
    wait(FADES_AFTER);
    expect(faded()).toBe(true);
    act(() => pointer(window, 'pointermove', 500, 400));
    expect(faded()).toBe(true);
    act(() => pointer(window, 'pointermove', 920, 400));
    expect(faded()).toBe(false);
    wait(FADES_AFTER);
    act(() => pointer(window, 'pointermove', 990, 40));
    expect(faded()).toBe(false);
  });

  it('is shown anew on every page, for the keyboard and for a finger', () => {
    const { rerender } = render(screenOf());
    wait(FADES_AFTER);
    rerender(screenOf(false, '/series/2'));
    expect(faded()).toBe(false);
    wait(FADES_AFTER);
    act(() => sticker().focus());
    expect(faded()).toBe(false);
    wait(FADES_AFTER);
    act(() => pointer(window, 'pointerdown', 1000, 400, 'touch'));
    expect(faded()).toBe(false);
  });

  it('opens the Bible while faded as well', () => {
    render(screenOf());
    wait(FADES_AFTER);
    press(sticker());
    expect(area()).toHaveAttribute('data-bible-beside', 'open');
  });

  it('stays whole in its place over words, dimmed, and bright under the pointer', () => {
    render(screenOf());
    const words = document.body.appendChild(document.createElement('img'));
    words.getBoundingClientRect = () => ({ left: 900, right: 1008, top: 0, bottom: 800, width: 108, height: 800 }) as DOMRect;
    document.elementsFromPoint = () => [words];
    try {
      wait(2000);
      expect(sticker().style.width).toBe('28px');
      expect(sticker()).toHaveAttribute('data-over');
      fireEvent.pointerEnter(sticker());
      expect(sticker()).not.toHaveAttribute('data-over');
    } finally {
      words.remove();
      delete (document as unknown as Record<string, unknown>).elementsFromPoint;
    }
  });

  it('makes way for a button, goes back when the button has gone, and moves only once the scroll has stopped', () => {
    render(screenOf());
    wait(2000);
    const own = sticker().style.top;
    const button = document.body.appendChild(document.createElement('button'));
    let at = 300;
    button.getBoundingClientRect = () => ({ left: 900, right: 1008, top: at, bottom: at + 40, width: 108, height: 40 }) as DOMRect;
    document.elementsFromPoint = (_x, y) => (y >= at && y <= at + 40 ? [button] : []);
    const scroll = () => act(() => { window.dispatchEvent(new Event('scroll')); });
    try {
      at = 380;
      scroll();
      wait(100);
      expect(sticker().style.top).toBe(own);
      expect(sticker()).toHaveAttribute('data-over');
      wait(200);
      expect(sticker().style.top).not.toBe(own);
      expect(sticker()).not.toHaveAttribute('data-over');
      at = 5000;
      scroll();
      wait(300);
      expect(sticker().style.top).toBe(own);
    } finally {
      button.remove();
      delete (document as unknown as Record<string, unknown>).elementsFromPoint;
    }
  });

  it('does not load the Bible until it is opened', () => {
    render(screenOf());
    fireEvent.pointerEnter(sticker());
    act(() => sticker().focus());
    expect(frame()).toBeNull();
  });
});

describe('the divider', () => {
  const opened = () => {
    render(screenOf());
    press(sticker());
  };

  it('is dragged, says both shares, and holds at a ready layout', () => {
    opened();
    drag(divider(), [500, 300], [560, 300], [670, 300]);
    expect(screen.getByText('33 %')).toBeInTheDocument();
    expect(screen.getByText('67 %')).toBeInTheDocument();
    drop();
    expect(kept().ratio).toBeCloseTo(1 / 3);
  });

  it('Escape in the middle of a pull puts the divider back, and closes no window of the page', () => {
    opened();
    const was = kept().ratio;
    const page = jest.fn();
    document.addEventListener('keydown', page);
    drag(divider(), [500, 300], [560, 300], [670, 300]);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(page).not.toHaveBeenCalled();
    expect(screen.queryByText('33 %')).not.toBeInTheDocument();
    drop();
    expect(kept().ratio).toBe(was);
    // At rest the key is the page's again.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(page).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', page);
  });

  it('tells the Bible at the press that its width is about to change', () => {
    opened();
    const heard = jest.fn();
    (frame().contentWindow as Window).addEventListener('beside:divider-held', heard);
    pointer(divider(), 'pointerdown', 500, 300);
    expect(heard).toHaveBeenCalledTimes(1);
    drop();
  });

  // One of two tries on a busy iPad simulator, 2026-12-27: the hand's first moves came before the frame, and the new width was
  // laid out at the place before the glide.
  it('keeps the width while the Bible brings its gliding text to rest, and then goes where the hand is', () => {
    opened();
    // The wait has its own longest (400 ms): a slow machine must not reach it between two lines.
    const clock = jest.spyOn(performance, 'now').mockReturnValue(performance.now());
    let rested: () => void = () => undefined;
    (frame().contentWindow as Window).addEventListener('beside:divider-held', (event) => { rested = (event as CustomEvent<() => () => void>).detail(); });
    drag(divider(), [500, 300], [560, 300], [670, 300]);
    expect(screen.queryByText('33 %')).not.toBeInTheDocument();
    rested();
    pointer(window as unknown as HTMLElement, 'pointermove', 670, 300);
    expect(screen.getByText('33 %')).toBeInTheDocument();
    drop();
    expect(kept().ratio).toBeCloseTo(1 / 3);
    clock.mockRestore();
  });

  it('let go before the text came to rest, it stands where the hand left it', () => {
    opened();
    (frame().contentWindow as Window).addEventListener('beside:divider-held', (event) => { (event as CustomEvent<() => () => void>).detail(); });
    drag(divider(), [500, 300], [560, 300], [670, 300]);
    drop();
    expect(kept().ratio).toBeCloseTo(1 / 3);
  });

  it('dragged under 13 % closes the Bible, and it opens next time at the width it had', () => {
    opened();
    drag(divider(), [500, 300], [600, 300], [900, 300]);
    drop();
    expect(area()).toHaveAttribute('data-bible-beside', 'closed');
    expect(pageWidth()).toBe(WIDTH);
    press(sticker());
    expect(pageWidth()).toBe(500);
  });

  it('a drag the system took away leaves the width as it was', () => {
    opened();
    drag(divider(), [500, 300], [560, 300], [800, 300]);
    pointer(window, 'pointercancel', 0, 0);
    expect(area()).toHaveAttribute('data-bible-beside', 'open');
    expect(pageWidth()).toBe(500);
  });

  it('shows its two buttons under the pointer and puts them away by itself', () => {
    opened();
    const swap = screen.getByRole('button', { name: 'bible.beside.swap' });
    const awake = () => swap.hasAttribute('data-awake');
    fireEvent.pointerEnter(divider());
    expect(awake()).toBe(true);
    act(() => { jest.advanceTimersByTime(2499); });
    expect(awake()).toBe(true);
    act(() => { jest.advanceTimersByTime(1); });
    expect(awake()).toBe(false);
    fireEvent.pointerEnter(divider());
    fireEvent.pointerLeave(divider());
    fireEvent.pointerEnter(swap);
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(awake()).toBe(true);
    fireEvent.pointerLeave(swap);
    act(() => { jest.advanceTimersByTime(900); });
    expect(awake()).toBe(false);
  });

  it('hears a finger as it lifts, and only over the button', () => {
    opened();
    const swap = screen.getByRole('button', { name: 'bible.beside.swap' });
    const side = kept().side ?? 'right';
    const lift = (x: number) => fireEvent.touchEnd(swap, { changedTouches: [{ clientX: x, clientY: 0 }] });
    lift(60);
    expect(kept().side ?? 'right').toBe(side);
    // The click that would follow is stopped: it would press twice.
    expect(lift(0)).toBe(false);
    expect(kept().side).not.toBe(side);
  });

  it('keeps them longer after a finger, which has yet to come to them', () => {
    opened();
    const swap = screen.getByRole('button', { name: 'bible.beside.swap' });
    const finger = (type: string) => { const event = new MouseEvent(type, { bubbles: true }); Object.defineProperty(event, 'pointerType', { value: 'touch' }); fireEvent(divider(), event); };
    finger('pointerover');
    finger('pointerout');
    act(() => { jest.advanceTimersByTime(2400); });
    expect(swap).toHaveAttribute('data-awake');
    act(() => { jest.advanceTimersByTime(100); });
    expect(swap).not.toHaveAttribute('data-awake');
  });

  it('does not follow the spring of a page pulled past its bottom or its top, and hears the bar move at rest', () => {
    opened();
    const bar = document.querySelector('[data-whole-window]') as HTMLElement;
    let bottom = 65;
    bar.getBoundingClientRect = () => ({ top: bottom - 65, bottom, height: 65 }) as DOMRect;
    jest.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(HEIGHT + 500);
    let scrollY = 0;
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    const scrollTo = (y: number, barAt: number) => {
      scrollY = y;
      bottom = barAt;
      act(() => { window.dispatchEvent(new Event('scroll')); });
      return area().style.top;
    };
    try {
      expect(scrollTo(500, 65)).toBe('65px');
      expect([scrollTo(540, 25), scrollTo(620, -55), scrollTo(503, 62), scrollTo(500, 65)]).toEqual(['65px', '65px', '65px', '65px']);
      expect([scrollTo(-30, 95), scrollTo(-2, 67)]).toEqual(['65px', '65px']);
      expect(scrollTo(0, 102)).toBe('102px');
    } finally {
      delete (window as unknown as Record<string, unknown>).scrollY;
    }
  });

  it('stands on the side it was put to after a reload that lost the device’s storage', () => {
    opened();
    fireEvent.click(screen.getByRole('button', { name: 'bible.beside.swap' }));
    expect(kept().side).toBe('left');
    window.localStorage.clear();
    resetBesideForTests();
    cleanup();
    render(screenOf());
    expect(area()).toHaveAttribute('data-bible-beside', 'open');
    expect(document.documentElement.style.getPropertyValue('--page-left')).toBe('508px');
  });

  it('swaps the sides with the width kept, and the sticker then stands where the Bible was', () => {
    opened();
    fireEvent.click(screen.getByRole('button', { name: 'bible.beside.swap' }));
    expect(document.documentElement.style.getPropertyValue('--page-left')).toBe('508px');
    expect(document.documentElement.style.getPropertyValue('--page-right')).toBe('0px');
    say({ ask: 'close' });
    expect(sticker()).toHaveAttribute('data-sticker', 'left');
  });

  it('opens five layouts by the right button, by Enter and by a finger held on it; Escape closes them', () => {
    opened();
    const pictures = () => screen.queryByRole('group', { name: 'bible.beside.chooseLayout' });
    fireEvent.contextMenu(divider());
    expect(within(pictures() as HTMLElement).getAllByRole('button')).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'bible.beside.layouts.half' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(pictures()).toBeNull();
    press(divider());
    expect(pictures()).toBeNull();
    fireEvent.click(divider(), { detail: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'bible.beside.layouts.threeQuarters' }));
    expect(pictures()).toBeNull();
    expect(pageWidth()).toBe(250);
    pointer(divider(), 'pointerdown', 250, 300, 'touch');
    act(() => { jest.advanceTimersByTime(500); });
    expect(pictures()).not.toBeNull();
  });

  it('is moved by the arrows', () => {
    opened();
    fireEvent.keyDown(divider(), { key: 'ArrowRight' });
    expect(pageWidth()).toBe(520);
  });
});

describe('one move', () => {
  const root = document.documentElement;
  const moves: { change: () => void; finish: () => void }[] = [];
  const started = jest.fn();
  beforeEach(() => {
    moves.length = 0;
    started.mockReset();
    Object.assign(document, { startViewTransition: (change: () => void) => {
      let finish = () => {};
      const finished = new Promise<void>((resolve) => { finish = resolve; });
      moves.push({ change, finish });
      started(root.getAttribute('data-beside-move'), root.style.getPropertyValue('--beside-travel'));
      return { ready: Promise.reject(new Error('skipped')), finished, updateCallbackDone: Promise.resolve() };
    } });
  });
  afterEach(() => { delete (document as unknown as Record<string, unknown>).startViewTransition; });
  const change = (at: number) => act(() => moves[at].change());

  it('opens in one change, marked for the time of the move only', async () => {
    render(screenOf());
    press(sticker());
    expect(started).toHaveBeenLastCalledWith('open', '-508px');
    expect(pageWidth()).toBe(WIDTH);
    change(0);
    expect(pageWidth()).toBe(500);
    await act(async () => { moves[0].finish(); });
    expect(root.hasAttribute('data-beside-move')).toBe(false);
  });

  it('a move cut short by another leaves the marks to it', async () => {
    render(screenOf());
    press(sticker());
    change(0);
    fireEvent.click(screen.getByRole('button', { name: 'bible.beside.swap' }));
    await act(async () => { moves[0].finish(); });
    expect(root.getAttribute('data-beside-move')).toBe('swap');
    change(1);
    await act(async () => { moves[1].finish(); });
    expect(root.hasAttribute('data-beside-move')).toBe(false);
  });

  it('let go to close, the Bible stands where it was dropped until the move takes it', () => {
    render(screenOf());
    press(sticker());
    change(0);
    drag(divider(), [500, 300], [600, 300], [900, 300]);
    drop();
    expect(started).toHaveBeenLastCalledWith('close', '-108px');
    expect(pageWidth()).toBe(900);
    change(1);
    expect(pageWidth()).toBe(WIDTH);
  });

  it('a drag itself is not a move', () => {
    render(screenOf());
    press(sticker());
    change(0);
    drag(divider(), [500, 300], [560, 300], [600, 300]);
    drop();
    expect(moves).toHaveLength(1);
    expect(pageWidth()).toBe(600);
  });
});

describe('the page beside it', () => {
  it('does not take a press on the sticker or the divider for one outside its form, nor lose the cursor', () => {
    render(screenOf());
    const outside = jest.fn();
    document.addEventListener('mousedown', outside);
    for (const target of [sticker, divider]) {
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
      fireEvent(target(), down);
      // Prevented, it moves no focus and starts no selection.
      expect(down.defaultPrevented).toBe(true);
      if (target === sticker) press(sticker());
    }
    document.removeEventListener('mousedown', outside);
    expect(outside).not.toHaveBeenCalled();
    const field = screen.getByLabelText('typed');
    field.focus();
    fireEvent.contextMenu(divider());
    expect(field).toHaveFocus();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('group')).toBeNull();
    fireEvent.click(divider(), { detail: 0 });
    expect(screen.getByRole('button', { name: 'bible.beside.layouts.half' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(divider()).toHaveFocus();
  });

  it('is never mounted again: what was typed and the field itself stay through every change', () => {
    const { rerender } = render(screenOf());
    const field = screen.getByLabelText('typed');
    fireEvent.change(field, { target: { value: 'not saved' } });
    press(sticker());
    drag(divider(), [500, 300], [560, 300], [700, 300]);
    drop();
    fireEvent.click(screen.getByRole('button', { name: 'bible.beside.swap' }));
    fireEvent.contextMenu(divider());
    fireEvent.click(screen.getByRole('button', { name: 'bible.beside.layouts.quarter' }));
    say({ ask: 'close' });
    rerender(screenOf(true));
    rerender(screenOf());
    expect(screen.getByLabelText('typed')).toBe(field);
    expect(field).toHaveValue('not saved');
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('takes the keyboard from the Bible for the layouts, or Escape would stay in the frame', () => {
    render(screenOf());
    press(sticker());
    frame().tabIndex = 0;
    frame().focus();
    fireEvent.contextMenu(divider());
    expect(screen.getByRole('button', { name: 'bible.beside.layouts.half' })).toHaveFocus();
  });

  it('has the whole window while the Bible is away, and the same Bible when it returns', () => {
    const { rerender } = render(screenOf());
    press(sticker());
    const bible = frame();
    rerender(screenOf(true));
    expect(area()).not.toBeVisible();
    expect(pageWidth()).toBe(WIDTH);
    rerender(screenOf());
    expect(pageWidth()).toBe(500);
    expect(frame()).toBe(bible);
  });

  it('has no sticker on a narrow window, nor any work for one', () => {
    width = 899;
    render(screenOf());
    expect(area()).not.toBeVisible();
    expect(sticker()).toBeNull();
  });

  it('stands under the bar the shell drew after a sermon was preached without one', () => {
    const withBar = (bar: boolean, away: boolean, page: string) => <div>{bar ? <nav data-whole-window="" /> : null}<BibleBeside away={away} page={page} /></div>;
    const { rerender } = render(withBar(false, true, '/sermons/1/plan'));
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: HTMLElement) {
      return { left: 0, top: 0, width: WIDTH, height: 65, right: WIDTH, bottom: this.hasAttribute('data-whole-window') ? 65 : HEIGHT } as DOMRect;
    });
    rerender(withBar(true, false, '/sermons/1'));
    expect(area().style.top).toBe('65px');
  });

  it('finds the side, the width and the open Bible after a reload', () => {
    const { unmount } = render(screenOf());
    press(sticker());
    fireEvent.click(screen.getByRole('button', { name: 'bible.beside.swap' }));
    fireEvent.keyDown(divider(), { key: 'ArrowRight' });
    unmount();
    resetBesideForTests();
    render(screenOf());
    expect(area()).toHaveAttribute('data-bible-beside', 'open');
    expect(besideChoice.read()).toMatchObject({ side: 'left', ratio: 0.52 });
    expect(pageWidth()).toBe(480);
  });

  it('is not taken from under a window open in it: the link gets a tab of its own', () => {
    render(screenOf());
    press(sticker());
    const layer = document.body.appendChild(document.createElement('div'));
    layer.setAttribute('aria-modal', 'true');
    layer.setAttribute('role', 'dialog');
    const opened = jest.spyOn(window, 'open').mockReturnValue({} as Window);
    say({ ask: 'open', href: '/settings/bible' });
    expect(mockPush).not.toHaveBeenCalled();
    expect(opened).toHaveBeenCalledWith('/settings/bible', '_blank');
    layer.remove();
  });

  it('keeps the sticker under a bar that a notice pushed down', async () => {
    let bar = 65;
    render(<div id="app-shell">{screenOf()}</div>);
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: HTMLElement) {
      return { left: 0, top: 0, width: WIDTH, height: HEIGHT, right: WIDTH, bottom: this.hasAttribute('data-whole-window') ? bar : HEIGHT } as DOMRect;
    });
    bar = 101;
    await act(async () => { document.getElementById('app-shell')?.prepend(document.createElement('div')); });
    expect(area().style.top).toBe('101px');
  });

  it('goes where a link of the Bible leads', () => {
    render(screenOf());
    press(sticker());
    say({ ask: 'open', href: '/sermons/7' });
    expect(mockPush).toHaveBeenCalledWith('/sermons/7');
    expect(area()).toHaveAttribute('data-bible-beside', 'open');
  });
});

// SYNC-20261227-bible-sticker-under-a-form: the form's shade lay over the sticker, and the Bible could not be opened.
describe('while a form of the page stands', () => {
  const closed = jest.fn();
  const Form = ({ open }: { open: boolean }) => (open ? <FormDialog title="A thought" onClose={closed} dismissOnBackdrop footer={<button type="button">save</button>}><textarea aria-label="thought" /></FormDialog> : null);
  const withForm = (open: boolean) => <div><nav data-whole-window="" /><BibleBeside away={false} page="/sermons/1" /><Form open={open} /></div>;
  const thought = () => screen.getByLabelText('thought') as HTMLTextAreaElement;

  it('stands over it, and goes back to the bar with it', () => {
    const view = render(withForm(false));
    expect(sticker().parentElement).toBe(document.querySelector('nav'));
    view.rerender(withForm(true));
    expect(sticker().parentElement).toBe(document.body);
    expect(document.querySelectorAll('[data-sticker]')).toHaveLength(1);
    view.rerender(withForm(false));
    expect(sticker().parentElement).toBe(document.querySelector('nav'));
  });

  it.each(['side', 'top', 'bottom'] as const)('from the %s opens the Bible; the form, its words and its cursor stay', (edge) => {
    besideChoice.save({ edge });
    render(withForm(true));
    const field = thought();
    fireEvent.change(field, { target: { value: 'written so far' } });
    field.focus();
    field.setSelectionRange(3, 7);
    expect(sticker().style.top).not.toBe('');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    sticker().dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    press(sticker());
    expect(area()).toHaveAttribute('data-bible-beside', 'open');
    expect(thought()).toBe(field);
    expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(['written so far', 3, 7]);
    expect(field).toHaveFocus();
    expect(closed).not.toHaveBeenCalled();
  });

  it('closed from the Bible itself, the keyboard goes back to the field, not to the sticker behind the window', () => {
    render(withForm(true));
    thought().focus();
    press(sticker());
    frame().focus();
    say({ ask: 'close' });
    expect(area()).toHaveAttribute('data-bible-beside', 'closed');
    expect(thought()).toHaveFocus();
    expect(closed).not.toHaveBeenCalled();
  });

  it('nor under another window opened over the field’s own', () => {
    const over = (open: boolean) => <>{withForm(true)}{open ? <FormDialog title="A day" onClose={closed} layerClassName="z-[130]" footer={<button type="button">ok</button>}><p>calendar</p></FormDialog> : null}</>;
    const view = render(over(false));
    thought().focus();
    press(sticker());
    view.rerender(over(true));
    frame().focus();
    say({ ask: 'close' });
    expect(thought()).not.toHaveFocus();
  });

  it('nor to a field of the page the window covers', () => {
    const behind = (open: boolean) => <div><nav data-whole-window="" /><Page /><BibleBeside away={false} page="/sermons/1" /><Form open={open} /></div>;
    const view = render(behind(false));
    screen.getByLabelText('typed').focus();
    screen.getByLabelText('typed').blur();
    view.rerender(behind(true));
    press(sticker());
    frame().focus();
    say({ ask: 'close' });
    expect(screen.getByLabelText('typed')).not.toHaveFocus();
  });

  // BUG-20261227-bible-sticker-out-of-tab-over-a-form: Tab went round inside the form, past a sticker in sight.
  it('is a step of the form’s ring for the keyboard, both ways, and then the divider is', () => {
    render(withForm(true));
    act(() => { jest.advanceTimersByTime(300); });
    const save = screen.getByRole('button', { name: 'save' });
    const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement as Element, { key: 'Tab', shiftKey });
    save.focus();
    tab();
    expect(sticker()).toHaveFocus();
    tab();
    expect(thought()).toHaveFocus();
    tab(true);
    expect(sticker()).toHaveFocus();
    tab(true);
    expect(save).toHaveFocus();
    press(sticker());
    save.focus();
    tab();
    // Into the Bible itself; its text, its divider and the divider's buttons are the browser's own walk.
    expect(frame()).toHaveFocus();
    // Back out of it: into the window, not to the page under it.
    document.querySelector<HTMLElement>('[data-back-to-window]')?.focus();
    expect(save).toHaveFocus();
    thought().focus();
    tab(true);
    expect(divider()).toHaveFocus();
    expect(tab()).toBe(true);
    expect(closed).not.toHaveBeenCalled();
  });

  it('a question asked over the form keeps the keyboard to itself', () => {
    const Question = () => {
      const layer = useModalLayer({ onClose: closed });
      return <div {...layer} style={{ zIndex: 300 }}><div role="dialog" aria-modal="true"><button type="button">keep</button><button type="button">discard</button></div></div>;
    };
    render(<>{withForm(true)}<Question /></>);
    press(sticker());
    screen.getByRole('button', { name: 'discard' }).focus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Tab' });
    expect(screen.getByRole('button', { name: 'keep' })).toHaveFocus();
  });
});
