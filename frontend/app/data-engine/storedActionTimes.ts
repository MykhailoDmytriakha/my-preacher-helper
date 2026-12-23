import { boundedProvisionalActionTime } from './actionClock';
import { visitActionTimePath } from './actionTimePath';
import { updateActionTimePaths } from './commandActionTimes';

import type { ActionTimeVisitor } from './actionTimePath';
import type { ProvisionalCommandActionTime } from './types';

const split = (paths: string[]) => paths.map(path => path.split('.'));
const under = (prefix: string, paths: string[][]) => paths.map(path => [...prefix.split('.'), ...path]);

const checkpointPaths = [
  ...split([
    ...[
      'groupTitle', 'groupStatus', 'groupDescription', 'studyNoteContent', 'studyNoteTitle', 'studyNoteType',
      'councilTitle', 'councilDate', 'councilLifecycle', 'commentKind', 'commentPlace',
    ].map(name => name + 'Draft.action.time'),
    ...[
      'councilTopicTitle', 'councilTopicSummary', 'councilTopicText', 'councilOutcome',
      'groupBlockTitle', 'groupBlockStatus', 'groupStepTitle', 'groupBlockContent', 'groupStepNotes', 'groupStepDuration',
      'thoughtText', 'thoughtFragment', 'thoughtLock', 'thoughtPlacement', 'outlineTitle', 'scratchText', 'outlineNote', 'preachDateNotes', 'preachDateAudience',
      'preachDateCity', 'preachDateChurch',
    ].map(name => name + 'Drafts.*.action.time'),
    ...['serviceOrderPlacement', 'serviceOrderStepPlacement', 'outlinePointPlacement', 'groupFlowStepPlacement', 'councilTopicPlacement']
      .map(name => name + 'Retry.placement.time'),
    'planCellDrafts.*.time', 'serviceOrderInputs.*.time', 'exegeticalPointDrafts.[].time', 'studyNoteContentReturn.action.time',
    'accountPreferenceRetry.time', 'sermonChurchRecovery.observation.time', 'sermonTextRetry.action.time',
    'preparationTextRetry.action.time', 'preparationCheckRetry.action.time',
    'groupMeetingReview.fields.*.time', 'groupMeetingReview.date.time',
    'privateFieldReview.decisions.[].time', 'groupTextReview.decisions.[].time',
    'sourceNoteLinkRetry.action.time', 'sourceNoteLinkRetry.action.changes.[].prior.time',
    'pending.*.outlinePointPlacement.placement.time', 'pending.*.groupFlowStepPlacement.placement.time',
    'pending.*.councilTopicPlacement.placement.time',
  ]),
  ...under('pending.*', updateActionTimePaths.filter(([key]) => !['outlinePointPlacement', 'groupFlowStepPlacement', 'councilTopicPlacement'].includes(key))),
];

const paths = {
  checkpoint: [
    ...under('checkpoint', checkpointPaths),
    ...under('retainedManualChoice', split([
      'groupStepPlacement.placement.time', 'councilTopicPlacement.placement.time', 'outlinePointPlacement.placement.time',
      'sourceNoteLinks.action.time', 'sourceNoteLinks.action.changes.[].prior.time',
    ])),
  ],
  commit: [
    ...updateActionTimePaths.filter(([key]) => ![
      'serviceOrderPlacement', 'serviceOrderStepPlacement', 'serviceOrderStepBodyActions', 'outlinePointPlacement',
      'groupFlowStepPlacement', 'councilTopicPlacement', 'sourceNoteLinkAction', 'studyNoteReferenceTimes',
    ].includes(key)),
    ...split([
      ...['serviceOrderPlacement', 'serviceOrderStepPlacement', 'outlinePointPlacement', 'groupFlowStepPlacement', 'councilTopicPlacement']
        .map(name => name + '.placement.time'),
      'serviceOrderStepBodyActions.body.time', 'sourceNoteLink.action.time', 'sourceNoteLink.action.changes.[].prior.time',
      'studyNoteReferenceEvidence.times.*', 'seriesMembership.time', 'groupTextReview.decisions.[].time',
    ]),
    ...under('groupTextReview.checkpoint', checkpointPaths),
    ...under('creationRowOpening', updateActionTimePaths.filter(([, rows, leaf]) => rows === '[]' && leaf === 'time')),
    ...under('creationFieldOpening.actions', updateActionTimePaths),
  ],
  manual: split(['record.meetingDateCapture.time', 'record.groupMeetingFieldCaptures.*.time', 'record.outlineSubpointMoves.[].move.time']),
  membership: split(['seriesMembershipTime', 'save.seriesMembershipTime']),
  serviceOrderReserve: split(['input.time']),
};
type RecordKind = keyof typeof paths;
const recoveryVersion = (record: unknown) =>
  record && typeof record === 'object' && 'recoveryVersion' in record ? record.recoveryVersion : undefined;
const noTime = ([field]: readonly string[]) =>
  ['analysisFrameActionTime', 'bibleMarkStroke', 'studyNoteReferenceEvidence'].includes(field) ? undefined : null;

/** Every keystroke writes this checkpoint. Find the kinds of pending actions once,
 * then keep the declared order of their clock paths for older readers. */
function checkpointTimePaths(record: unknown) {
  const pending = (record as { checkpoint?: { pending?: unknown } } | null)?.checkpoint?.pending;
  if (!pending || typeof pending !== 'object' || Array.isArray(pending)) return paths.checkpoint;
  const present = new Set<string>();
  for (const intent of Object.values(pending)) {
    if (!intent || typeof intent !== 'object') continue;
    for (const name of Object.getOwnPropertyNames(intent)) present.add(name);
  }
  return paths.checkpoint.filter(([root, key, wildcard, action]) => root !== 'checkpoint' || key !== 'pending'
    || wildcard !== '*' || !action || action === '*' || action === '[]' || present.has(action));
}

function visitTimes<T>(record: T, kind: RecordKind, visit: ActionTimeVisitor, missingKeys?: (path: readonly string[]) => readonly string[]): T {
  const declared = kind === 'checkpoint' ? checkpointTimePaths(record) : paths[kind];
  return declared.reduce<T>((current, path) => visitActionTimePath(current, path, visit, missingKeys) as T, record);
}

/** The old readers keep the action and see its original clockless representation. */
export function storeDraftActionTimes<T>(record: T, kind: RecordKind): T {
  const entries: ProvisionalCommandActionTime[] = [];
  const stored = visitTimes(record, kind, (value, path) => {
    const stamp = boundedProvisionalActionTime(value);
    if (!stamp) return value;
    entries.push({ path, stamp });
    return noTime(path);
  });
  if (!entries.length) return stored;
  // Manual envelopes pass through older readers. Bind the times to this exact write,
  // since an older writer can carry unknown fields along while changing the draft.
  const version = kind === 'manual' ? recoveryVersion(record) : undefined;
  return { ...stored, provisionalDraftTimes: { entries, ...(version !== undefined && { version }) } };
}

/** Read the sibling before schema decoding can strip it. Only declared clockless leaves accept stamps. */
export function readDraftActionTimes<T>(record: T, kind: RecordKind): T {
  if (!record || typeof record !== 'object' || !('provisionalDraftTimes' in record)) return record;
  const { provisionalDraftTimes: evidence, ...clockless } = record;
  if (!evidence || typeof evidence !== 'object' || !('entries' in evidence) || !Array.isArray(evidence.entries)) return clockless as T;
  const version = 'version' in evidence ? evidence.version : undefined;
  if (kind === 'manual' && version !== recoveryVersion(record)) return clockless as T;
  const stamps = new Map<string, ProvisionalCommandActionTime['stamp']>();
  const referenceIds: string[] = [];
  for (const entry of evidence.entries) {
    const stamp = boundedProvisionalActionTime(entry?.stamp);
    if (!stamp || !Array.isArray(entry?.path) || !entry.path.every((key: unknown) => typeof key === 'string')) return clockless as T;
    const key = JSON.stringify(entry.path);
    if (stamps.has(key)) return clockless as T;
    stamps.set(key, stamp);
    if (entry.path.length === 3 && entry.path[0] === 'studyNoteReferenceEvidence' && entry.path[1] === 'times') referenceIds.push(entry.path[2]);
  }
  const restored = visitTimes(clockless as T, kind, (value, path) => {
    const key = JSON.stringify(path);
    const stamp = stamps.get(key);
    if (!stamp || value !== noTime(path)) return value;
    stamps.delete(key);
    return stamp;
  }, path => path.length === 2 && path[0] === 'studyNoteReferenceEvidence' && path[1] === 'times' ? referenceIds : []);
  return stamps.size ? clockless as T : restored;
}
