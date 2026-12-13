import { createContext, useContext, useEffect, useRef } from 'react';
import { toast } from 'sonner';

import type { DocumentWriteReceipt, useDataDocument } from '@/data-engine/react.client';
import type { ResourceSnapshot } from '@/data-engine/types';

type MoveDocument = Pick<ReturnType<typeof useDataDocument>, 'recoveryIdentity' | 'confirmed' | 'status'>;
export const StructureMoveDocument = createContext<MoveDocument | null>(null);

interface MoveMessage {
  pending: string;
  shown?: () => boolean;
  confirmation: (snapshot: ResourceSnapshot) => string | undefined;
  undo?: { label: string; run: () => void; expired?: () => void };
}

interface ActiveMove {
  dismiss: () => void;
  observe?: (document: MoveDocument | null) => void;
}

/** One notice per node, including a change of level. Each open board owns its offers to undo. */
export function useStructureMoveNotices(duration: number, suspended = false) {
  const document = useContext(StructureMoveDocument);
  const latest = useRef(document);
  latest.current = document;
  const active = useRef(new Map<string, ActiveMove>());
  useEffect(() => {
    const notices = active.current;
    return () => { notices.forEach(notice => notice.dismiss()); };
  }, [document?.recoveryIdentity, suspended]);
  useEffect(() => {
    active.current.forEach(notice => notice.observe?.(document));
  });

  return (key: string, message?: MoveMessage) => {
    const notices = active.current;
    notices.get(key)?.dismiss();
    if (!message || suspended) return;

    let id: ReturnType<typeof toast.message> | undefined;
    const isCurrent = () => notices.get(key) === notice;
    const forget = () => {
      notice.observe = undefined;
      if (isCurrent()) notices.delete(key);
    };
    const notice: ActiveMove = { dismiss: () => {
      if (!isCurrent()) return;
      forget();
      if (id !== undefined) toast.dismiss(id);
    } };
    notices.set(key, notice);

    const undo = message.undo;
    const action = undo && { label: undo.label, onClick: () => {
      if (!isCurrent()) return undo.expired?.();
      notice.dismiss();
      undo.run();
    } };
    const options = { duration, action, onDismiss: forget, onAutoClose: forget };
    const confirm = (snapshot: ResourceSnapshot) => {
      if (!isCurrent()) return;
      notice.observe = undefined;
      const words = message.confirmation(snapshot);
      if (words) toast.success(words, { ...options, id });
      else notice.dismiss();
    };
    let captured = false;
    const show = (receipt?: Pick<DocumentWriteReceipt, 'persistence'>) => {
      if (!isCurrent() || captured) return;
      captured = true;
      const opening = document?.confirmed?.metadata;
      let delivered: ResourceSnapshot | undefined;
      let announced = false;
      notice.observe = current => {
        const phase = current?.status?.phase;
        if (phase === 'refused' || phase === 'conflict' || phase === 'deleted') return notice.dismiss();
        const saved = current?.confirmed;
        if (opening && saved?.metadata && saved.metadata.generation !== opening.generation) return notice.dismiss();
        // Changes of level and unsigned moves share the ordinary autosave. A new saved revision
        // confirms those moves. A signed command always waits for its own receipt.
        if (!receipt && phase === 'saved' && saved?.metadata && (!opening || saved.metadata.revision > opening.revision)) delivered = saved;
        // Capture may beat the render that puts the item in place. Undo must read the new board.
        if (!announced) {
          if (phase && message.shown && !message.shown()) {
            if (delivered && !message.confirmation(delivered)) notice.dismiss();
            return;
          }
          announced = true;
          id = toast.message(message.pending, options);
        }
        if (delivered) confirm(delivered);
      };
      void receipt?.persistence.then(snapshot => {
        delivered = snapshot;
        notice.observe?.(latest.current);
      }, notice.dismiss);
      notice.observe(latest.current);
    };
    return { show, dismiss: notice.dismiss };
  };
}
