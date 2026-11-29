'use client';

import { useMemo, useRef, useState } from 'react';

import { useAppLocale } from '@/hooks/useAppLocale';
import { useOccasionPlaces } from '@/hooks/useOccasionPlaces';
import { useOccasionTopics } from '@/hooks/useOccasionTopics';
import { useOccasionWords } from '@/hooks/useOccasionWords';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { findByMeaning } from '@/services/wordForOccasionMeaning.service';
import { lineKey } from '@/utils/bibleSearch/words';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { OCCASIONS, occasionById, occasionNameKey, type OccasionKind } from '@/utils/wordForOccasion';
import { SEED_REFERENCES, knownWords, learnableWords, lineIdentity, searchOccasions, type OccasionHit } from '@/utils/wordForOccasionSearch';
import { useTranslation } from '@locales/useTranslation';

export type TopicKind = OccasionKind | 'own';
/** A topic as a screen shows it: the Gideons' or the pastor's own, its name as he sees it, how many places it holds. */
/** `count` — null while his places are still arriving: a number not yet known is not shown as a final one. */
export type OccasionTopic = { id: string; kind: TopicKind; name: string; count: number | null };

/** What "find by meaning" answered for one typed line; another line starts afresh. */
export type MeaningState =
  | { line: string; status: 'asking' }
  | { line: string; status: 'answered'; askedAt: string; topics: string[]; reference: string | null; kept: boolean; seenNots: string[] }
  | { line: string; status: 'failed' };

/**
 * THE SEARCH OF THE WORD FOR THE OCCASION AS A SCREEN USES IT — the index page and the Bible's "to the word
 * for the occasion" window both, so the two find, ask and learn the same way (`utils/wordForOccasionSearch.ts`
 * owns the rule; this joins it to the pastor's data):
 *
 * - every topic he has — the Gideons' with their names in his language and his own — with its place count;
 * - the topics for a typed line, best first, by names and by references (the common base and his learned ones);
 * - "find by meaning" for the line: asks the AI once, keeps the answer as his reference for this line (its
 *   searching words, no name — it helps no other line), and shows the answer at once, before the reference
 *   reaches the list; asked again, his earlier AI references that answered the line give way;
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
  // This visit's answer is a bridge until its fact is in the list; then the line's answer decides — one asked again on
  // another device replaces it here too (Codex acceptance, 2026-11-28).
  const visit = meaning && meaning.line === identity ? meaning : null;
  const replacedElsewhere = visit?.status === 'answered' && visit.reference !== null
    && learned.holds(visit.reference) && learned.answerOf(identity) !== visit.reference;
  const asked = replacedElsewhere ? null : visit;
  // The answer's topics as they hold now: once its fact is in the list, as that fact holds; until then by the same rule —
  // less the line's «not this one» in force, those he saw at the press given way.
  // An answer the server turned down is no kept answer: it clears nothing and is not said to be remembered.
  const refusedVisit = asked?.status === 'answered' && asked.reference !== null && learned.refused(asked.reference);
  const savedTopics = asked?.status === 'answered' && asked.reference !== null && learned.holds(asked.reference)
    ? learned.references.find((reference) => reference.id === asked.reference)?.topics ?? [] : null;
  const answerTopics = asked?.status !== 'answered' ? []
    // An answer not kept clears nothing: the «not» he saw stay in force for it as for every screen.
    : savedTopics ?? asked.topics.filter((id) => !learned.outOf(identity, new Set(asked.reference && !refusedVisit ? asked.seenNots : [])).has(id));
  // The answer to the line on the screen stands with its topics for as long as the line does — what the search finds
  // by words may not show them (its words need not match the line); the topics taken out since are left out.
  const hits = useMemo<OccasionHit[]>(() => {
    if (asked?.status !== 'answered') return found.hits;
    const shown = new Set(found.hits.map((hit) => hit.id));
    const fresh = answerTopics.filter((id) => byId.has(id) && !shown.has(id))
      .map((id) => ({ id, words: [], via: 'meaning' as const, references: asked.reference ? [asked.reference] : [], fixed: false }));
    return [...found.hits, ...fresh];
  }, [found.hits, asked, answerTopics, byId]);
  // An answer this very line holds from before — any visit, any device — with its topics on the screen or none left.
  const answerId = typed.trim() ? learned.answerOf(identity) : null;
  const rememberedAnswer: 'topics' | 'none' | null = answerId === null ? null
    : hits.some((hit) => hit.references.includes(answerId)) ? 'topics' : 'none';
  // What the status line counts: the answer's topics still on the screen.
  const shownAnswer = asked?.status === 'answered'
    ? { ...asked, topics: answerTopics.filter((id) => hits.some((hit) => hit.id === id)), kept: asked.kept && !refusedVisit } : asked;

  const ask = async () => {
    const request = ++latest.current;
    const asking = identity;
    const asked = identity;
    const askedAt = new Date().toISOString();
    // The line's answers he can see as he presses — this visit's, kept a moment ago, included — asking again replaces
    // them all, whatever another device's clock says; and the «not this one» in force he sees: asking again brings
    // those topics back, what is taken out meanwhile stays out.
    const heads = learned.answerHeads(asked);
    if (meaning?.line === asked && meaning.status === 'answered' && meaning.reference) heads.add(meaning.reference);
    const seenNots = learned.notsSeen(asked);
    setMeaning({ line: asking, status: 'asking' });
    try {
      const answer = await findByMeaning(typed.trim(), topics.map((topic) => ({ id: topic.id, name: topic.name })));
      // A later press owns the screen and the memory: an answer arriving late changes neither.
      if (request !== latest.current) return;
      // The answer is kept whole, as the model gave it; the line's «not this one» in force are left out where it is shown
      // (`referencesOf`, `answerTopics`) — one rule before and after it is kept, whatever order the facts arrive in, and a
      // topic a later question brings back is still there (Codex acceptance, 2026-11-28).
      const answered = answer.topics;
      // The answer helps this line and no other (`searchOccasions`): kept by the line's identity, no word of it — the
      // model's words led other lines («ребёнок»), and the line's words lose the «не» that turns its meaning.
      const kept = learned.remember(asked, askedAt, answered, [...heads], [...seenNots]);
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
      // "Remembered" when the fact was kept: the line, typed again on any device, finds it by its identity.
      setMeaning({ line: asking, status: 'answered', askedAt, topics: answered, reference, kept: reference !== null, seenNots: [...seenNots] });
    } catch (error) {
      if (request !== latest.current) return;
      setMeaning({ line: asking, status: 'failed' });
      // The cap is the app's own notice (`usageCapClient`); anything else the screen says by the button.
      if (!isUsageCapReachedError(error)) console.warn('Find by meaning failed', error);
    }
  };

  /** "Not this one for these words" — for the line, whatever brought it. Rejects when it could not be kept. */
  const remove = (hit: OccasionHit): Promise<void> =>
    // Everything the line learned leaves it out, an answer still on its way included, until he asks the line again having
    // seen it. The screen keeps no copy of its own: the topic leaves when the fact is kept, and stays when it is refused.
    learned.removeTopic(identity, hit.id);

  return {
    topics,
    byId,
    line,
    found,
    hits,
    asked: shownAnswer,
    /**
     * The AI has answered this very line before (any visit, any device): «find by meaning» asks again and replaces it.
     * 'topics' — its topics are among the found; 'none' — it named none, or he took each out.
     */
    remembered: rememberedAnswer,
    ask,
    remove,
    /** A topic of his own for this line: only after the AI answered or failed, so his does not grow beside theirs. */
    // A kept answer for this line, from any visit or device, counts as asked (Codex acceptance, 2026-11-28).
    offerOwn: Boolean(line) && own.canCreate && (asked?.status === 'answered' || asked?.status === 'failed' || rememberedAnswer !== null),
    createOwn: () => own.create(typed),
    /** A typed line and the topic he chose for it from the index — by the line's identity; a line of names only keeps nothing. */
    learnChoice: (typedLine: string, topicId: string) => (learnableWords(typedLine, known).length ? learned.learn(lineIdentity(typedLine), [topicId]) : null),
    /** His places whose topic is gone — shown, so nothing he added is lost. */
    orphans,
    places,
  };
}
