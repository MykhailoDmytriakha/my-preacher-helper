import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';

import { POINT_KIND, SUBPOINT_KIND, pointListId, subPointListId } from '@/(pages)/(private)/sermons/[id]/structure/outlineMover';
import StructurePage from '@/(pages)/(private)/sermons/[id]/structure/page';
import { thoughtLaneId } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import { useSermonStructureData } from '@/hooks/useSermonStructureData';
import type { MoverCarried, MoverPlace } from '@/mover/react';
import { sortSubPointsByPosition } from '@/utils/subPoints';
import { getExportContent } from '@/utils/exportContent';
import { mergeOutline } from '@/utils/mergeOutline';
import { placeOutlineSubpoint } from '@/utils/outlineDnd';
import { outlineOrEmpty } from '@/utils/scratchPlacement';
import { skippedWrite } from '@/utils/recoverableWrite';
import type { OutlineInputSequence } from '@/utils/outlineCapture';
import type { AddOutlinePoint } from '@/components/column/types';
import type { DocumentData, Json } from '@/data-engine/types';
import { toast } from 'sonner';
import { createMockSermon, createMockThought, createMockItem, createMockSermonPoint } from '@test-utils/structure-test-utils';

jest.mock('@/hooks/useSermonStructureData');
const mockEngineWriter = {
  updateStructure: jest.fn().mockResolvedValue({}),
  updateThought: jest.fn(async (_id: string, thought: unknown) => thought),
  setThoughtLocks: jest.fn<Promise<void>, [readonly { id: string; date: string }[], boolean]>().mockResolvedValue(undefined),
  deleteThought: jest.fn().mockResolvedValue(undefined),
  updateSermonOutline: jest.fn().mockResolvedValue(null),
};
let mockEngineDocumentData: Record<string, unknown> | null = null;
let mockReadOnly = false;
let mockOutlineRefusal: string | undefined;
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  DataDocumentProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useDataEngine: () => ({ owner: 'user-1', browser: null, error: null }),
  useOpenDocumentAnswerScopes: () => [],
}));
jest.mock('@/data-engine/DataSyncStatus', () => ({ DataSyncStatus: () => <div data-testid="engine-sync-status" /> }));
jest.mock('@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter', () => ({
  useEngineStructureWriter: (id: string, owner: string) => ({
    recovery: jest.requireActual('@/components/plan-editor/useOutlineConflict').useOutlineConflict(owner, id),
    writer: mockEngineWriter, document: {
    data: mockEngineDocumentData, loading: false, error: null, readOnly: mockReadOnly,
    status: mockOutlineRefusal ? { phase: 'refused', refusalCode: mockOutlineRefusal, canAcceptRemote: true } : null,
    retry: jest.fn(async () => undefined), keepLocal: jest.fn(), acceptRemote: jest.fn(),
  } }),
}));
// Every write the page makes goes through the engine writer; these are its recording functions.
const updateStructure = mockEngineWriter.updateStructure;
const updateThought = mockEngineWriter.updateThought;
const setThoughtLocks = mockEngineWriter.setThoughtLocks;
const deleteThought = mockEngineWriter.deleteThought;
const updateSermonOutline = mockEngineWriter.updateSermonOutline;
jest.mock('@/utils/exportContent', () => ({
  getExportContent: jest.fn().mockResolvedValue('exported'),
}));

const pushSpy = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushSpy, prefetch: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => ({ get: jest.fn(() => null) }),
  usePathname: jest.fn().mockReturnValue('/sermons/sermon-1/structure'),
  useParams: jest.fn(() => ({ id: 'sermon-1' })),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (options?.defaultValue) return options.defaultValue as string;
      // A sentence naming a thought carries its text, as the real one does.
      if (key === 'structure.followUpMoveNotSaved') return `${key}: ${options?.text} to ${options?.place}`;
      if (typeof options?.text === 'string') return `${key}: ${options.text}`;
      if (['structure.movePointNestUnder', 'structure.movePointNested'].includes(key)) return `${key}: ${options?.point}`;
      if (key === 'structure.moveSubPointPromoted') return `${key}: ${options?.section}`;
      return key;
    },
  }),
}));

jest.mock('sonner', () => ({
  toast: { success: jest.fn(() => 'toast-success'), error: jest.fn(), loading: jest.fn(), message: jest.fn(() => 'toast-message'), info: jest.fn(), dismiss: jest.fn() },
}));

const focusModeState: { focusedColumn: string | null } = { focusedColumn: 'introduction' };
const handleAiSortSpy = jest.fn();
let autoTriggerAiSort = false;
let autoTriggerPointLock = true;
let autoTriggerThoughtLock = false;
let autoTriggerSubPointDelete = false;
let suppressAutomaticColumnHandlers = false;
let addOutlinePointHandler: AddOutlinePoint | null = null;
let movePointHandler: ((pointId: string) => void) | undefined;
let togglePointLockHandler: ((pointId: string, isLocked: boolean) => void) | undefined;
let moveSubPointHandler: ((subPointId: string) => void) | undefined;
let deletedPointHandler: ((pointId: string, columnId: string) => void) | undefined;
// An AI sorting review holds the board in most of these tests; the «Переместить…» tests switch it off.
let mockAiReviewPending = true;
const mockPlacementCaptured = jest.fn();
const mockThoughtPlace = jest.fn((): Promise<void> | ReturnType<typeof skippedWrite> => Promise.resolve());
const mockAmbiguousPlace = jest.fn((): Promise<void> | ReturnType<typeof skippedWrite> => Promise.resolve());

// The thought the board reports in the hand; `null` — nothing is carried (the tests of points carried by hand).
let mockCarriedThoughtId: string | null = 't1';
// What the page gives its board: the tests of points carried by hand let things go through it themselves.
type MockBoardProps = {
  onPlace: (carried: MoverCarried, place: MoverPlace) => void;
  onLift?: (carried: MoverCarried) => void;
  onEnd?: (carried: MoverCarried, placed: boolean) => void;
};
let mockBoard: MockBoardProps | null = null;
let mockAutoPlaceThought = true;
let mockUseRealCarry = false;
// What the page gives each column, by section.
let mockColumnProps: Record<string, any> = {};
// The tag catalogue of the page's own data hook, in the tests that run it for real.
const mockTags = { allTags: [], error: null };
jest.mock('@/hooks/useTags', () => ({ useTags: () => mockTags }));
// The sketch command's writer is the «Наброски» board's own hook; its tests are in structure.sketchMove.test.tsx.
jest.mock('@/(pages)/(private)/sermons/[id]/hooks/useScratchDataDocument', () => ({
  useScratchDataDocument: () => ({ placeScratchNotes: jest.fn(() => Promise.resolve()) }),
}));

// The board lets a thought go at another place once, as a hand would: the page hands the release to its hook.
jest.mock('@/mover/react', () => ({
  ...jest.requireActual('@/mover/react'),
  MoverBoard: (props: React.ComponentProps<typeof import('@/mover/react')['MoverBoard']>) => {
    const { children, onPlace, onLift, onEnd } = props;
    mockBoard = { onPlace, onLift, onEnd };
    const placed = React.useRef(false);
    React.useEffect(() => {
      if (placed.current || !mockAutoPlaceThought) return;
      placed.current = true;
      onPlace?.({ id: 't1', kind: 'thought', height: 100, home: { container: 'home', previous: null, next: null } },
        { container: 'there', previous: null, next: null });
    }, [onPlace]);
    if (mockUseRealCarry) {
      const { MoverBoard } = jest.requireActual<typeof import('@/mover/react')>('@/mover/react');
      return <MoverBoard {...props} />;
    }
    return <div data-testid="mover-board">{children}</div>;
  },
}));

jest.mock('@/(pages)/(private)/sermons/[id]/structure/hooks/useAiSortingDiff', () => ({
  useAiSortingDiff: () => {
    const highlighted = { t1: { type: 'moved' as const } };
    return {
      handlePlacementCaptured: mockPlacementCaptured,
      highlightedItems: highlighted,
      isDiffModeActive: mockAiReviewPending,
      isSorting: false,
      handleAiSort: handleAiSortSpy,
      handleKeepItem: jest.fn(),
      handleRevertItem: jest.fn(),
      handleKeepAll: jest.fn(),
      handleRevertAll: jest.fn(),
      setHighlightedItems: jest.fn((updater: any) => {
        if (typeof updater === 'function') {
          updater(highlighted);
        }
      }),
      setIsDiffModeActive: jest.fn(),
      setPreSortState: jest.fn(),
    };
  },
}));

jest.mock('@/(pages)/(private)/sermons/[id]/structure/hooks/useFocusMode', () => ({
  useFocusMode: () => {
    const fc = focusModeState.focusedColumn;
    const visible = fc ? [fc] : ['introduction', 'main', 'conclusion'];
    return {
      focusedColumn: fc,
      isFocusMode: visible.length === 1,
      visibleSections: visible,
      isSectionVisible: (id: string) => visible.includes(id),
      toggleSection: jest.fn(),
      soloSection: jest.fn(),
      showAll: jest.fn(),
      handleToggleFocusMode: jest.fn(),
      navigateToSection: jest.fn(),
    };
  },
}));

jest.mock('@/(pages)/(private)/sermons/[id]/structure/hooks/useOutlineStats', () => ({
  useOutlineStats: () => ({ thoughtsPerSermonPoint: {} }),
}));

jest.mock('@/(pages)/(private)/sermons/[id]/structure/hooks/useSermonActions', () => ({
  useSermonActions: () => ({
    editingItem: null,
    addingThoughtToSection: null,
    handleEdit: jest.fn(),
    handleCloseEdit: jest.fn(),
    handleAddThoughtToSection: jest.fn(),
    handleDeleteThought: mockEngineWriter.deleteThought,
  }),
}));

// A thought is in the hand: the board holds still, as while a card was dragged before.
jest.mock('@/(pages)/(private)/sermons/[id]/structure/hooks/useThoughtMover', () => ({
  useThoughtMover: () => ({ carriedThoughtId: mockCarriedThoughtId, onLift: jest.fn(), onEnd: jest.fn(), onPlace: mockThoughtPlace,
    moveToAmbiguous: mockAmbiguousPlace }),
}));

jest.mock('@/components/SortableItem', () => ({
  __esModule: true,
  getCardClassName: jest.fn(() => ''),
  default: () => <div data-testid="sortable-item" />,
}));

jest.mock('@/components/ui/ConfirmModal', () => ({
  __esModule: true,
  default: ({ isOpen, title, description, onConfirm, onClose, confirmText, cancelText }: any) =>
    isOpen ? (
      <div data-testid="confirm-modal">
        <div>{title}</div>
        <div>{description}</div>
        <button onClick={onConfirm}>{confirmText || 'Confirm'}</button>
        <button onClick={onClose}>{cancelText || 'Cancel'}</button>
      </div>
    ) : null,
}));

let mockVoiceOptions: Record<string, any> = {};
jest.mock('@/hooks/useThoughtRecordings', () => ({
  useThoughtRecordings: (options: Record<string, any>) => { mockVoiceOptions = options; return undefined; },
}));

jest.mock('@/components/Column', () => {
  const MockColumn = (props: any) => {
    mockColumnProps[props.id] = props;
    const clickedPointLock = React.useRef(false);
    React.useEffect(() => {
      addOutlinePointHandler = props.onAddOutlinePoint;
      togglePointLockHandler = props.onTogglePointLock;
      movePointHandler = props.onMovePoint;
      moveSubPointHandler = props.onMoveSubPoint;
      deletedPointHandler = props.onOutlinePointDeleted;
      if (suppressAutomaticColumnHandlers) return;
      props.onSwitchPage?.(props.id);
      props.onOutlineUpdate?.({
        introduction: [createMockSermonPoint({ id: 'op-1', text: 'Point 1' })],
        main: [],
        conclusion: [],
      });
      if (autoTriggerSubPointDelete) props.onSubPointDeleted?.('op-1', 'sp-1', props.id);
      else props.onOutlinePointDeleted?.('op-1', props.id);
      void props.onAddOutlinePoint?.(props.id, 0, 'Inserted point');
      if (autoTriggerPointLock && !clickedPointLock.current) {
        clickedPointLock.current = true;
        void props.onTogglePointLock?.('op-1', true);
      }
      if (autoTriggerThoughtLock) {
        void props.onToggleThoughtLock?.('t1', true);
      }
      if (autoTriggerAiSort) {
        props.onAiSortPoint?.('op-1');
      }
      void props.getExportContent?.('plain', { includeTags: true });
    }, [props]);
    if (mockUseRealCarry) {
      const { default: RealColumn } = jest.requireActual<typeof import('@/components/Column')>('@/components/Column');
      return <RealColumn {...props} />;
    }
    return <div data-testid={`column-${props.id}`} />;
  };

  return {
    __esModule: true,
    default: MockColumn,
  };
});

jest.mock('@/(pages)/(private)/sermons/[id]/structure/components/AmbiguousSection', () => ({
  AmbiguousSection: (props: any) => {
    // Once, like a single click. The delete now asks in an in-app window, and every question
    // re-renders the page: asking on every render would ask forever.
    const asked = React.useRef(false);
    React.useEffect(() => {
      if (asked.current) return;
      asked.current = true;
      props.onDelete?.('amb-1', 'ambiguous');
    }, [props]);
    return <div data-testid="ambiguous-section" />;
  },
}));

/**
 * The writer's `outlinePlacementVersion(shown)` as the engine writer answers it (`savedPlacementVersion`): the version
 * of the saved copy when that copy shows the points of the plan asked about in that order; asked about no plan, the
 * saved copy's version.
 */
const savedCopy = (outline: unknown, revision: number) => {
  const { savedPlacementVersion } = jest.requireActual<typeof import('@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter')>(
    '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter');
  const saved = { value: { outline }, metadata: { generation: 'g', revision } } as unknown as Parameters<typeof savedPlacementVersion>[0];
  return jest.fn((shown?: unknown, scope?: Parameters<typeof savedPlacementVersion>[2]) => savedPlacementVersion(saved, shown as never, scope));
};

describe('StructurePage handlers', () => {
  const boardInput = { apply: expect.any(Function), storeBeforeShowing: true };
  beforeEach(() => {
    jest.clearAllMocks();
    mockReadOnly = false;
    mockOutlineRefusal = undefined;
    focusModeState.focusedColumn = 'introduction';
    autoTriggerAiSort = false;
    autoTriggerPointLock = true;
    autoTriggerThoughtLock = false;
    autoTriggerSubPointDelete = false;
    suppressAutomaticColumnHandlers = false;
    addOutlinePointHandler = null;
    movePointHandler = undefined;
    togglePointLockHandler = undefined;
    moveSubPointHandler = undefined;
    deletedPointHandler = undefined;
    mockAiReviewPending = true;
    mockCarriedThoughtId = 't1';
    mockAutoPlaceThought = true;
    mockUseRealCarry = false;
    mockBoard = null;
    mockColumnProps = {};
    localStorage.clear();
  });

  it('executes key handlers for navigation, outline, delete, and drag-end flows', async () => {
    let sermonState = createMockSermon({
      id: 'sermon-1',
      thoughts: [
        createMockThought({ id: 't1', text: 'Intro', tags: ['Introduction'], outlinePointId: 'op-1' }),
        createMockThought({ id: 'amb-1', text: '**Ambiguous**', tags: [] }),
      ],
      structure: {
        introduction: ['t1'],
        main: [],
        conclusion: [],
        ambiguous: ['amb-1'],
      },
      outline: {
        introduction: [createMockSermonPoint({ id: 'op-1', text: 'Point 1' })],
        main: [],
        conclusion: [],
      },
    });

    let containersState: Record<string, any[]> = {
      introduction: [createMockItem({ id: 't1', content: 'Intro', outlinePointId: 'op-1' })],
      main: [],
      conclusion: [],
      ambiguous: [createMockItem({ id: 'amb-1', content: 'Ambiguous' })],
    };

    const setSermon = jest.fn((updater: any) => {
      sermonState = typeof updater === 'function' ? updater(sermonState) : updater;
    });
    const setContainers = jest.fn((updater: any) => {
      containersState = typeof updater === 'function' ? updater(containersState) : updater;
    });

    (useSermonStructureData as jest.Mock).mockReturnValue({
      sermon: sermonState,
      setSermon,
      containers: containersState,
      setContainers,
      outlinePoints: sermonState.outline,
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' },
      allowedTags: [],
      loading: false,
      error: null,
      isAmbiguousVisible: true,
      setIsAmbiguousVisible: jest.fn(),
      syncFromEngine: jest.fn(),
      retry: jest.fn(),
    });

    render(<StructurePage />);

    // The ambiguous thought is only deleted after the person says yes in the app's own window.
    const question = await screen.findByTestId('confirm-modal');
    expect(question).toHaveTextContent('sermon.deleteThoughtConfirm: Ambiguous');
    expect(deleteThought).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole('button', { name: 'common.delete' }));

    await waitFor(() => {
      expect(pushSpy).toHaveBeenCalled();
      expect(deleteThought).toHaveBeenCalledWith('sermon-1', expect.objectContaining({ id: 'amb-1', text: '**Ambiguous**' }));
      expect(setThoughtLocks).toHaveBeenCalled();
      expect(updateSermonOutline).toHaveBeenCalled();
      expect(getExportContent).toHaveBeenCalled();
    });
    // A thought let go at another place goes to the hook; once it is accepted, the AI review hears of it.
    expect(mockThoughtPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', kind: 'thought' }), { container: 'there', previous: null, next: null }, true);
    await waitFor(() => expect(mockPlacementCaptured).toHaveBeenCalledWith('t1', expect.any(Object)));
  });

  it('reads the document again for a dictated thought and writes nothing itself: the server has put it in its place', async () => {
    suppressAutomaticColumnHandlers = true;
    render(<StructurePage />);
    await waitFor(() => expect(mockVoiceOptions.sermonId).toBe('sermon-1'));
    updateStructure.mockClear();
    await act(async () => { await mockVoiceOptions.onThought({ id: 'audio-1' }, 'main'); });
    expect(updateStructure).not.toHaveBeenCalled();
  });

  it.each(['drop', 'button'])('tells the AI review nothing of a skipped %s', async input => {
    suppressAutomaticColumnHandlers = true;
    mockAutoPlaceThought = input === 'drop';
    const placement = input === 'drop' ? mockThoughtPlace : mockAmbiguousPlace;
    placement.mockReturnValueOnce(skippedWrite());
    const sermon = createMockSermon({ id: 'sermon-1', thoughts: [createMockThought({ id: 't1', text: 'Intro', tags: ['Introduction'] })],
      structure: { introduction: ['t1'], main: [], conclusion: [], ambiguous: [] } });
    (useSermonStructureData as jest.Mock).mockReturnValue({
      sermon, setSermon: jest.fn(), containers: { introduction: [createMockItem({ id: 't1', content: 'Intro' })], main: [], conclusion: [], ambiguous: [] },
      setContainers: jest.fn(), outlinePoints: { introduction: [], main: [], conclusion: [] },
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' }, allowedTags: [], loading: false, error: null,
      isAmbiguousVisible: true, setIsAmbiguousVisible: jest.fn(), syncFromEngine: jest.fn(), retry: jest.fn(),
    });

    render(<StructurePage />);

    if (input === 'button') {
      act(() => mockColumnProps.introduction.onMoveToAmbiguous('t1', 'introduction'));
      expect(placement).toHaveBeenCalledWith('t1', 'introduction', true);
    }
    await waitFor(() => expect(placement).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(mockPlacementCaptured).not.toHaveBeenCalled();
  });

  it('routes AI sorting to the selected outline point in focus mode', async () => {
    autoTriggerAiSort = true;

    const sermon = createMockSermon({
      id: 'sermon-1',
      thoughts: [
        createMockThought({ id: 't1', text: 'Locked intro', tags: ['Introduction'], outlinePointId: 'op-1', isLocked: true }),
      ],
      structure: {
        introduction: ['t1'],
        main: [],
        conclusion: [],
        ambiguous: [],
      },
      outline: {
        introduction: [createMockSermonPoint({ id: 'op-1', text: 'Point 1' })],
        main: [],
        conclusion: [],
      },
    });

    (useSermonStructureData as jest.Mock).mockReturnValue({
      sermon,
      setSermon: jest.fn(),
      containers: {
        introduction: [createMockItem({ id: 't1', content: 'Locked intro', outlinePointId: 'op-1', isLocked: true })],
        main: [],
        conclusion: [],
        ambiguous: [],
      },
      setContainers: jest.fn(),
      outlinePoints: sermon.outline,
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' },
      allowedTags: [],
      loading: false,
      error: null,
      isAmbiguousVisible: true,
      setIsAmbiguousVisible: jest.fn(),
      syncFromEngine: jest.fn(),
      retry: jest.fn(),
    });

    render(<StructurePage />);

    await waitFor(() => {
      expect(handleAiSortSpy).toHaveBeenCalledWith({
        columnId: 'introduction',
        outlinePointId: 'op-1',
      });
    });
    expect(screen.queryByTestId('confirm-modal')).not.toBeInTheDocument();
  });

  it('locks a single thought through the dedicated thought toggle handler', async () => {
    autoTriggerPointLock = false;
    autoTriggerThoughtLock = true;

    const sermon = createMockSermon({
      id: 'sermon-1',
      thoughts: [
        createMockThought({ id: 't1', text: 'Intro thought', tags: ['Introduction'], outlinePointId: 'op-1', isLocked: false }),
      ],
      structure: {
        introduction: ['t1'],
        main: [],
        conclusion: [],
        ambiguous: [],
      },
      outline: {
        introduction: [createMockSermonPoint({ id: 'op-1', text: 'Point 1' })],
        main: [],
        conclusion: [],
      },
    });

    (useSermonStructureData as jest.Mock).mockReturnValue({
      sermon,
      setSermon: jest.fn(),
      containers: {
        introduction: [createMockItem({ id: 't1', content: 'Intro thought', outlinePointId: 'op-1', isLocked: false })],
        main: [],
        conclusion: [],
        ambiguous: [],
      },
      setContainers: jest.fn(),
      outlinePoints: sermon.outline,
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' },
      allowedTags: [],
      loading: false,
      error: null,
      isAmbiguousVisible: true,
      setIsAmbiguousVisible: jest.fn(),
      syncFromEngine: jest.fn(),
      retry: jest.fn(),
    });

    render(<StructurePage />);

    await waitFor(() => {
      expect(setThoughtLocks).toHaveBeenCalledWith([expect.objectContaining({ id: 't1', date: sermon.thoughts[0].date })], true);
      expect(updateThought).not.toHaveBeenCalledWith('sermon-1', expect.objectContaining({ isLocked: true }), expect.anything());
    });

    // A lock write is offline-first (`queued`): the server may still refuse it, so
    // this interaction must not announce that it was saved.
    expect(toast.success).not.toHaveBeenCalledWith('Thought locked');
  });

  it('hands the board the engine document and sends a lock through the engine writer', async () => {
    autoTriggerPointLock = false;
    autoTriggerThoughtLock = true;
    const sermon = createMockSermon({
      id: 'sermon-1',
      thoughts: [createMockThought({ id: 't1', text: 'Intro thought', tags: ['Introduction'], outlinePointId: 'op-1', isLocked: false })],
      structure: { introduction: ['t1'], main: [], conclusion: [], ambiguous: [] },
      outline: { introduction: [createMockSermonPoint({ id: 'op-1', text: 'Point 1' })], main: [], conclusion: [] },
    });
    mockEngineDocumentData = { ...sermon, userId: 'user-1' };
    (useSermonStructureData as jest.Mock).mockReturnValue({
      sermon, setSermon: jest.fn(),
      containers: { introduction: [createMockItem({ id: 't1', content: 'Intro thought', outlinePointId: 'op-1', isLocked: false })], main: [], conclusion: [], ambiguous: [] },
      setContainers: jest.fn(), outlinePoints: sermon.outline,
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' },
      allowedTags: [], loading: false, error: null, isAmbiguousVisible: true, setIsAmbiguousVisible: jest.fn(),
      syncFromEngine: jest.fn(),
      retry: jest.fn(),
    });
    try {
      render(<StructurePage />);
      await waitFor(() => expect(setThoughtLocks).toHaveBeenCalledWith(
        [expect.objectContaining({ id: 't1', date: sermon.thoughts[0].date })], true));
      const engineSource = (useSermonStructureData as jest.Mock).mock.calls.at(-1)![1];
      expect(engineSource.sermon).toEqual(expect.objectContaining({ id: 'sermon-1', userId: 'user-1' }));
      expect(screen.getByTestId('engine-sync-status')).toBeInTheDocument();
    } finally {
      mockEngineDocumentData = null;
    }
  });

  it('locks only the displayed thought identities and keeps current text, placement, and independent locks', async () => {
    const date = '2026-11-08T00:00:00.000Z';
    const first = createMockThought({ id: 't1', date, text: 'Rewritten on the phone' });
    const second = createMockThought({ id: 't2', date, text: 'Another thought', isLocked: true });
    const third = createMockThought({ id: 't3', date, text: 'Untouched thought', isLocked: false });
    const structure = { introduction: ['t1', 't2'], main: ['t3'], conclusion: [], ambiguous: [] };
    let document = createMockSermon({ userId: 'user-1', thoughts: [first, second, third], structure });
    const update = jest.fn(async (updater: (value: DocumentData | null) => DocumentData | null) => {
      document = updater(document as unknown as DocumentData) as unknown as typeof document;
    });
    const { createEngineStructureWriter } = jest.requireActual<typeof import('@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter')>(
      '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter');
    const writer = createEngineStructureWriter({ update }, 'user-1');

    await writer.setThoughtLocks([{ id: first.id, date }, { id: second.id, date }], true);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(expect.any(Function), { action: { kind: 'thought-lock', rowIds: ['t1', 't2'] } });
    expect(document.thoughts).toEqual([{ ...first, isLocked: true }, second, third]);
    expect(document.structure).toEqual(structure);

    await expect(writer.setThoughtLocks([{ id: 't1', date: 'replaced' }, { id: 't3', date }], true)).rejects.toThrow();
    expect(document.thoughts).toEqual([{ ...first, isLocked: true }, second, third]);
  });

  it('clears sub-point ids when an outline point is deleted', async () => {
    let sermonState = createMockSermon({
      id: 'sermon-1',
      thoughts: [
        createMockThought({ id: 't1', text: 'Intro', tags: ['Introduction'], outlinePointId: 'op-1', subPointId: 'sp-1' }),
      ],
      structure: {
        introduction: ['t1'],
        main: [],
        conclusion: [],
        ambiguous: [],
      },
      outline: {
        introduction: [createMockSermonPoint({ id: 'op-1', text: 'Point 1' })],
        main: [],
        conclusion: [],
      },
    });

    let containersState: Record<string, any[]> = {
      introduction: [createMockItem({ id: 't1', content: 'Intro', outlinePointId: 'op-1', subPointId: 'sp-1' })],
      main: [],
      conclusion: [],
      ambiguous: [],
    };

    const setSermon = jest.fn((updater: any) => {
      sermonState = typeof updater === 'function' ? updater(sermonState) : updater;
    });
    const setContainers = jest.fn((updater: any) => {
      containersState = typeof updater === 'function' ? updater(containersState) : updater;
    });

    (useSermonStructureData as jest.Mock).mockReturnValue({
      sermon: sermonState,
      setSermon,
      containers: containersState,
      setContainers,
      outlinePoints: sermonState.outline,
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' },
      allowedTags: [],
      loading: false,
      error: null,
      isAmbiguousVisible: true,
      setIsAmbiguousVisible: jest.fn(),
      syncFromEngine: jest.fn(),
      retry: jest.fn(),
    });

    render(<StructurePage />);

    await waitFor(() => {
      expect(sermonState.thoughts[0]).toMatchObject({ id: 't1', text: 'Intro', outlinePointId: undefined, subPointId: null });
      expect(containersState.introduction[0]).toMatchObject({ id: 't1', outlinePointId: undefined, subPointId: null });
    });
  });

  it('clears sub-point ids when a sub-point is deleted', async () => {
    autoTriggerSubPointDelete = true;

    let sermonState = createMockSermon({
      id: 'sermon-1',
      thoughts: [
        createMockThought({ id: 't1', text: 'Intro', tags: ['Introduction'], outlinePointId: 'op-1', subPointId: 'sp-1' }),
      ],
      structure: {
        introduction: ['t1'],
        main: [],
        conclusion: [],
        ambiguous: [],
      },
      outline: {
        introduction: [createMockSermonPoint({ id: 'op-1', text: 'Point 1', subPoints: [{ id: 'sp-1', text: 'Sub-point', position: 1000 }] })],
        main: [],
        conclusion: [],
      },
    });

    let containersState: Record<string, any[]> = {
      introduction: [createMockItem({ id: 't1', content: 'Intro', outlinePointId: 'op-1', subPointId: 'sp-1' })],
      main: [],
      conclusion: [],
      ambiguous: [],
    };

    const setSermon = jest.fn((updater: any) => {
      sermonState = typeof updater === 'function' ? updater(sermonState) : updater;
    });
    const setContainers = jest.fn((updater: any) => {
      containersState = typeof updater === 'function' ? updater(containersState) : updater;
    });

    (useSermonStructureData as jest.Mock).mockReturnValue({
      sermon: sermonState,
      setSermon,
      containers: containersState,
      setContainers,
      outlinePoints: sermonState.outline,
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' },
      allowedTags: [],
      loading: false,
      error: null,
      isAmbiguousVisible: true,
      setIsAmbiguousVisible: jest.fn(),
      syncFromEngine: jest.fn(),
      retry: jest.fn(),
    });

    render(<StructurePage />);

    await waitFor(() => {
      expect(sermonState.thoughts[0]).toMatchObject({ id: 't1', text: 'Intro', outlinePointId: 'op-1', subPointId: null });
      expect(containersState.introduction[0]).toMatchObject({ id: 't1', outlinePointId: 'op-1', subPointId: null });
    });
  });

  it('submits the point locks in one write and leaves the displayed copy intact on failure', async () => {
    const date = '2026-11-08T00:00:00.000Z';
    const first = createMockThought({ id: 't1', date, text: 'Intro 1', outlinePointId: 'op-1' });
    const second = createMockThought({ id: 't2', date, text: 'Intro 2', outlinePointId: 'op-1', isLocked: true });
    const sermon = createMockSermon({
      id: 'sermon-1', thoughts: [first, second],
      structure: { introduction: ['t1', 't2'], main: [], conclusion: [], ambiguous: [] },
      outline: { introduction: [createMockSermonPoint({ id: 'op-1', text: 'Point 1' })], main: [], conclusion: [] },
    });
    const containers = { introduction: [createMockItem({ id: 't1' }), createMockItem({ id: 't2', isLocked: true })],
      main: [], conclusion: [], ambiguous: [] };
    setThoughtLocks.mockRejectedValueOnce(new Error('lock failed'));
    (useSermonStructureData as jest.Mock).mockReturnValue({
      sermon, containers, outlinePoints: sermon.outline, setSermon: jest.fn(), setContainers: jest.fn(),
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' }, allowedTags: [],
      loading: false, error: null, isAmbiguousVisible: true, setIsAmbiguousVisible: jest.fn(),
      syncFromEngine: jest.fn(), retry: jest.fn(),
    });

    render(<StructurePage />);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save thought.'));
    expect(setThoughtLocks.mock.calls[0]).toEqual([[first, second], true]);
    expect(setThoughtLocks).toHaveBeenCalledTimes(1);
    expect(sermon.thoughts.map(thought => Boolean(thought.isLocked))).toEqual([false, true]);
  });

  describe('the «Переместить…» command of a point', () => {
    const date = '2026-12-07T00:00:00.000Z';
    const outline = {
      introduction: [createMockSermonPoint({ id: 'welcome', text: 'Welcome' })],
      main: [createMockSermonPoint({ id: 'grace', text: 'Grace' }), createMockSermonPoint({ id: 'faith', text: 'Faith' })],
      conclusion: [],
    };
    // «grace» is locked: its only thought is locked. «welcome» holds an open thought.
    const thoughts = [
      createMockThought({ id: 't1', date, text: 'Opening words', outlinePointId: 'welcome' }),
      createMockThought({ id: 't2', date, text: 'Grace words', outlinePointId: 'grace', isLocked: true }),
    ];
    const version = { generation: 'g', observedRevision: 7 };
    /** What the board draws: the engine's sermon, as the page's data hook hands it over. */
    const draw = (plan: typeof outline, list = thoughts) => {
      const sermon = createMockSermon({ id: 'sermon-1', thoughts: list, outline: plan,
        structure: { introduction: ['t1'], main: ['t2'], conclusion: [], ambiguous: [] } });
      (useSermonStructureData as jest.Mock).mockReturnValue({
        sermon, containers: { introduction: [createMockItem({ id: 't1' })], main: [createMockItem({ id: 't2', isLocked: true })], conclusion: [], ambiguous: [] },
        outlinePoints: plan, setSermon: jest.fn(), setContainers: jest.fn(),
        requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' }, allowedTags: [],
        loading: false, error: null, isAmbiguousVisible: true, setIsAmbiguousVisible: jest.fn(), syncFromEngine: jest.fn(), retry: jest.fn(),
      });
    };
    const openPage = (aiReviewPending = false) => {
      suppressAutomaticColumnHandlers = true;
      mockAiReviewPending = aiReviewPending;
      focusModeState.focusedColumn = null;
      draw(outline);
      // The engine writer of the page also runs the commands of the whole plan; without it their menu is not drawn.
      Object.assign(mockEngineWriter, { outlinePlacementVersion: jest.fn(() => version), changeOutlinePlan: (mockEngineWriter as { changeOutlinePlan?: unknown }).changeOutlinePlan ?? jest.fn() });
      return render(<StructurePage />);
    };
    const pointPlacesInMain = () => within(within(screen.getByRole('region', { name: 'structure.mainPart' })).getAllByRole('list')[0]).getAllByRole('button');
    afterEach(() => {
      delete (mockEngineWriter as { outlinePlacementVersion?: unknown }).outlinePlacementVersion;
      delete (mockEngineWriter as { changeOutlinePlan?: unknown }).changeOutlinePlan;
    });

    it('carries the point to the chosen place of another section in one write that names the point and the plan it left', async () => {
      openPage();
      await waitFor(() => expect(movePointHandler).toBeDefined());
      act(() => movePointHandler!('welcome'));

      const main = pointPlacesInMain();
      // «To the beginning», «after Grace», «after Faith».
      expect(main).toHaveLength(3);
      fireEvent.click(main[1]);

      const between = { ...outline, introduction: [], main: [outline.main[0], outline.introduction[0], outline.main[1]] };
      expect(updateSermonOutline).toHaveBeenCalledTimes(1);
      expect(updateSermonOutline).toHaveBeenCalledWith('sermon-1', between, outline, undefined, boardInput, { pointId: 'welcome', before: outline, version, onCaptured: expect.any(Function) });
      expect(screen.queryByRole('region', { name: 'structure.mainPart' })).not.toBeInTheDocument();
      // The device captured the move. The person can go back before the server replies.
      await waitFor(() => expect(toast.message).toHaveBeenCalledWith('structure.movePending', expect.objectContaining({ action: expect.objectContaining({ label: 'structure.undo' }) })));
    });

    it('takes the point back to the gap it left when «Отменить» is pressed, and offers no second way back', async () => {
      const page = openPage();
      await waitFor(() => expect(movePointHandler).toBeDefined());
      act(() => movePointHandler!('faith'));
      // «faith» to the beginning of the main part; it stood after «grace».
      fireEvent.click(within(screen.getByRole('region', { name: 'structure.mainPart' })).getAllByRole('button')[0]);
      await waitFor(() => expect(toast.message).toHaveBeenCalledWith('structure.movePending', expect.anything()));
      const offer = (toast.message as jest.Mock).mock.calls[0][1] as { action: { onClick: () => void } };
      // The board redraws from the document: «faith» now stands first.
      const moved = { ...outline, main: [outline.main[1], outline.main[0]] };
      draw(moved);
      page.rerender(<StructurePage />);

      act(() => offer.action.onClick());

      expect(updateSermonOutline).toHaveBeenCalledTimes(2);
      // The way back is the same command, from the plan the board shows now, to the gap the point left.
      expect((updateSermonOutline as jest.Mock).mock.calls[1].slice(0, 3)).toEqual(['sermon-1', outline, moved]);
      expect((updateSermonOutline as jest.Mock).mock.calls[1][5]).toMatchObject({ pointId: 'faith', before: moved });
      await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(2));
      expect((toast.message as jest.Mock).mock.calls[1][1].action).toBeUndefined();
    });

    it.each(['finished', 'failed', 'moved again', 'new neighbour'])('waits for the point recording before undoing its move to another section (%s)', async (result) => {
      mockCarriedThoughtId = null;
      const page = openPage();
      await waitFor(() => expect(movePointHandler).toBeDefined());
      act(() => movePointHandler!('welcome'));
      fireEvent.click(pointPlacesInMain()[1]);
      await waitFor(() => expect(toast.message).toHaveBeenCalledWith('structure.movePending', expect.anything()));
      const offer = (toast.message as jest.Mock).mock.calls[0][1] as { action: { onClick: () => void } };
      const moved = updateSermonOutline.mock.calls[0][1];
      draw(moved);
      page.rerender(<StructurePage />);

      act(() => mockColumnProps.main.onPointRecordingChange?.('welcome', true));
      act(() => offer.action.onClick());

      expect(updateSermonOutline).toHaveBeenCalledTimes(1);
      expect(toast.info).toHaveBeenCalledWith('structure.undoAfterRecording');

      if (result === 'failed') act(() => mockColumnProps.main.onPointRecordingFailure?.('welcome'));
      if (result === 'moved again') {
        draw({ ...moved, main: moved.main.filter((node: { id: string }) => node.id !== 'welcome'), conclusion: [outline.introduction[0]] });
        page.rerender(<StructurePage />);
      }
      const newNeighbour = createMockSermonPoint({ id: 'new', text: 'New point' });
      const withNeighbour = { ...moved, main: [moved.main[0], newNeighbour, ...moved.main.slice(1)] };
      if (result === 'new neighbour') {
        draw(withNeighbour);
        page.rerender(<StructurePage />);
      }
      act(() => mockColumnProps.main.onPointRecordingChange?.('welcome', false));
      if (result === 'failed' || result === 'moved again') {
        await waitFor(() => expect(toast.info).toHaveBeenCalledWith(result === 'failed'
          ? 'structure.undoStoppedByFailedRecording' : 'structure.movePointNoWayBack'));
        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
      } else {
        await waitFor(() => expect(updateSermonOutline).toHaveBeenCalledTimes(2));
        const restored = result === 'finished' ? outline : { ...outline, main: [outline.main[0], newNeighbour, outline.main[1]] };
        expect(updateSermonOutline.mock.calls[1].slice(0, 3)).toEqual(['sermon-1', restored, result === 'finished' ? moved : withNeighbour]);
      }
    });

    it('names the version the board last drew, not a newer saved one it has not shown yet', async () => {
      openPage();
      await waitFor(() => expect(movePointHandler).toBeDefined());
      // A newer copy, with another order of the main part, reaches the device; the board has not redrawn (its plan
      // object is the same), so no saved copy shows the plan on the screen.
      Object.assign(mockEngineWriter, { outlinePlacementVersion: savedCopy({ ...outline, main: [outline.main[1], outline.main[0]] }, 8) });
      act(() => movePointHandler!('faith'));
      fireEvent.click(within(screen.getByRole('region', { name: 'structure.mainPart' })).getAllByRole('button')[0]);

      expect((updateSermonOutline as jest.Mock).mock.calls[0][5]).toMatchObject({ pointId: 'faith', version: { generation: 'g', observedRevision: 7 } });
    });

    // «Переместить…» for a sub-point: the same command one level down. The page owns the window and the write,
    // because a sub-point may leave its point for one in another column.
    describe('the «Переместить…» command of a sub-point', () => {
      const sub = (id: string, text: string, position: number) => ({ id, text, position });
      const nested = {
        introduction: [createMockSermonPoint({ id: 'welcome', text: 'Welcome', subPoints: [sub('hook', 'Hook', 1000), sub('question', 'Question', 2750)] })],
        main: [createMockSermonPoint({ id: 'grace', text: 'Grace', subPoints: [sub('given', 'Given', 1000)] }), createMockSermonPoint({ id: 'faith', text: 'Faith' })],
        conclusion: [],
      };
      beforeEach(() => {
        updateSermonOutline.mockImplementation(async (_id, outline, _before, _collision, sequence?: OutlineInputSequence) => {
          sequence?.subPointMove?.onCaptured?.({
            requestId: 'sub-point-move', kind: 'submitted',
            persistence: Promise.resolve({
              resource: { collection: 'sermons', id: 'sermon-1' },
              metadata: { protocol: 1, generation: 'g', revision: 8, deleted: false },
              value: { outline: outline as Json },
            }),
          });
          return null;
        });
      });
      afterEach(() => { updateSermonOutline.mockReset().mockResolvedValue(null); });
      const openNested = (aiReviewPending = false) => {
        const page = openPage(aiReviewPending);
        draw(nested as unknown as typeof outline);
        page.rerender(<StructurePage />);
        return page;
      };
      const places = (point: string) => within(screen.getByRole('group', { name: point })).queryAllByRole('button');

      it('carries the sub-point under another point in one write that names it, the plan it left and the version drawn', async () => {
        openNested();
        await waitFor(() => expect(moveSubPointHandler).toBeDefined());
        act(() => moveSubPointHandler!('question'));

        // «faith» has no sub-points: one place, «into this point».
        expect(places('Faith').map(button => button.textContent)).toEqual(['structure.moveSubPointIntoPoint']);
        fireEvent.click(places('Faith')[0]);

        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        const [id, after, before, collision, sequence, pointMove] = updateSermonOutline.mock.calls[0];
        expect(id).toBe('sermon-1');
        expect(before).toEqual(nested);
        expect(after.introduction[0].subPoints).toEqual([sub('hook', 'Hook', 1000)]);
        expect(after.main[1].subPoints).toEqual([sub('question', 'Question', 1000)]);
        expect(collision).toBeUndefined();
        expect(sequence.subPointMove).toMatchObject({ pointId: 'question', before, version });
        expect(pointMove).toBeUndefined();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        // It left for another column: the toast says under which point it stands now, and offers the way back.
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('structure.moveSubPointMoved', expect.objectContaining({ action: expect.objectContaining({ label: 'structure.undo' }) })));
      });

      it('takes it back with the same command to the gap it left', async () => {
        const page = openNested();
        await waitFor(() => expect(moveSubPointHandler).toBeDefined());
        act(() => moveSubPointHandler!('question'));
        fireEvent.click(places('Faith')[0]);
        await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
        const moved = updateSermonOutline.mock.calls[0][1];
        draw(moved);
        page.rerender(<StructurePage />);

        act(() => ((toast.success as jest.Mock).mock.calls[0][1] as { action: { onClick: () => void } }).action.onClick());

        expect(updateSermonOutline).toHaveBeenCalledTimes(2);
        const [, back, shown, , sequence] = updateSermonOutline.mock.calls[1];
        expect(shown).toEqual(moved);
        // Back at the very height it had among the point's own thoughts, not merely after «hook».
        expect(back.introduction[0].subPoints).toEqual([sub('hook', 'Hook', 1000), sub('question', 'Question', 2750)]);
        expect(sequence.subPointMove.pointId).toBe('question');
        // The way back offers no second «Отменить».
        await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('structure.moveSubPointMoved', expect.objectContaining({ id: 'toast-message', action: undefined })));
      });

      describe('when the move itself locks the point it goes to', () => {
        // «question» holds only a locked thought; «welcome» also holds an open one, so neither point is locked.
        const pinned = createMockThought({ id: 't3', date, text: 'Pinned', outlinePointId: 'welcome', subPointId: 'question', isLocked: true });
        const drawWith = (page: ReturnType<typeof render>, plan: typeof outline, list: typeof thoughts) => {
          draw(plan);
          const drawn = (useSermonStructureData as jest.Mock)();
          (useSermonStructureData as jest.Mock).mockReturnValue({ ...drawn, sermon: { ...drawn.sermon, thoughts: list } });
          page.rerender(<StructurePage />);
        };
        /** «question» goes to the empty «faith»; the board redraws: the pinned thought alone now locks «faith». */
        const carryPinned = async () => {
          const page = openNested();
          drawWith(page, nested as unknown as typeof outline, [...thoughts, pinned]);
          await waitFor(() => expect(moveSubPointHandler).toBeDefined());
          act(() => moveSubPointHandler!('question'));
          fireEvent.click(places('Faith')[0]);
          await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
          return { page, moved: updateSermonOutline.mock.calls[0][1] as typeof outline, carried: [...thoughts, { ...pinned, outlinePointId: 'faith' }] };
        };
        const undo = () => act(() => ((toast.success as jest.Mock).mock.calls[0][1] as { action: { onClick: () => void } }).action.onClick());

        it('still takes it back: no thought was locked or unlocked since', async () => {
          const { page, moved, carried } = await carryPinned();
          drawWith(page, moved, carried);

          undo();

          expect(updateSermonOutline).toHaveBeenCalledTimes(2);
          expect(toast.info).not.toHaveBeenCalledWith('structure.pointLocked');
        });

        it('does not take it back once the person took the lock off and put it on again: the same thoughts are locked, the lock is deliberate', async () => {
          const { page, moved, carried } = await carryPinned();
          drawWith(page, moved, carried);
          act(() => { togglePointLockHandler!('faith', false); togglePointLockHandler!('faith', true); });

          undo();

          expect(updateSermonOutline).toHaveBeenCalledTimes(1);
          expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
        });

        it('does not take it back once the person locked a thought since', async () => {
          const { page, moved, carried } = await carryPinned();
          drawWith(page, moved, carried.map(item => item.id === 't1' ? { ...item, isLocked: true } : item));

          undo();

          expect(updateSermonOutline).toHaveBeenCalledTimes(1);
          expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
        });
      });

      it('shows the place it stands in as taken, moves it within its own point, and writes nothing when the window is closed', async () => {
        openNested();
        await waitFor(() => expect(moveSubPointHandler).toBeDefined());
        act(() => moveSubPointHandler!('question'));
        expect(places('Welcome').map(button => [(button as HTMLButtonElement).disabled, button.textContent])).toEqual([
          [false, 'structure.movePointToStart'], [true, 'structure.moveSubPointAfterstructure.movePointHere']]);
        fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
        expect(updateSermonOutline).not.toHaveBeenCalled();

        act(() => moveSubPointHandler!('question'));
        fireEvent.click(places('Welcome')[0]);
        const [, after] = updateSermonOutline.mock.calls[0];
        expect(after.introduction[0].subPoints).toEqual([sub('question', 'Question', 500), sub('hook', 'Hook', 1000)]);
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('structure.moveSubPointMovedHere', expect.anything()));
      });

      it('offers no place under a locked point, and opens no window for a sub-point of a locked point', async () => {
        openNested();
        await waitFor(() => expect(moveSubPointHandler).toBeDefined());
        // «grace» is locked: its only thought is locked.
        act(() => moveSubPointHandler!('given'));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        act(() => moveSubPointHandler!('question'));
        expect(places('Grace')).toEqual([]);
        expect(within(screen.getByRole('group', { name: 'Grace' })).getByText('structure.moveSubPointLocked')).toBeInTheDocument();
      });

      it('says that the place it came from is gone, instead of doing nothing', async () => {
        const page = openNested();
        await waitFor(() => expect(moveSubPointHandler).toBeDefined());
        act(() => moveSubPointHandler!('question'));
        fireEvent.click(places('Faith')[0]);
        await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
        // Meanwhile «hook», the neighbour that place was named by, left the plan.
        const moved = updateSermonOutline.mock.calls[0][1];
        draw({ ...moved, introduction: [{ ...moved.introduction[0], subPoints: [] }] });
        page.rerender(<StructurePage />);

        act(() => ((toast.success as jest.Mock).mock.calls[0][1] as { action: { onClick: () => void } }).action.onClick());

        expect(toast.info).toHaveBeenCalledWith('structure.moveSubPointNoWayBack');
        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
      });

      it('does not bring the window back when the plan it was opened for is gone and a plan appears again', async () => {
        const page = openNested();
        await waitFor(() => expect(moveSubPointHandler).toBeDefined());
        act(() => moveSubPointHandler!('question'));
        expect(screen.getByRole('group', { name: 'Faith' })).toBeInTheDocument();

        const drawn = (useSermonStructureData as jest.Mock)();
        (useSermonStructureData as jest.Mock).mockReturnValue({ ...drawn, sermon: { ...drawn.sermon, outline: undefined } });
        page.rerender(<StructurePage />);
        expect(screen.queryByRole('group', { name: 'Faith' })).not.toBeInTheDocument();

        draw(nested as unknown as typeof outline);
        page.rerender(<StructurePage />);
        expect(screen.queryByRole('group', { name: 'Faith' })).not.toBeInTheDocument();
      });

      it('moves nothing under a board an AI review took hold of after the window was opened', async () => {
        const page = openNested();
        await waitFor(() => expect(moveSubPointHandler).toBeDefined());
        act(() => moveSubPointHandler!('question'));
        mockAiReviewPending = true;
        page.rerender(<StructurePage />);

        fireEvent.click(places('Faith')[0]);

        expect(toast.info).toHaveBeenCalledWith('structure.planCommands.boardHeld');
        expect(updateSermonOutline).not.toHaveBeenCalled();
      });

      it('offers no command while an AI sorting review holds the board, and says so when the write is refused', async () => {
        const held = openNested(true);
        await waitFor(() => expect(screen.getByTestId('column-introduction')).toBeInTheDocument());
        expect(moveSubPointHandler).toBeUndefined();
        held.unmount();

        updateSermonOutline.mockRejectedValueOnce(new Error('refused'));
        openNested();
        await waitFor(() => expect(moveSubPointHandler).toBeDefined());
        act(() => moveSubPointHandler!('question'));
        fireEvent.click(places('Faith')[0]);
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save the outline'));
        expect(toast.success).not.toHaveBeenCalled();
      });

      describe('changing levels from the move dialogs', () => {
        const faithWithChildren = {
          ...nested.main[1], subPoints: [sub('first', 'First', 1000), sub('last', 'Last', 4000)],
        };
        const plan = { ...nested, main: [nested.main[0], faithWithChildren] };
        const openLevelChange = () => {
          const page = openNested();
          draw(plan);
          page.rerender(<StructurePage />);
          return page;
        };
        const promotion = (section: string) => within(within(screen.getByRole('region', { name: section }))
          .getByRole('group', { name: 'structure.moveSubPointPromote' }));
        const nesting = (point: string) => within(screen.getByRole('group', { name: `structure.movePointNestUnder: ${point}` }));
        const undoOffer = () => (toast.message as jest.Mock).mock.calls[0][1] as { duration: number; action: { label: string; onClick: () => void } };
        const undo = () => act(() => undoOffer().action.onClick());
        const promoteQuestion = () => {
          act(() => moveSubPointHandler!('question'));
          fireEvent.click(promotion('structure.mainPart').getAllByRole('button')[1]);
        };

        it('offers promotion in every section and writes and undoes it with ordinary plan writes', async () => {
          const page = openLevelChange();
          act(() => moveSubPointHandler!('question'));
          expect(promotion('structure.introduction').getAllByRole('button')).toHaveLength(2);
          expect(promotion('structure.conclusion').getByRole('button', { name: 'structure.moveSubPointPromoteToStart' })).toBeEnabled();
          const main = promotion('structure.mainPart').getAllByRole('button');
          expect(main.map(button => button.textContent)).toEqual([
            'structure.moveSubPointPromoteToStart', 'structure.movePointAfter', 'structure.movePointAfter',
          ]);
          fireEvent.click(main[1]);

          const promoted = {
            ...plan, introduction: [{ ...plan.introduction[0], subPoints: [sub('hook', 'Hook', 1000)] }],
            main: [plan.main[0], { id: 'question', text: 'Question' }, faithWithChildren],
          };
          expect(updateSermonOutline.mock.calls).toEqual([['sermon-1', promoted, plan, undefined, boardInput]]);
          await waitFor(() => expect(toast.message).toHaveBeenCalledWith('structure.movePending', expect.anything()));
          expect(undoOffer()).toMatchObject({ duration: 10_000, action: { label: 'structure.undo' } });
          // An equivalent document redrawn from the engine has new objects.
          draw(JSON.parse(JSON.stringify(promoted)));
          page.rerender(<StructurePage />);
          undo();
          expect(updateSermonOutline.mock.calls).toEqual([['sermon-1', promoted, plan, undefined, boardInput], ['sermon-1', plan, promoted, undefined, boardInput]]);
          await waitFor(() => expect(toast.message).toHaveBeenLastCalledWith('structure.movePending', expect.objectContaining({ action: undefined })));
        });

        it('stops a waiting level Undo if another recording starts and fails before the outline can return', async () => {
          mockCarriedThoughtId = null;
          const page = openLevelChange();
          promoteQuestion();
          await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
          draw(updateSermonOutline.mock.calls[0][1]);
          page.rerender(<StructurePage />);
          act(() => mockColumnProps.main.onPointRecordingChange('faith', true));
          undo();

          expect(updateSermonOutline).toHaveBeenCalledTimes(1);
          expect(toast.info).toHaveBeenCalledWith('structure.undoAfterRecording');
          act(() => {
            mockColumnProps.main.onPointRecordingChange('question', true);
            mockColumnProps.main.onPointRecordingFailure('question');
            mockColumnProps.main.onPointRecordingChange('question', false);
            mockColumnProps.main.onPointRecordingChange('faith', false);
          });

          await waitFor(() => expect(toast.info).toHaveBeenCalledWith('structure.undoStoppedByFailedRecording'));
          expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        });

        it('shows the children before nesting, offers no locked or self destination, and undoes the nest', async () => {
          const page = openLevelChange();
          act(() => movePointHandler!('welcome'));
          expect(screen.queryByRole('group', { name: 'structure.movePointNestUnder: Welcome' })).not.toBeInTheDocument();
          expect(nesting('Grace').getByText('structure.moveSubPointLocked')).toBeInTheDocument();
          expect(nesting('Grace').queryAllByRole('button')).toEqual([]);
          expect(nesting('Faith').getByText('structure.movePointNestChildren')).toBeInTheDocument();
          const places = nesting('Faith').getAllByRole('button');
          expect(places.map(button => button.textContent)).toEqual([
            'structure.movePointToStart', 'structure.moveSubPointAfter', 'structure.moveSubPointAfter',
          ]);
          fireEvent.click(places[1]);

          const moved = { ...plan, introduction: [], main: [plan.main[0], { ...faithWithChildren, subPoints: [
            sub('first', 'First', 1000), sub('welcome', 'Welcome', 1750), sub('hook', 'Hook', 2500),
            sub('question', 'Question', 3250), sub('last', 'Last', 4000),
          ] }] };
          expect(updateSermonOutline.mock.calls).toEqual([['sermon-1', moved, plan, undefined, boardInput]]);
          await waitFor(() => expect(toast.message).toHaveBeenCalledWith('structure.movePending', expect.anything()));
          expect(undoOffer()).toMatchObject({ duration: 10_000, action: { label: 'structure.undo' } });
          draw(moved);
          page.rerender(<StructurePage />);
          undo();
          expect(updateSermonOutline.mock.calls).toEqual([['sermon-1', moved, plan, undefined, boardInput], ['sermon-1', plan, moved, undefined, boardInput]]);
          await waitFor(() => expect(toast.message).toHaveBeenLastCalledWith('structure.movePending', expect.objectContaining({ action: undefined })));
        });

        it('refuses Undo when the outline words changed without moving any node', async () => {
          const page = openLevelChange();
          promoteQuestion();
          await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
          const moved = updateSermonOutline.mock.calls[0][1] as typeof plan;
          draw({ ...moved, main: [{ ...moved.main[0], text: 'Edited while the offer was open' }, ...moved.main.slice(1)] });
          page.rerender(<StructurePage />);
          undo();
          expect(toast.info).toHaveBeenCalledWith('structure.levelChangeNoWayBack');
          expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        });

        it.each(['nesting source', 'nesting destination', 'promotion parent'])('honours a lock on the %s at write time', (lockedNode) => {
          const page = openLevelChange();
          const list = [...thoughts, createMockThought({ id: 't3', date, outlinePointId: 'faith' })].map(item => ({ ...item }));
          draw(plan, list);
          page.rerender(<StructurePage />);
          const promoting = lockedNode === 'promotion parent';
          act(() => promoting ? moveSubPointHandler!('question') : movePointHandler!('welcome'));
          const button = promoting ? promotion('structure.mainPart').getAllByRole('button')[1] : nesting('Faith').getAllByRole('button')[1];
          // The lock changes after the choices were drawn, before the chosen action reads the board.
          list.find(item => item.outlinePointId === (lockedNode === 'nesting destination' ? 'faith' : 'welcome'))!.isLocked = true;
          fireEvent.click(button);
          expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
          expect(updateSermonOutline).not.toHaveBeenCalled();
        });

        it.each([false, true])('checks explicit lock edits when undoing a promotion, with an edit since the command: %s', async (edited) => {
          const page = openLevelChange();
          const pinned = createMockThought({ id: 't3', date, outlinePointId: 'welcome', subPointId: 'question', isLocked: true });
          draw(plan, [...thoughts, pinned]);
          page.rerender(<StructurePage />);
          promoteQuestion();
          await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
          const moved = updateSermonOutline.mock.calls[0][1];
          draw(moved, [...thoughts, { ...pinned, outlinePointId: 'question', subPointId: null }]);
          page.rerender(<StructurePage />);
          if (edited) {
            act(() => { togglePointLockHandler!('question', false); togglePointLockHandler!('question', true); });
          }

          undo();
          if (edited) {
            expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
            expect(updateSermonOutline).toHaveBeenCalledTimes(1);
          } else {
            expect(updateSermonOutline.mock.calls[1]).toEqual(['sermon-1', plan, moved, undefined, boardInput]);
            await waitFor(() => expect(toast.message).toHaveBeenLastCalledWith('structure.movePending', expect.objectContaining({ action: undefined })));
          }
        });

        it('writes neither direction under a review that began while the window or Undo offer was open', async () => {
          const page = openLevelChange();
          act(() => moveSubPointHandler!('question'));
          mockAiReviewPending = true;
          page.rerender(<StructurePage />);
          fireEvent.click(promotion('structure.mainPart').getAllByRole('button')[1]);
          expect(toast.info).toHaveBeenCalledWith('structure.planCommands.boardHeld');
          expect(updateSermonOutline).not.toHaveBeenCalled();

          mockAiReviewPending = false;
          page.rerender(<StructurePage />);
          promoteQuestion();
          await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
          draw(updateSermonOutline.mock.calls[0][1]);
          mockAiReviewPending = true;
          page.rerender(<StructurePage />);
          undo();
          expect(toast.info).toHaveBeenCalledTimes(2);
          expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        });

        it('offers both move commands in focus mode, and neither on the read-only board', () => {
          const page = openLevelChange();
          expect(movePointHandler).toBeDefined();
          expect(moveSubPointHandler).toBeDefined();
          // With one section in focus the commands stand in the rows of the side panel, and they open their windows.
          focusModeState.focusedColumn = 'introduction';
          page.rerender(<StructurePage />);
          expect(movePointHandler).toBeDefined();
          expect(moveSubPointHandler).toBeDefined();
          act(() => movePointHandler!('faith'));
          expect(screen.getByRole('region', { name: 'structure.mainPart' })).toBeInTheDocument();
          fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
          act(() => moveSubPointHandler!('question'));
          expect(screen.getByRole('group', { name: 'Faith' })).toBeInTheDocument();
          fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
          expect(updateSermonOutline).not.toHaveBeenCalled();

          // A copy for reading: no column, no board a hand could carry on, so neither command nor grip.
          focusModeState.focusedColumn = null;
          mockReadOnly = true;
          page.rerender(<StructurePage />);
          expect(screen.getAllByTestId('structure-read-thought').length).toBeGreaterThan(0);
          expect(screen.queryByTestId('column-introduction')).not.toBeInTheDocument();
          expect(screen.queryByTestId('mover-board')).not.toBeInTheDocument();
          expect(document.querySelector('[data-testid^="point-grip-"], [data-mover-container]')).toBeNull();
        });

        it('reports rejected writes in both directions without another Undo offer', async () => {
          const page = openLevelChange();
          updateSermonOutline.mockRejectedValueOnce(new Error('refused'));
          promoteQuestion();
          await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save the outline'));
          expect(toast.message).not.toHaveBeenCalled();

          promoteQuestion();
          await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
          draw(updateSermonOutline.mock.calls[1][1]);
          page.rerender(<StructurePage />);
          updateSermonOutline.mockRejectedValueOnce(new Error('refused'));
          undo();
          await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
          expect(toast.message).toHaveBeenCalledTimes(1);
        });

        it('keeps a result that settles after leaving the board from showing an Undo offer', async () => {
          const page = openLevelChange();
          let resolveWrite!: (value: null) => void;
          updateSermonOutline.mockReturnValueOnce(new Promise<null>(resolve => { resolveWrite = resolve; }));
          promoteQuestion();
          page.unmount();
          await act(async () => { resolveWrite(null); });
          expect(toast.message).not.toHaveBeenCalled();
        });
      });
    });

    describe('«Отменить» after a point was removed', () => {
      const restoreOutlinePoint = jest.fn<Promise<boolean>, [unknown]>();
      // «Удалить снова» goes through the writer's command of the whole plan; it answers with what it took.
      const changeOutlinePlan = jest.fn<Promise<{ removed: { point: { id: string; text: string } }[]; added: unknown[] } | undefined>, [(current: unknown) => unknown]>();
      beforeEach(() => {
        restoreOutlinePoint.mockReset().mockResolvedValue(true);
        changeOutlinePlan.mockReset().mockResolvedValue({ removed: [{ point: outline.introduction[0] }], added: [] });
        Object.assign(mockEngineWriter, { restoreOutlinePoint, changeOutlinePlan });
      });
      afterEach(() => {
        delete (mockEngineWriter as { restoreOutlinePoint?: unknown }).restoreOutlinePoint;
        delete (mockEngineWriter as { changeOutlinePlan?: unknown }).changeOutlinePlan;
      });
      const offered = (call: number) => (toast.message as jest.Mock).mock.calls[call] as [string, { action: { label: string; onClick: () => void } }];
      const withoutWelcome = { ...outline, introduction: [] };
      /** The column has written the removal of «welcome» and tells the page; then the board redraws without it. */
      const removeWelcome = async () => {
        const page = openPage();
        await waitFor(() => expect(deletedPointHandler).toBeDefined());
        act(() => deletedPointHandler!('welcome', 'introduction'));
        return page;
      };
      const redraw = (page: ReturnType<typeof render>, plan: typeof outline) => { draw(plan); page.rerender(<StructurePage />); };

      it('offers the point back with what it held, puts it back in one write, and then offers the removal again', async () => {
        const page = await removeWelcome();
        // Nothing is announced before the board has redrawn without the point.
        expect(toast.message).not.toHaveBeenCalled();
        redraw(page, withoutWelcome);

        expect(offered(0)).toEqual(['structure.pointDeleted', expect.objectContaining({ action: expect.objectContaining({ label: 'structure.undo' }) })]);
        await act(async () => { offered(0)[1].action.onClick(); });

        expect(restoreOutlinePoint).toHaveBeenCalledTimes(1);
        expect(restoreOutlinePoint).toHaveBeenCalledWith({ point: outline.introduction[0], gap: { section: 'introduction', previous: null, next: null },
          thoughts: [{ id: 't1', date: '2026-12-07T00:00:00.000Z', subPointId: null, leftIn: 'introduction' }], sketches: [], reminders: [], planText: {} }, new Set());
        await waitFor(() => expect(offered(1)).toEqual(['structure.pointRestored', expect.objectContaining({ action: expect.objectContaining({ label: 'structure.deletePointAgain' }) })]));

        // The board shows the point again; «Удалить снова» is one edit of the plan as the writer holds it, and it can be undone again.
        redraw(page, outline);
        await act(async () => { offered(1)[1].action.onClick(); });
        expect(changeOutlinePlan).toHaveBeenCalledTimes(1);
        const sermonNow = { outline, thoughts: [{ id: 't1', text: 'T', tags: [], date: '', outlinePointId: 'welcome' }], structure: { introduction: ['t1'], main: [], conclusion: [], ambiguous: [] } };
        expect(changeOutlinePlan.mock.calls[0][0](sermonNow)).toEqual(withoutWelcome);
        // A lock that arrived in the meantime keeps the point: the same command then leaves the plan as it is.
        expect(changeOutlinePlan.mock.calls[0][0]({ ...sermonNow, thoughts: [{ ...sermonNow.thoughts[0], isLocked: true }] })).toEqual(outline);
        expect(updateSermonOutline).not.toHaveBeenCalled();
        await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(3));
        expect(offered(2)[0]).toBe('structure.pointDeleted');
      });

      it('puts nothing back, and removes nothing again, under a board an AI review took hold of', async () => {
        const page = await removeWelcome();
        redraw(page, withoutWelcome);
        await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
        const hold = (held: boolean) => { mockAiReviewPending = held; page.rerender(<StructurePage />); };

        hold(true);
        act(() => offered(0)[1].action.onClick());
        expect(restoreOutlinePoint).not.toHaveBeenCalled();
        expect(toast.info).toHaveBeenCalledWith('structure.planCommands.boardHeld');

        // The review is over: the point goes back, «Удалить снова» is offered — and a new review holds that too.
        hold(false);
        await act(async () => { offered(0)[1].action.onClick(); });
        await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(2));
        hold(true);
        act(() => offered(1)[1].action.onClick());
        expect(changeOutlinePlan).not.toHaveBeenCalled();
      });

      it('announces nothing while the plan still shows the point: the removal was held back', async () => {
        const page = await removeWelcome();
        redraw(page, outline);
        expect(toast.message).not.toHaveBeenCalled();
      });

      it.each([false, true])('withdraws the deletion and Undo when a late lock refuses that removal (same render: %s)', async together => {
        const page = await removeWelcome();
        if (!together) {
          redraw(page, withoutWelcome);
          expect(offered(0)[0]).toBe('structure.pointDeleted');
        }
        mockOutlineRefusal = 'outline-point-locked';
        redraw(page, withoutWelcome);
        expect(screen.getByTestId('engine-sync-status')).toBeInTheDocument();
        if (together) expect(toast.message).not.toHaveBeenCalled();
        else {
          expect(toast.dismiss).toHaveBeenCalledWith('toast-message');
          await act(async () => { offered(0)[1].action.onClick(); });
          expect(restoreOutlinePoint).not.toHaveBeenCalled();
        }
        mockOutlineRefusal = undefined;
        redraw(page, outline);
        expect(toast.message).toHaveBeenCalledTimes(together ? 0 : 1);
      });

      it('takes its offers off the screen when the board is left', async () => {
        const page = await removeWelcome();
        redraw(page, withoutWelcome);
        expect(toast.message).toHaveBeenCalledTimes(1);
        page.unmount();
        expect(toast.dismiss).toHaveBeenCalledWith('toast-message');
      });

      it('says the point is already in the plan when there is nothing to put back', async () => {
        restoreOutlinePoint.mockResolvedValue(false);
        const page = await removeWelcome();
        redraw(page, withoutWelcome);
        await act(async () => { offered(0)[1].action.onClick(); });

        await waitFor(() => expect(toast.info).toHaveBeenCalledWith('structure.pointAlreadyBack'));
        expect(toast.message).toHaveBeenCalledTimes(1);
      });

      it('says so when the point cannot be put back', async () => {
        restoreOutlinePoint.mockRejectedValue(new Error('refused'));
        const page = await removeWelcome();
        redraw(page, withoutWelcome);
        await act(async () => { offered(0)[1].action.onClick(); });

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save the outline'));
      });
    });

    it('says that the place a moved point came from is gone, instead of doing nothing', async () => {
      const page = openPage();
      await waitFor(() => expect(movePointHandler).toBeDefined());
      act(() => movePointHandler!('faith'));
      // «faith» stood after «grace»; it goes to the beginning of the main part.
      fireEvent.click(within(screen.getByRole('region', { name: 'structure.mainPart' })).getAllByRole('button')[0]);
      await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
      const offer = (toast.message as jest.Mock).mock.calls[0][1] as { action: { onClick: () => void } };
      // Meanwhile «grace», the neighbour that place was named by, left the plan.
      draw({ ...outline, main: [outline.main[1]] });
      page.rerender(<StructurePage />);

      act(() => offer.action.onClick());

      expect(toast.info).toHaveBeenCalledWith('structure.movePointNoWayBack');
      expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    });

    it('moves no point under a board an AI review took hold of after the window was opened', async () => {
      const page = openPage();
      await waitFor(() => expect(movePointHandler).toBeDefined());
      act(() => movePointHandler!('welcome'));
      mockAiReviewPending = true;
      page.rerender(<StructurePage />);

      fireEvent.click(within(screen.getByRole('region', { name: 'structure.mainPart' })).getAllByRole('button')[1]);

      expect(toast.info).toHaveBeenCalledWith('structure.planCommands.boardHeld');
      expect(updateSermonOutline).not.toHaveBeenCalled();
    });

    it('offers no command while an AI sorting review holds the board', async () => {
      openPage(true);
      await waitFor(() => expect(screen.getByTestId('column-introduction')).toBeInTheDocument());
      expect(movePointHandler).toBeUndefined();
      // The commands of the whole plan stand in the toolbar and are off too.
      expect(screen.getByRole('button', { name: 'structure.planCommands.menu' })).toBeDisabled();
    });

    it('keeps the commands of the whole plan in the toolbar, ready when nothing holds the board', async () => {
      openPage();
      await waitFor(() => expect(screen.getByTestId('column-introduction')).toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'structure.planCommands.menu' })).toBeEnabled();
    });

    it('shows the place the point stands in as taken and writes nothing when the window is closed', async () => {
      openPage();
      await waitFor(() => expect(movePointHandler).toBeDefined());
      act(() => movePointHandler!('faith'));

      const main = pointPlacesInMain();
      expect(main.map(button => (button as HTMLButtonElement).disabled)).toEqual([false, true]);
      expect(main[1]).toHaveTextContent('structure.movePointHere');
      fireEvent.click(screen.getByRole('button', { name: 'common.close' }));

      expect(screen.queryByRole('region', { name: 'structure.mainPart' })).not.toBeInTheDocument();
      expect(updateSermonOutline).not.toHaveBeenCalled();
    });

    it('opens no window for a locked point', async () => {
      openPage();
      await waitFor(() => expect(movePointHandler).toBeDefined());
      act(() => movePointHandler!('grace'));

      expect(screen.queryByRole('region', { name: 'structure.mainPart' })).not.toBeInTheDocument();
      expect(updateSermonOutline).not.toHaveBeenCalled();
    });

    it('says so when the write is refused', async () => {
      (updateSermonOutline as jest.Mock).mockRejectedValueOnce(new Error('refused'));
      openPage();
      await waitFor(() => expect(movePointHandler).toBeDefined());
      act(() => movePointHandler!('welcome'));
      fireEvent.click(within(screen.getByRole('region', { name: 'structure.conclusion' })).getAllByRole('button')[0]);

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save the outline'));
    });
  });

  // A point or a sub-point let go by hand goes the way of its «Переместить…» command: the same gap of the plan, the
  // same writer. The board runs on the page's own data hook here, as on the real page, so what the columns are given
  // is what the person sees.
  describe('a plan node carried by hand', () => {
    const date = '2026-12-07T00:00:00.000Z';
    const version = { generation: 'g', observedRevision: 7 };
    const welcome = createMockSermonPoint({ id: 'welcome', text: 'Welcome', subPoints: [{ id: 'hook', text: 'Hook', position: 1000 }, { id: 'question', text: 'Question', position: 2750 }] });
    const grace = createMockSermonPoint({ id: 'grace', text: 'Grace', subPoints: [{ id: 'given', text: 'Given', position: 1000 }, { id: 'kept', text: 'Kept', position: 2000 }] });
    const faith = createMockSermonPoint({ id: 'faith', text: 'Faith' });
    const plan = { introduction: [welcome], main: [grace, faith], conclusion: [] as typeof welcome[] };
    // «welcome» holds an open thought; «grace» is locked: its only thought is locked.
    const thoughts = [
      createMockThought({ id: 't1', date, text: 'Opening words', tags: ['Introduction'], outlinePointId: 'welcome' }),
      createMockThought({ id: 't2', date, text: 'Grace words', tags: ['Main Part'], outlinePointId: 'grace', isLocked: true }),
    ];
    const documentOf = (outline: typeof plan, list = thoughts) => ({
      ...createMockSermon({ id: 'sermon-1', userId: 'user-1', thoughts: list, outline,
        structure: { introduction: ['t1'], main: ['t2'], conclusion: [], ambiguous: [] } }),
    });
    /** `drawnVersion`: the version of the plan the board drew; `null` — the board knows none. */
    const openBoard = (document = documentOf(plan), drawnVersion: typeof version | null = version) => {
      suppressAutomaticColumnHandlers = true;
      mockAiReviewPending = false;
      mockCarriedThoughtId = null;
      mockAutoPlaceThought = false;
      focusModeState.focusedColumn = null;
      mockEngineDocumentData = document;
      (useSermonStructureData as jest.Mock).mockImplementation(
        jest.requireActual<typeof import('@/hooks/useSermonStructureData')>('@/hooks/useSermonStructureData').useSermonStructureData);
      Object.assign(mockEngineWriter, { outlinePlacementVersion: drawnVersion ? savedCopy(document.outline, drawnVersion.observedRevision) : jest.fn(() => undefined) });
      return render(<StructurePage />);
    };
    /** A new copy of the document reaches the board. */
    const arrive = (page: ReturnType<typeof render>, outline: typeof plan, list = thoughts) => {
      mockEngineDocumentData = documentOf(outline, list);
      page.rerender(<StructurePage />);
    };
    afterEach(() => {
      (useSermonStructureData as jest.Mock).mockReset();
      mockEngineDocumentData = null;
      updateSermonOutline.mockReset().mockResolvedValue(null);
      delete (mockEngineWriter as { outlinePlacementVersion?: unknown }).outlinePlacementVersion;
    });
    /** The points each column shows, by section. */
    const shown = () => Object.fromEntries(['introduction', 'main', 'conclusion']
      .map(section => [section, (mockColumnProps[section].outlinePoints as { id: string }[]).map(point => point.id)]));
    const itemsOf = (section: string) => (mockColumnProps[section].items as { id: string }[]).map(item => item.id);
    const subPointsShown = (section: string, pointId: string) => [...(mockColumnProps[section].outlinePoints as typeof plan.main)
      .find(point => point.id === pointId)!.subPoints!].sort((a, b) => a.position - b.position).map(sub => sub.id);
    const carried = (id: string, kind = POINT_KIND): MoverCarried => ({ id, kind, height: 120, home: { container: 'home', previous: null, next: null } });
    const lift = (thing: MoverCarried) => act(() => { mockBoard!.onLift?.(thing); });
    /** The hand lets go as the board does: the release is placed, then the carry ends. */
    const letGo = (thing: MoverCarried, place: MoverPlace) => act(() => { mockBoard!.onPlace(thing, place); mockBoard!.onEnd?.(thing, true); });
    const carry = (thing: MoverCarried, place: MoverPlace) => { lift(thing); letGo(thing, place); };
    /** The next write answers only when the test says so. */
    const holdWrite = () => {
      const answer: { resolve?: (value: null) => void; reject?: (error: Error) => void } = {};
      updateSermonOutline.mockImplementationOnce(() => new Promise<null>((resolve, reject) => { answer.resolve = resolve; answer.reject = reject; }));
      return {
        resolve: () => act(async () => { answer.resolve!(null); }),
        reject: () => act(async () => { answer.reject!(new Error('refused')); }),
      };
    };
    const ready = () => waitFor(() => expect(mockColumnProps.main).toBeDefined());

    it.each(['introduction', 'conclusion'] as const)('previews and writes the same sub-point gap with %s missing', async missing => {
      mockUseRealCarry = true;
      const destination = { ...faith, subPoints: [{ id: 'example', text: 'Example', position: 1000 }] };
      const sparse: Partial<typeof plan> = { ...plan, main: [welcome, destination], introduction: [] };
      delete sparse[missing];
      openBoard(documentOf(sparse as typeof plan, []), null);
      const grip = await screen.findByTestId('subpoint-grip-question');
      const lane = (pointId: string) => document.querySelector<HTMLElement>(
        `[data-mover-container="${thoughtLaneId({ section: 'main', pointId, subPointId: null })}"]`,
      )!;
      const position = (element: Element, top: number, height: number) => {
        element.getBoundingClientRect = () => ({ left: 0, top, width: 400, height, right: 400, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
      };
      const home = lane('welcome'), target = lane('faith');
      position(home.closest('[data-mover-band-frame]')!, 0, 200);
      position(target.closest('[data-mover-band-frame]')!, 200, 200);
      position(screen.getByTestId('sub-point-drop-question'), 90, 45);
      const next = screen.getByTestId('sub-point-drop-example');
      position(next, 250, 50);
      const pointer = (type: string, y: number) => Object.assign(
        new MouseEvent(type, { clientX: 66, clientY: y, bubbles: true, buttons: type === 'pointerup' ? 0 : 1 }),
        { pointerId: 1, pointerType: 'mouse' },
      );
      const write = holdWrite();
      act(() => { grip.dispatchEvent(pointer('pointerdown', 100)); });
      act(() => { window.dispatchEvent(pointer('pointermove', 225)); });
      expect(target.querySelector('[data-mover-gap]')?.nextElementSibling).toBe(next);
      act(() => { window.dispatchEvent(pointer('pointerup', 225)); });
      const expected = placeOutlineSubpoint(outlineOrEmpty(sparse as typeof plan), 'question', {
        parentId: 'faith', previous: null, next: 'example',
      });
      expect(updateSermonOutline).toHaveBeenCalledWith('sermon-1', expected, expect.anything(), undefined, expect.anything());
      await write.resolve();
    });

    // The page's own board under real pointer events: the main part holds «welcome» (0–200, its box «question» at
    // 90–135) and «faith» (200–400); the hand keeps 66 px from the blocks' left edge, right of the boundary.
    describe('on the board the page gives the hand', () => {
      const twoPoints: typeof plan = { introduction: [], main: [welcome, faith], conclusion: [] };
      const laneOf = (pointId: string) => document.querySelector<HTMLElement>(
        `[data-mover-container="${thoughtLaneId({ section: 'main', pointId, subPointId: null })}"]`,
      )!;
      const position = (element: Element, top: number, height: number) => {
        element.getBoundingClientRect = () => ({ left: 0, top, width: 400, height, right: 400, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
      };
      const pointer = (type: string, y: number) => Object.assign(
        new MouseEvent(type, { clientX: 66, clientY: y, bubbles: true, buttons: type === 'pointerup' ? 0 : 1 }),
        { pointerId: 1, pointerType: 'mouse' },
      );
      const openRealBoard = async () => {
        mockUseRealCarry = true;
        const page = openBoard(documentOf(twoPoints, []), null);
        const grip = await screen.findByTestId('subpoint-grip-question');
        position(laneOf('welcome').closest('[data-mover-band-frame]')!, 0, 200);
        position(laneOf('faith').closest('[data-mover-band-frame]')!, 200, 200);
        position(screen.getByTestId('sub-point-drop-question'), 90, 45);
        /** Lifts «question» by its grip and holds it over «faith». */
        const carryQuestionOverFaith = () => {
          act(() => { grip.dispatchEvent(pointer('pointerdown', 100)); });
          act(() => { window.dispatchEvent(pointer('pointermove', 225)); });
        };
        return { page, carryQuestionOverFaith };
      };

      it('writes nothing for a sub-point let go inside a point whose title is being edited, where no place is drawn', async () => {
        const { carryQuestionOverFaith } = await openRealBoard();
        fireEvent.click(screen.getByRole('heading', { name: 'Faith' }));
        carryQuestionOverFaith();
        expect(laneOf('faith').querySelector('[data-mover-gap]')).toBeNull();
        act(() => { window.dispatchEvent(pointer('pointerup', 225)); });
        expect(updateSermonOutline).not.toHaveBeenCalled();
      });

      it('puts a carried sub-point back at once when an AI review begins', async () => {
        const { page, carryQuestionOverFaith } = await openRealBoard();
        carryQuestionOverFaith();
        expect(screen.getByTestId('sub-point-drop-question')).not.toBeVisible();
        mockAiReviewPending = true;
        await act(async () => { page.rerender(<StructurePage />); });
        expect(screen.getByTestId('sub-point-drop-question')).toBeVisible();
      });
    });

    describe('a point', () => {
      it('is written once, the way its «Переместить…» command writes it, and stands in its new place before the write is answered, without a word', async () => {
        openBoard();
        await ready();
        expect(shown()).toEqual({ introduction: ['welcome'], main: ['grace', 'faith'], conclusion: [] });
        const write = holdWrite();

        carry(carried('faith'), { container: pointListId('main'), previous: null, next: 'grace' });

        const after = { ...plan, main: [faith, grace] };
        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        expect(updateSermonOutline).toHaveBeenCalledWith('sermon-1', after, plan, undefined, boardInput, { pointId: 'faith', before: plan, version });
        expect(shown().main).toEqual(['faith', 'grace']);
        await write.resolve();
        expect(shown().main).toEqual(['faith', 'grace']);
        expect(toast.success).not.toHaveBeenCalled();
        expect(toast.info).not.toHaveBeenCalled();
        expect(toast.error).not.toHaveBeenCalledWith('Failed to save the outline');
      });

      it('takes its thoughts with it into another section at once', async () => {
        openBoard();
        await ready();
        holdWrite();
        expect(itemsOf('introduction')).toEqual(['t1']);

        carry(carried('welcome'), { container: pointListId('main'), previous: 'grace', next: 'faith' });

        expect(shown()).toEqual({ introduction: [], main: ['grace', 'welcome', 'faith'], conclusion: [] });
        expect(itemsOf('main')).toContain('t1');
        expect(itemsOf('introduction')).not.toContain('t1');
      });

      it('goes back to where the document has it when its write is refused, and says so', async () => {
        openBoard();
        await ready();
        const write = holdWrite();
        carry(carried('faith'), { container: pointListId('main'), previous: null, next: 'grace' });
        expect(shown().main).toEqual(['faith', 'grace']);

        await write.reject();

        expect(toast.error).toHaveBeenCalledWith('Failed to save the outline');
        expect(shown().main).toEqual(['grace', 'faith']);
        expect(toast.success).not.toHaveBeenCalled();
      });

      it('is not written when it is locked: the lock pins its place, and the board says so', async () => {
        openBoard();
        await ready();
        carry(carried('grace'), { container: pointListId('main'), previous: 'faith', next: null });
        expect(updateSermonOutline).not.toHaveBeenCalled();
        expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
        expect(shown().main).toEqual(['grace', 'faith']);
      });

      it('is not written while an AI review holds the board', async () => {
        const page = openBoard();
        await ready();
        mockAiReviewPending = true;
        page.rerender(<StructurePage />);
        carry(carried('faith'), { container: pointListId('main'), previous: null, next: 'grace' });
        expect(updateSermonOutline).not.toHaveBeenCalled();
        expect(toast.info).toHaveBeenCalledWith('structure.planCommands.boardHeld');
        expect(shown().main).toEqual(['grace', 'faith']);
      });

      it('writes nothing and says nothing when let go at its own place', async () => {
        openBoard();
        await ready();
        carry(carried('faith'), { container: pointListId('main'), previous: 'grace', next: null });
        expect(updateSermonOutline).not.toHaveBeenCalled();
        expect(toast.info).not.toHaveBeenCalled();
        expect(shown().main).toEqual(['grace', 'faith']);
      });

      it('is written as an ordinary plan write, as its command is, when the board knows no version of the plan it drew, and is shown at once', async () => {
        // The owner's decision: without a known version a move made by hand is written the way dragging always was here.
        openBoard(documentOf(plan), null);
        await ready();
        holdWrite();
        carry(carried('faith'), { container: pointListId('main'), previous: null, next: 'grace' });
        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        expect(updateSermonOutline).toHaveBeenCalledWith('sermon-1', { ...plan, main: [faith, grace] }, plan, undefined, boardInput, undefined);
        expect(shown().main).toEqual(['faith', 'grace']);
      });

      it('names the second point after an unconfirmed reorder so the server can check its lock', async () => {
        const page = openBoard();
        await ready();
        holdWrite();
        holdWrite();
        const first = { ...plan, main: [faith, grace] };

        carry(carried('faith'), { container: pointListId('main'), previous: null, next: 'grace' });
        // The document on the device holds the first move at once; no saved copy shows it yet.
        arrive(page, first);
        carry(carried('welcome'), { container: pointListId('main'), previous: 'grace', next: null });

        const second = { ...first, introduction: [], main: [faith, grace, welcome] };
        expect(updateSermonOutline).toHaveBeenCalledTimes(2);
        expect(updateSermonOutline.mock.calls[0][5]).toEqual({ pointId: 'faith', before: plan, version });
        expect(updateSermonOutline.mock.calls[1]).toEqual(['sermon-1', second, first, undefined, boardInput,
          { pointId: 'welcome', before: first, version }]);
        expect(shown()).toEqual({ introduction: [], main: ['faith', 'grace', 'welcome'], conclusion: [] });
      });

      it('still names an existing point after adding a different point without the network', async () => {
        const page = openBoard();
        await ready();
        const works = createMockSermonPoint({ id: 'works', text: 'Works' });
        const added = { ...plan, main: [grace, faith, works] };
        arrive(page, added);
        carry(carried('faith'), { container: pointListId('main'), previous: null, next: 'grace' });
        expect(updateSermonOutline.mock.calls[0][5]).toEqual({ pointId: 'faith', before: added, version });
      });

      it('does not name an old revision for a point only just added on this device', async () => {
        const page = openBoard();
        await ready();
        const works = createMockSermonPoint({ id: 'works', text: 'Works' });
        const added = { ...plan, main: [grace, faith, works] };
        arrive(page, added);
        carry(carried('works'), { container: pointListId('main'), previous: null, next: 'grace' });
        expect(updateSermonOutline.mock.calls[0]).toEqual(['sermon-1', { ...added, main: [works, grace, faith] },
          added, undefined, boardInput, undefined]);
      });

      it('names the version the board last drew when the board stood still for the hand while another device changed the plan', async () => {
        const page = openBoard();
        await ready();
        const welcomeInHand = carried('welcome');
        lift(welcomeInHand);
        // Another device turned the main part round; its copy is saved as revision 8. The held board still shows the old order.
        const turned = { ...plan, main: [faith, grace] };
        Object.assign(mockEngineWriter, { outlinePlacementVersion: savedCopy(turned, 8) });
        arrive(page, turned);

        letGo(welcomeInHand, { container: pointListId('main'), previous: 'grace', next: 'faith' });

        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        expect(updateSermonOutline.mock.calls[0][5]).toEqual({ pointId: 'welcome', before: plan, version });
      });

      it('keeps naming the version it last drew from the document after a move shown by hand, for a plan no saved copy shows', async () => {
        openBoard();
        await ready();
        // A newer saved copy of the same plan reaches the device; the board has not drawn it.
        Object.assign(mockEngineWriter, { outlinePlacementVersion: savedCopy(plan, 8) });
        holdWrite();
        holdWrite();

        carry(carried('faith'), { container: pointListId('main'), previous: null, next: 'grace' });
        carry(carried('welcome'), { container: pointListId('main'), previous: 'grace', next: null });

        const first = { ...plan, main: [faith, grace] };
        // The first move starts from a plan the newer copy shows: it names that copy.
        expect(updateSermonOutline.mock.calls[0][5]).toEqual({ pointId: 'faith', before: plan, version: { generation: 'g', observedRevision: 8 } });
        // The second starts from what the hand showed; no saved copy shows it, and the board drew revision 7 last.
        expect(updateSermonOutline.mock.calls[1][5]).toEqual({ pointId: 'welcome', before: first, version });
      });

      it('holds the board while its write is unanswered: a newer copy of the document is painted once the write is answered', async () => {
        const page = openBoard();
        await ready();
        const write = holdWrite();
        carry(carried('faith'), { container: pointListId('main'), previous: null, next: 'grace' });

        // The document keeps the move, and another device has added a point to the conclusion.
        const late = createMockSermonPoint({ id: 'late', text: 'Late' });
        arrive(page, { ...plan, main: [faith, grace], conclusion: [late] });
        expect(shown().conclusion).toEqual([]);
        expect(shown().main).toEqual(['faith', 'grace']);

        await write.resolve();
        expect(shown()).toEqual({ introduction: ['welcome'], main: ['faith', 'grace'], conclusion: ['late'] });
      });

      it('holds the board while it is in the hand: a newer copy of the document waits until the hand lets go', async () => {
        const page = openBoard();
        await ready();
        const faithInHand = carried('faith');
        lift(faithInHand);

        arrive(page, { ...plan, conclusion: [createMockSermonPoint({ id: 'late', text: 'Late' })] });
        expect(shown().conclusion).toEqual([]);

        // Called off: nothing is placed.
        act(() => { mockBoard!.onEnd?.(faithInHand, false); });
        expect(shown().conclusion).toEqual(['late']);
        expect(updateSermonOutline).not.toHaveBeenCalled();
      });
    });

    // The board stands still while a node is in the hand; the document may move on meanwhile (another device). The
    // release is checked against the document as it is now, not only against the board the hand saw.
    describe('when the document moved on while the node was in the hand', () => {
      const [hook, question] = welcome.subPoints!;
      /** Lifts the node, lets the new copy of the document arrive (the held board waits), and lets go. */
      const carryWhileItArrives = async (thing: MoverCarried, place: MoverPlace, outline: typeof plan, list = thoughts) => {
        const page = openBoard();
        await ready();
        lift(thing);
        arrive(page, outline, list);
        letGo(thing, place);
        return page;
      };
      const lockedWelcome = thoughts.map(thought => (thought.id === 't1' ? { ...thought, isLocked: true } : thought));

      it('writes nothing for a point the document no longer holds, shows nothing and says nothing', async () => {
        await carryWhileItArrives(carried('faith'), { container: pointListId('main'), previous: null, next: 'grace' }, { ...plan, main: [grace] });
        expect(updateSermonOutline).not.toHaveBeenCalled();
        expect(toast.info).not.toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
        // The hold is over: the board shows the document.
        expect(shown().main).toEqual(['grace']);
      });

      it('does not move a point the document locked meanwhile, though the board still showed it open, and says so', async () => {
        await carryWhileItArrives(carried('welcome'), { container: pointListId('main'), previous: 'grace', next: 'faith' }, plan, lockedWelcome);
        expect(updateSermonOutline).not.toHaveBeenCalled();
        expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
      });

      it('does not move a point into a section that left the screen under the hand', async () => {
        const page = openBoard();
        await ready();
        const thing = carried('welcome');
        lift(thing);
        focusModeState.focusedColumn = 'introduction';
        page.rerender(<StructurePage />);
        letGo(thing, { container: pointListId('main'), previous: 'grace', next: 'faith' });
        expect(updateSermonOutline).not.toHaveBeenCalled();
      });

      it.each([
        ['stands under another point now', { ...plan, introduction: [{ ...welcome, subPoints: [hook] }], main: [grace, { ...faith, subPoints: [question] }] }],
        ['lost its point', { ...plan, introduction: [] }],
      ])('writes nothing for a sub-point that %s in the document', async (_name, outline) => {
        await carryWhileItArrives(carried('question', SUBPOINT_KIND), { container: subPointListId('welcome'), previous: null, next: 'hook' }, outline);
        expect(updateSermonOutline).not.toHaveBeenCalled();
      });

      it('does not move a sub-point whose point the document locked meanwhile, and says so', async () => {
        await carryWhileItArrives(carried('question', SUBPOINT_KIND), { container: subPointListId('welcome'), previous: null, next: 'hook' }, plan, lockedWelcome);
        expect(updateSermonOutline).not.toHaveBeenCalled();
        expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
      });

      it('does not move a sub-point whose section left the screen under the hand', async () => {
        const page = openBoard();
        await ready();
        const thing = carried('question', SUBPOINT_KIND);
        lift(thing);
        focusModeState.focusedColumn = 'main';
        page.rerender(<StructurePage />);
        letGo(thing, { container: subPointListId('welcome'), previous: null, next: 'hook' });
        expect(updateSermonOutline).not.toHaveBeenCalled();
      });

      describe('across levels', () => {
        const intoFaith = { container: subPointListId('faith'), previous: null, next: null };
        const beforeGrace = { container: pointListId('main'), previous: null, next: 'grace' };
        const lockedFaith = [...thoughts, createMockThought({ id: 't3', date, text: 'Faith words', tags: ['Main Part'], outlinePointId: 'faith', isLocked: true })];
        const [a, b] = [{ id: 'a', text: 'A', position: 1000 }, { id: 'b', text: 'B', position: 2000 }];
        const roomy = { ...plan, main: [grace, { ...faith, subPoints: [a, b] }] };
        /** «welcome» is let go between «a» and «b» under «faith», after the document changed them under the hand. */
        const nestWhileTargetChanges = async (outline: typeof plan) => {
          const page = openBoard(documentOf(roomy));
          await ready();
          const thing = carried('welcome');
          lift(thing);
          arrive(page, outline);
          letGo(thing, { container: subPointListId('faith'), previous: 'a', next: 'b' });
        };
        /** The node is lifted, one section takes the whole screen, and the node is let go. */
        const carryWhileOneSectionStays = async (thing: MoverCarried, focused: string, place: MoverPlace) => {
          const page = openBoard();
          await ready();
          lift(thing);
          focusModeState.focusedColumn = focused;
          page.rerender(<StructurePage />);
          letGo(thing, place);
        };

        it('does not promote a sub-point the document moved under another point meanwhile', async () => {
          await carryWhileItArrives(carried('question', SUBPOINT_KIND), beforeGrace,
            { ...plan, introduction: [{ ...welcome, subPoints: [hook] }], main: [grace, { ...faith, subPoints: [question] }] });
          expect(updateSermonOutline).not.toHaveBeenCalled();
        });

        it('does not nest a point between two sub-points another device has put a third between', async () => {
          await nestWhileTargetChanges({ ...roomy, main: [grace, { ...faith, subPoints: [a, { id: 'c', text: 'C', position: 1500 }, b] }] });
          expect(updateSermonOutline).not.toHaveBeenCalled();
        });

        it('does not nest a point between two sub-points the document left no room between', async () => {
          await nestWhileTargetChanges({ ...roomy, main: [grace, { ...faith, subPoints: [{ ...a, position: 1 }, { ...b, position: 1 + Number.EPSILON }] }] });
          expect(updateSermonOutline).not.toHaveBeenCalled();
        });

        it('does not promote a sub-point into a section that left the screen under the hand', async () => {
          await carryWhileOneSectionStays(carried('question', SUBPOINT_KIND), 'introduction', beforeGrace);
          expect(updateSermonOutline).not.toHaveBeenCalled();
        });

        it('does not promote a sub-point whose own section left the screen under the hand', async () => {
          await carryWhileOneSectionStays(carried('question', SUBPOINT_KIND), 'main', beforeGrace);
          expect(updateSermonOutline).not.toHaveBeenCalled();
        });

        it('does not nest a point under a point whose section left the screen under the hand', async () => {
          await carryWhileOneSectionStays(carried('welcome'), 'introduction', intoFaith);
          expect(updateSermonOutline).not.toHaveBeenCalled();
        });

        it('does not move a sub-point under another point the document locked meanwhile, and says so', async () => {
          await carryWhileItArrives(carried('question', SUBPOINT_KIND), intoFaith, plan, lockedFaith);
          expect(updateSermonOutline).not.toHaveBeenCalled();
          expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
        });

        it('does not move a sub-point to another point out of its own point the document locked meanwhile, and says so', async () => {
          await carryWhileItArrives(carried('question', SUBPOINT_KIND), intoFaith, plan, lockedWelcome);
          expect(updateSermonOutline).not.toHaveBeenCalled();
          expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
        });
      });
    });

    describe('a sub-point', () => {
      const question = (kind = SUBPOINT_KIND) => carried('question', kind);

      it('is written once with the sub-point move its command writes, and stands in its new place at once, without a word', async () => {
        openBoard();
        await ready();
        const write = holdWrite();

        carry(question(), { container: subPointListId('welcome'), previous: null, next: 'hook' });

        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        const call = updateSermonOutline.mock.calls[0];
        expect(call).toHaveLength(5);
        const [id, after, before, collision, sequence] = call;
        expect([id, before, collision]).toEqual(['sermon-1', plan, undefined]);
        expect(sortSubPointsByPosition(after.introduction[0].subPoints).map((sub: { id: string }) => sub.id)).toEqual(['question', 'hook']);
        expect(sequence).toEqual({ ...boardInput, subPointMove: { pointId: 'question', before: plan, version } });
        expect(subPointsShown('introduction', 'welcome')).toEqual(['question', 'hook']);

        await write.resolve();
        expect(subPointsShown('introduction', 'welcome')).toEqual(['question', 'hook']);
        expect(toast.success).not.toHaveBeenCalled();
      });

      it('is signed with the version the board last drew a second time right after the first, though the board is ahead of the saved copy', async () => {
        // The engine chains the person's own sub-point moves itself: a sub-point's move is never written unsigned.
        const page = openBoard();
        await ready();
        holdWrite();
        holdWrite();
        carry(question(), { container: subPointListId('welcome'), previous: null, next: 'hook' });
        const first = updateSermonOutline.mock.calls[0][1];
        // The document on the device holds the first move at once; the saved copy still shows the old plan.
        arrive(page, first);

        carry(carried('hook', SUBPOINT_KIND), { container: subPointListId('welcome'), previous: null, next: 'question' });

        expect(updateSermonOutline).toHaveBeenCalledTimes(2);
        const [, after, before, , sequence] = updateSermonOutline.mock.calls[1];
        expect(before).toEqual(first);
        expect(sortSubPointsByPosition(after.introduction[0].subPoints).map((sub: { id: string }) => sub.id)).toEqual(['hook', 'question']);
        expect(sequence.subPointMove).toEqual({ pointId: 'hook', before: first, version });
      });

      it('goes back to where the document has it when its write is refused, and says so', async () => {
        openBoard();
        await ready();
        const write = holdWrite();
        carry(question(), { container: subPointListId('welcome'), previous: null, next: 'hook' });
        expect(subPointsShown('introduction', 'welcome')).toEqual(['question', 'hook']);

        await write.reject();

        expect(toast.error).toHaveBeenCalledWith('Failed to save the outline');
        expect(subPointsShown('introduction', 'welcome')).toEqual(['hook', 'question']);
      });

      it('uses the signed sub-point writer for a different parent in another section', async () => {
        openBoard();
        await ready();
        const write = holdWrite();
        carry(question(), { container: subPointListId('faith'), previous: null, next: null });
        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        const [, after, before, , sequence] = updateSermonOutline.mock.calls[0];
        expect(after.main[1].subPoints).toMatchObject([{ id: 'question', position: 1000 }]);
        expect(sequence.subPointMove).toEqual({ pointId: 'question', before, version });
        expect(subPointsShown('introduction', 'welcome')).toEqual(['hook']);
        expect(subPointsShown('main', 'faith')).toEqual(['question']);
        await write.resolve();
        expect(toast.success).not.toHaveBeenCalled();
      });

      it('is not written under a locked point', async () => {
        openBoard();
        await ready();
        carry(carried('kept', SUBPOINT_KIND), { container: subPointListId('grace'), previous: null, next: 'given' });
        expect(updateSermonOutline).not.toHaveBeenCalled();
        expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
      });

      it('is written as an ordinary plan write, as its command is, when the board knows no version of the plan it drew, and is shown at once', async () => {
        openBoard(documentOf(plan), null);
        await ready();
        holdWrite();
        carry(question(), { container: subPointListId('welcome'), previous: null, next: 'hook' });
        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        const [, , before, collision, sequence] = updateSermonOutline.mock.calls[0];
        expect([before, collision]).toEqual([plan, undefined]);
        expect(sequence).toEqual({ ...boardInput, subPointMove: { pointId: 'question', before: plan, version: undefined } });
        expect(subPointsShown('introduction', 'welcome')).toEqual(['question', 'hook']);
      });
    });

    describe('a change of level', () => {
      const intoFaith = { container: subPointListId('faith'), previous: null, next: null };
      const beforeGrace = { container: pointListId('main'), previous: null, next: 'grace' };

      it('nests immediately with the ordinary unsigned write, moves the point and its children together, and holds until capture', async () => {
        const page = openBoard();
        await ready();
        const write = holdWrite();
        carry(carried('welcome'), intoFaith);
        const [, after, before, collision, sequence, stamp] = updateSermonOutline.mock.calls[0];
        expect([before, collision, stamp]).toEqual([plan, undefined, undefined]);
        expect(sequence).toEqual({ ...boardInput, projectLive: expect.any(Function) });
        expect(shown().introduction).toEqual([]);
        expect(subPointsShown('main', 'faith')).toEqual(['welcome', 'hook', 'question']);
        expect(itemsOf('main')).toContain('t1');

        arrive(page, { ...after, conclusion: [createMockSermonPoint({ id: 'later' })] });
        expect(shown().conclusion).toEqual([]);
        expect(toast.success).not.toHaveBeenCalled();
        await write.resolve();
        expect(shown().conclusion).toEqual(['later']);
      });

      it('says what a change of level made by hand did and offers the way back, as its command does', async () => {
        openBoard();
        await ready();
        const write = holdWrite();
        carry(carried('welcome'), intoFaith);
        const [, after, before] = updateSermonOutline.mock.calls[0];
        // Not before the device has kept it: the words are about what is stored.
        expect(toast.message).not.toHaveBeenCalled();
        await write.resolve();
        expect(toast.message).toHaveBeenCalledTimes(1);
        const [words, options] = (toast.message as jest.Mock).mock.calls[0];
        // The device offers Undo before the server has confirmed the new place.
        expect(words).toBe('structure.movePending');
        expect(options.action.label).toBe('structure.undo');

        // «Отменить» writes the plan as it was before the hand's change — while the board still shows what the hand left.
        updateSermonOutline.mockClear();
        await act(async () => { options.action.onClick(); });
        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        expect(updateSermonOutline.mock.calls[0][1]).toEqual(before);
        expect(updateSermonOutline.mock.calls[0][2]).toEqual(after);
      });

      it('stays silent after a move on the same level made by hand', async () => {
        openBoard();
        await ready();
        const write = holdWrite();
        carry(carried('faith'), { container: pointListId('main'), previous: null, next: 'grace' });
        await write.resolve();
        expect(toast.success).not.toHaveBeenCalled();
      });

      it.each([
        ['before the first point', beforeGrace, 'main', ['question', 'grace', 'faith']],
        ['between points', { container: pointListId('main'), previous: 'grace', next: 'faith' }, 'main', ['grace', 'question', 'faith']],
        ['into an empty section', { container: thoughtLaneId({ section: 'conclusion', pointId: null, subPointId: null }), previous: null, next: null }, 'conclusion', ['question']],
      ])('promotes %s at once and returns to the document if refused', async (_where, place, section, expected) => {
        openBoard();
        await ready();
        const write = holdWrite();
        carry(carried('question', SUBPOINT_KIND), place);
        expect(shown()[section]).toEqual(expected);
        expect(subPointsShown('introduction', 'welcome')).toEqual(['hook']);
        expect(updateSermonOutline.mock.calls[0][5]).toBeUndefined();
        await write.reject();
        expect(shown()).toEqual({ introduction: ['welcome'], main: ['grace', 'faith'], conclusion: [] });
        expect(subPointsShown('introduction', 'welcome')).toEqual(['hook', 'question']);
        expect(toast.error).toHaveBeenCalledWith('Failed to save the outline');
        expect(toast.success).not.toHaveBeenCalled();
      });

      it('refuses a newly locked inside target and a locked source for promotion', async () => {
        const page = openBoard();
        await ready();
        const welcomeInHand = carried('welcome');
        lift(welcomeInHand);
        arrive(page, plan, [...thoughts, createMockThought({ outlinePointId: 'faith', isLocked: true })]);
        letGo(welcomeInHand, intoFaith);
        carry(carried('kept', SUBPOINT_KIND), beforeGrace);
        expect(updateSermonOutline).not.toHaveBeenCalled();
        expect(toast.info).toHaveBeenCalledTimes(2);
      });

      it('refuses a removed destination and a seam changed under the hand', async () => {
        const page = openBoard();
        await ready();
        const welcomeInHand = carried('welcome');
        lift(welcomeInHand);
        arrive(page, { ...plan, main: [grace] });
        letGo(welcomeInHand, intoFaith);
        const sub = carried('question', SUBPOINT_KIND);
        lift(sub);
        arrive(page, { ...plan, main: [createMockSermonPoint({ id: 'new' }), grace, faith] });
        letGo(sub, beforeGrace);
        expect(updateSermonOutline).not.toHaveBeenCalled();
      });

      it('rechecks a level gesture against the capturing draft and keeps independent edits', async () => {
        openBoard();
        await ready();
        holdWrite();
        carry(carried('welcome'), intoFaith);
        const { projectLive } = updateSermonOutline.mock.calls[0][4];
        const edited = { ...plan, introduction: [{ ...welcome, text: 'Edited during carry' }] };
        expect(projectLive(documentOf(edited)).main[1].subPoints[0]).toMatchObject({ id: 'welcome', text: 'Edited during carry' });
        expect(projectLive(documentOf({ ...plan, introduction: [] }))).toBeUndefined();
        expect(projectLive(documentOf({ ...plan, main: [grace] }))).toBeUndefined();
      });

      it('shows a just-added point nested immediately and captures it only after that Add', async () => {
        const page = openBoard();
        await ready();
        const add = holdWrite(), nest = holdWrite();
        act(() => { void addOutlinePointHandler!('introduction', 1, 'New', 'new'); });
        const added = updateSermonOutline.mock.calls[0][1];
        carry(carried('new'), intoFaith);
        expect(shown().introduction).toEqual(['welcome']);
        expect(subPointsShown('main', 'faith')).toEqual(['new']);
        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        arrive(page, added);
        await add.resolve();
        expect(updateSermonOutline).toHaveBeenCalledTimes(2);
        expect(updateSermonOutline.mock.calls[1][4].projectLive(documentOf(added)).main[1].subPoints[0]).toMatchObject({ id: 'new' });
        await nest.resolve();
      });

      it.each([true, false])('queues promotion with nesting and checks the source when it runs (kept=%s)', async kept => {
        const page = openBoard();
        await ready();
        const nest = holdWrite(), promote = holdWrite();
        carry(carried('welcome'), intoFaith);
        const nested = updateSermonOutline.mock.calls[0][1];
        carry(carried('welcome', SUBPOINT_KIND), beforeGrace);
        expect(shown().main).toEqual(['welcome', 'grace', 'faith']);
        expect(subPointsShown('main', 'faith')).toEqual(['hook', 'question']);
        expect(updateSermonOutline).toHaveBeenCalledTimes(2);
        const project = updateSermonOutline.mock.calls[1][4].projectLive;
        expect(project(documentOf(plan))).toBeUndefined();
        if (kept) {
          arrive(page, nested);
          await nest.resolve();
          expect(project(documentOf(nested)).main.map((point: { id: string }) => point.id))
            .toEqual(['welcome', 'grace', 'faith']);
          await promote.resolve();
        } else {
          await nest.reject();
          await promote.reject();
          expect(shown().introduction).toEqual(['welcome']);
        }
      });

      it('names the refused move after a just-added point is nested', async () => {
        const page = openBoard();
        await ready();
        const add = holdWrite(), nest = holdWrite();
        act(() => { void addOutlinePointHandler!('introduction', 1, 'New', 'new'); });
        const added = updateSermonOutline.mock.calls[0][1];
        carry(carried('new'), intoFaith);
        arrive(page, added);
        await add.resolve();
        await nest.reject();
        expect(shown().introduction).toEqual(['welcome', 'new']);
        expect(toast.error).toHaveBeenCalledWith('structure.followUpMoveNotSaved: New to Faith');
      });

      it('names the refused move after a point was nested while its promotion was queued', async () => {
        const page = openBoard();
        await ready();
        const nest = holdWrite(), promote = holdWrite();
        carry(carried('welcome'), intoFaith);
        const nested = updateSermonOutline.mock.calls[0][1];
        carry(carried('welcome', SUBPOINT_KIND), beforeGrace);
        arrive(page, nested);
        await nest.resolve();
        await promote.reject();
        expect(subPointsShown('main', 'faith')).toEqual(['welcome', 'hook', 'question']);
        expect(toast.error).toHaveBeenCalledWith('structure.followUpMoveNotSaved: Welcome to structure.mainPart');
      });

      it('names the refused move when the hand already carried the pending point to another section', async () => {
        const page = openBoard();
        await ready();
        const nest = holdWrite(), promote = holdWrite(), move = holdWrite();
        carry(carried('welcome'), intoFaith);
        carry(carried('welcome', SUBPOINT_KIND), beforeGrace);
        carry(carried('welcome'), { container: pointListId('conclusion'), previous: null, next: null });
        expect(shown().conclusion).toEqual(['welcome']);
        expect(updateSermonOutline).toHaveBeenCalledTimes(3);
        carry(carried('welcome'), { ...intoFaith, next: 'hook' });
        expect(updateSermonOutline).toHaveBeenCalledTimes(3);
        expect(shown().conclusion).toEqual(['welcome']);
        expect(toast.error).toHaveBeenCalledWith('structure.followUpMoveNotSaved: Welcome to Faith');
        arrive(page, updateSermonOutline.mock.calls[2][1]);
        await nest.resolve();
        await promote.resolve();
        await move.resolve();
      });

      it('reports a refused sub-point reorder while its own nesting is still being captured', async () => {
        const page = openBoard();
        await ready();
        const nest = holdWrite();
        carry(carried('welcome'), intoFaith);
        const nested = updateSermonOutline.mock.calls[0][1];
        carry(carried('welcome', SUBPOINT_KIND), { ...intoFaith, previous: 'hook', next: 'question' });
        expect(updateSermonOutline).toHaveBeenCalledTimes(1);
        expect(toast.error).toHaveBeenCalledWith('structure.followUpMoveNotSaved: Welcome to Faith');
        expect(subPointsShown('main', 'faith')).toEqual(['welcome', 'hook', 'question']);
        arrive(page, nested);
        await nest.resolve();
      });

      it('says in which section a sub-point promoted by hand now stands, once the device has kept it', async () => {
        openBoard();
        await ready();
        const write = holdWrite();
        carry(carried('question', SUBPOINT_KIND), beforeGrace);
        await write.resolve();
        expect(toast.message).toHaveBeenCalledTimes(1);
        expect((toast.message as jest.Mock).mock.calls[0][0]).toBe('structure.movePending');
      });

      it('does not nest a point after an older unsaved change of its level once the hand has moved it on since', async () => {
        const hope = createMockSermonPoint({ id: 'hope', text: 'Hope', subPoints: [] });
        openBoard(documentOf({ ...plan, main: [grace, faith, hope] }));
        await ready();
        holdWrite();
        // Nested, then promoted again: the promotion waits for the nest to be kept on the device.
        carry(carried('welcome'), intoFaith);
        carry(carried('welcome', SUBPOINT_KIND), beforeGrace);
        // Then carried on its level to another section: a move that waits for nothing.
        carry(carried('welcome'), { container: thoughtLaneId({ section: 'conclusion', pointId: null, subPointId: null }), previous: null, next: null });
        await act(async () => {});
        expect(shown().conclusion).toEqual(['welcome']);
        const writes = updateSermonOutline.mock.calls.length;
        // The pending promotion left it in the main part, not where the board shows it now.
        carry(carried('welcome'), { container: subPointListId('hope'), previous: null, next: null });
        expect(subPointsShown('main', 'hope')).toEqual([]);
        expect(shown().conclusion).toEqual(['welcome']);
        expect(updateSermonOutline).toHaveBeenCalledTimes(writes);
      });

      describe('rechecked on the draft that keeps a nest', () => {
        const projectLiveOfNest = async () => {
          openBoard();
          await ready();
          holdWrite();
          carry(carried('welcome'), intoFaith);
          return updateSermonOutline.mock.calls[0][4].projectLive as (current: ReturnType<typeof documentOf>) => typeof plan | undefined;
        };

        it('is not kept when a sub-point arrived at its seam before the device kept it', async () => {
          const projectLive = await projectLiveOfNest();
          expect(projectLive(documentOf({ ...plan, main: [grace, { ...faith, subPoints: [{ id: 'late', text: 'Late', position: 1000 }] }] }))).toBeUndefined();
        });

        it('is not kept when its target was locked before the device kept it', async () => {
          const projectLive = await projectLiveOfNest();
          expect(projectLive(documentOf(plan, [...thoughts, createMockThought({ outlinePointId: 'faith', isLocked: true })]))).toBeUndefined();
        });

        it('is not kept when the point stood in another section before the device kept it', async () => {
          const projectLive = await projectLiveOfNest();
          expect(projectLive(documentOf({ ...plan, introduction: [], conclusion: [welcome] }))).toBeUndefined();
        });
      });
    });
  });

  it('toggles vertical layout and persists preference when not in focus mode', async () => {
    focusModeState.focusedColumn = null;
    localStorage.setItem('structureLayoutVertical', 'false');
    const localStorageSetItemSpy = jest.spyOn(Storage.prototype, 'setItem');

    const sermon = createMockSermon({
      id: 'sermon-1',
      thoughts: [],
      structure: { introduction: [], main: [], conclusion: [], ambiguous: [] },
      outline: { introduction: [], main: [], conclusion: [] },
    });

    (useSermonStructureData as jest.Mock).mockReturnValue({
      sermon,
      setSermon: jest.fn(),
      containers: { introduction: [], main: [], conclusion: [], ambiguous: [] },
      setContainers: jest.fn(),
      outlinePoints: sermon.outline,
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' },
      allowedTags: [],
      loading: false,
      error: null,
      isAmbiguousVisible: true,
      setIsAmbiguousVisible: jest.fn(),
      syncFromEngine: jest.fn(),
      retry: jest.fn(),
    });

    render(<StructurePage />);

    const layoutButton = await screen.findByTestId('layout-toggle-button');
    fireEvent.click(layoutButton);

    expect(localStorageSetItemSpy).toHaveBeenCalledWith('structureLayoutVertical', 'true');
    expect(layoutButton).toHaveTextContent('Horizontal');
  });

  describe('the way to the plan', () => {
    const open = async (over: Parameters<typeof createMockSermon>[0], focused: string | null = null) => {
      focusModeState.focusedColumn = focused;
      suppressAutomaticColumnHandlers = true;
      const sermon = createMockSermon({ id: 'sermon-1', thoughts: [], outline: { introduction: [], main: [], conclusion: [] }, ...over });
      (useSermonStructureData as jest.Mock).mockReturnValue({
        sermon, setSermon: jest.fn(), containers: { introduction: [], main: [], conclusion: [], ambiguous: [] }, setContainers: jest.fn(),
        outlinePoints: sermon.outline, requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' }, allowedTags: [],
        loading: false, error: null, isAmbiguousVisible: true, setIsAmbiguousVisible: jest.fn(), syncFromEngine: jest.fn(), retry: jest.fn(),
      });
      pushSpy.mockClear();
      render(<StructurePage />);
      return screen.findByTestId('open-plan-link');
    };

    it.each([
      ['with AI', { planMode: 'ai' as const }, '/sermons/sermon-1/plan', '/sermons/sermon-1/plan?section=main'],
      ['by hand', { planMode: 'manual' as const }, '/sermons/sermon-1/plan/manual', '/sermons/sermon-1/plan/manual'],
      ['from a note', { planMode: 'note' as const }, '/sermons/sermon-1/plan/manual?source=note', '/sermons/sermon-1/plan/manual?source=note'],
    ])('opens the screen a plan written %s is kept in, from the toolbar and from a section alike', async (_how, over, whole, fromSection) => {
      expect(await open(over)).toHaveAttribute('href', whole);
      act(() => mockColumnProps.main.onSwitchPage('main'));
      expect(pushSpy).toHaveBeenLastCalledWith(fromSection);
    });

    it('holds every step away while a point is being recorded, and says why', async () => {
      const link = await open({ planMode: 'ai' });
      act(() => mockColumnProps.main.onPointRecordingChange('welcome', true));
      act(() => mockColumnProps.main.onSwitchPage('main'));
      expect(pushSpy).not.toHaveBeenCalled();
      expect(fireEvent.click(link)).toBe(false);
      expect(fireEvent.click(screen.getByRole('link', { name: 'structure.backToSermon' }))).toBe(false);
      expect((toast.info as jest.Mock).mock.calls.filter(([words]) => words === 'structure.leaveAfterRecording')).toHaveLength(3);

      act(() => mockColumnProps.main.onPointRecordingChange('welcome', false));
      act(() => mockColumnProps.main.onSwitchPage('main'));
      expect(pushSpy).toHaveBeenLastCalledWith('/sermons/sermon-1/plan?section=main');
    });

    it('arrives at the section the person works in when only that one is open', async () => {
      expect(await open({ planMode: 'ai' }, 'conclusion')).toHaveAttribute('href', '/sermons/sermon-1/plan?section=conclusion');
    });
  });

  /**
   * ADDING A POINT HERE MUST NOT ERASE A POINT ADDED ON ANOTHER DEVICE.
   *
   * The plan is one whole field, and this page built the save from the sermon it
   * loaded — so everything stored since that load was replaced. The owner's own
   * scenario: a point captured on the phone in the morning, this page open since
   * last night, one point added here in the afternoon, and the morning's point gone
   * with no warning.
   *
   * The assertion is what SURVIVED on the server, not which arguments were passed:
   * a call-shape check stays green even when the merge itself is broken.
   */
  it('keeps a point added on another device when a point is added here', async () => {
    const phonePoint = createMockSermonPoint({ id: 'op-phone', text: 'Added on the phone' });
    const openingPoint = createMockSermonPoint({ id: 'op-1', text: 'Point 1' });

    // What is actually stored: the page never saw the phone's point.
    let serverOutline = {
      introduction: [openingPoint, phonePoint],
      main: [],
      conclusion: [],
    };
    (updateSermonOutline as jest.Mock).mockImplementation(
      async (_sermonId: string, mine: any, base?: any) => {
        if (base === undefined) {
          serverOutline = mine; // whole-field replace — the unguarded path
        } else {
          serverOutline = mergeOutline(base, mine, serverOutline).outline as typeof serverOutline;
        }
        return serverOutline;
      }
    );

    const sermonState = createMockSermon({
      id: 'sermon-1',
      thoughts: [],
      structure: { introduction: [], main: [], conclusion: [], ambiguous: [] },
      outline: { introduction: [openingPoint], main: [], conclusion: [] },
    });

    (useSermonStructureData as jest.Mock).mockReturnValue({
      sermon: sermonState,
      setSermon: jest.fn(),
      containers: { introduction: [], main: [], conclusion: [], ambiguous: [] },
      setContainers: jest.fn(),
      outlinePoints: sermonState.outline,
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' },
      allowedTags: [],
      loading: false,
      error: null,
      isAmbiguousVisible: true,
      setIsAmbiguousVisible: jest.fn(),
      syncFromEngine: jest.fn(),
      retry: jest.fn(),
    });

    render(<StructurePage />);

    // The stubbed column fires onAddOutlinePoint on render.
    await waitFor(() =>
      expect(serverOutline.introduction.map((point: any) => point.text)).toContain('Inserted point')
    );
    expect(serverOutline.introduction.map((point: any) => point.id)).toContain('op-phone');
  });

  it('keeps a failed newer point when an older outline save lands late and the next save succeeds', async () => {
    suppressAutomaticColumnHandlers = true;
    autoTriggerPointLock = false;
    let timestamp = 1000;
    const dateNowSpy = jest.spyOn(Date, 'now').mockImplementation(() => timestamp++);

    const openingPoint = createMockSermonPoint({ id: 'op-1', text: 'Opening point' });
    let serverOutline = { introduction: [openingPoint], main: [], conclusion: [] };
    let finishFirstSave: (() => void) | null = null;
    let saveNumber = 0;

    (updateSermonOutline as jest.Mock).mockImplementation(
      async (_sermonId: string, mine: typeof serverOutline, base: typeof serverOutline) => {
        saveNumber += 1;
        if (saveNumber === 1) {
          return new Promise<typeof serverOutline>((resolve) => {
            finishFirstSave = () => {
              serverOutline = mergeOutline(base, mine, serverOutline).outline as typeof serverOutline;
              resolve(serverOutline);
            };
          });
        }
        if (saveNumber === 2) {
          throw new Error('newer save failed');
        }
        serverOutline = mergeOutline(base, mine, serverOutline).outline as typeof serverOutline;
        return serverOutline;
      }
    );

    let sermonState = createMockSermon({
      id: 'sermon-1',
      thoughts: [],
      structure: { introduction: [], main: [], conclusion: [], ambiguous: [] },
      outline: serverOutline,
    });
    const setSermon = jest.fn((updater: any) => {
      sermonState = typeof updater === 'function' ? updater(sermonState) : updater;
    });
    (useSermonStructureData as jest.Mock).mockImplementation(() => ({
      sermon: sermonState,
      setSermon,
      containers: { introduction: [], main: [], conclusion: [], ambiguous: [] },
      setContainers: jest.fn(),
      outlinePoints: sermonState.outline,
      requiredTagColors: { introduction: '#000', main: '#000', conclusion: '#000' },
      allowedTags: [],
      loading: false,
      error: null,
      isAmbiguousVisible: true,
      setIsAmbiguousVisible: jest.fn(),
      syncFromEngine: jest.fn(),
      retry: jest.fn(),
    }));

    const { rerender } = render(<StructurePage />);
    await waitFor(() => expect(addOutlinePointHandler).not.toBeNull());

    let firstSave: ReturnType<AddOutlinePoint>;
    act(() => {
      firstSave = addOutlinePointHandler!('introduction', 1, 'Point A');
    });
    await waitFor(() => expect(updateSermonOutline).toHaveBeenCalledTimes(1));

    rerender(<StructurePage />);
    await act(async () => {
      await expect(addOutlinePointHandler!('introduction', 2, 'Point B')).rejects.toThrow('newer save failed');
    });
    expect(serverOutline.introduction.map((point) => point.text)).not.toContain('Point B');

    await act(async () => {
      finishFirstSave!();
      await firstSave!;
    });
    expect(serverOutline.introduction.map((point) => point.text)).toContain('Point A');

    rerender(<StructurePage />);
    await act(async () => {
      await addOutlinePointHandler!('introduction', 3, 'Point C');
    });

    dateNowSpy.mockRestore();
    expect(serverOutline.introduction.map((point) => point.text)).toEqual(
      expect.arrayContaining(['Opening point', 'Point A', 'Point B', 'Point C'])
    );
  });
});
