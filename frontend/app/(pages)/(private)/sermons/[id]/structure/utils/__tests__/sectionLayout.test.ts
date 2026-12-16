import { boardLayoutClass, layoutToggleClass, showLayoutToggle } from '../sectionLayout';

describe('boardLayoutClass', () => {
  it('1 visible section -> a single focus column (regardless of layout pref)', () => {
    expect(boardLayoutClass(1, false)).toBe('flex flex-col');
    expect(boardLayoutClass(1, true)).toBe('flex flex-col');
  });

  it.each([2, 3])('%i visible sections -> stacked when the person chose vertical', (count) => {
    expect(boardLayoutClass(count, true)).toBe('flex flex-col gap-6');
  });

  it.each([2, 3])('%i visible sections -> tracks side by side only where a window is wide enough for three', (count) => {
    const classes = boardLayoutClass(count, false).split(' ');
    const always = classes.filter((name) => !name.includes(':'));
    expect(always).toEqual(['flex', 'flex-col', 'gap-6']);
    expect(classes).toEqual(expect.arrayContaining(['xl:grid', 'xl:grid-cols-[repeat(auto-fit,minmax(min(100%,23rem),1fr))]']));
    // Nothing else may bring the tracks back on a narrower window (an iPad held upright is 1200 wide).
    expect(classes.filter((name) => name.includes('grid')).every((name) => name.startsWith('xl:'))).toBe(true);
  });
});

describe('showLayoutToggle', () => {
  it('is hidden for a single (focus) section', () => {
    expect(showLayoutToggle(1)).toBe(false);
  });

  it('is shown for a pair and for all three (a pair can stack too)', () => {
    expect(showLayoutToggle(2)).toBe(true);
    expect(showLayoutToggle(3)).toBe(true);
  });

  it('stands at the same width the tracks start at: a narrow window has nothing to switch', () => {
    const tracksFrom = boardLayoutClass(3, false).split(' ').find((name) => name.endsWith(':grid'))?.split(':')[0];
    expect(layoutToggleClass).toBe(`hidden ${tracksFrom}:inline-flex`);
  });
});
