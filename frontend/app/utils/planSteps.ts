import { cutLine, hangsOnQuote, nameFrom, NAME_WORDS, onlySays } from '@/utils/planCut';
import { judges } from '@/utils/planGovernors';
import { STEP_PARTS, type PlanPart, type PlanSection } from '@/utils/planLaw';
import { saidWhole, sayingsIn, type PlanSaying, type PlanSentence } from '@/utils/planThoughts';
import { placeLabelsIn, withoutPlaces, type PlanVerseWriter } from '@/utils/planVerses';
import { sameWords, shareFrom, wordCount } from '@/utils/planWords';

import type { PlanStyle } from '@/api/clients/planTypes';
import type { PlanPointParts } from '@/config/schemas/zod/planPointParts.zod';
import type { AppLocale } from '@/utils/appLocale';

/**
 * THE MODEL'S ANSWER, READ AGAINST THE THOUGHTS. The model only says what each place and each sentence is; the law is
 * kept here, so a light model that slips does not slip into his plan:
 *
 * - a thought stands in one step whole, under the sub-point he put it in; every place it names stands in that step;
 * - a step stands on one key text; a story told to light up the thought before it joins that step as an example, and a
 *   thought that opens the point without a text stands above the steps, as the way in: he says it of no verse;
 * - a verse is read once in a point; where it comes back it is only named;
 * - his own mark on a thought is the part its words stand in, and the verse it names stands with them;
 * - A LINE IS HIS OWN SENTENCE CUT SHORT, and never turned by the cut (`planCut.ts`): the cue stands when it is his words
 *   and left out nothing that governs them, else a run of his clauses, else the sentence in full. The reference in
 *   brackets and the verse he quotes are left out when the Bible's own words stand beside. A name of a step and a line
 *   over two texts answer to the same law;
 * - a sentence its neighbour turns round, limits or answers stands together with it (`planGovernors.ts`);
 * - a numbered list of his is never cut to a piece and keeps his numbers;
 * - two lines are one only when their words are the same; no thought disappears: one that has neither a verse nor a line
 *   in the plan gets its best line at any length.
 */
export interface PlanStepsInput {
  section: PlanSection;
  style: PlanStyle;
  language: AppLocale;
  /** His sentences, each by its address. */
  sentences: readonly PlanSentence[];
  verses: PlanVerseWriter;
  /** Whether this is the last point of the sermon: only there a text is the one it closes on, with its key phrase. */
  closes?: boolean;
  /** The parts his own marks on a thought name, by the number of the thought among his; none, or only «Стих» — no rule. */
  roles?: (source: number) => readonly PlanPart[];
}

/** One line of a part: his words, the verse they stand beside, the places they only name. */
export type PlanItem = { text: string | null; verse: string | null; named: string[] };
/** A step and its parts in the order they stand. */
export type PlanStep = { name: string | null; subPoint: number; parts: { part: PlanPart; items: PlanItem[] }[] };
/** The same, with the sentences that stand only together joined: what a line may say. */
type Sayings = Omit<PlanStepsInput, 'sentences'> & { sentences: readonly PlanSaying[] };
/** The steps of a point, and above them what he says before the first text — one for each sub-point that has it. */
export type PlanPointSteps = { steps: PlanStep[]; entries: { subPoint: number; text: string }[] };

/**
 * How many lines of his own words a part carries at each length. The LENGTH changes only these lines: the steps, the
 * parts and the verses are the same at every length (owner, 2026-11-21 for the note's plan: «на дереве больше листьев
 * или меньше, но основа остаётся»). «Short» keeps the anchors alone.
 */
export const PLAN_PART_LINES: Record<PlanStyle, { most: number; support: boolean }> = {
  memory: { most: 2, support: false },
  narrative: { most: 4, support: true },
  exegetical: { most: 7, support: true },
};

type Weight = PlanPointParts['lines'][number]['weight'];
/** A line that ends on its verse brings it in; `scrap`: it does nothing else. */
type LeadsIn = { leadsIn?: true; scrap?: true };
type Line = { part: PlanPart; text: string; order: number; thought: number; weight: Weight; list?: true; half?: true } & LeadsIn;
type Reads = (order: number) => (quote: string) => boolean;
type Place = { label: string; part: PlanPart | 'named'; words: string | null; sentences: number[] };
type Draft = { names: string[]; subPoint: number; text: string | null; thoughts: Set<number>; stories: Set<number> };

const WEIGHT: Record<Weight, number> = { anchor: 0, support: 1, remark: 2 };
const byWeight = (a: Line, b: Line) => WEIGHT[a.weight] - WEIGHT[b.weight] || a.order - b.order;
const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order;
/** The names the model is given for the parts say what the preacher DOES there; the law's names follow. */
const PART_OF: Record<string, PlanPart> = { call: 'application' };
const partOf = (part: string): PlanPart => PART_OF[part] ?? (part as PlanPart);

/** The order the parts stand in. The text always leads what is said of it; a point that only asks for deeds says them first. */
const BEFORE_TEXT: readonly PlanPart[] = ['recap', 'application', 'explanation', 'example', 'argument'];
const PART_ORDER: Record<PlanSection, readonly PlanPart[]> = { introduction: [...STEP_PARTS, 'bridge'], main: STEP_PARTS, conclusion: BEFORE_TEXT };

/** A lead to a verse no longer than this, the verse aside, says nothing by itself: «В книге Откровение Бог обращается к Лаодикийской церкви и говорит». */
const SCRAP_WORDS = 12;
/** A cue with fewer of its words in a sentence does not point at it. */
const POINTED_SHARE = 0.3;
/** A list of his longer than this is not read as one line. */
const LONGEST_LIST_LINE = 45;

/** His words without the marks around them: the sign of a list or of a heading before, the full stop after. */
const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim()
  .replace(/^(?:#{1,6}|>|[-*•–—]|\d{1,2}[.)])\s+/, '').replace(/[.,;:\s–—-]+$/u, '').trim();
/** A line opens with a capital: whether its first word is a name the code cannot tell, and a mix reads as carelessness. */
const opened = (text: string): string => text.replace(/^([^\p{L}\p{N}]*)(\p{Ll})/u, (_, marks: string, letter: string) => `${marks}${letter.toUpperCase()}`);

/** What joined a repetition to the one before it: each stands on a line of its own. */
const JOINED_TO_LAST = /^(?:итак|и ещё|и еще|и наконец|также|поэтому|однако|отже|і ще|і нарешті|також|тому|проте|so|and also|also|therefore|however|finally)(?!\p{L}),?\s+/iu;
/** What he says of a verse after quoting it needs the quotation: «Он сказал: «…», но это ложь». */
const SPEAKS_OF_QUOTE = /^\s*[,;—–-]\s*(?:но|а|однако|але|but|yet)(?!\p{L})/iu;
/** «…пишет об Иисусе Христе, который «отдал Себя…»» — cut before the quotation, the sentence would hang. */
const HANGS = /(?<!\p{L})(?:котор\p{L}+|что|чтобы|как|и|як\p{L}*|що|щоб|і|who|whom|which|that|and)\s*$/iu;
/** A quotation of his: a clause in quotation marks, or words in them after a colon; «памятная книга» is a word of his sentence. */
const QUOTATION = /(\s*[:：]|\s*[—–-])?\s*[«"“„]([^«»"“”„]*)[»"”“]/gu;
const isQuotation = (leads: string | undefined, quote: string): boolean => Boolean(leads) || wordCount(quote) > 3;
/** Words without the verse they bring in: the Bible's own stand beside. */
const withoutVerse = (text: string, read: (quote: string) => boolean): string =>
  text.replace(QUOTATION, (whole, leads: string | undefined, quote: string, at: number) =>
    (isQuotation(leads, quote) && read(quote) && !HANGS.test(text.slice(0, at)) && !SPEAKS_OF_QUOTE.test(text.slice(at + whole.length)) && !judges(text.slice(at + whole.length)) ? '' : whole));

/**
 * What he says, as a line: his sentence cut to the cue, without its references in brackets and the verse that stands beside.
 * `partsOf` knows whether the verse a line leads to follows it or stands above it.
 */
function asLine(text: string, cue: string, language: AppLocale, read: (quote: string) => boolean, half = false): { text: string } & LeadsIn {
  const said = tidy(withoutPlaces(text, language));
  // What hangs on his quotation goes with it to the verse, or keeps it in the line.
  for (const match of said.matchAll(QUOTATION)) {
    const end = (match.index ?? 0) + match[0].length;
    const phrase = read(match[2]) ? hangsOnQuote(said.slice(0, match.index), said.slice(end)) : null;
    if (phrase) return shareFrom(phrase, cue) >= POINTED_SHARE ? { text: said } : asLine(said.slice(0, end) + said.slice(end + phrase.length), cue, language, read, half);
  }
  const bare = said;
  const quoted = Array.from(bare.matchAll(/[«"“„]([^«»"“”„]*)[»"”“]/gu)).filter(([, quote]) => read(quote)).pop();
  const [before, after] = quoted ? [bare.slice(0, quoted.index), bare.slice((quoted.index ?? 0) + quoted[0].length)] : ['', ''];
  const own = quoted && !/\p{L}/u.test(after) ? before : null;
  // A cue taken from the verse itself says that the sentence only brings the verse in, however long it is.
  const ofVerse = own !== null && /\p{L}/u.test(cue) && shareFrom(own, cue) < POINTED_SHARE;
  const scrap = Boolean(quoted) && (onlySays(before, after) || ofVerse || (own !== null && wordCount(own) <= SCRAP_WORDS && !judges(own)));
  const line = cutLine(tidy(withoutVerse(bare, read)), tidy(withoutVerse(withoutPlaces(cue, language), read)), half);
  return { text: /[\p{L}\p{N}]/u.test(line.text) ? tidy(line.text) : '', ...(own !== null && { leadsIn: true as const }), ...(scrap && { scrap: true as const }) };
}

/** The place of a thought he put under no sub-point: the cell of the point itself. */
export const POINT_ITSELF = -1;
/** Each thought at its one step; a thought the answer left out stays with the one before it. */
function draftSteps(answer: PlanPointParts, { section, sentences, language }: Sayings, ownSubPoint: (source: number) => number, subPoints: number): Draft[] {
  const within = (subPoint: number | null) => Math.min(Math.max((subPoint ?? 1) - 1, 0), Math.max(0, subPoints - 1));
  const blank = (subPoint: number): Draft => ({ names: [], subPoint, text: null, thoughts: new Set(), stories: new Set() });
  const drafts: Draft[] = answer.steps.map(({ names, subPoint, text }) => ({ ...blank(within(subPoint)), names: names.map((name) => tidy(withoutPlaces(name, language)).replace(/[*`]/g, '')), text }));
  if (!drafts.length) drafts.push(blank(0));
  let before = drafts[0];
  for (const [thought, source] of new Map(sentences.map((sentence) => [sentence.thought, sentence.source]))) {
    const given = answer.steps.findIndex(({ thoughts }) => thoughts.includes(thought));
    let draft = given >= 0 ? drafts[given] : before;
    // His own division is above the answer's: a thought he put under a sub-point never leaves it.
    const own = ownSubPoint(source);
    const subPoint = own >= 0 ? own : subPoints ? POINT_ITSELF : draft.subPoint;
    // A step the answer made of the point's own thoughts stays that step, in the point's own cell.
    if (subPoint === POINT_ITSELF && !draft.thoughts.size) draft.subPoint = POINT_ITSELF;
    // An introduction and a conclusion are one movement: one step, or one for each of his sub-points.
    if (section !== 'main' || subPoint !== draft.subPoint) {
      const home = drafts.find((candidate) => candidate.subPoint === subPoint);
      draft = home ?? blank(subPoint);
      if (!home) drafts.push(draft);
    }
    draft.thoughts.add(thought);
    before = draft;
  }
  return drafts.filter(({ thoughts }) => thoughts.size);
}

type Named = { label: string; order: number; thought: number };

/** Steps that are not steps: the same key text twice, a story told for the thought before it. */
function joinSteps(drafts: Draft[], named: readonly Named[], uses: ReadonlyMap<string, string>): Draft[] {
  const places = (draft: Draft) => named.filter(({ thought }) => draft.thoughts.has(thought));
  const keyText = (draft: Draft): string | null => {
    const own = places(draft).map(({ label }) => label);
    if (draft.text && own.includes(draft.text)) return draft.text;
    return own.find((label) => uses.get(label) === 'explained') ?? own[0] ?? null;
  };
  const joined: Draft[] = [];
  for (const draft of drafts) {
    const text = keyText(draft);
    const previous = joined.at(-1);
    const near = previous?.subPoint === draft.subPoint ? previous : undefined;
    // «В послании к Ефесской церкви звучит упрёк…» — a thought that opens on the text of the step before it goes on with
    // it, unless it explains another one.
    const goesOn = near?.text && places(draft)[0]?.label === near.text && (text === near.text || uses.get(text ?? '') !== 'explained') ? near : undefined;
    const same = text ? joined.find((other) => other.subPoint === draft.subPoint && other.text === text) ?? goesOn : undefined;
    const story = near && text && uses.get(text) === 'story' ? near : undefined;
    const home = same ?? story;
    if (home) {
      draft.thoughts.forEach((thought) => { home.thoughts.add(thought); if (home === story) home.stories.add(thought); });
    } else joined.push({ ...draft, text });
  }
  return joined;
}

/** Where each place of the step stands, by what the answer says of it and what its sentence is. */
function placesOf(
  draft: Draft, named: readonly Named[], answer: PlanPointParts, { section, closes, verses }: Sayings, spoken: ReadonlySet<number>, elsewhere: ReadonlySet<string>,
): Place[] {
  const given = new Map(answer.places.map((place) => [place.place, place]));
  const own = named.filter(({ thought }) => draft.thoughts.has(thought));
  return [...new Set(own.map(({ label }) => label))].flatMap((label): Place[] => {
    const where = own.filter((place) => place.label === label);
    const answered = given.get(label);
    const orders = (list: readonly Named[]) => list.map(({ order }) => order);
    if (elsewhere.has(label)) return [{ label, part: 'named', words: null, sentences: orders(where) }];
    // In a conclusion a place beside a repetition or a deed is named there, and read where he opens it.
    const beside = section === 'conclusion' ? where.filter(({ order }) => spoken.has(order)) : [];
    const opened = where.filter((place) => !beside.includes(place));
    const story = answered?.use === 'story' || where.some(({ thought }) => draft.stories.has(thought));
    // An introduction has no argument of its own: what is read there is the hook. A conclusion has a text only where it closes.
    const leads = section === 'introduction' ? !story : label === draft.text && (section === 'main' || closes);
    const part = leads ? 'text' : story ? 'example' : 'argument';
    // The text a sermon closes on is read out whole: «так говорит Господь».
    const words = part === 'text' && section === 'conclusion' && verses.readWhole(label) ? null : answered?.words ?? null;
    return [
      ...(beside.length ? [{ label, part: 'named' as const, words: null, sentences: orders(beside) }] : []),
      ...(opened.length ? [{ label, part, words, sentences: orders(opened) } satisfies Place] : []),
    ];
  });
}

/** The lists of his thoughts: the sentences of each, by their order. */
function listsOf(sentences: readonly PlanSaying[]): number[][] {
  return sentences.reduce<number[][]>((lists, { item, thought }, at) => {
    const current = lists[lists.length - 1];
    if (item === undefined) return lists;
    if (current && current[current.length - 1] === at - 1 && sentences[at - 1].thought === thought) current.push(at);
    else lists.push([at]);
    return lists;
  }, []).filter((list) => list.length > 1);
}

/**
 * A numbered list of his is one thing he says: every item of it, in one part, under his own numbers, with the words that
 * open it, in one line while it is short enough to be one. Of an item of several sentences the one the answer points at
 * stands.
 */
function joinLists(lines: Line[], cues: ReadonlyMap<number, string>, reads: Reads, input: Sayings): Line[] {
  const { section, sentences, language } = input;
  const rest = new Set(lines);
  const joined = listsOf(sentences).flatMap((list): Line[] => {
    const answered = list.flatMap((at) => lines.find((line) => line.order === at) ?? []);
    const opens = sentences[list[0] - 1];
    const headAt = opens?.thought === sentences[list[0]].thought && /:\s*$/.test(opens.text) ? list[0] - 1 : -1;
    lines.filter((line) => list.includes(line.order) || line.order === headAt).forEach((line) => rest.delete(line));
    const count = (part: PlanPart) => answered.filter((line) => line.part === part).length;
    const part = [...answered].sort((a, b) => count(b.part) - count(a.part))[0]?.part ?? lines.find((line) => line.order === headAt)?.part ?? byRoles('explanation', marksOf(input, list[0]));
    const line = (at: number, text: string): Line => ({ part, order: at, thought: sentences[at].thought, weight: 'anchor', list: true, text });
    const items = list.flatMap((at) => {
      const said = sayingsIn(sentences[at].text, language);
      const cue = cues.get(at) ?? '';
      const pointed = said.reduce((best, next) => (shareFrom(next, cue) > shareFrom(best, cue) ? next : best));
      const { text } = asLine(pointed, cue, language, reads(at));
      return text ? [line(at, text)] : [];
    });
    const numbered = (mark: (item: number) => string) => items.map(({ text, order }) => `${mark(sentences[order].item as number)} ${text}`).join('; ');
    const head = headAt >= 0 ? tidy(withoutPlaces(opens.text, language)) : '';
    const heads = head ? [line(headAt, `${head}:`)] : [];
    const one = numbered((item) => `${item})`);
    // Opening the line, «1)» would be read by Markdown as a list inside the list: there the number stands in brackets.
    if (section === 'conclusion') return [...heads, ...items];
    if (wordCount(one) > LONGEST_LIST_LINE) return [...heads, ...items.map((item) => ({ ...item, text: `(${sentences[item.order].item}) ${item.text}` }))];
    return items.length ? [{ ...items[0], text: head ? `${head}: ${one}` : numbered((item) => `(${item})`) }] : heads;
  });
  return [...rest, ...joined].sort(byOrder);
}

/** The lead-in closes an introduction: his question, or else the sentence his last thought comes to, unless it is an example. */
function withBridge(lines: Line[]): Line[] {
  const last = [...lines].sort(byOrder).at(-1);
  const bridge = lines.filter(({ part }) => part === 'bridge').at(-1) ?? (last && last.part !== 'example' && !last.leadsIn ? last : undefined);
  return lines.map((line): Line => (line === bridge ? { ...line, part: 'bridge', weight: 'anchor' } : line.part === 'bridge' ? { ...line, part: 'explanation' } : line));
}

/**
 * Which lines stand at this length: the anchors first; the best one of a part that has none and no verse (`held`); and
 * the best one of a thought that shows nothing else (`shown`).
 */
function chosenLines(lines: Line[], style: PlanStyle, always: (line: Line) => boolean, shown: ReadonlySet<number>, held: ReadonlySet<string> = new Set()): Set<Line> {
  const { most, support } = PLAN_PART_LINES[style] ?? PLAN_PART_LINES.memory;
  const chosen = new Set(lines.filter(always));
  const taken = new Map<PlanPart, number>();
  for (const line of [...lines].sort(byWeight)) {
    const count = taken.get(line.part) ?? 0;
    if (chosen.has(line) || line.weight === 'remark' || (line.weight === 'support' && !support) || count >= most) continue;
    taken.set(line.part, count + 1);
    chosen.add(line);
  }
  // The parts are the same at every length: one whose best line only helps still has that line in a short plan.
  for (const part of new Set(lines.map((line) => line.part))) {
    const own = lines.filter((line) => line.part === part && line.weight !== 'remark').sort(byWeight);
    if (own.length && !held.has(part) && !own.some((line) => chosen.has(line))) chosen.add(own[0]);
  }
  for (const thought of new Set(lines.map((line) => line.thought))) {
    const own = lines.filter((line) => line.thought === thought).sort(byWeight);
    if (!shown.has(thought) && !own.some((line) => chosen.has(line))) chosen.add(own[0]);
    // «Во-первых … Во-вторых …»: where one half stands, the other stands too.
    const halves = own.filter(({ half }) => half);
    if (halves.some((line) => chosen.has(line))) halves.forEach((line) => chosen.add(line));
  }
  return chosen;
}

/** Rather a long name than a step without one. */
const LONGEST_NAME = 10;
/**
 * THE NAMES A STEP MAY HAVE, «имя-суть живыми словами проповедника», the best first: those of the answer that are made of
 * his words from one sentence of the step, or of one sentence of its verses, and turn neither round («Слуга выбирает
 * господина» of «никто не может служить двум господам» is neither his nor true); then his own shortest line; then a
 * clause of the verse itself.
 */
function namesFor({ names, text }: Draft, lines: readonly Line[], said: readonly string[], scripture: readonly string[], verses: PlanVerseWriter, wordsOf: ReadonlyMap<string, string | null>): string[] {
  const made = (most: number) => names.filter((name) => wordCount(name) >= NAME_WORDS.least).flatMap((name) => [...said.flatMap((sentence) => nameFrom(sentence, name, most) ?? []), ...scripture.flatMap((sentence) => nameFrom(sentence, name, most, true) ?? [])]);
  const own = lines.filter((line) => !line.list && !line.half && !line.leadsIn && !line.text.endsWith('?') && line.weight !== 'remark').map((line) => line.text).sort((a, b) => wordCount(a) - wordCount(b));
  const short = (most: number) => own.filter((line) => wordCount(line) <= most);
  const clause = text && verses.clause(text, wordsOf.get(text) ?? null, NAME_WORDS);
  return [...made(NAME_WORDS.most), ...short(NAME_WORDS.most), ...(clause ? [clause] : []), ...made(LONGEST_NAME), ...short(LONGEST_NAME)];
}

/** A step under its name: the line that became the name is not said again, so a name that is all he says here comes last. */
function underName(names: readonly string[], parts: PlanStep['parts']): Pick<PlanStep, 'name' | 'parts'> {
  const under = (name: string) => parts.map(({ part, items }) => ({ part, items: items.filter((item) => !item.text || !sameWords(item.text, name) || item.verse || item.named.length) })).filter(({ items }) => items.length);
  const best = names.find((name) => under(name).length === parts.length || under(name).some(({ part }) => part !== 'text'));
  if (best) return { name: opened(best), parts: under(best) };
  return { name: names.length ? opened(names[0]) : null, parts };
}

/** The longest run of words he and the verse share: the phrase he leans on when the answer names none. */
const KEY_PHRASE_WORDS = { least: 3, most: 10 };

function partsOf(draft: Draft, lines: Line[], places: Place[], answer: PlanPointParts, input: Sayings): PlanStep['parts'] {
  const { section, style, sentences, verses } = input;
  const spoken = (part: PlanPart) => section === 'conclusion' && (part === 'recap' || part === 'application');
  const marked = (order: number) => marksOf(input, order).length > 0;

  // A verse named beside his words stands with them. Where he marked the thought, the verse goes to his part; where he
  // did not, the words go to the part the verse serves.
  const read = places.filter(({ part }) => part !== 'named').map((place): Place => {
    const own = place.part === 'text' ? undefined : lines.find((line) => place.sentences.includes(line.order) && marked(line.order));
    return own && STEP_PARTS.includes(own.part as never) ? { ...place, part: own.part } : place;
  });
  const serving = (line: Line): Line => {
    if (marked(line.order)) return line;
    if (draft.stories.has(line.thought)) return { ...line, part: 'example' };
    const here = read.filter(({ sentences: where }) => where.includes(line.order));
    const other = here.find(({ part }) => part !== 'text');
    return other && here.length === 1 && STEP_PARTS.includes(line.part as never) && line.part !== 'application' ? { ...line, part: other.part as PlanPart } : line;
  };
  // «Есть люди, которые откликаются — *Ис 6:8…*» leads to a verse on its line; under the verse the same words are a scrap.
  const followed = (line: Line) => read.some((place) => place.part === line.part && place.part !== 'text' && place.sentences.includes(line.order));
  const idle = (line: Line) => line.scrap && !spoken(line.part) && !followed(line);
  const fresh = lines.map(serving).filter((line) => !idle(line)).sort(byWeight).filter((line, index, sorted) => line.list || spoken(line.part)
    || (!read.some(({ label, words }) => verses.shows(label, words, line.text)) && !sorted.slice(0, index).some((earlier) => sameWords(earlier.text, line.text))));

  // Two texts set against each other speak for themselves: what brought each of them in says nothing beside them.
  const opposed = section === 'introduction' && read.filter(({ part }) => part === 'text').length > 1;
  const standing = section === 'introduction' ? withBridge(opposed ? fresh.filter(({ leadsIn }) => !leadsIn) : fresh) : fresh;
  const shown = new Set(read.flatMap(({ sentences: where }) => where.map((order) => sentences[order].thought)));
  const always = (line: Line) => Boolean(line.list) || line.part === 'bridge' || spoken(line.part);
  const chosen = [...chosenLines(standing, style, always, shown, new Set(read.map(({ part }) => part)))].sort(byOrder);

  /** The parts of these thoughts, in this order; a part with nothing leaves no trace. */
  const standIn = (order: readonly PlanPart[], within: (at: number) => boolean): PlanStep['parts'] => order.flatMap((part) => {
    const left = read.filter((place) => place.part === part && within(place.sentences[0]));
    const own = chosen.filter((line) => line.part === part && within(line.order)).map((line) => {
      // A story keeps its verse even when the sentence that names it is not the one that stands.
      const beside = left.findIndex(({ sentences: where }) => where.includes(line.order)
        || (draft.stories.has(line.thought) && where.some((at) => sentences[at].thought === line.thought)));
      const [place] = beside >= 0 ? left.splice(beside, 1) : [];
      return {
        order: line.order, text: opened(part === 'recap' ? line.text.replace(JOINED_TO_LAST, '') : line.text), verse: place ? verses.quote(place.label, place.words) : null,
        named: places.filter((other) => other.part === 'named' && other.sentences.includes(line.order)).map(({ label }) => verses.shown(label)),
      };
    });
    const alone = left.map((place) => ({ order: place.sentences[0], text: null, verse: verses.quote(place.label, place.words), named: [] })).filter(({ verse }) => verse);
    const items: PlanItem[] = [...own, ...alone].sort(byOrder).map(({ text, verse, named }) => ({ text, verse, named }));
    return items.length ? [{ part, items }] : [];
  });

  const last = section === 'conclusion' ? read.find(({ part }) => part === 'text') : undefined;
  if (!last) return standIn(PART_ORDER[section], () => true);
  // The last text leads the thoughts that open it; what he repeats and asks for before it stands before it; its key
  // phrase is the last word. What he himself said in the verse's own words is the phrase he leans on; the answer's
  // choice stands when he said none.
  const opens = new Set(last.sentences.map((order) => sentences[order].thought));
  const ofText = (at: number) => opens.has(sentences[at].thought);
  const thoughts = sentences.filter(({ thought }) => draft.thoughts.has(thought)).map(({ text }) => text);
  const phrase = verses.sharedPhrase(last.label, thoughts, KEY_PHRASE_WORDS) ?? verses.phrase(last.label, answer.keyPhrase ?? null);
  return [
    ...standIn(BEFORE_TEXT, (at) => !ofText(at)), ...standIn(['recap', ...STEP_PARTS], ofText),
    ...(phrase ? [{ part: 'keyPhrase' as const, items: [{ text: phrase, verse: null, named: [] }] }] : []),
  ];
}

/** A place the answer writes in its own way («Иона 1:3» for «Ион 1:3») is the one of the list. */
const withListedPlaces = (answer: PlanPointParts, verses: PlanVerseWriter): PlanPointParts => ({
  ...answer,
  places: answer.places.map((place) => ({ ...place, place: verses.place(place.place) ?? place.place })),
  steps: answer.steps.map((step) => ({ ...step, text: step.text && (verses.place(step.text) ?? step.text) })),
});

/** The words printed of a place are the ones he quotes there: what stands in the plan of his quotation need not be said twice. */
function withHisQuotations(answer: PlanPointParts, sentences: readonly PlanSaying[], { language, verses }: PlanStepsInput): PlanPointParts {
  const words = new Map(answer.places.map((place) => [place.place, place.words]));
  const quoted = new Set<string>();
  for (const { text } of sentences) for (const [, leads, quotation] of text.matchAll(QUOTATION)) for (const label of placeLabelsIn(text, language)) {
    if (!words.has(label) || !isQuotation(leads, quotation)) continue;
    const part = verses.partWith(label, words.get(label) ?? null, quotation, quoted.has(label));
    if (verses.reads(label, part, quotation)) quoted.add(label);
    words.set(label, part);
  }
  return { ...answer, places: answer.places.map((place) => ({ ...place, words: words.get(place.place) ?? null })) };
}

/** His marks that name a part of this section: «Повторение» says nothing of a point of the main part. */
const marksOf = ({ section, sentences, roles = () => [] }: Sayings, order: number): PlanPart[] =>
  roles(sentences[order].source).filter((role) => role !== 'text' && PART_ORDER[section].includes(role));

/** His mark on a thought is its part; a thought with several marks keeps the answer's choice among them. */
function byRoles(part: PlanPart, own: readonly PlanPart[]): PlanPart {
  return !own.length || part === 'bridge' || part === 'recap' || own.includes(part) ? part : own[0];
}

/**
 * What he says before the first text of the point: the way in. It is one thought, with no verse, no example and no mark
 * of his, in a point that otherwise stands on texts; in a point built of his own thoughts the first one is a step.
 */
function openings(drafts: Draft[], named: readonly Named[], marked: (thought: number) => boolean): Map<number, number> {
  const result = new Map<number, number>();
  for (const subPoint of new Set(drafts.map((draft) => draft.subPoint))) {
    const thoughts = drafts.filter((draft) => draft.subPoint === subPoint).flatMap((draft) => [...draft.thoughts]).sort((a, b) => a - b);
    const bare = thoughts.filter((thought) => !named.some((place) => place.thought === thought));
    if (bare[0] === thoughts[0] && !bare.includes(thoughts[1]) && bare.length * 2 < thoughts.length + 1 && thoughts.length > 1 && !marked(bare[0])) result.set(subPoint, bare[0]);
  }
  return result;
}

/**
 * The steps of a point, each with its parts. `subPointOf` gives the place of a thought (by its number among his
 * thoughts) among his sub-points, or -1.
 */
export function planSteps(given: PlanPointParts, asked: PlanStepsInput, subPoints = 0, subPointOf: (source: number) => number = () => -1): PlanPointSteps {
  const { section, style, language, verses } = asked;
  const sentences = saidWhole(asked.sentences);
  const input: Sayings = { ...asked, sentences };
  const answer = withHisQuotations(withListedPlaces(given, verses), sentences, asked);
  const order = new Map(sentences.flatMap(({ ids }, index) => ids.map((id) => [id, index] as const)));
  const wordsOf = new Map(answer.places.map(({ place, words }) => [place, words]));
  const reads: Reads = (at) => (quote) => placeLabelsIn(sentences[at].text, language).some((label) => verses.reads(label, wordsOf.get(label) ?? null, quote));
  const cues = new Map<number, string>();
  let deeds = false;
  const answered = answer.lines.map((line) => ({ ...line, order: order.get(line.sentence.trim()) ?? -1 })).filter((line) => line.order >= 0)
    // One saying is one line, whatever the answer makes of its halves: the weightiest word about it stands.
    .sort((a, b) => a.order - b.order || WEIGHT[a.weight] - WEIGHT[b.weight])
    .flatMap(({ order: at, part: sortedAs, line, weight }): Line[] => {
      const again = cues.has(at);
      cues.set(at, `${cues.get(at) ?? ''} ${line}`);
      if (again) return [];
      const { text, ...leads } = asLine(sentences[at].text, line, language, sortedAs === 'recap' ? () => false : reads(at), sentences[at].half);
      let part = byRoles(partOf(sortedAs), marksOf(input, at));
      // A question asks for no deed, and what he says after the deeds is no longer a repetition but their reason.
      if (part === 'application' && text.endsWith('?')) part = 'explanation';
      if (part === 'recap' && deeds) part = 'argument';
      deeds ||= part === 'application';
      return text ? [{ part, text, order: at, thought: sentences[at].thought, weight, ...(sentences[at].half && { half: true as const }), ...leads }] : [];
    });
  // A thought the answer passed by entirely speaks with its own first sentence.
  const silent = [...new Set(sentences.map(({ thought }) => thought))].filter((thought) => !answered.some((line) => line.thought === thought));
  const lines = joinLists([...answered, ...silent.flatMap((thought): Line[] => {
    const at = sentences.findIndex((sentence) => sentence.thought === thought);
    // Nothing is left of a sentence that only brought its verse in: the verse stands there for the thought.
    const { text, ...leads } = asLine(sentences[at].text, '', language, reads(at), sentences[at].half);
    return text ? [{ part: byRoles('explanation', marksOf(input, at)), text, order: at, thought, weight: 'support', ...(sentences[at].half && { half: true as const }), ...leads }] : [];
  })].sort(byOrder), cues, reads, input);

  const named: Named[] = sentences.flatMap(({ text, thought }, at) => placeLabelsIn(text, language).map((label) => ({ label, order: at, thought })));
  const uses = new Map(answer.places.map(({ place, use }) => [place, use]));
  const spoken = new Set(lines.filter(({ part }) => part === 'recap' || part === 'application').map((line) => line.order));
  const drafts = draftSteps(answer, input, subPointOf, subPoints);

  const marked = (thought: number) => lines.some((line) => line.thought === thought && line.part === 'example')
    || marksOf(input, sentences.findIndex((sentence) => sentence.thought === thought)).length > 0;
  const before = section === 'main' ? openings(drafts, named, marked) : new Map<number, number>();
  const opening = new Set(before.values());
  const entries = [...before].map(([subPoint, opens]) => {
    const said = lines.filter(({ thought }) => thought === opens);
    const chosen = chosenLines(said.map((line): Line => ({ ...line, part: 'explanation' })), style, (line) => Boolean(line.list), new Set());
    return { subPoint, text: [...chosen].sort(byOrder).map(({ text }) => opened(text).replace(/([^.!?…])$/u, '$1.')).join(' ') };
  }).filter(({ text }) => text);
  const standing = drafts.map((draft) => ({ ...draft, thoughts: new Set([...draft.thoughts].filter((thought) => !opening.has(thought))) })).filter(({ thoughts }) => thoughts.size);
  const joined = section === 'main' ? joinSteps(standing, named, uses) : standing;

  // A verse is read once in a point: at the step it leads, else where it comes first. Each of his sub-points is a cell
  // of its own, opened and read apart from the others.
  const readBefore = joined.map(() => new Set<string>());
  const steps = joined.map((draft, index) => {
    const own = lines.filter(({ thought }) => draft.thoughts.has(thought));
    const beside = joined.filter((other) => other !== draft && other.subPoint === draft.subPoint);
    const elsewhere = new Set([...beside.flatMap(({ text }) => text ?? []), ...beside.flatMap((other) => [...readBefore[joined.indexOf(other)]])]);
    const places = placesOf(draft, named, answer, input, spoken, section === 'main' ? elsewhere : new Set());
    places.forEach(({ label }) => readBefore[index].add(label));
    const said = sentences.filter(({ thought }) => draft.thoughts.has(thought)).map(({ text }) => tidy(withoutPlaces(text, language)));
    const several = section === 'main' && joined.filter(({ subPoint }) => subPoint === draft.subPoint).length > 1;
    const names = several ? namesFor(draft, own, said, places.flatMap(({ label }) => verses.sentences(label)), verses, wordsOf) : [];
    return { subPoint: draft.subPoint, ...underName(names, partsOf(draft, own, places, answer, input)) };
  }).filter(({ name, parts }) => name || parts.length);
  return { steps, entries };
}
