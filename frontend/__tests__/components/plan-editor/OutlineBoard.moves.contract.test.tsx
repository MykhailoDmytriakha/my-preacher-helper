import { act, render } from '@testing-library/react';
import React from 'react';

import OutlineBoard from '@/components/plan-editor/OutlineBoard';

import type { SermonOutline } from '@/models/models';

let mockDrop: (event: unknown) => void;
let mockBeforeLanding: (event: unknown) => boolean | Promise<boolean>;
let mockAutoScroll: boolean;
jest.mock('@dnd-kit/core', () => ({
  DndContext: ({ children, onDragEnd, cancelDrop, autoScroll }: React.PropsWithChildren<{
    onDragEnd: typeof mockDrop; cancelDrop: typeof mockBeforeLanding; autoScroll: boolean;
  }>) => {
    mockDrop = onDragEnd; mockBeforeLanding = cancelDrop; mockAutoScroll = autoScroll;
    return <>{children}</>;
  },
  DragOverlay: ({ children }: React.PropsWithChildren) => <>{children}</>,
  defaultDropAnimationSideEffects: () => () => undefined,
  MeasuringStrategy: { Always: 'always' },
  MouseSensor: jest.fn(), TouchSensor: jest.fn(), KeyboardSensor: jest.fn(),
  pointerWithin: () => [], rectIntersection: () => [], useSensor: () => ({}), useSensors: () => [],
  useDraggable: () => ({ setNodeRef: jest.fn(), attributes: {}, listeners: {}, isDragging: false }),
  useDroppable: () => ({ setNodeRef: jest.fn(), isOver: false }),
}));

const outline = (): SermonOutline => ({
  introduction: [{ id: 'source', text: 'Source', subPoints: [{ id: 'child', text: 'Child', position: 0, note: 'Child reminder' }] }],
  main: [{ id: 'target', text: 'Target', subPoints: [{ id: 'sibling', text: 'Sibling', position: 0 }] }],
  conclusion: [],
});
const placements = { direct: { pointId: 'source' }, nested: { pointId: 'source', subPointId: 'child' }, untouched: { pointId: 'target', subPointId: 'sibling' } };
function setup(isReadOnly = false) {
  const onChange = jest.fn(); const onPlace = jest.fn();
  const value = outline();
  render(<OutlineBoard value={value} onChange={onChange} isReadOnly={isReadOnly}
    scratch={{ pool: [], notesById: new Map(), placements, onPlace, renderNote: note => <span>{note.text}</span> }} />);
  return { value, onChange, onPlace };
}
const drop = (active: string, over: string | null) => act(() => mockDrop({ active: { id: active }, over: over ? { id: over } : null, collisions: null }));

it('lands on the locally published order and captures the movement only once', async () => {
  const animation = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: jest.fn() });
  try {
    const value = outline();
    const onPointMove = jest.fn<Promise<void>, [SermonOutline, string]>().mockResolvedValue(undefined);
    const onChange = jest.fn();
    const view = render(<OutlineBoard value={value} onChange={onChange} onPointMove={onPointMove} />);
    expect(mockAutoScroll).toBe(true);
    let ended = false;
    const event = { active: { id: 'point:source' }, over: { id: 'gap:main:1' }, collisions: [] };
    let finish: Promise<boolean> | undefined;
    await act(async () => {
      finish = Promise.resolve(mockBeforeLanding(event)).then(cancelled => { ended = true; return cancelled; });
    });
    expect(ended).toBe(false);
    expect(mockAutoScroll).toBe(false);
    expect(onPointMove).toHaveBeenCalledTimes(1);
    const [after] = onPointMove.mock.calls[0];
    view.rerender(<OutlineBoard value={after} onChange={onChange} onPointMove={onPointMove} />);
    await expect(finish).resolves.toBe(false);
    expect(mockAutoScroll).toBe(false);
    drop('point:source', 'gap:main:1');
    expect(mockAutoScroll).toBe(true);
    expect(onPointMove).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    if (animation) Object.defineProperty(HTMLElement.prototype, 'animate', animation);
    else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  }
});

it.each(['into-point:target', 'subgap:target:0'])('reparents a subpoint and its placed notes through %s', target => {
  const result = setup();
  drop('sub:child', target);
  expect(result.onChange).toHaveBeenCalledTimes(1);
  const next = result.onChange.mock.calls[0][0] as SermonOutline;
  expect(next.introduction[0].subPoints).toEqual([]);
  expect(next.main[0].subPoints?.map(point => point.id)).toEqual(target.startsWith('subgap') ? ['child', 'sibling'] : ['sibling', 'child']);
  expect(result.onPlace.mock.calls).toEqual([['nested', { pointId: 'target', subPointId: 'child' }]]);
  expect(result.value).toEqual(outline());
});

it.each(['into-point:target', 'subgap:target:0'])('nests a point with its children and carries every attached note through %s', target => {
  const result = setup();
  drop('point:source', target);
  const next = result.onChange.mock.calls[0][0] as SermonOutline;
  expect(next.introduction).toEqual([]);
  expect(next.main[0].subPoints?.map(point => point.id)).toEqual(target.startsWith('subgap') ? ['source', 'child', 'sibling'] : ['sibling', 'source', 'child']);
  expect(result.onPlace.mock.calls).toEqual([['direct', { pointId: 'target', subPointId: 'source' }], ['nested', { pointId: 'target', subPointId: 'child' }]]);
});

it('reports the exact subpoint gesture to the placement writer', () => {
  const value = outline();
  const onChange = jest.fn();
  const onSubPointPlacement = jest.fn();
  render(<OutlineBoard value={value} onChange={onChange} onSubPointPlacement={onSubPointPlacement} />);

  drop('sub:child', 'subgap:target:0');

  expect(onSubPointPlacement).toHaveBeenCalledWith({
    introduction: [{ ...value.introduction[0], subPoints: [] }],
    main: [{ ...value.main[0], subPoints: [
      value.introduction[0].subPoints![0],
      { ...value.main[0].subPoints![0], position: 1 },
    ] }],
    conclusion: [],
  }, 'child');
  expect(onChange).not.toHaveBeenCalled();
});

it('promotes a subpoint and keeps its reminder in the destination section', () => {
  const result = setup();
  drop('sub:child', 'gap:conclusion:0');
  const next = result.onChange.mock.calls[0][0] as SermonOutline;
  expect(next.conclusion).toEqual([{ id: 'child', text: 'Child', note: 'Child reminder' }]);
  expect(result.onPlace.mock.calls).toEqual([['nested', { pointId: 'child' }]]);
});

it('moves a point across sections without rewriting its note addresses', () => {
  const result = setup();
  drop('point:source', 'section:conclusion');
  const next = result.onChange.mock.calls[0][0] as SermonOutline;
  expect(next.conclusion[0]).toEqual(result.value.introduction[0]);
  expect(result.onPlace).not.toHaveBeenCalled();
});

it.each([['point:source', 'into-point:source'], ['point:missing', 'section:main'], ['point:source', null], ['unknown', 'section:main']])('does not emit for no-op/invalid drop %s -> %s', (active, target) => {
  const result = setup(); drop(active!, target);
  expect(result.onChange).not.toHaveBeenCalled(); expect(result.onPlace).not.toHaveBeenCalled();
});

it('keeps read-only structure and placements untouched', () => {
  const result = setup(true); drop('sub:child', 'into-point:target');
  expect(result.onChange).not.toHaveBeenCalled(); expect(result.onPlace).not.toHaveBeenCalled();
});

it('nests a point after the destination point’s existing sub-points', () => {
  const onChange = jest.fn();
  render(<OutlineBoard value={outline()} onChange={onChange} />);

  drop('point:target', 'into-point:source');
  expect(onChange).toHaveBeenCalledTimes(1);
  expect((onChange.mock.calls[0][0] as SermonOutline).introduction[0].subPoints?.map(point => point.id)).toEqual(['child', 'target', 'sibling']);
});
