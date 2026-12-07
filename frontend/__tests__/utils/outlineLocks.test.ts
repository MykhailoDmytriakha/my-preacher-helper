import { buildColumnItemIndex } from '@/components/column/columnItemModel';
import { canMoveOutlinePoint, isOutlinePointLocked, lockedOutlinePointIds } from '@/utils/outlineLocks';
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
    const shown = buildColumnItemIndex(items);
    for (const pointId of ['grace', 'faith', 'works', 'call']) {
      expect(shown.byPoint.get(pointId)?.isLocked ?? false).toBe(isOutlinePointLocked(pointId, thoughts));
    }
  });
});
