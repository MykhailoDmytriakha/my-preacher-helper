import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useStructureWriter } from '@/components/sermon/structureWriter';
import { isOfflineQueuedError } from '@/services/conflictSafeUpdate.client';
import { skippedWrite, type WriteOperation } from '@/utils/recoverableWrite';
import { captureThoughtBoardRepair, placeThought, thoughtPlaceOf, type ThoughtPlacement } from '@/utils/thoughtPlace';
import { useTranslation } from '@locales/useTranslation';

import { THOUGHT_KIND, thoughtPlaceFromMover } from '../thoughtMover';
import { buildStructureFromContainers, isStructureChanged, trackThoughtPlacement } from '../utils/structure';

import type { Item, Sermon, ThoughtsBySection } from '@/models/models';
import type { MoverCarried, MoverPlace } from '@/mover/react';

/** Remove only this gesture's projection, leaving any later board edits in place. */
function restoreMovedThought(move: ThoughtMoveProjection, placed: ThoughtPlacement<Item>, live: Record<string, Item[]>) {
  let opening = move;
  while (opening.previous?.refused) opening = opening.previous;
  const before = opening.before;
  if (opening === move && live === placed.board) return before;
  const source = Object.keys(before).find(section => before[section].some(card => card.id === placed.thought.id));
  const destination = Object.keys(live).find(section => live[section].includes(placed.thought));
  // A later move or a fresh document projection already owns this card.
  if (!source || !destination) return live;
  const without = live[destination].filter(card => card !== placed.thought);
  const restored = [...(source === destination ? without : live[source] ?? [])];
  const original = before[source];
  const index = original.findIndex(card => card.id === placed.thought.id);
  const later = new Set(original.slice(index + 1).map(card => card.id));
  const earlier = new Set(original.slice(0, index).map(card => card.id));
  const following = restored.findIndex(card => later.has(card.id));
  const preceding = restored.findLastIndex(card => earlier.has(card.id));
  restored.splice(following >= 0 ? following : preceding + 1, 0, original[index]);
  return { ...live, [destination]: without, [source]: restored };
}

interface ThoughtMoveProjection {
  before: Record<string, Item[]>;
  previous?: ThoughtMoveProjection;
  refused: boolean;
}

interface UseThoughtMoverProps {
  setContainers: React.Dispatch<React.SetStateAction<Record<string, Item[]>>>;
  containersRef: React.MutableRefObject<Record<string, Item[]>>;
  pendingThoughtPlacements?: Set<Promise<unknown>>;
  sermon: Sermon | null;
  setSermon: React.Dispatch<React.SetStateAction<Sermon | null>>;
}

/**
 * A thought carried by hand on the structure board (`<MoverBoard>`): which one is in the hand, and what a release
 * at another place changes and stores.
 *
 * The drop reads the board as it is NOW, not as it was when the card was lifted: a thought that arrived by audio
 * while the card was in the hand stays where it came. The place becomes a stored place in one translation
 * (`placeThought`), and the board shows exactly what is written.
 */
export function useThoughtMover({ setContainers, containersRef, pendingThoughtPlacements, sermon, setSermon }: UseThoughtMoverProps) {
  const { t } = useTranslation();
  const writer = useStructureWriter();
  const projections = useRef(new WeakMap<Item, ThoughtMoveProjection>());
  // While a thought is in the hand the board holds still: the engine's rebuild waits (`holdingBoard` on the page).
  const [carriedThoughtId, setCarriedThoughtId] = useState<string | null>(null);

  const onLift = useCallback((carried: MoverCarried) => {
    if (carried.kind === THOUGHT_KIND) setCarriedThoughtId(carried.id);
  }, []);

  const onEnd = useCallback((carried: MoverCarried) => {
    if (carried.kind === THOUGHT_KIND) setCarriedThoughtId(null);
  }, []);

  /**
   * The thought was let go at another place. The board changes here, synchronously — the card must stand where the
   * gap was when this returns. Assignment and section order enter the writer together.
   */
  const onPlace = useCallback((carried: MoverCarried, place: MoverPlace, duringAiReview = false): WriteOperation => {
    if (carried.kind !== THOUGHT_KIND || !sermon) return skippedWrite();
    const previousBoard = containersRef.current;
    const target = thoughtPlaceFromMover(previousBoard, sermon.outline, place, carried.id);
    if (!target) return skippedWrite();
    const placed = placeThought(previousBoard, sermon.outline, carried.id, target);
    // The place is where the thought already stands, or it is gone from the board: nothing to draw, nothing to store.
    if (!placed) return skippedWrite();

    const openingCard = Object.values(previousBoard).flat().find(card => card.id === carried.id);
    const move = { before: previousBoard, previous: openingCard && projections.current.get(openingCard), refused: false };
    projections.current.set(placed.thought, move);
    containersRef.current = placed.board;
    setContainers(placed.board);

    const stored = sermon.thoughts.find((thought) => thought.id === carried.id);
    // Include the position key even when a move clears the old number.
    const thought = stored && {
      ...stored,
      tags: (placed.thought.customTagNames ?? []).map((tag) => tag.name),
      outlinePointId: placed.thought.outlinePointId,
      subPointId: placed.thought.subPointId ?? null,
      position: placed.thought.position,
    };
    const built = buildStructureFromContainers(placed.board);
    const structure: ThoughtsBySection = { ...built, ambiguous: built.ambiguous ?? [] };
    const orderChanged = isStructureChanged(sermon.structure || {}, structure)
      || isStructureChanged(buildStructureFromContainers(previousBoard), structure);
    // An AI preview has its own proposed neighbours. Its unreviewed order is not a saved anchor for a hand move.
    const source = duringAiReview ? undefined : thoughtPlaceOf(previousBoard, sermon.outline, carried.id);
    const thoughtBoardRepair = duringAiReview ? undefined : captureThoughtBoardRepair(sermon, carried.id, target);
    const onCaptured = (written: Sermon) => {
      const saved = written.thoughts.find(row => row.id === carried.id);
      // The engine already publishes its merged result whenever the document has moved on.
      setSermon(previous => previous === sermon ? {
        ...previous, structure: written.structure, thoughtsBySection: written.thoughtsBySection,
        thoughts: saved ? previous.thoughts.map(row => row.id === saved.id ? saved : row) : previous.thoughts,
      } : previous);
    };
    const request = orderChanged || thought
      ? writer.updateStructure(sermon.id, structure, sermon.structure, {
        thoughtIds: [carried.id],
        handMove: { orderChanged, source, onCaptured },
        ...(stored && thought && { thoughtUpdates: [{ thought, baseThought: stored }] }),
        ...(duringAiReview ? {} : { thoughtPlace: target, ...(thoughtBoardRepair && { thoughtBoardRepair }) }),
      })
      : Promise.resolve();
    const settle = () => { projections.current.delete(placed.thought); };
    const persistence = request.then(settle, error => {
      if (isOfflineQueuedError(error)) { settle(); return; }
      move.refused = true;
      const live = containersRef.current;
      const restored = restoreMovedThought(move, placed, live);
      if (restored !== live) {
        containersRef.current = restored;
        setContainers(restored);
      }
      toast.error(t('errors.dragDropUpdateFailed', { defaultValue: 'Could not save the move immediately.' }));
      throw error;
    });
    void persistence.catch(() => undefined);
    trackThoughtPlacement(persistence, pendingThoughtPlacements);
    return persistence;
  }, [sermon, containersRef, pendingThoughtPlacements, setContainers, setSermon, writer, t]);

  return { carriedThoughtId, onLift, onEnd, onPlace };
}
