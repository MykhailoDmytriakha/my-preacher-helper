import { ScriptureLinks } from '@/components/bible/ScriptureLinks';
import { act, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import { StructureWriterContext } from '@/components/sermon/structureWriter';
import type { StructureWriter } from '@/components/sermon/structureWriter';
import type { Sermon, SermonOutline as SermonOutlineType, Thought } from '@/models/models';
import '@testing-library/jest-dom';

// Mock translations (simplified)
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}));

// Mock DND

// Mock themeColors
// Keep the real module underneath: this fake overrides only the tokens the test
// cares about, and everything else the tree reads — the chip palette included —
// still resolves. A blanket replacement makes any token added later come back
// `undefined` and crashes a render that has nothing to do with this suite.
jest.mock('@/utils/themeColors', () => ({
  ...jest.requireActual('@/utils/themeColors'),
  getSectionStyling: (section: string) => {
    if (section === 'introduction') {
      return {
        headerBg: "bg-amber-50 dark:bg-amber-900/40",
        headerHover: "hover:bg-amber-100 dark:hover:bg-amber-900/40",
        border: "border-amber-200 dark:border-amber-800",
        dragBg: "bg-amber-200 dark:bg-amber-700",
        badge: "bg-amber-100 text-amber-800 dark:bg-amber-800 dark:text-amber-200"
      };
    } else if (section === 'mainPart') {
      return {
        headerBg: "bg-blue-50 dark:bg-blue-900/20",
        headerHover: "hover:bg-blue-100 dark:hover:bg-blue-900/40",
        border: "border-blue-50 dark:border-blue-300",
        dragBg: "bg-blue-200 dark:bg-blue-700",
        badge: "bg-blue-100 text-blue-800 dark:bg-blue-800 dark:text-blue-200"
      };
    } else {
      return {
        headerBg: "bg-green-50 dark:bg-green-900/30",
        headerHover: "hover:bg-green-100 dark:hover:bg-green-900/40",
        border: "border-green-200 dark:border-green-800",
        dragBg: "bg-green-200 dark:bg-green-700",
        badge: "bg-green-100 text-green-800 dark:bg-green-800 dark:text-green-200"
      };
    }
  }
}));

const mockUseConnection = jest.fn(() => ({ isOnline: true, isMagicAvailable: true, checkConnection: jest.fn() }));
jest.mock('@/providers/ConnectionProvider', () => ({
  useConnection: () => mockUseConnection(),
  ConnectionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('SermonOutline Component', () => {
  // Define mock functions first
  const mockUpdateSermonOutline = jest.fn();

  // The outline is saved through the structure writer (the engine one in the app).
  const mockStructureWriter: StructureWriter = {
    updateStructure: jest.fn(),
    updateThought: jest.fn(),
    deleteThought: jest.fn(),
    updateSermonOutline: (id, outline, base, collision) => mockUpdateSermonOutline(id, outline, base, collision),
  };
  // As a wrapper option, so that rerender() keeps the provider too.
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <StructureWriterContext.Provider value={mockStructureWriter}>{children}</StructureWriterContext.Provider>
  );
  const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper });

  // Import the component *after* the mock is defined within describe
  // (Ensure this runs after the mock setup)
  let SermonOutline: typeof import('@/components/sermon/SermonOutline').default;
  beforeAll(async () => {
    // Use beforeAll to import the component once after mock setup
    const SermonOutlineModule = await import('@/components/sermon/SermonOutline');
    SermonOutline = SermonOutlineModule.default;
  });

  const mockSermon: Sermon = {
    id: 'sermon-123',
    title: 'Test Sermon',
    userId: 'user-123',
    verse: 'Test Verse',
    date: new Date().toISOString(),
    thoughts: [],
    outline: {
      introduction: [{ id: 'intro1', text: 'Introduction point 1' }],
      main: [{ id: 'main1', text: 'Main point 1' }],
      conclusion: [{ id: 'concl1', text: 'Conclusion point 1' }]
    }
  };

  const makeThought = (id: string, overrides: Partial<Thought> = {}): Thought => ({
    id,
    text: id,
    tags: [],
    date: '2023-01-01T00:00:00.000Z',
    ...overrides,
  });

  const mockOnOutlineUpdate = jest.fn();

  beforeEach(() => {
    // Reset mocks using the variables defined in the describe scope
    mockUpdateSermonOutline.mockReset().mockImplementation(async (_sermonId, outline) => Promise.resolve(outline));
    mockOnOutlineUpdate.mockClear();
    // Clear all mocks might still be useful here to catch unexpected calls
    jest.clearAllMocks();
    mockUseConnection.mockReturnValue({ isOnline: true, isMagicAvailable: true, checkConnection: jest.fn() });
  });

  test('shows the supplied outline immediately without any read', () => {
    render(<SermonOutline sermon={{ ...mockSermon, outline: {
      introduction: [{ id: 'cached', text: 'Already restored point' }], main: [], conclusion: [],
    } }} />);
    expect(screen.getByText('Already restored point')).toBeInTheDocument();
    expect(screen.queryByText('common.loading')).not.toBeInTheDocument();
  });

  test('renders with the outline from the supplied sermon', async () => {
    render(<SermonOutline sermon={mockSermon} onOutlineUpdate={mockOnOutlineUpdate} />);
    await waitFor(() => {
      expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
    });
  });

  test('displays section thought counts from tags when no outline points exist', async () => {
    const sermonWithTaggedThoughts: Sermon = {
      ...mockSermon,
      thoughts: [
        makeThought('intro-thought-1', { tags: ['Вступление'] }),
        makeThought('intro-thought-2', { tags: ['intro'] }),
        makeThought('main-thought-1', { tags: ['Основная часть'] }),
        makeThought('conclusion-thought-1', { tags: ['Заключение'] }),
        makeThought('ambiguous-thought', { tags: ['Вступление', 'Заключение'] }),
      ],
      structure: undefined,
      thoughtsBySection: undefined,
      outline: {
        introduction: [],
        main: [],
        conclusion: []
      }
    };

    render(<SermonOutline sermon={sermonWithTaggedThoughts} onOutlineUpdate={mockOnOutlineUpdate} />);

    await waitFor(() => {
      expect(screen.getByTestId('outline-section-introduction')).toBeInTheDocument();
    });

    const introSection = screen.getByTestId('outline-section-introduction');
    const mainSection = screen.getByTestId('outline-section-mainPart');
    const conclSection = screen.getByTestId('outline-section-conclusion');

    expect(within(introSection).getByText('2 structure.entries')).toBeInTheDocument();
    expect(within(mainSection).getByText('1 structure.entries')).toBeInTheDocument();
    expect(within(conclSection).getByText('1 structure.entries')).toBeInTheDocument();
  });

  test('displays thought counts when thoughtsPerSermonPoint prop is provided', async () => {
    // Create mock thought counts for specific outline points
    const mockThoughtsPerPoint = {
      'intro1': 3,
      'main1': 5,
      'concl1': 2
    };
    const sermonWithAssignedThoughts: Sermon = {
      ...mockSermon,
      thoughts: [
        ...Array.from({ length: 3 }, (_, index) => makeThought(`intro-assigned-${index}`, { outlinePointId: 'intro1' })),
        ...Array.from({ length: 5 }, (_, index) => makeThought(`main-assigned-${index}`, { outlinePointId: 'main1' })),
        ...Array.from({ length: 2 }, (_, index) => makeThought(`conclusion-assigned-${index}`, { outlinePointId: 'concl1' })),
      ],
    };

    render(
      <SermonOutline
        sermon={sermonWithAssignedThoughts}
        onOutlineUpdate={mockOnOutlineUpdate}
        thoughtsPerSermonPoint={mockThoughtsPerPoint}
      />
    );

    // Wait for the component to load
    await waitFor(() => {
      expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
    });

    // Check for total thought count badges in section headers
    const introSection = screen.getByTestId('outline-section-introduction');
    const mainSection = screen.getByTestId('outline-section-mainPart');
    const conclSection = screen.getByTestId('outline-section-conclusion');

    // Check individual thought counts for each point
    const introThoughtCount = within(introSection).getByText('3');
    const mainThoughtCount = within(mainSection).getByText('5');
    const conclThoughtCount = within(conclSection).getByText('2');
    expect(introThoughtCount).toBeInTheDocument();
    expect(mainThoughtCount).toBeInTheDocument();
    expect(conclThoughtCount).toBeInTheDocument();
    expect(introThoughtCount).toHaveClass('inline-flex');
    expect(mainThoughtCount).toHaveClass('inline-flex');
    expect(conclThoughtCount).toHaveClass('inline-flex');

    // Check the total thought counts in section headers
    expect(within(introSection).getByText('3 structure.entries')).toBeInTheDocument();
    expect(within(mainSection).getByText('5 structure.entries')).toBeInTheDocument();
    expect(within(conclSection).getByText('2 structure.entries')).toBeInTheDocument();
  });

  test('does not display thought count badges when thoughts count is zero', async () => {
    // Empty thoughts counts
    const mockThoughtsPerPoint = {
      'other-id': 5 // Not matching any of our point IDs
    };

    render(
      <SermonOutline
        sermon={mockSermon}
        onOutlineUpdate={mockOnOutlineUpdate}
        thoughtsPerSermonPoint={mockThoughtsPerPoint}
      />
    );

    // Wait for the component to load
    await waitFor(() => {
      expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
    });

    // Check that total thought counts don't appear in section headers
    const introSection = screen.getByTestId('outline-section-introduction');
    expect(within(introSection).getByText('0 structure.entries')).toBeInTheDocument();

    // Find a specific outline point and verify no thought count is shown
    // Note: We can't use queryByText('0') as that might find other elements with "0"
    // Instead check that there's no badge with thought count near the point text
    const introPoint = within(introSection).getByText('Introduction point 1');
    const pointContainer = introPoint.closest('li');
    expect(pointContainer).toBeInTheDocument();

    // Check if thought count badge is not present within the point container
    const thoughtBadges = within(pointContainer!).queryAllByText(/^\d+$/);
    expect(thoughtBadges.length).toBe(0);
  });

  test('calls onOutlineUpdate with correct data when adding a point', async () => {
    render(<SermonOutline sermon={mockSermon} onOutlineUpdate={mockOnOutlineUpdate} />);

    // Wait specifically for the section header and initial point to appear
    const introSectionElement = await screen.findByTestId('outline-section-introduction');
    await screen.findByText('Introduction point 1');

    // Debug: Log element to inspect what's available
    // console.log(introSectionElement.outerHTML);

    // Find the add button using the aria-label that matches the new structure
    const addButton = within(introSectionElement).getByLabelText('structure.addPointButton');

    // Click the button to show the input field
    await act(async () => { fireEvent.click(addButton); });

    // Now look for the input field with the new placeholder text
    const input = await screen.findByPlaceholderText('structure.addPointPlaceholder');

    // Enter text and press Enter
    await act(async () => {
    fireEvent.change(input, { target: { value: '"new intro point' } });
    expect(input).toHaveValue('"New intro point');
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    });

    // Verify the API was called correctly
    await waitFor(() => {
      const expectedOutline: SermonOutlineType = {
        introduction: [{ id: 'intro1', text: 'Introduction point 1' }, expect.objectContaining({ text: '"New intro point' })],
        main: [{ id: 'main1', text: 'Main point 1' }],
        conclusion: [{ id: 'concl1', text: 'Conclusion point 1' }]
      };
      expect(mockUpdateSermonOutline).toHaveBeenCalledWith(
        mockSermon.id,
        expectedOutline,
        // The plan this view loaded with, so the write merges instead of replacing
        // every point stored since. Its value is pinned by its own test.
        expect.anything(),
        // …and the collision mode this caller asks for.
        expect.anything()
      );
      expect(mockOnOutlineUpdate).toHaveBeenCalledWith(expectedOutline);
    });
  }, 40000); // Increased timeout to 40 seconds

  test('mints distinct point ids when two points are added in the same millisecond', async () => {
    render(<SermonOutline sermon={mockSermon} onOutlineUpdate={mockOnOutlineUpdate} />);
    const introSection = await screen.findByTestId('outline-section-introduction');

    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-08-11T12:00:00.000Z'));

    try {
      for (const text of ['First same-millisecond point', 'Second same-millisecond point']) {
        await act(async () => {
          fireEvent.click(within(introSection).getByLabelText('structure.addPointButton'));
        });
        const input = screen.getByPlaceholderText('structure.addPointPlaceholder');
        fireEvent.change(input, { target: { value: text } });
        await act(async () => {
          fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
        });
      }

      await act(async () => {
        await jest.advanceTimersByTimeAsync(100);
      });

      const savedPoints = (mockUpdateSermonOutline as jest.Mock).mock.calls[0][1].introduction;
      expect(savedPoints.at(-2).id).not.toBe(savedPoints.at(-1).id);
    } finally {
      jest.useRealTimers();
    }
  });

  test('cancels adding a new outline point without saving', async () => {
    render(<SermonOutline sermon={mockSermon} onOutlineUpdate={mockOnOutlineUpdate} />);

    const introSectionElement = await screen.findByTestId('outline-section-introduction');
    await screen.findByText('Introduction point 1');

    const addButton = within(introSectionElement).getByLabelText('structure.addPointButton');
    await act(async () => {
      fireEvent.click(addButton);
    });

    const input = within(introSectionElement).getByPlaceholderText('structure.addPointPlaceholder');
    fireEvent.change(input, { target: { value: 'Draft intro point' } });

    await act(async () => {
      fireEvent.click(within(introSectionElement).getByLabelText('common.cancel'));
    });

    expect(within(introSectionElement).queryByPlaceholderText('structure.addPointPlaceholder')).not.toBeInTheDocument();
    expect(mockUpdateSermonOutline).not.toHaveBeenCalled();
    expect(mockOnOutlineUpdate).not.toHaveBeenCalled();
  });

  test.each([375, 1280])('keeps a manual section choice when the same sermon refreshes at %ipx', (width) => {
    const previousWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    try {
      const { rerender } = render(<SermonOutline sermon={mockSermon} />);
      const section = screen.getByTestId('outline-section-mainPart');
      const wasOpen = width >= 640;
      expect(Boolean(within(section).queryByText('Main point 1'))).toBe(wasOpen);
      fireEvent.click(within(section).getByRole('button', { name: wasOpen ? 'common.collapse' : 'common.expand' }));
      expect(Boolean(within(section).queryByText('Main point 1'))).toBe(!wasOpen);
      rerender(<SermonOutline sermon={{ ...mockSermon, outline: {
        ...mockSermon.outline!, main: [{ id: 'main1', text: 'Updated main point' }],
      } }} />);
      expect(Boolean(within(section).queryByText('Updated main point'))).toBe(!wasOpen);
      expect(mockUpdateSermonOutline).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: previousWidth });
    }
  });

  test('keeps a manually closed section while an untouched section receives late content', () => {
    const initial = { ...mockSermon, outline: { introduction: mockSermon.outline!.introduction, main: [], conclusion: [] } };
    const { rerender } = render(<SermonOutline sermon={initial} />);
    const intro = screen.getByTestId('outline-section-introduction');
    fireEvent.click(within(intro).getByRole('button', { name: 'common.collapse' }));
    rerender(<SermonOutline sermon={mockSermon} />);
    expect(within(intro).queryByText('Introduction point 1')).not.toBeInTheDocument();
    expect(screen.getByText('Main point 1')).toBeInTheDocument();
    expect(mockUpdateSermonOutline).not.toHaveBeenCalled();
  });

  test('keeps a manually opened phone section after cancelling point editing', () => {
    const previousWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    try {
      render(<SermonOutline sermon={mockSermon} />);
      const section = screen.getByTestId('outline-section-mainPart');
      fireEvent.click(within(section).getByRole('button', { name: 'common.expand' }));
      fireEvent.doubleClick(within(section).getByText('Main point 1'));
      fireEvent.change(within(section).getByPlaceholderText('structure.editPointPlaceholder'), { target: { value: 'Cancelled words' } });
      fireEvent.click(within(section).getByRole('button', { name: 'common.cancel' }));
      expect(within(section).getByText('Main point 1')).toBeInTheDocument();
      expect(screen.queryByText('Cancelled words')).not.toBeInTheDocument();
      expect(mockUpdateSermonOutline).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: previousWidth });
    }
  });

  test('opens untouched desktop sections when their content arrives late', () => {
    const { rerender } = render(<SermonOutline sermon={{ ...mockSermon, outline: undefined }} />);
    expect(screen.queryByText('Main point 1')).not.toBeInTheDocument();
    rerender(<SermonOutline sermon={mockSermon} />);
    expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
    expect(screen.getByText('Main point 1')).toBeInTheDocument();
  });

  test('resets manual section choices for another sermon or owner', () => {
    const { rerender } = render(<SermonOutline sermon={mockSermon} />);
    fireEvent.click(within(screen.getByTestId('outline-section-mainPart')).getByRole('button', { name: 'common.collapse' }));
    rerender(<SermonOutline sermon={{ ...mockSermon, id: 'another-sermon' }} />);
    expect(screen.getByText('Main point 1')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('outline-section-mainPart')).getByRole('button', { name: 'common.collapse' }));
    rerender(<SermonOutline sermon={{ ...mockSermon, id: 'another-sermon', userId: 'another-owner' }} />);
    expect(screen.getByText('Main point 1')).toBeInTheDocument();
  });

  test('updates a pristine outline from the parent and resets when the sermon changes', () => {
    const { rerender } = render(<SermonOutline sermon={mockSermon} />);
    const changed = { ...mockSermon, outline: { introduction: [{ id: 'new', text: 'Updated outline' }], main: [], conclusion: [] } };
    rerender(<SermonOutline sermon={changed} />);
    expect(screen.getByText('Updated outline')).toBeInTheDocument();
    expect(screen.queryByText('Introduction point 1')).not.toBeInTheDocument();
    rerender(<SermonOutline sermon={{ ...mockSermon, id: 'another', outline: undefined }} />);
    expect(screen.queryByText('Updated outline')).not.toBeInTheDocument();
  });

  test.each(['point', 'sub-point'])('keeps a refreshed %s title when confirming its untouched input', async target => {
    const point = { id: 'intro1', text: 'Opening point', subPoints: [{ id: 's1', text: 'Opening sub-point', position: 0 }] };
    const original = { ...mockSermon, outline: { ...mockSermon.outline!, introduction: [point] } };
    const opening = target === 'point' ? point.text : point.subPoints[0].text;
    const nextPoint = target === 'point'
      ? { ...point, text: 'Saved on the phone' }
      : { ...point, subPoints: [{ ...point.subPoints[0], text: 'Saved on the phone' }] };
    const { rerender } = render(<SermonOutline sermon={original} />);
    fireEvent.doubleClick(screen.getByText(opening));
    rerender(<SermonOutline sermon={{ ...original, outline: { ...original.outline, introduction: [nextPoint] } }} />);
    await act(async () => fireEvent.keyDown(screen.getByDisplayValue(opening), { key: 'Enter' }));

    expect(mockUpdateSermonOutline).not.toHaveBeenCalled();
    expect(screen.getByText('Saved on the phone')).toBeVisible();
  });

  test.each([false, true])('shows the latest outline after closing a second untouched title (parent advanced: %s)', async parentAdvanced => {
    let finishSave!: (outline: SermonOutlineType) => void;
    mockUpdateSermonOutline.mockImplementation(() => new Promise(resolve => { finishSave = resolve; }));
    const { rerender } = render(<SermonOutline sermon={mockSermon} />);

    fireEvent.doubleClick(screen.getByText('Introduction point 1'));
    const editor = screen.getByPlaceholderText('structure.editPointPlaceholder');
    fireEvent.change(editor, { target: { value: 'First real change' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    await waitFor(() => expect(mockUpdateSermonOutline).toHaveBeenCalledTimes(1));

    fireEvent.doubleClick(screen.getByText('Main point 1'));
    const acknowledged = {
      introduction: [{ id: 'intro1', text: 'First real change' }],
      main: [{ id: 'main1', text: 'New title in the acknowledged outline' }],
      conclusion: mockSermon.outline!.conclusion,
    };
    await act(async () => finishSave(acknowledged));
    if (parentAdvanced) {
      rerender(<SermonOutline sermon={{ ...mockSermon, outline: {
        ...acknowledged, main: [{ id: 'main1', text: 'Newer title from the parent' }],
      } }} />);
    }
    const second = screen.getByDisplayValue('Main point 1');
    expect(second).toHaveFocus();
    expect(screen.queryByText('New title in the acknowledged outline')).not.toBeInTheDocument();
    await act(async () => fireEvent.keyDown(second, { key: 'Enter' }));

    expect(mockUpdateSermonOutline).toHaveBeenCalledTimes(1);
    expect(screen.getByText('First real change')).toBeVisible();
    expect(screen.getByText(parentAdvanced ? 'Newer title from the parent' : acknowledged.main[0].text)).toBeVisible();
  });

  test('preserves typing and its opening merge baseline when the parent refreshes', async () => {
    const { rerender } = render(<SermonOutline sermon={mockSermon} />);
    fireEvent.doubleClick(screen.getByText('Introduction point 1'));
    fireEvent.change(screen.getByPlaceholderText('structure.editPointPlaceholder'), { target: { value: 'Local draft' } });
    rerender(<SermonOutline sermon={{ ...mockSermon, outline: { introduction: [{ id: 'remote', text: 'Remote point' }], main: [], conclusion: [] } }} />);
    expect(screen.getByPlaceholderText('structure.editPointPlaceholder')).toHaveValue('Local draft');
    fireEvent.keyDown(screen.getByPlaceholderText('structure.editPointPlaceholder'), { key: 'Enter' });
    await waitFor(() => expect(mockUpdateSermonOutline).toHaveBeenCalled());
    expect(mockUpdateSermonOutline.mock.calls[0][2]).toEqual(mockSermon.outline);
    expect(screen.getByText('Local draft')).toBeInTheDocument();
  });

  test.each(['new point', 'rename point', 'new subpoint', 'rename subpoint'])(
    'keeps the %s field and typed words through a click on a pending structure choice', async kind => {
      const point = { id: 'parent', text: 'Parent', ...(kind === 'rename subpoint' && {
        subPoints: [{ id: 'child', text: 'Child', position: 1 }],
      }) };
      const sermon = { ...mockSermon, outline: { introduction: [point], main: [], conclusion: [] } };
      const view = (waiting: boolean) => <>
        <button type="button">Use saved version</button>
        <SermonOutline sermon={sermon} isReadOnly={waiting} />
      </>;
      const { rerender } = render(view(false));
      const panel = within(screen.getByTestId('outline-section-introduction'));
      if (kind.startsWith('new')) {
        fireEvent.click(panel.getByRole('button', { name: kind === 'new point' ? 'structure.addPointButton' : 'structure.addSubPoint' }));
      } else fireEvent.doubleClick(panel.getByText(kind === 'rename point' ? 'Parent' : 'Child'));
      const input = panel.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Started before the question' } });

      rerender(view(true));
      fireEvent.mouseDown(screen.getByRole('button', { name: 'Use saved version' }));
      expect(panel.getByRole('textbox')).toBe(input);
      expect(input).toBeDisabled();
      expect(panel.getByRole('button', { name: 'common.save' })).toBeDisabled();
      expect(mockUpdateSermonOutline).not.toHaveBeenCalled();

      rerender(view(false));
      expect(panel.getByRole('textbox')).toBe(input);
      expect(input).toBeEnabled();
      expect(input).toHaveValue('Started before the question');
      await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
      expect(mockUpdateSermonOutline).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(mockUpdateSermonOutline.mock.calls[0][1])).toContain('Started before the question');
    },
  );

  test('an outside click before a question still closes a new point field', () => {
    const { rerender } = render(<SermonOutline sermon={mockSermon} />);
    const panel = within(screen.getByTestId('outline-section-introduction'));
    fireEvent.click(panel.getByRole('button', { name: 'structure.addPointButton' }));
    fireEvent.change(panel.getByRole('textbox'), { target: { value: 'Put aside' } });
    fireEvent.mouseDown(document.body);
    rerender(<SermonOutline sermon={mockSermon} isReadOnly />);
    rerender(<SermonOutline sermon={mockSermon} />);
    expect(panel.queryByRole('textbox')).toBeNull();
    expect(mockUpdateSermonOutline).not.toHaveBeenCalled();
  });

  test('preserves an unsaved subpoint draft when the parent refreshes', () => {
    const original = { ...mockSermon, outline: {
      introduction: [{ id: 'intro1', text: 'Parent', subPoints: [{ id: 's1', text: 'Original subpoint', position: 0 }] }],
      main: [], conclusion: [],
    } };
    const { rerender } = render(<SermonOutline sermon={original} />);
    fireEvent.doubleClick(screen.getByText('Original subpoint'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Unsent subpoint draft' } });
    rerender(<SermonOutline sermon={{ ...original, outline: {
      introduction: [{ id: 'intro1', text: 'Parent', subPoints: [] }], main: [], conclusion: [],
    } }} />);
    expect(screen.getByRole('textbox')).toHaveValue('Unsent subpoint draft');
  });

  test('preserves an unsaved point while the parent refreshes and the write is pending', async () => {
    mockUpdateSermonOutline.mockImplementation(() => new Promise(() => {}));
    const { rerender } = render(<SermonOutline sermon={mockSermon} />);
    fireEvent.doubleClick(screen.getByText('Introduction point 1'));
    fireEvent.change(screen.getByPlaceholderText('structure.editPointPlaceholder'), { target: { value: 'Pending draft' } });
    fireEvent.keyDown(screen.getByPlaceholderText('structure.editPointPlaceholder'), { key: 'Enter' });
    await waitFor(() => expect(mockUpdateSermonOutline).toHaveBeenCalled());
    rerender(<SermonOutline sermon={{ ...mockSermon, outline: undefined }} />);
    expect(screen.getByText('Pending draft')).toBeInTheDocument();
  });

  test('toggles section expansion when header is clicked', async () => {
    render(<SermonOutline sermon={mockSermon} onOutlineUpdate={mockOnOutlineUpdate} />);

    // Wait for the component to load
    await waitFor(() => {
      expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
    });

    // The sections should be expanded by default because they have content
    const introSection = screen.getByTestId('outline-section-introduction');
    const introPoints = within(introSection).queryByText('Introduction point 1');
    expect(introPoints).toBeInTheDocument();

    // Click the section header to collapse it
    const introHeader = within(introSection).getByText('structure.introduction');
    const headerWrapper = introHeader.closest('div');
    expect(headerWrapper).toHaveClass('rounded-t-lg');

    await act(async () => {
      fireEvent.click(introHeader);
    });

    // When collapsed, it should have rounded-b-lg as well
    expect(headerWrapper).toHaveClass('rounded-b-lg');

    // The points should now be hidden
    expect(within(introSection).queryByText('Introduction point 1')).not.toBeInTheDocument();

    // Click again to expand
    await act(async () => {
      fireEvent.click(introHeader);
    });

    // When expanded, it should not have rounded-b-lg
    expect(headerWrapper).not.toHaveClass('rounded-b-lg');

    // The points should be visible again
    expect(within(introSection).queryByText('Introduction point 1')).toBeInTheDocument();
  });

  test('deletes an outline point when delete button is clicked and confirmed', async () => {
    {
      render(<SermonOutline sermon={mockSermon} onOutlineUpdate={mockOnOutlineUpdate} />);

      // Wait for the initial render
      await waitFor(() => {
        expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
      });

      // Find the intro section and point
      const introSection = screen.getByTestId('outline-section-introduction');
      const pointElement = within(introSection).getByText('Introduction point 1');

      // Get the parent li element
      const listItem = pointElement.closest('li');
      expect(listItem).toBeInTheDocument();

      // Hover to reveal delete button (simulated by finding by role)
      const deleteButton = within(listItem!).getByLabelText('common.delete');

      // Click the delete button, then confirm in the app's own window
      fireEvent.click(deleteButton);
      const question = await screen.findByRole('dialog', { name: 'structure.deletePointConfirm' });
      await act(async () => {
        fireEvent.click(within(question).getByRole('button', { name: 'common.delete' }));
      });

      // Check if updateSermonOutline was called with the updated outline
      await waitFor(() => {
        const expectedOutline: SermonOutlineType = {
          introduction: [],
          main: [{ id: 'main1', text: 'Main point 1' }],
          conclusion: [{ id: 'concl1', text: 'Conclusion point 1' }]
        };
        expect(mockUpdateSermonOutline).toHaveBeenCalledWith(
        mockSermon.id,
        expectedOutline,
        // The plan this view loaded with, so the write merges instead of replacing
        // every point stored since. Its value is pinned by its own test.
        expect.anything(),
        // …and the collision mode this caller asks for.
        expect.anything()
      );
        expect(mockOnOutlineUpdate).toHaveBeenCalledWith(expectedOutline);
      });
    }
  }, 15000);

  test('edits an outline point when edit button is clicked', async () => {
    render(<SermonOutline sermon={mockSermon} onOutlineUpdate={mockOnOutlineUpdate} />);

    // Wait for the initial render
    await waitFor(() => {
      expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
    });

    // Find the intro section and point
    const introSection = screen.getByTestId('outline-section-introduction');
    const pointElement = within(introSection).getByText('Introduction point 1');

    // Get the parent li element
    const listItem = pointElement.closest('li');
    expect(listItem).toBeInTheDocument();

    // Find the edit button
    const editButton = within(listItem!).getByLabelText('common.edit');

    // Click the edit button
    fireEvent.click(editButton);

    // The input field should now be visible with the current text
    const editInput = within(introSection).getByPlaceholderText('structure.editPointPlaceholder');
    expect(editInput).toHaveValue('Introduction point 1');

    // Change the text and press Enter
    await act(async () => {
      fireEvent.change(editInput, { target: { value: 'edited introduction point' } });
      expect(editInput).toHaveValue('Edited introduction point');
      fireEvent.keyDown(editInput, { key: 'Enter', code: 'Enter' });
    });

    // Check if updateSermonOutline was called with the updated outline
    await waitFor(() => {
      const expectedOutline: SermonOutlineType = {
        introduction: [{ id: 'intro1', text: 'Edited introduction point' }],
        main: [{ id: 'main1', text: 'Main point 1' }],
        conclusion: [{ id: 'concl1', text: 'Conclusion point 1' }]
      };
      expect(mockUpdateSermonOutline).toHaveBeenCalledWith(
        mockSermon.id,
        expectedOutline,
        // The plan this view loaded with, so the write merges instead of replacing
        // every point stored since. Its value is pinned by its own test.
        expect.anything(),
        // …and the collision mode this caller asks for.
        expect.anything()
      );
      expect(mockOnOutlineUpdate).toHaveBeenCalledWith(expectedOutline);
    });
  }, 15000);

  test('edits an outline point when its text is double-clicked', async () => {
    render(<SermonOutline sermon={mockSermon} onOutlineUpdate={mockOnOutlineUpdate} />);

    await waitFor(() => {
      expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
    });

    const introSection = screen.getByTestId('outline-section-introduction');
    const pointText = within(introSection).getByText('Introduction point 1');
    expect(pointText).toHaveClass('cursor-text');

    fireEvent.doubleClick(pointText);

    const editInput = within(introSection).getByPlaceholderText('structure.editPointPlaceholder');
    expect(editInput).toHaveValue('Introduction point 1');
  });

  test('does not edit an outline point on double-click in read-only mode', async () => {
    render(
      <SermonOutline
        sermon={mockSermon}
        onOutlineUpdate={mockOnOutlineUpdate}
        isReadOnly={true}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
    });

    const introSection = screen.getByTestId('outline-section-introduction');
    const pointText = within(introSection).getByText('Introduction point 1');
    expect(pointText).not.toHaveClass('cursor-text');

    fireEvent.doubleClick(pointText);

    expect(within(introSection).queryByPlaceholderText('structure.editPointPlaceholder')).not.toBeInTheDocument();
  });

  test('renders focus-mode link in each section header with correct URL', async () => {
    render(<SermonOutline sermon={mockSermon} onOutlineUpdate={mockOnOutlineUpdate} />);

    // Wait for outline to render
    await waitFor(() => {
      expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
    });

    const introSection = screen.getByTestId('outline-section-introduction');
    const mainSection = screen.getByTestId('outline-section-mainPart');
    const conclSection = screen.getByTestId('outline-section-conclusion');

    // Helper to assert link
    const expectFocusLink = (container: HTMLElement, expectedHref: string) => {
      const link = within(container).getByLabelText('structure.focusMode');
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute('title', 'structure.focusMode');
      expect(link).toHaveAttribute('href', expectedHref);
    };

    expectFocusLink(introSection, `/sermons/${mockSermon.id}/structure?mode=focus&section=introduction`);
    // mainPart maps to section=main in URL
    expectFocusLink(mainSection, `/sermons/${mockSermon.id}/structure?mode=focus&section=main`);
    expectFocusLink(conclSection, `/sermons/${mockSermon.id}/structure?mode=focus&section=conclusion`);
  });

  test('uses local sermon outline in offline mode and keeps sections collapsed on mobile', async () => {
    mockUseConnection.mockReturnValue({ isOnline: false, isMagicAvailable: false, checkConnection: jest.fn() });
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });

    const offlineSermon: Sermon = {
      ...mockSermon,
      outline: {
        introduction: [{ id: 'offline-intro', text: 'Offline intro point' }],
        main: [{ id: 'offline-main', text: 'Offline main point' }],
        conclusion: [{ id: 'offline-conclusion', text: 'Offline conclusion point' }],
      },
    };

    try {
      render(<SermonOutline sermon={offlineSermon} onOutlineUpdate={mockOnOutlineUpdate} />);

      await waitFor(() => {
        expect(screen.getByTestId('outline-section-introduction')).toBeInTheDocument();
      });

      expect(screen.queryByText('Offline intro point')).not.toBeInTheDocument();
      expect(screen.queryByText('Offline main point')).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
    }
  });

  test('renders empty sections when the supplied sermon has no outline', async () => {
    render(<SermonOutline sermon={{ ...mockSermon, outline: undefined }} onOutlineUpdate={mockOnOutlineUpdate} />);

    await waitFor(() => {
      expect(screen.getByTestId('outline-section-introduction')).toBeInTheDocument();
    });

    expect(screen.queryByText('Introduction point 1')).not.toBeInTheDocument();
    expect(screen.getByTestId('outline-section-introduction')).toHaveTextContent('0');
    expect(screen.getByTestId('outline-section-mainPart')).toHaveTextContent('0');
    expect(screen.getByTestId('outline-section-conclusion')).toHaveTextContent('0');
  });

  test('applies disabled classes to drag handle and add button in read-only mode', async () => {
    render(
      <SermonOutline
        sermon={mockSermon}
        onOutlineUpdate={mockOnOutlineUpdate}
        isReadOnly={true}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Introduction point 1')).toBeInTheDocument();
    });

    const introSection = screen.getByTestId('outline-section-introduction');
    const disabledHandle = introSection.querySelector('.cursor-not-allowed.opacity-50');
    expect(disabledHandle).toBeInTheDocument();

    const addButton = within(introSection).getByLabelText('structure.addPointButton');
    expect(addButton).toBeDisabled();
    expect(addButton).toHaveClass('opacity-50');
  });
  test('opens point and subpoint references through the existing reader without editing the outline', async () => {
    const onOpen = jest.fn();
    render(<ScriptureLinks onOpen={onOpen}><SermonOutline sermon={{ ...mockSermon, outline: {
      introduction: [{ id: 'ref-point', text: 'Read Ruth 1:2', subPoints: [{ id: 'ref-sub', text: 'Then Ruth 2:1', position: 1 }] }], main: [], conclusion: [],
    } }} isReadOnly /></ScriptureLinks>);
    for (const [label, chapter, verse] of [['Ruth 1:2', 1, 2], ['Ruth 2:1', 2, 1]] as const) {
      fireEvent.click(await screen.findByRole('button', { name: label }));
      expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ book: 'Ruth', chapter, fromVerse: verse }));
    }
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(mockUpdateSermonOutline).not.toHaveBeenCalled();
  });

});
