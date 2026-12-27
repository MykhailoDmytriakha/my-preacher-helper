/**
 * A LOCK PINS THE PLACE (owner, 2026-12-06).
 *
 * A point of the sermon structure has no lock of its own: it is locked when it holds at least one thought and
 * every one of its thoughts is locked. A locked point does not move anywhere — not inside its section, not to
 * another section, not to another level. Anything unlocked may be put anywhere, between two locked points too:
 * that never changes the order of the locked ones, because they stay where they are.
 *
 * Every surface that moves, nests or re-parents a point asks here, so the rule is written once.
 */
type Held = { outlinePointId?: string | null; isLocked?: boolean };

/** The points whose thoughts are all locked. A point with no thoughts is not among them. */
export function lockedOutlinePointIds(thoughts: readonly Held[]): Set<string> {
  const open = new Set<string>(), held = new Set<string>();
  for (const thought of thoughts) {
    if (!thought.outlinePointId) continue;
    held.add(thought.outlinePointId);
    if (!thought.isLocked) open.add(thought.outlinePointId);
  }
  return new Set([...held].filter(pointId => !open.has(pointId)));
}

export function isOutlinePointLocked(pointId: string, thoughts: readonly Held[]): boolean {
  return lockedOutlinePointIds(thoughts).has(pointId);
}

/** Whether this point may be taken from its place: moved, carried to another section or put on another level. */
export function canMoveOutlinePoint(pointId: string, thoughts: readonly Held[]): boolean {
  return !isOutlinePointLocked(pointId, thoughts);
}

/**
 * A sub-point has the lock of the point it stands under: a locked point is not taken apart, and nothing is put
 * into it. So a sub-point may be moved when neither the point it leaves nor the point it goes to is locked.
 * (The thoughts go with the sub-point, and the lock is read from the thoughts: carrying open thoughts into a
 * locked point would unlock it, carrying locked ones out would take the point apart.)
 */
export function canMoveOutlineSubPoint(fromPointId: string, toPointId: string, thoughts: readonly Held[]): boolean {
  return outlinePointsAreUnlocked(fromPointId, toPointId, lockedOutlinePointIds(thoughts));
}

/** A point can change level only if it can leave its place and the new parent can take sub-points. */
export function canNestOutlinePoint(pointId: string, parentId: string, locked: ReadonlySet<string>): boolean {
  return outlinePointsAreUnlocked(pointId, parentId, locked);
}

/** Sketches and sub-point sketches may only leave and enter unlocked points; a part itself (no point) has no lock. */
export function canMoveOutlineSketch(fromPointId: string | null, toPointId: string | null, locked: ReadonlySet<string>): boolean {
  return ![fromPointId, toPointId].some(id => id !== null && locked.has(id));
}

/** Taking a sub-point out of its parent would take a locked point apart. */
export function canPromoteOutlineSubPoint(parentId: string, locked: ReadonlySet<string>): boolean {
  return !locked.has(parentId);
}

function outlinePointsAreUnlocked(fromPointId: string, toPointId: string, locked: ReadonlySet<string>): boolean {
  return !locked.has(fromPointId) && !locked.has(toPointId);
}

/** Which thoughts are locked, as one value to compare: it changes exactly when a thought is locked or unlocked. */
export function lockedThoughtsMark(thoughts: readonly (Held & { id: string })[]): string {
  return thoughts.filter(thought => thought.isLocked).map(thought => thought.id).sort().join('\n');
}

/**
 * THE WAY BACK of a sub-point's move. The lock is read from the thoughts and the thoughts went with the sub-point,
 * so the move itself may have locked a point: a sub-point of locked thoughts carried into an empty point locks it,
 * and open thoughts carried away may leave a locked point behind. Taking the sub-point back returns the plan the
 * person had a moment ago — it is refused only when a thought was locked or unlocked since (`locksAtMove` is
 * `lockedThoughtsMark` as it was when the move was made).
 */
export function canTakeOutlineSubPointBack(fromPointId: string, toPointId: string, thoughts: readonly (Held & { id: string })[], locksAtMove: string): boolean {
  return locksAtMove === lockedThoughtsMark(thoughts) || canMoveOutlineSubPoint(fromPointId, toPointId, thoughts);
}

