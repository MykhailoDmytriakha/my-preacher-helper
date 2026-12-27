'use client';

import { useSyncExternalStore } from 'react';

import { describeDeviceRecords, recordDiagnostic } from '@/utils/appDiagnostics';
import { DEVICE_RECORDS, watchedStore } from '@/utils/deviceStorage';

/*
 * WHAT THIS APP KEEPS IN `localStorage` IS KEPT IN A DATABASE TOO, AND THE DATABASE DECIDES.
 *
 * On the owner's iPad Safari cannot write that storage to the disk and does not say so: `setItem` returns, the value reads back, and a
 * moment later — or after a reload — the old one is there again (2026-10-17, 2026-11-01, 2026-12-26; repeated in the iPad simulator with
 * the storage's file made read-only). The databases of the same app hold. Unsent drafts, the queue of writes, the trail of places live in
 * `localStorage`; a copy per setting would leave out the next one written, so it is made where every write passes: `Storage` itself.
 *
 * Each write takes a number, later than any before it, goes with it to the database, and is signed: `NUMBER_KEY` holds the last number, in
 * the same storage. A storage whose number is behind does not hold what it is given. From then on this page reads its records from
 * its own copy, not from the storage (`refusing`), until the storage has kept them all for a while. When the app opens, what the database has after the storage's number is put back, a
 * removal as a removal. A storage that is not behind is the truth, and the database is brought up to it: so a page of an earlier
 * version, or one killed before its last copy, loses nothing and brings nothing back.
 *
 * Until the database has answered no number is written, and the person's pages are not drawn (`ProtectedRoute`), for `WAIT_MS` at most.
 */
const NUMBER_KEY = 'device:written';
/**
 * Stands while the storage has no room for a record it should have: another window's number does not speak for what is missing there.
 * An older one is not left in its place: signed over, it would pass for the true one, and go to the copy as such.
 */
const SHORT_KEY = 'device:short';
const WAIT_MS = 1500;
const COPY_AFTER_MS = 150;
/** Safari takes a refused write back within a second. */
const HOLDS_AFTER_MS = 1200;
/** A removal is kept while an old storage may still hold the record; a day is far more than one page's life with it. */
const SPENT_AFTER_MS = 24 * 60 * 60 * 1000;
/** A copy that failed is tried again. */
const AGAIN_AFTER_MS = 3000;
const CHANNEL = 'device-mirror';
/** Kept by the libraries for the tabs open now: an old one put back would speak for a tab that is gone. */
const NOT_OURS = /^(?:firebase|firestore)[:_]/;

/** `text` — null: removed. */
export type MirrorRecord = { text: string | null; at: number };
export type MirrorFound = 'first' | 'whole' | 'rolled-back' | 'lost' | 'silent';
export interface MirrorCopy {
  read(): Promise<Map<string, MirrorRecord>>;
  /** Forgets removed records nothing can bring back any more. */
  drop?(keys: readonly string[]): Promise<void>;
  write(records: ReadonlyMap<string, MirrorRecord>): Promise<void>;
}

const ours = (key: string) => key !== NUMBER_KEY && key !== SHORT_KEY && !NOT_OURS.test(key);

type Row = MirrorRecord & { key: string };
const rowId = (key: string, at: number) => `${key}\u0000${at}`;

/**
 * Each write is a row of its own, the newest row of a key counts, and the older ones go. So no transaction here reads before it writes: one
 * that goes on from an answer stays open when Safari freezes or tears down its page, and holds the database for hours (`deviceStorage.ts`).
 * Everything is asked at once and committed.
 */
export function databaseCopy(): MirrorCopy {
  const store = watchedStore(DEVICE_RECORDS, 'rows', DEVICE_RECORDS);
  const done = (work: IDBTransaction) => new Promise<void>((resolve, reject) => {
    work.oncomplete = () => resolve();
    work.onabort = () => reject(work.error);
    work.onerror = () => reject(work.error);
    work.commit?.();
  });
  /** The rows of each key known to this page, the newest last. */
  const rows = new Map<string, number[]>();
  return {
    read: () => store('readonly', (records) => {
      const all = records.getAll() as IDBRequest<Row[]>;
      return done(records.transaction).then(() => {
        const newest = new Map<string, MirrorRecord>();
        all.result.sort((one, other) => one.at - other.at).forEach(({ key, text, at }) => {
          newest.set(key, { text, at });
          rows.set(key, [...(rows.get(key) ?? []), at]);
        });
        return newest;
      });
    }),
    write: (changes) => store('readwrite', (records) => {
      changes.forEach(({ text, at }, key) => {
        records.put({ key, text, at } satisfies Row, rowId(key, at));
        (rows.get(key) ?? []).filter((old) => old < at).forEach((old) => records.delete(rowId(key, old)));
      });
      return done(records.transaction).then(() => changes.forEach(({ at }, key) => rows.set(key, [...(rows.get(key) ?? []).filter((old) => old > at), at])));
    }),
    drop: (keys) => store('readwrite', (records) => {
      keys.forEach((key) => (rows.get(key) ?? []).forEach((at) => records.delete(rowId(key, at))));
      return done(records.transaction);
    }),
  };
}

/** `signed` — the last number the window saying it has put into the storage. */
type Said = { key: string; record: MirrorRecord; refusing: boolean; signed: number };

export interface LocalMirror {
  settled: Promise<MirrorFound>;
  /** Whether the storage loses what it is given, as this page has seen. */
  refusing(): boolean;
  /** Says the person's pages are drawn: what is written from now on is theirs. */
  draw(): void;
  /** Writes the copy now. */
  flush(): Promise<void>;
  uninstall(): void;
}

export function installLocalMirror(copy: MirrorCopy, storage: Storage = window.localStorage): LocalMirror {
  const proto = Object.getPrototypeOf(storage) as Storage;
  const length = Object.getOwnPropertyDescriptor(proto, 'length') as PropertyDescriptor & { get: () => number };
  const native = { get: proto.getItem, set: proto.setItem, remove: proto.removeItem, clear: proto.clear, key: proto.key };
  const get = (key: string) => native.get.call(storage, key);
  const keysHeld = () => Array.from({ length: length.get.call(storage) }, (_, at) => native.key.call(storage, at)).filter((key): key is string => key !== null);
  const numberNow = () => Number(get(NUMBER_KEY)) || 0;
  let last = numberNow();
  /** The last number this page knows to have been in the storage. */
  let signed = 0;
  let known = false;
  let refusing = false;
  /** Every record of ours as it should be: what the page reads once the storage is refusing. */
  const kept = new Map<string, string>();
  /** The number each record was last written with, a removed one too. */
  const written = new Map<string, number>();
  /** The person's pages are drawn: what is written from now on is theirs, not the app's own start. */
  let drawn = false;
  /** Written by the app's own start, while the database had not answered. */
  const atStart = new Set<string>();
  /** Records the storage had no room for: signed, it would pass for one the person removed them from. */
  let unplaced = false;
  let losses = 0;
  /** The keys as a refusing storage lists them, until one changes. */
  let listed: { keys: string[]; held: number } | null = null;
  let waiting = new Map<string, MirrorRecord>();
  /** Said by another window before this one knew its records. */
  const early: Said[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checking: ReturnType<typeof setTimeout> | undefined;
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);

  /** Two windows never give one number: each has a fraction of its own. */
  const share = Math.random() * 0.999;
  const next = () => {
    last = Math.max(Date.now(), Math.floor(Math.max(last, numberNow())) + 1) + share;
    return last;
  };
  const keep = (key: string, text: string | null) => {
    listed = null;
    if (text === null) kept.delete(key);
    else kept.set(key, text);
  };
  const tell = (key: string, text: string | null) => window.dispatchEvent(new StorageEvent('storage', { key, newValue: text, storageArea: storage }));
  const placed = (key: string, text: string) => {
    try {
      native.set.call(storage, key, text);
      return true;
    } catch {
      return false;
    }
  };
  /** Gives the storage every record as it should be: signed after it, a storage that holds again is whole. */
  const restore = () => {
    keysHeld().filter((key) => ours(key) && !kept.has(key)).forEach((key) => native.remove.call(storage, key));
    let lacking = [...kept].filter(([key, text]) => get(key) !== text && !placed(key, text));
    if (lacking.length) {
      lacking.forEach(([key]) => native.remove.call(storage, key));
      // The mark before the records: what fits after it is the storage's luck. The number makes room for it, and is signed again when all is placed.
      if (!placed(SHORT_KEY, '1')) {
        native.remove.call(storage, NUMBER_KEY);
        signed = 0;
        placed(SHORT_KEY, '1');
      }
      lacking = lacking.filter(([key, text]) => !placed(key, text));
    }
    unplaced = lacking.length > 0;
    if (!unplaced && get(SHORT_KEY) !== null) native.remove.call(storage, SHORT_KEY);
  };
  const check = () => {
    if (known && !refusing && numberNow() < signed) {
      refusing = true;
      restore();
    }
    return refusing;
  };
  /**
   * Some time after the last write: a storage that still has it, and has lost nothing since the page opened, is read again. A page that went
   * on reading its own copy would not hear what a window of an earlier version, which tells nobody, sent and removed, and would write it back.
   */
  const settled = () => {
    if (!refusing || unplaced || losses || !signed || numberNow() < signed) {
      check();
      return;
    }
    refusing = false;
    kept.clear();
    listed = null;
    keysHeld().filter(ours).forEach((key) => kept.set(key, get(key) as string));
  };
  const sign = () => {
    if (!known) return;
    // A storage that lost its records is given them again and signed: one that holds now is whole at the next opening. One that loses
    // them again gets no more signatures: signed without its records, it would say the person had removed them.
    if (refusing) {
      if (numberNow() < signed) losses += 1;
      if (losses < 2) restore();
    }
    if (unplaced || losses > 1) return;
    try {
      native.set.call(storage, NUMBER_KEY, String(last));
      signed = last;
      // After the last write, not the first: each may be taken back.
      clearTimeout(checking);
      checking = setTimeout(settled, HOLDS_AFTER_MS);
    } catch { /* A full storage: the copy is ahead, and gives back what it has. */ }
  };
  /** The last of what went to the database before it had answered. */
  let sentAhead = 0;
  const flush = async () => {
    clearTimeout(timer);
    timer = undefined;
    if (!known) {
      // The person already writes, and the page may not live to hear the database: what is theirs goes there as it is, after the reading
      // asked for before it, and stays here to be weighed against the answer.
      const ahead = drawn ? new Map([...waiting].filter(([key, { at }]) => at > sentAhead && !atStart.has(key))) : new Map<string, MirrorRecord>();
      if (!ahead.size) return;
      sentAhead = Math.max(...[...ahead.values()].map(({ at }) => at));
      await copy.write(ahead).catch(() => undefined);
      return;
    }
    if (!waiting.size) return;
    const batch = waiting;
    waiting = new Map();
    try {
      await copy.write(batch);
    } catch {
      // Kept for the next try, under whatever was written since.
      batch.forEach((record, key) => { if ((waiting.get(key)?.at ?? -1) < record.at) waiting.set(key, record); });
      timer ??= setTimeout(() => { void flush(); }, AGAIN_AFTER_MS);
    }
  };
  const changed = (key: string, text: string | null) => {
    keep(key, text);
    check();
    if (drawn) atStart.delete(key);
    else if (!known) atStart.add(key);
    const record = { text, at: next() };
    written.set(key, record.at);
    waiting.set(key, record);
    sign();
    // For the app's other windows: they cannot see it in a storage that loses it.
    channel?.postMessage({ key, record, refusing, signed } satisfies Said);
    // A removal goes at once: lost on the way, it would bring back what was sent or finished. And so does all while the storage has no
    // room: it may stand unsigned, and a window opened now would take the copy's word.
    if (text === null || unplaced) void flush();
    else timer ??= setTimeout(() => { void flush(); }, COPY_AFTER_MS);
  };

  proto.getItem = function getItem(this: Storage, ...args: [string]) {
    if (this !== storage || !args.length) return native.get.apply(this, args);
    const key = String(args[0]);
    return refusing && ours(key) ? kept.get(key) ?? null : native.get.call(this, key);
  };
  proto.setItem = function setItem(this: Storage, ...args: [string, string]) {
    if (this !== storage || args.length < 2) {
      native.set.apply(this, args);
      return;
    }
    const [key, value] = [String(args[0]), String(args[1])];
    // Without room it throws, and the app says the record was not kept. Kept in the database alone it would be behind the number another
    // window signs over the old one, and go under it.
    native.set.call(this, key, value);
    if (ours(key)) changed(key, value);
  };
  proto.removeItem = function removeItem(this: Storage, ...args: [string]) {
    if (this !== storage || !args.length) {
      native.remove.apply(this, args);
      return;
    }
    const key = String(args[0]);
    // It may be gone from here and still be in the copy: taken back by the storage, without room in it, or before the database has answered.
    const held = ours(key) && (!known || kept.has(key) || native.get.call(this, key) !== null || get(SHORT_KEY) !== null);
    native.remove.call(this, key);
    if (held) changed(key, null);
  };
  proto.clear = function clear(this: Storage) {
    const keys = this === storage ? keysOf(storage).filter(ours) : [];
    native.clear.call(this);
    keys.forEach((key) => changed(key, null));
  };
  const allKeys = () => {
    const held = length.get.call(storage);
    if (listed?.held !== held) listed = { keys: [...keysHeld().filter((key) => !ours(key)), ...kept.keys()], held };
    return listed.keys;
  };
  proto.key = function key(this: Storage, at: number) {
    return refusing && this === storage ? allKeys()[at] ?? null : native.key.call(this, at);
  };
  Object.defineProperty(proto, 'length', {
    ...length,
    get(this: Storage) { return refusing && this === storage ? allKeys().length : length.get.call(this); },
  });

  const settle = async (): Promise<MirrorFound> => {
    const held = await copy.read();
    // Asked now, not at the start: another tab may have written meanwhile, and signed it.
    const opened = numberNow();
    const newest = Math.max(0, ...[...held.values()].map((record) => record.at));
    // Records are missing here though the number is another window's later one: they are not removed ones.
    const short = get(SHORT_KEY) !== null;
    const behind = newest > opened || short;
    kept.clear();
    keysHeld().filter(ours).forEach((key) => keep(key, get(key)));
    const back: string[] = [];
    // What was written before the answer came. The app's own start, over a storage that had lost its records, wrote defaults: the
    // database's record stands. The person's word stands, unless another window has written a later one since.
    const dropped: string[] = [];
    waiting.forEach((record, key) => {
      const other = held.get(key);
      if (other && behind && atStart.has(key) || !behind && get(key) !== record.text || other && other.at > record.at && get(key) !== record.text) {
        waiting.delete(key);
        dropped.push(key);
      }
    });
    if (behind) {
      held.forEach((record, key) => {
        if (record.at <= opened && !(short && record.text !== null && get(key) === null) || waiting.has(key) || !ours(key) || (kept.get(key) ?? null) === record.text) return;
        keep(key, record.text);
        back.push(key);
      });
    }
    waiting.forEach((record, key) => keep(key, record.text));
    if (behind) restore();
    held.forEach((record, key) => written.set(key, record.at));
    last = Math.max(last, newest);
    const at = next();
    kept.forEach((text, key) => { if (!waiting.has(key) && held.get(key)?.text !== text) waiting.set(key, { text, at }); });
    // Sent ahead of the answer, it is the newest there: what stands goes over it.
    if (sentAhead) dropped.forEach((key) => waiting.set(key, { text: kept.get(key) ?? null, at }));
    // Gone from a storage that is not behind: removed, by a page that could not say so.
    held.forEach((record, key) => { if (record.text !== null && !kept.has(key) && !waiting.has(key)) waiting.set(key, { text: null, at }); });
    // What this page wrote meanwhile goes after everything the copy held.
    waiting = new Map([...waiting].map(([key, record]) => [key, { ...record, at: Math.max(record.at, at) }]));
    waiting.forEach((record, key) => written.set(key, record.at));
    last = Math.max(last, at);
    known = true;
    // It has lost records once: whether it holds these is not waited for.
    refusing = behind;
    sign();
    void flush();
    const spent = [...held].filter(([key, record]) => record.text === null && record.at < Date.now() - SPENT_AFTER_MS && get(key) === null && !kept.has(key));
    if (spent.length) void copy.drop?.(spent.map(([key]) => key)).catch(() => undefined);
    // Whoever read before this hears it as another tab's change.
    back.forEach((key) => tell(key, kept.get(key) ?? null));
    early.splice(0).forEach(hear);
    return !held.size ? 'first' : !behind ? 'whole' : opened ? 'rolled-back' : 'lost';
  };

  const onHide = () => { void flush(); };
  // Heard before the app's own listeners: they read the storage in answer.
  const onStorage = (event: StorageEvent) => {
    if (!event.isTrusted || event.storageArea !== storage || event.key === null || !ours(event.key) || check()) return;
    // As it is now, not as the event says: it may have been written again since.
    keep(event.key, get(event.key));
  };
  const hear = (data: Said) => {
    if (!known) {
      early.push(data);
      return;
    }
    if (data.refusing) refusing = true;
    // Two windows of a storage that holds see each other's records in it. But this one remembers what the other wrote and signed: taken
    // back by Safari, it would be missed by nobody here, and this window's next number would sign the storage without it.
    else if (!refusing) signed = Math.max(signed, data.signed);
    if ((written.get(data.key) ?? -1) >= data.record.at) return;
    written.set(data.key, data.record.at);
    keep(data.key, data.record.text);
    last = Math.max(last, data.record.at);
    if (refusing) tell(data.key, data.record.text);
  };
  const onMessage = (event: MessageEvent<Said>) => hear(event.data);
  window.addEventListener('storage', onStorage);
  window.addEventListener('pagehide', onHide);
  document.addEventListener('visibilitychange', onHide);
  channel?.addEventListener('message', onMessage);
  return {
    settled: settle().catch(() => 'silent' as const),
    refusing: () => refusing,
    draw: () => { drawn = true; },
    flush: () => flush(),
    uninstall: () => {
      clearTimeout(timer);
      clearTimeout(checking);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onHide);
      channel?.close();
      Object.assign(proto, { getItem: native.get, setItem: native.set, removeItem: native.remove, clear: native.clear, key: native.key });
      Object.defineProperty(proto, 'length', length);
    },
  };
}

function keysOf(storage: Storage): string[] {
  return Array.from({ length: storage.length }, (_, at) => storage.key(at)).filter((key): key is string => key !== null);
}

let ready = true;
const listeners = new Set<() => void>();

/** Once in a page's life, before the person's pages are drawn (`components/DeviceMirror.tsx`). */
export function startLocalMirror(): void {
  let mirror: LocalMirror;
  try {
    mirror = installLocalMirror(databaseCopy());
  } catch {
    return; // No storage at all: there is nothing to keep.
  }
  let foundAtStart: MirrorFound | null = null;
  describeDeviceRecords(() => {
    const sizes = keysOf(window.localStorage).map((key) => ({
      // The kind of record, never whose it is or of what document.
      name: key.split(/[:@/]/).slice(0, 2).join(':').replace(/[A-Za-z0-9]{16,}|[0-9a-f-]{20,}/g, '…'),
      chars: key.length + (window.localStorage.getItem(key)?.length ?? 0),
    })).sort((one, other) => other.chars - one.chars);
    return {
      atStart: foundAtStart, storageHolds: !mirror.refusing(), records: sizes.length,
      chars: sizes.reduce((sum, { chars }) => sum + chars, 0), largest: sizes.slice(0, 5),
    };
  });
  ready = false;
  const go = () => {
    if (ready) return;
    ready = true;
    mirror.draw();
    listeners.forEach((listener) => listener());
  };
  const patience = setTimeout(go, WAIT_MS);
  void mirror.settled.then((found) => {
    clearTimeout(patience);
    foundAtStart = found;
    recordDiagnostic('device-mirror', { result: found });
    go();
  });
}

/** Whether the device's records are as the person left them, or cannot be waited for any longer. */
export const useLocalRecordsReady = (): boolean => useSyncExternalStore(
  (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  () => ready,
  () => false,
);
