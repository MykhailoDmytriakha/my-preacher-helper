'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { useTranslation } from '@locales/useTranslation';

import type { ListReadState } from '@/utils/listReadState';

/**
 * THE ANSWER TO A REFRESH THE PERSON PRESSED (BUG-20261223-failed-recheck-hides-known-totals).
 * A failed recheck of a list known whole is not said by the screen, so a press would get no answer at all. A list not known
 * whole says its own failure in place, and saying it twice is what `.howto/show-an-error-once.md` forbids. Which of the two it is
 * is decided by the list as it stands once the answer is on the screen, not as it stood at the press: a list may become known,
 * or stop being known, while the server is asked. A screen that is gone by then says nothing, and neither does a request the
 * engine itself dropped for a newer one (the page was hidden and shown again): that is not an answer. The browser gives the same
 * name to a failure of its own, as a DOMException: that one is an answer and is said.
 */
export function useRefusedRefresh(readState: ListReadState): (reason: unknown) => void {
  const { t } = useTranslation();
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (!refused) return;
    setRefused(false);
    if (readState === 'ready') toast.error(t('dataSync.readFailed'));
  }, [refused, readState, t]);
  return useCallback(reason => {
    const dropped = reason instanceof Error && !(reason instanceof DOMException) && reason.name === 'AbortError';
    if (!dropped) setRefused(true);
  }, []);
}
