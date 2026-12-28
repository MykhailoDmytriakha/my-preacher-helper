import { getLocalizedAbbrev, getLocalizedBookName } from '@/utils/bibleBooks';
import { phraseWordMatchers } from '@/utils/bibleSearch/phrases';
import { referenceForSearchPlace, type BibleSearchPlace } from '@/utils/bibleSearch/place';
import { canShowWordSearch, readSearch, type BookGroups, type LineReading, type SearchQuery, type SearchScope } from '@/utils/bibleSearch/query';
import { answerSearch, inScope, scopeBookIds, type SearchAnswer, type WiderStep } from '@/utils/bibleSearch/results';
import { similarVerses } from '@/utils/bibleSearch/similar';
import { matchesSurface, type WordMatcher } from '@/utils/bibleSearch/wordForms';
import { piecesOfText, wordsOfText } from '@/utils/bibleSearch/words';
import { versesOfSets, type SetHit, type SetsFound } from '@/utils/bibleSearch/wordSets';
import { JUDGED_MOST, LONGEST_LINE, placesOfThought, versesMeant, type BibleThought, type MapWord } from '@/utils/bibleThought';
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

/** Verses with his words · with the words near them · with the same thought in other words · like his words. */
export type Circle = 'answers' | 'own' | 'near' | 'thought' | 'like';
/** The lists that go on in their place (`Run.of`), each up to so many verses. */
export type Unfolded = Readonly<Record<string, number>>;

/** What a choice asks the line to do; the component carries it out. */
export type Intent =
  /** `withFound` is explicit All-in-Bible: the search's verses beside the text; other found verses open alone. */
  | { kind: 'open'; target: OpenTarget; fromSearch: boolean; withFound?: boolean }
  | { kind: 'write'; line: string; asWords?: boolean }
  | { kind: 'asWords'; on: boolean }
  /** The line searched by its thought, or by its words again; asked once more after a refusal by the same press. */
  | { kind: 'byMeaning'; on: boolean }
  /** One circle whole, or all of them again; a word of an idea added, put out, or back in; more verses read; more asked for. */
  | { kind: 'circle'; circle: Circle | null }
  /** «Показать все N» under a list: it goes on in its place, up to `limit`; `next` — the first verse it brings; `by` — the row pressed. */
  | { kind: 'unfold'; of: string; limit: number; next: string; by: string }
  /** The list back at its first verses; `hides` — those put away. */
  | { kind: 'fold'; of: string; hides: readonly string[]; by: string }
  | { kind: 'mapWord'; idea: string; word: string; is: 'own' | 'out' | 'in' }
  | { kind: 'readMore'; verses: string[] }
  | { kind: 'findMore' }
  /** The verses with near words not read for the thought, so many of them; 0 — put away; `next` — the first of those a press adds. */
  | { kind: 'unread'; limit: number; next?: string }
  | { kind: 'showChapters' }
  /** Show the verses up to `limit`; the arrows go to `next`, the first of the new ones. */
  | { kind: 'more'; limit: number; next: string };

/**
 * The last press for more: for new words, at the words, or for more verses, under the last of them. `shown` — the verses in sight before
 * the first press of its kind: all that came since stand together by the button. `count` — how many there were before this press.
 */
export type MorePressed = { by: 'findMore' | 'readMore'; shown: ReadonlySet<string>; count: number; done: boolean };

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
  /** A line of plain words; `busy` — something is on its way, and a circle turns beside it. */
  | { type: 'more'; key: string; text: string; busy?: boolean }
  /** The thought of the line as the model read it, over the verses that say it. */
  | { type: 'said'; key: string; label: string; text: string }
  /** The words the thought is searched by, idea by idea, and the circles with their verses. */
  | { type: 'map'; key: string; ideas: { name: string; of?: string; sense?: string; words: (MapWord & { /** The verses found with it, those not read yet too. */ count: number; /** Those of them in the lists. */ shown: number })[] }[]; circles: { circle: Circle; count: number }[]; circle: Circle | null; verses: ReadonlySet<string>; ready: boolean; more: { busy: boolean; disabled: boolean; note: string | null } | null }
  /** Under the last verse: the verses with near words not read yet, a hundred at a press; `note` — why the last press brought none. */
  | { type: 'readMore'; key: string; label: string; text: string; busy: boolean; disabled: boolean; note: string | null; run: Intent | null; all: { label: string; open: boolean; run: Intent } | null }
  /** The verses beyond those shown: pressed, the next ones join the list; `folds` — the same press back. */
  | { type: 'showMore'; key: string; title: string; meta: string; folds?: boolean; run: Intent };

export type SearchHead = {
  scope: string | null;
  count: string;
  where: string;
  formsLabel: string | null;
  forms: string[];
  widerLabel: string;
  /** `count` — null when the list has more than the verses with the words themselves: only those are counted wider, and «13 here, 3 in the Bible» would lie. */
  wider: Array<{ label: string; count: number | null; run: Intent }>;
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
  /** Whether the search can be widened by the thought: offered, being asked, or how it was not answered; none — it is, or there is nothing to widen. */
  /**
   * All the verses the rows list, in their order, for the list beside the text: by the thought, those in sight of the circle chosen; by
   * the words, with those like the line and those by the dictionary. Null — only what the line itself finds, so it can be searched again.
   */
  found?: { verses: readonly VerseAt[]; groups: readonly FoundGroup[]; matchers: readonly WordMatcher[] } | null;
  widen: 'offer' | 'asking' | 'refused' | 'offline' | null;
  /** The circle that has the verse the search came back to (`holds`), and how far it is opened for it; 0 — the verse is in sight without that. */
  held?: { circle: Circle; of: string; limit: number } | null;
};

/** A heading of the list, as the window prints it, and the verse it stands over: the list beside the text by meaning has the same. */
export type FoundGroup = { from: string; title: string };
type Section = { title: (count: number) => string; verses: readonly VerseAt[] };

/** The verses in the order they are listed, each part under its heading. */
function inSections(sections: readonly Section[]): { verses: VerseAt[]; groups: FoundGroup[] } {
  // A verse told by its place alone is not taken beside the text: its book is not on this device.
  const filled = sections.map(({ title, verses }) => ({ title, verses: verses.filter(({ text }) => text !== '…') })).filter(({ verses }) => verses.length);
  return {
    verses: filled.flatMap(({ verses }) => verses),
    groups: filled.map(({ title, verses: hits }) => ({ from: placeKey(hits[0].book, hits[0].chapter, hits[0].verse), title: title(hits.length) })),
  };
}

const kinTitle = (t: TFunction, forms: readonly string[], count: number) => t('bible.search.kinHead', { words: forms.slice(0, KIN_FORMS_SHOWN).join(', '), count });
const circleTitle = (t: TFunction, circle: Circle, count: number) => `${t(`bible.search.meaning.circles.${circle}`)} · ${count}`;

/** The verses with the words of the line: the words themselves, then their kin. */
const wordSections = (t: TFunction, { hits, kin }: SearchAnswer): Section[] => [
  { title: (count) => circleTitle(t, 'own', count), verses: kin ? hits.slice(0, kin.own) : hits },
  ...(kin ? [{ title: (count: number) => kinTitle(t, kin.forms, count), verses: hits.slice(kin.own) }] : []),
];
/** The headings of a search by its words alone. */
export const wordGroups = (t: TFunction, answer: SearchAnswer): FoundGroup[] => inSections(wordSections(t, answer)).groups;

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
  /** False without an account: the search by the thought is not offered. */
  canAsk?: boolean;
  /** The circle he chose to see whole; none — the beginning of each. */
  circle?: Circle | null;
  /** False while the words of the thought are looked up in the Bible, a few at a time (`useWordsRead`). */
  wordsRead?: boolean;
  pressed?: MorePressed | null;
  /** So many of the verses not read for the thought are in sight. */
  unreadShown?: number;
  /** The circles he opened among the others, and the verse the search came back to: the circle that has it stands open. */
  unfolded?: Unfolded;
  holds?: string | null;
  /** What his dictionary finds for the phrase, while the AI was not asked (`useDictionary`). */
  byDictionary?: SetsFound | null;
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
/** `listed` — how many verses the list has in all its groups, those like the line and those by the dictionary among them. */
function searchHead(input: ModelInput, query: SearchQuery, answer: SearchAnswer, coverage: Coverage, listed: number): SearchHead {
  const { t, wide, asWords, allBooks, locale } = input;
  const words = vocabulary(input);
  const head: SearchHead = {
    scope: query.scope ? scopeLabel(query.scope, locale, t) : null,
    count: words.verses(listed),
    where: whereOf(input, query.scope, coverage),
    formsLabel: formsLabelOf(input, query, answer),
    forms: asWords ? query.terms : answer.forms.slice(0, wide ? 7 : 4),
    widerLabel: t(coverage === 'saved' ? 'bible.search.widerSaved' : coverage === 'loaded' ? 'bible.search.widerLoaded' : 'bible.search.wider'),
    // While books still arrive the wider counts would grow under the eye: they wait for the whole index.
    wider: coverage === 'loading' ? [] : answer.wider.map((step) => ({ label: widerLabel(step, coverage, t), count: listed > answer.hits.length ? null : step.count, run: step.kind === 'bible' ? words.widen(step.line) : words.write(step.line) })),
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

/**
 * The verses a search is taken to the text with, the one just opened among them: a verse shown apart, not read for the thought,
 * is in none of the lists of the answer, and beside the text it would be marked nowhere.
 */
export function withOpened(verses: readonly VerseAt[], { bookId, chapter, verse }: OpenTarget, rows: readonly ModelRow[]): readonly VerseAt[] {
  if (verses.some((hit) => hit.book === bookId && hit.chapter === chapter && hit.verse === verse)) return verses;
  const opened = rows.find((row) => row.type === 'verse' && row.key === placeKey(bookId, chapter, verse));
  return opened?.type === 'verse' ? [...verses, { book: bookId, chapter, verse, text: opened.pieces.map(({ text }) => text).join('') }] : verses;
}

/** Whether the line has a thought to search by: words of its own, not signs and not a phrase asked for to the letter. */
export const hasThought = (reading: LineReading): reading is Extract<LineReading, { kind: 'search' }> =>
  reading.kind === 'search' && canShowWordSearch(reading.query) && reading.query.terms.length > 0 && !reading.query.phrases.length && !reading.query.terms.some((term) => /[*_]/.test(term)) && reading.query.text.length <= LONGEST_LINE;

/** Verses like the line are looked for when its words together find few, or none: under a hundred of its own nobody reads them. */
const FEW_HITS = 12;
export const wantsSimilar = (reading: LineReading, answer: SearchAnswer | null): boolean =>
  hasThought(reading) && answer !== null && answer.hits.length <= FEW_HITS && (answer.hits.length === 0 || reading.query.terms.length > 1);

/** The walk over the whole Bible is kept for the answer shown: «Показать ещё» and a row chosen do not make it again. */
type Searched = Pick<BibleThought, 'ideas' | 'sets'>;
let lastFound: { bible: number; version: number; of: string; by: Searched; found: SetsFound } | null = null;
function foundByWords({ index, version }: SearchIndexState, { ideas, sets }: BibleThought, language: SearchQuery['language']): SetsFound {
  // By what is searched, not by the thought: verses read for it do not change what the words find.
  const of = JSON.stringify([ideas, sets]);
  if (!lastFound || lastFound.bible !== index.id || lastFound.version !== version || lastFound.of !== of) {
    lastFound = { bible: index.id, version, of, by: { ideas, sets }, found: versesOfSets(index, { ideas, sets }, language) };
  }
  return lastFound.found;
}
/** The same words asked, and more of them: every idea at its number with the words it had, none of them put out, and every set. */
function hasGrown(now: Searched, before: Searched): boolean {
  const sets = new Set(now.sets.map((set) => set.join(' ')));
  return before.sets.every((set) => sets.has(set.join(' '))) && before.ideas.every(({ name, words }, at) => {
    const idea = now.ideas[at];
    return idea?.name === name && words.every(({ word, out }) => idea.words.some((one) => one.word === word && one.out === out));
  });
}
/**
 * While the words are looked up — over one book more, or one word more — what they had found stands. With nothing instead, the circle
 * and its button went away and came back with every book of the Bible (BUG-20261228-show-all-jumps).
 */
function foundMeanwhile({ index }: SearchIndexState, { ideas, sets }: BibleThought): SetsFound | null {
  if (!lastFound || lastFound.bible !== index.id) return null;
  if (lastFound.of === JSON.stringify([ideas, sets])) return lastFound.found;
  return hasGrown({ ideas, sets }, lastFound.by) ? { ...lastFound.found, ideas } : null;
}

const isWhole = (index: SearchIndexState): boolean => index.wordFormsReady && index.indexed >= index.total;

/**
 * The verses found by the words and not read for the thought yet, the nearest first; `with` — only those that have this word. None
 * while the Bible is not all here: what is nearest is not known.
 */
export function versesToJudge(index: SearchIndexState, { bible, books }: Pick<ModelInput, 'bible' | 'books'>, query: SearchQuery, known: BibleThought, { with: word }: { with?: string } = {}): string[] {
  if (!isWhole(index)) return [];
  const named = new Set(placesOfThought(known));
  const near = foundByWords(index, known, query.language).hits.filter((hit) => !named.has(hit.key) && !known.judged.has(hit.key) && inScope(hit.hit, query.scope) && (!word || hit.words.includes(word))).map(({ key }) => key);
  if (!known.about || word) return near;
  // What a question is about stands in verses of other things too: they are read as well («развод» — «разводит огонь»).
  const own = heardAnswer({ index, bible, books }, query, known.about).answer.hits.map((hit) => placeKey(hit.book, hit.chapter, hit.verse));
  return [...new Set([...near, ...own.filter((key) => !named.has(key) && !known.judged.has(key))])];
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

/** What the words found, by the ideas a verse speaks of: more of them together stand first, then the larger. */
function byIdeas(hits: readonly SetHit[], ideas: BibleThought['ideas']): { title: string; hits: SetHit[] }[] {
  const groups = new Map<string, SetHit[]>();
  hits.forEach((hit) => { const key = hit.ideas.join(' '); const group = groups.get(key); if (group) group.push(hit); else groups.set(key, [hit]); });
  return [...groups.values()].sort((a, b) => b[0].ideas.length - a[0].ideas.length || b.length - a.length)
    .map((group) => ({ title: group[0].ideas.map((at) => ideas[at].name).join(' + '), hits: group }));
}

type Reading = Extract<LineReading, { kind: 'search' }>;

/** The words he most likely said, when dictation wrote others, or those a question is about: found as a line of their own. */
let lastHeard: { of: string; answer: SearchAnswer; like: SimilarVerses } | null = null;
function heardAnswer({ index, bible, books }: Pick<ModelInput, 'index' | 'bible' | 'books'>, query: SearchQuery, heard: string): { answer: SearchAnswer; like: SimilarVerses } {
  const of = `${index.index.id} ${index.version} ${heard} ${JSON.stringify(query.scope)}`;
  if (lastHeard?.of !== of) {
    const answer = answerSearch(index.index, { ...readSearch(heard, { bible, books, asWords: true }), scope: query.scope }, books);
    lastHeard = { of, answer, like: answer.hits.length ? { hits: [], matchers: [], share: 0 } : similarVerses(index.index, wordsOfText(heard), query.language, { within: (hit) => inScope(hit, query.scope) }) };
  }
  return lastHeard;
}

/** So many verses of a circle are shown while all of them are in sight: the next circle must be near. */
const FIRST_OF_CIRCLE = 5;
/** And so many of every part of an answer: all its parts are to be seen. */
const FIRST_OF_ANSWER = 2;
/** A verse with so much of the line's weight, or one of so few with all its words, is what he said. */
const HOLDS = 0.7;
const FEW_HOLDING = 5;
const NEAREST_HOLDING = 3;
type InCircle = { hit: VerseAt; group?: string };

function inGroups(verses: readonly InCircle[]): Map<string, VerseAt[]> {
  const groups = new Map<string, VerseAt[]>();
  verses.forEach(({ hit, group = '' }) => { const at = groups.get(group); if (at) at.push(hit); else groups.set(group, [hit]); });
  return groups;
}

/** A circle's verses under the names of its groups, up to `limit`. */
function groupedRows(input: ModelInput, verses: readonly InCircle[], limit: number, matchers: readonly WordMatcher[], named: boolean): ModelRow[] {
  const groups = inGroups(verses);
  let left = limit;
  return [...groups].flatMap(([group, hits]): ModelRow[] => {
    if (left <= 0) return [];
    const shown = hits.slice(0, left);
    left -= shown.length;
    return [...(named && group && groups.size > 1 ? [{ type: 'head' as const, key: `group-${group}`, title: `${group} · ${hits.length}` }] : []), ...shown.map((hit) => verseRow(input, hit, matchers))];
  });
}

/**
 * A list with a button of its own under it. A circle is one; an answer is as many as it has parts: with one button under the last of them
 * the verses it opened came into parts far above it, and nothing moved under the finger (the owner, 2026-12-28, «что такое Сион»).
 */
type Run = { of: string; title: string; verses: readonly InCircle[]; first: number };
function runsOf(circle: Circle, verses: readonly InCircle[]): Run[] {
  if (circle !== 'answers') return [{ of: circle, title: '', verses, first: FIRST_OF_CIRCLE }];
  const parts = new Map<string, InCircle[]>();
  verses.forEach((verse) => { const at = parts.get(verse.group ?? ''); if (at) at.push(verse); else parts.set(verse.group ?? '', [verse]); });
  // Told by its name and not by its number: parts come and go while more is asked, and what he opened stays open.
  return [...parts].map(([title, inPart]) => ({ of: `${circle}/${title}`, title: parts.size > 1 ? title : '', verses: inPart, first: parts.size > 1 ? FIRST_OF_ANSWER : FIRST_OF_CIRCLE }));
}
/** So many verses of it are shown while it is folded. One or two more are not worth a press. */
const firstOf = ({ verses, first }: Run): number => (verses.length - first <= 2 ? verses.length : first);

const keyInCircle = ({ hit }: InCircle) => placeKey(hit.book, hit.chapter, hit.verse);

/** How far a list is opened for the verse the search came back to: 0 — it is among the first, or he folded the list; null — not in it. */
function heldFor({ holds, unfolded }: ModelInput, run: Run): number | null {
  const at = holds ? run.verses.findIndex((verse) => keyInCircle(verse) === holds) : -1;
  if (at < 0) return null;
  return unfolded?.[run.of] === 0 || at < firstOf(run) ? 0 : Math.ceil((at + 1) / SHOWN_VERSES) * SHOWN_VERSES;
}

/**
 * A circle among the others: the first verses of its lists, and «Показать все N» goes on with them right there, a hundred at a time — it
 * does not leave for the circle's own tab (the owner, 2026-12-28: «не раскрывает список дальше»). A list stands open too for the verse the
 * search came back to (`heldFor`), unless he folded it himself.
 */
const circleRows = (input: ModelInput, circle: Circle, verses: readonly InCircle[], matchers: readonly WordMatcher[]): ModelRow[] => runsOf(circle, verses).flatMap((run): ModelRow[] => {
  const { t } = input;
  const first = firstOf(run);
  const open = Math.max(input.unfolded?.[run.of] ?? 0, heldFor(input, run) ?? 0);
  const shown = open ? run.verses.slice(0, open) : run.verses.slice(0, first);
  const rows: ModelRow[] = [...(run.title ? [{ type: 'head' as const, key: `group-${run.title}`, title: run.title }] : []), ...shown.map(({ hit }) => verseRow(input, hit, matchers))];
  const hidden = run.verses.slice(first);
  if (!hidden.length) return rows;
  const by = `all-${run.of}`;
  if (!open) return [...rows, { type: 'showMore', key: by, title: t('bible.search.meaning.showCircle', { count: run.verses.length }), meta: '', run: { kind: 'unfold', of: run.of, limit: SHOWN_VERSES, next: keyInCircle(hidden[0]), by } }];
  if (shown.length < run.verses.length) {
    const more = `more-${run.of}`;
    rows.push({
      type: 'showMore', key: more, title: t('bible.search.showMore', { count: Math.min(SHOWN_VERSES, run.verses.length - shown.length) }), meta: t('bible.search.shownOf', { shown: shown.length, count: run.verses.length }),
      run: { kind: 'unfold', of: run.of, limit: open + SHOWN_VERSES, next: keyInCircle(run.verses[shown.length]), by: more },
    });
  }
  return [...rows, { type: 'showMore', key: by, folds: true, title: t('bible.search.collapse'), meta: '', run: { kind: 'fold', of: run.of, hides: hidden.map(keyInCircle), by } }];
});

/**
 * ONE SEARCH THAT WIDENS IN CIRCLES (the owner, 2026-12-25: «когда я переключаюсь, я могу увидеть меньше стихов… хотелось бы понимать,
 * когда что искать»): the verse he has in mind; the verses with his words; those with the words near them; those that say the same
 * thought in other words. Each circle adds to the ones before it and takes nothing away, so there is nothing to choose but how far to
 * look. The verses with his words stand while the AI is asked, and stay when it does not answer.
 */
function thoughtModel(input: ModelInput, reading: Reading, state: ThoughtState, empty: SearchModel, verseTextOf: VerseTextOf): SearchModel {
  const { t, answer, similar, offline, index, limit, pressed, unreadShown = 0 } = input;
  const { query } = reading;
  const { known } = state;
  if (!known) {
    const byWords = searchModel(input, reading, empty);
    if (state.asking || state.waits) return { ...byWords, widen: 'asking' };
    return { ...byWords, widen: offline ? 'offline' : 'refused' };
  }
  const versesOfPlaces = (places: readonly string[]) => places.flatMap((key): VerseAt[] => {
    const at = key.lastIndexOf(' ');
    const [chapter, verse] = key.slice(at + 1).split(':').map(Number);
    const hit = { book: key.slice(0, at), chapter, verse };
    const text = verseTextOf(hit.book, chapter, verse);
    // Its book is not on this device yet: the place is told, its words come with the book.
    if (!inScope(hit, query.scope) || (!text && index.index.has(hit.book))) return [];
    return [{ ...hit, text: text ?? '…' }];
  });
  const keyOf = (hit: VerseAt) => placeKey(hit.book, hit.chapter, hit.verse);
  const taken = new Set<string>();
  const fresh = <T extends InCircle>(verses: readonly T[]) => verses.filter(({ hit }) => !taken.has(keyOf(hit)) && taken.add(keyOf(hit)));
  const found = !index.wordFormsReady ? null : input.wordsRead === false ? foundMeanwhile(index, known) : foundByWords(index, known, query.language);
  // «Что такое Сион» has the word «Сион»; «что» and «такое» only ask.
  const line = known.about || known.heard;
  const heard = line && index.wordFormsReady ? heardAnswer(input, query, line) : null;
  const his = heard ? heard.answer : answer;
  const like = his?.hits.length ? null : heard ? heard.like : similar && similar !== 'pending' ? similar : null;
  const matchers = [...(his?.matchers ?? []), ...(like?.matchers ?? []), ...(found?.matchers ?? [])];
  const remembered = new Set(placesOfThought(known));
  const says = (key: string) => remembered.has(key) || known.judged.get(key) === true;

  // Verses that hold nearly all he said speak louder than a guess: «скиния Молоха» is Amos 5:26, whatever else tells of Moloch.
  const holding = known.about ? [] : his?.hits.length ? (his.hits.length <= FEW_HOLDING ? his.hits : []) : like && like.share >= HOLDS ? like.hits.slice(0, NEAREST_HOLDING) : [];
  const guess = versesMeant(known);
  const isGuessed = !holding.length || holding.some((hit) => guess.includes(keyOf(hit)));
  const meant = fresh(versesOfPlaces(isGuessed ? guess : []).map((hit) => ({ hit })));
  // A question is answered first: the verses that tell what he asks stand before those that only have its words.
  const answers = known.about ? fresh(known.shades.flatMap((shade) => versesOfPlaces(shade.places).map((hit) => ({ hit, group: shade.says })))) : [];
  // Of the verses with his words those that say his thought come first; the rest stay after them.
  // The phrase put right adds to what he wrote: nothing found by his own letters goes away.
  const withHis = [...(his?.hits ?? []), ...(his === answer || known.about ? [] : answer?.hits ?? []), ...(like?.hits ?? [])].filter((hit) => inScope(hit, query.scope));
  // Of a question only what it is about is searched, and a verse with that word may speak of another thing («разводит огонь»): those not
  // read for the answer wait with the unread ones.
  const others = withHis.filter((hit) => !says(keyOf(hit)));
  const rest = known.about ? [] : others;
  const own = fresh([...withHis.filter((hit) => says(keyOf(hit))), ...rest].map((hit) => ({ hit })));
  const here = (found?.hits ?? []).filter(({ hit }) => inScope(hit, query.scope));
  const near = fresh(byIdeas(here.filter(({ key }) => says(key)), known.ideas).flatMap(({ title, hits }) => hits.map(({ hit }) => ({ hit, group: title }))));
  const thought = fresh([...(isGuessed ? [] : versesOfPlaces(guess).map((hit) => ({ hit }))), ...known.shades.flatMap((shade) => versesOfPlaces(shade.places).map((hit) => ({ hit, group: shade.says })))]);

  // The verses like his words, shown before the search was widened, do not go away: they stand last.
  // To a question they are no answer: they have its «где» and «что».
  const alike = fresh((!known.about && similar && similar !== 'pending' ? similar.hits : []).filter((hit) => inScope(hit, query.scope)).map((hit) => ({ hit })));

  const nearUnread: readonly { key: string; hit: VerseAt }[] = here.filter(({ key }) => !taken.has(key) && !known.judged.has(key));
  const isNear = new Set(nearUnread.map(({ key }) => key));
  const ofSubject = known.about ? (his?.hits ?? []).filter((hit) => inScope(hit, query.scope)) : [];
  const unread = known.about ? [...nearUnread, ...ofSubject.map((hit) => ({ key: keyOf(hit), hit })).filter(({ key }) => !isNear.has(key) && !taken.has(key) && !known.judged.has(key))] : nearUnread;
  const waits = (index.loading && index.indexed < index.total) || input.wordsRead === false;
  const isReading = !waits && isWhole(index) && unread.length > 0 && !offline && (state.judging === 'asking' || (!known.judged.size && !state.judging));
  const inWords = new Map<string, number>();
  const waiting = new Map<string, number>();
  const isUnread = new Set(unread.map(({ key }) => key));
  here.forEach(({ key, words }) => {
    const at = taken.has(key) ? inWords : isUnread.has(key) ? waiting : null;
    if (at) words.forEach((word) => at.set(word, (at.get(word) ?? 0) + 1));
  });

  const circles = [{ circle: 'answers' as const, verses: answers }, { circle: 'own' as const, verses: own }, { circle: 'near' as const, verses: near }, { circle: 'thought' as const, verses: thought }, { circle: 'like' as const, verses: alike }];
  const chosen = circles.find(({ circle, verses }) => circle === input.circle && verses.length) ?? null;
  const working = pressed && !pressed.done ? pressed.by : null;
  const isBrought = pressed?.done === true && taken.size > pressed.count;
  const refused = t('bible.search.meaning.refusedTitle');
  const more = offline ? null : {
    busy: working === 'findMore', disabled: working !== null || waits || isReading,
    note: working ? null : state.more === 'refused' ? refused
      : pressed?.by === 'findMore' && !isBrought ? t(`bible.search.meaning.${state.more === 'nothing' ? 'noMore' : 'onlyWords'}`) : null,
  };
  // What a press brought stands open by its button, the latest last: folded into the circles above, sixteen verses could not be found
  // (the owner, 2026-12-26: «добавлено стихов 16, я не вижу в своих списках»).
  const readAt = new Map([...known.judged.keys()].map((key, at) => [key, at]));
  const orderOf = ({ hit }: InCircle) => readAt.get(keyOf(hit)) ?? -1;
  const isNew = ({ hit }: InCircle) => Boolean(pressed) && !pressed?.shown.has(keyOf(hit));
  const brought = (chosen ? [chosen] : circles).flatMap(({ verses }) => verses.filter(isNew)).sort((a, b) => orderOf(a) - orderOf(b));
  const newRows: ModelRow[] = brought.length ? [{ type: 'head', key: 'new-head', title: t('bible.search.meaning.newVerses', { count: brought.length }) }, ...brought.map(({ hit }) => verseRow(input, hit, matchers))] : [];
  const earlier = (verses: readonly InCircle[]) => verses.filter((verse) => !isNew(verse));
  // A word that found nothing says nothing: without its number it only puzzled (the owner, 2026-12-26: «почему они пустые?»).
  const isCounted = Boolean(found) && !waits && !isReading && !working;
  const isShown = ({ own: added, out, count }: MapWord & { count: number }) => !isCounted || added || out || count > 0;
  const rows: ModelRow[] = [
    ...(known.heard ? [{ type: 'said' as const, key: 'heard', label: t('bible.search.meaning.heard'), text: `«${known.heard}»` }] : []),
    { type: 'said', key: 'said', label: t(`bible.search.meaning.${known.about ? 'looksFor' : 'thought'}`), text: known.thought },
    {
      type: 'map', key: 'map', ready: isWhole(index), circle: chosen?.circle ?? null,
      circles: circles.filter(({ verses }) => verses.length).map(({ circle, verses }) => ({ circle, count: verses.length })), verses: taken, more,
      ideas: (found?.ideas ?? known.ideas).map(({ name, of, sense, words }) => ({ name, of, sense, words: words.map((one) => ({ ...one, shown: inWords.get(one.word) ?? 0, count: (inWords.get(one.word) ?? 0) + (waiting.get(one.word) ?? 0) })).filter(isShown) })).filter(({ words }) => words.length),
    },
  ];
  // Under the thought, not under the last verse: there it was out of sight, and the search looked finished (the owner, 2026-12-26).
  const sayBusy = (key: string, text: string) => rows.splice(rows.findIndex(({ type }) => type === 'map') + 1, 0, { type: 'more', key, text, busy: true });
  const titleOf = (circle: Circle, count: number) => circleTitle(t, circle === 'own' && like ? 'like' : circle, count);
  const headOf = (circle: Circle, count: number): ModelRow => ({ type: 'head', key: `circle-${circle}`, title: titleOf(circle, count) });
  if (pressed?.by === 'findMore') rows.push(...newRows);
  if (chosen) {
    const verses = earlier(chosen.verses);
    rows.push(...groupedRows(input, verses, limit, matchers, true));
    if (verses.length > limit) rows.push(showMoreRow(input, verses.map(({ hit }) => hit)));
  } else {
    if (meant.length) rows.push({ type: 'head', key: 'meant-head', title: t('bible.search.meaning.meant') }, ...meant.map(({ hit }) => verseRow(input, hit, matchers)));
    circles.map(({ circle, verses }) => ({ circle, verses: earlier(verses) })).filter(({ verses }) => verses.length).forEach(({ circle, verses }) => {
      rows.push(headOf(circle, verses.length), ...circleRows(input, circle, verses, matchers));
    });
  }
  if (pressed?.by === 'readMore') rows.push(...newRows);
  // One line in one place until the whole Bible is searched: with every book that came, its words were read anew, and two lines that took
  // turns, over the list and under it, threw the list up and down (the owner, 2026-12-28: «иногда что-то прыгает»).
  if (!working && waits) sayBusy('words-read', t('bible.search.meaning.walking'));
  else if (offline) {
    if (!taken.size) rows.push({ type: 'more', key: 'nothing', text: t('bible.search.meaning.nothingText') });
    if (unread.length) rows.push({ type: 'more', key: 'unread', text: t('bible.search.meaning.unread', { count: unread.length }) });
  }
  else if (!working && isReading) sayBusy('judging', t('bible.search.meaning.judging', { count: Math.min(unread.length, JUDGED_MOST) }));
  else {
    if (!taken.size && !working) rows.push({ type: 'more', key: 'nothing', text: t('bible.search.meaning.nothingText') });
    const note = working ? null : state.judging === 'refused' ? refused : pressed?.by === 'readMore' && !isBrought ? t('bible.search.meaning.noneOfRead') : null;
    const isMore = (unread.length > 0 && isWhole(index)) || working === 'readMore';
    if (isMore || note) {
      rows.push({
        type: 'readMore', key: 'read-more', busy: working === 'readMore', disabled: working !== null, note, label: t('bible.search.meaning.readMore'),
        text: working === 'readMore' ? t('bible.search.meaning.reading', { count: Math.min(unread.length, JUDGED_MOST), total: unread.length }) : t('bible.search.meaning.readMoreText', { count: unread.length }),
        run: isMore ? { kind: 'readMore', verses: unread.map(({ key }) => key) } : null,
        all: isMore ? { label: t(`bible.search.meaning.${unreadShown ? 'hideUnread' : 'showUnread'}`, { count: unread.length }), open: unreadShown > 0, run: { kind: 'unread', limit: unreadShown ? 0 : SHOWN_VERSES } } : null,
      });
    }
    if (isMore && unreadShown) {
      // Apart from the verses read: many of these say something else (the owner, 2026-12-26: «показать все 420 стихов, без проверки»).
      rows.push({ type: 'head', key: 'unread-head', title: t('bible.search.meaning.unreadHead', { count: unread.length }) }, ...unread.slice(0, unreadShown).map(({ hit }) => verseRow(input, hit, matchers)));
      if (unread.length > unreadShown) rows.push({ type: 'showMore', key: 'more-unread', title: t('bible.search.showMore', { count: Math.min(SHOWN_VERSES, unread.length - unreadShown) }), meta: t('bible.search.shownOf', { shown: unreadShown, count: unread.length }), run: { kind: 'unread', limit: unreadShown + SHOWN_VERSES, next: keyOf(unread[unreadShown].hit) } });
    }
  }
  const inSight = inSections(chosen
    ? [...inGroups(chosen.verses)].map(([group, hits]) => ({ title: (count) => (group ? `${group} · ${count}` : titleOf(chosen.circle, count)), verses: hits }))
    : [{ title: () => t('bible.search.meaning.meant'), verses: meant.map(({ hit }) => hit) }, ...circles.map(({ circle, verses }) => ({ title: (count: number) => titleOf(circle, count), verses: verses.map(({ hit }) => hit) }))]);
  const held = circles.flatMap(({ circle, verses }) => runsOf(circle, earlier(verses)).flatMap((run) => { const limit = heldFor(input, run); return limit === null ? [] : [{ circle, of: run.of, limit }]; }))[0] ?? null;
  return { ...empty, rows, held, found: inSight.verses.length && !waits ? { ...inSight, matchers } : null, offline: offline ? t('bible.search.meaning.offlineTitle') : null };
}

/** Not read for the thought, the farther ones say it less and less: so many are listed, counted and opened beside the text. */
const SHOWN_BY_DICTIONARY = 20;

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
    if (index.loading) rows.push({ type: 'more', key: 'loading', busy: true, text: t(index.wordFormsReady ? 'bible.search.loadingBooks' : 'bible.search.preparingSearch') });
    else rows.push(fix(t('bible.search.unavailableTitle'), t('bible.search.unavailableText')));
    return { ...empty, rows };
  }
  const highlightMatchers = highlightMatchersOf(query, answer.matchers);
  answer.hits.slice(0, limit).forEach((hit, position) => {
    // After the word's own verses, its kin: named, so the person sees why «светильник» is there.
    if (answer.kin && position === answer.kin.own) {
      rows.push({ type: 'head', key: 'kin-head', title: kinTitle(t, answer.kin.forms, answer.hits.length - answer.kin.own) });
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
    if (similar === 'pending' && !query.scope && coverage !== 'loading') rows.push({ type: 'more', key: 'looking', busy: true, text: t('bible.search.similar.looking') });
    // With the verses like it there, «check the spelling» is no help: they are.
    else if (like?.hits.length && !query.scope) rows.push({ type: 'more', key: 'none-exact', text: query.terms.length > 1 ? t('bible.search.similar.noneExact') : t('bible.search.similar.noWord', { word: query.terms[0] }) });
    else rows.push(coverage === 'loading' ? { type: 'more', key: 'loading', busy: true, text: t('bible.search.stillLoadingTitle', { done: index.indexed, total: index.total }) } : nothingRow(input, query, answer, coverage));
  }
  if (like?.hits.length) {
    rows.push({ type: 'head', key: 'similar-head', title: t('bible.search.similar.head', { count: like.hits.length }) });
    like.hits.forEach((hit) => rows.push(verseRow(input, hit, like.matchers)));
  }
  const shown = new Set([...answer.hits, ...(like?.hits ?? [])].map((hit) => placeKey(hit.book, hit.chapter, hit.verse)));
  const byDictionary = (input.byDictionary?.hits ?? []).filter(({ key, hit }) => !shown.has(key) && inScope(hit, query.scope)).slice(0, SHOWN_BY_DICTIONARY);
  if (byDictionary.length) {
    rows.push({ type: 'head', key: 'dictionary-head', title: t('bible.search.meaning.byDictionary', { count: byDictionary.length }) });
    byDictionary.forEach(({ hit }) => rows.push(verseRow(input, hit, input.byDictionary?.matchers ?? [])));
  }
  const beside = [...(like?.hits ?? []), ...byDictionary.map(({ hit }) => hit)];
  return {
    rows,
    found: beside.length ? { ...inSections([
      ...wordSections(t, answer),
      { title: (count) => t('bible.search.similar.head', { count }), verses: like?.hits ?? [] },
      { title: (count) => t('bible.search.meaning.byDictionary', { count }), verses: byDictionary.map(({ hit }) => hit) },
    ]), matchers: [...highlightMatchers, ...(like?.matchers ?? []), ...(byDictionary.length ? input.byDictionary?.matchers ?? [] : [])] } : null,
    widen: input.canAsk !== false && hasThought(reading) ? (input.offline ? 'offline' : 'offer') : null,
    head: answer.hits.length ? searchHead(input, query, answer, coverage, answer.hits.length + beside.length) : null,
    offline: coverage === 'saved' || coverage === 'loaded' ? offlineNote(input, query.scope, coverage) : null,
    layout: input.layoutFixed,
  };
}

/** Every verse the list has, those like the line too, or the circle chosen of a search by the thought (the owner, 2026-12-26); `hits` — those with the words of the line. */
export const versesListed = <T extends VerseAt>({ found, head }: SearchModel, hits: readonly T[]): readonly VerseAt[] => found?.verses ?? (head ? hits : []);

/** How many verses a search opens with. By the thought: of all its circles, those whose book is not on this device too, for they are told as well. */
export function opensWith(model: SearchModel, hits: readonly VerseAt[]): number {
  const map = model.rows.find((row) => row.type === 'map');
  return map?.type === 'map' ? map.verses.size : versesListed(model, hits).length;
}

export function buildSearchModel(input: ModelInput, verseTextOf: VerseTextOf): SearchModel {
  const { reading, bible, t, layoutFixed } = input;
  const empty: SearchModel = { rows: [], head: null, offline: null, layout: layoutFixed, widen: null };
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
      return input.thought && hasThought(reading) ? thoughtModel(input, reading, input.thought, empty, verseTextOf) : searchModel(input, reading, empty);
    default:
      return { ...empty, rows: placeRows(input, verseTextOf) };
  }
}
