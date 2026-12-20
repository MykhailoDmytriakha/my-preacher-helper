import { getLocalizedAbbrev } from '@/utils/bibleBooks';
import { referencesInText } from '@/utils/bibleLink';
import { bibleForLocale, BIBLES, type BibleId } from '@/utils/bibles';
import { verseWords, type BookText } from '@/utils/bibleText';
import { namesVerses, placeAsWritten } from '@/utils/passageQuote';
import { nameFrom } from '@/utils/planCut';
import { judges, phraseStands, wholeSense } from '@/utils/planGovernors';
import { wordCount, wordKey } from '@/utils/planWords';
import { passagesIn, versesHeldIn } from '@/utils/scriptureReferenceNumbering';
import { copiedPassageLine, copiedPlaceLine, DEFAULT_COPY_FORMAT, verseCopyText, type VerseForCopy } from '@/utils/verseCopy';

import citationMarks from './bibleCitationMarks.json';

import type { AppLocale } from '@/utils/appLocale';
import type { ScriptureRefShape } from '@/utils/scriptureReference';

/**
 * THE VERSES OF A PLAN ARE THE BIBLE'S OWN WORDS (owner, 2026-12-20: «ссылка и слова стиха»). A model that writes a
 * verse from memory or from the preacher's retelling writes a paraphrase: nine verses of nineteen on his own plan. So
 * the model only NAMES a place and the part of it to show; this module finds the place among those the thoughts name,
 * finds that part in the app's Bible, and writes both the way «Копировать» does (`utils/verseCopy.ts`). A part that is
 * not in the Bible's text is not shown — the whole place stands instead. A part never turns the verse round
 * (`wholeSense`), and its label names the verses that are shown.
 */
export type PlanPlace = {
  /** As the model must name it: «Ис 6:8»; a place of another Bible carries its mark, or «Пс 22:1» of two Bibles would be one. */
  label: string;
  /** As the plan writes it, before any mark: «Ис 6:8». */
  name: string;
  reference: ScriptureRefShape & { bible: BibleId };
  /** Its verses with their words; empty for a whole chapter, or when the book could not be read. */
  verses: VerseForCopy[];
};

type FetchText = (book: string, bible: BibleId) => Promise<BookText>;

/** A place longer than this with no part named is written as a reference: a page of verses is not a glance. */
const WHOLE_PLACE_VERSES = 4;

const bookOf = ({ book, bible }: PlanPlace['reference']): string => getLocalizedAbbrev(book, BIBLES[bible].language);
const nameOf = (reference: PlanPlace['reference']): string =>
  passagesIn(reference, reference.bible).map((passage) => copiedPassageLine(passage, { book: bookOf(reference) }, reference.bible, reference.book)).join('; ');
const named = (written: PlanPlace['reference'], language: AppLocale): Omit<PlanPlace, 'verses'> => {
  const reference = placeAsWritten(written);
  const name = nameOf(reference);
  return { name, reference, label: reference.bible === bibleForLocale(language) ? name : `${name} (${citationMarks[reference.bible][0]})` };
};

async function readPlace(written: PlanPlace['reference'], language: AppLocale, fetchText: FetchText): Promise<PlanPlace> {
  const place = named(written, language);
  const { reference } = place;
  if (!namesVerses(reference)) return { ...place, verses: [] };
  const book = await fetchText(reference.book, reference.bible).catch(() => null);
  const verses = versesHeldIn(reference, reference.bible).map(({ chapter, verse }) => ({ chapter, verse, raw: book?.chapters[chapter - 1]?.[verse - 1] }));
  // A verse the text lacks would leave a hole in the quote: then the place stands alone.
  return { ...place, verses: verses.every(({ raw }) => typeof raw === 'string') ? verses.map(({ chapter, verse, raw }) => ({ chapter, verse, words: verseWords(raw as string).replace(/\s+/g, ' ').trim() })) : [] };
}

/** The places a text names, as the plan writes them, each once. */
export const placeLabelsIn = (text: string, language: AppLocale): string[] =>
  [...new Set(referencesInText(text, language, language).map(({ reference }) => named(reference, language).label))];

/** Brackets with what stands in them, a pair inside included: «(1Цар 3:5 (Огієнко))». */
const BRACKETS = /\s*\(((?:[^()]|\([^()]*\))*)\)/g;
/** «см. также» — a bracket that says more than this beside its references says something of his. */
const BRACKET_WORDS = 2;
/** Words without the references he puts in brackets: in the plan a reference has its own place. */
export const withoutPlaces = (text: string, language: AppLocale): string => text.replace(BRACKETS, (whole, inside: string) => {
  const places = referencesInText(inside, language, language);
  const rest = places.reduceRight((left, { start, end }) => left.slice(0, start) + left.slice(end), inside.replace(/\([^()]*\)/g, (mark) => ' '.repeat(mark.length)));
  return places.length && wordCount(rest) <= BRACKET_WORDS ? '' : whole;
});
/** His own words alone, by which his language is told: the name of a book or of a Bible in brackets may be of another. */
export const withoutBracketedNumbers = (text: string): string => text.replace(BRACKETS, (whole) => (/\d/.test(whole) ? '' : whole));

/** Every place the thoughts name, each once, in the order they name them, read in the Bible of the thoughts' language. */
export async function placesInThoughts(thoughts: readonly string[], language: AppLocale, fetchText: FetchText): Promise<PlanPlace[]> {
  const found = new Map<string, PlanPlace['reference']>();
  for (const { reference } of thoughts.flatMap((thought) => referencesInText(thought, language, language))) {
    const { label } = named(reference, language);
    if (!found.has(label)) found.set(label, reference);
  }
  return Promise.all([...found.values()].map((reference) => readPlace(reference, language, fetchText)));
}

const placeWords = (place: Pick<PlanPlace, 'verses'>): string => place.verses.map(({ words }) => words).join(' ');
/** Past a page of verses the model is given the place alone: the whole Sermon on the Mount is not a prompt. */
const LONGEST_READ_VERSES = 20;
/** The words of a place as the model is shown them; none for a place it can only name. */
export const wordsToRead = (place: PlanPlace): string => (place.verses.length <= LONGEST_READ_VERSES ? placeWords(place) : '');

type Token = { key: string; start: number; end: number };
const tokens = (text: string): Token[] => Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’ʼ-][\p{L}\p{M}\p{N}]+)*/gu), (match) => ({
  key: wordKey(match[0]).replace(/[’ʼ]/g, "'"), start: match.index ?? 0, end: (match.index ?? 0) + match[0].length,
}));

/** Where the pieces of a named part stand in the text, word for word and in order: from the first piece to the last. */
function findPart(text: string, part: string): [number, number] | null {
  const own = tokens(text);
  const pieces = part.split(/…|\.{3}/).map((piece) => tokens(piece).map(({ key }) => key)).filter((piece) => piece.length);
  // One word is a mention, not a part to read.
  if (pieces.reduce((count, piece) => count + piece.length, 0) < 2) return null;
  let from = 0;
  let span: [number, number] | null = null;
  for (const piece of pieces) {
    const at = own.findIndex((_, index) => index >= from && piece.every((key, offset) => own[index + offset]?.key === key));
    if (at < 0) return null;
    from = at + piece.length;
    span = [span ? span[0] : own[at].start, own[from - 1].end];
  }
  return span;
}

const sentencesIn = (text: string): string[] => text.split(/(?<=[.!?…]["»”)]*)\s+(?=["«“„(]*\p{Lu})/u);

/** A closing quotation mark whose opening one was cut away belongs to words that are not shown. */
const withoutLoneQuote = (text: string): string => (/[«„“]/u.test(text) ? text : text.replace(/[»”]+(?=[.,;:!?]*$)/u, ''));

/** How much of a quotation must be the Bible's own words, in their order: he quotes by heart, a word off here and there. */
const QUOTED_SHARE = 0.8;
/**
 * The words of his quotation met in these words of the Bible, in one order, each at its latest place; null when too few
 * are. A denial may be neither his alone nor the Bible's alone: then he says something else with it.
 */
function metIn(own: readonly string[], his: readonly string[]): number[] | null {
  // The longest run of common words in one order, counted from the end (a table of his words against the Bible's).
  const common = Array.from({ length: his.length + 1 }, () => new Array<number>(own.length + 1).fill(0));
  for (let h = his.length - 1; h >= 0; h -= 1) for (let o = own.length - 1; o >= 0; o -= 1) {
    common[h][o] = his[h] === own[o] ? common[h + 1][o + 1] + 1 : Math.max(common[h + 1][o], common[h][o + 1]);
  }
  if (!his.length || common[0][0] / his.length < QUOTED_SHARE) return null;
  const apart: string[] = [];
  const met: number[] = [];
  let [h, o] = [0, 0];
  while (h < his.length && common[h][o] > 0) {
    if (common[h][o + 1] === common[h][o]) { if (met.length) apart.push(own[o]); o += 1; }
    else if (his[h] === own[o]) { met.push(o); h += 1; o += 1; }
    else { apart.push(his[h]); h += 1; }
  }
  return judges([...apart, ...his.slice(h)].join(' ')) ? null : met;
}

/** Where his quotation stands in the words of the Bible, from its first word to its last; null when it is not these words. */
function quotedSpan(bible: string, said: string): [number, number] | null {
  const places = tokens(bible);
  const [own, his] = [places, tokens(said)].map((list) => list.map(({ key }) => key));
  // The verse may say his words again further on: of the stretches that hold most of them the first to end is his.
  let best: number[] = [];
  own.forEach((word, at) => {
    const met = his.includes(word) ? metIn(own.slice(0, at + 1), his) : null;
    if (met && met.length > best.length) best = met;
  });
  return best.length ? [places[best[0]].start, places[best[best.length - 1]].end] : null;
}

/** Marks a clause ends at: a part read aloud begins and ends at one of them. */
const CLAUSE_MARK = /[.,;:!?…—–«»„“”"()]/u;
/** A clause that runs further than this past the part named is not completed: the model named enough to read. */
const CLAUSE_REACH_WORDS = 8;

/** «…народ усердию их» opens in the middle of «И радовался народ усердию их»: the part is stretched to whole clauses. */
function toClauses(text: string, [start, end]: [number, number], reach = CLAUSE_REACH_WORDS): [number, number] {
  let from = start;
  while (from > 0 && !CLAUSE_MARK.test(text[from - 1])) from -= 1;
  let to = end;
  while (to < text.length && !CLAUSE_MARK.test(text[to])) to += 1;
  const near = (words: string) => tokens(words).length <= reach;
  return [
    near(text.slice(from, start)) ? from + (/^\s*/u.exec(text.slice(from, start))?.[0].length ?? 0) : start,
    near(text.slice(end, to)) ? end + text.slice(end, to).trimEnd().length : end,
  ];
}

/** Whether a phrase may be taken out of the verse alone. */
const takenAlone = (text: string, span: [number, number]): boolean => phraseStands(text, toClauses(text, span, Infinity), span);

/** The verses of the place cut to the part, as far as the sense of it goes; the marks that close its last word go with it. */
function cutToPart(place: PlanPlace, part: string): VerseForCopy[] | null {
  const text = placeWords(place);
  const found = findPart(text, part);
  if (!found) return null;
  // Where the verse the part stands in begins: a question before it there is its question.
  let opens = 0;
  for (const { words } of place.verses) { if (opens + words.length >= found[0]) break; opens += words.length + 1; }
  const span = wholeSense(text, toClauses(text, found), opens);
  const start = span[0] - (/[^\s\p{L}\p{M}\p{N}]*$/u.exec(text.slice(0, span[0]))?.[0].length ?? 0);
  const end = span[1] + (/^[^\s\p{L}\p{M}\p{N}]*/u.exec(text.slice(span[1]))?.[0].length ?? 0);
  let offset = 0;
  return place.verses.flatMap((verse) => {
    const [from, to] = [offset, offset + verse.words.length];
    offset = to + 1;
    if (to <= start || from >= end) return [];
    const [cutFrom, cutTo] = [Math.max(0, start - from), Math.min(verse.words.length, end - from)];
    return [{ ...verse, words: withoutLoneQuote(verse.words.slice(cutFrom, cutTo)), cutStart: cutFrom > 0, cutEnd: cutTo < verse.words.length }];
  });
}

/**
 * Finds the places a model names and writes them as verses. Built once for an answer, then every call is immediate.
 * `markOf` names the Bible of a place the sermon's own language would not open: «1Цар 3:5» is 1 Kings in Ukrainian and
 * 1 Samuel in Russian, and the screen reads the plan by the language of the sermon.
 */
export function planVerseWriter(places: readonly PlanPlace[], language: AppLocale, markOf: (bible: BibleId) => string | undefined = () => undefined) {
  const byLabel = new Map(places.map((place) => [place.label, place]));

  /** The place named: one of the list, or a piece of one («Евр 6:12» of «Евр 6:10–12»); any other is not his. */
  function find(written: string): PlanPlace | null {
    const listed = byLabel.get(written.trim());
    if (listed) return listed;
    const [read] = referencesInText(written.trim(), language, language);
    if (!read || read.start > 0) return null;
    const piece = named(read.reference, language);
    const { reference } = piece;
    const same = byLabel.get(piece.label);
    if (same) return same;
    const held = versesHeldIn(reference, reference.bible);
    for (const place of places) {
      if (place.reference.book !== reference.book || place.reference.bible !== reference.bible || !namesVerses(reference)) continue;
      const verses = held.map((at) => place.verses.find((verse) => verse.chapter === at.chapter && verse.verse === at.verse));
      if (verses.length && verses.every(Boolean)) return { ...piece, verses: verses as VerseForCopy[] };
    }
    return null;
  }

  const marked = (name: string, { reference }: PlanPlace): string => {
    const mark = markOf(reference.bible);
    return mark ? `${name} (${mark})` : name;
  };
  const shownPlace = (place: PlanPlace): string => marked(place.name, place);
  /** The verses the plan shows of a place: the part named, else the whole of a short one, else none. */
  const shownVerses = (place: PlanPlace, part: string | null): VerseForCopy[] => {
    const cut = part ? cutToPart(place, part) : null;
    return [cut, place.verses].find((verses) => verses?.length && verses.length <= WHOLE_PLACE_VERSES) ?? [];
  };
  /** Whether a run of words stands there letter for letter. */
  const holds = (verses: readonly VerseForCopy[], words: string): boolean => {
    const [own, his] = [placeWords({ verses: [...verses] }), words].map((text) => ` ${tokens(text).map(({ key }) => key).join(' ')} `);
    return his.trim().length > 0 && own.includes(his);
  };

  return {
    /** The place as the plan shows it. */
    shown: (written: string): string => { const place = find(written); return place ? shownPlace(place) : written; },
    /** Whether his quotation stands in the words the plan prints of the place: only then it need not be said twice. */
    reads: (written: string, part: string | null, words: string): boolean => { const place = find(written); return place !== null && quotedSpan(placeWords({ verses: shownVerses(place, part) }), words) !== null; },
    /**
     * The part of a place to print where he quotes it himself: the answer's part widened to his words, or his words in its
     * stead when it chose others; `his` says that the part already holds a quotation of his. It stays as it is where the
     * place stands whole anyway, or would grow past what the plan prints.
     */
    partWith(written: string, part: string | null, quotation: string, his: boolean): string | null {
      const place = find(written);
      if (!place?.verses.length) return part;
      const text = placeWords(place);
      const named = part ? findPart(text, part) : null;
      const said = quotedSpan(text, quotation);
      if (!said || (!named && place.verses.length <= WHOLE_PLACE_VERSES)) return part;
      const meet = named && said[0] < named[1] && named[0] < said[1];
      const span = !named || (!meet && !his) ? said : meet ? [Math.min(said[0], named[0]), Math.max(said[1], named[1])] : named;
      const words = text.slice(...span as [number, number]);
      return (cutToPart(place, words)?.length ?? Infinity) <= WHOLE_PLACE_VERSES ? words : part;
    },
    /** Whether these very words are on the page beside the place. */
    shows: (written: string, part: string | null, words: string): boolean => { const place = find(written); return place !== null && holds(shownVerses(place, part), words); },
    /** Short enough to stand whole, with all its words. */
    readWhole: (written: string): boolean => { const count = find(written)?.verses.length ?? 0; return count > 0 && count <= WHOLE_PLACE_VERSES; },
    /** The place by its name in the list, however the answer writes it; null when the thoughts do not name it. */
    place: (written: string): string | null => find(written)?.label ?? null,
    /**
     * «Ис 6:8: "…вот я, пошли меня."» — the place with its words; the place alone when its words are not at hand. A label
     * promises the words of its verses, so where only some of his verses are shown it names those, and his own place
     * follows: «Мф 25:40: "…" (Мф 25:31–46)».
     */
    quote(written: string, part: string | null): string | null {
      const place = find(written);
      if (!place) return null;
      const verses = shownVerses(place, part);
      if (!verses.length) return shownPlace(place);
      const all = verses.length === place.verses.length;
      const line = all ? shownPlace(place) : marked(copiedPlaceLine(verses, { book: bookOf(place.reference) }), place);
      return `${verseCopyText(verses, DEFAULT_COPY_FORMAT, { book: place.name }, undefined, line)}${all ? '' : ` (${shownPlace(place)})`}`;
    },
    /** The sentences of a place, for a name made of its words. */
    sentences: (written: string): string[] => { const place = find(written); return place ? sentencesIn(placeWords(place)) : []; },
    /** A clause of the part shown that can stand alone as a name: «Не можете служить Богу и маммоне». */
    clause(written: string, part: string | null, { least, most }: { least: number; most: number }): string | null {
      const place = find(written);
      const text = place ? placeWords(place) : '';
      const [from, to] = (part && findPart(text, part)) || [0, 0];
      const clauses = (text.slice(from, to).match(/[^.,;:!?…—–«»„“”"()]+/gu) ?? []).filter((clause) => wordCount(clause) >= least && wordCount(clause) <= most);
      const named = clauses.flatMap((clause) => sentencesIn(text).flatMap((sentence) => nameFrom(sentence, clause.trim(), most, true) ?? []));
      return named.sort((a, b) => b.length - a.length)[0] ?? null;
    },
    /** The part in the Bible's own letters; null when the place does not say it, or says it only together with more. */
    phrase(written: string, part: string | null): string | null {
      const place = part ? find(written) : null;
      const text = place ? placeWords(place) : '';
      const span = part ? findPart(text, part) : null;
      return span && takenAlone(text, span) ? text.slice(...span) : null;
    },
    /** The longest run of the place's words that stands in his own text too, when it is a phrase and not the whole verse. */
    sharedPhrase(written: string, said: readonly string[], { least, most }: { least: number; most: number }): string | null {
      const place = find(written);
      if (!place) return null;
      const text = placeWords(place);
      const own = tokens(text);
      const his = said.map((sentence) => ` ${tokens(sentence).map(({ key }) => key).join(' ')} `);
      // The weightiest run, by its letters: «верою и долготерпением» over «во имя Его».
      let best: [number, number] | null = null;
      for (let from = 0; from + least <= own.length; from += 1) {
        let to = from + least - 1;
        while (to < own.length && his.some((sentence) => sentence.includes(` ${own.slice(from, to + 1).map(({ key }) => key).join(' ')} `))) to += 1;
        if (to - from < least) continue;
        const span: [number, number] = [own[from].start, own[to - 1].end];
        if (!takenAlone(text, span)) continue;
        if (!best || span[1] - span[0] > best[1] - best[0]) best = span;
      }
      const phrase = best && text.slice(best[0], best[1]);
      return phrase && tokens(phrase).length <= most ? phrase : null;
    },
  };
}
export type PlanVerseWriter = ReturnType<typeof planVerseWriter>;
