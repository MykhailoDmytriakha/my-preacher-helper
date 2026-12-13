import { outlineTitleConflictTarget, outlineTitleField, withOutlineTitleText } from '@/utils/sermonNoteText';

import { isDocumentEditor } from './editorIdentity';
import { equalValues, object, readField } from './fieldValues';
import { readOutlinePointPlacementComparison } from './outlinePointPlacement';
import { outlineTitlePath, outlineTitleRows } from './outlineTitleAction';

import type { EditorRecord } from './controller';
import type { SessionCheckpoint } from './session';
import type { ResourceSnapshot } from './types';
import type { SermonOutline } from '@/models/models';

export const HELD_OUTLINE_TITLE = 'sermon-held-outline-title';

export function hasHeldOutlineTitle(checkpoint: SessionCheckpoint) {
  return checkpoint.confirmed.resource.collection === 'sermons' && checkpoint.conflicts.some(item => item.code === HELD_OUTLINE_TITLE);
}

function singleRename(base: SermonOutline, mine: SermonOutline) {
  const rows = new Map(outlineTitleRows(base).map(row => [row.id, row]));
  const changed = outlineTitleRows(mine).find(row => rows.get(row.id)?.text !== row.text);
  if (!changed || typeof changed.id !== 'string' || typeof changed.text !== 'string') return;
  const path = outlineTitlePath('outline', changed.id, base);
  const target = path && outlineTitleConflictTarget(path);
  if (!path || !target || !equalValues(withOutlineTitleText(base, target, changed.text), mine)) return;
  return { target, text: changed.text, path, row: rows.get(target.id) };
}

// A title has no independent creation date. Never infer continuity across an unobserved
// removal and re-addition, a reused id, or a change of level or parent.
export function projectHeldTitle(base: SermonOutline | null, mine: SermonOutline, stored: SermonOutline | null,
  opening: ResourceSnapshot, latest: ResourceSnapshot) {
  const from = opening.metadata, to = latest.metadata;
  if (!base || !stored || !equalValues(opening.resource, latest.resource) || !from || !to || from.generation !== to.generation || from.deleted || to.deleted
    || to.revision < from.revision || to.revision > from.revision + 1) return;
  const rename = singleRename(base, mine);
  if (!rename) return;
  const { target, text, path, row } = rename;
  const current = outlineTitleField(stored, target, 'outline');
  if (!current || !equalValues(path.slice(2), current.path.slice(2))
    || !equalValues(row, outlineTitleRows(stored).find(entry => entry.id === target.id))) return;
  const outline = withOutlineTitleText(stored, target, text);
  return outline && { outline, whole: false, heldTitle: { mine: text, stored: current.text } };
}

/** Old plan pages allowed a rename behind an unanswered move. The answer is about position only. */
export function heldTitleAfterPlacement(source: SessionCheckpoint, submitted: SessionCheckpoint['pending'][string]): SessionCheckpoint | undefined {
  const { confirmed, draft, remoteCandidate: saved } = source;
  const move = submitted?.outlinePointPlacement;
  const value = submitted?.value;
  if (confirmed.resource.collection !== 'sermons' || !saved?.value || !equalValues(saved.resource, confirmed.resource)
    || !move || !value || !draft
    || source.editGeneration <= submitted.generation || Object.keys(source.pending).length > 1
    || readOutlinePointPlacementComparison(source)?.pointId !== move.placement.pointId
    || !object(value.outline) || !object(draft.outline)
    || !equalValues({ ...value, outline: draft.outline }, draft)) return;
  const base = value.outline as unknown as SermonOutline, mine = draft.outline as unknown as SermonOutline;
  if (!singleRename(base, mine)) return;
  const known = move.generation === confirmed.metadata?.generation && move.placement.observedRevision === confirmed.metadata?.revision
    && projectHeldTitle(base, mine, saved.value.outline as unknown as SermonOutline, confirmed, saved);
  const path = ['outline'];
  return { confirmed: saved, draft: saved.value, remoteCandidate: saved, dirty: true, pending: {}, editGeneration: source.editGeneration + 1,
    conflicts: [{ path, code: HELD_OUTLINE_TITLE, base: known ? readField(value, path) : { exists: false },
      mine: readField(draft, path), theirs: readField(saved.value, path) }] };
}

/**
 * A previous version could settle the move before this editor ever reopened. Its closed
 * checkpoint then has only the later title against a confirmed outline. Offer a comparison
 * at recovery time only. Never turn ordinary typing or a second pending action into a choice.
 */
export function settledTitleReview(record: EditorRecord): SessionCheckpoint | undefined {
  if (record.checkpoint.confirmed.resource.collection !== 'sermons' || !record.completedCommits?.length) return;
  const { confirmed, draft, dirty, editGeneration, remoteCandidate, conflicts, pending, ...evidence } = record.checkpoint;
  const value = confirmed.value;
  if (record.prepared
    || record.unfinalized.length || record.retainedManualChoice || !isDocumentEditor(record.editorId, confirmed.resource)
    || !dirty || !draft || !value || !confirmed.metadata || confirmed.metadata.deleted
    || remoteCandidate || conflicts.length || Object.keys(pending).length || Object.values(evidence).some(item => item !== undefined)
    || !object(value.outline) || !object(draft.outline) || !equalValues({ ...value, outline: draft.outline }, draft)
    || !singleRename(value.outline as unknown as SermonOutline, draft.outline as unknown as SermonOutline)) return;
  const path = ['outline'];
  const base = readField(value, path);
  return { confirmed, draft: value, dirty, editGeneration, pending, remoteCandidate: confirmed,
    conflicts: [{ path, code: HELD_OUTLINE_TITLE, base, mine: readField(draft, path), theirs: base }] };
}

export function withSettledTitleReview(record: EditorRecord): EditorRecord {
  const checkpoint = settledTitleReview(record);
  return checkpoint ? { ...record, checkpoint } : record;
}
