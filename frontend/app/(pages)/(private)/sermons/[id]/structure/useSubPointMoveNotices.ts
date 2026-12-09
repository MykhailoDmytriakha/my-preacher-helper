import { useEffect, useRef } from 'react';
import { toast } from 'sonner';

import type { DocumentWriteReceipt } from '@/data-engine/react.client';
import type { ResourceSnapshot } from '@/data-engine/types';

interface SubPointMoveNotice {
  pending: string;
  confirmation: (snapshot: ResourceSnapshot) => string | undefined;
  undo?: { label: string; run: () => void };
}

/** A board owns one notice per sub-point, from the local capture through the server reply. */
export function useSubPointMoveNotices(duration: number) {
  const active = useRef(new Map<string, () => void>());
  useEffect(() => {
    const notices = active.current;
    return () => { notices.forEach(dismiss => dismiss()); };
  }, []);

  return (subPointId: string, message?: SubPointMoveNotice) => {
    const notices = active.current;
    notices.get(subPointId)?.();
    if (!message) return;

    let id: ReturnType<typeof toast.message> | undefined;
    const isCurrent = () => notices.get(subPointId) === dismiss;
    const forget = () => { if (isCurrent()) notices.delete(subPointId); };
    const dismiss = () => {
      forget();
      if (id !== undefined) toast.dismiss(id);
    };
    notices.set(subPointId, dismiss);

    const undo = message.undo;
    const action = undo && { label: undo.label, onClick: () => {
      if (!isCurrent()) return;
      dismiss();
      undo.run();
    } };
    const options = { duration, action, onDismiss: forget, onAutoClose: forget };

    const show = (receipt?: DocumentWriteReceipt) => {
      if (!isCurrent() || id !== undefined) return;
      id = toast.message(message.pending, options);
      void receipt?.persistence.then(snapshot => {
        if (!isCurrent()) return;
        const words = message.confirmation(snapshot);
        if (words) toast.success(words, { ...options, id });
        else dismiss();
      }, dismiss);
    };
    return { show, dismiss };
  };
}
