import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import GroupsPage from '@/(pages)/(private)/groups/page';
import { useGroupsDataCollection } from '@/hooks/useGroupsDataCollection';
import { useSeries } from '@/hooks/useSeries';
import { useAuth } from '@/providers/AuthProvider';
import { newClientId } from '@/utils/clientId';

const mockPush = jest.fn();
const mockRefreshRecovery = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn() }),
}));

// The search keeps its words in the address (`useSearchInputQuery`); a state stands in for the query library here.
jest.mock('nuqs', () => {
  const React = require('react');
  return { useQueryState: (_key: string, options: { defaultValue: string }) => {
    const [value, setValue] = React.useState(options.defaultValue);
    return [value, (next: string | null) => { setValue(next ?? options.defaultValue); return Promise.resolve(); }];
  } };
});

jest.mock('@/hooks/useGroupsDataCollection', () => ({
  useGroupsDataCollection: jest.fn(),
}));

jest.mock('@/hooks/useSeries', () => ({
  useSeries: jest.fn(() => ({ series: [] })),
}));

jest.mock('@/providers/AuthProvider', () => ({
  useAuth: jest.fn(() => ({ user: { uid: 'user-1' } })),
}));

jest.mock('@/utils/clientId', () => ({
  newClientId: jest.fn(),
}));

// The page reads the engine through these; there is no DataEngineProvider in this test.
jest.mock('@/data-engine/react.client', () => ({
  useDataEngine: jest.fn(() => ({ browser: null, owner: 'user-1' })),
  useRecoveryDiscovery: jest.fn(() => ({ choices: [], loading: false, error: null, recover: jest.fn(), refresh: mockRefreshRecovery })),
}));

jest.mock('@/data-engine/DataCollectionStatus', () => ({
  DataCollectionStatus: ({ state }: any) => <div data-testid="collection-status">{state ? 'has-state' : 'no-state'}</div>,
}));

jest.mock('@/data-engine/DataSyncStatus', () => ({
  DataSyncStatus: ({ subject }: any) => <div data-testid="sync-status">{String(subject)}</div>,
}));

jest.mock('@/components/diagnostics/TechnicalDetailsButton', () => ({
  TechnicalDetailsButton: () => <button type="button">technical-details</button>,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue || key,
  }),
}));

// Stubs expose the props the page passes, so the tests can check the arguments and not only the rendering.
jest.mock('@/components/groups/EngineCreateGroupModal', () => ({
  EngineCreateGroupModal: ({ groupId, recoveryId, onClose, onQueued }: any) => (
    <div data-testid="engine-create-group-modal" data-group-id={groupId} data-recovery-id={recoveryId ?? ''}>
      <button onClick={() => onQueued(groupId)}>queue-create</button>
      <button onClick={onClose}>close-create</button>
    </div>
  ),
}));

jest.mock('@/components/groups/EngineDeleteGroupModal', () => ({
  EngineDeleteGroupModal: ({ groupId, onClose, onDeleted }: any) => (
    <div data-testid="engine-delete-group-modal" data-group-id={groupId}>
      <button onClick={onClose}>close-delete</button>
      <button onClick={() => (onDeleted ?? onClose)()}>commit-delete</button>
    </div>
  ),
}));

jest.mock('@/components/groups/GroupCard', () => {
  return function MockGroupCard({ group, onDelete, showStatus }: any) {
    return (
      <div data-testid={`group-card-${group.id}`} data-show-status={String(showStatus)}>
        <span>{group.title}</span>
        <button onClick={onDelete}>{`Delete ${group.id}`}</button>
      </div>
    );
  };
});

const mockUseGroupsDataCollection = useGroupsDataCollection as jest.MockedFunction<typeof useGroupsDataCollection>;
const mockUseAuth = jest.mocked(useAuth);
const mockNewClientId = jest.mocked(newClientId);

describe('GroupsPage', () => {
  const refreshGroups = jest.fn();
  const baseCollection = {
    groups: [
      { id: 'g1', title: 'Group One', status: 'active' },
      { id: 'g2', title: 'Group Two', status: 'draft' },
    ],
    loading: false,
    error: null,
    refreshGroups,
    state: null,
    complete: true,
    freshness: 'fresh',
  };
  const withCollection = (patch: Record<string, unknown> = {}) =>
    mockUseGroupsDataCollection.mockReturnValue({ ...baseCollection, ...patch } as any);

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuth.mockReturnValue({ user: { uid: 'user-1' } } as any);
    mockNewClientId.mockReturnValue('fresh-group-id');
    withCollection();
  });

  it('does not describe a refused groups read as an empty list', () => {
    withCollection({ groups: [], complete: false, error: new Error('Read refused') });
    render(<GroupsPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load groups');
    expect(screen.queryByText('No groups yet. Create your first group.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New group' })).toBeEnabled();
  });

  it('retains local group cards when a later read fails', () => {
    withCollection({ complete: false, error: new Error('Read refused') });
    render(<GroupsPage />);
    expect(screen.getByTestId('group-card-g1')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  // BUG-20261223-failed-recheck-hides-known-totals: the list is whole and the engine asks again by itself.
  it('says nothing about a failed recheck of a list known whole: its groups and its emptiness stay as they were', () => {
    withCollection({ error: new Error('Read refused') });
    const { rerender } = render(<GroupsPage />);
    expect(screen.getByTestId('group-card-g1')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    withCollection({ groups: [], error: new Error('Read refused') });
    rerender(<GroupsPage />);
    expect(screen.getByText('No groups yet. Create your first group.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // The owner, 2026-12-18: the groups page as the sermons page — a section per status, its count in its heading.
  it('stands the groups in sections by status, each with its count, an empty one not shown, the status not repeated on cards', () => {
    withCollection({ groups: [
      { id: 'a1', title: 'Active one', status: 'active' },
      { id: 'c1', title: 'Done one', status: 'completed' },
      { id: 'a2', title: 'Active two', status: 'active' },
    ] });
    render(<GroupsPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('My groups');
    const active = screen.getByTestId('groups-section-active');
    expect(within(active).getByRole('heading', { level: 2 })).toHaveTextContent('workspaces.groups.stats.active2');
    expect(within(active).getAllByTestId(/^group-card-/).map(card => card.dataset.testid)).toEqual(['group-card-a1', 'group-card-a2']);
    expect(within(screen.getByTestId('groups-section-completed')).getByRole('heading', { level: 2 })).toHaveTextContent('workspaces.groups.stats.completed1');
    expect(screen.queryByTestId('groups-section-draft')).not.toBeInTheDocument();
    expect(screen.getByTestId('group-card-a1')).toHaveAttribute('data-show-status', 'false');
    // The counters the sections replaced are gone.
    expect(screen.queryByText('workspaces.groups.stats.total')).not.toBeInTheDocument();
  });

  it('puts the group whose meeting comes first first, then undated ones, then those whose meetings have passed', () => {
    const day = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    };
    withCollection({ groups: [
      { id: 'past', title: 'Past', status: 'active', meetingDates: [{ id: 'm', date: day(-2) }] },
      { id: 'later', title: 'Later', status: 'active', meetingDates: [{ id: 'm', date: day(9) }] },
      { id: 'undated', title: 'Undated', status: 'active', meetingDates: [] },
      { id: 'soon', title: 'Soon', status: 'active', meetingDates: [{ id: 'm', date: day(1) }, { id: 'n', date: day(-30) }] },
    ] });
    render(<GroupsPage />);
    expect(within(screen.getByTestId('groups-section-active')).getAllByTestId(/^group-card-/).map(card => card.dataset.testid))
      .toEqual(['group-card-soon', 'group-card-later', 'group-card-undated', 'group-card-past']);
  });

  it('finds a group by words apart, in any order, as the sermons\' search does', () => {
    withCollection({ groups: [
      { id: 'g1', title: 'Family meeting on Friday', status: 'active' },
      { id: 'g2', title: 'Family', status: 'draft' },
    ] });
    render(<GroupsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Search groups' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '  friday   family ' } });
    expect(screen.getByTestId('group-card-g1')).toBeInTheDocument();
    expect(screen.queryByTestId('group-card-g2')).not.toBeInTheDocument();
  });

  it('claims neither counts nor «nothing found» from a list read in part', () => {
    withCollection({ groups: [{ id: 'g1', title: 'Youth', status: 'active' }], complete: false });
    render(<GroupsPage />);
    expect(within(screen.getByTestId('groups-section-active')).getByRole('heading', { level: 2 })).toHaveTextContent(/^workspaces\.groups\.stats\.active$/);
    fireEvent.click(screen.getByRole('button', { name: 'Search groups' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nobody' } });
    expect(screen.queryByText('dashboard.noSearchResults')).not.toBeInTheDocument();
  });

  it('answers a search over a list read whole and empty with «nothing found» and its clearing', () => {
    withCollection({ groups: [] });
    render(<GroupsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Search groups' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'anything' } });
    expect(screen.getByText('dashboard.noSearchResults')).toBeInTheDocument();
    expect(screen.queryByText('No groups yet. Create your first group.')).not.toBeInTheDocument();
  });

  it('gives the keyboard back to the magnifier when Escape closes the search', () => {
    render(<GroupsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Search groups' }));
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Search groups' })).toHaveFocus();
  });

  it('finds groups by their title or description, says when none is found, and clears the search', () => {
    withCollection({ groups: [
      { id: 'g1', title: 'Youth', description: 'Philippians weekly', status: 'active' },
      { id: 'g2', title: 'Family', status: 'draft' },
    ] });
    render(<GroupsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Search groups' }));
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'philipp' } });
    expect(screen.getByTestId('group-card-g1')).toBeInTheDocument();
    expect(screen.queryByTestId('group-card-g2')).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'nothing like it' } });
    expect(screen.getByText('dashboard.noSearchResults')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'dashboard.clearSearch' }).at(-1)!);
    expect(screen.getByTestId('group-card-g1')).toBeInTheDocument();
    expect(screen.getByTestId('group-card-g2')).toBeInTheDocument();
  });

  it('renders error state', () => {
    withCollection({ groups: [], complete: false, error: new Error('boom') });

    render(<GroupsPage />);

    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load groups');
  });

  it('keeps creation reachable when loading the list fails and opens the engine create modal with a fresh id', () => {
    withCollection({ groups: [], complete: false, error: new Error('offline') });
    render(<GroupsPage />);

    fireEvent.click(screen.getAllByRole('button', { name: 'New group' })[0]);

    const modal = screen.getByTestId('engine-create-group-modal');
    expect(modal).toHaveAttribute('data-group-id', 'fresh-group-id');
    expect(screen.getByText('Failed to load groups')).toBeInTheDocument();
  });

  it('renders loading skeleton and empty state', () => {
    withCollection({ groups: [], loading: true, complete: false });
    const { rerender } = render(<GroupsPage />);
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryByText('No groups yet. Create your first group.')).not.toBeInTheDocument();

    withCollection({ groups: [], loading: false, complete: true });
    rerender(<GroupsPage />);
    expect(document.querySelectorAll('.animate-pulse')).toHaveLength(0);
    expect(screen.getByText('No groups yet. Create your first group.')).toBeInTheDocument();
  });

  it('does not claim the list is empty while the collection is still incomplete', () => {
    withCollection({ groups: [], loading: false, complete: false });
    render(<GroupsPage />);

    expect(screen.queryByText('No groups yet. Create your first group.')).not.toBeInTheDocument();
    expect(screen.getByTestId('groups-sections')).toBeInTheDocument();
  });

  // The owner asked why it is there: the engine keeps the list live and retries a failed read itself, as for the sermons.
  it('has no refresh button', () => {
    render(<GroupsPage />);
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();
    expect(refreshGroups).not.toHaveBeenCalled();
  });

  it('opens the engine create modal with a fresh group id and navigates to the new group once it is queued', async () => {
    render(<GroupsPage />);
    expect(screen.queryByTestId('engine-create-group-modal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New group' }));

    const modal = screen.getByTestId('engine-create-group-modal');
    expect(modal).toHaveAttribute('data-group-id', 'fresh-group-id');
    expect(modal).toHaveAttribute('data-recovery-id', '');
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('queue-create'));

    expect(mockPush).toHaveBeenCalledWith('/groups/fresh-group-id');
    await waitFor(() => expect(screen.queryByTestId('engine-create-group-modal')).not.toBeInTheDocument());
  });

  it('closes the create modal without navigating', () => {
    render(<GroupsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'New group' }));

    fireEvent.click(screen.getByText('close-create'));

    expect(screen.queryByTestId('engine-create-group-modal')).not.toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('opens the engine delete modal for the chosen group and leaves the deletion to the modal', () => {
    render(<GroupsPage />);
    expect(screen.queryByTestId('engine-delete-group-modal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete g1' }));

    expect(screen.getByTestId('engine-delete-group-modal')).toHaveAttribute('data-group-id', 'g1');
    // The page itself deletes nothing and keeps both cards until the modal's own write lands.
    expect(screen.getByTestId('group-card-g1')).toBeInTheDocument();
    expect(screen.getByTestId('group-card-g2')).toBeInTheDocument();

    fireEvent.click(screen.getByText('close-delete'));
    expect(screen.queryByTestId('engine-delete-group-modal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete g2' }));
    expect(screen.getByTestId('engine-delete-group-modal')).toHaveAttribute('data-group-id', 'g2');
  });

  it('refreshes recovery choices after a successful list deletion', () => {
    render(<GroupsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete g1' }));
    fireEvent.click(screen.getByText('close-delete'));
    expect(mockRefreshRecovery).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete g1' }));
    fireEvent.click(screen.getByText('commit-delete'));
    expect(screen.queryByTestId('engine-delete-group-modal')).not.toBeInTheDocument();
    expect(mockRefreshRecovery).toHaveBeenCalledTimes(1);
  });

  it('reads groups and series for the signed-in user', () => {
    render(<GroupsPage />);

    expect(screen.getByRole('button', { name: 'New group' })).toBeInTheDocument();
    expect(screen.getByText('Group One')).toBeInTheDocument();
    expect(useSeries).toHaveBeenCalledWith('user-1');
  });

  it('rebuilds the page for a different user so the previous user\'s open modal does not carry over', () => {
    const { rerender } = render(<GroupsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'New group' }));
    expect(screen.getByTestId('engine-create-group-modal')).toBeInTheDocument();

    mockUseAuth.mockReturnValue({ user: { uid: 'user-2' } } as any);
    rerender(<GroupsPage />);

    expect(screen.queryByTestId('engine-create-group-modal')).not.toBeInTheDocument();
    expect(useSeries).toHaveBeenLastCalledWith('user-2');
  });

  it('asks for no series and no user data after logout', () => {
    const { rerender } = render(<GroupsPage />);

    mockUseAuth.mockReturnValue({ user: null } as any);
    rerender(<GroupsPage />);

    expect(useSeries).toHaveBeenLastCalledWith(null);
  });
});
