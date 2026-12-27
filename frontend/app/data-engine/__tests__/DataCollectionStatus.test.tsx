import { act, render, screen } from '@testing-library/react';
import { DataCollectionStatus, RECHECK_TROUBLE_MS } from '../DataCollectionStatus';
import { ServerUnavailableNoticeContext } from '@/hooks/useServerUnavailableNotice';
import { STATUS_SETTLE_MS } from '@/hooks/useLasting';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { __resetServerAvailabilityForTests, reportServerUnavailable } from '@/utils/serverAvailability';
import type { CollectionState } from '../collections';

jest.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: jest.fn(() => true) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const state: CollectionState = { snapshots: [], complete: true, freshness: 'server', checking: false, version: 1, error: null };
it('stays quiet for a confirmed complete list and explains an incomplete cache once it lasts', () => {
  jest.useFakeTimers();
  try {
    const { rerender } = render(<DataCollectionStatus state={state} />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<DataCollectionStatus state={{ ...state, complete: false }} />);
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS); });
    expect(screen.getByRole('status')).toHaveTextContent('dataSync.collectionIncomplete');
  } finally { jest.useRealTimers(); }
});
it('does not flash "may be incomplete" through a scheduled re-read, which would move the whole list', () => {
  jest.useFakeTimers();
  try {
    const { rerender } = render(<DataCollectionStatus state={state} />);
    rerender(<DataCollectionStatus state={{ ...state, complete: false, checking: true }} />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS - 1); });
    rerender(<DataCollectionStatus state={state} />);
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS); });
    expect(screen.queryByRole('status')).toBeNull();
  } finally { jest.useRealTimers(); }
});
it('says nothing about delivery on its way and speaks only for local work needing attention', () => {
  const document = { resource: { collection: 'groups', id: 'g' }, value: {}, pending: true, needsAttention: false, deleting: false };
  const { rerender } = render(<DataCollectionStatus state={{ ...state, documents: [document] }} />);
  expect(screen.queryByRole('status')).toBeNull();
  rerender(<DataCollectionStatus state={{ ...state, documents: [{ ...document, needsAttention: true }] }} />);
  expect(screen.getByRole('status')).toHaveTextContent('dataSync.collectionAttention');
  expect(screen.queryByText('dataSync.phase.queued')).toBeNull();
});
// BUG-20261019-outage-said-as-two-check-lines: with the server answering that it cannot give data, the
// list told a connected person to "connect to check the server"; the app-wide line says it instead.
it('leaves an incomplete list to the app-wide line while the server cannot give data, and still asks for attention', () => {
  jest.useFakeTimers();
  try {
    __resetServerAvailabilityForTests();
    act(() => { reportServerUnavailable(1); });
    const document = { resource: { collection: 'groups', id: 'g' }, value: {}, pending: true, needsAttention: true, deleting: false };
    const { container, rerender } = render(<DataCollectionStatus state={{ ...state, complete: false }} />, {
      wrapper: ({ children }) => <ServerUnavailableNoticeContext.Provider value={true}>{children}</ServerUnavailableNoticeContext.Provider>,
    });
    act(() => { jest.advanceTimersByTime(STATUS_SETTLE_MS); });
    expect(container).toBeEmptyDOMElement();
    rerender(<DataCollectionStatus state={{ ...state, complete: false, documents: [document] }} />);
    expect(screen.getByRole('status')).toHaveTextContent('dataSync.collectionAttention');
    expect(screen.queryByText('dataSync.collectionIncomplete')).toBeNull();
  } finally { jest.useRealTimers(); __resetServerAvailabilityForTests(); }
});

// BUG-20261223-failed-recheck-hides-known-totals: the totals stay, so a check that never succeeds has to be said by somebody.
describe('a list known whole whose rechecks fail', () => {
  const NOW = Date.UTC(2026, 11, 27);
  const failed = { ...state, freshness: 'cache' as const, error: 'refused', failingSince: NOW }, asking = { ...state, freshness: 'cache' as const, checking: true, failingSince: NOW };
  const pass = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
  beforeEach(() => { jest.useFakeTimers({ now: NOW }); });
  afterEach(() => { jest.useRealTimers(); });

  it('is silent while the engine is still trying, and says it once when the failure has lasted through its retries', () => {
    const { rerender } = render(<DataCollectionStatus state={failed} />);
    pass(RECHECK_TROUBLE_MS / 2);
    rerender(<DataCollectionStatus state={asking} />);
    pass(9_000);
    rerender(<DataCollectionStatus state={failed} />);
    pass(RECHECK_TROUBLE_MS / 2 - 9_001);
    expect(screen.queryByRole('status')).toBeNull();
    pass(1);
    expect(screen.getAllByText('dataSync.readFailed')).toHaveLength(1);
    // The next try does not make the line blink; the first answer takes it away.
    rerender(<DataCollectionStatus state={asking} />);
    expect(screen.getByRole('status')).toHaveTextContent('dataSync.readFailed');
    rerender(<DataCollectionStatus state={state} />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('does not take a check dropped by hiding the page for an answer', () => {
    const { rerender } = render(<DataCollectionStatus state={failed} />);
    pass(RECHECK_TROUBLE_MS / 2);
    rerender(<DataCollectionStatus state={asking} />);
    rerender(<DataCollectionStatus state={{ ...asking, checking: false }} />);
    pass(RECHECK_TROUBLE_MS / 2);
    expect(screen.getByRole('status')).toHaveTextContent('dataSync.readFailed');
  });

  it('starts counting again after an answer', () => {
    const { rerender } = render(<DataCollectionStatus state={failed} />);
    pass(RECHECK_TROUBLE_MS - 1);
    rerender(<DataCollectionStatus state={state} />);
    rerender(<DataCollectionStatus state={{ ...failed, failingSince: Date.now() }} />);
    pass(RECHECK_TROUBLE_MS - 1);
    expect(screen.queryByRole('status')).toBeNull();
  });

  // BUG-20261223-lasting-check-failure-counted-per-screen: every screen opened within two minutes began the count again.
  it('counts from the first failure across screens and a connection that blinks, giving a check that starts now its moment', () => {
    const first = render(<DataCollectionStatus state={failed} />);
    pass(RECHECK_TROUBLE_MS - 1_000);
    first.unmount();
    const second = render(<DataCollectionStatus state={failed} />);
    pass(STATUS_SETTLE_MS - 1);
    expect(screen.queryByRole('status')).toBeNull();
    pass(1);
    expect(screen.getByRole('status')).toHaveTextContent('dataSync.readFailed');
    jest.mocked(useOnlineStatus).mockReturnValue(false);
    second.rerender(<DataCollectionStatus state={{ ...failed }} />);
    expect(screen.queryByRole('status')).toBeNull();
    jest.mocked(useOnlineStatus).mockReturnValue(true);
    second.rerender(<DataCollectionStatus state={asking} />);
    pass(STATUS_SETTLE_MS - 1);
    expect(screen.queryByRole('status')).toBeNull();
    pass(1);
    expect(screen.getByRole('status')).toHaveTextContent('dataSync.readFailed');
  });

  it('leaves it to the app-wide lines while there is no connection or the server cannot give data', () => {
    jest.mocked(useOnlineStatus).mockReturnValue(false);
    const { container, unmount } = render(<DataCollectionStatus state={failed} />);
    pass(RECHECK_TROUBLE_MS);
    expect(container).toBeEmptyDOMElement();
    unmount();
    jest.mocked(useOnlineStatus).mockReturnValue(true);
    const unavailable = render(<DataCollectionStatus state={failed} />, {
      wrapper: ({ children }) => <ServerUnavailableNoticeContext.Provider value={true}>{children}</ServerUnavailableNoticeContext.Provider>,
    });
    pass(RECHECK_TROUBLE_MS);
    expect(unavailable.container).toBeEmptyDOMElement();
  });

  it('is not said of a list not known whole: its screen says that itself', () => {
    render(<DataCollectionStatus state={{ ...failed, complete: false }} />);
    pass(RECHECK_TROUBLE_MS);
    expect(screen.queryByText('dataSync.readFailed')).toBeNull();
  });
});
