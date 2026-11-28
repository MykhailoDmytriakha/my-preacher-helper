'use client';

import { useMemo, useRef, useState } from 'react';

import { useAppLocale } from '@/hooks/useAppLocale';
import { useOccasionPlaces } from '@/hooks/useOccasionPlaces';
import { useOccasionTopics } from '@/hooks/useOccasionTopics';
import { useOccasionWords } from '@/hooks/useOccasionWords';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { findByMeaning } from '@/services/wordForOccasionMeaning.service';
import { lineKey, normalizeWord, wordsOfText } from '@/utils/bibleSearch/words';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { OCCASIONS, occasionById, occasionNameKey, type OccasionKind } from '@/utils/wordForOccasion';
import { SEED_REFERENCES, formsOf, keptWords, knownWords, learnableWords, lineIdentity, namedWords, searchOccasions, wordsEchoing, type OccasionHit } from '@/utils/wordForOccasionSearch';
import { useTranslation } from '@locales/useTranslation';

export type TopicKind = OccasionKind | 'own';
/** A topic as a screen shows it: the Gideons' or the pastor's own, its name as he sees it, how many places it holds. */
/** `count` — null while his places are still arriving: a number not yet known is not shown as a final one. */
export type OccasionTopic = { id: string; kind: TopicKind; name: string; count: number | null };

/** What "find by meaning" answered for one typed line; another line starts afresh. */
export type MeaningState =
  | { line: string; status: 'asking' }
  | { line: string; status: 'answered'; askedAt: string; topics: string[]; reference: string | null; kept: boolean }
  | { line: string; status: 'failed' };

/**
 * THE SEARCH OF THE WORD FOR THE OCCASION AS A SCREEN USES IT — the index page and the Bible's "to the word
 * for the occasion" window both, so the two find, ask and learn the same way (`utils/wordForOccasionSearch.ts`
 * owns the rule; this joins it to the pastor's data):
 *
 * - every topic he has — the Gideons' with their names in his language and his own — with its place count;
 * - the topics for a typed line, best first, by names and by references (the common base and his learned ones);
 * - "find by meaning" for the line: asks the AI once, keeps the answer as his reference (the answer's words and
 *   the line's own words it echoed), and shows the answer at once, before the reference reaches the list;
 *   asked again, his earlier AI references that answered the line give way;
 * - "not this one": a topic taken out of the references that brought it;
 * - a topic of his own, offered only once the AI has answered or failed for the line.
 */
export function useOccasionSearch(typed: string) {
  const { t } = useTranslation();
  const { locale } = useAppLocale();
  const own = useOccasionTopics();
  const learned = useOccasionWords();
  const places = useOccasionPlaces(null);
  const [meaning, setMeaning] = useState<MeaningState | null>(null);
  // Each press is a request of its own; only the latest may change what is kept and what is shown.
  const latest = useRef(0);

  const topics = useMemo<OccasionTopic[]>(() => {
    const gideons = OCCASIONS.map((occasion) => ({
      id: occasion.id, kind: occasion.kind as TopicKind, name: t(occasionNameKey(occasion.id)),
      count: places.complete ? occasion.places.length + (places.byTopic.get(occasion.id)?.length ?? 0) : null,
    }));
    const mine = own.topics.map((topic) => ({ id: topic.id, kind: 'own' as const, name: topic.name, count: places.complete ? places.byTopic.get(topic.id)?.length ?? 0 : null }));
    return [...mine, ...gideons].sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [t, locale, own.topics, places.byTopic, places.complete]);
  const byId = useMemo(() => new Map(topics.map((topic) => [topic.id, topic])), [topics]);
  // What a line's first, capitalized word may be: the base's words and the index's names — never his own titles.
  const known = useMemo(() => knownWords(topics.filter((topic) => topic.kind !== 'own').map((topic) => topic.name)), [topics]);
  // His places under a topic that is no longer there (removed on another device while a place was on its way):
  // shown, never lost. Only once both lists are known whole — before that every topic of his would look gone.
  const orphans = useMemo(() => (own.complete && places.complete
    ? [...places.byTopic].filter(([id, held]) => held.length && !occasionById(id) && !own.topics.some((topic) => topic.id === id)).map(([id, held]) => ({ id, count: held.length }))
    : []), [own.complete, own.topics, places.complete, places.byTopic]);

  // `line` says whether anything is typed and what the search compares; an AI answer belongs to the exact line asked
  // (`identity`, every sign kept: «we'll care» is not «well care»).
  const line = lineKey(typed);
  const identity = lineIdentity(typed);
  const found = useMemo(
    () => searchOccasions(typed, topics, [...learned.references, ...SEED_REFERENCES]),
    [typed, topics, learned.references],
  );
  const asked = meaning && meaning.line === identity ? meaning : null;
  // The answer's topics as they hold now: less what was taken out of this line after it was asked.
  const answerTopics = asked?.status === 'answered' ? asked.topics.filter((id) => !learned.outSince(identity, asked.askedAt).has(id)) : [];
  // The answer to the line on the screen stands with its topics for as long as the line does — what the search finds
  // by words may not show them (its words need not match the line); the topics taken out since are left out.
  const hits = useMemo<OccasionHit[]>(() => {
    if (asked?.status !== 'answered') return found.hits;
    const shown = new Set(found.hits.map((hit) => hit.id));
    const fresh = answerTopics.filter((id) => byId.has(id) && !shown.has(id))
      .map((id) => ({ id, words: [], via: 'meaning' as const, references: asked.reference ? [asked.reference] : [], fixed: false }));
    return [...found.hits, ...fresh];
  }, [found.hits, asked, answerTopics, byId]);
  // What the status line counts: the answer's topics still on the screen.
  const shownAnswer = asked?.status === 'answered' ? { ...asked, topics: answerTopics.filter((id) => hits.some((hit) => hit.id === id)) } : asked;

  const ask = async () => {
    const request = ++latest.current;
    const asking = identity;
    const asked = identity;
    const askedAt = new Date().toISOString();
    setMeaning({ line: asking, status: 'asking' });
    try {
      const answer = await findByMeaning(typed.trim(), topics.map((topic) => ({ id: topic.id, name: topic.name })));
      // A later press owns the screen and the memory: an answer arriving late changes neither.
      if (request !== latest.current) return;
      // A topic he took out of this line while the answer was on its way stays out — on any screen or device.
      const out = learned.outSince(asked, askedAt);
      const answered = answer.topics.filter((id) => !out.has(id));
      // No name of the line is kept: not one the model repeated, not one of the line's own words.
      const names = namedWords(typed, known);
      const keepable = new Set(learnableWords(typed, known));
      // A model word is dropped when it, or any part of it («avery-example»), is a name of the line in any of its forms
      // («Ивану» → «иван», «Avery» → «averys»).
      const nameForms = [...names].map((name) => formsOf(name));
      const named = (word: string) => [normalizeWord(word), ...wordsOfText(word)].some((part) => nameForms.some((meets) => meets(part)));
      let words = [...answer.words.filter((word) => !named(word)), ...wordsEchoing(typed, answer.words).filter((word) => keepable.has(word))];
      // "Remembered" must hold: the words as they will be kept must bring the same line back to every topic;
      // if they would not, the line's own keepable words join them.
      // Only what the kept fact itself brings back counts: topics are searched without their names here.
      const nameless = topics.map((topic) => ({ id: topic.id, name: '' }));
      // The line as finished: a word still being typed meets more than it will once he stops («pal» → «palliative»).
      const findsAll = (candidate: readonly string[]) => {
        const found = new Set(searchOccasions(`${typed} `, nameless, [{ id: null, words: keptWords(candidate), topics: answered, source: 'meaning' }]).hits.map((hit) => hit.id));
        return answered.every((id) => found.has(id));
      };
      // A word that finds its own topic by a name or the base («faith») is no key to other topics: it is not added.
      if (!findsAll(words)) words = [...words, ...[...keepable].filter((word) => !known(word))];
      const kept = learned.remember(asked, askedAt, words, answered);
      let reference: string | null = null;
      if (kept) {
        try {
          await awaitWriteOperation(kept.write, () => undefined);
          reference = kept.id;
        } catch (error) {
          console.warn('Find by meaning: the answer was not kept', error);
        }
      }
      if (request !== latest.current) return;
      // An answer with no topic that could not be kept left the earlier answer standing: that is a failure, said so.
      if (!answered.length && reference === null) { setMeaning({ line: asking, status: 'failed' }); return; }
      // "Remembered" only when a fact was kept with words of its own that bring the line back to every topic.
      const remembered = reference !== null && (!answered.length || (keptWords(words).length > 0 && findsAll(words)));
      setMeaning({ line: asking, status: 'answered', askedAt, topics: answered, reference, kept: remembered });
    } catch (error) {
      if (request !== latest.current) return;
      setMeaning({ line: asking, status: 'failed' });
      // The cap is the app's own notice (`usageCapClient`); anything else the screen says by the button.
      if (!isUsageCapReachedError(error)) console.warn('Find by meaning failed', error);
    }
  };

  /** "Not this one for these words" — also out of this line's answers, one still on its way included. Rejects when it could not be kept. */
  const remove = (hit: OccasionHit): Promise<void> =>
    // Whatever brought the topic (an answer, his choice), it is also taken out of this line's answers: an answer to it
    // still on its way must not bring it back. Harmless where the line has none. The screen keeps no copy of its own:
    // the topic leaves when the fact is kept, and stays when it is refused.
    learned.removeTopic(hit.references, hit.id, identity);

  return {
    topics,
    byId,
    line,
    found,
    hits,
    asked: shownAnswer,
    ask,
    remove,
    /** A topic of his own for this line: only after the AI answered or failed, so his does not grow beside theirs. */
    offerOwn: Boolean(line) && own.canCreate && (asked?.status === 'answered' || asked?.status === 'failed'),
    createOwn: () => own.create(typed),
    /** Words of a typed line and the topic he chose for them from the index: only the words that are no name. */
    learnChoice: (typedLine: string, topicId: string) => learned.learn(learnableWords(typedLine, known), [topicId]),
    /** His places whose topic is gone — shown, so nothing he added is lost. */
    orphans,
    places,
  };
}
