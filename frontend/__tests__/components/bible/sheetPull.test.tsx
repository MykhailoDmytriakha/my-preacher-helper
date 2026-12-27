import { act, fireEvent, render, screen } from '@testing-library/react';

import { takesMove } from '@/components/bible/beside/frameTouch';
import { ReaderSheet } from '@/components/bible/ReaderSheet';

jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));

const close = jest.fn();
const open = (barShown = true) => {
  jest.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue((barShown ? [{}] : []) as unknown as DOMRectList);
  render(<ReaderSheet titleId="title" onClose={close} grow><h2 id="title">found</h2><div data-testid="list" style={{ overflowY: 'auto' }}><p>verse</p></div></ReaderSheet>);
};
const sheet = () => screen.getByRole('dialog');
const finger = (on: Element, ...ys: number[]) => {
  const touch = (y: number) => ({ touches: [{ clientX: 100, clientY: y }] });
  fireEvent.touchStart(on, touch(ys[0]));
  ys.slice(1).forEach((y) => fireEvent.touchMove(on, touch(y)));
};
const lift = (on: Element) => fireEvent.touchEnd(on, { touches: [] });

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
  act(() => { jest.advanceTimersByTime(200); });
  lift(screen.getByText('found'));
  act(() => { jest.advanceTimersByTime(300); });
  expect(sheet().style.transform).toBe('');
  expect(close).not.toHaveBeenCalled();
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
