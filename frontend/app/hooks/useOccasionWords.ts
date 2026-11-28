'use client';

import { useMemo, useRef } from 'react';

import { isLiveCollectionDocument, useDataCollection, useDocumentActions } from '@/data-engine/react.client';
import { useAuth } from '@/providers/AuthProvider';
import { newClientId } from '@/utils/clientId';
import { awaitWriteOperation } from '@/utils/recoverableWrite';
import { keptWords, type OccasionReference } from '@/utils/wordForOccasionSearch';

import type { WriteOperation } from '@/utils/recoverableWrite';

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
 *   it holds people's troubles), when it was asked, a few words of the situation, the topics;
 * - his choice: words that found nothing and the topic he then chose for them;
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
  };
};

/** The references that hold now, read from every fact: the latest answer per line, less what was taken out after it. */
export function referencesOf(facts: readonly Fact[]): OccasionReference[] {
  const later = (a: Fact, b: Fact) => a.askedAt > b.askedAt || (a.askedAt === b.askedAt && a.id > b.id);
  const latest = new Map<string, Fact>();
  for (const fact of facts) {
    if (fact.source !== 'meaning' || !fact.asked) continue;
    const known = latest.get(fact.asked);
    if (!known || later(fact, known)) latest.set(fact.asked, fact);
  }
  // "Not this one", indexed once by the line and by the choice it was said of.
  const notsByLine = new Map<string, Fact[]>();
  const notsByChoice = new Map<string, Fact[]>();
  for (const fact of facts) {
    if (fact.source !== 'not') continue;
    if (fact.asked) notsByLine.set(fact.asked, [...(notsByLine.get(fact.asked) ?? []), fact]);
    if (fact.target) notsByChoice.set(fact.target, [...(notsByChoice.get(fact.target) ?? []), fact]);
  }
  const kept: OccasionReference[] = [];
  for (const answer of latest.values()) {
    // Said at the same moment as the press, "not this one" still holds: it is the later act on one device.
    const out = new Set((notsByLine.get(answer.asked as string) ?? []).filter((not) => not.askedAt >= answer.askedAt).flatMap((not) => not.topics));
    const topics = answer.topics.filter((topic) => !out.has(topic));
    if (answer.words.length && topics.length) kept.push({ id: answer.id, words: answer.words, topics, source: 'meaning', asked: answer.asked });
  }
  for (const choice of facts) {
    if (choice.source !== 'choice') continue;
    const out = new Set((notsByChoice.get(choice.id) ?? []).flatMap((not) => not.topics));
    const topics = choice.topics.filter((topic) => !out.has(topic));
    if (choice.words.length && topics.length) kept.push({ id: choice.id, words: choice.words, topics, source: 'choice' });
  }
  return kept;
}

export function useOccasionWords() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const collection = useDataCollection(uid ? 'occasionWords' : null);
  const actions = useDocumentActions();

  const facts = useMemo(() => (collection.state?.documents ?? []).filter(isLiveCollectionDocument)
    .flatMap((row) => { const fact = factOf(row.resource.id, row.value as Record<string, unknown> | null); return fact ? [fact] : []; }),
  [collection.state?.documents]);
  const references = useMemo(() => referencesOf(facts), [facts]);
  // The facts as they are when an answer arrives, not when it was asked for.
  const latestFacts = useRef(facts);
  latestFacts.current = facts;
  const byId = useMemo(() => new Map(references.map((reference) => [reference.id, reference])), [references]);

  const add = (value: Record<string, unknown>): { id: string; write: WriteOperation } | null => {
    if (!uid) return null;
    const now = new Date().toISOString();
    const id = newClientId();
    return { id, write: actions.create({ collection: 'occasionWords', id }, { userId: uid, ...value, createdAt: now, updatedAt: now }) };
  };

  return {
    references,
    /** Whether a fact is in the list this screen reads — an answer just kept may not be yet. */
    holds: (id: string) => facts.some((fact) => fact.id === id),
    /** Topics taken out of a line's answers after `at` — read now, so an answer that was on its way meanwhile honours them. */
    outSince: (asked: string, at: string): Set<string> => new Set(latestFacts.current
      .filter((fact) => fact.source === 'not' && fact.asked === asked && fact.askedAt >= at).flatMap((fact) => fact.topics)),
    state: collection.state,
    complete: Boolean(collection.state?.complete),
    canLearn: Boolean(uid),
    /** His choice: words that found nothing and the topic he chose for them. Nothing to keep keeps nothing. */
    learn: (words: readonly string[], topics: readonly string[]) => {
      const kept = { words: keptWords(words), topics: keptTopics(topics) };
      return kept.words.length && kept.topics.length ? add({ ...kept, source: 'choice' }) : null;
    },
    /**
     * The AI's answer to a line, asked at `askedAt` (the press). It holds while it is the line's latest answer;
     * an answer with no topic holds too — the line then points nowhere.
     */
    remember: (asked: string, askedAt: string, words: readonly string[], topics: readonly string[]) =>
      add({ words: keptWords(words), topics: keptTopics(topics), source: 'meaning', asked, askedAt }),
    /**
     * "Not this topic for these words": a fact of its own, now — for each reference that brought it. For a line's
     * answer it holds against every answer to that line asked before it, an answer still on its way included;
     * a later press may bring the topic back, as an explicit new question does.
     */
    removeTopic: (referenceIds: readonly string[], topicId: string, line?: string): Promise<void> => {
      const at = new Date().toISOString();
      const asked = new Set<string>(line ? [line] : []);
      const targets: string[] = [];
      for (const id of referenceIds) {
        const reference = byId.get(id);
        if (reference?.asked) asked.add(reference.asked);
        else if (reference) targets.push(id);
      }
      const writes = [
        ...[...asked].map((value) => add({ words: [], topics: [topicId], source: 'not', asked: value, askedAt: at })),
        ...targets.map((target) => add({ words: [], topics: [topicId], source: 'not', target, askedAt: at })),
      ].filter((write): write is { id: string; write: WriteOperation } => write !== null);
      return Promise.all(writes.map(({ write }) => awaitWriteOperation(write, () => undefined))).then(() => undefined);
    },
  };
}
