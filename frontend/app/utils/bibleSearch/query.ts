import { BIBLE_BOOKS_DATA, getLocalizedAbbrev } from '@/utils/bibleBooks';
import { referenceFromText } from '@/utils/bibleLink';
import { BIBLES, type BibleId } from '@/utils/bibles';
import { normalizeSpokenScriptureReferences } from '@/utils/scriptureReferenceNormalizer';
import { exactBook, writtenBook, bareBookName as bareName, BOOK_CALLING_NAMES as CALLING_WORDS, isNameSaidInCase } from '@/utils/scriptureReferenceParser';
import { chapterCount, verseCount } from '@/utils/versification';


import { digitsForNumberWords, isNumberWord, ordinalOf } from './numberWords';
import { phraseText, type SearchPhrase } from './phrases';
import { isTooShortPattern, matcherOf, type SearchLanguage, type WordMatcher } from './wordForms';
import { normalizeWord, wordsOfText } from './words';

import type { BibleSearchPlace } from './place';

/**
 * WHAT ONE LINE OF THE BIBLE MEANS — a place to open or words to find, and where to find them (the
 * owner, 2026-10-22: «где + что»). A place is read by the app's own reader of references
 * (`referenceFromText`): «Ин 3:16», «Рим 8:28-39», «Иуд 3». Around it the line understands what people
 * say and type in a hurry: numbers in words («Иоанна три шестнадцать»), «3 глава 16 стих», digits run
 * together («Иоанна 316» — 3:16 or 31:6?), a chapter and verse alone in the book being read («8:28»).
 * Everything else is a search: the first words say where — a book («Иоанна хлеб»), its chapter
 * («Рим 4 вера»), a passage («Ин 6:25-59 хлеб»), a Testament («НЗ благодать»), a part of the Bible
 * («Пророки утешение») — and the rest are the words, with their forms (`wordForms.ts`), signs
 * (`*`, `_`) and phrases in quotes.
 */

/** The books of a Bible by Testament and group, in its order (`components/bible/bookOrder.ts`). */
export type BookGroups = ReadonlyArray<{ key: 'old' | 'new'; groups: ReadonlyArray<{ key: string; ids: readonly string[] }> }>;

export type PartKey = 'old' | 'new' | 'law' | 'history' | 'wisdom' | 'prophets' | 'gospels' | 'epistles' | 'generalEpistles' | 'paulineEpistles';

export type SearchScope =
  | {
    kind: 'book';
    bookId: string;
    /** The chapter, when one was named («Рим 4 вера»). */
    chapter: number | null;
    /** A passage of that chapter («Ин 6:25-59 хлеб»). */
    fromVerse: number | null;
    toVerse: number | null;
    /** The words that named the book, as typed: the way to search them as a word. */
    said: string;
    /** The name has a word meaning: static common-word collisions, or exact names attested by the final chooser. */
    wordLike: boolean;
  }
  | { kind: 'part'; part: PartKey; bookIds: readonly string[]; said: string }
  /**
   * Several books named one after another («Прит Еккл свет», «Притчи и Екклесиаст свет»). `wordLike` — the first is
   * also an everyday word («лев Иуды»), so the line may be meant as words; `chapter` — a chapter written after them,
   * which several books cannot take (the line says so instead of searching them whole silently).
   */
  | { kind: 'books'; bookIds: readonly string[]; said: string; wordLike: boolean; chapter: { chapter: number; fromVerse: number | null; toVerse: number | null } | null };

export type SearchQuery = {
  scope: SearchScope | null;
  /** The words to find, as compared (`normalizeWord`), with their signs. */
  terms: string[];
  /** Words in quotes: ordered literal words and whether their closing quote has been typed. */
  phrases: SearchPhrase[];
  /** The words without the scope, as a line again: what a wider search is written with. */
  text: string;
  /** Every word of the line, the scope's too: the line searched as words. */
  all: string;
  language: SearchLanguage;
};

export type PlaceReading =
  | { kind: 'place'; bookId: string; chapter: number; verse: number | null; toVerse: number | null; relative: boolean } & Pick<BibleSearchPlace, 'endChapter' | 'toChapter'>
  | { kind: 'book'; bookId: string }
  | { kind: 'choices'; bookId: string; choices: Array<{ chapter: number; verse: number }>; relative: boolean }
  | { kind: 'badChapter'; bookId: string; chapter: number; relative: boolean }
  | { kind: 'badVerse'; bookId: string; chapter: number; verse: number; relative: boolean }
  | { kind: 'needBook' };

export type LineReading =
  | { kind: 'empty' }
  | PlaceReading
  | { kind: 'part'; scope: Extract<SearchScope, { kind: 'part' }> }
  /** Several books and no words yet: the books, each a tap away. */
  | { kind: 'books'; scope: Extract<SearchScope, { kind: 'books' }> }
  /** Several books and a chapter after them («Прит Еккл 3 свет»): a chapter belongs to one book — the line says so. */
  | { kind: 'booksChapter'; query: SearchQuery; scope: Extract<SearchScope, { kind: 'books' }> }
  | { kind: 'scopeBadChapter'; bookId: string; chapter: number; query: SearchQuery }
  | { kind: 'tooShort'; query: SearchQuery }
  | { kind: 'search'; query: SearchQuery; prefixBooks: string[] };

export type LineContext = {
  bible: BibleId;
  books: BookGroups;
  /** The book being read: «8:28» opens there. */
  hereBook?: string | null;
  /** The first words are read as words, not as a book («плач скрежет» after «искать как слова»). */
  asWords?: boolean;
};

const PART_WORDS: ReadonlyArray<readonly [string, PartKey]> = [
  ['новый завет', 'new'], ['новом завете', 'new'], ['нового завета', 'new'], ['нз', 'new'],
  ['ветхий завет', 'old'], ['ветхом завете', 'old'], ['ветхого завета', 'old'], ['вз', 'old'],
  ['евангелия', 'gospels'], ['евангелиях', 'gospels'], ['евангелиям', 'gospels'],
  ['пророки', 'prophets'], ['пророках', 'prophets'], ['пророков', 'prophets'],
  ['послания павла', 'paulineEpistles'], ['посланиях павла', 'paulineEpistles'],
  ['соборные послания', 'generalEpistles'], ['соборных посланиях', 'generalEpistles'],
  ['послания', 'epistles'], ['посланиях', 'epistles'],
  ['пятикнижие', 'law'], ['пятикнижии', 'law'],
  ['исторические книги', 'history'], ['исторических книгах', 'history'], ['исторические', 'history'],
  ['учительные книги', 'wisdom'], ['учительных книгах', 'wisdom'], ['учительные', 'wisdom'],
  ['новий заповіт', 'new'], ['новому заповіті', 'new'], ['нового заповіту', 'new'],
  ['старий заповіт', 'old'], ['старому заповіті', 'old'], ['старого заповіту', 'old'], ['сз', 'old'],
  ['євангелія', 'gospels'], ['євангеліях', 'gospels'],
  ['послання павла', 'paulineEpistles'], ['посланнях павла', 'paulineEpistles'],
  ['соборні послання', 'generalEpistles'], ['соборних посланнях', 'generalEpistles'],
  ['послання', 'epistles'], ['посланнях', 'epistles'],
  ['пятикнижжя', 'law'], ['пятикнижжі', 'law'],
  ['історичні книги', 'history'], ['історичні', 'history'], ['учительні книги', 'wisdom'], ['учительні', 'wisdom'],
  ['new testament', 'new'], ['nt', 'new'], ['old testament', 'old'], ['ot', 'old'],
  ['gospels', 'gospels'], ['the gospels', 'gospels'], ['prophets', 'prophets'], ['the prophets', 'prophets'],
  ['pauline epistles', 'paulineEpistles'], ['epistles of paul', 'paulineEpistles'], ['letters of paul', 'paulineEpistles'],
  ['general epistles', 'generalEpistles'], ['epistles', 'epistles'], ['pentateuch', 'law'], ['torah', 'law'],
  ['history books', 'history'], ['wisdom books', 'wisdom'],
];
const PARTS_LONGEST_FIRST = PART_WORDS.map(([words, part]) => [words.split(' '), part] as const).sort((a, b) => b[0].length - a[0].length);

/** Words that may stand before a book's name: «в Евангелии от Иоанна», «послание к Римлянам», «the Gospel of John». */
const BEFORE_BOOK = new Set([
  'в', 'во', 'у', 'от', 'к', 'послание', 'послании', 'послания', 'книга', 'книге', 'книги', 'евангелие', 'евангелии', 'евангелия',
  'апостола', 'святого', 'пророка',
  'від', 'до', 'послання', 'книзі', 'євангеліє', 'євангелії',
  'in', 'the', 'book', 'of', 'gospel', 'epistle', 'letter', 'to', 'according', 'st', 'saint',
]);
/** Words that may open a line before its book: «открой Евангелие от Иоанна 3:16», «show me John 3:16». */
const INTRO = new Set([...BEFORE_BOOK, 'открой', 'открыть', 'покажи', 'найди', 'пожалуйста', 'відкрий', 'знайди', 'будь', 'ласка', 'open', 'show', 'me', 'find', 'please']);
const STOP = new Set([
  'и', 'в', 'во', 'на', 'с', 'со', 'к', 'ко', 'от', 'о', 'об', 'у', 'а', 'но', 'же', 'ли', 'бы',
  'і', 'й', 'та', 'з', 'із', 'до', 'від', 'але', 'б', 'би',
  'the', 'a', 'an', 'and', 'of', 'in', 'to',
]);
const WORD_LIKE_BOOKS = new Set([
  'лев', 'суд', 'плач', 'числа', 'исход', 'мал', 'бытие', 'песнь', 'судей', 'притчи',
  'вихід', 'буття', 'суддів', 'приповісті', 'пісня', 'дії',
  'mark', 'acts', 'job', 'numbers', 'judges', 'kings', 'lamentations', 'revelation', 'proverbs', 'exodus',
]);
const CHAPTER_WORDS = /^(глав|розділ|chapter)/;
/** A word of a place's numbers after its book: «34:16», «3416», «29-31», «глава», «стих». */
const PLACE_WORD = /^([\d:.\-–]+|(глав|стих|розділ|вірш|chapter|verse)\p{L}*)$/u;

const languageOf = (bible: BibleId): SearchLanguage => BIBLES[bible].language;
const isDigits = (word: string | undefined): boolean => word !== undefined && /^\d+$/.test(word);

/** Book names as said, in every language, so a Ukrainian name works with any Bible open. */
const BARE_NAMES = new Map<string, string>(
  BIBLE_BOOKS_DATA.flatMap((book) => (['ru', 'uk', 'en'] as const).map((language) => [bareName(book.names[language]), book.id] as const))
);

/** The book a run of words names exactly — a name, an abbreviation, a known alias; never a guess from first letters. */
function bookNamed(words: readonly string[], language: SearchLanguage): string | null {
  const name = words.join(' ');
  if (words.length === 1 && (STOP.has(name) || name.length < 2)) return null;
  return writtenBook(name, language) ?? BARE_NAMES.get(name) ?? null;
}

/** A chapter named after a book: «4», «четыре», «двадцать третья», with «глава» before or after; then maybe «:25-59». */
function chapterAfter(words: readonly string[], start: number): { chapter: number | null; fromVerse: number | null; toVerse: number | null; used: number } {
  let at = start;
  if (words[at] && CHAPTER_WORDS.test(words[at])) at += 1;
  let chapter: number | null = null;
  if (isDigits(words[at])) {
    chapter = Number(words[at]);
    at += 1;
  } else {
    for (let size = 3; size >= 1 && chapter === null; size -= 1) {
      const said = words.slice(at, at + size);
      if (said.length !== size || !said.every(isNumberWord)) continue;
      const digits = digitsForNumberWords(said);
      if (digits.length === 1 && isDigits(digits[0])) {
        chapter = Number(digits[0]);
        at += size;
      }
    }
  }
  if (chapter === null) return { chapter: null, fromVerse: null, toVerse: null, used: start };
  if (words[at] && CHAPTER_WORDS.test(words[at])) at += 1;
  let fromVerse: number | null = null;
  let toVerse: number | null = null;
  if (words[at] === ':' && isDigits(words[at + 1])) {
    fromVerse = Number(words[at + 1]);
    at += 2;
    if (words[at] === '-' && isDigits(words[at + 1])) {
      toVerse = Number(words[at + 1]);
      at += 2;
    }
  }
  return { chapter, fromVerse, toVerse: fromVerse !== null ? Math.max(fromVerse, toVerse ?? fromVerse) : null, used: at };
}

export function partBooks(part: PartKey, books: BookGroups): string[] {
  if (part === 'old' || part === 'new') return books.find((testament) => testament.key === part)?.groups.flatMap((group) => group.ids) ?? [];
  const keys = part === 'epistles' ? ['generalEpistles', 'paulineEpistles'] : [part];
  return books.flatMap((testament) => testament.groups.filter((group) => keys.includes(group.key)).flatMap((group) => group.ids));
}

/** A book's own number said before its name: «1», «первое», «second». */
function bookNumber(word: string | undefined, spoken: boolean): string | null {
  if (word === undefined) return null;
  if (/^[123]$/.test(word)) return word;
  const said = spoken ? ordinalOf(word) : null;
  return said !== null && said <= 3 ? String(said) : null;
}

/**
 * The book a line begins with, and where its name ends. Words that only lead in («в», «Евангелие от»,
 * «открой», «the Gospel of») are passed over, but never the words of a name itself — «Song of Solomon»
 * keeps its «of». A book's number may stand apart from its name: «первое послание к Коринфянам».
 */
function bookAtStart(words: readonly string[], language: SearchLanguage, spoken: boolean): { bookId: string; start: number; end: number } | null {
  for (let start = 0; start < words.length && start <= 4; start += 1) {
    if (start > 0 && !INTRO.has(words[start - 1])) break;
    for (let size = Math.min(5, words.length - start); size >= 1; size -= 1) {
      const name = words.slice(start, start + size);
      if (name.some((word, k) => word === ':' || word === '-' || (k > 0 && isDigits(word)))) continue;
      const number = size > 1 ? bookNumber(name[0], spoken) : null;
      const bookId = bookNamed(number ? [number, ...name.slice(1)] : name, language);
      if (bookId) return { bookId, start, end: start + size };
    }
    const number = bookNumber(words[start], spoken);
    if (number) {
      let at = start + 1;
      while (at < words.length && INTRO.has(words[at])) at += 1;
      for (let size = 1; size <= 3 && at + size <= words.length; size += 1) {
        const bookId = bookNamed([number, ...words.slice(at, at + size)], language);
        if (bookId) return { bookId, start, end: at + size };
      }
    }
  }
  return null;
}

const isPlaceTail = (words: readonly string[]): boolean => words.some(word => /\d/.test(word)) && words.every(word => PLACE_WORD.test(word));

/**
 * A book named loosely before a place: by the first letters of its name («иса 34:16» — Исаия), as
 * typed in a hurry, or by its name in another case («Исаии 34 16», «Иеремии 29 11»), as dictation
 * writes it. Only when nothing but the place's numbers follows — a search drops numbers, so they can
 * mean only the place, while «иса пророк» stays words — and only when the word calls one book:
 * «ио 3:16» begins John, Job, Joel and Jonah and stays a search. A numbered book needs its number.
 */
function bookBeforePlace(words: readonly string[]): { bookId: string; start: number; end: number } | null {
  let start = 0;
  while (start < words.length - 1 && INTRO.has(words[start])) start += 1;
  // Complete grammatical names are places here only when nothing but their numbers follows.
  for (let end = Math.min(start + 4, words.length - 1); end > start; end -= 1) {
    if (!isPlaceTail(words.slice(end))) continue;
    const bookId = exactBook(words.slice(start, end).join(' '));
    if (bookId) return { bookId, start, end };
  }
  // «4 Царств» is the one book numbered past three.
  const number = /^4$/.test(words[start] ?? '') ? '4' : bookNumber(words[start], false);
  const at = number ? start + 1 : start;
  const said = words[at];
  const place = words.slice(at + 1);
  if (!said || said.length < 3 || !/^\p{L}+$/u.test(said)) return null;
  if (!isPlaceTail(place)) return null;
  const books = new Set(CALLING_WORDS
    .filter((name) => name.number === number && (name.word.startsWith(said) || isNameSaidInCase(said, name)))
    .map((name) => name.bookId));
  return books.size === 1 ? { bookId: [...books][0], start, end: at + 1 } : null;
}

/** Words that join the books of a search: «Прит и Еккл свет», «Proverbs and Ecclesiastes light». */
const BOOKS_JOINED_BY = new Set(['и', 'та', 'й', 'and', '+', '&']);

/**
 * The books named right after the first, one after another, joined or not: «Прит Еккл», «Прит и Еккл», «Прит, Еккл»
 * (the owner, 2026-10-27: «поискать в двух книгах, в Притчах и Экклезиасте, «свет»»). A name that is also an
 * everyday word («плач», «числа») is never a second book: «Прит плач» searches «плач» in Proverbs. Nor is a book
 * named again: «Мф Ин Иоанн» searches «Иоанн» in Matthew and John (Codex review, 2026-10-27).
 */
function booksAfter(words: readonly string[], from: number, language: SearchLanguage, phraseAt: number, first: string): { bookIds: string[]; end: number } {
  const bookIds: string[] = [first];
  let end = from;
  for (let at = from; at < words.length;) {
    const start = BOOKS_JOINED_BY.has(words[at]) ? at + 1 : at;
    // A phrase in quotes ends the books: «Мф "Иисус" Иоанн» searches the two words in Matthew (Codex review, 2026-10-27).
    const next = bookAtStart(words.slice(start, phraseAt), language, true);
    if (!next || next.start !== 0) break;
    const said = words.slice(start, start + next.end).join(' ');
    if ((next.end === 1 && WORD_LIKE_BOOKS.has(said)) || bookIds.includes(next.bookId)) break;
    bookIds.push(next.bookId);
    at = start + next.end;
    end = at;
  }
  return { bookIds: bookIds.slice(1), end };
}

/**
 * A line's other reading with the books its first letters may stand for: that line, the books, the letters read as
 * books, whether nothing but a place follows them («корин 13:4»), and the line with those letters as words.
 */
export type BooksBegunLine = { line: string; bookIds: string[]; said: string; place: boolean; asWords: string };

/**
 * The books whose name a word begins, or is without its number: «корин», «коринфянам» — 1 and 2 Corinthians; «екклес» —
 * Ecclesiastes; with a number before it, that one book: «1 корин». Null unless it is one name — «царст» begins «Царств»
 * of Samuel and of Kings.
 */
function booksNameBegins(word: string | undefined, number: string | null = null): string[] | null {
  if (!word || word.length < 3 || !/^\p{L}+$/u.test(word)) return null;
  const named = new Set(CALLING_WORDS.filter((name) => name.word.startsWith(word) && (!number || name.number === number)).map((name) => name.bookId));
  const bookIds = BIBLE_BOOKS_DATA.filter((book) => named.has(book.id)).map((book) => book.id);
  return bookIds.length && new Set(bookIds.map((bookId) => bookId.replace(/^[1-4] /, ''))).size === 1 ? bookIds : null;
}

/**
 * The book named at a word — exactly, or by the first letters of its name (`said`), with its number apart as «1 Кор» is
 * written: «1 корин»; null — no book there.
 */
function nameAt(words: readonly string[], start: number, lastName: number, language: SearchLanguage): { bookIds: string[]; said: string | null; end: number } | null {
  const exact = bookAtStart(words.slice(start), language, true);
  if (exact?.start === 0) return { bookIds: [exact.bookId], said: null, end: start + exact.end };
  const number = start + 1 > lastName ? null : bookNumber(words[start], true);
  const name = number ? start + 1 : start;
  const begun = booksNameBegins(words[name], number);
  return begun ? { bookIds: begun, said: words[name], end: name + 1 } : null;
}

/**
 * The line with the books it may begin with though it names none exactly — a name's first letters, or a numbered book's
 * name without its number, before the words searched: «корин душ» is «1Кор 2Кор душ», «Прит Екклес свет» is «Притч Еккл
 * свет» (the owner, 2026-10-27). First letters are never a book by themselves — in a line a word is a word, «петр
 * сказал» is the apostle — so this is the line's other reading, and the verses each finds choose (`lineChoice.ts`).
 */
export function readBooksBegun(raw: string, bible: BibleId): BooksBegunLine | null {
  const language = languageOf(bible);
  const quoteAt = raw.search(/["«»„“”]/);
  const words = searchWordsOf(quoteAt < 0 ? raw : raw.slice(0, quoteAt));
  // A name is followed by what is searched in it — words or a phrase in quotes; the last word may be still being typed.
  const lastName = quoteAt < 0 ? words.length - 2 : words.length - 1;
  const bookIds: string[] = [];
  const said: string[] = [];
  let at = 0;
  for (;;) {
    const start = bookIds.length && BOOKS_JOINED_BY.has(words[at]) ? at + 1 : at;
    const named = start > lastName ? null : nameAt(words, start, lastName, language);
    if (!named) break;
    bookIds.push(...named.bookIds);
    if (named.said) said.push(named.said);
    at = named.end;
  }
  if (!said.length) return null;
  const ids = Array.from(new Set(bookIds));
  const quoted = quoteAt < 0 ? '' : raw.slice(quoteAt);
  const after = words.slice(at);
  // «13 : 4» as the person writes it: «13:4».
  const rest = [after.join(' ').replace(/\s*([:-])\s*/g, '$1'), quoted].filter(Boolean).join(' ');
  if (!rest) return null;
  return {
    line: `${ids.map((bookId) => getLocalizedAbbrev(bookId, language)).join(' ')} ${rest}`,
    bookIds: ids,
    said: said.join(' '),
    place: !quoted && after.every((word) => PLACE_WORD.test(word)),
    // The same line with those letters as words: a word with a star is never a book's name.
    asWords: [...words.slice(0, at).map((word) => (said.includes(word) ? `${word}*` : word)), rest].join(' '),
  };
}

function scopeAt(words: readonly string[], language: SearchLanguage, books: BookGroups, phraseAt = words.length): (SearchScope & { used: number }) | null {
  const book = bookAtStart(words.slice(0, phraseAt), language, true);
  if (book) {
    const first = words.slice(book.start, book.end).join(' ');
    const wordLike = book.end - book.start === 1 && WORD_LIKE_BOOKS.has(first);
    const { bookIds: more, end } = booksAfter(words, book.end, language, phraseAt, book.bookId);
    if (more.length) {
      const after = chapterAfter(words, end);
      const chapter = after.chapter === null ? null : { chapter: after.chapter, fromVerse: after.fromVerse, toVerse: after.toVerse };
      return { kind: 'books', bookIds: [book.bookId, ...more], said: words.slice(book.start, end).join(' '), wordLike, chapter, used: after.used };
    }
    const { chapter, fromVerse, toVerse, used } = chapterAfter(words, book.end);
    return { kind: 'book', bookId: book.bookId, chapter, fromVerse, toVerse, said: first, wordLike, used };
  }
  // A part of the Bible, perhaps after «в»/«in».
  const start = words[0] === 'в' || words[0] === 'во' || words[0] === 'у' || words[0] === 'in' ? 1 : 0;
  for (const [parts, part] of PARTS_LONGEST_FIRST) {
    if (parts.every((word, k) => words[start + k] === word)) {
      return { kind: 'part', part, bookIds: partBooks(part, books), said: words.slice(start, start + parts.length).join(' '), used: start + parts.length };
    }
  }
  return null;
}

const withoutUsed = ({ used, ...scope }: SearchScope & { used: number }): SearchScope => (void used, scope as SearchScope);

const QUOTED = /["«»„“”]([^"«»„“”]*)(["«»„“”])?/g;

/** The words of a search line: a passage's «:» and «-» kept between digits, other signs as spaces. */
function searchWordsOf(text: string): string[] {
  return normalizeWord(text)
    .replace(/(\d)\s*:\s*(\d)/g, '$1 : $2')
    .replace(/(\d)\s*[-–—]\s*(\d)/g, '$1 - $2')
    .replace(/[^\p{L}\p{N}*_:\- ]+/gu, ' ')
    .replace(/(^|[^\d ]) *[:-] *(?=[^\d ]|$)/g, '$1 ')
    .replace(/(\p{L})-(\p{L})/gu, '$1 $2')
    .replace(/(\d)(\p{L})/gu, '$1 $2')
    .replace(/(\p{L})(\d)/gu, '$1 $2')
    .split(/\s+/)
    .filter(Boolean);
}

/** The line as a search: where (when its first words say it) and what. */
export function readSearch(raw: string, { bible, books, asWords = false }: Pick<LineContext, 'bible' | 'books' | 'asWords'>): SearchQuery {
  const language = languageOf(bible);
  const phrases: SearchPhrase[] = [];
  const outside = raw.replace(QUOTED, (_match: string, inside: string, closing: string | undefined) => {
    const words = wordsOfText(inside);
    if (words.length) phrases.push({ words, complete: Boolean(closing) });
    return ' ';
  });
  const words = searchWordsOf(outside);
  const quoteAt = raw.search(/["«»„“”]/);
  const phraseAt = quoteAt < 0 ? words.length : searchWordsOf(raw.slice(0, quoteAt)).length;
  const found = asWords ? null : scopeAt(words, language, books, phraseAt);
  const rest = words.slice(found ? found.used : 0);
  const terms = rest.filter((word) => !STOP.has(word) && !isDigits(word) && word !== ':' && word !== '-' && (word.length > 1 || /[*_]/.test(word)));
  const asLine = (list: string[]) => [list.filter((word) => word !== ':' && word !== '-').join(' '), ...phrases.map(phraseText)].filter(Boolean).join(' ');
  return { scope: found ? withoutUsed(found) : null, terms, phrases, text: asLine(rest), all: asLine(words), language };
}

/** The matchers of a query's words. */
export const matchersOf = (query: SearchQuery): WordMatcher[] => query.terms.map((term) => matcherOf(term, query.language));

/**
 * Books whose name or abbreviation begins with what is typed («Ио» — От Иоанна, 1 Иоанна…), or whose
 * name it is in another case, as dictated («Исаии» — Исаия), for a line that names none yet.
 */
export function booksBeginningWith(raw: string, languages: readonly SearchLanguage[]): string[] {
  const key = normalizeWord(raw).trim();
  if (!key || /\d/.test(key) || key.includes(' ')) return [];
  const formOf = new Set(CALLING_WORDS.filter((name) => languages.includes(name.language) && isNameSaidInCase(key, name)).map((name) => name.bookId));
  return BIBLE_BOOKS_DATA.filter((book) => formOf.has(book.id) || languages.some((language) => {
    const name = bareName(book.names[language]);
    return name.startsWith(key) || normalizeWord(book.abbrev[language]).startsWith(key) || (key.length >= 2 && name.split(' ').some((word) => word.startsWith(key)));
  })).map((book) => book.id).slice(0, 12);
}

/* Dictation writes «316» for «три шестнадцать»: every way the digits split into a real place. */
function splitChapterDigits(bible: BibleId, bookId: string, chapter: number, chapters: number) {
  if (chapter < 100 || chapter >= 100000) return [];
  const digits = String(chapter);
  const choices: Array<{ chapter: number; verse: number }> = [];
  for (let cut = 1; cut < digits.length; cut += 1) {
    if (digits[cut] === '0') continue;
    const c = Number(digits.slice(0, cut));
    const v = Number(digits.slice(cut));
    if (c >= 1 && c <= chapters && v >= 1 && v <= verseCount(bible, bookId, c)) choices.push({ chapter: c, verse: v });
  }
  return choices;
}

/**
 * An explicit ending chapter names a separate endpoint, which must exist as written.
 * A same-chapter passage can end at the chapter's last verse («Ин 3:16-1000» is 3:16–36).
 */
function placeIn(
  bible: BibleId, bookId: string, chapter: number | null, verse: number | null, toVerse: number | null,
  relative: boolean, { endChapter, toChapter }: Pick<BibleSearchPlace, 'endChapter' | 'toChapter'> = {},
): PlaceReading {
  if (chapter === null) return { kind: 'book', bookId };
  const chapters = chapterCount(bible, bookId);
  if (chapter < 1 || chapter > chapters) {
    const choices = verse === null && toChapter === undefined ? splitChapterDigits(bible, bookId, chapter, chapters) : [];
    return choices.length ? { kind: 'choices', bookId, choices, relative } : { kind: 'badChapter', bookId, chapter, relative };
  }
  const verses = verseCount(bible, bookId, chapter);
  if (verse !== null && (verse < 1 || verse > verses)) return { kind: 'badVerse', bookId, chapter, verse, relative };
  const ending = endChapter ?? toChapter ?? chapter;
  if (ending < chapter || ending > chapters) return { kind: 'badChapter', bookId, chapter: ending, relative };
  const place = { kind: 'place' as const, bookId, chapter, verse, relative };
  if (endChapter !== undefined && verse !== null && toVerse !== null) {
    const first = ending === chapter ? verse : 1;
    if (toVerse < first || toVerse > verseCount(bible, bookId, ending)) {
      return { kind: 'badVerse', bookId, chapter: ending, verse: toVerse, relative };
    }
    return { ...place, ...(ending !== chapter && { endChapter }), toVerse };
  }
  const end = verse !== null && toVerse !== null ? Math.min(Math.max(toVerse, verse), verses) : null;
  return { ...place, ...(verse === null && ending !== chapter && { toChapter }), toVerse: end };
}

/** Numbers alone, perhaps after «открой»: a place in the book being read («8:28», «3 16»). */
function relativePlace(tokens: readonly string[], { bible, hereBook }: Pick<LineContext, 'bible' | 'hereBook'>): PlaceReading | null {
  const numbers = tokens.filter((word) => !INTRO.has(word)).join(' ');
  const bare = numbers.match(/^(\d+)(?:\s*[:.\s]\s*(\d+))?(?:\s*[-‐‑‒–—−﹘﹣]\s*(?:(\d+)\s*[:.]\s*)?(\d+))?$/);
  if (!bare) return null;
  if (!hereBook) return { kind: 'needBook' };
  const chapter = Number(bare[1]);
  const verse = bare[2] ? Number(bare[2]) : null;
  const endChapter = bare[3] ? Number(bare[3]) : undefined;
  const last = bare[4] ? Number(bare[4]) : null;
  if (verse !== null) return placeIn(bible, hereBook, chapter, verse, last, true, { endChapter });
  if (endChapter !== undefined) return null;
  if (chapterCount(bible, hereBook) === 1) return placeIn(bible, hereBook, 1, chapter, last, true);
  return placeIn(bible, hereBook, chapter, null, null, true, { toChapter: last ?? undefined });
}

/** The line as a place, or null when it names none. */
export function readPlace(raw: string, { bible, hereBook }: Pick<LineContext, 'bible' | 'hereBook'>): PlaceReading | null {
  const language = languageOf(bible);
  const tokens = digitsForNumberWords(normalizeWord(raw).replace(/[,;!?«»"()]/g, ' ').split(/\s+/).filter(Boolean));
  if (!tokens.length) return null;
  const relative = relativePlace(tokens, { bible, hereBook });
  if (relative) return relative;

  // «двадцать третий псалом», «23 псалом»: the number before the book's name.
  const words = tokens.length === 2 && isDigits(tokens[0]) && bookNamed([tokens[1]], language) ? [tokens[1], tokens[0]] : tokens;
  // A book named exactly at the start, or loosely when only the place follows («иса 3416», «Исаии 34 16»);
  // «Ио» alone is not John, it only begins its name. Its words are then written as the book's
  // abbreviation, which the reader of references knows in every language, and «3 глава 16 стих» as
  // «3:16» (`normalizeSpokenScriptureReferences`).
  const lead = bookAtStart(words, language, false) ?? bookBeforePlace(words);
  if (!lead) return null;
  const text = normalizeSpokenScriptureReferences([getLocalizedAbbrev(lead.bookId, language), ...words.slice(lead.end)].join(' '));
  const ref = referenceFromText(text, bible);
  if (!ref || ref.book !== lead.bookId) return null;
  return placeIn(bible, ref.book, ref.chapter ?? null, ref.fromVerse ?? null, ref.toVerse ?? null, false, ref);
}

/**
 * A place said with nothing to search in it is the place itself — a book or a part to open, several books to list —
 * and a chapter after several books is said to belong to one of them («Прит Еккл 3:1 свет»).
 */
function scopeReading(query: SearchQuery, hasWords: boolean, bible: BibleId): LineReading | null {
  const { scope } = query;
  if (scope?.kind === 'books' && scope.chapter) return { kind: 'booksChapter', query, scope };
  if (!scope || hasWords) return null;
  if (scope.kind === 'part') return { kind: 'part', scope };
  if (scope.kind === 'books') return { kind: 'books', scope };
  return placeIn(bible, scope.bookId, scope.chapter, scope.fromVerse, scope.toVerse, false);
}

/** The line may offer book prefixes before it has enough text to show word-search results. */
export const canShowWordSearch = (query: SearchQuery): boolean =>
  (query.terms.length > 0 || query.phrases.length > 0) && Boolean(query.scope || query.all.replace(/\s/g, '').length >= 3);

/** What the line means, in the order a person means it: a place first, then a search. */
export function readLine(raw: string, context: LineContext): LineReading {
  if (!raw.trim()) return { kind: 'empty' };
  // Words in quotes are search, whatever they spell: «"плач"» is the word, not the book.
  if (!context.asWords && !/["«»„“”]/.test(raw)) {
    const place = readPlace(raw, context);
    if (place) return place;
  }
  const query = readSearch(raw, context);
  const hasWords = query.terms.length > 0 || query.phrases.length > 0;
  if (query.scope?.kind === 'book' && query.scope.chapter !== null) {
    const { bookId, chapter, fromVerse, toVerse } = query.scope;
    if (chapter < 1 || chapter > chapterCount(context.bible, bookId)) return { kind: 'scopeBadChapter', bookId, chapter, query };
    // A searched passage is kept within its chapter: «Ин 6:25-1000 хлеб» searches 6:25 to the chapter's end.
    // A passage with no words is a place, checked as written: «Ин 3:0» has no verse 0.
    if (fromVerse !== null && hasWords) {
      const verses = verseCount(context.bible, bookId, chapter);
      const from = Math.min(Math.max(fromVerse, 1), verses);
      query.scope = { ...query.scope, fromVerse: from, toVerse: Math.min(Math.max(toVerse ?? from, from), verses) };
    }
  }
  const scoped = scopeReading(query, hasWords, context.bible);
  if (scoped) return scoped;
  const { scope } = query;
  if (query.terms.some(isTooShortPattern)) return { kind: 'tooShort', query };
  const languages: SearchLanguage[] = Array.from(new Set([languageOf(context.bible), 'ru', 'uk', 'en'] as SearchLanguage[]));
  // Words searched as words offer no book their first letters begin («плач» is not «Плач Иеремии» then).
  return { kind: 'search', query, prefixBooks: scope || context.asWords ? [] : booksBeginningWith(raw, languages) };
}
