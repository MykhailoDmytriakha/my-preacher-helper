import { act, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import { pointListId, subPointKind, subPointListId } from '@/(pages)/(private)/sermons/[id]/structure/outlineMover';
import { thoughtLaneId } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import Column from '@/components/Column';
import { MoverBoard } from '@/mover/react';

import type { Item, SermonPoint } from '@/models/models';

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/utils/recordingDraftStore', () => ({
  ...jest.requireActual('@/utils/recordingDraftStore'),
  listRecordingDrafts: jest.fn(async () => []),
  subscribeRecordingDrafts: () => () => undefined,
}));
jest.mock('@/components/AudioRecorder', () => ({ AudioRecorder: () => <div data-testid="audio-recorder-stub" /> }));
// A point's round recorder: its microphone goes on and off as the real one reports it.
jest.mock('@/components/FocusRecorderButton', () => ({
  FocusRecorderButton: ({ onRecordingStateChange }: { onRecordingStateChange?: (on: boolean) => void }) => (onRecordingStateChange ? (
    <span>
      <button type="button" onClick={() => onRecordingStateChange(true)}>microphone on</button>
      <button type="button" onClick={() => onRecordingStateChange(false)}>microphone off</button>
    </span>
  ) : null),
}));
// A thought card, as the page's is to the hand: a card of its lane that lifts as a whole.
jest.mock('@/components/SortableItem', () => {
  const { useMoverItem: useItem } = jest.requireActual('@/mover/react');
  function MockThoughtCard({ item }: { item: { id: string; content: string } }) {
    const { props } = useItem(item.id, 'thought');
    return <div {...props} data-testid={`thought-${item.id}`}>{item.content}</div>;
  }
  return { __esModule: true, default: MockThoughtCard };
});

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const place = (element: Element | null, box: DOMRect) => { if (element) element.getBoundingClientRect = () => box; };
const pointer = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }), { pointerId: 1, pointerType: 'mouse' });
const press = (element: Element, x: number, y: number) => act(() => { element.dispatchEvent(pointer('pointerdown', x, y)); });
const moveTo = (x: number, y: number) => act(() => { window.dispatchEvent(pointer('pointermove', x, y)); });
const letGo = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
const container = (id: string) => document.querySelector(`[data-mover-container="${CSS.escape(id)}"]`) as HTMLElement | null;
const card = (id: string) => document.querySelector(`[data-mover-item="${CSS.escape(id)}"]`) as HTMLElement;
const grips = () => screen.queryAllByTestId(/^point-grip-/).map(grip => grip.getAttribute('data-testid'));
/** What a list draws, in order: point blocks by id, the gap as «gap», the block in the hand as «(id)». */
const drawn = (list: Element) => Array.from(list.children).map(child => {
  if (child.hasAttribute('data-mover-gap')) return 'gap';
  const id = child.getAttribute('data-mover-item');
  return child.hasAttribute('hidden') ? `(${id})` : id;
});

const points: SermonPoint[] = [{ id: 'p1', text: 'First' }, { id: 'p2', text: 'Second' }, { id: 'p3', text: 'Third' }];
const thought = (id: string, extra: Partial<Item> = {}): Item => ({ id, content: `Thought ${id}`, customTagNames: [], ...extra });

afterEach(() => letGo());

describe('the points of a section in the ordinary view', () => {
  const board = (props: Partial<React.ComponentProps<typeof Column>> = {}, onPlace = jest.fn()) => {
    const view = render(
      <MoverBoard onPlace={onPlace}>
        <Column id="main" title="Main" items={[]} outlinePoints={points} onAddOutlinePoint={jest.fn()} {...props} />
      </MoverBoard>,
    );
    return { ...view, onPlace };
  };

  it('takes points across the whole body of the column, and offers each point its grip', () => {
    board();
    const body = container(pointListId('main'));
    expect(body).toHaveAttribute('data-mover-accepts', 'point');
    expect(body).toHaveClass('min-h-[300px]');
    for (const { id } of points) expect(body).toContainElement(card(id));
    expect(grips()).toEqual(['point-grip-p1', 'point-grip-p2', 'point-grip-p3']);
  });

  it('keeps the spacing to the next point inside the point\'s block: lifting it moves nothing', () => {
    board();
    expect(card('p1')).toHaveClass('pb-4');
    expect(card('p1').parentElement!.className).not.toMatch(/space-y-/);
  });

  it('takes its first point through its one lane of thoughts while it has no points', () => {
    board({ outlinePoints: [], items: [thought('t1')] });
    const body = container(thoughtLaneId({ section: 'main', pointId: null, subPointId: null }));
    expect(body!.getAttribute('data-mover-accepts')!.split(' ').sort()).toEqual(['point', 'thought']);
    expect(container(pointListId('main'))).toBeNull();
  });

  it('holds its points while the form of a new point between two of them is open: none lifts, none is taken in', () => {
    board();
    const divider = Array.from(card('p2').children).find(child => child.classList.contains('group/divider'))!;
    fireEvent.click(divider);
    expect(screen.getByPlaceholderText('structure.newOutlinePointName')).toBeInTheDocument();
    expect(grips()).toEqual([]);
    expect(container(pointListId('main'))).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
    expect(grips()).toEqual(['point-grip-p1', 'point-grip-p2', 'point-grip-p3']);
    expect(container(pointListId('main'))).not.toBeNull();
  });

  it('holds its points while an AI review owns the board, and an empty section then takes thoughts only', () => {
    const { rerender } = board({ isDiffModeActive: true });
    expect(grips()).toEqual([]);
    expect(container(pointListId('main'))).toBeNull();

    rerender(<MoverBoard onPlace={jest.fn()}><Column id="main" title="Main" items={[]} outlinePoints={[]} isDiffModeActive /></MoverBoard>);
    expect(container(thoughtLaneId({ section: 'main', pointId: null, subPointId: null }))).toHaveAttribute('data-mover-accepts', 'thought');
  });

  it('offers no grip on a locked point: a lock pins its place', () => {
    board({ items: [thought('locked', { outlinePointId: 'p1', isLocked: true })] });
    expect(grips()).toEqual(['point-grip-p2', 'point-grip-p3']);
  });

  it('lets its points go when the point the form of a new point stood before goes away', () => {
    const { rerender } = board();
    fireEvent.click(Array.from(card('p3').children).find(child => child.classList.contains('group/divider'))!);
    expect(grips()).toEqual([]);

    rerender(<MoverBoard onPlace={jest.fn()}><Column id="main" title="Main" items={[]} outlinePoints={points.slice(0, 2)} onAddOutlinePoint={jest.fn()} /></MoverBoard>);

    expect(screen.queryByPlaceholderText('structure.newOutlinePointName')).not.toBeInTheDocument();
    expect(grips()).toEqual(['point-grip-p1', 'point-grip-p2']);
    expect(container(pointListId('main'))).toHaveAttribute('data-mover-accepts', 'point');
  });

  it('holds nothing for a form of a new point once the column is drawn with one section in focus', () => {
    const { rerender } = board();
    fireEvent.click(Array.from(card('p3').children).find(child => child.classList.contains('group/divider'))!);
    expect(grips()).toEqual([]);

    rerender(<MoverBoard onPlace={jest.fn()}><Column id="main" title="Main" items={[]} outlinePoints={points} onAddOutlinePoint={jest.fn()} isFocusMode showFocusButton onToggleFocusMode={jest.fn()} /></MoverBoard>);

    expect(grips()).toEqual(['point-grip-p1', 'point-grip-p2', 'point-grip-p3']);
    expect(container(pointListId('main'))).toHaveAttribute('data-mover-accepts', 'point');
  });

  it('keeps a point whose block records where it is: no grip and no «Переместить…» until the microphone is off', () => {
    const onMovePoint = jest.fn();
    board({ sermonId: 'sermon-1', onMovePoint });
    const moveOf = (id: string) => within(card(id)).queryByRole('button', { name: 'structure.movePoint' });
    fireEvent.click(within(card('p1')).getByRole('button', { name: 'microphone on' }));
    expect(grips()).toEqual(['point-grip-p2', 'point-grip-p3']);
    expect(moveOf('p1')).toBeNull();
    expect(moveOf('p2')).not.toBeNull();

    fireEvent.click(within(card('p1')).getByRole('button', { name: 'microphone off' }));
    expect(grips()).toEqual(['point-grip-p1', 'point-grip-p2', 'point-grip-p3']);
    expect(moveOf('p1')).not.toBeNull();
  });

  describe('a point in the hand', () => {
    // main body (0,0 600×900): p1 (0–200) · p2 (200–400) · p3 (400–600)
    const lay = () => {
      place(container(pointListId('main')), rect(0, 0, 600, 900));
      points.forEach(({ id }, index) => place(card(id), rect(0, index * 200, 600, 200)));
    };

    it('leaves a gap as tall as its block where it stood, and the gap goes between the two points the hand is between', () => {
      const { onPlace } = board();
      lay();
      const list = card('p1').parentElement!;
      press(screen.getByTestId('point-grip-p3'), 20, 420);
      moveTo(20, 470);
      expect(drawn(list)).toEqual(['p1', 'p2', '(p3)', 'gap']);

      // Upper half of «p2»: before it.
      moveTo(20, 250);
      expect(drawn(list)).toEqual(['p1', 'gap', 'p2', '(p3)']);
      const gap = list.querySelector('[data-mover-gap]') as HTMLElement;
      expect(gap.style.height).toBe('200px');
      // The block carries 16 px of spacing inside itself; the gap keeps them clear below its dashed box.
      expect(gap.style.paddingBottom).toBe('16px');

      act(() => { window.dispatchEvent(pointer('pointerup', 20, 250)); });
      expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'p3', kind: 'point' }), { container: pointListId('main'), previous: 'p1', next: 'p2' });
    });

    it('opens its gap at the top of a section without points, above the thoughts there, which keep their order', () => {
      const empty = thoughtLaneId({ section: 'conclusion', pointId: null, subPointId: null });
      render(
        <MoverBoard onPlace={jest.fn()}>
          <Column id="main" title="Main" items={[]} outlinePoints={points} />
          <Column id="conclusion" title="Conclusion" items={[thought('c1'), thought('c2')]} outlinePoints={[]} />
        </MoverBoard>,
      );
      lay();
      place(container(empty), rect(700, 0, 600, 600));
      place(screen.getByTestId('thought-c1'), rect(700, 100, 600, 90));
      place(screen.getByTestId('thought-c2'), rect(700, 200, 600, 90));
      press(screen.getByTestId('point-grip-p2'), 20, 220);
      moveTo(20, 270);
      // Lower half of the thought «c1»: the hand names thoughts, the point still goes first.
      moveTo(1000, 170);

      const body = container(empty)!;
      const gaps = body.querySelectorAll('[data-mover-gap]');
      expect(gaps).toHaveLength(1);
      expect((gaps[0] as HTMLElement).style.height).toBe('200px');
      expect((gaps[0] as HTMLElement).style.paddingBottom).toBe('');
      expect(gaps[0].compareDocumentPosition(screen.getByTestId('thought-c1')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(gaps[0].compareDocumentPosition(screen.getByTestId('thought-c2')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.getByTestId('thought-c1').nextElementSibling).toBe(screen.getByTestId('thought-c2'));
      // The section it left shows no gap any more.
      expect(container(pointListId('main'))!.querySelector('[data-mover-gap]')).toBeNull();
    });
  });
});

describe('the points of a section in focus', () => {
  const nested: SermonPoint[] = [
    { id: 'p1', text: 'First', subPoints: [{ id: 's1', text: 'One', position: 1000 }, { id: 's2', text: 'Two', position: 2000 }] },
    { id: 'p2', text: 'Second' },
  ];
  const focus = (props: Partial<React.ComponentProps<typeof Column>> = {}) => {
    const onMovePoint = jest.fn(), onMoveSubPoint = jest.fn();
    render(
      <MoverBoard onPlace={jest.fn()}>
        <Column id="main" title="Main" items={[]} outlinePoints={nested} isFocusMode showFocusButton onToggleFocusMode={jest.fn()}
          onMovePoint={onMovePoint} onMoveSubPoint={onMoveSubPoint} {...props} />
      </MoverBoard>,
    );
    return { onMovePoint, onMoveSubPoint };
  };
  const row = (id: string) => document.querySelector(`li[data-mover-item="${CSS.escape(id)}"]`) as HTMLElement;
  /** The row's own line: its grip, title and actions, without its sub-points. */
  const titleLine = (id: string) => within(row(id).firstElementChild as HTMLElement);

  it('carries a point among the rows of the side panel: the list is the place, each row lifts by its grip', () => {
    focus();
    const list = container(pointListId('main'))!;
    expect(list.tagName).toBe('UL');
    expect(list).toHaveAttribute('data-mover-accepts', 'point');
    expect(list).toContainElement(row('p1'));
    expect(list).toContainElement(row('p2'));
    expect(within(row('p1')).getByTestId('point-grip-p1')).toHaveClass('cursor-grab');
    expect(within(row('p2')).getByTestId('point-grip-p2')).toBeInTheDocument();
    // The full cards beside the panel follow at the release; they are not lifted themselves.
    expect(grips()).toEqual(['point-grip-p1', 'point-grip-p2']);
  });

  it('offers no grip on the row of a locked point', () => {
    focus({ items: [thought('locked', { outlinePointId: 'p2', isLocked: true })] });
    expect(grips()).toEqual(['point-grip-p1']);
  });

  it('keeps the row of a point whose block records where it is: no grip and no «Переместить…» until the microphone is off', () => {
    focus({ sermonId: 'sermon-1' });
    // The full card beside the panel records; the row in the panel is the one the hand would take.
    const content = screen.getByRole('heading', { name: 'Second' }).closest('[data-mover-body]') as HTMLElement;
    fireEvent.click(within(content).getByRole('button', { name: 'microphone on' }));
    expect(grips()).toEqual(['point-grip-p1']);
    expect(titleLine('p2').queryByRole('button', { name: 'structure.movePoint' })).toBeNull();

    fireEvent.click(within(content).getByRole('button', { name: 'microphone off' }));
    expect(grips()).toEqual(['point-grip-p1', 'point-grip-p2']);
    expect(titleLine('p2').getByRole('button', { name: 'structure.movePoint' })).toBeInTheDocument();
  });

  it('offers no «Переместить…» on the sub-points of a row whose block records, until the microphone is off', () => {
    focus({ sermonId: 'sermon-1' });
    const content = screen.getByRole('heading', { name: 'First' }).closest('[data-mover-body]') as HTMLElement;
    const moves = () => within(container(subPointListId('p1'))!).queryAllByRole('button', { name: 'structure.movePoint' });
    expect(moves()).toHaveLength(2);
    fireEvent.click(within(content).getAllByRole('button', { name: 'microphone on' })[0]);
    expect(moves()).toHaveLength(0);
    fireEvent.click(within(content).getAllByRole('button', { name: 'microphone off' })[0]);
    expect(moves()).toHaveLength(2);
  });

  it('offers no grip on a row while its title is edited', () => {
    focus();
    fireEvent.click(titleLine('p1').getByRole('button', { name: 'common.edit' }));
    expect(within(row('p1')).getByRole('textbox')).toBeInTheDocument();
    expect(grips()).toEqual(['point-grip-p2']);
  });

  it('moves a point by the «Переместить…» command of its row', () => {
    const { onMovePoint } = focus();
    fireEvent.click(titleLine('p2').getByRole('button', { name: 'structure.movePoint' }));
    expect(onMovePoint).toHaveBeenCalledWith('p2');
  });

  it('makes the sub-points of each row a list that takes only that point\'s sub-points, each with its command', () => {
    const { onMoveSubPoint } = focus();
    const subPoints = container(subPointListId('p1'))!;
    expect(row('p1')).toContainElement(subPoints);
    expect(subPoints).toHaveAttribute('data-mover-accepts', subPointKind('p1'));
    expect(within(subPoints).getByText('One').closest('[data-mover-item]')).toHaveAttribute('data-mover-item', 's1');
    fireEvent.click(within(within(subPoints).getByText('Two').closest('[data-mover-item]') as HTMLElement).getByRole('button', { name: 'structure.movePoint' }));
    expect(onMoveSubPoint).toHaveBeenCalledWith('s2');
  });

  it('holds the rows and their sub-points while an AI review owns the board', () => {
    focus({ isDiffModeActive: true });
    expect(container(pointListId('main'))).toBeNull();
    expect(grips()).toEqual([]);
    // The sub-points stay cards of their own list, which takes nothing now.
    const subPoints = container(subPointListId('p1'))!;
    expect(subPoints).toHaveAttribute('data-mover-accepts', '');
    expect(within(subPoints).getByText('One').closest('[data-mover-item]')!.querySelector('[data-gesture-ignore]')).toBeNull();
  });
});
