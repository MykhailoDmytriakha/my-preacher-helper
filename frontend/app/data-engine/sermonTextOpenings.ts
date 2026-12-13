import { SECTION_KEYS } from '@/utils/outlineDnd';
import { liveNodeIds, readPlanText } from '@/utils/planTextStorage';

import { isChurchValue } from './churchFieldValue';
import { equalValues, object, own, readField, writeField } from './fieldValues';

import type { CommitRequest } from './commits';
import type { CommandResult, DataCommand, DocumentData, FieldChange, FieldValue, Json, ResourceSnapshot } from './types';
import type { Sermon, SermonOutline } from '@/models/models';

export const SERMON_TEXT_ROOTS = ['planText', 'outline', 'scratch', 'preachDates'] as const;
export type SermonTextRoot = typeof SERMON_TEXT_ROOTS[number];
export type SermonTextOpenings = Record<string, number | null>;
type SermonTextLeaf = { key: string; path: string[]; value: FieldValue; churchIdentity?: string };
type SermonTextChange = FieldChange & { key: string };
export type CommittedSermonText = { operationId: string; changes: Pick<SermonTextChange, 'key' | 'path' | 'after'>[] };

export const isSermonTextRoot = (field: string): field is SermonTextRoot =>
  field === 'planText' || field === 'outline' || field === 'scratch' || field === 'preachDates';
export const sermonTextKey = (root: SermonTextRoot, id: string, birth?: string) => JSON.stringify([root, id, birth]);
export const isPlanCellPath = (path: readonly string[]) => path.length === 2 && path[0] === 'planText';
const text = (value: Json | undefined): FieldValue => typeof value === 'string' ? { exists: true, value } : { exists: false };

function rows(value: Json | undefined): DocumentData[] {
  return Array.isArray(value) ? value.filter(object) : [];
}

function* outlineNotes(value: Json | undefined) {
  if (!object(value)) return;
  for (const section of SECTION_KEYS) {
    for (const point of rows(value[section])) {
      if (typeof point.id !== 'string') continue;
      const path = ['outline', section, 'id:' + point.id];
      yield { id: point.id, path: [...path, 'note'], note: point.note };
      for (const child of rows(point.subPoints)) {
        if (typeof child.id === 'string') {
          yield { id: child.id, path: [...path, 'subPoints', 'id:' + child.id, 'note'], note: child.note };
        }
      }
    }
  }
}

function* preachDateLeaves(value: Json | undefined): Generator<SermonTextLeaf> {
  const root = 'preachDates';
  for (const row of rows(value)) {
    if (typeof row.id !== 'string' || typeof row.createdAt !== 'string') continue;
    const path = [root, 'id:' + row.id];
    const key = [root, row.id, row.createdAt];
    yield { key: sermonTextKey(root, row.id, row.createdAt), path: [...path, 'notes'], value: text(row.notes) };
    yield { key: JSON.stringify([...key, 'audience']), path: [...path, 'audience'], value: text(row.audience) };
    if (!isChurchValue(row.church)) continue;
    const identity = JSON.stringify([row.church.id, row.church.name]);
    yield { key: JSON.stringify([...key, 'church']), path: [...path, 'church'], value: { exists: true, value: row.church }, churchIdentity: identity };
    yield { key: JSON.stringify([...key, 'churchCity', identity]), path: [...path, 'church', 'city'], value: text(row.church.city) };
  }
}

/** Identity follows outline moves. Ambiguous legacy IDs do not identify an editable leaf. */
export function sermonTextLeaves(root: SermonTextRoot, value: Json | undefined): Map<string, SermonTextLeaf> {
  const leaves = new Map<string, SermonTextLeaf>();
  const seen = new Set<string>();
  const add = (key: string, path: string[], value: FieldValue, churchIdentity?: string) => {
    if (seen.has(key)) leaves.delete(key);
    else { seen.add(key); leaves.set(key, { key, path, value, churchIdentity }); }
  };
  if (root === 'planText') {
    if (object(value)) {
      for (const [id, words] of Object.entries(value)) {
        if (typeof words === 'string') add(sermonTextKey(root, id), [root, id], text(words));
      }
    }
  } else if (root === 'outline') {
    for (const { id, path, note } of outlineNotes(value)) add(sermonTextKey(root, id), path, text(note));
  } else if (root === 'preachDates') {
    for (const leaf of preachDateLeaves(value)) add(leaf.key, leaf.path, leaf.value, leaf.churchIdentity);
  } else {
    for (const row of rows(value)) {
      if (typeof row.id !== 'string' || typeof row.createdAt !== 'string' || typeof row.text !== 'string') continue;
      add(sermonTextKey('scratch', row.id, row.createdAt), ['scratch', 'id:' + row.id, 'text'], text(row.text));
    }
  }
  return leaves;
}

export function changedSermonText(root: SermonTextRoot, opening: Map<string, SermonTextLeaf>, next: Map<string, SermonTextLeaf>,
  trackRemoval = false): SermonTextChange[] {
  const changes: SermonTextChange[] = [];
  const keys = root === 'planText' ? new Set([...opening.keys(), ...next.keys()]) : opening.keys();
  for (const key of keys) {
    const before = opening.get(key), after = next.get(key);
    if (root !== 'planText' && (!before || (!after && !trackRemoval))) continue;
    if (before?.churchIdentity !== undefined && before.churchIdentity === after?.churchIdentity) continue;
    const beforeText = before?.value ?? text(undefined), afterText = after?.value ?? text(undefined);
    if (!equalValues(beforeText, afterText)) changes.push({ key, path: (after ?? before)!.path, before: beforeText, after: afterText });
  }
  return changes;
}

export function sermonTextChanges(changes: readonly FieldChange[]) {
  return changes.flatMap(change => {
    const root = change.path[0];
    return isSermonTextRoot(root)
      ? changedSermonText(root, sermonTextLeaves(root, change.before.value), sermonTextLeaves(root, change.after.value))
      : [];
  });
}

export function selectSermonTextOpenings(changes: readonly FieldChange[], openings: SermonTextOpenings | undefined) {
  if (!openings || !Object.keys(openings).length) return;
  const selected = sermonTextChanges(changes).filter(({ key }) => own(openings, key));
  if (selected.length) return Object.fromEntries(selected.map(({ key }) => [key, openings[key]]));
}

/** The immediate successor can adopt an ACK for a specific leaf this request demonstrably wrote. */
export function committedSermonText(command: DataCommand | null, result: Extract<CommandResult, { kind: 'acknowledged' }>,
  working?: ResourceSnapshot): CommittedSermonText | undefined {
  const committed = result.committed;
  if (!command || command.kind !== 'update' || command.resource.collection !== 'sermons'
    || !committed || committed.generation !== command.generation || committed.operationId !== command.operationId
    || !result.snapshot.value) return;
  const value = result.snapshot.value;
  const live = new Map(SERMON_TEXT_ROOTS.filter(root => command.changes.some(change => change.path[0] === root))
    .map(root => [root, sermonTextLeaves(root, value[root])]));
  const changes = sermonTextChanges(command.changes).flatMap(({ key, path, after }) => {
    const observed = command.sermonTextOpenings && own(command.sermonTextOpenings, key)
      ? command.sermonTextOpenings[key] : command.sermonTextObservedRevision;
    // If the ACK skipped a revision, the command may only have agreed with words already saved elsewhere.
    if (observed !== committed.revision - 1) return [];
    const root = path[0];
    if (!isSermonTextRoot(root) || !equalValues(live.get(root)?.get(key)?.value ?? text(undefined), after)) return [];
    return [{ key, path, after }];
  });
  const restore = command.observedPlanTextRestore;
  if (restore && working?.metadata?.generation === committed.generation && working.metadata.revision + 1 === committed.revision
    && result.snapshot.metadata?.revision === committed.revision && result.snapshot.metadata.operationId === committed.operationId) {
    const before = sermonTextLeaves('planText', working.value?.planText);
    const after = sermonTextLeaves('planText', value.planText);
    const removed = liveNodeIds(working.value?.outline as unknown as SermonOutline | undefined);
    const restored = liveNodeIds(value.outline as unknown as SermonOutline | undefined);
    for (const [id, words] of Object.entries(restore.words)) {
      const key = sermonTextKey('planText', id);
      const saved = after.get(key);
      if (!removed.has(id) && restored.has(id) && before.get(key)?.value.value === '' && saved?.value.value === words
        && !changes.some(change => change.key === key)) changes.push({ key, path: saved.path, after: saved.value });
    }
  }
  if (changes.length) return { operationId: committed.operationId, changes };
}

function acceptedPlanUndoCells(request: CommitRequest | undefined, accepted: ResourceSnapshot) {
  const restored = request?.planTextEvidence?.observedPlanTextRestore?.words;
  const written = request?.committedSermonText;
  if (!restored || !written || written.operationId !== accepted.metadata?.operationId) return [];
  return written.changes.filter(({ path, after }) => isPlanCellPath(path) && own(restored, path[1]) && restored[path[1]] === after.value);
}

/** A reopened editor can inherit the removal's blank while Undo is queued. */
export function planUndoAcknowledgementAncestor(ancestor: DocumentData | null, draft: DocumentData | null,
  accepted: ResourceSnapshot, request: CommitRequest | undefined, keepDraft: (path: readonly string[], restored: FieldValue) => boolean): DocumentData | null {
  if (!ancestor || !draft) return ancestor;
  let opening = ancestor;
  for (const { path, after } of acceptedPlanUndoCells(request, accepted)) {
    const before = readField(opening, path);
    if ((!before.exists || equalValues(before, after)) && readField(draft, path).value === '' && !keepDraft(path, after)) {
      opening = writeField(opening, path, { exists: true, value: '' });
    }
  }
  return opening;
}

/** Give a queued edit the opening it actually saw while Undo was pending. */
export function planUndoFollowupOpening(ancestor: DocumentData | null, record: CommitRequest,
  request: CommitRequest, accepted: ResourceSnapshot): DocumentData | undefined {
  const draft = record.value;
  if (!ancestor || !draft) return;
  const cells = acceptedPlanUndoCells(request, accepted);
  if (!cells.length) return;
  const words = readPlanText(ancestor as unknown as Sermon);
  let opening = ancestor;
  for (const { key, path, after } of cells) {
    const proposed = readField(draft, path);
    if (!proposed.exists || words[path[1]] !== after.value) continue;
    const seen = record.baseline.value && readField(record.baseline.value, path);
    // A later edit may have inherited the blank projected by the removal ACK.
    const inherited = seen?.value === '' && equalValues(seen, proposed) && !own(record.sermonTextOpenings ?? {}, key);
    if (readField(opening, path).exists && !inherited) continue;
    opening = writeField(opening, path, inherited ? seen : after);
  }
  if (opening !== ancestor) return opening;
}
