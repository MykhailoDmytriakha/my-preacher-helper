'use client';

import { useEffect, useRef, useState } from 'react';

import { useReadAgainWhenReachable } from '@/hooks/useReadAgainWhenReachable';
import { type BibleId } from '@/utils/bibles';
import { type BookText } from '@/utils/bibleText';

import { useVisibleBookText } from './useVisibleBookText';

export type OtherTexts = ReadonlyMap<BibleId, BookText | 'failed'>;
const NO_TEXTS: OtherTexts = new Map();

/**
 * The other Bibles' texts of the book, fetched once each (kept on the device by the worker) and kept for
 * one book: a text of the book left must not stand under the next one's verse. A text that did not come
 * is said so and read again when the server is back in reach (`useReadAgainWhenReachable`,
 * BUG-20261112-link-texts-stay-dots-after-reconnect) — that one alone: a translation already shown is
 * not read again, where a second failure would take its words away, nor is one still on its way. The
 * person's own asking — the window opened again, another list of translations, the book come back to —
 * reads what did not come at once, as it always did.
 */
export function useOtherTexts(bookId: string, bibles: readonly BibleId[]): OtherTexts {
  const [kept, setKept] = useState<{ bookId: string; texts: OtherTexts }>({ bookId, texts: NO_TEXTS });
  const texts = kept.bookId === bookId ? kept.texts : NO_TEXTS;
  const onTheWay = useRef(new Set<string>());
  const shownBook = useRef(bookId);
  shownBook.current = bookId;
  const wanted = bibles.join('|');
  /** The translations on screen now: the death of a read the window no longer shows is nobody's wait any more. */
  const onScreen = useRef(wanted);
  onScreen.current = wanted;
  const { round, begin, due, asking, failed } = useReadAgainWhenReachable();
  const readText = useVisibleBookText();
  useEffect(() => {
    begin(`${bookId}:${wanted}`);
    // An answer for a book the window has left is dropped.
    const put = (bible: BibleId, text: BookText | 'failed') => {
      if (shownBook.current !== bookId) return;
      setKept((known) => ({ bookId, texts: new Map(known.bookId === bookId ? known.texts : NO_TEXTS).set(bible, text) }));
    };
    for (const bible of (wanted ? wanted.split('|') : []) as BibleId[]) {
      const key = `${bookId}:${bible}`;
      const here = texts.get(bible);
      if ((here && here !== 'failed') || onTheWay.current.has(key) || !due(key)) continue;
      const mark = asking(key);
      onTheWay.current.add(key);
      const stillWanted = () => shownBook.current === bookId && onScreen.current.split('|').includes(bible);
      void readText(bookId, bible, stillWanted).then(
        (text) => {
          onTheWay.current.delete(key);
          put(bible, text);
        },
        (error: unknown) => {
          onTheWay.current.delete(key);
          put(bible, 'failed');
          if (stillWanted()) failed(mark, key, error);
        },
      );
    }
    // `texts` is read to skip what is here already; reading again on its change would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, wanted, round, begin, due, asking, failed, readText]);
  return texts;
}
