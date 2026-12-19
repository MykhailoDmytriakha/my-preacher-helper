import { isPageReloading, setPageReloading } from '../pageReloading';
import { reloadPage } from '../reloadPage';

describe('a reload the person asks for', () => {
  const original = window.location;
  const reload = jest.fn();
  beforeEach(() => {
    jest.useFakeTimers();
    reload.mockClear();
    setPageReloading(false);
    Object.defineProperty(window, 'location', { value: { ...original, reload }, configurable: true, writable: true });
  });
  afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(window, 'location', { value: original, configurable: true, writable: true });
  });

  it('shows the sign first and starts the reload after a frame was drawn with it, once for any number of presses', () => {
    reloadPage();
    expect(isPageReloading()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    reloadPage();
    jest.advanceTimersByTime(1000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('starts without a frame too: a hidden page draws none', () => {
    const frame = jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
    reloadPage();
    jest.advanceTimersByTime(100);
    expect(reload).toHaveBeenCalledTimes(1);
    frame.mockRestore();
  });

  it('lets the sign go when the page did not leave, and can be asked again', () => {
    reloadPage();
    jest.advanceTimersByTime(12_000);
    expect(isPageReloading()).toBe(false);
    reloadPage();
    jest.advanceTimersByTime(100);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
