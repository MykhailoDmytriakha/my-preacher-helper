import { parseUsageCapError } from '@/services/usageLimits';
import { aiResultErrorCode, beginAiResultAttempt } from '@/utils/aiResultAttempt.client';
import { withStatus } from '@/utils/aiTimeFailure';
import { apiClient } from '@/utils/apiClient';
import { getAuthenticatedRequestHeaders } from '@/utils/authenticatedRequest';
import { resolveOwnerUid } from '@/utils/queryKeys';
import { sermonStructure, type SermonStructure, type SermonStructureRequest } from '@/utils/sermonStructure';

/**
 * Asks for the structure of a sermon. The same question asked again — the page was left, the signal was lost — brings the
 * answer already made instead of paying for another one (`aiResultAttempt.client.ts`); `acknowledge` ends that, once the
 * answer stands on the screen. `recoverOnly`: the month's allowance is spent — only an answer already made and paid for is
 * brought, never a new one.
 */
export async function askSermonStructure(sermonId: string, request: SermonStructureRequest, { recoverOnly = false } = {}): Promise<{ structure: SermonStructure; acknowledge: () => void }> {
  const ownerId = resolveOwnerUid();
  const path = `/api/sermons/${encodeURIComponent(sermonId)}/propose-structure`;
  const body = JSON.stringify(request);
  const headers = await getAuthenticatedRequestHeaders(ownerId ?? null);
  const attempt = await beginAiResultAttempt(ownerId, path, body, { recoverOnly });
  const response = await attempt.request(() => apiClient(path, {
    method: 'POST', category: 'ai', cache: 'no-store', body,
    headers: { 'Content-Type': 'application/json', ...headers, ...attempt.headers },
  }));
  const payload: unknown = await response.json().catch(() => null);
  attempt.assertOwner();
  if (!response.ok) {
    attempt.refused(response.status, payload);
    const cap = response.status === 429 ? parseUsageCapError(payload) : null;
    throw cap ?? Object.assign(withStatus(new Error(`Failed to build the sermon structure: ${response.status}`), response.status), { code: aiResultErrorCode(payload) });
  }
  return { structure: sermonStructure.parse((payload as { structure?: unknown } | null)?.structure), acknowledge: attempt.acknowledge };
}
