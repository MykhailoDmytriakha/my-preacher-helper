import { referencesInText } from '@/utils/bibleLink';
import { hangsOnHalf } from '@/utils/planCut';
import { FIRST_HALF, LATER_HALF, standsAlone, standTogether } from '@/utils/planGovernors';
import { placeLabelsIn } from '@/utils/planVerses';
import { wordCount } from '@/utils/planWords';

import type { AppLocale } from '@/utils/appLocale';

/**
 * THE PREACHER'S THOUGHTS, TAKEN APART SENTENCE BY SENTENCE, each with an address: «2.3» is the third sentence of the
 * second thought. A model asked to lay whole thoughts out retold them and dropped one in six; given a numbered list it
 * only says what each sentence IS, and the code sees which one it passed by. An item of his own numbered list stays
 * whole: «1. …» is one thing he says, however many sentences it takes.
 */
export type PlanSentence = {
  id: string;
  /** The number the model is shown: a thought, or a piece of one too long to turn around one text. */
  thought: number;
  /** Which of the preacher's thoughts it is, from 0. */
  source: number;
  text: string;
  /** Its number in a numbered list of his. */
  item?: number;
  /** It goes on with the breath of the sentence before it and has no «who» of its own: alone it says something else. */
  continues?: true;
};
type Piece = { text: string; continues?: true };

const LIST_ITEM = /^\s*\d{1,2}[.)]\s+/;
/** Shorter than this a «sentence» is a tail of the one before it: «Не так ли?», «His eyes did.» */
const SHORTEST_WORDS = 4;

/** Where a paragraph's sentences end: a mark, a space, a capital, a quote or a number — never inside a reference («Ис. 6:8»). */
function splitSentences(paragraph: string, language: AppLocale): string[] {
  const references = referencesInText(paragraph, language, language);
  const inside = (at: number) => references.some(({ start, end }) => at > start && at < end);
  const pieces: string[] = [];
  let from = 0;
  for (const match of paragraph.matchAll(/[.!?…]+["»”')\]]*\s+(?=["«“„([—–-]?\s*[\p{Lu}\p{N}])/gu)) {
    const end = (match.index ?? 0) + match[0].length;
    if (inside(match.index ?? 0)) continue;
    pieces.push(paragraph.slice(from, end));
    from = end;
  }
  pieces.push(paragraph.slice(from));
  return pieces;
}

/**
 * A thought turns around one key text, so it stands in ONE step whole. Past this many sentences it is a whole point
 * dictated in one breath: it is taken apart where it opens the next place.
 */
const LONG_THOUGHT = 12;
function pieces(sentences: Piece[], language: AppLocale): Piece[][] {
  if (sentences.length <= LONG_THOUGHT) return [sentences];
  const seen = new Set<string>();
  return sentences.reduce<Piece[][]>((parts, sentence) => {
    const fresh = placeLabelsIn(sentence.text, language).filter((label) => !seen.has(label));
    fresh.forEach((label) => seen.add(label));
    const current = parts[parts.length - 1];
    const opened = current?.some(({ text }) => placeLabelsIn(text, language).length);
    if (!current || (fresh.length && opened && current.length > 1 && !sentence.continues)) parts.push([sentence]);
    else current.push(sentence);
    return parts;
  }, []);
}

/** A sentence past this is a breath dictated without full stops: several things are said in it, each needs its address. */
const LONG_BREATH_WORDS = 30;
const CLAUSE_WORDS = 8;
/** Where such a breath may be parted: after a comma, or before a word that joins one clause to the next. */
const CLAUSE_EDGE = /(?<=[,;])\s+|\s+(?=(?:и|а|но|потом|затем|і|й|та|але|потім|and|but|then)\s)/giu;
function clausesOf(sentence: string, language: AppLocale): string[] {
  if (wordCount(sentence) <= LONG_BREATH_WORDS) return [sentence];
  const references = referencesInText(sentence, language, language);
  // «(Ин. 3:16, 18)» is one place with two verses: no edge inside brackets, inside a reference or before its next number.
  const whole = (at: number) => references.some(({ start, end }) => at >= start && at <= end) || /^\s*\d/.test(sentence.slice(at))
    || sentence.lastIndexOf('(', at) > sentence.lastIndexOf(')', at);
  const clauses: string[] = [];
  let from = 0;
  for (const { index = 0, 0: edge } of sentence.matchAll(CLAUSE_EDGE)) {
    if (whole(index)) continue;
    clauses.push(sentence.slice(from, index));
    from = index + edge.length;
  }
  clauses.push(sentence.slice(from));
  return clauses.reduce<string[]>((parts, clause) => {
    const current = parts[parts.length - 1];
    if (current !== undefined && (wordCount(current) < CLAUSE_WORDS || wordCount(clause) < CLAUSE_WORDS)) parts[parts.length - 1] = `${current} ${clause}`;
    else parts.push(clause);
    return parts;
  }, []);
}

/** «Пять вещей: 1. Сердце открывается. 2. Вера учится ходить.» — a list dictated in one line is a list all the same. */
function inlineList(paragraph: string, language: AppLocale): string {
  const references = referencesInText(paragraph, language, language);
  const markers = Array.from(paragraph.matchAll(/(?<=^|[.:;!?]\s)(\d{1,2})[.)]\s+(?=\p{L})/gu))
    .filter(({ index = 0 }) => !references.some(({ start, end }) => index >= start && index < end));
  const isList = markers.length >= 2 && markers.every((marker, at) => Number(marker[1]) === at + 1);
  return isList ? markers.reduceRight((text, { index = 0 }) => (index ? `${text.slice(0, index)}\n${text.slice(index)}` : text), paragraph) : paragraph;
}

function sentencesOf(thought: string, language: AppLocale): Piece[] {
  const paragraphs = thought.split(/\n+/).map((line) => inlineList(line.trim(), language)).join('\n').split('\n').map((line) => line.trim()).filter(Boolean);
  const found = paragraphs.flatMap((line) => (LIST_ITEM.test(line) ? [{ text: line }] : splitSentences(line, language).flatMap((sentence) =>
    clausesOf(sentence, language).map((clause, at): Piece => ({ text: clause, ...(at > 0 && !standsAlone(clause.trim(), sentence) && { continues: true }) })))))
    .map((piece) => ({ ...piece, text: piece.text.replace(/\s+/g, ' ').trim() })).filter(({ text }) => text);
  return found.reduce<Piece[]>((whole, piece) => {
    const last = whole[whole.length - 1];
    if (last && !LIST_ITEM.test(piece.text) && wordCount(piece.text) < SHORTEST_WORDS) last.text += ` ${piece.text}`;
    else whole.push(piece);
    return whole;
  }, []);
}

export function planSentences(thoughts: readonly string[], language: AppLocale): PlanSentence[] {
  let number = 0;
  return thoughts.flatMap((thought, source) => pieces(sentencesOf(thought, language), language).flatMap((texts) => {
    number += 1;
    return texts.map(({ text, continues }, at) => {
      const item = LIST_ITEM.exec(text);
      return { id: `${number}.${at + 1}`, thought: number, source, text, ...(item && { item: Number.parseInt(item[0], 10) }), ...(continues && { continues }) };
    });
  }));
}

/**
 * WHAT HE SAYS WITH IT STANDS WITH IT: «Он говорит, что Бог оставил его навсегда. Но это ложь» is one saying in two
 * sentences. The model is asked about each sentence; the plan writes the saying, whichever of them was chosen.
 */
export type PlanSaying = Pick<PlanSentence, 'thought' | 'source' | 'text' | 'item'> & { ids: string[]; /** «Во-первых …»: another saying of the same thought is the other half of it. */ half?: true };

/** Texts one after another, joined where one may not stand without the next. */
function joined<T extends { text: string; alone?: boolean }>(texts: readonly T[], together: (before: T, next: T) => boolean): T[][] {
  return texts.reduce<T[][]>((groups, next, at) => {
    const group = groups[groups.length - 1];
    const before = group?.[group.length - 1];
    const after = texts.slice(at + 1).map(({ text }) => text).join(' ');
    // «С другой — с тем, кто…» goes back to the half whose verb it hangs on, past whatever was said between.
    const half = hangsOnHalf(next.text) ? groups.findLastIndex((one) => one.some((own) => FIRST_HALF.test(own.text) && together(own, next))) : -1;
    if (half >= 0) groups.push([...groups.splice(half).flat(), next]);
    else
    if (before && together(before, next) && (next.alone === false || standTogether(group.map(({ text }) => text).join(' '), before.text, next.text, after))) group.push(next);
    else groups.push([next]);
    return groups;
  }, []);
}

export function saidWhole(sentences: readonly PlanSentence[]): PlanSaying[] {
  const sayings: PlanSaying[] = joined(sentences.map((sentence) => ({ ...sentence, alone: !sentence.continues })), (before, next) => next.item === undefined && before.thought === next.thought)
    .map((group) => ({ ids: group.map(({ id }) => id), thought: group[0].thought, source: group[0].source, text: group.map(({ text }) => text).join(' '), ...(group[0].item && { item: group[0].item }) }));
  const paired = (at: number, mine: RegExp, other: RegExp) => mine.test(sayings[at].text) && sayings.some(({ thought, text }, index) => index !== at && thought === sayings[at].thought && other.test(text));
  return sayings.map((saying, at) => ({ ...saying, ...((paired(at, FIRST_HALF, LATER_HALF) || paired(at, LATER_HALF, FIRST_HALF)) && { half: true as const }) }));
}

/** The sayings inside one item of his list: a short plan shows the one that matters there. */
export const sayingsIn = (item: string, language: AppLocale): string[] =>
  joined(splitSentences(item.replace(LIST_ITEM, ''), language).map((text) => ({ text: text.trim() })), () => true).map((group) => group.map(({ text }) => text).join(' '));
