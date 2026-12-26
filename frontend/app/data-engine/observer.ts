import { serverCopyIsNewer, type VersionedCopy } from '../utils/readFreshness';

import { hasStableResourceAddress, isStableResourceReplacement } from './stableResourceReplacement';

import type { EngineTransport, ResourceRef, ResourceSnapshot } from './types';

export interface Observation {
  snapshot: ResourceSnapshot | null;
  source: 'server' | 'cache' | null;
  /** A retained value is readable even when its present freshness is unknown. */
  readiness: 'unknown' | 'cache' | 'server';
  checking: boolean;
  error: boolean;
  /** A fresh origin read proved a replacement of this generation at a stable address. */
  replacedGeneration?: string;
}

export interface SnapshotEvent {
  snapshot: ResourceSnapshot;
  source: 'server' | 'cache';
}

export interface ObservationSource {
  /** The adapter must exclude snapshots containing unacknowledged local writes. */
  listen(
    owner: string,
    resource: ResourceRef,
    onSnapshot: (event: SnapshotEvent) => void,
    onError: () => void,
  ): () => void;
}

export interface ObserverTimers {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ResourceObserverOptions {
  source: ObservationSource;
  transport: Pick<EngineTransport, 'read'>;
  timers?: ObserverTimers;
  now?: () => number;
  silenceMs?: number;
  pollIntervalMs?: number;
  leaseMs?: number;
  maxBackoffMs?: number;
  /** Automatic checks while nobody is at the screen come at most this often. */
  idleLeaseMs?: number;
}

type Listener = (observation: Observation) => void;
interface Entry {
  owner: string;
  resource: ResourceRef;
  listeners: Set<Listener>;
  state: Observation;
  epoch: number;
  active: boolean;
  stop: (() => void) | null;
  timer: unknown;
  inFlight: Promise<void> | null;
  lastHttpAt: number | null;
  lastServerAt: number | null;
  healthy: boolean;
  failures: number;
  /** Server answers in a row this page could not accept (a copy recreated or removed there). */
  rejections: number;
  replacementHint?: string;
  replacementCheck?: 'reading' | 'queued';
  latestDuringReplacement?: ResourceSnapshot;
  latestHintedVersion?: ResourceSnapshot;
  /** HTTP checks in a row that stood in for a silent listener. */
  silentChecks: number;
  snapshotSequence: number;
  /** Owner changes and accepted server evidence retire failures from earlier epochs. */
  failureFenceEpoch: number;
  startedAt: number;
}

/** HTTP checks at the normal rate before a silent listener is checked less often: about one minute. */
const SILENT_QUICK_CHECKS = 4;

const emptyState = (): Observation => ({
  snapshot: null, source: null, readiness: 'unknown', checking: false, error: false,
});
const keyOf = (owner: string, resource: ResourceRef) => JSON.stringify([owner, resource.collection, resource.id]);

/**
 * One subscription and one bounded fallback loop per actively viewed document.
 * This layer publishes evidence; DataSession decides whether an editor may adopt it.
 * Authentication, browser lifecycle events and Firestore metadata belong in adapters.
 */
export class ResourceObserver {
  private readonly entries = new Map<string, Entry>();
  private readonly timers: ObserverTimers;
  private readonly now: () => number;
  private readonly silenceMs: number;
  private readonly pollIntervalMs: number;
  private readonly leaseMs: number;
  private readonly maxBackoffMs: number;
  private readonly idleLeaseMs: number;
  private owner: string | null = null;
  private online = true;
  private visible = true;
  /** Someone is at the screen. Visible is not enough: a forgotten tab is visible all night. */
  private attended = true;
  private disposed = false;

  constructor(private readonly options: ResourceObserverOptions) {
    this.timers = options.timers ?? {
      setTimeout: (callback, delay) => setTimeout(callback, delay),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    };
    this.now = options.now ?? Date.now;
    this.silenceMs = Math.max(1, options.silenceMs ?? 2_500);
    this.pollIntervalMs = Math.max(1, options.pollIntervalMs ?? 15_000);
    this.leaseMs = Math.max(this.pollIntervalMs, options.leaseMs ?? 120_000);
    this.maxBackoffMs = Math.max(this.pollIntervalMs, options.maxBackoffMs ?? 120_000);
    this.idleLeaseMs = Math.max(this.leaseMs, options.idleLeaseMs ?? 1_800_000);
  }

  watch(owner: string, resource: ResourceRef, listener: Listener, opening?: ResourceSnapshot): () => void {
    if (this.disposed) throw new Error('The resource observer has been disposed.');
    const key = keyOf(owner, resource);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        owner, resource: { ...resource }, listeners: new Set(), state: emptyState(),
        epoch: 0, active: false, stop: null, timer: null, inFlight: null,
        lastHttpAt: null, lastServerAt: null, healthy: false, failures: 0, rejections: 0, silentChecks: 0,
        snapshotSequence: 0, failureFenceEpoch: 0, startedAt: 0,
      };
      if (opening?.metadata && hasStableResourceAddress(resource) && keyOf(owner, opening.resource) === key) {
        entry.state = { ...entry.state, snapshot: opening, source: 'cache', readiness: 'cache' };
      }
      this.entries.set(key, entry);
    }
    // Each watch owns its reference even if callers reuse the same function.
    const subscription: Listener = (state) => listener(state);
    entry.listeners.add(subscription);
    subscription(entry.state);
    if (!entry.active) this.start(entry, false);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.listeners.delete(subscription);
      if (entry.listeners.size === 0) {
        this.stop(entry);
        this.entries.delete(key);
      }
    };
  }

  setOwner(owner: string | null): void {
    if (this.owner === owner || this.disposed) return;
    this.owner = owner;
    for (const entry of this.entries.values()) {
      this.stop(entry);
      entry.failureFenceEpoch = entry.epoch;
      // A component retained across sign-out must not retain another account's data.
      entry.state = emptyState();
      entry.lastHttpAt = null;
      entry.lastServerAt = null;
      entry.failures = 0;
      entry.rejections = 0;
      entry.silentChecks = 0;
      this.emit(entry);
      this.start(entry, false);
    }
  }

  setOnline(online: boolean): void {
    if (this.online === online || this.disposed) return;
    this.online = online;
    this.restart();
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible || this.disposed) return;
    this.visible = visible;
    this.restart();
  }

  /**
   * Nobody at the screen: automatic HTTP checks slow to one per idleLeaseMs — enough for a reader
   * who never touches the screen to learn of a silently dead listener, cheap for a tab forgotten
   * overnight. Back at the screen: whatever fell due meanwhile is asked at once. The listener and
   * the published freshness are left alone — slowing down is not news for the screen.
   */
  setAttended(attended: boolean): void {
    if (this.attended === attended || this.disposed) return;
    this.attended = attended;
    for (const entry of this.entries.values()) this.schedule(entry);
  }

  /** Explicit user refresh is immediate; automatic retries obey the polling budget. */
  refresh(resource: ResourceRef): Promise<void> {
    if (!this.owner) return Promise.resolve();
    const entry = this.entries.get(keyOf(this.owner, resource));
    return entry ? this.read(entry) : Promise.resolve();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.entries.values()) this.stop(entry);
    this.entries.clear();
  }

  private eligible(entry: Entry): boolean {
    return !this.disposed && this.owner === entry.owner && this.visible && entry.listeners.size > 0;
  }

  private restart(): void {
    for (const entry of this.entries.values()) {
      this.stop(entry);
      // A failure belongs to the check that produced it. After a pause (hidden tab, lost network) the next
      // observation must report its own failure (BUG-20261021-bible-marks-check-failed-line); offline nothing
      // is checked, and the app's offline line says why (BUG-20261117-preaching-screen-shows-sync-notice).
      // The copy and the failure count stay, so the retry deadline it earned survives the pause.
      entry.state = { ...entry.state, readiness: 'unknown', checking: false, error: false };
      this.emit(entry);
      this.start(entry, true);
    }
  }

  private stop(entry: Entry): void {
    entry.epoch += 1;
    entry.active = false;
    entry.healthy = false;
    entry.replacementHint = undefined;
    entry.replacementCheck = undefined;
    entry.latestDuringReplacement = undefined;
    entry.latestHintedVersion = undefined;
    entry.stop?.();
    entry.stop = null;
    this.clearTimer(entry);
    // The old request may finish; epoch fencing prevents it from publishing.
    entry.inFlight = null;
  }

  private start(entry: Entry, returning: boolean): void {
    if (!this.eligible(entry) || entry.active) return;
    entry.active = true;
    entry.startedAt = this.now();
    const epoch = entry.epoch;
    let lost = false;
    try {
      const stop = this.options.source.listen(entry.owner, entry.resource, (event) => {
        if (!entry.active || entry.epoch !== epoch) return;
        if (event.source === 'server' && this.online && isStableResourceReplacement(entry.state.snapshot, event.snapshot)) {
          const hint = event.snapshot.metadata!.generation;
          if (entry.replacementHint !== hint) {
            entry.replacementHint = hint;
            entry.latestHintedVersion = event.snapshot;
            if (entry.inFlight) {
              entry.replacementCheck = 'queued';
              entry.state = { ...entry.state, readiness: 'unknown' };
              this.emit(entry);
            } else void this.read(entry, true);
          } else if (entry.replacementCheck) this.retainDuringReplacement(entry, event);
          return;
        }
        if (entry.replacementCheck) {
          this.retainDuringReplacement(entry, event);
          return;
        }
        if (!this.accept(entry, event)) return;
        if (event.source === 'server') {
          entry.healthy = true;
          entry.failures = 0;
          entry.rejections = 0;
          entry.silentChecks = 0;
          entry.lastServerAt = this.now();
        }
        this.emit(entry);
        this.schedule(entry);
      }, () => {
        if (!entry.active || entry.epoch !== epoch) return;
        lost = true;
        this.listenerLost(entry);
        this.schedule(entry, true);
      });
      if (entry.active && entry.epoch === epoch) entry.stop = stop;
      else stop();
    } catch {
      lost = true;
      this.listenerLost(entry);
    }
    this.schedule(entry, returning || lost);
  }

  /**
   * The rules refuse a listener on every document that does not exist yet. With no document held here that refusal is
   * ordinary, and only the server's own read can fail (BUG-20261226-unmarked-book-says-check-failed). A document already
   * on screen that stops being readable is trouble: its access or the document itself is gone.
   */
  private listenerLost(entry: Entry): void {
    entry.healthy = false;
    entry.state = { ...entry.state, readiness: 'unknown', error: entry.state.error || Boolean(entry.state.snapshot?.value) };
    this.emit(entry);
  }

  private clearTimer(entry: Entry): void {
    if (entry.timer !== null) this.timers.clearTimeout(entry.timer);
    entry.timer = null;
  }

  private schedule(entry: Entry, immediate = false): void {
    this.clearTimer(entry);
    if (!this.online || !this.eligible(entry) || !entry.active || entry.inFlight) return;
    const now = this.now();
    // The first rejected answer is retried at the normal rate (a lagging replica right after a write);
    // each one after it doubles the wait, as a failure does. A silent listener is stood in for every
    // 15 s for its first minute, then less often until it speaks: an open page read each such document
    // about 240 times an hour (2026-10-19).
    const backoff = entry.failures + Math.max(0, entry.rejections - 1) + Math.max(0, entry.silentChecks - SILENT_QUICK_CHECKS);
    const retryDelay = Math.min(this.maxBackoffMs, this.pollIntervalMs * 2 ** Math.min(backoff, 16));
    let target = entry.healthy && entry.lastServerAt !== null && !immediate
      ? entry.lastServerAt + this.leaseMs
      : entry.lastHttpAt === null
        ? (immediate ? now : entry.startedAt + this.silenceMs)
        : Math.max(now, entry.lastHttpAt + retryDelay);
    if (!this.attended) target = Math.max(target, Math.max(entry.lastHttpAt ?? entry.startedAt, entry.lastServerAt ?? entry.startedAt) + this.idleLeaseMs);
    entry.timer = this.timers.setTimeout(() => {
      entry.timer = null;
      if (entry.healthy && entry.lastServerAt !== null && this.now() - entry.lastServerAt >= this.leaseMs) {
        // Silence alone does not mean the subscription failed. A successful probe renews
        // its lease; otherwise a quiet document would poll every 15 s forever afterwards.
        entry.state = { ...entry.state, readiness: 'unknown' };
        this.emit(entry);
      }
      void this.read(entry);
    }, Math.max(0, target - now));
  }

  private read(entry: Entry, fresh = false): Promise<void> {
    if (!this.online || !this.eligible(entry) || !entry.active) return Promise.resolve();
    if (entry.inFlight) return entry.inFlight;
    this.clearTimer(entry);
    const epoch = entry.epoch;
    const sequence = entry.snapshotSequence;
    entry.lastHttpAt = this.now();
    entry.replacementCheck = fresh ? 'reading' : undefined;
    entry.state = { ...entry.state, checking: true, ...(fresh && { readiness: 'unknown' as const }) };
    this.emit(entry);
    // Start in a microtask so even a synchronously throwing adapter is contained.
    const pending = Promise.resolve().then(() => {
      if (!this.online || !entry.active || entry.epoch !== epoch) return null;
      return fresh ? this.options.transport.read(entry.owner, entry.resource, { fresh: true })
        : this.options.transport.read(entry.owner, entry.resource);
    }).then(async (answer) => {
      const active = () => entry.active && entry.epoch === epoch;
      if (!answer || !active() || entry.replacementCheck === 'queued') return;
      // An absent or different-generation HTTP answer cannot outvote a later listener event.
      if (sequence !== entry.snapshotSequence && (!answer.metadata ||
        answer.metadata.generation !== entry.state.snapshot?.metadata?.generation)) return;
      let snapshot = answer;
      if (!fresh && isStableResourceReplacement(entry.state.snapshot, answer)) {
        entry.replacementCheck = 'reading';
        entry.replacementHint = answer.metadata?.generation;
        entry.state = { ...entry.state, readiness: 'unknown' };
        this.emit(entry);
        if (!active()) return;
        snapshot = await this.options.transport.read(entry.owner, entry.resource, { fresh: true });
        if (!active() || this.replacementQueued(entry) || sequence !== entry.snapshotSequence) return;
      }
      const held = [entry.latestDuringReplacement, entry.latestHintedVersion].find(candidate =>
        candidate && snapshot.metadata?.generation === candidate.metadata?.generation);
      if (snapshot.metadata && held?.metadata && held.metadata.revision > snapshot.metadata.revision
        && this.canReplace(snapshot, held)) snapshot = held;
      const replacedGeneration = isStableResourceReplacement(entry.state.snapshot, snapshot)
        ? entry.state.snapshot?.metadata?.generation : undefined;
      if (!this.accept(entry, { snapshot, source: 'server' }, replacedGeneration)) {
        // Rejected evidence cannot renew the lease. Fall back at the bounded retry rate,
        // rather than scheduling the already expired lease again with a zero delay — and slow
        // down when it repeats: a copy recreated or removed on the server stays unacceptable, and
        // asking every 15 s for as long as the page is open spent the read quota (2026-10-19).
        entry.healthy = false;
        entry.rejections += 1;
        return;
      }
      entry.lastServerAt = this.now();
      entry.failures = 0;
      entry.rejections = 0;
      if (!entry.healthy) entry.silentChecks += 1;
    }).catch((error) => {
      if (this.disposed || this.owner !== entry.owner || epoch < entry.failureFenceEpoch
        || this.entries.get(keyOf(entry.owner, entry.resource)) !== entry
        || (error instanceof Error && error.name === 'AbortError')) return;
      if (sequence !== entry.snapshotSequence && entry.healthy) return;
      // A synchronous reachability notification can retire the epoch before its read rejects.
      // Keep the real failure's retry cost, while fencing publication of the old request's state.
      entry.failures += 1;
      entry.healthy = false;
      if (entry.active && entry.epoch === epoch) entry.state = { ...entry.state, readiness: 'unknown', error: true };
      this.schedule(entry);
    }).finally(() => {
      if (!entry.active || entry.epoch !== epoch) return;
      entry.inFlight = null;
      if (entry.replacementCheck === 'queued') {
        void this.read(entry, true);
        return;
      }
      // A completed read can still leave the old generation in view. Let the next listener hint try again.
      entry.replacementHint = undefined;
      entry.replacementCheck = undefined;
      entry.latestDuringReplacement = undefined;
      entry.latestHintedVersion = undefined;
      entry.state = { ...entry.state, checking: false };
      this.emit(entry);
      this.schedule(entry);
    });
    entry.inFlight = pending;
    return pending;
  }

  private retainDuringReplacement(entry: Entry, event: SnapshotEvent): void {
    const snapshot = event.snapshot;
    if (event.source !== 'server' || !snapshot.metadata
      || keyOf(entry.owner, snapshot.resource) !== keyOf(entry.owner, entry.resource)) return;
    if (snapshot.metadata.generation === entry.replacementHint) {
      const hinted = entry.latestHintedVersion;
      if (!hinted || this.canReplace(hinted, snapshot)) entry.latestHintedVersion = snapshot;
      return;
    }
    const retained = entry.latestDuringReplacement ?? entry.state.snapshot;
    if (retained?.metadata?.generation === snapshot.metadata.generation
      && snapshot.metadata.revision > retained.metadata.revision && this.canReplace(retained, snapshot)) {
      entry.latestDuringReplacement = snapshot;
    }
  }

  private replacementQueued(entry: Entry): boolean {
    return entry.replacementCheck === 'queued';
  }

  private accept(entry: Entry, event: SnapshotEvent, replacedGeneration?: string): boolean {
    const incoming = event.snapshot;
    if (keyOf(entry.owner, incoming.resource) !== keyOf(entry.owner, entry.resource)) return false;
    // Cache absence is only absence of evidence, including a cached tombstone.
    if (event.source === 'cache' && incoming.value === null) return false;
    const current = entry.state.snapshot;
    if (current && event.source === 'cache' && entry.state.source === 'server') return false;
    if (current && !replacedGeneration && !this.canReplace(current, incoming)) return false;
    entry.snapshotSequence += 1;
    if (event.source === 'server') entry.failureFenceEpoch = entry.epoch;
    entry.state = {
      ...entry.state, snapshot: incoming, source: event.source,
      readiness: !this.online && event.source === 'server' ? 'unknown' : event.source, error: false,
      ...(replacedGeneration && { replacedGeneration }),
    };
    return true;
  }

  private canReplace(current: ResourceSnapshot, incoming: ResourceSnapshot): boolean {
    if (current.metadata) {
      if (!incoming.metadata) return false;
      if (incoming.metadata.generation !== current.metadata.generation) return false;
      if (incoming.metadata.revision < current.metadata.revision) return false;
      if (current.metadata.deleted && !incoming.metadata.deleted) return false;
    } else if (current.value && incoming.value && !incoming.metadata &&
      serverCopyIsNewer(current.value as VersionedCopy, incoming.value as VersionedCopy)) {
      return false;
    }
    return true;
  }

  private emit(entry: Entry): void {
    for (const listener of entry.listeners) listener(entry.state);
  }
}
