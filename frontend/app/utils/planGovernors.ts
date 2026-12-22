import { wordCount, wordKey } from '@/utils/planWords';

/**
 * WHAT TURNS WORDS ROUND. «Я не говорю, что Христос отвергает сомневающихся» cut to «Христос отвергает сомневающихся»
 * says the opposite of what he said, and so does «Бог оставил его навсегда» without the «Но это ложь» after it. No list
 * of forbidden cuts ends, so the plan never cuts a sentence of his at all (`planSteps.ts`); this module answers the two
 * questions that are left:
 *
 * - which of his sentences may stand only together with their neighbour (`standTogether`);
 * - how far a part of a verse has to reach so that nothing left out of it turns it round (`wholeSense`).
 *
 * It reads only words that stand right there: a thought refuted a page later is not seen from here.
 */
export const DENIES = /(?<!\p{L})(?:не|ни|нет|нету|без|никто|никого|никому|никем|ничто|ничего|ничему|никогда|нигде|никуда|никак|никак(?:ой|ая|ое|ие|ого|их|им)|нельзя|невозможно|ні|немає|нема|ніхто|нікого|нікому|ніщо|нічого|ніколи|ніде|ніяк|жод(?:ен|на|не|ного|ної)|неможливо|not|no|never|nor|neither|none|nothing|nobody|cannot|without)(?!\p{L})|n['’]t(?!\p{L})/u;
/** A word that judges what was said: «это ложь», «якобы», «наоборот». */
export const JUDGES = /(?<!\p{L})(?:ложь|лжи|ложью|ложн\p{L}+|лжив\p{L}+|лже\p{L}+|солга\p{L}+|лга\p{L}+|неправд\p{L}+|обман\p{L}*|якобы|будто|мним\p{L}+|заблужд\p{L}+|ошиб\p{L}+|отверг\p{L}+|отриц\p{L}+|опроверг\p{L}+|выдум\p{L}+|миф\p{L}*|наоборот|напротив|иначе|на самом деле|брехн\p{L}+|хибн\p{L}+|оман\p{L}+|ніби|нібито|неначе|помил\p{L}+|запереч\p{L}+|навпаки|насправді|lies?|lying|lied|false(?:ly|hood)?|untrue|wrong|mistak\p{L}+|deceiv\p{L}+|as if|as though|supposedly|allegedly|myth|the opposite|on the contrary|in fact)(?!\p{L})/u;
/** What opens a condition, an exception, or somebody's words: it governs whatever follows it in the same breath. */
const OPENS = /(?<!\p{L})(?:если|ежели|только|лишь|кроме|пока|хотя|хоть|несмотря|разве|что|чтобы|говор\p{L}+|сказа\p{L}+|дума\p{L}+|счита\p{L}+|каж(?:ет|ут)ся|казал\p{L}+|якщо|тільки|лише|крім|поки|хоча|попри|хіба|що|щоб|каж(?:е|уть)|дума\p{L}+|вважа\p{L}+|здає\p{L}+|if|unless|only|except|until|though|although|despite|that|sa(?:y|ys|id)|think\p{L}*|thought|seem\p{L}*)(?!\p{L})/u;
const governs = (text: string): boolean => DENIES.test(text) || JUDGES.test(text) || OPENS.test(text);

/** Whether the words deny or judge something: a line that does so is never a mere way in to a verse. */
export const judges = (text: string): boolean => { const key = wordKey(text); return DENIES.test(key) || JUDGES.test(key); };

/** A clause that opens on its own «who»: «, и Бог…», «потом мы…» — cut from the breath before it, it still says who does it. */
const OWN_SUBJECT = /^(?:(?:и|потом|затем|і|й|та|потім|and|then)\s+)+(?:(?:я|ты|он|она|оно|мы|вы|они|ти|він|вона|воно|ми|ви|вони|i|you|he|she|it|we|they)(?!\p{L})|\p{Lu})/u;
/** Whether a clause of a long breath may stand apart from what is said before it there. */
export const standsAlone = (clause: string, breath: string): boolean => OWN_SUBJECT.test(clause) && !governs(wordKey(breath));

/** A sentence no longer than this may be no more than a word about the one before it. */
const SHORT_WORDS = 12;
const ANSWER_WORDS = 7;
const TURNS_BACK = /^(?:(?:но|однако|зато|нет|увы|але|проте|однак|ні|but|yet|however|no)(?!\p{L})|(?:и |но |но и |але |but )?(?:только если|если только|кроме|разве что|при условии|за исключением|тільки якщо|лише якщо|крім|хіба що|за умови|only if|unless|except|provided|as long as)(?!\p{L}))/u;
/** «Нет, …», «Неправда!», «Ничего подобного.» — at any length. */
const REFUSES = /^(?:(?:нет|ні|no)\s*[,.!—–-]|(?:неправда|ложь|ничего подобного|вовсе нет|отнюдь|наоборот|напротив|навпаки|нічого подібного|on the contrary|not at all)(?!\p{L}))/u;
/** «Так думает только враг», «Это не учение Христа». */
const SPEAKS_OF_IT = /^(?:и |но |але |but )?(?:это|этому|всё это|все это|так|такое|такому|таких|це|цьому|усе це|отак|this|that|so|such)(?!\p{L})/u;
const SAYS = /(?<!\p{L})(?:говор|дума|счита|рассужд|уч[иа]т|утвержда|каж|вважа|міркує|стверджу|sa(?:y|id)|think|teach|claim)/u;
/** «Фарисеи рассуждали так.», «Представьте, что…» — the words that follow are not his own claim. */
const POINTS_ON = /(?<!\p{L})(?:так|такое|следующее|вот что|вот как|отак|таке|ось що|this|thus|the following)[.:…]*$|(?<!\p{L})(?:представ(?:ь|ьте|им)|допустим|предположим|вообраз(?:и|ите|им)|уяв(?:и|іть|імо)|припустімо|imagine|suppose)(?!\p{L})/u;
/** «Первое: Бог далёк. Второе: Бог забыл» — the items of what was judged above them. */
const COUNTS = /^(?:(?:во|в|по)-\p{L}+(?:х|е|є|ге|тє)|перв|втор|трет|четв|пят|перш|друг|п['’ʼ]ят|first|second|third|fourth|fifth)\p{L}*/u;
/**
 * What opens each of two halves he sets side by side: «С одной стороны … С другой …», «Во-первых … Во-вторых …». «С другой»
 * by itself opens one only where a mark follows it or the first half stands before it.
 */
export const FIRST_HALF = /(?<!\p{L})(?:с одной стороны|во[- ]первых|з одного боку|по[- ]перше|on (?:the )?one hand|firstly)(?!\p{L})/iu;
export const LATER_HALF = /(?<!\p{L})(?:с другой стороны|(?:с другой|з іншого|з другого|on the other)(?=\s*[—–,])|(?<=с одной стороны[^]*)с другой|во[- ]вторых|в[- ]третьих|в[- ]четв[её]ртых|в[- ]пятых|з (?:іншого|другого) боку|(?<=з одного боку[^]*)з іншого|по[- ]друге|по[- ]третє|по[- ]четверте|on the other hand|(?<=on (?:the )?one hand[^]*)on the other|secondly|thirdly)(?!\p{L})/iu;
const unclosed = (text: string): boolean =>
  (text.match(/[«“„]/gu)?.length ?? 0) > (text.match(/[»”]/gu)?.length ?? 0) || (text.match(/"/g)?.length ?? 0) % 2 === 1;

/**
 * Whether the next sentence belongs to what he has said so far. `back`: it denies it, judges it, limits it or answers it.
 * `forward`: the words before it only announce it, put it in somebody's mouth, or have not closed their quotation.
 * `said` is everything that already stands together, `previous` its last sentence, `after` what is still to come in the
 * same thought.
 */
export type Tie = 'back' | 'forward';
const OPEN_QUESTION = /^(?:(?:и|но|а|итак|так|і|але|отже|and|but|so),?\s+)?(?:что|как|почему|зачем|кто|где|куда|когда|как(?:ой|ая|ое|ие)|що|як|чому|навіщо|хто|де|куди|коли|what|how|why|who|where|when)(?!\p{L}).*\?$/u;
export function standTogether(said: string, previous: string, next: string, after = ''): Tie | null {
  const [before, own] = [wordKey(previous), wordKey(next)];
  const short = wordCount(next) <= SHORT_WORDS;
  if (/:\s*$/u.test(previous) || (unclosed(said) && /[»”"]/u.test(`${next} ${after}`))) return 'forward';
  if (REFUSES.test(own) || (/\?["»”]*\s*$/u.test(previous) && wordCount(next) <= ANSWER_WORDS)) return 'back';
  if (OPEN_QUESTION.test(own)) return null;
  if (short && (TURNS_BACK.test(own) || JUDGES.test(own) || (SPEAKS_OF_IT.test(own) && (DENIES.test(own) || SAYS.test(own))))) return 'back';
  if (POINTS_ON.test(before) && wordCount(previous) <= SHORT_WORDS) return 'forward';
  // A judging word that judged nothing before it announces what follows: «Это самая старая ложь на свете. Бог тебя забыл.»
  if (wordCount(previous) <= SHORT_WORDS && JUDGES.test(before) && said.trim() === previous.trim()) return 'forward';
  return COUNTS.test(own) && JUDGES.test(wordKey(said)) ? 'forward' : null;
}

/** Somebody's words in a verse: «сказал безумец в сердце своем: нет Бога». What God, the Lord, Jesus or the writer himself says stands by itself. */
const REPORT = /(?<!\p{L})(?:сказа(?:л|ла|ли|но)|говорит|говорят|говорил[аи]?|говоря|скажет|скажут|дума(?:ет|ют|л|ли)|сказа(?:в|ла)|каже|кажуть|говорить|говорять|кажучи|думає|думають|said|saith|says?|saying|thinketh|thought)(?!\p{L})/gu;
const HIS_WORD = /истинно,? говорю|поправді кажу|verily i say|truly i (?:say|tell)|(?<!\p{L})(?:я|господь|бог|иисус|христос|дух|ісус|господь|i|lord|god|jesus)\s+(?:\p{L}+\s+)?(?:сказа\p{L}+|говор\p{L}+|скажет|каже|said|saith|says?)|(?<!\p{L})(?:сказа\p{L}+|говор\p{L}+|каже|said|saith)\s+(?:\p{L}+\s+)?(?:я|господь|бог|иисус|христос|ісус|i|lord|god|jesus)(?!\p{L})/gu;
const anothersWord = (text: string): boolean => (text.match(REPORT)?.length ?? 0) > (text.match(HIS_WORD)?.length ?? 0);
/** «Так как вы сделали это одному из сих братьев Моих меньших, то сделали Мне»: a reason named first waits for what it brings. */
const REASON_FIRST = /(?<!\p{L})(?:так как|поскольку|оскільки|inasmuch as)(?!\p{L})/u;
/** The word that makes a question of a sentence: a phrase that has it is still seen to ask, however short it is cut. */
const ASKS = /(?<!\p{L})(?:ли|разве|неужели|что|кто|кого|кому|как|где|куда|откуда|почему|зачем|доколе|сколько|чи|хіба|невже|що|хто|як|де|куди|чому|навіщо|доки|how|what|who|whom|where|why|when|shall|will|is|are|do|does|did|hath|have)(?!\p{L})/u;
const REASON = /,(?=\s(?:потому,? что|тому,? що|because)\s)/gu;
/** «…своего, а не того, что угодно Христу»: a phrase never ends on a word that waits for the next one. */
const WAITS = /(?<!\p{L})(?:то|того|тому|тем|том|тот|та|те|тех|тих|тим|той|those|such)$/u;
const CONDITION = /(?<!\p{L})(?:если|ежели|якщо|коли б|if|unless|except)(?!\p{L})/u;
const PURPOSE = /,\s(?:чтобы|чтоб|дабы|ибо|потому что|щоб|бо|тому що|that ye|that you|so that|because)(?!\p{L})/u;
/** What follows and limits or sets against: «все мне позволительно, но не все полезно». */
/** A part that opens on the other side of a contrast: «а о другом нерадеть» answers the clause before it. */
const OTHER_SIDE = /^[\s«"„“]*(?:но|а|однако|зато|але|проте|but|yet)(?!\p{L})/u;
const LIMITS = /^[\s,;:—–-]*(?:но|а|однако|если|только|кроме|разве|пока|доколе|але|та не|проте|якщо|тільки|крім|хіба|but|if|unless|except|only|until)(?!\p{L})/u;

/** The words as they compare, letter under letter: only then a place found in them is a place of the text. */
const lettersAsKeys = (text: string): string => Array.from(text, (letter) => { const key = wordKey(letter); return key.length === letter.length ? key : letter.toLowerCase(); }).join('');

/** Where a sentence of a verse ends: after its mark, before a capital — «Господи! пошли другого» goes on. */
const SENTENCE_END = /[.!?…]+["»”)]*(?=\s+["«“„(]*\p{Lu}|\s*$)/gu;
type Span = [start: number, end: number];
/** What a condition brings is said with it when no more words than this are left in the sentence. */
const CONSEQUENCE_WORDS = 6;
/** «Не всякий, говорящий Мне: Господи! Господи! войдет…»: a call after a colon does not close the sentence it stands in. */
const CALLED = /:\s*["«“„]?\p{Lu}[^.:;!?]{0,40}!$/u;
const GOES_ON = /^\s*\p{Lu}[^.:;!?]{0,40}!["»”]?,?\s+\p{Ll}/u;

function sentencesOf(text: string): Span[] {
  const sentences: Span[] = [];
  let opened = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = (match.index ?? 0) + match[0].length;
    if (CALLED.test(text.slice(opened, end)) && GOES_ON.test(text.slice(end))) continue;
    sentences.push([opened, end]);
    opened = end;
  }
  if (opened < text.length) sentences.push([opened, text.length]);
  return sentences;
}

/** Where what limits a statement ends, when it follows at `closed`: «но не все полезно». */
function limitAfter(text: string, closed: number, sentenceEnd: number): { limit: number; end: number } | null {
  if (!LIMITS.test(wordKey(text.slice(closed, sentenceEnd)))) return null;
  const stop = text.slice(closed, sentenceEnd).replace(/^[\s;]+/u, (marks) => ' '.repeat(marks.length)).indexOf(';');
  const limit = stop < 0 ? sentenceEnd : closed + stop;
  // «…, но преобразуйтесь обновлением ума вашего, чтобы…»: what it is for adds to the limit and does not change it.
  const purpose = text.slice(closed + 1, limit).search(PURPOSE);
  return { limit, end: purpose < 0 ? limit : closed + 1 + purpose };
}

/**
 * A part of a verse, widened until what is left out does not turn it round. To the left it takes in, up to the last
 * semicolon or full stop, a denial, a condition or another's word that governs it; to the right — what limits it; and a
 * question goes on to its answer, as far as the place goes. An answer takes the question before it in its verse, which
 * begins at `verse`: «станем есть и пить» answers «если мертвые не воскресают?» — unless its own sentence says who speaks.
 * What governs it may stand in another part shown beside it (`shown`): «Никакой слуга не может служить двум господам, … а о
 * другом нерадеть» needs no more.
 */
export function wholeSense(text: string, [from, to]: Span, verse = from, shown: readonly Span[] = []): Span {
  const sentences = sentencesOf(text);
  const at = (place: number) => Math.max(0, sentences.findIndex(([, end]) => place < end));
  // «Не имею никого…, потому что все ищут своего»: the reason is a statement of its own, the denial before it is not its.
  const reason = (place: number) => Array.from(text.slice(0, place).matchAll(REASON)).at(-1)?.index ?? -1;
  const edge = (place: number) => Math.max(sentences[at(place)][0], text.lastIndexOf(';', place - 1) + 1, reason(place) + 1);
  const trimmed = (place: number) => place + (/^\s*/u.exec(text.slice(place))?.[0].length ?? 0);

  const unseen = (begin: number, end: number) => Array.from(text.slice(begin, end), (letter, at) => (shown.some(([a, b]) => begin + at >= a && begin + at < b) ? ' ' : letter)).join('');
  // It is taken in from the word that governs it, not from the head of the sentence: «…не может служить двум господам».
  const left = lettersAsKeys(unseen(edge(from), from));
  const governor = Math.min(...[DENIES, JUDGES, CONDITION].map((word) => word.exec(left)?.index ?? Infinity));
  let start = anothersWord(left) ? trimmed(edge(from)) : governor < Infinity ? edge(from) + governor : from;
  // «а о другом нерадеть» goes back to the clause it is set against.
  if (start === from && OTHER_SIDE.test(wordKey(text.slice(from, to)))) {
    const before = text.slice(edge(from), from).replace(/[\s,;:—–-]+$/u, '');
    const opened = Math.max(...[',', ';', ':', '—', '–'].map((mark) => before.lastIndexOf(mark)));
    start = trimmed(edge(from) + opened + 1);
    if (!unseen(start, from).trim()) start = from;
  }

  let last = at(Math.max(from, to - 1));
  let end = to;
  // «если кто скажет вам: вот, здесь Христос» waits for «не верьте»: a short end of the sentence is said too.
  const rest = text.slice(end, sentences[last][1]);
  if (start < from && CONDITION.exec(left)?.index === governor && wordCount(rest) <= CONSEQUENCE_WORDS) end = sentences[last][1];
  const clauseEnd = (place: number) => { const stop = text.slice(place, sentences[last][1]).search(/[,;:—–]/u); return stop < 0 ? sentences[last][1] : place + stop; };
  // «Бога никто не видел»: the denial may come after the words it denies.
  if (DENIES.test(wordKey(text.slice(end, clauseEnd(end))))) end = clauseEnd(end);
  if (WAITS.test(wordKey(text.slice(start, end))) && /^,\s*(?:что|кто|котор|когда|чтоб|що|хто|який|яка|яке|які|коли|that|which|who)/u.test(wordKey(text.slice(end)))) end = clauseEnd(end + 1);
  // «…не хотел идти ныне, а придет, когда ему будет удобно»: what limits it may follow its clause, or be shown beside it.
  const closed = clauseEnd(end);
  const limited = limitAfter(text, closed, sentences[last][1]);
  if (limited) {
    // «…не хотел идти ныне, … когда ему будет удобно» without «а придет» would say that he refused to come at his ease.
    const opens = clauseEnd(Math.min(closed + 1, sentences[last][1]));
    if (!shown.some(([a, b]) => a < limited.limit && b > closed)) end = limited.end;
    else if (wordCount(unseen(closed, opens)) > 1) end = opens;
  }
  if (REASON_FIRST.test(`${left} ${wordKey(text.slice(start, end))}`)) end = Math.max(end, clauseEnd(Math.min(clauseEnd(end) + 1, sentences[last][1])));
  const asks = (index: number) => /\?["»”)]*$/u.test(text.slice(...sentences[index]));
  const own = text.slice(...sentences[at(from)]);
  for (let before = at(from) - 1; !asks(last) && !own.match(REPORT) && before >= 0 && sentences[before][0] >= verse && asks(before); before -= 1) start = trimmed(sentences[before][0]);
  // «Долго ли вы будете нерадеть…» asks as it stands; with an answer after it, the question goes on to the answer.
  const seenToAsk = last === sentences.length - 1 && start <= from && ASKS.test(wordKey(text.slice(start, end)).split(/\s+/u).slice(0, 3).join(' '));
  if (asks(last) && !seenToAsk) {
    while (last + 1 < sentences.length && asks(last)) last += 1;
    end = sentences[last][1];
  }
  return [start, end];
}

/** A clause that only reports or intends: «не думайте, что Я пришел нарушить закон» does not say «Я пришел нарушить закон». */
const HANGS = /^[\s«"„“]*(?:что|чтобы|чтоб|дабы|будто|якобы|что бы|що|щоб|ніби|that|lest)(?!\p{L})/u;
/** Whether a phrase of a verse still says by itself what its clause says. */
export function phraseStands(text: string, [from, to]: Span, [start, end]: Span): boolean {
  if (judges(text.slice(from, start)) || judges(text.slice(end, to))) return false;
  return !HANGS.test(wordKey(text.slice(from, start))) || wholeSense(text, [from, to])[0] === from;
}
