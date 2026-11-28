import { throwIfUsageCapReached } from '@/services/usageCapClient';
import { apiClient } from '@/utils/apiClient';
import { getAuthenticatedRequestHeaders, interfaceLanguageHeaders } from '@/utils/authenticatedRequest';

export type MeaningAnswer = { topics: string[]; words: string[] };

/**
 * "Find by meaning" from the screen of the word for the occasion: the pastor's line and every topic
 * he has, as he sees them named; the answer — topic ids most helpful first and a few words for the
 * situation (`/api/care/word/meaning`). A cap on his AI allowance arrives as the app's usage error,
 * which the app's usage notice already shows.
 */
export async function findByMeaning(query: string, topics: readonly { id: string; name: string }[]): Promise<MeaningAnswer> {
  const headers = await getAuthenticatedRequestHeaders();
  const response = await apiClient('/api/care/word/meaning', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers, ...interfaceLanguageHeaders() },
    body: JSON.stringify({ query, topics }),
    category: 'ai',
  });
  await throwIfUsageCapReached(response);
  if (!response.ok) throw new Error(`Find by meaning answered ${response.status}`);
  const body = await response.json() as Partial<MeaningAnswer> | null;
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
  return { topics: strings(body?.topics), words: strings(body?.words) };
}
