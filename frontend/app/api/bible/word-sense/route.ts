import 'openai/shims/node';

import { NextResponse } from 'next/server';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { usageCapResponse } from '@/api/errors/usageCapResponse';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { askWordSense, type WordSenseVerse } from '@clients/wordSense.structured';

/**
 * POST /api/bible/word-sense — what a word means in its verse, and where else this Bible says the same.
 *
 * Body: `{ translation, place, verse, word, others: { place, text }[] }` — the verse as the person reads it, the word he took from
 * it, and the verses the search found by its forms and root. Answer: `{ sense, same, other, close }`; `same` and `other` are positions in `others`.
 * The route keeps nothing: the person's device keeps the answer with his own data, so the same word of the same verse is not
 * asked again. Auth first, before the body is read: the call spends the caller's AI allowance.
 */
const MAX_OTHERS = 120;
const MAX_VERSE = 1200;
const isText = (value: unknown, longest: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= longest;
const isVerse = (value: unknown): value is WordSenseVerse => {
  const verse = value as Partial<WordSenseVerse> | null;
  return Boolean(verse) && isText(verse?.place, 60) && isText(verse?.text, MAX_VERSE);
};

export async function POST(request: Request) {
  const uid = await getRequiredAuthenticatedUid(request);
  if (!uid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'The body must be a JSON object' }, { status: 400 });
  }
  const { translation, place, verse, word, others } = body;
  if (!isText(translation, 80) || !isText(place, 60) || !isText(verse, MAX_VERSE) || !isText(word, 60)) {
    return NextResponse.json({ error: 'The translation, the place, the verse and the word are required' }, { status: 400 });
  }
  if (!Array.isArray(others) || others.length > MAX_OTHERS || !others.every(isVerse)) {
    return NextResponse.json({ error: `The other verses must be at most ${MAX_OTHERS} of { place, text }` }, { status: 400 });
  }

  try {
    return NextResponse.json(await askWordSense({ translation, place, verse, word, others: others.map((other) => ({ place: other.place, text: other.text })) }, uid));
  } catch (error) {
    if (isUsageCapReachedError(error)) return usageCapResponse(error);
    console.error('The sense of a word in its verse could not be asked', error);
    return NextResponse.json({ error: 'Could not ask about the word' }, { status: 502 });
  }
}
