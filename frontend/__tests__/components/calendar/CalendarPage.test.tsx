import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import CalendarPage from '../../../app/(pages)/(private)/calendar/page';
import { PreachDate, Sermon } from '@/models/models';
import { useCalendarSermons } from '@/hooks/useCalendarSermons';
import { useCalendarCouncils } from '@/hooks/useCalendarCouncils';
import { useCalendarGroups } from '@/hooks/useCalendarGroups';
import { useCalendarNotes } from '@/hooks/useCalendarNotes';
import { useCalendarPrayers } from '@/hooks/useCalendarPrayers';
import { useSeries } from '@/hooks/useSeries';
import { getTodayDateOnlyKey } from '@/utils/dateOnly';
import '@testing-library/jest-dom';

// Mock all the hooks and services
jest.mock('@/hooks/useCalendarSermons', () => ({
  useCalendarSermons: jest.fn(),
}));

jest.mock('@/hooks/useCalendarGroups', () => ({
  useCalendarGroups: jest.fn(),
}));

jest.mock('@/hooks/useCalendarCouncils', () => ({
  useCalendarCouncils: jest.fn(),
}));

jest.mock('@/hooks/useCalendarNotes', () => ({
  useCalendarNotes: jest.fn(),
}));

jest.mock('@/hooks/useCalendarPrayers', () => ({
  useCalendarPrayers: jest.fn(),
}));

jest.mock('@/hooks/useSeries', () => ({
  useSeries: jest.fn(),
}));

jest.mock('@/providers/AuthProvider', () => ({
  useAuth: () => ({
    user: { uid: 'test-user' },
  }),
}));

jest.mock('@/components/calendar/CalendarHeader', () => {
  return function MockCalendarHeader({ onViewChange }: any) {
    return (
      <div data-testid="calendar-header">
        <button onClick={() => onViewChange('month')}>Month</button>
        <button onClick={() => onViewChange('agenda')}>Agenda</button>
      </div>
    );
  };
});

jest.mock('@/components/calendar/PreachCalendar', () => {
  return function MockPreachCalendar({ onDateSelect, kindsByDate, shown, onToggleKind }: any) {
    return (
      <div
        data-testid="preach-calendar"
        data-marked-days={Object.keys(kindsByDate || {}).sort().join(',')}
        data-kinds={Object.entries(kindsByDate || {}).map(([day, kinds]: any) => `${day}:${kinds.join('+')}`).sort().join(' ')}
        data-shown={Object.entries(shown || {}).filter(([, on]) => on).map(([kind]) => kind).sort().join(',')}
      >
        <button onClick={() => onDateSelect(new Date('2024-01-15'))}>
          Select Date
        </button>
        <button data-testid="turn-off-councils" onClick={() => onToggleKind('council')}>
          Councils
        </button>
      </div>
    );
  };
});

jest.mock('@/components/calendar/DateEventList', () => {
  return function MockDateEventList({ month, entries, series, canDescribe }: any) {
    return (
      <div data-testid="date-event-list" data-kinds={entries.map((entry: any) => entry.kind).sort().join(',')} data-can-describe={canDescribe}>
        Month: {month.toISOString().split('T')[0]}
        Sermons: {entries.filter((entry: any) => entry.kind === 'sermon').length}
        Series: {series?.length || 0}
      </div>
    );
  };
});

jest.mock('@/components/calendar/LegacyDataWarning', () => {
  return function MockLegacyDataWarning({ pendingSermons }: any) {
    return (
      <div data-testid="legacy-data-warning">
        Pending: {pendingSermons.length}
      </div>
    );
  };
});

jest.mock('@/components/calendar/AgendaView', () => {
  return function MockAgendaView({ entries, series, canDescribe }: any) {
    return (
      <div data-testid="agenda-view" data-kinds={entries.map((entry: any) => entry.kind).sort().join(',')} data-can-describe={canDescribe}>
        Agenda: {entries.length} entries, {series?.length || 0} series
      </div>
    );
  };
});

jest.mock('@/components/calendar/AnalyticsSection', () => {
  return function MockAnalyticsSection({ sermonsByDate }: any) {
    return (
      <div data-testid="analytics-section">
        Analytics: {Object.keys(sermonsByDate).length} dates
      </div>
    );
  };
});

jest.mock('@/components/calendar/EnginePreachDateModal', () => ({
  EnginePreachDateModal: ({ onClose }: any) => (
    <div data-testid="preach-date-modal">
      <button onClick={onClose}>Close</button>
    </div>
  ),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: any) => {
      const translations: { [key: string]: string } = {
        'calendar.analytics.quickSummary': 'Quick Summary',
        'calendar.analytics.totalPreachings': 'Total Preachings',
        'calendar.analytics.pendingDateEntry': 'Pending Date Entry',
        'sermon.outline.thoughts': options?.count === 1 ? 'thought' : 'thoughts',
      };
      return translations[key] || key;
    },
  }),
}));

// Mock the useCalendarSermons hook
const mockUseCalendarSermons = jest.mocked(useCalendarSermons);
const mockUseCalendarGroups = jest.mocked(useCalendarGroups);
const mockUseCalendarCouncils = jest.mocked(useCalendarCouncils);
const mockUseCalendarNotes = jest.mocked(useCalendarNotes);
const mockUseCalendarPrayers = jest.mocked(useCalendarPrayers);
const mockUseSeries = jest.mocked(useSeries);

describe('CalendarPage', () => {
  const mockSermon: Sermon = {
    id: 'sermon-1',
    title: 'Test Sermon',
    verse: 'John 3:16',
    date: '2024-01-01',
    thoughts: [],
    userId: 'user-1',
    isPreached: true,
    preachDates: [
      {
        id: 'pd-1',
        date: '2024-01-15',
        church: { id: 'c1', name: 'Test Church', city: 'Test City' },
        audience: '100 people',
        notes: 'Great sermon',
        outcome: 'excellent',
        createdAt: '2024-01-01T00:00:00Z'
      }
    ]
  };

  const mockSermonWithoutDates: Sermon = {
    id: 'sermon-2',
    title: 'Pending Sermon',
    verse: 'Romans 8:28',
    date: '2024-01-02',
    thoughts: [],
    userId: 'user-1',
    isPreached: false,
    preachDates: []
  };

  const mockCouncilEntry = {
    kind: 'council' as const,
    id: 'council-k1',
    refId: 'k1',
    date: '2024-01-15',
    title: 'Совет — Bible Truck',
    href: '/care/council/k1',
    status: 'preparing' as const,
    progress: { done: 0, total: 3 },
  };

  const mockNoteEntry = {
    kind: 'note' as const,
    id: 'note-n1-written',
    refId: 'n1',
    date: '2024-01-15',
    title: 'Молитва Иависа',
    href: '/studies/n1',
  };

  const mockPrayerEntry = {
    kind: 'prayer' as const,
    id: 'prayer-p1-brought',
    refId: 'p1',
    date: '2024-01-15',
    title: 'За церковь',
    href: '/prayers/p1',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseCalendarGroups.mockReturnValue({
      groups: [],
      isLoading: false,
      complete: true, checking: false, error: null,
      refetch: jest.fn(),
    } as any);
    mockUseCalendarCouncils.mockReturnValue({
      entries: [],
      isLoading: false,
      complete: true, checking: false, error: null,
    });
    mockUseCalendarNotes.mockReturnValue({ entries: [], isLoading: false, complete: true, checking: false, error: null });
    mockUseCalendarPrayers.mockReturnValue({ entries: [], isLoading: false, complete: true, checking: false, error: null });
  });

  it('renders calendar header and components', () => {
    mockUseCalendarSermons.mockReturnValue({
      sermons: [mockSermon],
      sermonsByDate: {
        '2024-01-15': [
          { ...mockSermon, currentPreachDate: mockSermon.preachDates![0] } as Sermon & { currentPreachDate: PreachDate }
        ]
      },
      pendingSermons: [],
      isLoading: false,
      complete: true, checking: false, error: null,
      refetch: jest.fn(),
    });

    mockUseSeries.mockReturnValue({
      series: [],
      loading: false,
      complete: true,
      checking: false,
      error: null,
      refreshSeries: jest.fn(),
    });

    render(<CalendarPage />);

    expect(screen.getByTestId('calendar-header')).toBeInTheDocument();
    expect(screen.getByTestId('preach-calendar')).toBeInTheDocument();
    expect(screen.getByTestId('date-event-list')).toBeInTheDocument();
  });

  it('normalizes sermon status date keys to date-only format', () => {
    const sermonWithTimestampDate: Sermon = {
      ...mockSermon,
      preachDates: [
        {
          ...mockSermon.preachDates![0],
          date: '2024-01-15T00:00:00.000Z',
          status: 'planned'
        }
      ]
    };

    mockUseCalendarSermons.mockReturnValue({
      sermons: [sermonWithTimestampDate],
      sermonsByDate: {
        '2024-01-15': [
          { ...sermonWithTimestampDate, currentPreachDate: sermonWithTimestampDate.preachDates![0] } as Sermon & { currentPreachDate: PreachDate }
        ]
      },
      pendingSermons: [],
      isLoading: false,
      complete: true, checking: false, error: null,
      refetch: jest.fn(),
    });

    mockUseSeries.mockReturnValue({
      series: [],
      loading: false,
      complete: true,
      checking: false,
      error: null,
      refreshSeries: jest.fn(),
    });

    render(<CalendarPage />);

    // Dates arrive in several shapes; the calendar marks one day, keyed date-only.


    expect(screen.getByTestId('preach-calendar')).toHaveAttribute('data-marked-days', '2024-01-15');
  });

  it('displays Quick Summary with total preachings count', () => {
    // USE LOCAL DATE to match the component's default state (new Date())
    // This avoids the "midnight UTC" mismatch where local is Feb 28 but UTC is Mar 01
    const todayDate = new Date();
    const today = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-${String(todayDate.getDate()).padStart(2, '0')}`;

    const sermonForCurrentMonth: Sermon = {
      ...mockSermon,
      preachDates: [
        {
          ...mockSermon.preachDates![0],
          date: today,
          status: 'preached',
        }
      ]
    };

    mockUseCalendarSermons.mockReturnValue({
      sermons: [sermonForCurrentMonth],
      sermonsByDate: {
        [today]: [
          { ...sermonForCurrentMonth, currentPreachDate: sermonForCurrentMonth.preachDates![0] } as Sermon & { currentPreachDate: PreachDate }
        ]
      },
      pendingSermons: [],
      isLoading: false,
      complete: true, checking: false, error: null,
      refetch: jest.fn(),
    });

    mockUseSeries.mockReturnValue({
      series: [],
      loading: false,
      complete: true,
      checking: false,
      error: null,
      refreshSeries: jest.fn(),
    });

    render(<CalendarPage />);

    expect(screen.getByText('Quick Summary')).toBeInTheDocument();
    expect(screen.getByText('Total Preachings')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument(); // Total preachings count
  });

  it('shows pending sermons count when there are pending sermons', () => {
    mockUseCalendarSermons.mockReturnValue({
      sermons: [mockSermon, mockSermonWithoutDates],
      sermonsByDate: {
        '2024-01-15': [
          { ...mockSermon, currentPreachDate: mockSermon.preachDates![0] } as Sermon & { currentPreachDate: PreachDate }
        ]
      },
      pendingSermons: [mockSermonWithoutDates],
      isLoading: false,
      complete: true, checking: false, error: null,
      refetch: jest.fn(),
    });

    mockUseSeries.mockReturnValue({
      series: [],
      loading: false,
      complete: true,
      checking: false,
      error: null,
      refreshSeries: jest.fn(),
    });

    render(<CalendarPage />);

    expect(screen.getByText('Pending Date Entry')).toBeInTheDocument();
    // Find the span with pending count by looking for the element after "Pending Date Entry"
    const pendingEntry = screen.getByText('Pending Date Entry');
    const pendingCount = pendingEntry.nextElementSibling;
    expect(pendingCount).toHaveTextContent('1');
  });

  it('hides pending sermons section when count is 0', () => {
    mockUseCalendarSermons.mockReturnValue({
      sermons: [mockSermon],
      sermonsByDate: {
        '2024-01-15': [
          { ...mockSermon, currentPreachDate: mockSermon.preachDates![0] } as Sermon & { currentPreachDate: PreachDate }
        ]
      },
      pendingSermons: [], // Empty array
      isLoading: false,
      complete: true, checking: false, error: null,
      refetch: jest.fn(),
    });

    mockUseSeries.mockReturnValue({
      series: [],
      loading: false,
      complete: true,
      checking: false,
      error: null,
      refreshSeries: jest.fn(),
    });

    render(<CalendarPage />);

    expect(screen.queryByText('Pending Date Entry')).not.toBeInTheDocument();
  });

  it('filters sermons for the selected month correctly', () => {
    // Mock current date to be in January 2024
    const mockCurrentDate = new Date('2024-01-15');

    const sermonsInDifferentMonths = [
      {
        ...mockSermon,
        preachDates: [{ ...mockSermon.preachDates![0], date: '2024-01-15' }] // January
      },
      {
        ...mockSermon,
        id: 'sermon-feb',
        preachDates: [{ ...mockSermon.preachDates![0], date: '2024-02-15' }] // February
      }
    ];

    mockUseSeries.mockReturnValue({
      series: [],
      loading: false,
      complete: true,
      checking: false,
      error: null,
      refreshSeries: jest.fn(),
    });

    mockUseCalendarSermons.mockReturnValue({
      sermons: sermonsInDifferentMonths,
      sermonsByDate: {
        '2024-01-15': [
          { ...sermonsInDifferentMonths[0], currentPreachDate: sermonsInDifferentMonths[0].preachDates![0] } as Sermon & { currentPreachDate: PreachDate }
        ],
        '2024-02-15': [
          { ...sermonsInDifferentMonths[1], currentPreachDate: sermonsInDifferentMonths[1].preachDates![0] } as Sermon & { currentPreachDate: PreachDate }
        ]
      },
      pendingSermons: [],
      isLoading: false,
      complete: true, checking: false, error: null,
      refetch: jest.fn(),
    });

    // Mock Date constructor to return January 2024
    const originalDate = global.Date;
    global.Date = jest.fn(() => mockCurrentDate) as any;
    global.Date.now = originalDate.now;

    render(<CalendarPage />);

    const dateEventList = screen.getByTestId('date-event-list');
    expect(dateEventList).toHaveTextContent('Sermons: 1'); // Only 1 sermon in January

    // Restore original Date
    global.Date = originalDate;
  });

  it('passes correct month to DateEventList', () => {
    // Mock current date to be in January 2024
    const mockCurrentDate = new Date('2024-01-15');

    mockUseSeries.mockReturnValue({
      series: [],
      loading: false,
      complete: true,
      checking: false,
      error: null,
      refreshSeries: jest.fn(),
    });

    mockUseCalendarSermons.mockReturnValue({
      sermons: [mockSermon],
      sermonsByDate: {
        '2024-01-15': [
          { ...mockSermon, currentPreachDate: mockSermon.preachDates![0] } as Sermon & { currentPreachDate: PreachDate }
        ]
      },
      pendingSermons: [],
      isLoading: false,
      complete: true, checking: false, error: null,
      refetch: jest.fn(),
    });

    // Mock Date constructor
    const originalDate = global.Date;
    global.Date = jest.fn(() => mockCurrentDate) as any;
    global.Date.now = originalDate.now;

    render(<CalendarPage />);

    const dateEventList = screen.getByTestId('date-event-list');
    expect(dateEventList).toHaveTextContent('Month: 2024-01-15');

    // Restore original Date
    global.Date = originalDate;
  });

  it('shows loading skeleton when loading', () => {
    mockUseSeries.mockReturnValue({
      series: [],
      loading: false,
      complete: true,
      checking: false,
      error: null,
      refreshSeries: jest.fn(),
    });

    mockUseCalendarSermons.mockReturnValue({
      sermons: [],
      sermonsByDate: {},
      pendingSermons: [],
      isLoading: true,
      complete: false, checking: true, error: null,
      refetch: jest.fn(),
    });

    render(<CalendarPage />);

    // Should not show main content when loading
    expect(screen.queryByText('Quick Summary')).not.toBeInTheDocument();
  });

  it('shows error message when there is an error', () => {
    mockUseSeries.mockReturnValue({
      series: [],
      loading: false,
      complete: true,
      checking: false,
      error: null,
      refreshSeries: jest.fn(),
    });

    mockUseCalendarSermons.mockReturnValue({
      sermons: [],
      sermonsByDate: {},
      pendingSermons: [],
      isLoading: false,
      complete: false, checking: false, error: 'Test error',
      refetch: jest.fn(),
    });

    render(<CalendarPage />);

    expect(screen.getByText('dataSync.backgroundFailure')).toBeInTheDocument();
    expect(screen.queryByText('Please try again later.')).not.toBeInTheDocument();
  });

  // BUG-20261223-failed-recheck-hides-known-totals
  it('keeps the counts of kinds known whole, and says nothing, when their recheck fails', () => {
    const known = { isLoading: false, complete: true, checking: false, error: null as string | null };
    const show = (error: string | null) => {
      mockUseSeries.mockReturnValue({ series: [], loading: false, complete: true, checking: false, error: null, refreshSeries: jest.fn() });
      mockUseCalendarSermons.mockReturnValue({ ...known, error, sermons: [], sermonsByDate: {}, pendingSermons: [], refetch: jest.fn() });
      mockUseCalendarGroups.mockReturnValue({ ...known, error, groups: [], refetch: jest.fn() } as any);
      mockUseCalendarCouncils.mockReturnValue({ ...known, error, entries: [] });
      mockUseCalendarNotes.mockReturnValue({ ...known, error: error && new Error(error), entries: [] } as any);
      mockUseCalendarPrayers.mockReturnValue({ ...known, error: error && new Error(error), entries: [] } as any);
      return <CalendarPage />;
    };
    const { container, rerender } = render(show(null));
    const before = container.innerHTML;
    rerender(show('Store unavailable'));
    expect(screen.queryByText('dataSync.backgroundFailure')).not.toBeInTheDocument();
    expect(container.innerHTML).toBe(before);
  });

  it('renders agenda view infrastructure', () => {
    // This test verifies that the view switching infrastructure exists
    // In a real scenario, we would test the actual view change with proper state mocking
    mockUseSeries.mockReturnValue({
      series: [],
      loading: false,
      complete: true,
      checking: false,
      error: null,
      refreshSeries: jest.fn(),
    });

    mockUseCalendarSermons.mockReturnValue({
      sermons: [mockSermon],
      sermonsByDate: {
        '2024-01-15': [
          { ...mockSermon, currentPreachDate: mockSermon.preachDates![0] } as Sermon & { currentPreachDate: PreachDate }
        ]
      },
      pendingSermons: [],
      isLoading: false,
      complete: true, checking: false, error: null,
      refetch: jest.fn(),
    });

    render(<CalendarPage />);

    // Verify that agenda button exists (infrastructure for view switching)
    expect(screen.getByText('Agenda')).toBeInTheDocument();
  });

  it('shows legacy data warning when there are pending sermons', () => {
    mockUseCalendarSermons.mockReturnValue({
      sermons: [mockSermon, mockSermonWithoutDates],
      sermonsByDate: {
        '2024-01-15': [
          { ...mockSermon, currentPreachDate: mockSermon.preachDates![0] } as Sermon & { currentPreachDate: PreachDate }
        ]
      },
      pendingSermons: [mockSermonWithoutDates],
      isLoading: false,
      complete: true, checking: false, error: null,
      refetch: jest.fn(),
    });

    render(<CalendarPage />);

    expect(screen.getByTestId('legacy-data-warning')).toBeInTheDocument();
    expect(screen.getByText('Pending: 1')).toBeInTheDocument();
  });

  describe('the brothers\' council in the calendar', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    const sermonsOnly = () =>
      mockUseCalendarSermons.mockReturnValue({
        sermons: [mockSermon],
        sermonsByDate: {},
        pendingSermons: [],
        isLoading: false,
        complete: true, checking: false, error: null,
        refetch: jest.fn(),
      } as any);

    it('marks the day of a council and names its kind, not a group', () => {
      sermonsOnly();
      mockUseCalendarCouncils.mockReturnValue({ entries: [mockCouncilEntry], isLoading: false, complete: true, checking: false, error: null });

      render(<CalendarPage />);

      expect(screen.getByTestId('preach-calendar')).toHaveAttribute('data-kinds', '2024-01-15:sermon+council');
    });

    it('puts the council among the events of its day', () => {
      jest.useFakeTimers().setSystemTime(new Date('2024-01-15T12:00:00Z'));
      sermonsOnly();
      mockUseCalendarCouncils.mockReturnValue({ entries: [mockCouncilEntry], isLoading: false, complete: true, checking: false, error: null });

      render(<CalendarPage />);

      expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-kinds', 'council,sermon');
    });

    it('takes the councils off the calendar when the person switches them off', () => {
      jest.useFakeTimers().setSystemTime(new Date('2024-01-15T12:00:00Z'));
      sermonsOnly();
      mockUseCalendarCouncils.mockReturnValue({ entries: [mockCouncilEntry], isLoading: false, complete: true, checking: false, error: null });

      render(<CalendarPage />);
      fireEvent.click(screen.getByTestId('turn-off-councils'));

      expect(screen.getByTestId('preach-calendar')).toHaveAttribute('data-shown', 'group,note,prayer,sermon');
      expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-kinds', 'sermon');
    });

    it('shows known events while councils load and keeps the month filters usable', () => {
      jest.useFakeTimers().setSystemTime(new Date('2024-01-15T12:00:00Z'));
      sermonsOnly();
      mockUseCalendarCouncils.mockReturnValue({ entries: [], isLoading: true, complete: false, checking: true, error: null });

      render(<CalendarPage />);

      expect(screen.getByTestId('preach-calendar')).toHaveAttribute('data-kinds', '2024-01-15:sermon');
      expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-kinds', 'sermon');
      expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-can-describe', 'false');
      fireEvent.click(screen.getByTestId('turn-off-councils'));
      expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-can-describe', 'true');
    });

    it('explains a calendar source refusal in translated words', () => {
      mockUseCalendarSermons.mockReturnValue({
        sermons: [],
        sermonsByDate: {},
        pendingSermons: [],
        isLoading: false,
        complete: true, checking: false, error: null,
        refetch: jest.fn(),
      } as any);
      mockUseCalendarCouncils.mockReturnValue({ entries: [], isLoading: false, complete: false, checking: false, error: new Error('nope') });

      render(<CalendarPage />);

      expect(screen.getByText('dataSync.backgroundFailure')).toBeInTheDocument();
    });

    it('carries the same entries into the agenda, with the switches visible there too', () => {
      sermonsOnly();
      mockUseCalendarCouncils.mockReturnValue({ entries: [mockCouncilEntry], isLoading: false, complete: true, checking: false, error: null });

      render(<CalendarPage />);
      fireEvent.click(screen.getByText('Agenda'));

      expect(screen.getByTestId('agenda-view')).toHaveAttribute('data-kinds', 'council,sermon');
    });

    it('keeps the calendar standing when one source fails but others answered', () => {
      sermonsOnly();
      mockUseCalendarCouncils.mockReturnValue({ entries: [], isLoading: false, complete: false, checking: false, error: new Error('read failed') });

      render(<CalendarPage />);

      expect(screen.queryByText('Error loading calendar')).not.toBeInTheDocument();
      expect(screen.getByTestId('preach-calendar')).toBeInTheDocument();
    });
  });

  describe('study notes and prayers in the calendar', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    const sermonsOnly = () => {
      mockUseCalendarSermons.mockReturnValue({
        sermons: [mockSermon],
        sermonsByDate: {},
        pendingSermons: [],
        isLoading: false,
        complete: true, checking: false, error: null,
        refetch: jest.fn(),
      } as any);
      mockUseSeries.mockReturnValue({ series: [], loading: false, error: null } as any);
    };

    it('marks the day of a note and of a prayer with their own kinds', () => {
      sermonsOnly();
      mockUseCalendarNotes.mockReturnValue({ entries: [mockNoteEntry], isLoading: false, complete: true, checking: false, error: null });
      mockUseCalendarPrayers.mockReturnValue({ entries: [mockPrayerEntry], isLoading: false, complete: true, checking: false, error: null });

      render(<CalendarPage />);

      expect(screen.getByTestId('preach-calendar')).toHaveAttribute('data-kinds', '2024-01-15:sermon+note+prayer');
    });

    it('puts them among the events of their day and counts them in the month summary', () => {
      jest.useFakeTimers().setSystemTime(new Date('2024-01-15T12:00:00Z'));
      sermonsOnly();
      mockUseCalendarNotes.mockReturnValue({ entries: [mockNoteEntry], isLoading: false, complete: true, checking: false, error: null });
      mockUseCalendarPrayers.mockReturnValue({ entries: [mockPrayerEntry], isLoading: false, complete: true, checking: false, error: null });

      render(<CalendarPage />);

      expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-kinds', 'note,prayer,sermon');
      expect(screen.getByTestId('calendar-summary-note')).toHaveTextContent('1');
      expect(screen.getByTestId('calendar-summary-prayer')).toHaveTextContent('1');
    });

    it('shows available rows in Month and List and adds notes when they arrive', () => {
      jest.useFakeTimers().setSystemTime(new Date('2024-01-15T12:00:00Z'));
      sermonsOnly();
      mockUseCalendarNotes.mockReturnValue({ entries: [], isLoading: true, complete: false, checking: true, error: null });
      mockUseCalendarPrayers.mockReturnValue({ entries: [mockPrayerEntry], isLoading: false, complete: true, checking: false, error: null });

      const { rerender } = render(<CalendarPage />);

      expect(screen.getByText('common.loading')).toBeInTheDocument();
      expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-kinds', 'prayer,sermon');
      fireEvent.click(screen.getByRole('button', { name: 'Agenda' }));
      expect(screen.getByTestId('agenda-view')).toHaveAttribute('data-kinds', 'prayer,sermon');
      expect(screen.getByTestId('agenda-view')).toHaveAttribute('data-can-describe', 'false');
      mockUseCalendarNotes.mockReturnValue({ entries: [mockNoteEntry], isLoading: false, complete: true, checking: false, error: null });
      rerender(<CalendarPage />);
      expect(screen.getByTestId('agenda-view')).toHaveAttribute('data-kinds', 'note,prayer,sermon');
      expect(screen.getByTestId('agenda-view')).toHaveAttribute('data-can-describe', 'true');
      expect(screen.queryByText('common.loading')).not.toBeInTheDocument();
    });

    it('shows a confirmed count without claiming a total for a pending source', () => {
      jest.useFakeTimers().setSystemTime(new Date('2024-01-15T12:00:00Z'));
      sermonsOnly();
      mockUseCalendarSermons.mockReturnValue({ ...mockUseCalendarSermons(), isLoading: true, complete: false, checking: true });
      mockUseCalendarNotes.mockReturnValue({ entries: [mockNoteEntry], isLoading: false, complete: true, checking: false, error: null });
      mockUseCalendarPrayers.mockReturnValue({ entries: [mockPrayerEntry], isLoading: true, complete: false, checking: true, error: null });

      render(<CalendarPage />);

      expect(screen.getByTestId('calendar-summary-note')).toHaveTextContent('1');
      expect(screen.queryByTestId('calendar-summary-prayer')).not.toBeInTheDocument();
      expect(screen.queryByText('Total Preachings')).not.toBeInTheDocument();
    });

    it('shows a page of notes without announcing a count or an empty month until the collection is complete', () => {
      jest.useFakeTimers().setSystemTime(new Date('2024-01-15T12:00:00Z'));
      sermonsOnly();
      mockUseCalendarNotes.mockReturnValue({ entries: [mockNoteEntry], isLoading: false, complete: false, checking: true, error: null });

      const { rerender } = render(<CalendarPage />);

      expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-kinds', 'note,sermon');
      expect(screen.queryByTestId('calendar-summary-note')).not.toBeInTheDocument();
      expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-can-describe', 'false');
      expect(screen.getByText('common.loading')).toBeInTheDocument();

      mockUseCalendarNotes.mockReturnValue({ entries: [mockNoteEntry], isLoading: false, complete: true, checking: false, error: null });
      rerender(<CalendarPage />);
      expect(screen.getByTestId('calendar-summary-note')).toHaveTextContent('1');
      expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-can-describe', 'true');
    });

    it('does not claim a filtered calendar is empty from an incomplete offline collection', () => {
      sermonsOnly();
      mockUseCalendarNotes.mockReturnValue({ entries: [], isLoading: false, complete: false, checking: false, error: null });

      render(<CalendarPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Agenda' }));

      expect(screen.getByTestId('agenda-view')).toHaveAttribute('data-can-describe', 'false');
      expect(screen.queryByText('common.loading')).not.toBeInTheDocument();
    });

    it('keeps the calendar when the prayers refused but the rest answered', () => {
      sermonsOnly();
      mockUseCalendarPrayers.mockReturnValue({ entries: [], isLoading: false, complete: false, checking: false, error: new Error('offline') });

      render(<CalendarPage />);

      expect(screen.getByTestId('preach-calendar')).toBeInTheDocument();
    });
  });

  it('does not summarize failed sermons as zero while another calendar source has an entry', () => {
    mockUseCalendarSermons.mockReturnValue({ sermons: [], pendingSermons: [], sermonsByDate: {}, isLoading: false, complete: false, checking: false, error: new Error('Store unavailable'), refetch: jest.fn() } as any);
    mockUseSeries.mockReturnValue({ series: [], loading: false, error: null } as any);
    mockUseCalendarNotes.mockReturnValue({ entries: [{ ...mockNoteEntry, date: getTodayDateOnlyKey() }], isLoading: false, complete: true, checking: false, error: null });
    render(<CalendarPage />);
    expect(screen.getByTestId('date-event-list')).toHaveAttribute('data-kinds', 'note');
    expect(screen.queryByText('Total Preachings')).not.toBeInTheDocument();
    expect(screen.getByText('dataSync.backgroundFailure')).toBeInTheDocument();
  });

  it('uses translated read failure words instead of claiming an entirely unread calendar is empty', () => {
    mockUseCalendarSermons.mockReturnValue({ sermons: [], pendingSermons: [], sermonsByDate: {}, isLoading: false, complete: false, checking: false, error: new Error('Store unavailable'), refetch: jest.fn() } as any);
    mockUseSeries.mockReturnValue({ series: [], loading: false, error: null } as any);
    render(<CalendarPage />);
    expect(screen.queryByText('Error loading calendar')).not.toBeInTheDocument();
    expect(screen.getByText('dataSync.backgroundFailure')).toBeInTheDocument();
  });

});
