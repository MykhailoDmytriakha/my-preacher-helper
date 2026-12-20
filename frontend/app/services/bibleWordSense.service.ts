import { throwIfUsageCapReached } from '@/services/usageCapClient';
import { apiClient } from '@/utils/apiClient';
import { getAuthenticatedRequestHeaders, interfaceLanguageHeaders } from '@/utils/authenticatedRequest';

export type WordSenseQuestion = { translation: string; place: string; verse: string; word: string; others: { place: string; text: string }[] };
/** `same` and `other` — positions in the question's `others`: the verses that speak of the same thing, and of another one. */
export type WordSenseAnswer = { sense: string; same: number[]; other: number[]; close: string[] };

/** What a word means in its verse, asked of the model (`/api/bible/word-sense`). The app's usage notice shows a spent allowance. */
export async function askWordSense(question: WordSenseQuestion): Promise<WordSenseAnswer> {
  const headers = await getAuthenticatedRequestHeaders();
  const response = await apiClient('/api/bible/word-sense', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers, ...interfaceLanguageHeaders() },
    body: JSON.stringify(question),
    category: 'ai',
  });
  await throwIfUsageCapReached(response);
  if (!response.ok) throw new Error(`The sense of a word answered ${response.status}`);
  const body = await response.json() as Partial<WordSenseAnswer> | null;
  if (typeof body?.sense !== 'string' || !Array.isArray(body.same) || !Array.isArray(body.other) || !Array.isArray(body.close)) throw new Error('The sense of a word came in another form');
  const asked = (places: readonly unknown[]) => places.filter((at): at is number => Number.isInteger(at) && (at as number) >= 0 && (at as number) < question.others.length);
  return {
    sense: body.sense,
    same: asked(body.same),
    other: asked(body.other),
    close: body.close.filter((word): word is string => typeof word === 'string' && word.length > 0),
  };
}
