import { createHash } from 'node:crypto';

import { boundedActionTime, compareActionTime } from './actionClock';
import { isAuthoredStringList } from './authoredStringList';
import { equalValues, object } from './fieldValues';
import { hardQuestionListItemChanges } from './hardQuestionFieldAction';
import { mergeFields } from './protocol';
import { proofRevision } from './rowFieldAction';

import type { ActionTime } from './actionClock';
import type { DocumentFieldObservation, DocumentFieldStamp } from './documentFieldAction';
import type { ConflictDetail, DocumentData, EngineMetadata, FieldChange, FieldValue } from './types';

type Membership = { item: string; revision: number; time: ActionTime | null; operationId?: string; returned?: true };
export type MembershipConfirmation = Pick<Membership, 'item' | 'time'>;
type CarriedMembership = MembershipConfirmation & DocumentFieldStamp;
type ListReview = { carried: readonly CarriedMembership[]; confirmed: readonly string[]; confirmedOpening?: true };
type Proof = { floor: number; changes: Membership[] };
type MembershipWrite = { time: ActionTime | null; reaffirmed?: readonly MembershipConfirmation[]; carried?: readonly MembershipConfirmation[];
  /** The Save this one was made after on the same device: what that Save knew, this one knows too. */
  predecessorOperationId?: string };
type ListPlan = { value: FieldValue; reaffirmed: MembershipConfirmation[] }
  | { review: true; versions?: ConflictDetail['hardQuestionListVersions'] };

const MAX_MEMBERSHIPS = 64;
const digest = (item: string) => createHash('sha256').update(JSON.stringify(item)).digest('base64url');
const words = (field: FieldValue) => !field.exists ? [] : isAuthoredStringList(field.value) ? field.value : undefined;
const asField = (list: string[]): FieldValue => ({ exists: true, value: list });

function readMemberships(raw: unknown, revision: number): Proof {
  const proof = object(raw) ? raw.memberships : undefined;
  if (!object(proof) || !proofRevision(proof.floor) || proof.floor > revision || !Array.isArray(proof.changes)) {
    return { floor: revision, changes: [] };
  }
  const changes = proof.changes.slice(0, MAX_MEMBERSHIPS).flatMap(item => {
    if (!object(item) || typeof item.item !== 'string' || !/^[\w-]{43}$/.test(item.item)
      || !proofRevision(item.revision) || item.revision > revision) return [];
    const time = item.time === null ? null : boundedActionTime(item.time);
    return time === undefined ? [] : [{ item: item.item, revision: item.revision, time,
      ...(typeof item.operationId === 'string' && { operationId: item.operationId }),
      ...(item.returned === true && { returned: true as const }) }];
  });
  if (changes.length !== proof.changes.length || new Set(changes.map(entry => entry.item)).size !== changes.length) {
    return { floor: revision, changes: [] };
  }
  return { floor: proof.floor, changes };
}

function changesBetween(before: string[], after: string[]) {
  const opening = new Set(before), requested = new Set(after);
  return { opening, removes: before.filter(item => !requested.has(item)), adds: after.filter(item => !opening.has(item)) };
}

const keepsOrder = (before: string[], after: string[]) => equalValues(before.filter(item => after.includes(item)), after.filter(item => before.includes(item)));

export function planHardQuestionList(change: FieldChange, stored: FieldValue, raw: unknown, revision: number,
  action: DocumentFieldObservation<FieldValue> | undefined, review?: ListReview, keepsUnordered = false): ListPlan | undefined {
  const prior = words(change.before), requested = words(change.after), saved = words(stored);
  if (!prior || !requested || !saved || [prior, requested, saved].some(list => new Set(list).size !== list.length)) return;

  const savedItems = new Set(saved);
  const opening = new Set(prior);
  const requestedItems = new Set(requested);
  for (const item of review?.confirmed ?? []) {
    if (savedItems.has(item) !== requestedItems.has(item)) {
      if (requestedItems.has(item)) opening.delete(item);
      else opening.add(item);
    }
  }

  const { floor, changes } = readMemberships(raw, revision);
  const history = new Map(changes.map(entry => [entry.item, entry]));
  const { opening: originalItems, removes, adds } = changesBetween([...opening], requested);
  const carried = new Map(review?.carried.map(item => [item.item, item]));
  const reviewedOpening = new Set(review?.confirmedOpening ? review.confirmed : []);
  const rejected = new Set<string>();
  const uncertain: string[] = [];
  const reaffirmed: MembershipConfirmation[] = [];
  for (const item of [...removes, ...adds]) {
    const key = digest(item);
    const previous = history.get(key);
    const changesSaved = savedItems.has(item) === originalItems.has(item);
    if (!action) {
      if (changesSaved && previous?.returned) uncertain.push(item);
      continue;
    }
    const observed = !review || reviewedOpening.has(item) ? action : carried.get(key);
    if (!observed) {
      // Reconfirm the affected item after the explicitly chosen opening became stale.
      if (changesSaved) uncertain.push(item);
      continue;
    }
    const follows = previous ? observed.observedRevision >= previous.revision
      || (previous.operationId && observed.predecessorOperationId === previous.operationId)
      : observed.observedRevision >= floor || observed.observedRevision + 1 >= revision;
    const order = observed.time && previous?.time ? compareActionTime(observed.time, previous.time) : 0;
    if (!changesSaved) {
      // A later explicit action can agree with today's array and still outrank an earlier pending removal or addition.
      // In a list nobody is asked about, an action of unknown order does not take the item over: its own later removal would drop the other one.
      if (follows || order > 0 || (!order && !keepsUnordered)) reaffirmed.push({ item: key, time: follows || order > 0 ? observed.time : null });
    } else if (!follows) {
      if (!order) uncertain.push(item);
      else if (order < 0) rejected.add(item);
    }
  }
  /** The saved list with what this edit took out and put in, each item where the saved list has it. */
  const intoSaved = (discard: ReadonlySet<string>): FieldValue => {
    const dropped = new Set(removes.filter(item => !discard.has(item)));
    const items = [...saved.filter(item => !dropped.has(item)), ...adds.filter(item => !savedItems.has(item) && !discard.has(item))];
    return items.length ? asField(items) : { exists: false };
  };
  // A list nobody is asked about: an item whose last action is not known stays.
  if (keepsUnordered) return { value: intoSaved(new Set([...rejected, ...uncertain.filter(item => originalItems.has(item))])), reaffirmed } as const;
  if (!action && !uncertain.length) return;

  const project = (discard: ReadonlySet<string>): FieldValue | undefined => {
    // A rejected removal becomes an addition on the saved side of the three-way comparison.
    const basis = [...opening].filter(item => !discard.has(item));
    const mine = requested.filter(item => originalItems.has(item) || !discard.has(item));
    const merged = mergeFields(asField(basis), asField(mine), asField(saved), change.path);
    // The same places put in on two devices in another order are no dispute. A list this edit itself rearranged is.
    if (merged.conflicts.length) return action && !review && keepsOrder(prior, requested) ? intoSaved(discard) : undefined;
    return Array.isArray(merged.value.value) && merged.value.value.length ? merged.value : { exists: false };
  };
  const value = project(rejected);
  if (!value) return { review: true } as const;
  if (uncertain.length) {
    const keep = project(new Set([...rejected, ...uncertain]));
    return { review: true, ...(keep && { versions: { local: value, remote: keep, undecided: uncertain } }) } as const;
  }
  return { value, reaffirmed } as const;
}

const MAX_ROWS = 24;
type RowList = { id: string; born?: string; before: FieldValue; after: FieldValue; write?: MembershipWrite };

/**
 * The lists that rows of a document hold, one record per row. `<key>Since` names the revision from which every change of these lists is on record,
 * so a row without a record is a row nobody touched since then. Before that, and for a document this server has not written yet, nothing is claimed.
 */
export function readRowLists(raw: unknown, key: string, revision: number) {
  const data = object(raw) ? raw : {}, stored = data[key], since = data[`${key}Since`];
  const rows: DocumentData[] = Array.isArray(stored) ? stored.slice(0, MAX_ROWS).filter(object) : [];
  const floor = proofRevision(since) && since <= revision ? since : revision;
  const known = (id: string, born?: string) => rows.find(row => row.id === id && (born === undefined || row.born === born));
  return { floor, known, of: (id: string, born?: string): DocumentData => known(id, born) ?? { memberships: { floor, changes: [] } } };
}

export function nextRowLists(metadata: EngineMetadata, raw: unknown, key: string, previousRevision: number, lists: readonly RowList[]): EngineMetadata {
  const earlier = readRowLists(raw, key, previousRevision);
  if (!lists.length && !(object(raw) && raw[`${key}Since`])) return metadata;
  const rows = lists.flatMap(({ id, born, before, after, write }) => {
    const prior = earlier.known(id, born), changed = write || !equalValues(before, after);
    if (!prior && !changed) return [];
    const memberships = nextHardQuestionListMemberships(earlier.of(id, born), before, after, metadata.revision, previousRevision, metadata.operationId, write ?? { time: null });
    return memberships ? [{ id, ...(born !== undefined && { born }), memberships, changed: changed ? metadata.revision : Number(prior?.changed ?? previousRevision) }] : [];
  }).sort((first, second) => second.changed - first.changed);
  const since = Math.max(earlier.floor, rows[MAX_ROWS]?.changed ?? 0), kept = rows.slice(0, MAX_ROWS);
  return { ...metadata, ...(kept.length > 0 && { [key]: kept }), [`${key}Since`]: since };
}

export function hasUnseenQuestionListItems(items: readonly string[], raw: unknown, observedRevision: number, revision: number): boolean {
  if (!items.length) return false;
  const selected = new Set(items.map(digest));
  return readMemberships(raw, revision).changes.some(change => change.revision > observedRevision && selected.has(change.item));
}

export function confirmQuestionItems(raw: unknown, time: ActionTime | null): MembershipConfirmation[] {
  return isAuthoredStringList(raw) ? [...new Set(raw)].map(item => ({ item: digest(item), time })) : [];
}

export function compatibleQuestionConfirmations(items: unknown, action: DocumentFieldStamp, raw: unknown, revision: number) {
  const { floor, changes } = readMemberships(raw, revision);
  const existing = new Map(changes.map(entry => [entry.item, entry]));
  return confirmQuestionItems(items, action.time).filter(({ item }) => {
    const previous = existing.get(item);
    if (!previous) return action.observedRevision >= floor || action.observedRevision + 1 >= revision;
    return action.observedRevision >= previous.revision
      || Boolean(action.time && previous.time && compareActionTime(action.time, previous.time) > 0);
  });
}

export function readCarriedQuestionItems(raw: unknown, change: FieldChange, revision: number, serverMs: number): CarriedMembership[] {
  if (!object(raw) || !isAuthoredStringList(raw.items) || !proofRevision(raw.observedRevision) || raw.observedRevision > revision) return [];
  const time = raw.time === null ? null : boundedActionTime(raw.time);
  if (time === undefined || (time && (!Number.isFinite(serverMs) || time.earliestMs > serverMs + 5))) return [];
  const selected = hardQuestionListItemChanges(change.before, change.after);
  const observedRevision = raw.observedRevision;
  const predecessorOperationId = typeof raw.predecessorOperationId === 'string' ? raw.predecessorOperationId : undefined;
  return [...new Set(raw.items)].filter(item => selected.has(item)).map(item => ({ item: digest(item), time, observedRevision,
    ...(predecessorOperationId && { predecessorOperationId }) }));
}

export function nextHardQuestionListMemberships(raw: unknown, before: FieldValue, after: FieldValue, revision: number,
  previousRevision: number, operationId: string | undefined, { time, reaffirmed = [], carried = [], predecessorOperationId }: MembershipWrite) {
  const opening = words(before), saved = words(after);
  if (!opening || !saved) return;
  const previous = readMemberships(raw, previousRevision);
  const { removes, adds } = changesBetween(opening, saved);
  const earlier = new Map(previous.changes.map(entry => [entry.item, entry]));
  const changed = [...removes, ...adds].map(digest);
  const changedKeys = new Set(changed);
  const inherited = new Map(carried.map(entry => [entry.item, entry]));
  const fresh = [...changed.map(item => inherited.get(item) ?? { item, time }), ...reaffirmed.filter(entry => !changedKeys.has(entry.item))]
    .map(entry => ({ item: entry.item, time: entry.time, revision, ...(operationId && { operationId }),
      ...(earlier.get(entry.item) && (changedKeys.has(entry.item) || earlier.get(entry.item)?.returned) && { returned: true as const }) }));
  const updated = new Set(fresh.map(entry => entry.item));
  const combined = [...fresh, ...previous.changes.filter(entry => !updated.has(entry.item))
    .map(entry => operationId && predecessorOperationId && entry.operationId === predecessorOperationId ? { ...entry, operationId } : entry)];
  return { floor: Math.max(previous.floor, combined[MAX_MEMBERSHIPS]?.revision ?? 0),
    changes: combined.slice(0, MAX_MEMBERSHIPS) };
}
