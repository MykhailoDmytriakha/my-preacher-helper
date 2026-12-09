import React from 'react';
import { renderHook as rtlRenderHook, act } from '@testing-library/react';
import { toast } from 'sonner';

import { StructureWriterContext, type StructureWriter } from '@/components/sermon/structureWriter';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { Item, SermonPoint, Sermon } from '@/models/models';
import { sortItemsWithAI } from '@/services/sortAI.service';
import { UsageCapReachedError } from '@/services/usageLimits';
import * as aiSortingUtils from '@/utils/aiSorting';
import { runScenarios } from '@test-utils/scenarioRunner';

import { useAiSortingDiff } from '../useAiSortingDiff';
import { useSermonActions } from '../useSermonActions';
import { useThoughtMover } from '../useThoughtMover';

// Mock services
jest.mock('@/services/sortAI.service');
jest.mock('sonner');
jest.mock('@/hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));
jest.mock('@/utils/aiSorting', () => {
  const actual = jest.requireActual('@/utils/aiSorting');

  return {
    ...actual,
    getOutlinePointAiSortState: jest.fn(actual.getOutlinePointAiSortState),
  };
});

const mockSortItemsWithAI = sortItemsWithAI as jest.MockedFunction<typeof sortItemsWithAI>;
/** Every write the hook makes goes through the structure writer; these are its recording stand-ins. */
const mockUpdateStructure = jest.fn();
const mockUpdateThought = jest.fn();
const mockDeleteThought = jest.fn();
const mockWriter: StructureWriter = {
  updateStructure: mockUpdateStructure,
  updateThought: mockUpdateThought,
  deleteThought: mockDeleteThought,
  updateSermonOutline: jest.fn(),
};

const renderHook = <T,>(callback: () => T) =>
  rtlRenderHook(callback, {
    wrapper: ({ children }) =>
      React.createElement(StructureWriterContext.Provider, { value: mockWriter }, children),
  });
const mockToast = toast as jest.Mocked<typeof toast>;
const mockGetOutlinePointAiSortState = aiSortingUtils.getOutlinePointAiSortState as jest.MockedFunction<typeof aiSortingUtils.getOutlinePointAiSortState>;

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const nextMacrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('useAiSortingDiff', () => {
  const mockSermon: Sermon = {
    id: 'sermon-1',
    title: 'Test Sermon',
    verse: 'John 3:16',
    date: new Date().toISOString(),
    userId: 'user-1',
    thoughts: [
      { id: 'thought-1', text: 'Test thought 1', tags: ['intro'], date: new Date().toISOString() },
      { id: 'thought-2', text: 'Test thought 2', tags: ['main'], date: new Date().toISOString() },
      { id: 'thought-3', text: 'Test thought 3', tags: ['conclusion'], date: new Date().toISOString() },
    ],
    structure: {
      introduction: ['thought-1'],
      main: ['thought-2'],
      conclusion: ['thought-3'],
      ambiguous: []
    }
  };

  const mockContainers: Record<string, Item[]> = {
    introduction: [
      { id: 'thought-1', content: 'Test thought 1', requiredTags: ['intro'], customTagNames: [] }
    ],
    main: [
      { id: 'thought-2', content: 'Test thought 2', requiredTags: ['main'], customTagNames: [] }
    ],
    conclusion: [
      { id: 'thought-3', content: 'Test thought 3', requiredTags: ['conclusion'], customTagNames: [] }
    ],
    ambiguous: []
  };

  const mockSermonPoints = {
    introduction: [{ id: 'intro-1', text: 'Introduction point' }] as SermonPoint[],
    main: [{ id: 'main-1', text: 'Main point' }] as SermonPoint[],
    conclusion: [{ id: 'conclusion-1', text: 'Conclusion point' }] as SermonPoint[]
  };

  const defaultProps = {
    containers: mockContainers,
    setContainers: jest.fn(),
    outlinePoints: mockSermonPoints,
    sermon: mockSermon,
    sermonId: 'sermon-1',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockSortItemsWithAI.mockResolvedValue([...mockContainers.introduction]);
    mockUpdateStructure.mockResolvedValue({ message: 'saved' });
    mockUpdateThought.mockImplementation(async (_sermonId, thought) => thought);
    mockGetOutlinePointAiSortState.mockImplementation((args) => {
      const actual = jest.requireActual('@/utils/aiSorting') as typeof import('@/utils/aiSorting');
      return actual.getOutlinePointAiSortState(args);
    });
  });

  describe('initialization', () => {
    it('should initialize with default values', () => {
      const { result } = renderHook(() => useAiSortingDiff(defaultProps));

      expect(result.current.preSortState).toBeNull();
      expect(result.current.highlightedItems).toEqual({});
      expect(result.current.isDiffModeActive).toBe(false);
      expect(result.current.isSorting).toBe(false);
      expect(result.current.sortingTarget).toBeNull();
      expect(typeof result.current.handleAiSort).toBe('function');
      expect(typeof result.current.handleKeepItem).toBe('function');
      expect(typeof result.current.handleRevertItem).toBe('function');
      expect(typeof result.current.handleKeepAll).toBe('function');
      expect(typeof result.current.handleRevertAll).toBe('function');
    });
  });

  describe('handleAiSort', () => {
    it('covers success, error, no-op, and limit states in one run', async () => {
      await runScenarios([
        {
          name: 'successful sort with changes',
          run: async () => {
            mockSortItemsWithAI.mockResolvedValueOnce([
              { ...mockContainers.introduction[0], outlinePointId: 'intro-1' },
            ]);
            const mockSetContainers = jest.fn();
            const { result } = renderHook(() => useAiSortingDiff({ ...defaultProps, setContainers: mockSetContainers }));
            await act(async () => {
              await result.current.handleAiSort('introduction');
            });
            expect(mockSortItemsWithAI).toHaveBeenCalledWith(
              'introduction',
              mockContainers.introduction,
              'sermon-1',
              mockSermonPoints.introduction,
            );
            expect(result.current.isDiffModeActive).toBe(true);
            expect(result.current.preSortState).toEqual({ introduction: mockContainers.introduction });
            mockSortItemsWithAI.mockClear();
          },
        },
        {
          name: 'service error surfaces toast',
          run: async () => {
            mockSortItemsWithAI.mockRejectedValueOnce(new Error('AI sorting failed'));
            const { result } = renderHook(() => useAiSortingDiff(defaultProps));
            await act(async () => {
              await result.current.handleAiSort('introduction');
            });
            expect(mockToast.error).toHaveBeenCalled();
            expect(result.current.isDiffModeActive).toBe(false);
            mockToast.error.mockClear();
          },
        },
        {
          name: 'no changes or no items',
          run: async () => {
            mockSortItemsWithAI.mockResolvedValue(mockContainers.introduction);
            const hook = renderHook(() => useAiSortingDiff(defaultProps));
            await act(async () => {
              await hook.result.current.handleAiSort('introduction');
            });
            expect(mockToast.info).toHaveBeenCalled();
            mockToast.info.mockClear();

            const emptyContainers = { ...mockContainers, introduction: [] };
            const emptyHook = renderHook(() => useAiSortingDiff({ ...defaultProps, containers: emptyContainers }));
            await act(async () => {
              await emptyHook.result.current.handleAiSort('introduction');
            });
            expect(mockToast.info).toHaveBeenCalled();
            expect(mockSortItemsWithAI).not.toHaveBeenCalledWith(expect.anything(), [], expect.anything(), expect.anything());
            mockToast.info.mockClear();
          },
        },
        {
          name: 'dataset limit warning',
          run: async () => {
            const manyItems = Array.from({ length: 51 }, (_, i) => ({
              id: `thought-${i}`,
              content: `Test thought ${i}`,
              requiredTags: ['intro'],
              customTagNames: [],
            }));
            const hook = renderHook(() =>
              useAiSortingDiff({ ...defaultProps, containers: { ...mockContainers, introduction: manyItems } }),
            );
            await act(async () => {
              await hook.result.current.handleAiSort('introduction');
            });
            expect(mockToast.warning).toHaveBeenCalled();
            expect(mockSortItemsWithAI).not.toHaveBeenCalled();
            mockToast.warning.mockClear();
          },
        },
      ], {
        afterEachScenario: () => {
          jest.clearAllMocks();
        }
      });
    });

    it('blocks point-level sorting for each disabled reason', async () => {
      const blockedCases: Array<{
        disabledReason: NonNullable<ReturnType<typeof aiSortingUtils.getOutlinePointAiSortState>['disabledReason']>;
        expectedToast: 'info' | 'warning' | null;
      }> = [
        { disabledReason: 'sorting', expectedToast: null },
        { disabledReason: 'review', expectedToast: 'info' },
        { disabledReason: 'tooMany', expectedToast: 'warning' },
        { disabledReason: 'insufficientUnlocked', expectedToast: 'info' },
      ];

      for (const { disabledReason, expectedToast } of blockedCases) {
        jest.clearAllMocks();
        mockSortItemsWithAI.mockResolvedValue([...mockContainers.introduction]);
        mockGetOutlinePointAiSortState.mockReturnValueOnce({
          disabledReason,
          totalCount: 3,
          unlockedStableCount: 3,
        });

        const { result } = renderHook(() => useAiSortingDiff(defaultProps));

        await act(async () => {
          await result.current.handleAiSort({ columnId: 'introduction', outlinePointId: 'intro-1' });
        });

        expect(mockSortItemsWithAI).not.toHaveBeenCalled();
        expect(result.current.isSorting).toBe(false);
        expect(result.current.isDiffModeActive).toBe(false);

        if (expectedToast === 'info') {
          expect(mockToast.info).toHaveBeenCalledTimes(1);
          expect(mockToast.warning).not.toHaveBeenCalled();
        } else if (expectedToast === 'warning') {
          expect(mockToast.warning).toHaveBeenCalledTimes(1);
          expect(mockToast.info).not.toHaveBeenCalled();
        } else {
          expect(mockToast.info).not.toHaveBeenCalled();
          expect(mockToast.warning).not.toHaveBeenCalled();
        }
      }
    });

    it('lets the global handler own usage-cap errors and clears pending sort state', async () => {
      mockSortItemsWithAI.mockRejectedValueOnce(new UsageCapReachedError(
        'ai',
        110,
        100,
        110,
        '2026-08-01T00:00:00.000Z',
      ));
      const { result } = renderHook(() => useAiSortingDiff(defaultProps));

      await act(async () => {
        await result.current.handleAiSort('introduction');
      });

      expect(mockToast.error).not.toHaveBeenCalled();
      expect(result.current.preSortState).toBeNull();
      expect(result.current.isSorting).toBe(false);
    });
  });

  describe('diff mode management', () => {
    it.each(['accept', 'reject'] as const)('keeps a new arrival in the point when the pending sort is ready (%s)', async (decision) => {
      const a = { ...mockContainers.introduction[0], outlinePointId: 'intro-1' };
      const b = { ...mockContainers.main[0], outlinePointId: 'intro-1' };
      const outside = { ...mockContainers.conclusion[0], outlinePointId: 'intro-2' };
      const moved = { ...outside, outlinePointId: 'intro-1' };
      const reply = deferred<Item[]>();
      mockSortItemsWithAI.mockReturnValueOnce(reply.promise);
      const hook = renderHook(() => {
        const [containers, setContainers] = React.useState<Record<string, Item[]>>({ introduction: [a, b, outside] });
        return {
          containers,
          setContainers,
          review: useAiSortingDiff({ ...defaultProps, containers, setContainers }),
        };
      });

      let pending!: Promise<void>;
      act(() => {
        pending = hook.result.current.review.handleAiSort({ columnId: 'introduction', outlinePointId: 'intro-1' });
      });
      const placed = { introduction: [a, b, moved] };
      act(() => {
        hook.result.current.setContainers(placed);
        hook.result.current.review.handlePlacementCaptured(moved.id, placed);
      });
      await act(async () => {
        reply.resolve([b, a]);
        await pending;
      });

      expect(hook.result.current.containers.introduction).toEqual([b, a, moved]);
      expect(hook.result.current.review.highlightedItems).toEqual({
        [a.id]: { type: 'moved' },
        [b.id]: { type: 'moved' },
      });
      await act(async () => {
        const review = hook.result.current.review;
        await (decision === 'accept' ? review.handleKeepAll() : review.handleRevertAll('introduction'));
      });
      expect(hook.result.current.containers.introduction).toEqual(decision === 'accept' ? [b, a, moved] : [a, b, moved]);
      expect(hook.result.current.review.isDiffModeActive).toBe(false);
    });

    it('keeps a manual reorder of the requested thoughts when an older suggestion arrives', async () => {
      const [a, b, c] = Object.values(mockContainers).flat();
      const reply = deferred<Item[]>();
      mockSortItemsWithAI.mockReturnValueOnce(reply.promise);
      const hook = renderHook(() => {
        const [containers, setContainers] = React.useState<Record<string, Item[]>>({ introduction: [a, b, c] });
        return { containers, setContainers, review: useAiSortingDiff({ ...defaultProps, containers, setContainers }) };
      });
      let pending!: Promise<void>;
      act(() => {
        pending = hook.result.current.review.handleAiSort('introduction');
      });
      act(() => hook.result.current.setContainers({ introduction: [b, c, a] }));
      await act(async () => {
        reply.resolve([c, a, b]);
        await pending;
      });

      expect(hook.result.current.containers.introduction).toEqual([b, c, a]);
      expect(hook.result.current.review.isDiffModeActive).toBe(false);
      expect(hook.result.current.review.isSorting).toBe(false);
      expect(mockToast.info).toHaveBeenCalledWith('structure.aiSortThoughtsChanged');
    });

    it('waits for a pending hand move before choosing the baseline for AI review', async () => {
      const a = { ...mockContainers.introduction[0], outlinePointId: 'intro-1' };
      const b = { ...mockContainers.main[0], outlinePointId: 'intro-1' };
      const outside = { ...mockContainers.conclusion[0], outlinePointId: 'intro-2' };
      const moved = { ...outside, outlinePointId: 'intro-1' };
      const initial = { introduction: [a, b, outside] };
      const reply = deferred<Item[]>();
      const write = deferred<void>();
      const moves = new Set<Promise<void>>();
      const moveOptions = { pendingThoughtPlacements: moves };
      mockSortItemsWithAI.mockReturnValueOnce(reply.promise);
      const hook = renderHook(() => {
        const [containers, setContainers] = React.useState<Record<string, Item[]>>(initial);
        return { containers, setContainers, review: useAiSortingDiff({ ...defaultProps, ...moveOptions, containers, setContainers }) };
      });
      let pending!: Promise<void>;
      act(() => {
        pending = hook.result.current.review.handleAiSort({ columnId: 'introduction', outlinePointId: 'intro-1' });
      });
      moves.add(write.promise);
      act(() => hook.result.current.setContainers({ introduction: [a, b, moved] }));
      await act(async () => { reply.resolve([b, a]); });
      expect(hook.result.current.review.isDiffModeActive).toBe(false);
      expect(hook.result.current.containers.introduction).toEqual([a, b, moved]);

      act(() => hook.result.current.setContainers(initial));
      await act(async () => {
        moves.delete(write.promise);
        write.resolve();
        await pending;
      });
      expect(hook.result.current.review.preSortState).toEqual(initial);
      expect(hook.result.current.containers.introduction).toEqual([b, a, outside]);
    });

    it('ignores a proposal for a requested thought removed from the saved board while the visible board is held', async () => {
      const [a, b, c] = Object.values(mockContainers).flat();
      const reply = deferred<Item[]>();
      mockSortItemsWithAI.mockReturnValueOnce(reply.promise);
      const hook = renderHook(() => {
        const [capturedSermon, setCapturedSermon] = React.useState(mockSermon);
        const [containers, setContainers] = React.useState<Record<string, Item[]>>({ introduction: [a, b, c] });
        const projectBoard = (saved: Sermon) => ({ introduction: [a, b, c].filter(item => saved.thoughts.some(thought => thought.id === item.id)) });
        const review = useAiSortingDiff({ ...defaultProps, containers, setContainers, capturedSermon, projectBoard });
        return { review, setCapturedSermon };
      });
      let pending!: Promise<void>;
      act(() => { pending = hook.result.current.review.handleAiSort('introduction'); });
      act(() => hook.result.current.setCapturedSermon({
        ...mockSermon,
        thoughts: mockSermon.thoughts.filter(thought => thought.id !== b.id),
      }));
      await act(async () => {
        reply.resolve([b, a, c]);
        await pending;
      });
      expect(hook.result.current.review.isDiffModeActive).toBe(false);
      expect(mockToast.info).toHaveBeenCalledWith('structure.aiSortThoughtsChanged');
    });

    it.each(['move', 'delete'] as const)('can reject AI suggestions after a refused card %s', async (action) => {
      const a = { ...mockContainers.introduction[0], outlinePointId: 'intro-1' };
      const b = { ...mockContainers.main[0], outlinePointId: 'intro-1' };
      const outside = { ...mockContainers.conclusion[0], outlinePointId: 'intro-2' };
      const reply = deferred<Item[]>();
      const write = deferred<void>();
      const pendingPlacements = { pendingThoughtPlacements: new Set<Promise<unknown>>() };
      mockSortItemsWithAI.mockReturnValueOnce(reply.promise);
      if (action === 'move') mockUpdateStructure.mockReturnValueOnce(write.promise);
      else mockDeleteThought.mockReturnValueOnce(write.promise);
      const hook = renderHook(() => {
        const [containers, setContainers] = React.useState<Record<string, Item[]>>({ introduction: [a, b, outside] });
        const containersRef = React.useRef(containers);
        const [sermon, setSermon] = React.useState<Sermon | null>(mockSermon);
        const options = { ...pendingPlacements, containers, setContainers, containersRef, sermon, setSermon };
        const review = useAiSortingDiff({ ...defaultProps, ...options });
        const actions = useSermonActions({ ...options, onPlacementCaptured: review.handlePlacementCaptured });
        const mover = useThoughtMover(options);
        return { containers, review, actions, mover };
      });
      let pending!: Promise<void>;
      act(() => {
        pending = hook.result.current.review.handleAiSort({ columnId: 'introduction', outlinePointId: 'intro-1' });
      });
      act(() => {
        const { actions, mover } = hook.result.current;
        const operation = action === 'move'
          ? mover.moveToAmbiguous(outside.id, 'introduction')
          : actions.handleDeleteThought(mockSermon.id, mockSermon.thoughts.find(thought => thought.id === outside.id)!);
        void awaitWriteOperation(operation, () => undefined).catch(() => undefined);
      });
      await act(async () => { reply.resolve([b, a]); });
      expect(hook.result.current.review.isDiffModeActive).toBe(false);
      await act(async () => {
        write.reject(new Error('refused'));
        await pending;
      });
      expect(hook.result.current.containers.introduction).toEqual([b, a, outside]);
      await act(async () => { await hook.result.current.review.handleRevertAll('introduction'); });
      expect(hook.result.current.containers.introduction).toEqual([a, b, outside]);
    });

    it('activates diff mode and highlights changed items in one verification', async () => {
      const mockSetContainers = jest.fn();
      const changedItems = [{ ...mockContainers.introduction[0], outlinePointId: 'intro-1' }];
      mockSortItemsWithAI.mockResolvedValue(changedItems);
      const { result } = renderHook(() => useAiSortingDiff({ ...defaultProps, setContainers: mockSetContainers }));
      await act(async () => {
        await result.current.handleAiSort('introduction');
      });
      expect(result.current.isDiffModeActive).toBe(true);
      expect(result.current.preSortState).toEqual({ introduction: mockContainers.introduction });
      expect(result.current.highlightedItems).toHaveProperty('thought-1');
    });

    it('preserves thought lock state when AI returns stripped item data', async () => {
      const lockedContainers: Record<string, Item[]> = {
        ...mockContainers,
        introduction: [
          { ...mockContainers.introduction[0], isLocked: true, outlinePointId: 'intro-1' },
        ],
      };
      const mockSetContainers = jest.fn();

      mockSortItemsWithAI.mockResolvedValueOnce([
        {
          id: 'thought-1',
          content: 'Test thought 1',
          requiredTags: ['intro'],
          customTagNames: [],
          outlinePointId: 'intro-1',
        },
      ]);

      const { result } = renderHook(() =>
        useAiSortingDiff({
          ...defaultProps,
          containers: lockedContainers,
          setContainers: mockSetContainers,
        }),
      );

      await act(async () => {
        await result.current.handleAiSort('introduction');
      });

      const setContainersUpdater = mockSetContainers.mock.calls[0]?.[0] as
        | ((prev: Record<string, Item[]>) => Record<string, Item[]>)
        | undefined;

      expect(setContainersUpdater).toBeDefined();

      const nextContainers = setContainersUpdater?.(lockedContainers);

      expect(nextContainers?.introduction[0]).toEqual(
        expect.objectContaining({
          id: 'thought-1',
          outlinePointId: 'intro-1',
          isLocked: true,
        }),
      );
    });

    it('retries point-level sorting until locked anchors stay in the same slots', async () => {
      const pointContainers: Record<string, Item[]> = {
        ...mockContainers,
        introduction: [
          { id: 'thought-1', content: 'Locked thought', requiredTags: ['intro'], customTagNames: [], outlinePointId: 'intro-1', isLocked: true },
          { id: 'thought-2', content: 'Movable thought A', requiredTags: ['intro'], customTagNames: [], outlinePointId: 'intro-1' },
          { id: 'thought-3', content: 'Movable thought B', requiredTags: ['intro'], customTagNames: [], outlinePointId: 'intro-1' },
        ],
      };
      const pointSermon: Sermon = {
        ...mockSermon,
        thoughts: [
          { id: 'thought-1', text: 'Locked thought', tags: ['intro'], date: new Date().toISOString(), outlinePointId: 'intro-1', isLocked: true },
          { id: 'thought-2', text: 'Movable thought A', tags: ['intro'], date: new Date().toISOString(), outlinePointId: 'intro-1' },
          { id: 'thought-3', text: 'Movable thought B', tags: ['intro'], date: new Date().toISOString(), outlinePointId: 'intro-1' },
        ],
        structure: {
          introduction: ['thought-1', 'thought-2', 'thought-3'],
          main: [],
          conclusion: [],
          ambiguous: [],
        },
      };
      const pointOutline = {
        ...mockSermonPoints,
        introduction: [{ id: 'intro-1', text: 'Introduction point' }],
      };
      const mockSetContainers = jest.fn();

      mockSortItemsWithAI
        .mockResolvedValueOnce([
          { ...pointContainers.introduction[1] },
          { ...pointContainers.introduction[0] },
          { ...pointContainers.introduction[2] },
        ])
        .mockResolvedValueOnce([
          { ...pointContainers.introduction[0] },
          { ...pointContainers.introduction[2] },
          { ...pointContainers.introduction[1] },
        ]);

      const { result } = renderHook(() =>
        useAiSortingDiff({
          ...defaultProps,
          containers: pointContainers,
          setContainers: mockSetContainers,
          outlinePoints: pointOutline,
          sermon: pointSermon,
        }),
      );

      await act(async () => {
        await result.current.handleAiSort({ columnId: 'introduction', outlinePointId: 'intro-1' });
      });

      expect(mockSortItemsWithAI).toHaveBeenCalledTimes(2);
      expect(mockSortItemsWithAI).toHaveBeenLastCalledWith(
        'introduction',
        pointContainers.introduction,
        'sermon-1',
        [{ id: 'intro-1', text: 'Introduction point' }],
      );

      const setContainersUpdater = mockSetContainers.mock.calls[0]?.[0] as
        | ((prev: Record<string, Item[]>) => Record<string, Item[]>)
        | undefined;
      const nextContainers = setContainersUpdater?.(pointContainers);

      expect(nextContainers?.introduction.map((item) => item.id)).toEqual([
        'thought-1',
        'thought-3',
        'thought-2',
      ]);
      expect(result.current.highlightedItems).toEqual({
        'thought-2': { type: 'moved' },
        'thought-3': { type: 'moved' },
      });
    });

    it('rejects point-level results after repeated locked-anchor violations', async () => {
      const pointContainers: Record<string, Item[]> = {
        ...mockContainers,
        introduction: [
          { id: 'thought-1', content: 'Locked thought', requiredTags: ['intro'], customTagNames: [], outlinePointId: 'intro-1', isLocked: true },
          { id: 'thought-2', content: 'Movable thought A', requiredTags: ['intro'], customTagNames: [], outlinePointId: 'intro-1' },
          { id: 'thought-3', content: 'Movable thought B', requiredTags: ['intro'], customTagNames: [], outlinePointId: 'intro-1' },
        ],
      };
      const pointOutline = {
        ...mockSermonPoints,
        introduction: [{ id: 'intro-1', text: 'Introduction point' }],
      };
      const mockSetContainers = jest.fn();

      mockSortItemsWithAI.mockResolvedValue([
        { ...pointContainers.introduction[1] },
        { ...pointContainers.introduction[0] },
        { ...pointContainers.introduction[2] },
      ]);

      const { result } = renderHook(() =>
        useAiSortingDiff({
          ...defaultProps,
          containers: pointContainers,
          setContainers: mockSetContainers,
          outlinePoints: pointOutline,
          sermon: {
            ...mockSermon,
            thoughts: [
              { id: 'thought-1', text: 'Locked thought', tags: ['intro'], date: new Date().toISOString(), outlinePointId: 'intro-1', isLocked: true },
              { id: 'thought-2', text: 'Movable thought A', tags: ['intro'], date: new Date().toISOString(), outlinePointId: 'intro-1' },
              { id: 'thought-3', text: 'Movable thought B', tags: ['intro'], date: new Date().toISOString(), outlinePointId: 'intro-1' },
            ],
          },
        }),
      );

      await act(async () => {
        await result.current.handleAiSort({ columnId: 'introduction', outlinePointId: 'intro-1' });
      });

      expect(mockSortItemsWithAI).toHaveBeenCalledTimes(3);
      expect(mockToast.error).toHaveBeenCalled();
      expect(mockSetContainers).not.toHaveBeenCalled();
      expect(result.current.isDiffModeActive).toBe(false);
    });
  });

  describe('item management in diff mode', () => {
    it('covers keep/revert operations for single and bulk actions together', async () => {
      const mockSetContainers = jest.fn();
      const changedItems = [{ ...mockContainers.introduction[0], outlinePointId: 'intro-1' }];
      mockSortItemsWithAI.mockResolvedValue(changedItems);
      const { result } = renderHook(() => useAiSortingDiff({ ...defaultProps, setContainers: mockSetContainers }));
      await act(async () => {
        await result.current.handleAiSort('introduction');
      });

      await act(async () => { await awaitWriteOperation(result.current.handleKeepItem('thought-1', 'introduction'), () => undefined); });
      expect(result.current.highlightedItems).not.toHaveProperty('thought-1');

      await act(async () => { await awaitWriteOperation(result.current.handleRevertItem('thought-1', 'introduction'), () => undefined); });
      expect(mockSetContainers).toHaveBeenCalled();

      mockSetContainers.mockClear();
      let keepOperation!: ReturnType<typeof result.current.handleKeepAll>;
      act(() => {
        keepOperation = result.current.handleKeepAll();
      });
      await act(async () => {
        await awaitWriteOperation(keepOperation, () => undefined);
      });
      expect(result.current.isDiffModeActive).toBe(false);

      // Re-activate diff mode and revert all
      mockSortItemsWithAI.mockResolvedValue(changedItems);
      await act(async () => {
        await result.current.handleAiSort('introduction');
      });
      await act(async () => { await awaitWriteOperation(result.current.handleRevertAll('introduction'), () => undefined); });
      expect(result.current.highlightedItems).toEqual({});
      expect(mockSetContainers).toHaveBeenCalled();
    });
  });

  describe('state management', () => {
    it('updates derived state and triggers persistence in a single test', async () => {
      const mockSetContainers = jest.fn();
      const changedItems = [{ ...mockContainers.introduction[0], outlinePointId: 'intro-1' }];
      mockSortItemsWithAI.mockResolvedValue(changedItems);
      const { result } = renderHook(() => useAiSortingDiff({ ...defaultProps, setContainers: mockSetContainers }));
      await act(async () => {
        await result.current.handleAiSort('introduction');
      });
      expect(mockSetContainers).toHaveBeenCalled();

      await act(async () => { await awaitWriteOperation(result.current.handleKeepItem('thought-1', 'introduction'), () => undefined); });
      expect(mockUpdateStructure).toHaveBeenCalledWith(
        'sermon-1', expect.any(Object), mockSermon.structure, expect.objectContaining({ thoughtIds: ['thought-1'] }),
      );

      act(() => result.current.setHighlightedItems({ 'test-item': { type: 'moved' } }));
      expect(result.current.highlightedItems).toEqual({ 'test-item': { type: 'moved' } });
      act(() => result.current.setIsDiffModeActive(true));
      expect(result.current.isDiffModeActive).toBe(true);
      act(() => result.current.setPreSortState({ introduction: [] }));
      expect(result.current.preSortState).toEqual({ introduction: [] });
    });
  });

  describe('persistence edge cases', () => {
    it('keeps AI review pending through local capture, blocks duplicates, and can retry a refused capture', async () => {
      const changedItems = [{ ...mockContainers.introduction[0], outlinePointId: 'intro-1' }];
      mockSortItemsWithAI.mockResolvedValueOnce(changedItems);
      const hook = renderHook(() => {
        const [containers, setContainers] = React.useState<Record<string, Item[]>>(mockContainers);
        return useAiSortingDiff({ ...defaultProps, containers, setContainers });
      });

      await act(async () => {
        await hook.result.current.handleAiSort('introduction');
      });
      expect(hook.result.current.isDiffModeActive).toBe(true);
      expect(Object.keys(hook.result.current.highlightedItems).length).toBeGreaterThan(0);
      expect(hook.result.current.preSortState).not.toBeNull();

      const failedStructureCapture = deferred<unknown>();
      mockUpdateStructure.mockReturnValueOnce(failedStructureCapture.promise);

      let firstOperation!: ReturnType<typeof hook.result.current.handleKeepAll>;
      act(() => {
        firstOperation = hook.result.current.handleKeepAll();
      });
      let firstFinished = false;
      const firstWaiting = awaitWriteOperation(firstOperation, () => undefined).then(() => {
        firstFinished = true;
      });

      await act(async () => {
        await nextMacrotask();
      });

      expect(mockUpdateThought).not.toHaveBeenCalled();
      expect(mockUpdateStructure).toHaveBeenCalledTimes(1);
      expect(firstFinished).toBe(false);
      expect(hook.result.current.isDiffModeActive).toBe(true);
      expect(Object.keys(hook.result.current.highlightedItems).length).toBeGreaterThan(0);
      expect(hook.result.current.preSortState).not.toBeNull();
      const thoughtWrites = mockUpdateThought.mock.calls.length;
      const structureWrites = mockUpdateStructure.mock.calls.length;

      act(() => {
        hook.result.current.handleKeepAll();
      });
      expect(mockUpdateThought).toHaveBeenCalledTimes(thoughtWrites);
      expect(mockUpdateStructure).toHaveBeenCalledTimes(structureWrites);

      const refusal = Object.assign(new Error('Local capture refused'), { code: 'capture-refused' });
      await act(async () => {
        failedStructureCapture.reject(refusal);
        await expect(firstWaiting).rejects.toMatchObject({ code: 'capture-refused' });
      });

      expect(hook.result.current.isDiffModeActive).toBe(true);
      expect(Object.keys(hook.result.current.highlightedItems).length).toBeGreaterThan(0);
      expect(hook.result.current.preSortState).not.toBeNull();

      const retryStructureCapture = deferred<unknown>();
      mockUpdateStructure.mockReturnValueOnce(retryStructureCapture.promise);
      let retryOperation!: ReturnType<typeof hook.result.current.handleKeepAll>;
      act(() => {
        retryOperation = hook.result.current.handleKeepAll();
      });
      const retryWaiting = awaitWriteOperation(retryOperation, () => undefined);

      await act(async () => {
        retryStructureCapture.resolve(undefined);
        await retryWaiting;
      });
      expect(hook.result.current.isDiffModeActive).toBe(false);
    });

    it('keeps the AI proposal available to retry when local capture is refused', async () => {
      const refusal = Object.assign(new Error('Missing or insufficient permissions.'), {
        code: 'permission-denied',
        name: 'FirebaseError',
      });
      const changedItems = [{ ...mockContainers.introduction[0], outlinePointId: 'intro-1' }];
      mockSortItemsWithAI.mockResolvedValueOnce(changedItems);
      mockUpdateStructure.mockRejectedValueOnce(refusal);

      const hook = renderHook(() => {
        const [containers, setContainers] = React.useState<Record<string, Item[]>>(mockContainers);
        return { containers, sort: useAiSortingDiff({ ...defaultProps, containers, setContainers }) };
      });

      await act(async () => {
        await hook.result.current.sort.handleAiSort('introduction');
      });
      expect(hook.result.current.sort.isDiffModeActive).toBe(true);

      await act(async () => {
        const submission = hook.result.current.sort.handleKeepAll();
        await expect(awaitWriteOperation(submission, () => undefined))
          .rejects.toMatchObject({ code: 'permission-denied' });
      });

      expect(hook.result.current.containers.introduction[0]?.outlinePointId).toBe('intro-1');
      expect(hook.result.current.sort.isDiffModeActive).toBe(true);
      expect(Object.keys(hook.result.current.sort.highlightedItems).length).toBeGreaterThan(0);
      expect(hook.result.current.sort.preSortState).not.toBeNull();
      expect(mockToast.error).toHaveBeenCalledWith(expect.anything());
    });

    it('filters local thoughts out of AI sort requests and captures accepted placement only', async () => {
      const localContainers: Record<string, Item[]> = {
        ...mockContainers,
        introduction: [
          { id: 'local-1', content: 'Pending local thought', requiredTags: ['intro'], customTagNames: [] },
          { ...mockContainers.introduction[0] },
        ],
      };
      mockSortItemsWithAI.mockResolvedValueOnce([
        { ...mockContainers.introduction[0], outlinePointId: 'intro-1' },
      ]);

      const keepAllHook = renderHook(() =>
        {
          const [containers, setContainers] = React.useState<Record<string, Item[]>>(localContainers);
          return useAiSortingDiff({
            ...defaultProps,
            containers,
            setContainers,
          });
        }
      );

      await act(async () => {
        await keepAllHook.result.current.handleAiSort('introduction');
      });

      expect(mockSortItemsWithAI).toHaveBeenCalledWith(
        'introduction',
        [mockContainers.introduction[0]],
        'sermon-1',
        mockSermonPoints.introduction
      );

      let keepOperation!: ReturnType<typeof keepAllHook.result.current.handleKeepAll>;
      act(() => {
        keepOperation = keepAllHook.result.current.handleKeepAll();
      });
      await act(async () => {
        await awaitWriteOperation(keepOperation, () => undefined);
      });

      expect(mockUpdateThought).not.toHaveBeenCalled();
      expect(mockUpdateStructure).toHaveBeenCalledWith(
        'sermon-1',
        expect.objectContaining({ introduction: ['thought-1'] }),
        mockSermon.structure,
        expect.objectContaining({ captureReview: true, thoughtIds: ['thought-1'], thoughtUpdates: [{
          thought: expect.objectContaining({ id: 'thought-1', outlinePointId: 'intro-1' }),
          baseThought: expect.objectContaining({ id: 'thought-1' }),
        }] }),
      );
      expect(mockToast.success).toHaveBeenCalled();

      mockSortItemsWithAI.mockResolvedValueOnce([
        { ...mockContainers.introduction[0], outlinePointId: 'intro-1' },
      ]);
      const revertHook = renderHook(() =>
        {
          const [containers, setContainers] = React.useState<Record<string, Item[]>>(localContainers);
          return useAiSortingDiff({
            ...defaultProps,
            containers,
            setContainers,
          });
        }
      );

      await act(async () => {
        await revertHook.result.current.handleAiSort('introduction');
      });

      await act(async () => { await awaitWriteOperation(revertHook.result.current.handleRevertItem('thought-1', 'introduction'), () => undefined); });

      expect(mockUpdateStructure).toHaveBeenCalledTimes(1);
      expect(mockUpdateThought).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('coalesces error scenarios', async () => {
      jest.clearAllMocks();
      mockSortItemsWithAI.mockRejectedValueOnce(new Error('Network error'));
      const { result } = renderHook(() => useAiSortingDiff(defaultProps));
      await act(async () => {
        await result.current.handleAiSort('introduction');
      });
      expect(mockToast.error).toHaveBeenCalled();
      mockToast.error.mockClear();

      mockSortItemsWithAI.mockResolvedValueOnce({ success: false, error: 'Invalid response' } as any);
      const invalidResult = renderHook(() => useAiSortingDiff(defaultProps));
      await act(async () => {
        await invalidResult.result.current.handleAiSort('introduction');
      });
      expect(mockToast.error).toHaveBeenCalled();
      mockToast.error.mockClear();

      mockSortItemsWithAI.mockClear();

      const noSermonHook = renderHook(() => useAiSortingDiff({ ...defaultProps, sermon: null as any }));
      await act(async () => {
        await noSermonHook.result.current.handleAiSort('introduction');
      });
      expect(mockSortItemsWithAI).not.toHaveBeenCalled();
    });
  });

  describe('performance and optimization', () => {
    it('enforces dataset limits and triggers debounced saves together', async () => {
      const largeItems = Array.from({ length: 25 }, (_, i) => ({
        id: `thought-${i}`,
        content: `Test thought ${i}`,
        requiredTags: ['intro'],
        customTagNames: [],
      }));
      const largeHook = renderHook(() =>
        useAiSortingDiff({ ...defaultProps, containers: { ...mockContainers, introduction: largeItems } }),
      );
      await act(async () => {
        await largeHook.result.current.handleAiSort('introduction');
      });
      expect(mockSortItemsWithAI).toHaveBeenCalledWith(
        'introduction',
        largeItems,
        'sermon-1',
        mockSermonPoints.introduction,
      );

      const overflowItems = Array.from({ length: 30 }, (_, i) => ({
        id: `thought-${i}`,
        content: `Overflow thought ${i}`,
        requiredTags: ['intro'],
        customTagNames: [],
      }));
      const overflowHook = renderHook(() =>
        useAiSortingDiff({ ...defaultProps, containers: { ...mockContainers, introduction: overflowItems } }),
      );
      await act(async () => {
        await overflowHook.result.current.handleAiSort('introduction');
      });
      expect(mockToast.warning).toHaveBeenCalled();
      mockToast.warning.mockClear();

      mockSortItemsWithAI.mockResolvedValue([{ ...mockContainers.introduction[0], outlinePointId: 'intro-1' }]);
      const debounceHook = renderHook(() => useAiSortingDiff(defaultProps));
      await act(async () => {
        await debounceHook.result.current.handleAiSort('introduction');
      });
      await act(async () => { await awaitWriteOperation(debounceHook.result.current.handleKeepItem('thought-1', 'introduction'), () => undefined); });
      expect(mockUpdateStructure).toHaveBeenCalledWith(
        'sermon-1', expect.any(Object), mockSermon.structure, expect.objectContaining({ thoughtIds: ['thought-1'] }),
      );
    });
  });

  describe('integration scenarios', () => {
    it('runs AI sorting end-to-end across sections once', async () => {
      const mockSetContainers = jest.fn();
      const hook = renderHook(() => useAiSortingDiff({ ...defaultProps, setContainers: mockSetContainers }));
      await act(async () => {
        await hook.result.current.handleAiSort('main');
      });
      expect(mockSortItemsWithAI).toHaveBeenCalledWith('main', mockContainers.main, 'sermon-1', mockSermonPoints.main);

      mockSortItemsWithAI.mockResolvedValue([{ ...mockContainers.introduction[0], outlinePointId: 'intro-1' }]);
      await act(async () => {
        await hook.result.current.handleAiSort('introduction');
      });
      let keepOperation!: ReturnType<typeof hook.result.current.handleKeepAll>;
      act(() => {
        keepOperation = hook.result.current.handleKeepAll();
      });
      await act(async () => {
        await awaitWriteOperation(keepOperation, () => undefined);
      });
      expect(hook.result.current.isDiffModeActive).toBe(false);
      expect(mockSetContainers).toHaveBeenCalled();
    });
  });
});
