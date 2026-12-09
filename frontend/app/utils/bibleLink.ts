import { textLanguage, type AppLocale } from '@/utils/appLocale';
import { getBookById } from '@/utils/bibleBooks';
import { bibleForCitationMark, BIBLES } from '@/utils/bibles';
import { bookSlug } from '@/utils/bibleText';
import { verseEndChapter, referenceBibleFor, sameScriptureReference, withStoredBible } from '@/utils/scriptureReferenceNumbering';
import { bookNameLanguages, exactBook, MAX_REFERENCE_BOOK_WORDS, parseReferenceText } from '@/utils/scriptureReferenceParser';
import { normalizeScriptureDashes, SCRIPTURE_RANGE_DASHES, startsWithSeparatedBookNumber } from '@/utils/scriptureReferenceSyntax';
import { chapterCount, verseCount } from '@/utils/versification';

import type { BibleId } from '@/utils/bibles';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

/**
 * A SCRIPTURE REFERENCE AS A PLACE TO OPEN — the one door from any screen into the Bible.
 *
 * `/bible?book=romans&at=16:21&to=21&tr=rst&from=/studies/abc`
 * - `at`   — the verse the book opens at; a single whole chapter opens at its heading and marks nothing;
 * - `to`   — the last verse of the passage, with its chapter when different: `at`…`to` are lit on arrival;
 * - `tr`   — the Bible the numbers are in; the reader finds the place in the Bible it reads
 *            (`utils/versification`), so a screen never renumbers a reference itself;
 * - `visit` — the Bible the quoted words came from, used for this arrival;
 * - `from` — the screen the reference was tapped on: the reader's way back.
 *
 * Screens build the address here and the Bible page reads it here; neither spells the query.
 */

/**
 * A path inside the app, or nothing: a way back never leads off the app. Judged the way the router
 * will read it — as a URL against this origin: a browser drops tabs and newlines and takes a
 * backslash for a slash, so "/\t/evil.example" and "/\\evil.example" lead to another host while
 * starting with one slash. What is given back is the normalized path, and it must still start with
 * one slash: "/a/..//evil.example" normalizes to "//evil.example", another host again.
 */
export function wayBackPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/')) return null;
  const origin = 'https://app.invalid';
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.pathname.startsWith('//')) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** What the way back leads to, by the screen's address — the reader names it. */
export type WayBackKind = 'note' | 'notes' | 'analysis' | 'plan' | 'sermon' | 'group' | 'order' | 'page';

export function wayBackKind(path: string): WayBackKind {
  if (/^\/studies\/[^/?#]+/.test(path)) return 'note';
  // An analysis open over Studies' list (`analysis=`), left by its door to the passage: the way back is to it.
  if (/^\/studies\?(?:[^#]*&)?analysis=[^&#]/.test(path)) return 'analysis';
  if (/^\/studies(?:[/?#]|$)/.test(path)) return 'notes';
  if (/^\/sermons\/[^/?#]+\/plan(?:[/?#]|$)/.test(path)) return 'plan';
  if (/^\/sermons\//.test(path)) return 'sermon';
  if (/^\/groups\//.test(path)) return 'group';
  if (/^\/care\/orders\//.test(path)) return 'order';
  return 'page';
}

/** A URL endpoint: old same-chapter `21`, or an explicit `53:12`. */
export function parsePassageEndpoint(value: string | null | undefined): { chapter?: number; verse: number } | null {
  const match = /^(?:(\d{1,3}):)?(\d{1,3})$/.exec(value ?? '');
  if (!match || Number(match[2]) <= 0 || (match[1] !== undefined && Number(match[1]) <= 0)) return null;
  return { ...(match[1] !== undefined ? { chapter: Number(match[1]) } : {}), verse: Number(match[2]) };
}

/** The last verse, retaining the original numeric caller contract. */
export function parsePassageEnd(value: string | null | undefined): number | null {
  return parsePassageEndpoint(value)?.verse ?? null;
}

/**
 * A reference typed as one line — "Ин 3:16", "Пс 22", "Иуд 3" — numbered in `bible`, or null when
 * it names no book. The number after a book of one chapter is its verse: "Иуд 3" is Jude 1:3.
 * Whether the chapter and verse exist is the reader's check.
 */
export function referenceFromText(raw: string, bible: BibleId): (ScriptureRefShape & { bible: BibleId }) | null {
  // Digits alone are no reference: the parser would take "3" for the start of "3 John".
  if (!/\p{L}/u.test(raw)) return null;
  // Read in the language of its Bible: "1Цар" is 1 Samuel in the Synodal, 1 Kings in Ohienko.
  const parsed = parseReferenceText(raw.trim(), { locale: BIBLES[bible].language });
  const book = parsed ? getBookById(parsed.book) : undefined;
  if (!parsed || !book) return null;
  const place = parsed.chapter && !parsed.fromVerse && chapterCount(bible, book.id) === 1
    ? { chapter: 1, fromVerse: parsed.chapter, toVerse: parsed.toChapter }
    : { chapter: parsed.chapter, toChapter: parsed.toChapter, fromVerse: parsed.fromVerse, toVerse: parsed.toVerse, endChapter: parsed.endChapter };
  // Only the numbers it has: a reference may be kept as it is read, and a store refuses an empty field.
  const numbers = Object.fromEntries(Object.entries(place).filter(([, value]) => value !== undefined)) as Partial<typeof place>;
  return { bible, book: book.id, ...numbers };
}

export type BibleLinkOptions = {
  /** The interface language: the Bible a reference that names none was typed in. */
  locale: AppLocale;
  /** Explicitly open the translation that owns word-level marks, rather than renumbering a reference. */
  readingBible?: BibleId;
  /** Open a copied quote in its source Bible for this visit, without changing the reading preference. */
  visitBible?: BibleId;
  /**
   * The language of the text a typed reference stands in (`textLanguage`), when its letters say it:
   * it decides a book Russian and Ukrainian write alike ("1Цар"), before the interface does.
   */
  written?: AppLocale | null;
  /** The screen the reference is on, for the way back. */
  from?: string;
};

/** The address that opens a stored reference in the Bible, or null when its book is unknown. */
export function bibleHref(ref: ScriptureRefShape, { locale, from, readingBible, visitBible }: BibleLinkOptions): string | null {
  if (!getBookById(ref.book)) return null;
  // A reference written before Bibles were kept is read as the interface typed it then.
  const stored = ref.bible ? ref : withStoredBible(ref, locale);
  const query = new URLSearchParams({ book: bookSlug(stored.book) });
  if (stored.chapter) {
    const bible = stored.bible ?? referenceBibleFor(locale);
    query.set('at', `${stored.chapter}:${stored.fromVerse ?? 1}`);
    // A verse wins over a leftover chapter range, as when the reference is printed.
    if (stored.fromVerse) {
      const ending = verseEndChapter(stored);
      const crossChapter = ending !== undefined && ending > stored.chapter;
      const last = stored.toVerse !== undefined && (crossChapter || stored.toVerse >= stored.fromVerse) ? stored.toVerse : stored.fromVerse;
      query.set('to', crossChapter ? `${ending}:${last}` : String(last));
    } else if (stored.toChapter !== undefined) {
      const ending = Math.min(stored.toChapter, chapterCount(bible, stored.book));
      if (ending > stored.chapter) query.set('to', `${ending}:${verseCount(bible, stored.book, ending)}`);
    }
    query.set('tr', bible);
  }
  if (readingBible) query.set('read', readingBible);
  if (visitBible) query.set('visit', visitBible);
  const back = wayBackPath(from);
  if (back) query.set('from', back);
  return `/bible?${query.toString()}`;
}

/**
 * THE LANGUAGE A TYPED REFERENCE IS WRITTEN IN, and so its Bible (the owner, 2026-10-20): its book's
 * name says it when one language alone writes the book so — "Ps" English, "Иоил" Russian, "Йоїл"
 * Ukrainian. Where Russian and Ukrainian write it alike ("Пс", "1Цар" — 1 Samuel in Russian, 1 Kings in
 * Ukrainian) the words of the document it stands in decide (`written`; "the document's words decide",
 * the owner on the case canvas), and then the interface. A Russian sermon read under
 * an English interface keeps its "Пс 22:1" the Shepherd's psalm, Ps 23:1 of the King James.
 */
function writtenLanguage(name: string, locale: AppLocale, written?: AppLocale | null): AppLocale {
  const known = bookNameLanguages(name);
  if (known.length === 1) return known[0];
  // A spelling the book table does not hold ("Псал", "Иоанн") still has its alphabet.
  const languages: AppLocale[] = known.length ? known : /\p{Script=Cyrillic}/u.test(name) ? ['ru', 'uk'] : ['en'];
  const fits = (each: AppLocale | null | undefined): each is AppLocale => !!each && languages.includes(each);
  return [written, locale].find(fits) ?? languages[0];
}

/** A reference's book name: the words before its numbers. */
const bookNameIn = (raw: string): string => {
  const numbers = NUMBERS_AFTER_BOOK.exec(raw);
  return (numbers ? raw.slice(0, numbers.index) : raw).trim();
};

/** Typed text read in the Bible it was written in; a dash between verses may be typed long ("9–10"). */
const typedReference = (raw: string, locale: AppLocale, written?: AppLocale | null) => {
  const text = normalizeScriptureDashes(raw);
  return referenceFromText(text, referenceBibleFor(writtenLanguage(bookNameIn(text), locale, written)));
};

/** Typed text as a reader of the interface takes its letters: in their own language and Bible. */
const readersReading = (raw: string, locale: AppLocale) => referenceFromText(normalizeScriptureDashes(raw), referenceBibleFor(locale));

/**
 * The Bible a typed reference was written in, where a reader of the interface, taking its letters in
 * their own language and Bible, would land elsewhere — a Synodal "Пс 22:1" for an English reader
 * (Ps 23:1 there), a Ukrainian "1Цар 3:5" for a Russian one (3 Kings there); else nothing. The screen
 * marks the reference with it (`WrittenInMark`).
 */
export function writtenInFor(raw: string, reference: ScriptureRefShape & { bible: BibleId }, locale: AppLocale): BibleId | undefined {
  const asRead = readersReading(raw, locale);
  return !asRead || !namesAPlace(asRead) || !sameScriptureReference(asRead, reference) ? reference.bible : undefined;
}

/** An entire field naming one passage can be replaced as a unit. Quotes and lists cannot. */
export function isStandaloneScriptureReference(value: string): boolean {
  const text = value.trim().replace(/\.$/, '');
  if (!text || text.length > 128 || /[,;\r\n]/.test(text)) return false;
  const written = textLanguage(text);
  return (['en', 'ru', 'uk'] as const).some(locale => {
    if (!isReferenceShaped(text, locale, written)) return false;
    const reference = typedReference(text, locale, written);
    return reference !== null && namesAPlace(reference)
      && (reference.toChapter === undefined || reference.toChapter >= (reference.chapter ?? 0));
  });
}

/**
 * A reference kept as typed text — a block's passage, one typed into a note's field — read in the Bible
 * it was written in: its book's name, then the document's words (`written`), then the interface. Null
 * when it is not one.
 */
export function referenceFromTyped(raw: string, options: Pick<BibleLinkOptions, 'locale' | 'written'>) {
  return typedReference(raw, options.locale, options.written ?? textLanguage(raw));
}

/** The address for a reference kept as typed text, in the Bible it was written in; null when it is not one. */
export function bibleHrefForText(raw: string, options: BibleLinkOptions): string | null {
  const ref = referenceFromTyped(raw, options);
  return ref ? bibleHref(ref, options) : null;
}

/**
 * Where a text's opening reference ends, the address it opens, the reference itself (for the verse
 * window), and its Bible where the reader needs the mark (`writtenInFor`).
 */
export type LeadingReference = {
  end: number; href: string; reference: ScriptureRefShape & { bible: BibleId }; writtenIn?: BibleId;
  /** The places of a list it opens, written without the book: "Притч. 1:23; 3:11–12" (`restOfList`). */
  rest?: Array<ReferenceInText & { href: string }>;
};

/**
 * THE REFERENCE A TEXT OPENS WITH — "Еф 1:15 — «Посему и я…»", "1 Пар. 4:9–10",
 * "Агг 1:5-14: "Посему ныне…"" — and only that: a sermon's verse names its passage first and quotes
 * it after. The longest run of its first words that reads as a reference with a chapter wins; a
 * text that does not begin with one gets nothing, and a reference inside prose is never guessed.
 */
export function leadingReference(text: string, options: BibleLinkOptions): LeadingReference | null {
  if (startsWithSeparatedBookNumber(text)) return null;
  let found: LeadingReference | null = null;
  // The sermon's words decide; the verse's own only where the screen gives none.
  const written = options.written ?? textLanguage(text);
  // A chapter range with spaced punctuation contributes three words after the book.
  for (const word of Array.from(beforeListMark(text).matchAll(/\S+/g)).slice(0, MAX_REFERENCE_BOOK_WORDS + 3)) {
    if (!/\d/.test(word[0])) continue;
    // The punctuation that ends the reference ("Агг 1:5-14:", "Еф 1:15,") is not part of it.
    const start = word.index ?? 0;
    const tokenEnd = leadingTokenEnd(text, start, word[0], options.locale, written);
    const end = start + word[0].slice(0, tokenEnd).replace(/[.,:;]+$/, '').length;
    const candidate = text.slice(0, end);
    const numericRange = /(\d[\d\s:.\-]*)$/.exec(normalizeScriptureDashes(candidate));
    if (numericRange?.[0].includes('-') && exactBook(candidate.slice(0, numericRange.index).trim(), options.locale)
      && !typedReference(candidate, options.locale, written)) return null;
    if (!isReferenceShaped(candidate, options.locale, written)) continue;
    // A chapter at least: a book named alone in prose is an ordinary word as often as a reference.
    const ref = typedReference(candidate, options.locale, written);
    if ((!ref || !namesAPlace(ref)) && normalizeScriptureDashes(candidate).includes('-')) return null;
    const href = ref?.chapter ? bibleHref(ref, options) : null;
    const writtenIn = ref ? writtenInFor(candidate, ref, options.locale) : undefined;
    if (ref && href) {
      const after = text.slice(end);
      const numbers = NUMBERS_AFTER_BOOK.exec(candidate)?.[0] ?? '';
      if (GROUPED_NUMBER_WITH_ZERO.test(numbers) || (numbers.includes(',') && !namesAPlace(ref)) || clockTime(numbers, after)) return null;
      found = { end, href, reference: ref, ...(writtenIn ? { writtenIn } : {}) };
      if (tokenEnd < word[0].length || numberedBookAfterDash(after, options.locale, written)) break;
    }
  }
  return withRestOfList(text, found, options, written);
}

/** A place a text names, with the address it opens in the Bible. */
export type LinkedReference = ReferenceInText & { href: string };

/**
 * EVERY PLACE A SERMON'S VERSE NAMES, in order, each with its address. "Евр 9:27: "…";\n1Кор 15:53: "…""
 * names two and both are links (the owner, 2026-12-01: «Текст не подсвечивается для открытия в библии» —
 * the verse linked its opening alone, and a second passage on its own line stayed words). The opening and
 * the list it starts are read as `leadingReference` reads them; the words after them as a plan's text is
 * read (`referencesInText`), so the verse links what every other text of the sermon links.
 */
export function verseReferences(text: string, options: BibleLinkOptions): LinkedReference[] {
  const opening = leadingReference(text, options);
  const places: ReferenceInText[] = opening ? [
    { start: 0, end: opening.end, raw: text.slice(0, opening.end), reference: opening.reference,
      ...(opening.writtenIn ? { writtenIn: opening.writtenIn } : {}) },
    ...(opening.rest ?? []),
  ] : [];
  const after = places.length ? places[places.length - 1].end : 0;
  places.push(...unmarkedReferencesInText(text, options.locale, options.written).filter(found => found.start >= after));
  return applyCitationMarks(text, places).flatMap(found => {
    const href = bibleHref(found.reference, { ...options, visitBible: found.citationBible ?? options.visitBible });
    return href ? [{ ...found, href }] : [];
  });
}

/**
 * A text up to its first list mark — a semicolon after a number, or a comma after a verse: a list's
 * first place ends there. "Притч. 29:15, 17" is 29:15 and 29:17 (`restOfList`), never 29:15–17; a comma
 * right after a chapter is the older way to write its verse ("Ин 3,16") and stays the parser's.
 */
function beforeListMark(text: string): string {
  const mark = /(?:[:.]\d+|(?<=\d),[1-9]\d{0,2})(?:\s*-\s*\d+(?:[:.]\d+)?)?(?=\s*,)|\d(?=\s*;)/u.exec(normalizeScriptureDashes(text));
  return mark ? text.slice(0, mark.index + mark[0].length) : text;
}

/** The opening with the places of the list it starts, each with its address: "Притч. 1:23; 3:11–12". */
function withRestOfList(text: string, opening: LeadingReference | null, options: BibleLinkOptions, written: AppLocale | null): LeadingReference | null {
  if (!opening) return null;
  const raw = text.slice(0, opening.end);
  const first: ReferenceInText = { start: 0, end: opening.end, raw, reference: opening.reference };
  const rest = restOfList(text, first, bookNameIn(normalizeScriptureDashes(raw)), options.locale, written).flatMap(each => {
    const href = bibleHref(each.reference, options);
    return href ? [{ ...each, href }] : [];
  });
  return rest.length ? { ...opening, rest } : opening;
}

/**
 * A reference found in prose: where it stands in the text, as it was written, and what it names.
 * `writtenIn` — its Bible, where a reader of the interface, taking its letters in their own language
 * and Bible, would land elsewhere: a Synodal "Пс 22:1" for an English reader (Ps 23:1 there), a
 * Ukrainian "1Цар 3:5" for a Russian one (3 Kings there). The screen marks the reference with it.
 */
export type ReferenceInText = {
  start: number; end: number; raw: string; reference: ScriptureRefShape & { bible: BibleId }; writtenIn?: BibleId;
  /** An explicit Bible mark present in the original text, so it needs no additional chip. */
  citationBible?: BibleId;
  /**
   * For a place of a list written without its book ("17" in "Притч. 29:15, 17"), the list's first
   * place, where the book is named: words that point a person to the place show that one.
   */
  listHead?: { start: number; raw: string };
};

/**
 * Whether a reference names a place its Bible has — the chapter, and the verse it starts at — so a
 * screen can offer to open it. "Рим 25" and "Рим 8:999" name nothing to open.
 */
export function namesAPlace(ref: ScriptureRefShape & { bible: BibleId }): boolean {
  const chapters = chapterCount(ref.bible, ref.book);
  if (!ref.chapter || ref.chapter > chapters) return false;
  // A verse wins over a chapter range left beside it; a range of whole chapters ends in the book.
  if (ref.fromVerse) {
    if (ref.fromVerse > verseCount(ref.bible, ref.book, ref.chapter)) return false;
    if (ref.endChapter !== undefined || ref.toVerseChapter !== undefined) {
      const ending = verseEndChapter(ref)!;
      return ending >= ref.chapter && ending <= chapters && ref.toVerse !== undefined
        && ref.toVerse > 0 && ref.toVerse <= verseCount(ref.bible, ref.book, ending)
        && (ending > ref.chapter || ref.toVerse >= ref.fromVerse);
    }
    return ref.toVerse === undefined || (ref.toVerse >= ref.fromVerse && ref.toVerse <= verseCount(ref.bible, ref.book, ref.chapter));
  }
  return ref.toChapter === undefined || ref.toChapter <= chapters;
}

/**
 * The numbers right after a book's name in prose — "13", "12:1", "12:1–2", "5-7" — and not a digit,
 * a letter or a verse more. An explicit ending chapter stays with its ending verse.
 */
const QUOTATION_OPENERS = String.raw`["'«“„‘]`;
const QUOTATION_COLON = new RegExp(String.raw`:(?=${QUOTATION_OPENERS})`, 'u');
const ADDRESS_NUMBER = String.raw`\d+(?:[:.]\d+)?`;
const RANGE_TAIL = String.raw`\s*[${SCRIPTURE_RANGE_DASHES}]\s*${ADDRESS_NUMBER}`;
const NUMBERS_IN_PROSE = new RegExp(String.raw`^\s*(${ADDRESS_NUMBER}(?:${RANGE_TAIL})?)(?![\d\p{L}_@/\\]|[:.]\d|:(?!${QUOTATION_OPENERS})\S|\.\p{L})(?!\s*[${SCRIPTURE_RANGE_DASHES}]\s*[${SCRIPTURE_RANGE_DASHES}\d:.])`, 'u');
const FIRST_ADDRESS = new RegExp(String.raw`^\s*${ADDRESS_NUMBER}`, 'u');
const NEXT_ADDRESS = new RegExp(`^${RANGE_TAIL}`, 'u');
const GROUPED_NUMBER_WITH_ZERO = /^\s*\d{1,3},0\d{2}(?!\d)/u;
/**
 * The words a whole chapter may be followed by and stay a chapter: the word "chapter" itself, or the
 * word that joins the next reference of a list. Any other word makes it prose — "Даниил 3 года",
 * "Job 2 children", "A 2 point plan" — and prose is never guessed.
 */
const STILL_A_CHAPTER = /^\s+(?:и|или|а|та|і|й|чи|and|or|глав[аеуы]?|chapters?|розділ[иу]?)(?=[\s,.;:!?)]|$)/iu;
/** The marks a reference may open with in prose: brackets, quotes, Markdown emphasis. */
const OPENING_MARKS = /^[([«"'“„*_]*/u;

/**
 * EVERY REFERENCE A TEXT NAMES — "Прочитайте Рим 12:1–2 и обсудите", "(1 Кор 13:4–7)", "Рим 13, Еф 6",
 * "Рим.12:1-2" as the app prints it — each read in the Bible it was written in (`writtenLanguage`;
 * `written` — the language of the document the text belongs to, else the text's own). A book's
 * name must read as a book all by itself and be followed only by its numbers, so prose stays prose:
 * "Иоанн пришёл 3-4 раза" names nothing; a chapter alone followed by what it counts is a count —
 * "Даниил 3 года"; and a place the book does not have is no reference.
 */
export function referencesInText(text: string, locale: AppLocale, written?: AppLocale | null): ReferenceInText[] {
  return applyCitationMarks(text, unmarkedReferencesInText(text, locale, written));
}

function unmarkedReferencesInText(text: string, locale: AppLocale, written?: AppLocale | null): ReferenceInText[] {
  // The document's words decide (`written`); the text's own only where the screen gives none.
  const language = written ?? textLanguage(text);
  // Words end at spaces and at list marks: "Рим 8:28;Еф 4:1" holds two.
  const words = Array.from(text.matchAll(/[^\s,;]+/g));
  const found: ReferenceInText[] = [];
  let after = 0;
  words.forEach((word, first) => {
    // Opening marks are not the name: "(Рим", "«Рим", "**Рим". A word opening with anything else —
    // "//John3", "@Ин3" — is an address or a handle, not a reference.
    const start = (word.index ?? 0) + (OPENING_MARKS.exec(word[0])?.[0].length ?? 0);
    if (start < after || !/[\p{L}\d]/u.test(text[start] ?? '')) return;
    // The longest name first: "1 Кор" before "1", "Песнь Песней" before "Песнь".
    for (let last = Math.min(first + 3, words.length - 1); last >= first; last -= 1) {
      const wordStart = Math.max(start, words[last].index ?? 0);
      const wordEnd = (words[last].index ?? 0) + words[last][0].length;
      // The name ends where its word ends, or where its numbers start inside it: "Рим.12:1", "Ин3:16".
      const glued = /^\d*[^\d]+?(?=\d)/u.exec(text.slice(wordStart, wordEnd));
      for (const nameEnd of [wordEnd, ...(glued ? [wordStart + glued[0].length] : [])]) {
        const reference = referenceAt(text, start, nameEnd, locale, language);
        if (!reference) continue;
        const earlier = words[Math.max(0, first - 2)].index ?? 0;
        if (reference.reference.toChapter !== undefined
          && splitsNumberedBook(text.slice(earlier, start), text.slice(start, nameEnd), locale, language)) return;
        found.push(...referenceRun(text, reference, nameEnd, locale, language));
        after = found[found.length - 1].end;
        return;
      }
    }
  });
  return found;
}

/** A copy puts its mark immediately after a single address or a same-book list. */
function applyCitationMarks(text: string, inferred: ReferenceInText[]): ReferenceInText[] {
  const marked: { start: number; end: number; references: ReferenceInText[] }[] = [];
  let previousMarkEnd = 0;
  for (const match of text.matchAll(/\(([^()\r\n]{1,32})\)/gu)) {
    const bible = bibleForCitationMark(match[1]);
    if (!bible) continue;
    const from = Math.max(previousMarkEnd, text.lastIndexOf('\n', match.index - 1) + 1, text.lastIndexOf('\r', match.index - 1) + 1);
    const prefix = text.slice(from, match.index).trimEnd();
    if (!/\d$/u.test(prefix)) continue;
    const end = from + prefix.length;
    const language = BIBLES[bible].language;
    const source = unmarkedReferencesInText(prefix, language, language);
    const last = source.at(-1);
    previousMarkEnd = match.index + match[0].length;
    if (!last || !onlyListPlaces(prefix.slice(last.end), language)) {
      // A marked place missing in its source Bible must not become a link to another book.
      const guess = inferred.findLast(found => found.start >= from && found.end <= end
        && onlyListPlaces(prefix.slice(found.end - from), language));
      if (guess) marked.push({ start: guess.listHead?.start ?? guess.start, end, references: [] });
      continue;
    }
    const start = last.listHead?.start ?? last.start;
    const references = source.filter(found => found.start >= start).map(({ start, end, raw, reference, listHead }) => ({
      start: from + start, end: from + end, raw, reference: { ...reference, bible }, citationBible: bible,
      ...(listHead ? { listHead: { ...listHead, start: from + listHead.start } } : {}),
    }));
    marked.push({ start: from + start, end, references });
  }
  if (!marked.length) return inferred;
  return [...inferred.filter(found => !marked.some(group => found.start < group.end && group.start < found.end)),
    ...marked.flatMap(group => group.references)].sort((a, b) => a.start - b.start);
}

/** Syntactic list continuations still belong to the citation when a verse number is out of bounds. */
function onlyListPlaces(tail: string, locale: AppLocale): boolean {
  let rest = tail;
  while (rest) {
    const separator = LIST_MARK.exec(rest);
    if (!separator) return false;
    const place = proseNumbers(rest.slice(separator[0].length), locale, locale);
    if (!place) return false;
    rest = rest.slice(separator[0].length + place[0].length);
  }
  return true;
}

/** A rejected «1 - John 4 - 5» also stays plain when the scanner reaches the word «John». */
function splitsNumberedBook(before: string, name: string, locale: AppLocale, written: AppLocale | null): boolean {
  const marker = /(?:^|\s)([1-4])[^\S\r\n]*\.?[^\S\r\n]*-[^\S\r\n]*$/.exec(normalizeScriptureDashes(before));
  if (!marker) return false;
  const numbered = `${marker[1]} ${name}`;
  return exactBook(numbered, locale) !== null || (written !== null && exactBook(numbered, written) !== null);
}

/** The reference whose book's name runs from `start` to `nameEnd` in the text, when it is one. */
function referenceAt(text: string, start: number, nameEnd: number, locale: AppLocale, written?: AppLocale | null): ReferenceInText | null {
  const name = text.slice(start, nameEnd);
  // A name may open with its number ("1 Кор") and holds no other; a comma ends a word, not a book.
  if (!/\p{L}/u.test(name) || /\d/.test(name.replace(/^\d+/, '')) || /[,;:]$/.test(name)) return null;
  // An unspaced comma after the first number is the older chapter/verse separator.
  const tail = text.slice(nameEnd);
  if (GROUPED_NUMBER_WITH_ZERO.test(tail)) return null;
  const numbers = proseNumbers(namedAddress(tail), locale, written);
  if (!numbers) return null;
  const end = nameEnd + numbers[0].length;
  // Read with a space where the numbers were glued on: the parser reads "Ин 3:16", not "Ин3:16".
  const spaced = `${name} ${numbers[1]}`;
  if (!isReferenceShaped(spaced, locale, written)) return null;
  const reference = typedReference(spaced, locale, written);
  if (!reference || !namesAPlace(reference)) return null;
  const rest = text.slice(end);
  if (clockTime(numbers[1], rest) || bareChapterInProse(numbers[1], rest)) return null;
  const writtenIn = writtenInFor(spaced, reference, locale);
  return { start, end, raw: text.slice(start, end), reference, ...(writtenIn ? { writtenIn } : {}) };
}

/** The mark that joins the next place of a list in the same book: "; 3:11–12", ", 17" — on the same line. */
const LIST_MARK = /^[^\S\n]*([,;])[^\S\n]*/;
/** What follows numbers on their line and names no place: a time of day, a share — "10:30 утра", "10%". */
const CLOCK_AFTER = /^[^\S\r\n]*(?:утра|дня|вечера|ночи|ранку|вечора|ночі|[ap]m|[ap]\.[^\S\r\n]*m\.?)(?!\p{L})/iu;
const PERCENT_AFTER = /^[^\S\r\n]*%/u;
const clockTime = (numbers: string, after: string): boolean => {
  const time = /^(\d{1,2})[:.,][0-5]\d$/.exec(numbers);
  return !!time && Number(time[1]) <= 23 && CLOCK_AFTER.test(after);
};
const bareChapterInProse = (numbers: string, after: string): boolean =>
  !/[:.]/.test(numbers) && /^\s+\p{L}/u.test(after) && !STILL_A_CHAPTER.test(after);
const namedAddress = (text: string): string => text.replace(/^(\s*\d+),(?=[1-9]\d{0,2}(?!\d))/u, '$1:');

const NUMBERED_BOOK_AFTER_DASH = new RegExp(
  String.raw`^([^\S\r\n]*[${SCRIPTURE_RANGE_DASHES}][^\S\r\n]*)([1-4][${SCRIPTURE_RANGE_DASHES}\p{L}\p{M}.'’ \t]*\p{L}\.?)[^\S\r\n]*(?=\d)`,
  'u',
);
const DIGIT_BEFORE_DASH = new RegExp(String.raw`\d(?=[${SCRIPTURE_RANGE_DASHES}])`, 'gu');

/** A dash before another book's address separates two places, as in «Ин 3:1—1 Кор 13:4». */
function numberedBookAfterDash(text: string, locale: AppLocale, written?: AppLocale | null): { start: number; nameEnd: number } | null {
  const second = NUMBERED_BOOK_AFTER_DASH.exec(text);
  if (!second || startsWithSeparatedBookNumber(second[2])) return null;
  if (!exactBook(second[2], locale) && (!written || !exactBook(second[2], written))) return null;
  return { start: second[1].length, nameEnd: second[1].length + second[2].length };
}

function leadingTokenEnd(text: string, start: number, token: string, locale: AppLocale, written: AppLocale | null): number {
  const beforeQuote = token.search(QUOTATION_COLON);
  const end = beforeQuote < 0 ? token.length : beforeQuote;
  for (const digit of token.slice(0, end).matchAll(DIGIT_BEFORE_DASH)) {
    const afterNumber = digit.index + 1;
    if (numberedBookAfterDash(text.slice(start + afterNumber), locale, written)) return afterNumber;
  }
  return end;
}

/** Include the next numbered book even when it starts inside the preceding text token. */
function referenceRun(text: string, first: ReferenceInText, nameEnd: number, locale: AppLocale, written: AppLocale | null): ReferenceInText[] {
  const found: ReferenceInText[] = [];
  let reference: ReferenceInText | null = first;
  while (reference) {
    found.push(reference, ...restOfList(text, reference, text.slice(reference.start, nameEnd), locale, written));
    const end = found[found.length - 1].end;
    const next = numberedBookAfterDash(text.slice(end), locale, written);
    if (!next) break;
    nameEnd = end + next.nameEnd;
    reference = referenceAt(text, end + next.start, nameEnd, locale, written);
  }
  return found;
}

function proseNumbers(text: string, locale: AppLocale, written?: AppLocale | null): RegExpExecArray | null {
  const first = FIRST_ADDRESS.exec(text)?.[0];
  if (!first) return null;
  const afterFirst = text.slice(first.length);
  if (numberedBookAfterDash(afterFirst, locale, written)) return NUMBERS_IN_PROSE.exec(first);
  const second = NEXT_ADDRESS.exec(afterFirst)?.[0];
  const rangeEnd = first.length + (second?.length ?? 0);
  return NUMBERS_IN_PROSE.exec(second && numberedBookAfterDash(text.slice(rangeEnd), locale, written) ? text.slice(0, rangeEnd) : text);
}

/**
 * THE REST OF A LIST IN ONE BOOK — "Притч. 1:23; 3:11–12; 29:15, 17": a place written without its book
 * belongs to the book named before it. After a semicolon the numbers are a chapter of that book (and
 * its verses); after a comma that follows a verse they are a verse of the same chapter ("29:15, 17")
 * or a chapter and verse ("Ин 3:16, 5:24"). A comma after a whole chapter ends the list — "Рим 13, 15"
 * is Romans 13:15 in the older way of writing — and so do a number followed by what it counts
 * ("Ин 3:16, 3 раза") and a place the book does not have.
 */
function restOfList(text: string, first: ReferenceInText, name: string, locale: AppLocale, written?: AppLocale | null): ReferenceInText[] {
  const rest: ReferenceInText[] = [];
  let previous = first;
  for (;;) {
    const mark = LIST_MARK.exec(text.slice(previous.end));
    if (!mark) return rest;
    const from = previous.end + mark[0].length;
    const numbers = proseNumbers(text.slice(from), locale, written);
    // A list is written on one line: "Ин 3:16;" and a numbered point under it are two things.
    if (!numbers || numbers[0].includes('\n')) return rest;
    const end = from + numbers[0].length;
    const chapterWritten = /[:.]/.test(numbers[1]);
    const after = text.slice(end);
    if (CLOCK_AFTER.test(after) || PERCENT_AFTER.test(after) || bareChapterInProse(numbers[1], after)) return rest;
    let place = numbers[1];
    if (mark[1] === ',' && !chapterWritten) {
      if (previous.reference.fromVerse === undefined) return rest;
      place = `${verseEndChapter(previous.reference)}:${numbers[1]}`;
    }
    const spaced = `${name} ${place}`;
    const reference = typedReference(spaced, locale, written);
    if (!reference || !namesAPlace(reference)) return rest;
    const start = end - numbers[1].length;
    const writtenIn = writtenInFor(spaced, reference, locale);
    const listHead = { start: first.start, raw: first.raw };
    previous = { start, end, raw: text.slice(start, end), reference, listHead, ...(writtenIn ? { writtenIn } : {}) };
    rest.push(previous);
  }
}

/** Chapter and verse as written after a book: "3", "3:16", "4:9-10", "3:16-4:2", "22:1, 3-5". */
const NUMBERS_AFTER_BOOK = /(\d+(?:[:.]\d+)?(?:\s*-\s*\d+(?:[:.]\d+)?)?(?:\s*,\s*\d+(?:\s*-\s*\d+)?)*)$/u;

/**
 * Text that is a book's name and then only its numbers. The reference parser is generous on
 * purpose — a person typing into a reference field drops words and it reads past them — but in
 * prose that generosity makes "Иоанн пришёл 3-4 раза" John 3–4 and "Ин 3:16 2 ученика" a longer
 * reference. Here the name must read as a book all by itself, with nothing after it but numbers — in the
 * interface's language or the document's own («Пр. 3:5» in a Ukrainian text read under a Russian interface).
 */
function isReferenceShaped(candidate: string, locale: AppLocale, written?: AppLocale | null): boolean {
  const normalized = normalizeScriptureDashes(candidate);
  const numbers = NUMBERS_AFTER_BOOK.exec(normalized);
  if (!numbers) return false;
  const name = normalized.slice(0, numbers.index).trim();
  return /\p{L}/u.test(name) && (exactBook(name, locale) !== null || (!!written && exactBook(name, written) !== null));
}
