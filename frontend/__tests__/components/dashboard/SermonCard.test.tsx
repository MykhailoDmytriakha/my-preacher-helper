import { act, render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

import SermonCard from '@/components/dashboard/SermonCard';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { Sermon, Series } from '@/models/models';
import '@testing-library/jest-dom';

// Mock Next.js router
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

// Mock react-i18next
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) => {
      if (key === 'dashboard.moreMatchingThoughts') return `more: ${options?.count}`;
      const translations: { [key: string]: string } = {
        'dashboard.thought': 'thought',
        'dashboard.thoughts': 'thoughts',
        'dashboard.hasOutline': 'Has outline',
        'dashboard.created': 'Created',
        'dashboard.preached': 'Preached',
        'dashboard.plan': 'Plan',
        'dashboard.toStructure': 'To structure',
        'dashboard.goToStructure': 'Go to structure',
        'export.txtTitle': 'TXT',
        'export.soonAvailable': 'export.soonAvailable',
        'optionMenu.options': 'optionMenu.options',
      };
      return translations[key] || key;
    },
  }),
}));

// Mock dateFormatter
jest.mock('@utils/dateFormatter', () => ({
  formatDate: jest.fn(() => '18.02.2025, 11:24'),
  formatDateOnly: jest.fn(() => '18.02.2025'),
  extractIsoString: jest.fn((v) => v ? String(v) : null),
}));

// Mock exportContent
jest.mock('@utils/exportContent', () => ({
  getExportContent: jest.fn(() => Promise.resolve('Test export content')),
}));

// Mock @tanstack/react-query
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: jest.fn(),
  }),
}));

describe('SermonCard Component', () => {
  const baseSermon: Sermon = {
    id: 'test-sermon-id',
    title: 'Test Sermon Title',
    verse: 'John 3:16',
    date: '2025-02-18',
    thoughts: [
      { id: 'thought-1', text: 'Test thought', date: '2025-02-18', tags: [] }
    ],
    userId: 'test-user-id',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows the title and every place of the verse, and the whole card opens the sermon', () => {
    render(<SermonCard sermon={{ ...baseSermon, verse: 'John 3:16: "For God so loved the world"' }} />);

    expect(screen.getByText('Test Sermon Title')).toBeInTheDocument();
    expect(screen.getByText('John 3:16')).toBeInTheDocument();
    expect(screen.getByText('For God so loved the world')).toBeInTheDocument();
    const link = screen.getByTestId('sermon-open-link');
    expect(link).toHaveAttribute('href', '/sermons/test-sermon-id');
    expect(link).toHaveAttribute('aria-label', 'sermonCard.open');
  });

  it('keeps created, updated and the thought count off the card and lists them in «⋯»', () => {
    render(<SermonCard sermon={{ ...baseSermon, updatedAt: '2025-03-01T10:00:00Z' }} />);
    expect(screen.queryByText('Created')).not.toBeInTheDocument();
    expect(screen.queryByText('18.02.2025')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'optionMenu.options' }));
    const facts = screen.getByTestId('sermon-facts');
    expect(facts).toHaveTextContent('Created');
    expect(facts).toHaveTextContent('dashboard.updated');
    expect(facts).toHaveTextContent('18.02.2025');
    expect(facts).toHaveTextContent('sermonCard.thoughts');
    expect(facts).toHaveTextContent('1');
  });

  it('reveals only the closed card menu with the shared action rule', () => {
    render(<SermonCard sermon={baseSermon} />);
    const card = screen.getByTestId('sermon-card-' + baseSermon.id);
    const trigger = screen.getByRole('button', { name: 'optionMenu.options' });
    expect(card).toHaveClass(hoverActions.row);
    expect(trigger).toHaveClass(hoverActions.actions);
    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(trigger).not.toHaveClass(hoverActions.actions);
    fireEvent.click(trigger);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveClass(hoverActions.actions);
  });

  // The list is for choosing, not reading (BUG-20260911-collapsed-card-renders-unbounded-search-snippets):
  // a sermon with many matching thoughts showed every one, and the card grew over several screens.
  it('shows at most two matching thoughts in search and says how many more there are', () => {
    const snippets = Array.from({ length: 5 }, (_, i) => ({ text: `grace thought ${i + 1}`, tags: [] }));
    render(
      <SermonCard
        sermon={baseSermon}
        searchQuery="grace"
        searchSnippets={snippets}
      />
    );

    expect(screen.getAllByText(/thought \d/)).toHaveLength(2);
    expect(screen.getByText('more: 3')).toBeInTheDocument();
  });

  it('says nothing more when every matching thought is already shown', () => {
    render(
      <SermonCard
        sermon={baseSermon}
        searchQuery="grace"
        searchSnippets={[{ text: 'grace thought 1', tags: [] }]}
      />
    );

    expect(screen.getAllByText(/thought \d/)).toHaveLength(1);
    expect(screen.queryByText(/^more:/)).not.toBeInTheDocument();
  });

  it('shows missing-preach-dates warning for legacy preached sermon without dates', () => {
    const preachedSermon: Sermon = {
      ...baseSermon,
      isPreached: true,
    };

    render(
      <SermonCard
        sermon={preachedSermon}
      />
    );

    // Legacy case: isPreached=true but no preachDates → header badge hidden (no date to show)
    expect(screen.queryByText('Preached')).not.toBeInTheDocument();
    // Missing-preach-dates warning should appear
    expect(screen.getByText('calendar.noPreachDatesWarning')).toBeInTheDocument();
  });

  it('applies consistent styling for all sermons regardless of preached status', () => {
    const preachedSermon: Sermon = {
      ...baseSermon,
      isPreached: true,
    };

    render(
      <SermonCard
        sermon={preachedSermon}
      />
    );

    const card = screen.getByTestId(`sermon-card-${preachedSermon.id}`);
    expect(card).toHaveClass('bg-white', 'dark:bg-gray-800');
  });

  it('applies consistent styling for non-preached sermons', () => {
    const nonPreachedSermon: Sermon = {
      ...baseSermon,
      isPreached: false,
    };

    render(
      <SermonCard
        sermon={nonPreachedSermon}
      />
    );

    const card = screen.getByTestId(`sermon-card-${nonPreachedSermon.id}`);
    expect(card).toHaveClass('bg-white', 'dark:bg-gray-800');
  });

  it('displays series badge when sermon has seriesId', () => {
    const sermonWithSeries: Sermon = {
      ...baseSermon,
      seriesId: 'test-series-id',
    };

    const series: Series[] = [
      {
        id: 'test-series-id',
        title: 'Test Series',
        color: '#FF0000',
        userId: 'test-user-id',
        theme: 'Test Theme',
        bookOrTopic: 'Romans',
        sermonIds: ['test-sermon-id'],
        status: 'active',
        createdAt: '2024-01-01',
        updatedAt: '2024-01-02',
      },
    ];

    render(
      <SermonCard
        sermon={sermonWithSeries}
        series={series}
      />
    );

    expect(screen.getByText('Test Series')).toBeInTheDocument();
  });

  it('opens the series inside the app, without reloading the page', () => {
    // A full reload freezes the page Safari keeps for Back and makes the series wait for the device
    // storage it holds (BUG-20261020-released-page-back-says-local-failure).
    const series: Series[] = [{
      id: 'test-series-id', title: 'Test Series', color: '#FF0000', userId: 'test-user-id', theme: 'Test Theme',
      bookOrTopic: 'Romans', sermonIds: ['test-sermon-id'], status: 'active', createdAt: '2024-01-01', updatedAt: '2024-01-02',
    }];
    const before = window.location.href;
    render(<SermonCard sermon={{ ...baseSermon, seriesId: 'test-series-id' }} series={series} />);
    fireEvent.click(screen.getByText('Test Series'));
    expect(mockPush).toHaveBeenCalledWith('/series/test-series-id');
    expect(window.location.href).toBe(before);
  });

  it('offers the series actions in the card menu, not only on the sermon page', () => {
    // The card already derives its badge from this list; the menu was the one place the
    // list did not reach, so filing a list of sermons meant opening each one in turn.
    const series: Series[] = [
      {
        id: 'series-1',
        title: 'Test Series',
        userId: 'test-user-id',
        theme: 'Test Theme',
        bookOrTopic: 'Romans',
        sermonIds: [],
        status: 'active',
        createdAt: '2024-01-01',
        updatedAt: '2024-01-02',
      },
    ];

    render(
      <SermonCard sermon={baseSermon} series={series} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'optionMenu.options' }));

    expect(screen.getByText('workspaces.series.actions.addToSeries')).toBeInTheDocument();
  });
});

// The date window and the TXT window are their own screens; here only WHAT the card asks of them is read.
jest.mock('@/components/calendar/EnginePreachDateModal', () => ({
  EnginePreachDateModal: (props: { action: { kind: string; dateId?: string } }) => (
    <div data-testid="preach-date-window">{`${props.action.kind}:${props.action.dateId ?? ''}`}</div>
  ),
}));
jest.mock('@/components/export-buttons', () => ({
  ...jest.requireActual('@/components/export-buttons'),
  ExportTxtModal: (props: { isOpen: boolean }) => (props.isOpen ? <div data-testid="txt-window" /> : null),
}));

let finishWord: () => void = () => {};
jest.mock('@/components/export-buttons/exportPlanToWord', () => ({
  exportPlanToWord: jest.fn(() => new Promise<void>((resolve) => { finishWord = resolve; })),
}));

describe('SermonCard — the one action and the one day', () => {
  const ymd = (offsetDays: number) => {
    const day = new Date();
    day.setDate(day.getDate() + offsetDays);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  };
  const church = { id: 'c1', name: 'Church' };
  const readyPlan = {
    introduction: { outline: 'Intro plan with content' },
    main: { outline: 'Main plan with content' },
    conclusion: { outline: 'Conclusion plan with content' },
  };
  const base: Sermon = {
    id: 's1', title: 'Ready sermon', verse: 'Rom 12:18', date: '2025-02-18', thoughts: [], userId: 'u1',
  };

  it('offers «Preach» straight into preaching mode when the plan is written, outside the card link', () => {
    render(<SermonCard sermon={{ ...base, plan: readyPlan } as Sermon} />);
    const preach = screen.getByRole('link', { name: /plan\.preachButton/ });
    expect(preach).toHaveAttribute('href', '/sermons/s1/plan?planView=preaching');
    expect(screen.getByTestId('sermon-open-link')).not.toContainElement(preach);
  });

  it('offers no button while the plan is not written — structure and plan are inside the sermon', () => {
    render(<SermonCard sermon={base} />);
    expect(screen.queryByRole('link', { name: /plan\.preachButton/ })).not.toBeInTheDocument();
    expect(screen.queryByText('To structure')).not.toBeInTheDocument();
  });

  it('a preached sermon with nothing ahead names the day it was preached and offers no button', () => {
    const preached = { ...base, plan: readyPlan, preachDates: [{ id: 'd1', date: '2025-03-01', status: 'preached' as const, church, createdAt: '2025-03-01T00:00:00Z' }] } as Sermon;
    render(<SermonCard sermon={preached} />);
    expect(screen.getByTestId('sermon-day-preached')).toHaveTextContent('01.03');
    expect(screen.queryByRole('link', { name: /plan\.preachButton/ })).not.toBeInTheDocument();
  });

  it('a preached sermon set for a day ahead names that day and offers «Preach» again', () => {
    const again = { ...base, plan: readyPlan, preachDates: [
      { id: 'd1', date: '2025-03-01', status: 'preached' as const, church, createdAt: '2025-03-01T00:00:00Z' },
      { id: 'd2', date: ymd(7), status: 'planned' as const, church, createdAt: '2025-03-01T00:00:00Z' },
    ] } as Sermon;
    render(<SermonCard sermon={again} />);
    expect(screen.getByTestId('sermon-day-upcoming')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /plan\.preachButton/ })).toBeInTheDocument();
  });

  it('a passed day nobody answered: red day, a dot that stays in sight, and the question about THAT day first', () => {
    const missed = { ...base, preachDates: [
      { id: 'ahead', date: ymd(7), status: 'planned' as const, church, createdAt: '2025-03-01T00:00:00Z' },
      { id: 'passed', date: ymd(-4), status: 'planned' as const, church, createdAt: '2025-03-01T00:00:00Z' },
    ] } as Sermon;
    render(<SermonCard sermon={missed} />);
    expect(screen.getByTestId('sermon-day-missed')).toBeInTheDocument();
    const trigger = screen.getByRole('button', { name: 'optionMenu.missedDayTrigger' });
    expect(trigger).not.toHaveClass(hoverActions.actions);
    expect(screen.getByTestId('missed-day-dot')).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByTestId('missed-day-question')).toHaveTextContent('optionMenu.wasItPreached');
    // «Yes» marks the passed day by its id — without it the window would take the day ahead.
    fireEvent.click(screen.getByRole('menuitem', { name: 'optionMenu.yesPreached' }));
    expect(screen.getByTestId('preach-date-window')).toHaveTextContent('mark:passed');
  });

  it('a tap on the red day opens «⋯» with the question, not the sermon', () => {
    const missed = { ...base, preachDates: [{ id: 'passed', date: ymd(-4), status: 'planned' as const, church, createdAt: '2025-03-01T00:00:00Z' }] } as Sermon;
    render(<SermonCard sermon={missed} />);
    fireEvent.click(screen.getByTestId('sermon-day-missed'));
    expect(screen.getByTestId('missed-day-question')).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('sermon-day-missed'));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    // Opened from the day, focus stays on the day: Escape still closes it.
    fireEvent.click(screen.getByTestId('sermon-day-missed'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('«It did not happen» opens the passed day to move or remove, it does not delete it', () => {
    const missed = { ...base, preachDates: [{ id: 'passed', date: ymd(-4), status: 'planned' as const, church, createdAt: '2025-03-01T00:00:00Z' }] } as Sermon;
    render(<SermonCard sermon={missed} />);
    fireEvent.click(screen.getByRole('button', { name: 'optionMenu.missedDayTrigger' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'optionMenu.notPreached' }));
    expect(screen.getByTestId('preach-date-window')).toHaveTextContent('edit:passed');
  });

  it('a day stored with a time reads as its day on the card', () => {
    const timed = { ...base, preachDates: [{ id: 'p', date: `${ymd(-4)}T00:00:00.000Z`, status: 'planned' as const, church, createdAt: '2025-03-01T00:00:00Z' }] } as Sermon;
    render(<SermonCard sermon={timed} />);
    const day = screen.getByTestId('sermon-day-missed');
    expect(day.textContent).toMatch(/\d{2}\.\d{2}$/);
    expect(day.textContent).not.toContain('T00');
  });

  it('a press on another card\'s day closes the first menu: two menus are never open together', () => {
    const missedA = { ...base, id: 'a', preachDates: [{ id: 'pa', date: ymd(-3), status: 'planned' as const, church, createdAt: '2025-03-01T00:00:00Z' }] } as Sermon;
    const missedB = { ...base, id: 'b', preachDates: [{ id: 'pb', date: ymd(-5), status: 'planned' as const, church, createdAt: '2025-03-01T00:00:00Z' }] } as Sermon;
    render(<><SermonCard sermon={missedA} /><SermonCard sermon={missedB} /></>);
    const [dayA, dayB] = screen.getAllByTestId('sermon-day-missed');
    fireEvent.click(dayA, { detail: 1 });
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    fireEvent.click(dayB, { detail: 1 });
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(dayB).toHaveAttribute('aria-expanded', 'true');
    expect(dayA).toHaveAttribute('aria-expanded', 'false');
    // The other card's «⋯» stops its own click from bubbling; the open menu still closes.
    const triggerA = screen.getAllByRole('button', { name: 'optionMenu.missedDayTrigger' })[0];
    fireEvent.click(triggerA);
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(dayB).toHaveAttribute('aria-expanded', 'false');
  });

  it('opened by a key, the menu takes focus, and Escape gives it back to the day', () => {
    const missed = { ...base, preachDates: [{ id: 'passed', date: ymd(-4), status: 'planned' as const, church, createdAt: '2025-03-01T00:00:00Z' }] } as Sermon;
    render(<SermonCard sermon={missed} />);
    const day = screen.getByTestId('sermon-day-missed');
    expect(day).toHaveAttribute('aria-haspopup', 'menu');
    day.focus();
    fireEvent.click(day, { detail: 0 });
    expect(screen.getByRole('menuitem', { name: 'optionMenu.yesPreached' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(day).toHaveFocus();
  });

  it('Word is not started twice while its file is being built', async () => {
    render(<SermonCard sermon={{ ...base, plan: readyPlan } as Sermon} />);
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'optionMenu.options' }));
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'export.wordTitle' }));
    open();
    expect(screen.getByRole('menuitem', { name: 'export.wordTitle' })).toBeDisabled();
    await act(async () => { finishWord(); });
    expect(screen.getByRole('menuitem', { name: 'export.wordTitle' })).toBeEnabled();
  });

  it('exports from «⋯»: the TXT window opens, Word waits for a written plan', () => {
    render(<SermonCard sermon={base} />);
    fireEvent.click(screen.getByRole('button', { name: 'optionMenu.options' }));
    expect(screen.getByRole('menuitem', { name: 'export.wordTitle' })).toBeDisabled();
    fireEvent.click(screen.getByRole('menuitem', { name: 'TXT' }));
    expect(screen.getByTestId('txt-window')).toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
