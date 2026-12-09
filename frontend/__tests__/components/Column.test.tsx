jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useOutlineTitleDraftSession: jest.fn(),
}));

jest.mock('@heroicons/react/24/outline', () => {
  const mockIcon = (name: string) => (props: any) => <svg {...props} data-testid={`icon-${name}`} />;
  return {
    ...jest.requireActual('@heroicons/react/24/outline'),
    QuestionMarkCircleIcon: mockIcon('question'),
    PlusIcon: mockIcon('plus'),
    PencilIcon: mockIcon('pencil'),
    CheckIcon: mockIcon('check'),
    XMarkIcon: mockIcon('x-mark'),
    TrashIcon: mockIcon('trash'),
    Bars2Icon: mockIcon('bars-2'),
    Bars3Icon: mockIcon('bars-3'),
    ArrowUturnLeftIcon: mockIcon('arrow-uturn'),
    SparklesIcon: mockIcon('sparkles'),
    InformationCircleIcon: mockIcon('info'),
    LightBulbIcon: mockIcon('light-bulb'),
    ChevronLeftIcon: mockIcon('chevron-left'),
    ChevronRightIcon: mockIcon('chevron-right'),
    ChevronDownIcon: mockIcon('chevron-down')
  };
});

jest.mock('@hello-pangea/dnd', () => {
  const React = require('react');
  return {
    DragDropContext: ({ children }: any) => <div data-testid="drag-drop-context">{children}</div>,
    Droppable: ({ children }: any) => (
      <div data-testid="droppable">
        {children({
          innerRef: jest.fn(),
          droppableProps: {},
          placeholder: null,
        })}
      </div>
    ),
    Draggable: ({ children }: any) => (
      <div data-testid="draggable">
        {children(
          {
            innerRef: jest.fn(),
            draggableProps: { style: {} },
            dragHandleProps: { 'data-testid': 'drag-handle' },
          },
          { isDragging: false }
        )}
      </div>
    ),
  };
});

// Mock the i18next library
jest.mock('react-i18next', () => ({
  useTranslation: () => {
    return {
      t: (key: string, options?: any) => {
        const translations: Record<string, string> = {
          'structure.recordAudio': 'Record voice note',
          'structure.focusMode': 'Focus Mode',
          'structure.normalMode': 'Normal Mode',
          'structure.noEntries': 'No entries',
          'structure.outlinePoints': 'SermonOutline Points',
          'structure.addPointButton': 'Add outline point',
          'structure.addPointPlaceholder': 'Enter new outline point',
          'structure.editPointPlaceholder': 'Edit outline point',
          'structure.outlineSavedSuccess': 'SermonOutline saved',
          'structure.deletePointConfirm': options?.text ? `Are you sure you want to delete this outline point: "${options.text}"?` : 'Are you sure?',
          'structure.addThoughtToSection': options?.section ? `Add thought to ${options.section}` : 'Add thought',
          'structure.addThoughtToPoint': options?.point ? `Add thought to “${options.point}”` : 'Add thought',
          'structure.sortButton': 'Сортировать',
          'structure.sorting': 'Сортировка...',
          'structure.sortInfo': 'Sorting only processes unassigned thoughts, up to 25 at a time.',
          'structure.unassignedThoughts': 'Unassigned Thoughts',
          'structure.aiSuggestions': 'AI Suggestions',
          'structure.acceptAll': 'Accept All',
          'structure.acceptAllChanges': 'Accept all remaining',
          'structure.rejectAll': 'Reject All',
          'structure.rejectAllChanges': 'Reject all suggestions',
          'structure.outlinePointsExist': 'SermonOutline points already exist',
          'structure.generateSermonPoints': 'Generate outline points',
          'structure.generate': 'Generate',
          'structure.markAsReviewed': 'Mark as reviewed',
          'structure.markAsUnreviewed': 'Mark as unreviewed',
          'structure.lockPointThoughts': 'Lock all thoughts in this outline point',
          'structure.unlockPointThoughts': 'Unlock all thoughts in this outline point',
          'structure.outlineHelp.ariaLabel': 'Quick help for outline point',
          'structure.introductionInfo.ariaLabel': 'Introduction guidance',
          'structure.conclusionInfo.ariaLabel': 'Conclusion guidance',
          'common.generating': 'Generating...',
          'errors.saveOutlineError': 'Failed to save outline',
          'common.save': 'Save',
          'common.cancel': 'Cancel',
          'common.edit': 'Edit',
          'common.delete': 'Delete',
          'buttons.saving': 'Saving'
        };
        return translations[key] || options?.defaultValue || key;
      }
    };
  }
}));

// Mock toast notifications
jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn()
  }
}));

jest.mock('@/hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true
}));

// Mock outline service
jest.mock('@/services/outline.service', () => ({
  generateSermonPointsForSection: jest.fn(() => Promise.resolve([]))
}));

// Mock models
jest.mock('@/models/models', () => ({
  Item: jest.fn(),
  SermonPoint: jest.fn(),
  SermonOutline: jest.fn()
}));

// Mock theme colors
// Keep the real module underneath: this fake overrides only the tokens the test
// cares about, and everything else the tree reads — the chip palette included —
// still resolves. A blanket replacement makes any token added later come back
// `undefined` and crashes a render that has nothing to do with this suite.
jest.mock('@/utils/themeColors', () => ({
  ...jest.requireActual('@/utils/themeColors'),
  SERMON_SECTION_COLORS: {
    introduction: {
      base: '#d97706',
      light: '#f59e0b',
      dark: '#b45309',
      bg: 'bg-amber-50',
      darkBg: 'bg-amber-900/40',
      border: 'border-amber-200',
      darkBorder: 'border-amber-800',
      hover: 'hover:bg-amber-100',
      darkHover: 'hover:bg-amber-900/40',
      text: 'text-amber-800',
      darkText: 'text-amber-200'
    },
    mainPart: {
      base: '#2563eb',
      light: '#3b82f6',
      dark: '#1d4ed8',
      bg: 'bg-blue-50',
      darkBg: 'bg-blue-900/20',
      border: 'border-blue-200',
      darkBorder: 'border-blue-800',
      hover: 'hover:bg-blue-100',
      darkHover: 'hover:bg-blue-900/40',
      text: 'text-blue-800',
      darkText: 'text-blue-200'
    },
    conclusion: {
      base: '#16a34a',
      light: '#22c55e',
      dark: '#15803d',
      bg: 'bg-green-50',
      darkBg: 'bg-green-900/30',
      border: 'border-green-200',
      darkBorder: 'border-green-800',
      hover: 'hover:bg-green-100',
      darkHover: 'hover:bg-green-900/40',
      text: 'text-green-800',
      darkText: 'text-green-200'
    }
  },
  UI_COLORS: {
    neutral: {
      bg: 'bg-gray-50',
      darkBg: 'bg-gray-800',
      border: 'border-gray-200',
      darkBorder: 'border-gray-700',
      text: 'text-gray-800',
      darkText: 'text-gray-100'
    },
    muted: {
      text: 'text-gray-500',
      darkText: 'text-gray-400'
    },
    success: {
      bg: 'bg-green-50',
      darkBg: 'bg-green-900/30',
      border: 'border-green-300',
      darkBorder: 'border-green-800',
      text: 'text-green-800',
      darkText: 'text-green-200'
    }
  }
}));

// Mock react-markdown to prevent ESM errors
jest.mock('react-markdown', () => (props: any) => <>{props.children}</>);

// Mock the AudioRecorder component
jest.mock('../../app/components/AudioRecorder', () => ({
  AudioRecorder: (props: any) => (
    <div
      data-testid="audio-recorder-component"
      className={`${props.className || ''} ${props.variant === "mini" ? "space-y-2" : "space-y-4"}`}
    >
      <div className={`flex flex-col sm:flex-row items-start sm:items-center gap-4 ${props.variant === "mini" ? "flex-col gap-2" : ""}`}>
        <button
          data-testid="record-button"
          className={`${props.variant === "mini" ? "min-w-full px-3 py-2 text-sm" : "min-w-[200px] px-6 py-3"} rounded-xl font-medium`}
          onClick={props.onRecordingComplete ? () => props.onRecordingComplete(new Blob()) : undefined}
        >
          {props.variant === "mini" ? "Mini Audio Recorder" : "Standard Audio Recorder"}
        </button>
      </div>
    </div>
  )
}));

// Mock dynamic thought service used by audio recorder
jest.mock('@/services/thought.service', () => ({
  createAudioThought: jest.fn(async () => ({ id: 'th1', content: 'Audio Thought', customTagNames: [] }))
}));

// Mock the ExportButtons component
jest.mock('@components/ExportButtons', () => {
  return function MockExportButtons(props: any) {
    return (
      <div data-testid="export-buttons-container">
        <button onClick={() => props.getExportContent('plain', { includeTags: false })} data-testid="export-txt-button">
          TXT
        </button>
        <button onClick={() => props.getExportContent('markdown', { includeTags: false })} data-testid="export-word-button">
          Word
        </button>
      </div>
    );
  };
});

// Mock the SortableItem component
jest.mock('../../app/components/SortableItem', () => {
  return function MockSortableItem(props: any) {
    return (
      <div
        data-testid={`sortable-item-${props.item?.id || 'unknown'}`}
        data-sub-point={props.locationContext?.subPointText || ''}
      >
        <span>{props.item?.content || 'Mock Item'}</span>
        {props.locationContext?.subPointText && (
          <span data-testid={`subpoint-chip-${props.item?.id || 'unknown'}`}>
            {props.locationContext.subPointText}
          </span>
        )}
      </div>
    );
  };
});

// Mock ExportButtons component
jest.mock('../../app/components/ExportButtons', () => {
  const MockExportButtons = () => {
    return React.createElement('div', { 'data-testid': 'export-buttons-container' },
      React.createElement('button', { key: 'txt' }, 'Export TXT'),
      React.createElement('button', { key: 'pdf' }, 'Export PDF'),
      React.createElement('button', { key: 'word' }, 'Export Word')
    );
  };
  return MockExportButtons;
});

// Mock FocusRecorderButton component
jest.mock('../../app/components/FocusRecorderButton', () => ({
  FocusRecorderButton: (props: any) => (
    <div data-testid="focus-recorder-button">
      <button onClick={props.onRecordingComplete}>Focus Recorder</button>
    </div>
  )
}));

// Mock Icons
jest.mock('@/components/Icons', () => ({
  MicrophoneIcon: (props: any) => <svg {...props} data-testid="microphone-icon" />,
  SwitchViewIcon: (props: any) => <svg {...props} data-testid="switch-view-icon" />
}));

import { act, cleanup, render as rtlRender, screen, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';
import { toast } from 'sonner';

import { OutlineTitleDraftNotices, OutlineTitleDraftScope, outlineTitleDraftResource } from '@/components/plan-editor/OutlineTitleDrafts';
import { StructureWriterContext, type StructureWriter } from '@/components/sermon/structureWriter';
import { installStorageHarness } from '@/data-engine/__tests__/storageHarness';
import { createOutlineTitleDraftStore } from '@/data-engine/outlineTitleDrafts.client';
import { useOutlineTitleDraftSession } from '@/data-engine/react.client';
import { Item, type SermonOutline } from '@/models/models';
import { MoverBoard, moverContainerProps, useMoverItem } from '@/mover/react';
import { generateSermonPointsForSection } from '@/services/outline.service';

import Column from '../../app/components/Column';
import { runScenarios } from '../../test-utils/scenarioRunner';

import '@testing-library/jest-dom';

/** Every plan write the column makes goes through the structure writer; this one only records it. */
const mockWriter: StructureWriter = {
  updateStructure: jest.fn(),
  updateThought: jest.fn(),
  deleteThought: jest.fn(),
  updateSermonOutline: jest.fn(async (_sermonId: string, outline: SermonOutline) => outline),
};
const updateSermonOutline = mockWriter.updateSermonOutline as jest.Mock;

const render = (ui: React.ReactElement) =>
  rtlRender(ui, {
    wrapper: ({ children }) => (
      <StructureWriterContext.Provider value={mockWriter}>{children}</StructureWriterContext.Provider>
    ),
  });

/**
 * A column on the mover with a thought in the hand: a card from elsewhere is lifted, and the hand is moved over places
 * of the column. jsdom lays nothing out, so each place is given its rectangle by hand.
 */
function CarriedCard() {
  const { props } = useMoverItem('carried', 'thought');
  return <div {...props} data-testid="carried-card">Carried</div>;
}
const moverRect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const moverPointer = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }), { pointerId: 1, pointerType: 'mouse' });
function renderWithThoughtInHand(ui: React.ReactElement, places: Array<[string, DOMRect]>) {
  const view = render(
    <MoverBoard onPlace={jest.fn()}>
      <div {...moverContainerProps('elsewhere', 'thought')}><CarriedCard /></div>
      {ui}
    </MoverBoard>,
  );
  const card = screen.getByTestId('carried-card');
  card.getBoundingClientRect = () => moverRect(0, 2000, 300, 100);
  places.forEach(([selector, box]) => { (document.querySelector(selector) as HTMLElement).getBoundingClientRect = () => box; });
  act(() => { card.dispatchEvent(moverPointer('pointerdown', 150, 2050)); });
  act(() => { window.dispatchEvent(moverPointer('pointermove', 150, 2070)); });
  const moveTo = (x: number, y: number) => act(() => { window.dispatchEvent(moverPointer('pointermove', x, y)); });
  const letGo = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  return { ...view, moveTo, letGo };
}

describe('Column Component', () => {
  const mockItems: Item[] = [
    { id: '1', content: 'Item 1', customTagNames: [] },
    { id: '2', content: 'Item 2', customTagNames: [] }
  ];

  beforeEach(() => {
  });

  describe('Rendering and Props', () => {
    it('covers rendering permutations in a single scenario run', async () => {
      await runScenarios(
        [
          {
            name: 'renders default column content',
            run: () => {
              render(<Column id="intro" title="Introduction" items={mockItems} />);
              expect(screen.getByText('Introduction')).toBeInTheDocument();
              expect(screen.getByText('Item 1')).toBeInTheDocument();
              expect(screen.getByText('Item 2')).toBeInTheDocument();
            }
          },
          {
            name: 'shows focus toggle when enabled',
            run: () => {
              render(
                <Column
                  id="intro"
                  title="Introduction"
                  items={mockItems}
                  showFocusButton={true}
                  onToggleFocusMode={jest.fn()}
                />
              );
              expect(screen.getByTitle('Focus Mode')).toBeInTheDocument();
            }
          },
          {
            name: 'hides focus toggle when disabled',
            run: () => {
              render(<Column id="intro" title="Introduction" items={mockItems} showFocusButton={false} />);
              expect(screen.queryByText('Focus Mode')).not.toBeInTheDocument();
            }
          },
          {
            name: 'indicates focus mode label when active',
            run: () => {
              render(<Column id="intro" title="Introduction" items={mockItems} isFocusMode={true} />);
              expect(screen.getByText('SermonOutline Points')).toBeInTheDocument();
            }
          },
          {
            name: 'respects custom className props',
            run: () => {
              const { container } = render(
                <Column id="intro" title="Introduction" items={mockItems} className="custom-class" />
              );
              expect(container.firstChild).toHaveClass('custom-class');
            }
          },
          {
            name: 'shows fallback text when there are no entries',
            run: () => {
              render(<Column id="intro" title="Introduction" items={[]} />);
              expect(screen.getByText('No entries')).toBeInTheDocument();
            }
          },
          {
            name: 'renders outline points when provided',
            run: () => {
              render(
                <Column
                  id="intro"
                  title="Introduction"
                  items={mockItems}
                  outlinePoints={[
                    { id: '1', text: 'Point 1' },
                    { id: '2', text: 'Point 2' }
                  ]}
                />
              );
              expect(screen.getAllByText('Point 1')).toHaveLength(2);
              expect(screen.getAllByText('Point 2')).toHaveLength(2);
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  it('handles focus toggles and layouts in one pass', async () => {
    await runScenarios(
      [
        {
          name: 'triggers focus toggle callback',
          run: () => {
            const mockToggleFocus = jest.fn();
            render(
              <Column
                id="introduction"
                title="Introduction"
                items={mockItems}
                showFocusButton={true}
                isFocusMode={false}
                onToggleFocusMode={mockToggleFocus}
              />
            );
            fireEvent.click(screen.getByTitle('Focus Mode'));
            expect(mockToggleFocus).toHaveBeenCalledWith('introduction');
          }
        },
        {
          name: 'renders stacked layout in focus mode',
          run: () => {
            const { container } = render(
              <Column
                id="introduction"
                title="Introduction"
                items={mockItems}
                showFocusButton={true}
                isFocusMode={true}
                onToggleFocusMode={() => { }}
              />
            );
            expect(container.querySelector('.space-y-3')).toBeInTheDocument();
          }
        }
      ],
      { afterEachScenario: cleanup }
    );
  });

  // New tests for outline point operations in focus mode
  describe('SermonOutline Point Operations in Focus Mode', () => {
    const mockToggleFocus = jest.fn();

    beforeEach(() => {
      // Reset mocks
      updateSermonOutline.mockClear();
      mockToggleFocus.mockClear();
      (toast.success as jest.Mock).mockClear();
      (toast.error as jest.Mock).mockClear();


      // Mock setTimeout to execute immediately
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('adds a new outline point and saves in focus mode', async () => {
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(12345);

      render(
        <Column
          id="introduction"
          title="Introduction"
          items={[]}
          isFocusMode={true}
          sermonId="sermon-123"
          outlinePoints={[]}
        />
      );

      fireEvent.click(screen.getByText('Add outline point'));
      const input = screen.getByPlaceholderText('Enter new outline point');
      fireEvent.change(input, {
        target: { value: '"new point' }
      });
      expect(input).toHaveValue('"New point');
      fireEvent.click(screen.getByLabelText('Save'));

      await act(async () => {
        jest.runOnlyPendingTimers();
      });

      await waitFor(() => expect(updateSermonOutline).toHaveBeenCalled());
      const [sermonId, outline] = updateSermonOutline.mock.calls[0];
      expect(sermonId).toBe('sermon-123');
      expect(outline.introduction).toHaveLength(1);
      expect(outline.introduction[0].text).toBe('"New point');

      nowSpy.mockRestore();
    });

    it('generates outline points and persists them', async () => {
      (generateSermonPointsForSection as jest.Mock).mockResolvedValue([
        { id: 'gen-1', text: 'Generated Point' }
      ]);

      render(
        <Column
          id="introduction"
          title="Introduction"
          items={[]}
          isFocusMode={true}
          sermonId="sermon-123"
          outlinePoints={[]}
        />
      );

      fireEvent.click(screen.getByText('Generate'));

      await waitFor(() => {
        expect(generateSermonPointsForSection).toHaveBeenCalledWith('sermon-123', 'introduction');
      });

      await act(async () => {
        jest.runOnlyPendingTimers();
      });

      await waitFor(() => expect(updateSermonOutline).toHaveBeenCalled());
    });
  });

  // Tests for sorting button and export buttons in focus mode
  describe('Point AI Sort and Export Buttons in Focus Mode', () => {
    const mockGetExportContent = jest.fn(() => Promise.resolve('Example content'));
    const mockAiSortPoint = jest.fn();
    const pointItems = [
      { id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' },
      { id: '2', content: 'Item 2', customTagNames: [], outlinePointId: 'point1' },
    ];
    const baseFocusProps = {
      id: 'introduction',
      title: 'Introduction',
      items: pointItems,
      isFocusMode: true,
      outlinePoints: [{ id: 'point1', text: 'Introduction Point 1' }],
    };

    beforeEach(() => {
      mockGetExportContent.mockClear();
      mockAiSortPoint.mockClear();
    });

    it('covers sort/export controls without redundant cases', async () => {
      await runScenarios(
        [
          {
            name: 'renders point-level AI sort button and removes old sidebar sort CTA',
            run: () => {
              render(<Column {...baseFocusProps} onAiSortPoint={mockAiSortPoint} />);
              const button = screen.getByTestId('outline-point-ai-sort-point1');
              expect(button).toHaveClass('bg-amber-50');
              expect(screen.queryByText('Сортировать')).not.toBeInTheDocument();
            }
          },
          {
            name: 'omits point AI sort button when handler missing',
            run: () => {
              render(<Column {...baseFocusProps} />);
              expect(screen.queryByTestId('outline-point-ai-sort-point1')).not.toBeInTheDocument();
            }
          },
          {
            name: 'fires onAiSortPoint with outline point id',
            run: () => {
              render(<Column {...baseFocusProps} onAiSortPoint={mockAiSortPoint} />);
              fireEvent.click(screen.getByTestId('outline-point-ai-sort-point1'));
              expect(mockAiSortPoint).toHaveBeenCalledWith('point1');
            }
          },
          {
            name: 'shows spinner on the active outline point during loading',
            run: () => {
              render(
                <Column
                  {...baseFocusProps}
                  onAiSortPoint={mockAiSortPoint}
                  isLoading={true}
                  sortingOutlinePointId="point1"
                />
              );
              const button = screen.getByTestId('outline-point-ai-sort-point1');
              expect(button).toBeDisabled();
              expect(button?.querySelector('svg.animate-spin')).toBeInTheDocument();
            }
          },
          {
            name: 'disables point AI sort when fewer than two unlocked thoughts are available',
            run: () => {
              render(
                <Column
                  {...baseFocusProps}
                  items={[{ id: '1', content: 'Only thought', customTagNames: [], outlinePointId: 'point1' }]}
                  onAiSortPoint={mockAiSortPoint}
                />
              );
              expect(screen.getByTestId('outline-point-ai-sort-point1')).toBeDisabled();
            }
          },
          {
            name: 'allows point AI sort for two unlocked thoughts without a pending guard',
            run: () => {
              render(
                <Column
                  {...baseFocusProps}
                  items={[
                    { id: 'local-1', content: 'Pending local thought', customTagNames: [], outlinePointId: 'point1' },
                    { id: '2', content: 'Stable thought', customTagNames: [], outlinePointId: 'point1' },
                  ]}
                  onAiSortPoint={mockAiSortPoint}
                />
              );
              expect(screen.getByTestId('outline-point-ai-sort-point1')).toBeEnabled();
            }
          },
          // Temporarily skipped due to complex ExportButtons dependencies
          // TODO: Re-enable once ExportButtons component dependencies are properly mocked
          // {
          //   name: 'renders export buttons when data provider exists',
          //   run: () => {
          //     render(
          //       <Column
          //         {...baseFocusProps}
          //         sermonId="sermon-123"
          //         getExportContent={mockGetExportContent}
          //       />
          //     );
          //     expect(screen.getByTestId('export-buttons-container')).toBeInTheDocument();
          //   }
          // },
          {
            name: 'hides export buttons without provider',
            run: () => {
              render(<Column {...baseFocusProps} />);
              expect(screen.queryByTestId('export-buttons-container')).not.toBeInTheDocument();
            }
          },
          {
            name: 'fires Accept/Reject All controls in diff mode',
            run: () => {
              const onKeepAll = jest.fn();
              const onRevertAll = jest.fn();
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={[{ id: '1', content: 'Item 1', customTagNames: [] }]}
                  isDiffModeActive={true}
                  highlightedItems={{ '1': { type: 'assigned' as const } }}
                  onKeepAll={onKeepAll}
                  onRevertAll={onRevertAll}
                />
              );

              fireEvent.click(screen.getByText('Accept All'));
              fireEvent.click(screen.getByText('Reject All'));

              expect(onKeepAll).toHaveBeenCalledWith('introduction');
              expect(onRevertAll).toHaveBeenCalledWith('introduction');
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  // Tests for hover styles and UI details in focus mode
  describe('Hover Styles and UI Details in Focus Mode', () => {
    const mockSermonPoints = {
      introduction: [
        { id: 'point1', text: 'Existing outline point' }
      ],
      mainPart: [],
      conclusion: []
    };

    const mockToggleFocus = jest.fn();
    const focusScaffold = {
      title: 'Introduction',
      id: 'introduction',
      items: [] as Item[],
      showFocusButton: true,
      isFocusMode: true,
      onToggleFocusMode: mockToggleFocus
    } as const;

    beforeEach(() => {
      mockToggleFocus.mockClear();
    });

    it('covers hover cues and accent UI pieces together', async () => {
      await runScenarios(
        [
          {
            name: 'sidebar outline entries gain hover background',
            run: () => {
              render(
                <Column
                  {...focusScaffold}
                  outlinePoints={mockSermonPoints.introduction}
                />
              );
              const sidebarPoint = screen
                .getAllByText('Existing outline point')
                .map(el => el.closest('li'))
                .find(Boolean) as HTMLElement;
              expect(sidebarPoint).toHaveClass('hover:bg-white/15');
              const row = within(sidebarPoint).getByRole('button', { name: 'Edit' }).closest('.row');
              expect(row).toContainElement(within(sidebarPoint).getByText('Existing outline point'));
              expect(within(sidebarPoint).getByRole('button', { name: 'Delete' }).parentElement).toHaveClass('actions');
            }
          },
          {
            name: 'edit/delete controls share hover styles',
            run: () => {
              render(
                <Column
                  {...focusScaffold}
                  outlinePoints={mockSermonPoints.introduction}
                />
              );
              expect(screen.getByLabelText('Edit')).toHaveClass('hover:text-white');
              expect(screen.getByLabelText('Delete')).toHaveClass('hover:text-white');
            }
          },
          {
            name: 'sidebar title does not change layout when hover actions are revealed',
            run: () => {
              const longPointText = 'О практике жизни, доверия и ежедневного следования за Богом';
              render(
                <Column
                  {...focusScaffold}
                  outlinePoints={[{ id: 'point1', text: longPointText }]}
                  thoughtsPerSermonPoint={{ point1: 4 }}
                />
              );
              const sidebarPoint = screen
                .getAllByText(longPointText)
                .map(el => el.closest('li'))
                .find(Boolean) as HTMLElement;
              const label = within(sidebarPoint).getByText(longPointText);
              const textSlot = label.parentElement as HTMLElement;
              const actionsRail = screen.getByLabelText('Edit').parentElement as HTMLElement;
              const badge = within(sidebarPoint).getByText('4');

              expect(label).toHaveClass('break-words');
              expect(label).toHaveClass('whitespace-normal');
              expect(label).not.toHaveClass('truncate');
              expect(label).not.toHaveClass('group-hover:truncate');
              expect(textSlot).toHaveClass('pr-20');
              expect(textSlot.className).not.toContain('group-hover:pr-');
              expect(textSlot).not.toHaveClass('transition-[padding]');
              expect(actionsRail).toHaveClass('absolute');
              expect(actionsRail).toHaveClass('top-1/2');
              expect(actionsRail).toHaveClass('-translate-y-1/2');
              expect(actionsRail).toHaveClass('bg-black/10');
              expect(actionsRail).toHaveClass('actions');
              expect(badge).toHaveClass('absolute');
              expect(badge).toHaveClass('right-0');
              expect(badge).toHaveClass('top-1/2');
              expect(badge).toHaveClass('-translate-y-1/2');
            }
          },
          {
            name: 'sidebar outline entries offer the grip that carries them, a new point too',
            run: () => {
              render(
                <MoverBoard onPlace={jest.fn()}>
                  <Column
                    {...focusScaffold}
                    outlinePoints={[{ id: 'outline-point-1', text: 'New outline point' }]}
                  />
                </MoverBoard>
              );
              const sidebarPoint = screen
                .getAllByText('New outline point')
                .map(el => el.closest('li'))
                .find(Boolean) as HTMLElement;
              const grip = within(sidebarPoint).getByTestId('point-grip-outline-point-1');

              expect(sidebarPoint).toHaveAttribute('data-mover-item', 'outline-point-1');
              expect(grip).toHaveClass('cursor-grab');
              expect(grip).toHaveAttribute('data-gesture-ignore', 'true');
              expect(within(grip).getByTestId('icon-bars-3')).toBeInTheDocument();
            }
          },
          {
            name: 'add outline point cta keeps hover tokens',
            run: () => {
              render(<Column {...focusScaffold} />);
              const addButton = screen.getByText('Add outline point').closest('button');
              expect(addButton).toHaveClass('hover:bg-white/20');
              expect(addButton).toHaveClass('hover:text-white');
            }
          },
          {
            name: 'outline point header exposes the AI sort affordance',
            run: () => {
              render(
                <Column
                  {...focusScaffold}
                  items={[
                    { id: '1', content: 'First item', customTagNames: [], outlinePointId: 'point1' },
                    { id: '2', content: 'Second item', customTagNames: [], outlinePointId: 'point1' },
                  ]}
                  outlinePoints={[{ id: 'point1', text: 'Existing outline point' }]}
                  onAiSortPoint={jest.fn()}
                />
              );
              expect(screen.getByTestId('outline-point-ai-sort-point1')).toBeInTheDocument();
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  // Tests for outline points functionality in focus mode
  describe('SermonOutline Points Functionality in Focus Mode', () => {
    const mockSermonPoints = [
      { id: 'point1', text: 'Introduction Point 1' },
      { id: 'point2', text: 'Introduction Point 2' }
    ];

    const mockItems = [
      { id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' },
      { id: '2', content: 'Item 2', customTagNames: [], outlinePointId: 'point2' },
      { id: '3', content: 'Unassigned Item', customTagNames: [] }
    ];
    it('exercises outline behaviors in focus mode through scenarios', async () => {
      await runScenarios(
        [
          {
            name: 'groups outline points and thoughts',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItems}
                  isFocusMode={true}
                  outlinePoints={mockSermonPoints}
                  thoughtsPerSermonPoint={{ point1: 1, point2: 1 }}
                />
              );
              expect(screen.getAllByText('Introduction Point 1')).toHaveLength(2);
              expect(screen.getAllByText('Introduction Point 2')).toHaveLength(2);
              expect(screen.getByText('Item 1')).toBeInTheDocument();
              expect(screen.getByText(/Unassigned Thoughts \(1\)/)).toBeInTheDocument();
            }
          },
          {
            name: 'exposes add-thought control per outline point in focus mode',
            run: () => {
              const onAddThought = jest.fn();
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={[]}
                  isFocusMode={true}
                  outlinePoints={[{ id: 'point1', text: 'Introduction Point 1' }]}
                  onAddThought={onAddThought}
                />
              );
              fireEvent.click(screen.getByTitle('Add thought to “Introduction Point 1”'));
              expect(onAddThought).toHaveBeenCalledWith('introduction', 'point1');
            }
          },
          {
            name: 'renders badge counts for outline points',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItems}
                  isFocusMode={true}
                  outlinePoints={mockSermonPoints}
                  thoughtsPerSermonPoint={{ point1: 1, point2: 1 }}
                />
              );
              expect(screen.getAllByText('1')).toHaveLength(2);
            }
          },
          {
            name: 'keeps outline badge fixed outside the title flow',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItems}
                  isFocusMode={true}
                  outlinePoints={mockSermonPoints}
                  thoughtsPerSermonPoint={{ point1: 1, point2: 1 }}
                />
              );
              const pointLabel = screen.getAllByText('Introduction Point 1')
                .map(el => el.closest('li'))
                .find(Boolean) as HTMLElement;
              expect(pointLabel).toBeInTheDocument();
              const badge = within(pointLabel).getByText('1') as HTMLElement;
              const textNode = within(pointLabel).getByText('Introduction Point 1');
              expect(badge).toHaveClass('absolute');
              expect(badge).toHaveClass('tabular-nums');
              expect(textNode).not.toContainElement(badge);
            }
          },
          {
            name: 'shows empty unassigned section when everything mapped',
            run: () => {
              const itemsWithAllAssigned = [
                { id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' },
                { id: '2', content: 'Item 2', customTagNames: [], outlinePointId: 'point2' }
              ];
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={itemsWithAllAssigned}
                  isFocusMode={true}
                  outlinePoints={mockSermonPoints}
                  thoughtsPerSermonPoint={{ point1: 1, point2: 1 }}
                />
              );
              expect(screen.getByText(/Unassigned Thoughts \(0\)/)).toBeInTheDocument();
            }
          },
          {
            name: 'falls back to simple list when outline points missing',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItems}
                  isFocusMode={true}
                  outlinePoints={[]}
                />
              );
              expect(screen.queryByText(/Unassigned Thoughts/)).not.toBeInTheDocument();
            }
          },
          {
            name: 'keeps outline columns even with zero items',
            run: () => {
              const outlinePointsOnly = [{ id: 'p1', text: 'Focus SermonOutline Point' }];
              const { container } = render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={[]}
                  isFocusMode={true}
                  outlinePoints={outlinePointsOnly}
                />
              );
              expect(container.querySelector('.md\\:min-w-\\[500px\\]')).toHaveTextContent('Focus SermonOutline Point');
              expect(screen.getByText(/Unassigned Thoughts \(0\)/)).toBeInTheDocument();
            }
          },
          {
            name: 'generate outline points flow delegated elsewhere',
            run: () => {
              expect(true).toBe(true);
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  // Tests for outline points display in normal mode
  describe('SermonOutline Points Display in Normal Mode', () => {
    const mockSermonPoints = [
      { id: 'point1', text: 'Introduction Point 1' },
      { id: 'point2', text: 'Introduction Point 2' }
    ];

    const mockItems = [
      { id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' },
      { id: '2', content: 'Item 2', customTagNames: [], outlinePointId: 'point2' },
      { id: '3', content: 'Unassigned Item', customTagNames: [] }
    ];

    it.each([false, true])('shows a thought whose point is missing in the unassigned lane (focus mode %s)', (isFocusMode) => {
      const live = { id: 'linked', content: 'Thought at an existing point', customTagNames: [], outlinePointId: 'point1' };
      const missing = { id: 'missing', content: 'Thought at a deleted point', customTagNames: [], outlinePointId: 'deleted' };
      const free = { id: 'free', content: 'Unassigned thought', customTagNames: [] };
      const { container } = render(<Column
        id="introduction" title="Introduction" items={[live, missing, free]} outlinePoints={mockSermonPoints} isFocusMode={isFocusMode}
      />);
      const lane = container.querySelector<HTMLElement>('[data-mover-container="thoughts/introduction//"]');
      if (!lane) throw new Error('Unassigned thought lane is missing');

      expect(within(lane).getByText(missing.content)).toBeInTheDocument();
      expect(within(lane).getByText(free.content)).toBeInTheDocument();
      expect(within(lane).queryByText(live.content)).toBeNull();
      expect(screen.getByText(live.content)).toBeInTheDocument();
      expect(screen.getByText('Unassigned Thoughts (2)')).toBeInTheDocument();
    });

    it('validates outline rendering in normal mode via scenarios', async () => {
      await runScenarios(
        [
          {
            name: 'renders outline and grouped thoughts',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItems}
                  outlinePoints={mockSermonPoints}
                  thoughtsPerSermonPoint={{ point1: 1, point2: 1 }}
                />
              );
              expect(screen.getAllByText('Introduction Point 1')).toHaveLength(2);
              expect(screen.getByText('Item 1')).toBeInTheDocument();
              expect(screen.getByText(/Unassigned Thoughts \(1\)/)).toBeInTheDocument();
            }
          },
          {
            name: 'shows badges for outline and unassigned counts',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItems}
                  outlinePoints={mockSermonPoints}
                  thoughtsPerSermonPoint={{ point1: 1, point2: 1 }}
                />
              );
              expect(screen.getAllByText('1')).toHaveLength(3);
            }
          },
          {
            name: 'keeps empty-unassigned section visible',
            run: () => {
              const itemsWithAllAssigned = [
                { id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' },
                { id: '2', content: 'Item 2', customTagNames: [], outlinePointId: 'point2' }
              ];
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={itemsWithAllAssigned}
                  outlinePoints={mockSermonPoints}
                  thoughtsPerSermonPoint={{ point1: 1, point2: 1 }}
                />
              );
              expect(screen.getByText(/Unassigned Thoughts \(0\)/)).toBeInTheDocument();
            }
          },
          {
            name: 'falls back to flat list without outline points',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItems}
                  outlinePoints={[]}
                />
              );
              expect(screen.queryByText(/Unassigned Thoughts/)).not.toBeInTheDocument();
            }
          },
          {
            name: 'renders subpoint controls inside structure outline points',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={[
                    { id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' }
                  ]}
                  outlinePoints={[
                    {
                      id: 'point1',
                      text: 'Introduction Point 1',
                      subPoints: [{ id: 'sub-1', text: 'Sub-point A', position: 0 }]
                    }
                  ]}
                  thoughtsPerSermonPoint={{ point1: 1 }}
                  onOutlineUpdate={jest.fn()}
                />
              );

              expect(screen.getAllByText('Sub-point A').length).toBeGreaterThan(0);
              expect(screen.getByTestId('sub-point-lane-sub-1')).toBeInTheDocument();
              expect(screen.getByText('Add sub-point')).toBeInTheDocument();
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });

    beforeEach(() => {
      installStorageHarness();
      const store = createOutlineTitleDraftStore();
      const sessions = new Map<string, ReturnType<typeof store.forDocument>>();
      jest.mocked(useOutlineTitleDraftSession).mockImplementation((owner, resource) => {
        if (!owner) return null;
        const key = JSON.stringify([owner, resource]);
        if (!sessions.has(key)) sessions.set(key, store.forDocument(owner, resource));
        return sessions.get(key) ?? null;
      });
    });

    it.each(['point', 'subpoint'])('keeps an unsubmitted %s title accessible after the saved row is removed', async target => {
      const onOutlineUpdate = jest.fn();
      const point = { id: 'point', text: 'Opening point', subPoints: [{ id: 'sub', text: 'Opening subpoint', position: 1 }] };
      const neighbor = { id: 'neighbor', text: 'Neighbor before removal' };
      const props = { id: 'main', title: 'Main', sermonId: 'sermon-1', items: [], onOutlineUpdate };
      const board = (outlinePoints: SermonOutline['main']) =>
        <OutlineTitleDraftScope owner="owner" resource={outlineTitleDraftResource('sermons', `sermon-title-removal-${target}`)}>
          <OutlineTitleDraftNotices />
          <Column {...props} outlinePoints={outlinePoints} />
        </OutlineTitleDraftScope>;
      const view = render(board([point, neighbor]));
      if (target === 'point') {
        fireEvent.click(screen.getByRole('heading', { name: point.text }));
      } else {
        // A sub-point is renamed in its own lane (the structure page has no list of sub-points above).
        fireEvent.click(within(screen.getByTestId('sub-point-drop-sub')).getByRole('button', { name: 'Edit' }));
      }
      const draft = 'These words were typed before the saved removal';
      const opening = target === 'point' ? point.text : point.subPoints[0].text;
      fireEvent.change(screen.getByDisplayValue(opening), { target: { value: draft } });
      expect(screen.getByDisplayValue(draft)).toBeVisible();

      const remaining = { ...neighbor, text: 'Neighbor saved with removal' };
      const stored = target === 'point' ? [remaining] : [{ ...point, subPoints: [] }, remaining];
      view.rerender(board(stored));

      expect((await screen.findAllByText(remaining.text)).some(element => element.isConnected)).toBe(true);
      expect(screen.queryByRole('heading', { name: draft })).not.toBeInTheDocument();
      expect(screen.queryByDisplayValue(draft) ?? screen.queryByText(draft, { exact: true })).toBeVisible();
      expect(onOutlineUpdate).not.toHaveBeenCalled();
      view.unmount();
      render(board(stored));
      expect(await screen.findByDisplayValue(draft)).toHaveAttribute('readonly');
    });

    it('isolates a detached title by owner and document, and discards only after confirmation', async () => {
      const point = { id: 'point', text: 'Initial title' };
      const other = { id: 'other', text: 'Another point' };
      const board = (owner: string, resource: string, points: SermonOutline['main']) =>
        <OutlineTitleDraftScope owner={owner} resource={outlineTitleDraftResource('sermons', resource)}>
          <OutlineTitleDraftNotices />
          <Column id="main" title="Main" items={[]} outlinePoints={points} />
        </OutlineTitleDraftScope>;
      const view = render(board('outline-owner', 'untouched-sermon', [point]));
      fireEvent.click(screen.getByRole('heading', { name: point.text }));
      view.rerender(board('outline-owner', 'untouched-sermon', [other]));
      await screen.findByRole('heading', { name: other.text });
      expect(screen.queryByRole('region', { name: 'structure.unsubmittedTitle.heading' })).not.toBeInTheDocument();
      view.rerender(board('outline-owner', 'first-sermon', [point]));
      fireEvent.click(await screen.findByRole('heading', { name: point.text }));
      const draft = 'Title from the first owner and sermon';
      fireEvent.change(screen.getByDisplayValue(point.text), { target: { value: draft } });

      view.rerender(board('another-owner', 'first-sermon', [other]));
      expect(screen.queryByDisplayValue(draft)).not.toBeInTheDocument();
      view.rerender(board('outline-owner', 'second-sermon', [other]));
      expect(screen.queryByDisplayValue(draft)).not.toBeInTheDocument();
      view.rerender(board('outline-owner', 'first-sermon', [other]));
      const recovered = await screen.findByDisplayValue(draft);
      const notice = screen.getByRole('region', { name: 'structure.unsubmittedTitle.heading' });
      fireEvent.click(within(notice).getByRole('button', { name: 'structure.unsubmittedTitle.discard' }));
      expect(recovered).toBeVisible();
      fireEvent.click(within(notice).getByRole('button', { name: 'unsavedDraft.discard' }));
      await waitFor(() => expect(recovered).not.toBeInTheDocument());
      view.unmount();
      render(board('outline-owner', 'first-sermon', [other]));
      expect(screen.queryByDisplayValue(draft)).not.toBeInTheDocument();
    });

    it('allows adding a subpoint from the structure outline surface', async () => {
      const handleOutlineUpdate = jest.fn();
      render(
        <Column
          id="introduction"
          title="Introduction"
          sermonId="sermon-1"
          items={[
            { id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' }
          ]}
          outlinePoints={[
            { id: 'point1', text: 'Introduction Point 1', subPoints: [] }
          ]}
          thoughtsPerSermonPoint={{ point1: 1 }}
          onOutlineUpdate={handleOutlineUpdate}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Add sub-point' }));
      const input = screen.getByPlaceholderText('Sub-point name...');
      fireEvent.change(input, { target: { value: 'sub-point b' } });
      expect(input).toHaveValue('Sub-point b');
      fireEvent.click(screen.getByLabelText('Save'));

      await waitFor(() => {
        expect(handleOutlineUpdate).toHaveBeenCalledWith(expect.objectContaining({
          introduction: [
            expect.objectContaining({
              id: 'point1',
              subPoints: [expect.objectContaining({ text: 'Sub-point b' })],
            }),
          ],
        }));
      });

      expect(screen.queryByPlaceholderText('Sub-point name...')).not.toBeInTheDocument();
    });

    it.each([false, true])('keeps editable reminder notes inside their own cards (focus mode: %s)', async (isFocusMode) => {
      updateSermonOutline.mockClear();

      render(
        <Column
          id="introduction"
          title="Introduction"
          sermonId="sermon-1"
          isFocusMode={isFocusMode}
          items={[
            { id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' }
          ]}
          outlinePoints={[
            {
              id: 'point1',
              text: 'Introduction Point 1',
              note: 'Point reminder',
              subPoints: [
                { id: 'sub-1', text: 'Sub-point A', note: 'Sub reminder', position: 1000 },
                { id: 'sub-2', text: 'Sub-point B', note: 'Other sub reminder', position: 2000 },
              ]
            }
          ]}
          thoughtsPerSermonPoint={{ point1: 1 }}
          onOutlineUpdate={jest.fn()}
          showNotes
        />
      );

      expect(screen.getByText('Point reminder')).toBeInTheDocument();
      expect(screen.getByText('Sub reminder')).toBeInTheDocument();
      const firstSubPoint = screen.getByTestId('sub-point-drop-sub-1');
      const secondSubPoint = screen.getByTestId('sub-point-drop-sub-2');
      expect(within(firstSubPoint).getByText('Sub reminder')).toBeInTheDocument();
      expect(within(firstSubPoint).queryByText('Other sub reminder')).not.toBeInTheDocument();
      expect(within(secondSubPoint).getByText('Other sub reminder')).toBeInTheDocument();
      expect(within(secondSubPoint).queryByText('Sub reminder')).not.toBeInTheDocument();
      expect(screen.getAllByText('Sub reminder')).toHaveLength(1);
      expect(screen.getAllByText('Other sub reminder')).toHaveLength(1);

      const pointNoteHeader = screen.getByText('Point reminder').closest('.rounded-t-lg');
      expect(pointNoteHeader).toBeInTheDocument();
      expect(within(pointNoteHeader as HTMLElement).getByText('Introduction Point 1')).toBeInTheDocument();
      expect(within(pointNoteHeader as HTMLElement).getByText('Point reminder')).toBeInTheDocument();
      expect(within(pointNoteHeader as HTMLElement).queryByText('Sub-point A')).not.toBeInTheDocument();
      expect(within(pointNoteHeader as HTMLElement).queryByText('Sub reminder')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Point reminder'));
      let textarea = screen.getByDisplayValue('Point reminder');
      fireEvent.change(textarea, { target: { value: 'Point reminder updated' } });
      fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter' });

      await waitFor(() => {
        expect(updateSermonOutline).toHaveBeenCalledWith(
          'sermon-1',
          expect.objectContaining({
            introduction: expect.arrayContaining([
              expect.objectContaining({ id: 'point1', note: 'Point reminder updated' }),
            ]),
          }),
          // The base the write merges against. This test is about the reminder text
          // reaching the plan, not about the merge — pinning its value here would
          // make an unrelated test fail whenever the base is refined.
          expect.anything(),
          // …and the collision mode this caller asks for.
          expect.anything(),
          expect.objectContaining({ apply: expect.any(Function) })
        );
      });

      fireEvent.click(screen.getByText('Sub reminder'));
      textarea = screen.getByDisplayValue('Sub reminder');
      fireEvent.change(textarea, { target: { value: 'Sub reminder updated' } });
      fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter' });

      await waitFor(() => {
        expect(updateSermonOutline).toHaveBeenLastCalledWith(
          'sermon-1',
          expect.objectContaining({
            introduction: expect.arrayContaining([
              expect.objectContaining({
                id: 'point1',
                subPoints: expect.arrayContaining([
                  expect.objectContaining({ id: 'sub-1', note: 'Sub reminder updated' }),
                  expect.objectContaining({ id: 'sub-2', note: 'Other sub reminder' }),
                ]),
              }),
            ]),
          }),
          expect.anything(),
          // …and the collision mode this caller asks for.
          expect.anything(),
          expect.objectContaining({ apply: expect.any(Function) })
        );
      });
    });

    it('marks only nested thoughts with a compact subpoint chip', () => {
      render(
        <Column
          id="introduction"
          title="Introduction"
          items={[
            { id: '1', content: 'Nested thought', customTagNames: [], outlinePointId: 'point1', subPointId: 'sub-1' },
            { id: '2', content: 'Direct thought', customTagNames: [], outlinePointId: 'point1' }
          ]}
          outlinePoints={[
            {
              id: 'point1',
              text: 'Introduction Point 1',
              subPoints: [{ id: 'sub-1', text: 'Sub-point A', position: 0 }]
            }
          ]}
          thoughtsPerSermonPoint={{ point1: 2 }}
          onOutlineUpdate={jest.fn()}
        />
      );

      expect(screen.getByTestId('subpoint-chip-1')).toHaveTextContent('Sub-point A');
      expect(screen.queryByTestId('subpoint-chip-2')).not.toBeInTheDocument();
    });

    it('highlights subpoint container when a thought is hovering over it', () => {
      const { moveTo, letGo } = renderWithThoughtInHand(
        <Column
          id="introduction"
          title="Introduction"
          items={[
            { id: '1', content: 'Nested thought', customTagNames: [], outlinePointId: 'point1', subPointId: 'sub-1' }
          ]}
          outlinePoints={[
            {
              id: 'point1',
              text: 'Introduction Point 1',
              subPoints: [{ id: 'sub-1', text: 'Sub-point A', position: 0 }]
            }
          ]}
          thoughtsPerSermonPoint={{ point1: 1 }}
          onOutlineUpdate={jest.fn()}
        />,
        [['[data-testid="sub-point-drop-sub-1"]', moverRect(0, 100, 300, 200)]],
      );

      const subPointDrop = screen.getByTestId('sub-point-drop-sub-1');
      expect(subPointDrop).not.toHaveClass('border-blue-300');
      moveTo(150, 150);
      expect(subPointDrop).toHaveClass('border-blue-300');
      letGo();
      expect(subPointDrop).not.toHaveClass('border-blue-300');
    });

    it('is one lane across the whole body of a section without points, and the gap replaces its «no entries»', () => {
      const sectionLane = '[data-mover-container="thoughts/introduction//"]';
      const { moveTo, letGo, rerender } = renderWithThoughtInHand(
        <Column id="introduction" title="Introduction" items={[]} outlinePoints={[]} onOutlineUpdate={jest.fn()} />,
        [[sectionLane, moverRect(0, 0, 300, 400)]],
      );
      expect(screen.getByText('No entries')).toBeInTheDocument();
      moveTo(150, 350);
      expect(screen.queryByText('No entries')).not.toBeInTheDocument();
      expect(document.querySelector(`${sectionLane} [data-mover-gap]`)).not.toBeNull();
      letGo();
      expect(screen.getByText('No entries')).toBeInTheDocument();
      // With points the body is no lane: the points' lanes and the unassigned one below them are.
      rerender(
        <MoverBoard onPlace={jest.fn()}>
          <Column id="introduction" title="Introduction" items={[]} outlinePoints={[{ id: 'point1', text: 'Point' }]} onOutlineUpdate={jest.fn()} />
        </MoverBoard>,
      );
      expect(document.querySelectorAll(sectionLane)).toHaveLength(1);
      expect(document.querySelector(sectionLane)).toHaveTextContent('Drop thoughts here to unassign them from structure points');
    });

    it('opens a place between two sub-points in the point\'s own lane while a thought is carried', () => {
      const pointLane = '[data-mover-container^="thoughts/introduction/point1/"]';
      const { moveTo, letGo } = renderWithThoughtInHand(
        <Column
          id="introduction"
          title="Introduction"
          items={[
            { id: '1', content: 'Thought A', customTagNames: [], outlinePointId: 'point1', subPointId: 'sub-1', position: 1000 },
            { id: '2', content: 'Thought B', customTagNames: [], outlinePointId: 'point1', subPointId: 'sub-2', position: 2000 }
          ]}
          outlinePoints={[
            {
              id: 'point1',
              text: 'Introduction Point 1',
              subPoints: [
                { id: 'sub-1', text: 'Sub-point A', position: 1000 },
                { id: 'sub-2', text: 'Sub-point B', position: 3000 }
              ]
            }
          ]}
          thoughtsPerSermonPoint={{ point1: 2 }}
          onOutlineUpdate={jest.fn()}
        />,
        [
          [`${pointLane}:not([data-mover-item])`, moverRect(0, 0, 300, 500)],
          ['[data-testid="sub-point-drop-sub-1"]', moverRect(0, 0, 300, 200)],
          ['[data-testid="sub-point-drop-sub-2"]', moverRect(0, 240, 300, 200)],
        ],
      );

      // Between the two boxes, nearer the second: its upper half — the gap stands between them, in the point's lane.
      moveTo(150, 230);
      const gap = document.querySelector('[data-mover-gap]');
      expect(gap?.previousElementSibling).toBe(screen.getByTestId('sub-point-drop-sub-1'));
      expect(gap?.nextElementSibling).toBe(screen.getByTestId('sub-point-drop-sub-2'));
      letGo();
      expect(document.querySelector('[data-mover-gap]')).toBeNull();
    });
  });

  // Tests for dark mode support
  describe('Dark Mode Support', () => {
    const mockItems = [
      { id: '1', content: 'Item 1', customTagNames: [] },
      { id: '2', content: 'Item 2', customTagNames: [] }
    ];
    const focusProps = {
      id: 'introduction',
      title: 'Introduction',
      items: mockItems,
      isFocusMode: true,
      showFocusButton: true,
      onToggleFocusMode: jest.fn()
    } as const;

    it('validates dark mode tokens holistically', async () => {
      await runScenarios(
        [
          {
            name: 'focus sidebar keeps dark styling',
            run: () => {
              const { container } = render(<Column {...focusProps} />);
              const leftSidebar = container.querySelector('.lg\\:w-72');
              expect(leftSidebar?.querySelector('.bg-gray-50.dark\\:bg-gray-800')).toBeInTheDocument();
            }
          },
          {
            name: 'focus sidebar subpoints stay readable on colored dark surfaces',
            run: () => {
              const { container } = render(
                <Column
                  {...focusProps}
                  outlinePoints={[
                    {
                      id: 'point-readable',
                      text: 'Readable Point',
                      subPoints: [{ id: 'sub-readable', text: 'Readable SubPoint', position: 1000 }]
                    }
                  ]}
                  thoughtsPerSermonPoint={{ 'point-readable': 1 }}
                />
              );

              const sidebarSubPoint = screen
                .getAllByText('Readable SubPoint')
                .find((node) => node.closest('li')?.className.includes('dark:text-blue-50/90'));
              const sidebarItem = sidebarSubPoint?.closest('li');
              const sidebarList = sidebarSubPoint?.closest('ul');

              expect(sidebarItem).toHaveClass('text-blue-50/90');
              expect(sidebarItem).toHaveClass('dark:text-blue-50/90');
              expect(sidebarItem).toHaveClass('font-medium');
              expect(sidebarList).toHaveClass('dark:border-blue-100/35');
              const darkGrayNodes = Array.from(container.querySelectorAll('.dark\\:text-gray-500'));
              expect(darkGrayNodes.some((node) => node.textContent?.includes('Readable SubPoint'))).toBe(false);
            }
          },
          {
            name: 'focus content area uses neutral palette',
            run: () => {
              const { container } = render(<Column {...focusProps} />);
              const rightContent = container.querySelector('.md\\:min-w-\\[500px\\]');
              expect(rightContent).toHaveClass('bg-gray-50');
              expect(rightContent).toHaveClass('dark:bg-gray-800');
            }
          },
          {
            name: 'normal mode container retains dark classes',
            run: () => {
              const { container } = render(
                <Column id="introduction" title="Introduction" items={mockItems} />
              );
              const normalContainer = container.querySelector('.min-h-\\[300px\\]');
              expect(normalContainer).toHaveClass('bg-gray-50');
              expect(normalContainer).toHaveClass('dark:bg-gray-800');
            }
          },
          {
            name: 'AI suggestions banner honors dark colors',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItems}
                  isDiffModeActive={true}
                  highlightedItems={{ '1': { type: 'assigned' as const } }}
                  onKeepAll={jest.fn()}
                  onRevertAll={jest.fn()}
                />
              );
              const aiSection = screen.getByText(/AI Suggestions/).closest('div');
              expect(aiSection).toHaveClass('dark:bg-gray-800');
              expect(aiSection).toHaveClass('dark:border-gray-700');
            }
          },
          {
            name: 'unassigned panel keeps dark borders',
            run: () => {
              const outlinePoints = [{ id: 'point1', text: 'Introduction Point 1' }];
              const items = [
                { id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' },
                { id: '2', content: 'Unassigned Item', customTagNames: [] }
              ];
              const { container } = render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={items}
                  outlinePoints={outlinePoints}
                  thoughtsPerSermonPoint={{ point1: 1 }}
                />
              );
              expect(container.querySelector('.border-t.dark\\:border-gray-700')).toBeInTheDocument();
              expect(container.querySelector('.text-gray-500.dark\\:text-gray-400')).toBeInTheDocument();
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  // Tests for theme colors usage
  describe('Theme Colors Usage', () => {
    const mockItems = [
      { id: '1', content: 'Item 1', customTagNames: [] },
      { id: '2', content: 'Item 2', customTagNames: [] }
    ];
    it('validates theme palettes through scenarios', async () => {
      await runScenarios(
        [
          {
            name: 'active point AI sort button uses the amber accent palette',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={[
                    { id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' },
                    { id: '2', content: 'Item 2', customTagNames: [], outlinePointId: 'point1' },
                  ]}
                  isFocusMode={true}
                  outlinePoints={[{ id: 'point1', text: 'Point 1' }]}
                  onAiSortPoint={jest.fn()}
                />
              );
              const sortButton = screen.getByTestId('outline-point-ai-sort-point1');
              expect(sortButton).toHaveClass('bg-amber-50');
              expect(sortButton).toHaveClass('dark:bg-amber-900/30');
            }
          },
          {
            name: 'disabled point AI sort button uses muted treatment',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={[{ id: '1', content: 'Item 1', customTagNames: [], outlinePointId: 'point1' }]}
                  isFocusMode={true}
                  outlinePoints={[{ id: 'point1', text: 'Point 1' }]}
                  onAiSortPoint={jest.fn()}
                />
              );
              const sortButton = screen.getByTestId('outline-point-ai-sort-point1');
              expect(sortButton).toHaveClass('cursor-not-allowed');
              expect(sortButton).toHaveClass('opacity-60');
            }
          },
          {
            name: 'neutral surfaces leverage UI_COLORS',
            run: () => {
              const { container } = render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItems}
                  isFocusMode={true}
                  showFocusButton={true}
                  onToggleFocusMode={jest.fn()}
                />
              );
              const sidebarContainer = container
                .querySelector('.lg\\:w-72')
                ?.querySelector('.bg-gray-50.dark\\:bg-gray-800');
              expect(sidebarContainer).toBeInTheDocument();
            }
          },
          {
            name: 'muted text + success buttons follow palette',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItems}
                  isDiffModeActive={true}
                  highlightedItems={{ '1': { type: 'assigned' as const } }}
                  onKeepAll={jest.fn()}
                  onRevertAll={jest.fn()}
                />
              );
              const aiText = screen.getByText(/AI Suggestions/);
              expect(aiText).toHaveClass('text-gray-500');
              expect(aiText).toHaveClass('dark:text-gray-400');
              const acceptButton = screen.getByText(/Accept All/);
              expect(acceptButton).toHaveClass('bg-green-50');
              expect(acceptButton).toHaveClass('dark:bg-green-900/30');
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  describe('Column with outline points and lock aggregation functionality', () => {
    const mockSermonPoints = [
      { id: 'op1', text: 'Point 1', isReviewed: false },
      { id: 'op2', text: 'Point 2', isReviewed: true },
    ];

    const mockItemsWithSermonPoints: Item[] = [
      {
        id: '1',
        content: 'Thought for point 1',
        outlinePointId: 'op1',
        requiredTags: ['intro'],
        customTagNames: [],
        isLocked: false,
      },
      {
        id: '2',
        content: 'Thought for point 2',
        outlinePointId: 'op2',
        requiredTags: ['intro'],
        customTagNames: [],
        isLocked: true,
      },
    ];
    it('handles review toggles through consolidated scenarios', async () => {
      await runScenarios(
        [
          {
            name: 'renders review toggle actions',
            run: () => {
              const handler = jest.fn();
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItemsWithSermonPoints}
                  outlinePoints={mockSermonPoints}
                  onToggleReviewed={handler}
                />
              );
              expect(screen.getByRole('button', { name: /^Lock all thoughts in this outline point$/i })).toBeInTheDocument();
              expect(screen.getByRole('button', { name: /^Unlock all thoughts in this outline point$/i })).toBeInTheDocument();
            }
          },
          {
            name: 'fires handler with correct arguments',
            run: () => {
              const handler = jest.fn();
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItemsWithSermonPoints}
                  outlinePoints={mockSermonPoints}
                  onToggleReviewed={handler}
                />
              );
              fireEvent.click(screen.getByRole('button', { name: /^Lock all thoughts in this outline point$/i }));
              fireEvent.click(screen.getByRole('button', { name: /^Unlock all thoughts in this outline point$/i }));
              expect(handler).toHaveBeenCalledWith('op1', true);
              expect(handler).toHaveBeenCalledWith('op2', false);
            }
          },
          {
            name: 'hides review actions when handler missing',
            run: () => {
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItemsWithSermonPoints}
                  outlinePoints={mockSermonPoints}
                />
              );
              expect(screen.queryByRole('button', { name: /^Lock all thoughts in this outline point$/i })).not.toBeInTheDocument();
            }
          },
          {
            name: 'handles outline points lacking isReviewed flag',
            run: () => {
              const handler = jest.fn();
              const outlinePointsWithoutFlag = [
                { id: 'op1', text: 'Point 1' },
                { id: 'op2', text: 'Point 2', isReviewed: true }
              ];
              render(
                <Column
                  id="introduction"
                  title="Introduction"
                  items={mockItemsWithSermonPoints}
                  outlinePoints={outlinePointsWithoutFlag}
                  onToggleReviewed={handler}
                />
              );
              fireEvent.click(screen.getByRole('button', { name: /^Lock all thoughts in this outline point$/i }));
              expect(handler).toHaveBeenCalledWith('op1', true);
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  it('allows double-click editing for unlocked outline points and blocks it for locked ones', async () => {
    const unlockedItems: Item[] = [
      { id: 'thought-1', content: 'Unlocked thought', outlinePointId: 'point-1', customTagNames: [], requiredTags: ['intro'], isLocked: false },
    ];
    const lockedItems: Item[] = [
      { id: 'thought-2', content: 'Locked thought', outlinePointId: 'point-2', customTagNames: [], requiredTags: ['intro'], isLocked: true },
    ];

    const { rerender } = render(
      <Column
        id="introduction"
        title="Introduction"
        items={unlockedItems}
        isFocusMode={true}
        outlinePoints={[{ id: 'point-1', text: 'Editable point' }]}
      />
    );

    fireEvent.doubleClick(screen.getAllByText('Editable point')[0]);
    await waitFor(() => {
      expect(screen.getByDisplayValue('Editable point')).toBeInTheDocument();
    });

    rerender(
      <Column
        id="introduction"
        title="Introduction"
        items={lockedItems}
        isFocusMode={true}
        outlinePoints={[{ id: 'point-2', text: 'Locked point' }]}
      />
    );

    fireEvent.doubleClick(screen.getAllByText('Locked point')[0]);
    expect(screen.queryByDisplayValue('Locked point')).not.toBeInTheDocument();
  });

  // Tests for Focus Mode Navigation Arrows and Header Styling
  describe('Focus Mode Navigation and Header Styling', () => {
    const mockNavigate = jest.fn();
    const commonProps = {
      items: [],
      isFocusMode: true,
      onNavigateToSection: mockNavigate,
      showFocusButton: true
    };

    beforeEach(() => {
      mockNavigate.mockClear();
    });

    it('validates navigation arrows and header styles through scenarios', async () => {
      await runScenarios(
        [
          {
            name: 'shows only Next arrow for introduction',
            run: () => {
              render(<Column {...commonProps} id="introduction" title="Introduction" />);
              expect(screen.queryByTestId('icon-chevron-left')).not.toBeInTheDocument();
              expect(screen.getByTestId('icon-chevron-right')).toBeInTheDocument();

              fireEvent.click(screen.getByTestId('icon-chevron-right').closest('button')!);
              expect(mockNavigate).toHaveBeenCalledWith('main');
            }
          },
          {
            name: 'shows both arrows for main part',
            run: () => {
              render(<Column {...commonProps} id="main" title="Main Part" />);
              expect(screen.getByTestId('icon-chevron-left')).toBeInTheDocument();
              expect(screen.getByTestId('icon-chevron-right')).toBeInTheDocument();

              fireEvent.click(screen.getByTestId('icon-chevron-left').closest('button')!);
              expect(mockNavigate).toHaveBeenCalledWith('introduction');

              mockNavigate.mockClear();
              fireEvent.click(screen.getByTestId('icon-chevron-right').closest('button')!);
              expect(mockNavigate).toHaveBeenCalledWith('conclusion');
            }
          },
          {
            name: 'shows only Previous arrow for conclusion',
            run: () => {
              render(<Column {...commonProps} id="conclusion" title="Conclusion" />);
              expect(screen.getByTestId('icon-chevron-left')).toBeInTheDocument();
              expect(screen.queryByTestId('icon-chevron-right')).not.toBeInTheDocument();

              fireEvent.click(screen.getByTestId('icon-chevron-left').closest('button')!);
              expect(mockNavigate).toHaveBeenCalledWith('main');
            }
          },
          {
            name: 'verifies centered header styling and title size',
            run: () => {
              const { container } = render(<Column {...commonProps} id="main" title="Main Part" />);
              const titleHeader = screen.getByText('Main Part');

              // Verify font size class text-xl (down from text-2xl)
              expect(titleHeader).toHaveClass('text-xl');

              // Verify centering container classes using flex-1 and justify-center
              const flexOneContainer = container.querySelector('.flex-1');
              expect(flexOneContainer).toHaveClass('justify-center');

              // Verify navigation buttons have premium hover classes
              const nextButton = screen.getByTestId('icon-chevron-right').closest('button');
              expect(nextButton).toHaveClass('hover:scale-110');
            }
          },
          {
            name: 'hides arrows when onNavigateToSection is missing',
            run: () => {
              render(<Column {...commonProps} id="main" title="Main Part" onNavigateToSection={undefined} />);
              expect(screen.queryByTestId('icon-chevron-left')).not.toBeInTheDocument();
              expect(screen.queryByTestId('icon-chevron-right')).not.toBeInTheDocument();
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });

    it('renders OutlinePointGuidanceTooltip only in main section', () => {
      const mockPoints = [{ id: 'p1', text: 'Some Point' }];

      // Test introduction - should have SectionGuidance but NOT OutlinePointGuidance
      const { rerender } = render(
        <Column
          id="introduction"
          title="Introduction"
          items={[]}
          isFocusMode={true}
          outlinePoints={mockPoints}
        />
      );

      // SermonSectionGuidanceTooltip should be present
      expect(screen.getByLabelText('Introduction guidance')).toBeInTheDocument();
      // OutlinePointGuidanceTooltip should NOT be present
      expect(screen.queryByLabelText('Quick help for outline point')).not.toBeInTheDocument();

      // Test main - SHOULD have OutlinePointGuidance but NO SectionGuidance
      rerender(
        <Column
          id="main"
          title="Main Part"
          items={[]}
          isFocusMode={true}
          outlinePoints={mockPoints}
        />
      );

      // SermonSectionGuidanceTooltip should NOT be present
      expect(screen.queryByLabelText('Introduction guidance')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Conclusion guidance')).not.toBeInTheDocument();
      // OutlinePointGuidanceTooltip SHOULD be present
      expect(screen.getByLabelText('Quick help for outline point')).toBeInTheDocument();
    });
  });
});


describe('AI review during durable capture', () => {
  test.each([false, true])('retains disabled review controls in focus mode %s', isFocusMode => {
    const keep = jest.fn();
    const revert = jest.fn();
    render(<Column id="introduction" title="Introduction" items={[{ id: 'capture-item', content: 'Keep my proposal', customTagNames: [] }]}
      isFocusMode={isFocusMode} isDiffModeActive isApplyingSort highlightedItems={{ 'capture-item': { type: 'moved' } }}
      onKeepAll={keep} onRevertAll={revert} />);
    const accept = screen.getByRole('button', { name: isFocusMode ? 'Accept all remaining' : 'Accept All' });
    const reject = screen.getByRole('button', { name: isFocusMode ? 'Reject all suggestions' : 'Reject All' });
    expect(accept).toBeDisabled();
    expect(reject).toBeDisabled();
    fireEvent.click(accept); fireEvent.click(reject);
    expect(keep).not.toHaveBeenCalled(); expect(revert).not.toHaveBeenCalled();
  });
});
