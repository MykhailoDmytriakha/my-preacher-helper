import { fireEvent, render, screen } from '@testing-library/react';

import GroupCard from '@/components/groups/GroupCard';

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }));

jest.mock('next/link', () => {
  return function MockLink({ href, children, className, ...rest }: any) {
    return (
      <a href={href} className={className} aria-label={rest['aria-label']} data-testid={rest['data-testid']}>
        {children}
      </a>
    );
  };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown> & { defaultValue?: string }) => {
      if (options?.defaultValue) return options.defaultValue;
      const values = Object.entries(options ?? {}).map(([name, value]) => `${name}=${value}`).join(' ');
      return values ? `${key} ${values}` : key;
    },
    i18n: { language: 'en' },
  }),
}));

const isoDate = (date: Date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const base = {
  userId: 'user-1',
  templates: [] as any[],
  flow: [] as any[],
  meetingDates: [] as any[],
  createdAt: '2026-11-02T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  seriesId: null,
  seriesPosition: null,
};
const daysFromToday = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return isoDate(date);
};
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'More options' }));

// The owner, 2026-12-18: the groups page as the sermons page — the group's card as a sermon's.
describe('GroupCard', () => {
  it('opens the group from the whole card, with its title, its description and how ready the meeting is', () => {
    render(
      <GroupCard
        group={{
          ...base, id: 'g1', title: 'Family Group', description: 'Weekly meeting', status: 'active',
          templates: [{ id: 't1', status: 'filled' } as any, { id: 't2', status: 'draft' } as any],
          flow: [{ id: 'f1', durationMin: 30 } as any, { id: 'f2', durationMin: 15 } as any],
        }}
      />,
    );
    const open = screen.getByTestId('group-open-link');
    expect(open).toHaveAttribute('href', '/groups/g1');
    expect(open).toHaveAttribute('aria-label', 'workspaces.groups.card.open title=Family Group');
    expect(screen.getByText('Family Group')).toBeInTheDocument();
    expect(screen.getByText('Weekly meeting')).toBeInTheDocument();
    expect(screen.getByTestId('group-readiness')).toHaveTextContent('workspaces.groups.card.ready done=1 total=2');
    expect(screen.getByTestId('group-readiness').className).toMatch(/amber/);
    expect(screen.getByText('workspaces.groups.card.minutes count=45')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Start Meeting/ })).toHaveAttribute('href', '/groups/g1/conduct');
  });

  it('says nothing of readiness and offers no meeting to start for a group without blocks', () => {
    render(<GroupCard group={{ ...base, id: 'g1', title: 'Empty group', status: 'draft' }} />);
    expect(screen.queryByTestId('group-readiness')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Start Meeting/ })).not.toBeInTheDocument();
  });

  it('names the nearest meeting by its day, amber, and its press opens the menu with the facts', () => {
    render(
      <GroupCard
        group={{ ...base, id: 'g1', title: 'Group', status: 'active', meetingDates: [
          { id: 'd1', date: daysFromToday(-4), createdAt: 'x' },
          { id: 'd2', date: daysFromToday(3), createdAt: 'x' },
        ] }}
        onDelete={jest.fn()}
      />,
    );
    const day = screen.getByTestId('group-day-next');
    expect(day.className).toMatch(/amber/);
    fireEvent.click(day);
    const facts = screen.getByTestId('group-facts');
    expect(facts).toHaveTextContent('workspaces.groups.itemsLabel.nextMeeting');
    expect(facts).toHaveTextContent('workspaces.groups.itemsLabel.meetings2');
    expect(facts).toHaveTextContent('dashboard.created02.11.2026');
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
  });

  it('names the last meeting in grey once all have passed', () => {
    render(<GroupCard group={{ ...base, id: 'g1', title: 'Group', status: 'completed', meetingDates: [
      { id: 'd1', date: daysFromToday(-10), createdAt: 'x' },
      { id: 'd2', date: daysFromToday(-3), createdAt: 'x' },
    ] }} />);
    expect(screen.getByTestId('group-day-last').className).not.toMatch(/amber/);
    expect(screen.queryByTestId('group-day-next')).not.toBeInTheDocument();
  });

  it.each(['', '2', '2026-0', '2026-02-31'])('shows no day for an undated or unfinished meeting %s, and «No date» in the menu', date => {
    render(<GroupCard group={{ ...base, id: 'g1', title: 'Prepared group', status: 'draft', meetingDates: [{ id: 'd1', date, location: 'Hall', createdAt: 'x' }] }} />);
    expect(screen.queryByTestId('group-day-next')).not.toBeInTheDocument();
    expect(screen.queryByTestId('group-day-last')).not.toBeInTheDocument();
    openMenu();
    expect(screen.getByTestId('group-facts')).toHaveTextContent('Meeting datesNo date');
  });

  it('shows its status only where no heading says it', () => {
    const group = { ...base, id: 'g1', title: 'Group', status: 'completed' as const };
    const { rerender } = render(<GroupCard group={group} />);
    expect(screen.getByText('completed')).toBeInTheDocument();
    rerender(<GroupCard group={group} showStatus={false} />);
    expect(screen.queryByText('completed')).not.toBeInTheDocument();
  });

  it('opens the menu above the day that opened it, so the menu never covers its own opener', () => {
    render(<GroupCard group={{ ...base, id: 'g1', title: 'Group', status: 'active', meetingDates: [{ id: 'd1', date: daysFromToday(2), createdAt: 'x' }] }} onDelete={jest.fn()} />);
    const day = screen.getByTestId('group-day-next');
    fireEvent.click(day, { detail: 1 });
    expect(screen.getByRole('menu').className).toContain('bottom-full');
    expect(day.parentElement).toContainElement(screen.getByRole('menu'));
    fireEvent.click(day, { detail: 1 });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('closes the menu opened by the day when another device takes that day away', () => {
    const group = { ...base, id: 'g1', title: 'Group', status: 'active' as const, meetingDates: [{ id: 'd1', date: daysFromToday(2), createdAt: 'x' }], flow: [{ id: 'f1' } as any] };
    const { rerender } = render(<GroupCard group={group} onDelete={jest.fn()} />);
    fireEvent.click(screen.getByTestId('group-day-next'), { detail: 1 });
    expect(screen.getByRole('menu')).toBeInTheDocument();
    rerender(<GroupCard group={{ ...group, meetingDates: [] }} onDelete={jest.fn()} />);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('closes the menu when the keyboard leaves it', () => {
    render(<><GroupCard group={{ ...base, id: 'g1', title: 'Group', status: 'active' }} onDelete={jest.fn()} /><button type="button">next</button></>);
    fireEvent.click(screen.getByRole('button', { name: 'More options' }), { detail: 0 });
    fireEvent.blur(screen.getByRole('menuitem', { name: 'Delete' }), { relatedTarget: screen.getByRole('button', { name: 'next' }) });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('takes the keyboard into the menu and back to its opener on Escape', () => {
    render(<GroupCard group={{ ...base, id: 'g1', title: 'Group', status: 'active' }} onDelete={jest.fn()} />);
    const more = screen.getByRole('button', { name: 'More options' });
    more.focus();
    fireEvent.click(more, { detail: 0 });
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(more).toHaveFocus();
  });

  it('says the meeting of the page\'s day: one that is today\'s is the nearest', () => {
    const group = { ...base, id: 'g1', title: 'Group', status: 'active' as const, meetingDates: [{ id: 'd1', date: '2026-12-18', createdAt: 'x' }] };
    const { rerender } = render(<GroupCard group={group} today="2026-12-18" />);
    expect(screen.getByTestId('group-day-next')).toBeInTheDocument();
    rerender(<GroupCard group={group} today="2026-12-19" />);
    expect(screen.getByTestId('group-day-last')).toBeInTheDocument();
  });

  it('shows the day of creation as the device\'s own day', () => {
    const late = new Date(2026, 10, 2, 23, 30).toISOString();
    render(<GroupCard group={{ ...base, id: 'g1', title: 'Group', status: 'active', createdAt: late }} />);
    openMenu();
    expect(screen.getByTestId('group-facts')).toHaveTextContent('dashboard.created02.11.2026');
  });

  it('calls the delete handler from the card menu', () => {
    const onDelete = jest.fn();
    render(<GroupCard group={{ ...base, id: 'g1', title: 'Group 1', status: 'completed' }} onDelete={onDelete} />);
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('renders series badge and opens the series inside the app, without reloading the page', () => {
    // A full reload freezes the page Safari keeps for Back and makes the series wait for the device
    // storage it holds (BUG-20261020-released-page-back-says-local-failure).
    const before = window.location.href;
    // Membership is DERIVED from series.items now (sole truth), not group.seriesId.
    const series = [{ id: 's1', title: 'Test Series Badge', color: '#ff0000', items: [{ id: 'group-g1', type: 'group', refId: 'g1', position: 1 }] }];
    render(<GroupCard group={{ ...base, id: 'g1', title: 'Group 1', status: 'active', seriesId: 's1' } as any} series={series as any} />);
    const badge = screen.getByText('Test Series Badge');
    fireEvent.click(badge);
    expect(mockPush).toHaveBeenCalledWith('/series/s1');
    expect(window.location.href).toBe(before);
  });
});
