import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import ManualConspectusPage from '@/(pages)/(private)/sermons/[id]/plan/manual/page';
import AiPlanPage from '@/(pages)/(private)/sermons/[id]/plan/page';

import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';

import { documentEngineHarness } from '../../test-utils/documentEngineHarness';

import type { Sermon } from '@/models/models';

/**
 * A POINT IS RENAMED WHERE ITS TEXT IS WRITTEN (the owner, 2026-12-27) — on both plan screens, by the same heading. The
 * name is the structure's own: one write to the outline, and neither the plan's text nor the thoughts change.
 */
let mockSermon: Sermon | null = null;
let harness: ReturnType<typeof documentEngineHarness>;
let mockSearchParams = new URLSearchParams();

const sermonFixture = (): Sermon =>
  ({
    id: 'sermon-1', title: 'A sermon in progress', verse: '', date: '2026-01-01T00:00:00.000Z', userId: 'user-1',
    thoughts: [{ id: 't1', text: 'A thought of the first point', tags: [], date: '2026-01-01T00:00:00.000Z', outlinePointId: 'p1', isLocked: true }],
    outline: {
      introduction: [{ id: 'p1', text: 'Who stood out', subPoints: [{ id: 's1', text: 'His brothers', position: 1000 }] }],
      main: [{ id: 'p2', text: 'About Jabez' }],
      conclusion: [],
    },
    planText: { p1: 'Warriors and craftsmen', s1: 'More honourable', p2: 'He called on God' },
  }) as unknown as Sermon;

jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'sermon-1' }));
jest.mock('@/hooks/useFreshnessUid', () => ({ useFreshnessUid: () => 'user-1' }));
// Both routes run on the data engine: they open the sermon document through the real engine, with
// only the server and the browser transport replaced.
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'user-1' }, loading: false }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { uid: 'user-1' }, loading: false }),
}));
jest.mock('@/hooks/useAiUsage', () => ({
  useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub(),
}));
// Empty by default so the order assertion below sees the header a plain sermon draws; the
// provenance test fills it in.
const mockNotes: { id: string; title: string }[] = [];
jest.mock('@/hooks/useSermonNoteLinks', () => ({
  ...jest.requireActual('@/hooks/useSermonNoteLinks'),
  useSourceNotes: () => ({ notes: mockNotes, missingIds: [], loading: false }),
}));
const mockPush = jest.fn();
const mockPathname = '/sermons/sermon-1/plan';
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn() }),
  useSearchParams: () => mockSearchParams,
  usePathname: () => mockPathname,
}));
jest.mock('@/services/outline.service', () => ({ updateSermonOutline: jest.fn() }));
jest.mock('@/services/sermons.client', () => ({
  ...jest.requireActual('@/services/sermons.client'),
  savePlanTextViaClient: jest.fn(),
  savePlanModeViaClient: jest.fn(),
}));
jest.mock('@/services/thought.service', () => ({ updateThought: jest.fn() }));
jest.mock('@/utils/debugMode', () => ({ debugLog: jest.fn() }));
jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

// The heavy leaves are stubbed by NAME so the header's own order stays observable.
jest.mock('@/components/plan/ViewPlanMenu', () => ({
  __esModule: true,
  default: () => <div data-testid="plan-header-view-menu" />,
}));
jest.mock('@/components/plan/PreachButton', () => ({
  __esModule: true,
  default: () => <div data-testid="plan-header-preach" />,
}));
jest.mock('@/components/ExportButtons', () => ({
  __esModule: true,
  default: () => <div data-testid="plan-header-export" />,
}));
jest.mock('@components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: () => <div data-testid="rich-editor" />,
}));
jest.mock('@/components/plan/KeyFragmentsModal', () => ({
  __esModule: true,
  default: () => <div data-testid="key-fragments-modal" />,
}));
jest.mock('@/components/PreachingTimer', () => ({
  __esModule: true,
  default: () => <div data-testid="preaching-timer" />,
}));
jest.mock('@/components/FloatingTextScaleControls', () => ({
  __esModule: true,
  default: () => <div data-testid="floating-text-controls" />,
}));
jest.mock('react-textarea-autosize', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => <textarea {...props} />,
}));

// The paired editor measures the viewport to pair card heights; jsdom has no matchMedia.
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
    onchange: null,
  }),
});

/** Opens the page over the sermon fixture the harness serves, and waits until the header is drawn. */
const renderPage = async (page: React.ReactElement) => {
  const { id: _id, ...stored } = mockSermon as unknown as Record<string, unknown>;
  harness = documentEngineHarness({
    resource: { collection: 'sermons', id: 'sermon-1' },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false },
    value: JSON.parse(JSON.stringify(stored)),
  });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const view = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DataEngineProvider>{page}</DataEngineProvider>
    </QueryClientProvider>
  );
  await screen.findByTestId('plan-page-header');
  return view;
};

const outline = () => harness.server.value?.outline as Sermon['outline'];
const rename = (from: string, to: string, name: 'plan.renamePoint' | 'plan.renameSubPoint', key?: string) => {
  fireEvent.click(screen.getAllByRole('button', { name }).find((button) => button.textContent === from)!);
  const field = screen.getByRole('textbox', { name });
  fireEvent.change(field, { target: { value: to } });
  if (key) fireEvent.keyDown(field, { key });
  else fireEvent.blur(field);
};

describe.each([['from thoughts', AiPlanPage], ['by hand', ManualConspectusPage]])('the name of a point in the plan %s', (_name, Page) => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    mockSearchParams = new URLSearchParams();
    mockSermon = sermonFixture();
  });

  it('is rewritten in place, a locked point\'s too, and only the name changes', async () => {
    await renderPage(<Page />);
    const { planText, thoughts } = harness.server.value as unknown as Sermon;

    rename('Who stood out', '  who stood out\n among them ', 'plan.renamePoint', 'Enter');
    await waitFor(() => expect(outline()?.introduction[0].text).toBe('Who stood out among them'));
    rename('His brothers', 'His family', 'plan.renameSubPoint');
    await waitFor(() => expect(outline()?.introduction[0].subPoints?.[0].text).toBe('His family'));

    expect(outline()).toEqual({
      introduction: [{ id: 'p1', text: 'Who stood out among them', subPoints: [{ id: 's1', text: 'His family', position: 1000 }] }],
      main: [{ id: 'p2', text: 'About Jabez' }], conclusion: [],
    });
    expect(harness.server.value).toMatchObject({ planText, thoughts });
    expect(screen.queryByText('Who stood out')).toBeNull();
  });

  it('stays as it was after Escape and after an emptied field', async () => {
    await renderPage(<Page />);
    const revision = harness.server.metadata?.revision;

    rename('About Jabez', 'Something else', 'plan.renamePoint', 'Escape');
    rename('About Jabez', '   ', 'plan.renamePoint');

    expect(screen.getAllByRole('button', { name: 'plan.renamePoint' }).map((button) => button.textContent)).toContain('About Jabez');
    expect(harness.server.metadata?.revision).toBe(revision);
  });
});
