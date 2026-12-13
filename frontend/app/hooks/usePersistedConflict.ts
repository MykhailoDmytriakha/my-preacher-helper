'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { createComparisonCopyStore, discoverLegacyRecovery, type ComparisonCopy, type LegacyRecoverySource } from '@/data-engine/react.client';
import { serializeContent } from '@/utils/contentFingerprint';
import { answerWithin } from '@/utils/deviceStorage';
import { readDraftsStrict } from '@/utils/durableDraft';
import { validConflictEnvelope } from '@/utils/refusedDraftPayloads';

import { checkRemovals, removalBlocked } from './comparisonRemoval';

export interface PersistedConflict<T> {
  payload: T;
  actualRevision: number;
}

export type PersistedConflictCopy<T> = ComparisonCopy<PersistedConflict<T>> & { removalBlocked?: boolean };

export interface PersistedConflictWriteOptions<T = unknown> {
  /** Candidates shown together before writing. Only exact copies of the same answer are retired. */
  equivalents?: readonly PersistedConflict<T>[];
  preserveSelection?: boolean;
  /** A physically stored copy that this editor can recover. */
  onDurablyStored?: () => void;
}

export interface PersistedConflictChoices<T> {
  copies: PersistedConflictCopy<T>[];
  selectedKey: string | null;
  activation: number;
  storageRevision: number;
  storageUnconfirmed: boolean;
  unreadableSources: LegacyRecoverySource[];
  unreadableFailed: boolean;
  select: (key: string) => void;
  nextDocument: (preferred?: string | null) => string | null;
  capture: () => PersistedConflictCopy<T> | null;
  reload: () => void;
  /** Re-read both stores after taking a browser lock. A stale tab must not replay a retired decision. */
  recheck: () => Promise<void>;
}

/** Each physical copy owns a JSON snapshot, even when callers reuse one object. */
function snapshotConflict<T>(value: PersistedConflict<T>): PersistedConflict<T> {
  return JSON.parse(JSON.stringify(value)) as PersistedConflict<T>;
}

/** A replacement follows its held copy; an independent arrival may leave the editor unselected. */
function nextConflictSelection(current: string | undefined, replaced: string | undefined, next: string, preserve: boolean): string | null {
  if (replaced && current === replaced) return next;
  if (replaced || preserve) return current ?? null;
  return next;
}

/** New refusals are independent. Replacing/resolving a choice names its exact held record. */
export function usePersistedConflict<T>(uid: string | null | undefined, docId: string | null | undefined, aggregate: string, validate: (value: unknown, documentId: string) => boolean = validConflictEnvelope, preserveSelectionOnWake?: () => boolean,
  mode: 'editable' | 'review' = 'editable') {
  const session = useMemo(() => ({
    owner: uid, aggregate, validate,
    storageOpened: typeof IDBKeyRange === 'undefined',
    storage: uid ? createComparisonCopyStore<PersistedConflict<T>>(uid, aggregate, validate) : null,
    records: new Map<string, PersistedConflictCopy<T>>(),
    bindings: new Map<PersistedConflict<T>, PersistedConflictCopy<T>>(),
    selected: new Map<string, string>(),
    activation: new Map<string, number>(),
    transient: new Map<string, PersistedConflictCopy<T>>(),
    predecessors: new Map<string, PersistedConflictCopy<T>[]>(),
    unreadable: new Map<string, LegacyRecoverySource[]>(),
  }), [uid, aggregate, validate]);
  const current = useRef({ session, docId });
  current.current = { session, docId };
  type View = { session: typeof session; documentId: typeof docId; copies: PersistedConflictCopy<T>[]; selectedKey: string | null; activation: number; unreadableSources: LegacyRecoverySource[]; unreadableFailed: boolean; ephemeral?: PersistedConflict<T> | null };
  const [view, setView] = useState<View | null>(null);
  const [storageRevision, markStorageChange] = useState(0);

  const readCopies = useCallback((documentId: string): PersistedConflictCopy<T>[] => {
    const stored = session.storage?.read(documentId) ?? [];
    const copies = stored.filter(copy => session.validate(copy.value, documentId)).map(copy => {
      const previous = session.records.get(copy.key);
      const blocked = mode === 'review' && session.owner && removalBlocked(session.owner, aggregate, copy);
      if (previous && Boolean(previous.removalBlocked) === Boolean(blocked)
        && serializeContent(previous.value) === serializeContent(copy.value)) return previous;
      const next = { key: copy.key, documentId, value: copy.value, ...(blocked && { removalBlocked: true }) };
      session.records.set(copy.key, next); session.bindings.set(next.value, next);
      return next;
    });
    session.transient.forEach(copy => {
      if (copy.documentId === documentId && session.validate(copy.value, documentId) && !copies.some(stored => stored.key === copy.key)) copies.unshift(copy);
    });
    if (mode === 'review') copies.sort((a, b) => Number(Boolean(a.removalBlocked)) - Number(Boolean(b.removalBlocked)));
    // In an answer-only review the predecessor is a safety copy, not a second answer to send.
    if (mode === 'review' && session.predecessors.size) {
      const covered = new Set(copies.flatMap(copy => session.predecessors.get(copy.key) ?? []));
      return copies.filter(copy => !covered.has(copy));
    }
    return copies;
  }, [session, mode, aggregate]);
  const refresh = useCallback((documentId: string, preferred?: string | null, activate = false, preserveMissing = false, keepSelection = false) => {
    const copies = readCopies(documentId);
    let unreadableSources = session.unreadable.get(documentId) ?? [];
    let unreadableFailed = false;
    try {
      unreadableSources = session.owner ? discoverLegacyRecovery(session.owner).filter(source => source.kind === 'draft'
        && source.documentId === documentId && source.aggregate === `conflict:${session.aggregate}`
        && !session.validate((source.payload as { value?: unknown }).value, documentId)) : [];
      session.unreadable.set(documentId, unreadableSources);
    } catch { unreadableFailed = true; }
    let previous = keepSelection && preferred === null ? null : preferred ?? session.selected.get(documentId);
    const held = previous ? session.records.get(previous) : undefined;
    // Lost access cannot prove someone removed a copy. Keep its words readable, but recheck before sending.
    if (mode === 'review' && held && !copies.some(copy => copy.key === held.key) && !readDraftsStrict([held.key])) copies.unshift(held);
    // A passive wake may add choices, but cannot replace words currently being read/edited.
    if (mode === 'editable' && preserveMissing && held && session.storage && !copies.some(copy => copy.key === held.key)) {
      const retained = { ...held, value: snapshotConflict(held.value), key: session.storage.newKey(documentId) };
      session.records.set(retained.key, retained);
      session.bindings.set(retained.value, retained);
      session.transient.set(retained.key, retained);
      copies.unshift(retained);
      previous = retained.key;
    }
    const selectedKey = keepSelection || !session.storageOpened
      ? copies.find(copy => copy.key === previous)?.key ?? null
      : copies.find(copy => copy.key === previous)?.key ?? copies[0]?.key ?? null;
    if (activate && selectedKey && selectedKey !== session.selected.get(documentId)) {
      session.activation.set(documentId, (session.activation.get(documentId) ?? 0) + 1);
    }
    if (selectedKey) session.selected.set(documentId, selectedKey);
    else session.selected.delete(documentId);
    if (current.current.session === session && current.current.docId === documentId) {
      setView({ session, documentId, copies, selectedKey, activation: session.activation.get(documentId) ?? 0, unreadableSources, unreadableFailed });
    }
  }, [readCopies, session, mode]);

  const wakeSelection = useRef(preserveSelectionOnWake);
  wakeSelection.current = preserveSelectionOnWake;
  useEffect(() => {
    const store = session.storage;
    if (!store || typeof IDBKeyRange === 'undefined') return;
    let active = true;
    let reading = false;
    const publish = (changed: boolean) => {
      if (!active) return;
      const initial = !session.storageOpened;
      session.storageOpened = true;
      if (changed) markStorageChange(previous => previous + 1);
      const opening = current.current;
      // An empty discovery has nothing to publish to a page that is not reviewing
      // this comparison. The modal's hold makes it an active initialization.
      const hasReadableCopy = [...session.records.values()].some(copy => copy.documentId === opening.docId);
      const needsInitialView = initial && (hasReadableCopy || (wakeSelection.current?.() ?? false));
      if ((needsInitialView || changed) && opening.session === session && opening.docId) {
        refresh(opening.docId, undefined, initial, !initial, !initial && (wakeSelection.current?.() ?? false));
      }
    };
    const reload = () => {
      if (reading) return;
      reading = true;
      const pending = store.reload();
      void pending.then(
        changed => { reading = false; publish(changed); },
        () => { reading = false; publish(false); },
      );
      if (!session.storageOpened) {
        void answerWithin(pending).then(answer => {
          if (!answer.answered && !session.storageOpened) publish(false);
        }, () => undefined);
      }
    };
    reload();
    window.addEventListener('focus', reload);
    return () => { active = false; window.removeEventListener('focus', reload); };
  }, [refresh, session]);

  useEffect(() => {
    if (!uid || !docId) return;
    refresh(docId);
    const wake = () => refresh(docId, undefined, false, true, preserveSelectionOnWake?.() ?? false);
    window.addEventListener('storage', wake);
    window.addEventListener('focus', wake);
    return () => { window.removeEventListener('storage', wake); window.removeEventListener('focus', wake); };
  }, [docId, preserveSelectionOnWake, refresh, uid]);

  const showEphemeral = useCallback((next: PersistedConflict<T> | null) => {
    if (current.current.session === session && current.current.docId === docId) {
      setView({ session, documentId: docId, copies: [], selectedKey: null, activation: 0, unreadableSources: [], unreadableFailed: false, ephemeral: next });
    }
  }, [docId, session]);

  /** `expected` distinguishes editing/resolving a shown choice from a new refused attempt. */
  const setConflict = useCallback((next: PersistedConflict<T> | null, documentOverride?: string, expected?: PersistedConflict<T>, options?: PersistedConflictWriteOptions<T>) => {
    const documentId = documentOverride ?? docId;
    const storage = session.storage;
    if (!storage || !documentId) {
      showEphemeral(next);
      return;
    }
    const previousKey = session.selected.get(documentId);
    const selectedRecord = previousKey ? session.records.get(previousKey) : undefined;
    const held = expected ? session.bindings.get(expected) : selectedRecord;
    const matching = held?.documentId === documentId ? held : undefined;
    if (expected && !matching) return;
    const lineage = (copy: PersistedConflictCopy<T>) => {
      const same = (options?.equivalents ?? []).map(value => session.bindings.get(value))
        .filter((item): item is PersistedConflictCopy<T> => item?.documentId === documentId && item.key !== copy.key
          && serializeContent(item.value) === serializeContent(copy.value));
      return [copy, ...same].flatMap(item => [item, ...(session.predecessors.get(item.key) ?? [])]);
    };
    const forgetTransient = (copy: PersistedConflictCopy<T>) => {
      session.transient.delete(copy.key);
      session.predecessors.delete(copy.key);
    };
    const publishDeviceChange = () => {
      if (current.current.session !== session) return;
      markStorageChange(previous => previous + 1);
      refresh(documentId, undefined, false, false, wakeSelection.current?.() ?? false);
    };
    const verifyRemoved = (removed: PersistedConflictCopy<T>[], settled?: Promise<void>) => {
      if (mode !== 'review' || !session.owner || !removed.length) return;
      const owner = session.owner;
      const check = () => checkRemovals(owner, session.aggregate, removed, storage.read(documentId));
      if (settled) void settled.then(check, check);
      else check();
    };
    if (!next) {
      if (!matching) return;
      const retired = lineage(matching);
      const settled = storage.retire(documentId, retired);
      verifyRemoved(retired, settled);
      retired.forEach(forgetTransient);
      const preferred = previousKey === matching.key ? null : previousKey;
      refresh(documentId, preferred, true, false, options?.preserveSelection === true);
      if (settled) void settled.then(publishDeviceChange, publishDeviceChange);
      return mode === 'review' ? settled : undefined;
    }

    const key = storage.newKey(documentId);
    const copy = { key, documentId, value: snapshotConflict(next) };
    const readable = session.validate(copy.value, documentId);
    const replaced = expected && matching ? lineage(matching) : [];
    const { reserved, settled } = storage.remember(copy, replaced, readable);
    session.records.set(key, copy); session.bindings.set(copy.value, copy);
    // Immediate feature callbacks may hold their fresh input until React renders.
    // Never rebind an already shown object to a different physical copy.
    if (!session.bindings.has(next)) session.bindings.set(next, copy);
    if (!reserved) {
      session.transient.set(key, copy);
      session.predecessors.set(key, replaced);
    }
    if (readable && reserved) verifyRemoved(replaced, settled);
    if (readable) replaced.forEach(forgetTransient);
    const preferred = nextConflictSelection(previousKey, expected ? matching?.key : undefined,
      key, options?.preserveSelection === true);
    refresh(documentId, preferred, false, false, options?.preserveSelection === true);
    if (reserved && readable) options?.onDurablyStored?.();
    if (settled) void settled.then(() => {
      if (session.transient.has(key)) {
        forgetTransient(copy);
        options?.onDurablyStored?.();
      }
      publishDeviceChange();
    }, publishDeviceChange);
    return mode === 'review' ? settled : undefined;
  }, [docId, refresh, session, showEphemeral, mode]);

  const visible = view?.session === session && view.documentId === docId ? view : null;
  const conflict = visible?.ephemeral ?? visible?.copies.find(copy => copy.key === visible.selectedKey)?.value ?? null;
  const select = useCallback((key: string) => {
    if (current.current.session !== session || current.current.docId !== docId || !docId) return;
    const copies = readCopies(docId);
    if (!copies.some(copy => copy.key === key)) return;
    refresh(docId, key, true);
  }, [docId, readCopies, refresh, session]);
  const capture = useCallback((): PersistedConflictCopy<T> | null => {
    if (current.current.session !== session || current.current.docId !== docId || !docId) return null;
    const key = session.selected.get(docId);
    return key ? session.records.get(key) ?? null : null;
  }, [docId, session]);
  const reload = useCallback(() => {
    if (current.current.session !== session || current.current.docId !== docId || !docId) return;
    // A still-selected pending answer keeps its identity; only an absent selection
    // falls back to the first readable copy after the editor releases its hold.
    refresh(docId, undefined, true);
  }, [docId, refresh, session]);
  const recheck = useCallback(async () => {
    if (session.storage && typeof IDBKeyRange !== 'undefined') {
      const result = await answerWithin(session.storage.reload());
      if (!result.answered) throw new Error('Comparison storage did not answer');
    }
    const held = capture();
    if (held && !readCopies(held.documentId).includes(held) && !readDraftsStrict([held.key])) throw new Error('Cannot verify the stored copy');
    reload();
  }, [capture, readCopies, reload, session]);
  /** The owning screen must not rebuild this index from disk and lose transient work. */
  const nextDocument = useCallback((preferred: string | null = null): string | null => {
    if (!session.storage) return null;
    const ids = [...new Set([...session.storage.documents(),
      ...[...session.transient.values()].map(copy => copy.documentId)])];
    const readable = (id: string) => readCopies(id).length > 0;
    if (preferred && ids.includes(preferred) && readable(preferred)) return preferred;
    return ids.find(readable) ?? (preferred && ids.includes(preferred) ? preferred : ids[0]) ?? null;
  }, [readCopies, session]);
  const storageUnconfirmed = visible?.copies.some(copy => session.predecessors.has(copy.key)) ?? false;
  const choices = useMemo<PersistedConflictChoices<T>>(() => ({ copies: visible?.copies ?? [], selectedKey: visible?.selectedKey ?? null, activation: visible?.activation ?? 0, storageRevision, storageUnconfirmed, unreadableSources: visible?.unreadableSources ?? [], unreadableFailed: visible?.unreadableFailed ?? false, select, nextDocument, capture, reload, recheck }), [capture, nextDocument, reload, recheck, select, storageUnconfirmed, storageRevision, visible]);
  const ready = !uid || !docId || (Boolean(visible) && session.storageOpened);
  return [conflict, setConflict, ready, choices] as const;
}
