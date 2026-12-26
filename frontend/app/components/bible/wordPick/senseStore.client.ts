'use client';

import { entries, setMany } from 'idb-keyval';
import { useSyncExternalStore } from 'react';

import { fetchSensesSince, type SensePlace } from '@/services/bibleWordSense.service';
import { answerWithin, watchedStore } from '@/utils/deviceStorage';
import { resolveOwnerUid } from '@/utils/queryKeys';
import { isWordSense, SENSE_EDITION, senseKey, type WordSense } from '@/utils/wordSense';

import type { BibleId } from '@/utils/bibles';

/*
 * THE MAP OF WORDS ON THIS DEVICE (the owner, 2026-12-20: «может её загонять в IndexedDB и синхронизировать на бэкграунд»). The
 * database holds the map for everyone (`services/bibleWordSenses.server.ts`); the device holds its copy, so a word known is known at
 * once and without a network. The copy catches up by itself, and only with the Bible read: what was kept since the last visit.
 * Lost, the copy is filled again; nothing of the person lives here.
 *
 * The page holds the copy in memory from its first read. A device store that keeps silent (`utils/deviceStorage.ts`) costs the
 * copy, never the answer: the map then lives for the visit.
 */
/** Another edition of the question is another map: its copy is kept apart, and an answer of the old one is never taken for a new. */
const DATABASE = `bible-word-senses-${SENSE_EDITION}`;
const store = () => watchedStore(DATABASE, 'senses', DATABASE);
/** The moment each Bible is caught up to, beside the answers. */
const CAUGHT_UP = '#caught-up ';
/** A device asks what is new at most this often. */
const EVERY_MS = 60 * 60 * 1000;
/** Two servers' clocks may differ: the last minutes are read again. */
const OVERLAP_MS = 5 * 60 * 1000;
/** Passes of one catching up: a new device goes on at the next visit from the very row it stopped at. */
const PASSES = 10;

let known = new Map<string, WordSense>();
let shown: readonly WordSense[] = [];
/** With a row — stopped there with more to read; without — all was read, up to that moment. */
const caughtUp = new Map<string, SensePlace>();
const askedAt = new Map<string, number>();
let loading: Promise<void> | null = null;
/**
 * The writes, one after another: whether all of them went in. After one that did not, the place caught up to is not written, or the
 * next visit would go on past answers this device never kept.
 */
let written: Promise<boolean> = Promise.resolve(true);
const listeners = new Set<() => void>();

/** Takes what is new and gives it back: an answer read late is not put over a later one, and the same ones again draw nothing anew. */
function take(senses: readonly WordSense[]): WordSense[] {
  const fresh = senses.filter((sense) => { const old = known.get(senseKey(sense)); return !old || old.at < sense.at; });
  if (!fresh.length) return fresh;
  known = new Map(known);
  fresh.forEach((sense) => known.set(senseKey(sense), sense));
  // The newest first: of two answers that fit a verse the later one is taken.
  shown = [...known.values()].sort((a, b) => b.at - a.at);
  listeners.forEach((listener) => listener());
  return fresh;
}

function placeKept(value: unknown): SensePlace | null {
  const { at, row } = (value ?? {}) as { at?: unknown; row?: unknown };
  return typeof at === 'number' && Number.isFinite(at) ? { at, ...(typeof row === 'string' && { row }) } : null;
}

/** The copy read from the device, once for the page. */
export function loadSenses(): Promise<void> {
  loading ??= (async () => {
    try {
      const read = await answerWithin(entries(store()));
      if (!read.answered) return;
      read.value.forEach(([key, value]) => {
        const place = typeof key === 'string' && key.startsWith(CAUGHT_UP) ? placeKept(value) : null;
        if (place) caughtUp.set(String(key).slice(CAUGHT_UP.length), place);
      });
      take(read.value.map(([, value]) => value).filter(isWordSense));
      // The first edition kept its answers in the browser's small storage (a few hours of 2026-12-20).
      localStorage.removeItem('bible:word-senses');
    } catch (error) {
      console.warn('The map of words could not be read on this device', error);
    }
  })();
  return loading;
}

/**
 * New answers, for this page at once and for the next visit; `upTo` — where a Bible is caught up to with them, kept in one write with
 * them. The write is not waited for: an iPad's store may never answer, and the person would be left looking at «sorting by meaning».
 */
export function keepSenses(senses: readonly WordSense[], upTo?: { bible: BibleId; place: SensePlace }): void {
  const rows: [IDBValidKey, unknown][] = take(senses).map((sense) => [senseKey(sense), sense]);
  if (upTo) caughtUp.set(upTo.bible, upTo.place);
  if (!rows.length && !upTo) return;
  written = written.then(async (whole) => {
    try {
      await setMany(whole && upTo ? [...rows, [`${CAUGHT_UP}${upTo.bible}`, upTo.place]] : rows, store());
      return whole;
    } catch (error) {
      console.warn('The map of words could not be kept on this device', error);
      return false;
    }
  });
}

/** Takes what the map has learned of a Bible since this device was last here. In the background: a failure is tried again at the next visit. */
export async function catchUpSenses(bible: BibleId): Promise<void> {
  if (Date.now() - (askedAt.get(bible) ?? -Infinity) < EVERY_MS) return;
  askedAt.set(bible, Date.now());
  const by = resolveOwnerUid();
  await loadSenses();
  const stood = caughtUp.get(bible) ?? { at: 0 };
  try {
    let from: SensePlace = stood.row ? stood : { at: Math.max(0, stood.at - OVERLAP_MS) };
    let latest = stood.at;
    for (let pass = 0; pass < PASSES; pass += 1) {
      // Signed out between two pages: the map is asked for with an account only.
      if (resolveOwnerUid() !== by) break;
      const { senses, next } = await fetchSensesSince(bible, from);
      latest = senses.reduce((last, sense) => Math.max(last, sense.at), latest);
      keepSenses(senses, { bible, place: next ?? { at: latest } });
      if (!next) return;
      from = next;
    }
  } catch { /* Tried again below. */ }
  askedAt.delete(bible);
}

/** Catches up when the person comes back to the page, which an iPad keeps open for days. */
export function catchUpOnReturn(bible: BibleId): () => void {
  const catchUp = () => { if (document.visibilityState === 'visible') void catchUpSenses(bible); };
  document.addEventListener('visibilitychange', catchUp);
  return () => document.removeEventListener('visibilitychange', catchUp);
}

export const readSenses = (): readonly WordSense[] => shown;
export const subscribeSenses = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useSenses = (): readonly WordSense[] => useSyncExternalStore(subscribeSenses, readSenses, readSenses);

export function resetSenseStoreForTests(): void {
  known = new Map();
  shown = [];
  caughtUp.clear();
  askedAt.clear();
  loading = null;
  written = Promise.resolve(true);
}
