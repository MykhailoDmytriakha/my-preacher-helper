import 'openai/shims/node';

import { NextResponse } from 'next/server';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { usageCapResponse } from '@/api/errors/usageCapResponse';
import { verseNameOf, versePlacesOf, verseTextOf } from '@/services/bibleVerse.server';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { isBibleId } from '@/utils/bibles';
import { wordsOfText } from '@/utils/bibleSearch/words';
import { JUDGED_MOST, LONGEST_PHRASE, LONGEST_THOUGHT } from '@/utils/bibleThought';
import { askWhichSay } from '@clients/bibleSaying.structured';

/**
 * POST /api/bible/thought/saying — which of the verses found by the words say the thought of the phrase.
 *
 * Body: `{ bible, phrase, thought, verses }`: the phrase, its thought as `/api/bible/thought` told it, and the verses («John 3:16»).
 * Answer: `{ yes, no }`: those that say it and those that say something else; one the model passed over is in neither. Auth first, as there.
 */
const refused = (error: string, status = 400) => NextResponse.json({ error }, { status });
const lineOf = (value: unknown, longest: number): string | null => {
  const line = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return wordsOfText(line).length && line.length <= longest ? line : null;
};

export async function POST(request: Request) {
  const uid = await getRequiredAuthenticatedUid(request);
  if (!uid) return refused('Unauthorized', 401);

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return refused('The body must be a JSON object');
  const { bible, phrase: typed, thought: told, verses: named } = body as Record<string, unknown>;
  const phrase = lineOf(typed, LONGEST_PHRASE);
  const thought = lineOf(told, LONGEST_THOUGHT);
  if (!isBibleId(bible) || !phrase || !thought) return refused('The Bible, a phrase and its thought are required');
  const places = versePlacesOf(named, JUDGED_MOST);
  if (!places?.length) return refused(`1 to ${JUDGED_MOST} verses are required, each a place`);

  try {
    const verses = (await Promise.all(places.map(async (place) => ({ name: verseNameOf(place), text: await verseTextOf(place, bible) }))))
      .flatMap(({ name, text }) => (text ? [{ name, text }] : []));
    if (!verses.length) return refused('The verses must stand in this Bible');
    const { yes, no } = await askWhichSay({ bible, phrase, thought, verses }, uid);
    const named = (numbers: readonly number[]) => numbers.map((number) => verses[number - 1].name);
    return NextResponse.json({ yes: named(yes), no: named(no) });
  } catch (error) {
    if (isUsageCapReachedError(error)) return usageCapResponse(error);
    console.error('The verses found by the words could not be read for the thought', error);
    return refused('Could not read the verses for the thought', 502);
  }
}
