import { BESIDE_FRAME, BESIDE_FRAME_SCRIPT, besideAddress, heardFromFrame, hrefForPage, INSIDE_ATTRIBUTE, insideBeside, onDividerHeld, openScreen, tellDividerHeld } from '@/components/bible/beside/frame';

const link = (html: string) => {
  document.body.innerHTML = html;
  return document.querySelector('a') as HTMLAnchorElement;
};

describe('what the frame says to the page', () => {
  const frame = {} as Window;
  const said = (data: unknown, source: unknown = frame, origin = window.location.origin) => heardFromFrame({ data, source, origin } as MessageEvent, frame);

  it('is heard from this frame of this app only', () => {
    expect(said({ from: BESIDE_FRAME, ask: 'close' })).toEqual({ ask: 'close' });
    expect(said({ from: BESIDE_FRAME, ask: 'close' }, {})).toBeNull();
    expect(said({ from: BESIDE_FRAME, ask: 'close' }, frame, 'https://elsewhere.example')).toBeNull();
    expect(said({ ask: 'close' })).toBeNull();
    expect(heardFromFrame({ data: { from: BESIDE_FRAME, ask: 'close' }, source: null, origin: window.location.origin } as MessageEvent, null)).toBeNull();
  });

  it('opens addresses of the app, never another site', () => {
    expect(said({ from: BESIDE_FRAME, ask: 'open', href: '/sermons/1?a=b' })).toEqual({ ask: 'open', href: '/sermons/1?a=b' });
    for (const href of ['//elsewhere.example', '/\\elsewhere.example', 'https://elsewhere.example', 'javascript:alert(1)', '/\t/elsewhere.example', '/a/..//elsewhere.example']) {
      expect(said({ from: BESIDE_FRAME, ask: 'open', href })).toBeNull();
    }
  });
});

describe('the divider under the hand', () => {
  it('waits for the Bible while it asks to, never longer than a moment, and not at all when nobody asks', () => {
    expect(tellDividerHeld(null)()).toBe(true);
    expect(tellDividerHeld(window)()).toBe(true);
    const now = jest.spyOn(performance, 'now').mockReturnValue(1000);
    let rested: () => void = () => undefined;
    const stop = onDividerHeld((wait) => { rested = wait(); });
    const free = tellDividerHeld(window);
    expect(free()).toBe(false);
    rested();
    expect(free()).toBe(true);
    const never = tellDividerHeld(window);
    expect(never()).toBe(false);
    now.mockReturnValue(1500);
    expect(never()).toBe(true);
    stop();
    now.mockRestore();
  });
});

describe('a link pressed in the Bible', () => {
  it('leads the page to a screen of the app', () => {
    expect(hrefForPage(link('<a href="/sermons/7?mode=raw#x">s</a>'))).toBe('/sermons/7?mode=raw#x');
  });

  it('stays the frame’s own for the Bible, a new tab, a download and another site', () => {
    for (const html of ['<a href="/bible?book=john">b</a>', '<a href="/studies/1" target="_blank">n</a>', '<a href="/f" download>d</a>', '<a href="https://elsewhere.example/">e</a>']) {
      expect(hrefForPage(link(html))).toBeNull();
    }
  });
});

describe('a screen opened from the reader', () => {
  afterEach(() => document.documentElement.removeAttribute(INSIDE_ATTRIBUTE));

  it('is the page’s to open when the Bible stands beside one, so the frame never leaves the Bible', () => {
    const push = jest.fn();
    const told = jest.spyOn(window.parent, 'postMessage').mockImplementation(() => undefined);
    openScreen('/sermons/7', push);
    expect(push).toHaveBeenCalledWith('/sermons/7');
    expect(told).not.toHaveBeenCalled();
    document.documentElement.setAttribute(INSIDE_ATTRIBUTE, '');
    openScreen('/sermons/8', push);
    expect(push).toHaveBeenCalledTimes(1);
    expect(told).toHaveBeenCalledWith({ from: BESIDE_FRAME, ask: 'open', href: '/sermons/8' }, window.location.origin);
    told.mockRestore();
  });
});

describe('where it opens', () => {
  beforeEach(() => window.localStorage.clear());

  it('is the place last read on this device, in the Bible it is numbered in', () => {
    window.localStorage.setItem('bible:last-place', JSON.stringify({ slug: 'luke', chapter: 15, verse: 11, bible: 'rst' }));
    expect(besideAddress()).toBe('/bible?book=luke&at=15%3A11&tr=rst');
  });

  it('is the list of books when nothing was read yet', () => {
    expect(besideAddress()).toBe('/bible');
  });
});

describe('the frame’s own history', () => {
  /** The script as the frame runs it: a window of its own with a real history under it. */
  function framed({ name = BESIDE_FRAME, inFrame = true } = {}) {
    const root = document.createElement('html');
    const target = new EventTarget();
    const location = { origin: 'http://app.test', href: 'http://app.test/bible', reload: jest.fn() };
    const native = { pushes: 0 };
    class NativeHistory {
      state: unknown = { first: true };
      get length() { return 7; }
      pushState() { native.pushes += 1; }
      replaceState(state: unknown, _unused: string, url?: string) {
        this.state = state;
        if (url) location.href = new URL(url, location.href).href;
      }
      back() { native.pushes -= 100; }
    }
    const history = new NativeHistory() as unknown as History;
    const fake = Object.assign(target, { name, history, location, navigation: { currentEntry: { index: 3 } } }) as unknown as Window & { navigation?: unknown };
    Object.assign(fake, { parent: inFrame ? { location: { origin: 'http://app.test' } } : fake });
    new Function('window', 'document', 'setTimeout', BESIDE_FRAME_SCRIPT)(fake, { documentElement: root }, (run: () => void) => run());
    return { window: fake, history, location, native, root };
  }

  it('walks its own places without one entry added to the tab', () => {
    const { window: frame, history, location, native, root } = framed();
    const returned: unknown[] = [];
    frame.addEventListener('popstate', (event) => returned.push((event as PopStateEvent).state));
    history.pushState({ at: 'john' }, '', '/bible?book=john');
    history.pushState({ at: 'acts' }, '', '/bible?book=acts');
    expect(location.href).toBe('http://app.test/bible?book=acts');
    expect(history.length).toBe(3);
    history.back();
    expect(location.href).toBe('http://app.test/bible?book=john');
    history.back();
    history.back();
    expect(location.href).toBe('http://app.test/bible');
    history.go(2);
    expect(location.href).toBe('http://app.test/bible?book=acts');
    expect(returned).toEqual([{ at: 'john' }, { first: true }, { at: 'acts' }]);
    expect(native.pushes).toBe(0);
    expect(frame.navigation).toBeUndefined();
    expect(root.hasAttribute(INSIDE_ATTRIBUTE)).toBe(true);
  });

  it('forgets the way forward after a new place, and keeps a rewritten one', () => {
    const { history, location } = framed();
    history.pushState({}, '', '/bible?book=john');
    history.back();
    history.replaceState({ kept: 1 }, '', '/bible?book=mark');
    history.pushState({}, '', '/bible?book=acts');
    history.forward();
    expect(location.href).toBe('http://app.test/bible?book=acts');
    history.back();
    expect(location.href).toBe('http://app.test/bible?book=mark');
    expect(history.state).toEqual({ kept: 1 });
  });

  it.each([['another frame', { name: 'other' }], ['an ordinary tab', { inFrame: false }]])('leaves %s alone', (_what, where) => {
    const { history, native, root } = framed(where);
    history.pushState({}, '', '/bible?book=john');
    expect(native.pushes).toBe(1);
    expect(root.hasAttribute(INSIDE_ATTRIBUTE)).toBe(false);
  });

  it('is not this page', () => {
    expect(insideBeside()).toBe(false);
  });
});
