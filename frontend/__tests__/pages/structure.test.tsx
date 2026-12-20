import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import StructurePage from '@/(pages)/(private)/sermons/[id]/structure/page';
import { useSermonStructureData } from '@/hooks/useSermonStructureData';

// Import necessary hooks for mocking
import { useSermonActions } from '@/(pages)/(private)/sermons/[id]/structure/hooks/useSermonActions';

import { createMockSermon, createMockThought, createMockSermonPoint, mockTranslations, createMockHookReturn as baseHookReturn, createMockItem } from '../../test-utils/structure-test-utils';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';

import { documentEngineHarness } from '../../test-utils/documentEngineHarness';
import { TestProviders } from '../../test-utils/test-providers';

/** The engine-only data hook always hands the page `retry` and `syncFromEngine`; the shared stand-in predates them. */
const createMockHookReturn = (...args: Parameters<typeof baseHookReturn>) => ({
  ...baseHookReturn(...args),
  retry: jest.fn(),
  syncFromEngine: jest.fn(),
});

// The page runs on the data engine: it mounts inside the sermon's document provider, over the real
// engine with only the server and the browser transport replaced. The board's own data hook stays
// mocked, so each test decides what the board shows.
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const mockUseSearchParams = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), prefetch: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => mockUseSearchParams(),
  usePathname: jest.fn().mockReturnValue('/sermons/sermon-123/structure'),
  useParams: jest.fn(() => ({ id: 'sermon-123' })),
}));

// Mock feature hooks
jest.mock('@/hooks/useSermonStructureData');
jest.mock('@/(pages)/(private)/sermons/[id]/structure/hooks/useSermonActions');

const mockedUseSermonStructureData = useSermonStructureData as jest.Mock;
const mockedUseSermonActions = useSermonActions as jest.Mock;

jest.mock('@/services/sortAI.service', () => ({
  sortItemsWithAI: jest.fn().mockResolvedValue([]),
}));

// Keep the real module underneath: this fake overrides only the tokens the test
// cares about, and everything else the tree reads — the chip palette included —
// still resolves. A blanket replacement makes any token added later come back
// `undefined` and crashes a render that has nothing to do with this suite.
jest.mock('@/utils/themeColors', () => ({
  ...jest.requireActual('@/utils/themeColors'),
  SERMON_SECTION_COLORS: {
    introduction: { base: '#3b82f6', bg: 'bg-blue-50', darkBg: 'bg-blue-900/20', text: 'text-blue-900', darkText: 'text-blue-100', border: 'border-blue-200', darkBorder: 'border-blue-800', hover: 'hover:bg-blue-100', darkHover: 'hover:bg-blue-800/30' },
    mainPart: { base: '#8b5cf6', bg: 'bg-purple-50', darkBg: 'bg-purple-900/20', text: 'text-purple-900', darkText: 'text-purple-100', border: 'border-purple-200', darkBorder: 'border-purple-800', hover: 'hover:bg-purple-100', darkHover: 'hover:bg-purple-800/30' },
    conclusion: { base: '#10b981', bg: 'bg-green-50', darkBg: 'bg-green-900/20', text: 'text-green-900', darkText: 'text-green-100', border: 'border-green-200', darkBorder: 'border-green-800', hover: 'hover:bg-green-100', darkHover: 'hover:bg-green-800/30' },
  },
  UI_COLORS: {
    neutral: { bg: 'bg-white', darkBg: 'bg-gray-800', text: 'text-gray-900', darkText: 'text-gray-100', border: 'border-gray-200', darkBorder: 'border-gray-700' },
    muted: { text: 'text-gray-600', darkText: 'text-gray-400' },
    success: { bg: 'bg-green-600', darkBg: 'bg-green-700', text: 'text-white', darkText: 'text-white' },
  },
  getFocusModeButtonColors: jest.fn(() => ({
    darkBg: 'dark:bg-gray-800',
    darkText: 'dark:text-gray-200',
  })),
  getTagStyling: jest.fn(() => ({
    bg: 'bg-blue-50',
    text: 'text-blue-800',
  })),
}));

jest.mock('@/components/ExportButtons', () => ({
  __esModule: true,
  default: () => <div data-testid="export-buttons">Export Buttons</div>,
}));

// Mock RichMarkdownEditor (TipTap) with a plain textarea so getByDisplayValue works
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ value, onChange, placeholder }: any) => (
    <textarea
      data-testid="mock-rich-editor"
      value={value}
      onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
      placeholder={placeholder}
    />
  ),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === 'structure.addThoughtToSection' && options?.section) {
        return `Add thought to ${options.section}`;
      }
      if (options?.defaultValue) return options.defaultValue as string;
      return mockTranslations[key] || key;
    },
  }),
}));

jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn(), loading: jest.fn() },
}));

jest.mock('lodash/debounce', () =>
  jest.fn((fn) => {
    const debouncedFn = (...args: any[]) => fn(...args);
    debouncedFn.cancel = jest.fn();
    debouncedFn.flush = jest.fn();
    return debouncedFn;
  })
);

function StructureOnEngine() {
  return (
    <TestProviders>
      <DataEngineProvider>
        <StructurePage />
      </DataEngineProvider>
    </TestProviders>
  );
}

describe('Structure Page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const harness = documentEngineHarness({
      resource: { collection: 'sermons', id: 'sermon-123' },
      metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Test Sermon', verse: '', date: '2024-01-01', thoughts: [] },
    });
    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    mockUseSearchParams.mockReturnValue({
      get: jest.fn((param: string) => {
        if (param === 'sermonId') return 'sermon-123';
        return null;
      }),
    });

    // Default mocks
    mockedUseSermonActions.mockReturnValue({
      editingItem: null,
      addingThoughtToSection: null,
      handleEdit: jest.fn(),
      handleCloseEdit: jest.fn(),
      handleAddThoughtToSection: jest.fn(),
    });
  });

  describe('Loading and Error States', () => {
    it('covers loading, error, and empty sermon fallbacks in one pass', () => {
      const fallbackScenarios = [
        {
          description: 'loading state',
          hookState: () => ({
            ...createMockHookReturn(null),
            loading: true,
          }),
          assert: () => expect(screen.getByTestId('structure-skeleton')).toBeInTheDocument(),
        },
        {
          description: 'error state',
          hookState: () => ({
            ...createMockHookReturn(null),
            error: 'Error loading sermon',
          }),
          assert: () => expect(screen.getByText(/error/i)).toBeInTheDocument(),
        },
        {
          description: 'sermon not found',
          hookState: () => createMockHookReturn(null),
          assert: () => expect(screen.getByText(/sermon not found/i)).toBeInTheDocument(),
        },
      ];

      for (const scenario of fallbackScenarios) {
        mockedUseSermonStructureData.mockReturnValue(scenario.hookState());
        render(
      <StructureOnEngine />
    );
        scenario.assert();
        cleanup();
      }
    });

    it('shows StructurePageSkeleton with isFocusMode when loading with focus URL params', async () => {
      mockUseSearchParams.mockReturnValue({
        get: jest.fn((param: string) => {
          if (param === 'sermonId') return 'sermon-123';
          if (param === 'mode') return 'focus';
          if (param === 'section') return 'introduction';
          return null;
        }),
      });
      mockedUseSermonStructureData.mockReturnValue({
        ...createMockHookReturn(null),
        loading: true,
      });

      render(
      <StructureOnEngine />
    );

      expect(screen.getByTestId('structure-skeleton')).toBeInTheDocument();
      // Skeleton with isFocusMode uses flex layout (single column) - both branches covered
      const skeleton = screen.getByTestId('structure-skeleton');
      expect(skeleton).toHaveClass('animate-pulse');
    });
  });

  describe('Basic Rendering', () => {
    it('should render sermon and columns', async () => {
      const mockSermon = createMockSermon({
        title: 'Test Sermon',
        thoughts: [
          createMockThought({ id: 't1', text: 'Thought 1', tags: ['intro'] }),
          createMockThought({ id: 't2', text: 'Thought 2', tags: ['main'] }),
        ],
        structure: { introduction: ['t1'], main: ['t2'], conclusion: [], ambiguous: [] },
      });

      const containers = {
        introduction: [createMockItem({ id: 't1', content: 'Thought 1', requiredTags: ['intro'] })],
        main: [createMockItem({ id: 't2', content: 'Thought 2', requiredTags: ['main'] })],
        conclusion: [],
        ambiguous: [],
      };

      mockedUseSermonStructureData.mockReturnValue(createMockHookReturn(mockSermon, containers));

      render(
      <StructureOnEngine />
    );

      await waitFor(() => {
        // Sermon title appears in the header as "Structure Test Sermon"
        expect(screen.getByText(/Test Sermon/)).toBeInTheDocument();
        // Find column headers by their specific styling
        const introHeaders = screen.getAllByText('Introduction');
        expect(introHeaders.length).toBeGreaterThan(0);
        const mainHeaders = screen.getAllByText('Main Part');
        expect(mainHeaders.length).toBeGreaterThan(0);
        const conclusionHeaders = screen.getAllByText('Conclusion');
        expect(conclusionHeaders.length).toBeGreaterThan(0);
      });
    });
  });

  describe('The width a thought gets', () => {
    /**
     * Side space the board takes on ONE side of a thought's text, read from the classes between the text and the page's
     * root (jsdom lays nothing out). `sm` adds the classes a window from 640px up obeys.
     */
    const sideSpace = (text: HTMLElement, width: 'phone' | 'sm') => {
      const space = { px: 0, border: 0 };
      for (let node: HTMLElement | null = text; node && node.id !== 'shell'; node = node.parentElement) {
        const classes = Array.from(node.classList);
        // The first pattern that a class answers; a class behind `sm:` wins over any class without it.
        const value = (...names: string[]) => (width === 'sm' ? ['sm:', ''] : ['']).flatMap(prefix => names.map(name => prefix + name))
          .map(name => classes.find(item => item.startsWith(name) && /^[\d.]+(rem\])?$/.test(item.slice(name.length)))?.slice(name.length))
          .find(found => found !== undefined);
        // A side class this reader does not know would take width unseen: name it instead.
        const unread = classes.filter(item => /^(sm:)?-?[pm][xlrse]?-/.test(item)
          && !/^(sm:)?(-?mx|px|p)-[\d.]+$/.test(item) && item !== 'px-[var(--point-lane-padding)]');
        if (unread.length) throw new Error(`side space not read: ${unread.join(' ')}`);
        const lane = value('[--point-lane-padding:');
        space.px += lane ? parseFloat(lane) * 16 : Number(value('px-', 'p-') ?? 0) * 4;
        const outward = classes.some(item => item.startsWith('-mx-')) && !(width === 'sm' && classes.includes('sm:mx-0'));
        if (outward) space.px -= Number(value('-mx-') ?? 0) * 4;
        space.border += classes.includes('border-2') ? 2 : classes.includes('border') ? 1 : 0;
      }
      return space;
    };

    it('gives a phone the empty space around the frames, keeps every frame, and leaves wider windows as they were', async () => {
      const sermon = createMockSermon({
        thoughts: [createMockThought({ id: 't1', text: 'Thought 1', tags: ['intro'], outlinePointId: 'op1' })],
        structure: { introduction: ['t1'], main: [], conclusion: [], ambiguous: [] },
        outline: { introduction: [createMockSermonPoint({ id: 'op1', text: 'Point 1' })], main: [], conclusion: [] },
      });
      mockedUseSermonStructureData.mockReturnValue(createMockHookReturn(sermon, {
        introduction: [createMockItem({ id: 't1', content: 'Thought 1', requiredTags: ['intro'], outlinePointId: 'op1' })],
        main: [], conclusion: [], ambiguous: [],
      }, sermon.outline));
      render(<div id="shell"><StructureOnEngine /></div>);
      const text = await screen.findByText('Thought 1');

      // The three frames a thought is dropped by: the section and the point (2px each), the card (1px).
      expect(sideSpace(text, 'phone').border).toBe(5);
      // 4 (section) + 4 (point) + 8 (card), with the board standing 8px into the shell's own 16px margin.
      expect(sideSpace(text, 'phone').px).toBe(8);
      // From 640px: the page's 16, the section's 16, the point's 16 and the card's 20.
      expect(sideSpace(text, 'sm')).toEqual({ px: 68, border: 5 });
    });
  });

  describe('Drop Zones', () => {
    it('should display drop zones', async () => {
      const mockSermon = createMockSermon({
        thoughts: [createMockThought({ id: 't1', text: 'Thought 1', tags: ['intro'], outlinePointId: 'op1' })],
        structure: { introduction: ['t1'], main: [], conclusion: [], ambiguous: [] },
        outline: { introduction: [createMockSermonPoint({ id: 'op1', text: 'Point 1' })], main: [], conclusion: [] },
      });

      const containers = {
        introduction: [createMockItem({ id: 't1', content: 'Thought 1', outlinePointId: 'op1' })],
        main: [],
        conclusion: [],
        ambiguous: [],
      };

      mockedUseSermonStructureData.mockReturnValue(
        createMockHookReturn(mockSermon, containers, mockSermon.outline)
      );

      render(
      <StructureOnEngine />
    );

      await waitFor(() => {
        expect(screen.getAllByText(/drop thoughts here/i).length).toBeGreaterThan(0);
      });
    });
  });

  describe('Interactions', () => {
    it('carries a thought card under the hand: a copy with its words follows, the gap opens where it stood', async () => {
      const mockSermon = createMockSermon({
        thoughts: [createMockThought({ id: 't1', text: 'Dragging Thought', tags: ['intro'] })],
      });
      const containers = {
        introduction: [createMockItem({ id: 't1', content: 'Dragging Thought', requiredTags: ['intro'] })],
        main: [],
        conclusion: [],
        ambiguous: [],
      };

      const hookReturn = createMockHookReturn(mockSermon, containers);
      mockedUseSermonStructureData.mockReturnValue(hookReturn);

      render(
    <StructureOnEngine />
  );

      // jsdom lays nothing out: the card is given its rectangle, and a mouse presses it and travels.
      const card = (await screen.findByText('Dragging Thought')).closest('[data-mover-item]') as HTMLElement;
      card.getBoundingClientRect = () => ({ left: 0, top: 300, width: 300, height: 144, right: 300, bottom: 444, x: 0, y: 300, toJSON: () => ({}) }) as DOMRect;
      const pointer = (type: string, y: number) =>
        Object.assign(new MouseEvent(type, { clientX: 150, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }), { pointerId: 1, pointerType: 'mouse' });
      const caughtUp = hookReturn.syncFromEngine.mock.calls.length;
      act(() => { card.dispatchEvent(pointer('pointerdown', 360)); });
      act(() => { window.dispatchEvent(pointer('pointermove', 380)); });

      expect(card).not.toBeVisible();
      // The board holds still while the card is in the hand: the engine's rebuild waits.
      expect(hookReturn.syncFromEngine).toHaveBeenCalledTimes(caughtUp);
      expect(document.querySelector('[data-mover-copy]')).toHaveTextContent('Dragging Thought');
      expect(card.parentElement?.closest('[data-mover-container]')?.querySelector('[data-mover-gap]')).toHaveStyle('height: 144px');
      // Called off: the card is back where it stood, nothing in the hand.
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
      expect(card).toBeVisible();
      expect(document.querySelector('[data-mover-copy], [data-mover-gap]')).toBeNull();
      // …and catches up once the hand lets go.
      await waitFor(() => expect(hookReturn.syncFromEngine).toHaveBeenCalledTimes(caughtUp + 1));
    });

    it('opens the engine thought from the editing card identity', async () => {
      const thought = createMockThought({ id: 't1', text: 'Editing Content' });
      const mockSermon = createMockSermon({ thoughts: [thought] });
      const harness = documentEngineHarness({
        resource: { collection: 'sermons', id: 'sermon-123' },
        metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false },
        value: { userId: 'owner', title: 'Test Sermon', verse: '', date: '2024-01-01', thoughts: [{ ...thought }] },
      });
      jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
      const containers = {
        introduction: [],
        main: [],
        conclusion: [],
        ambiguous: [],
      };

      mockedUseSermonStructureData.mockReturnValue(createMockHookReturn(mockSermon, containers));

      // Mock editing state
      mockedUseSermonActions.mockReturnValue({
        editingItem: createMockItem({ id: 't1', content: 'An older projection' }),
        addingThoughtToSection: null,
        handleEdit: jest.fn(),
        handleCloseEdit: jest.fn(),
        handleAddThoughtToSection: jest.fn(),
      });

      render(
    <StructureOnEngine />
  );

      expect(await screen.findByDisplayValue('Editing Content')).toBeInTheDocument();
      expect(screen.queryByDisplayValue('An older projection')).not.toBeInTheDocument();
    });
  });
});
