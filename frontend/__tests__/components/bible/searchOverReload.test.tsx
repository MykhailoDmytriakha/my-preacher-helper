import { act, render } from '@testing-library/react';
import * as mockReact from 'react';

type Found = typeof import('@/components/bible/search/foundInBible');
type Last = typeof import('@/components/bible/search/lastSearch');

const matcher = { term: 'love', pattern: false, tooShort: false, key: 'love', test: (word: string) => word.startsWith('lov') };
const verse = { key: 'John 3:16', bookId: 'John', chapter: 3, verse: 16, text: 'For God so loved the world' };
/** The page's memory is gone, the tab's storage stays. */
const reloaded = <T,>(read: () => T): T => {
  let result: T | undefined;
  jest.isolateModules(() => {
    jest.doMock('react', () => mockReact);
    result = read();
  });
  return result as T;
};
let account: string | undefined;
let arrived = 'reload';
const ownModule = <T,>(path: string): T => {
  (require('@/components/bible/search/overReload') as typeof import('@/components/bible/search/overReload')).bindSearchOwner(() => account);
  return jest.requireActual(path) as T;
};
const foundModule = () => reloaded(() => ownModule<Found>('@/components/bible/search/foundInBible'));
const kept = (part: string) => window.sessionStorage.getItem(`bible:search-now:page:${part}`);

beforeEach(() => {
  jest.useFakeTimers();
  window.sessionStorage.clear();
  account = 'one';
  arrived = 'reload';
  performance.getEntriesByType = (() => [{ type: arrived }]) as unknown as typeof performance.getEntriesByType;
  jest.spyOn(performance, 'now').mockReturnValue(2000);
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function shownBy(found: Found) {
  const seen: { search?: ReturnType<Found['useFoundSearch']>; chosen?: string | null } = {};
  const Probe = () => {
    seen.search = found.useFoundSearch();
    seen.chosen = found.useChosenFound();
    return null;
  };
  render(<Probe />);
  return seen;
}

it('the found verses, the one chosen and the place in their list come back, their words lit', () => {
  const before = foundModule();
  before.showFound({ bible: 'kjv', line: 'love of God', asWords: false, byThought: { verses: [verse], windowOrder: [verse.key], matchers: [matcher] } }, verse.key);
  before.keepFoundList({ of: 'list', range: { from: 0, to: 40 }, top: 320, pressed: verse.key });
  act(() => { jest.advanceTimersByTime(300); });
  const after = foundModule();
  const { search, chosen } = shownBy(after);
  expect(search).toMatchObject({ bible: 'kjv', line: 'love of God', byThought: { verses: [verse], windowOrder: [verse.key] } });
  expect(chosen).toBe(verse.key);
  expect(after.foundListPlace('list')).toMatchObject({ top: 320, range: { from: 0, to: 40 } });
  const [lit] = search?.byThought?.matchers ?? [];
  expect(lit.testSurface?.('loved', 'loved')).toBe(true);
  expect(lit.testSurface?.('world', 'world')).toBe(false);
});

it('what was closed is not brought back', () => {
  const before = foundModule();
  before.showFound({ bible: 'kjv', line: 'bread', asWords: false });
  act(() => { jest.advanceTimersByTime(300); });
  before.closeFound();
  expect(kept('found')).toBeNull();
  expect(shownBy(foundModule()).search).toBeNull();
});

it('is shown only to the account it belongs to, and only by a reload', () => {
  const before = foundModule();
  before.showFound({ bible: 'kjv', line: 'bread', asWords: false });
  act(() => { jest.advanceTimersByTime(300); });
  account = 'other';
  expect(shownBy(foundModule()).search).toBeNull();
  account = undefined;
  expect(shownBy(foundModule()).search).toBeNull();
  account = 'one';
  arrived = 'navigate';
  expect(shownBy(foundModule()).search).toBeNull();
  arrived = 'reload';
  expect(shownBy(foundModule()).search).toMatchObject({ line: 'bread' });
});

it('another account without a sign-out between finds nothing of the one before, on the screen or kept', () => {
  let forgetAll = () => undefined as void;
  const found = reloaded(() => {
    const over = require('@/components/bible/search/overReload') as typeof import('@/components/bible/search/overReload');
    forgetAll = over.forgetSearches;
    return ownModule<Found>('@/components/bible/search/foundInBible');
  });
  const seen = shownBy(found);
  act(() => found.showFound({ bible: 'kjv', line: 'bread', asWords: false }));
  account = 'other';
  act(() => forgetAll());
  act(() => { jest.advanceTimersByTime(300); });
  expect(seen.search).toBeNull();
  expect(kept('found')).toBeNull();
});

it('a list scrolled writes its place, not its verses again', () => {
  const found = foundModule();
  found.showFound({ bible: 'kjv', line: 'bread', asWords: false });
  act(() => { jest.advanceTimersByTime(300); });
  const written = jest.spyOn(Storage.prototype, 'setItem');
  found.keepFoundList({ of: 'list', range: { from: 0, to: 40 }, top: 500, pressed: null });
  act(() => { jest.advanceTimersByTime(300); });
  expect(written.mock.calls.map(([key]) => key)).toEqual(['bible:search-now:page:place']);
});

it('a sheet that stood open is open again, one closed is not', () => {
  const before = foundModule();
  before.showFound({ bible: 'kjv', line: 'bread', asWords: false });
  before.setFoundSheet(true);
  act(() => { jest.advanceTimersByTime(300); });
  const after = foundModule();
  shownBy(after);
  expect(after.takeSheetBack()).toBe(true);
  expect(after.takeSheetBack()).toBe(false);
  after.setFoundSheet(false);
  act(() => { jest.advanceTimersByTime(300); });
  const again = foundModule();
  shownBy(again);
  expect(again.takeSheetBack()).toBe(false);
});

it('the verses opened from a search stay marked', () => {
  const last = () => reloaded(() => ownModule<Last>('@/components/bible/search/lastSearch'));
  last().rememberOpened('kjv', 'bread', false, 'John 6:35', 80);
  expect(last().lastSearchOf('kjv', 'bread', false)).toMatchObject({ lastKey: 'John 6:35', limit: 80 });
  expect([...last().openedFrom('kjv', 'bread', false)]).toEqual(['John 6:35']);
});

describe('the line', () => {
  const load = () => reloaded(() => ownModule<typeof import('@/components/bible/search/useLineOverReload')>('@/components/bible/search/useLineOverReload').useLineOverReload);
  const Line = ({ use, typed, rows = 0, settled = true, bible = 'kjv', forgotten = false }: { bible?: 'kjv' | 'rst'; forgotten?: boolean; use: ReturnType<typeof load>; typed?: string; rows?: number; settled?: boolean }) => {
    const root = mockReact.useRef<HTMLDivElement>(null);
    const [line, setLine] = mockReact.useState('');
    const shown = typed ?? line;
    use('window', root, { bible, line: shown, asWords: false, limit: 40, chosen: null, circle: null, unread: 0 }, settled, rows, forgotten, null, (was) => setLine(was.line), () => setLine(''));
    return <div data-testid="pane" style={{ overflowY: 'auto' }}><div ref={root}>{shown}</div></div>;
  };

  it('is back with its results where they were scrolled to, and once', () => {
    const use = load();
    const before = render(<Line use={use} typed="" />);
    before.rerender(<Line use={use} typed="bread" rows={5} />);
    before.getByTestId('pane').scrollTop = 700;
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(JSON.parse(kept('window') ?? 'null')).toMatchObject({ owner: 'one', value: { line: 'bread', top: 700 } });
    const saved = kept('window') as string;
    before.unmount();
    window.sessionStorage.setItem('bible:search-now:page:window', saved);

    const again = load();
    const after = render(<Line use={again} />);
    expect(after.container).toHaveTextContent('bread');
    after.rerender(<Line use={again} rows={5} settled={false} />);
    expect(after.getByTestId('pane').scrollTop).toBe(700);
    after.unmount();
    expect(render(<Line use={again} />).container).not.toHaveTextContent('bread');
  });

  // 300 verses were shown, the window opens on the first hundred of them, and stood at the end of these (2026-12-27).
  it('waits for the verses that make the place, and is held no longer', () => {
    const use = load();
    window.sessionStorage.setItem('bible:search-now:page:window', JSON.stringify({ owner: 'one', value: { bible: 'kjv', line: 'bread', asWords: false, limit: 300, chosen: null, circle: null, unread: 0, top: 700 } }));
    let height = 400;
    let top = 0;
    const { rerender, getByTestId } = render(<Line use={use} />);
    Object.defineProperty(getByTestId('pane'), 'scrollTop', { configurable: true, get: () => top, set: (to: number) => { top = Math.min(to, height); } });
    rerender(<Line use={use} rows={100} />);
    expect(top).toBe(400);
    height = 5000;
    rerender(<Line use={use} rows={300} />);
    expect(top).toBe(700);
    top = 900;
    rerender(<Line use={use} rows={301} />);
    expect(top).toBe(900);
  });

  it('is not written back into another Bible', () => {
    window.sessionStorage.setItem('bible:search-now:page:window', JSON.stringify({ owner: 'one', value: { bible: 'rst', line: 'хлеб', asWords: false, limit: 40, chosen: null, top: 0 } }));
    expect(render(<Line use={load()} />).container).not.toHaveTextContent('хлеб');
    window.sessionStorage.setItem('bible:search-now:page:window', JSON.stringify({ owner: 'one', value: { bible: 'rst', line: 'хлеб', asWords: false, limit: 40, chosen: null, top: 0 } }));
    expect(render(<Line use={load()} bible="rst" />).container).toHaveTextContent('хлеб');
  });

  it('of the account before is not left as the next one’s', () => {
    let over!: typeof import('@/components/bible/search/overReload');
    let live!: typeof import('@/components/bible/search/liveSearch');
    const use = reloaded(() => {
      over = require('@/components/bible/search/overReload') as typeof over;
      const hook = ownModule<typeof import('@/components/bible/search/useLineOverReload')>('@/components/bible/search/useLineOverReload').useLineOverReload;
      live = jest.requireActual('@/components/bible/search/liveSearch');
      return hook;
    });
    const Living = ({ line }: { line: string }) => {
      const root = mockReact.useRef<HTMLDivElement>(null);
      use('window', root, { bible: 'kjv', line, asWords: false, limit: 40, chosen: null, circle: null, unread: 0 }, true, 5, false, { found: true, start: null, opened: { current: null } }, () => undefined, () => undefined);
      return <div ref={root} />;
    };
    const first = render(<Living line="bread" />);
    first.unmount();
    expect(live.liveSearch('kjv')).toMatchObject({ line: 'bread' });
    const second = render(<Living line="bread" />);
    account = 'other';
    act(() => over.forgetSearches());
    second.unmount();
    expect(live.liveSearch('kjv')).toBeNull();
    expect(kept('live')).toBeNull();
  });

  it('taken out of the history, is not kept', () => {
    const use = load();
    const { rerender } = render(<Line use={use} typed="" />);
    rerender(<Line use={use} typed="bread" />);
    rerender(<Line use={use} typed="bread" forgotten />);
    expect(kept('window')).toBeNull();
  });

  it('put away, is not kept', () => {
    const use = load();
    const { rerender, unmount } = render(<Line use={use} typed="" />);
    rerender(<Line use={use} typed="bread" />);
    expect(kept('window')).not.toBeNull();
    unmount();
    expect(kept('window')).toBeNull();
  });
});
