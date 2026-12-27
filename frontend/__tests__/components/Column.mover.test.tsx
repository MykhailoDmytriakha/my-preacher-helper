import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { thoughtRecordings } from '@test-utils/thoughtRecordings';
import React from 'react';

import '@testing-library/jest-dom';
import { OUTLINE_KINDS, pointListId, subPointListId } from '@/(pages)/(private)/sermons/[id]/structure/outlineMover';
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
    const { props } = useItem(item.id, 'thought', { cardKinds: 'thought' });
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
const release = (x: number, y: number) => act(() => { window.dispatchEvent(pointer('pointerup', x, y)); });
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
      <MoverBoard onPlace={onPlace} requireGapFor={OUTLINE_KINDS}>
        <Column id="main" title="Main" items={[]} outlinePoints={points} onAddOutlinePoint={jest.fn()} {...props} />
      </MoverBoard>,
    );
    return { ...view, onPlace };
  };

  it('takes points across the whole body of the column, and offers each point its grip', () => {
    board();
    const body = container(pointListId('main'));
    expect(body).toHaveAttribute('data-mover-accepts', 'point subpoint');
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
    expect(body!.getAttribute('data-mover-accepts')!.split(' ').sort()).toEqual(['point', 'subpoint', 'thought']);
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
    board({
      items: [thought('locked', { outlinePointId: 'p1', isLocked: true })],
      outlinePoints: [{ ...points[0], subPoints: [{ id: 'locked-child', text: 'Child', position: 1000 }] }, ...points.slice(1)],
    });
    expect(grips()).toEqual(['point-grip-p2', 'point-grip-p3']);
    expect(screen.getByTestId('sub-point-drop-locked-child')).toBeVisible();
    expect(screen.queryByTestId('subpoint-grip-locked-child')).toBeNull();
  });

  it('lets its points go when the point the form of a new point stood before goes away', () => {
    const { rerender } = board();
    fireEvent.click(Array.from(card('p3').children).find(child => child.classList.contains('group/divider'))!);
    expect(grips()).toEqual([]);

    rerender(<MoverBoard onPlace={jest.fn()}><Column id="main" title="Main" items={[]} outlinePoints={points.slice(0, 2)} onAddOutlinePoint={jest.fn()} /></MoverBoard>);

    expect(screen.queryByPlaceholderText('structure.newOutlinePointName')).not.toBeInTheDocument();
    expect(grips()).toEqual(['point-grip-p1', 'point-grip-p2']);
    expect(container(pointListId('main'))).toHaveAttribute('data-mover-accepts', 'point subpoint');
  });

  it('holds nothing for a form of a new point once the column is drawn with one section in focus', () => {
    const { rerender } = board();
    fireEvent.click(Array.from(card('p3').children).find(child => child.classList.contains('group/divider'))!);
    expect(grips()).toEqual([]);

    rerender(<MoverBoard onPlace={jest.fn()}><Column id="main" title="Main" items={[]} outlinePoints={points} onAddOutlinePoint={jest.fn()} isFocusMode showFocusButton onToggleFocusMode={jest.fn()} /></MoverBoard>);

    expect(grips()).toEqual(['point-grip-p1', 'point-grip-p2', 'point-grip-p3']);
    expect(container(pointListId('main'))).toHaveAttribute('data-mover-accepts', 'point subpoint');
  });

  it('keeps a point whose block records where it is: no grip and no «Переместить…» until the microphone is off', () => {
    const onMovePoint = jest.fn();
    board({ sermonId: 'sermon-1', voice: thoughtRecordings(), onMovePoint });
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
    const laneOf = (id: string) => container(thoughtLaneId({ section: 'main', pointId: id, subPointId: null }))!;

    it.each([4, 16])('starts the dashed gap at the band boundary with %spx of lane padding', padding => {
      const { onPlace } = board({ items: [thought('after', { outlinePointId: 'p2', position: 1200 })] });
      lay();
      const target = laneOf('p2');
      place(target.closest('[data-mover-band-frame]'), rect(100, 200, 400, 180));
      place(target, rect(102, 240, 396, 140));
      place(screen.getByTestId('thought-after'), rect(120, 250, 340, 55));
      press(screen.getByTestId('point-grip-p3'), 20, 420);
      moveTo(155, 225);
      expect(target.querySelector('[data-mover-gap]')).toBeNull();
      moveTo(156, 225);
      const gap = target.querySelector<HTMLElement>('[data-mover-gap]')!;
      expect(gap.nextElementSibling).toBe(screen.getByTestId('thought-after'));
      expect(gap).toHaveClass('[margin-left:var(--outline-gap-margin)]');
      const margin = gap.style.getPropertyValue('--outline-gap-margin');
      const [, boundary, border] = /^calc\(([\d.]+)px - \(([\d.]+)px \+ var\(--point-lane-padding\)\)\)$/.exec(margin) ?? [];
      const frameLeft = target.closest('[data-mover-band-frame]')!.getBoundingClientRect().left;
      const laneContentLeft = target.getBoundingClientRect().left + padding;
      const gapLeft = laneContentLeft + Number(boundary) - Number(border) - padding;
      expect(gapLeft - frameLeft).toBe(Number(target.dataset.moverLeftOffset));
      moveTo(155, 265);
      expect(target.querySelector('[data-mover-gap]')).toBeNull();
      moveTo(156, 265);
      release(156, 265);
      expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'p3' }), {
        container: target.getAttribute('data-mover-container'), previous: null, next: null,
      });
    });

    it.each(['AI review', 'insert form'])('withdraws sub-point grips and the narrow gap during an %s', hold => {
      const child = { id: 'child', text: 'Child', position: 1000 };
      const outlinePoints = [points[0], { ...points[1], subPoints: [child] }, points[2]];
      const onAddOutlinePoint = jest.fn();
      const { rerender, onPlace } = board({ outlinePoints, onAddOutlinePoint });
      lay();
      const target = laneOf('p2');
      place(target.closest('[data-mover-band-frame]'), rect(0, 200, 600, 180));
      expect(screen.getByTestId('subpoint-grip-child')).toBeVisible();
      press(screen.getByTestId('point-grip-p3'), 20, 420);
      moveTo(100, 260);
      expect(target.querySelector('[data-mover-gap]')).not.toBeNull();
      if (hold === 'AI review') {
        rerender(
          <MoverBoard onPlace={onPlace} requireGapFor={OUTLINE_KINDS}>
            <Column id="main" title="Main" items={[]} outlinePoints={outlinePoints} onAddOutlinePoint={onAddOutlinePoint} isDiffModeActive />
          </MoverBoard>,
        );
      } else {
        fireEvent.click(Array.from(card('p2').children).find(child => child.classList.contains('group/divider'))!);
        expect(screen.getByPlaceholderText('structure.newOutlinePointName')).toBeInTheDocument();
      }
      expect(screen.getByTestId('sub-point-drop-child')).toBeVisible();
      expect(screen.queryByTestId('subpoint-grip-child')).toBeNull();
      expect(laneOf('p2').querySelector('[data-mover-gap]')).toBeNull();
    });

    it('draws one narrow gap with the localized child-placement line', () => {
      board({ outlinePoints: [points[0], points[1], { ...points[2], subPoints: [{ id: 'child', text: 'Child', position: 1000 }] }] });
      lay();
      const target = laneOf('p2');
      place(target.closest('[data-mover-band-frame]'), rect(0, 200, 600, 180));
      place(target, rect(0, 240, 600, 140));
      press(screen.getByTestId('point-grip-p3'), 20, 420);
      moveTo(100, 260);
      expect(target.querySelectorAll('[data-mover-gap]')).toHaveLength(1);
      expect(target.querySelector('[data-mover-gap]')).toHaveTextContent('structure.movePointNestChildren');
    });

    it.each(['locked', 'recording', 'collapsed'])('offers a wide seam but no narrow gap by a %s point', state => {
      const { onPlace } = board({
        sermonId: 'sermon-1', voice: thoughtRecordings(),
        items: state === 'locked' ? [thought('locked', { outlinePointId: 'p2', isLocked: true })] : [],
        ...(state === 'collapsed' && { outlinePoints: [
          points[0], { ...points[1], subPoints: [{ id: 'hidden', text: 'Hidden', position: 1000 }] }, points[2],
        ] }),
      });
      if (state === 'collapsed') fireEvent.click(within(card('p2')).getByRole('button', { name: 'common.collapse' }));
      if (state === 'recording') fireEvent.click(within(card('p2')).getByRole('button', { name: 'microphone on' }));
      lay();
      const target = laneOf('p2');
      place(target.closest('[data-mover-band-frame]'), rect(0, 200, 600, 180));
      place(target, rect(0, 240, 600, 140));
      press(screen.getByTestId('point-grip-p3'), 20, 420);
      moveTo(100, 260);
      expect(target.querySelector('[data-mover-gap]')).toBeNull();
      if (state !== 'collapsed') {
        release(100, 260);
        expect(onPlace).not.toHaveBeenCalled();
        press(screen.getByTestId('point-grip-p3'), 20, 420);
      }
      moveTo(20, 260);
      release(20, 260);
      expect(onPlace).toHaveBeenCalledTimes(1);
      expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'p3' }), {
        container: pointListId('main'), previous: 'p1', next: 'p2',
      });
    });

    it('withdraws the narrow gap if its point starts recording during the carry', () => {
      const { onPlace } = board({ sermonId: 'sermon-1', voice: thoughtRecordings() });
      lay();
      const target = laneOf('p2');
      place(target.closest('[data-mover-band-frame]'), rect(0, 200, 600, 180));
      press(screen.getByTestId('point-grip-p3'), 20, 420);
      moveTo(100, 260);
      expect(target.querySelector('[data-mover-gap]')).not.toBeNull();
      fireEvent.click(within(card('p2')).getByRole('button', { name: 'microphone on' }));
      expect(target.querySelector('[data-mover-gap]')).toBeNull();
      release(100, 260);
      expect(onPlace).not.toHaveBeenCalled();
    });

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

    it('withdraws the wide gap between points when an AI review begins during the carry', () => {
      const { rerender, onPlace } = board();
      lay();
      const list = card('p1').parentElement!;
      press(screen.getByTestId('point-grip-p3'), 20, 420);
      moveTo(20, 470);
      // Upper half of «p2»: before it.
      moveTo(20, 250);
      const gap = list.querySelector('[data-mover-gap]');
      expect(gap!.nextElementSibling).toBe(card('p2'));
      rerender(
        <MoverBoard onPlace={onPlace} requireGapFor={OUTLINE_KINDS}>
          <Column id="main" title="Main" items={[]} outlinePoints={points} onAddOutlinePoint={jest.fn()} isDiffModeActive />
        </MoverBoard>,
      );
      expect(gap).not.toBeInTheDocument();
      expect(list.querySelector('[data-mover-gap]')).toBeNull();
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

  it('lifts an ordinary singleton box and offers its promotion into an empty section above unassigned thoughts', () => {
    const child = { id: 'child', text: 'Child', position: 1000 };
    const outline = { introduction: [], main: [{ ...points[0], subPoints: [child] }], conclusion: [] };
    const onPlace = jest.fn();
    render(
      <MoverBoard onPlace={onPlace} requireGapFor={OUTLINE_KINDS}>
        <Column id="main" title="Main" items={[]} outlinePoints={outline.main} handOutline={outline} />
        <Column id="conclusion" title="Conclusion" items={[thought('unassigned')]} outlinePoints={outline.conclusion} handOutline={outline} />
      </MoverBoard>,
    );
    const home = container(thoughtLaneId({ section: 'main', pointId: 'p1', subPointId: null }))!;
    const targetId = thoughtLaneId({ section: 'conclusion', pointId: null, subPointId: null });
    const target = container(targetId)!;
    const box = screen.getByTestId('sub-point-drop-child');
    place(container(pointListId('main')), rect(0, 80, 350, 360));
    place(home.closest('[data-mover-band-frame]'), rect(20, 100, 310, 235));
    place(home, rect(20, 155, 310, 180));
    place(card('p1'), rect(20, 100, 310, 250));
    place(box, rect(30, 165, 290, 90));
    place(target, rect(400, 80, 350, 360));
    press(screen.getByTestId('subpoint-grip-child'), 60, 180);
    moveTo(500, 200);
    expect(box).not.toBeVisible();
    expect(target.querySelector('[data-mover-gap]')!.compareDocumentPosition(screen.getByTestId('thought-unassigned'))
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    release(500, 200);
    expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'child', kind: 'subpoint' }), {
      container: targetId, previous: null, next: null,
    });
  });

  it('keeps the point and its sub-point in place while the child title or its microphone is open', () => {
    const child = { id: 'child', text: 'Child', position: 1000 };
    board({ sermonId: 'sermon-1', voice: thoughtRecordings(), outlinePoints: [{ ...points[0], subPoints: [child] }, points[1]] });
    const box = within(screen.getByTestId('sub-point-drop-child'));
    fireEvent.click(box.getByRole('button', { name: 'common.edit' }));
    expect(screen.queryByTestId('point-grip-p1')).toBeNull();
    expect(screen.queryByTestId('subpoint-grip-child')).toBeNull();
    fireEvent.change(box.getByRole('textbox'), { target: { value: 'Draft child title' } });
    expect(box.getByDisplayValue('Draft child title')).toBeInTheDocument();
    fireEvent.click(box.getByRole('button', { name: 'common.cancel' }));
    expect(screen.getByTestId('subpoint-grip-child')).toBeInTheDocument();
    fireEvent.click(box.getByRole('button', { name: 'microphone on' }));
    expect(screen.queryByTestId('point-grip-p1')).toBeNull();
    expect(screen.queryByTestId('subpoint-grip-child')).toBeNull();
  });
});

describe('the points of a section in focus', () => {
  const nested: SermonPoint[] = [
    { id: 'p1', text: 'First', subPoints: [{ id: 's1', text: 'One', position: 1000 }, { id: 's2', text: 'Two', position: 2000 }] },
    { id: 'p2', text: 'Second' },
  ];
  const focus = (props: Partial<React.ComponentProps<typeof Column>> = {}) => {
    const onMovePoint = jest.fn(), onMoveSubPoint = jest.fn(), onPlace = jest.fn();
    const view = render(
      <MoverBoard onPlace={onPlace} requireGapFor={OUTLINE_KINDS}>
        <Column id="main" title="Main" items={[]} outlinePoints={nested} isFocusMode showFocusButton onToggleFocusMode={jest.fn()}
          onMovePoint={onMovePoint} onMoveSubPoint={onMoveSubPoint} {...props} />
      </MoverBoard>,
    );
    return { ...view, onMovePoint, onMoveSubPoint, onPlace };
  };
  const row = (id: string) => document.querySelector(`li[data-mover-item="${CSS.escape(id)}"]`) as HTMLElement;
  /** The row's own line: its grip, title and actions, without its sub-points. */
  const titleLine = (id: string) => within(row(id).firstElementChild as HTMLElement);

  it('carries a point among the rows of the side panel: the list is the place, each row lifts by its grip', () => {
    focus();
    const list = container(pointListId('main'))!;
    expect(list.tagName).toBe('UL');
    expect(list).toHaveAttribute('data-mover-accepts', 'point subpoint');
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
    focus({ sermonId: 'sermon-1', voice: thoughtRecordings() });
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
    focus({ sermonId: 'sermon-1', voice: thoughtRecordings() });
    const content = screen.getByRole('heading', { name: 'First' }).closest('[data-mover-body]') as HTMLElement;
    const childRows = () => Array.from(container(subPointListId('p1'))!.querySelectorAll<HTMLElement>('[data-mover-item]'));
    const moves = () => childRows().flatMap(child => within(child).queryAllByRole('button', { name: 'structure.movePoint' }));
    const subGrips = () => childRows().flatMap(child => Array.from(child.querySelectorAll('[data-gesture-ignore]')));
    expect(moves()).toHaveLength(2);
    fireEvent.click(within(content).getAllByRole('button', { name: 'microphone on' })[0]);
    expect(moves()).toHaveLength(0);
    expect(subGrips()).toHaveLength(0);
    fireEvent.click(within(content).getAllByRole('button', { name: 'microphone off' })[0]);
    expect(moves()).toHaveLength(2);
    expect(subGrips()).toHaveLength(2);
  });

  it('carries a sidebar sub-point into another row from its header and leaves the detail box shown', () => {
    const { onPlace } = focus();
    const sidebar = container(pointListId('main'))!;
    const origin = row('p1'), target = row('p2');
    const source = origin.querySelector('[data-mover-item="s1"]') as HTMLElement;
    place(sidebar, rect(20, 90, 300, 350));
    place(origin, rect(20, 100, 300, 110));
    place(target, rect(20, 240, 300, 50));
    place(source, rect(60, 135, 240, 28));
    press(source.querySelector('[data-gesture-ignore]')!, 70, 145);
    moveTo(76, 250);
    expect(source).not.toBeVisible();
    expect(screen.getByTestId('sub-point-drop-s1')).toBeVisible();
    expect(target.querySelector('[data-mover-gap]')).not.toBeNull();
    const gap = target.querySelector<HTMLElement>('[data-mover-gap]')!;
    expect(gap.style.getPropertyValue('--outline-gap-margin')).toBe('calc(56px - (3rem + 1px))');
    moveTo(46, 250);
    expect(target.querySelector('[data-mover-gap]')).not.toBeNull();
    moveTo(45, 250);
    expect(target.querySelector('[data-mover-gap]')).toBeNull();
    expect(sidebar.querySelector('[data-mover-gap]')).not.toBeNull();
    moveTo(46, 250);
    release(46, 250);
    expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 's1', kind: 'subpoint' }), {
      container: subPointListId('p2'), previous: null, next: null,
    });
  });

  it('offers no grip on a row while its title is edited', () => {
    focus();
    fireEvent.click(titleLine('p1').getByRole('button', { name: 'common.edit' }));
    expect(within(row('p1')).getByRole('textbox')).toBeInTheDocument();
    expect(grips()).toEqual(['point-grip-p2']);
  });

  it('restores the ordinary grips and narrow target when leaving the focus row editor open', () => {
    const { rerender, onPlace } = focus();
    fireEvent.click(titleLine('p1').getByRole('button', { name: 'common.edit' }));
    expect(grips()).toEqual(['point-grip-p2']);
    rerender(
      <MoverBoard onPlace={onPlace} requireGapFor={OUTLINE_KINDS}>
        <Column id="main" title="Main" items={[]} outlinePoints={nested} showFocusButton onToggleFocusMode={jest.fn()} />
      </MoverBoard>,
    );
    expect(screen.getByTestId('point-grip-p1')).toBeVisible();
    expect(screen.getByTestId('subpoint-grip-s1')).toBeVisible();
    const target = container(thoughtLaneId({ section: 'main', pointId: 'p1', subPointId: null }))!;
    place(container(pointListId('main')), rect(0, 0, 600, 600));
    place(target.closest('[data-mover-band-frame]'), rect(0, 0, 600, 200));
    place(card('p2'), rect(0, 200, 600, 200));
    press(screen.getByTestId('point-grip-p2'), 20, 220);
    moveTo(100, 100);
    expect(target.querySelector('[data-mover-gap]')).not.toBeNull();
  });

  it('moves a point by the «Переместить…» command of its row', () => {
    const { onMovePoint } = focus();
    fireEvent.click(titleLine('p2').getByRole('button', { name: 'structure.movePoint' }));
    expect(onMovePoint).toHaveBeenCalledWith('p2');
  });

  it('makes the point row a right-band target for both outline kinds and keeps each sub-point command', () => {
    const { onMoveSubPoint } = focus();
    const subPoints = container(subPointListId('p1'))!;
    expect(row('p1')).toContainElement(subPoints);
    expect(subPoints).toHaveAttribute('data-mover-accepts', 'point subpoint');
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
