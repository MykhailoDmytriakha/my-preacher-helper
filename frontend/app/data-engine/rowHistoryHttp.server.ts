import 'server-only';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { withStore } from '@/services/storeAvailability.server';

import {
  assertDataEngineEnabled,
  DataEngineServerError,
  listSermonChurchHistory,
  listBibleMarkHistory,
  listMeetingDateHistory,
  listGroupMeetingFieldHistory,
  listPreachDateFieldHistory,
  listPreachDateHistory,
  listPreachStatusHistory,
  listGroupStatusHistory,
  listSermonVerseHistory,
  listCommentKindHistory,
  listCouncilAssemblyHistory,
  listCouncilOutcomeHistory,
  listCouncilTopicKindHistory,
  listCouncilTopicPlacementHistory,
  listCouncilTopicTitleHistory,
  listDocumentTagHistory,
  listGroupFlowHistory,
  listGroupStepPlacementHistory,
  listHomileticPlanHistory,
  listExegeticalPointHistory,
  listOutlinePointPlacementHistory,
  listOutlineTitleHistory,
  listPlanTemplatePointPlacementHistory,
  listSermonGoalTypeHistory,
  listSermonPlanModeHistory,
  listSermonPreparationConfirmationHistory,
  listSermonSourceNoteLinkHistory,
  listSeriesItemPlacementHistory,
  listSeriesMembershipHistory,
  listServiceOrderFlagHistory,
  listServiceOrderPlacementHistory,
  listServiceOrderStepPlacementHistory,
  listServiceOrderStepTitleHistory,
  listStudyNoteReferenceHistory,
  listStudyNoteTypeHistory,
  listThoughtLockHistory,
  listThoughtPlacementHistory,
  listThoughtTagHistory,
  serverErrorResponse,
} from './server';

const histories = {
  sermonChurch: { collection: 'sermons', list: listSermonChurchHistory },
  bibleMark: { collection: 'bibleMarks', list: listBibleMarkHistory },
  meetingDate: { collection: 'groups', list: listMeetingDateHistory },
  meetingField: { collection: 'groups', list: listGroupMeetingFieldHistory },
  preachDateField: { collection: 'sermons', list: listPreachDateFieldHistory },
  preachDate: { collection: 'sermons', list: listPreachDateHistory },
  preachStatus: { collection: 'sermons', list: listPreachStatusHistory },
  groupStatus: { collection: 'groups', list: listGroupStatusHistory },
  sermonVerse: { collection: 'sermons', list: listSermonVerseHistory },
  groupStepPlacement: { collection: 'groups', list: listGroupStepPlacementHistory },
  groupStepDuration: { collection: 'groups', list: (owner: string, id: string, generation: string, cursor?: string) =>
    listGroupFlowHistory(owner, id, generation, cursor, 'duration') },
  groupBlockStatus: { collection: 'groups', list: (owner: string, id: string, generation: string, cursor?: string) =>
    listGroupFlowHistory(owner, id, generation, cursor, 'status') },
  groupBlockTitle: { collection: 'groups', list: (owner: string, id: string, generation: string, cursor?: string) =>
    listGroupFlowHistory(owner, id, generation, cursor, 'block') },
  groupStepTitle: { collection: 'groups', list: (owner: string, id: string, generation: string, cursor?: string) =>
    listGroupFlowHistory(owner, id, generation, cursor, 'step') },
  assembly: { collection: 'councils', list: listCouncilAssemblyHistory },
  topicOutcome: { collection: 'councils', list: listCouncilOutcomeHistory },
  topicKind: { collection: 'councils', list: listCouncilTopicKindHistory },
  topicPlacement: { collection: 'councils', list: listCouncilTopicPlacementHistory },
  topicTitle: { collection: 'councils', list: listCouncilTopicTitleHistory },
  seriesItemPlacement: { collection: 'series', list: listSeriesItemPlacementHistory },
  orderPlacement: { collection: 'serviceOrders', list: listServiceOrderPlacementHistory },
  stepPlacement: { collection: 'serviceOrders', list: listServiceOrderStepPlacementHistory },
  stepFlag: { collection: 'serviceOrders', list: listServiceOrderFlagHistory },
  stepTitle: { collection: 'serviceOrders', list: listServiceOrderStepTitleHistory },
  goalType: { collection: 'sermons', list: listSermonGoalTypeHistory },
  sourceNoteLink: { collection: 'sermons', list: listSermonSourceNoteLinkHistory },
  planMode: { collection: 'sermons', list: listSermonPlanModeHistory },
  outlinePointPlacement: { collection: 'sermons', list: listOutlinePointPlacementHistory },
  outlineTitle: { collection: 'sermons', list: (owner: string, id: string, generation: string, cursor?: string) =>
    listOutlineTitleHistory(owner, 'sermons', id, generation, cursor) },
  exegeticalPoint: { collection: 'sermons', list: listExegeticalPointHistory },
  homileticUpdatedPlan: { collection: 'sermons', list: (owner: string, id: string, generation: string, cursor?: string) =>
    listHomileticPlanHistory(owner, id, generation, cursor, 'updatedPlan') },
  homileticSermonPlan: { collection: 'sermons', list: (owner: string, id: string, generation: string, cursor?: string) =>
    listHomileticPlanHistory(owner, id, generation, cursor, 'sermonPlan') },
  preparationConfirmation: { collection: 'sermons', list: listSermonPreparationConfirmationHistory },
  thoughtLock: { collection: 'sermons', list: listThoughtLockHistory },
  thoughtPlacement: { collection: 'sermons', list: listThoughtPlacementHistory },
  thoughtTag: { collection: 'sermons', list: listThoughtTagHistory },
  prayerTag: { collection: 'prayerRequests', list: (owner: string, id: string, generation: string, cursor?: string) =>
    listDocumentTagHistory(owner, 'prayerRequests', id, generation, cursor) },
  commentKind: { collection: 'studyNotes', list: listCommentKindHistory },
  noteType: { collection: 'studyNotes', list: listStudyNoteTypeHistory },
  noteReference: { collection: 'studyNotes', list: listStudyNoteReferenceHistory },
  noteTag: { collection: 'studyNotes', list: (owner: string, id: string, generation: string, cursor?: string) =>
    listDocumentTagHistory(owner, 'studyNotes', id, generation, cursor) },
} as const;

const templatePointHistory = { collection: 'planTemplates', list: listPlanTemplatePointPlacementHistory } as const;

const templateTitleHistory = { collection: 'planTemplates', list: (owner: string, id: string, generation: string, cursor?: string) =>
  listOutlineTitleHistory(owner, 'planTemplates', id, generation, cursor) } as const;

export type RowHistory = keyof typeof histories | 'seriesMembership';
export type RowHistoryContext = { params: Promise<{ collection: string; id: string }> };

export async function rowHistoryResponse(request: Request, context: RowHistoryContext, history: RowHistory): Promise<Response> {
  const startedAt = performance.now();
  const owner = await getRequiredAuthenticatedUid(request);
  if (!owner) return Response.json({ code: 'unauthenticated' }, { status: 401 });
  try {
    const { collection, id } = await context.params;
    const params = new URL(request.url).searchParams;
    const selected = history === 'seriesMembership' ? null
      : history === 'outlinePointPlacement' && collection === templatePointHistory.collection ? templatePointHistory
        : history === 'outlineTitle' && collection === templateTitleHistory.collection ? templateTitleHistory : histories[history];
    const generations = params.getAll('generation');
    if ((selected ? collection !== selected.collection : collection !== 'sermons' && collection !== 'groups')
      || [...params.keys()].some(key => key !== 'generation' && key !== 'cursor')
      || (selected ? generations.length !== 1 : generations.length > 1) || params.getAll('cursor').length > 1) {
      throw new DataEngineServerError('invalid-argument', 400);
    }
    assertDataEngineEnabled(collection);
    const generation = params.get('generation');
    const cursor = params.get('cursor') ?? undefined;
    const result = await withStore(async () => selected
      ? selected.list(owner, id, generation!, cursor)
      : listSeriesMembershipHistory(owner, collection as 'sermons' | 'groups', id,
        generation === '' ? null : generation ?? undefined, cursor), { startedAt });
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return serverErrorResponse(error);
  }
}
