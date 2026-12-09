import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { MoverBoard, moverContainerProps, useMoverItem } from '@/mover/react';

jest.mock('@hello-pangea/dnd', () => {
  const React = require('react');

  return {
    DragDropContext: ({ children }: any) => <div data-testid="subpoint-dnd-context">{children}</div>,
    Droppable: ({ children }: any) => (
      <div data-testid="subpoint-droppable">
        {children({
          innerRef: jest.fn(),
          droppableProps: {},
          placeholder: null,
        })}
      </div>
    ),
    Draggable: ({ children }: any) => (
      <div data-testid="subpoint-draggable">
        {children(
          {
            innerRef: jest.fn(),
            draggableProps: { style: {} },
            dragHandleProps: { 'data-testid': 'subpoint-drag-handle' },
          },
          { isDragging: false }
        )}
      </div>
    ),
  };
});

import { SubPointList } from '@/components/column/SubPointList';
import { ScriptureLinks } from '@/components/bible/ScriptureLinks';

const t = (key: string, options?: Record<string, unknown>) =>
  typeof options?.defaultValue === 'string' ? options.defaultValue : key;

describe('SubPointList', () => {
  it('opens a scripture reference in the sub-point label without entering edit mode', () => {
    const onOpen = jest.fn();
    const onEdit = jest.fn();
    render(
      <ScriptureLinks onOpen={onOpen}>
        <SubPointList
          subPoints={[{ id: 'sub-ruth', text: 'Read Ruth 1:2', position: 1000 }]}
          outlinePointId="point-1"
          isPointLocked={false}
          onAdd={jest.fn()}
          onEdit={onEdit}
          onDelete={jest.fn()}
          t={t}
        />
      </ScriptureLinks>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ruth 1:2' }));

    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ book: 'Ruth', chapter: 1, fromVerse: 2 }));
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue('Read Ruth 1:2')).not.toBeInTheDocument();
  });

  // A drag placeholder takes part in the list's sibling spacing, so a drop at the end landed a few
  // pixels off (BUG-20260927-outline-dnd-spacing-late-snap). The gap belongs to each row.
  it('carries the gap on each reorderable row, not on the list around them', () => {
    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: 'First', position: 1000 }, { id: 'sub-2', text: 'Second', position: 2000 }]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        onReorder={jest.fn()}
        t={t}
      />
    );

    const list = screen.getByTestId('subpoint-droppable').firstElementChild as HTMLElement;
    expect(list.className).not.toMatch(/space-y-/);
    const rows = screen.getAllByTestId('subpoint-draggable').map((wrapper) => wrapper.firstElementChild as HTMLElement);
    expect(rows).toHaveLength(2);
    rows.forEach((row) => expect(row).toHaveClass('mb-0.5'));
  });

  it('uses readable dark-mode styling for sub-point labels on colored focus backgrounds', () => {
    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: 'Saul', position: 1000 }]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        t={t}
      />
    );

    const label = screen.getByText('Saul');
    expect(label).toHaveClass('dark:text-blue-50/90');
    expect(label).toHaveClass('font-medium');

    const list = label.closest('div.ml-7');
    expect(list).toHaveClass('dark:bg-white/[0.07]');
    expect(list).toHaveClass('dark:border-blue-100/35');
  });

  it('keeps sub-point action controls inside the visual boundary', () => {
    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: 'Long sub-point title that needs room for controls', position: 1000 }]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        t={t}
      />
    );

    const editButton = screen.getByLabelText('common.edit');
    const actionSlot = editButton.parentElement;
    const row = editButton.closest('.group\\/sp');
    const list = screen.getByText('Long sub-point title that needs room for controls').closest('div.ml-7');

    expect(list).toHaveClass('mr-4');
    expect(list).toHaveClass('max-w-[calc(100%-2.75rem)]');
    expect(row).toHaveClass('min-w-0');
    expect(actionSlot).toHaveClass('w-10');
    expect(actionSlot).toHaveClass('justify-end', 'actions');
    expect(row).toHaveClass('row');
  });

  it.each(['Enter', 'Save'])('keeps a refreshed sub-point title when closing without a change via %s', action => {
    const onEdit = jest.fn();
    const props = { outlinePointId: 'point-1', isPointLocked: false, onAdd: jest.fn(), onEdit, onDelete: jest.fn(), t };
    const subPoint = { id: 'sub-1', text: 'Opening title', position: 1000 };
    const { rerender } = render(<SubPointList {...props} subPoints={[subPoint]} />);
    fireEvent.doubleClick(screen.getByText('Opening title'));

    rerender(<SubPointList {...props} subPoints={[{ ...subPoint, text: 'Saved on the phone' }]} />);
    const editor = screen.getByDisplayValue('Opening title');
    if (action === 'Save') fireEvent.click(screen.getByLabelText('common.save'));
    else fireEvent.keyDown(editor, { key: 'Enter' });

    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.getByText('Saved on the phone')).toBeVisible();
  });

  it('enters sub-point edit mode on double-click and saves the edited text', () => {
    const handleEdit = jest.fn();

    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: 'Saul', position: 1000 }]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={handleEdit}
        onDelete={jest.fn()}
        t={t}
      />
    );

    const label = screen.getByText('Saul');
    expect(label).toHaveClass('cursor-text');

    fireEvent.doubleClick(label);

    const input = screen.getByDisplayValue('Saul');
    fireEvent.change(input, { target: { value: 'Paul' } });
    fireEvent.click(screen.getByLabelText('common.save'));

    expect(handleEdit).toHaveBeenCalledWith('point-1', 'sub-1', 'Paul', 'Saul');
  });

  it('renders and edits sub-point reminder notes when enabled', () => {
    const handleEditNote = jest.fn();

    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: 'Saul', note: 'Mention the road', position: 1000 }]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        onEditNote={handleEditNote}
        showNotes
        t={t}
      />
    );

    fireEvent.click(screen.getByText('Mention the road'));

    const textarea = screen.getByDisplayValue('Mention the road');
    fireEvent.change(textarea, { target: { value: 'Mention Damascus first' } });
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter' });

    expect(handleEditNote).toHaveBeenCalledWith('point-1', 'sub-1', 'Mention Damascus first');
  });

  // The owner, 2026-12-05: the sketches hid while the sub-point's title was edited.
  it('keeps a sub-point\'s reminder notes in sight while its title is edited', () => {
    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: 'Saul', note: 'Mention the road', position: 1000 }]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        onEditNote={jest.fn()}
        showNotes
        t={t}
      />
    );

    fireEvent.doubleClick(screen.getByText('Saul'));
    expect(screen.getByDisplayValue('Saul')).toBeInTheDocument();
    expect(screen.getByText('Mention the road')).toBeInTheDocument();
  });

  it('does not render reminder notes in the compact sidebar variant', () => {
    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: 'Saul', note: 'Sidebar should stay clean', position: 1000 }]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        showNotes
        t={t}
        isSidebar
      />
    );

    expect(screen.getByText('Saul')).toBeInTheDocument();
    expect(screen.queryByText('Sidebar should stay clean')).not.toBeInTheDocument();
  });

  it('capitalizes the first letter while adding a sub-point', () => {
    const handleAdd = jest.fn();

    render(
      <SubPointList
        subPoints={[]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={handleAdd}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        t={t}
      />
    );

    fireEvent.click(screen.getByText('Add sub-point'));

    const input = screen.getByPlaceholderText('Sub-point name...');
    fireEvent.change(input, { target: { value: '"хочется спать' } });

    expect(input).toHaveValue('"Хочется спать');

    fireEvent.click(screen.getByLabelText('common.save'));

    expect(handleAdd).toHaveBeenCalledWith('point-1', '"Хочется спать', expect.any(String));
  });

  it('capitalizes the first letter while editing a sub-point', () => {
    const handleEdit = jest.fn();

    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: 'Saul', position: 1000 }]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={handleEdit}
        onDelete={jest.fn()}
        t={t}
      />
    );

    fireEvent.doubleClick(screen.getByText('Saul'));

    const input = screen.getByDisplayValue('Saul');
    fireEvent.change(input, { target: { value: 'бодрствуйте' } });

    expect(input).toHaveValue('Бодрствуйте');

    fireEvent.click(screen.getByLabelText('common.save'));

    expect(handleEdit).toHaveBeenCalledWith('point-1', 'sub-1', 'Бодрствуйте', 'Saul');
  });

  it('keeps the drag handle mounted while editing a reorderable sub-point', () => {
    render(
      <SubPointList
        subPoints={[
          { id: 'sub-1', text: 'Saul', position: 1000 },
          { id: 'sub-2', text: 'Barnabas', position: 2000 },
        ]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        onReorder={jest.fn()}
        t={t}
      />
    );

    expect(screen.getAllByTestId('subpoint-drag-handle')).toHaveLength(2);

    fireEvent.doubleClick(screen.getByText('Saul'));

    expect(screen.getByDisplayValue('Saul')).toBeInTheDocument();
    expect(screen.getAllByTestId('subpoint-drag-handle')).toHaveLength(2);
  });

  it('ignores sub-point double-click editing when the point is locked', () => {
    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: 'Saul', position: 1000 }]}
        outlinePointId="point-1"
        isPointLocked={true}
        onAdd={jest.fn()}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        t={t}
      />
    );

    const label = screen.getByText('Saul');
    expect(label).not.toHaveClass('cursor-text');

    fireEvent.doubleClick(label);

    expect(screen.queryByDisplayValue('Saul')).not.toBeInTheDocument();
  });

  it('asks before deleting a sub-point that carries text even when no thoughts are attached', () => {
    const onDelete = jest.fn();
    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: 'My words here', position: 1000 }]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={jest.fn()}
        onDelete={onDelete}
        getAffectedThoughtCount={() => 0}
        t={t}
      />
    );

    fireEvent.click(screen.getByLabelText('common.delete'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText('structure.subPointDeleteTextConfirm')).toBeInTheDocument();

    fireEvent.click(screen.getByText('common.delete'));
    expect(onDelete).toHaveBeenCalledWith('point-1', 'sub-1');
  });

  it('removes an empty sub-point at once — there is nothing written to lose', () => {
    const onDelete = jest.fn();
    render(
      <SubPointList
        subPoints={[{ id: 'sub-1', text: '', position: 1000 }]}
        outlinePointId="point-1"
        isPointLocked={false}
        onAdd={jest.fn()}
        onEdit={jest.fn()}
        onDelete={onDelete}
        getAffectedThoughtCount={() => 0}
        t={t}
      />
    );

    fireEvent.click(screen.getByLabelText('common.delete'));
    expect(onDelete).toHaveBeenCalledWith('point-1', 'sub-1');
  });

  it('does not delete a sub-point whose point got locked while the question was open', () => {
    const onDelete = jest.fn();
    const props = {
      subPoints: [{ id: 'sub-1', text: 'My words here', position: 1000 }],
      outlinePointId: 'point-1',
      onAdd: jest.fn(),
      onEdit: jest.fn(),
      onDelete,
      getAffectedThoughtCount: () => 0,
      t,
    };
    const { rerender } = render(<SubPointList {...props} isPointLocked={false} />);
    fireEvent.click(screen.getByLabelText('common.delete'));
    rerender(<SubPointList {...props} isPointLocked />);
    const confirm = screen.queryByText('common.delete');
    if (confirm) fireEvent.click(confirm);
    expect(onDelete).not.toHaveBeenCalled();
  });
});



// The structure page carries sub-points by the project's own mover; the classic outline keeps the library.
describe('SubPointList carried by the mover', () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  const pointer = (type: string, x: number, y: number) =>
    Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }), { pointerId: 1, pointerType: 'mouse' });
  const three = [
    { id: 'sub-1', text: 'Saul', position: 1000 },
    { id: 'sub-2', text: 'Barnabas', position: 2000 },
    { id: 'sub-3', text: 'Silas', position: 3000 },
  ];
  const carry = { outline: { introduction: [], main: [{ id: 'point-1', text: 'Acts', subPoints: three }], conclusion: [] } };
  const list = () => document.querySelector('[data-mover-container="subpoints/point-1"]') as HTMLElement;
  const row = (text: string) => screen.getByText(text).closest('[data-mover-item]') as HTMLElement;
  const gripOf = (text: string) => row(text).querySelector('[data-gesture-ignore]');
  const renderList = (props: Partial<React.ComponentProps<typeof SubPointList>> = {}, onPlace = jest.fn()) => {
    const view = render(
      <MoverBoard onPlace={onPlace}>
        <SubPointList subPoints={three} outlinePointId="point-1" isPointLocked={false} onAdd={jest.fn()} onEdit={jest.fn()} onDelete={jest.fn()}
          carry={carry} t={t} isSidebar {...props} />
      </MoverBoard>,
    );
    return { ...view, onPlace };
  };
  afterEach(() => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); }));

  it('is a list that takes the sub-points of its point, each row lifted by its grip', () => {
    renderList();
    expect(list()).toHaveAttribute('data-mover-accepts', 'point subpoint');
    expect(['Saul', 'Barnabas', 'Silas'].map(text => row(text).getAttribute('data-mover-item'))).toEqual(['sub-1', 'sub-2', 'sub-3']);
    expect(['Saul', 'Barnabas', 'Silas'].every(text => gripOf(text) !== null)).toBe(true);
    expect(row('Saul')).toHaveClass('mb-0.5');
    expect(row('Saul').getAttribute('data-mover-copy-class')).toContain('bg-blue-900');
    expect(screen.queryByTestId('subpoint-droppable')).not.toBeInTheDocument();
  });

  it('opens the gap among the rows where the hand is, as tall as the row in the hand', () => {
    const { onPlace } = renderList();
    list().getBoundingClientRect = () => rect(0, 0, 300, 120);
    ['Saul', 'Barnabas', 'Silas'].forEach((text, index) => { row(text).getBoundingClientRect = () => rect(0, index * 30, 300, 28); });
    const saul = row('Saul');
    act(() => { gripOf('Saul')!.dispatchEvent(pointer('pointerdown', 5, 10)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 100, 30)); });
    // Lower half of «Silas»: after it, at the end.
    act(() => { window.dispatchEvent(pointer('pointermove', 100, 80)); });
    const shown = Array.from(list().children).map(child => child.hasAttribute('data-mover-gap') ? 'gap' : child.textContent);
    expect(shown).toEqual(['Saul', 'Barnabas', 'Silas', 'gap']);
    expect(saul).not.toBeVisible();
    expect((list().querySelector('[data-mover-gap]') as HTMLElement).style.height).toBe('28px');
    act(() => { window.dispatchEvent(pointer('pointerup', 100, 80)); });
    expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'sub-1', kind: 'subpoint' }), { container: 'subpoints/point-1', previous: 'sub-3', next: null });
  });

  it('opens the gap where the row will stand after the move, between two rows, not at the end of the list', () => {
    renderList();
    list().getBoundingClientRect = () => rect(0, 0, 300, 120);
    ['Saul', 'Barnabas', 'Silas'].forEach((text, index) => { row(text).getBoundingClientRect = () => rect(0, index * 30, 300, 28); });
    act(() => { gripOf('Saul')!.dispatchEvent(pointer('pointerdown', 5, 10)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 100, 30)); });
    // Upper half of «Silas»: between «Barnabas» and «Silas».
    act(() => { window.dispatchEvent(pointer('pointermove', 100, 65)); });
    expect(list().querySelector('[data-mover-gap]')!.nextElementSibling).toBe(row('Silas'));
  });

  describe('while the list is being written in', () => {
    /** Another point of the plan, in a list of its own: carried over this list, it is offered a place among the rows. */
    function OtherPoint() {
      const { props } = useMoverItem('point-2', 'point');
      return <div {...props} data-testid="point-2">Peter</div>;
    }
    const outline = { ...carry.outline, main: [...carry.outline.main, { id: 'point-2', text: 'Peter' }] };
    const renderWithOtherPoint = () => {
      render(
        <MoverBoard onPlace={jest.fn()} requireGapFor={['point', 'subpoint']}>
          <div {...moverContainerProps('points', 'point')}><OtherPoint /></div>
          <SubPointList subPoints={three} outlinePointId="point-1" isPointLocked={false} onAdd={jest.fn()} onEdit={jest.fn()} onDelete={jest.fn()}
            carry={{ outline }} t={t} isSidebar />
        </MoverBoard>,
      );
      list().getBoundingClientRect = () => rect(0, 0, 300, 120);
      ['Saul', 'Barnabas', 'Silas'].forEach((text, index) => { row(text).getBoundingClientRect = () => rect(0, index * 30, 300, 28); });
      document.querySelector('[data-mover-container="points"]')!.getBoundingClientRect = () => rect(400, 0, 300, 100);
      screen.getByTestId('point-2').getBoundingClientRect = () => rect(400, 0, 300, 40);
    };
    /** Lifts the other point and holds it over the lower half of «Barnabas», right of the boundary. */
    const carryOtherPointIn = () => {
      act(() => { screen.getByTestId('point-2').dispatchEvent(pointer('pointerdown', 550, 20)); });
      act(() => { window.dispatchEvent(pointer('pointermove', 550, 40)); });
      act(() => { window.dispatchEvent(pointer('pointermove', 100, 50)); });
    };
    const putBack = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });

    it('offers a carried point no place among the rows while a sub-point is being added', () => {
      renderWithOtherPoint();
      carryOtherPointIn();
      expect(list().querySelector('[data-mover-gap]')).not.toBeNull();
      putBack();
      fireEvent.click(screen.getByRole('button', { name: 'Add sub-point' }));
      carryOtherPointIn();
      expect(list().querySelector('[data-mover-gap]')).toBeNull();
    });

    it('offers a carried point no place among the rows while a sub-point is being renamed', () => {
      renderWithOtherPoint();
      carryOtherPointIn();
      expect(list().querySelector('[data-mover-gap]')).not.toBeNull();
      putBack();
      fireEvent.click(within(row('Silas')).getByRole('button', { name: 'common.edit' }));
      carryOtherPointIn();
      expect(list().querySelector('[data-mover-gap]')).toBeNull();
    });
  });

  it('offers a grip on a single sub-point so it can leave its parent', () => {
    renderList({ subPoints: [three[0]] });
    expect(gripOf('Saul')).not.toBeNull();
    expect(list()).toHaveAttribute('data-mover-accepts', 'point subpoint');
  });

  it('does not lift the row whose title is being edited', () => {
    renderList();
    fireEvent.click(within(row('Saul')).getByRole('button', { name: 'common.edit' }));
    const edited = screen.getByDisplayValue('Saul').closest('[data-mover-item]') as HTMLElement;
    expect(edited.querySelector('[data-gesture-ignore]')).toBeNull();
    expect(gripOf('Barnabas')).not.toBeNull();
  });

  it('lifts nothing and takes nothing while it is held', () => {
    renderList({ carry: { ...carry, held: true } });
    expect(['Saul', 'Barnabas', 'Silas'].map(gripOf)).toEqual([null, null, null]);
    expect(list()).toHaveAttribute('data-mover-accepts', '');
  });

  it('lifts nothing under a locked point', () => {
    renderList({ isPointLocked: true });
    expect(['Saul', 'Barnabas', 'Silas'].map(gripOf)).toEqual([null, null, null]);
  });

  it('moves a sub-point by its «Переместить…» command', () => {
    const onMove = jest.fn();
    renderList({ onMove });
    fireEvent.click(within(row('Barnabas')).getByRole('button', { name: 'structure.movePoint' }));
    expect(onMove).toHaveBeenCalledWith('sub-2');
  });

  it('keeps the library for a list carried without the mover', () => {
    render(
      <SubPointList subPoints={three} outlinePointId="point-1" isPointLocked={false} onAdd={jest.fn()} onEdit={jest.fn()} onDelete={jest.fn()}
        onReorder={jest.fn()} t={t} />,
    );
    expect(screen.getAllByTestId('subpoint-draggable')).toHaveLength(3);
    expect(screen.getAllByTestId('subpoint-drag-handle')).toHaveLength(3);
    expect(document.querySelector('[data-mover-container], [data-mover-item]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
  });
});

// Collapsing only hides the shared editor; returning to it must restore its keyboard target.
describe('SubPointList header composition visibility', () => {
  it.each(['add', 'edit'] as const)('restores the %s input and its retained text after the parent is reopened', (mode) => {
    const props = {
      subPoints: mode === 'edit' ? [{ id: 'sub-1', text: 'Original', position: 1000 }] : [],
      outlinePointId: 'point-1', isPointLocked: false,
      onAdd: jest.fn(), onEdit: jest.fn(), onDelete: jest.fn(), t,
      renderHeader: (button: React.ReactNode) => <header>{button}</header>,
    };
    const view = (hideList: boolean) => <><button type="button">Outside</button><SubPointList {...props} hideList={hideList} /></>;
    const { rerender } = render(view(false));
    fireEvent.click(screen.getByRole('button', { name: mode === 'add' ? 'Add sub-point' : 'common.edit' }));
    const input = screen.getByRole('textbox');
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'Retained words' } });
    rerender(view(true));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    screen.getByRole('button', { name: 'Outside' }).focus();
    rerender(view(false));
    expect(screen.getByRole('textbox')).toHaveValue('Retained words');
    expect(screen.getByRole('textbox')).toHaveFocus();
    expect(props.onAdd).not.toHaveBeenCalled();
    expect(props.onEdit).not.toHaveBeenCalled();
  });
});
