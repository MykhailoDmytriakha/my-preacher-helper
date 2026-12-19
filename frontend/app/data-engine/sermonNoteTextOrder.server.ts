import { documentProofHeadroom } from './documentProofBudget.server';
import { PLAN_CELL_POLICY } from './planCellAction';
import { metadataAfterRowDetails, orderRowDetails } from './rowDetailOrder.server';
import { rowConflictPath } from './rowFieldAction';
import { OUTLINE_NOTE_POLICY, outlineNotePath, SCRATCH_TEXT_POLICY } from './sermonNoteTextAction';

import type { ConflictDetail, DataCommand, EngineMetadata, ResourceSnapshot } from './types';

/**
 * Orders the words that name their time. A Save of an older page names only the version it saw: `compareReturnedSermonText` still compares those,
 * and leaves out `ordered`, the fields decided here.
 */
export function orderSermonNoteTexts(command: DataCommand, current: ResourceSnapshot, raw: unknown, serverMs: number) {
  const scratch = orderRowDetails(command, current, raw, serverMs, SCRATCH_TEXT_POLICY);
  const outline = orderRowDetails(scratch.command, current, raw, serverMs, OUTLINE_NOTE_POLICY);
  const inOutline = (id: string) => outlineNotePath(id, current.value?.outline);
  const uncertain: ConflictDetail[] = [...scratch.uncertain, ...outline.uncertain.map(issue =>
    ({ ...issue, path: inOutline(issue.path[1]?.slice('id:'.length) ?? '') ?? issue.path }))];
  const stamped = (order: { fields: ReadonlyMap<string, readonly { stamp?: { rowId: string } }[]> }) =>
    [...order.fields.values()].flat().flatMap(plan => plan.stamp?.rowId ?? []);
  const ordered = [...stamped(scratch).map(id => rowConflictPath(id, SCRATCH_TEXT_POLICY.target('text'))),
    ...stamped(outline).flatMap(id => [inOutline(id) ?? []])].map(path => JSON.stringify(path));
  return { command: outline.command, scratch, outline, uncertain, ordered };
}
export type SermonNoteTextOrder = ReturnType<typeof orderSermonNoteTexts>;

export function metadataAfterSermonNoteTexts(snapshot: ResourceSnapshot, raw: Record<string, unknown> | undefined, order?: SermonNoteTextOrder) {
  const metadata = metadataAfterRowDetails(snapshot, raw, SCRATCH_TEXT_POLICY, order?.scratch);
  return metadataAfterRowDetails({ ...snapshot, metadata }, raw, OUTLINE_NOTE_POLICY, order?.outline);
}

/** A sermon with no room left keeps only the revision these words are known from: an older Save asks again. */
export function boundSermonNoteTextMetadata(value: Record<string, unknown>, metadata: EngineMetadata | null | undefined) {
  const kept = [SCRATCH_TEXT_POLICY, OUTLINE_NOTE_POLICY, PLAN_CELL_POLICY].filter(policy => metadata && policy.proofs in metadata);
  if (!metadata || !kept.length || documentProofHeadroom(value, metadata) >= 0) return metadata;
  return { ...metadata, ...Object.fromEntries(kept.map(({ proofs, fields: [field] }) => [proofs, { [field]: { floor: metadata.revision, proofs: [] } }])) };
}
