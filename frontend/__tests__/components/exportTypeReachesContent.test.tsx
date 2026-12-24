import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import PlanPageHeader from '@/(pages)/(private)/sermons/[id]/plan/PlanPageHeader';
import StructurePage from '@/(pages)/(private)/sermons/[id]/structure/page';
import SermonCard from '@/components/dashboard/SermonCard';
import { useSermonStructureData } from '@/hooks/useSermonStructureData';
import { getExportContent } from '@/utils/exportContent';

import type { Sermon } from '@/models/models';

/*
 * BUG-20261122-export-txt-plan-choice-lost. The TXT window's «Thoughts / Plan» choice must reach the export wherever
 * the window shows it: the sermon card lost it (its «Plan» exported thoughts — a lone header for a sermon with none), and
 * the hand-written plan page ignored it (its «Thoughts» exported the plan).
 * BUG-20261223-focused-column-export-ignores-plan: a column opened to the whole screen in the structure lost it too.
 */
let mockSearch = '';
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
  usePathname: () => '/sermons/s1/plan/manual',
  useSearchParams: () => new URLSearchParams(mockSearch),
  useParams: () => ({ id: 's1' }),
}));
jest.mock('@/utils/exportContent', () => ({ getExportContent: jest.fn(() => Promise.resolve('content')) }));
type Builder = (format: 'plain' | 'markdown', options?: { includeTags?: boolean; type?: 'thoughts' | 'plan' }) => Promise<string>;
const captured: { build?: Builder; hasPlan?: boolean } = {};
jest.mock('@/components/ExportButtons', () => ({
  __esModule: true,
  default: (props: { getExportContent: Builder; hasPlan?: boolean }) => { captured.build = props.getExportContent; captured.hasPlan = props.hasPlan; return null; },
}));
jest.mock('@components/ExportButtons', () => ({
  __esModule: true,
  default: (props: { getExportContent: Builder; hasPlan?: boolean }) => { captured.build = props.getExportContent; captured.hasPlan = props.hasPlan; return null; },
}));
jest.mock('@/components/plan/ViewPlanMenu', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/sermon/SourceNoteChips', () => ({ __esModule: true, default: () => null }));
jest.mock('@/(pages)/(private)/sermons/[id]/plan/PlanModeSwitch', () => ({ PlanModeSwitch: () => null }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
// The structure page stands on the engine; here only its columns and what they hand to the export matter.
jest.mock('@/hooks/useSermonStructureData');
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  DataDocumentProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useDataEngine: () => ({ owner: 'user-1', browser: null, error: null }),
  useOpenDocumentAnswerScopes: () => [],
}));
jest.mock('@/data-engine/DataSyncStatus', () => ({ DataSyncStatus: () => null }));
jest.mock('@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter', () => ({
  useEngineStructureWriter: (id: string, owner: string) => ({
    recovery: jest.requireActual('@/components/plan-editor/useOutlineConflict').useOutlineConflict(owner, id),
    writer: {}, document: { data: null, loading: false, error: null, readOnly: false, status: null, retry: jest.fn() },
  }),
}));
jest.mock('@/(pages)/(private)/sermons/[id]/hooks/useScratchDataDocument', () => ({
  useScratchDataDocument: () => ({ placeScratchNotes: jest.fn() }),
}));

const sermon = { id: 's1', title: 'A sermon', verse: 'Am 3:3', date: '2026-01-01', thoughts: [] } as unknown as Sermon;

beforeEach(() => {
  jest.mocked(getExportContent).mockClear();
  captured.build = undefined;
  captured.hasPlan = undefined;
  mockSearch = '';
});

it('lets the sermon card export the plan when «Plan» is chosen', async () => {
  // The whole road a person takes: «⋯» → «Export as Text» → «Plan» in the real window.
  const withPlan = { ...sermon, plan: { introduction: { outline: 'Intro' }, main: { outline: 'Main' }, conclusion: { outline: 'End' } } } as unknown as Sermon;
  render(<SermonCard sermon={withPlan} />);
  fireEvent.click(screen.getByRole('button', { name: 'optionMenu.options' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Export as Text' }));
  const planChoice = await screen.findByRole('button', { name: 'export.planOption' });
  await waitFor(() => expect(planChoice).toBeEnabled());
  fireEvent.click(planChoice);
  await waitFor(() => expect(getExportContent).toHaveBeenCalledWith(withPlan, undefined, expect.objectContaining({ format: 'plain', type: 'plan' })));
});

it('lets the hand-written plan page export the thoughts when «Thoughts» is chosen', async () => {
  render(
    <PlanPageHeader
      sermon={sermon}
      sermonId="s1"
      mode="note"
      combinedPlan={{ introduction: 'Plan text', main: '', conclusion: '' }}
      t={(key) => key}
      onRequestPlanOverlay={jest.fn()}
      onRequestPreachingMode={jest.fn()}
      onStartPreachingMode={jest.fn()} onPreachByThoughts={jest.fn()}
    />,
  );
  await captured.build!('plain', { includeTags: true, type: 'thoughts' });
  expect(getExportContent).toHaveBeenCalledWith(sermon, undefined, expect.objectContaining({ format: 'plain', includeTags: true, type: 'thoughts' }));
});

describe('a column opened to the whole screen in the structure', () => {
  const outline = { introduction: [{ id: 'p1', text: 'First point' }], main: [{ id: 'p2', text: 'Second point' }], conclusion: [] };
  const planned = { ...sermon, outline, planText: { p1: 'Opening words' } } as unknown as Sermon;
  const openColumn = (section: 'introduction' | 'main') => {
    mockSearch = `mode=focus&section=${section}`;
    jest.mocked(useSermonStructureData).mockReturnValue({
      sermon: planned, setSermon: jest.fn(), containers: { introduction: [], main: [], conclusion: [], ambiguous: [] }, setContainers: jest.fn(),
      outlinePoints: outline, requiredTagColors: {}, allowedTags: [], loading: false, error: null, retry: jest.fn(),
      isAmbiguousVisible: false, setIsAmbiguousVisible: jest.fn(), syncFromEngine: jest.fn(),
    } as unknown as ReturnType<typeof useSermonStructureData>);
    render(<StructurePage />);
  };

  it.each(['plan', 'thoughts'] as const)('exports the %s of that column when it is chosen', async type => {
    openColumn('introduction');
    await waitFor(() => expect(captured.build).toBeDefined());
    await captured.build!('markdown', { includeTags: true, type });
    expect(getExportContent).toHaveBeenCalledWith(planned, 'introduction', { format: 'markdown', includeTags: true, type });
    expect(captured.hasPlan).toBe(true);
  });

  it('does not offer the plan for a column that has none, though another column has', async () => {
    openColumn('main');
    await waitFor(() => expect(captured.build).toBeDefined());
    expect(captured.hasPlan).toBe(false);
  });
});
