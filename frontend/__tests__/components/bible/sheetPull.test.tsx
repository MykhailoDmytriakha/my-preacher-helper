import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';

import { takesMove } from '@/components/bible/beside/frameTouch';
import { ReaderSheet } from '@/components/bible/ReaderSheet';
import { registerModalLayer } from '@/utils/modalLayerRegistry';

jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));

const close = jest.fn();
const open = (barShown = true) => {
  jest.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue((barShown ? [{}] : []) as unknown as DOMRectList);
  render(<ReaderSheet titleId="title" onClose={close} grow><h2 id="title">found</h2><div data-testid="list" style={{ overflowY: 'auto' }}><p>verse</p></div></ReaderSheet>);
};
const sheet = () => screen.getByRole('dialog');
/** The finger's own clock: the sheet reads the speed from the events' time, and the machine's would make a slow run a slow finger. */
let clock = 0;
const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', on: Element, touches: { clientX: number; clientY: number }[], after = 16) => {
  clock += after;
  const event = createEvent[type](on, { touches });
  Object.defineProperty(event, 'timeStamp', { value: clock });
  fireEvent(on, event);
};
const finger = (on: Element, ...ys: number[]) => {
  touch('touchStart', on, [{ clientX: 100, clientY: ys[0] }]);
  ys.slice(1).forEach((y) => touch('touchMove', on, [{ clientX: 100, clientY: y }]));
};
/** Held where it is: a finger that stood still is no flick. */
const hold = (on: Element, y: number) => touch('touchMove', on, [{ clientX: 100, clientY: y }], 200);
const lift = (on: Element) => touch('touchEnd', on, []);

beforeEach(() => {
  jest.useFakeTimers();
  close.mockReset();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('goes with the finger from its head and closes when pulled far', () => {
  open();
  finger(screen.getByText('found'), 100, 140, 260);
  expect(sheet().style.transform).toBe('translateY(160px)');
  lift(screen.getByText('found'));
  act(() => { jest.advanceTimersByTime(300); });
  expect(close).toHaveBeenCalledTimes(1);
});

it('comes back when let go after a little, and a card of a wide screen stays', () => {
  open();
  finger(screen.getByText('found'), 100, 130);
  hold(screen.getByText('found'), 130);
  lift(screen.getByText('found'));
  act(() => { jest.advanceTimersByTime(300); });
  expect(sheet().style.transform).toBe('');
  expect(close).not.toHaveBeenCalled();
});

it('a low sheet goes sooner than a tall one', () => {
  const height = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
  open();
  const pull = () => {
    const head = screen.getByText('found');
    finger(head, 100, 180);
    hold(head, 180);
    lift(head);
    act(() => { jest.advanceTimersByTime(300); });
  };
  pull();
  expect(close).not.toHaveBeenCalled();
  height.mockReturnValue(166);
  pull();
  expect(close).toHaveBeenCalledTimes(1);
});

it('is no sheet to pull where it shows no bar', () => {
  open(false);
  finger(screen.getByText('found'), 100, 300);
  expect(sheet().style.transform).toBe('');
});

it('a list with verses above it scrolls first; at its top the sheet goes', () => {
  open();
  const list = screen.getByTestId('list');
  Object.defineProperties(list, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } });
  list.scrollTop = 200;
  finger(screen.getByText('verse'), 100, 300);
  expect(sheet().style.transform).toBe('');
  list.scrollTop = 0;
  finger(screen.getByText('verse'), 100, 300);
  expect(sheet().style.transform).toBe('translateY(200px)');
});

it('a move belongs to what can still scroll that way, never past a fixed window', () => {
  document.body.innerHTML = '<div id="fixed" style="position: fixed"><p id="head">head</p></div><p id="page">text</p>';
  jest.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(5000);
  const on = (id: string) => document.getElementById(id) as HTMLElement;
  expect(takesMove(on('page'), 0, -50)).toBe(true);
  expect(takesMove(on('page'), 0, 50)).toBe(false);
  expect(takesMove(on('head'), 0, -50)).toBe(false);
});

it('a second finger ends the pull and the sheet is back in its place', () => {
  open();
  const head = screen.getByText('found');
  finger(head, 100, 155);
  touch('touchStart', head, [{ clientX: 100, clientY: 155 }, { clientX: 200, clientY: 200 }]);
  lift(head);
  expect(sheet().style.transform).toBe('');
  expect(close).not.toHaveBeenCalled();
});

it('a touch that shook by a pixel after a quick pull closes nothing', () => {
  open();
  const head = screen.getByText('found');
  finger(head, 100, 120, 190);
  touch('touchCancel', head, []);
  finger(head, 100, 101);
  lift(head);
  act(() => { jest.advanceTimersByTime(300); });
  expect(close).not.toHaveBeenCalled();
});

it('words being chosen keep the sheet still', () => {
  open();
  window.getSelection()?.selectAllChildren(screen.getByText('verse'));
  finger(screen.getByText('verse'), 100, 300);
  expect(sheet().style.transform).toBe('');
  window.getSelection()?.removeAllRanges();
});

it('is not closed from under a window opened over it', () => {
  open();
  finger(screen.getByText('found'), 100, 300);
  const over = document.body.appendChild(document.createElement('div'));
  const release = registerModalLayer(over, null, null);
  lift(screen.getByText('found'));
  act(() => { jest.advanceTimersByTime(1000); });
  expect(close).not.toHaveBeenCalled();
  expect(sheet().style.transform).toBe('');
  act(() => release());
  over.remove();
});

it('is shown again when it was not let go', () => {
  jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(500);
  open();
  finger(screen.getByText('found'), 100, 300);
  lift(screen.getByText('found'));
  act(() => { jest.advanceTimersByTime(200); });
  expect(close).toHaveBeenCalledTimes(1);
  expect(sheet().style.transform).toBe('translateY(500px)');
  act(() => { jest.advanceTimersByTime(1000); });
  expect(sheet().style.transform).toBe('');
});

it('a first move that is not clear yet is left to a strip scrolled sideways', () => {
  document.body.innerHTML = '<div id="strip" style="overflow-x: auto"><p id="chip">chip</p></div>';
  const strip = document.getElementById('strip') as HTMLElement;
  Object.defineProperties(strip, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } });
  const chip = document.getElementById('chip') as HTMLElement;
  expect(takesMove(chip, -1, 2)).toBe(true);
  expect(takesMove(chip, -1, 9)).toBe(false);
});

it('a second finger beside the sheet ends the pull too', () => {
  open();
  const head = screen.getByText('found');
  finger(head, 100, 300);
  touch('touchStart', document.body, [{ clientX: 100, clientY: 300 }, { clientX: 20, clientY: 20 }]);
  lift(head);
  act(() => { jest.advanceTimersByTime(300); });
  expect(sheet().style.transform).toBe('');
  expect(close).not.toHaveBeenCalled();
});

it('leaves alone a place the window has got meanwhile', () => {
  open();
  finger(screen.getByText('found'), 100, 130);
  sheet().style.transform = 'translate(-50%, -50%)';
  touch('touchCancel', screen.getByText('found'), []);
  expect(sheet().style.transform).toBe('translate(-50%, -50%)');
});
