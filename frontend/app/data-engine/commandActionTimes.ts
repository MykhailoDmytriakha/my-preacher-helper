import { boundedProvisionalActionTime } from './actionClock';
import { visitActionTimePath, type ActionTimeVisitor } from './actionTimePath';

import type { ActionTime } from './actionClock';
import type { DataCommand, ProvisionalCommandActionTime } from './types';

const strokeTime = 'bibleMarkStroke.time';

// Only declared proof fields belong here. Values carried by a proof are document data.
export const updateActionTimePaths = [
  'analysisFrameActionTime', 'studyNoteReferenceTimes.*', strokeTime,
  ...[
    'commentKindAction', 'commentPlaceAction', 'councilDateAction', 'councilLifecycleAction', 'councilTitleAction',
    'councilTopicPlacement', 'groupDescriptionAction', 'groupFlowStepPlacement', 'groupStatusAction', 'groupTitleAction',
    'hardQuestionPlacement', 'meetingDateAction', 'occasionPassagesAction', 'occasionTopicNameAction', 'outlinePointPlacement', 'planTemplateNameAction',
    'prayerAnsweredAtAction', 'prayerStatusAction', 'prayerTitleAction', 'preachDateAction', 'scratchPlacement',
    'sermonChurchAction', 'sermonGoalTypeAction', 'sermonPlanModeAction', 'sermonRepeatedWordsAction', 'sermonTitleAction',
    'sermonVerseAction', 'serviceOrderPlacement', 'serviceOrderStepPlacement', 'serviceOrderTitleAction', 'sourceNoteLinkAction',
    'studyNoteContentAction', 'studyNoteTitleAction', 'studyNoteTypeAction', 'tagColorAction',
  ].map(key => key + '.time'),
  ...[
    'councilOutcomeActions', 'councilTopicSummaryActions', 'councilTopicTextActions', 'councilTopicTitleActions',
    'exegeticalPlanActions', 'groupBlockContentActions', 'groupBlockStatusActions', 'groupBlockTitleActions',
    'groupStepDurationActions', 'groupStepNotesActions', 'groupStepTitleActions', 'outlineSubpointMoves', 'outlineTitleActions',
    'preachDateAudienceActions', 'preachDateChurchActions', 'preachDateCityActions', 'preachDateNotesActions', 'preachStatusActions',
    'serviceOrderStepBodyActions', 'tagMembershipActions', 'thoughtLockActions', 'thoughtPlacementActions',
    'thoughtTagActions', 'thoughtTextActions', 'thoughtFragmentActions', 'scratchTextActions', 'outlineNoteActions', 'planCellActions',
  ].map(key => key + '.[].time'),
  'councilAssemblyActions.forAssembly.time', 'councilTopicKindActions.kind.time', 'hardQuestionGroupTitleActions.title.time',
  'serviceOrderFlagActions.flagged.time', 'serviceOrderStepTitleActions.title.time',
  'serviceOrderStepScriptureActions.scriptureRefs.time', 'serviceOrderStepScriptureActions.reviewed.[].time',
  'sourceNoteLinkAction.changes.[].prior.time',
  'scratchPlacement.notes.[].original.time',
  ...[
    'groupMeetingFieldActions', 'prayerTextActions', 'preachDateFieldActions', 'seriesFieldActions',
    'sermonPreparationCheckActions', 'sermonPreparationTextActions', 'sermonThesisFieldActions',
    'hardQuestionBasisFieldActions', 'hardQuestionFieldActions', 'accountPreferenceActions',
  ].map(key => key + '.*.time'),
  'hardQuestionBasisFieldActions.*.carriedItems.time', 'hardQuestionFieldActions.*.carriedItems.time',
  'hardQuestionBasisRowActions.*.[].time', 'hardQuestionBasisRowActions.*.[].carriedItems.time',
  'homileticMoveActions.*.[].time', 'homileticTitleActions.*.[].time', 'hardQuestionThemeMoves.*.[].time',
].map(path => path.split('.'));
const createPaths = [strokeTime.split('.')];
const memberCreationPaths = [['edit', 'membership', 'time']];
const membershipPaths = [['edits', '[]', 'membership', 'time']];

const omitsMissingTime = ([field]: readonly string[]) => field === 'bibleMarkStroke' || field === 'studyNoteReferenceTimes';
function timePaths(command: DataCommand) {
  return command.kind === 'update' ? updateActionTimePaths : command.kind === 'create' ? createPaths
    : command.kind === 'relation' && command.relation === 'series-membership' ? membershipPaths
    : command.kind === 'relation' && command.relation === 'series-member-create' ? memberCreationPaths : [];
}

function visitCommandTimes<T extends DataCommand>(command: T, visit: ActionTimeVisitor, referenceIds: readonly string[] = []): T {
  return timePaths(command).reduce<T>((current, path) => visitActionTimePath(current, path, visit, prefix => prefix[0] === 'studyNoteReferenceTimes' ? referenceIds : []) as T, command);
}

/** Keep the queued command valid for servers that know only the original time fields. */
export function prepareCommandActionTimes<T extends DataCommand>(command: T): T {
  const provisionalActionTimes: ProvisionalCommandActionTime[] = [];
  const prepared = visitCommandTimes(command, (value, path) => {
    const stamp = boundedProvisionalActionTime(value);
    if (!stamp) return value;
    provisionalActionTimes.push({ path, stamp });
    return omitsMissingTime(path) ? undefined : null;
  });
  return provisionalActionTimes.length ? { ...prepared, provisionalActionTimes } : prepared;
}

/** Accept entries only at declared, explicitly clockless fields on this command. */
export function restoreCommandActionTimes(command: DataCommand, resolve: (stamp: ProvisionalCommandActionTime['stamp']) => ActionTime | undefined): DataCommand {
  const entries = command.provisionalActionTimes;
  if (entries === undefined) return command;
  const { provisionalActionTimes: _entries, ...clockless } = command;
  if (!Array.isArray(entries)) return clockless;
  const stamps = new Map<string, ProvisionalCommandActionTime['stamp']>();
  const referenceIds: string[] = [];
  for (const entry of entries) {
    const stamp = boundedProvisionalActionTime(entry?.stamp);
    if (!stamp || !Array.isArray(entry?.path) || !entry.path.every(key => typeof key === 'string')) return clockless;
    const key = JSON.stringify(entry.path);
    if (stamps.has(key)) return clockless;
    stamps.set(key, stamp);
    if (entry.path.length === 2 && entry.path[0] === 'studyNoteReferenceTimes') referenceIds.push(entry.path[1]);
  }
  const restored = visitCommandTimes(command, (value, path) => {
    if (value !== (omitsMissingTime(path) ? undefined : null)) return value;
    const key = JSON.stringify(path);
    const stamp = stamps.get(key);
    if (!stamp) return value;
    stamps.delete(key);
    return resolve(stamp) ?? value;
  }, referenceIds);
  return stamps.size ? clockless : restored;
}

export function hadProvisionalActionTime(command: DataCommand, ...path: string[]): boolean {
  return command.provisionalActionTimes?.some(entry => entry.path.length === path.length
    && entry.path.every((key, index) => key === path[index])) ?? false;
}
