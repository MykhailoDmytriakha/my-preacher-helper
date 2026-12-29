import { act, render } from '@testing-library/react';

import WindowControlsRoom from '@/components/navigation/WindowControlsRoom';

const set = (target: object, values: Record<string, unknown>) => {
  for (const [key, value] of Object.entries(values)) Object.defineProperty(target, key, { value, configurable: true, writable: true });
};
const size = (width: number, height: number) => set(window, { outerWidth: width, outerHeight: height });
const marked = () => document.documentElement.hasAttribute('data-ipad-window');

describe('room for the buttons iPadOS draws over a window', () => {
  beforeEach(() => {
    set(navigator, { standalone: true, maxTouchPoints: 5, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' });
    set(window.screen, { width: 834, height: 1210 });
  });

  it.each([
    ['the whole screen', 834, 1210, false],
    ['the whole screen, held sideways', 1210, 834, false],
    ['a window', 558, 865, true],
    ['half of the screen, at its full height', 417, 1210, true],
    ['a window as wide as the screen', 834, 900, true],
  ])('%s', (_, width, height, expected) => {
    size(width, height);
    render(<WindowControlsRoom />);
    expect(marked()).toBe(expected);
  });

  it('follows the window as it is resized, and leaves nothing behind', () => {
    size(834, 1210);
    const { unmount } = render(<WindowControlsRoom />);
    size(558, 865);
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(marked()).toBe(true);
    unmount();
    expect(marked()).toBe(false);
  });

  it('is only for the installed app: a tab of Safari has its own bar there', () => {
    set(navigator, { standalone: false });
    size(558, 865);
    render(<WindowControlsRoom />);
    expect(marked()).toBe(false);
  });
});
