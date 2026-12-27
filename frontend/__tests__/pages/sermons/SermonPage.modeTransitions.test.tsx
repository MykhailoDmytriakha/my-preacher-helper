import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
jest.mock('@locales/i18n', () => ({}));
jest.mock('@/providers/AuthProvider', () => ({
  ...jest.requireActual('@/providers/AuthProvider'),
  useAuth: () => ({ user: { uid: 'test-user-id' }, loading: false }),
}));
import { useSermonThoughtsDataDocument } from '@/(pages)/(private)/sermons/[id]/hooks/useSermonThoughtsDataDocument';
import StructureStats from '@/components/sermon/StructureStats';
import SermonOutline from '@/components/sermon/SermonOutline';
import { EngineThoughtModal } from '@/components/thought/EngineThoughtModal';
import ThoughtList from '@/components/sermon/ThoughtList';
import SermonPage from '@/(pages)/(private)/sermons/[id]/page';
import { EngineScratchWorkspace } from '@/(pages)/(private)/sermons/[id]/components/EngineScratchWorkspace';
import { useSermonCoreDataDocument } from '@/(pages)/(private)/sermons/[id]/hooks/useSermonCoreDataDocument';
import SermonHeader from '@/components/sermon/SermonHeader';
import TextContextStepContent from '@/components/sermon/prep/TextContextStepContent';
import SpiritualStepContent from '@/components/sermon/prep/SpiritualStepContent';
import ThesisStepContent from '@/components/sermon/prep/ThesisStepContent';
import ExegeticalPlanStepContent from '@/components/sermon/prep/ExegeticalPlanStepContent';
import { DataDocumentProvider } from '@/data-engine/react.client';

import { TestProviders } from '../../../test-utils/test-providers';

import { preparationBinding } from '@test-utils/preparationBinding';

import type { Preparation } from '@/models/models';

const mockRecordings = new Map<string, unknown>();
jest.mock('idb-keyval', () => ({
  createStore: jest.fn(() => ({})),
  get: jest.fn(async (id: string) => mockRecordings.get(id)),
  entries: jest.fn(async () => Array.from(mockRecordings.entries())),
  update: jest.fn(async (id: string, change: (old: unknown) => unknown) => {
    mockRecordings.set(id, change(mockRecordings.get(id)));
  }),
}));

jest.mock('@/services/thought.service', () => ({
  ...jest.requireActual('@/services/thought.service'),
  createAudioThought: jest.fn(async () => ({ id: 'voice-thought', text: 'Spoken', tags: [], date: '2026-09-22' })),
}));
// Stands for the engine writer the page hands out; the screens below report whether they got it.
const mockEngineWriter = {
  updateStructure: jest.fn(async () => undefined),
  updateThought: jest.fn(),
  deleteThought: jest.fn(),
  updateSermonOutline: jest.fn(),
};

// Mock dynamic AudioRecorder
jest.mock('@/components/AudioRecorder', () => ({
  __esModule: true,
  // Renders what the page passes in, so the manual-thought button and the disabled state are real.
  AudioRecorder: ({ splitLeft, disabled, onRecordingComplete }: { splitLeft?: React.ReactNode; disabled?: boolean; onRecordingComplete: (blob: Blob) => void }) =>
    <div data-testid="audio-recorder" data-disabled={String(Boolean(disabled))}>
      {splitLeft}
      <button type="button" onClick={() => onRecordingComplete(new Blob(['voice']))}>finish-recording</button>
    </div>,
}));

let searchParamsMock: URLSearchParams;
let routerMock: any;
let mockCore: ReturnType<typeof useSermonCoreDataDocument>;

jest.mock('@/data-engine/react.client', () => ({
  // The real module first: a blanket mock breaks here whenever the module gains an export.
  ...jest.requireActual('@/data-engine/react.client'),
  useOpenDocumentAnswerScopes: () => [],
  DataDocumentProvider: jest.fn(({ children }: { children: React.ReactNode }) => <div data-testid="document-provider">{children}</div>),
}));
// The engine writer itself is exercised in SermonOutline.engineWriter.test.tsx; here only which door the page hands out.
jest.mock('@/(pages)/(private)/sermons/[id]/components/EngineStructureWriterProvider', () => ({
  EngineStructureWriterProvider: ({ children }: { children: React.ReactNode }) => {
    const { StructureWriterContext } = jest.requireActual('@/components/sermon/structureWriter');
    return <StructureWriterContext.Provider value={mockEngineWriter}>{children}</StructureWriterContext.Provider>;
  },
}));
jest.mock('@/(pages)/(private)/sermons/[id]/hooks/useSermonCoreDataDocument', () => ({
  ...jest.requireActual('@/(pages)/(private)/sermons/[id]/hooks/useSermonCoreDataDocument'),
  useSermonCoreDataDocument: jest.fn(() => mockCore),
}));
jest.mock('@/(pages)/(private)/sermons/[id]/hooks/useSermonThoughtsDataDocument', () => ({
  useSermonThoughtsDataDocument: jest.fn(() => ({ setThoughtPlacement: jest.fn(async () => undefined), deleteThought: jest.fn(async () => undefined) })),
}));
jest.mock('@/components/thought/EngineThoughtModal', () => ({ EngineThoughtModal: jest.fn(() => <div data-testid="engine-thought-modal" />) }));
jest.mock('@/(pages)/(private)/sermons/[id]/components/EngineScratchWorkspace', () => ({
  EngineScratchWorkspace: jest.fn(() => <div data-testid="engine-scratch-workspace" />),
}));
jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'abc' }),
  usePathname: () => '/sermons/abc',
  useRouter: () => routerMock,
  useSearchParams: () => searchParamsMock,
}));

// Mock localStorage
const mockLocalStorage = {
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
};

Object.defineProperty(window, 'localStorage', {
  value: mockLocalStorage,
  writable: true,
});

// The page reads only the missing-sermon rule from this module; the rule stays REAL.

jest.mock('@/hooks/useTags', () => ({
  useTags: () => ({ allTags: [] }),
}));
// useSeries reads the series collection through the data engine. Mock the hook the same
// way useSermon/useTags are mocked — the page only needs an (empty) series list.
jest.mock('@/hooks/useSeries', () => ({
  useSeries: () => ({ series: [] }),
}));
// This suite isolates page modes with a stubbed document provider. The real history and
// its page integration run on the actual engine in pages/sermonDetail.test.tsx.
jest.mock('@/components/calendar/EnginePreachDateChips', () => ({
  EnginePreachDateChips: () => <div data-testid="preach-date-history" />,
}));
jest.mock('@/components/sermon/SermonHeader', () => ({ __esModule: true, default: jest.fn(() => <div data-testid="sermon-header" />) }));
jest.mock('@/components/sermon/prep/TextContextStepContent', () => ({ __esModule: true, default: jest.fn(() => <div data-testid="text-context" />) }));
jest.mock('@/components/sermon/prep/SpiritualStepContent', () => ({ __esModule: true, default: jest.fn(() => <div data-testid="spiritual" />) }));
jest.mock('@/components/sermon/prep/ThesisStepContent', () => ({ __esModule: true, default: jest.fn(() => <div data-testid="thesis" />) }));
jest.mock('@/components/sermon/prep/ExegeticalPlanStepContent', () => ({ __esModule: true, default: jest.fn(() => <div data-testid="exegetical" />) }));
jest.mock('@/components/sermon/prep/PrepStepCard', () => ({ __esModule: true, default: ({ children, stepRef }: { children: React.ReactNode; stepRef?: (el: HTMLDivElement | null) => void }) => <div ref={stepRef}>{children}</div> }));
jest.mock('@/components/sermon/BrainstormModule', () => ({ __esModule: true, default: ({}) => <div data-testid="brainstorm" /> }));
jest.mock('@/components/sermon/ThoughtList', () => ({ __esModule: true, default: jest.fn(({ emptyState, totalThoughtsCount }: React.ComponentProps<typeof ThoughtList>) => <div data-testid="thought-list">{totalThoughtsCount === 0 ? emptyState : null}</div>) }));
jest.mock('@/components/sermon/ThoughtFilterControls', () => ({ __esModule: true, default: ({}) => null }));
// Renders whether the engine writer reaches it, so a test can tell the engine door from the refusing default.
jest.mock('@/components/sermon/SermonOutline', () => ({ __esModule: true, default: jest.fn(() => {
  const { useStructureWriter } = jest.requireActual('@/components/sermon/structureWriter');
  return <div data-testid="outline" data-engine-writer={String(useStructureWriter() === mockEngineWriter)} />;
}) }));
jest.mock('@/components/sermon/KnowledgeSection', () => ({ __esModule: true, default: ({}) => <div data-testid="knowledge" /> }));
jest.mock('@/components/sermon/StructureStats', () => ({ __esModule: true, default: jest.fn(({}) => <div data-testid="stats" />) }));

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

describe('SermonPage mode transitions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const data = { userId: 'u1', date: '2024-01-01', title: 'Canonical title', verse: 'Canonical verse', thoughts: [],
      preparation: { textContext: { passageSummary: 'Summary', contextNotes: 'Keep this newer value' }, thesis: { homiletical: 'Keep thesis' } } };
    mockCore = { data, coreValues: { title: data.title, verse: data.verse }, preparation: data.preparation,
      confirmed: { resource: { collection: 'sermons', id: 'abc' }, value: data, metadata: { protocol: 1, generation: 'g', revision: 2, deleted: false } },
      status: null, error: null, loading: false, isReadOnly: false,
      retry: jest.fn(async () => undefined), patchCore: jest.fn(async () => ({ delivery: 'queued' as const })),
      patchPreparation: jest.fn(async () => ({ delivery: 'queued' as const })),
      setPreparationConfirmation: jest.fn(async () => undefined), keepLocal: jest.fn(), acceptRemote: jest.fn(),
      titleBinding: { active: false, busy: false, value: data.title, begin: jest.fn(), update: jest.fn(), save: jest.fn(), cancel: jest.fn() },
      verseBinding: { active: false, busy: false, value: data.verse, begin: jest.fn(), update: jest.fn(), save: jest.fn(), cancel: jest.fn() },
      authorIntentField: preparationBinding(''), modernTranslationField: preparationBinding(''),
      textContextFields: Object.fromEntries(['verse', 'passageSummary', 'contextNotes', 'repeatedWords'].map(name => [name, preparationBinding('', name)])),
      homileticPlanFields: Object.fromEntries(['updatedPlan', 'sermonPlan'].map(name => [name, { ...preparationBinding('', name), value: [], edit: jest.fn() }])),
      goalFields: Object.fromEntries(['timelessTruth', 'christConnection', 'statement', 'type'].map(name => [name, preparationBinding('', name)])),
      thesisFields: Object.fromEntries(['exegetical', 'homiletical', 'questionWord', 'pluralKey', 'transitionSentence', 'oneSentence', 'sermonInOneSentence', 'whyPreach', 'impactOnChurch', 'practicalQuestions'].map(name => [name, preparationBinding('', name)])),
      mainIdeaFields: Object.fromEntries(['contextIdea', 'textIdea', 'argumentation'].map(name => [name, { subject: name, value: '', ready: true, active: true, busy: false, dirty: false, error: null, begin: jest.fn(), update: jest.fn(async () => undefined), save: jest.fn(async () => undefined), cancel: jest.fn(async () => undefined), retry: jest.fn(async () => undefined), recovery: { choices: [], loading: false, error: null, recover: jest.fn() } }])),
    } as unknown as ReturnType<typeof useSermonCoreDataDocument>;
    searchParamsMock = new URLSearchParams();
    routerMock = { push: jest.fn(), replace: jest.fn() };
    mockLocalStorage.getItem.mockReturnValue(null);
    mockLocalStorage.setItem.mockClear();
  });

  test('holds the side outline through a pending move without hiding the rest of the sermon', async () => {
    const outline = jest.mocked(SermonOutline);
    const waiting = { phase: 'conflict', canKeepLocal: true, canAcceptRemote: true } as NonNullable<typeof mockCore.status>;
    mockCore.status = waiting;
    const page = () => <TestProviders><SermonPage /></TestProviders>;
    const { rerender } = render(page());
    const original = await screen.findByTestId('outline');
    expect(outline.mock.calls.at(-1)![0].isReadOnly).toBe(true);
    expect(screen.getByText('structure.answerBeforeEditing')).toBeInTheDocument();
    expect(jest.mocked(SermonHeader).mock.calls.at(-1)![0].editor?.isReadOnly).toBe(false);

    mockCore.status = null;
    rerender(page());
    expect(screen.queryByText('structure.answerBeforeEditing')).not.toBeInTheDocument();
    expect(screen.getByTestId('outline')).toBe(original);
    expect(outline.mock.calls.at(-1)![0].isReadOnly).toBe(false);
  });

  test('an intermediate receipt with no decision keeps the side outline available', () => {
    mockCore.status = { phase: 'conflict', canKeepLocal: false, canAcceptRemote: false } as NonNullable<typeof mockCore.status>;
    render(<TestProviders><SermonPage /></TestProviders>);
    expect(jest.mocked(SermonOutline).mock.calls.at(-1)![0].isReadOnly).toBe(false);
    expect(screen.queryByText('structure.answerBeforeEditing')).not.toBeInTheDocument();
  });

  test('classic mode shows recorder and brainstorm trigger button', async () => {
    // By default mode is null => classic
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );
    expect(await screen.findByTestId('audio-recorder')).toBeInTheDocument();
    
    // Brainstorm button should be visible
    const brainstormButton = screen.getByLabelText('brainstorm.title');
    expect(brainstormButton).toBeInTheDocument();
    
    // Brainstorm module should not be visible initially
    expect(screen.queryByTestId('brainstorm')).not.toBeInTheDocument();
    
    // Click to open brainstorm
    fireEvent.click(brainstormButton);
    
    // Now brainstorm module should be visible
    await waitFor(() => {
      expect(screen.getByTestId('brainstorm')).toBeInTheDocument();
    });
  });

  test('prep mode shows mini recorder and hides brainstorm', async () => {
    searchParamsMock.set('mode', 'prep');
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );
    expect(await screen.findByTestId('audio-recorder')).toBeInTheDocument();
    
    // Brainstorm button should not be visible in prep mode
    expect(screen.queryByLabelText('brainstorm.title')).not.toBeInTheDocument();
    expect(screen.queryByTestId('brainstorm')).not.toBeInTheDocument();
  });

  test('raw mode renders the engine scratch workspace without recorder or brainstorm', async () => {

    searchParamsMock.set('mode', 'raw');
    render(<TestProviders><SermonPage /></TestProviders>);
    expect(await screen.findByTestId('engine-scratch-workspace')).toBeInTheDocument();
    expect(screen.queryByTestId('audio-recorder')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('brainstorm.title')).not.toBeInTheDocument();
    const props = jest.mocked(EngineScratchWorkspace).mock.calls.at(-1)![0];
    expect(props.sermonId).toBe('abc');
    expect(props.isReadOnly).toBe(false);
    expect(props.onConfirmed).toBeUndefined();
    expect(mockCore.patchCore).not.toHaveBeenCalled();
    expect(DataDocumentProvider).toHaveBeenLastCalledWith(expect.objectContaining({ resource: { collection: 'sermons', id: 'abc' }, options: { slot: 'sermon', readOnlyCopy: true } }), undefined);
  });

  test('preserves the mounted scratch pane while the page displays preparation mode', async () => {

    searchParamsMock.set('mode', 'prep');
    render(<TestProviders><SermonPage /></TestProviders>);
    expect(await screen.findByTestId('sermon-header')).toBeInTheDocument();
    // Dictation works on an engine document: the server stores the thought through the engine.
    expect(screen.getByTestId('audio-recorder')).toBeInTheDocument();
    expect(screen.getByTestId('engine-scratch-workspace')).toBeInTheDocument();
  });

  test.each(['prep', 'classic', 'raw'] as const)(
    'exposes only the selected %s mode while retaining every mounted editor',
    async (mode) => {
      const spiritual = jest.mocked(SpiritualStepContent);
      const outline = jest.mocked(SermonOutline);
      const scratch = jest.mocked(EngineScratchWorkspace);
      const originalSpiritual = spiritual.getMockImplementation()!;
      const originalOutline = outline.getMockImplementation()!;
      const originalScratch = scratch.getMockImplementation()!;
      spiritual.mockImplementation(() => <button type="button">Preparation mode action</button>);
      outline.mockImplementation(() => <button type="button">Classic mode action</button>);
      scratch.mockImplementation(() => <div data-testid="engine-scratch-workspace"><button type="button">Scratch mode action</button></div>);
      const labels = { prep: 'Preparation mode action', classic: 'Classic mode action', raw: 'Scratch mode action' };
      searchParamsMock.set('mode', mode);
      const view = render(<TestProviders><SermonPage /></TestProviders>);
      try {
        expect(await screen.findByRole('button', { name: labels[mode] })).toBeInTheDocument();
        for (const [candidate, label] of Object.entries(labels)) {
          expect(screen.getByText(label)).toBeInTheDocument();
          if (candidate !== mode) expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
        }
      } finally {
        view.unmount();
        spiritual.mockImplementation(originalSpiritual);
        outline.mockImplementation(originalOutline);
        scratch.mockImplementation(originalScratch);
      }
    },
  );

  test('renders the canonical draft with the route identity and ignores confirmation-only metadata changes', () => {

    mockCore.data = { ...mockCore.data!, id: 'stored-id-is-not-the-route', title: 'Unsaved canonical title' };
    mockCore.coreValues = { title: 'Unsaved canonical title', verse: 'Canonical verse' };
    mockCore.confirmed = { ...mockCore.confirmed!, value: { ...mockCore.confirmed!.value!, title: 'Older confirmed title' } };
    const view = render(<TestProviders><SermonPage /></TestProviders>);
    const first = jest.mocked(SermonHeader).mock.calls.at(-1)![0];
    expect(first.sermon.id).toBe('abc');
    expect(first.sermon.title).toBe('Unsaved canonical title');
    expect(first.editor).toMatchObject({ values: mockCore.coreValues, titleForm: mockCore.titleBinding, verseForm: mockCore.verseBinding, isReadOnly: false });
    expect(mockLocalStorage.getItem.mock.calls.some(([key]) => key.startsWith('prep-draft-backup-'))).toBe(false);
    mockCore.confirmed = { ...mockCore.confirmed!, metadata: { ...mockCore.confirmed!.metadata!, revision: 3, operationId: 'own-ack' } };
    view.rerender(<TestProviders><SermonPage /></TestProviders>);
    expect(jest.mocked(SermonHeader).mock.calls.at(-1)![0].sermon).toBe(first.sermon);
    expect(mockCore.patchCore).not.toHaveBeenCalled(); expect(mockCore.patchPreparation).not.toHaveBeenCalled();
  });

  test('sends only the intended preparation field even when the form callback holds an older render', async () => {
searchParamsMock.set('mode', 'prep');
    render(<TestProviders><SermonPage /></TestProviders>);
    const text = jest.mocked(TextContextStepContent).mock.calls.at(-1)![0];
    const thesis = jest.mocked(ThesisStepContent).mock.calls.at(-1)![0];
    const spiritual = jest.mocked(SpiritualStepContent).mock.calls.at(-1)![0];
    const exegetical = jest.mocked(ExegeticalPlanStepContent).mock.calls.at(-1)![0];
    mockCore.preparation = { textContext: { passageSummary: 'Another saved summary', contextNotes: 'Latest sibling' } };
    await text.fields!.passageSummary!.save('My summary');
    await text.fields!.contextNotes!.save('My context');
    await text.fields!.repeatedWords!.save('');
    await text.onToggleReadWholeBookOnce!(false);
    await thesis.fields!.homiletical!.save('My thesis');
    expect(mockCore.thesisFields.homiletical.save).toHaveBeenCalledWith('My thesis');
    await spiritual.savePreparation({ textContext: { contextNotes: 'Stale accidental sibling' }, spiritual: { readAndPrayedConfirmed: true } });
    await exegetical.authorIntentField!.save('My intention');
    await text.fields!.verse!.save('Acts 1');
    expect(mockCore.patchPreparation).not.toHaveBeenCalled();
    expect(mockCore.setPreparationConfirmation).toHaveBeenCalledTimes(2);
    expect(mockCore.setPreparationConfirmation).toHaveBeenCalledWith('readWholeBookOnceConfirmed', false);
    expect(mockCore.setPreparationConfirmation).toHaveBeenCalledWith('readAndPrayedConfirmed', true);
    expect(mockCore.textContextFields.passageSummary.save).toHaveBeenCalledWith('My summary');
    expect(mockCore.textContextFields.contextNotes.save).toHaveBeenCalledWith('My context');
    expect(mockCore.textContextFields.repeatedWords.save).toHaveBeenCalledWith('');
    expect(mockCore.authorIntentField.save).toHaveBeenCalledWith('My intention');
    expect(mockCore.textContextFields.verse.save).toHaveBeenCalledWith('Acts 1');
    expect(mockCore.patchCore).not.toHaveBeenCalled();
  });

  test('on the engine the exegetical plan edits the document, applied to its newest preparation', () => {
searchParamsMock.set('mode', 'prep');
    const editPreparation = jest.fn(async () => undefined);
    mockCore = { ...mockCore, editPreparation } as typeof mockCore;
    render(<TestProviders><SermonPage /></TestProviders>);
    const exegetical = jest.mocked(ExegeticalPlanStepContent).mock.calls.at(-1)![0];
    // No save of its own: a save that ends must never bring an older plan back over newer words.
    expect(exegetical).not.toHaveProperty('onSave');
    exegetical.onEdit(nodes => [...nodes, { id: 'n2', title: 'Added', children: [] }]);

    const [edit] = editPreparation.mock.calls[0] as unknown as [(prep: Preparation) => Preparation];
    // The edit runs on what the document holds when it applies, not on what this render saw.
    expect(edit({ thesis: { homiletical: 'Newer thesis' }, exegeticalPlan: [{ id: 'n1', title: 'Newest words', children: [] }] }))
      .toEqual({
        thesis: { homiletical: 'Newer thesis' },
        exegeticalPlan: [{ id: 'n1', title: 'Newest words', children: [] }, { id: 'n2', title: 'Added', children: [] }],
      });
    expect(mockCore.patchPreparation).not.toHaveBeenCalled();
  });

  test('keeps a deleted dirty document visible but locks core, preparation, dictation and insights', () => {
mockCore.isReadOnly = true;
    mockCore.confirmed = { ...mockCore.confirmed!, value: null, metadata: { ...mockCore.confirmed!.metadata!, deleted: true } };
    render(<TestProviders><SermonPage /></TestProviders>);
    expect(jest.mocked(SermonHeader).mock.calls.at(-1)![0].sermon.title).toBe('Canonical title');
    expect(jest.mocked(SermonHeader).mock.calls.at(-1)![0].editor?.isReadOnly).toBe(true);
    expect(screen.getByTestId('text-context').closest('fieldset')).toBeDisabled();
    expect(screen.getAllByTestId('audio-recorder').every(node => node.dataset.disabled === 'true')).toBe(true);
    expect(screen.getAllByRole('button', { name: 'manualThought.addManual', hidden: true }).every(button => (button as HTMLButtonElement).disabled)).toBe(true);
    expect(screen.queryByTestId('knowledge')).not.toBeInTheDocument();
  });

  test('does not reconstruct an absent document from metadata or legacy query data', () => {
mockCore.data = null; mockCore.loading = false;
    mockCore.confirmed = { ...mockCore.confirmed!, value: null, metadata: { ...mockCore.confirmed!.metadata!, deleted: true } };
    render(<TestProviders><SermonPage /></TestProviders>);
    expect(screen.queryByTestId('sermon-header')).not.toBeInTheDocument();
    expect(screen.queryByTestId('engine-scratch-workspace')).not.toBeInTheDocument();
    expect(mockCore.patchCore).not.toHaveBeenCalled();
  });

  test.each([false, true])('Sort publishes the shared mode and can return with existing thoughts=%s', async (hasThoughts) => {
    mockCore.data = { ...mockCore.data!,
      scratch: [{ id: 'scratch-note', text: 'Keep the scratch source', createdAt: '2026-11-02' }],
      thoughts: hasThoughts ? [{ id: 'existing-thought', text: 'Keep the thought', tags: [], date: '2026-11-02' }] : [],
    };
    searchParamsMock = new URLSearchParams('mode=classic&qa=keep-query');
    const { rerender } = render(<TestProviders><SermonPage /></TestProviders>);
    const rawPane = () => screen.getByTestId('engine-scratch-workspace').parentElement;
    expect(rawPane()).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(await screen.findByRole('button', { name: 'sermon.materialEmpty.sortAtoms' }));

    // The address is the contract shared with the real header, reload and browser history.
    await waitFor(() => expect(routerMock.push).toHaveBeenCalledWith(
      '/sermons/abc?mode=raw&qa=keep-query', { scroll: false },
    ));
    expect(routerMock.push).toHaveBeenCalledTimes(1);
    const [destination] = routerMock.push.mock.calls[0];
    searchParamsMock = new URL(destination, 'http://localhost').searchParams;
    rerender(<TestProviders><SermonPage /></TestProviders>);
    await waitFor(() => expect(rawPane()).not.toHaveAttribute('aria-hidden'));
    expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'raw');

    // Deliver the original address as the router does when the person goes back.
    searchParamsMock = new URLSearchParams('mode=classic&qa=keep-query');
    rerender(<TestProviders><SermonPage /></TestProviders>);
    await waitFor(() => expect(rawPane()).toHaveAttribute('aria-hidden', 'true'));
    expect(mockCore.patchCore).not.toHaveBeenCalled();
    expect(mockCore.patchPreparation).not.toHaveBeenCalled();
  });

  test('initializes mode from URL param when present', async () => {
    searchParamsMock.set('mode', 'prep');
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'prep');
    });
  });

  test('initializes raw mode from URL param when present', async () => {
    searchParamsMock.set('mode', 'raw');
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'raw');
    });
  });

  test('initializes mode from localStorage when URL param is not present', async () => {
    mockLocalStorage.getItem.mockReturnValue('prep');
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'prep');
    });
  });

  test('initializes raw mode from localStorage when URL param is not present', async () => {
    mockLocalStorage.getItem.mockReturnValue('raw');
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'raw');
    });
  });

  test('defaults to classic mode when no URL param or localStorage value', async () => {
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'classic');
    });
  });

  test('syncs mode with URL params on mount', async () => {
    searchParamsMock.set('mode', 'prep');
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'prep');
    });
  });

  test('handles mode changes and persists to localStorage', async () => {
    const { rerender } = render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    // Initial render with no mode
    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'classic');
    });

    // Change mode to prep
    searchParamsMock.set('mode', 'prep');
    rerender(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );
    
    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'prep');
    });
  });

  test('handles deep link to specific prep step', async () => {
    searchParamsMock.set('mode', 'prep');
    searchParamsMock.set('prepStep', 'spiritual');
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    // Should render in prep mode
    expect(await screen.findByTestId('audio-recorder')).toBeInTheDocument();
    expect(screen.queryByTestId('brainstorm')).not.toBeInTheDocument();
  });

  // BUG-20261027-plan-scrolls-back-to-section, its class: the step the address names is scrolled to once — a step
  // finished moves the active one, and that never sends the person back to the address's step.
  test('scrolls to the deep-linked step once, never again when the active step moves', async () => {
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const scrollIntoView = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    searchParamsMock.set('mode', 'prep');
    searchParamsMock.set('prepStep', 'thesis');
    try {
      const { rerender } = render(<TestProviders><SermonPage /></TestProviders>);
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
      mockCore = { ...mockCore, preparation: { ...mockCore.preparation, spiritual: { readAndPrayedConfirmed: true } } } as typeof mockCore;
      rerender(<TestProviders><SermonPage /></TestProviders>);
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  test('handles multiple search params correctly', async () => {
    searchParamsMock.set('mode', 'prep');
    searchParamsMock.set('prepStep', 'exegeticalPlan');
    searchParamsMock.set('otherParam', 'value');

    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'prep');
    });
  });

  test('handles empty search params gracefully', async () => {
    searchParamsMock = new URLSearchParams('');
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'classic');
    });
  });

  test('handles invalid mode values gracefully', async () => {
    searchParamsMock.set('mode', 'invalid');
    render(
      <TestProviders>
        <SermonPage />
      </TestProviders>
    );

    await waitFor(() => {
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('sermon-abc-mode', 'classic');
    });
  });

  /*
   * BUG-20260929-engine-outline-read-only: on an engine document the plan on the sermon page was
   * rendered read-only (pencil did nothing, "Add point" greyed out) because its writer was the
   * legacy one. It now writes through the engine writer and is editable unless the document is.
   */
  it('keeps the page outline editable on an engine document and routes it through the engine writer', async () => {

    searchParamsMock = new URLSearchParams();
    const view = render(<TestProviders><SermonPage /></TestProviders>);
    expect(await screen.findByTestId('outline')).toHaveAttribute('data-engine-writer', 'true');
    const props = jest.mocked(SermonOutline).mock.calls.at(-1)![0];
    expect(props).toMatchObject({ isReadOnly: false });
    expect(props.sermon.id).toBe('abc');
    // The engine writer re-points thoughts itself; the legacy follow-up writers are not handed over.
    expect(props.onOutlinePointDeleted).toBeUndefined();
    expect(props.onOutlineUpdate).toBeUndefined();
    view.unmount();
  });

  /*
   * The plan is edited on the structure page; the sermon page no longer opens the «Редактор структуры» window
   * (owner, 2026-12-07). The stats card keeps its way to that page.
   */
  it('offers no structure editor window: the stats card gets no command to open one', async () => {
    searchParamsMock = new URLSearchParams();
    render(<TestProviders><SermonPage /></TestProviders>);
    await screen.findAllByTestId('stats');

    for (const [props] of jest.mocked(StructureStats).mock.calls) expect(props).not.toHaveProperty('onOpenPlanEditor');
    expect(screen.queryByTestId('plan-editor')).not.toBeInTheDocument();
  });

  it('opens the canonical form and routes direct placement/deletion to the shared document', async () => {

    const thought = { id: 'thought', text: 'Visible thought', tags: [], date: '2026-09-19' };
    mockCore.data = { ...mockCore.data!, thoughts: [thought] };
    searchParamsMock = new URLSearchParams();
    const view = render(<TestProviders><SermonPage /></TestProviders>);
    const list = jest.mocked(ThoughtList).mock.calls.at(-1)![0];
    expect(list.isReadOnly).toBe(false);
    const actions = jest.mocked(useSermonThoughtsDataDocument).mock.results.at(-1)!.value;
    await act(async () => { await list.onThoughtOutlinePointChange!(thought, 'point', 'sub'); });
    expect(actions.setThoughtPlacement).toHaveBeenCalledWith(thought, 'point', 'sub');
    await act(async () => { list.onDelete('thought'); });
    expect(actions.deleteThought).toHaveBeenCalledWith('thought');
    act(() => { list.onEditStart(thought, 0); });
    expect(jest.mocked(EngineThoughtModal).mock.calls.at(-1)![0]).toMatchObject({ sermonId: 'abc', thoughtId: 'thought' });
    act(() => { jest.mocked(EngineThoughtModal).mock.calls.at(-1)![0].onClose(); });
    fireEvent.click(screen.getAllByRole('button', { name: 'manualThought.addManual', hidden: true })[0]);
    expect(jest.mocked(EngineThoughtModal).mock.calls.at(-1)![0]).toMatchObject({ sermonId: 'abc', thoughtId: undefined });
    view.unmount();
  });

  it('stores a voice thought on an engine document without a legacy structure write, then reads the document again', async () => {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
    searchParamsMock = new URLSearchParams();
    const { createAudioThought } = jest.requireMock('@/services/thought.service') as { createAudioThought: jest.Mock };
    const view = render(<TestProviders><SermonPage /></TestProviders>);
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'finish-recording', hidden: true })[0]); });
    await waitFor(() => expect(mockCore.retry).toHaveBeenCalled());
    expect(createAudioThought).toHaveBeenCalledWith(expect.any(Blob), 'abc', 0, 3, undefined, undefined, { id: expect.any(String) });
    expect(mockEngineWriter.updateStructure).not.toHaveBeenCalled();
    view.unmount();
  });
});
