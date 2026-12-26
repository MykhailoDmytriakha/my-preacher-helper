import { verseWords, type BookText } from '@/utils/bibleText';

import { findPhraseRun, phraseWordMatchers, type SearchPhrase } from './phrases';
import { fitsIndexed, fitsText } from './seated';
import { matchesSurface, type WordMatcher } from './wordForms';
import { piecesOfText, wordsOfText } from './words';

/**
 * THE WORDS OF A BIBLE, KEPT FOR SEARCH. Every distinct word of the text gets a number once; a verse is
 * kept as the numbers of its words in order. A search then asks the matchers about the distinct words
 * only — some tens of thousands, not the million words of the text — and walks the verses comparing
 * numbers. Typing a letter costs a few milliseconds on a phone, and the work for a word is kept until a
 * new book joins the index. Books join one at a time, in any order, as they arrive (`searchIndexStore.ts`).
 */
/** Word sets kept for the last searches: enough for typing back and forth, a few megabytes at most. */
const KEPT_FLAGS = 48;

export type IndexedVerse = { book: string; chapter: number; verse: number; text: string; words: Uint32Array };
export type VerseHit = { book: string; chapter: number; verse: number; text: string };

let made = 0;

export class BibleSearchIndex {
  /** Its own number: what is kept of one Bible's index is never taken for another's. */
  readonly id = (made += 1);
  private readonly vocabulary: string[] = [];
  private readonly ids = new Map<string, number>();
  private readonly books = new Map<string, IndexedVerse[]>();
  private readonly flagsByKey = new Map<string, Uint8Array>();
  private flagsSize = 0;

  /** `order`: the books in the order of the Bible being read — the order results come in. */
  constructor(private readonly order: readonly string[]) {}

  get bookCount(): number {
    return this.books.size;
  }

  has(bookId: string): boolean {
    return this.books.has(bookId);
  }

  addBook(text: BookText): void {
    if (this.books.has(text.id)) return;
    const verses: IndexedVerse[] = [];
    text.chapters.forEach((chapter, c) => chapter.forEach((raw, v) => {
      const plain = verseWords(raw);
      const words = wordsOfText(plain);
      const numbers = new Uint32Array(words.length);
      words.forEach((word, k) => {
        let id = this.ids.get(word);
        if (id === undefined) {
          id = this.vocabulary.length;
          this.vocabulary.push(word);
          this.ids.set(word, id);
        }
        numbers[k] = id;
      });
      verses.push({ book: text.id, chapter: c + 1, verse: v + 1, text: plain, words: numbers });
    }));
    this.books.set(text.id, verses);
  }

  /** A verse's plain text, when its book is in the index. */
  verseText(bookId: string, chapter: number, verse: number): string | null {
    return this.books.get(bookId)?.find((each) => each.chapter === chapter && each.verse === verse)?.text ?? null;
  }

  /** Which distinct words a matcher accepts, as flags by word number; kept until the vocabulary grows. */
  private flagsFor(matcher: WordMatcher): Uint8Array {
    if (this.flagsSize !== this.vocabulary.length) {
      this.flagsByKey.clear();
      this.flagsSize = this.vocabulary.length;
    }
    let flags = this.flagsByKey.get(matcher.key);
    if (flags) {
      // Used again: it moves to the end, away from the next eviction.
      this.flagsByKey.delete(matcher.key);
    } else {
      flags = new Uint8Array(this.vocabulary.length);
      for (let id = 0; id < this.vocabulary.length; id += 1) if (matcher.test(this.vocabulary[id])) flags[id] = 1;
    }
    this.flagsByKey.set(matcher.key, flags);
    // Every prefix typed would keep an array the size of the vocabulary: the oldest go.
    while (this.flagsByKey.size > KEPT_FLAGS) this.flagsByKey.delete(this.flagsByKey.keys().next().value as string);
    return flags;
  }

  /** Whether some word of the text fits the matcher. */
  knows(matcher: WordMatcher): boolean {
    return this.flagsFor(matcher).includes(1);
  }

  /**
   * Every verse where any of the `words` stands, in the Bible's order, with what stands where: for each word, and each place of
   * the verse, the first of the word's matchers that takes it (-1 — none). One walk over the numbers of the text however many
   * words and matchers are asked about: a verse's letters are read again only where a form is told by its capital.
   */
  *standing(words: readonly (readonly WordMatcher[])[]): Generator<VerseHit & { at: readonly Int8Array[] }> {
    const first = words.map((matchers) => {
      const nearest = new Int8Array(this.vocabulary.length).fill(-1);
      [...matchers].reverse().forEach((matcher, from) => {
        const flags = this.flagsFor(matcher);
        for (let id = 0; id < flags.length; id += 1) if (flags[id]) nearest[id] = matchers.length - 1 - from;
      });
      return nearest;
    });
    const bySurface = words.some((matchers) => matchers.some((matcher) => matcher.testSurface));
    for (const bookId of this.order) {
      for (const verse of this.books.get(bookId) ?? []) {
        // Plain loops over the numbers: this walks every word of the Bible, and a copy made per verse is most of its cost.
        const { words: text } = verse;
        let stands = false;
        for (let place = 0; place < text.length && !stands; place += 1) {
          for (let word = 0; word < first.length && !stands; word += 1) stands = first[word][text[place]] >= 0;
        }
        if (!stands) continue;
        const at = first.map((nearest) => {
          const places = new Int8Array(text.length);
          for (let place = 0; place < text.length; place += 1) places[place] = nearest[text[place]];
          return places;
        });
        if (bySurface) this.keepPrinted(verse, words, at);
        if (at.some((places) => places.some((matcher) => matcher >= 0))) {
          yield { book: verse.book, chapter: verse.chapter, verse: verse.verse, text: verse.text, at };
        }
      }
    }
  }

  /** Every distinct word of the books in the index, each once. */
  get words(): readonly string[] {
    return this.vocabulary;
  }

  get verseCount(): number {
    let count = 0;
    this.books.forEach((verses) => { count += verses.length; });
    return count;
  }

  /**
   * Every verse that holds any of the words asked about, with how near its nearest word is to each of them and where it stands
   * (`near[n]` from 0 to 1, `at[n]` -1 — none). `weights[n]` — for every word of the vocabulary, by its number. One walk over the
   * numbers of the text; what is given back is written over at the next verse.
   */
  weigh(weights: readonly Float32Array[], take: (verse: IndexedVerse, near: Float32Array, at: Int32Array) => void): void {
    const near = new Float32Array(weights.length);
    const at = new Int32Array(weights.length);
    for (const bookId of this.order) {
      for (const verse of this.books.get(bookId) ?? []) {
        near.fill(0);
        at.fill(-1);
        let any = false;
        for (let place = 0; place < verse.words.length; place += 1) {
          for (let word = 0; word < weights.length; word += 1) {
            const weight = weights[word][verse.words[place]];
            if (weight <= near[word]) continue;
            near[word] = weight;
            at[word] = place;
            any = true;
          }
        }
        if (any) take(verse, near, at);
      }
    }
  }

  /** Takes off the places whose printed letters are another word («Ада» the name beside «ада» the place). */
  private keepPrinted(verse: IndexedVerse, words: readonly (readonly WordMatcher[])[], at: readonly Int8Array[]): void {
    const pieces = piecesOfText(verse.text);
    at.forEach((places, word) => places.forEach((matcher, place) => {
      if (matcher < 0 || !words[word][matcher].testSurface) return;
      const spelled = this.vocabulary[verse.words[place]];
      if (!pieces.some((piece) => piece.word === spelled && matchesSurface(words[word][matcher], spelled, piece.text))) places[place] = -1;
    }));
  }

  /**
   * Every verse with all the words (each in any of its forms) and every phrase (its words in a row), in
   * the Bible's order; `inBooks` narrows to those books.
   */
  search(matchers: readonly WordMatcher[], phrases: readonly SearchPhrase[], inBooks?: ReadonlySet<string> | null): VerseHit[] {
    if (!matchers.length && !phrases.length) return [];
    const flags = matchers.map((matcher) => this.flagsFor(matcher));
    const checkSpelling = matchers.some(matcher => matcher.testSurface);
    const phraseTests: Array<Array<(word: number) => boolean>> = [];
    for (const phrase of phrases) {
      const tests: Array<(word: number) => boolean> = [];
      for (const matcher of phraseWordMatchers(phrase)) {
        if (matcher.literal !== null) {
          const id = this.ids.get(matcher.literal);
          if (id === undefined) return [];
          tests.push(word => word === id);
        } else {
          const accepted = this.flagsFor(matcher);
          if (!accepted.includes(1)) return [];
          tests.push(word => accepted[word] === 1);
        }
      }
      phraseTests.push(tests);
    }
    const hits: VerseHit[] = [];
    for (const bookId of this.order) {
      if (inBooks && !inBooks.has(bookId)) continue;
      const verses = this.books.get(bookId);
      if (!verses) continue;
      for (const verse of verses) {
        const { words } = verse;
        if (!fitsIndexed(words, flags)
          || !phraseTests.every((tests) => findPhraseRun(words, tests) >= 0)
          || (checkSpelling && !fitsText(verse.text, matchers))) continue;
        hits.push({ book: verse.book, chapter: verse.chapter, verse: verse.verse, text: verse.text });
      }
    }
    return hits;
  }
}
