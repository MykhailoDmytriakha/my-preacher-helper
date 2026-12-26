import { throwIfUsageCapReached } from '@/services/usageCapClient';
import { apiClient } from '@/utils/apiClient';
import { getAuthenticatedRequestHeaders, interfaceLanguageHeaders } from '@/utils/authenticatedRequest';
import { isThoughtAnswer, isThoughtPart, type DictionaryEntry, type ThoughtAnswer } from '@/utils/bibleThought';

import type { BibleId } from '@/utils/bibles';

/** `uid` — whose question it is: signed in meanwhile, another person does not ask it. */
async function ask(path: string, question: object, uid?: string | null): Promise<unknown> {
  const headers = await getAuthenticatedRequestHeaders(uid ?? undefined);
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

type Question = { bible: BibleId; phrase: string; found: string[]; beside: string[]; known?: { ideas: { name: string; words: string[] }[]; places: string[] }; dictionary?: DictionaryEntry[]; companions?: { of: string; words: string[] }[] };

/** The words of a phrase's thought and the verses a model remembers for it (`/api/bible/thought`): `found` — where its words stand, `beside` — verses linked with those, `known` — what is known already, when more is asked for, `dictionary` — the synonyms earlier searches gave for its words, `companions` — the words this Bible sets beside them. */
export async function fetchBibleThought(question: Question, uid?: string | null): Promise<ThoughtAnswer> {
  const thought = await ask('/api/bible/thought', question, uid);
  if (!isThoughtAnswer(thought)) throw new Error('The thought of a phrase came in another form');
  return thought;
}

/** Which of the `verses` say the thought of the phrase, and which say something else (`/api/bible/thought/saying`). */
export async function fetchVersesSaying(question: { bible: BibleId; phrase: string; thought: string; verses: string[] }, uid?: string | null): Promise<{ yes: string[]; no: string[] }> {
  const part = { kind: 'judged', ...(await ask('/api/bible/thought/saying', question, uid) as object | null) } as unknown;
  if (!isThoughtPart(part) || part.kind !== 'judged') throw new Error('The verses that say the thought came in another form');
  return { yes: part.yes, no: part.no };
}
