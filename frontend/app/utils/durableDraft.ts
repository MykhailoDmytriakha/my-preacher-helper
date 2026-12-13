import { newClientId } from '@/utils/clientId';
import { serializeContent } from '@/utils/contentFingerprint';
import { draftAddressKey, draftBelongsToOwner, isDraftAddress, readDraftAddress } from '@/utils/draftAddress';

/**
 * Durable drafts — the user's text must survive a closed tab, a crash, a reload
 * and a failed write.
 *
 * WHY THIS EXISTS. Editors keep the text the user is typing in React state and
 * persist it on a debounce. Everything typed between the last keystroke and the
 * debounce firing exists ONLY in memory, so it dies with the page. The study
 * note editor is the sharpest case: its autosave effect CANCELS the pending save
 * on cleanup (`studies/[id]/page.tsx:225-232`), so typing and navigating away
 * within 1.5s loses the text with no signal at all.
 *
 * A draft protects typing before a durable owner has captured it. Legacy writes
 * retire it after exact server acceptance; engine note writes can transfer that
 * exact payload to their canonical durable request. Historical unbound copies
 * have an unknown outcome and remain available for explicit recovery.
 *
 * This generalises the one-off backup the preparation editor already had
 * (`sermons/[id]/page.tsx:307-330`) and closes three holes it has:
 *   1. its key is `prep-draft-backup-<sermonId>` with NO uid, so on a shared
 *      computer the next account can read the previous account's text;
 *   2. it applies the local copy over remote silently ("local wins over stale
 *      remote"), so a draft left behind by a failed save keeps re-applying over
 *      genuinely newer text edited on another device;
 *   3. it is written only when a save is attempted, so text typed and never
 *      submitted is not backed up at all.
 *
 * Storage is localStorage, deliberately: it is synchronous, so a draft can be
 * written during `pagehide` when the page is already going away. IndexedDB is
 * async and is not reliably flushed at that moment.
 */

let draftIdentitySequence = 0;

/** One local copy. Storage time and the observed content-change time have different meanings. */
export interface DurableDraft<T> {
  value: T;
  savedAt: number;
  /** Local editor change, unchanged by debounce, departure, or canonical handoff. */
  editedAt?: number;
  /** Unique future note resource; present only while typing before its create. */
  creationTargetId?: string;
  /** Exact payload ownership; a different value always drops this binding. */
  captureToken?: string;
  /**
   * What `value` was built from, as the editor's own save compares it: the editor's baseline when this copy
   * was written. A copy is a frozen editor session, the words AND their base; restoring it resumes that session,
   * so the editor's ordinary save and stale-write check judge the old words against what they really replaced.
   * Supplied by the caller at every write of the copy; absent on copies written before it existed (unknown base).
   * Its shape is the caller's and nothing here validates it, so a reader checks it before use. Older builds ignore it.
   */
  base?: unknown;
}

/**
 * Drafts are scoped by owner AND document AND aggregate.
 *
 * - `uid` keeps one account's text out of the next account's editor on a shared
 *   computer (the mistake the preparation backup makes).
 * - `aggregate` keeps independently edited parts of the same document apart, so
 *   restoring an outline draft cannot resurrect stale preparation text.
 */
export function draftKey(uid: string, docId: string, aggregate: string, writerId?: string): string {
  return draftAddressKey({ owner: uid, documentId: docId, aggregate, writerId });
}

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    // Access itself throws in some privacy modes.
    return null;
  }
}

/**
 * WHETHER THIS DEVICE CAN KEEP DRAFTS AT ALL (BUG-20260815-durable-draft-fails-silently-when-storage-refuses).
 *
 * A refused save used to be silent, so every screen went on believing its safety net held. Which
 * drafts are owed a copy the browser refused is kept here, once for the whole app: the app-wide
 * DraftStorageNotice shows while any is owed, and a key leaves only when its own copy lands, the
 * draft is retired, or the very text that was refused is confirmed by the server — a small draft
 * that saves never hides another that did not, and a saved one never keeps the notice up.
 */
const refusedDraftKeys = new Map<string, { value: string; creationTargetId?: string; renewCapture?: boolean }>();
const draftStorageListeners = new Set<() => void>();

function recordDraftStorage(key: string, refused: false): void;
function recordDraftStorage(key: string, refused: true, value: unknown, creationTargetId?: string, renewCapture?: boolean): void;
function recordDraftStorage(key: string, refused: boolean, value?: unknown, creationTargetId?: string, renewCapture?: boolean): void {
  const before = refusedDraftKeys.has(key);
  if (refused) refusedDraftKeys.set(key, { value: serializeContent(value), creationTargetId, renewCapture }); else refusedDraftKeys.delete(key);
  // Told on every change of WHICH keys are owed, not only when the whole set empties or fills: a
  // listener asking for one owner sees its answer change while other owners' debts stay.
  if (before === refusedDraftKeys.has(key)) return;
  draftStorageListeners.forEach(listener => { try { listener(); } catch { /* a listener never breaks typing */ } });
}

// The global error screen can outlive the provider. Keep its SDK lookup, never a remembered
// account id. A failed backup from a previous sign-in must not block the next person's Retry.
let readDraftOwner: (() => string | undefined) | undefined;
export function bindDraftStorageOwner(read: () => string | undefined): void {
  readDraftOwner = read;
}

export function draftBackupBlocksReload(): boolean {
  return readDraftOwner ? isDraftStorageRefusedFor(readDraftOwner()) : isDraftStorageRefused();
}

export function isDraftStorageRefused(): boolean {
  return refusedDraftKeys.size > 0;
}

/**
 * Whether THIS account's text is owed a copy (BUG-20260928-draft-storage-notice-not-owner-scoped).
 * A draft key names its owner, so another account signed in to the same tab is not told about
 * text that is not theirs. Nobody signed in — nobody to tell.
 */
export function isDraftStorageRefusedFor(owner: string | null | undefined): boolean {
  if (!owner) return false;
  for (const key of refusedDraftKeys.keys()) if (draftBelongsToOwner(key, owner)) return true;
  return false;
}

export function subscribeDraftStorage(listener: () => void): () => void {
  draftStorageListeners.add(listener);
  return () => { draftStorageListeners.delete(listener); };
}

/**
 * Persist a draft and say whether it landed. Never throws: losing the safety net must not break
 * typing — but it must not go unnoticed either.
 *
 * OUT OF ROOM, NOTHING ELSE IS REMOVED (BUG-20260928-draft-eviction-drops-unseen-drafts). The
 * draft being written duplicates text still on an open screen; another stored draft may be the
 * only copy of text from an earlier session that nobody has seen since. Making room by deleting
 * it traded an original for a backup, silently. So a refused copy is reported instead: the
 * app-wide DraftStorageNotice tells the person before any text can be lost.
 */
export function saveDraft<T>(key: string, value: T, creationTargetId?: string, captureIdentity: boolean | 'renew' = false, editedAt?: number, base?: unknown, { requireBase = false } = {}): boolean {
  const renewCapture = captureIdentity === 'renew' || refusedDraftKeys.get(key)?.renewCapture === true;
  const store = storage();
  if (!store) {
    recordDraftStorage(key, true, value, creationTargetId, renewCapture);
    return false;
  }

  const previous = readDraft<T>(key);
  // A delayed backup/capture does not replace a strictly later known local edit.
  // Without explicit edit evidence the legacy write retains its existing behavior.
  if (Number.isFinite(editedAt) && Number.isFinite(previous?.editedAt) && previous!.editedAt! > editedAt!) return false;

  // An identity is minted as part of the ordinary value write, never by a later
  // metadata-only read/modify/write that could overwrite another tab's words.
  const sameLineage = previous?.creationTargetId === creationTargetId
    || (creationTargetId === undefined && Boolean(previous?.creationTargetId)
      && readDraftAddress(key)?.documentId === previous?.creationTargetId
      && readDraftAddress(key)?.aggregate === 'note');
  const sameValue = previous && serializeContent(previous.value) === serializeContent(value);
  const previousToken = typeof previous?.captureToken === 'string' && previous.captureToken ? previous.captureToken : undefined;
  const sameEdit = !Number.isFinite(editedAt) || previous?.editedAt === editedAt;
  const captureToken = !renewCapture && sameLineage && sameValue && sameEdit && previousToken ? previousToken
    : captureIdentity || renewCapture ? `${newClientId()}:${++draftIdentitySequence}` : undefined;
  // A capture refresh of the same payload is storage work, not another edit.
  const actionTime = Number.isFinite(editedAt) ? editedAt
    : sameLineage && sameValue && Number.isFinite(previous?.editedAt) ? previous?.editedAt : undefined;
  // The base is read by the caller at this write, beside the words it belongs to; it never changes the
  // payload identity above, which binds the words alone.
  const record = (kept: unknown) => JSON.stringify({ value, savedAt: Date.now(), ...(actionTime !== undefined ? { editedAt: actionTime } : {}), ...(creationTargetId ? { creationTargetId } : {}),
    ...(captureToken ? { captureToken } : {}), ...keptBase(kept) } satisfies DurableDraft<T>);

  // NO ROOM FOR THE BASE IS NOT NO ROOM FOR THE WORDS. The base can double a copy; a copy that does not fit with it is
  // kept as the words alone — the record a copy had before copies kept their base, which «Restore» asks about once —
  // rather than not at all. Only words that do not fit even alone are refused.
  const write = (payload: string) => { try { store.setItem(key, payload); return true; } catch { return false; } };
  const withBase = keptBase(base).base !== undefined;
  if (!write(record(base)) && !(withBase && !requireBase && write(record(undefined)))) {
    console.error('durableDraft: no room to persist', key);
    recordDraftStorage(key, true, value, creationTargetId, renewCapture);
    return false;
  }
  recordDraftStorage(key, false);
  return true;
}

/** The record's base field: present only when the writer read one. */
function keptBase(base: unknown): Pick<DurableDraft<unknown>, 'base'> {
  return base === undefined || base === null ? {} : { base };
}

/** Read a draft, or null when absent/unparsable. Never throws. */
export function readDraft<T>(key: string): DurableDraft<T> | null {
  const store = storage();
  if (!store) return null;

  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DurableDraft<T>;
    if (!parsed || typeof parsed !== 'object' || !('value' in parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface DraftCaptureEvent { key: string; value: unknown; editedAt?: number }
const captureListeners = new Set<(event: DraftCaptureEvent) => void>();

export function subscribeDraftCapture(listener: (event: DraftCaptureEvent) => void): () => void {
  captureListeners.add(listener);
  return () => { captureListeners.delete(listener); };
}

/** Strict reads distinguish absent copies from malformed or unavailable storage. */
export function readDraftsStrict(keys: readonly string[]): Map<string, DurableDraft<unknown>> | null {
  const store = storage();
  if (!store) return null;
  const records = new Map<string, DurableDraft<unknown>>();
  try {
    for (const key of new Set(keys)) {
      const raw = store.getItem(key);
      if (raw === null) continue;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !('value' in parsed)) return null;
      records.set(key, parsed as DurableDraft<unknown>);
    }
    return records;
  } catch { return null; }
}

export type DraftCaptureProof = string | DurableDraft<unknown>;

/** Older copies without a capture token require the whole original record. */
export function matchesDraftCapture(draft: DurableDraft<unknown> | undefined, proof: DraftCaptureProof): boolean {
  if (!draft) return false;
  return typeof proof === 'string' ? draft.captureToken === proof : serializeContent(draft) === serializeContent(proof);
}

/** Compare immediately before removal; a later payload never belongs to this capture. */
export function retireDraftCapture(key: string, proof: DraftCaptureProof, value: unknown): boolean {
  if (refusedDraftKeys.get(key)?.renewCapture) return false;
  const store = storage();
  if (!store) return false;
  try {
    const raw = store.getItem(key);
    if (!raw) return true;
    const current = JSON.parse(raw) as DurableDraft<unknown>;
    if (!matchesDraftCapture(current, proof)
      || serializeContent(current.value) !== serializeContent(value)) return false;
    store.removeItem(key);
    if (store.getItem(key) !== null) return false;
    clearDraftStorageRefusal(key, value);
    for (const listener of captureListeners) { try { listener({ key, value, ...(Number.isFinite(current.editedAt) ? { editedAt: current.editedAt } : {}) }); } catch { /* Typing stays independent. */ } }
    return true;
  } catch { return false; }
}

/** Remove the stored copy only; what the key is owed is decided by the caller. */
function removeStoredDraft(key: string): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    /* nothing to do */
  }
}

/** Drop a draft unconditionally (the user discarded it). Never throws. */
export function clearDraft(key: string): void {
  // A retired draft is no longer owed a copy.
  recordDraftStorage(key, false);
  removeStoredDraft(key);
}

/** The same value is durable elsewhere, so this address no longer owes a copy of it. */
export function clearDraftStorageRefusal(key: string, confirmed: unknown): void {
  if (refusedDraftKeys.get(key)?.value === serializeContent(confirmed)) recordDraftStorage(key, false);
}

/**
 * Drop a draft ONLY if it still holds exactly what was just confirmed saved.
 *
 * This is what makes two tabs on one document safe. Both tabs share the key, so
 * the later typist owns the stored draft. If tab A saves its text while the
 * stored draft already belongs to tab B, an unconditional clear would destroy
 * B's unsaved text — the very loss this module exists to prevent. Comparing
 * first means A's success only ever retires A's own draft.
 */
export function clearDraftIfMatches<T>(key: string, confirmed: T, expectedCopy?: DurableDraft<unknown>): void {
  // A superseded precreate value needs its exact stored envelope, including lineage.
  if (expectedCopy && serializeContent(readDraft<T>(key)) !== serializeContent(expectedCopy)) return;
  // The text whose copy was refused is on the server now: that copy is no longer owed.
  clearDraftStorageRefusal(key, confirmed);
  const stored = readDraft<T>(key);
  if (!stored) return;
  if (serializeContent(stored.value) !== serializeContent(confirmed)) return;
  // Only the confirmed copy goes. A newer text whose copy was refused is still owed one, and its
  // warning stays up until that very text is confirmed or discarded.
  removeStoredDraft(key);
}

/** Retire only a precreate lineage whose exact resource creation was confirmed. */
export function clearCreationDraft(key: string, creationTargetId: string): void {
  if (refusedDraftKeys.get(key)?.creationTargetId === creationTargetId) recordDraftStorage(key, false);
  const stored = readDraft<unknown>(key);
  if (stored?.creationTargetId === creationTargetId) removeStoredDraft(key);
}

/**
 * Carry a draft to a new address, leaving no window with no durable copy.
 *
 * WHY. A new note is written under the placeholder id "new", and the moment the
 * create returns a real id the placeholder record is retired. But the create
 * resolves OPTIMISTICALLY — it hands back a client-generated id without waiting
 * for the server (`useStudyNotes.ts` createNote) — so between "placeholder
 * cleared" and "the editor's next keystroke writes under the real id", the text
 * exists only in React state. A tab closed in that window, with the write later
 * refused, loses it: exactly the failure this module exists to prevent, moved one
 * step later.
 *
 * Copy FIRST, delete after, and never delete when there is nothing to carry — an
 * unconditional clear here would destroy a draft the destination already owns.
 */
export function moveDraft(fromKey: string, toKey: string, expectedCreationTargetId?: string): void {
  if (fromKey === toKey) return;
  // What the document is owed moves with it whether or not its stored copy can: the refused text
  // will be stored or confirmed under the new key, and only there can it settle the debt.
  const stored = readDraft<unknown>(fromKey);
  if (expectedCreationTargetId) {
    // The shared placeholder can already belong to the person's next new note.
    if (refusedDraftKeys.get(fromKey)?.creationTargetId === expectedCreationTargetId) carryRefusal(fromKey, toKey);
    if (stored?.creationTargetId !== expectedCreationTargetId) return;
  } else {
    carryRefusal(fromKey, toKey);
  }
  if (!stored) return;
  // Copied as it is, its base included, without settling anything: an older stored text landing under the
  // new key proves nothing about a newer text the browser refused there.
  if (!writeStoredDraft(toKey, stored)) return;
  // VERIFY THE COPY LANDED before the source goes: clearing it on faith would leave the text
  // with no durable copy at all, which is worse than not moving it.
  const carried = readDraft<unknown>(toKey);
  if (!carried || serializeContent(carried.value) !== serializeContent(stored.value)) return;
  removeStoredDraft(fromKey);
  // The carried text itself is now kept under the new key: a debt for exactly that text is settled.
  if (refusedDraftKeys.get(toKey)?.value === serializeContent(stored.value)) recordDraftStorage(toKey, false);
}

/** Write a stored record unchanged; says whether the browser kept it. Debts are not touched. */
function writeStoredDraft(key: string, stored: DurableDraft<unknown>): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(key, JSON.stringify(stored));
    return true;
  } catch {
    console.error('durableDraft: no room to carry', key);
    return false;
  }
}

/**
 * Move what a key is owed to the key its document now lives under. When the destination already
 * owes a text of its own, the two cannot share one key and neither may be dropped: the placeholder's
 * debt stays where it is, so the notice stays up — a warning too many is safe, one too few loses
 * text. (A created note always gets a fresh id today, so its destination owes nothing yet.)
 */
function carryRefusal(fromKey: string, toKey: string): void {
  const owed = refusedDraftKeys.get(fromKey);
  if (owed === undefined || refusedDraftKeys.has(toKey)) return;
  // One key's debt becomes another's: the notice does not change and nobody needs telling.
  refusedDraftKeys.delete(fromKey);
  refusedDraftKeys.set(toKey, owed);
}

/**
 * Which documents currently hold a stored record for `aggregate`, newest first.
 *
 * Needed because a screen can own MANY documents — the settings page lists every
 * plan template — so it cannot know on mount which one a refused edit belongs to.
 * Without discovery the choice was either one shared slot (two refusals overwrite
 * each other) or a key nobody can find again after a reload.
 */
export interface DurableDraftCopy<T> extends DurableDraft<T> {
  key: string;
  /** Exact stored envelope, before feature readers add presentation fields. */
  sourceRecord?: DurableDraft<unknown>;
}

/** All independently kept copies of this exact document part, including old unbound v1 records. */
export function findDraftCopies<T>(uid: string, docId: string, aggregate: string): DurableDraftCopy<T>[] {
  return listDraftKeys().flatMap(key => {
    const address = readDraftAddress(key);
    if (!address || address.owner !== uid || address.documentId !== docId || address.aggregate !== aggregate) return [];
    const stored = readDraft<T>(key);
    return stored ? [{ ...stored, key, sourceRecord: stored }] : [];
  }).sort(compareDraftCopies);
}

/** Same-device presentation order; a legacy storage timestamp never proves author intent. */
export function draftEditTime(record: Pick<DurableDraft<unknown>, 'savedAt' | 'editedAt'>): number {
  return Number.isFinite(record.editedAt) ? record.editedAt! : Number.isFinite(record.savedAt) ? record.savedAt : 0;
}

/** Equal/unknown edit times have a stable order that no later flush can change. */
export function compareDraftCopies(left: DurableDraftCopy<unknown>, right: DurableDraftCopy<unknown>): number {
  return draftEditTime(right) - draftEditTime(left) || left.key.localeCompare(right.key);
}

/** Epoch-based monotonic browser time; Date.now is only the compatibility fallback. */
export function nextDraftEditTime(previous = 0): number {
  const precise = typeof performance !== 'undefined' ? performance.timeOrigin + performance.now() : NaN;
  return Math.max(Number.isFinite(precise) ? precise : Date.now(), previous + 0.001);
}

/** Logical document discovery; the owning reader uses findDraftCopies for their actual addresses. */
export function findDraftDocIds(uid: string, aggregate: string): string[] {
  const records = listDraftKeys().flatMap(key => {
    const address = readDraftAddress(key);
    if (!address || address.owner !== uid || address.aggregate !== aggregate) return [];
    const stored = readDraft(key);
    return [{ documentId: address.documentId, editedAt: stored ? draftEditTime(stored) : 0 }];
  }).sort((left, right) => right.editedAt - left.editedAt);
  return [...new Set(records.map(record => record.documentId))];
}

/** All draft keys currently stored. Used for discovery and cleanup. */
export function listDraftKeys(store: Storage = storage() as Storage): string[] {
  if (!store) return [];
  const keys: string[] = [];
  try {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && isDraftAddress(key)) keys.push(key);
    }
  } catch {
    return [];
  }
  return keys;
}

/**
 * Remove every draft belonging to one owner.
 *
 * ⚠️ DELIBERATELY NOT WIRED TO LOGOUT, and it must not be. A draft IS unsaved
 * text, so clearing on logout destroys user data — including the ordinary case of
 * logging out and back in as the SAME account. This repo already learned that the
 * hard way with persisted paused mutations, where clearing on logout silently
 * dropped unsynced offline edits and had to be reverted (see BUGS.md,
 * cross-account persisted-cache entry: the fix is to SEPARATE by owner, not to
 * erase). Another account cannot read these drafts anyway — the key is scoped by
 * uid. Keep this for an explicit, user-initiated "discard my drafts" action.
 */
export function clearDraftsForOwner(uid: string): void {
  const store = storage();
  if (!store) return;
  const owned = listDraftKeys(store).filter((key) => draftBelongsToOwner(key, uid));
  owned.forEach((key) => {
    try {
      store.removeItem(key);
    } catch {
      /* keep going */
    }
  });
}
