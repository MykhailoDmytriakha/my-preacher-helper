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
 * the model only NAMES a place and its key phrases; this module finds the place among those the thoughts name, finds
 * each phrase in the app's Bible, and writes them the way «Копировать» does (`utils/verseCopy.ts`), joined by «…» where
 * words are left out (owner, 2026-12-20: «мне нужны ключевые фразы из этого стиха … для конспекта этого должно быть
 * достаточно»). A phrase that is not the Bible's words gives way to the shortest piece of the verse around it. No phrase
 * turns the verse round (`wholeSense`), a short place is read whole, and the label names the verses that are shown.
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
function metIn(own: readonly string[], his: readonly string[], share = QUOTED_SHARE): number[] | null {
  // The longest run of common words in one order, counted from the end (a table of his words against the Bible's).
  const common = Array.from({ length: his.length + 1 }, () => new Array<number>(own.length + 1).fill(0));
  for (let h = his.length - 1; h >= 0; h -= 1) for (let o = own.length - 1; o >= 0; o -= 1) {
    common[h][o] = his[h] === own[o] ? common[h + 1][o + 1] + 1 : Math.max(common[h + 1][o], common[h][o + 1]);
  }
  if (!his.length || !common[0][0] || common[0][0] / his.length < share) return null;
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

/** A place of no more words than this is read whole: it is one line of his printed plan, a «…» would save nothing. */
const SHORT_PLACE_WORDS = 6;
/** Words left out between two phrases, at most, that are read anyway: a «…» for one word only breaks the verse. */
const GAP_WORDS = 1;
/** How many of the words that mean something in a phrase not quite the Bible's must stand in one sentence of it to say where it is. */
const NEAR_SHARE = 0.5;
const MEANS = (key: string): boolean => key.length >= 4;

/**
 * Where a key phrase stands: letter for letter, at or after `from` where it can; else the stretch of one sentence that
 * holds most of its words that mean something, in order — the model wrote it from memory, the verse says it so.
 */
function phraseSpan(text: string, phrase: string, from: number): [number, number] | null {
  const own = tokens(text);
  const keys = tokens(phrase).map(({ key }) => key);
  const exact = (at: number) => keys.every((key, offset) => own[at + offset]?.key === key);
  const at = [...own.keys()].filter(exact).sort((a, b) => Number(own[a].start < from) - Number(own[b].start < from) || a - b)[0];
  if (at !== undefined) return [own[at].start, own[at + keys.length - 1].end];
  const meant = keys.filter(MEANS);
  let best: Token[] = [];
  let opened = 0;
  for (const sentence of sentencesIn(text)) {
    const start = text.indexOf(sentence, opened);
    opened = start + sentence.length;
    const words = own.filter((word) => word.start >= start && word.end <= opened && MEANS(word.key));
    const met = metIn(words.map(({ key }) => key), meant, 0);
    if (met && met.length > best.length) best = met.map((index) => words[index]);
  }
  return best.length >= 2 && best.length >= meant.length * NEAR_SHARE ? [best[0].start, best[best.length - 1].end] : null;
}

/** Marks a clause ends at: a part read aloud begins and ends at one of them. */
const CLAUSE_MARK = /[.,;:!?…—–«»„“”"()]/u;
/** The whole clauses a phrase stands in: «народ усердию их» stands in «И радовался народ усердию их». */
function clausesAround(text: string, [start, end]: [number, number]): [number, number] {
  let from = start;
  while (from > 0 && !CLAUSE_MARK.test(text[from - 1])) from -= 1;
  let to = end;
  while (to < text.length && !CLAUSE_MARK.test(text[to])) to += 1;
  return [from + (/^\s*/u.exec(text.slice(from, start))?.[0].length ?? 0), end + text.slice(end, to).trimEnd().length];
}

/** A phrase is completed by no more words than these: at its beginning, where the verb may stand, and at its end. */
const COMPLETED_BY = { before: 2, after: 1 };
/** «…народ усердию их» lost its verb by one word: «И радовался народ усердию их»; «…начальника и совершителя веры Иисуса». */
function completed(text: string, span: [number, number]): [number, number] {
  const [from, to] = clausesAround(text, span);
  const [before, after] = [text.slice(from, span[0]), text.slice(span[1], to)];
  // «…что он имеет великую ревность» opens on «он»; only the beginning of the place itself keeps its «И».
  const joins = from === 0 ? 0 : /^(?:(?:и|но|а|ибо|итак|или|да|потому|что|чтобы|дабы|й|та|але|бо|отже|що|щоб|and|but|for|or|then|that)\s+)*/iu.exec(before)?.[0].length ?? 0;
  return [
    tokens(before.slice(joins)).length > COMPLETED_BY.before || (from > 0 && !tokens(before.slice(joins)).length) ? span[0] : from + joins,
    tokens(after).length <= COMPLETED_BY.after ? to : span[1],
  ];
}

/** Whether a phrase may be taken out of the verse alone. */
const takenAlone = (text: string, span: [number, number]): boolean => phraseStands(text, clausesAround(text, span), span);

/**
 * The verses of the place cut to its KEY WORDS (owner, 2026-12-21: «мне не нужны полные тексты, целые стихи, мне нужны
 * только выжимки ключевых слов»): «…не хотел идти … придет, когда ему будет удобно». They stand as they were named and
 * grow only by what would turn them round were it left out (`wholeSense`). The marks that close a phrase go with it.
 */
function cutToPart(place: PlanPlace, part: string): VerseForCopy[] | null {
  const text = placeWords(place);
  // One word is a mention, not a phrase to read.
  const phrases = part.split(/…|\.{3}/).filter((phrase) => tokens(phrase).length >= 2);
  const found: [number, number][] = [];
  for (const phrase of phrases) {
    const span = phraseSpan(text, phrase, found[found.length - 1]?.[1] ?? 0);
    if (span && !found.some(([a, b]) => span[0] < b && a < span[1])) found.push(span);
  }
  if (!found.length) return null;
  const starts = place.verses.reduce<number[]>((all, _, at) => [...all, at ? all[at - 1] + place.verses[at - 1].words.length + 1 : 0], []);
  // A question before the phrase in its own verse is its question.
  const verseOf = (at: number) => starts.filter((start) => start <= at).pop() ?? 0;
  const widened = found.map((span) => wholeSense(text, completed(text, span), verseOf(span[0]), found.filter((other) => other !== span)))
    .map(([start, end]): [number, number] => [start - (/[^\s\p{L}\p{M}\p{N}]*$/u.exec(text.slice(0, start))?.[0].length ?? 0), end + (/^[^\s\p{L}\p{M}\p{N}]*/u.exec(text.slice(end))?.[0].length ?? 0)])
    .sort((a, b) => a[0] - b[0]);
  const spans = widened.reduce<[number, number][]>((joined, span) => {
    const last = joined[joined.length - 1];
    if (last && tokens(text.slice(last[1], span[0])).length <= GAP_WORDS) last[1] = Math.max(last[1], span[1]);
    else joined.push([...span]);
    return joined;
  }, []);
  const verses = place.verses.flatMap((verse, index) => {
    const [from, to] = [starts[index], starts[index] + verse.words.length];
    const own = spans.filter(([start, end]) => start < to && end > from).map(([start, end]): [number, number] => [Math.max(start, from) - from, Math.min(end, to) - from]);
    if (!own.length) return [];
    const cutEnd = /[\p{L}\p{N}]/u.test(verse.words.slice(own[own.length - 1][1]));
    // «…а о другом нерадеть…»: the verse goes on, so its full stop does not close what is shown.
    const words = own.map(([start, end]) => verse.words.slice(start, end).trim()).join(' … ').replace(cutEnd ? /\.+$/u : /$^/u, '');
    return [{ ...verse, words: withoutLoneQuote(words), cutStart: /\S/u.test(verse.words.slice(0, own[0][0])), cutEnd }];
  });
  // Two phrases in verses side by side, with words left out between them: the «…» stands between them.
  return verses.map((verse, index) => {
    const next = verses[index + 1];
    const apart = next && next.verse === verse.verse + 1 && next.chapter === verse.chapter && (verse.cutEnd || next.cutStart);
    const after = verses[index - 1];
    const opened = after && after.verse === verse.verse - 1 && after.chapter === verse.chapter && (after.cutEnd || verse.cutStart);
    return { ...verse, ...(apart && { words: `${verse.words} …`, cutEnd: false }), ...(opened && { cutStart: false }) };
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
  /** The verses the plan shows of a place: a short one whole, else its key phrases, else the whole of a short reading, else none. */
  const shownVerses = (place: PlanPlace, part: string | null): VerseForCopy[] => {
    const cut = part && wordCount(placeWords(place)) > SHORT_PLACE_WORDS ? cutToPart(place, part) : null;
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
    /**
     * Whether his quotation is the verse the plan prints beside: its key words stand there, and the whole of it is not
     * said again in his line. A quotation of other words of the place is his own, and stays.
     */
    reads(written: string, part: string | null, words: string): boolean {
      const place = find(written);
      if (!place) return false;
      const [text, printed] = [placeWords(place), placeWords({ verses: shownVerses(place, part) })];
      const quoted = quotedSpan(text, words);
      if (!quoted) return false;
      return printed.split('…').some((piece) => { const shown = tokens(piece).length ? quotedSpan(text, piece) : null; return shown !== null && shown[0] < quoted[1] && shown[1] > quoted[0]; });
    },
    /** The words he quotes of a place, in the Bible's letters: its key phrase where the answer named none. */
    quotedPart(written: string, quotation: string): string | null {
      const place = find(written);
      const text = place ? placeWords(place) : '';
      const said = text ? quotedSpan(text, quotation) : null;
      return said ? text.slice(...said) : null;
    },
    /** Whether these very words are on the page beside the place. */
    shows: (written: string, part: string | null, words: string): boolean => { const place = find(written); return place !== null && holds(shownVerses(place, part), words); },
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
