import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';

import { PLAN_SAVE_CARD, usePlanSaveKey, withSaveKey } from '@/(pages)/(private)/sermons/[id]/plan/usePlanSaveKey';

/* Owner, 2026-12-27: «в режиме редактирования кнопка cmd or cntr + S сохраняет план». */
function Card({ name, writing = true, save }: { name: string; writing?: boolean; save?: () => void }) {
  const card = useRef<HTMLHeadingElement>(null);
  usePlanSaveKey(writing, save, card);
  return <div {...PLAN_SAVE_CARD}><h3 ref={card}>{name}</h3><textarea aria-label={name} /></div>;
}
// A press the page did not take opens the browser's own «save the page».
const press = (target: Element, more = {}) => !fireEvent.keyDown(target, { code: 'KeyS', key: 's', metaKey: true, ...more });

it('saves the point the key is pressed in, on any layout, with Cmd or Ctrl', () => {
  const first = jest.fn(), second = jest.fn();
  render(<><Card name="One" save={first} /><Card name="Two" save={second} /></>);
  expect(press(screen.getByLabelText('One'))).toBe(true);
  expect(press(screen.getByLabelText('One'), { key: 'ы', metaKey: false, ctrlKey: true })).toBe(true);
  expect([first.mock.calls.length, second.mock.calls.length]).toEqual([2, 0]);
  press(screen.getByLabelText('One'), { repeat: true });
  expect(first).toHaveBeenCalledTimes(2);
});

it('saves every point with unsaved words when pressed outside the cards', () => {
  const first = jest.fn(), second = jest.fn();
  render(<><Card name="One" save={first} /><Card name="Two" save={second} /></>);
  expect(press(document.body)).toBe(true);
  expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 1]);
});

it('keeps the browser\'s window away when there is nothing to save, and leaves the key alone while nothing is written in', () => {
  const save = jest.fn();
  const { rerender } = render(<Card name="One" />);
  expect(press(screen.getByLabelText('One'))).toBe(true);
  rerender(<Card name="One" writing={false} save={save} />);
  expect(press(screen.getByLabelText('One'))).toBe(false);
  expect(save).not.toHaveBeenCalled();
});

it('names the key on the button only while the point is written in', () => {
  expect(withSaveKey('Save', true)).toMatch(/^Save \((⌘|Ctrl\+)S\)$/);
  expect(withSaveKey('Save', false)).toBe('Save');
});
