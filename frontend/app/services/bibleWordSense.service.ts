import { throwIfUsageCapReached } from '@/services/usageCapClient';
import { apiClient } from '@/utils/apiClient';
import { getAuthenticatedRequestHeaders, interfaceLanguageHeaders } from '@/utils/authenticatedRequest';
import { isWordSense, type WordSense } from '@/utils/wordSense';

import type { BibleId } from '@/utils/bibles';

/** `others` — the verses the search found by the word's forms and root, nearest first. `again` — the entry the person asks about once more. */
export type WordSenseQuestion = Pick<WordSense, 'bible' | 'verse' | 'term'> & { shown: string; others: string[]; again?: Pick<WordSense, 'verse' | 'term'> };
/** Where a device's catching up stands: the moment, and inside one catching up the very row (`bibleWordSenses.server.ts`). */
export type SensePlace = { at: number; row?: string };

const ADDRESS = '/api/bible/word-sense';

/** What a word means in its verse: from the map everyone shares, or asked of the model and kept there. */
export async function askWordSense(question: WordSenseQuestion): Promise<WordSense> {
  const headers = await getAuthenticatedRequestHeaders();
  const response = await apiClient(ADDRESS, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers, ...interfaceLanguageHeaders() },
    body: JSON.stringify(question),
    category: 'ai',
  });
  await throwIfUsageCapReached(response);
  if (!response.ok) throw new Error(`The sense of a word answered ${response.status}`);
  const sense: unknown = await response.json();
  if (!isWordSense(sense)) throw new Error('The sense of a word came in another form');
  return sense;
}

/** The answers about a Bible's words the map has taken since a moment, for a device catching up; `next` — where to go on from. */
export async function fetchSensesSince(bible: BibleId, { at, row }: SensePlace): Promise<{ senses: WordSense[]; next: SensePlace | null }> {
  const headers = await getAuthenticatedRequestHeaders();
  const response = await apiClient(`${ADDRESS}?${new URLSearchParams({ bible, since: String(at), ...(row && { row }) })}`, { headers });
  if (!response.ok) throw new Error(`The map of words answered ${response.status}`);
  const body = await response.json() as { senses?: unknown; next?: { at?: unknown; row?: unknown } | null } | null;
  const next = body?.next;
  return {
    senses: Array.isArray(body?.senses) ? body.senses.filter(isWordSense) : [],
    next: typeof next?.at === 'number' && typeof next.row === 'string' ? { at: next.at, row: next.row } : null,
  };
}
