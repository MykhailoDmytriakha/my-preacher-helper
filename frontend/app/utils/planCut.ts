import { DENIES, FIRST_HALF, JUDGES, LATER_HALF, standTogether } from '@/utils/planGovernors';
import { wordKey } from '@/utils/planWords';

import type { Tie } from '@/utils/planGovernors';

/**
 * WHAT MAY BE CUT FROM A SENTENCE OF HIS. A line of the plan is one glance, so the model crosses words out of his
 * sentence; but «Христос отвергает сомневающихся» left of «Я не говорю, что Христос отвергает сомневающихся» says the
 * opposite of what he said. A line may leave words out only when
 *
 * - every word that stands is his, in his order; a changed ending is allowed where it cannot change who does what to whom;
 * - nothing left out governs what stays: a denial, somebody else's or a rejected opinion, a condition or an exception,
 *   the second half of a contrast, a word that narrows the one who acts;
 * - the one who acts and the verb stand as he gave them.
 *
 * What may not be left out is put back, a piece at a time, so the line is the shortest that says what he said; at worst
 * it is his sentence in full. There is no limit of words: a long line is seen at a glance worse, a turned one is preached.
 * A list of words is no grammar, so a doubt falls to the longer side: an unknown head of «…, что» stays.
 */
const CONDITION = /^(?:словно|наче|мов|ли|бы|б|би|чи|would|could|might|whether|если|ежели|пока|хотя|хоть|несмотря|кроме|помимо|вместо|только|лишь|разве|даже|иначе|условии|исключением|мере|якщо|поки|хоча|попри|окрім|крім|замість|тільки|лише|хіба|навіть|if|unless|until|though|although|despite|except|only|while|provided|even)$/u;
/** A word of doubt, or one that tells how many or how often: without it he says more than he said. */
const NARROWS = /^(?:сомнева\p{L}+|сомнени\p{L}+|сомнительн\p{L}+|вряд|боюсь|опаса\p{L}+|маловероятн\p{L}+|сумнів\p{L}+|навряд|doubt\p{L}*|возможно|вероятно|наверно\p{L}*|пожалуй|можливо|мабуть|perhaps|maybe|probably|почти|едва|редко|иногда|порой|некотор\p{L}+|немног\p{L}+|мало|отчасти|большинств\p{L}+|майже|ледь|рідко|іноді|деяк\p{L}+|багато|мало|частково|almost|hardly|rarely|seldom|sometimes|some|few|many|partly|most)$/u;
/** Doubt or irony set apart by a comma: «кажется, …», «ну конечно, …». */
const HEDGE = /^(?:кажется|казалось|видимо|повидимому|похоже|вероятно|возможно|наверно\p{L}*|пожалуй|конечно|здається|здавалося|мабуть|либонь|певно|можливо|seemingly|apparently|perhaps|maybe|probably|possibly)$/u;
const CONTRAST = /^(?:но|а|однако|зато|але|проте|однак|та|but|yet|however)$/u;
/** «А» only sets one thing beside another: it turns what was denied before it, or what it denies itself. */
const BESIDE = /^а$/u;
/** «В то время как», «тогда как»: the other side of a contrast, opened by several words; «while» is a condition above. */
const AGAINST = /(?<!\p{L})(?:[ву] то(?: же)?(?: самое)? время,? как|[ву] той(?: же)?(?: самий)? час,? як|(?:тогда|между тем),? как|(?:тоді|тим часом),? як|whereas|whilst)(?!\p{L})/giu;
const WHEN = /^(?:когда|коли|when)$/u;
/** «…настолько, насколько», «движим тем, что» — a word that waits for the clause after it. */
const WAITS = /^(?:иначе|следующее|інакше|то|том|тем|того|тому|та|те|тот|так|таков\p{L}*|такой|такая|такие|настолько|столько|тогда|те|тих|тим|такий|настільки|such|so|those)$/u;
const FACT = /^(?:то|те|том|тем|тому)$/u;
const PURPOSE = /^(?:чтоб|чтобы|щоб)$/u;
const THAT = /^(?:словно|неначе|наче|что|чтоб|чтобы|будто|якобы|що|щоб|ніби|нібито|that|lest)$/u;
/** «…об Епафрасе, говоря, что тот имеет ревность»: who «тот» is was said before. */
const SAID_BEFORE = /^(?:тот|та|те|той|ті)$/u;
const BECAUSE = /^(?:ведь|ибо|потому|поскольку|бо|адже|because|since)$/u;
/** What makes a question of a sentence: without it the rest says it, or says nothing. */
const ASKS = /^(?:почему|отчего|зачем|как|что|кто|кого|кому|где|куда|откуда|когда|сколько|какой|какая|какое|какие|чому|навіщо|як|що|хто|де|куди|коли|скільки|why|how|what|who|whom|where|when|which)$/u;
/** «Один сказал…, а другой…»: the one waits for the other. */
const ONE = /^(?:один|одн(?:а|о|и|у|ого|ому|им|ой|ом|их|ими|ієї|ій)|перв(?:ый|ая|ые|ого|ому|ым|ой|ую)|перш(?:ий|а|ого|ому)|one|first)$/u;
const OTHER = /^(?:друг\p{L}+|втор\p{L}+|інш\p{L}+|друг\p{L}+|other|another|second)$/u;
/** The other words that open two halves, each at its clause; `anywhere`: the first may stand inside, «служишь либо Богу, либо…». */
const HALVES: { first: RegExp; later: RegExp; anywhere?: true }[] = [
  { first: /^(?:либо|или|або|either)$/u, later: /^(?:либо|или|або|or)$/u, anywhere: true },
  { first: /^(?:чем|чим|то)$/u, later: /^(?:тем|тим|то)$/u },
];
/** «Ты служишь либо Богу либо маммоне» — the same inside one clause. */
const EITHER = /^(?:либо|або)$/u;
const SPOKEN_HALVES = new RegExp(`${FIRST_HALF.source}|${LATER_HALF.source}`, 'giu');
/** A pronoun that stands for a thing by itself, with no noun after it. */
const ITSELF = /^(?:себе|себя|собой|нам|нас|нами|вам|вас|вами|мне|меня|мной|тебе|тебя|тобой|ему|него|нему|ним|нем|ей|ней|нее|им|них|ними|собі|себе|собою|мені|тобі|йому|нього|нею|неї)$/u;
/** «Говорю», «свидетельствую» — whoever speaks so speaks for himself. */
const tells = (key: string): boolean => SAYS.test(key) && !(/[ую]$/u.test(key) && !/^мнени/u.test(key));
const ABOUT = /^(?:об?|про|about|of)$/u;
const LIKENS = /^(?:напомина|означа|значит|нагаду|remind|mean)/u;
const IS = /^(?:это|це)$/u;
const EXISTS = /^(?:есть|є)$/u;
const WHY = /^(?:почему|отчего|зачем|чому|навіщо|why)$/u;
/** «Мы видим, как они приближаются» — the same as «что» after a word that shows. */
const HOW = /^(?:как|як|how)$/u;
/** «Больше, чем…»: a comparison stands with both its sides. */
const THAN = /^(?:чем|нежели|ніж|аніж|than)$/u;
const RELATIVE = /^(?:котор\p{L}+|кто|кого|кому|кем|чей|чья|чье|чьи|котр\p{L}+|який|яка|яке|які|якого|якому|якій|яких|хто|who|whom|whose|which)$/u;
const PARTICIPLE = /(?:[уюая]щ|вш|[её]нн|анн|янн)(?:ий|ая|ее|ое|ие|ые|ый|его|ого|ему|ому|им|ым|ем|ом|ей|ой|ую|их|ых|ими|ыми)(?:ся)?$/u;
const WHERE = /^(?:где|куда|откуда|де|куди|звідки|where)$/u;
/** «Принося себя», «не останавливаясь», «движимый радостью»: an action that belongs to the verb beside it. */
const GERUND = /(?:[^\P{L}аеёиоуыэюяь]я|[аеиюуяо]я|[жшчщ]а|[аеиоуыя]вши?|[аеиоуяю]чи)(?:сь)?$/u;
const NO_GERUND = /^(?:земля|воля|семья|неделя|буря|время|имя|пламя|племя|знамя|судья|доля|история|церковь|моя|твоя|своя|вся|душа|ноша|чаша|свеча|дача|удача|встреча)$|(?:т|ть|л[аои]?|м|шь|й|[иыао]й|ая|ое|ее|[иы]е)ся$/u;
/** A verb of saying or thinking: whose words follow? */
const SAYS = /^(?:призыва|предупрежда|обращается|напомина|свидетельств|заклика|звертається|шепч|шепта|крич|тверд(?:ит|ят|ил)|внуша|убежд|обеща|клян|отвеча|ответил|восклиц|спрашив|предлага|мечта|верят|шепоч|крича|обіця|перекон|відповіда|promis|whisper|говор|сказа|скаж|рассказ|счита|дума|полага|утвержд|учи[тл]|уча[тщ]|увер[ея]|пиш|писа|отмеча|возража|предполага|надее|мнени|словам|версии|вважа|каж[еу]|мовл|гада|стверджу|навча|пише|думк|sa(?:y|id)|tell|told|think|thought|claim|believ|suppos|argu|writ|wrote|opinion|according)/u;
/** «…пророк, возможно, даже и выше, сказал» — with the quotation gone, nothing is left but that somebody spoke. */
export const onlySays = (before: string, after: string): boolean => SAYS.test(bare(/[\p{L}\p{M}]+(?=[^\p{L}]*$)/u.exec(before)?.[0] ?? ''))
  && !Array.from(after.matchAll(WORD), ([word]) => bare(word)).some((key) => DENIES.test(key) || (looksVerb(key) && !INFINITIVE.test(key)));
const SPEECH = /^(?:говор|сказа|скаж|пиш|писа|отвеча|ответ|каже|мов|відпов|say|said|says|wr[io]t)/u;
/**
 * The words that hang on a quotation after it: «говорит: «…», принося себя в жертву живую». With the quotation gone to
 * the verse, the one who only speaks would be the one who does it; null where they belong to another verb.
 */
export function hangsOnQuote(before: string, after: string): string | null {
  const speaks = SPEECH.test(bare(/[\p{L}\p{M}]+(?=[^\p{L}]*$)/u.exec(before)?.[0] ?? ''));
  const phrase = /^\s*,\s*[^.,;:!?]+/u.exec(after)?.[0];
  return speaks && phrase && clausesIn(phrase).some(actsAlong) ? phrase : null;
}
/** Whose word is his word too, and the openings that only show what follows: cut, they take nothing away. */
const TRUSTED = /^(?:писани|библи|бог|господ|иисус|христ|дух|апостол|павел|петр|иоанн|иаков|матфе|марк|лук|давид|соломон|моисе|исаи|иереми|пророк|евангели|псалом|псалмопев|письм|бібл|ісус|апостол|петро|іван|матві|лука|пророк|євангел|scripture|bible|god|lord|jesus|christ|paul|peter|john|david|moses|prophet|gospel|apostle)/u;
/** The same, where they stand as the one who speaks. */
const SPEAKER = /^(?:писание|библия|бог|господь|иисус|христос|дух|апостолы?|павел|петр|иоанн|иаков|матфей|марк|лука|давид|соломон|моисей|исаия|иеремия|пророки?|евангелие|псалом|псалмопевец|послание|письмо|біблія|ісус|петро|іван|матвій|євангеліє|псалмоспівець|scripture|bible|god|lord|jesus|christ|paul|peter|john|david|moses|prophets?|gospel|apostles?)$/u;
/**
 * Who speaks in these words, when his word is his word too: the one who stands as the subject, or whose «words» they are.
 * «Враг сказал о Христе», «искуситель сказал Иисусу» — there another speaks. English has no cases: he stands before the verb.
 */
const speakerIn = (words: Word[]): Word | undefined => {
  const says = words.findIndex(({ key }) => tells(key));
  return words.find(({ key }, at) => (SPEAKER.test(key) && !words.slice(Math.max(0, at - 2), at).some((word) => PREPOSITION.test(word.key)) && !(/^[a-z]/u.test(key) && says >= 0 && says < at))
    || (TRUSTED.test(key) && words.slice(Math.max(0, at - 2), at).some((word) => /^сл[оі]в/u.test(word.key))));
};
const SHOWS = /^(?:свидетельствую|свідчу|происходит|случается|получается|відбувається|вид(?:им|ел[аи]?|ите|но)|увид\p{L}+|зна(?:ем|ете|ю)|поним\p{L}+|помн\p{L}+|вспомн\p{L}+|обнаружи\p{L}+|узна[её]\p{L}+|бывает|очевидно|ясно|известно|понятно|важно|нужно|интересно|удивительно|поразительно|замет\p{L}+|обрат\p{L}+|подчеркива\p{L}+|показыва\p{L}+|напомина\p{L}+|означа\p{L}+|значит|бачи\p{L}+|знає\p{L}+|пам['’ʼ]ята\p{L}+|зрозуміло|відомо|важливо|цікаво|помі[тч]\p{L}+|показу\p{L}+|означає|see|saw|know|understand|remember|notice|clear|important|interesting|shows?|means?)$/u;
/** Words that only join or point: cut, they leave the sentence what it was. */
const FILLER = /^(?:ктото|когото|комуто|кемто|чтото|чемуто|комусь|хтось|щось|somebody|someone|something|когдато|однажды|некогда|буквально|например|постоянно|и|да|же|ведь|значит|следовательно|наконец|стало|вот|ну|так|тут|там|здесь|сегодня|теперь|итак|поэтому|потому|тогда|затем|потом|также|тоже|уже|еще|просто|именно|действительно|поистине|конечно|вообще|собственно|далее|снова|опять|очень|весьма|совсем|сам|сама|само|сами|себе|себя|это|эта|этот|эти|этого|этой|этом|этим|эту|то|та|тот|те|той|того|такой|такая|такое|такие|свой|своя|свое|свои|своего|своей|своих|свою|своем|своим|наш|наша|наше|наши|нашей|нашего|нашу|его|ее|их|мой|моя|мое|мои|твой|ваш|ваша|ваше|ваши|был|была|было|были|есть|быть|я|ты|мы|вы|нам|нас|вам|вас|мне|тебе|апостол|пророк|господь|і|й|та|ж|же|це|ця|цей|ці|цього|цієї|то|тут|там|сьогодні|тепер|отже|тому|тоді|потім|також|теж|вже|ще|просто|саме|дійсно|звичайно|знову|дуже|свій|своя|своє|свої|його|її|їх|наш|був|була|було|були|є|бути|я|ти|ми|ви|нам|нас|вам|вас|and|so|then|now|here|there|also|too|just|indeed|very|the|a|an|this|that|these|those|his|her|its|their|our|your|my|is|are|was|were|be|been|i|you|we|it)$/u;
const PREPOSITION = /^(?:спустя|согласно|вопреки|благодаря|ради|против|кроме|в|во|на|по|с|со|из|изо|для|к|ко|от|ото|у|о|об|обо|за|под|над|при|через|после|перед|между|среди|около|до|ради|внутри|з|із|зі|від|біля|після|між|серед|заради|про|in|on|at|by|with|from|for|to|of|after|before|among|between|through|about|into|over|under)$/u;
/** Turns of speech that stand between words and say nothing of them. */
const ASIDE = /(?<!\p{L})(?:все[- ](?:еще|ещё|же|таки)|всё[- ](?:еще|ещё|же|таки)|со своей стороны|в реальности|по сути|в сущности|в итоге|в конце концов|для этого|в это время|в тот момент|в такие моменты|в первую очередь|прежде всего|в частности|в целом|в жизни|зі свого боку|насамперед|по суті|зрештою|in the end|of course|after all|in fact)(?!\p{L})/giu;
const JOINER = /^(?:и|а|но|да|или|либо|же|і|й|та|але|або|чи|and|but|or)$/u;
const VERB = /[еи]мся$|(?:[гк]л[аои]|ш[её]л|шл[аои]|(?:нес|вез|пас|рос|лез)л[аои]|[еиуюая]т|[её]т|ть|ти|чь|[еиё]шь|[еиё]те|йте|[аеиоуыяё]л[аои]?|ло|[іиє]ть|[ую]ть|[ая]ть|[аеиіоуя]в|ємо|имо)(?:ся|сь)?$/u;
/** How a thing is done: «неизбежно», «добровольно»; an adjective or a noun ends otherwise. */
const ADVERB = /^(?!\p{L}+ств[оа]$|дело$|слово$|тело$|добро$|зло$|небо$|место$|право$|лицо$)\p{L}{3,}(?:но|ко|ло|во|ро|ски|ly)$/u;
const INFINITIVE = /(?:ть|ти|чь)(?:ся|сь)?$/u;
const SUCH = /^так(?:ой|ая|ое|ие|ого|ому|им|ую|их)$/u;
const PREDICATE = /^(?:важно|нужно|надо|можно|нельзя|пора|должн\p{L}+|это|есть|важливо|треба|можна|слід|це|є|is|are|will|must|should|can|do|does)$/u;
/** Nouns that end as verbs do: «ревность», «путь», «завет», «начало». */
const NOUN = /сть$|^(?:путь|смерть|мать|печать|благодать|память|плоть|кровать|треть|четверть|(?:от|со|при)?вет|завет|обет|свет|цвет|предмет|дел[ао]?|сил[аы]?|тел[ао]?|начал[ао]|школ[аы]?|ангел[аы]?|апостол[аы]?|престол[аы]?|идол[аы]?|земли|мысли|стол|угол|пепел|орел|осел|посел|узел|смысл[аы]?)$/u;
const looksVerb = (key: string): boolean => key.length > 3 && VERB.test(key) && !NOUN.test(key);
/** An adjective before its noun narrows it: «ложная вера губит» is not «вера губит». */
const ADJECTIVE = /(?:[ыио]й|[ая]я|[ое]е|[ыи]е|[ое]го|[ое]му|[ыи]х|[ыи]м|[ую]ю|[ыи]ми|[ії]й|[еє]|ої|ою)$/u;

/** Endings a word may change and stay the same word; «принял» and «принес» part in their stems. */
const ENDING = /^(?:|[аяоеёиыуюьйтлі їє]|[ое]й|[иы]й|ая|яя|ое|ее|[иы]е|[ое]го|[ое]му|[оеё]м|[иы]м|[иы]х|[иы]ми|ую|юю|[ое]ю|[ая]м|[ая]ми|[ая]х|[ое]в|ью|ия|ию|ии|ием|иям|ий|овь|ви|овью|[еиуюаяё]т|[еиё]шь|[еиё]те|[еияа]ть|ть|ти|л[аои]|[еияа]л[аои]?|йте|[іи]в|[іи]й|[иі]х|[иі]м|ої|єю|ові|еві|ам|ів|їв|[уюаяиї]ть|в|ла|мо|є?мо|s|es|d|ed|ing|['’]s)(?:ся|сь)?$/u;
function sameForm(a: string, b: string): boolean {
  if (a === b) return true;
  let same = 0;
  while (same < Math.min(a.length, b.length) && a[same] === b[same]) same += 1;
  return same >= 3 && ENDING.test(a.slice(same)) && ENDING.test(b.slice(same));
}

/** «Дело Божье», «Своей Церкви», «Он»: a capital of reverence, not of a name. */
const REVERED = /^(?:бож|отец|отц|сын|спасител|творе?ц|церк|слов|вс?[её]?вышн|син|рятівник|творець|father|son|saviour|savior|creator|church|word|almighty)/u;
const WHOSE_WORDS = /^(?:словами|словом|words)$/u;
/** A need of more than one thing. */
const SEVERAL = /^(?:необходимы|нужны|важны|потребны|потрібні|необхідні|важливі)$/u;
/** Of the names he leans on, the people: what one of them did was not done by another. */
const PERSON = /^(?:павел|петр|иоанн|иаков|матфе|марк|лук|давид|соломон|моисе|исаи|иереми|петро|іван|матві|лука|paul|peter|john|david|moses)/u;
export const isPerson = (word: string): boolean => PERSON.test(bare(word));
/** Words with a capital that tell nothing of whom a step is about: he says them of any step. */
export const isKnownName = (word: string): boolean => {
  const key = bare(word);
  return TRUSTED.test(key) || REVERED.test(key) || FILLER.test(key) || ITSELF.test(key) || OWN_WHO.test(key);
};

/** Fewer words than this are no statement of their own. */
const LEAST_WORDS = 4;

type Word = { text: string; key: string; start: number; end: number; idle: boolean };
type Clause = { words: Word[]; start: number; end: number; sentence: number; mark: string; part: number; /** The words that open it as the other side of a contrast. */ against?: Word[] };
/** One of the halves he set side by side: the words that open it, and its clauses. */
type Half = { opens: Word[]; clauses: Clause[] };
/** What forbids a cut, and the words to put back for it. */
type Refusal = { why: string; back: Word[]; /** The clause put back whole because it hangs on another: in a long line it may go whole instead. */ hangs?: Clause };

/** The word without its hyphen and apostrophe; «don't» and «don’t» keep theirs, for it is the denial. */
const bare = (text: string): string => {
  const key = wordKey(text);
  return /n[’ʼ']t$/u.test(key) ? key.replace(/[’ʼ]/gu, "'") : key.replace(/[-’ʼ']/gu, '');
};
const WORD = /[\p{L}\p{M}\p{N}]+(?:[-'’ʼ][\p{L}\p{M}\p{N}]+)*/gu;
/** A clause that opens on its own «who», or on a word that needs none («важно…»), begins a statement of its own. */
const OWN_WHO = /^(?:я|ты|он|она|оно|мы|вы|они|это|эта|этот|эти|важно|нужно|надо|можно|нельзя|пора|ти|він|вона|воно|ми|ви|вони|це|ця|цей|ці|важливо|треба|можна|слід|i|you|he|she|it|we|they|this|these)$/u;
const THEN = /^(?:потом|затем|потім|then)$/u;
const joins = ({ key }: Word): boolean => JOINER.test(key) || THEN.test(key);
/** «Неохотно», «недостоин» deny inside the word; «небо», «неделя», «неизбежно» do not. */
const UN = /^не(?!б[оае]|дел[яеиюь]|жн|мног|скольк|котор|редк|пременн|избежн|сомненн|обходим|однократ|вест|мец|рв)\p{L}{4,}/u;
const governor = (word: Word): boolean => DENIES.test(word.key) || JUDGES.test(word.key) || CONDITION.test(word.key) || NARROWS.test(word.key) || UN.test(word.key);

/** His sentences taken apart at their marks; a clause after «, и он…», «; », a full stop begins another statement. */
function clausesIn(said: string): Clause[] {
  const spans = (pattern: RegExp) => Array.from(said.matchAll(pattern), (match) => [match.index ?? 0, (match.index ?? 0) + match[0].length]);
  const against = spans(AGAINST);
  const asides = [...spans(ASIDE), ...spans(SPOKEN_HALVES), ...against];
  const clauses: Clause[] = [];
  let [from, sentence, part] = [0, 0, 0];
  const close = (to: number, mark: string) => {
    const words = Array.from(said.slice(from, to).matchAll(WORD), (match): Word => {
      const [key, start] = [bare(match[0]), from + (match.index ?? 0)];
      return { text: match[0], key, start, end: start + match[0].length, idle: FILLER.test(key) || JOINER.test(key) || asides.some(([begins, ends]) => start >= begins && start < ends) };
    });
    const before = clauses[clauses.length - 1];
    if (words.length) {
      const own = words.find((word) => !joins(word));
      if (before && (before.sentence !== sentence || before.mark === ';' || (joins(words[0]) && own && before.mark !== ':' && (OWN_WHO.test(own.key) || /^\p{Lu}/u.test(own.text))))) part += 1;
      const opening = against.find(([begins]) => begins === words.find((word) => !joins(word))?.start);
      clauses.push({ words, start: words[0].start, end: to, sentence, mark: mark.trim(), part, ...(opening && { against: words.filter(({ start }) => start >= opening[0] && start < opening[1]) }) });
    } else if (before && mark) before.mark = mark.trim();
    from = to + mark.length;
  };
  // The other side of a contrast is a clause of its own though no comma was dictated before it, or one stands inside it.
  const marks = Array.from(said.matchAll(/[.!?…]+(?=["»”)]*(?:\s|$))|[,;:](?=["»”]*\s|$)|\s[—–-](?=\s)/gu), ({ 0: mark, index = 0 }) => ({ mark, index }))
    .filter(({ index }) => !against.some(([begins, ends]) => index > begins && index < ends));
  for (const { mark, index } of [...marks, ...against.map(([index]) => ({ mark: '', index }))].sort((a, b) => a.index - b.index)) {
    if (!mark && Array.from(said.slice(from, index).matchAll(WORD), ([word]) => bare(word)).every((key) => JOINER.test(key))) continue;
    close(index, mark);
    if (/[.!?…]/u.test(mark) && /^["»”)]*\s+["«“„(]*[\p{Lu}\p{N}]/u.test(said.slice(index + mark.length))) sentence += 1;
  }
  close(said.length, '');
  return clauses;
}

/** The halves he set side by side; those opened by the words of `SPOKEN_HALVES` may stand in two sentences. */
function pairsIn(said: string, clauses: Clause[]): Half[][] {
  const spoken = Array.from(said.matchAll(SPOKEN_HALVES), (match) => [match.index ?? 0, (match.index ?? 0) + match[0].length]);
  const halves = (starts: Clause[], opens: (clause: Clause) => Word[]): Half[] => starts.map((clause, at) => {
    const [from, to] = [clauses.indexOf(clause), starts[at + 1] ? clauses.indexOf(starts[at + 1]) : clauses.length];
    return { opens: opens(clause), clauses: clauses.slice(from, to).filter(({ sentence }) => sentence === clause.sentence) };
  });
  const upTo = (words: Word[], last: Word | undefined) => words.slice(0, words.indexOf(last as Word) + 1);
  const opened = clauses.filter(({ words }) => spoken.some(([begins]) => words.some(({ start }) => start === begins)));
  const pairs = [halves(opened, ({ words }) => {
    const own = words.filter(({ start }) => spoken.some(([begins, ends]) => start >= begins && start < ends));
    return upTo(words, own[0]).every((word) => word === own[0] || joins(word)) ? upTo(words, own[own.length - 1]) : own;
  })];
  for (let at = 0; at <= (clauses[clauses.length - 1]?.sentence ?? -1); at += 1) {
    const own = clauses.filter(({ sentence }) => sentence === at);
    const leads = ({ words }: Clause) => words.find((word) => !/^(?:и|і|й|а|and)$/u.test(word.key)) ?? words[0];
    for (const { first, later, anywhere } of HALVES) {
      const one = own.find((clause) => (anywhere ? clause.words.some(({ key }) => first.test(key)) : first.test(leads(clause).key)));
      const rest = one ? own.slice(own.indexOf(one) + 1).filter((clause) => later.test(leads(clause).key)) : [];
      if (one && rest.length) pairs.push(halves([one, ...rest], (clause) => (clause === one ? one.words.filter(({ key }) => first.test(key)) : upTo(clause.words, leads(clause)))));
    }
    // «Бог дал одним дар учить, другим — служить»: where the other opens its clause, the one may stand anywhere in his.
    const other = ({ words, against }: Clause) => words.filter((word) => !against?.includes(word) && !joins(word)).slice(0, 3).findIndex(({ key }) => OTHER.test(key));
    const one = own.find(({ words }, index) => words.slice(0, own.slice(index + 1).some((clause) => other(clause) === 0) ? undefined : 2).some(({ key }) => ONE.test(key)));
    const rest = one ? own.slice(own.indexOf(one) + 1).filter((clause) => other(clause) >= 0) : [];
    if (one && rest.length) pairs.push(halves([one, ...rest], () => []));
  }
  return pairs.filter(({ length }) => length);
}

/** How his sentences hang together, between each and the next. */
function tiesIn(said: string, clauses: Clause[]): (Tie | null)[] {
  const texts = Array.from({ length: (clauses[clauses.length - 1]?.sentence ?? 0) + 1 }, (_, at) => {
    const own = clauses.filter(({ sentence }) => sentence === at);
    const last = own[own.length - 1];
    return own.length ? said.slice(own[0].start, last.end + last.mark.length) : '';
  });
  // «The wind did not change. His eyes did.» — a tail of a few words belongs to what it follows.
  return texts.slice(1).map((next, at) => standTogether(texts.slice(0, at + 1).join(' '), texts[at], next, texts.slice(at + 2).join(' ')) ?? ((next.match(WORD)?.length ?? 0) < LEAST_WORDS ? 'back' : null));
}

const finite = ({ key }: Word): boolean => PREDICATE.test(key) || (looksVerb(key) && !INFINITIVE.test(key));
/** «Пётр проявил милосердие», «Пётр, несмотря на страх, проявил…»: the first word of a sentence, when what it did follows. */
export const subjectAhead = (sentence: string): string | null => {
  const [, first, next] = /^[«"“(]*(\p{Lu}\p{Ll}+)(?:,[^,.;:!?]*,)?\s+(\p{L}+)/u.exec(sentence) ?? [];
  return next && looksVerb(bare(next)) && !INFINITIVE.test(bare(next)) ? first : null;
};
/** A verb in the past tells what happened once: «когда Бог повелел строить скинию» is no condition. */
const PAST = /[аеиоуыяё]л[аои]?(?:ся|сь)?$|[аеиіоуя]в(?:ся|сь)?$/u;

/** A word that puts its clause under another one. */
const opensUnder = ({ key }: Word): boolean => WHEN.test(key) || CONDITION.test(key) || THAT.test(key) || RELATIVE.test(key) || BECAUSE.test(key);
const under = ({ words, against }: Clause): boolean => Boolean(against) || words.slice(0, 2).some(opensUnder);
/** «С другой — с тем, кто исполняет дело»: a half with no verb of its own hangs on the verb of the half before it. */
export const hangsOnHalf = (said: string): boolean => LATER_HALF.test(said)
  && !clausesIn(said.replace(LATER_HALF, '')).some((clause, at) => !under(clause) && (clause.words.some(finite) || (!at && OWN_WHO.test(clause.words.find((word) => !joins(word))?.key ?? ''))));

/** A clause with no verb of its own that opens on an action: «предостерегая от лености». */
const actsAlong = ({ words }: Clause): boolean => {
  const first = words.find(({ key, idle }) => !idle && !ITSELF.test(key) && !DENIES.test(key) && !CONDITION.test(key));
  return Boolean(first) && !words.some(finite) && first!.key.length > 3 && !/^по\p{L}+ему$/u.test(first!.key) && (PARTICIPLE.test(first!.key) || /(?:ем|им|ом)(?:ый|ая|ое|ые|ого|ому|ых|ым|ыми|ую|ой)$/u.test(first!.key) || (GERUND.test(first!.key) && !NO_GERUND.test(first!.key)));
};

/** What holds his words together past one clause: the ties of his sentences, and the halves he set side by side. */
type Bonds = { ties: (Tie | null)[]; pairs: Half[][] };
const bondsIn = (said: string, clauses: Clause[]): Bonds => ({ ties: tiesIn(said, clauses), pairs: pairsIn(said, clauses) });

/** One sentence of his with a cut in it: what is left, and what that cut may not leave out. */
class Cutting {
  constructor(private clauses: Clause[], private bonds: Bonds, private kept: ReadonlySet<Word>) {}
  private stays = (clause: Clause | undefined): boolean => Boolean(clause?.words.some((word) => this.kept.has(word) && !word.idle && !PREPOSITION.test(word.key) && !opensUnder(word)));
  private touched = (clause: Clause | undefined): boolean => Boolean(clause?.words.some((word) => this.kept.has(word)));
  private cut = (clause: Clause): Word[] => clause.words.filter((word) => !this.kept.has(word));
  /** The words left out side by side with this one. */
  private gap(clause: Clause, word: Word): Word[] {
    const at = clause.words.indexOf(word);
    const open = (step: number) => { const out: Word[] = []; for (let i = at + step; clause.words[i] && !this.kept.has(clause.words[i]); i += step) out.push(clause.words[i]); return out; };
    return [word, ...open(-1), ...open(1)];
  }
  /** Somebody whose word is his word too speaks here, or just before: «Павел свидетельствует об Епафрасе, говоря, что…». */
  private trusted = (clause: Clause): boolean => [clause, this.clauses[this.clauses.indexOf(clause) - 1]].some((other) => other?.part === clause.part && speakerIn(other.words));

  /** The first thing that may not be left out; null when the rest says what he said. */
  refusal(naming = false): Refusal | null {
    const standing = this.clauses.filter(this.stays);
    if (!standing.length) return { why: 'nothing of his stays', back: [] };
    for (const [at, tie] of this.bonds.ties.entries()) {
      const [left, right] = [at, at + 1].map((sentence) => this.clauses.filter((clause) => clause.sentence === sentence));
      const alone = (one: Clause[], other: Clause[]) => one.some(this.stays) && !other.some(this.stays);
      if (tie === 'back' && alone(left, right)) return { why: 'the next sentence answers it', back: right.flatMap(({ words }) => words) };
      if (tie === 'forward' && alone(right, left)) return { why: 'the sentence before governs it', back: left.flatMap(({ words }) => words) };
    }
    for (const clause of standing) {
      const own = this.clauses.filter(({ sentence }) => sentence === clause.sentence);
      const asks = /\?/u.test(own[own.length - 1].mark) ? own[0].words.slice(0, 3).find(({ key }) => ASKS.test(key)) : undefined;
      if (asks && !this.kept.has(asks)) return { why: asks.text, back: [asks] };
    }
    for (const clause of this.clauses) {
      const found = this.torn(clause);
      if (found) return found;
    }
    for (const clause of this.clauses) {
      const found = this.cut(clause).length ? (this.stays(clause) ? this.inside(clause) : this.around(clause, standing, naming)) : null;
      if (found) return found;
    }
    for (const clause of this.clauses) {
      const found = this.opensOnNothing(clause);
      if (found) return found;
    }
    for (const clause of standing) {
      const found = this.halfSaid(clause, naming);
      if (found) return found;
    }
    // A phrase that only names a thing has no verb to lose.
    const named = naming && !standing.some((clause) => under(clause) || clause.words.some((word) => this.kept.has(word) && looksVerb(word.key)));
    return (named ? null : this.lost(standing)) ?? this.oneSided();
  }

  /**
   * «Один обещает, а другой отказывается, но затем исполняет»: a half stands by the clause that says who it is, or what is
   * said of the other would be said of the one.
   */
  private halfStands = ({ clauses }: Half): boolean => {
    const head = clauses.find(({ words }) => words.some(({ key, idle }) => !idle && !PREPOSITION.test(key))) ?? clauses[0];
    return this.stays(head) || head.words.every((word) => this.kept.has(word));
  };
  /** «Один сразу согласился, а другой…», «С одной стороны … с другой …»: one half says nothing without the other. */
  private oneSided(): Refusal | null {
    for (const halves of this.bonds.pairs) {
      const gone = halves.some(this.halfStands) ? halves.find((half) => !this.halfStands(half)) : undefined;
      if (!gone) continue;
      const verb = gone.clauses.findIndex((clause) => !(under(clause) && !clause.against && clause !== gone.clauses[0]) && clause.words.some(finite));
      return { why: 'the other half', back: gone.clauses.slice(0, verb < 0 ? undefined : verb + 1).flatMap(({ words }) => words) };
    }
    return null;
  }

  /**
   * A clause that hangs on another is one piece: «которую мы оказываем», «когда…», «предостерегая от лености» stand whole or
   * go whole, and an action stands only with the verb it belongs to. A «что…» whose head has gone stands by itself.
   */
  private torn(clause: Clause): Refusal | null {
    if (!this.stays(clause)) return null;
    const at = this.clauses.indexOf(clause);
    const along = actsAlong(clause);
    const hangs = along || clause.words.slice(0, 2).some(({ key }) => RELATIVE.test(key) || WHEN.test(key) || WHERE.test(key)) || (THAT.test(clause.words[0].key) && this.headed(at));
    if (at > 0 && hangs && this.cut(clause).length) return { why: clause.words[0].text, back: clause.words, hangs: clause };
    // «что после события, например конференции, у нас возникает…»: a comma can open an aside,
    // not finish the clause. Do not borrow a verb from the next sentence or the other side of a contrast.
    if (at > 0 && hangs && !along && !clause.words.some(finite)) {
      const rest = this.clauses.slice(at + 1);
      const end = rest.findIndex(other => other.part !== clause.part || other.against || joins(other.words[0]));
      const continuation = rest.slice(0, end < 0 ? undefined : end);
      // An aside can have a verb of its own («как говорил Павел»). A known example
      // also has an end even if our verb endings miss the next predicate («сможем»).
      const aside = continuation[0]?.words[0].key ?? '';
      const explicit = /^(?:например|наприклад|как|як|as)$/u.test(aside);
      const says = explicit ? 1 : continuation.findIndex(other => !under(other) && !actsAlong(other) && other.words.some(finite));
      const tail = continuation[says];
      if (says > 0 && tail && !this.stays(tail)) {
        return { why: clause.words[0].text, back: continuation.slice(0, says + 1).flatMap(other => other.words) };
      }
    }
    // «…, утверждая, что помогли бы, если бы увидели»: a condition stands with the clause it was said of.
    const head = this.clauses[at - 1];
    if (/^(?:если|якщо|if)$/u.test(clause.words[0].key) && head?.part === clause.part && under(head) && !this.stays(head)) return { why: head.words[0].text, back: head.words };
    const beside = this.clauses.filter((other) => other !== clause && other.part === clause.part && other.words.some(finite));
    if (!along || !beside.length || beside.some(this.stays)) return null;
    const verb = beside.findLast((other) => this.clauses.indexOf(other) < at) ?? beside[0];
    return { why: verb.words[0].text, back: verb.words };
  }

  /** Whether the head of a «что…» stands in the line: right before it, or past a short «говоря», which then stands too. */
  private headed(at: number): boolean {
    const [head, before] = [this.clauses[at - 1], this.clauses[at - 2]];
    if (this.stays(head)) return head.words.some((word) => this.kept.has(word) && !word.idle && !WHY.test(word.key));
    return Boolean(head && head.words.length <= 2 && head.part === this.clauses[at].part && before?.part === head.part && this.stays(before));
  }

  /** Inside a clause that stays no governor of it may go. */
  private inside(clause: Clause): Refusal | null {
    const refuse = (word: Word): Refusal => ({ why: word.text, back: this.gap(clause, word) });
    const cut = this.cut(clause);
    const either = clause.words.filter(({ key }) => EITHER.test(key)).length > 1;
    const governs = cut.find((word) => governor(word) || (either && EITHER.test(word.key)));
    if (governs) return refuse(governs);
    // «Не можете служить Богу и маммоне» is not «не можете служить Богу»: what stands under a word that governs stays.
    const from = clause.words.findIndex((word) => this.kept.has(word) && (DENIES.test(word.key) || CONDITION.test(word.key) || NARROWS.test(word.key)));
    const under = from < 0 ? undefined : clause.words.slice(from + 1).find((word) => !this.kept.has(word) && !word.idle);
    if (under) return refuse(under);
    const says = cut.find(({ key }) => tells(key));
    const speaker = speakerIn(clause.words);
    if (says && !(speaker && cut.includes(speaker)) && !cut.some(({ key }) => /^(?:я|мы|ми|we|i)$/u.test(key))) return refuse(says);
    const next = this.clauses[this.clauses.indexOf(clause) + 1];
    const weighed = next && THAN.test(next.words[0].key) && this.stays(next) ? cut.find(({ idle }) => !idle) : undefined;
    if (weighed) return refuse(weighed);
    // «Писание подчёркивает: этот народ…» — «что» may go: its head is judged by itself.
    const [opens] = clause.words;
    const leads = clause.words.slice(0, 2).find((word, at) => !this.kept.has(word) && (RELATIVE.test(word.key) || WHEN.test(word.key) || THAN.test(word.key) || (THAT.test(word.key) && this.clauses[this.clauses.indexOf(clause) - 1]?.mark === ':')) && (!at || PREPOSITION.test(opens.key) || JOINER.test(opens.key)));
    if (leads) return { why: leads.text, back: clause.words.slice(0, clause.words.indexOf(leads) + 1) };
    // «Обрели радость и вошли в радость Господина» — with «вошли» gone its «в радость» would go to the other verb.
    // «Мы должны простить» — an infinitive stands with the word it hangs on.
    const bound = clause.words.findIndex((word) => this.kept.has(word) && looksVerb(word.key) && INFINITIVE.test(word.key));
    const hung = bound > 0 && !clause.words.slice(0, bound).some((word) => this.kept.has(word) && finite(word)) ? clause.words.slice(0, bound).findLast((word) => !this.kept.has(word) && finite(word)) : undefined;
    if (hung) return refuse(hung);
    // «Бог желал видеть усердие» is not «желал усердие»; «именно такое сердце ищет Господь» is not «сердце ищет Господь».
    const missed = clause.words.find((word, at) => !this.kept.has(word) && at > 0 && clause.words.slice(at + 1).some((other) => this.kept.has(other))
      && ((INFINITIVE.test(word.key) && looksVerb(word.key) && this.kept.has(clause.words[at - 1]) && finite(clause.words[at - 1])) || (SUCH.test(word.key) && /^(?:именно|саме)$/u.test(clause.words[at - 1].key))));
    if (missed) return refuse(missed);
    const middle = clause.words.find((word, at) => !this.kept.has(word) && finite(word) && clause.words.slice(0, at).some((other) => this.kept.has(other) && finite(other)) && clause.words.slice(at).some((other) => this.kept.has(other) && !other.idle));
    return middle ? refuse(middle) : null;
  }

  /** A clause left out altogether: does it govern one that stays? */
  private around(clause: Clause, standing: Clause[], naming: boolean): Refusal | null {
    const at = this.clauses.indexOf(clause);
    const [last, next] = [this.clauses[at - 1], this.clauses[at + 1]];
    const refuse = (word: Word | undefined): Refusal => ({ why: (word ?? clause.words[0]).text, back: clause.words });
    const [opens] = clause.words;
    // «Когда Бог повелел строить, Он не стал принуждать, но предложил выбор»: «но» needs what it stands against.
    const against = [...standing].reverse().find((other) => this.clauses.indexOf(other) < at && other.part === clause.part);
    if (against && next && this.stays(next) && CONTRAST.test(next.words[0].key) && (under(against) || clause.words.some(({ key }) => DENIES.test(key)))) return refuse(opens);
    const near = standing.some((other) => other.part === clause.part);
    // After «…, о нём звучит заметка: он обещал…» a condition of the words before the colon is no condition of these.
    // «…, утверждая, что помогли бы, если бы увидели», «…, а придёт, когда будет удобно»: it belongs to the words it follows.
    const ofAnother = last && !this.stays(last) && (under(last) || CONTRAST.test(last.words[0].key)) ? at : -1;
    const reached = standing.some((other) => other.part === clause.part && !(this.clauses.indexOf(other) < ofAnother) && !this.clauses.slice(Math.min(at + 1, this.clauses.indexOf(other)), Math.max(at, this.clauses.indexOf(other))).some(({ mark }) => mark === ':'));
    const condition = clause.words.slice(0, 3).find(({ key }) => CONDITION.test(key));
    if (reached && (condition || clause.against)) return refuse(condition);
    const when = clause.words.slice(0, 2).find(({ key }) => WHEN.test(key));
    if (reached && when && !clause.words.some(({ key }) => looksVerb(key) && PAST.test(key))) return refuse(when);
    const judging = clause.words.find(({ key }) => JUDGES.test(key) || NARROWS.test(key));
    if (near && judging && JUDGES.test(judging.key)) return refuse(judging);
    const hedge = clause.words.length <= 3 ? clause.words.find(({ key }) => HEDGE.test(key)) : undefined;
    if (near && hedge) return refuse(hedge);
    // The second half of a contrast, in this statement or the next one.
    const before = [...standing].reverse().find((other) => this.clauses.indexOf(other) < at);
    const denies = (one: Clause) => one.words.some(({ key }) => DENIES.test(key));
    // «…, ибо или одного будет ненавидеть, а другого любить»: «а» answers the half before it, and a «но» inside a half that
    // was left out answers that half, not what stands before both.
    const ownHalf = this.bonds.pairs.some((halves) => halves.some((half, index) => half.clauses.includes(clause) && (clause === half.clauses[0] ? index > 0 : !this.halfStands(half))));
    const turns = !ownHalf && CONTRAST.test(opens.key) && (!BESIDE.test(opens.key) || (before && denies(before) && !naming) || (denies(clause) && clause.words.some(finite)));
    if (before && turns && before.part >= clause.part - 1 && this.clauses.slice(this.clauses.indexOf(before) + 1, at).every((other) => !this.stays(other))) return refuse(opens);
    const waiting = last?.words[last.words.length - 1];
    const thatVery = (when || opens.key && WHERE.test(opens.key)) ? last?.words.slice(-2, -1).find((word) => this.kept.has(word) && WAITS.test(word.key)) : undefined;
    if (waiting && this.kept.has(waiting) && (WAITS.test(waiting.key) || thatVery)) return { why: `${waiting.text}, ${opens.text}`, back: clause.words };
    if (this.stays(last)) {
      if (THAT.test(opens.key) && (!PURPOSE.test(opens.key) || last.words.length < 3)) return refuse(opens);
      // «…, который кается», «…, отвергающие Сына»: what narrows a word that stays.
      const narrows = clause.words.slice(0, 2).find(({ key }) => RELATIVE.test(key)) ?? (PARTICIPLE.test(opens.key) ? opens : undefined);
      if (narrows && last.part === clause.part) return refuse(narrows);
    }
    const governs = clause.words.find(governor);
    const says = clause.words.find(({ key }) => tells(key));
    // «Павел свидетельствует об Епафрасе, говоря, что…» — what he testifies is the point of it.
    if (says && next && THAT.test(next.words[0].key) && !this.stays(next) && this.stays(last) && last.part === clause.part && last.words.some(({ key }) => tells(key)) && last.words.some(({ key }) => ABOUT.test(key))) return { why: says.text, back: [...clause.words, ...next.words] };
    if (next && THAT.test(next.words[0].key) && this.stays(next)) {
      if (governs) return refuse(governs);
      const shown = clause.words.some(({ key }) => SHOWS.test(key)) || (says && this.trusted(clause));
      // «То, что ты оставил первую любовь» names what is so; «чтобы мы служили», «представьте, что…» do not.
      const fact = naming && !says && !PURPOSE.test(next.words[0].key) && !governor(next.words[0]) && FACT.test(clause.words[clause.words.length - 1].key);
      return shown || fact ? null : { why: `${clause.words[clause.words.length - 1].text}, ${next.words[0].text}`, back: clause.words };
    }
    // «Враг шепчет тебе: ты никому не нужен» — whose words follow? Only one who is trusted, or a head that shows, may go.
    const spoken = says ?? (clause.words.some(({ key }) => SHOWS.test(key) || /^(?:я|мы|ми|we|i)$/u.test(key)) ? undefined : clause.words.find(finite));
    if (clause.mark === ':' && this.stays(next)) return governs ? refuse(governs) : spoken && !this.trusted(clause) ? refuse(spoken) : null;
    // «Бога нет, говорят они», «…, и это неправда»: a word about what was just said.
    if (says && this.stays(last) && last.part === clause.part && !(next && THAT.test(next.words[0].key)) && clause.mark !== ':') return refuse(says);
    // «По мнению книжников, …», «как говорят соседи, …»: somebody else's word before what he says.
    if (says && this.stays(next) && next.part === clause.part && (PREPOSITION.test(opens.key) || HOW.test(opens.key)) && !this.trusted(clause)) return refuse(says);
    const about = clause.words.length <= 5 && clause.words.some(({ key }) => /^(?:это|так|такое|правда|верно|це|вірно|this|that|so|true)$/u.test(key));
    return before && governs && about ? refuse(governs) : null;
  }

  /** «…есть люди, которые», «…, но затем» — a word that opens a clause stands with the clause it opens, past whatever was put between. */
  private opensOnNothing(clause: Clause): Refusal | null {
    if (!this.touched(clause) || this.stays(clause) || !clause.words.some((word) => this.kept.has(word) && (opensUnder(word) || CONTRAST.test(word.key)))) return null;
    const rest = this.clauses.slice(this.clauses.indexOf(clause) + 1).filter(({ sentence }) => sentence === clause.sentence);
    if (rest.some((other) => this.stays(other) && other.words.some((word) => this.kept.has(word) && finite(word)))) return null;
    const says = rest.findIndex(({ words }) => words.some(finite));
    return { why: clause.words[0].text, back: [...clause.words, ...rest.slice(0, says + 1).flatMap(({ words }) => words)] };
  }

  /** A clause cut before the word it waits for: «лишь тогда, когда…», «вошли в», «забота о земном отягчает». */
  private halfSaid(clause: Clause, naming: boolean): Refusal | null {
    const refuse = (word: Word): Refusal => ({ why: word.text, back: this.gap(clause, word) });
    const after = this.clauses[this.clauses.indexOf(clause) + 1];
    const waiting = clause.words[clause.words.length - 1];
    if (!this.kept.has(waiting) && WAITS.test(waiting.key) && this.stays(after) && this.kept.has(after.words[0])) return refuse(waiting);
    // «нам необходимы усердие и долготерпение»: what is said of several is not said of the first alone.
    const joined = clause.words.some((word) => this.kept.has(word) && SEVERAL.test(word.key))
      ? clause.words.findIndex((word, at) => at > 0 && JOINER.test(word.key) && this.kept.has(clause.words[at - 1]) && clause.words[at + 1] && !this.kept.has(clause.words[at + 1])) : -1;
    if (joined > 0) return refuse(clause.words[joined + 1]);
    // «…откликаются словами» — whose?
    const words = clause.words.findLastIndex((word) => this.kept.has(word));
    if (words >= 0 && WHOSE_WORDS.test(clause.words[words].key) && clause.words[words + 1] && !clause.words[words + 1].idle) return refuse(clause.words[words + 1]);
    // «…и вошли в» — a preposition stands with its word.
    const hangs = clause.words.find((word, at) => this.kept.has(word) && PREPOSITION.test(word.key) && clause.words[at + 1] && !this.kept.has(clause.words[at + 1])
      && !clause.words.slice(at + 1).some((other) => this.kept.has(other) && !other.idle && !PREPOSITION.test(other.key)));
    if (hangs) return refuse(clause.words[clause.words.indexOf(hangs) + 1]);
    // «Забота о земном отягчает» — whom or what? The word the verb acts upon stands with it.
    const lastKept = clause.words.findLastIndex((word) => this.kept.has(word));
    const rest = clause.words.slice(lastKept + 1);
    const whom = rest.findIndex((word) => joins(word) || PREPOSITION.test(word.key) || !word.idle);
    // «Божье желание заключается в том, чтобы…», «мы фокусируемся на возвращении сына, но…» — a verb that stops before the
    // words it announces, or before the other side of a contrast, has said nothing yet.
    const openEnded = whom >= 0 && PREPOSITION.test(rest[whom].key) && finite(clause.words[lastKept])
      && ((rest[whom + 1] && WAITS.test(rest[whom + 1].key) && rest.length === whom + 2) || (after && CONTRAST.test(after.words[0].key) && this.stays(after)));
    if (openEnded) return { why: rest[whom].text, back: rest };
    if (whom >= 0 && (naming || finite(clause.words[lastKept])) && !joins(rest[whom]) && !PREPOSITION.test(rest[whom].key) && !ADVERB.test(rest[whom].key)) {
      const to = rest.findIndex((word, at) => at >= whom && !ADJECTIVE.test(word.key) && !word.idle);
      return { why: rest[whom].text, back: rest.slice(0, to < 0 ? rest.length : to + 1) };
    }
    return null;
  }

  /** The one who acts, or the verb, lost on the way. */
  private lost(standing: Clause[]): Refusal | null {
    for (const clause of this.clauses.filter(this.touched)) {
      const refuse = (word: Word): Refusal => ({ why: word.text, back: this.gap(clause, word) });
      const start = clause.words.findIndex((word) => this.kept.has(word));
      // What opened the clause may go when it only joins, points, or tells where: «В Послании к Титу апостол Павел…»; so
      // may the first members of a list: «наш труд, наше служение и ту помощь».
      const prefix = JOINER.test(clause.words[start].key) || (start > 0 && /^(?:и|і|й|та|and)$/u.test(clause.words[start - 1].key) && !clause.words.slice(0, start).some(finite)) ? [] : clause.words.slice(0, start);
      let place = false;
      for (const word of prefix) {
        if (PREPOSITION.test(word.key)) place = true;
        else if (!word.idle && !THAT.test(word.key) && !(HOW.test(word.key) && this.clauses[this.clauses.indexOf(clause) - 1]?.words.some(({ key }) => SHOWS.test(key))) && (!place || looksVerb(word.key))) return refuse(word);
      }
      if (!this.stays(clause)) continue;
      const follows = this.clauses[this.clauses.indexOf(clause) + 1]?.words[0].key ?? '';
      const verbs = clause.words.filter(({ key }) => looksVerb(key) && !(SHOWS.test(key) && THAT.test(follows)));
      const verb = verbs.find((word) => this.kept.has(word));
      if (verbs.length && !verb) return refuse(verbs[0]);
      // «Любовь к миру губит», «ложная вера губит»: between the one who acts and the verb, and right before him, only a
      // joining word may go, or where and how it happens once he was named: «спустя время с разочарованием осознаёшь».
      const acts = clause.words.slice(0, verb ? clause.words.indexOf(verb) : start);
      const bareName = acts.findIndex((word, at) => this.kept.has(word) && !word.idle && !PREPOSITION.test(word.key) && !acts.slice(Math.max(0, at - 2), at).some(({ key }) => PREPOSITION.test(key)));
      const gap = bareName >= 0 ? acts.slice(bareName).find((word) => !this.kept.has(word) && !word.idle && !ADVERB.test(word.key)) : undefined;
      if (gap) return refuse(gap);
      const adjective = acts.find((word, at) => !this.kept.has(word) && !word.idle && ADJECTIVE.test(word.key) && !PREPOSITION.test(word.key) && this.kept.has(clause.words[at + 1]) && !looksVerb(clause.words[at + 1].key));
      if (adjective) return refuse(adjective);
    }
    return this.headless(standing[0], standing);
  }

  /** A line that opens in the middle: on «который», on «когда» with nothing after it, on a verb whose «who» was before. */
  private headless(first: Clause, standing: Clause[]): Refusal | null {
    const index = this.clauses.indexOf(first);
    const before = this.clauses[index - 1];
    const [opens] = first.words;
    const back = (clause: Clause | undefined): Refusal => ({ why: (clause ?? first).words[0].text, back: (clause ?? first).words });
    if ((RELATIVE.test(opens.key) || (PREPOSITION.test(opens.key) && RELATIVE.test(first.words[1]?.key ?? ''))) && before && !this.touched(before)) return back(before);
    // «Потому что все ищут своего» says that they do; only a word that stands puts the clause under another.
    if (first.words.slice(0, 2).some((word) => opensUnder(word) && this.kept.has(word)) && !JOINER.test(opens.key) && !THAT.test(opens.key) && !standing.slice(1).some((clause) => !under(clause) && clause.words.some((word) => this.kept.has(word) && finite(word)))) {
      return back(this.clauses.slice(index + 1).find((clause) => clause.part === first.part && !under(clause) && clause.words.some(finite)) ?? (before && before.part === first.part ? before : undefined));
    }
    if (!before || before.part !== first.part) return null;
    const shown = before.words.some(({ key }) => SHOWS.test(key));
    const lead = first.words.find((word) => !THAT.test(word.key) && !JOINER.test(word.key) && !(shown && HOW.test(word.key)));
    if (THAT.test(opens.key)) return lead && (SAID_BEFORE.test(lead.key) || (looksVerb(lead.key) && !OWN_WHO.test(lead.key))) && !this.touched(before) ? back(this.clauses.slice(0, index).reverse().find((clause) => clause.part === first.part && clause.words.length > 1) ?? before) : null;
    // «…, но люди проявляли пассивность»: a word of its own before the verb is who acts here.
    const verb = first.words.findIndex((word) => this.kept.has(word) && finite(word));
    const acts = first.words.slice(0, Math.max(verb, 0)).some((word, at) => this.kept.has(word) && !word.idle && !governor(word) && !PREPOSITION.test(word.key) && !first.words.slice(Math.max(0, at - 2), at).some(({ key }) => PREPOSITION.test(key)));
    if (acts || before.mark === ':' || (lead && (OWN_WHO.test(lead.key) || /^\p{Lu}/u.test(lead.text)))) return null;
    const aside = this.clauses.slice(0, index).filter(({ part }) => part === first.part).every(({ words }) => words.every(({ idle }) => idle) || (PREPOSITION.test(words[0].key) && !words.some(finite)));
    return aside || this.touched(before) ? null : back(before);
  }
}

type Pair = { his: Word; as: string };
/** The words of a cue found among his, in his order. `alien`: the first word that means something and is not there. */
function match(clauses: Clause[], cue: string, naming: boolean): { pairs: Pair[]; alien?: string } {
  const his = clauses.flatMap(({ words }) => words);
  const said = Array.from(cue.matchAll(WORD), ([word]) => word);
  const acts = said.some((word) => looksVerb(bare(word))) || /\s[—–-]\s/u.test(cue);
  const fits = (word: string, other: Word): boolean => {
    const key = bare(word);
    // With a verb beside it a noun that changes its ending changes who does what: «Христа предал человек».
    // A verb stands as he gave it: «мусимо простити» is not «простили», «молится» is not «молился».
    return key === other.key || (!acts && !looksVerb(other.key) && sameForm(key, other.key));
  };
  // «Любовь охладела» of «охладеет любовь»: two words of one clause may change places, for the noun keeps its ending.
  if (naming && said.length === 2) for (const { words } of clauses) {
    const own = said.map((word) => words.find((other) => fits(word, other)));
    if (own[0] && own[1] && own[0] !== own[1]) return { pairs: said.map((word, at) => ({ his: own[at] as Word, as: word })) };
  }
  // The longest run in one order, counted from the end; a word that means something weighs more than a joining one.
  const weight = (word: Word) => (word.idle || PREPOSITION.test(word.key) ? 1 : 10);
  const best = Array.from({ length: said.length + 1 }, () => new Array<number>(his.length + 1).fill(0));
  for (let c = said.length - 1; c >= 0; c -= 1) for (let h = his.length - 1; h >= 0; h -= 1) {
    best[c][h] = Math.max(best[c + 1][h], best[c][h + 1], fits(said[c], his[h]) ? best[c + 1][h + 1] + weight(his[h]) : 0);
  }
  const pairs: Pair[] = [];
  const left: string[] = [];
  let [c, h] = [0, 0];
  while (c < said.length) {
    if (h < his.length && fits(said[c], his[h]) && best[c][h] === best[c + 1][h + 1] + weight(his[h]) && best[c][h] > best[c][h + 1]) { pairs.push({ his: his[h], as: said[c] }); c += 1; h += 1; }
    else if (h < his.length && best[c][h] === best[c][h + 1] && best[c][h] > 0) h += 1;
    else { left.push(said[c]); c += 1; }
  }
  const alien = left.find((word) => { const key = bare(word); return DENIES.test(key) || CONDITION.test(key) || !(JOINER.test(key) || PREPOSITION.test(key) || FILLER.test(key)); });
  // «Жертва по усердию» of «жертва усердия»: an ending bent to a preposition he did not say is his own again.
  const bent = left.some((word) => PREPOSITION.test(bare(word)));
  return { pairs: bent ? pairs.map(({ his: word }) => ({ his: word, as: word.text })) : pairs, ...(alien && { alien }) };
}

/** A name is no clause that hangs on another: «так как материала было больше». */
const SUBORDINATE = /^(?:так как|потому|поскольку|чтобы|хотя|ведь|котор\p{L}+|кто|что|тому|оскільки|щоб|хоча|який|яка|які|хто|що|because|since|although|who|which|that)(?!\p{L})/iu;
const QUOTES = /[«»“”„]/gu;
/**
 * The line in his letters: words that stood side by side keep his commas, hyphens and quotation marks; where the end of
 * a clause was stepped over its mark stands; and a question of his stays a question.
 */
function write(said: string, clauses: Clause[], kept: ReadonlySet<Word>, as: ReadonlyMap<Word, string>): string {
  const all = clauses.flatMap(({ words }) => words);
  const own = all.filter((word) => kept.has(word));
  const home = (word: Word) => clauses.findIndex(({ words }) => words.includes(word));
  /** A sentence that lost its first words still opens with a capital. */
  const opensSentence = (word: Word) => { const before = own[own.indexOf(word) - 1]; return Boolean(before) && clauses[home(before)].sentence !== clauses[home(word)].sentence; };
  const letters = (word: Word) => {
    const other = as.get(word);
    const text = other && bare(other) !== word.key ? other : word.text;
    return opensSentence(word) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  };
  /** The quotation marks of what was left out: one that closes goes to the word before it, one that opens — to the next. */
  const marksOf = (gap: string): { closes: string; opens: string } => {
    let [closes, opens] = ['', ''];
    for (const [mark] of gap.matchAll(QUOTES)) if (/[«“„]/u.test(mark)) opens += mark; else if (opens) opens = opens.slice(0, -1); else closes += mark;
    return { closes, opens };
  };
  const between = (left: Word, right: Word): string => {
    const gap = said.slice(left.end, right.start);
    if (all.indexOf(right) === all.indexOf(left) + 1) return gap;
    // «Почему так происходит, что один горит…» → «Почему один горит…».
    if (WHY.test(left.key)) return ' ';
    // «Люди, которые, видя нужду, не ищут удобства» → «люди, которые не ищут удобства».
    const alone = clauses[home(left)].words;
    if (alone.length === 1 && (RELATIVE.test(left.key) || THAT.test(left.key) || JOINER.test(left.key))) return ' ';
    // «…, но затем, раскаявшись, исполняет» → «…, но затем исполняет».
    if (CONTRAST.test(alone[0].key) && alone.every(({ idle }) => idle)) return ' ';
    // «После духовного события, например конференции, у нас возникает» → «После духовного события у нас возникает».
    if (home(left) !== home(right) && PREPOSITION.test((alone.find((word) => own.includes(word)) ?? left).key) && !alone.some(finite) && !JOINER.test(right.key) && clauses[home(left)].sentence === clauses[home(right)].sentence && /^,?$/u.test(clauses[home(left)].mark)) return ' ';
    const { closes, opens } = marksOf(gap);
    const [from, to] = [clauses[home(left)], clauses[home(right)]];
    const closing = clauses.filter(({ sentence }) => sentence === from.sentence).pop();
    const mark = from.sentence !== to.sentence ? closing?.mark : clauses.slice(home(left), home(right)).some(({ mark: own }) => own === ':') ? ':' : JOINER.test(right.key) && to.words.slice(0, to.words.indexOf(right)).some(({ idle }) => !idle) ? '' : clauses[home(right) - 1]?.mark;
    return `${closes}${home(left) === home(right) || !mark ? '' : /[—–-]/u.test(mark) ? ` ${mark}` : mark} ${opens}`;
  };
  const last = own[own.length - 1];
  let line = marksOf(said.slice(0, own[0].start)).opens + own.map((word, at) => letters(word) + (at < own.length - 1 ? between(word, own[at + 1]) : '')).join('') + marksOf(said.slice(last.end)).closes;
  if ((line.match(/"/g)?.length ?? 0) % 2) line = line.replace(/"/g, '');
  const { sentence } = clauses[home(last)];
  const closes = clauses.filter((clause) => clause.sentence === sentence).pop() as Clause;
  const mark = /\?/u.test(closes.mark) ? '?' : /!/u.test(closes.mark) && last === closes.words[closes.words.length - 1] ? '!' : '';
  return mark && !/[?!]["»”]*$/u.test(line) ? `${line}${mark}` : line;
}

/** «Мы, что во всех делах успешны»: of a head that was left out no joining word stays, nor the «что» after it; a head that stands has it. */
function joinedWell(clauses: Clause[], { pairs }: Bonds, kept: ReadonlySet<Word>, half = false): Set<Word> {
  const own = new Set(kept);
  const says = (words: Word[] = []) => words.some((word) => own.has(word) && !word.idle && !PREPOSITION.test(word.key));
  // «Многие думают, что…» — where the head stands its «что» stands too.
  clauses.forEach(({ words }, at) => { if (THAT.test(words[0].key) && says(words) && says(clauses[at - 1]?.words.filter(({ key }) => !WHY.test(key))) && clauses[at - 1].sentence === clauses[at].sentence) own.add(words[0]); });
  // «Есть люди, которые…» — it is the verb of its clause.
  clauses.forEach(({ words }) => { if (says(words) && !words.some((word) => own.has(word) && finite(word))) words.filter(({ key }) => EXISTS.test(key)).forEach((word) => own.add(word)); });
  // «Покой — это не характер овцы, это работа пастуха» — said of one thing twice, it stands twice.
  clauses.forEach(({ words }, at) => { if (IS.test(words[0].key) && says(words) && clauses[at - 1]?.words.some((word) => own.has(word) && IS.test(word.key))) own.add(words[0]); });
  // «…не останавливаться, а сохранять усердие» — between two sides that stand, the word that sets them apart stands.
  clauses.forEach(({ words, sentence }, at) => { if (CONTRAST.test(words[0].key) && says(words) && says(clauses[at - 1]?.words) && clauses[at - 1].sentence === sentence) own.add(words[0]); });
  // «…, тогда как Марфа заботилась»: the same of several words, and they go where nothing stands on the other side.
  clauses.forEach((clause) => {
    const sides = clauses.some((other) => other !== clause && other.sentence === clause.sentence && !other.against && says(other.words));
    clause.against?.forEach((word) => (sides && says(clause.words) ? own.add(word) : own.delete(word)));
  });
  // «С одной стороны … с другой …»: each half stands under the words that open it.
  for (const halves of pairs) {
    const standing = halves.filter((one) => one.clauses.some(({ words }) => says(words)));
    if (half || standing.length > 1) standing.forEach(({ opens }) => opens.forEach((word) => own.add(word)));
  }
  // «Бог отмечает их труд, говоря, что увидел…» — between two clauses that stand, what leads from one to the other stands.
  clauses.forEach(({ words, part }, at) => {
    const [head, before] = [clauses[at - 1], clauses[at - 2]];
    if (THAT.test(words[0].key) && says(words) && before?.part === part && head.part === part && head.words.length <= 2 && !says(head.words) && says(before.words)) [...head.words, words[0]].forEach((word) => own.add(word));
  });
  // A noun stands with its preposition, though the cue wrote another one: «ревность о Боге».
  clauses.forEach(({ words }) => words.forEach((word, at) => {
    if (!own.has(word) || word.idle || PREPOSITION.test(word.key) || OWN_WHO.test(word.key)) return;
    let from = at - 1;
    while (from >= 0 && !own.has(words[from]) && (ADJECTIVE.test(words[from].key) || (/[ое]м$/u.test(words[from].key) && !looksVerb(word.key))) && !PREPOSITION.test(words[from].key) && !ITSELF.test(words[from].key)) from -= 1;
    if (from < 0 || own.has(words[from]) || !PREPOSITION.test(words[from].key)) return;
    // «О большом угощении» without «большом» would be «об угощении»: there all of it stands.
    words.slice(from, /^о$/u.test(words[from].key) && /^[аоуэиы]/u.test(word.key) ? at : from + 1).forEach((other) => own.add(other));
  }));
  // …and a preposition with its word: «для этого», «в себе».
  clauses.forEach(({ words }) => words.forEach((word, at) => {
    const next = words[at + 1];
    if (own.has(word) && PREPOSITION.test(word.key) && next && !own.has(next) && (ITSELF.test(next.key) || (next.idle && (!words[at + 2] || looksVerb(words[at + 2].key))))) own.add(next);
  }));
  clauses.forEach(({ words }, at) => {
    const waited = clauses[at + 1]?.words.slice(0, 2).some(({ key }) => RELATIVE.test(key) || THAT.test(key)) && WAITS.test(words[words.length - 1].key);
    if (!waited && words.some((word) => !own.has(word)) && words.every((word) => !own.has(word) || word.idle || PREPOSITION.test(word.key))) words.forEach((word) => own.delete(word));
  });
  // …and nothing ends on a word that joins it to what is gone: «обрели радость и».
  clauses.filter(({ words }) => !words.every(joins)).forEach(({ words }) => { for (let at = words.length - 1; at >= 0 && (!own.has(words[at]) || joins(words[at])); at -= 1) own.delete(words[at]); });
  const [first] = clauses.flatMap(({ words }) => words).filter((word) => own.has(word));
  // «Итак, что же такое ревность?» asks; only the «что» of a head that was left out goes with it.
  clauses.forEach(({ words, sentence }, at) => {
    const head = clauses[at - 1];
    const led = THAT.test(words[0].key) || (HOW.test(words[0].key) && head?.words.some(({ key }) => SHOWS.test(key)));
    if (led && !governor(words[0]) && head?.sentence === sentence && head.mark !== ':' && head.words.some(({ idle }) => !idle) && !says(head.words.filter(({ key }) => !WHY.test(key))) && (words[0] === first ? own.size > 1 : !PURPOSE.test(words[0].key))) own.delete(words[0]);
  });
  return own;
}

/** A name does not open on a word that joins it to what came before: «Но он никак не хотел идти». */
const LEADS = /^(?:и|но|а|да|ибо|итак|і|й|та|але|бо|отже|and|but|for)\s+/iu;

/**
 * What is said in a verse, without who said it: «сказали Моисею, говоря: народ много приносит». A word about God, and one
 * that denies or judges, is not taken from a mouth nobody vouches for («говоря: Бог оставил его»).
 */
function toldIn(name: string): string | null {
  const told = name.slice(name.lastIndexOf(':') + 1).trim();
  const keys = Array.from(told.matchAll(WORD), ([word]) => bare(word));
  return name.includes(':') && keys.length >= NAME_WORDS.least && !keys.some((key) => TRUSTED.test(key) || DENIES.test(key) || JUDGES.test(key) || CONDITION.test(key)) ? told : null;
}

/** The longest a name may be; past it, it is a line. */
export const NAME_WORDS = { least: 2, most: 7 };
/** «Бог желал видеть не вынужденное исполнение, а искреннее усердие» says that He wished to see zeal: what is denied may go, with its «а». */
const withoutDenied = (said: string): string => said.replace(/(\p{L}+)\sне (?!только|лишь|просто)(\p{L}+)[^,.;:!?—–]*, а (?=\p{L})/iu,
  (whole, verb: string, denied: string) => (looksVerb(bare(verb)) && !looksVerb(bare(denied)) ? `${verb} ` : whole));
/** A name made of his words, or null when it is not. One that stops short is completed as a line is, while it stays a name. */
export function nameFrom(said: string, given: string, most = NAME_WORDS.most, scripture = false): string | null {
  const affirmed = withoutDenied(said);
  return namedBy(said, given, most, scripture) ?? (affirmed === said ? null : namedBy(affirmed, given, most, scripture));
}
function namedBy(said: string, given: string, most: number, scripture: boolean): string | null {
  const clauses = clausesIn(said);
  const bonds = bondsIn(said, clauses);
  const { pairs, alien } = match(clauses, given.replace(LEADS, ''), true);
  if (alien || !pairs.length) return null;
  const all = clauses.flatMap(({ words }) => words);
  const kept = new Set(pairs.map(({ his }) => his));
  const as = new Map(pairs.map(({ his, as: written }): [Word, string] => [his, written]));
  // Two words that changed places stand as the name has them.
  if (!pairs.every(({ his }, at) => !at || all.indexOf(his) > all.indexOf(pairs[at - 1].his))) {
    return new Cutting(clauses, bonds, kept).refusal(true) ? null : pairs.map(({ as: written }) => written).join(' ');
  }
  for (let completed = false; kept.size <= most; completed = true) {
    const refusal = new Cutting(clauses, bonds, kept).refusal(true);
    if (!refusal) {
      const name = write(said, clauses, joinedWell(clauses, bonds, kept), completed ? new Map() : as).replace(/^[«"“„]([^«»"“”„]*)[»"”“]$/u, '$1').replace(LEADS, '');
      // «Сказали Моисею, говоря: …» is no name; and what somebody says is no name either without him.
      const [frame, told] = name.split(/[,:]/u);
      const framed = Array.from(frame.matchAll(WORD), ([word]) => bare(word));
      if (told && framed.some(tells) && !framed.some((key) => /^(?:я|мы|ми|we|i)$/u.test(key))) return scripture ? toldIn(name) : null;
      return wordsIn(name) <= most && !SUBORDINATE.test(name) && (!name.endsWith('?') || given.trim().endsWith('?')) ? name : null;
    }
    const size = kept.size;
    refusal.back.forEach((word) => kept.add(word));
    if (kept.size === size) return null;
  }
  return null;
}
const wordsIn = (text: string): number => text.match(WORD)?.length ?? 0;

/** A line longer than this is not one glance: what may go from its end goes. */
const GLANCE_WORDS = 14;
/** Whether a beginning is a statement: it does not stop before the other side, before what it announced, or before its verb. */
function whole(clauses: Clause[], to: number, kept: ReadonlySet<Word>): boolean {
  const stands = clauses.slice(0, to).filter(({ words }) => words.some((word) => kept.has(word)));
  const [last, next, after] = [stands[stands.length - 1], clauses[to], clauses[to + 1]];
  // «Это напоминает ситуацию в транспорте: …» is said; «мы видим результат: …» only announces.
  const announces = (clause: Clause) => !clause.words.some(finite) || clause.words.length < LEAST_WORDS || clause.words.some(({ key }) => !LIKENS.test(key) && (tells(key) || SHOWS.test(key))) || WAITS.test(clause.words[clause.words.length - 1].key);
  // «Сравнение — вор радости»: a dash after words without a verb is their verb.
  const halved = /[—–]/u.test(last?.mark ?? '') && !last.words.some((word) => kept.has(word) && finite(word));
  if (!last || halved || (last.mark === ':' && announces(last)) || CONTRAST.test(next.words[0].key) || (after && THAT.test(after.words[0].key) && next.words.length <= 2)) return false;
  const told = stands.slice(stands.slice(0, -1).findLastIndex(({ mark }) => mark === ':') + 1);
  return told.some((clause) => !under(clause) && (clause.words.some((word) => kept.has(word) && finite(word)) || /[—–]/u.test(clause.mark)));
}

/** The longest beginning of a long line that still says what he said. */
function glance(clauses: Clause[], bonds: Bonds, kept: ReadonlySet<Word>): ReadonlySet<Word> {
  if (kept.size <= GLANCE_WORDS) return kept;
  // «Реакция детей разная: один…, а другой…» — the two halves are what the line is for, they do not go together either.
  const halves = (words: ReadonlySet<Word>) => bonds.pairs.filter((pair) => pair.some((half) => half.clauses[0].words.some((word) => words.has(word)))).length;
  for (let to = clauses.length - 1; to > 0; to -= 1) {
    const short = new Set(clauses.slice(0, to).flatMap(({ words }) => words).filter((word) => kept.has(word)));
    if (short.size < LEAST_WORDS) break;
    if (short.size <= GLANCE_WORDS && whole(clauses, to, short) && halves(short) === halves(kept) && !new Cutting(clauses, bonds, short).refusal()) return short;
  }
  return kept;
}

/** «Напоминает ситуацию в транспорте» — what does? The «это» or «он» right before the verb stands with it. */
const SUBJECT = /^(?:это|он|она|оно|они|це|він|вона|воно|вони|this|it|he|she|they)$/u;
function withSubject(clauses: Clause[], kept: Set<Word>): Set<Word> {
  for (const { words } of clauses) {
    const first = words.findIndex((word) => kept.has(word));
    if (first > 0 && finite(words[first]) && SUBJECT.test(words[first - 1].key)) kept.add(words[first - 1]);
  }
  return kept;
}

/** Words that carry nothing of their own: what joins, points or stands for another word. */
export const isIdle = (word: string): boolean => { const key = bare(word); return key.length < 3 || [FILLER, JOINER, PREPOSITION, OWN_WHO, ITSELF].some((kind) => kind.test(key)); };

export type Cut = { text: string; /** What had to be put back into the cue, first things first; empty when it stood as it came. */ back: string[] };
/** How much of a cue must be his for it to point at anything. */
const POINTS_SHARE = 0.5;

/** A line of the plan: what he says, cut to the cue as far as it may be cut. `half`: the other half of it is a line of its own. */
export function cutLine(said: string, cue: string, half = false): Cut {
  const clauses = clausesIn(said);
  const bonds = bondsIn(said, clauses);
  const { pairs, alien } = match(clauses, cue, false);
  const back: string[] = alien ? [`«${alien}» is not his word`] : [];
  const content = Array.from(cue.matchAll(WORD), ([word]) => bare(word)).filter((key) => !FILLER.test(key) && !JOINER.test(key) && !PREPOSITION.test(key)).length;
  const meant = pairs.filter(({ his }) => !his.idle && !PREPOSITION.test(his.key));
  const all = new Set(clauses.flatMap(({ words }) => words));
  const inFull = () => { const kept = glance(clauses, bonds, all); return { text: kept === all ? said : write(said, clauses, joinedWell(clauses, bonds, kept, half), new Map()), back: [...back, 'whole'] }; };
  if (!meant.length || meant.length < content * POINTS_SHARE) return inFull();
  // One line is cut from one sentence: the one the cue takes most from.
  const sentenceOf = (word: Word) => (clauses.find(({ words }) => words.includes(word)) as Clause).sentence;
  const count = (sentence: number) => meant.filter(({ his }) => sentenceOf(his) === sentence).length;
  const main = [...new Set(meant.map(({ his }) => sentenceOf(his)))].reduce((best, next) => (count(next) > count(best) ? next : best));
  const own = pairs.filter(({ his }) => sentenceOf(his) === main);
  // A word of the cue that is not his left a hole: the clauses it points at stand as he said them.
  const kept = new Set(own.map(({ his }) => his));
  if (alien) clauses.filter(({ words }) => words.some((word) => kept.has(word) && !word.idle)).forEach(({ words }) => words.forEach((word) => kept.add(word)));
  const as = new Map(own.map(({ his, as: written }): [Word, string] => [his, written]));
  const hanging: Clause[] = [];
  for (let step = 0; step < 60; step += 1) {
    const refusal = new Cutting(clauses, bonds, kept).refusal();
    if (!refusal) for (const clause of hanging.reverse()) {
      // «…, говоря, что увидел» — with what he says goes the word that he says it.
      const head = clauses[clauses.indexOf(clause) - 1];
      const words = [...(THAT.test(clause.words[0].key) && head && head.words.length <= 2 && head.words.some((word) => tells(word.key)) ? head.words : []), ...clause.words];
      const without = new Set([...kept].filter((word) => !words.includes(word)));
      if (kept.size > GLANCE_WORDS && without.size >= LEAST_WORDS && !new Cutting(clauses, bonds, without).refusal()) words.forEach((word) => kept.delete(word));
    }
    // Beside words that were put back a changed ending would not agree: then all of it is in his letters.
    if (!refusal) return { text: write(said, clauses, withSubject(clauses, joinedWell(clauses, bonds, glance(clauses, bonds, kept), half)), back.length ? new Map() : as), back };
    const size = kept.size;
    refusal.back.forEach((word) => kept.add(word));
    if (kept.size === size) break;
    if (refusal.hangs) hanging.push(refusal.hangs);
    back.push(refusal.why);
  }
  return inFull();
}
