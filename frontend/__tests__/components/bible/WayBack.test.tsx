import { render, screen } from '@testing-library/react';

import { WayBack } from '@/components/bible/WayBack';

/** The line's width against what it holds; the label's part of it counts only while the label is shown. */
function line(room: number, label: string) {
  const { container, rerender } = render(<header><WayBack label={label} onClick={jest.fn()} /><h1>1 Фессалоникийцам</h1></header>);
  const header = container.querySelector('header') as HTMLElement;
  let width = room;
  Object.defineProperty(header, 'clientWidth', { get: () => width });
  Object.defineProperty(header, 'scrollWidth', { get: () => (screen.queryByText(label)?.hidden ? 700 : 780) });
  const at = (next: number) => { width = next; rerender(<header><WayBack label={label} onClick={jest.fn()} /><h1>1 Фессалоникийцам</h1></header>); };
  return { at, header, name: header.querySelector('h1') as HTMLElement };
}

// The owner's screen, 2026-12-26, 23:59: the place had no room, and its arrow stood alone in a wide empty button.
it('says the place while the line has room for it, is its arrow alone without it, and says it again when the room is back', () => {
  const { at, header, name } = line(800, '1Пар 29:11');
  const button = screen.getByRole('button', { name: 'bible.backToLabel' });
  at(800);
  expect(screen.getByText('1Пар 29:11')).toBeVisible();
  at(740);
  expect(screen.getByText('1Пар 29:11')).not.toBeVisible();
  expect(button).toHaveTextContent('←');
  expect(button).not.toHaveClass('shrink-[999]');
  expect(header).not.toHaveAttribute('data-tight');
  // Too narrow for the arrow too: the line is drawn tighter, and only then.
  at(690);
  expect(header).toHaveAttribute('data-tight');
  at(780);
  expect(header).not.toHaveAttribute('data-tight');
  expect(screen.getByText('1Пар 29:11')).toBeVisible();
  // The name is measured in one row and then left to its own.
  expect(name.getAttribute('style') || '').toBe('');
});
