import { captureCouncilAssembly } from './councilAssemblyAction';
import { captureCouncilTopicKind } from './councilTopicKindAction';
import { captureCreationAutosaveFields, captureDocumentMetadataFields, capturePlanTemplateName, capturePrayerStatusFields, capturePreparationConfirmation, captureTagColor, matchesPlanTemplateNameRequest, matchesTagColorRequest } from './documentFieldAction';
import { beforeCreation, createdDocument } from './editedVersion';
import { queuedPreachDateFields } from './rowFieldAutosave';
import { captureStudyNoteContent } from './studyNoteContentCapture';

import type { ActionTime } from './actionClock';
import type { CommitRequest } from './commits';
import type { AutosaveFieldActions } from './documentFieldAction';
import type { SessionCheckpoint } from './session';
import type { EditorCommitAction, EngineMetadata, ResourceSnapshot, StudyNoteContentCapture } from './types';

/** Every Save queued behind a creation names that creation, the identity of the document it makes, and the fields it changed there. */
export type CreationFieldOpening = { generation: string; actions: AutosaveFieldActions & Pick<CommitRequest, 'sermonTitleAction' | 'sermonVerseAction' | 'sermonChurchAction'
  | 'sermonGoalTypeAction' | 'sermonRepeatedWordsAction' | 'sermonThesisFieldActions' | 'sermonPreparationTextActions' | 'sermonPreparationCheckActions'
  | 'prayerStatusAction' | 'prayerAnsweredAtAction' | 'councilAssemblyActions' | 'councilTopicKindActions' | 'planTemplateNameAction' | 'tagColorAction'> };

/**
 * A queue that creates a document speaks about it before the server does. On the document with exactly this identity its
 * requests are ordinary ones: their evidence is the command's own, as if the person had edited the document itself.
 */
export function onCreatedDocument(request: CommitRequest, created: EngineMetadata | null | undefined): CommitRequest {
  const { generation, actions } = request.creationFieldOpening ?? { generation: request.id };
  if (!created || !beforeCreation(request.baseline) || created.generation !== generation) return request;
  return { ...request, ...request.creationRowOpening, ...actions, baseline: { ...request.baseline, metadata: created },
    ...(request.creationRowOpening && { preachDateFieldActions: queuedPreachDateFields(request.creationRowOpening) }) };
}

/** The queue a Save continues, when that queue began before the creation was answered. */
export function continuedQueue(baseline: ResourceSnapshot, predecessor: CommitRequest | undefined, records: readonly CommitRequest[]) {
  if (!predecessor || !beforeCreation(predecessor.baseline)) return { predecessor, records };
  return { predecessor: onCreatedDocument(predecessor, baseline.metadata), records: records.map(request => onCreatedDocument(request, baseline.metadata)) };
}

function queuedCreation(predecessor: CommitRequest, records: readonly CommitRequest[]): CommitRequest | undefined {
  const requests = new Map(records.map(request => [request.id, request]));
  const seen = new Set<string>();
  let root: CommitRequest | undefined = predecessor;
  for (; root?.predecessor && !seen.has(root.id); root = requests.get(root.predecessor)) seen.add(root.id);
  return root && !root.predecessor && root.value && beforeCreation(root.baseline) ? root : undefined;
}

/**
 * ONE RULE: an edit of a document whose creation is still queued is captured as an edit of the document that creation
 * makes. Its first version is what the creation saves, so the ordinary captures name it, the earlier queued edit and the
 * time of the action. The evidence waits beside the command until that document exists.
 */
export function captureCreationFields(baseline: ResourceSnapshot, predecessor: CommitRequest, intent: SessionCheckpoint, records: readonly CommitRequest[],
  { time, action, noteContent }: { time?: ActionTime | null; action?: EditorCommitAction; noteContent?: StudyNoteContentCapture | null }): CreationFieldOpening | undefined {
  const { draft } = intent;
  const creation = queuedCreation(predecessor, records);
  if (!creation) return;
  const created = createdDocument(baseline, creation.id, creation.value);
  const queue = continuedQueue(created, predecessor, records);
  const { sermonChurchFill: _rows, ...form } = (baseline.resource.collection === 'sermons'
    ? captureDocumentMetadataFields(created, queue.predecessor, draft, time, queue.records) : {}) as CreationFieldOpening['actions'] & Pick<CommitRequest, 'sermonChurchFill'>;
  // Words of a note saved without their own stamp still name the queued edit they follow.
  const content = captureStudyNoteContent(created, draft, queue.predecessor, noteContent, queue.records);
  const checks = action?.kind === 'sermon-preparation-check' && capturePreparationConfirmation(created, queue.predecessor, draft, action, queue.records);
  const status = action?.kind === 'prayer-status' && capturePrayerStatusFields(created, queue.predecessor, draft, action.status, queue.records, predecessor.owner);
  const assembly = action?.kind === 'council-assembly' && captureCouncilAssembly(created, queue.predecessor, draft, action.flag, queue.records);
  const kind = action?.kind === 'council-topic-kind' && captureCouncilTopicKind(created, queue.predecessor, draft, action.topicKind, queue.records);
  const shownBy = (requestId: string | undefined) => queue.records.find(request => request.id === requestId);
  const name = action?.kind === 'plan-template-name' && capturePlanTemplateName(created, draft, action.name,
    matchesPlanTemplateNameRequest(shownBy(action.name.seen.requestId), predecessor.owner, baseline.resource, action.name.seen));
  const color = action?.kind === 'tag-color' && captureTagColor(created, draft, action.color,
    matchesTagColorRequest(shownBy(action.color.seen.requestId), predecessor.owner, baseline.resource, action.color.seen));
  return { generation: creation.id, actions: { ...form, ...(content && { studyNoteContentAction: content }),
    ...captureCreationAutosaveFields(created, queue.predecessor, intent, queue.records), ...(checks && { sermonPreparationCheckActions: checks }), ...status,
    ...(assembly && { councilAssemblyActions: assembly }), ...(kind && { councilTopicKindActions: kind }),
    ...(name && { planTemplateNameAction: name }), ...(color && { tagColorAction: color }) } };
}
