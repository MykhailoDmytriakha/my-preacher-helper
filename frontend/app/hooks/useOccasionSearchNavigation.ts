'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { HISTORY_VISIT_DATA_KEY, newHistoryEntryId, replaceHistoryAddress, replaceHistoryEntryState } from '@/utils/historyEntry';

import { useResolvedUid } from './useResolvedUid';

const INDEX = '/care/word';
const PRIVATE_SEARCH = 'occasionSearch';
// Next may perform two native replacements for a changed URL. Coalesce rapid
// edits so even frequent pick changes stay below Safari's history rate limit.
const HISTORY_WRITE_INTERVAL_MS = 650;
const MAX_PENDING_VISITS = 32;

type SearchDraft = { typed: string; picked: readonly string[] };
type SearchVisit = SearchDraft & { entryId: string; owner: string | undefined };
type PendingWrite = { timer: number; settled: Promise<void>; resolve: () => void };
type UnmarkedEntry = { entryId: string; owner: string | undefined; href: string; state: unknown };

const blankVisit: SearchVisit = { entryId: '', owner: undefined, typed: '', picked: [] };
const pendingVisits = new Map<string, SearchVisit>();

function visitData(): Record<string, unknown> {
  const state: unknown = window.history.state?.[HISTORY_VISIT_DATA_KEY];
  return state && typeof state === 'object' ? state as Record<string, unknown> : {};
}

function searchEntry() {
  const state = visitData()[PRIVATE_SEARCH] as { entryId?: unknown; owner?: unknown; typed?: unknown; picked?: unknown } | undefined;
  return typeof state?.entryId === 'string' ? { ...state, entryId: state.entryId } : null;
}

function rememberPendingVisit(visit: SearchVisit): void {
  if (!visit.owner || !visit.entryId) return;
  pendingVisits.delete(visit.entryId);
  pendingVisits.set(visit.entryId, visit);
  if (pendingVisits.size > MAX_PENDING_VISITS) pendingVisits.delete(pendingVisits.keys().next().value!);
}

function storeVisit(visit: SearchVisit, opening = false): void {
  const url = new URL(window.location.href);
  const saved = searchEntry();
  if (url.pathname !== INDEX || !visit.entryId || (!opening && saved?.entryId !== visit.entryId)) return;
  const previous = url.search;
  url.searchParams.delete('q');
  const picked = visit.picked.join(',');
  if (picked) url.searchParams.set('t', picked);
  else url.searchParams.delete('t');
  const owner = visit.owner ?? null;
  const typed = owner ? visit.typed : '';
  const details = { entryId: visit.entryId, owner, typed, picked };
  const state = { [HISTORY_VISIT_DATA_KEY]: { ...visitData(), [PRIVATE_SEARCH]: details } };
  if (previous !== url.search) replaceHistoryAddress(url.pathname + url.search + url.hash, state);
  else if (saved?.entryId !== visit.entryId || saved.owner !== owner || saved.typed !== typed || saved.picked !== picked) replaceHistoryEntryState(state);
  if (pendingVisits.get(visit.entryId) === visit) pendingVisits.delete(visit.entryId);
}

function tryStoreVisit(visit: SearchVisit, opening = false): void {
  // Retain the on-screen draft if this browser refuses a history update.
  try { storeVisit(visit, opening); } catch { /* A history write is not a prerequisite for reading. */ }
}

export function useOccasionSearchNavigation() {
  const { uid, isAuthLoading } = useResolvedUid();
  const [visit, setVisit] = useState(blankVisit);
  const current = useRef(visit);
  const pending = useRef<PendingWrite | null>(null);
  const unmarked = useRef<UnmarkedEntry | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const closeWrite = useCallback((write: boolean) => {
    const work = pending.current;
    if (!work) return;
    pending.current = null;
    window.clearTimeout(work.timer);
    if (write) {
      const visit = current.current;
      const opening = unmarked.current;
      // If the first write was refused, retry only while this exact opening is
      // still active. Never claim the entry reached by a later navigation.
      const sameOpening = opening?.entryId === visit.entryId && opening.owner === visit.owner
        && opening.href === window.location.href && opening.state === window.history.state;
      tryStoreVisit(visit, sameOpening);
    }
    work.resolve();
  }, []);
  const flush = useCallback(() => closeWrite(true), [closeWrite]);

  useEffect(() => {
    if (isAuthLoading) return;
    const restore = () => {
      closeWrite(false);
      unmarked.current = null;
      if (window.location.pathname !== INDEX) return;
      const params = new URLSearchParams(window.location.search);
      const saved = searchEntry();
      const entryId = saved?.entryId ?? newHistoryEntryId();
      if (!saved) unmarked.current = { entryId, owner: uid, href: window.location.href, state: window.history.state };
      const pendingVisit = pendingVisits.get(entryId);
      const unsaved = pendingVisit?.owner === uid ? pendingVisit : undefined;
      const own = uid && saved?.owner === uid ? saved : null;
      const addressPicks = params.get('t') ?? '';
      const picked = typeof own?.picked === 'string' ? own.picked : addressPicks;
      const next = unsaved ?? { entryId, owner: uid, typed: typeof own?.typed === 'string' ? own.typed : '',
        picked: picked.split(',').filter(Boolean) };
      current.current = next;
      setVisit(next);
      // An old q parameter has no owner. Keep only text from this account's
      // history entry or its still-pending draft.
      if (!saved || params.has('q') || unsaved || picked !== addressPicks) tryStoreVisit(next, true);
    };
    restore();
    window.addEventListener('popstate', restore);
    window.addEventListener('pagehide', flush);
    return () => {
      closeWrite(false);
      window.removeEventListener('popstate', restore);
      window.removeEventListener('pagehide', flush);
    };
  }, [uid, isAuthLoading, closeWrite, flush]);

  const update = (change: SearchDraft) => {
    const next = { entryId: current.current.entryId, owner: uid, ...change };
    current.current = next;
    setVisit(next);
    rememberPendingVisit(next);
    if (pending.current) return;
    let resolve!: () => void;
    const settled = new Promise<void>(finish => { resolve = finish; });
    pending.current = { timer: window.setTimeout(flush, HISTORY_WRITE_INTERVAL_MS), settled, resolve };
  };
  const setPicked = (ids: readonly string[]) => {
    const { picked, typed } = current.current;
    if (ids.length === picked.length && ids.every((id, index) => id === picked[index])) return;
    update({ typed, picked: ids });
  };
  const togglePick = (id: string) => {
    const { picked } = current.current;
    setPicked(picked.includes(id) ? picked.filter(other => other !== id) : [...picked, id]);
  };
  return {
    search: { value: visit.owner === uid ? visit.typed : '', inputRef },
    picked: visit.picked,
    setPicked,
    togglePick,
    typeSearch: (typed: string) => update({ typed, picked: [] }),
    beforeLeave: () => pending.current?.settled ?? Promise.resolve(),
    flush,
  };
}
