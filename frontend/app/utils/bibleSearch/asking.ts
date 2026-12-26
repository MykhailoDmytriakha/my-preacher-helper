import { normalizeWord, wordsOfText } from './words';

/** The words a question or a request opens with: «что такое Сион», «где говорится о разводе», «покажи стихи о посте». */
const ASKING = new Set([
  'что', 'кто', 'где', 'когда', 'почему', 'зачем', 'как', 'какой', 'какая', 'какое', 'какие', 'каким', 'каком', 'какую', 'сколько', 'чей', 'чего', 'чему', 'чем', 'кого', 'кому', 'куда', 'откуда',
  'можно', 'нужно', 'надо', 'должен', 'должны', 'найди', 'покажи', 'расскажи', 'объясни',
  'що', 'хто', 'де', 'коли', 'чому', 'навіщо', 'як', 'який', 'яка', 'яке', 'які', 'яким', 'скільки', 'чий', 'чого', 'чим', 'куди', 'звідки', 'чи',
  'можна', 'треба', 'повинен', 'повинні', 'знайди', 'розкажи', 'поясни',
  'what', 'who', 'where', 'when', 'why', 'how', 'which', 'whose', 'does', 'did', 'can', 'should', 'may', 'find', 'show', 'tell', 'explain',
]);
/** One of these may stand before it: «за что Бог истреблял», «о чём книга Руфь». */
const BEFORE = new Set(['за', 'о', 'об', 'обо', 'в', 'из', 'для', 'от', 'с', 'к', 'по', 'про', 'на', 'у', 'і', 'и', 'а', 'від', 'до', 'з', 'for', 'about', 'in', 'to', 'and']);
/** And these tell it wherever they stand: «спасаемся ли мы делами», «опорные тексты субботников». */
const ANYWHERE = new Set(['ли', 'стихи', 'тексты', 'вірші', 'тексти', 'verses', 'passages', 'texts']);

/** Whether a line may ask something, by its words or its sign. */
export function asksSomething(line: string): boolean {
  const words = wordsOfText(line).map(normalizeWord);
  const [first = '', second = ''] = words;
  return line.trim().endsWith('?') || ASKING.has(first) || (BEFORE.has(first) && ASKING.has(second)) || words.some((word) => ANYWHERE.has(word));
}
