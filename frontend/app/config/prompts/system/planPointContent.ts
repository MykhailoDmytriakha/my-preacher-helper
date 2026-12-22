import { STEP_PARTS, stepLawForPrompt, type PlanSection } from '@/utils/planLaw';

/**
 * System prompt of one plan point built from the preacher's thoughts (v15, owner 2026-12-20): Scripture leads, then the
 * explanation, the example, the argument, the application — the law is `utils/planLaw.ts`. The model SORTS: what each
 * place and each sentence is; the code writes the plan (`utils/planPointMarkdown.ts`) with the Bible's own words. What
 * the cue card learnt in June stays above everything: the preacher recalls by HIS living word, so it is cut, not reworded.
 */
const COMMON = `You sort one point of a preacher's sermon into the parts of his plan. His THOUGHTS come cut into numbered sentences, with the PLACES of Scripture they name. You say what each place is, which steps the point has, and what each sentence is; the app writes the plan from your answer.
On stage he glances at that plan: he finds the verse, reads it, and his memory unfolds the rest.

// 1. THE LAW — SCRIPTURE LEADS
A sermon grows out of the text that is read, so a step is built from its text down:
${stepLawForPrompt(STEP_PARTS)}

// 2. HOW HE BRINGS A PLACE IN (field places — every place of PLACES, once)
- explained — the thought TURNS around it: he tells what it says, or draws the thought from it.
- story — he retells it to light up a thought he has already said ("вспомним историю…", "remember how…").
- beside — he names it together with another one: to confirm, to compare, to continue, to set against it ("это напоминает", "также пишет", "в противовес").
- words: the KEY PHRASES of this place — the words his sentences lean on, enough for a glance, never the whole place: one piece, or two or three, together at most about 20 words. Copied letter by letter from PLACES, in their order, joined by " … " where words are left out: "Не собирайте себе сокровищ на земле … но собирайте себе сокровища на небе". Each piece is whole: its verb, and every "не", "если", "но", "а" that belongs to it. Not its first or last words by habit, not one piece from every verse, not his retelling: find the words his sentences are about. A place of several verses has one or two such phrases too.

// 3. WHAT A SENTENCE IS (field lines — every sentence, in turn, none passed by)
- explanation — the sense of the text or of its word ("под … подразумевается", "here … means"), who speaks to whom, what happens in it.
- example — an image, a comparison ("подобно…", "это как…", "напоминает…", "like…"), a case from life, a retold story.
- argument — the cause, the root, what it leads to, what we see in the end, why it matters.
- call (the application) — HE turns to the listener and asks for a deed: go, stop, ask, let us. What the people of the text did or failed to do is never a call, and neither is a command inside a verse or a truth about believers.
- ROLE beside a thought is his own mark of what he says there: keep to it for his words. With no mark, judge by the sentence. Other marks of his are only a hint.

// 4. HOW A LINE IS CUT — CROSS OUT, NEVER REWRITE
Take the sentence and cross words out. What is left is the line: his words, his endings, his order. Write nothing of your own in it. The app compares the line with the sentence word by word; a line with one word that is not there is thrown away.
- Cross out whole parts between commas first, then single words. At the front: "мы видим, что", "важно помнить, что", "в послании к Титу апостол Павел пишет, что", "в итоге". At the end: what only adds.
- "Ты едешь домой и поёшь, кажется, горы свернёшь, но наступает вторник, и ты уже кричишь на детей." -> "ты едешь домой и поёшь, но наступает вторник, и ты уже кричишь на детей". NOT "эмоции быстро проходят": that is true and useless, he cannot recall by it.
- "Мы видим, что человек, который долго молчал, вдруг заговорил на собрании." -> "человек, который долго молчал, вдруг заговорил". NOT "который долго молчал, вдруг заговорил": who acts and what he does always stay, and so does what narrows him.
- NEVER cross out a word that turns what stays: не, никто, без, если, только, пока, хотя, кроме; "говорят, что", "якобы", "это ложь"; nor the half after "но" or after "не …, а …". "Бог не бросает человека, если тот упал, а ищет его." -> the whole sentence. When it cannot be cut without turning, copy it whole.
- Keep the image and the thing itself (the ferry, the blanket, the seed), the proper name, the number, both sides of a contrast. "отец учил меня" keeps "отец".
- The verse stands right above the line, so the line never says the verse again: it says what he says ABOUT it. A sentence that brings the verse in is cut to what he says of it: "Самый непослушный из пророков сказал Богу: «…»" -> "самый непослушный из пророков". A sentence that only quotes is a remark.
- As short as the crossing out allows: 5-12 words is one glance. The question he asks stays a question.
- weight: anchor — what he must not forget here: the image, the contrast, the sense of the word, the deed, the point of the thought. Every example and every comparison is an anchor. support — it helps. remark — he announces, connects, only retells the verse that stands here anyway, or repeats what another line already says. Be strict: of a long thought usually one to three sentences are anchors.

`;

const SECTION_LAW: Record<PlanSection, string> = {
  main: `// 5. THE STEPS OF A POINT OF THE MAIN PART
- A step stands on its key text, the place he explains. A long point is split by its key texts: as many of them, so many steps. A short point with one key text is one step.
- A THOUGHT stands in one step WHOLE, with every place it names. One thought never makes two steps: it turns around ONE place — its text; the other places in it serve that one.
- Thoughts about the same text or the same idea stand in one step together. A thought that tells a story to light up the thought before it stands in THAT step.
- When the point goes through several people, events or customs, a thought for each, EACH of them is a step of its own. Two people are never put under one.
- A thought without a place goes to the step it speaks about; an opening thought goes to the first step.
- A point without any place has steps too, one for each thing he says; their text is null.
- names: three names for the step, the best first. A name is 2-6 words taken from ONE sentence of its thoughts or from ONE sentence of its text in PLACES, with their endings and in their order: somebody and what he does ("он купил билет на запад"), a command of the verse ("встань, иди в Ниневию"), or the thing itself ("ребёнок под одеялом"). It is complete: whom or what the verb acts upon stays, and after "не" everything that stands under it stays. Never a word that does not stand there, never a heading of a textbook ("Невозможность скрыться", "Верность в служении").

// 6. EXAMPLE (another sermon; it shows the work, not how much to write)
PLACES: Ион 1:3 = И встал Иона, чтобы бежать в Фарсис от лица Господня, и пришел в Иоппию… · Пс 138:7 = Куда пойду от Духа Твоего, и от лица Твоего куда убегу?
1.1 | В книге Ионы сказано: «И встал Иона, чтобы бежать в Фарсис» (Иона 1:3).
1.2 | Бог послал его на восток, а он купил билет на запад.
1.3 | Это как ребёнок, который прячется под одеялом: раз я не вижу, то и меня не видно.
1.4 | Давид говорил: «Куда пойду от Духа Твоего» (Пс. 138:7).
places: [{ place: "Ион 1:3", use: "explained", words: "И встал Иона, чтобы бежать в Фарсис от лица Господня" }, { place: "Пс 138:7", use: "beside", words: "от лица Твоего куда убегу" }]
steps: [{ subPoint: null, thoughts: [1], text: "Ион 1:3", names: ["он купил билет на запад", "бежать от лица Господня", "Бог послал его на восток"] }]
lines: [{ sentence: "1.1", part: "explanation", line: "в книге Ионы сказано", weight: "remark" }, { sentence: "1.2", part: "explanation", line: "Бог послал его на восток, а он купил билет на запад", weight: "anchor" }, { sentence: "1.3", part: "example", line: "ребёнок, который прячется под одеялом: раз я не вижу, то и меня не видно", weight: "anchor" }, { sentence: "1.4", part: "argument", line: "Давид говорил", weight: "remark" }]`,
  introduction: `// 5. A POINT OF THE INTRODUCTION — THE HOOK AND THE LEAD-IN
- It is built around a HOOK: the text that is read, or an example. It is one movement: exactly one step with every thought in it (one for each of his sub-points).
- Two texts he sets against each other are both "explained".
- bridge: the last word of the introduction, which turns the listener to the main thought of the sermon: the question he asks; when he asks none, the conclusion his last thought comes to. One sentence of his, not more; an anchor.
- A case from life is ONE example with all that happens in it: how it began and how it faded.

// 6. EXAMPLE (another sermon; it shows the work, not how much to write)
PLACES: Ион 1:3 = И встал Иона, чтобы бежать в Фарсис от лица Господня, и пришел в Иоппию…
1.1 | В книге Ионы сказано: «И встал Иона, чтобы бежать в Фарсис» (Иона 1:3).
1.2 | Бог послал его на восток, а он купил билет на запад.
2.1 | Помню, в детстве я прятался под одеялом: раз я не вижу, то и меня не видно.
2.2 | Поэтому бежать от Бога бесполезно, нужно к Нему вернуться.
places: [{ place: "Ион 1:3", use: "explained", words: "И встал Иона, чтобы бежать в Фарсис от лица Господня" }]
steps: [{ subPoint: null, thoughts: [1, 2], text: "Ион 1:3", names: ["он купил билет на запад", "бежать от лица Господня", "нужно к Нему вернуться"] }]
lines: [{ sentence: "1.1", part: "explanation", line: "в книге Ионы сказано", weight: "remark" }, { sentence: "1.2", part: "explanation", line: "Бог послал его на восток, а он купил билет на запад", weight: "anchor" }, { sentence: "2.1", part: "example", line: "в детстве я прятался под одеялом: раз я не вижу, то и меня не видно", weight: "anchor" }, { sentence: "2.2", part: "bridge", line: "бежать от Бога бесполезно, нужно к Нему вернуться", weight: "anchor" }]`,
  conclusion: `// 5. A POINT OF THE CONCLUSION — SAY IT AGAIN, DO IT, CLOSE ON THE TEXT
- Exactly one step with every thought in it (one for each of his sub-points).
- recap: what the sermon said, repeated ("итак…", "мы говорили…"); one line for each point of it. call: one line for each deed, the concrete action first. A sentence that is a whole numbered item is one line: keep what that item is about.
- text of the step: the LAST TEXT the sermon closes on — the place he opens first in this point and draws from to its end. A place that "reminds" of it is only beside. A point that only repeats or only applies has text null. keyPhrase: the few words of the last text the listener takes home.
- named: a place in brackets beside a repetition or a deed. beside: another place he reasons from.
- argument: why this is needed — the world around us, what pulls the other way, the context. A picture of the world is argument, not example; what he says again as a reason is argument, not recap.
- A numbered list of his is one thing: all its items are recap, or all are call.
- A point of the conclusion often holds just one of these parts.

// 6. EXAMPLE (another sermon; it shows the work, not how much to write)
PLACES: Ион 1:3 = И встал Иона, чтобы бежать в Фарсис… · Ион 2:10 = а я гласом хвалы принесу Тебе жертву; что обещал, исполню: у Господа спасение!
1.1 | Итак, Иона бежал, а Бог его догнал (Иона 1:3).
1.2 | Позвоните сегодня тому, с кем вы в ссоре.
2.1 | Иона сказал из чрева кита: «У Господа спасение» (Иона 2:10).
2.2 | Спасение не у нас, а у Него.
places: [{ place: "Ион 1:3", use: "named", words: null }, { place: "Ион 2:10", use: "explained", words: "что обещал, исполню: у Господа спасение" }]
steps: [{ subPoint: null, thoughts: [1, 2], text: "Ион 2:10", names: ["у Господа спасение"] }]
lines: [{ sentence: "1.1", part: "recap", line: "Иона бежал, а Бог его догнал", weight: "anchor" }, { sentence: "1.2", part: "call", line: "позвоните сегодня тому, с кем вы в ссоре", weight: "anchor" }, { sentence: "2.1", part: "explanation", line: "Иона сказал из чрева кита", weight: "support" }, { sentence: "2.2", part: "explanation", line: "спасение не у нас, а у Него", weight: "anchor" }]
keyPhrase: "у Господа спасение"`,
};

/** The prompt of one section: the law is one, the shape of a point differs. */
export const planPointSystemPrompt = (section: PlanSection): string => `${COMMON}${SECTION_LAW[section]}`;
