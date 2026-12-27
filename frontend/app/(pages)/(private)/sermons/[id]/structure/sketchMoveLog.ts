/**
 * WHICH SKETCHES WERE PUT SOMEWHERE SINCE A POINT WAS REMOVED — on this open page, for its «Отменить».
 *
 * The undo of a removal takes the sketches of the point back under it. One the person has carried since is theirs
 * and stays where it was put. Another section or point shows in the sermon; a new place among the neighbours of the
 * same section does not, and the order alone cannot tell which of two neighbours was carried. So the page remembers.
 */
export interface SketchMoveLog {
  /** A sketch is being put somewhere. The answer takes the note back, for a move that was not kept. */
  moved: (sketchId: string) => () => void;
  /** Its latest move was undone: it lies where it lay before that move. The answer is for an undo the server declined. */
  movedBack: (sketchId: string) => () => void;
  /** A removal has just happened: moves count from here. A second call for the same removal changes nothing. */
  removalMade: (removal: object) => void;
  movedSince: (removal: object) => ReadonlySet<string>;
}

export function createSketchMoveLog(): SketchMoveLog {
  let moves: { sketchId: string; order: number }[] = [];
  let order = 0;
  const removals = new WeakMap<object, number>();
  return {
    moved: sketchId => {
      const move = { sketchId, order: order += 1 };
      moves.push(move);
      return () => { moves = moves.filter(other => other !== move); };
    },
    movedBack: sketchId => {
      const last = moves.findLast(move => move.sketchId === sketchId);
      moves = moves.filter(move => move !== last);
      return () => { if (last) moves.push(last); };
    },
    removalMade: removal => { if (!removals.has(removal)) removals.set(removal, order); },
    movedSince: removal => {
      const from = removals.get(removal) ?? order;
      return new Set(moves.filter(move => move.order > from).map(move => move.sketchId));
    },
  };
}
