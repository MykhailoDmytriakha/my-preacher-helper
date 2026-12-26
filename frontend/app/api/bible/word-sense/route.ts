import 'openai/shims/node';

import { NextResponse } from 'next/server';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { usageCapResponse } from '@/api/errors/usageCapResponse';
import { verseNameOf, versePlaceOf, versePlacesOf, verseTextOf } from '@/services/bibleVerse.server';
import { keepSense, readSense, senseOf, sensesSince, type SensePlace } from '@/services/bibleWordSenses.server';
import { consumeSlidingWindowRateLimit } from '@/services/rateLimit.server';
import { storeFailureResponse, withStore } from '@/services/storeAvailability.server';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { getLocalizedAbbrev } from '@/utils/bibleBooks';
import { BIBLES, isBibleId } from '@/utils/bibles';
import { wordsOfText } from '@/utils/bibleSearch/words';
import { senseHolds, VERSES_ASKED } from '@/utils/wordSense';
import { askWordSense } from '@clients/wordSense.structured';

import type { VersePlace } from '@/utils/versification';

/**
 * /api/bible/word-sense — what a word means in its verse, and where else this Bible speaks of the same thing.
 *
 * POST `{ bible, verse, term, shown, others }`: the verse («Revelation 3:19»), the word as compared and as printed, and the verses
 * the search found by its forms and root. Answer: the entry of the map (`utils/wordSense.ts`), from the database when the word was
 * asked before by anyone, else from the model, and kept. The words of every verse are read here, from the app's own Bible: what
 * goes into a map for everyone does not come from a browser.
 * POST with `again: { verse, term }` — the person asks once more, looking at that entry (the owner, 2026-12-20: «перезапустить
 * поиск не с тем, чтобы стереть слова, а чтобы проверить или добавить новые»): the model judges the verses anew and is asked for
 * other close words; the words of the entry stay, and the new answer takes its place in the map.
 * GET `?bible=<id>&since=<milliseconds>[&row=<id>]`: the entries of a Bible kept since, for a device catching up.
 * Auth first, before the body is read: a question spends the caller's AI allowance.
 */
/** A row of the map, as `next` names it. */
const ROW = /^[0-9a-f]{40}$/;
/** A device catches up once an hour with the Bible it reads, a new one in a few passes; the day's reads are shared by the whole app. */
const PASSES_AN_HOUR = 20;
const isText = (value: unknown, longest: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= longest;

/** The entry a person asks about once more: its verse and its word. */
function entryOf(value: unknown): { verse: string; term: string } | null {
  const { verse, term } = (value ?? {}) as Record<string, unknown>;
  const at = versePlaceOf(verse);
  return at && isText(term, 40) ? { verse: verseNameOf(at), term } : null;
}

/** «скинию Молохову» over «скинию» is the verse again, twice for its two words (the owner, 2026-12-25): then the word stands alone; so it does when a Russian
 * or Ukrainian word was explained in English. */
const CYRILLIC = /\p{Script=Cyrillic}/u;
const LETTERS = /\p{L}/gu;
const saysMore = (sense: string, verse: string) => {
  const own = new Set(wordsOfText(verse));
  const words = wordsOfText(sense);
  const script = CYRILLIC.test(verse) ? CYRILLIC : /\p{Script=Latin}/u;
  return (sense.match(LETTERS) ?? []).every((letter) => script.test(letter)) && words.filter((word) => !own.has(word)).length * 2 >= words.length && words.length > 0;
};

const refused = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(request: Request) {
  const startedAt = performance.now();
  const uid = await getRequiredAuthenticatedUid(request);
  if (!uid) return refused('Unauthorized', 401);

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return refused('The body must be a JSON object');
  const { bible, verse, term, shown, others, again } = body as Record<string, unknown>;
  const at = versePlaceOf(verse);
  if (!isBibleId(bible) || !at || !isText(term, 40) || !isText(shown, 60)) return refused('The Bible, the verse and the word are required');
  const places = versePlacesOf(others, VERSES_ASKED);
  if (!places) return refused(`The other verses must be at most ${VERSES_ASKED} places`);
  const seen = again === undefined ? null : entryOf(again);
  if (again !== undefined && !seen) return refused('The entry asked about again is a verse and a word');

  try {
    const text = await verseTextOf(at, bible);
    // The word must stand in the verse: the question, and the map after it, are about this Bible and nothing else.
    if (!text || !text.includes(shown) || wordsOfText(shown)[0] !== term) return refused('The verse does not have this word');
    const asked = { bible, verse: verseNameOf(at), term };
    const known = seen ? null : await readSense(asked, startedAt);
    if (known && senseHolds(known, places.length)) return NextResponse.json(known);
    // Asked once more, the words of the entry seen must be in hand. It speaks for this verse only if it is of it or named it.
    const entry = seen ? await senseOf({ bible, ...seen }, startedAt) : known;
    const speaks = entry && ((entry.verse === asked.verse && entry.term === term) || entry.same.includes(asked.verse)) ? entry : null;
    const given = speaks?.close ?? [];

    const { language } = BIBLES[bible];
    const named = (place: VersePlace) => `${getLocalizedAbbrev(place.book, language)} ${place.chapter}:${place.verse}`;
    const found = (await Promise.all(places.map(async (place) => ({ key: verseNameOf(place), place: named(place), text: await verseTextOf(place, bible) }))))
      .flatMap((one) => (one.text ? [{ ...one, text: one.text }] : []));
    const answer = await askWordSense({ bible, place: named(at), verse: text, word: shown, others: found, given }, uid);
    const keys = (numbers: readonly number[]) => numbers.map((number) => found[number].key);
    const same = keys(answer.same);
    const other = keys(answer.other);
    // Told once to be of one sense, two verses stay so until told otherwise: what a person wrote at the one is read at the other.
    if (speaks && speaks.verse !== asked.verse && !same.includes(speaks.verse) && !other.includes(speaks.verse)) same.push(speaks.verse);
    const sense = { ...asked, sense: saysMore(answer.sense, text) ? answer.sense : '', same, other, close: [...new Set([...given, ...answer.close])], asked: found.length, at: Date.now() };
    return NextResponse.json(await keepSense(sense));
  } catch (error) {
    if (isUsageCapReachedError(error)) return usageCapResponse(error);
    console.error('The sense of a word in its verse could not be asked', error);
    return storeFailureResponse(error) ?? refused('Could not ask about the word', 502);
  }
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const uid = await getRequiredAuthenticatedUid(request);
  if (!uid) return refused('Unauthorized', 401);
  const asked = new URL(request.url).searchParams;
  const bible = asked.get('bible');
  const since = Number(asked.get('since') ?? 0);
  const row = asked.get('row') ?? undefined;
  if (!isBibleId(bible) || !Number.isSafeInteger(since) || since < 0 || (row !== undefined && !ROW.test(row))) return refused('A Bible and a moment in milliseconds are required');
  const from: SensePlace = { at: since, row };
  try {
    const budget = await withStore(() => consumeSlidingWindowRateLimit({ scope: 'bible-word-senses', key: uid, limit: PASSES_AN_HOUR, windowMs: 60 * 60 * 1000 }), { startedAt });
    if (!budget.allowed) return NextResponse.json({ error: 'Asked too often' }, { status: 429, headers: { 'Retry-After': String(Math.ceil(budget.retryAfterMs / 1000)) } });
    return NextResponse.json(await sensesSince(bible, from, startedAt));
  } catch (error) {
    return storeFailureResponse(error) ?? refused('Could not read the map of words', 502);
  }
}
