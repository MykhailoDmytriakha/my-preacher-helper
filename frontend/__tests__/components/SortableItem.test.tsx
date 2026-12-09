import { act, render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import { getSectionIconClasses } from '@/components/column/utils';
import SortableItem, {
  getCardClassName,
  HighlightBadge,
  SortableItemActions,
} from '@/components/SortableItem';
import { MoverBoard, moverContainerProps, useMoverItem } from '@/mover/react';

import { Item } from '@/models/models';

// Mock the getContrastColor function
jest.mock('@/utils/color', () => ({
  getContrastColor: jest.fn().mockReturnValue('#ffffff'),
}));

// Mock the EditIcon and TrashIcon components
jest.mock('@components/Icons', () => {
  return {
    EditIcon: function MockEditIcon({ className = '' }: { className?: string }) {
      return <div data-testid="edit-icon" className={`mock-edit-icon ${className}`} />;
    },
    TrashIcon: function MockTrashIcon({ className = '' }: { className?: string }) {
      return <div data-testid="trash-icon" className={`mock-trash-icon ${className}`} />;
    }
  };
});

describe('SortableItem Component', () => {
  const mockItem: Item = {
    id: 'test-item-1',
    content: 'Test content for the item',
    customTagNames: [
      { name: 'Tag1', color: '#ff0000' },
      { name: 'Tag2', color: '#00ff00' },
    ],
    requiredTags: ['intro'],
  };

  const mockContainerId = 'introduction';
  const mockOnEdit = jest.fn();
  const mockOnDelete = jest.fn();
  const mockOnMoveToAmbiguous = jest.fn();
  const mockOnToggleLock = jest.fn();

  afterEach(() => {
    jest.clearAllMocks();
  });

  test('calls onEdit when edit button is clicked', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
      />
    );

    // Get the edit button by testId instead of role+name
    const editButton = screen.getByTestId('edit-icon').closest('button');
    fireEvent.click(editButton!);

    // Check if onEdit was called with the correct item
    expect(mockOnEdit).toHaveBeenCalledTimes(1);
    expect(mockOnEdit).toHaveBeenCalledWith(mockItem);
  });

  test('lifts nothing and owns no gesture outside a board of the mover', () => {
    render(<SortableItem item={mockItem} containerId={mockContainerId} />);
    const card = screen.getByText('Test content for the item').closest('[data-mover-item]');
    expect(card).not.toHaveAttribute('data-gesture-ignore');
  });

  test('edit button has proper accessibility attributes', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
      />
    );

    // Get the edit button by testId instead of role+name
    const editButton = screen.getByTestId('edit-icon').closest('button');

    // Check for proper accessibility attributes
    expect(editButton).toHaveAttribute('title', 'structure.editThought');
    expect(editButton).toBeInTheDocument();
  });

  test('preserves line breaks in item content', () => {
    const itemWithLineBreaks: Item = {
      id: 'test-item-with-breaks',
      content: 'Line 1\nLine 2\nLine 3',
    };

    const { container } = render(
      <SortableItem
        item={itemWithLineBreaks}
        containerId={mockContainerId}
        onDelete={mockOnDelete}
      />
    );

    // Check if the content div has the prose class from MarkdownDisplay
    const contentDiv = container.querySelector('.prose');
    expect(contentDiv).toBeInTheDocument();

    // Check if the content is rendered
    // react-markdown will render this as a single paragraph with newlines collapsed to spaces by default,
    // or as multiple paragraphs if there were blank lines. 
    // toHaveTextContent automatically handles whitespace normalization.

    // Check if the content is rendered with preserved line breaks
    // Note: Browser rendering adds spaces when rendering newlines with whitespace-pre-wrap
    expect(contentDiv).toHaveTextContent('Line 1 Line 2 Line 3');
  });

  test('handles multiline content correctly in focus mode', () => {
    // Create a test item with multiple paragraphs and various whitespace
    const multilineContent = `First paragraph with some text.
    
Second paragraph with indentation.
  - Bullet point 1
  - Bullet point 2`;

    const itemWithMultilineContent: Item = {
      id: 'multiline-item',
      content: multilineContent,
    };

    const { container } = render(
      <SortableItem
        item={itemWithMultilineContent}
        containerId={mockContainerId}
        onDelete={mockOnDelete}
      />
    );

    // Check if the content div has the prose class
    const contentDiv = container.querySelector('.prose');
    expect(contentDiv).toBeInTheDocument();

    // Verify the content is rendered with proper whitespace preservation
    expect(contentDiv?.textContent).toBe(multilineContent);
  });

  test('does not render delete icon when showDeleteIcon is false or omitted', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
      />
    );
    expect(screen.queryByTestId('trash-icon')).not.toBeInTheDocument();

    // Explicitly set to false
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        showDeleteIcon={false}
        onDelete={mockOnDelete}
      />
    );
    expect(screen.queryByTestId('trash-icon')).not.toBeInTheDocument();
  });

  test('renders delete icon when showDeleteIcon is true', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        showDeleteIcon={true}
        onDelete={mockOnDelete}
      />
    );
    expect(screen.getByTestId('trash-icon')).toBeInTheDocument();
  });

  test('calls onDelete with correct arguments when delete button is clicked', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
        showDeleteIcon={true}
      />
    );

    // Find the delete button by testId instead of role+name
    const deleteButton = screen.getByTestId('trash-icon').closest('button');
    fireEvent.click(deleteButton!);

    expect(mockOnDelete).toHaveBeenCalledTimes(1);
    expect(mockOnDelete).toHaveBeenCalledWith(mockItem.id, mockContainerId);
  });

  test('delete button has proper accessibility attributes', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        showDeleteIcon={true}
        onDelete={mockOnDelete}
      />
    );

    // Find the delete button by testId
    const deleteButton = screen.getByTestId('trash-icon').closest('button');
    expect(deleteButton).toHaveAttribute('title', 'structure.removeFromStructure');
    expect(deleteButton).toBeInTheDocument();
  });

  test('applies deleting styles and disables buttons when isDeleting is true', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        showDeleteIcon={true}
        onDelete={mockOnDelete}
        isDeleting={true}
      />
    );

    // Check container has expected style
    const container = screen.getByText('Test content for the item').closest('[data-mover-item]') as HTMLElement | null;
    expect(container).toHaveClass('pointer-events-none');
    expect(container).toHaveStyle('opacity: 0.5');

    // Check buttons are disabled
    const editButton = screen.getByTestId('edit-icon').closest('button');
    expect(editButton).toBeDisabled();

    const deleteButton = screen.getByTestId('trash-icon').closest('button');
    expect(deleteButton).toBeDisabled();
  });

  test('disables drag affordances when item is locked/disabled', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
        disabled={true}
      />
    );

    const container = screen.getByText('Test content for the item').closest('[data-mover-item]') as HTMLElement | null;
    expect(container).toHaveAttribute('data-mover-item', mockItem.id);
    expect(container).not.toHaveAttribute('data-gesture-ignore');
    expect(container).toHaveAttribute('aria-disabled', 'true');
    expect(container?.className).toContain('cursor-default');
    expect(container?.className).toContain('min-h-[144px]');
    expect(container?.className).not.toContain('hover:shadow-xl');
    // No `touch-action` at all (jsdom keeps the property only when it is set).
    expect(container?.style.touchAction).toBeFalsy();
  });

  test('keeps regular actions in the right rail outside AI review', () => {
    const { container } = render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
        onMoveToAmbiguous={mockOnMoveToAmbiguous}
        onToggleLock={mockOnToggleLock}
        showDeleteIcon={true}
      />
    );

    const card = screen.getByText('Test content for the item').closest('[data-mover-item]') as HTMLElement | null;
    expect(card?.className).not.toContain('flex-col');
    expect(screen.queryByTestId(`sortable-item-footer-${mockItem.id}`)).not.toBeInTheDocument();

    const actions = screen.getByTestId(`sortable-item-actions-${mockItem.id}`);
    expect(actions).not.toHaveClass('absolute');
    expect(actions).toHaveClass('justify-self-end');
    expect(actions).toHaveClass('self-start');
    expect(card).toHaveClass('row');
    expect(screen.getByTitle('structure.editThought').parentElement).toHaveClass('actions');
    expect(screen.getByTitle('structure.removeFromStructure').parentElement).toHaveClass('actions');

    const grid = container.querySelector('.grid');
    expect(grid).toBeInTheDocument();
  });

  test('renders footer review controls only for highlighted AI items', () => {
    const { container } = render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        isHighlighted={true}
        highlightType="moved"
        onKeep={jest.fn()}
        onRevert={jest.fn()}
      />
    );

    const footer = screen.getByTestId(`sortable-item-footer-${mockItem.id}`);
    expect(footer).toHaveClass('mt-3');
    expect(screen.getByText('structure.aiMoved')).toBeInTheDocument();
    expect(screen.getByTitle('structure.keepChanges')).toBeInTheDocument();
    expect(screen.getByTitle('structure.revertChanges')).toBeInTheDocument();
    expect(container.querySelector('.pb-16')).not.toBeInTheDocument();
  });

  test('renders lock controls and toggles lock state', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onToggleLock={mockOnToggleLock}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'structure.lockThought' }));
    expect(mockOnToggleLock).toHaveBeenCalledWith(mockItem.id, true);
  });

  test('shows locked state and unlock action for locked thoughts', () => {
    render(
      <SortableItem
        item={{ ...mockItem, isLocked: true }}
        containerId={mockContainerId}
        onToggleLock={mockOnToggleLock}
        isLocked={true}
      />
    );

    const container = screen.getByText('Test content for the item').closest('[data-mover-item]') as HTMLElement | null;
    expect(container).not.toHaveAttribute('aria-disabled', 'true');
    expect(container).toHaveClass('bg-slate-50');

    const toggleButton = screen.getByRole('button', { name: 'structure.unlockThought' });
    expect(toggleButton).not.toHaveAttribute('aria-pressed');
    expect(toggleButton).toHaveAttribute('data-state', 'locked');
    expect(screen.queryByText('structure.locked')).not.toBeInTheDocument();

    fireEvent.click(toggleButton);
    expect(mockOnToggleLock).toHaveBeenCalledWith(mockItem.id, false);
  });

  test('uses the lock button itself as the visible unlocked state', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onToggleLock={mockOnToggleLock}
      />
    );

    const container = screen.getByText('Test content for the item').closest('[data-mover-item]') as HTMLElement | null;
    expect(container).not.toHaveClass('bg-slate-50');

    const toggleButton = screen.getByRole('button', { name: 'structure.lockThought' });
    expect(toggleButton).not.toHaveAttribute('aria-pressed');
    expect(toggleButton).toHaveAttribute('data-state', 'unlocked');
  });

  test('renders move-to-ambiguous button and triggers handler', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
        onMoveToAmbiguous={mockOnMoveToAmbiguous}
      />
    );

    // Button should be present with i18n key title
    const moveBtn = screen.getByTitle('structure.moveToUnderConsideration');
    expect(moveBtn).toBeInTheDocument();

    // Click it
    fireEvent.click(moveBtn);
    expect(mockOnMoveToAmbiguous).toHaveBeenCalledTimes(1);
    expect(mockOnMoveToAmbiguous).toHaveBeenCalledWith(mockItem.id, mockContainerId);
  });

  test('renders buttons in the correct order (edit then move-to-ambiguous)', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        onMoveToAmbiguous={mockOnMoveToAmbiguous}
      />
    );

    const editBtn = screen.getByTitle('structure.editThought');
    const moveBtn = screen.getByTitle('structure.moveToUnderConsideration');

    // Edit button should come before move button in DOM
    const editBtnPosition = editBtn.compareDocumentPosition(moveBtn);
    expect(editBtnPosition).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  test('does not render move button in ambiguous container', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId="ambiguous"
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
        onMoveToAmbiguous={mockOnMoveToAmbiguous}
      />
    );

    expect(screen.queryByTitle('structure.moveToUnderConsideration')).not.toBeInTheDocument();
  });

  test('applies section color classes to move and edit icons for main section', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId="main"
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
        onMoveToAmbiguous={mockOnMoveToAmbiguous}
      />
    );

    // Move icon lives inside the move button
    const moveBtn = screen.getByTitle('structure.moveToUnderConsideration');
    const moveIcon = moveBtn.querySelector('svg');
    expect(moveIcon?.getAttribute('class') || '').toContain('text-blue-800');

    // Edit icon mock forwards className; ensure it contains section color class
    const editIcon = screen.getByTestId('edit-icon');
    expect(editIcon).toHaveClass('text-blue-800');
  });

  test('covers conclusion and fallback icon color branches', () => {
    const { rerender } = render(
      <SortableItem
        item={mockItem}
        containerId="conclusion"
        onEdit={mockOnEdit}
        onMoveToAmbiguous={mockOnMoveToAmbiguous}
      />
    );

    expect(screen.getByTestId('edit-icon')).toHaveClass('text-green-800');
    expect(screen.getByTitle('structure.moveToUnderConsideration').querySelector('svg')?.getAttribute('class') || '').toContain('text-green-800');

    rerender(
      <SortableItem
        item={mockItem}
        containerId="custom-container"
        onEdit={mockOnEdit}
        onMoveToAmbiguous={mockOnMoveToAmbiguous}
      />
    );

    expect(screen.getByTestId('edit-icon')).toHaveClass('text-gray-600');
  });

  test('invokes keep and revert actions for highlighted items', () => {
    const keepSpy = jest.fn();
    const revertSpy = jest.fn();

    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        isHighlighted={true}
        highlightType="moved"
        onKeep={keepSpy}
        onRevert={revertSpy}
      />
    );

    fireEvent.click(screen.getByTitle('structure.keepChanges'));
    fireEvent.click(screen.getByTitle('structure.revertChanges'));

    expect(keepSpy).toHaveBeenCalledWith(mockItem.id, mockContainerId);
    expect(revertSpy).toHaveBeenCalledWith(mockItem.id, mockContainerId);
  });

  test('renders only a compact subpoint chip when nested context is provided', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        locationContext={{ subPointText: 'Faith steps' }}
      />
    );

    expect(screen.getByTestId('thought-location-chip')).toHaveTextContent('Faith steps');
    expect(screen.queryByText(/Main Point/)).not.toBeInTheDocument();
  });

  test('applies assigned highlight classes on card and badge', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        isHighlighted={true}
        highlightType="assigned"
      />
    );

    const container = screen.getByText('Test content for the item').closest('[data-mover-item]') as HTMLElement | null;
    expect(container).toBeInTheDocument();
    expect(container?.className).toContain('border-yellow-400');
    expect(container?.className).toContain('shadow-yellow-200');
    expect(container).toHaveClass('bg-yellow-100', 'dark:bg-yellow-950');

    const badge = screen.getByText('structure.aiAssigned');
    expect(badge).toBeInTheDocument();
    expect(badge.closest('span.rounded-full')?.className).toMatch(/text-amber-\d+/);
  });

  test('applies moved highlight badge class variant', () => {
    render(
      <SortableItem
        item={mockItem}
        containerId={mockContainerId}
        onEdit={mockOnEdit}
        isHighlighted={true}
        highlightType="moved"
      />
    );

    const badge = screen.getByText('structure.aiMoved');
    expect(badge).toBeInTheDocument();
    expect(badge.closest('span.rounded-full')?.className).toMatch(/text-blue-\d+/);

    const container = screen.getByText('Test content for the item').closest('[data-mover-item]') as HTMLElement | null;
    expect(container).toHaveClass('border-blue-500', 'bg-blue-100', 'dark:bg-blue-950');
  });

  test.each([
    ['assigned', 'bg-yellow-100', 'dark:bg-yellow-950'],
    ['moved', 'bg-blue-100', 'dark:bg-blue-950'],
  ] as const)('lets the active theme paint the %s suggestion card', (highlightType, light, dark) => {
    render(<SortableItem item={mockItem} containerId={mockContainerId}
      isHighlighted highlightType={highlightType} onKeep={mockOnEdit} onRevert={mockOnEdit} />);

    const card = screen.getByText('Test content for the item').closest('[data-mover-item]');
    expect(card).toBeInstanceOf(HTMLElement);
    expect(card).toHaveClass(light, dark);
    expect((card as HTMLElement).style.backgroundColor).toBe('');
    expect((card as HTMLElement).style.borderColor).toBe('');
    expect(screen.getByTitle('structure.keepChanges')).toHaveClass('text-green-700', 'dark:text-green-400');
    expect(screen.getByTitle('structure.revertChanges')).toHaveClass('text-orange-700', 'dark:text-orange-400');
  });

  test('covers exported helper branches directly', () => {
    expect(getSectionIconClasses('conclusion')).toContain('text-green-800');
    expect(getSectionIconClasses('custom')).toBe('text-gray-600 dark:text-gray-300');

    expect(getCardClassName({
      isHighlighted: false,
      highlightType: 'moved',
      hoverShadowClass: '',
      isDeleting: false,
      isDragDisabled: false,
      cursorClass: 'cursor-grab',
      isOverlay: false,
      isLocked: true,
    })).toContain('bg-slate-50');

    expect(getCardClassName({
      isHighlighted: true,
      highlightType: 'assigned',
      hoverShadowClass: '',
      isDeleting: false,
      isDragDisabled: false,
      cursorClass: 'cursor-grab',
      isOverlay: false,
      isLocked: false,
    })).toContain('border-yellow-400');
  });

  test('renders exported badge helpers for assigned and moved states', () => {
    const t = (key: string) => key;
    const { rerender } = render(
      <HighlightBadge
        isHighlighted={true}
        highlightType="assigned"
        t={t}
      />
    );

    // The badge is a chip now, so the plate is on the chip around the label.
    const assignedChip = screen.getByText('structure.aiAssigned').closest('span.rounded-full');
    expect(assignedChip?.className).toMatch(/text-amber-\d+/);

    rerender(
      <HighlightBadge
        isHighlighted={true}
        highlightType="moved"
        t={t}
      />
    );

    const movedChip = screen.getByText('structure.aiMoved').closest('span.rounded-full');
    expect(movedChip?.className).toMatch(/text-blue-\d+/);
  });

  test('renders exported actions branches for locked and unlocked lock controls', () => {
    const t = (key: string) => key;
    const { rerender } = render(
      <SortableItemActions
        item={mockItem}
        containerId={mockContainerId}
        isHighlighted={true}
        isDragging={false}
        isDeleting={false}
        canEdit={false}
        isLocked={true}
        mutationDisabled={false}
        canToggleLock={true}
        showDeleteIcon={false}
        sectionIconColorClasses="text-blue-800"
        t={t}
        isOverlay={false}
      />
    );

    const unlockButton = screen.getByRole('button', { name: 'structure.unlockThought' });
    expect(unlockButton).toHaveAttribute('data-state', 'locked');
    expect(unlockButton).not.toHaveAttribute('aria-pressed');
    expect(unlockButton.className).toContain('bg-slate-200');
    expect(unlockButton.querySelector('svg')?.getAttribute('class') || '').toContain('h-5 w-5');

    rerender(
      <SortableItemActions
        item={mockItem}
        containerId={mockContainerId}
        isHighlighted={false}
        isDragging={false}
        isDeleting={false}
        canEdit={false}
        isLocked={false}
        mutationDisabled={false}
        canToggleLock={true}
        showDeleteIcon={false}
        sectionIconColorClasses="text-blue-800"
        t={t}
        isOverlay={false}
      />
    );

    const lockButton = screen.getByRole('button', { name: 'structure.lockThought' });
    expect(lockButton).toHaveAttribute('data-state', 'unlocked');
    expect(lockButton).not.toHaveAttribute('aria-pressed');
    expect(lockButton.className).toContain('bg-white');
    expect(lockButton.querySelector('svg')?.getAttribute('class') || '').toContain('text-blue-800');
  });
});


test('blocks both per-item review decisions on a disabled card during capture', () => {
  const keep = jest.fn(); const revert = jest.fn();
  render(<SortableItem item={{ id: 'pending-proposal', content: 'Words remain visible', customTagNames: [] }}
    containerId="main" isHighlighted disabled onKeep={keep} onRevert={revert} />);
  const accept = screen.getByTitle('structure.keepChanges');
  const reject = screen.getByTitle('structure.revertChanges');
  expect(accept).toBeDisabled(); expect(reject).toBeDisabled();
  fireEvent.click(accept); fireEvent.click(reject);
  expect(keep).not.toHaveBeenCalled(); expect(revert).not.toHaveBeenCalled();
  expect(screen.getByText('Words remain visible')).toBeVisible();
});

/**
 * The card on a board of the mover (`<MoverBoard>`): jsdom lays nothing out, so the card is given its rectangle by hand,
 * and the pointer is driven as the browser would — down on the card, then a move of the window's pointer.
 */
describe('a thought card in the hand', () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  const pointer = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
    return Object.assign(event, { pointerId: 1, pointerType: 'mouse' });
  };
  const item: Item = { id: 'carried', content: 'Words to carry', customTagNames: [] };

  function renderOnBoard(props: Partial<React.ComponentProps<typeof SortableItem>> = {}) {
    const onLift = jest.fn();
    const view = render(
      <MoverBoard onPlace={jest.fn()} onLift={onLift}>
        <div {...moverContainerProps('lane', 'thought')}>
          <SortableItem item={item} containerId="main" {...props} />
        </div>
      </MoverBoard>,
    );
    const card = screen.getByText('Words to carry').closest('[data-mover-item]') as HTMLElement;
    card.getBoundingClientRect = () => rect(0, 300, 300, 144);
    const lift = () => {
      act(() => { card.dispatchEvent(pointer('pointerdown', 150, 360)); });
      act(() => { window.dispatchEvent(pointer('pointermove', 150, 380)); });
    };
    const letGo = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    return { ...view, card, onLift, lift, letGo };
  }

  it('lifts under a mouse that travels, hides while carried, and leaves the finger\'s first move to the page', () => {
    const { card, onLift, lift, letGo } = renderOnBoard();
    // No `touch-action` on the card: a finger that moves at once scrolls; the card lifts only after a resting hold.
    expect(card.style.touchAction).toBeFalsy();
    expect(card).toHaveAttribute('data-mover-item', 'carried');
    // …and the page's swipe-back does not start on it (`navigation/gestures/touchTargets.ts`).
    expect(card).toHaveAttribute('data-gesture-ignore');
    lift();
    expect(onLift).toHaveBeenCalledWith(expect.objectContaining({ id: 'carried', kind: 'thought', height: 144 }));
    expect(card).not.toBeVisible();
    letGo();
    expect(card).toBeVisible();
  });

  it.each([
    ['locked', { isLocked: true }],
    ['disabled while a review is captured', { disabled: true }],
    ['being deleted', { isDeleting: true }],
  ])('stays an entry of its lane but does not lift when %s', (_name, props) => {
    const { card, onLift, lift } = renderOnBoard(props);
    expect(card).toHaveAttribute('data-mover-item', 'carried');
    expect(card).not.toHaveAttribute('data-gesture-ignore');
    lift();
    expect(onLift).not.toHaveBeenCalled();
    expect(card).toBeVisible();
  });

  it('is no neighbour for a point carried into its lane: the point\'s place there names no thought', () => {
    // A point's lane holds its thoughts and takes points too; a point is put among sub-point boxes, never between thoughts.
    function PointCard() {
      const { props } = useMoverItem('point', 'point');
      return <div {...props} data-testid="point">Point</div>;
    }
    const onPlace = jest.fn();
    render(
      <MoverBoard onPlace={onPlace}>
        <div {...moverContainerProps('points', 'point')}><PointCard /></div>
        <div {...moverContainerProps('lane', 'thought point')}>
          <SortableItem item={item} containerId="main" />
        </div>
      </MoverBoard>,
    );
    const container = (id: string) => document.querySelector(`[data-mover-container="${id}"]`) as HTMLElement;
    container('points').getBoundingClientRect = () => rect(400, 0, 300, 120);
    screen.getByTestId('point').getBoundingClientRect = () => rect(400, 20, 300, 80);
    container('lane').getBoundingClientRect = () => rect(0, 280, 300, 200);
    (screen.getByText('Words to carry').closest('[data-mover-item]') as HTMLElement).getBoundingClientRect = () => rect(0, 300, 300, 144);
    act(() => { screen.getByTestId('point').dispatchEvent(pointer('pointerdown', 550, 60)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 550, 80)); });
    // The upper half of the thought card.
    act(() => { window.dispatchEvent(pointer('pointermove', 150, 320)); });
    act(() => { window.dispatchEvent(pointer('pointerup', 150, 320)); });
    expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'point', kind: 'point' }), { container: 'lane', previous: null, next: null });
  });
});
