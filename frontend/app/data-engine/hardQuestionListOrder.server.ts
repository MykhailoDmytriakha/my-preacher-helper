import { createHash } from 'node:crypto';

import { boundedActionTime, compareActionTime } from './actionClock';
import { isAuthoredStringList, singleStringListEdit } from './authoredStringList';
import { documentProofHeadroom } from './documentProofBudget.server';
import { equalValues, object } from './fieldValues';
import { hardQuestionListItemChanges } from './hardQuestionFieldAction';
import { mergeFields } from './protocol';
import { proofRevision } from './rowFieldAction';

import type { ActionTime } from './actionClock';
import type { DocumentFieldObservation, DocumentFieldStamp } from './documentFieldAction';
import type { ConflictDetail, DocumentData, EngineMetadata, FieldChange, FieldValue } from './types';

/** `replacedBy`: the action that took this item out put that one in its place. */
type Membership = { item: string; revision: number; time: ActionTime | null; operationId?: string; returned?: true; replacedBy?: string };
/** `contested`: nobody knows whether this action was before or after the last one, so nothing can be said to follow it. */
export type MembershipConfirmation = Pick<Membership, 'item' | 'time'> & { contested?: true };
type CarriedMembership = MembershipConfirmation & DocumentFieldStamp;
type ListReview = { carried: readonly CarriedMembership[]; confirmed: readonly string[]; confirmedOpening?: true };
/**
 * `floor`: every change after this revision is on record. A long Save can push its own items off the record: `writer` names it and the floor
 * without them, so that what the same person did next is not taken for an edit made blindly.
 */
type Proof = { floor: number; changes: Membership[]; writer?: { operationId: string; floor: number } };
type Replacement = { removed: string; added: string };
export type MembershipWrite = { time: ActionTime | null; reaffirmed?: readonly MembershipConfirmation[]; carried?: readonly MembershipConfirmation[]; replacement?: Replacement;
  /** Words that never got into the list: a later action had already written over the word they replaced. */
  settled?: readonly Membership[];
  /** The Save this one was made after on the same device: what that Save knew, this one knows too. */
  predecessorOperationId?: string };
/** An item one action put in and a later one left out. */
export type DiscardedItem = { item: string; actionTime: ActionTime; winnerActionTime: ActionTime };
type ListPlan = { value: FieldValue; reaffirmed: MembershipConfirmation[]; discarded: DiscardedItem[]; replacement?: Replacement; settled?: Membership[] }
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
      ...(item.returned === true && { returned: true as const }),
      ...(typeof item.replacedBy === 'string' && /^[\w-]{43}$/.test(item.replacedBy) && { replacedBy: item.replacedBy }) }];
  });
  if (changes.length !== proof.changes.length || new Set(changes.map(entry => entry.item)).size !== changes.length) {
    return { floor: revision, changes: [] };
  }
  const { writer } = proof;
  return { floor: proof.floor, changes, ...(object(writer) && typeof writer.operationId === 'string' && proofRevision(writer.floor) && writer.floor <= proof.floor
    && { writer: { operationId: writer.operationId, floor: writer.floor } }) };
}

/** Whether an action knew everything that is no longer on record. */
const followsFloor = ({ floor, writer }: Proof, action: Pick<DocumentFieldStamp, 'observedRevision' | 'predecessorOperationId'>) =>
  action.observedRevision >= (writer && writer.operationId === action.predecessorOperationId ? writer.floor : floor);

function changesBetween(before: string[], after: string[]) {
  const opening = new Set(before), requested = new Set(after);
  return { opening, removes: before.filter(item => !requested.has(item)), adds: after.filter(item => !opening.has(item)) };
}

/**
 * The last action about an item decides whether the list has it.
 * `keepsUnordered`: nobody is asked about this list, an item of unknown order stays.
 * `replaces`: the list is typed as a line, so one item taken out and one put in is a word written over another. Of two words written over the same
 * one only the later stays.
 */
export function planHardQuestionList(change: FieldChange, stored: FieldValue, raw: unknown, revision: number,
  action: DocumentFieldObservation<FieldValue> | undefined,
  { review, keepsUnordered = false, replaces = false }: { review?: ListReview; keepsUnordered?: boolean; replaces?: boolean } = {}): ListPlan | undefined {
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

  const record = readMemberships(raw, revision);
  const history = new Map(record.changes.map(entry => [entry.item, entry]));
  const { opening: originalItems, removes, adds } = changesBetween([...opening], requested);
  const carried = new Map(review?.carried.map(item => [item.item, item]));
  const reviewedOpening = new Set(review?.confirmedOpening ? review.confirmed : []);
  const rejected = new Set<string>(), outdated = new Set<string>();
  const uncertain: string[] = [];
  const discarded: DiscardedItem[] = [], settled: Membership[] = [];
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
      : followsFloor(record, observed);
    const order = observed.time && previous?.time ? compareActionTime(observed.time, previous.time) : 0;
    if (!changesSaved) {
      // A later explicit action can agree with today's array and still outrank an earlier pending removal or addition.
      // An action of unknown order does not take the item over: its own later removal would drop the other one.
      if (follows || order > 0) reaffirmed.push({ item: key, time: observed.time });
      else if (!order && !keepsUnordered) reaffirmed.push({ item: key, time: null, contested: true });
    } else if (!follows) {
      if (!order) uncertain.push(item);
      else if (order < 0) {
        rejected.add(item);
        if (!originalItems.has(item) && observed.time && previous?.time) discarded.push({ item, actionTime: observed.time, winnerActionTime: previous.time });
      }
    }
  }
  const written = replaces && action ? singleStringListEdit([...originalItems], requested) : undefined;
  const over = written?.removed === undefined ? undefined : history.get(digest(written.removed));
  if (written?.removed !== undefined && over && action) {
    const { removed, added } = written, adds = added !== undefined && !savedItems.has(added) && !rejected.has(added);
    const order = action.time && over.time ? compareActionTime(action.time, over.time) : 0;
    const follows = action.observedRevision >= over.revision || Boolean(over.operationId && over.operationId === action.predecessorOperationId);
    const other = saved.find(item => digest(item) === over.replacedBy && history.get(over.replacedBy)?.revision === over.revision);
    if (!follows && (order < 0 || (savedItems.has(removed) && rejected.has(removed)))) {
      if (adds) {
        rejected.add(added);
        // The next word typed over this one stands against the same later action.
        if (!savedItems.has(removed)) settled.push({ ...over, item: digest(added) });
        if (action.time && over.time) discarded.push({ item: added, actionTime: action.time, winnerActionTime: over.time });
      }
    } else if (!follows && !savedItems.has(removed) && other !== undefined && other !== added) {
      if (!order) uncertain.push(other);
      else {
        outdated.add(other);
        if (action.time && over.time) discarded.push({ item: other, actionTime: over.time, winnerActionTime: action.time });
      }
    } else if (!follows && !order && adds && !uncertain.includes(added)) uncertain.push(added);
  }
  const replacement = written?.removed !== undefined && written.added !== undefined
    ? { removed: digest(written.removed), added: digest(written.added) } : undefined;
  /** The saved list with what this edit took out and put in, each item where the saved list has it. */
  const intoSaved = (discard: ReadonlySet<string>): FieldValue => {
    const dropped = new Set(removes.filter(item => !discard.has(item)));
    const items = [...saved.filter(item => !dropped.has(item) && !outdated.has(item)), ...adds.filter(item => !savedItems.has(item) && !discard.has(item))];
    return items.length ? asField(items) : { exists: false };
  };
  // A list nobody is asked about: an item whose last action is not known stays.
  if (keepsUnordered) return { value: intoSaved(new Set([...rejected, ...uncertain.filter(item => originalItems.has(item))])), reaffirmed, discarded } as const;
  if (!action && !uncertain.length) return;

  const project = (discard: ReadonlySet<string>): FieldValue | undefined => {
    // A rejected removal becomes an addition on the saved side of the three-way comparison.
    // An item both devices took out is settled: it must not make what each put in look like a dispute.
    const basis = [...opening].filter(item => !discard.has(item) && (requestedItems.has(item) || savedItems.has(item)));
    const mine = requested.filter(item => originalItems.has(item) || !discard.has(item));
    const merged = mergeFields(asField(basis), asField(mine), asField(saved.filter(item => !outdated.has(item))), change.path);
    if (merged.conflicts.length) return;
    return Array.isArray(merged.value.value) && merged.value.value.length ? merged.value : { exists: false };
  };
  const value = project(rejected);
  if (!value) return { review: true } as const;
  if (uncertain.length) {
    const keep = project(new Set([...rejected, ...uncertain]));
    return { review: true, ...(keep && { versions: { local: value, remote: keep, undecided: uncertain } }) } as const;
  }
  return { value, reaffirmed, discarded, ...(replacement && { replacement }), ...(settled.length && { settled }) } as const;
}

const MAX_ROWS = 24;
/** `since`: this list is known to stand as it is from an earlier revision than the document can promise for all of them. */
type RowList = { id: string; born?: string; before: FieldValue; after: FieldValue; write?: MembershipWrite; since?: number };

/**
 * The lists that rows of a document hold, one record per row. `<key>Since` names the revision from which every change of these lists is on record,
 * so a row without a record is a row nobody touched since then. A document this server has not written yet claims nothing, unless the caller
 * knows since when the list is `untracked`: an action made on an earlier copy has an unknown order there, however exact its own time is.
 */
export function readRowLists(raw: unknown, key: string, revision: number, untracked = revision) {
  const data = object(raw) ? raw : {}, stored = data[key], since = data[`${key}Since`];
  const rows: DocumentData[] = Array.isArray(stored) ? stored.slice(0, MAX_ROWS).filter(object) : [];
  const floor = proofRevision(since) && since <= revision ? since : untracked;
  const known = (id: string, born?: string) => rows.find(row => row.id === id && (born === undefined || row.born === born));
  return { floor, known, of: (id: string, born?: string): DocumentData => known(id, born) ?? { memberships: { floor, changes: [] } } };
}

export function nextRowLists(metadata: EngineMetadata, document: DocumentData, raw: unknown, key: string, previousRevision: number, lists: readonly RowList[],
  untracked = previousRevision): EngineMetadata {
  const earlier = readRowLists(raw, key, previousRevision, untracked);
  if (!lists.length && !(object(raw) && raw[`${key}Since`])) return metadata;
  const first = !(object(raw) && proofRevision(raw[`${key}Since`]));
  const rows = lists.flatMap(({ id, born, before, after, write, since }) => {
    const prior = earlier.known(id, born), changed = write || !equalValues(before, after);
    const older: DocumentData | undefined = first && !prior && since !== undefined && since < earlier.floor ? { memberships: { floor: since, changes: [] } } : undefined;
    if (!prior && !changed) return older ? [{ id, ...(born !== undefined && { born }), memberships: older.memberships as Proof, changed: since! }] : [];
    const memberships = nextHardQuestionListMemberships(older ?? earlier.of(id, born), before, after, metadata.revision, previousRevision, metadata.operationId, write ?? { time: null });
    return memberships ? [{ id, ...(born !== undefined && { born }), memberships, changed: changed ? metadata.revision : Number(prior?.changed ?? previousRevision) }] : [];
  }).sort((first, second) => second.changed - first.changed);
  const since = Math.max(earlier.floor, rows[MAX_ROWS]?.changed ?? 0), kept = rows.slice(0, MAX_ROWS);
  const recorded = { ...metadata, ...(kept.length > 0 && { [key]: kept }), [`${key}Since`]: since };
  // Without room the record starts again from a later revision, and an action made before that has an unknown order.
  return documentProofHeadroom(document, recorded) >= 0 ? recorded : metadata;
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
  const record = readMemberships(raw, revision);
  const existing = new Map(record.changes.map(entry => [entry.item, entry]));
  return confirmQuestionItems(items, action.time).filter(({ item }) => {
    const previous = existing.get(item);
    if (!previous) return followsFloor(record, action);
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
  previousRevision: number, operationId: string | undefined, { time, reaffirmed = [], carried = [], predecessorOperationId, replacement, settled = [] }: MembershipWrite) {
  const opening = words(before), saved = words(after);
  if (!opening || !saved) return;
  const previous = readMemberships(raw, previousRevision);
  const { removes, adds } = changesBetween(opening, saved);
  const earlier = new Map(previous.changes.map(entry => [entry.item, entry]));
  const changed = [...removes, ...adds].map(digest);
  const changedKeys = new Set(changed), savedKeys = new Set(replacement ? saved.map(digest) : []);
  const inherited = new Map(carried.map(entry => [entry.item, entry]));
  const fresh = [...changed.map((item): MembershipConfirmation => inherited.get(item) ?? { item, time }), ...reaffirmed.filter(entry => !changedKeys.has(entry.item))]
    .map(entry => ({ item: entry.item, time: entry.time, revision, ...(operationId && !entry.contested && { operationId }),
      ...(replacement && savedKeys.has(replacement.added) && !savedKeys.has(entry.item) && { replacedBy: replacement.added }),
      ...(earlier.get(entry.item) && (changedKeys.has(entry.item) || earlier.get(entry.item)?.returned) && { returned: true as const }) }));
  const beside = settled.filter(entry => !fresh.some(item => item.item === entry.item));
  const updated = new Set([...fresh, ...beside].map(entry => entry.item));
  const combined = [...fresh, ...beside, ...previous.changes.filter(entry => !updated.has(entry.item))
    .map(entry => operationId && predecessorOperationId && entry.operationId === predecessorOperationId ? { ...entry, operationId } : entry)];
  const heir = operationId && previous.writer && previous.writer.operationId === predecessorOperationId ? { ...previous.writer, operationId } : previous.writer;
  const gone = combined.slice(MAX_MEMBERSHIPS);
  const pushesOwn = operationId !== undefined && gone.some(entry => entry.operationId === operationId);
  const floorOf = (entries: readonly Membership[], start: number) => entries.reduce((highest, entry) => Math.max(highest, entry.revision), start);
  const kept = pushesOwn && heir?.operationId !== operationId ? { operationId, floor: previous.floor } : heir;
  // Another device can push more of that Save's items off the record: its writer still knows them, and nothing else that went with them.
  const writer = kept && { ...kept, floor: floorOf(gone.filter(entry => entry.operationId !== kept.operationId), kept.floor) };
  return { floor: floorOf(gone, previous.floor), changes: combined.slice(0, MAX_MEMBERSHIPS), ...(writer && { writer }) };
}
