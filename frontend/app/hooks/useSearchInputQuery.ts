'use client';

import { useQueryState } from 'nuqs';
import { useCallback, useEffect, useRef, useState } from 'react';

type SearchInputOptions = { emptyWhenBlank?: boolean };

/** The address takes the letters within about 50 ms, in Safari 120. A write that never answers must not hold a press for longer than this. */
const LONGEST_WAIT_MS = 600;

/** The link a plain press follows on this site; a new tab, a download and another site do not lose the navigation. */
function followedLink(event: MouseEvent): HTMLAnchorElement | null {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
  return link && (!link.target || link.target === '_self') && !link.hasAttribute('download') && link.origin === window.location.origin ? link : null;
}

/**
 * Instant authored input with the existing shallow URL writer. Keep the local mirror used
 * by Studies: optimistic URL reconciliation must not flash an older value during clear/Escape.
 * External URL changes are adopted while the person is not editing this input. Explicit Back
 * and Forward restore their query even while focused. The query
 * library retains history, batching, browser rate limits and navigation queue resets.
 */
export function useSearchInputQuery(key: string, { emptyWhenBlank = false }: SearchInputOptions = {}) {
  const [query, setQuery] = useQueryState(key, { defaultValue: '', throttleMs: 0 });
  const [value, setValue] = useState(query);
  const inputRef = useRef<HTMLInputElement>(null);
  // The last write to the address, resolved once the URL holds it: a screen that leaves at once waits for it, so
  // Back finds the letters typed (the word for the occasion's «whole topic», Codex 2026-11-28).
  const lastWrite = useRef<Promise<unknown> | null>(null);

  const apply = useCallback((next: string) => {
    setValue(next);
    const write: Promise<unknown> = Promise.resolve(setQuery(emptyWhenBlank && !next.trim() ? null : next)).catch(() => undefined)
      .then(() => { if (lastWrite.current === write) lastWrite.current = null; });
    lastWrite.current = write;
  }, [emptyWhenBlank, setQuery]);
  const written = useCallback((): Promise<unknown> => lastWrite.current
    ? Promise.race([lastWrite.current, new Promise(resolve => { setTimeout(resolve, LONGEST_WAIT_MS); })]) : Promise.resolve(), []);

  // A link pressed while the last letters are still on their way: Next takes the late write for a newer navigation and drops the one the person
  // asked for, and where it does not, Back finds the search without its last letters. The press waits for the write and is made again, whole.
  useEffect(() => {
    let gone = false, again = false;
    const press = (event: MouseEvent) => {
      const link = again || !lastWrite.current ? null : followedLink(event);
      if (!link) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void written().then(() => {
        if (gone) return;
        again = true;
        try { link.click(); } finally { again = false; }
      });
    };
    document.addEventListener('click', press, true);
    return () => { gone = true; document.removeEventListener('click', press, true); };
  }, [written]);

  useEffect(() => {
    // History is an explicit user choice, unlike a late optimistic query acknowledgement.
    // Read its string value without writing it back: Nuqs owns queue resets and history.
    const restoreHistoryQuery = () => setValue(new URLSearchParams(window.location.search).get(key) ?? '');
    window.addEventListener('popstate', restoreHistoryQuery);
    return () => window.removeEventListener('popstate', restoreHistoryQuery);
  }, [key]);

  useEffect(() => {
    if (query !== value && document.activeElement !== inputRef.current) setValue(query);
    // The URL owns this effect. Local typing alone must not re-adopt an older URL snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  return { value, setValue: apply, inputRef, written };
}
