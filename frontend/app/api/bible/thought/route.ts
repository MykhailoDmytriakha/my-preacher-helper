import 'openai/shims/node';

import { NextResponse } from 'next/server';

import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { usageCapResponse } from '@/api/errors/usageCapResponse';
import { verseNameOf, versePlacesOf, verseTextOf } from '@/services/bibleVerse.server';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { isBibleId, type BibleId } from '@/utils/bibles';
import { asksSomething } from '@/utils/bibleSearch/asking';
import { lettersApart } from '@/utils/bibleSearch/similar';
import { wordsOfText } from '@/utils/bibleSearch/words';
import { BESIDE_ASKED, ENTRIES_MOST, FOUND_ASKED, IDEAS_MOST, LONGEST_LINE, LONGEST_PHRASE, LONGEST_THOUGHT, MEANT_MOST, PLACES_MOST, SETS_MOST, WORDS_MOST, WORDS_OF_SET, type DictionaryEntry, type ThoughtAnswer, type ThoughtShade } from '@/utils/bibleThought';
import { placesIn, type VersePlace } from '@/utils/versification';
import { askBibleThought, type Companions, type KnownThought, type ThoughtVerse } from '@clients/bibleThought.structured';
import { singleWords } from '@clients/wordSense.structured';

import type { BibleThoughtResponse } from '@/config/schemas/zod';

/**
 * POST /api/bible/thought — the verses that say what a phrase says, in this Bible.
 *
 * Body: `{ bible, phrase, found, beside, known?, dictionary?, companions? }`: the phrase, the verses its words were found in («Amos 4:11») and those the cross
 * references link with them. `known` — what he has already, when he asks for more; `dictionary` — the synonyms earlier searches
 * gave for its words, `companions` — the words this Bible sets beside them. Answer: `ThoughtAnswer`. The words of every verse are read here, from the app's own Bible, and a verse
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

const WORDS_OF_IDEA = 30;
const LONGEST_NAME = 80;
/** The parts of the idea with their words, each single and once; and the sets of them. */
function mapOf({ ideas, sets }: Pick<BibleThoughtResponse, 'ideas' | 'sets'>): Pick<ThoughtAnswer, 'ideas' | 'sets'> {
  return {
    ideas: ideas.flatMap(({ name, of, sense, words }) => {
      const single = singleWords(words, WORDS_OF_IDEA);
      return single.length && name.trim() ? [{ name: name.trim().slice(0, LONGEST_NAME), of: of.trim().slice(0, LONGEST_NAME), sense: sense.trim().slice(0, LONGEST_PHRASE), words: single }] : [];
    }).slice(0, IDEAS_MOST),
    sets: sets.flatMap((set) => {
      const single = singleWords(set, WORDS_OF_SET + 1);
      // A set with a word lost would find far more than it says.
      return single.length && single.length === set.length && single.length <= WORDS_OF_SET ? [single] : [];
    }).slice(0, SETS_MOST),
  };
}

/** A line longer than this is a thought told aloud. */
const SPOKEN_WORDS = 12;
/** The words and sets of the second answer join the parts of the first: parts of its own would name the same thing twice. */
function withWordsOf(answer: BibleThoughtResponse, rest: BibleThoughtResponse): Pick<BibleThoughtResponse, 'ideas' | 'sets'> {
  const same = (a: string, b: string) => wordsOfText(a).join(' ') === wordsOfText(b).join(' ');
  return {
    ideas: answer.ideas.map((idea, at) => ({ ...idea, words: [...idea.words, ...rest.ideas.filter((one, place) => same(one.name, idea.name) || (one.of && same(one.of, idea.of)) || (answer.ideas.length === 1 && place === at)).flatMap(({ words }) => words)] })),
    sets: [...answer.sets, ...rest.sets],
  };
}

/** The entries of his dictionary for the words of the phrase; null — not in their form. */
function dictionaryOf(value: unknown): DictionaryEntry[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > ENTRIES_MOST) return null;
  const read = value.map((one: Partial<Record<keyof DictionaryEntry, unknown>> | null) => {
    const [of] = singleWords(typeof one?.of === 'string' ? [one.of] : [], 1);
    return of && typeof one?.sense === 'string' && one.sense.length <= LONGEST_PHRASE && Array.isArray(one.words) && one.words.length <= WORDS_MOST
      ? { of, sense: one.sense.trim().replace(/\s+/g, ' '), words: singleWords(one.words.filter((word) => typeof word === 'string'), WORDS_MOST), out: singleWords(Array.isArray(one.out) ? one.out.slice(0, WORDS_MOST).filter((word) => typeof word === 'string') : [], WORDS_MOST) } : null;
  });
  return read.every((one) => one !== null) ? read : null;
}

const COMPANIONS_OF = 6;
const COMPANIONS_MOST = 12;
/** The words this Bible sets beside the words of the phrase; null — not in their form. */
function companionsOf(value: unknown): Companions[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > COMPANIONS_OF) return null;
  const read = value.map((one: { of?: unknown; words?: unknown } | null) => {
    const [of] = singleWords(typeof one?.of === 'string' ? [one.of] : [], 1);
    return of && Array.isArray(one?.words) ? { of, words: singleWords(one.words.slice(0, COMPANIONS_MOST).filter((word) => typeof word === 'string'), COMPANIONS_MOST) } : null;
  });
  return read.every((one) => one !== null) ? read : null;
}

/** So much of the letters dictation may have got wrong; more — the model reworded the phrase as the Bible has it, and his own words are lost. */
const MISHEARD_MOST = 0.3;
function isMisheard(phrase: string, said: string): boolean {
  const [written, heard] = [phrase, said].map((line) => wordsOfText(line).join(''));
  const most = Math.ceil(written.length * MISHEARD_MOST);
  return wordsOfText(phrase).join(' ') !== wordsOfText(said).join(' ') && heard.length > 0 && lettersApart(written, heard, most) <= most;
}

const ABOUT_WORDS = 4;
/** What the question is about, by his own words where the model kept them: «пост» of «стихи о посте» is his, near enough by its beginning. */
function aboutOf(named: string, phrase: string): string {
  const his = wordsOfText(phrase);
  const words = wordsOfText(named).filter((word) => word.length > 2).slice(0, ABOUT_WORDS);
  const kept = words.filter((word) => his.some((one) => one.startsWith(word.slice(0, Math.max(3, word.length - 2)))));
  return (kept.length ? kept : words).join(' ');
}

/** What the person has already, when he asks for more; undefined — a first question, null — not in its form. */
function knownOf(value: unknown): KnownThought | null | undefined {
  if (value === undefined) return undefined;
  const { ideas, places: named } = (value ?? {}) as { ideas?: unknown; places?: unknown };
  const places = versePlacesOf(named, PLACES_MOST);
  if (!places || !Array.isArray(ideas) || ideas.length > IDEAS_MOST) return null;
  const read = ideas.map((idea: { name?: unknown; words?: unknown } | null) => (typeof idea?.name === 'string' && idea.name.length <= LONGEST_PHRASE && Array.isArray(idea.words) && idea.words.length <= WORDS_MOST
    ? { name: idea.name.trim(), words: singleWords(idea.words.filter((word) => typeof word === 'string'), WORDS_MOST) } : null));
  return read.every((idea) => idea !== null) ? { ideas: read, places: places.map(verseNameOf) } : null;
}

export async function POST(request: Request) {
  const uid = await getRequiredAuthenticatedUid(request);
  if (!uid) return refused('Unauthorized', 401);

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return refused('The body must be a JSON object');
  const { bible, phrase: typed, found, beside, known: had, dictionary: entries, companions: near } = body as Record<string, unknown>;
  const phrase = typeof typed === 'string' ? typed.trim().replace(/\s+/g, ' ') : '';
  if (!isBibleId(bible) || !wordsOfText(phrase).length || phrase.length > LONGEST_LINE) return refused(`The Bible and a phrase of 1 to ${LONGEST_LINE} characters are required`);
  const foundPlaces = versePlacesOf(found, FOUND_ASKED);
  const besidePlaces = versePlacesOf(beside, BESIDE_ASKED);
  if (!foundPlaces || !besidePlaces) return refused(`At most ${FOUND_ASKED} verses found and ${BESIDE_ASKED} beside them, each a place`);

  const known = knownOf(had);
  const dictionary = dictionaryOf(entries);
  const companions = companionsOf(near);
  if (!companions) return refused(`At most ${COMPANIONS_OF} words, each with those beside it`);
  if (!dictionary) return refused(`At most ${ENTRIES_MOST} entries of the dictionary, each a word, its sense and its synonyms`);
  if (known === null) return refused('What is known must be the ideas with their words and the verses');

  try {
    if ((await Promise.all(foundPlaces.map((place) => verseTextOf(place, bible)))).some((text) => text === null)) return refused('A verse found must stand in this Bible');
    const read = async (places: readonly VersePlace[]) => (await Promise.all(places.map(async (place) => ({ name: verseNameOf(place), text: await verseTextOf(place, bible) }))))
      .flatMap(({ name, text }) => (text ? [{ name, text }] : []));
    const question = { bible, phrase, found: await read(foundPlaces), beside: sharingWord(await read(besidePlaces), phrase), known, dictionary, companions };
    // One answer names a part of the places, another a part of the rest: a question is answered twice at once, and neither waits.
    const [answer, rest] = await Promise.all([
      askBibleThought(question, uid),
      !known && (asksSomething(phrase) || wordsOfText(phrase).length > SPOKEN_WORDS) ? askBibleThought({ ...question, everyPlace: true }, uid).catch(() => null) : null,
    ]);
    const [first] = answer.meant;
    const meant = first && await placeOfWords(first, first.words, bible);
    const said = answer.heard.trim().slice(0, LONGEST_LINE);
    // Told only when it is another phrase than the one written.
    const heard = isMisheard(phrase, said) ? said : '';
    const about = aboutOf(answer.about, heard || phrase);
    const thought: ThoughtAnswer = { about, thought: wordsOfText(answer.thought).length ? answer.thought.trim().slice(0, LONGEST_THOUGHT) : phrase, ...(heard && { heard }), ...(meant && { meant: verseNameOf(meant), ...(first.last > first.verse && { meantTo: Math.min(meant.verse + (first.last - first.verse), meant.verse + MEANT_MOST - 1) }) }), ...mapOf(rest ? withWordsOf(answer, rest) : answer), shades: await shadesOf([...answer.shades, ...answer.pictures.map(({ picture, places }) => ({ says: picture, places })), ...(rest?.shades ?? [])], bible) };
    return NextResponse.json(thought);
  } catch (error) {
    if (isUsageCapReachedError(error)) return usageCapResponse(error);
    console.error('The thought of a phrase could not be asked', error);
    return refused('Could not search by the thought', 502);
  }
}
