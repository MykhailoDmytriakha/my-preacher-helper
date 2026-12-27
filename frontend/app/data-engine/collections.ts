import { collectionHeadRef, feedVersion } from './feed';
import { NoteReceiptRefresh } from './noteReceiptRefresh';
import { equalValues, getResourcePolicy, isValidIdentifier } from './protocol';
import { canReplaceSnapshot, storesNewCopy } from './snapshotFreshness';

import type { CollectionDocumentView } from './collectionView';
import type { SnapshotStore } from './engine';
import type { Observation, ResourceObserver } from './observer';
import type { CollectionChanges, CollectionPage, CollectionTransport, FailureAddress, ResourceSnapshot } from './types';

export interface CollectionCursor {
  version: number;
  initialized: boolean;
  /**
   * A complete listing finished while every answer said the collection is closed to legacy
   * writers. Present only when true; any answer saying the collection is open clears it.
   */
  listedWhileClosed?: boolean;
  /** Local storage CAS revision, independent of the server's change sequence. */
  revision: number;
}

export interface CollectionCursorStore {
  read(owner: string, collection: string): Promise<CollectionCursor | undefined>;
  put(owner: string, collection: string, expected: CollectionCursor | undefined,
    next: Pick<CollectionCursor, 'version' | 'initialized' | 'listedWhileClosed'>): Promise<CollectionCursor>;
}

export interface CollectionSnapshotStore extends SnapshotStore {
  list(owner: string, collection: string): Promise<ResourceSnapshot[]>;
  /** Store the page atomically and return the confirmed row for each member after comparison. */
  putPage?(owner: string, snapshots: readonly ResourceSnapshot[]): Promise<ResourceSnapshot[]>;
}

export const COLLECTION_CACHE_UNAVAILABLE = 'cache-unavailable';

export interface CollectionState {
  /** Includes tombstones and confirmed legacy absences; views choose which rows to display. */
  snapshots: ResourceSnapshot[];
  /** Added by DataEngine: submitted local intent is separate from confirmed snapshots. */
  documents?: CollectionDocumentView[];
  complete: boolean;
  freshness: 'unknown' | 'cache' | 'server';
  checking: boolean;
  version: number;
  error: string | null;
  /** Offline before a complete cache was available for this collection. */
  errorCode?: typeof COLLECTION_CACHE_UNAVAILABLE;
  /** When reading this list from the server first failed (ms); absent once the server has answered again. */
  failingSince?: number;
}

export interface CollectionReaderOptions {
  transport: CollectionTransport;
  snapshots: CollectionSnapshotStore;
  cursors: CollectionCursorStore;
  observer: ResourceObserver;
  onError?: (error: unknown, about?: FailureAddress) => void;
  pageSize?: number;
  /** Protect against an endless or damaged feed without silently truncating a collection. */
  maxPages?: number;
  /** First retry delay after a failed automatic read; doubles up to 120 seconds. */
  retryIntervalMs?: number;
  /**
   * Legacy writers do not publish feed events, so while rollout is mixed an open list is swept
   * on this timer. Each sweep reads every row, so the timer is a safety net, not the freshness
   * path: opening a list, returning to the tab and reconnecting sweep at once.
   */
  legacySweepIntervalMs?: number;
  /** Automatic sweeps and retries while nobody is at the screen come at most this often. */
  idleRefreshIntervalMs?: number;
}

type Listener = (state: CollectionState) => void;
interface CollectionEntry {
  owner: string;
  collection: string;
  state: CollectionState;
  cursor: CollectionCursor | undefined;
  loaded: boolean;
  loading: { generation: number; promise: Promise<void> } | null;
  inFlight: { generation: number; promise: Promise<CollectionState>; explicit: boolean } | null;
  listeners: Set<Listener>;
  stopHead: (() => void) | null;
  head: Observation | null;
  headVersion: number | null;
  closed: boolean;
  /** The server said legacy writers may still change this collection without a feed event. */
  legacyOpen: boolean;
  /** Whether the server has been asked at all since this reader was created. */
  asked: boolean;
  /**
   * A full mixed-mode listing is owed: the list was opened, the tab came back, the network
   * returned, someone asked explicitly or the sweep timer fired. An engine write only moves the
   * head, and the feed answers it row by row; re-listing the collection on every head change made
   * each autosave cost a read per row for every open tab.
   */
  sweepDue: boolean;
  /** When the last full listing finished (ms); the sweep timer counts from here, not from any read. */
  sweptAt: number | null;
  refreshTimer: ReturnType<typeof setTimeout> | null;
  refreshFailures: number;
  /** A late failure cannot override successful work in a newer reader generation. */
  lastSuccessfulGeneration: number;
  /** When the last automatic read failed: cooldowns count from here, so a return to the screen runs an overdue retry at once. */
  failedAt: number | null;
}

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const initialState = (): CollectionState => ({ snapshots: [], complete: false, freshness: 'unknown', checking: false, version: 0, error: null });
const failure = (message: string, code = 'data-loss') => Object.assign(new Error(message), { code });
const READER_CHANGED = 'Collection reader changed during the request';
const errorCode = (error: unknown) => error && typeof error === 'object' && 'code' in error ? error.code : undefined;

/** Firestore document IDs sort by UTF-8, equivalently by Unicode scalar value. */
function compareIds(left: string, right: string): number {
  const a = Array.from(left), b = Array.from(right);
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const difference = a[index].codePointAt(0)! - b[index].codePointAt(0)!;
    if (difference) return difference;
  }
  return a.length - b.length;
}

/** Lists listen to one small head document and fetch only its missing change pages. */
export class CollectionReader {
  private owner: string | null = null;
  private generation = 0;
  private online = true;
  private visible = true;
  private disposed = false;
  private readonly entries = new Map<string, CollectionEntry>();
  private readonly noteListRefresh = new NoteReceiptRefresh();
  private readonly pageSize: number;
  private readonly maxPages: number;
  private readonly retryIntervalMs: number;
  private readonly legacySweepIntervalMs: number;
  private readonly idleRefreshIntervalMs: number;
  private attended = true;

  constructor(private readonly options: CollectionReaderOptions) {
    this.pageSize = options.pageSize ?? 100;
    this.maxPages = options.maxPages ?? 1_000;
    this.retryIntervalMs = options.retryIntervalMs ?? 15_000;
    // Five minutes: one sweep of 20 rows costs ~24 reads, so a visible list costs ~300 reads an
    // hour instead of ~6,000 at the former 15 s — the free daily allowance is 50,000 for everyone.
    this.legacySweepIntervalMs = options.legacySweepIntervalMs ?? 300_000;
    this.idleRefreshIntervalMs = options.idleRefreshIntervalMs ?? 1_800_000;
    if (!Number.isInteger(this.pageSize) || this.pageSize < 1 || this.pageSize > 100
      || !Number.isInteger(this.maxPages) || this.maxPages < 1
      || ![this.retryIntervalMs, this.legacySweepIntervalMs, this.idleRefreshIntervalMs].every(delay => Number.isFinite(delay) && delay >= 1)) {
      throw failure('Invalid collection paging budget', 'invalid-argument');
    }
  }

  setOwner(owner: string | null): void {
    if (this.disposed || this.owner === owner) return;
    this.owner = owner;
    this.noteListRefresh.clear();
    this.generation += 1;
    for (const entry of this.entries.values()) {
      entry.closed = true;
      this.clearRefreshTimer(entry);
      entry.stopHead?.();
      entry.state = initialState();
      this.emit(entry);
      entry.listeners.clear();
    }
    this.entries.clear();
    this.options.observer.setOwner(owner);
  }

  setOnline(online: boolean): void {
    if (this.disposed || this.online === online) return;
    this.online = online;
    this.options.observer.setOnline(online);
    this.restart();
  }

  /** Nobody at the screen: automatic sweeps and failure retries slow to one per idleRefreshIntervalMs. */
  setAttended(attended: boolean): void {
    if (this.disposed || this.attended === attended) return;
    this.attended = attended;
    this.options.observer.setAttended(attended);
    for (const entry of this.entries.values()) this.scheduleRefresh(entry);
  }

  setVisible(visible: boolean): void {
    if (this.disposed || this.visible === visible) return;
    this.visible = visible;
    this.options.observer.setVisible(visible);
    this.restart();
  }

  async read(collection: string, options?: { allowIncompleteCache?: boolean }): Promise<CollectionState> {
    const entry = this.entry(collection);
    const generation = this.generation;
    const opening = !entry.loaded;
    await this.load(entry, generation);
    this.assertCurrent(entry, generation);
    if (!entry.cursor?.initialized && this.online && this.visible) {
      entry.sweepDue = true;
      return this.requestRefresh(collection, true, opening);
    }
    if (!options?.allowIncompleteCache) this.requireAvailableCache(entry);
    return copy(entry.state);
  }

  watch(collection: string, listener: Listener): () => void {
    const entry = this.entry(collection);
    const subscription: Listener = state => listener(state);
    entry.listeners.add(subscription);
    entry.sweepDue = true;
    this.notify(subscription, entry.state);
    this.startHead(entry);
    const generation = this.generation;
    const opening = !entry.loaded;
    this.background(this.load(entry, generation).then(() => {
      this.assertCurrent(entry, generation);
      if (!entry.listeners.size) return;
      if (this.cannotReadNow(entry)) return;
      // Every opening of a list asks again while legacy writers share the collection: their
      // writes never move the head, so an unchanged head proves nothing about them.
      else if (entry.listeners.size && (this.needsRefresh(entry) || entry.legacyOpen)) {
        return this.requestRefresh(collection, false, opening).then(() => undefined);
      }
    }), entry, generation);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.listeners.delete(subscription);
      if (!entry.listeners.size) {
        this.clearRefreshTimer(entry);
        entry.stopHead?.();
        entry.stopHead = null;
      }
    };
  }

  /**
   * READ-ONLY LOOKS FOR A LIST WHOSE CACHE DOES NOT ANSWER (BUG-20260927-engine-open-hangs-on-silent-device-storage).
   * Neither persists nor moves a cursor: the rows are only for showing while the list's own
   * storage is silent, and the next answer from that storage replaces them.
   */
  async peekCached(collection: string): Promise<ResourceSnapshot[]> {
    const owner = this.requireOwner();
    const snapshots = await this.options.snapshots.list(owner, collection);
    if (this.owner !== owner) throw failure(READER_CHANGED, 'inactive');
    this.validateSnapshots({ owner, collection }, snapshots);
    return copy(snapshots);
  }

  async knownVersion(collection: string): Promise<number> {
    const owner = this.requireOwner(), generation = this.generation;
    const cursor = await this.options.cursors.read(owner, collection);
    if (this.owner !== owner || this.generation !== generation) throw failure(READER_CHANGED, 'inactive');
    return Math.max(cursor?.version ?? 0, this.observedVersion(collection));
  }

  observedVersion(collection: string): number {
    const entry = this.entries.get(collection);
    return Math.max(entry?.state.version ?? 0, entry?.headVersion ?? 0);
  }

  /** A caller read these confirmed rows together without consuming the collection feed. */
  publishConfirmedRows(snapshots: readonly ResourceSnapshot[],
    acceptsOtherRows?: (rows: readonly ResourceSnapshot[]) => boolean): boolean {
    const first = snapshots[0];
    if (!first) return false;
    const entry = this.entries.get(first.resource.collection);
    if (!entry?.loaded || !entry.listeners.size) return true;
    this.validateSnapshots(entry, snapshots);
    const compared = snapshots.map(snapshot => ({ snapshot, shown: entry.state.snapshots.find(row => row.resource.id === snapshot.resource.id) }));
    // Updating half a move would mix versions. An unversioned absence also needs the collection feed.
    if (compared.some(({ snapshot, shown }) => (shown?.value === null && !shown.metadata) || !canReplaceSnapshot(shown, snapshot))) return false;
    if (acceptsOtherRows) {
      const replaced = new Set(snapshots.map(snapshot => snapshot.resource.id));
      if (!acceptsOtherRows(entry.state.snapshots.filter(row => !replaced.has(row.resource.id)))) return false;
    }
    const changed = compared.filter(({ snapshot, shown }) => storesNewCopy(shown, snapshot)).map(({ snapshot }) => snapshot);
    if (changed.length) this.publishPage(entry, changed);
    return true;
  }

  /** Publish already persisted acknowledgements without spending a network read. */
  async reloadCached(collection: string): Promise<void> {
    this.requireOwner();
    const entry = this.entries.get(collection);
    if (entry) {
      const generation = this.generation;
      await this.load(entry, generation); this.assertCurrent(entry, generation);
      await this.reloadRows(entry, generation);
    }
  }

  /** Returning to a tab rereads only lists that are still on screen; this does no network work. */
  async reloadWatchedCaches(): Promise<void> {
    this.requireOwner();
    const generation = this.generation;
    await Promise.all([...this.entries.values()].filter(entry => entry.listeners.size > 0).map(async entry => {
      try { await this.reloadCached(entry.collection); }
      catch (error) {
        // A visibility/account transition supersedes this local read just like a background read.
        if (error instanceof Error && error.name === 'AbortError' && !this.current(entry, generation)) return;
        throw error;
      }
    }));
  }

  /** `complete` is said only of a copy that has followed every change made while its pages were read. */
  async peekRemote(collection: string): Promise<{ snapshots: ResourceSnapshot[]; version: number; complete: boolean }> {
    const owner = this.requireOwner();
    if (!this.online || !this.visible) throw failure('The server cannot be asked right now', 'unavailable');
    const scope = { owner, collection }, snapshots: ResourceSnapshot[] = [], cursors = new Set<string>();
    let cursor: string | undefined, anchor: number | undefined, version = 0;
    for (let pageNumber = 0; pageNumber < this.maxPages; pageNumber += 1) {
      const page = await this.options.transport.list(owner, collection, { limit: this.pageSize, ...(cursor === undefined ? {} : { cursor }) });
      if (this.owner !== owner) throw failure(READER_CHANGED, 'inactive');
      this.validatePage(scope, page, cursor, cursors);
      snapshots.push(...page.snapshots);
      version = Math.max(version, page.version);
      anchor ??= page.version;
      if (page.nextCursor === null) return version === anchor ? { snapshots, version, complete: true } : this.peekChanges(scope, snapshots, anchor, version);
      cursor = page.nextCursor;
      cursors.add(cursor);
    }
    throw failure('Collection pagination exceeded its request budget');
  }

  /** The list moved while its pages were read: put the changes since the first page over the rows. */
  private async peekChanges(scope: Pick<CollectionEntry, 'owner' | 'collection'>, listed: readonly ResourceSnapshot[], anchor: number,
    version: number): Promise<{ snapshots: ResourceSnapshot[]; version: number; complete: boolean }> {
    const rows = new Map(listed.map(snapshot => [snapshot.resource.id, snapshot]));
    let after = anchor, minimumVersion = version;
    for (let pageNumber = 0; pageNumber < this.maxPages; pageNumber += 1) {
      // A feed that does not answer takes no row away from the person: they stay, as a copy that may miss some.
      const page = await this.options.transport.changes(scope.owner, scope.collection, after, { limit: this.pageSize }).catch(() => null);
      if (this.owner !== scope.owner) throw failure(READER_CHANGED, 'inactive');
      if (!page) break;
      this.validateChanges(scope, page, after, minimumVersion);
      if (page.resetRequired) break;
      for (const snapshot of page.snapshots) if (canReplaceSnapshot(rows.get(snapshot.resource.id), snapshot)) rows.set(snapshot.resource.id, snapshot);
      after = page.cursor;
      minimumVersion = page.version;
      if (!page.hasMore) return { snapshots: [...rows.values()], version: after, complete: true };
    }
    // The rows are still worth reading; only the claim that there are no others is dropped.
    return { snapshots: [...rows.values()], version: after, complete: false };
  }

  refresh(collection: string): Promise<CollectionState> {
    this.entry(collection).sweepDue = true;
    return this.requestRefresh(collection, true);
  }

  async refreshAfterNoteSave(delivery: Promise<void>): Promise<void> {
    const entry = this.entries.get('studyNotes'), generation = this.generation;
    if (!entry?.listeners.size || !this.online || !this.visible) return;
    if (!await this.noteListRefresh.afterBurst(entry.collection, delivery, true)) return;
    if (!this.current(entry, generation) || !entry.listeners.size || !this.online || !this.visible) return;
    // Live notifications can precede the HTTP reply. Catch up on known versions
    // without waiting for the extra probe, which may itself stall.
    this.followHead(entry, generation);
    await this.options.observer.refresh(collectionHeadRef(entry.owner, entry.collection));
  }

  private requestRefresh(collection: string, explicit: boolean, reuseOpeningCache = false): Promise<CollectionState> {
    const entry = this.entry(collection);
    const generation = this.generation;
    if (entry.inFlight?.generation === generation) {
      // An explicit caller may join a watch's request and owns its completion.
      entry.inFlight.explicit ||= explicit;
      return entry.inFlight.promise.then(copy);
    }
    if (!explicit && entry.refreshFailures > 0 && this.refreshDelay(entry) > 0) {
      this.scheduleRefresh(entry);
      return Promise.resolve(copy(entry.state));
    }
    this.clearRefreshTimer(entry);
    const operation = this.synchronize(entry, generation, reuseOpeningCache);
    const promise = operation.then(answer => answer.state);
    entry.inFlight = { generation, promise, explicit };
    const finish = (outcome: 'server' | 'skipped' | 'failed', error?: unknown) => {
      if (entry.inFlight?.promise === promise) entry.inFlight = null;
      if (this.disposed || entry.closed || entry.owner !== this.owner) return;
      if (outcome === 'server' && this.current(entry, generation)) {
        entry.refreshFailures = 0;
        entry.failedAt = null;
        entry.lastSuccessfulGeneration = generation;
      } else if (outcome === 'failed' && !(error instanceof Error && error.name === 'AbortError')
        && generation >= entry.lastSuccessfulGeneration) {
        // Reachability may already have restarted the reader before this rejection arrived.
        entry.refreshFailures += 1;
        entry.failedAt = Date.now();
      }
      this.scheduleRefresh(entry);
    };
    void operation.then(answer => {
      finish(answer.fromServer ? 'server' : 'skipped');
      if (answer.fromServer) this.followHead(entry, generation);
    }, error => finish('failed', error));
    return promise.then(copy);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.noteListRefresh.clear();
    this.generation += 1;
    for (const entry of this.entries.values()) {
      entry.closed = true;
      this.clearRefreshTimer(entry);
      entry.stopHead?.();
      entry.listeners.clear();
    }
    this.entries.clear();
  }

  private entry(collection: string): CollectionEntry {
    if (this.disposed) throw failure('Collection reader has been disposed', 'inactive');
    if (!this.owner) throw failure('Authentication required', 'unauthenticated');
    collectionHeadRef(this.owner, collection);
    let entry = this.entries.get(collection);
    if (!entry) {
      entry = { owner: this.owner, collection, state: initialState(), cursor: undefined, loaded: false,
        loading: null, inFlight: null, listeners: new Set(), stopHead: null, head: null, headVersion: null, closed: false,
        legacyOpen: false, asked: false, sweepDue: true, sweptAt: null, refreshTimer: null, refreshFailures: 0, lastSuccessfulGeneration: -1, failedAt: null };
      this.entries.set(collection, entry);
    }
    return entry;
  }

  private async load(entry: CollectionEntry, generation: number, force = false): Promise<void> {
    if (entry.loaded && !force) return;
    if (entry.loading?.generation === generation) return entry.loading.promise;
    const promise = (async () => {
      // Rows commit before their cursor. Reading the cursor first avoids
      // pairing an older row snapshot with a newer cross-tab cursor forever.
      const cursor = await this.options.cursors.read(entry.owner, entry.collection);
      this.assertCurrent(entry, generation);
      const snapshots = await this.options.snapshots.list(entry.owner, entry.collection);
      this.assertCurrent(entry, generation);
      this.validateSnapshots(entry, snapshots);
      if (cursor && (!Number.isSafeInteger(cursor.revision) || cursor.revision < 1 || typeof cursor.initialized !== 'boolean')) throw failure('Invalid cached collection cursor');
      if (cursor) feedVersion(cursor.version);
      entry.cursor = cursor;
      entry.loaded = true;
      entry.state = { ...entry.state, snapshots: copy(snapshots), complete: cursor?.initialized ?? false,
        version: cursor?.version ?? 0, freshness: snapshots.length || cursor?.initialized ? 'cache' : 'unknown' };
      this.emit(entry);
    })();
    entry.loading = { generation, promise };
    try { await promise; } finally { if (entry.loading?.promise === promise) entry.loading = null; }
  }

  /**
   * No request while offline or hidden. A hidden page is not a failure: the reader sleeps on
   * purpose and restarts watched lists once shown. Only "offline with nothing stored" is a state
   * the person has to be told about.
   */
  private cannotReadNow(entry: CollectionEntry): boolean {
    if (!this.online) this.requireAvailableCache(entry);
    return !this.online || !this.visible;
  }

  private async synchronize(entry: CollectionEntry, generation: number, reuseOpeningCache: boolean): Promise<{ state: CollectionState; fromServer: boolean }> {
    try {
      await this.load(entry, generation, !reuseOpeningCache);
      this.assertCurrent(entry, generation);
      if (this.cannotReadNow(entry)) return { state: copy(entry.state), fromServer: false };
      entry.state = { ...entry.state, checking: true, freshness: entry.state.snapshots.length || entry.state.complete ? 'cache' : 'unknown', error: null, errorCode: undefined };
      this.emit(entry);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await this.advance(entry, generation);
          await this.reloadRows(entry, generation);
          this.assertCurrent(entry, generation);
          entry.asked = true;
          entry.state = { ...entry.state, complete: true, freshness: 'server', checking: false, version: entry.cursor!.version, error: null, errorCode: undefined, failingSince: undefined };
          if (entry.headVersion !== null && entry.headVersion > entry.state.version) entry.state.freshness = 'cache';
          this.emit(entry);
          return { state: copy(entry.state), fromServer: true };
        } catch (error) {
          if (errorCode(error) !== 'cursor-changed' || attempt === 2) throw error;
          await this.load(entry, generation, true);
        }
      }
      throw failure('Collection cursor kept changing', 'cursor-changed');
    } catch (error) {
      if (this.current(entry, generation)) {
        if (error instanceof Error && error.name === 'AbortError') {
          entry.state = { ...entry.state, checking: false };
          this.emit(entry);
        } else this.report(entry, error);
      }
      throw error;
    }
  }

  private async advance(entry: CollectionEntry, generation: number): Promise<void> {
    if (!entry.cursor?.initialized) return this.hydrate(entry, generation);
    // A complete mixed-mode listing already catches the feed up from its page anchor.
    // Reading the same feed before it adds cost but cannot prove legacy freshness.
    if (entry.legacyOpen && entry.sweepDue) return this.hydrate(entry, generation);
    try { await this.changes(entry, generation, entry.cursor.version, true); }
    catch (error) {
      if (errorCode(error) !== 'feed-reset') throw error;
      return this.hydrate(entry, generation);
    }
    // MIXED MODE. Between "the engine serves this collection" and "legacy writers are closed"
    // (activation.ts) bundles that have not updated still write the legacy way, and a legacy
    // write raises no feed event: the feed just said "nothing changed" about a collection in
    // which a council may have been edited or deleted. The whole list is the only witness, and
    // reconcileAbsence turns an unversioned row that vanished into a confirmed absence.
    // The listing is owed only when a sweep is due (sweepDue); an engine write in between is read
    // from the feed above. It lasts only while the server says so.
    if (entry.legacyOpen && entry.sweepDue) await this.hydrate(entry, generation);
    // CLOSED. A legacy write made shortly before closure raised no feed event, and a device that
    // never swept after it would miss it for as long as its cursor stays valid. One complete
    // listing per device after closure, remembered in the cursor, closes that window. A feed
    // answer saying the collection is open clears the mark at once (changes), and every listing
    // starts without it, so a later closure lists once more even if no sweep ran in between.
    else if (!entry.legacyOpen && !entry.cursor?.listedWhileClosed) await this.hydrate(entry, generation);
  }

  private async hydrate(entry: CollectionEntry, generation: number): Promise<void> {
    // Only rows present before this read can be missing from its server view.
    // A different tab may confirm a new row after our final feed response.
    const candidates = copy(entry.state.snapshots);
    const cached = new Map(candidates.map(snapshot => [snapshot.resource.id, snapshot]));
    if (!entry.cursor || entry.cursor.initialized) {
      await this.commitCursor(entry, generation, { version: entry.cursor?.version ?? 0, initialized: false, listedWhileClosed: false });
    }
    // The listing counts as the post-closure one only if no page and no catch-up page said "open".
    const opened = { value: false };
    entry.state = { ...entry.state, complete: false };
    this.emit(entry);
    const seen = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    let anchor: number | undefined;
    let latestPageVersion = entry.cursor!.version;
    for (let pageNumber = 0; ; pageNumber += 1) {
      if (pageNumber >= this.maxPages) throw failure('Collection pagination exceeded its request budget');
      this.assertCurrent(entry, generation, true);
      const page = await this.options.transport.list(entry.owner, entry.collection, { limit: this.pageSize, ...(cursor === undefined ? {} : { cursor }) });
      this.assertCurrent(entry, generation, true);
      this.validatePage(entry, page, cursor, cursors);
      entry.legacyOpen = page.legacyOpen === true;
      opened.value ||= entry.legacyOpen;
      if (page.version < latestPageVersion) throw failure('Collection page moved backwards');
      anchor ??= page.version;
      latestPageVersion = page.version;
      const persisted = await this.persistPage(entry, generation, page.snapshots, cached);
      page.snapshots.forEach(snapshot => seen.add(snapshot.resource.id));
      if (persisted) this.publishPage(entry, persisted);
      else await this.reloadRows(entry, generation);
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
      cursors.add(cursor);
    }
    const version = await this.changes(entry, generation, anchor!, false, seen, latestPageVersion, opened);
    await this.reconcileAbsence(entry, generation, seen, candidates);
    await this.commitCursor(entry, generation, { version, initialized: true, listedWhileClosed: !opened.value });
    entry.sweepDue = false;
    entry.sweptAt = Date.now();
  }

  private async changes(entry: CollectionEntry, generation: number, after: number, commit: boolean,
    seen?: Set<string>, minimumVersion = after, opened?: { value: boolean }): Promise<number> {
    const cached = new Map(entry.state.snapshots.map(snapshot => [snapshot.resource.id, snapshot]));
    for (let pageNumber = 0; pageNumber < this.maxPages; pageNumber += 1) {
      this.assertCurrent(entry, generation, true);
      const page = await this.options.transport.changes(entry.owner, entry.collection, after, { limit: this.pageSize });
      this.assertCurrent(entry, generation, true);
      this.validateChanges(entry, page, after, minimumVersion);
      entry.legacyOpen = page.legacyOpen === true;
      if (opened) opened.value ||= entry.legacyOpen;
      // "Open" must reach the cursor before anything else can fail, or a mark kept on disk would
      // suppress the listing owed after a later re-closure.
      if (entry.legacyOpen && entry.cursor?.listedWhileClosed) {
        await this.commitCursor(entry, generation, { version: entry.cursor.version, initialized: entry.cursor.initialized, listedWhileClosed: false });
      }
      if (page.resetRequired) throw failure('Collection change history requires a full refresh', 'feed-reset');
      const stored = await this.persistPage(entry, generation, page.snapshots, cached);
      stored?.forEach(snapshot => cached.set(snapshot.resource.id, snapshot));
      page.snapshots.forEach(snapshot => seen?.add(snapshot.resource.id));
      if (commit) await this.commitCursor(entry, generation, { version: page.cursor, initialized: true });
      after = page.cursor;
      minimumVersion = page.version;
      if (!page.hasMore) return after;
    }
    throw failure('Collection changes exceeded their request budget');
  }

  private async persistPage(entry: CollectionEntry, generation: number, snapshots: ResourceSnapshot[],
    cached?: ReadonlyMap<string, ResourceSnapshot>): Promise<ResourceSnapshot[] | undefined> {
    this.validateSnapshots(entry, snapshots);
    if (!snapshots.length) return [];
    if (this.options.snapshots.putPage) {
      // A row already present in the confirmed cache needs no write lock when merely read again.
      const changed = cached ? snapshots.filter(snapshot => !equalValues(cached.get(snapshot.resource.id), snapshot)) : snapshots;
      if (!changed.length) return [];
      this.assertCurrent(entry, generation, true);
      const stored = await this.options.snapshots.putPage(entry.owner, changed);
      this.assertCurrent(entry, generation, true);
      return stored;
    }
    for (const snapshot of snapshots) {
      this.assertCurrent(entry, generation, true);
      const current = await this.options.snapshots.read(entry.owner, snapshot.resource);
      this.assertCurrent(entry, generation, true);
      if (storesNewCopy(current, snapshot)) await this.options.snapshots.put(entry.owner, copy(snapshot));
      this.assertCurrent(entry, generation, true);
    }
  }

  private async reconcileAbsence(entry: CollectionEntry, generation: number, seen: Set<string>, candidates: ResourceSnapshot[]): Promise<void> {
    const missing = candidates.filter(snapshot => !seen.has(snapshot.resource.id) && snapshot.value !== null);
    if (!missing.length) return;
    const cached = await this.options.snapshots.list(entry.owner, entry.collection);
    this.assertCurrent(entry, generation, true);
    this.validateSnapshots(entry, cached);
    const current = new Map(cached.map(snapshot => [snapshot.resource.id, snapshot]));
    for (const snapshot of missing) {
      if (!equalValues(snapshot, current.get(snapshot.resource.id))) continue;
      if (snapshot.metadata) throw failure('A versioned document is missing its deletion tombstone');
      await this.persistPage(entry, generation, [{ resource: snapshot.resource, value: null, metadata: null }]);
    }
  }

  /** Publish the committed page while the next one loads. The final read still reconciles other tabs. */
  private publishPage(entry: CollectionEntry, persisted: readonly ResourceSnapshot[]): void {
    if (!persisted.length) return;
    const rows = new Map(entry.state.snapshots.map(snapshot => [JSON.stringify(snapshot.resource.id), snapshot]));
    for (const snapshot of persisted) {
      const key = JSON.stringify(snapshot.resource.id);
      if (canReplaceSnapshot(rows.get(key), snapshot)) rows.set(key, snapshot);
    }
    entry.state = { ...entry.state, snapshots: [...rows.keys()].sort().map(key => rows.get(key)!) };
    this.emit(entry);
  }

  /** The one cursor writer: it carries listedWhileClosed forward unless the caller says otherwise. */
  private async commitCursor(entry: CollectionEntry, generation: number, next: Pick<CollectionCursor, 'version' | 'initialized' | 'listedWhileClosed'>): Promise<void> {
    this.assertCurrent(entry, generation, true);
    const listed = next.listedWhileClosed ?? entry.cursor?.listedWhileClosed === true;
    // Nothing new to remember writes nothing: the device already knows this far (owner, 2026-10-20).
    const known = entry.cursor;
    if (known && known.version === next.version && known.initialized === next.initialized && (known.listedWhileClosed === true) === listed) {
      entry.state = { ...entry.state, complete: known.initialized, version: known.version };
      return;
    }
    const committed = await this.options.cursors.put(entry.owner, entry.collection, entry.cursor,
      { version: next.version, initialized: next.initialized, ...(listed ? { listedWhileClosed: true } : {}) });
    this.assertCurrent(entry, generation, true);
    entry.cursor = committed;
    entry.state = { ...entry.state, complete: committed.initialized, version: committed.version };
  }

  private async reloadRows(entry: CollectionEntry, generation: number): Promise<void> {
    const snapshots = await this.options.snapshots.list(entry.owner, entry.collection);
    this.assertCurrent(entry, generation);
    this.validateSnapshots(entry, snapshots);
    entry.state = { ...entry.state, snapshots: copy(snapshots) };
    this.emit(entry);
  }

  private validateSnapshots(entry: Pick<CollectionEntry, 'owner' | 'collection'>, snapshots: readonly ResourceSnapshot[]): void {
    const policy = getResourcePolicy(entry.collection);
    const seen = new Set<string>();
    for (const snapshot of snapshots) {
      const resource = snapshot.resource;
      if (resource.collection !== entry.collection || !isValidIdentifier(resource.id) || seen.has(resource.id)
        || (policy.ownerField === 'id' && resource.id !== entry.owner)
        || (policy.ownerField !== 'id' && snapshot.value !== null && snapshot.value[policy.ownerField] !== entry.owner)) throw failure('Collection snapshot identity mismatch');
      seen.add(resource.id);
    }
  }

  private validatePage(entry: Pick<CollectionEntry, 'owner' | 'collection'>, page: CollectionPage, cursor: string | undefined, cursors: Set<string>): void {
    feedVersion(page.version);
    this.validateSnapshots(entry, page.snapshots);
    if (page.snapshots.length > this.pageSize) throw failure('Collection page exceeded its requested limit');
    let previous = cursor;
    for (const snapshot of page.snapshots) {
      if (previous !== undefined && compareIds(snapshot.resource.id, previous) <= 0) throw failure('Collection page did not advance');
      previous = snapshot.resource.id;
    }
    if (page.nextCursor !== null && (!isValidIdentifier(page.nextCursor) || cursors.has(page.nextCursor)
      || page.nextCursor !== previous || !page.snapshots.length)) throw failure('Invalid collection pagination cursor');
  }

  private validateChanges(entry: Pick<CollectionEntry, 'owner' | 'collection'>, page: CollectionChanges, after: number, minimumVersion: number): void {
    feedVersion(page.version); feedVersion(page.cursor);
    this.validateSnapshots(entry, page.snapshots);
    if (page.version < minimumVersion || page.cursor < after || page.cursor > page.version
      || page.snapshots.length > this.pageSize) throw failure('Collection change cursor moved backwards');
    if (page.resetRequired) return;
    if (page.hasMore !== (page.cursor < page.version) || (page.hasMore && page.cursor === after)
      || (page.cursor > after && page.snapshots.length === 0)) throw failure('Collection change page did not advance');
  }

  private startHead(entry: CollectionEntry): void {
    if (entry.stopHead || !entry.listeners.size || entry.closed) return;
    const stop = this.options.observer.watch(entry.owner, collectionHeadRef(entry.owner, entry.collection), head => {
      if (entry.closed || !entry.listeners.size || entry.owner !== this.owner || this.disposed) return;
      entry.head = head;
      try {
        if (head.snapshot && head.source) entry.headVersion = head.snapshot.value === null ? 0 : feedVersion(head.snapshot.value.version);
        entry.state = { ...entry.state, freshness: !entry.state.checking && !entry.state.error && head.readiness === 'server'
          && entry.state.complete && entry.headVersion !== null && entry.state.version >= entry.headVersion
          ? 'server' : entry.state.snapshots.length || entry.state.complete ? 'cache' : 'unknown' };
        this.emit(entry);
        this.followHead(entry, this.generation);
      } catch (error) { this.report(entry, error); }
    });
    if (entry.closed || !entry.listeners.size) stop();
    else entry.stopHead = stop;
  }

  /** Keep the latest version while the list projects local saves. Only automatic
   * catch-up waits (at most two seconds). Opening and explicit reads go through. */
  private followHead(entry: CollectionEntry, generation: number): void {
    if (this.current(entry, generation) && entry.loaded && entry.listeners.size && this.online && this.visible
      && !this.noteListRefresh.isWaiting(entry.collection) && this.needsRefresh(entry)) {
      this.background(this.requestRefresh(entry.collection, false), entry, generation);
    }
  }

  private needsRefresh(entry: CollectionEntry): boolean {
    // Once per reader the server is asked regardless of the head: only its answer says whether
    // legacy writers still share this collection, and a cache from an earlier session cannot.
    return !entry.asked || !entry.cursor?.initialized || (entry.headVersion !== null && entry.headVersion > entry.cursor.version);
  }

  private restart(): void {
    this.generation += 1;
    this.noteListRefresh.clear();
    for (const entry of this.entries.values()) {
      this.clearRefreshTimer(entry);
      entry.state = { ...entry.state, checking: false, freshness: entry.state.snapshots.length || entry.state.complete ? 'cache' : 'unknown' };
      entry.sweepDue = true;
      this.emit(entry);
      if (this.online && this.visible && entry.listeners.size) this.background(this.requestRefresh(entry.collection, false), entry, this.generation);
      // The new generation drops a device read still in flight; the device can always be read, so a
      // watched list starts it again — otherwise, offline, it waits on its placeholder for the network.
      else if (!entry.loaded && entry.listeners.size) this.background(this.load(entry, this.generation), entry, this.generation);
    }
  }

  private clearRefreshTimer(entry: CollectionEntry): void {
    if (entry.refreshTimer !== null) clearTimeout(entry.refreshTimer);
    entry.refreshTimer = null;
  }

  private scheduleRefresh(entry: CollectionEntry): void {
    this.clearRefreshTimer(entry);
    if (!this.current(entry, this.generation) || (!entry.legacyOpen && entry.refreshFailures === 0) || !this.online || !this.visible
      || !entry.listeners.size || entry.inFlight) return;
    const generation = this.generation;
    const delay = this.refreshDelay(entry);
    entry.refreshTimer = setTimeout(() => {
      entry.refreshTimer = null;
      if (this.current(entry, generation) && this.online && this.visible && entry.listeners.size) {
        entry.sweepDue = true;
        this.background(this.requestRefresh(entry.collection, false), entry, generation);
      }
    }, delay);
  }

  private refreshDelay(entry: CollectionEntry): number {
    // Both clocks are absolute — the last failure, the last full listing — so feed reads after every
    // autosave cannot keep pushing the sweep away, and a return to the screen runs an overdue retry now.
    const failing = entry.refreshFailures > 0;
    const interval = failing
      ? Math.min(Math.max(120_000, this.retryIntervalMs), this.retryIntervalMs * 2 ** Math.min(entry.refreshFailures, 16))
      : this.legacySweepIntervalMs;
    const now = Date.now();
    const since = (failing ? entry.failedAt : entry.sweptAt) ?? now;
    return Math.max(0, since + (this.attended ? interval : Math.max(interval, this.idleRefreshIntervalMs)) - now);
  }

  private requireAvailableCache(entry: CollectionEntry): void {
    if (!entry.state.complete && !entry.state.snapshots.length) throw failure('Collection cache is unavailable', COLLECTION_CACHE_UNAVAILABLE);
  }

  private requireOwner(): string {
    if (this.disposed) throw failure('Collection reader has been disposed', 'inactive');
    if (!this.owner) throw failure('Authentication required', 'unauthenticated');
    return this.owner;
  }

  private current(entry: CollectionEntry, generation: number): boolean {
    return !this.disposed && !entry.closed && entry.owner === this.owner && this.generation === generation;
  }

  private assertCurrent(entry: CollectionEntry, generation: number, network = false): void {
    if (!this.current(entry, generation) || (network && (!this.online || !this.visible
      || (!entry.listeners.size && !entry.inFlight?.explicit)))) {
      throw Object.assign(new Error(READER_CHANGED), { name: 'AbortError' });
    }
  }

  private background(operation: Promise<unknown>, entry: CollectionEntry, generation: number): void {
    void operation.catch(error => { if (this.current(entry, generation) && !(error instanceof Error && error.name === 'AbortError')) this.report(entry, error); });
  }

  private report(entry: CollectionEntry, error: unknown): void {
    const cacheUnavailable = errorCode(error) === COLLECTION_CACHE_UNAVAILABLE;
    entry.state = { ...entry.state, checking: false, freshness: entry.state.snapshots.length || entry.state.complete ? 'cache' : 'unknown',
      error: error instanceof Error ? error.message : 'Collection synchronization failed',
      errorCode: cacheUnavailable ? COLLECTION_CACHE_UNAVAILABLE : undefined,
      // Without a network nothing was asked, so there is no failure to count from.
      failingSince: cacheUnavailable ? entry.state.failingSince : entry.state.failingSince ?? Date.now() };
    this.emit(entry);
    // An offline list with no stored rows is incomplete, and the UI still says so.
    // The device cache was read successfully, so there is no storage fault to report.
    if (cacheUnavailable) return;
    try { this.options.onError?.(error, { collection: entry.collection }); } catch { /* Diagnostics never change the durable cursor. */ }
  }

  private emit(entry: CollectionEntry): void {
    for (const listener of entry.listeners) this.notify(listener, entry.state);
  }

  private notify(listener: Listener, state: CollectionState): void {
    try { listener(copy(state)); } catch { /* UI rendering never changes read progress. */ }
  }
}
