import { fireEvent, render, screen } from '@testing-library/react';

import PlanGenerateControl from '@/components/plan/PlanGenerateControl';

const button = { colors: { action: '#b45309', actionHover: '#92400e' }, generating: false, disabled: false, label: 'Generate', onClick: jest.fn() };

it('is the old button while there is nothing to change', () => {
  render(<PlanGenerateControl {...button} />);
  expect(screen.getAllByRole('button')).toHaveLength(1);
});

it('makes the text by one press as before, and opens the window of edits from the arrow', async () => {
  const onEdit = jest.fn();
  render(<PlanGenerateControl {...button} onEdit={onEdit} />);
  fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
  expect(button.onClick).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'plan.edits.menu' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: /plan.edits.open/ }));
  await new Promise((done) => setTimeout(done, 100));
  expect(onEdit).toHaveBeenCalledTimes(1);
});
