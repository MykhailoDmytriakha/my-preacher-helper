'use client';

import { useMemo, useRef } from 'react';

import { isLiveCollectionDocument, useDataCollection, useDocumentActions } from '@/data-engine/react.client';
import { useAuth } from '@/providers/AuthProvider';
import { newClientId } from '@/utils/clientId';
import { awaitWriteOperation } from '@/utils/recoverableWrite';

import type { WriteOperation } from '@/utils/recoverableWrite';
import type { OccasionReference } from '@/utils/wordForOccasionSearch';

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : [];

const keptTopics = (topics: readonly string[]) => [...new Set(topics.filter(Boolean))].slice(0, 24);

/**
 * WHAT THE SEARCH OF THE WORD FOR THE OCCASION LEARNED — the pastor's own references, words pointing
 * to topics (`utils/wordForOccasionSearch.ts`). The common base the app ships is everyone's; these
 * are the difference he adds, as a songbook's owner writes his changes beside the printed songs.
 *
 * FACTS, ONLY EVER ADDED. Each is a document of its own, made once and never edited or removed:
 * - an AI answer to a line ("find by meaning"): the line's identity (`lineIdentity`, never the line —
 *   it holds people's troubles), when it was asked, the topics, and which answer it replaced when he asked again;
 * - his choice: a line that found nothing (its identity) and the topic he then chose for it;
 * each helps its own line and no other (`searchOccasions`). Since 2026-11-28 no word of the line is kept — `words`
 * stays empty, so the app deployed before, which applies `words` to every line, skips the fact. An older answer
 * holds its line by the identity it always had; an older choice, which kept only words, helps no line;
 * - his "not this one": a topic taken out of what a line's answers say, or out of one choice.
 * WHAT HOLDS IS DECIDED WHEN READ: for a line, its latest answer, less the topics taken out after it was
 * asked; for a choice, its topic unless taken out. So no write can be refused, two devices never meet in
 * one document, an answer arriving late loses to a later press, and a topic taken out while an answer
 * was on its way stays out — on every screen and device, by the same reading. The order between two
 * devices is their clocks' order: good enough for a search's hints, which a new press always renews.
 *
 * Through the data engine like every user collection: kept on the device first, delivered when the
 * network allows, the same on every device, so a word learned on the computer is found on the phone
 * at once and offline.
 */
type Fact = {
  id: string;
  source: 'meaning' | 'choice' | 'not';
  words: string[];
  topics: string[];
  asked?: string;
  /** An answer's: the line's answers he could see when he asked again — they give way, whatever two clocks say. */
  replaces?: string[];
  /** An answer's: the line's «not this one» he saw when he asked — an explicit new question brings those topics back. */
  clears?: string[];
  askedAt: string;
  target?: string;
};

const factOf = (id: string, value: Record<string, unknown> | null): Fact | null => {
  const source = value?.source;
  if (source !== 'meaning' && source !== 'choice' && source !== 'not') return null;
  return {
    id,
    source,
    words: strings(value?.words),
    topics: strings(value?.topics),
    ...(typeof value?.asked === 'string' && { asked: value.asked }),
    askedAt: typeof value?.askedAt === 'string' ? value.askedAt : typeof value?.createdAt === 'string' ? value.createdAt : '',
    ...(typeof value?.target === 'string' && { target: value.target }),
    ...(Array.isArray(value?.replaces) && { replaces: strings(value.replaces) }),
    ...(Array.isArray(value?.clears) && { clears: strings(value.clears) }),
  };
};

/**
 * Per line, the answer that holds: the latest press among the answers no later press replaced. «Ask again» names every
 * answer of the line it could see (`replaces`), so it wins over them even when another device's clock ran ahead; two
 * answers no press orders fall back to their presses' clocks (Codex acceptance, 2026-11-28).
 */
function latestAnswers(facts: readonly Fact[]): Map<string, Fact> {
  const replaced = new Set(facts.flatMap((fact) => (fact.source === 'meaning' ? fact.replaces ?? [] : [])));
  const later = (a: Fact, b: Fact) => a.askedAt > b.askedAt || (a.askedAt === b.askedAt && a.id > b.id);
  const latest = new Map<string, Fact>();
  for (const fact of facts) {
    if (fact.source !== 'meaning' || !fact.asked || replaced.has(fact.id)) continue;
    const known = latest.get(fact.asked);
    if (!known || later(fact, known)) latest.set(fact.asked, fact);
  }
  return latest;
}

/**
 * Per line, the «not this one» in force: each holds for everything the line learned until a question asked after he
 * saw it clears it (`clears`). Nothing is ordered by clocks — a «not» said while an answer was on its way, or arriving
 * unseen from another device, stays in force; one he saw before asking again gives way. An answer an older app kept
 * clears nothing (Codex acceptance, 2026-11-28).
 */
function notsInForce(facts: readonly Fact[], clearing: ReadonlySet<string> = new Set()): Map<string, Fact[]> {
  const cleared = new Set([...clearing, ...facts.flatMap((fact) => (fact.source === 'meaning' ? fact.clears ?? [] : []))]);
  const byLine = new Map<string, Fact[]>();
  for (const not of facts) {
    if (not.source !== 'not' || !not.asked || cleared.has(not.id)) continue;
    byLine.set(not.asked, [...(byLine.get(not.asked) ?? []), not]);
  }
  return byLine;
}

/** The references that hold now, read from every fact: the latest answer per line, less what was taken out after it. */
export function referencesOf(facts: readonly Fact[]): OccasionReference[] {
  const latest = latestAnswers(facts);
  const nots = notsInForce(facts);
  const outOf = (line: string) => new Set((nots.get(line) ?? []).flatMap((not) => not.topics));
  const kept: OccasionReference[] = [];
  for (const answer of latest.values()) {
    const out = outOf(answer.asked as string);
    const topics = answer.topics.filter((topic) => !out.has(topic));
    // It holds its line by the identity alone (`searchOccasions`).
    if (topics.length) kept.push({ id: answer.id, words: answer.words, topics, source: 'meaning', asked: answer.asked });
  }
  for (const choice of facts) {
    if (choice.source !== 'choice') continue;
    const topics = choice.asked ? choice.topics.filter((topic) => !outOf(choice.asked as string).has(topic)) : [];
    // Its line by the identity; an older one, made before choices kept it, helps no line (its words lost the «не»).
    if (choice.asked && topics.length) kept.push({ id: choice.id, words: choice.words, topics, source: 'choice', asked: choice.asked });
  }
  return kept;
}

export function useOccasionWords() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const collection = useDataCollection(uid ? 'occasionWords' : null);
  const actions = useDocumentActions();

  // A write the engine refused stays as a recovery record (`needsAttention`); it is no fact the search goes by.
  const facts = useMemo(() => (collection.state?.documents ?? []).filter(isLiveCollectionDocument).filter((row) => !row.needsAttention)
    .flatMap((row) => { const fact = factOf(row.resource.id, row.value as Record<string, unknown> | null); return fact ? [fact] : []; }),
  [collection.state?.documents]);
  // Writes the engine refused — kept as recovery records, never as facts.
  const refusedIds = useMemo(() => new Set((collection.state?.documents ?? []).filter((row) => row.needsAttention).map((row) => row.resource.id)),
    [collection.state?.documents]);
  const references = useMemo(() => referencesOf(facts), [facts]);
  const answers = useMemo(() => latestAnswers(facts), [facts]);
  // The facts as they are when an answer arrives, not when it was asked for.
  const latestFacts = useRef(facts);
  latestFacts.current = facts;

  const add = (value: Record<string, unknown>): { id: string; write: WriteOperation } | null => {
    if (!uid) return null;
    const now = new Date().toISOString();
    const id = newClientId();
    return { id, write: actions.create({ collection: 'occasionWords', id }, { userId: uid, ...value, createdAt: now, updatedAt: now }) };
  };

  return {
    references,
    /** Whether the engine refused this write — an answer kept on the device and turned down by the server. */
    refused: (id: string) => refusedIds.has(id),
    /** Whether a fact is in the list this screen reads — an answer just kept may not be yet. */
    holds: (id: string) => facts.some((fact) => fact.id === id),
    /** The line's «not this one» in force he can see now — a question asked now clears them (`remember`). */
    notsSeen: (asked: string): Set<string> => new Set((notsInForce(latestFacts.current).get(asked) ?? []).map((fact) => fact.id)),
    /** Every answer of the line he can see now that no press replaced — a question asked now replaces them all. */
    answerHeads: (asked: string): Set<string> => {
      const replaced = new Set(latestFacts.current.flatMap((fact) => (fact.source === 'meaning' ? fact.replaces ?? [] : [])));
      return new Set(latestFacts.current.filter((fact) => fact.source === 'meaning' && fact.asked === asked && !replaced.has(fact.id)).map((fact) => fact.id));
    },
    /** Topics the line's «not this one» in force take out now — read now — with `clearing` (a question's) given way. */
    outOf: (asked: string, clearing: ReadonlySet<string>): Set<string> =>
      new Set((notsInForce(latestFacts.current, clearing).get(asked) ?? []).flatMap((fact) => fact.topics)),
    state: collection.state,
    complete: Boolean(collection.state?.complete),
    canLearn: Boolean(uid),
    /** The answer that holds for a line now — its id, an answer with no topic included — or null if none was asked. */
    answerOf: (asked: string): string | null => answers.get(asked)?.id ?? null,
    /** His choice: a line that found nothing (its identity) and the topic he chose for it. Nothing to keep keeps nothing. */
    learn: (asked: string, topics: readonly string[]) => {
      const kept = keptTopics(topics);
      return kept.length ? add({ words: [], topics: kept, source: 'choice', asked }) : null;
    },
    /**
     * The AI's answer to a line, asked at `askedAt` (the press); `replaces` — the line's answers he could see when he
     * asked; `clears` — the line's «not this one» in force he saw then. It holds while it is the line's answer; an answer with no
     * topic holds too — the line then points nowhere.
     */
    remember: (asked: string, askedAt: string, topics: readonly string[], replaces: readonly string[], clears: readonly string[]) =>
      add({ words: [], topics: keptTopics(topics), source: 'meaning', asked, askedAt, replaces: [...replaces], clears: [...clears] }),
    /**
     * "Not this topic for these words": a fact of its own, for the line — everything the line learned leaves it out,
     * an answer still on its way included, until he asks the line again having seen it.
     */
    removeTopic: (line: string, topicId: string): Promise<void> => {
      const not = add({ words: [], topics: [topicId], source: 'not', asked: line, askedAt: new Date().toISOString() });
      return not ? awaitWriteOperation(not.write, () => undefined).then(() => undefined) : Promise.resolve();
    },
  };
}
