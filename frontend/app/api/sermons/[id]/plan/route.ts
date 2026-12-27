import { createHash } from 'node:crypto';

import 'openai/shims/node';

import { NextRequest, NextResponse } from 'next/server';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { AiResultUnavailableError } from '@/api/errors/aiResultRecovery.server';
import { usageCapResponse } from '@/api/errors/usageCapResponse';
import { refuseLegacyWriteRoute } from '@/data-engine/legacyBoundary.server';
import { AI_RESULT_RESPONSE_BUDGET_MS, aiResultRecoveryForRequest, aiResultRecoveryRefusal } from '@/services/recoverableAiResult.server';
import { StoreUnavailableError, storeUnavailableResponse, withStore } from '@/services/storeAvailability.server';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { AI_RESULT_NOT_STARTED, AI_RESULT_OPERATION_HEADER, AI_RESULT_RECOVERY_ONLY_HEADER } from '@/utils/aiResultOperation';
import { requestLanguage } from '@/utils/appLocale';
import { sermonLanguage } from '@/utils/documentLanguage';
import { notePlanContextKey } from '@/utils/notePlan';
import { planEditRequest, type PlanEditRequest } from '@/utils/planEdits';
import { PLAN_RESULT_OPENING_HEADER, planResultOrigin } from '@/utils/planResultOrigin';
import { getVisualOrderedThoughtsForOutlinePoint } from '@/utils/sermonVisualOrder';
import { buildSubPointRenderableEntries, flattenSubPointRenderableEntries, normalizeSubPointId } from '@/utils/subPoints';
import { generatePlanPointContent, recoverPlanPointContent } from '@clients/planPoint.structured';
import { editPlanPointContent } from '@clients/planPointEdit.structured';
import { PLAN_STYLES, type PlanStyle } from '@clients/planTypes';
import { sermonsRepository } from '@repositories/sermons.repository';

import { handleNotePlanProposal, NotePlanRefusal } from './notePlanProposal.server';



export const dynamic = 'force-dynamic';
const PLAN_POINT_MODEL_BUDGET_MS = 45_000;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, max-age=0, must-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
} as const;

function jsonNoStore(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  Object.entries(NO_STORE_HEADERS).forEach(([key, value]) => {
    headers.set(key, value);
  });
  return NextResponse.json(body, { ...init, headers });
}

// Error message constants
const ERROR_MESSAGES = {
  UNKNOWN_ERROR: 'Unknown error occurred',
  SERMON_NOT_FOUND: 'Sermon not found',
} as const;

// Use the SermonContent interface from models.ts

// GET /api/sermons/:id/plan?section=introduction|main|conclusion - generates plan for specific section
// GET /api/sermons/:id/plan?outlinePointId=<id> - generates content for a specific outline point
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const startedAt = performance.now();
  const uid = await getRequiredAuthenticatedUid(request);
  if (!uid) {
    return jsonNoStore({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const section = request.nextUrl.searchParams.get('section');
  const outlinePointId = request.nextUrl.searchParams.get('outlinePointId');
  const style = request.nextUrl.searchParams.get('style') as PlanStyle | null;

  console.log('GET /api/sermons/:id/plan - section:', section, 'outlinePointId:', outlinePointId, 'style:', style);

  // If outlinePointId is provided, generate content for the specific outline point
  if (outlinePointId) {
    return generateSermonPointContent(request, id, outlinePointId, uid, style || 'memory', startedAt);
  }

  // A whole section generated and SAVED here is the legacy write road; only shipped bundles ask for
  // it. The plan is written only through the data engine, so it gets the 426 refusal.
  return refuseLegacyWriteRoute(request);
}

// Helper function to generate content for a specific outline point
async function generateSermonPointContent(
  request: NextRequest,
  sermonId: string,
  outlinePointId: string,
  uid: string,
  style: PlanStyle,
  startedAt: number,
  /** A round of his edits over the plan he has, in place of a plan made anew. */
  edit?: PlanEditRequest,
) {
  try {
    // Fetch the sermon
    const sermon = await withStore(() => sermonsRepository.fetchSermonById(sermonId));
    if (!sermon) {
      return jsonNoStore({ error: ERROR_MESSAGES.SERMON_NOT_FOUND }, { status: 404 });
    }
    if (sermon.userId !== uid) {
      return jsonNoStore({ error: 'Forbidden' }, { status: 403 });
    }
    const openingKey = request.headers?.get(PLAN_RESULT_OPENING_HEADER);
    const origin = openingKey && planResultOrigin.safeParse({
      sermonId, mode: 'thoughts', pointId: outlinePointId, style, openingKey, ...(edit && { edit: edit.round }),
      contextKey: createHash('sha256').update(notePlanContextKey(sermon, outlinePointId)).digest('hex'),
    });
    const operation = request.headers?.has(AI_RESULT_OPERATION_HEADER) ? aiResultRecoveryForRequest(request, {
      ownerId: uid,
      // A round of edits is the request of these very words over this very plan: another one is never given its answer.
      source: edit ? ['sermon-plan-point-edit-v1', sermonId, outlinePointId, style, edit] : ['sermon-plan-point-v1', sermonId, outlinePointId, style],
      ...(origin && origin.success && { plan: origin.data }),
      deadline: startedAt + AI_RESULT_RESPONSE_BUDGET_MS,
    }) : undefined;
    if (request.headers?.get(AI_RESULT_RECOVERY_ONLY_HEADER) === '1') {
      if (!operation) return jsonNoStore({ error: 'An operation ID is required to recover a plan result' }, { status: 400 });
      return jsonNoStore(await recoverPlanPointContent(operation.recovery));
    }

    const section = (['introduction', 'main', 'conclusion'] as const)
      .find((key) => sermon.outline?.[key].some((point) => point.id === outlinePointId));
    const outlinePoint = section && sermon.outline?.[section].find((point) => point.id === outlinePointId);

    if (!outlinePoint || !section) {
      return jsonNoStore(
        { error: 'SermonOutline point not found in sermon structure' },
        { status: 404 }
      );
    }

    // A sub-point this screen has not seen would come back emptied, and the words of one that is gone would be passed by.
    const nodeIds = [outlinePoint.id, ...(outlinePoint.subPoints ?? []).map(({ id }) => id)];
    if (edit && (Object.keys(edit.cells).length !== nodeIds.length || nodeIds.some((nodeId) => !Object.hasOwn(edit.cells, nodeId)))) {
      return jsonNoStore({ error: 'The structure of the point has changed' }, { status: 409 });
    }

    // Find thoughts related to this outline point in the shared visual order.
    // A thought begun and left empty says nothing: the model is not asked about it.
    const relatedThoughts = getVisualOrderedThoughtsForOutlinePoint(sermon, outlinePointId).filter(({ text }) => /[\p{L}\p{N}]/u.test(text));

    if (relatedThoughts.length === 0 && !edit) {
      return jsonNoStore(
        { error: 'No thoughts associated with this outline point' },
        { status: 400 }
      );
    }

    // The preacher's own marks travel with each thought: they say what he does there — reads, explains, applies.
    const thoughts = flattenSubPointRenderableEntries(
      buildSubPointRenderableEntries(
        relatedThoughts.map(({ id, text, tags, position, subPointId }) => ({
          id, content: text, tags, position, subPointId: normalizeSubPointId(subPointId, outlinePoint.subPoints),
        })),
        outlinePoint.subPoints
      )
    );
    const input = {
      sermonTitle: sermon.title, sermonVerse: sermon.verse, point: outlinePoint.text, section, thoughts, subPoints: outlinePoint.subPoints, style,
      documentLanguage: sermonLanguage(sermon), interfaceLanguage: requestLanguage(request),
    };
    const work = operation && { recovery: operation.recovery, deadline: startedAt + PLAN_POINT_MODEL_BUDGET_MS };
    const keyFragments = relatedThoughts.reduce((acc: string[], thought) => {
      if (thought.keyFragments && thought.keyFragments.length > 0) {
        return acc.concat(thought.keyFragments);
      }
      return acc;
    }, []);

    // Generate the content using the AI client; a plan made anew also reads the points beside it.
    const { success, ...answer } = edit
      ? await editPlanPointContent({ ...input, pointId: outlinePointId, edit }, uid, work)
      : await generatePlanPointContent({
        ...input, keyFragments, context: (await sermonsRepository.fetchAdjacentOutlinePoints(sermonId, outlinePointId)) || undefined,
      }, uid, work);

    if (!success) {
      return jsonNoStore(
        { error: 'Failed to generate content for outline point', ...(operation && { operationEnded: true }) },
        { status: 500 }
      );
    }

    return jsonNoStore(answer);
  } catch (error: unknown) {
    if (error instanceof AiResultUnavailableError && error.reason === 'missing') {
      return jsonNoStore({ code: AI_RESULT_NOT_STARTED, error: 'The plan generation has not registered yet' }, { status: 409 });
    }
    const recoveryFailure = aiResultRecoveryRefusal(error);
    if (recoveryFailure) return jsonNoStore(recoveryFailure.body, { status: recoveryFailure.status });
    if (isUsageCapReachedError(error)) return usageCapResponse(error);
    if (error instanceof StoreUnavailableError) return storeUnavailableResponse(error);
    console.error(`Error generating content for outline point ${outlinePointId}:`, error);
    return jsonNoStore(
      { error: 'Failed to generate content', details: (error as Error).message },
      { status: 500 }
    );
  }
}

/**
 * Generate a note-backed proposal, or — with `?outlinePointId=` in the address — take a round of his edits over the plan
 * of a point (`utils/planEdits.ts`). Only the editor can accept and save the text.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const startedAt = performance.now();
  const uid = await getRequiredAuthenticatedUid(request);
  if (!uid) return jsonNoStore({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const editedPointId = request.nextUrl?.searchParams.get('outlinePointId');
  if (editedPointId) {
    const edit = planEditRequest.safeParse(await request.json().catch(() => null));
    if (!edit.success || !request.headers.has(AI_RESULT_OPERATION_HEADER)) return jsonNoStore({ error: 'Invalid request' }, { status: 400 });
    const style = PLAN_STYLES.find((known) => known === request.nextUrl.searchParams.get('style')) ?? 'memory';
    return generateSermonPointContent(request, id, editedPointId, uid, style, startedAt, edit.data);
  }
  try {
    return jsonNoStore(await handleNotePlanProposal(request, uid, id, requestLanguage(request), startedAt));
  } catch (error) {
    if (error instanceof NotePlanRefusal) return jsonNoStore({ error: error.message }, { status: error.status });
    if (error instanceof AiResultUnavailableError && error.reason === 'missing') {
      return jsonNoStore({ code: AI_RESULT_NOT_STARTED, error: 'The plan generation has not registered yet' }, { status: 409 });
    }
    const recoveryFailure = aiResultRecoveryRefusal(error);
    if (recoveryFailure) return jsonNoStore(recoveryFailure.body, { status: recoveryFailure.status });
    if (isUsageCapReachedError(error)) return usageCapResponse(error);
    if (error instanceof StoreUnavailableError) return storeUnavailableResponse(error);
    if (error instanceof SyntaxError) return jsonNoStore({ error: 'Invalid request' }, { status: 400 });
    console.error('Note plan generation failed', error);
    return jsonNoStore({ error: 'generationFailed' }, { status: 500 });
  }
}

/** PUT stays for shipped bundles: the plan text is written only through the data engine (426 refusal). */
export async function PUT(request: Request) {
  return refuseLegacyWriteRoute(request);
}
