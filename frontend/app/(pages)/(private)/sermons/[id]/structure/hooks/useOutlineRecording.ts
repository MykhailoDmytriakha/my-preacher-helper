import { useCallback, useRef, useState } from 'react';

type Undo = () => Promise<void> | void;
/** A null point list means the action can replace the whole outline. */
type WaitingUndo = { points: readonly string[] | null; undo: Undo };

export function useOutlineRecording() {
  const active = useRef<ReadonlySet<string>>(new Set());
  const [recordingPoints, setRecordingPoints] = useState(active.current);
  const waiting = useRef(new Map<string, WaitingUndo>());
  const [isUndoRunning, setIsUndoRunning] = useState(false);

  const reportPointRecording = useCallback((pointId: string, busy: boolean) => {
    if (active.current.has(pointId) === busy) return;
    const next = new Set(active.current);
    if (busy) next.add(pointId); else next.delete(pointId);
    active.current = next;
    setRecordingPoints(next);
  }, []);

  const deferUndo = (id: string, points: WaitingUndo['points'], undo: Undo) => { waiting.current.set(id, { points, undo }); };
  const cancelUndoForPoint = useCallback((pointId: string) => {
    let cancelled = false;
    for (const [id, entry] of waiting.current) {
      if (entry.points === null || entry.points.includes(pointId)) { waiting.current.delete(id); cancelled = true; }
    }
    return cancelled;
  }, []);
  const runNextUndo = useCallback((boardIsCurrent: () => boolean) => {
    if (active.current.size || isUndoRunning || !waiting.current.size || !boardIsCurrent()) return;
    const next = waiting.current.entries().next();
    if (next.done) return;
    const [id, { undo }] = next.value;
    waiting.current.delete(id);
    setIsUndoRunning(true);
    void Promise.resolve().then(undo).then(() => setIsUndoRunning(false), () => setIsUndoRunning(false));
  }, [isUndoRunning]);

  return { active, recordingPoints, reportPointRecording, deferUndo, cancelUndoForPoint, runNextUndo };
}
