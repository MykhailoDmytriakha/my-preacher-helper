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
