import { pageInsetsFor, pageMatches, pageQuery, pageWidth, setPageInsets, stepsAbove, watchPageMedia } from '@/utils/pageWidth';

const NOTHING = { left: 0, right: 0 };
const originalMatchMedia = window.matchMedia;
const originalWidth = window.innerWidth;

/** A window of `width` that answers `min-width` / `max-width` as a browser does. */
function windowOf(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  window.matchMedia = ((query: string) => {
    const [, bound, amount] = /(min|max)-width:\s*([\d.]+)px/.exec(query) ?? [];
    return { matches: bound === 'min' ? width >= Number(amount) : bound === 'max' ? width <= Number(amount) : false, addEventListener: jest.fn(), removeEventListener: jest.fn() };
  }) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  setPageInsets(NOTHING);
  window.matchMedia = originalMatchMedia;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
});

describe('the page’s own width', () => {
  it('is the window’s while nothing stands beside the page', () => {
    windowOf(1440);
    expect(pageQuery('(min-width: 1024px)')).toBe('(min-width: 1024px)');
    expect(pageMatches('(min-width: 1024px)')).toBe(true);
    expect(document.documentElement.hasAttribute('data-page-under')).toBe(false);
  });

  it('is what is left of the window, in code and for the style sheets', () => {
    windowOf(1440);
    setPageInsets({ left: 0, right: 724 });
    expect(pageWidth()).toBe(716);
    expect(pageMatches('(min-width: 640px)')).toBe(true);
    expect(pageMatches('(min-width: 768px)')).toBe(false);
    expect(pageMatches('(max-width: 767px)')).toBe(true);
    expect(pageQuery('(min-width: 48rem) and (pointer: fine)')).toBe('(min-width: 1492px) and (pointer: fine)');
    expect(document.documentElement.getAttribute('data-page-under')?.split(' ')).toEqual(expect.arrayContaining(['768px', '1024px', '1280px']));
    expect(document.documentElement.getAttribute('data-page-under')?.split(' ')).not.toContain('640px');
    expect(document.documentElement.style.getPropertyValue('--page-right')).toBe('724px');
    setPageInsets(NOTHING);
    expect(document.documentElement.hasAttribute('data-page-under')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--page-right')).toBe('');
  });

  it('told under a held divider, leaves the root alone until the hand lets go (BUG-20261227-divider-restyles-the-page)', () => {
    windowOf(1440);
    document.body.innerHTML = '<div id="app-shell"><div data-page-gesture><nav data-whole-window></nav><p class="fixed"></p><b></b></div></div>';
    const users = [...document.querySelectorAll<HTMLElement>('[data-page-gesture], [data-whole-window], .fixed')];
    const root = document.documentElement.style;
    setPageInsets({ left: 0, right: 600 });
    // The root's variables are inherited by every element: a change of them is a change of the whole page's style.
    const said = jest.spyOn(root, 'setProperty');
    setPageInsets({ left: 0, right: 700 }, { held: true });
    setPageInsets({ left: 0, right: 710 }, { held: true });
    expect(said).not.toHaveBeenCalled();
    expect(users.map((user) => user.style.getPropertyValue('--page-end-held'))).toEqual(['710px', '710px', '710px']);
    // Not taken for things placed by hand, which the sheet leaves where they are (`globals.css`).
    expect(document.body.querySelectorAll('[style*="left"]')).toHaveLength(0);
    expect(document.querySelector('b')?.getAttribute('style')).toBeNull();
    // What the page is told of its width is true at every step.
    expect(pageWidth()).toBe(730);
    expect(document.documentElement.getAttribute('data-page-under')?.split(' ')).toContain('768px');
    setPageInsets({ left: 0, right: 710 });
    expect(root.getPropertyValue('--page-right')).toBe('710px');
    expect(users.map((user) => user.style.getPropertyValue('--page-end-held'))).toEqual(['', '', '']);
    document.body.innerHTML = '';
  });

  it('tells them without touching their own style, where the browser can (BUG-20261227-divider-restyles-the-page)', () => {
    windowOf(1440);
    document.body.innerHTML = '<p class="fixed"></p>';
    const user = document.querySelector('p') as HTMLElement;
    const still = { effect: { setKeyframes: jest.fn() }, pause: jest.fn(), cancel: jest.fn() };
    user.animate = jest.fn(() => still as unknown as Animation);
    const css = globalThis.CSS;
    Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { registerProperty: () => undefined } });
    setPageInsets({ left: 0, right: 600 });
    setPageInsets({ left: 0, right: 700 }, { held: true });
    setPageInsets({ left: 0, right: 710 }, { held: true });
    const numbers = { '--page-start-held': '0px', '--page-end-held': '710px' };
    expect(user.animate).toHaveBeenCalledTimes(1);
    expect(still.pause).toHaveBeenCalled();
    expect(still.effect.setKeyframes).toHaveBeenLastCalledWith([numbers, numbers]);
    // A content blocker's `[style*="…"] *` makes any change of this attribute a change of everything below it.
    expect(user.getAttribute('style')).toBeNull();
    setPageInsets({ left: 0, right: 710 });
    expect(still.cancel).toHaveBeenCalledTimes(1);
    Object.defineProperty(globalThis, 'CSS', { configurable: true, value: css });
    document.body.innerHTML = '';
  });

  it('brought out by a drag, or dragged away, leaves nothing told', () => {
    windowOf(1440);
    document.body.innerHTML = '<p class="fixed"></p>';
    const user = document.querySelector('p') as HTMLElement;
    setPageInsets({ left: 300, right: 0 }, { held: true });
    expect(document.documentElement.style.getPropertyValue('--page-left')).toBe('300px');
    setPageInsets({ left: 320, right: 0 }, { held: true });
    expect(user.style.getPropertyValue('--page-start-held')).toBe('320px');
    setPageInsets(NOTHING);
    expect(user.style.getPropertyValue('--page-start-held')).toBe('');
    expect(document.documentElement.style.getPropertyValue('--page-left')).toBe('');
    document.body.innerHTML = '';
  });

  it('counts a step reached at exactly its width', () => {
    expect(stepsAbove(768)).not.toContain('768px');
    expect(stepsAbove(767)).toContain('768px');
  });

  it('tells a watcher only when its answer changes, and no more once it stops', () => {
    windowOf(1440);
    const heard = jest.fn();
    const stop = watchPageMedia('(min-width: 1024px)', heard);
    setPageInsets({ left: 200, right: 0 });
    expect(heard).not.toHaveBeenCalled();
    setPageInsets({ left: 600, right: 0 });
    setPageInsets({ left: 610, right: 0 });
    expect(heard.mock.calls).toEqual([[false]]);
    stop();
    setPageInsets(NOTHING);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('leaves the app’s bar the whole window', () => {
    setPageInsets({ left: 300, right: 0 });
    document.body.innerHTML = '<nav data-whole-window><b id="bar"></b></nav><i id="page"></i>';
    expect(pageInsetsFor(document.getElementById('bar'))).toEqual(NOTHING);
    expect(pageInsetsFor(document.getElementById('page'))).toEqual({ left: 300, right: 0 });
  });
});
