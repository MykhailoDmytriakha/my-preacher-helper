import 'openai/shims/node';

import { NextRequest, NextResponse } from 'next/server';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { askSermonStructure, SERMON_STRUCTURE_DEADLINE_MS } from '@/api/clients/sermonStructure.structured';
import { usageCapResponse } from '@/api/errors/usageCapResponse';
import { sermonsRepository } from '@/api/repositories/sermons.repository';
import { AI_RESULT_RESPONSE_BUDGET_MS, aiResultRecoveryForRequest, aiResultRecoveryRefusal } from '@/services/recoverableAiResult.server';
import { StoreUnavailableError, storeUnavailableResponse, withStore } from '@/services/storeAvailability.server';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { AI_RESULT_UNAVAILABLE } from '@/utils/aiResultOperation';
import { sermonStructureRequest } from '@/utils/sermonStructure';
import { RouteDeadlineError, withinDeadline } from '@/utils/withinDeadline';

export const dynamic = 'force-dynamic';

const refuse = (error: string, status: number, more: Record<string, unknown> = {}) => NextResponse.json({ error, ...more }, { status });

/** The model gave no structure: its time ran out, or its answer cannot be used. */
const noStructure = (timedOut = false) => timedOut
  ? refuse('Sermon structure timed out', 504, { code: 'deadline-exceeded', operationEnded: true })
  : refuse('Failed to build the sermon structure', 500, { code: AI_RESULT_UNAVAILABLE });

/**
 * POST /api/sermons/:id/propose-structure — the names of the points and sub-points of the whole sermon, from the thoughts the screen
 * holds, or the structure on the screen changed by what the preacher said. Nothing is written: he sees it and accepts it.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const startedAt = performance.now();
  const deadline = startedAt + SERMON_STRUCTURE_DEADLINE_MS;
  const inTime = <T>(work: () => Promise<T>, stage: string) => withinDeadline(work, deadline, () => new RouteDeadlineError(stage));
  try {
    const uid = await inTime(() => getRequiredAuthenticatedUid(request), 'while checking the caller');
    if (!uid) return refuse('User not authenticated', 401);
    const { id } = await params;
    const sermon = await inTime(() => withStore(() => sermonsRepository.fetchSermonById(id)), 'while reading the sermon');
    if (!sermon) return refuse('Sermon not found', 404);
    if (sermon.userId !== uid) return refuse('Forbidden', 403);
    const body = sermonStructureRequest.safeParse(await inTime(() => request.json().catch(() => null), 'while reading the request'));
    if (!body.success) return refuse('Request body does not match the expected shape', 400);
    const { recovery } = aiResultRecoveryForRequest(request, {
      ownerId: uid, source: ['sermon-structure-v1', id, body.data], deadline: startedAt + AI_RESULT_RESPONSE_BUDGET_MS,
    });
    const { structure, timedOut } = await askSermonStructure(id, body.data, uid, { recovery, deadline });
    return structure ? NextResponse.json({ structure }, { headers: { 'Cache-Control': 'no-store' } }) : noStructure(timedOut);
  } catch (error: unknown) {
    const recovery = aiResultRecoveryRefusal(error);
    if (recovery) return NextResponse.json(recovery.body, { status: recovery.status });
    if (isUsageCapReachedError(error)) return usageCapResponse(error);
    if (error instanceof StoreUnavailableError) return storeUnavailableResponse(error);
    if (error instanceof RouteDeadlineError) return noStructure(true);
    if (error instanceof Error && error.message === 'Sermon not found') return refuse('Sermon not found', 404);
    console.error('Error building the sermon structure:', error);
    return refuse('Failed to build the sermon structure', 500);
  }
}
