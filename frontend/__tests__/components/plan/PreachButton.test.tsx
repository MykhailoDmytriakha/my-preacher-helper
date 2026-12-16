import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import PreachButton from '@/components/plan/PreachButton';
import '@testing-library/jest-dom';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { count?: number }) => options?.count === undefined ? key : `${key}:${options.count}` }),
}));

describe('PreachButton', () => {
  it('opens the plan at one press and offers the thoughts behind the arrow', async () => {
    const user = userEvent.setup();
    const onPreach = jest.fn();
    const onPreachByThoughts = jest.fn();
    render(<PreachButton onPreach={onPreach} onPreachByThoughts={onPreachByThoughts} />);

    await user.click(screen.getByRole('button', { name: 'plan.preachButton' }));
    expect(onPreach).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'plan.preachOptions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'plan.preachByThoughts' }));
    expect(onPreachByThoughts).toHaveBeenCalledTimes(1);
    expect(onPreach).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'plan.preachOptions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'plan.preachByPlan' }));
    expect(onPreach).toHaveBeenCalledTimes(2);
  });

  it('says beforehand how many thoughts will not be shown', async () => {
    const user = userEvent.setup();
    render(<PreachButton onPreach={jest.fn()} onPreachByThoughts={jest.fn()} leftOut={2} />);
    await user.click(screen.getByRole('button', { name: 'plan.preachOptions' }));
    expect(await screen.findByRole('menuitem', { name: /plan\.preachByThoughts/ })).toHaveTextContent('plan.preachThoughtsLeftOut:2');
  });

  it('has no arrow when there are no thoughts to preach from', () => {
    render(<PreachButton onPreach={jest.fn()} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
