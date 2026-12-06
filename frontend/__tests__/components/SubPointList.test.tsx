import { fireEvent, render, screen } from '@testing-library/react';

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
