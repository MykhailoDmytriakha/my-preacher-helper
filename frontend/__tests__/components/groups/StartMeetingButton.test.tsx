import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import StartMeetingButton from '@/components/groups/StartMeetingButton';

import type { GroupBlockTemplate, GroupFlowItem } from '@/models/models';

const START = /conduct.startButton|Start Meeting/;
const ARROW = { name: 'conduct.startFrom' };
const block = (id: string, title: string) => ({ id, type: 'topic', title, content: '', status: 'filled', createdAt: '', updatedAt: '' }) as GroupBlockTemplate;
const templates = [block('t1', 'Welcome'), block('t2', 'Statistics'), block('t3', 'Abraham and Lot')];
const flow: GroupFlowItem[] = [
  { id: 'f1', templateId: 't1', order: 1, durationMin: null },
  { id: 'f2', templateId: 't2', order: 2, durationMin: 5 },
  { id: 'f3', templateId: 't3', order: 3, durationMin: 15, instanceTitle: 'Abraham today' },
];

// The links are read, not followed: jsdom has no navigation.
beforeEach(() => { document.addEventListener('click', stay); });
afterEach(() => { document.removeEventListener('click', stay); });
const stay = (event: Event) => event.preventDefault();

describe('StartMeetingButton', () => {
  it('keeps the ordinary start one press away, at the meeting setup', () => {
    render(<StartMeetingButton groupId="g" flow={flow} templates={templates} />);
    expect(screen.getByRole('link', { name: START })).toHaveAttribute('href', '/groups/g/conduct');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('lists the blocks behind the arrow as on their cards, each starting the meeting at its step', async () => {
    const user = userEvent.setup();
    render(<StartMeetingButton groupId="g" flow={flow} templates={templates} />);
    await user.click(screen.getByRole('button', ARROW));

    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('conduct.startFrom')).toBeVisible();
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => [...item.children].map((part) => part.textContent))).toEqual([
      ['1', 'Welcome'],
      ['2', 'Statistics', expect.stringMatching(/^5 /)],
      ['3', 'Abraham today', expect.stringMatching(/^15 /)],
    ]);
    expect(items.map((item) => item.getAttribute('href'))).toEqual([
      '/groups/g/conduct?startFrom=f1', '/groups/g/conduct?startFrom=f2', '/groups/g/conduct?startFrom=f3',
    ]);
  });

  it('is walked from the keyboard, and Escape gives the focus back to the arrow', async () => {
    const user = userEvent.setup();
    render(<StartMeetingButton groupId="g" flow={flow} templates={templates} />);
    const arrow = screen.getByRole('button', ARROW);
    arrow.focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    await user.keyboard('{ArrowDown}');
    const active = () => document.getElementById(menu.getAttribute('aria-activedescendant') ?? '');
    expect(active()).toHaveTextContent('Statistics');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(arrow).toHaveFocus();
  });

  it('leaves out a step whose block is gone and keeps the numbers of the cards', async () => {
    const user = userEvent.setup();
    render(<StartMeetingButton groupId="g" flow={flow} templates={[templates[0], templates[2]]} />);
    await user.click(screen.getByRole('button', ARROW));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.firstElementChild?.textContent)).toEqual(['1', '3']);
  });

  it('has no arrow when there is one block to start from', () => {
    render(<StartMeetingButton groupId="g" flow={flow.slice(0, 1)} templates={templates} />);
    expect(screen.getByRole('link', { name: START })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
