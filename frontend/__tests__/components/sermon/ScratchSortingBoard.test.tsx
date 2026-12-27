import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import ScratchSortingBoard, { resetPoolPanelForTests } from '@/components/sermon/scratch/ScratchSortingBoard';
import { nestPointUnderPoint } from '@/utils/outlineDnd';
import { materializedNoteId, OLD_REMINDER_CREATED_AT, outlineNoteSketchId, placeScratchNotes, placeScratchNotesWithReminders, POOL_PLACE, type ScratchPlace } from '@/utils/scratchPlacement';

import type { DndContext, DragEndEvent } from '@dnd-kit/core';
import type { ScratchNote, SermonOutline } from '@/models/models';
import type { ComponentProps } from 'react';

jest.mock('@locales/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, language: 'en' }),
}));

let mockDndProps: ComponentProps<typeof DndContext>;
jest.mock('@dnd-kit/core', () => {
  const actual = jest.requireActual<typeof import('@dnd-kit/core')>('@dnd-kit/core');
  return {
    ...actual,
    DndContext: (props: ComponentProps<typeof DndContext>) => {
      mockDndProps = props;
      return <actual.DndContext {...props} />;
    },
  };
});

const outline: SermonOutline = {
  introduction: [],
  main: [{ id: 'p1', text: 'Point one', subPoints: [{ id: 's1', text: 'Sub one', position: 1 }] }],
  conclusion: [],
};
const note = (id: string, place: Partial<ScratchNote> = {}): ScratchNote => ({ id, text: `Words of ${id}`, createdAt: '2026-11-19T00:00:00.000Z', ...place });
const notes: ScratchNote[] = [
  note('n1'),
  note('n2'),
  note('n3', { section: 'main', outlinePointId: 'p1' }),
  note('n4', { section: 'main', outlinePointId: 'p1', subPointId: 's1' }),
  note('n5', { section: 'main' }),
];

type Props = ComponentProps<typeof ScratchSortingBoard>;
type OnCaptured = NonNullable<Parameters<Props['onPlace']>[3]>;
const moveReceipt = { operationId: 'move-request' };
const undoReceipt = { operationId: 'undo-request', acceptedUndo: Promise.resolve(true) };
const placementArgs = ([ids, place, beforeId]: Parameters<Props['onPlace']>) => [ids, place, beforeId] as const;
function boardProps(overrides: Partial<Props> = {}): Props {
  return {
    sermonId: 'sermon-1',
    notes,
    outline,
    capture: null,
    isReadOnly: false,
    pointThoughtCount: () => 0,
    renderText: (shown, editSignal) => <span data-signal={editSignal}>{shown.text}</span>,
    onDelete: jest.fn(),
    onPlace: jest.fn((_ids: string[], _place: ScratchPlace, _before?: string, onCaptured?: OnCaptured, undoOf?: string) => {
      onCaptured?.(undoOf ? undoReceipt : moveReceipt);
      return Promise.resolve();
    }),
    onCreatePoint: jest.fn(() => Promise.resolve(true)),
    onAddPoint: jest.fn(() => true),
    onAddSubPoint: jest.fn(() => true),
    onRemovePoint: jest.fn(),
    onRenameTitle: jest.fn(() => true),
    onRemoveSubPoint: jest.fn(),
    ...overrides,
  };
}
function renderBoard(overrides: Partial<Props> = {}) {
  const props = boardProps(overrides);
  render(<ScratchSortingBoard {...props} />);
  return props;
}
function renderBoardWithRerender(overrides: Partial<Props> = {}) {
  const props = boardProps(overrides);
  const { rerender, unmount } = render(<ScratchSortingBoard {...props} />);
  return { rerender, unmount, props };
}
const card = (id: string) => screen.getByTestId(`scratch-sketch-${id}`);
const plan = () => screen.getByRole('region', { name: 'scratch.sort.plan' });
const pointZone = () => within(plan()).getByLabelText('Point one', { selector: 'div' });
const subZone = () => within(plan()).getByLabelText('Sub one', { selector: 'div' });

const dragEvent = (overId?: string): DragEndEvent => ({
  active: { id: 'n5', data: { current: undefined }, rect: { current: { initial: null, translated: null } } },
  activatorEvent: new MouseEvent('mousedown', { clientX: 40, clientY: 40 }),
  collisions: null,
  delta: { x: 0, y: 0 },
  over: overId ? { id: overId, rect: card('n5').getBoundingClientRect(), disabled: false, data: { current: undefined } } : null,
});
const startDrag = () => act(() => mockDndProps.onDragStart?.(dragEvent()));
const endDrag = (overId?: string) => act(() => mockDndProps.onDragEnd?.(dragEvent(overId)));
const cancelDrag = () => act(() => mockDndProps.onDragCancel?.(dragEvent()));
const mockCardRect = (id: string, top: number, height: number) => {
  const cardNode = card(id);
  jest.spyOn(cardNode, 'getBoundingClientRect').mockReturnValue({
    ...cardNode.getBoundingClientRect(),
    top,
    left: height ? 20 : 0,
    width: height ? 100 : 0,
    height,
  });
};

describe('ScratchSortingBoard', () => {
  it('shows each note where it was filed, with the notes of a part without a point first', () => {
    renderBoard();
    const pool = screen.getByLabelText('scratch.sort.pool', { selector: 'div' });
    expect(within(pool).getByTestId('scratch-sketch-n1')).toBeInTheDocument();
    expect(within(pool).getByTestId('scratch-sketch-n2')).toBeInTheDocument();
    expect(within(subZone()).getByTestId('scratch-sketch-n4')).toBeInTheDocument();
    expect(within(pointZone()).getByTestId('scratch-sketch-n3')).toBeInTheDocument();
    const main = within(plan()).getByLabelText('structure.mainPart', { selector: 'div' });
    expect(within(main).getByTestId('scratch-sketch-n5')).toBeInTheDocument();
    expect(card('n5').compareDocumentPosition(pointZone()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('holds placement while the page asks about another edit, without disabling a new note', async () => {
    const user = userEvent.setup();
    const { rerender, props } = renderBoardWithRerender({ isReviewing: true, isNoteLocked: true, isScratchDraft: id => id === 'n2' });
    expect(screen.getByText('structure.answerBeforeEditing')).toBeVisible();
    expect(screen.queryAllByText('scratch.sort.partEmpty')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'scratch.sort.howTo' }));
    expect(screen.queryByText('scratch.sort.poolHint')).not.toBeInTheDocument();
    expect(screen.queryByText('scratch.sort.poolHintPhone')).not.toBeInTheDocument();
    expect(screen.getAllByText('structure.answerBeforeEditing')).toHaveLength(2);
    await user.keyboard('{Escape}');
    for (const id of ['n1', 'n2', 'n3']) {
      const note = within(card(id));
      expect(card(id)).not.toHaveClass('cursor-grab');
      for (const move of note.getAllByRole('button', { name: 'scratch.sort.moveTo' })) expect(move).toBeDisabled();
      for (const select of note.queryAllByRole('checkbox')) expect(select).toBeDisabled();
    }
    const held = within(card('n2'));
    await user.click(held.getByRole('button', { name: 'scratch.card.edit' }));
    await user.click(held.getByRole('button', { name: 'scratch.card.delete' }));
    expect(props.onDelete).toHaveBeenCalledWith('n2');
    rerender(<ScratchSortingBoard {...props} isReviewing={false} />);
    expect(screen.queryByText('structure.answerBeforeEditing')).not.toBeInTheDocument();
    expect(screen.getAllByText('scratch.sort.partEmpty')).toHaveLength(2);
    await user.click(within(card('n1')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'Point one' }));
    expect(props.onPlace).toHaveBeenCalledTimes(1);
  });

  it('does not commit a drop or keyboard menu choice that started before the question', async () => {
    const user = userEvent.setup();
    const { rerender, props } = renderBoardWithRerender();
    startDrag();
    rerender(<ScratchSortingBoard {...props} isReviewing />);
    endDrag('main:p1:');
    expect(props.onPlace).not.toHaveBeenCalled();
    rerender(<ScratchSortingBoard {...props} />);
    const button = within(card('n1')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0];
    button.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menuitem', { name: 'Point one' })).toBeVisible();
    rerender(<ScratchSortingBoard {...props} isReviewing />);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(props.onPlace).not.toHaveBeenCalled();
  });

  it('moves a note to the point chosen in «Move to…»', async () => {
    const user = userEvent.setup();
    const props = renderBoard();
    const note = card('n1');
    const move = within(note).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0];
    const edit = within(note).getByRole('button', { name: 'scratch.card.edit' });
    expect(note).toHaveClass('row');
    expect(move.closest('.actions')).toContainElement(edit);
    await user.click(move);
    await user.click(await screen.findByRole('menuitem', { name: 'Point one' }));
    expect(props.onPlace).toHaveBeenCalledWith(['n1'], { section: 'main', pointId: 'p1', subPointId: null }, undefined, expect.any(Function));
  });

  it.each([true, false])('reports the move only if the device accepts the write (accepted: %s)', async accepted => {
    const user = userEvent.setup();
    let complete!: () => void;
    let refuse!: (reason: Error) => void;
    const pending = new Promise<void>((resolve, reject) => { complete = resolve; refuse = reject; });
    const onPlace = jest.fn((_ids: string[], _place: ScratchPlace, _before?: string, onCaptured?: OnCaptured) => pending.then(() => onCaptured?.(moveReceipt)));
    renderBoard({ onPlace });
    await user.click(within(card('n1')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'Point one' }));

    expect(onPlace).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('scratch.sort.moved')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'scratch.card.undoDelete' })).not.toBeInTheDocument();
    await act(async () => { if (accepted) complete(); else refuse(new Error('The local store refused the write')); });
    if (accepted) {
      expect(screen.getByText('scratch.sort.moved')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'scratch.card.undoDelete' })).toBeEnabled();
    } else {
      expect(screen.queryByText('scratch.sort.moved')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'scratch.card.undoDelete' })).not.toBeInTheDocument();
    }
  });

  it('offers Undo when the exact refused move is later kept by a retry', async () => {
    const user = userEvent.setup();
    let reportCapture: OnCaptured | undefined;
    const onPlace = jest.fn((_ids: string[], _place: ScratchPlace, _before?: string, onCaptured?: OnCaptured) => {
      reportCapture = onCaptured;
      return Promise.reject(new Error('Local store refused the first attempt'));
    });
    renderBoard({ onPlace });
    await user.click(within(card('n1')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'Point one' }));
    expect(screen.queryByText('scratch.sort.moved')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'scratch.card.undoDelete' })).not.toBeInTheDocument();

    await act(async () => { reportCapture?.(moveReceipt); });
    expect(screen.getByText('scratch.sort.moved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'scratch.card.undoDelete' })).toBeEnabled();
    expect(onPlace).toHaveBeenCalledTimes(1);
  });

  it('keeps Undo for the later move when an earlier save finishes after it', async () => {
    const user = userEvent.setup();
    const completed: Array<() => void> = [];
    const onPlace = jest.fn((_ids: string[], _place: ScratchPlace, _before?: string, onCaptured?: OnCaptured) => new Promise<void>(resolve => {
      const operationId = `move-${completed.length}`;
      completed.push(() => { onCaptured?.({ operationId }); resolve(); });
    }));
    const { props, rerender } = renderBoardWithRerender({ onPlace });
    await user.click(within(card('n1')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'Point one' }));
    await user.click(within(card('n2')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'Sub one' }));

    const [earlier, later] = jest.mocked(props.onPlace).mock.calls;
    rerender(<ScratchSortingBoard {...props} notes={placeScratchNotes(placeScratchNotes(notes, ...placementArgs(earlier)), ...placementArgs(later))} />);
    await act(async () => { completed[1](); });
    await act(async () => { completed[0](); });
    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));
    expect(props.onPlace).toHaveBeenLastCalledWith(['n2'], POOL_PLACE, undefined, expect.any(Function), 'move-1');
  });

  it.each([false, true])('does not save a drop that leaves the card in its original gap (following card: %s)', hasFollower => {
    const shown = [note('earlier', { section: 'main' }), note('n5', { section: 'main' }), note('in-pool')];
    if (hasFollower) shown.push(note('later', { section: 'main' }));
    const { onPlace } = renderBoard({ notes: shown });
    mockCardRect('earlier', 5, 20);
    if (hasFollower) mockCardRect('later', 80, 20);
    startDrag();
    endDrag('main::');
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('saves a drop that changes the card order within the same place', () => {
    const { onPlace } = renderBoard({ notes: [note('n5', { section: 'main' }), note('earlier', { section: 'main' }), note('in-pool')] });
    mockCardRect('earlier', 5, 20);
    startDrag();
    endDrag('main::');
    expect(onPlace).toHaveBeenCalledWith(['n5'], { section: 'main', pointId: null, subPointId: null }, undefined, expect.any(Function));
  });

  it('restores the middle card before its original neighbour when undoing a move', async () => {
    const user = userEvent.setup();
    const opening = [note('first'), note('middle'), note('last')];
    const { props, rerender } = renderBoardWithRerender({ notes: opening });
    await user.click(within(card('middle')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'Point one' }));
    const moved = placeScratchNotes(opening, ['middle'], { section: 'main', pointId: 'p1', subPointId: null });
    rerender(<ScratchSortingBoard {...props} notes={moved} />);
    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));

    const [, undo] = jest.mocked(props.onPlace).mock.calls;
    expect(undo).toBeDefined();
    const restored = placeScratchNotes(moved, ...placementArgs(undo));
    rerender(<ScratchSortingBoard {...props} notes={restored} />);
    const pool = screen.getByLabelText('scratch.sort.pool', { selector: 'div' });
    expect(within(pool).getAllByTestId(/^scratch-sketch-/).map(row => row.dataset.testid)).toEqual([
      'scratch-sketch-first', 'scratch-sketch-middle', 'scratch-sketch-last',
    ]);
    expect(undo[1]).toEqual(POOL_PLACE);
  });

  it('returns non-adjacent selected cards to their separate former gaps', async () => {
    const user = userEvent.setup();
    const opening = ['first', 'second', 'third', 'fourth', 'last'].map(id => note(id));
    const { props, rerender } = renderBoardWithRerender({ notes: opening });
    await user.click(within(card('fourth')).getByRole('checkbox', { name: 'scratch.sort.select' }));
    await user.click(within(card('second')).getByRole('checkbox', { name: 'scratch.sort.select' }));
    await user.click(screen.getByRole('button', { name: 'scratch.sort.moveShort' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Point one' }));
    const [forward] = jest.mocked(props.onPlace).mock.calls;
    const moved = placeScratchNotes(opening, ...placementArgs(forward));
    rerender(<ScratchSortingBoard {...props} notes={moved} />);
    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));

    const undo = jest.mocked(props.onPlace).mock.calls.slice(1);
    const restored = undo.reduce((current, args) => placeScratchNotes(current, ...placementArgs(args)), moved);
    rerender(<ScratchSortingBoard {...props} notes={restored} />);
    expect(within(screen.getByLabelText('scratch.sort.pool', { selector: 'div' })).getAllByTestId(/^scratch-sketch-/).map(row => row.dataset.testid))
      .toEqual(opening.map(row => `scratch-sketch-${row.id}`));
  });

  it.each([false, true])('reports a partial group Undo after both returns settle (local projection fails: %s)', async projectionFails => {
    const user = userEvent.setup();
    const opening = ['first', 'second', 'third', 'fourth', 'last'].map(id => note(id));
    let confirmReturn!: (value: boolean) => void;
    const laterReceipt = new Promise<boolean>(resolve => { confirmReturn = resolve; });
    const onPlace = jest.fn(async (ids: string[], _place: ScratchPlace, _before?: string, onCaptured?: OnCaptured, undoOf?: string) => {
      const acceptedUndo = ids.includes('second') ? Promise.resolve(false) : laterReceipt;
      onCaptured?.(undoOf ? { ...undoReceipt, acceptedUndo } : moveReceipt);
      if (undoOf && projectionFails && ids.includes('second')) throw new Error('local projection failed after capture');
    });
    const { props, rerender } = renderBoardWithRerender({ notes: opening, onPlace });
    await user.click(within(card('second')).getByRole('checkbox', { name: 'scratch.sort.select' }));
    await user.click(within(card('fourth')).getByRole('checkbox', { name: 'scratch.sort.select' }));
    await user.click(screen.getByRole('button', { name: 'scratch.sort.moveShort' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Point one' }));
    const [forward] = onPlace.mock.calls;
    rerender(<ScratchSortingBoard {...props} notes={placeScratchNotes(opening, ...placementArgs(forward))} />);

    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));
    expect(onPlace.mock.calls.slice(1).map(([ids]) => ids)).toEqual([['second'], ['fourth']]);
    expect(screen.queryByText('structure.moveSketchNoWayBack')).not.toBeInTheDocument();
    expect(screen.queryByText('scratch.sort.undoPartial')).not.toBeInTheDocument();

    await act(async () => { confirmReturn(true); });
    expect(await screen.findByText('scratch.sort.undoPartial')).toBeInTheDocument();
    expect(screen.queryByText('structure.moveSketchNoWayBack')).not.toBeInTheDocument();
  });

  it('reports that Undo was skipped when the original placement has been superseded', async () => {
    const user = userEvent.setup();
    const onPlace = jest.fn(async (_ids: string[], _place: ScratchPlace, _before?: string, onCaptured?: OnCaptured, undoOf?: string) => {
      onCaptured?.(undoOf ? { ...undoReceipt, acceptedUndo: Promise.resolve(false) } : moveReceipt);
    });
    const { props, rerender } = renderBoardWithRerender({ onPlace });
    await user.click(within(card('n1')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'Point one' }));
    rerender(<ScratchSortingBoard {...props} notes={placeScratchNotes(notes, ...placementArgs(onPlace.mock.calls[0]))} />);

    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));

    expect(onPlace).toHaveBeenLastCalledWith(['n1'], POOL_PLACE, 'n2', expect.any(Function), moveReceipt.operationId);
    expect(await screen.findByText('structure.moveSketchNoWayBack')).toBeInTheDocument();
  });

  it('does not run half an undo when one card from the moved group was removed', async () => {
    const user = userEvent.setup();
    const opening = ['first', 'second', 'third', 'fourth', 'last'].map(id => note(id));
    const { props, rerender } = renderBoardWithRerender({ notes: opening });
    await user.click(within(card('fourth')).getByRole('checkbox', { name: 'scratch.sort.select' }));
    await user.click(within(card('second')).getByRole('checkbox', { name: 'scratch.sort.select' }));
    await user.click(screen.getByRole('button', { name: 'scratch.sort.moveShort' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Point one' }));
    const [forward] = jest.mocked(props.onPlace).mock.calls;
    const moved = placeScratchNotes(opening, ...placementArgs(forward)).filter(row => row.id !== 'fourth');
    rerender(<ScratchSortingBoard {...props} notes={moved} />);
    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));
    expect(props.onPlace).toHaveBeenCalledTimes(1);
    expect(screen.getByText('structure.moveSketchNoWayBack')).toBeInTheDocument();
    expect(within(pointZone()).getByTestId('scratch-sketch-second')).toBeInTheDocument();
  });

  it('leaves a moved card where it is if its original neighbour is no longer in that place', async () => {
    const user = userEvent.setup();
    const opening = [note('first'), note('middle'), note('last')];
    const { props, rerender } = renderBoardWithRerender({ notes: opening });
    await user.click(within(card('middle')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'Point one' }));
    const p1 = { section: 'main', pointId: 'p1', subPointId: null } as const;
    const moved = placeScratchNotes(opening, ['middle', 'last'], p1);
    rerender(<ScratchSortingBoard {...props} notes={moved} />);
    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));
    expect(props.onPlace).toHaveBeenCalledTimes(1);
    expect(screen.getByText('structure.moveSketchNoWayBack')).toBeInTheDocument();
    expect(within(pointZone()).getByTestId('scratch-sketch-middle')).toBeInTheDocument();
  });

  it('leaves a captured card in its newer destination if the old Undo is pressed', async () => {
    const user = userEvent.setup();
    const opening = [note('first'), note('middle'), note('last')];
    const { props, rerender } = renderBoardWithRerender({ notes: opening });
    await user.click(within(card('middle')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'Point one' }));

    const newer = placeScratchNotes(opening, ['middle'], { section: 'conclusion', pointId: null, subPointId: null });
    rerender(<ScratchSortingBoard {...props} notes={newer} />);
    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));
    expect(props.onPlace).toHaveBeenCalledTimes(1);
    expect(screen.getByText('structure.moveSketchNoWayBack')).toBeInTheDocument();
  });

  it.each([true, false])('checks the captured position before Undo within the same point (reordered: %s)', async reordered => {
    const user = userEvent.setup();
    const filed = { section: 'main', outlinePointId: 'p1' } as const;
    const opening = [note('first'), note('middle'), note('last'), note('at-destination', filed)];
    const { props, rerender } = renderBoardWithRerender({ notes: opening });
    await user.click(within(card('middle')).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'Point one' }));

    const landing = { section: 'main', pointId: 'p1', subPointId: null } as const;
    const newer = placeScratchNotes(opening, ['middle'], landing, reordered ? 'at-destination' : undefined);
    rerender(<ScratchSortingBoard {...props} notes={[...newer, note('independent-append', filed)]} />);
    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));
    expect(props.onPlace).toHaveBeenCalledTimes(reordered ? 1 : 2);
  });

  it('checks the same neighbour after the original drop turned an inline reminder into a card', async () => {
    const user = userEvent.setup();
    const legacy = { ...outline, main: [{ ...outline.main[0], note: 'Reminder before the card' }] };
    const reminderId = outlineNoteSketchId({ kind: 'point', id: 'p1' });
    const opening = [note('n5')];
    const { props, rerender } = renderBoardWithRerender({ notes: opening, outline: legacy });
    mockCardRect(reminderId, 80, 20);
    startDrag();
    endDrag('main:p1:');

    const [forward] = jest.mocked(props.onPlace).mock.calls;
    expect(forward[2]).toBe(reminderId);
    const landed = placeScratchNotesWithReminders(legacy, opening, ...placementArgs(forward));
    const reordered = placeScratchNotes(landed.notes, ['n5'], forward[1]);
    rerender(<ScratchSortingBoard {...props} notes={reordered} outline={landed.outline} />);
    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));
    expect(props.onPlace).toHaveBeenCalledTimes(1);
  });

  it('returns a converted outline reminder before the ordinary card that originally followed it', async () => {
    const user = userEvent.setup();
    const words = 'A reminder already in the outline';
    const initialOutline = { ...outline, main: [{ ...outline.main[0], note: words }] };
    const source = { kind: 'point', id: 'p1' } as const;
    const opening = [note('neighbour', { section: 'main', outlinePointId: 'p1' })];
    const { props, rerender } = renderBoardWithRerender({ notes: opening, outline: initialOutline });
    await user.click(within(card(outlineNoteSketchId(source))).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'scratch.card.placeIntoPool' }));
    const [forward] = jest.mocked(props.onPlace).mock.calls;
    const moved = placeScratchNotesWithReminders(initialOutline, opening, ...placementArgs(forward));
    rerender(<ScratchSortingBoard {...props} notes={moved.notes} outline={moved.outline} />);
    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));

    const [, undo] = jest.mocked(props.onPlace).mock.calls;
    const restored = placeScratchNotesWithReminders(moved.outline, moved.notes, ...placementArgs(undo));
    rerender(<ScratchSortingBoard {...props} notes={restored.notes} outline={restored.outline} />);
    expect(within(pointZone()).getAllByTestId(/^scratch-sketch-/).map(row => row.dataset.testid)).toEqual([
      `scratch-sketch-${materializedNoteId(source, words)}`, 'scratch-sketch-neighbour',
    ]);
    expect(restored.notes.find(note => note.id === materializedNoteId(source, words))?.text).toBe(words);
  });

  it('undoes a reminder move using the saved card ID when another device converted it under its new role', async () => {
    const user = userEvent.setup();
    const words = 'A reminder already in the outline';
    const initialOutline = { ...outline, main: [{ ...outline.main[0], note: words }, { id: 'parent', text: 'Parent point' }] };
    const opening = [note('neighbour', { section: 'main', outlinePointId: 'p1' })];
    const { props, rerender } = renderBoardWithRerender({ notes: opening, outline: initialOutline });
    await user.click(within(card(outlineNoteSketchId({ kind: 'point', id: 'p1' }))).getAllByRole('button', { name: 'scratch.sort.moveTo' })[0]);
    await user.click(await screen.findByRole('menuitem', { name: 'scratch.card.placeIntoPool' }));

    const movedOutline = nestPointUnderPoint({ ...initialOutline, main: [{ ...outline.main[0] }, initialOutline.main[1]] }, 'p1', 'parent');
    const savedId = materializedNoteId({ kind: 'subpoint', id: 'p1' }, words);
    const moved = [note('neighbour', { section: 'main', outlinePointId: 'parent', subPointId: 'p1' }),
      { id: savedId, text: words, createdAt: OLD_REMINDER_CREATED_AT }];
    rerender(<ScratchSortingBoard {...props} notes={moved} outline={movedOutline} />);
    await user.click(screen.getByRole('button', { name: 'scratch.card.undoDelete' }));

    expect(props.onPlace).toHaveBeenLastCalledWith([savedId], { section: 'main', pointId: 'parent', subPointId: 'p1' }, 'neighbour',
      expect.any(Function), moveReceipt.operationId);
  });

  it('collects ticked notes into a new point only once it has a title and a part', async () => {
    const user = userEvent.setup();
    const props = renderBoard();
    await user.click(within(card('n1')).getByRole('checkbox', { name: 'scratch.sort.select' }));
    await user.click(within(card('n2')).getByRole('checkbox', { name: 'scratch.sort.select' }));
    await user.click(screen.getByRole('button', { name: 'scratch.sort.collect' }));

    const parts = screen.getByRole('radiogroup', { name: 'scratch.sort.whichPart' });
    expect(within(parts).getAllByRole('radio').filter((radio) => radio.getAttribute('aria-checked') === 'true')).toHaveLength(0);
    const create = screen.getByRole('button', { name: 'scratch.sort.createPoint' });
    expect(create).toBeDisabled();
    await user.type(screen.getByPlaceholderText('scratch.sort.pointTitlePlaceholder'), 'Family first');
    expect(create).toBeDisabled();
    await user.click(within(parts).getByRole('radio', { name: 'structure.conclusion' }));
    expect(create).toBeEnabled();

    await user.click(create);
    expect(props.onCreatePoint).toHaveBeenCalledWith('conclusion', 'Family first', ['n1', 'n2'], expect.any(String), undefined);
  });

  it.each([false, true])('keeps a refused collection and retries the same point (reopened: %s)', async reopen => {
    const user = userEvent.setup();
    let refuse!: (reason: Error) => void;
    const pending = new Promise<boolean>((_resolve, reject) => { refuse = reject; });
    const onCreatePoint = jest.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(true);
    renderBoard({ onCreatePoint });
    const selected = within(card('n1')).getByRole('checkbox', { name: 'scratch.sort.select' });
    await user.click(selected);
    await user.click(screen.getByRole('button', { name: 'scratch.sort.collect' }));
    const field = screen.getByPlaceholderText('scratch.sort.pointTitlePlaceholder');
    await user.type(field, 'Words to keep');
    const part = screen.getByRole('radio', { name: 'structure.conclusion' });
    await user.click(part);
    await user.click(screen.getByRole('button', { name: 'scratch.sort.createPoint' }));
    await user.keyboard('{Enter}{Enter}');

    expect(onCreatePoint).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('scratch.sort.collected')).not.toBeInTheDocument();
    await act(async () => { refuse(new Error('Local store refused the write')); });
    expect(field).toHaveValue('Words to keep');
    expect(part).toBeChecked();
    expect(selected).toBeChecked();
    expect(screen.getByRole('alert')).toHaveTextContent('dataSync.phase.localFailure');
    expect(screen.queryByText('scratch.sort.collected')).not.toBeInTheDocument();
    if (reopen) {
      await user.click(screen.getByRole('button', { name: 'common.cancel' }));
      await user.click(screen.getByRole('button', { name: 'scratch.sort.collect' }));
      await user.click(screen.getByRole('radio', { name: 'structure.conclusion' }));
    }

    await user.click(screen.getByRole('button', { name: 'scratch.sort.createPoint' }));
    expect(await screen.findByText('scratch.sort.collected')).toBeInTheDocument();
    expect(onCreatePoint).toHaveBeenCalledTimes(2);
    expect(onCreatePoint.mock.calls[0].slice(0, 4)).toEqual(onCreatePoint.mock.calls[1].slice(0, 4));
    expect(onCreatePoint.mock.calls[1][4]).toBe('same');
  });

  it('uses the latest checked cards before the first collection save', async () => {
    const user = userEvent.setup();
    const { onCreatePoint } = renderBoard();
    const first = within(card('n1')).getByRole('checkbox', { name: 'scratch.sort.select' });
    const second = within(card('n2')).getByRole('checkbox', { name: 'scratch.sort.select' });
    await user.click(first);
    await user.click(screen.getByRole('button', { name: 'scratch.sort.collect' }));
    await user.click(first);
    await user.click(second);
    await user.type(screen.getByPlaceholderText('scratch.sort.pointTitlePlaceholder'), 'Only note two');
    await user.click(screen.getByRole('radio', { name: 'structure.conclusion' }));
    await user.click(screen.getByRole('button', { name: 'scratch.sort.createPoint' }));

    expect(onCreatePoint).toHaveBeenCalledWith('conclusion', 'Only note two', ['n2'], expect.any(String), undefined);
  });
  it('keeps all three names if the pending decision arrives just before Enter', async () => {
    const user = userEvent.setup();
    const submit = jest.fn().mockReturnValue(false);
    renderBoard({ onAddPoint: submit, onAddSubPoint: submit, onRenameTitle: submit });
    await user.click(screen.getAllByRole('button', { name: 'scratch.sort.addPointShort' })[0]);
    await user.type(screen.getByRole('textbox', { name: 'scratch.sort.pointTitle' }), 'New point{Enter}');
    await user.click(screen.getByRole('button', { name: 'scratch.sort.addSubPoint' }));
    await user.type(screen.getByRole('textbox', { name: 'scratch.sort.subPointTitle' }), 'New child{Enter}');
    await user.click(screen.getByRole('button', { name: 'scratch.sort.renamePoint' }));
    await user.type(screen.getByDisplayValue('Point one'), ' extended{Enter}');
    expect(submit).toHaveBeenCalledTimes(3);
    submit.mockReturnValue(true);
    for (const title of ['New point', 'New child', 'Point one extended']) {
      await user.click(screen.getByDisplayValue(title));
      await user.keyboard('{Enter}');
      expect(screen.queryByDisplayValue(title)).toBeNull();
    }
    expect(submit).toHaveBeenCalledTimes(6);
  });

  it('pauses new points and unfinished titles without clearing the text while choosing a version', async () => {
    const user = userEvent.setup();
    const { rerender, props } = renderBoardWithRerender();
    await user.click(screen.getAllByRole('button', { name: 'scratch.sort.addPointShort' })[0]);
    const opening = screen.getByRole('textbox', { name: 'scratch.sort.pointTitle' });
    await user.type(opening, 'First scene');
    await user.click(screen.getByRole('button', { name: 'scratch.sort.addSubPoint' }));
    const child = screen.getByRole('textbox', { name: 'scratch.sort.subPointTitle' });
    await user.type(child, 'First detail');
    await user.click(screen.getByRole('button', { name: 'scratch.sort.renamePoint' }));
    const title = screen.getByDisplayValue('Point one');
    await user.type(title, ' extended');
    rerender(<ScratchSortingBoard {...props} isReviewing />);
    for (const field of [opening, child, title]) {
      expect(field).toHaveAttribute('readonly');
      await user.click(field);
      await user.keyboard('{Enter}');
    }
    expect(props.onAddPoint).not.toHaveBeenCalled();
    expect(props.onAddSubPoint).not.toHaveBeenCalled();
    expect(props.onRenameTitle).not.toHaveBeenCalled();
    for (const key of ['addPointShort', 'renameSubPoint', 'removeSubPoint']) {
      expect(screen.queryAllByRole('button', { name: 'scratch.sort.' + key })).toHaveLength(0);
    }
    expect(screen.getByRole('button', { name: 'scratch.card.save' })).toBeDisabled();
    rerender(<ScratchSortingBoard {...props} />);
    for (const field of [title, opening, child]) {
      await user.click(field);
      await user.keyboard('{Enter}');
    }
    expect(props.onRenameTitle).toHaveBeenCalledWith({ kind: 'point', id: 'p1' }, 'Point one extended');
    expect(props.onAddPoint).toHaveBeenCalledWith('introduction', 'First scene');
    expect(props.onAddSubPoint).toHaveBeenCalledWith('p1', 'First detail');
  });

  it('withdraws an older removal and keeps the outline visible while the version is in question', async () => {
    const user = userEvent.setup();
    const { rerender, props } = renderBoardWithRerender();
    await user.click(screen.getByRole('button', { name: 'scratch.sort.removePoint' }));
    expect(await screen.findByRole('dialog')).toBeVisible();
    rerender(<ScratchSortingBoard {...props} isReviewing />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Point one')).toBeVisible();
    expect(screen.getByText('Sub one')).toBeVisible();
    expect(props.onRemovePoint).not.toHaveBeenCalled();
    for (const key of ['addPointShort', 'addSubPoint', 'renamePoint', 'renameSubPoint', 'removePoint', 'removeSubPoint']) {
      expect(screen.queryAllByRole('button', { name: 'scratch.sort.' + key })).toHaveLength(0);
    }
  });

  it('renames a point and a sub-point in place', async () => {
    const user = userEvent.setup();
    const props = renderBoard();
    const renamePoint = within(pointZone()).getByRole('button', { name: 'scratch.sort.renamePoint' });
    const pointRow = renamePoint.closest('.row');
    expect(pointRow).toContainElement(within(pointZone()).getByText('Point one', { exact: true }));
    expect(renamePoint.closest('.actions')).toContainElement(within(pointZone()).getByRole('button', { name: 'scratch.sort.removePoint' }));
    await user.click(renamePoint);
    const pointTitle = screen.getByRole('textbox', { name: 'scratch.sort.pointTitle' });
    await user.clear(pointTitle);
    await user.type(pointTitle, 'Point renamed{Enter}');
    expect(props.onRenameTitle).toHaveBeenCalledWith({ kind: 'point', id: 'p1' }, 'Point renamed');

    const renameSubPoint = within(subZone()).getByRole('button', { name: 'scratch.sort.renameSubPoint' });
    const subPointRow = renameSubPoint.closest('.row');
    expect(subPointRow).toContainElement(within(subZone()).getByText('Sub one', { exact: true }));
    expect(renameSubPoint.closest('.actions')).toContainElement(within(subZone()).getByRole('button', { name: 'scratch.sort.removeSubPoint' }));
    await user.click(renameSubPoint);
    const subTitle = screen.getByRole('textbox', { name: 'scratch.sort.subPointTitle' });
    await user.clear(subTitle);
    await user.type(subTitle, 'Sub renamed');
    await user.click(screen.getByRole('button', { name: 'scratch.card.save' }));
    expect(props.onRenameTitle).toHaveBeenCalledWith({ kind: 'subpoint', id: 's1' }, 'Sub renamed');
  });

  it('removes a sub-point and a point only after the question, and keeps them when it is declined', async () => {
    const user = userEvent.setup();
    const props = renderBoard({ pointThoughtCount: (pointId) => (pointId === 'p1' ? 2 : 0) });

    await user.click(within(subZone()).getByRole('button', { name: 'scratch.sort.removeSubPoint' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'common.cancel' }));
    expect(props.onRemoveSubPoint).not.toHaveBeenCalled();

    await user.click(within(subZone()).getByRole('button', { name: 'scratch.sort.removeSubPoint' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'common.delete' }));
    expect(props.onRemoveSubPoint).toHaveBeenCalledWith('s1');

    await user.click(within(pointZone()).getByRole('button', { name: 'scratch.sort.removePoint' }));
    const question = await screen.findByRole('dialog');
    // A point with thoughts on it says where they go instead of refusing.
    expect(within(question).getByText('scratch.sort.removePointWithThoughts')).toBeInTheDocument();
    await user.click(within(question).getByRole('button', { name: 'common.delete' }));
    expect(props.onRemovePoint).toHaveBeenCalledWith('p1');
  });

  it('opens a note for editing from its pencil and shows only the editing field meanwhile', async () => {
    const user = userEvent.setup();
    renderBoard({
      renderText: (shown, editSignal, onEditingChange) => (
        <span data-testid={`words-${shown.id}`} data-signal={editSignal}>
          {shown.text}
          <button type="button" onClick={() => onEditingChange(true)}>open-{shown.id}</button>
        </span>
      ),
    });
    await user.click(within(card('n1')).getByRole('button', { name: 'scratch.card.edit' }));
    expect(screen.getByTestId('words-n1')).toHaveAttribute('data-signal', '1');

    await user.click(screen.getByRole('button', { name: 'open-n1' }));
    expect(within(card('n1')).queryByRole('button', { name: 'scratch.card.edit' })).not.toBeInTheDocument();
    expect(within(card('n1')).queryByRole('button', { name: 'scratch.card.delete' })).not.toBeInTheDocument();
  });

  it('keeps the how-to behind the question mark', async () => {
    const user = userEvent.setup();
    renderBoard();
    expect(screen.queryByText('scratch.sort.poolHint')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'scratch.sort.howTo' }));
    expect(await screen.findByText('scratch.sort.poolHint')).toBeInTheDocument();
  });

  describe('folding the pool into a rail', () => {
    beforeEach(() => {
      window.localStorage.clear();
      resetPoolPanelForTests();
    });

    it('folds into a rail with the count and the two ways to start a note, and shows again', async () => {
      const user = userEvent.setup();
      renderBoard();

      await user.click(screen.getByRole('button', { name: 'scratch.sort.hidePool' }));

      const pool = screen.getByLabelText('scratch.sort.pool', { selector: 'div' });
      expect(within(pool).getByRole('button', { name: 'scratch.sort.showPool' })).toBeInTheDocument();
      expect(within(pool).getByRole('button', { name: 'audio.newRecording' })).toBeInTheDocument();
      expect(within(pool).getByRole('button', { name: 'scratch.capture.manualAdd' })).toBeInTheDocument();
      expect(within(pool).getByTitle('scratch.sort.tabPool')).toHaveTextContent('2');
      // Still one drop zone: the folded rail is the pool a note is dropped into.
      expect(screen.getAllByLabelText('scratch.sort.pool', { selector: 'div' })).toHaveLength(1);

      await user.click(within(pool).getByRole('button', { name: 'scratch.sort.showPool' }));
      expect(screen.queryByRole('button', { name: 'scratch.sort.showPool' })).not.toBeInTheDocument();
    });

    it('keeps the pool folded for this sermon and leaves another sermon\'s notes in sight', async () => {
      const user = userEvent.setup();
      const { unmount } = renderBoardWithRerender();
      await user.click(screen.getByRole('button', { name: 'scratch.sort.hidePool' }));
      expect(JSON.parse(window.localStorage.getItem('scratch:foldedPools') ?? '{}')).toMatchObject({ foldedIn: ['sermon-1'] });

      unmount();
      resetPoolPanelForTests();
      const other = renderBoardWithRerender({ sermonId: 'sermon-2' });
      expect(screen.queryByRole('button', { name: 'scratch.sort.showPool' })).not.toBeInTheDocument();
      other.unmount();

      // The same sermon, opened later on this device, stays as it was left.
      renderBoard();
      // The rail is drawn; the column stays mounted under it (only hidden by CSS on wide screens), so a phone still sees it.
      expect(screen.getByRole('button', { name: 'scratch.sort.showPool' })).toBeInTheDocument();
    });

    it('opens every sermon with its notes in sight after the earlier choice for all sermons', () => {
      window.localStorage.setItem('scratch:poolPanel', JSON.stringify({ folded: true, __savedAt: 1 }));
      renderBoard();
      expect(screen.queryByRole('button', { name: 'scratch.sort.showPool' })).not.toBeInTheDocument();
    });

    it('moves the keyboard to the paired button when it folds and shows', async () => {
      const user = userEvent.setup();
      renderBoard();

      await user.click(screen.getByRole('button', { name: 'scratch.sort.hidePool' }));
      expect(screen.getByRole('button', { name: 'scratch.sort.showPool' })).toHaveFocus();

      await user.click(screen.getByRole('button', { name: 'scratch.sort.showPool' }));
      expect(screen.getByRole('button', { name: 'scratch.sort.hidePool' })).toHaveFocus();
    });

    it('stays shown while a recording is under way and folds back once it is over', async () => {
      const user = userEvent.setup();
      const { rerender, props } = renderBoardWithRerender();
      await user.click(screen.getByRole('button', { name: 'scratch.sort.hidePool' }));

      rerender(<ScratchSortingBoard {...props} captureBusy />);
      // Nothing to fold while the recording is seen: no rail, no fold button.
      expect(screen.queryByRole('button', { name: 'scratch.sort.showPool' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'scratch.sort.hidePool' })).not.toBeInTheDocument();

      rerender(<ScratchSortingBoard {...props} captureBusy={false} />);
      expect(screen.getByRole('button', { name: 'scratch.sort.showPool' })).toBeInTheDocument();
    });

    it('says on the rail why the microphone cannot record', async () => {
      const user = userEvent.setup();
      const onRailCapture = jest.fn();
      renderBoard({ onRailCapture, railVoiceUnavailable: 'Voice notes are unavailable' });
      await user.click(screen.getByRole('button', { name: 'scratch.sort.hidePool' }));

      const mic = screen.getByRole('button', { name: 'audio.newRecording' });
      expect(mic).toBeDisabled();
      expect(mic).toHaveAttribute('title', 'Voice notes are unavailable');
    });

    it('starts a recording or a written note from the rail and opens the pool for it', async () => {
      const user = userEvent.setup();
      const onRailCapture = jest.fn();
      renderBoard({ onRailCapture });

      const choosePlanAndFold = async () => {
        await user.click(screen.getByRole('tab', { name: 'scratch.sort.tabPlan' }));
        await user.click(screen.getByRole('button', { name: 'scratch.sort.hidePool' }));
      };
      const poolTab = screen.getByRole('tab', { name: 'scratch.sort.tabPool' });
      await choosePlanAndFold();
      const mic = screen.getByRole('button', { name: 'audio.newRecording' });
      mic.focus();
      await user.keyboard('{Enter}');

      expect(onRailCapture).toHaveBeenCalledWith('voice');
      expect(screen.queryByRole('button', { name: 'scratch.sort.showPool' })).not.toBeInTheDocument();
      expect(poolTab).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('heading', { name: 'scratch.sort.pool' })).toHaveFocus();

      await choosePlanAndFold();
      await user.click(screen.getByRole('button', { name: 'scratch.capture.manualAdd' }));
      expect(onRailCapture).toHaveBeenCalledWith('write');
      expect(poolTab).toHaveAttribute('aria-selected', 'true');
    });

    it.each(['drop', 'cancel'])('keeps the drag-start width until %s after capture stops', async (finish) => {
      const user = userEvent.setup();
      const { rerender, props } = renderBoardWithRerender();
      await user.click(screen.getByRole('button', { name: 'scratch.sort.hidePool' }));
      rerender(<ScratchSortingBoard {...props} captureBusy />);
      startDrag();
      rerender(<ScratchSortingBoard {...props} captureBusy={false} />);

      expect(screen.getByLabelText('scratch.sort.pool', { selector: 'div' })).toHaveClass('md:w-[300px]');
      expect(screen.queryByRole('button', { name: 'scratch.sort.showPool' })).not.toBeInTheDocument();

      if (finish === 'drop') endDrag();
      else cancelDrag();

      expect(screen.getByRole('button', { name: 'scratch.sort.showPool' })).toBeInTheDocument();
    });

    it('keeps the rail width until a drag ends when capture becomes busy', async () => {
      const user = userEvent.setup();
      const { rerender, props } = renderBoardWithRerender();
      await user.click(screen.getByRole('button', { name: 'scratch.sort.hidePool' }));
      startDrag();
      rerender(<ScratchSortingBoard {...props} captureBusy />);
      expect(screen.getByLabelText('scratch.sort.pool', { selector: 'div' })).toHaveClass('md:w-14');

      cancelDrag();
      expect(screen.getByLabelText('scratch.sort.pool', { selector: 'div' })).toHaveClass('md:w-[300px]');
    });

    it.each([
      { layout: 'wide folded rail', firstHeight: 0, secondHeight: 0, beforeId: undefined },
      { layout: 'visible phone pool with the same stored choice', firstHeight: 40, secondHeight: 40, beforeId: 'n1' },
      { layout: 'pool with a hidden card before a visible card', firstHeight: 0, secondHeight: 40, beforeId: 'n2' },
    ])('finds the insertion slot for the $layout', async ({ firstHeight, secondHeight, beforeId }) => {
      const user = userEvent.setup();
      const { onPlace } = renderBoard();
      await user.click(screen.getByRole('button', { name: 'scratch.sort.hidePool' }));
      mockCardRect('n1', firstHeight ? 30 : 0, firstHeight);
      mockCardRect('n2', secondHeight ? 90 : 0, secondHeight);

      startDrag();
      endDrag('pool');

      expect(onPlace).toHaveBeenCalledWith(['n5'], { section: null, pointId: null, subPointId: null }, beforeId, expect.any(Function));
    });

    it('shows the pool while notes are ticked so they can be collected into a point', async () => {
      const user = userEvent.setup();
      renderBoard();
      await user.click(screen.getByRole('button', { name: 'scratch.sort.hidePool' }));
      expect(screen.getByRole('button', { name: 'scratch.sort.showPool' })).toBeInTheDocument();

      await user.click(within(card('n5')).getByRole('checkbox', { name: 'scratch.sort.select' }));

      expect(screen.queryByRole('button', { name: 'scratch.sort.showPool' })).not.toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'scratch.sort.collect' }).length).toBeGreaterThan(0);
      // The pool's own «clear» (the phone's bottom bar has one too).
      await user.click(screen.getAllByRole('button', { name: 'scratch.sort.clearSelection' })[0]);
      expect(screen.getByRole('button', { name: 'scratch.sort.showPool' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'scratch.sort.showPool' }));
    });
  });
});
