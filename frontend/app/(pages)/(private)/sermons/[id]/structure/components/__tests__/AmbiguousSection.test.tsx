import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';

import { Item } from '@/models/models';
import { MoverBoard, moverContainerProps, useMoverItem } from '@/mover/react';

import { thoughtLaneId } from '../../thoughtMover';
import { AmbiguousSection } from '../AmbiguousSection';


// Mock SortableItem component; the tests of a card in the hand switch to the real one.
let mockRealCard = false;
jest.mock('@/components/SortableItem', () => {
  const { default: RealSortableItem } = jest.requireActual('@/components/SortableItem');
  return function MockSortableItem(props: any) {
    if (mockRealCard) return <RealSortableItem {...props} />;
    const { item, onEdit, onDelete } = props;
    return (
      <div data-testid={`sortable-item-${item.id}`}>
        <span>{item.content}</span>
        <button onClick={() => onEdit(item)} data-testid={`edit-${item.id}`}>
          Edit
        </button>
        <button onClick={() => onDelete(item.id)} data-testid={`delete-${item.id}`}>
          Delete
        </button>
      </div>
    );
  };
});

describe('AmbiguousSection', () => {
  const mockItems: Item[] = [
    { id: 'thought-1', content: 'Test thought 1', requiredTags: [], customTagNames: [] },
    { id: 'thought-2', content: 'Test thought 2', requiredTags: [], customTagNames: [] },
    { id: 'thought-3', content: 'Test thought 3', requiredTags: [], customTagNames: [] }
  ];

  const defaultProps = {
    items: mockItems,
    isVisible: true,
    onToggleVisibility: jest.fn(),
    onEdit: jest.fn(),
    onDelete: jest.fn(),
    deletingItemId: null,
    focusedColumn: null,
    columnTitle: 'Unassigned'
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('rendering', () => {
    it('covers header, toggle, visibility toggles, and empty states in one pass', () => {
      const { rerender } = render(<AmbiguousSection {...defaultProps} />);
      expect(screen.getByText('Unassigned')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'structure.hideSectionNamed' })).toBeInTheDocument();
      expect(screen.getByTestId('sortable-item-thought-1')).toBeInTheDocument();
      expect(screen.getByTestId('sortable-item-thought-2')).toBeInTheDocument();

      rerender(<AmbiguousSection {...defaultProps} isVisible={false} />);
      expect(screen.queryByTestId('sortable-item-thought-1')).not.toBeInTheDocument();

      cleanup();
      render(<AmbiguousSection {...defaultProps} items={[]} />);
      expect(screen.getByText('structure.dropToAmbiguous')).toBeInTheDocument();

      cleanup();
      render(<AmbiguousSection {...defaultProps} items={undefined as any} />);
      expect(screen.getByText('structure.dropToAmbiguous')).toBeInTheDocument();
    });
  });

  describe('a thought carried by hand', () => {
    afterEach(() => { mockRealCard = false; });
    const lane = thoughtLaneId({ section: 'ambiguous', pointId: null, subPointId: null });
    function CarriedCard() {
      const { props } = useMoverItem('carried', 'thought');
      return <div {...props} data-testid="carried-card">Carried</div>;
    }
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    const pointer = (type: string, x: number, y: number) =>
      Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }), { pointerId: 1, pointerType: 'mouse' });

    it('is a lane of its own, and the open gap stands in place of the invitation of the empty section', () => {
      render(
        <MoverBoard onPlace={jest.fn()}>
          <div {...moverContainerProps('elsewhere', 'thought')}><CarriedCard /></div>
          <AmbiguousSection {...defaultProps} items={[]} />
        </MoverBoard>,
      );
      const section = document.querySelector(`[data-mover-container="${CSS.escape(lane)}"]`) as HTMLElement;
      expect(section).toHaveAttribute('data-mover-accepts', 'thought');
      section.getBoundingClientRect = () => rect(0, 0, 600, 200);
      const card = screen.getByTestId('carried-card');
      card.getBoundingClientRect = () => rect(0, 1000, 300, 120);
      act(() => { card.dispatchEvent(pointer('pointerdown', 150, 1050)); });
      act(() => { window.dispatchEvent(pointer('pointermove', 150, 1070)); });
      expect(screen.getByText('structure.dropToAmbiguous')).toBeInTheDocument();
      act(() => { window.dispatchEvent(pointer('pointermove', 300, 100)); });
      expect(screen.queryByText('structure.dropToAmbiguous')).not.toBeInTheDocument();
      expect(section.querySelector('[data-mover-gap]')).toHaveStyle('height: 120px');
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
      expect(screen.getByText('structure.dropToAmbiguous')).toBeInTheDocument();
    });

    it('keeps a locked thought in its place: an entry of the section that does not lift; an unlocked one lifts', () => {
      mockRealCard = true;
      const onLift = jest.fn();
      render(
        <MoverBoard onPlace={jest.fn()} onLift={onLift}>
          <AmbiguousSection {...defaultProps} items={[
            { id: 'held', content: 'Locked thought', customTagNames: [], isLocked: true },
            { id: 'free', content: 'Free thought', customTagNames: [] },
          ]} />
        </MoverBoard>,
      );
      const lift = (words: string) => {
        const card = screen.getByText(words).closest('[data-mover-item]') as HTMLElement;
        card.getBoundingClientRect = () => rect(0, 0, 300, 144);
        act(() => { card.dispatchEvent(pointer('pointerdown', 150, 60)); });
        act(() => { window.dispatchEvent(pointer('pointermove', 150, 90)); });
        return card;
      };
      const held = lift('Locked thought');
      expect(held).toHaveAttribute('data-mover-item', 'held');
      expect(onLift).not.toHaveBeenCalled();
      act(() => { window.dispatchEvent(pointer('pointerup', 150, 90)); });
      lift('Free thought');
      expect(onLift).toHaveBeenCalledWith(expect.objectContaining({ id: 'free' }));
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    });

    it('marks its lane as a grid exactly when it lays the cards out side by side', () => {
      const laneOf = () => document.querySelector(`[data-mover-container="${CSS.escape(lane)}"]`) as HTMLElement;
      const { rerender } = render(<AmbiguousSection {...defaultProps} focusedColumn={null} />);
      expect(laneOf().className).toContain('grid');
      expect(laneOf()).toHaveAttribute('data-mover-layout', 'grid');
      // One section in focus: the cards stand one under another.
      rerender(<AmbiguousSection {...defaultProps} focusedColumn="main" />);
      expect(laneOf().className).toContain('space-y-3');
      expect(laneOf()).not.toHaveAttribute('data-mover-layout');
    });
  });

  describe('visibility toggle', () => {
    it('handles click callbacks and label updates', () => {
      const mockOnToggleVisibility = jest.fn();
      const { rerender } = render(<AmbiguousSection {...defaultProps} onToggleVisibility={mockOnToggleVisibility} />);
      fireEvent.click(screen.getByRole('button', { name: 'structure.hideSectionNamed' }));
      expect(mockOnToggleVisibility).toHaveBeenCalledTimes(1);

      rerender(<AmbiguousSection {...defaultProps} isVisible={false} />);
      expect(screen.getByRole('button', { name: 'structure.showSectionNamed' })).toBeInTheDocument();
    });
  });

  describe('item interactions', () => {
    it('invokes edit/delete callbacks for each item including rapid clicks', () => {
      const mockOnEdit = jest.fn();
      const mockOnDelete = jest.fn();
      render(<AmbiguousSection {...defaultProps} onEdit={mockOnEdit} onDelete={mockOnDelete} />);

      mockItems.forEach((item) => {
        fireEvent.click(screen.getByTestId(`edit-${item.id}`));
        fireEvent.click(screen.getByTestId(`delete-${item.id}`));
      });

      expect(mockOnEdit).toHaveBeenCalledTimes(mockItems.length);
      expect(mockOnDelete).toHaveBeenCalledTimes(mockItems.length);

      const editButton = screen.getByTestId('edit-thought-1');
      fireEvent.click(editButton);
      fireEvent.click(editButton);
      fireEvent.click(editButton);
      expect(mockOnEdit).toHaveBeenCalledWith(mockItems[0]);
    });
  });

  describe('item content display', () => {
    it('renders standard, long, and special character content', () => {
      render(<AmbiguousSection {...defaultProps} />);
      expect(screen.getByText('Test thought 1')).toBeInTheDocument();

      const longContentItems: Item[] = [{ id: 'thought-long', content: 'A'.repeat(1000), requiredTags: [], customTagNames: [] }];
      render(<AmbiguousSection {...defaultProps} items={longContentItems} />);
      expect(screen.getByText('A'.repeat(1000))).toBeInTheDocument();

      const specialCharItems: Item[] = [
        { id: 'thought-special', content: 'Test with special chars: !@#$%^&*()_+-=[]{}|;:,.<>?', requiredTags: [], customTagNames: [] },
      ];
      render(<AmbiguousSection {...defaultProps} items={specialCharItems} />);
      expect(screen.getByText('Test with special chars: !@#$%^&*()_+-=[]{}|;:,.<>?')).toBeInTheDocument();

      render(
        <AmbiguousSection
          {...defaultProps}
          items={[{ id: 'thought-html', content: '<script>alert("test")</script>', requiredTags: [], customTagNames: [] }]}
        />,
      );
      expect(screen.getByText('<script>alert("test")</script>')).toBeInTheDocument();
    });
  });

  describe('empty state handling', () => {
    it('shows placeholder for empty, null, or undefined items', () => {
      [[], null, undefined].forEach((items) => {
        cleanup();
        render(<AmbiguousSection {...defaultProps} items={items as any} />);
        expect(screen.getByText('structure.dropToAmbiguous')).toBeInTheDocument();
      });
    });
  });

  describe('edge cases', () => {
    it('handles missing properties and large datasets without crashing', () => {
      const variants: Item[][] = [
        [{ content: 'Test thought', requiredTags: [], customTagNames: [] } as any],
        [{ id: 'thought-1', requiredTags: [], customTagNames: [] } as any],
        [{ id: 'thought-1', content: null, requiredTags: [], customTagNames: [] } as any],
        [{ id: 'thought-1', content: undefined, requiredTags: [], customTagNames: [] } as any],
        Array.from({ length: 1000 }, (_, i) => ({
          id: `thought-${i}`,
          content: `Test thought ${i}`,
          requiredTags: [],
          customTagNames: [],
        })),
      ];

      variants.forEach((items) => {
        expect(() => render(<AmbiguousSection {...defaultProps} items={items} />)).not.toThrow();
      });
    });
  });

  describe('accessibility', () => {
    it('exposes button labels and data attributes expected by tests', () => {
      render(<AmbiguousSection {...defaultProps} />);
      expect(screen.getByRole('button', { name: 'structure.hideSectionNamed' })).toBeInTheDocument();
      expect(screen.getByTestId('sortable-item-thought-1')).toBeInTheDocument();
      expect(screen.getByTestId('edit-thought-1')).toBeInTheDocument();
      expect(screen.getByTestId('delete-thought-1')).toBeInTheDocument();
    });
  });

  describe('styling and layout', () => {
    it('renders container structure and header layout once', () => {
      render(<AmbiguousSection {...defaultProps} />);
      const container = screen.getByText('Unassigned').closest('div');
      expect(container).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'structure.hideSectionNamed' })).toBeInTheDocument();
    });
  });

  describe('translation integration', () => {
    it('falls back to translation keys when necessary', () => {
      render(<AmbiguousSection {...defaultProps} items={[]} />);
      expect(screen.getByText('structure.dropToAmbiguous')).toBeInTheDocument();
    });
  });

  describe('interaction behavior', () => {
    it('gracefully handles rapid toggle/edit/delete interactions', () => {
      const mockOnToggleVisibility = jest.fn();
      const mockOnEdit = jest.fn();
      const mockOnDelete = jest.fn();
      render(
        <AmbiguousSection {...defaultProps} onToggleVisibility={mockOnToggleVisibility} onEdit={mockOnEdit} onDelete={mockOnDelete} />,
      );

      const toggleButton = screen.getByRole('button', { name: 'structure.hideSectionNamed' });
      const editButton = screen.getByTestId('edit-thought-1');
      const deleteButton = screen.getByTestId('delete-thought-1');

      [toggleButton, editButton, deleteButton].forEach((button) => {
        fireEvent.click(button);
        fireEvent.click(button);
        fireEvent.click(button);
      });

      expect(mockOnToggleVisibility).toHaveBeenCalledTimes(3);
      expect(mockOnEdit).toHaveBeenCalledTimes(3);
      expect(mockOnDelete).toHaveBeenCalledTimes(3);
    });
  });

  describe('performance considerations', () => {
    it('re-renders stably and handles large content', () => {
      const { rerender } = render(<AmbiguousSection {...defaultProps} />);
      const initialRender = screen.getByText('Unassigned');
      rerender(<AmbiguousSection {...defaultProps} />);
      expect(screen.getByText('Unassigned')).toBe(initialRender);

      const longContentItems: Item[] = [{ id: 'thought-long', content: 'A'.repeat(10000), requiredTags: [], customTagNames: [] }];
      expect(() => render(<AmbiguousSection {...defaultProps} items={longContentItems} />)).not.toThrow();
    });
  });

  describe('error boundaries', () => {
    it('does not crash when item data is missing or malformed', () => {
      const cases: Item[][] = [
        [{ id: 'thought-1' } as any],
        [{ id: null, content: undefined } as any],
      ];
      cases.forEach((items) => {
        expect(() => render(<AmbiguousSection {...defaultProps} items={items} />)).not.toThrow();
      });
    });
  });
});
