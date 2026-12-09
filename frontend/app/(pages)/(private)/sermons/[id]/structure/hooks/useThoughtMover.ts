import { useCallback, useState } from 'react';
import { toast } from 'sonner';

import { useStructureWriter } from '@/components/sermon/structureWriter';
import { isOfflineQueuedError } from '@/services/conflictSafeUpdate.client';
import { skippedWrite, type WriteOperation } from '@/utils/recoverableWrite';
import { captureThoughtBoardRepair, placeThought } from '@/utils/thoughtPlace';
import { useTranslation } from '@locales/useTranslation';

import { THOUGHT_KIND, thoughtPlaceFromMover } from '../thoughtMover';
import { applyConfirmedThought } from '../utils/confirmedThought';
import { buildStructureFromContainers, isStructureChanged, trackThoughtPlacement } from '../utils/structure';

import type { Item, Sermon, Thought, ThoughtsBySection } from '@/models/models';
import type { MoverCarried, MoverPlace } from '@/mover/react';

/** A queued outbox intent is accepted; any other write rejection must roll back. */
const settleMoveWrites = (requests: Array<Promise<unknown> | null>): Promise<void> =>
  Promise.allSettled(requests.filter((request): request is Promise<unknown> => request !== null))
    .then((results) => {
      const failed = results.find(
        (result): result is PromiseRejectedResult => result.status === 'rejected' && !isOfflineQueuedError(result.reason),
      );
      if (failed) throw failed.reason;
    });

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
   * gap was when this returns — and the change is stored by the two writer calls every move of a thought makes.
   */
  const onPlace = useCallback((carried: MoverCarried, place: MoverPlace, duringAiReview = false): WriteOperation => {
    if (carried.kind !== THOUGHT_KIND || !sermon) return skippedWrite();
    const previousBoard = containersRef.current;
    const target = thoughtPlaceFromMover(previousBoard, sermon.outline, place, carried.id);
    if (!target) return skippedWrite();
    const placed = placeThought(previousBoard, sermon.outline, carried.id, target);
    // The place is where the thought already stands, or it is gone from the board: nothing to draw, nothing to store.
    if (!placed) return skippedWrite();

    const previousSermon = { ...sermon };
    containersRef.current = placed.board;
    setContainers(placed.board);

    let failureReported = false;
    const rollback = () => {
      if (failureReported) return;
      failureReported = true;
      setContainers(previousBoard);
      containersRef.current = previousBoard;
      setSermon(previousSermon);
      toast.error(t('errors.dragDropUpdateFailed', { defaultValue: 'Could not save the move immediately.' }));
    };

    const stored = sermon.thoughts.find((thought) => thought.id === carried.id);
    // The stored thought is the baseline: a move states its place only and leaves the words alone. `position` is
    // stated even when there is none to store — the writer reads the keys of the new thought, and a key left out
    // would keep the stored number that put the thought somewhere else.
    const thoughtWrite = stored
      ? writer.updateThought(sermon.id, {
        ...stored,
        tags: (placed.thought.customTagNames ?? []).map((tag) => tag.name),
        outlinePointId: placed.thought.outlinePointId,
        subPointId: placed.thought.subPointId ?? null,
        position: placed.thought.position,
      }, stored).then((confirmed: Thought) => {
        // The screen's own copy holds what was just stored, or the freshness banner reads this move as somebody else's.
        applyConfirmedThought(setSermon, confirmed);
        return confirmed;
      })
      : null;

    const built = buildStructureFromContainers(placed.board);
    const structure: ThoughtsBySection = { ...built, ambiguous: built.ambiguous ?? [] };
    // `sermon.structure` is the arrangement this screen holds as stored: with it, a thought moved on another device
    // keeps that section instead of jumping back.
    // An AI preview has its own proposed neighbours. Its unreviewed order is not a saved anchor for a hand move.
    const thoughtBoardRepair = duringAiReview ? undefined : captureThoughtBoardRepair(sermon, carried.id, target);
    const structureWrite = isStructureChanged(sermon.structure || {}, structure)
      ? writer.updateStructure(sermon.id, structure, sermon.structure, {
        thoughtIds: [carried.id], ...(duringAiReview ? {} : { thoughtPlace: target, ...(thoughtBoardRepair && { thoughtBoardRepair }) }),
      }).then(() => {
        setSermon((previous) => (previous ? { ...previous, structure } : previous));
      })
      : null;

    const persistence = settleMoveWrites([thoughtWrite, structureWrite]);
    void persistence.catch(rollback);
    trackThoughtPlacement(persistence, pendingThoughtPlacements);
    return persistence;
  }, [sermon, containersRef, pendingThoughtPlacements, setContainers, setSermon, writer, t]);

  return { carriedThoughtId, onLift, onEnd, onPlace };
}
