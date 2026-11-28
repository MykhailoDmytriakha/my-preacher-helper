import 'openai/shims/node';

import { NextResponse } from 'next/server';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { usageCapResponse } from '@/api/errors/usageCapResponse';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { findOccasionsByMeaning, type MeaningTopic } from '@clients/occasionMeaning.structured';

/**
 * POST /api/care/word/meaning — "find by meaning" in the word for the occasion.
 *
 * Body: `{ query: string, topics: { id, name }[] }` — the pastor's line and every topic he has, named
 * as he sees them. Answer: `{ topics: string[], words: string[] }` — topic ids from that list, most
 * helpful first, and a few short words for the situation, which his screen keeps as a reference so the
 * same words find the topics again at once and offline (`hooks/useOccasionWords.ts`). The route keeps
 * nothing of the line in the pastor's data; the AI telemetry logs the prompt as it logs every AI call
 * (`api/clients/aiTelemetry.server.ts`), for the prompt review the project runs.
 *
 * Auth first, before the body is read: the call spends the caller's AI allowance.
 */
const MAX_QUERY = 300;
const MAX_TOPICS = 600;

const isTopic = (value: unknown): value is MeaningTopic => {
  const topic = value as Partial<MeaningTopic> | null;
  return Boolean(topic) && typeof topic?.id === 'string' && topic.id.length > 0 && topic.id.length <= 80
    && typeof topic?.name === 'string' && topic.name.trim().length > 0 && topic.name.length <= 120;
};

export async function POST(request: Request) {
  const uid = await getRequiredAuthenticatedUid(request);
  if (!uid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { query?: unknown; topics?: unknown };
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    body = parsed as typeof body;
  } catch {
    return NextResponse.json({ error: 'The body must be a JSON object' }, { status: 400 });
  }
  const query = typeof body.query === 'string' ? body.query.trim().replace(/\s+/g, ' ') : '';
  if (!query || query.length > MAX_QUERY) return NextResponse.json({ error: `The query must be 1 to ${MAX_QUERY} characters` }, { status: 400 });
  if (!Array.isArray(body.topics) || !body.topics.length || body.topics.length > MAX_TOPICS || !body.topics.every(isTopic)) {
    return NextResponse.json({ error: `Topics must be 1 to ${MAX_TOPICS} of { id, name }` }, { status: 400 });
  }

  try {
    const answer = await findOccasionsByMeaning(query, body.topics.map((topic) => ({ id: topic.id, name: topic.name.trim() })), uid);
    return NextResponse.json(answer);
  } catch (error) {
    if (isUsageCapReachedError(error)) return usageCapResponse(error);
    console.error('Word for the occasion — find by meaning failed', error);
    return NextResponse.json({ error: 'Could not find topics by meaning' }, { status: 502 });
  }
}
