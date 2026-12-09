import { act, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';

import { thoughtLaneId } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import { ScriptureLinks } from '@/components/bible/ScriptureLinks';
import { PointThoughtLane, UnassignedThoughtLane } from '@/components/column/ThoughtLanes';
import { MoverBoard, moverContainerProps, useMoverItem } from '@/mover/react';
import { thoughtLaneEntries } from '@/utils/thoughtPlace';

import type { Item, SermonOutline, SubPoint } from '@/models/models';

jest.mock('@/components/PointNote', () => ({ __esModule: true, default: ({ note, onChange, isReadOnly }: { note?: string; onChange: (note: string) => void; isReadOnly: boolean }) =>
  <input aria-label="Point note" value={note ?? ''} onChange={event => onChange(event.target.value)} readOnly={isReadOnly} /> }));

const item = (id: string, position?: number, subPointId?: string): Item => ({ id, position, subPointId, outlinePointId: 'point', content: id, customTagNames: [] });
/** A card the hand can carry, as the page's thought card is: an entry of its lane with the mover's props on its root. */
function Card({ entry, label }: { entry: Item; label?: string | null }) {
  const { props } = useMoverItem(entry.id, 'thought');
  return <div {...props} data-testid={`thought-${entry.id}`}>{entry.content}{label && ` / ${label}`}</div>;
}
const renderItem = (entry: Item, label?: string | null) => <Card key={entry.id} entry={entry} label={label} />;
const base = { containerId: 'main', outlinePointId: 'point', renderItem, t: (key: string) => key };
const pointLane = thoughtLaneId({ section: 'main', pointId: 'point', subPointId: null });
const subLane = (subPointId: string) => thoughtLaneId({ section: 'main', pointId: 'point', subPointId });
const container = (id: string) => document.querySelector(`[data-mover-container="${CSS.escape(id)}"]`) as HTMLElement;
/** The entries of a container as the mover reads them: its cards whose nearest container it is, top to bottom. */
const entriesOf = (id: string) => Array.from(container(id).querySelectorAll('[data-mover-item]'))
  .filter(card => card.parentElement?.closest('[data-mover-container]') === container(id))
  .map(card => card.getAttribute('data-mover-item'));

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const place = (element: Element | null, box: DOMRect) => { if (element) element.getBoundingClientRect = () => box; };
const pointer = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }), { pointerId: 1, pointerType: 'mouse' });
const press = (card: Element, x: number, y: number) => act(() => { card.dispatchEvent(pointer('pointerdown', x, y)); });
const moveTo = (x: number, y: number) => act(() => { window.dispatchEvent(pointer('pointermove', x, y)); });
const letGo = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
/** What a list draws, in order: entries by id, the gap as «gap»; the hidden card in the hand as «(id)». */
const drawn = (list: Element) => Array.from(list.children).map(child => child.hasAttribute('data-mover-gap') ? 'gap'
  : child.querySelector('[data-mover-item]') && !child.hasAttribute('data-mover-item') ? child.querySelector('[data-mover-item]')!.getAttribute('data-mover-item')
    : child.hasAttribute('hidden') ? `(${child.getAttribute('data-mover-item')})` : child.getAttribute('data-mover-item'));

it('opens a scripture reference in a sub-point lane heading', () => {
  const onOpen = jest.fn();
  render(
    <ScriptureLinks onOpen={onOpen}>
      <PointThoughtLane
        {...base}
        pointItems={[]}
        subPoints={[{ id: 'sub-ruth', text: 'Read Ruth 1:2', position: 1 }]}
      />
    </ScriptureLinks>
  );

  fireEvent.click(screen.getByRole('button', { name: 'Ruth 1:2' }));

  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ book: 'Ruth', chapter: 1, fromVerse: 2 }));
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

it('is one lane for the hand, its sub-point boxes entries of it and lanes of their own, in the order places are named by', () => {
  const subPoints: SubPoint[] = [
    { id: 'last', text: 'Last', position: 50 },
    { id: 'empty', text: 'Empty', position: 30 },
    { id: 'nested', text: 'Nested', position: 20 },
  ];
  const items = [item('first', 10), item('child', 25, 'nested'), item('tail', 40)];
  Object.freeze(subPoints); Object.freeze(items);
  render(<PointThoughtLane {...base} pointItems={items} subPoints={subPoints} />);
  expect(screen.getAllByTestId(/^thought-/).map(node => node.textContent)).toEqual(['first', 'child / Nested', 'tail']);

  expect(container(pointLane)).toHaveAttribute('data-mover-accepts', 'thought');
  const box = screen.getByTestId('sub-point-drop-nested');
  expect(box).toHaveAttribute('data-mover-item', 'nested');
  // Its edges are given to the point's own lane, so a thought can be aimed between two sub-points.
  expect(Number(box.getAttribute('data-mover-inset'))).toBeGreaterThanOrEqual(12);
  expect(box).toHaveAttribute('data-mover-container', subLane('nested'));
  expect(entriesOf(subLane('nested'))).toEqual(['child']);
  // The page and the plan read the lane the same way the place of a dropped thought is named (`thoughtPlace.ts`).
  const outline: SermonOutline = { introduction: [], main: [{ id: 'point', text: 'Point', subPoints: [...subPoints] }], conclusion: [] };
  const named = thoughtLaneEntries({ introduction: [], main: [...items], conclusion: [], ambiguous: [] }, outline,
    { section: 'main', pointId: 'point', subPointId: null }).map(entry => entry.id);
  expect(entriesOf(pointLane)).toEqual(named);
  expect(named).toEqual(['first', 'nested', 'empty', 'tail', 'last']);
  expect(subPoints.map(point => point.id)).toEqual(['last', 'empty', 'nested']);
});

it('keeps recorder and note ownership explicit, and the note read-only under a locked point', () => {
  const onSetSubPointNote = jest.fn();
  const props = { ...base, pointItems: [item('loose')], subPoints: [{ id: 'sub', text: 'Sub', position: 1, note: 'Before' }], showNotes: true, onSetSubPointNote,
    renderSubPointRecorder: (point: SubPoint) => <button type="button">Record {point.id}</button> };
  const { rerender } = render(<PointThoughtLane {...props} />);
  expect(screen.getByRole('button', { name: 'Record sub' })).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: 'Point note' }), { target: { value: 'After' } });
  expect(onSetSubPointNote).toHaveBeenCalledWith('point', 'sub', 'After');
  rerender(<PointThoughtLane {...props} isPointLocked />);
  expect(screen.getByRole('textbox', { name: 'Point note' })).toHaveAttribute('readonly');
});

it('invites thoughts into an empty point and an empty unassigned lane, and keeps the unassigned renderer contract', () => {
  const { rerender } = render(<PointThoughtLane {...base} pointItems={[]} subPoints={[]} />);
  expect(screen.getByText('structure.dropThoughtsHere')).toBeVisible();
  expect(container(pointLane)).toHaveAttribute('data-mover-accepts', 'thought');
  rerender(<UnassignedThoughtLane containerId="main" items={[]} renderItem={renderItem} t={base.t} />);
  expect(container(thoughtLaneId({ section: 'main', pointId: null, subPointId: null }))).toHaveAttribute('data-mover-accepts', 'thought');
  expect(screen.getByText('structure.dropToUnassign')).toBeVisible();
  rerender(<UnassignedThoughtLane containerId="main" items={[item('unassigned')]} renderItem={renderItem} t={base.t} />);
  expect(screen.getByTestId('thought-unassigned')).toHaveTextContent(/^unassigned$/);
  expect(screen.getByText('structure.dropToUnassign')).toBeVisible();
});

// «Переместить…» for a sub-point stands beside rename and delete in the lane's heading (the page owns the window).
it('offers «Переместить…» on a sub-point\'s heading and hands the page its id; a locked point offers none', () => {
  const onMoveSubPoint = jest.fn();
  const manage = { onAddSubPoint: jest.fn(), onEditSubPoint: jest.fn(), onDeleteSubPoint: jest.fn() };
  const subPoints: SubPoint[] = [{ id: 'given', text: 'Given', position: 1000 }];
  const view = render(<PointThoughtLane {...base} {...manage} pointItems={[]} subPoints={subPoints} onMoveSubPoint={onMoveSubPoint} />);

  fireEvent.click(screen.getByRole('button', { name: 'structure.movePoint' }));
  expect(onMoveSubPoint).toHaveBeenCalledWith('given');

  // Without a handler (read-only, an AI review, focus mode) there is no button; nor under a locked point.
  view.rerender(<PointThoughtLane {...base} {...manage} pointItems={[]} subPoints={subPoints} />);
  expect(screen.queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
  view.rerender(<PointThoughtLane {...base} {...manage} pointItems={[]} subPoints={subPoints} onMoveSubPoint={onMoveSubPoint} isPointLocked />);
  expect(screen.queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
});

/**
 * The lanes on a real mover. jsdom lays nothing out, so every place is given its rectangle by hand:
 *
 *   point lane (0,0 300×700):  first (0–90) · box «nested» (100–300, its child 150–240) · tail (320–410) · box «empty» (430–530)
 *   unassigned lane (400,0 300×300): empty
 */
describe('the open gap a lane draws for the thought in the hand', () => {
  const subPoints: SubPoint[] = [{ id: 'nested', text: 'Nested', position: 20 }, { id: 'empty', text: 'Empty', position: 60 }];
  const items = [item('first', 10), item('child', 25, 'nested'), item('tail', 40)];
  function board() {
    const onPlace = jest.fn();
    render(
      <MoverBoard onPlace={onPlace}>
        <PointThoughtLane {...base} pointItems={items} subPoints={subPoints} />
        <UnassignedThoughtLane containerId="main" items={[]} renderItem={renderItem} t={base.t} />
      </MoverBoard>,
    );
    place(container(pointLane), rect(0, 0, 300, 700));
    place(screen.getByTestId('thought-first'), rect(0, 0, 300, 90));
    place(screen.getByTestId('sub-point-drop-nested'), rect(0, 100, 300, 200));
    place(screen.getByTestId('thought-child'), rect(0, 150, 300, 90));
    place(screen.getByTestId('thought-tail'), rect(0, 320, 300, 90));
    place(screen.getByTestId('sub-point-drop-empty'), rect(0, 430, 300, 100));
    place(container(thoughtLaneId({ section: 'main', pointId: null, subPointId: null })), rect(400, 0, 300, 300));
    const list = container(pointLane).firstElementChild!;
    return { onPlace, list };
  }
  afterEach(() => letGo());

  it('opens where the lifted card stood, among the entries without it', () => {
    const { list } = board();
    press(screen.getByTestId('thought-first'), 150, 40);
    moveTo(150, 60);
    expect(screen.getByTestId('thought-first')).not.toBeVisible();
    expect(drawn(list)).toEqual(['(first)', 'gap', 'nested', 'tail', 'empty']);
    expect(document.querySelectorAll('[data-mover-gap]')).toHaveLength(1);
  });

  it('moves to the place the hand names in the lane, and into a sub-point\'s own lane', () => {
    const { list } = board();
    press(screen.getByTestId('thought-first'), 150, 40);
    moveTo(150, 60);
    // Lower half of «tail»: after it, before the box «empty».
    moveTo(150, 400);
    expect(drawn(list)).toEqual(['(first)', 'nested', 'tail', 'gap', 'empty']);
    // Inside the box «nested», upper half of its child: its own lane, before the child.
    moveTo(150, 160);
    expect(drawn(list)).toEqual(['(first)', 'nested', 'tail', 'empty']);
    expect(drawn(screen.getByTestId('sub-point-lane-nested'))).toEqual(['gap', 'child']);
    expect(screen.getByTestId('sub-point-drop-nested').className).toContain('ring-1');
  });

  it('stands in place of the invitation of an empty lane', () => {
    board();
    press(screen.getByTestId('thought-first'), 150, 40);
    moveTo(150, 60);
    expect(screen.getAllByText('structure.dropThoughtsHere')).toHaveLength(1);
    // The box «empty»: the gap replaces its «drop thoughts here».
    moveTo(150, 480);
    expect(screen.queryByText('structure.dropThoughtsHere')).not.toBeInTheDocument();
    expect(drawn(screen.getByTestId('sub-point-lane-empty'))).toEqual(['gap']);
    // The unassigned lane: the gap replaces its invitation.
    moveTo(550, 150);
    expect(screen.queryByText('structure.dropToUnassign')).not.toBeInTheDocument();
    expect(screen.getAllByText('structure.dropThoughtsHere')).toHaveLength(1);
  });

  it('keeps the carried card in a lane that looks empty without it, and invites it back', () => {
    board();
    press(screen.getByTestId('thought-child'), 150, 160);
    moveTo(150, 180);
    expect(drawn(screen.getByTestId('sub-point-lane-nested'))).toEqual(['(child)', 'gap']);
    moveTo(150, 400);
    // The box shows nothing but the hidden card now: its invitation is back, the card is still there for the hand.
    expect(screen.getByTestId('thought-child')).toBeInTheDocument();
    expect(screen.getByTestId('sub-point-lane-nested')).toHaveTextContent('structure.dropThoughtsHere');
  });

  it('keeps the only card of the unassigned lane mounted while it is carried away', () => {
    render(
      <MoverBoard onPlace={jest.fn()}>
        <PointThoughtLane {...base} pointItems={[]} subPoints={[]} />
        <UnassignedThoughtLane containerId="main" items={[item('alone')]} renderItem={renderItem} t={base.t} />
      </MoverBoard>,
    );
    place(container(pointLane), rect(0, 0, 300, 200));
    place(screen.getByTestId('thought-alone'), rect(400, 0, 300, 90));
    press(screen.getByTestId('thought-alone'), 550, 40);
    moveTo(550, 60);
    moveTo(150, 100);
    expect(screen.getByTestId('thought-alone')).toBeInTheDocument();
    expect(screen.getByTestId('thought-alone')).not.toBeVisible();
    expect(screen.getByText('structure.dropToUnassign')).toBeVisible();
    letGo();
  });

  it('tells the board the place the hand let go at', () => {
    const { onPlace } = board();
    press(screen.getByTestId('thought-first'), 150, 40);
    moveTo(150, 60);
    moveTo(150, 400);
    act(() => { window.dispatchEvent(pointer('pointerup', 150, 400)); });
    expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'first', kind: 'thought' }), { container: pointLane, previous: 'tail', next: 'empty' });
  });
});

// Another point of the plan, carried right of the boundary over this point's lane, is offered a sub-point's place.
describe('the place inside a point a lane offers a carried point', () => {
  const child: SubPoint = { id: 'child', text: 'Child', position: 1000 };
  const plan: SermonOutline = { introduction: [], main: [{ id: 'point', text: 'Point', subPoints: [child] }, { id: 'other', text: 'Other' }], conclusion: [] };
  const manage = { onAddSubPoint: jest.fn(), onEditSubPoint: jest.fn(), onDeleteSubPoint: jest.fn() };
  function OtherPoint() {
    const { props } = useMoverItem('other', 'point');
    return <div {...props} data-testid="point-other">Other</div>;
  }
  // The block (0,0 400×300) is the lane's band frame; the box «child» (100–180); the other point (500,0) in a list of its own.
  function board() {
    render(
      <MoverBoard onPlace={jest.fn()} requireGapFor={['point', 'subpoint']}>
        <div data-mover-band-frame="" data-testid="block">
          <PointThoughtLane {...base} {...manage} pointItems={[]} subPoints={[child]} handOutline={plan} />
        </div>
        <div {...moverContainerProps('points', 'point')}><OtherPoint /></div>
      </MoverBoard>,
    );
    place(screen.getByTestId('block'), rect(0, 0, 400, 300));
    place(screen.getByTestId('sub-point-drop-child'), rect(20, 100, 360, 80));
    place(container('points'), rect(500, 0, 300, 200));
    place(screen.getByTestId('point-other'), rect(500, 0, 300, 90));
  }
  /** Lifts the other point and holds it right of the boundary, above the box «child». */
  const carryOtherInside = () => {
    press(screen.getByTestId('point-other'), 650, 40);
    moveTo(650, 60);
    moveTo(150, 60);
  };
  const narrowGap = () => container(pointLane).querySelector('[data-mover-gap]');
  afterEach(() => letGo());

  it('offers no place inside while a sub-point of the point is being added', () => {
    board();
    carryOtherInside();
    expect(narrowGap()).not.toBeNull();
    letGo();
    fireEvent.click(screen.getByRole('button', { name: 'structure.addSubPoint' }));
    carryOtherInside();
    expect(narrowGap()).toBeNull();
  });

  it('offers no place inside while a sub-point of the point is being renamed', () => {
    board();
    carryOtherInside();
    expect(narrowGap()).not.toBeNull();
    letGo();
    fireEvent.click(within(screen.getByTestId('sub-point-drop-child')).getByRole('button', { name: 'common.edit' }));
    carryOtherInside();
    expect(narrowGap()).toBeNull();
  });
});
