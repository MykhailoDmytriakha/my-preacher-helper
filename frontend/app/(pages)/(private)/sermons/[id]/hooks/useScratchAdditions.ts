import { useEffect, useRef, useState } from 'react';

import type { useDataDocument } from '@/data-engine/react.client';
import type { Json } from '@/data-engine/types';
import type { ScratchNote } from '@/models/models';

const EDITOR_CHANGED = 'The sermon changed';
type Document = ReturnType<typeof useDataDocument>;
type Queue = NonNullable<Document['scratchAdditions']>;
const awaitsChoice = ({ state, status }: Pick<Document, 'state' | 'status'>) => status?.phase === 'conflict' || status?.phase === 'refused'
  || Boolean(state?.checkpoint.conflicts.length);
const join = (current: ScratchNote[], held: readonly ScratchNote[]) => {
  const additions = held.filter(note => !current.some(item => item.id === note.id));
  return additions.length ? [...additions, ...current] : current;
};

/** Display the new notes without changing either side of the open comparison. */
export function useScratchAdditions(document: Document) {
  const queue = document.scratchAdditions;
  const [held, setHeld] = useState<{ queue: Queue; notes: readonly ScratchNote[] }>();
  const [revision, refresh] = useState(0);
  const [failed, setFailed] = useState<Queue>();
  const phase = document.status?.phase;
  const checkpoint = document.state?.checkpoint;
  const captureFailed = Boolean(document.state?.captureFailed || phase === 'localFailure');
  const reviewing = awaitsChoice(document);
  const ready = phase === 'saved' && document.state?.durable && checkpoint && !checkpoint.dirty
    && !checkpoint.remoteCandidate && !checkpoint.conflicts.length && !Object.keys(checkpoint.pending).length;
  const latest = useRef(document);
  latest.current = document;
  const sending = useRef<Queue | null>(null);

  useEffect(() => {
    if (!queue || captureFailed) return;
    let active = true;
    void queue.list().then(notes => {
      if (!active) return;
      setFailed(undefined);
      setHeld({ queue, notes });
    }).catch(() => { if (active) setFailed(queue); });
    return () => { active = false; };
  }, [queue, revision, captureFailed]);

  useEffect(() => {
    if (!queue || !ready || held?.queue !== queue || !held.notes.length || failed === queue || sending.current === queue) return;
    sending.current = queue;
    // Only a settled answer can be the starting point for a separate Save. A rejected
    // replacement leaves these notes entirely outside the next comparison.
    // A reopened editor can be clean while the earlier question is still a separate recovery choice.
    void latest.current.listRecoverable().then(async copies => {
      if (copies.some(({ record, answer }) => record.editorId !== queue.editorId
        && record.checkpoint.confirmed.metadata?.generation === queue.generation
        && (record.checkpoint.conflicts.length || answer))) return false;
      const draft = await queue.capture();
      if (!draft || latest.current.scratchAdditions !== queue) return;
      if (latest.current.status?.phase !== 'saved') return false;
      await latest.current.commit((current, confirmed) => {
        if (!current || current.userId !== queue.owner || confirmed?.metadata?.generation !== queue.generation) {
          throw Object.assign(new Error(EDITOR_CHANGED), { code: 'decision-changed' });
        }
        const existing = (current.scratch ?? []) as unknown as ScratchNote[];
        return { ...current, scratch: join(existing, draft.notes) as unknown as Json };
      }, { kind: 'sermon-scratch-add', draftVersion: draft.version });
    }).then(delivered => {
      if (delivered !== false && latest.current.scratchAdditions === queue) setHeld(value => value === held ? undefined : value);
    }).catch(() => {
      if (latest.current.scratchAdditions === queue) setFailed(queue);
    }).finally(() => { if (sending.current === queue) sending.current = null; });
  }, [queue, ready, held, failed, document.discardVersion]);

  const hold = queue ? async (note: ScratchNote, attempted: readonly string[] | 'voice') => {
    if (latest.current.scratchAdditions !== queue) throw new Error(EDITOR_CHANGED);
    const existing = (latest.current.data?.scratch ?? []) as unknown as ScratchNote[];
    const prior = existing.find(item => item.id === note.id);
    if (prior) {
      if (attempted === 'voice' || (prior.createdAt === note.createdAt && prior.text === note.text)) return prior;
      throw Object.assign(new Error('The scratch note changed before retry'), { code: 'decision-changed' });
    }
    const notes = await queue.add(latest.current.confirmed!, note, attempted);
    if (latest.current.scratchAdditions === queue) refresh(value => value + 1);
    return notes.find(item => item.id === note.id)!;
  } : undefined;
  const waiting = held && held.queue === queue ? held.notes : [];
  const get = (id: string) => waiting.find(note => note.id === id);
  const change = async (note: ScratchNote, text?: string) => {
    if (!queue || latest.current.scratchAdditions !== queue) throw new Error(EDITOR_CHANGED);
    const notes = await queue.change(note, text);
    if (latest.current.scratchAdditions === queue) setHeld({ queue, notes });
  };
  return {
    reviewing,
    // A gesture or an already open menu can outlive the screen that started it.
    reviewingNow: () => {
      const current = latest.current;
      if (awaitsChoice(current)) return true;
      const live = current.readCurrentSync?.();
      return live === null || Boolean(live && awaitsChoice(live));
    },
    hold: reviewing ? hold : undefined, get, change, restore: hold,
    visible: (notes: ScratchNote[]) => join(notes, waiting),
    retry: queue && failed === queue ? async () => {
      if (captureFailed) await document.retry();
      refresh(value => value + 1);
    } : undefined,
  };
}
