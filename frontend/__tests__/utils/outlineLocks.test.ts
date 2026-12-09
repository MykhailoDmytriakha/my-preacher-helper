import { buildColumnItemIndex } from '@/components/column/columnItemModel';
import { canMoveOutlinePoint, canMoveOutlineSubPoint, canNestOutlinePoint, canPromoteOutlineSubPoint, canTakeOutlineSubPointBack, isOutlinePointLocked, lockedOutlinePointIds, lockedThoughtsMark } from '@/utils/outlineLocks';
import { outlinePointPlaces, projectOutlinePoint } from '@/utils/outlineDnd';

import type { Item, SermonOutline } from '@/models/models';

// The owner's rule of 2026-12-06 (MEMORY.md, «A Lock Pins The Place»), as four cases.
const thought = (id: string, outlinePointId: string | null, isLocked = false) => ({ id, outlinePointId, isLocked });
const plan: SermonOutline = {
  introduction: [{ id: 'welcome', text: 'Welcome' }],
  main: [{ id: 'grace', text: 'Grace' }, { id: 'faith', text: 'Faith' }, { id: 'works', text: 'Works' }],
  conclusion: [{ id: 'call', text: 'Call' }],
};
// «grace» and «works» are locked: every thought of each is locked. «faith» has one open thought, «call» has none.
const thoughts = [
  thought('t1', 'grace', true), thought('t2', 'grace', true), thought('t3', 'works', true),
  thought('t4', 'faith', true), thought('t5', 'faith', false), thought('t6', null, true),
];

describe('a lock pins the place of a point', () => {
  it('counts a point as locked only when it has thoughts and all of them are locked', () => {
    expect([...lockedOutlinePointIds(thoughts)].sort()).toEqual(['grace', 'works']);
    expect(isOutlinePointLocked('faith', thoughts)).toBe(false);
    expect(isOutlinePointLocked('call', thoughts)).toBe(false);
    expect(isOutlinePointLocked('welcome', [])).toBe(false);
  });

  it('1 · does not let a locked point be taken from its place, inside its section or out of it', () => {
    expect(canMoveOutlinePoint('grace', thoughts)).toBe(false);
    expect(canMoveOutlinePoint('works', thoughts)).toBe(false);
  });

  it('2 · lets an unlocked point be moved', () => {
    expect(canMoveOutlinePoint('faith', thoughts)).toBe(true);
    expect(canMoveOutlinePoint('call', thoughts)).toBe(true);
  });

  it('3 · lets an unlocked point be put between two locked ones, from another section too', () => {
    // «faith» out of the way first: «grace» and «works», both locked, now stand side by side.
    const sideBySide = projectOutlinePoint(plan, 'faith', { section: 'main', previous: 'works', next: null })!;
    expect(sideBySide.main.map(point => point.id)).toEqual(['grace', 'works', 'faith']);
    const between = outlinePointPlaces(sideBySide, 'call').find(place => place.gap.previous === 'grace' && place.gap.next === 'works')!;
    expect(canMoveOutlinePoint('call', thoughts)).toBe(true);
    expect(projectOutlinePoint(sideBySide, 'call', between.gap)!.main.map(point => point.id)).toEqual(['grace', 'call', 'works', 'faith']);
  });

  it('4 · keeps the locked points in their order wherever an unlocked one is put', () => {
    const locked = lockedOutlinePointIds(thoughts);
    const lockedOrder = (outline: SermonOutline) => outline.main.filter(point => locked.has(point.id)).map(point => point.id);
    for (const pointId of ['faith', 'call', 'welcome']) for (const place of outlinePointPlaces(plan, pointId)) {
      const moved = projectOutlinePoint(plan, pointId, place.gap)!;
      expect(lockedOrder(moved)).toEqual(['grace', 'works']);
    }
  });

  it('agrees with the lock the structure page shows on a point card', () => {
    const items = thoughts.map(({ id, outlinePointId, isLocked }) => ({ id, content: id, outlinePointId, isLocked }) as unknown as Item);
    const shown = buildColumnItemIndex(items, plan.main);
    for (const pointId of ['grace', 'faith', 'works', 'call']) {
      expect(shown.byPoint.get(pointId)?.isLocked ?? false).toBe(isOutlinePointLocked(pointId, thoughts));
    }
  });
});

describe('a sub-point has the lock of the point it stands under', () => {
  const held = (outlinePointId: string, isLocked: boolean) => ({ outlinePointId, isLocked });
  // «grace» holds only locked thoughts; «faith» an open one; «hope» none.
  const thoughts = [held('grace', true), held('grace', true), held('faith', false)];

  it('moves between points that are not locked, an empty one included', () => {
    expect(canMoveOutlineSubPoint('faith', 'hope', thoughts)).toBe(true);
    expect(canMoveOutlineSubPoint('faith', 'faith', thoughts)).toBe(true);
  });

  it('does not leave a locked point, nor enter one', () => {
    expect(canMoveOutlineSubPoint('grace', 'faith', thoughts)).toBe(false);
    expect(canMoveOutlineSubPoint('faith', 'grace', thoughts)).toBe(false);
    expect(canMoveOutlineSubPoint('grace', 'grace', thoughts)).toBe(false);
  });
});

describe('the way back of a sub-point\'s move', () => {
  // «Welcome» holds an open thought and, under its sub-point, a locked one. Carrying the sub-point to the empty
  // «Faith» leaves «Faith» with locked thoughts only: the move itself locked it.
  const moved = [
    { id: 'open', outlinePointId: 'welcome', isLocked: false },
    { id: 'pinned', outlinePointId: 'faith', isLocked: true },
  ];

  it('is free while no thought was locked or unlocked since the move, even though the move locked a point', () => {
    expect(canMoveOutlineSubPoint('faith', 'welcome', moved)).toBe(false);
    expect(canTakeOutlineSubPointBack('faith', 'welcome', moved, lockedThoughtsMark(moved))).toBe(true);
  });

  it('is refused once a thought was locked or unlocked since, when a point on the way is locked', () => {
    const before = lockedThoughtsMark(moved);
    const lockedSince = moved.map(thought => thought.id === 'open' ? { ...thought, isLocked: true } : thought);
    expect(canTakeOutlineSubPointBack('faith', 'welcome', lockedSince, before)).toBe(false);
    // A change of locks that leaves both points open does not stand in the way.
    const elsewhere = [...moved, { id: 'far', outlinePointId: 'grace', isLocked: true }, { id: 'loose', outlinePointId: 'faith', isLocked: false }];
    expect(canTakeOutlineSubPointBack('faith', 'welcome', elsewhere, before)).toBe(true);
  });
});

describe('locks when changing levels', () => {
  const locked = lockedOutlinePointIds(thoughts);

  it('does not nest a locked point under an unlocked point', () => {
    expect(canNestOutlinePoint('grace', 'call', locked)).toBe(false);
    expect(canNestOutlinePoint('faith', 'call', locked)).toBe(true);
  });

  it('does not nest an unlocked point under a locked point', () => {
    expect(canNestOutlinePoint('call', 'grace', locked)).toBe(false);
    expect(canNestOutlinePoint('call', 'faith', locked)).toBe(true);
  });

  it('does not promote a sub-point from a locked parent', () => {
    expect(canPromoteOutlineSubPoint('grace', locked)).toBe(false);
    expect(canPromoteOutlineSubPoint('faith', locked)).toBe(true);
  });
});

