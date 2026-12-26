import 'openai/shims/node';

import { NextResponse } from 'next/server';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { usageCapResponse } from '@/api/errors/usageCapResponse';
import { verseNameOf, versePlacesOf, verseTextOf } from '@/services/bibleVerse.server';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { isBibleId, type BibleId } from '@/utils/bibles';
import { wordsOfText } from '@/utils/bibleSearch/words';
import { BESIDE_ASKED, FOUND_ASKED, LONGEST_PHRASE, type BibleThought, type CloseOf, type ThoughtShade } from '@/utils/bibleThought';
import { placesIn, type VersePlace } from '@/utils/versification';
import { askBibleThought, type ThoughtVerse } from '@clients/bibleThought.structured';
import { singleWords } from '@clients/wordSense.structured';

import type { BibleThoughtResponse } from '@/config/schemas/zod';

/**
 * POST /api/bible/thought — the verses that say what a phrase says, in this Bible.
 *
 * Body: `{ bible, phrase, found, beside }`: the phrase, the verses its words were found in («Amos 4:11») and those the cross
 * references link with them. Answer: `BibleThought`. The words of every verse are read here, from the app's own Bible, and a verse
 * the model names is given back only when the words it quotes stand there. Nothing is kept for others: a line typed is the person's,
 * its answer lives on his device (`components/bible/search/thoughts.ts`). The AI telemetry logs the question as it logs every AI
 * call (`api/clients/aiTelemetry.server.ts`), for the prompt review the project runs.
 * Auth first, before the body is read: a question spends the caller's AI allowance.
 */
const refused = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** So many different words must be quoted, and so much of them stand in the verse: a form may be another, a word left out. */
const FEWEST_WORDS = 3;
const ENOUGH_OF_WORDS = 0.6;

/** Where the words quoted stand: in the verse named, in the one the King James numbers so («Psalm 112:4»), or a verse away. */
async function placeOfWords(named: VersePlace, quoted: string, bible: BibleId): Promise<VersePlace | null> {
  const words = [...new Set(wordsOfText(quoted))];
  if (words.length < FEWEST_WORDS || ![named.chapter, named.verse].every((number) => Number.isInteger(number) && number > 0)) return null;
  const near = [named, ...placesIn(bible, 'kjv', named), { ...named, verse: named.verse - 1 }, { ...named, verse: named.verse + 1 }];
  let best: { place: VersePlace; share: number } | null = null;
  for (const place of near) {
    const text = place.verse > 0 ? await verseTextOf(place, bible) : null;
    const stands = new Set(text ? wordsOfText(text) : []);
    const share = words.filter((word) => stands.has(word)).length / words.length;
    if (share >= ENOUGH_OF_WORDS && (!best || share > best.share)) best = { place, share };
  }
  return best?.place ?? null;
}

/**
 * Of the verses linked with those found, the ones that share a word with the phrase, near enough by its beginning: the links go from
 * every part of a verse, and the rest led «будь ревностен и покайся» to the rebuke of Revelation 3:19 (measured 2026-12-25).
 */
const SHORTEST_STEM = 4;
function sharingWord(verses: readonly ThoughtVerse[], phrase: string): ThoughtVerse[] {
  const stems = wordsOfText(phrase).filter((word) => word.length >= SHORTEST_STEM).map((word) => word.slice(0, Math.max(SHORTEST_STEM, word.length - 2)));
  return verses.filter(({ text }) => wordsOfText(text).some((word) => stems.some((stem) => word.startsWith(stem))));
}

/** The sides of the thought with the verses that stand here, each verse once, under the first side that names it. */
async function shadesOf(named: BibleThoughtResponse['shades'], bible: BibleId): Promise<ThoughtShade[]> {
  const stands = await Promise.all(named.map(({ places }) => Promise.all(places.map(({ words, ...place }) => placeOfWords(place, words, bible)))));
  const taken = new Set<string>();
  return named.flatMap(({ says }, at) => {
    const places = stands[at].flatMap((place) => (place ? [verseNameOf(place)] : [])).filter((place) => !taken.has(place) && taken.add(place));
    return places.length ? [{ says: says.trim(), places }] : [];
  });
}

const CLOSE_OF_ONE = 12;
/** The close words of the words the phrase really has, each word once. */
function closeOf(named: readonly CloseOf[], phrase: string): CloseOf[] {
  const own = new Set(wordsOfText(phrase));
  const close = new Map<string, string[]>();
  named.forEach(({ of, words }) => {
    const [term] = wordsOfText(of);
    const near = singleWords(words, CLOSE_OF_ONE);
    if (term && own.has(term) && near.length && !close.has(term)) close.set(term, near);
  });
  return [...close].map(([of, words]) => ({ of, words }));
}

export async function POST(request: Request) {
  const uid = await getRequiredAuthenticatedUid(request);
  if (!uid) return refused('Unauthorized', 401);

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return refused('The body must be a JSON object');
  const { bible, phrase: typed, found, beside } = body as Record<string, unknown>;
  const phrase = typeof typed === 'string' ? typed.trim().replace(/\s+/g, ' ') : '';
  if (!isBibleId(bible) || !wordsOfText(phrase).length || phrase.length > LONGEST_PHRASE) return refused(`The Bible and a phrase of 1 to ${LONGEST_PHRASE} characters are required`);
  const foundPlaces = versePlacesOf(found, FOUND_ASKED);
  const besidePlaces = versePlacesOf(beside, BESIDE_ASKED);
  if (!foundPlaces || !besidePlaces) return refused(`At most ${FOUND_ASKED} verses found and ${BESIDE_ASKED} beside them, each a place`);

  try {
    if ((await Promise.all(foundPlaces.map((place) => verseTextOf(place, bible)))).some((text) => text === null)) return refused('A verse found must stand in this Bible');
    const read = async (places: readonly VersePlace[]) => (await Promise.all(places.map(async (place) => ({ name: verseNameOf(place), text: await verseTextOf(place, bible) }))))
      .flatMap(({ name, text }) => (text ? [{ name, text }] : []));
    const answer = await askBibleThought({ bible, phrase, found: await read(foundPlaces), beside: sharingWord(await read(besidePlaces), phrase) }, uid);
    const thought: BibleThought = { thought: answer.thought.trim(), shades: await shadesOf(answer.shades, bible), close: closeOf(answer.close, phrase) };
    return NextResponse.json(thought);
  } catch (error) {
    if (isUsageCapReachedError(error)) return usageCapResponse(error);
    console.error('The thought of a phrase could not be asked', error);
    return refused('Could not search by the thought', 502);
  }
}
