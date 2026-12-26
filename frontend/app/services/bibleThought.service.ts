import { throwIfUsageCapReached } from '@/services/usageCapClient';
import { apiClient } from '@/utils/apiClient';
import { getAuthenticatedRequestHeaders, interfaceLanguageHeaders } from '@/utils/authenticatedRequest';
import { isBibleThought, type BibleThought } from '@/utils/bibleThought';

import type { BibleId } from '@/utils/bibles';

async function ask(path: string, question: object): Promise<unknown> {
  const headers = await getAuthenticatedRequestHeaders();
  const response = await apiClient(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers, ...interfaceLanguageHeaders() },
    body: JSON.stringify(question),
    category: 'ai',
  });
  await throwIfUsageCapReached(response);
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
}

/** The verses that say what the phrase says (`/api/bible/thought`): `found` — where its words stand, `beside` — verses linked with those. */
export async function fetchBibleThought(question: { bible: BibleId; phrase: string; found: string[]; beside: string[] }): Promise<BibleThought> {
  const thought = await ask('/api/bible/thought', question);
  if (!isBibleThought(thought)) throw new Error('The thought of a phrase came in another form');
  return thought;
}

/** Which of the `verses` say the thought of the phrase (`/api/bible/thought/saying`). */
export async function fetchVersesSaying(question: { bible: BibleId; phrase: string; thought: string; verses: string[] }): Promise<string[]> {
  const answer = await ask('/api/bible/thought/saying', question) as { saying?: unknown } | null;
  if (!Array.isArray(answer?.saying) || !answer.saying.every((one): one is string => typeof one === 'string')) throw new Error('The verses that say the thought came in another form');
  return answer.saying;
}
