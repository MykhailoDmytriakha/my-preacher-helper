import { getLocalizedAbbrev, getLocalizedBookName } from '@/utils/bibleBooks';
import { phraseWordMatchers } from '@/utils/bibleSearch/phrases';
import { referenceForSearchPlace, type BibleSearchPlace } from '@/utils/bibleSearch/place';
import { canShowWordSearch, readSearch, type BookGroups, type LineReading, type SearchQuery, type SearchScope } from '@/utils/bibleSearch/query';
import { inScope, scopeBookIds, type SearchAnswer, type WiderStep } from '@/utils/bibleSearch/results';
import { verseName, versesInCloseWords, type CloseVerses } from '@/utils/bibleSearch/verseWords';
import { matchesSurface, type WordMatcher } from '@/utils/bibleSearch/wordForms';
import { piecesOfText } from '@/utils/bibleSearch/words';
import { JUDGED_MOST, LONGEST_PHRASE, placesOfThought, type BibleThought } from '@/utils/bibleThought';
import { formatScriptureReference } from '@/utils/scriptureReference';
import { versesHeldIn } from '@/utils/scriptureReferenceNumbering';
import { chapterCount, verseCount } from '@/utils/versification';

import type { ThoughtState } from './thoughts';
import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';
import type { BooksBegun } from '@/utils/bibleSearch/lineChoice';
import type { SearchIndexState } from '@/utils/bibleSearch/searchIndexStore';
import type { SimilarVerses } from '@/utils/bibleSearch/similar';
import type { TFunction } from 'i18next';

/**
 * WHAT THE LINE SHOWS UNDER IT for what was typed — a pure description the view draws: the rows that
 * can be chosen (with the arrows and Enter on a computer), the head of a search (where it looked, how
 * many, the forms, wider places), and the notes. Kept apart from the drawing so every state of the
 * line is a function of its input and can be checked without a screen.
 */
export type OpenTarget = { bookId: string } & BibleSearchPlace;

export type ModelAction = { label: string; primary: boolean; run: Intent };

/** What a choice asks the line to do; the component carries it out. */
export type Intent =
  /** `withFound` is explicit All-in-Bible: the search's verses beside the text; other found verses open alone. */
  | { kind: 'open'; target: OpenTarget; fromSearch: boolean; withFound?: boolean }
  | { kind: 'write'; line: string; asWords?: boolean }
  | { kind: 'asWords'; on: boolean }
  /** The line searched by its thought, or by its words again; asked once more after a refusal by the same press. */
  | { kind: 'byMeaning'; on: boolean }
  | { kind: 'showChapters' }
  /** Show the verses up to `limit`; the arrows go to `next`, the first of the new ones. */
  | { kind: 'more'; limit: number; next: string };

export type ModelRow =
  | { type: 'head'; key: string; title: string }
  /**
   * `wholeChapter`: a chapter whole; `spansChapters`: a run over chapters. A window choosing a verse reads a place in its
   * chapter before choosing (`readLabels`), but a run over chapters has no one chapter and is handed over as the door says.
   */
  | { type: 'place'; key: string; title: string; text: string | null; meta: string | null; note: string | null; run: Intent; primary: boolean; wholeChapter?: boolean; spansChapters?: boolean }
  | { type: 'book'; key: string; title: string; sub: string; run: Intent }
  | { type: 'chapters'; key: string; bookId: string; count: number; pick: (chapter: number) => Intent }
  | { type: 'verse'; key: string; ref: string; pieces: Array<{ text: string; lit: boolean }>; seen: boolean; run: Intent }
  | { type: 'fix'; key: string; title: string; text: string; actions: ModelAction[]; chapters: { bookId: string; count: number; pick: (chapter: number) => Intent } | null }
  | { type: 'more'; key: string; text: string }
  /** The thought of the line as the model read it, over the verses that say it. */
  | { type: 'said'; key: string; label: string; text: string }
  /** The verses beyond those shown: pressed, the next ones join the list. */
  | { type: 'showMore'; key: string; title: string; meta: string; run: Intent };

export type SearchHead = {
  scope: string | null;
  count: string;
  where: string;
  formsLabel: string | null;
  forms: string[];
  widerLabel: string;
  wider: Array<{ label: string; count: number; run: Intent }>;
  asWordsLink: { label: string; run: Intent } | null;
  books: Array<{ label: string; count: number; run: Intent }>;
  booksToggle: string | null;
};

export type SearchModel = {
  rows: ModelRow[];
  head: SearchHead | null;
  offline: string | null;
  /** The line was typed with the English layout: what it was read as. */
  layout: string | null;
  /** How the line is searched, for the switch over the results; null — no words to search, no switch. */
  by: 'words' | 'meaning' | null;
};

type ChoiceRow = Extract<ModelRow, { type: 'place' | 'book' | 'verse' | 'showMore' }>;

/**
 * What Enter opens among `rows`: the row the arrows are on when it is there — a verse the history put them
 * on (Codex review, 2026-10-23: a fast Enter opened the first verse instead) — else the first place, book
 * or verse.
 */
export function rowForEnter(rows: readonly ModelRow[], selectedKey: string | null): ChoiceRow | null {
  const choices = rows.filter((row): row is ChoiceRow => row.type === 'place' || row.type === 'book' || row.type === 'verse' || row.type === 'showMore');
  return choices.find((row) => row.key === selectedKey) ?? choices.find((row) => row.type !== 'showMore') ?? null;
}

/** Verses shown at first, and added by each «Показать ещё» (the owner, 2026-10-27: a hundred, not forty). */
export const SHOWN_VERSES = 100;
/** Found more than this, the head offers the books they are in — as when forty were a page. */
const BOOKS_OFFERED_ABOVE = 40;
const PHONE_BOOK_CHIPS = 4;
const WIDE_BOOK_CHIPS = 6;

export type ModelInput = {
  reading: LineReading;
  /** The books of the Bible by group: to know whether a line written for a wider search would read as a book. */
  books: BookGroups;
  answer: SearchAnswer | null;
  index: SearchIndexState;
  bible: BibleId;
  locale: AppLocale;
  t: TFunction;
  wide: boolean;
  /** The words of the line were read as words, not as a book («искать как слова»). */
  asWords: boolean;
  /** The book the line would read without «asWords», to go back to it. */
  bookReadAs: string | null;
  allBooks: boolean;
  fixChapters: boolean;
  /** Verses opened from this search in this visit: «Открывали». */
  opened: ReadonlySet<string>;
  /** How many of the verses found are shown: `SHOWN_VERSES`, and more after «Показать ещё». */
  limit: number;
  offline: boolean;
  /** The line as read after turning the English layout, when it was typed so. */
  layoutFixed: string | null;
  /** The books the line's first letters may stand for, and which reading is shown (`chooseReading`). */
  booksBegun: BooksBegun | null;
  /** Verses like the line (`similar.ts`), worked out once the line rests; 'pending' until then, null — not looked for. */
  similar?: SimilarVerses | 'pending' | null;
  /** The line is searched by its thought: what is known of it. */
  thought?: ThoughtState | null;
};

const placeKey = (bookId: string, chapter: number, verse: number) => `${bookId} ${chapter}:${verse}`;
/** How many kin words the line over them names: «светильник, светило, светлый, светлеет, светлом». */
const KIN_FORMS_SHOWN = 5;

export function verseRef(bookId: string, chapter: number, verse: number, locale: AppLocale): string {
  return `${getLocalizedAbbrev(bookId, locale)} ${chapter}:${verse}`;
}

/** «Притчи и Екклесиаст», «Притчи, Екклесиаст и Песнь Песней» — the way the interface's language lists names. */
function bookList(bookIds: readonly string[], locale: AppLocale): string {
  const names = bookIds.map((bookId) => getLocalizedBookName(bookId, locale));
  return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(names);
}

export function scopeLabel(scope: SearchScope, locale: AppLocale, t: TFunction): string {
  if (scope.kind === 'part') return t(`bible.search.parts.${scope.part}`);
  if (scope.kind === 'books') return bookList(scope.bookIds, locale);
  const name = getLocalizedBookName(scope.bookId, locale);
  if (scope.chapter === null) return name;
  if (scope.fromVerse !== null) return `${name} ${scope.chapter}:${scope.fromVerse}${scope.toVerse !== null && scope.toVerse > scope.fromVerse ? `–${scope.toVerse}` : ''}`;
  return t(scope.bookId === 'Psalms' ? 'bible.search.scopePsalm' : 'bible.search.scopeChapter', { book: name, chapter: scope.chapter });
}

function widerLabel(step: WiderStep, coverage: Coverage, t: TFunction): string {
  if (step.kind === 'chapter') return t('bible.search.widerChapter', { chapter: step.chapter });
  if (step.kind === 'book') return t('bible.search.widerBook');
  if (step.kind === 'testament') return t(step.testament === 'new' ? 'bible.search.widerNew' : 'bible.search.widerOld');
  if (coverage === 'saved') return t('bible.search.widerSavedAll');
  return t(coverage === 'loaded' ? 'bible.search.widerLoadedAll' : 'bible.search.widerBible');
}

function notFoundTitle(scope: SearchScope, locale: AppLocale, t: TFunction): string {
  if (scope.kind === 'part') {
    if (scope.part === 'new') return t('bible.search.notInNew');
    if (scope.part === 'old') return t('bible.search.notInOld');
    return t('bible.search.notInPart', { part: t(`bible.search.parts.${scope.part}`) });
  }
  if (scope.kind === 'books') return t('bible.search.notInPlace', { place: bookList(scope.bookIds, locale) });
  if (scope.chapter === null) return t('bible.search.notInBook', { book: getLocalizedBookName(scope.bookId, locale) });
  return t('bible.search.notInPlace', { place: scopeLabel(scope, locale, t) });
}

/** The same word and phrase matches light the search window and its verses beside the reader. */
export function highlightMatchersOf(query: SearchQuery, matchers: readonly WordMatcher[]): WordMatcher[] {
  return [...matchers, ...query.phrases.flatMap(phraseWordMatchers)];
}

/** The verse cut into pieces, the words the search found marked. */
export function litPieces(text: string, matchers: readonly WordMatcher[]): Array<{ text: string; lit: boolean }> {
  return piecesOfText(text).map((piece) => ({
    text: piece.text,
    lit: piece.word !== null && matchers.some(matcher => matchesSurface(matcher, piece.word as string, piece.text)),
  }));
}

type VerseTextOf = (bookId: string, chapter: number, verse: number) => string | null;

/** Words and steps every builder below shares. */
function vocabulary(input: ModelInput) {
  const { bible, locale, t } = input;
  return {
    name: (bookId: string) => getLocalizedBookName(bookId, locale),
    abbrev: (bookId: string) => getLocalizedAbbrev(bookId, locale),
    chapters: (bookId: string, count = chapterCount(bible, bookId)) => t(bookId === 'Psalms' ? 'bible.psalmCount' : 'bible.chapterCount', { count }),
    verses: (count: number) => t('bible.search.verses', { count }),
    write: (line: string): Intent => ({ kind: 'write', line }),
    // Written for the whole Bible, the words alone: «плач» stays a word, it does not become the book Lamentations.
    widen: (line: string): Intent => ({ kind: 'write', line, asWords: readSearch(line, { bible: input.bible, books: input.books }).scope !== null }),
    open: (bookId: string, chapter: number, verse: number, toVerse?: number): Intent => ({ kind: 'open', target: { bookId, chapter, verse, ...(toVerse ? { toVerse } : {}) }, fromSearch: false }),
  };
}

const fix = (title: string, text: string, actions: ModelAction[] = [], chapters: Extract<ModelRow, { type: 'fix' }>['chapters'] = null): ModelRow =>
  ({ type: 'fix', key: 'fix', title, text, actions, chapters });

/**
 * «Ин 3:16», «Пс 22», «Рим 8:28-39»: the place, its text, what opens — a verse, a chapter, a passage. A verse or a passage
 * shows what will open or be inserted. Long passages preview their first verses; whole chapters start at verse one.
 */
function placeRow(input: ModelInput, reading: Extract<LineReading, { kind: 'place' }>, verseTextOf: VerseTextOf): ModelRow {
  const { bible, locale, t } = input;
  const words = vocabulary(input);
  const { bookId, chapter, verse, toVerse, endChapter, toChapter } = reading;
  const target = {
    bookId, chapter, verse: verse ?? 1,
    ...(verse !== null && { toVerse: toVerse ?? verse }),
    ...(endChapter !== undefined && { endChapter }),
    ...(toChapter !== undefined && { toChapter }),
  };
  const ref = referenceForSearchPlace(bible, bookId, target);
  const title = formatScriptureReference(ref, { locale, bible, style: 'long' }).replace(/(\d)-(?=\d)/g, '$1–');
  const verses = versesHeldIn(ref, bible);
  const wholeChapter = verse === null && toChapter === undefined;
  const meta = wholeChapter ? t('bible.search.wholeChapterMeta', { verses: words.verses(verses.length) })
    : verses.length > 1 ? t('bible.search.passageMeta', { verses: words.verses(verses.length) }) : null;
  const previewLimit = wholeChapter || toChapter !== undefined ? 1 : endChapter !== undefined ? 12 : verses.length;
  const preview = verses.slice(0, previewLimit)
    .map((at) => verseTextOf(bookId, at.chapter, at.verse)).filter(Boolean).join(' ');
  const text = preview ? preview + (endChapter !== undefined && verses.length > previewLimit ? ' …' : '') : null;
  return {
    type: 'place', key: 'place', title, text, meta, wholeChapter, spansChapters: endChapter !== undefined || toChapter !== undefined,
    note: reading.relative ? t('bible.search.inCurrentBook') : null,
    run: { kind: 'open', target, fromSearch: false },
    primary: true,
  };
}

function placeRows(input: ModelInput, verseTextOf: VerseTextOf): ModelRow[] {
  const { reading, bible, t, fixChapters } = input;
  const words = vocabulary(input);
  switch (reading.kind) {
    case 'place':
      return [placeRow(input, reading, verseTextOf)];
    case 'book': {
      const count = chapterCount(bible, reading.bookId);
      if (count === 1) {
        return [{ type: 'place', key: 'place', title: words.name(reading.bookId), text: verseTextOf(reading.bookId, 1, 1), meta: words.verses(verseCount(bible, reading.bookId, 1)), note: null, run: words.open(reading.bookId, 1, 1), primary: true, wholeChapter: true }];
      }
      return [
        { type: 'head', key: 'head', title: `${words.name(reading.bookId)} · ${words.chapters(reading.bookId, count)}` },
        { type: 'chapters', key: 'chapters', bookId: reading.bookId, count, pick: (chapter) => words.open(reading.bookId, chapter, 1) },
      ];
    }
    case 'choices':
      return [
        { type: 'head', key: 'head', title: t(reading.choices.length === 1 ? 'bible.search.maybe' : 'bible.search.whichPlace') },
        ...reading.choices.map((choice, i): ModelRow => ({
          type: 'place', key: `choice-${i}`, title: `${words.name(reading.bookId)} ${choice.chapter}:${choice.verse}`,
          text: verseTextOf(reading.bookId, choice.chapter, choice.verse), meta: null, note: null, run: words.open(reading.bookId, choice.chapter, choice.verse, choice.verse), primary: i === 0,
        })),
      ];
    case 'badChapter': {
      const count = chapterCount(bible, reading.bookId);
      return [fix(
        t('bible.search.badChapterTitle', { book: words.name(reading.bookId), chapters: words.chapters(reading.bookId, count) }),
        t('bible.search.badChapterText', { chapter: reading.chapter, count }),
        [
          { label: t('bible.search.fixChapter'), primary: true, run: words.write(`${words.abbrev(reading.bookId)} `) },
          ...(fixChapters ? [] : [{ label: t('bible.search.showChapters'), primary: false, run: { kind: 'showChapters' } as Intent }]),
        ],
        fixChapters ? { bookId: reading.bookId, count, pick: (chapter) => words.open(reading.bookId, chapter, 1) } : null,
      )];
    }
    case 'badVerse':
      return [fix(
        t('bible.search.badVerseTitle', { chapter: reading.chapter, verses: words.verses(verseCount(bible, reading.bookId, reading.chapter)) }),
        t('bible.search.badVerseText', { verse: reading.verse }),
        [{ label: t('bible.search.openChapter', { chapter: reading.chapter }), primary: true, run: words.open(reading.bookId, reading.chapter, 1) }],
      )];
    case 'needBook':
      return [fix(t('bible.search.needBookTitle'), t('bible.search.needBookText', { example: t(`bible.search.examples.${bible}.needBook`) }))];
    default:
      return [];
  }
}

/** The way back to words from a book that is also a word: «лев» as a word, «лев Иуды» as words. */
const asWordsLabel = (scope: Extract<SearchScope, { kind: 'book' | 'books' }>, t: TFunction): string => (scope.kind === 'books'
  ? t('bible.search.asWordsLink', { words: scope.said })
  : t('bible.search.asWordLink', { word: scope.said }));

/** «Пророки», «НЗ» alone — or several books named and no words yet: the books, each written into the line when chosen. */
function partRows(input: ModelInput, scope: Extract<SearchScope, { kind: 'part' | 'books' }>): ModelRow[] {
  const { t, locale } = input;
  const words = vocabulary(input);
  const title = scope.kind === 'part' ? t(`bible.search.parts.${scope.part}`) : bookList(scope.bookIds, locale);
  // «лев Иуды»: the first book is also a word — the line may be words, and searching them stays a tap away.
  const asWords: ModelRow[] = scope.kind === 'books' && scope.wordLike
    ? [{ type: 'book', key: 'as-words', title: asWordsLabel(scope, t), sub: '', run: { kind: 'asWords', on: true } }]
    : [];
  return [
    ...asWords,
    { type: 'head', key: 'head', title: `${title} · ${t('bible.search.books', { count: scope.bookIds.length })}` },
    ...scope.bookIds.map((bookId): ModelRow => ({ type: 'book', key: `book-${bookId}`, title: words.name(bookId), sub: words.chapters(bookId), run: words.write(`${words.abbrev(bookId)} `) })),
  ];
}

/** «3», «3:1», «3:1-8» — a chapter and its verses as a line writes them. */
function placeAt({ chapter, fromVerse, toVerse }: { chapter: number; fromVerse: number | null; toVerse: number | null }): string {
  if (fromVerse === null) return `${chapter}`;
  return toVerse !== null && toVerse !== fromVerse ? `${chapter}:${fromVerse}-${toVerse}` : `${chapter}:${fromVerse}`;
}

/**
 * The books whole with the same words, as a line that reads back so — the line is read by the same rules as the
 * person's own. The abbreviations first, the person's own names of the books if those read otherwise («Лев» second
 * in a list is the word); null if neither does (Codex review, 2026-10-27: «Прит Левит 3 свет» wrote «Притч Лев свет»).
 */
function booksWholeLine(input: ModelInput, scope: Extract<SearchScope, { kind: 'books' }>, query: SearchQuery): string | null {
  const words = vocabulary(input);
  const lines = [scope.bookIds.map(words.abbrev).join(' '), scope.said].map((books) => [books, query.text].filter(Boolean).join(' '));
  return lines.find((line) => {
    const read = readSearch(line, { bible: input.bible, books: input.books });
    return read.scope?.kind === 'books' && !read.scope.chapter && read.scope.bookIds.join() === scope.bookIds.join() && read.text === query.text;
  }) ?? null;
}

/**
 * «Прит Еккл 3 свет»: a chapter belongs to one book. Said, with the ways on: the books whole, or each book that has
 * that chapter (Codex review, 2026-10-27: the chapter was dropped silently and the books searched whole). With no
 * words it is a place — «корин 13:4» — and the ways are the place in each book (the owner, 2026-10-27).
 */
function booksChapterRow(input: ModelInput, reading: Extract<LineReading, { kind: 'booksChapter' }>): ModelRow {
  const { t, locale, bible } = input;
  const words = vocabulary(input);
  const { scope, query } = reading;
  const at = scope.chapter;
  const inBooks = scope.bookIds
    .filter((bookId) => !at || at.chapter <= chapterCount(bible, bookId))
    .map((bookId) => [`${words.abbrev(bookId)}${at ? ` ${placeAt(at)}` : ''}`, query.text].filter(Boolean).join(' '));
  if (!query.text) {
    return fix(t('bible.search.booksPlaceTitle'), t('bible.search.booksPlaceText', { books: bookList(scope.bookIds, locale) }),
      inBooks.map((line, k) => ({ label: line, primary: k === 0, run: words.write(line) })));
  }
  const whole = booksWholeLine(input, scope, query);
  return fix(t('bible.search.booksChapterTitle'), t('bible.search.booksChapterText', { books: bookList(scope.bookIds, locale) }), [
    ...(whole ? [{ label: t('bible.search.booksWhole'), primary: true, run: words.write(whole) }] : []),
    ...inBooks.map((line, k) => ({ label: t('bible.search.searchOnly', { words: `«${line}»` }), primary: !whole && k === 0, run: words.write(line) })),
  ]);
}

/** «Рим 40 вера»: the book's chapters, each keeping the words; or the whole book. */
function scopeBadChapterRows(input: ModelInput, reading: Extract<LineReading, { kind: 'scopeBadChapter' }>): ModelRow[] {
  const { bible, t, fixChapters } = input;
  const words = vocabulary(input);
  const count = chapterCount(bible, reading.bookId);
  const abbrev = words.abbrev(reading.bookId);
  return [fix(
    t('bible.search.badChapterTitle', { book: words.name(reading.bookId), chapters: words.chapters(reading.bookId, count) }),
    t('bible.search.scopeBadChapterText', { chapter: reading.chapter }),
    [
      ...(fixChapters ? [] : [{ label: t('bible.search.showChapters'), primary: true, run: { kind: 'showChapters' } as Intent }]),
      { label: t('bible.search.searchWholeBook'), primary: false, run: words.write(`${abbrev} ${reading.query.text}`) },
    ],
    fixChapters ? { bookId: reading.bookId, count, pick: (chapter) => words.write(`${abbrev} ${chapter} ${reading.query.text}`) } : null,
  )];
}

function formsLabelOf(input: ModelInput, query: SearchQuery, answer: SearchAnswer): string | null {
  const { t, asWords } = input;
  if (asWords) return t('bible.search.asWords');
  if (query.terms.some((term) => /[*_]/.test(term))) return t('bible.search.byPattern');
  if (query.phrases.some(phrase => !phrase.complete)) return t(query.terms.length ? 'bible.search.wordsAndPhraseBeginning' : 'bible.search.phraseBeginning');
  // «Слова на «жизн»» names what the forms begin — so only when each of them does: «хлеб жизн» found forms of both.
  if (answer.begun.length && answer.forms.every((form) => answer.begun.some((word) => form.startsWith(word)))) {
    return t('bible.search.begun', { words: answer.begun.map((word) => t('bible.search.quote', { text: word })).join(', ') });
  }
  if (answer.begun.length) return t('bible.search.formsFound');
  if (!query.terms.length) return t('bible.search.phrase');
  return answer.forms.length > query.terms.length ? t('bible.search.formsFound') : null;
}

/** How much of the Bible the search covered: all of it, or only the books this device has (offline, or a download failed). */
type Coverage = 'full' | 'loading' | 'saved' | 'loaded';

function coverageOf({ index, offline }: ModelInput): Coverage {
  if (index.indexed >= index.total) return 'full';
  if (index.loading) return 'loading';
  return offline ? 'saved' : 'loaded';
}

function whereOf(input: ModelInput, scope: SearchScope | null, coverage: Coverage): string {
  const { t, index } = input;
  if (coverage === 'loading') return t('bible.search.stillLoading', { done: index.indexed, total: index.total });
  if (scope) return coverage === 'full' ? '' : t(coverage === 'saved' ? 'bible.search.onlySaved' : 'bible.search.onlyLoaded');
  if (coverage === 'full') return t('bible.search.inBible');
  return t(coverage === 'saved' ? 'bible.search.inSaved' : 'bible.search.inLoaded');
}

function asWordsLinkOf(input: ModelInput, scope: SearchScope | null): SearchHead['asWordsLink'] {
  const { t, asWords, bookReadAs, booksBegun } = input;
  // «корин душ»: the other reading of first letters that may be books — the words, or the books where they find verses.
  // Back to words: the letters written with a star, never a book's name — «Мф корин* свет» keeps Matthew (Codex review,
  // 2026-10-27: «искать как слово» read the whole line as words and lost it).
  if (booksBegun?.chosen) {
    const said = { word: booksBegun.said, words: booksBegun.said };
    return { label: t(booksBegun.said.includes(' ') ? 'bible.search.asWordsLink' : 'bible.search.asWordLink', said), run: vocabulary(input).write(booksBegun.asWords) };
  }
  if (booksBegun?.found) {
    const label = booksBegun.bookIds.length > 1
      ? t('bible.search.searchInBooks', { books: bookList(booksBegun.bookIds, input.locale) })
      : t('bible.search.searchInBook', { book: vocabulary(input).name(booksBegun.bookIds[0]) });
    return { label, run: vocabulary(input).write(booksBegun.line) };
  }
  if (asWords && bookReadAs) return { label: t('bible.search.searchInBook', { book: vocabulary(input).name(bookReadAs) }), run: { kind: 'asWords', on: false } };
  if ((scope?.kind === 'book' || scope?.kind === 'books') && scope.wordLike) return { label: asWordsLabel(scope, t), run: { kind: 'asWords', on: true } };
  return null;
}

/** Where it looked, how many, the forms found, the wider places — the head of a search that found something. */
function searchHead(input: ModelInput, query: SearchQuery, answer: SearchAnswer, coverage: Coverage): SearchHead {
  const { t, wide, asWords, allBooks, locale } = input;
  const words = vocabulary(input);
  const head: SearchHead = {
    scope: query.scope ? scopeLabel(query.scope, locale, t) : null,
    count: words.verses(answer.hits.length),
    where: whereOf(input, query.scope, coverage),
    formsLabel: formsLabelOf(input, query, answer),
    forms: asWords ? query.terms : answer.forms.slice(0, wide ? 7 : 4),
    widerLabel: t(coverage === 'saved' ? 'bible.search.widerSaved' : coverage === 'loaded' ? 'bible.search.widerLoaded' : 'bible.search.wider'),
    // While books still arrive the wider counts would grow under the eye: they wait for the whole index.
    wider: coverage === 'loading' ? [] : answer.wider.map((step) => ({ label: widerLabel(step, coverage, t), count: step.count, run: step.kind === 'bible' ? words.widen(step.line) : words.write(step.line) })),
    asWordsLink: asWordsLinkOf(input, query.scope),
    books: [],
    booksToggle: null,
  };
  // Many: the books with the most, in the Bible's order; «Ещё» shows them all.
  if (answer.hits.length > BOOKS_OFFERED_ABOVE && answer.byBook.size > 1) {
    const order = Array.from(answer.byBook.keys());
    const limit = wide ? WIDE_BOOK_CHIPS : PHONE_BOOK_CHIPS;
    const count = (bookId: string) => answer.byBook.get(bookId) ?? 0;
    const richest = new Set(order.slice().sort((a, b) => count(b) - count(a)).slice(0, limit));
    const shown = allBooks ? order : order.filter((bookId) => richest.has(bookId));
    head.books = shown.map((bookId) => ({ label: words.name(bookId), count: count(bookId), run: words.write(`${words.abbrev(bookId)} ${query.text}`) }));
    const more = order.length - shown.length;
    if (allBooks) head.booksToggle = t('bible.search.collapse');
    else if (more > 0) head.booksToggle = t('bible.search.moreBooks', { count: more });
  }
  return head;
}

/**
 * Nothing where it looked: the reason, how much there is wider, and the one step that helps. When not
 * every book was searched (offline, or a download failed) the counts say so and never claim «nowhere in
 * the Bible» — the steps and explanations stay.
 */
function nothingRow(input: ModelInput, query: SearchQuery, answer: SearchAnswer, coverage: Coverage): ModelRow {
  const { t, locale } = input;
  const words = vocabulary(input);
  const { scope } = query;
  const quoted = `«${query.text}»`;
  const partial = coverage === 'saved' || coverage === 'loaded';
  const wider = answer.everywhere
    ? t(partial ? (coverage === 'saved' ? 'bible.search.everywhereSaved' : 'bible.search.everywhereLoaded') : 'bible.search.everywhere', { words: quoted, verses: words.verses(answer.everywhere) })
    : '';
  const notThere = partial ? t(coverage === 'saved' ? 'bible.search.savedNothingText' : 'bible.search.loadedNothingText') : t('bible.search.nowhere');
  if ((scope?.kind === 'book' || scope?.kind === 'books') && scope.wordLike) {
    const said = scope.said.charAt(0).toUpperCase() + scope.said.slice(1);
    return fix(
      notFoundTitle(scope, locale, t),
      [t('bible.search.wordLike', { word: said }), wider].filter(Boolean).join(' '),
      [
        { label: t('bible.search.searchAsWords', { words: query.all }), primary: true, run: { kind: 'asWords', on: true } },
        ...(answer.everywhere ? [{ label: t('bible.search.searchOnly', { words: quoted }), primary: false, run: words.widen(query.text) }] : []),
      ],
    );
  }
  if (scope) {
    return fix(notFoundTitle(scope, locale, t), wider || notThere, answer.everywhere ? [{ label: t('bible.search.searchBible'), primary: true, run: words.widen(query.text) }] : []);
  }
  if (partial) return fix(t(coverage === 'saved' ? 'bible.search.savedNothingTitle' : 'bible.search.loadedNothingTitle'), notThere);
  return fix(t('bible.search.nothingTitle'), t('bible.search.nothingText'));
}

/** Offline the search says where it looked: the saved books of the place searched, named when few. */
function offlineNote(input: ModelInput, scope: SearchScope | null, coverage: Coverage): string {
  const { t, index } = input;
  const ids = scope ? scopeBookIds(scope) : null;
  const kept = ids ? ids.filter((bookId) => index.index.has(bookId)) : null;
  const named = kept && kept.length > 0 && kept.length <= 3 ? `: ${kept.map(vocabulary(input).name).join(', ')}` : '';
  return t(coverage === 'saved' ? 'bible.search.offline' : 'bible.search.partial', { kept: kept ? kept.length : index.indexed, total: ids ? ids.length : index.total, named });
}

type VerseAt = { book: string; chapter: number; verse: number; text: string };
function verseRow(input: ModelInput, hit: VerseAt, matchers: readonly WordMatcher[]): ModelRow {
  const key = placeKey(hit.book, hit.chapter, hit.verse);
  return {
    type: 'verse', key, ref: verseRef(hit.book, hit.chapter, hit.verse, input.locale), pieces: litPieces(hit.text, matchers), seen: input.opened.has(key),
    run: { kind: 'open', target: { bookId: hit.book, chapter: hit.chapter, verse: hit.verse, toVerse: hit.verse }, fromSearch: true },
  };
}

/** Whether the line has a thought to search by: words of its own, not signs and not a phrase asked for to the letter. */
export const hasThought = (reading: LineReading): reading is Extract<LineReading, { kind: 'search' }> =>
  reading.kind === 'search' && canShowWordSearch(reading.query) && reading.query.terms.length > 0 && !reading.query.phrases.length && !reading.query.terms.some((term) => /[*_]/.test(term)) && reading.query.text.length <= LONGEST_PHRASE;

/** Verses like the line are looked for when its words together find few, or none: under a hundred of its own nobody reads them. */
const FEW_HITS = 12;
export const wantsSimilar = (reading: LineReading, answer: SearchAnswer | null): boolean =>
  hasThought(reading) && answer !== null && answer.hits.length <= FEW_HITS && (answer.hits.length === 0 || reading.query.terms.length > 1);

/** The walk over the whole Bible is kept for the answer shown: «Показать ещё» and a row chosen do not make it again. */
let lastClose: { of: string; verses: CloseVerses } | null = null;
function closeVersesOf({ index, version }: SearchIndexState, query: SearchQuery, close: BibleThought['close']): CloseVerses {
  const of = `${index.id} ${version} ${JSON.stringify([query.terms, close])}`;
  if (lastClose?.of !== of) lastClose = { of, verses: versesInCloseWords(index, query.terms, close, query.language, { andItself: true }) };
  return lastClose.verses;
}

const canBeJudged = (index: SearchIndexState): boolean => index.wordFormsReady && index.indexed >= index.total;

/** The verses found by the close words alone, of the whole Bible: to be read for the thought. None while the Bible is not all here:
 * a book that comes later would be left out as if it had been read. */
export function versesToJudge(index: SearchIndexState, query: SearchQuery, known: BibleThought): string[] {
  if (!canBeJudged(index)) return [];
  const has = new Set(placesOfThought(known));
  return closeVersesOf(index, query, known.close).hits.map(verseName).filter((name) => !has.has(name));
}

/** The next hundred of `hits`, a press away. */
function showMoreRow({ t, limit }: ModelInput, hits: readonly Omit<VerseAt, 'text'>[]): ModelRow {
  const next = hits[limit];
  return {
    type: 'showMore', key: 'show-more',
    title: t('bible.search.showMore', { count: Math.min(SHOWN_VERSES, hits.length - limit) }),
    meta: t('bible.search.shownOf', { shown: limit, count: hits.length }),
    run: { kind: 'more', limit: limit + SHOWN_VERSES, next: placeKey(next.book, next.chapter, next.verse) },
  };
}

/** How many of the close words the line over their verses names. */
const CLOSE_SHOWN = 6;

/** The verses that say what the line says, nearest first, under the thought as it was understood: a person sees at once if it was not. */
function thoughtModel(input: ModelInput, query: SearchQuery, state: ThoughtState, empty: SearchModel, verseTextOf: VerseTextOf): SearchModel {
  const { t, answer, similar, offline, index, limit } = input;
  const by = 'meaning' as const;
  const { known } = state;
  if (state.asking) return { ...empty, by, rows: [{ type: 'more', key: 'thinking', text: t('bible.search.meaning.asking') }] };
  if (!known) {
    return { ...empty, by, rows: [fix(t(offline ? 'bible.search.meaning.offlineTitle' : 'bible.search.meaning.refusedTitle'), t(offline ? 'bible.search.meaning.offlineText' : 'bible.search.meaning.refusedText'),
      [{ label: t('bible.search.meaning.again'), primary: true, run: { kind: 'byMeaning', on: true } }])] };
  }
  const matchers = [...(answer?.matchers ?? []), ...(similar && similar !== 'pending' ? similar.matchers : [])];
  const versesOfPlaces = (places: readonly string[]) => places.flatMap((key): VerseAt[] => {
    const at = key.lastIndexOf(' ');
    const [chapter, verse] = key.slice(at + 1).split(':').map(Number);
    const hit = { book: key.slice(0, at), chapter, verse };
    const text = verseTextOf(hit.book, chapter, verse);
    // Its book is not on this device yet: the place is told, its words come with the book.
    if (!inScope(hit, query.scope) || (!text && index.index.has(hit.book))) return [];
    return [{ ...hit, text: text ?? '…' }];
  });
  const shades = known.shades.map(({ says, places }) => ({ says, verses: versesOfPlaces(places) })).filter((shade) => shade.verses.length);
  const verses = shades.flatMap((shade) => shade.verses);
  const said: ModelRow = { type: 'said', key: 'said', label: t('bible.search.meaning.thought'), text: known.thought };
  // Then the line in this Bible's other words: a model names a dozen verses, the words it names find them all.
  const has = new Set(verses.map((verse) => placeKey(verse.book, verse.chapter, verse.verse)));
  // The answer kept is there before the words of the Bible are: it stands, and the close words join it when they can be told.
  const inClose = index.wordFormsReady ? closeVersesOf(index, query, known.close) : null;
  const found = (inClose?.hits ?? []).filter((hit) => !has.has(placeKey(hit.book, hit.chapter, hit.verse)) && inScope(hit, query.scope));
  // Read for the thought, only those that say it stay.
  const saying = known.saying && new Set(known.saying);
  const others = saying ? found.filter((hit) => saying.has(verseName(hit))) : found;
  const waits = index.loading && index.indexed < index.total;
  if (!verses.length && !others.length && !waits) return { ...empty, by, rows: [said, fix(query.scope ? notFoundTitle(query.scope, input.locale, t) : t('bible.search.nothingTitle'), t('bible.search.meaning.nothingText'))] };
  const rows: ModelRow[] = [said, ...shades.flatMap((shade, at): ModelRow[] => [
    // One side needs no name of its own: the thought over it says it.
    ...(shades.length > 1 && shade.says ? [{ type: 'head' as const, key: `shade-${at}`, title: shade.says }] : []),
    ...shade.verses.map((verse) => verseRow(input, verse, [...matchers, ...(inClose?.matchers ?? [])])),
  ])];
  if (waits) rows.push({ type: 'more', key: 'loading', text: t('bible.search.stillLoadingTitle', { done: index.indexed, total: index.total }) });
  // To be read for the thought: the list does not show what it may take back.
  if (!saying && !offline && state.judging !== 'refused' && (waits || canBeJudged(index)) && others.length) {
    if (!waits) rows.push({ type: 'more', key: 'judging', text: t('bible.search.meaning.judging', { count: Math.min(others.length, JUDGED_MOST) }) });
    return { ...empty, by, rows };
  }
  if (inClose && others.length) {
    rows.push({ type: 'head', key: 'close-head', title: saying ? t('bible.search.meaning.alsoSaid', { count: others.length }) : t('bible.search.meaning.inOtherWords', { words: inClose.words.slice(0, CLOSE_SHOWN).join(', '), count: others.length }) });
  }
  others.slice(0, limit).forEach((hit) => rows.push(verseRow(input, hit, inClose?.matchers ?? [])));
  if (others.length > limit) rows.push(showMoreRow(input, others));
  return { ...empty, by, rows };
}

function searchModel(input: ModelInput, reading: Extract<LineReading, { kind: 'search' }>, empty: SearchModel): SearchModel {
  const { answer, index, t, limit, similar } = input;
  const { query, prefixBooks } = reading;
  const words = vocabulary(input);
  const rows: ModelRow[] = [];
  if (prefixBooks.length && answer?.hits.length) rows.push({ type: 'head', key: 'books-head', title: t('bible.search.booksHead') });
  prefixBooks.forEach((bookId) => rows.push({ type: 'book', key: `book-${bookId}`, title: words.name(bookId), sub: words.chapters(bookId), run: words.write(`${words.abbrev(bookId)} `) }));
  // A word of two letters is still being typed: the books it begins are the answer for now.
  if (!canShowWordSearch(query)) return { ...empty, rows };

  const coverage = coverageOf(input);
  if (!answer) {
    // The view offers the lexical-data retry; a missing dictionary is not a missing Bible.
    if (index.wordFormsError) return { ...empty, rows };
    // No book to search yet: on its way, or none came.
    if (index.loading) rows.push({ type: 'more', key: 'loading', text: t(index.wordFormsReady ? 'bible.search.loadingBooks' : 'bible.search.preparingSearch') });
    else rows.push(fix(t('bible.search.unavailableTitle'), t('bible.search.unavailableText')));
    return { ...empty, rows };
  }
  const highlightMatchers = highlightMatchersOf(query, answer.matchers);
  answer.hits.slice(0, limit).forEach((hit, position) => {
    // After the word's own verses, its kin: named, so the person sees why «светильник» is there.
    if (answer.kin && position === answer.kin.own) {
      rows.push({ type: 'head', key: 'kin-head', title: t('bible.search.kinHead', { words: answer.kin.forms.slice(0, KIN_FORMS_SHOWN).join(', '), count: answer.hits.length - answer.kin.own }) });
    }
    rows.push(verseRow(input, hit, highlightMatchers));
  });
  if (answer.hits.length > limit) {
    // The rest are a press away, a step at a time: «Господь» finds thousands, and the list stays quick.
    rows.push(showMoreRow(input, answer.hits));
  }
  const like = similar && similar !== 'pending' ? similar : null;
  if (!answer.hits.length && !prefixBooks.length) {
    // Books still arriving: nothing found yet is not «nothing»; nor while the verses like the line are looked for.
    if (similar === 'pending' && !query.scope && coverage !== 'loading') rows.push({ type: 'more', key: 'looking', text: t('bible.search.similar.looking') });
    // With the verses like it there, «check the spelling» is no help: they are.
    else if (like?.hits.length && !query.scope) rows.push({ type: 'more', key: 'none-exact', text: query.terms.length > 1 ? t('bible.search.similar.noneExact') : t('bible.search.similar.noWord', { word: query.terms[0] }) });
    else rows.push(coverage === 'loading' ? { type: 'more', key: 'loading', text: t('bible.search.stillLoadingTitle', { done: index.indexed, total: index.total }) } : nothingRow(input, query, answer, coverage));
  }
  if (like?.hits.length) {
    rows.push({ type: 'head', key: 'similar-head', title: t('bible.search.similar.head', { count: like.hits.length }) });
    like.hits.forEach((hit) => rows.push(verseRow(input, hit, like.matchers)));
  }
  return {
    rows,
    by: hasThought(reading) ? 'words' : null,
    head: answer.hits.length ? searchHead(input, query, answer, coverage) : null,
    offline: coverage === 'saved' || coverage === 'loaded' ? offlineNote(input, query.scope, coverage) : null,
    layout: input.layoutFixed,
  };
}

export function buildSearchModel(input: ModelInput, verseTextOf: VerseTextOf): SearchModel {
  const { reading, bible, t, layoutFixed } = input;
  const empty: SearchModel = { rows: [], head: null, offline: null, layout: layoutFixed, by: null };
  switch (reading.kind) {
    case 'empty':
      return { ...empty, layout: null };
    case 'part':
    case 'books':
      return { ...empty, rows: partRows(input, reading.scope) };
    case 'booksChapter':
      return { ...empty, rows: [booksChapterRow(input, reading)] };
    case 'scopeBadChapter':
      return { ...empty, rows: scopeBadChapterRows(input, reading) };
    case 'tooShort':
      return { ...empty, rows: [fix(t('bible.search.tooShortTitle'), t('bible.search.tooShortText', { example: t(`bible.search.examples.${bible}.tooShort`) }))] };
    case 'search':
      return input.thought && hasThought(reading) ? thoughtModel(input, reading.query, input.thought, empty, verseTextOf) : searchModel(input, reading, empty);
    default:
      return { ...empty, rows: placeRows(input, verseTextOf) };
  }
}
