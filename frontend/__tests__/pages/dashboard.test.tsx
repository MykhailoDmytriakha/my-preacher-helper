import { act, cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';

import SermonsPage from '@/(pages)/(private)/sermons/page';
import '@testing-library/jest-dom';
import { runScenarios } from '@test-utils/scenarioRunner';

// Mock child components for structural testing
jest.mock('@/components/navigation/DashboardNav', () => () => <div data-testid="dashboard-nav">Mocked Nav</div>);
jest.mock('@/components/AddSermonModal', () => ({ allowPlannedDate }: { allowPlannedDate?: boolean }) => (
  <div data-testid="add-sermon-modal" data-allow-planned-date={String(Boolean(allowPlannedDate))}>Mocked Add Sermon</div>
));
jest.mock('@/components/dashboard/SermonCard', () => ({
  sermon,
  searchSnippets,
}: { sermon: any; searchSnippets?: { type: string; value: string }[] }) => (
  <div data-testid={`sermon-card-${sermon.id}`}>
    <span>{sermon.title}</span>
    {searchSnippets?.map((snippet: any, idx: number) => (
      <div key={idx} data-testid={`sermon-snippet-${sermon.id}-${idx}`}>
        {[snippet.text, ...(snippet.tags || [])].filter(Boolean).join(' ')}
      </div>
    ))}
  </div>
));

jest.mock('@/components/skeletons/SermonCardSkeleton', () => ({
  SermonCardSkeleton: () => <div data-testid="sermon-card-skeleton">Card Skeleton</div>
}));

// Mock Firebase auth
jest.mock('@/services/firebaseAuth.service', () => ({
  auth: {
    currentUser: { uid: 'test-user', email: 'test@example.com' },
    onAuthStateChanged: jest.fn(),
  },
}));

// Mock next/navigation
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockUseSearchParams = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    prefetch: jest.fn(),
  }),
  useSearchParams: () => mockUseSearchParams(),
  usePathname: () => '/sermons',
}));

// A deterministic public query-state boundary. Actual Next queue/timer behavior is covered by native QA.
jest.mock('nuqs', () => {
  const React = require('react');
  return {
    useQueryState: (key: string, options: any) => {
      const [value, setValue] = React.useState(() => {
        const raw = mockUseSearchParams().get(key);
        return raw === null ? options.defaultValue : options.parse ? options.parse(raw) ?? options.defaultValue : raw;
      });
      const write = React.useCallback((next: string | null, callOptions?: { history?: string }) => {
        const query = new URLSearchParams(window.location.search);
        if (next === null || next === options.defaultValue) query.delete(key); else query.set(key, next);
        const suffix = query.toString();
        const url = window.location.pathname + (suffix ? '?' + suffix : '') + window.location.hash;
        const method = callOptions?.history === 'push' ? 'pushState' : 'replaceState';
        window.history[method](null, '', url);
        setValue(next ?? options.defaultValue);
        return Promise.resolve(query);
      }, [key, options.defaultValue]);
      return [value, write];
    },
  };
});

// Define mock sermons
const mockSermons = [
  {
    id: '1',
    title: 'Sermon 1',
    date: '2023-01-01',
    verse: 'John 3:16',
    thoughts: [
      { id: 't1', text: 'Love and faith', tags: ['agape'], date: '2023-01-01' }
    ],
    isPreached: false,
    seriesId: 'series-1'
  },
  {
    id: '2',
    title: 'Sermon 2',
    date: '2023-01-08',
    verse: 'Romans 8:28',
    thoughts: [
      { id: 't2', text: 'Hope in suffering', tags: ['пример'], date: '2023-01-08' }
    ],
    isPreached: true
  },
  {
    id: '3',
    title: 'Sermon 3',
    date: '2023-01-15',
    verse: 'Matthew 28:19',
    thoughts: [],
    isPreached: false
  },
];

// Mock hooks - expose mock function to control return value
// Mock hooks - expose mock function to control return value
const mockUseDashboardSermons = jest.fn();
const mockUseSeries = jest.fn();

jest.mock('@/hooks/useDashboardSermons', () => ({
  useDashboardSermons: () => mockUseDashboardSermons(),
}));

jest.mock('@/hooks/useSeries', () => ({
  useSeries: () => mockUseSeries(),
}));

// Mock i18n
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const translations: { [key: string]: string } = {
        'dashboard.mySermons': 'My Sermons',
        'dashboard.searchSermons': 'Search sermons...',
        'dashboard.searchSettings': 'Search settings',
        'dashboard.searchInThoughts': 'Search in thoughts',
        'dashboard.searchInTags': 'Search in tags',
        'dashboard.newest': 'Newest',
        'dashboard.oldest': 'Oldest',
        'dashboard.alphabetical': 'Alphabetical',
        'dashboard.recentlyUpdated': 'Recently updated',
        'filters.resetFilters': 'Reset filters',
        'filters.activeFilters': 'Active filters',
        'dashboard.noSermons': 'No sermons yet',
        'dashboard.createFirstSermon': 'Create your first sermon to get started',
        'dashboard.noSearchResults': 'No search results',
        'dashboard.tryDifferentSearch': 'Try a different search term',
        'common.loading': 'Loading...',
        'common.hideSearch': 'Hide Search',
        'common.showSearch': 'Show Search',
        'workspaces.series.filters.allSermons': 'All Sermons',
        'workspaces.series.filters.inSeries': 'In Series',
        'workspaces.series.filters.standalone': 'Standalone',
        'dashboard.activeSermons': 'Active Sermons',
        'dashboard.preached': 'Preached',
        'dashboard.all': 'All',
      };
      return translations[key] || key;
    },
  }),
}));

// localStorage mock
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { store = {}; },
  };
})();
Object.defineProperty(window, 'localStorage', { value: localStorageMock, writable: true });

describe('Sermons Page', () => {
  beforeEach(() => {
    localStorageMock.clear();
    jest.clearAllMocks();
    window.history.replaceState(null, '', '/sermons');
    // Default to empty search params
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));

    // Default hook return values
    mockUseDashboardSermons.mockReturnValue({
      sermons: mockSermons,
      loading: false,
      error: null,
      refresh: jest.fn(),
    });
    mockUseSeries.mockReturnValue({
      series: [{ id: 'series-1', title: 'Series 1' }],
      createNewSeries: jest.fn(),
    });
    mockPush.mockClear();
  });

  describe('Basic Rendering', () => {
    it('covers baseline layout', async () => {
      await runScenarios(
        [
          {
            // The four counters over the list were taken away (the owner, 10.12.2026: «как будто она уже устарела
            // и не нужно»): the page opens on its title and the sermons.
            name: 'shows the heading and no counters',
            run: async () => {
              render(<SermonsPage />);
              await waitFor(() => {
                expect(screen.getByRole('heading', { name: /My Sermons/i })).toBeInTheDocument();
              });
              expect(screen.queryByTestId('dashboard-stats')).not.toBeInTheDocument();
            }
          },
          {
            name: 'renders sermon grid with active sermons by default',
            run: async () => {
              render(<SermonsPage />);
              await waitFor(() => {
                // Should show active sermons (1 and 3)
                expect(screen.getByTestId('sermon-grid')).toBeInTheDocument();
                expect(screen.getByTestId('sermon-card-1')).toBeInTheDocument();
                expect(screen.getByTestId('sermon-card-3')).toBeInTheDocument();
                // Preached sermon (2) should NOT be in active tab
                expect(screen.queryByTestId('sermon-card-2')).not.toBeInTheDocument();
              });
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  describe('Tabs Functionality', () => {
    it('switches between Active, All, and Preached tabs', async () => {
      // Setup initial state: tab=null -> active
      mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
      render(<SermonsPage />);

      // Initially Active tab - should show active sermons only
      expect(screen.getByTestId('sermon-card-1')).toBeInTheDocument();
      expect(screen.getByTestId('sermon-card-3')).toBeInTheDocument();
      expect(screen.queryByTestId('sermon-card-2')).not.toBeInTheDocument();

      // Click All tab
      fireEvent.click(screen.getByText('All'));
      expect(new URLSearchParams(window.location.search).get('tab')).toBe('all');

      // Should show all sermons
      expect(screen.getByTestId('sermon-card-1')).toBeInTheDocument();
      expect(screen.getByTestId('sermon-card-2')).toBeInTheDocument();
      expect(screen.getByTestId('sermon-card-3')).toBeInTheDocument();

      // Click Preached tab
      fireEvent.click(screen.getByText('Preached'));
      expect(new URLSearchParams(window.location.search).get('tab')).toBe('preached');

      // Should show Preached sermon only
      expect(screen.getByTestId('sermon-card-2')).toBeInTheDocument();
      expect(screen.queryByTestId('sermon-card-1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('sermon-card-3')).not.toBeInTheDocument();
    });
  });

  describe('Sorting', () => {
    it('sorts preached sermons by latest preach date (newest first)', async () => {
      localStorageMock.setItem('sermons:sort', 'newest');
      const preachedSermons = [
        {
          id: 'preached-older',
          title: 'Older Preached Date',
          date: '2024-02-01',
          verse: 'John 1:1',
          thoughts: [],
          isPreached: true,
          preachDates: [
            {
              id: 'pd-1',
              date: '2024-01-10',
              church: { id: 'c1', name: 'Church One' },
              createdAt: '2024-01-10T10:00:00Z',
            },
          ],
        },
        {
          id: 'preached-newer',
          title: 'Newer Preached Date',
          date: '2023-12-31',
          verse: 'John 1:2',
          thoughts: [],
          isPreached: true,
          preachDates: [
            {
              id: 'pd-2',
              date: '2024-03-05',
              church: { id: 'c2', name: 'Church Two' },
              createdAt: '2024-03-05T10:00:00Z',
            },
          ],
        },
      ];

      mockUseDashboardSermons.mockReturnValue({
        sermons: preachedSermons,
        loading: false,
        error: null,
        refresh: jest.fn(),
      });

      render(<SermonsPage />);

      // Simulate switching to preached tab directly via props or mock, 
      // but since we rely on URL, we just mock the return value for this test scenario:
      mockUseSearchParams.mockReturnValue(new URLSearchParams('tab=preached'));

      // Re-render to pick up new mock value
      render(<SermonsPage />);

      // We don't need to click anymore since we forced the state via mock
      // fireEvent.click(screen.getByText('Preached')); 

      const cards = screen.getAllByTestId(/sermon-card-/);
      expect(cards[0]).toHaveTextContent('Newer Preached Date');
      expect(cards[1]).toHaveTextContent('Older Preached Date');
    });
  });

  describe('Search Functionality', () => {
    it('filters sermons', async () => {
      render(<SermonsPage />);

      const searchInput = screen.getByPlaceholderText('Search sermons...');
      fireEvent.change(searchInput, { target: { value: 'Sermon 1' } });

      expect(screen.getByTestId('sermon-card-1')).toBeInTheDocument();
      expect(screen.queryByTestId('sermon-card-3')).not.toBeInTheDocument();
    });

    it('matches by thought text', async () => {
      mockUseSearchParams.mockReturnValue(new URLSearchParams('tab=all'));
      render(<SermonsPage />);

      // fireEvent.click(screen.getByText('All'));

      const searchInput = screen.getByPlaceholderText('Search sermons...');
      fireEvent.change(searchInput, { target: { value: 'Hope' } });

      expect(screen.getByTestId('sermon-card-2')).toBeInTheDocument();
      expect(screen.queryByTestId('sermon-card-1')).not.toBeInTheDocument();
    });

    it('matches by thought tags', async () => {
      mockUseSearchParams.mockReturnValue(new URLSearchParams('tab=all'));
      render(<SermonsPage />);

      // fireEvent.click(screen.getByText('All'));

      const searchInput = screen.getByPlaceholderText('Search sermons...');
      fireEvent.change(searchInput, { target: { value: 'пример' } });

      expect(screen.getByTestId('sermon-card-2')).toBeInTheDocument();
      expect(screen.queryByTestId('sermon-card-1')).not.toBeInTheDocument();
      expect(screen.queryByTestId('sermon-card-3')).not.toBeInTheDocument();
    });

    it('shows snippet for thought match', async () => {
      mockUseSearchParams.mockReturnValue(new URLSearchParams('tab=all'));
      render(<SermonsPage />);

      // fireEvent.click(screen.getByText('All'));

      const searchInput = screen.getByPlaceholderText('Search sermons...');
      fireEvent.change(searchInput, { target: { value: 'Hope' } });

      expect(screen.getByTestId('sermon-snippet-2-0')).toHaveTextContent('Hope in suffering');
    });

    it('shows snippet for tag match', async () => {
      mockUseSearchParams.mockReturnValue(new URLSearchParams('tab=all'));
      render(<SermonsPage />);

      // fireEvent.click(screen.getByText('All'));

      const searchInput = screen.getByPlaceholderText('Search sermons...');
      fireEvent.change(searchInput, { target: { value: 'agape' } });

      expect(screen.getByTestId('sermon-snippet-1-0')).toHaveTextContent('agape');
    });
  });

  describe('Loading State', () => {
    it('shows skeletons when loading', async () => {
      mockUseDashboardSermons.mockReturnValue({
        sermons: [],
        loading: true,
        error: null,
        refresh: jest.fn(),
      });

      render(<SermonsPage />);
      expect(screen.queryByTestId('dashboard-stats-skeleton')).not.toBeInTheDocument();
      expect(screen.getAllByTestId('sermon-card-skeleton').length).toBeGreaterThan(0);
    });
  });

  describe('Empty State', () => {
    it('shows empty message when no sermons', async () => {
      mockUseDashboardSermons.mockReturnValue({
        sermons: [],
        loading: false,
        error: null,
        refresh: jest.fn(),
      });

      render(<SermonsPage />);
      expect(screen.getByText('No sermons yet')).toBeInTheDocument();
    });
  });

  describe('Interactions', () => {
    it('handles tab change to active explicitly', async () => {
      // Setup mockUseSearchParams for this test specifically
      mockUseSearchParams.mockReturnValue(new URLSearchParams(''));

      render(<SermonsPage />);

      const activeTab = screen.getByRole('button', { name: /Active Sermons/i });
      fireEvent.click(activeTab);

      // Wait for any potential updates
      await waitFor(() => {
        expect(activeTab).toHaveClass('bg-blue-50');
      });
    });

    it('does not start a new list navigation when opening an already matching search URL', () => {
      jest.useFakeTimers();
      window.history.replaceState(null, '', '/sermons?tab=all&q=faith');
      mockUseSearchParams.mockReturnValue(new URLSearchParams(window.location.search));
      try {
        render(<SermonsPage />);
        act(() => { jest.advanceTimersByTime(350); });
        expect(screen.getByPlaceholderText('Search sermons...')).toHaveValue('faith');
        expect(new URLSearchParams(window.location.search).get('tab')).toBe('all');
        expect(mockReplace).not.toHaveBeenCalled();
      } finally { jest.useRealTimers(); }
    });

    it('keeps the tab chosen after typing instead of letting an older search update replace it', () => {
      jest.useFakeTimers();
      window.history.replaceState(null, '', '/sermons');
      mockUseSearchParams.mockReturnValue(new URLSearchParams());
      mockPush.mockImplementation((url: string) => window.history.pushState(null, '', url));
      mockReplace.mockImplementation((url: string) => window.history.replaceState(null, '', url));
      try {
        render(<SermonsPage />);
        fireEvent.click(screen.getByRole('button', { name: 'Search sermons...' }));
        fireEvent.change(screen.getByPlaceholderText('Search sermons...'), { target: { value: 'faith' } });
        act(() => { jest.advanceTimersByTime(100); });
        fireEvent.click(screen.getByRole('button', { name: /^All\s*3$/i }));
        act(() => { jest.advanceTimersByTime(350); });
        const query = new URLSearchParams(window.location.search);
        expect(query.get('tab')).toBe('all');
        expect(query.get('q')).toBe('faith');
        expect(screen.getByPlaceholderText('Search sermons...')).toHaveValue('faith');
        expect(mockReplace).not.toHaveBeenCalled();
      } finally {
        mockPush.mockReset(); mockReplace.mockReset(); jest.useRealTimers();
      }
    });

    it('shows the restored search when Back returns to a filtered list', async () => {
      render(<SermonsPage />);
      const input = screen.getByRole('searchbox', { name: 'Search sermons...' });
      expect(input).toHaveAttribute('tabindex', '-1');

      window.history.replaceState(null, '', '/sermons?q=faith');
      fireEvent.popState(window);
      await waitFor(() => expect(screen.queryByTestId('sermon-card-3')).not.toBeInTheDocument());
      expect(input).toHaveValue('faith');
      expect(input).toHaveAttribute('tabindex', '0');
      expect(screen.getByRole('button', { name: 'dashboard.clearSearch' })).toBeInTheDocument();

      window.history.replaceState(null, '', '/sermons?tab=all');
      fireEvent.popState(window);
      expect(input).toHaveValue('');
      expect(input).toHaveAttribute('tabindex', '-1');
    });

    it('keeps the authored search in the URL and clears only its query parameter', () => {
      window.history.replaceState(null, '', '/sermons?tab=all#saved-position');
      mockUseSearchParams.mockReturnValue(new URLSearchParams(window.location.search));
      render(<SermonsPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Search sermons...' }));
      const searchInput = screen.getByPlaceholderText('Search sermons...');

      fireEvent.change(searchInput, { target: { value: 'faith' } });
      expect(searchInput).toHaveValue('faith');
      expect(new URLSearchParams(window.location.search).get('q')).toBe('faith');
      expect(new URLSearchParams(window.location.search).get('tab')).toBe('all');
      expect(screen.getByTestId('sermon-card-1')).toBeInTheDocument();
      expect(screen.queryByTestId('sermon-card-2')).not.toBeInTheDocument();

      fireEvent.change(searchInput, { target: { value: '' } });
      expect(searchInput).toHaveValue('');
      expect(new URLSearchParams(window.location.search).has('q')).toBe(false);
      expect(new URLSearchParams(window.location.search).get('tab')).toBe('all');
      expect(window.location.hash).toBe('#saved-position');
      expect(screen.getByTestId('sermon-card-2')).toBeInTheDocument();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    // BUG-20261218-sermon-search-opens-without-the-cursor: Chrome focuses a button at the press. The field grew from that at once, took the magnifier from
    // under the mouse, and the click that puts the cursor in went to the form.
    it('stays closed at the press on the magnifier and opens with the cursor in it at the click', () => {
      render(<SermonsPage />);
      const input = screen.getByRole('searchbox', { hidden: true }), magnifier = screen.getByRole('button', { name: 'Search sermons...' });
      act(() => { magnifier.focus(); });
      expect(input).toHaveClass('opacity-0');
      fireEvent.click(magnifier);
      expect(input).toHaveFocus();
      expect(input).toHaveClass('opacity-100');
    });

    it('collapses search input on blur when empty', async () => {
      mockUseSearchParams.mockReturnValue(new URLSearchParams(''));

      render(<SermonsPage />);

      // Click search icon to expand
      const searchButton = screen.getByRole('button', { name: 'Search sermons...' });
      fireEvent.click(searchButton);

      const searchInput = screen.getByPlaceholderText('Search sermons...');
      expect(searchInput).toHaveClass('opacity-100'); // Expanded

      // Blur the search container by focusing an element outside
      const activeTabButton = screen.getByRole('button', { name: /Active Sermons/i });
      fireEvent.blur(searchInput, { relatedTarget: activeTabButton });

      // Note: React's fireEvent.blur with relatedTarget on the input bubbles to the onBlur handler
      // of the container div. Let's trigger the container's blur directly to be safe,
      // as fireEvent doesn't perfectly simulate the focusout bubbling in all JSDOM setups.
      const searchContainer = searchInput.closest('div.group\\/search');
      if (searchContainer) {
        fireEvent.blur(searchContainer, { relatedTarget: activeTabButton });
      }

      await waitFor(() => {
        expect(searchInput).toHaveClass('opacity-0'); // Collapsed
      });
    });

    it('auto-expands search input if URL has a query on load', () => {
      mockUseSearchParams.mockReturnValue(new URLSearchParams('q=faith'));

      render(<SermonsPage />);

      const searchInput = screen.getByPlaceholderText('Search sermons...');

      // It should be expanded auto-magically due to the URL parameter
      expect(searchInput).toHaveClass('opacity-100');
    });
    it('offers sermon creation with planned dates through the engine-owned modal', () => {
      render(<SermonsPage />);

      expect(screen.getByTestId('add-sermon-modal')).toHaveAttribute('data-allow-planned-date', 'true');
    });
  });

  describe('Toolbar — sort & filter dropdowns (Popover)', () => {
    it('renders recentlyUpdated option in sort dropdown', async () => {
      render(<SermonsPage />);
      fireEvent.click(screen.getByRole('button', { name: /common.filters/i }));

      expect(await screen.findByDisplayValue('Recently updated')).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'Newest' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'Recently updated' })).toBeInTheDocument();
    });

    it('persists sort selection to localStorage and shows active filter pill', async () => {
      render(<SermonsPage />);
      fireEvent.click(screen.getByRole('button', { name: /common.filters/i }));

      const sortSelect = await screen.findByDisplayValue('Recently updated');
      fireEvent.change(sortSelect, { target: { value: 'oldest' } });

      expect(localStorageMock.getItem('sermons:sort')).toBe('oldest');
      // Should show the pill
      expect(screen.getAllByText(/Oldest/).length).toBeGreaterThan(0);
    });

    it('reads initial sort from localStorage and renders pill immediately', async () => {
      localStorageMock.setItem('sermons:sort', 'alphabetical');
      render(<SermonsPage />);

      // Pill should be visible without opening popover
      expect(screen.getAllByText(/Alphabetical/).length).toBeGreaterThan(0);

      fireEvent.click(screen.getByRole('button', { name: /common.filters/i }));
      expect(await screen.findByDisplayValue('Alphabetical')).toBeInTheDocument();
    });

    it('on «Preached» the saved order is switched off: no pill, no count, the select off with its reason in words', async () => {
      localStorageMock.setItem('sermons:sort', 'alphabetical');
      mockUseSearchParams.mockReturnValue(new URLSearchParams('tab=preached'));
      render(<SermonsPage />);
      expect(screen.queryByText(/Alphabetical/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /common.filters/i }));
      const sortSelect = await screen.findByDisplayValue('Alphabetical');
      expect(sortSelect).toBeDisabled();
      expect(screen.getByText('dashboard.sortByPreachDay')).toBeInTheDocument();
      // The saved choice still stands for «Active» and «All».
      expect(localStorageMock.getItem('sermons:sort')).toBe('alphabetical');
    });

    it('persists series filter to localStorage and shows pill', async () => {
      render(<SermonsPage />);
      fireEvent.click(screen.getByRole('button', { name: /common.filters/i }));

      const seriesSelect = await screen.findByDisplayValue('All Sermons');
      fireEvent.change(seriesSelect, { target: { value: 'inSeries' } });

      expect(localStorageMock.getItem('sermons:seriesFilter')).toBe('inSeries');
      expect(screen.getAllByText(/In Series/).length).toBeGreaterThan(0);
    });

    it('reset restores default values in localStorage', async () => {
      localStorageMock.setItem('sermons:sort', 'oldest');
      localStorageMock.setItem('sermons:seriesFilter', 'inSeries');
      render(<SermonsPage />);

      // Pills area has a clear button
      const resetBtn = screen.getByText('filters.clear');
      fireEvent.click(resetBtn);

      expect(localStorageMock.getItem('sermons:sort')).not.toBe('oldest');
      expect(localStorageMock.getItem('sermons:seriesFilter')).not.toBe('inSeries');

      // Open popover to verify defaults
      fireEvent.click(screen.getByRole('button', { name: /common.filters/i }));
      expect(await screen.findByDisplayValue('Recently updated')).toBeInTheDocument();
      expect(screen.getByDisplayValue('All Sermons')).toBeInTheDocument();
    });
  });

  describe('Toolbar — search modifiers (Popover)', () => {
    it('persists searchInThoughts to localStorage', async () => {
      render(<SermonsPage />);

      // Open search
      fireEvent.click(screen.getByRole('button', { name: 'Search sermons...' }));

      // Open search settings
      fireEvent.click(screen.getByRole('button', { name: 'Search settings' }));

      // The popover should be open now, we can find the checkbox
      const checkbox = await screen.findByRole('checkbox', { name: /Search in thoughts/i });
      fireEvent.click(checkbox);

      expect(localStorageMock.getItem('sermons:searchInThoughts')).toBe('false');
    });
  });

  it('does not certify an empty sermon account or zero statistics after a failed read', () => {
    mockUseDashboardSermons.mockReturnValue({ sermons: [], loading: false, error: new Error('Store unavailable'), refresh: jest.fn() });
    render(<SermonsPage />);
    expect(screen.queryByText('Create your first sermon to get started')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-stats')).not.toBeInTheDocument();
    expect(screen.getByText('dataSync.backgroundFailure')).toBeInTheDocument();
  });

  it('retains actual sermon cards while a collection refresh is refused', () => {
    mockUseDashboardSermons.mockReturnValue({ sermons: mockSermons, loading: false, error: new Error('Store unavailable'), refresh: jest.fn() });
    render(<SermonsPage />);
    expect(screen.getByTestId('sermon-card-1')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-stats')).not.toBeInTheDocument();
    expect(screen.getByText('dataSync.backgroundFailure')).toBeInTheDocument();
  });

});
