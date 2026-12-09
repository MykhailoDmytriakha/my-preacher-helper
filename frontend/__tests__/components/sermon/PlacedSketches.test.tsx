import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { NodeSketches, PlacedSketchesProvider } from '@/components/sermon/scratch/PlacedSketches';
import { StructureWriterContext, type StructureWriter } from '@/components/sermon/structureWriter';
import { MoverBoard, moverContainerProps } from '@/mover/react';

import type { ScratchNote, SermonOutline } from '@/models/models';

jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@/components/bible/ScriptureLinks', () => ({ ScriptureText: ({ text }: { text: string }) => <>{text}</> }));

const outline: SermonOutline = {
  introduction: [],
  main: [{ id: 'p1', text: 'Point', note: 'Old glued reminder', subPoints: [{ id: 's1', text: 'Sub', position: 1 }] }],
  conclusion: [],
};
const notes: ScratchNote[] = [
  { id: 'a', text: 'On the point', createdAt: '2026-11-19', section: 'main', outlinePointId: 'p1' },
  { id: 'b', text: 'On the sub-point', createdAt: '2026-11-19', section: 'main', outlinePointId: 'p1', subPointId: 's1' },
  { id: 'c', text: 'Still in the pool', createdAt: '2026-11-19' },
];
const rejected = () => Promise.reject(new Error('unused'));

function renderNode(node: { kind: 'point' | 'subpoint'; id: string }, outlineNote?: { text?: string; onChange: jest.Mock }, onBoard = false) {
  const writer: StructureWriter = {
    updateStructure: rejected, updateThought: rejected, deleteThought: rejected, updateSermonOutline: rejected,
    addSketch: jest.fn(() => Promise.resolve()), editSketch: jest.fn(() => Promise.resolve()), deleteSketch: jest.fn(() => Promise.resolve()),
  };
  const content = (
    <StructureWriterContext.Provider value={writer}>
      <PlacedSketchesProvider notes={notes} outline={outline}>
        <div data-testid="node"><NodeSketches node={node} outlineNote={outlineNote} /></div>
      </PlacedSketchesProvider>
    </StructureWriterContext.Provider>
  );
  render(onBoard ? (
    <MoverBoard onPlace={jest.fn()}>
      <div {...moverContainerProps('outer', 'thought point subpoint')}>{content}</div>
    </MoverBoard>
  ) : content);
  return writer;
}

describe('NodeSketches', () => {
  it('leaves a shared sketch row plain outside a mover board', () => {
    renderNode({ kind: 'point', id: 'p1' });
    const sketch = screen.getByTestId('node-sketch-a');
    expect(sketch.closest('[data-mover-container]')).toBeNull();
    expect(sketch).not.toHaveAttribute('data-mover-item');
    expect(sketch).not.toHaveAttribute('data-gesture-ignore');
    expect(sketch.style.userSelect).toBe('');
    fireEvent.click(within(sketch).getByText('On the point'));
    expect(within(sketch).getByRole('textbox')).toHaveValue('On the point');
  });

  it('registers the reminder and sketch only as neighbours of their own sketch list', () => {
    renderNode({ kind: 'point', id: 'p1' }, { text: 'Old glued reminder', onChange: jest.fn() }, true);
    const sketch = screen.getByTestId('node-sketch-a');
    const reminder = screen.getByText('Old glued reminder').closest('[data-mover-item]')!;
    const list = document.querySelector('[data-mover-container="sketches/point/p1"]');
    expect(sketch.closest('[data-mover-container]')).toBe(list);
    expect(reminder.closest('[data-mover-container]')).toBe(list);
    expect(list?.parentElement?.closest('[data-mover-container]')).toHaveAttribute('data-mover-accepts', 'thought point subpoint');
    expect(list).toHaveAttribute('data-mover-accepts', 'sketch');
    expect(sketch).toHaveAttribute('data-mover-card-kinds', 'sketch');
    expect(reminder).toHaveAttribute('data-mover-card-kinds', 'sketch');
    expect(reminder).not.toHaveAttribute('data-gesture-ignore');
    expect(within(screen.getByTestId('node')).getByRole('button', { name: 'scratch.node.label' }).closest('[data-mover-container]'))
      .toBe(list?.parentElement?.closest('[data-mover-container]'));
  });

  it('shows the old reminder first and then each note filed on the node, all as reminders', () => {
    renderNode({ kind: 'point', id: 'p1' }, { text: 'Old glued reminder', onChange: jest.fn() });
    const node = within(screen.getByTestId('node'));
    const texts = node.getAllByText(/Old glued reminder|On the point/).map((element) => element.textContent);
    expect(texts).toEqual(['Old glued reminder', 'On the point']);
    expect(node.queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
    expect(node.queryByText('On the sub-point')).not.toBeInTheDocument();
    expect(node.queryByText('Still in the pool')).not.toBeInTheDocument();
  });

  it('adds a new note as a piece of its own, never into the old reminder', async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    const writer = renderNode({ kind: 'subpoint', id: 's1' }, { text: undefined, onChange });
    await user.click(screen.getByRole('button', { name: 'scratch.node.label' }));
    await user.type(screen.getByRole('textbox'), 'A second thing to say{Enter}');
    expect(writer.addSketch).toHaveBeenCalledWith({ kind: 'subpoint', id: 's1' }, 'A second thing to say');
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(['blur', 'Enter', 'Escape'])('handles %s on a new point sketch without changing the reminder', async action => {
    const onChange = jest.fn();
    const writer = renderNode({ kind: 'point', id: 'p1' }, { onChange });
    fireEvent.click(screen.getByRole('button', { name: 'scratch.node.label' }));
    const field = screen.getByPlaceholderText('planEditor.note.placeholder');
    fireEvent.change(field, { target: { value: 'A new sketch' } });

    if (action === 'blur') fireEvent.blur(field);
    else fireEvent.keyDown(field, { key: action });

    if (action === 'Escape') expect(writer.addSketch).not.toHaveBeenCalled();
    else expect(writer.addSketch).toHaveBeenCalledWith({ kind: 'point', id: 'p1' }, 'A new sketch');
    await waitFor(() => expect(field).not.toBeInTheDocument());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('saves new words from a sub-point reminder on blur', () => {
    const onChange = jest.fn();
    const writer = renderNode({ kind: 'subpoint', id: 's1' }, { text: 'Old reminder', onChange });
    fireEvent.click(screen.getByText('Old reminder'));
    const field = screen.getByDisplayValue('Old reminder');
    fireEvent.change(field, { target: { value: 'A revised reminder' } });
    fireEvent.blur(field);

    expect(onChange).toHaveBeenCalledWith('A revised reminder');
    expect(writer.editSketch).not.toHaveBeenCalled();
  });

  it.each(['Old reminder', 'On the sub-point'])('keeps %s when cancelling a deletion from blank text', async text => {
    const onChange = jest.fn();
    const writer = renderNode({ kind: 'subpoint', id: 's1' }, { text: 'Old reminder', onChange });
    fireEvent.click(screen.getByText(text));
    const field = screen.getByDisplayValue(text);
    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.blur(field);

    expect(onChange).not.toHaveBeenCalled();
    expect(writer.deleteSketch).not.toHaveBeenCalled();
    const question = await screen.findByRole('dialog', { name: 'scratch.node.deleteConfirm' });
    expect(within(question).getByText(text)).toBeInTheDocument();
    fireEvent.click(within(question).getByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.getByText(text)).toBeVisible());
    expect(field).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(writer.deleteSketch).not.toHaveBeenCalled();
  });

  it('clears only the reminder from the latest outline after confirmation', async () => {
    const node = { kind: 'point', id: 'p1' } as const;
    const before = outline.main;
    const after = [...before, { id: 'p2', text: 'Added meanwhile' }];
    const save = jest.fn();
    const show = (points: typeof before) => <NodeSketches node={node}
      outlineNote={{ text: points[0].note, onChange: note => save([{ ...points[0], note }, ...points.slice(1)]) }} />;
    const { rerender } = render(show(before));
    fireEvent.click(screen.getByRole('button', { name: 'scratch.node.delete' }));
    const question = await screen.findByRole('dialog', { name: 'scratch.node.deleteConfirm' });
    expect(save).not.toHaveBeenCalled();

    rerender(show(after));
    fireEvent.click(within(question).getByRole('button', { name: /delete/i }));
    await waitFor(() => expect(save).toHaveBeenCalledWith([{ ...before[0], note: undefined }, after[1]]));
  });

  it('shows an existing reminder without add, edit or delete when read-only', () => {
    const onChange = jest.fn();
    render(<NodeSketches node={{ kind: 'point', id: 'p1' }} isReadOnly outlineNote={{ text: 'View only', onChange }} />);
    fireEvent.click(screen.getByText('View only'));

    expect(screen.getByText('View only')).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'scratch.node.label' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'scratch.node.delete' })).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('deletes a filed note only after the question', async () => {
    const user = userEvent.setup();
    const writer = renderNode({ kind: 'subpoint', id: 's1' });
    const piece = within(screen.getByTestId('node-sketch-b'));
    await user.click(piece.getByRole('button', { name: 'scratch.node.delete' }));
    expect(writer.deleteSketch).not.toHaveBeenCalled();
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /delete/i }));
    expect(writer.deleteSketch).toHaveBeenCalledWith(expect.objectContaining({ id: 'b', createdAt: expect.any(String) }));
  });
});
