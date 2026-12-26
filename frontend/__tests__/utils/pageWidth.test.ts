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
