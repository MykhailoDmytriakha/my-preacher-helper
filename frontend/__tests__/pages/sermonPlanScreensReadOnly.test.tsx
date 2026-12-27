// The real react-markdown, not the global stub in jest.setup.js: a cell's reference must become a link.
jest.unmock('react-markdown');
jest.unmock('remark-gfm');
jest.unmock('rehype-raw');
jest.unmock('rehype-sanitize');

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import ManualConspectusPage from '@/(pages)/(private)/sermons/[id]/plan/manual/page';
import { planCellOpening, type PlanCellEdit } from '@/data-engine/sermonPlanCellSession';
import { DataSession } from '@/data-engine/session';
import { draftKey, findDraftCopies } from '@/utils/durableDraft';
import AiPlanPage from '@/(pages)/(private)/sermons/[id]/plan/page';
import { listOutbox } from '@/services/writeOutbox.client';
import { deferred } from '@test-utils/deferred';
import { documentEngineHarness } from '@test-utils/documentEngineHarness';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData } from '@/data-engine/types';
import type { Sermon } from '@/models/models';

/**
 * THE PLAN SCREENS WHILE DEVICE STORAGE IS SILENT (BUG-20261002-sermon-read-only-copy-bare-page).
 *
 * The engine then hands the screen a copy it can only read. The screens used to swap themselves
 * for a bare reader — a link, a title and the plan run together — so the preacher lost the page
 * they know at the moment they open it to read. Each screen now stays itself and simply offers
 * nothing it could not keep: no editor, no save, no generation, no mode switch.
 *
 * The engine writers are real here; only the document is a stand-in, so a control that slipped
 * through and wrote would show up as a call on it.
 */

const writes: string[] = [];
let mockSermon: DocumentData | null = null;
let mockReadOnly = true;
let mockStagedPlan: Record<string, string> = {};
let mockChoice = false;
let mockPlanEditor: ManagedEditor | null = null;
beforeEach(() => { mockPlanEditor = null; });
let mockSearchParams = new URLSearchParams();

function mockDurableCheckpoint() {
  return new DataSession({
    resource: { collection: 'sermons', id: 'sermon-1' },
    value: mockSermon,
    metadata: { protocol: 1, generation: 'sermon-generation', revision: 1, deleted: false },
  }).checkpoint();
}

const refuse = (name: string) => jest.fn(() => {
  writes.push(name);
  return Promise.reject(Object.assign(new Error('read-only'), { code: 'read-only' }));
});

jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  isCollectionOnEngine: () => true,
  DataDocumentProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useDataEngine: () => ({ owner: 'user-1' }),
  useDataDocument: () => ({
    data: mockSermon, confirmed: mockReadOnly ? null : mockSermon, remote: null,
    status: mockChoice ? { phase: 'conflict', canKeepLocal: true, canAcceptRemote: true } : null,
    state: mockReadOnly ? null : mockPlanEditor?.getState() ?? null,
    loading: false, readOnly: mockReadOnly, copySource: mockReadOnly ? 'server' : null,
    readOnlyReason: null, error: null,
    edit: refuse('edit'), update: refuse('update'), commit: refuse('commit'), save: refuse('save'),
    capturePlanCellOpening: (nodeId: string, text: string) =>
      planCellOpening(mockReadOnly ? undefined : mockPlanEditor?.getState().checkpoint ?? mockDurableCheckpoint(), nodeId, text),
    editPlanCell: mockReadOnly ? refuse('editPlanCell') : mockPlanEditor?.editPlanCell ?? jest.fn().mockResolvedValue(undefined),
    stagePlanCells: mockReadOnly ? refuse('stagePlanCells') : mockPlanEditor?.stagePlanCells ?? (async (edits: readonly PlanCellEdit[]) => {
      const session = DataSession.restore(mockDurableCheckpoint());
      session.editPlanCells(edits);
      mockStagedPlan = Object.fromEntries(edits.map(({ opening, text }) => [opening.nodeId, text]));
      return { checkpoint: session.checkpoint(), published: mockStagedPlan };
    }),
    editUnverifiedPlanCell: mockPlanEditor?.editUnverifiedPlanCell,
    backsUpPlanCell: mockPlanEditor?.backsUpPlanCell,
    // What was saved is what the document holds from then on.
    savePlanCells: mockReadOnly ? refuse('savePlanCells') : jest.fn(async () => {
      mockSermon = { ...mockSermon, planText: { ...(mockSermon?.planText as object), ...mockStagedPlan } } as DocumentData;
    }),
    assertPlanCellsStored: mockReadOnly ? refuse('assertPlanCellsStored') : jest.fn().mockResolvedValue(undefined),
    remove: refuse('remove'), acceptRemote: jest.fn(), keepLocal: jest.fn(), retry: jest.fn().mockResolvedValue(undefined),
  }),
}));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/data-engine/DataSyncStatus', () => ({ DataSyncStatus: () => <div data-testid="engine-sync-status" /> }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'sermon-1' }));
jest.mock('@/hooks/useFreshnessUid', () => ({ useFreshnessUid: () => 'user-1' }));
jest.mock('@/hooks/useDocumentFreshness', () => ({
  useDocumentFreshness: () => ({ state: 'fresh', remote: null, remotelyDeleted: false, markSynced: jest.fn() }),
}));
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'user-1' }, loading: false }) }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub() }));
jest.mock('@/hooks/useSermonNoteLinks', () => ({
  ...jest.requireActual('@/hooks/useSermonNoteLinks'),
  useSourceNotes: () => ({ notes: [], missingIds: [], loading: false }),
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => mockSearchParams,
  usePathname: () => '/sermons/sermon-1/plan',
}));
jest.mock('@/utils/debugMode', () => ({ debugLog: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/components/plan/ViewPlanMenu', () => ({ __esModule: true, default: () => <div data-testid="plan-header-view-menu" /> }));
jest.mock('@/components/ExportButtons', () => ({ __esModule: true, default: () => <div data-testid="plan-header-export" /> }));
jest.mock('@components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ value, onChange }: { value: string; onChange: (text: string, previous: string) => void }) => (
    <textarea data-testid="rich-editor" value={value} onChange={(event) => onChange(event.target.value, value)} />
  ),
}));
let timerMounts = 0;
jest.mock('@/components/PreachingTimer', () => ({
  __esModule: true,
  default: function PreachingTimerStub() {
    React.useEffect(() => { timerMounts += 1; }, []);
    return <div data-testid="preaching-timer" />;
  },
}));
jest.mock('@/components/FloatingTextScaleControls', () => ({ __esModule: true, default: () => null }));

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false, media: query, onchange: null, dispatchEvent: jest.fn(),
    addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(),
  }),
});

const sermonFixture = (overrides: Partial<Sermon> = {}) => ({
  id: 'sermon-1',
  userId: 'user-1',
  title: 'A sermon in progress',
  verse: '1 Chronicles 4:9-10',
  date: new Date('2026-01-01').toISOString(),
  thoughts: [
    { id: 't1', text: 'Warriors gathered', tags: ['Introduction'], outlinePointId: 'p1', date: '2026-01-01' },
    { id: 't2', text: 'Jabez prayed', tags: ['Main Part'], outlinePointId: 'p2', subPointId: 'sp1', date: '2026-01-01' },
  ],
  structure: { introduction: ['t1'], main: ['t2'], conclusion: [], ambiguous: [] },
  outline: {
    introduction: [{ id: 'p1', text: 'Who stood out' }],
    main: [{ id: 'p2', text: 'About Jabez', subPoints: [{ id: 'sp1', text: 'His prayer', position: 1 }] }],
    conclusion: [{ id: 'p3', text: 'What to take home' }],
  },
  planText: { p1: 'Warriors, marksmen, craftsmen', p2: 'He called on God', sp1: 'Bless me indeed', p3: 'Ask' },
  ...overrides,
}) as unknown as DocumentData;

const renderPage = (page: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{page}</QueryClientProvider>
);

/** What a person could change on this screen: anything that takes typing, and every button by its name. */
const editableFields = () => document.querySelectorAll('input, textarea, [contenteditable="true"], [data-testid="rich-editor"]');
const buttonNames = () => screen.queryAllByRole('button').map((button) => button.getAttribute('aria-label') || button.getAttribute('title') || button.textContent?.trim() || '');

/** Buttons that only move the person or the view — none of them can change the sermon. */
const READING_BUTTONS = [
  'plan.preachButton',
  'plan.preachOptions',
  'plan.switchToStructure',
  'plan.unassignedNotice.sortAction',
  'plan.unassignedNotice.dismissAction',
  // The sermon's verse opens the Bible at it: reading, nothing written.
  '1 Chronicles 4:9-10',
];
const WRITING_BUTTONS = /^(plan\.(save|editMode|viewMode|markKeyFragments|generate|regenerate|renamePoint|renameSubPoint|deletePoint|deleteSubPoint|addPoint|addSubPoint|fromNote\.entry)|structure\.)/;

describe('a structure question on the hand-written plan', () => {
  beforeEach(() => {
    mockReadOnly = false;
    mockSearchParams = new URLSearchParams();
    mockSermon = sermonFixture({});
    writes.length = 0;
    window.localStorage.clear();
  });
  afterEach(() => { mockChoice = false; });

  it('explains the pause before the first edit and keeps the cards readable', () => {
    mockChoice = true;
    renderPage(<ManualConspectusPage />);
    expect(screen.getByText('structure.answerBeforeEditing')).toBeVisible();
    expect(screen.getByText('Who stood out')).toBeVisible();
    for (const name of ['plan.renamePoint', 'plan.renameSubPoint', 'plan.addPoint', 'plan.deletePoint', 'plan.editMode']) {
      expect(screen.getAllByRole('button', { name })[0]).toBeDisabled();
    }
  });

  it('holds the names of the points on the screen from thoughts', () => {
    mockChoice = true;
    renderPage(<AiPlanPage />);
    for (const name of ['plan.renamePoint', 'plan.renameSubPoint']) expect(screen.getAllByRole('button', { name })[0]).toBeDisabled();
  });

  it('holds an unfinished title through focus leaving for the choice', () => {
    const client = new QueryClient();
    const show = () => <QueryClientProvider client={client}><ManualConspectusPage /></QueryClientProvider>;
    const view = render(show());
    fireEvent.click(screen.getAllByRole('button', { name: 'plan.renamePoint' })[0]);
    const title = screen.getByRole('textbox', { name: 'plan.renamePoint' });
    fireEvent.change(title, { target: { value: 'Words in progress' } });
    mockChoice = true;
    view.rerender(show());
    expect(title).toBeDisabled();
    fireEvent.blur(title);
    expect(writes).toEqual([]);
    mockChoice = false;
    view.rerender(show());
    expect(screen.queryByText('structure.answerBeforeEditing')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'plan.renamePoint' })).toBe(title);
    expect(title).toBeEnabled();
    expect(title).toHaveValue('Words in progress');
  });
});

describe('saved text whose plan point was removed', () => {
  beforeEach(() => {
    writes.length = 0;
    mockSearchParams = new URLSearchParams();
    window.localStorage.clear();
  });

  it.each([['from thoughts', AiPlanPage], ['by hand', ManualConspectusPage]])(
    'offers unknown-order words from a fresh saved copy in the %s plan',
    (_name, Page) => {
      mockReadOnly = true;
      mockSermon = sermonFixture({
        planText: { p1: 'Unchanged neighboring paragraph', missing: 'Saved after the card disappeared', cleared: '' },
      });

      renderPage(<Page />);

      const recovery = screen.getByRole('status', { name: 'plan.orphanedTitle' });
      expect(recovery).toHaveTextContent('Saved after the card disappeared');
      expect(recovery).not.toHaveTextContent('Unchanged neighboring paragraph');
      expect(screen.getAllByText('Unchanged neighboring paragraph').length).toBeGreaterThan(0);
      expect(writes).toEqual([]);
    },
  );
});

describe('the AI plan screen on a copy for reading', () => {
  beforeEach(() => {
    writes.length = 0;
    mockReadOnly = true;
    mockSearchParams = new URLSearchParams();
    mockSermon = sermonFixture();
    window.localStorage.clear();
  });

  it('is its own page — header, sections and every point with its text', () => {
    renderPage(<AiPlanPage />);

    expect(screen.getByTestId('plan-page-header')).toBeInTheDocument();
    expect(screen.getByTestId('sermon-plan-page-container')).toBeInTheDocument();
    for (const text of ['Who stood out', 'About Jabez', 'His prayer', 'What to take home',
      'Warriors, marksmen, craftsmen', 'He called on God', 'Bless me indeed', 'Ask', 'Warriors gathered', 'Jabez prayed']) {
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    }
  });

  it('offers nothing it could not keep', () => {
    renderPage(<AiPlanPage />);

    expect(editableFields()).toHaveLength(0);
    expect(screen.queryByTestId('plan-header-mode-switch')).toBeNull();
    expect(screen.queryByTestId('plan-volume-main')).toBeNull();
    expect(screen.queryByTestId('engine-sync-status')).toBeNull();
    expect(buttonNames().filter((name) => !READING_BUTTONS.includes(name))).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('shows the same controls when the sermon can be written — so the test above sees them', () => {
    mockReadOnly = false;
    renderPage(<AiPlanPage />);

    expect(screen.getByTestId('plan-header-mode-switch')).toBeInTheDocument();
    expect(buttonNames().filter((name) => WRITING_BUTTONS.test(name))).toEqual(expect.arrayContaining(['plan.save', 'plan.editMode', 'plan.markKeyFragments']));
  });

  it('keeps the way to write from the note for when writing is possible again', () => {
    mockSermon = sermonFixture({ thoughts: [], structure: undefined, planText: {}, sourceNoteIds: ['note-1'] } as Partial<Sermon>);
    const readOnlyPlan = renderPage(<AiPlanPage />);
    expect(screen.queryByRole('button', { name: 'plan.fromNote.entry' })).toBeNull();
    expect(writes).toEqual([]);

    readOnlyPlan.unmount();
    mockReadOnly = false;
    renderPage(<AiPlanPage />);
    expect(screen.getByRole('button', { name: 'plan.fromNote.entry' })).toBeInTheDocument();
  });

  it('still preaches from the copy', () => {
    mockSearchParams = new URLSearchParams('planView=preaching');
    renderPage(<AiPlanPage />);
    expect(screen.getByTestId('preaching-timer')).toBeInTheDocument();
    expect(writes).toEqual([]);
  });
});

describe('the hand-written plan screen on a copy for reading', () => {
  beforeEach(() => {
    writes.length = 0;
    mockReadOnly = true;
    mockSearchParams = new URLSearchParams();
    mockSermon = sermonFixture();
    window.localStorage.clear();
  });

  // Case 2026-10-12-block-diagram, L8: the verse links stood around the header only; a cell's reference was a word.
  it('makes a reference in a cell of the plan a link to the verse', () => {
    mockSermon = sermonFixture({ planText: { p1: 'Warriors, marksmen, craftsmen', p2: 'He called on God: 1 Пар 4:10', sp1: 'Bless me indeed', p3: 'Ask' } });
    const { container } = renderPage(<ManualConspectusPage />);
    expect(Array.from(container.querySelectorAll('[data-scripture-link]')).map((link) => link.textContent)).toContain('1 Пар 4:10');
  });

  it.each([['by hand', ''], ['from a note', 'source=note']])('is its own page with nothing to change (%s)', (_mode, query) => {
    mockSearchParams = new URLSearchParams(query);
    renderPage(<ManualConspectusPage />);

    expect(screen.getByTestId('plan-page-header')).toBeInTheDocument();
    for (const text of ['Who stood out', 'About Jabez', 'His prayer', 'What to take home',
      'Warriors, marksmen, craftsmen', 'He called on God', 'Bless me indeed', 'Ask']) {
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    }
    expect(editableFields()).toHaveLength(0);
    expect(screen.queryByTestId('plan-header-mode-switch')).toBeNull();
    expect(screen.queryByTestId('plan-volume-main')).toBeNull();
    expect(buttonNames().filter((name) => !READING_BUTTONS.includes(name))).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('shows the same controls when the sermon can be written — so the test above sees them', () => {
    mockReadOnly = false;
    renderPage(<ManualConspectusPage />);

    expect(buttonNames().filter((name) => WRITING_BUTTONS.test(name))).toEqual(expect.arrayContaining(['plan.save', 'plan.editMode', 'plan.renamePoint', 'plan.deletePoint']));
  });

  it('still preaches from the copy', () => {
    mockSearchParams = new URLSearchParams('planView=preaching');
    renderPage(<ManualConspectusPage />);
    expect(screen.getByTestId('preaching-timer')).toBeInTheDocument();
  });
});

/**
 * WHEN STORAGE ANSWERS, THE EDITOR STARTS FROM THE EDITOR'S DOCUMENT.
 *
 * The copy for reading comes from the server or the device; the editor's document also carries
 * this device's unsent changes. Seeding keeps a cell's earlier value when the newer document no
 * longer has it, so text the preacher had already removed here would come back from the copy,
 * marked saved, and ride along with the next save. The screen therefore starts over when the copy
 * gives way — as it did when the copy was a separate reader — except while preaching, where the
 * timer must run on.
 */
describe('a plan screen when device storage answers again', () => {
  beforeEach(() => {
    writes.length = 0;
    timerMounts = 0;
    mockSearchParams = new URLSearchParams();
    window.localStorage.clear();
  });

  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('shows what the editor holds, not what the copy held (%s)', (_name, Page) => {
    mockReadOnly = true;
    mockSermon = sermonFixture({ planText: { p1: 'Text removed on this device', p2: 'He called on God' } } as Partial<Sermon>);
    const view = renderPage(<Page />);
    expect(screen.getAllByText('Text removed on this device').length).toBeGreaterThan(0);

    mockReadOnly = false;
    mockSermon = sermonFixture({ planText: { p2: 'He called on God' } } as Partial<Sermon>);
    act(() => {
      view.rerender(<QueryClientProvider client={new QueryClient()}><Page /></QueryClientProvider>);
    });

    expect(screen.queryByText('Text removed on this device')).toBeNull();
    expect(screen.getAllByText('He called on God').length).toBeGreaterThan(0);
  });

  // BUG-20261027-plan-scrolls-back-to-section, Codex review: the copy giving way to the editor mounts the screen anew,
  // and that is no new arrival — the section named in the address is not scrolled to again.
  it('scrolls to the section once though the copy gives way to the editor', async () => {
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const scrollIntoView = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    mockSearchParams = new URLSearchParams('section=introduction');
    mockReadOnly = true;
    mockSermon = sermonFixture();
    try {
      const view = renderPage(<AiPlanPage />);
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
      mockReadOnly = false;
      mockSermon = sermonFixture();
      act(() => {
        view.rerender(<QueryClientProvider client={new QueryClient()}><AiPlanPage /></QueryClientProvider>);
      });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  /** The AI plan kept its page while preaching at HEAD too; the preacher's timer runs on. */
  it('keeps the AI plan\'s preaching timer running when storage answers', () => {
    mockSearchParams = new URLSearchParams('planView=preaching');
    mockReadOnly = true;
    mockSermon = sermonFixture();
    const view = renderPage(<AiPlanPage />);
    expect(timerMounts).toBe(1);

    mockReadOnly = false;
    mockSermon = sermonFixture();
    act(() => {
      view.rerender(<QueryClientProvider client={new QueryClient()}><AiPlanPage /></QueryClientProvider>);
    });
    expect(screen.getByTestId('preaching-timer')).toBeInTheDocument();
    expect(timerMounts).toBe(1);
  });

  /** The page stays mounted while preaching, so its cells must follow the editor's document. */
  it('drops a cell the editor\'s document no longer holds while the AI plan is preached', () => {
    mockSearchParams = new URLSearchParams('planView=preaching');
    mockReadOnly = true;
    mockSermon = sermonFixture({ planText: { p1: 'Text removed on this device', p2: 'He called on God' } } as Partial<Sermon>);
    const view = renderPage(<AiPlanPage />);
    expect(document.body.textContent).toContain('Text removed on this device');

    mockReadOnly = false;
    mockSermon = sermonFixture({ planText: { p2: 'He called on God' } } as Partial<Sermon>);
    act(() => {
      view.rerender(<QueryClientProvider client={new QueryClient()}><AiPlanPage /></QueryClientProvider>);
    });
    expect(document.body.textContent).not.toContain('Text removed on this device');
    expect(document.body.textContent).toContain('He called on God');
  });

  /**
   * BUG-20261215-manual-plan-preaching-timer-restarts: the hand-written plan is preached from a copy, and
   * when storage answers it goes on from the editor's document on the same page — the timer runs on.
   */
  it('preaches the hand-written plan from a copy, then from the editor\'s document, the timer running on', () => {
    mockSearchParams = new URLSearchParams('planView=preaching');
    mockReadOnly = true;
    mockSermon = sermonFixture({ planText: { p1: 'Text removed on this device', p2: 'He called on God' } } as Partial<Sermon>);
    const view = renderPage(<ManualConspectusPage />);
    expect(screen.getByTestId('preaching-timer')).toBeInTheDocument();
    expect(timerMounts).toBe(1);
    expect(document.body.textContent).toContain('Text removed on this device');

    mockReadOnly = false;
    mockSermon = sermonFixture({ planText: { p2: 'He called on God' } } as Partial<Sermon>);
    act(() => {
      view.rerender(<QueryClientProvider client={new QueryClient()}><ManualConspectusPage /></QueryClientProvider>);
    });
    expect(screen.getByTestId('preaching-timer')).toBeInTheDocument();
    expect(timerMounts).toBe(1);
    expect(document.body.textContent).not.toContain('Text removed on this device');
    expect(document.body.textContent).toContain('He called on God');
  });
});

describe('what a copy for reading leaves untouched', () => {
  beforeEach(() => {
    writes.length = 0;
    mockReadOnly = true;
    mockSearchParams = new URLSearchParams();
    window.localStorage.clear();
  });

  /** The bare reader showed an old sermon's whole-section text; the copy page must not hide it. */
  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('shows an old sermon\'s section text (%s)', (_name, Page) => {
    mockSermon = sermonFixture({ planText: {}, plan: {
      introduction: { outline: 'Legacy introduction text' }, main: { outline: 'Legacy main text' }, conclusion: { outline: 'Legacy closing text' },
    } } as unknown as Partial<Sermon>);
    renderPage(<Page />);
    for (const text of ['Legacy introduction text', 'Legacy main text', 'Legacy closing text']) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
  });

  /** An empty-but-present `plan` used to hide a written `draft` behind the "not ready" screen (Codex, round 4). */
  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('shows an old sermon\'s text kept only in its draft (%s)', (_name, Page) => {
    mockSermon = sermonFixture({ thoughts: [], structure: undefined, outline: { introduction: [], main: [], conclusion: [] }, planText: {},
      plan: { introduction: { outline: '' }, main: { outline: '' }, conclusion: { outline: '' } },
      draft: { introduction: { outline: 'Last legacy draft paragraph' }, main: { outline: '' }, conclusion: { outline: '' } },
    } as unknown as Partial<Sermon>);
    renderPage(<Page />);
    expect(screen.getByText('Last legacy draft paragraph')).toBeInTheDocument();
  });

  /** A newer copy (the server's after the device's) is drawn as it is, like the reader drew it (Codex, round 4). */
  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('drops text the next copy no longer has (%s)', (_name, Page) => {
    mockSermon = sermonFixture({ planText: { p1: 'Removed between copies', p2: 'Kept words' } } as Partial<Sermon>);
    const view = renderPage(<Page />);
    expect(document.body.textContent).toContain('Removed between copies');

    mockSermon = sermonFixture({ planText: { p2: 'Kept words' } } as Partial<Sermon>);
    act(() => {
      view.rerender(<QueryClientProvider client={new QueryClient()}><Page /></QueryClientProvider>);
    });
    expect(document.body.textContent).not.toContain('Removed between copies');
    expect(document.body.textContent).toContain('Kept words');
  });

  /**
   * Text typed on this device and not yet sent lives in the draft store. On a copy, a write still
   * queued from earlier makes its cell look unconfirmed, and the copy's (server's) words used to be
   * stored over the newer draft 250 ms after the page opened (found by Codex, 2026-10-03).
   */
  /**
   * Preaching from a copy keeps the copy frozen: the pulpit shows the copy's words, and the drafts
   * on the device are neither shown in their place nor touched. Only the screen's tree stays, so the
   * timer runs on (BUG-20261215-manual-plan-preaching-timer-restarts; review of its fix, 2026-12-16).
   */
  it('preaches the hand-written plan from a copy with the copy\'s words, its drafts left as they are', async () => {
    const key = 'draft:v1:user-1:sermon-1:plan:p1';
    localStorage.setItem(key, JSON.stringify({ value: 'Unsent local words', savedAt: Date.now() }));
    mockSearchParams = new URLSearchParams('planView=preaching');
    mockSermon = sermonFixture({ planText: { p1: 'Older server words', p2: 'He called on God' } } as Partial<Sermon>);

    const view = renderPage(<ManualConspectusPage />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    expect(document.body.textContent).toContain('Older server words');
    expect(document.body.textContent).not.toContain('Unsent local words');
    expect(JSON.parse(localStorage.getItem(key)!).value).toBe('Unsent local words');
    view.unmount();
    expect(JSON.parse(localStorage.getItem(key)!).value).toBe('Unsent local words');
  });

  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('keeps newer unsent text in the draft store (%s)', async (_name, Page) => {
    const key = 'draft:v1:user-1:sermon-1:plan:p1';
    localStorage.setItem(key, JSON.stringify({ value: 'Unsent local words', savedAt: Date.now() }));
    localStorage.setItem('outbox:v1:intent', JSON.stringify({ id: 'intent', uid: 'user-1', collection: 'sermons', docId: 'sermon-1',
      aggregate: 'plan', patch: { 'planText.p1': 'Earlier queued words' }, baseRevision: 0, status: 'migration-required', savedAt: Date.now() }));
    mockSermon = sermonFixture({ planText: { p1: 'Older server words', p2: 'He called on God' } } as Partial<Sermon>);

    const view = renderPage(<Page />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    expect(JSON.parse(localStorage.getItem(key)!).value).toBe('Unsent local words');
    view.unmount();
    expect(JSON.parse(localStorage.getItem(key)!).value).toBe('Unsent local words');
  });
});

/**
 * THE PERSON'S OWN WORDS ACROSS EVERY SWITCH (found by Codex, round 2, 2026-10-03).
 *
 * Text typed a moment before the copy arrives — straight from the editor, or after stepping into
 * the preaching view — must reach the draft store; and a draft this screen stored and the server
 * then confirmed must be retired, not offered back as if it were lost.
 */
describe('drafts across copy and editor', () => {
  const draftOf = (nodeId: string) => {
    const copies = findDraftCopies<string>('user-1', 'sermon-1', `plan:${nodeId}`);
    expect(copies.length).toBeLessThanOrEqual(1);
    return copies[0]?.value;
  };
  const switchTo = (view: ReturnType<typeof renderPage>, Page: React.ComponentType) => {
    act(() => { view.rerender(<QueryClientProvider client={new QueryClient()}><Page /></QueryClientProvider>); });
  };
  const typeIntoFirstCell = (text: string) => {
    fireEvent.click(screen.getAllByRole('button', { name: 'plan.editMode' })[0]);
    fireEvent.change(screen.getAllByTestId('rich-editor')[0], { target: { value: text } });
  };

  beforeEach(() => {
    jest.useFakeTimers();
    writes.length = 0;
    mockReadOnly = false;
    mockSearchParams = new URLSearchParams();
    mockSermon = sermonFixture();
    localStorage.clear();
  });
  afterEach(() => { jest.useRealTimers(); });

  const openDevice = async () => {
    const checkpoint = mockDurableCheckpoint();
    const device = documentEngineHarness(checkpoint.confirmed);
    const browser = device.createBrowser();
    device.engine.setOwner('user-1');
    const editor = await device.engine.openEditor(checkpoint.confirmed.resource, browser.editorId(checkpoint.confirmed.resource));
    mockPlanEditor = editor;
    return { device, browser, editor, resource: checkpoint.confirmed.resource };
  };

  it.each([
    ['AI plan', AiPlanPage, false], ['hand-written plan', ManualConspectusPage, false],
    ['AI plan in the preaching view', AiPlanPage, true], ['hand-written plan in the preaching view', ManualConspectusPage, true],
  ] as const)('stores the last keystrokes on the device as a read-only copy takes over (%s)', async (_name, Page, preaching) => {
    const text = 'Last editable words before the copy.';
    const { device, browser, editor, resource } = await openDevice();
    const started = deferred();
    const release = deferred();
    const realPut = device.checkpoints.put;
    const writing = jest.spyOn(device.checkpoints, 'put').mockImplementation(async record => {
      if (record.checkpoint.planCellDrafts?.p1?.text === text) {
        started.resolve();
        await release.promise;
      }
      return realPut(record);
    });
    const view = renderPage(<Page />);
    try {
      typeIntoFirstCell(text);
      await act(async () => { await started.promise; });
      if (preaching) {
        mockSearchParams = new URLSearchParams('planView=preaching');
        switchTo(view, Page);
      }
      mockReadOnly = true;
      editor.close({ flush: false });
      switchTo(view, Page);
      expect(draftOf('p1')).toBe(text);
      expect(screen.queryByTestId('rich-editor')).not.toBeInTheDocument();

      await act(async () => { release.resolve(); });
      const words = async () => (await device.checkpoints.listRecoverable('user-1', resource))
        .map(({ record }) => record.checkpoint.planCellDrafts?.p1?.text);
      await waitFor(async () => expect(await words()).toEqual([text]));
      await waitFor(() => expect(draftOf('p1')).toBeUndefined());
      expect(device.transport.send).not.toHaveBeenCalled();
    } finally {
      release.resolve();
      writing.mockRestore();
      view.unmount();
      browser.dispose();
    }
  });

  /** A drained legacy queue alone cannot prove acceptance of this opening's exact words. */
  it('retains a draft without an exact durable checkpoint when the legacy queue drains behind a read-only copy', () => {
    localStorage.setItem('outbox:v1:intent', JSON.stringify({ id: 'intent', uid: 'user-1', collection: 'sermons', docId: 'sermon-1',
      aggregate: 'plan', patch: { 'planText.p1': 'Queued words' }, baseRevision: 0, status: 'migration-required', savedAt: Date.now() }));
    mockSearchParams = new URLSearchParams('planView=preaching');
    mockSermon = sermonFixture({ planText: { p1: 'Queued words' } } as Partial<Sermon>);
    localStorage.setItem(draftKey('user-1', 'sermon-1', 'plan:p1'), JSON.stringify({ value: 'Queued words', savedAt: Date.now() }));
    const view = renderPage(<AiPlanPage />);
    expect(draftOf('p1')).toBe('Queued words');

    mockReadOnly = true;
    mockSermon = sermonFixture({ planText: { p1: 'Queued words' } } as Partial<Sermon>);
    switchTo(view, AiPlanPage);
    localStorage.removeItem('outbox:v1:intent');
    window.dispatchEvent(new Event('outbox:changed'));
    mockSermon = sermonFixture({ planText: { p1: 'Queued words' } } as Partial<Sermon>);
    switchTo(view, AiPlanPage);
    act(() => { jest.advanceTimersByTime(350); });
    mockSearchParams = new URLSearchParams();
    switchTo(view, AiPlanPage);

    mockReadOnly = false;
    mockSermon = sermonFixture({ planText: { p1: 'Newer confirmed paragraph' } } as Partial<Sermon>);
    switchTo(view, AiPlanPage);
    act(() => { jest.advanceTimersByTime(350); });

    expect(document.querySelector('ins')).toHaveTextContent('Queued words');
    expect(draftOf('p1')).toBe('Queued words');
  });
});

/**
 * BUG-20261003-preaching-on-copy-stores-copy-words-as-draft. A queued cell's words live in the queue;
 * a previous app may also have kept an unsent draft. The screen preserves both exact records.
 */
describe('older queued plan cells', () => {
  const key = 'draft:v1:user-1:sermon-1:plan:p1';
  const queue = (words: string) => window.localStorage.setItem('outbox:v1:intent', JSON.stringify({
    id: 'intent', uid: 'user-1', collection: 'sermons', docId: 'sermon-1', aggregate: 'plan',
    patch: { 'planText.p1': words }, baseRevision: 0, status: 'migration-required', savedAt: Date.now(),
  }));

  beforeEach(() => {
    jest.useFakeTimers();
    writes.length = 0;
    mockReadOnly = false;
    mockSearchParams = new URLSearchParams();
    window.localStorage.clear();
  });
  afterEach(() => jest.useRealTimers());

  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('keeps the queued words when the document holds older ones (%s)', (_name, Page) => {
    window.localStorage.setItem(key, JSON.stringify({ value: 'Unsent local words', savedAt: Date.now() }));
    queue('Unsent local words');
    mockSermon = sermonFixture({ planText: { p1: 'Older server words', p2: 'Other paragraph' } } as Partial<Sermon>);
    const view = renderPage(<Page />);
    act(() => { jest.advanceTimersByTime(350); });
    expect(JSON.parse(window.localStorage.getItem(key)!).value).toBe('Unsent local words');
    view.unmount();
    expect(JSON.parse(window.localStorage.getItem(key)!).value).toBe('Unsent local words');
  });

  /** Codex: words typed after the queue entry, then the page closed — the draft is the newest. */
  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('keeps a draft newer than the queue (%s)', (_name, Page) => {
    window.localStorage.setItem(key, JSON.stringify({ value: 'Later unsent draft', savedAt: Date.now() }));
    queue('Earlier queued words');
    mockSermon = sermonFixture({ planText: { p1: 'Older server words', p2: 'Other paragraph' } } as Partial<Sermon>);
    const view = renderPage(<Page />);
    act(() => { jest.advanceTimersByTime(350); });
    view.unmount();
    expect(JSON.parse(window.localStorage.getItem(key)!).value).toBe('Later unsent draft');
  });

  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('keeps an older write only in its original queue when leaving (%s)', (_name, Page) => {
    queue('Queued words only');
    mockSermon = sermonFixture({ planText: { p1: 'Older server words', p2: 'Other paragraph' } } as Partial<Sermon>);
    const view = renderPage(<Page />);
    act(() => { jest.advanceTimersByTime(350); });
    view.unmount();
    expect(findDraftCopies<string>('user-1', 'sermon-1', 'plan:p1')).toEqual([]);
    expect(listOutbox('user-1')).toMatchObject([{ id: 'intent', patch: { 'planText.p1': 'Queued words only' } }]);
  });
});

describe('a device draft while a plan is preached from a copy', () => {
  const key = 'draft:v1:user-1:sermon-1:plan:p1';

  beforeEach(() => {
    jest.useFakeTimers();
    writes.length = 0;
    mockReadOnly = true;
    mockSearchParams = new URLSearchParams('planView=preaching');
    window.localStorage.clear();
  });
  afterEach(() => jest.useRealTimers());

  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('keeps the unsent local words over the copy\'s (%s)', (_name, Page) => {
    window.localStorage.setItem(key, JSON.stringify({ value: 'Unsent local words', savedAt: Date.now() }));
    window.localStorage.setItem('outbox:v1:intent', JSON.stringify({
      id: 'intent', uid: 'user-1', collection: 'sermons', docId: 'sermon-1', aggregate: 'plan',
      patch: { 'planText.p1': 'Unsent local words' }, baseRevision: 0, status: 'migration-required', savedAt: Date.now(),
    }));
    mockSermon = sermonFixture({ planText: { p1: 'Old copy words', p2: 'Other paragraph' } } as Partial<Sermon>);
    const view = renderPage(<Page />);
    act(() => { jest.advanceTimersByTime(350); });
    expect(JSON.parse(window.localStorage.getItem(key)!).value).toBe('Unsent local words');

    mockReadOnly = false;
    mockSermon = sermonFixture({ planText: { p1: 'Unsent local words', p2: 'Other paragraph' } } as Partial<Sermon>);
    act(() => {
      view.rerender(<QueryClientProvider client={new QueryClient()}><Page /></QueryClientProvider>);
    });
    act(() => { jest.advanceTimersByTime(350); });
    expect(JSON.parse(window.localStorage.getItem(key)!).value).toBe('Unsent local words');
  });
});

/**
 * BUG-20261028-typing-over-draft-offer: plan text left unsent last time waits in its own point, and nothing is written
 * over it before he answers. Typing into such a card used to store the new words under that card's draft 250 ms
 * later — a reload had nothing left to bring back. The rest of the plan stays open for writing.
 */
describe('a plan screen while unsent text from last time waits for an answer', () => {
  const key = 'draft:v1:user-1:sermon-1:plan:p1';
  const stored = () => JSON.parse(localStorage.getItem(key)!).value;
  const turners = () => screen.queryAllByRole('group', { name: 'plan.versions.label' });
  const coming = () => Array.from(document.querySelectorAll('ins'), (row) => row.textContent!.slice(1));
  beforeEach(() => {
    writes.length = 0;
    mockReadOnly = false;
    mockSearchParams = new URLSearchParams();
    mockSermon = sermonFixture();
    window.localStorage.clear();
    localStorage.setItem(key, JSON.stringify({ value: 'Unsent words from before', savedAt: Date.now() }));
  });

  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('leaves the rest of the plan open and keeps the waiting words while he writes there (%s)', async (_name, Page) => {
    renderPage(<Page />);
    expect(coming()).toEqual(['Unsent words from before']);
    expect(turners()).toHaveLength(1);
    fireEvent.click(screen.getAllByTitle('plan.editMode')[0]);
    fireEvent.change(screen.getAllByTestId('rich-editor')[0], { target: { value: 'Typed in another point' } });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });

    expect(stored()).toBe('Unsent words from before');
    // Not one field of the plan stands over the words that wait.
    expect(coming()).toEqual(['Unsent words from before']);
    expect(screen.getAllByTestId('rich-editor')).toHaveLength(1);
  });

  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('takes one text and leaves the other intact until he has said that it may go (%s)', async (_name, Page) => {
    localStorage.clear();
    const copies = [['first-opening', 'First independent words', 10], ['second-opening', 'Second independent words', 20]] as const;
    copies.forEach(([opening, value, savedAt]) => localStorage.setItem(draftKey('user-1', 'sermon-1', 'plan:p1', opening), JSON.stringify({ value, savedAt })));
    renderPage(<Page />);
    // Three versions of one point: the saved text and the two that wait.
    expect(turners()).toHaveLength(1);
    expect(screen.getByRole('button', { name: /plan\.versions\.difference/ })).toBeInTheDocument();
    const [words] = coming();
    const other = copies.find(([, value]) => value !== words)!;
    const kept = () => localStorage.getItem(draftKey('user-1', 'sermon-1', 'plan:p1', other[0]));
    fireEvent.click(screen.getByRole('button', { name: 'plan.versions.save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'plan.versions.discard.keep' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(JSON.parse(kept()!)).toEqual({ value: other[1], savedAt: other[2] });
    expect(coming()).toEqual([words]);

    fireEvent.click(screen.getByRole('button', { name: 'plan.versions.save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'plan.versions.discard.confirm' }));
    await waitFor(() => expect(kept()).toBeNull());
  });

  it.each([['AI plan', AiPlanPage], ['hand-written plan', ManualConspectusPage]])('puts the words into their card with one press (%s)', async (_name, Page) => {
    const view = renderPage(<Page />);
    fireEvent.click(screen.getByRole('button', { name: 'plan.versions.save' }));
    await waitFor(() => expect(turners()).toHaveLength(0));
    // The document tells the page about the save; the stand-in for it has to be asked.
    act(() => { view.rerender(<QueryClientProvider client={new QueryClient()}><Page /></QueryClientProvider>); });
    expect((await screen.findAllByText('Unsent words from before')).length).toBeGreaterThan(0);
    expect(buttonNames().filter((name) => WRITING_BUTTONS.test(name))).toEqual(expect.arrayContaining(['plan.save', 'plan.editMode']));
  });
});

// Codex review 2026-12-17: the editor stays mounted while preaching from a copy, so when storage settles its cells
// must follow the live document — also for an old sermon whose per-point text lives only in the legacy `draft`.
it('replaces draft-only legacy cells with the live text when the preaching copy settles', () => {
  window.localStorage.clear();
  mockSearchParams = new URLSearchParams('planView=preaching');
  mockReadOnly = true;
  timerMounts = 0;
  const legacy = (words: string) => sermonFixture({
    planText: undefined,
    plan: undefined,
    draft: { introduction: { outlinePoints: { p1: words } } },
  } as unknown as Partial<Sermon>);
  mockSermon = legacy('First copy wording');
  const client = new QueryClient();
  const show = () => <QueryClientProvider client={client}><ManualConspectusPage /></QueryClientProvider>;
  const view = render(show());
  expect(document.body.textContent).toContain('First copy wording');
  mockReadOnly = false;
  mockSermon = legacy('Settled editor wording');
  view.rerender(show());
  expect(timerMounts).toBe(1);
  expect(document.body.textContent).toContain('Settled editor wording');
  expect(document.body.textContent).not.toContain('First copy wording');
});
