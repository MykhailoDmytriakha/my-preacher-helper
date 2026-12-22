import { standTogether, wholeSense } from '@/utils/planGovernors';
import { planSentences, saidWhole } from '@/utils/planThoughts';

const sayings = (thought: string) => saidWhole(planSentences([thought], 'ru')).map(({ text }) => text);
const part = (text: string, words: string) => { const at = text.indexOf(words); return text.slice(...wholeSense(text, [at, at + words.length])); };

describe('sentences of his that stand only together', () => {
  it.each([
    ['Он говорит, что Бог оставил его навсегда. Но это совсем не так на самом деле.', 1],
    ['Бог тебя забыл и больше не слышит. Так думает человек в отчаянии.', 1],
    ['Это самая старая ложь на свете. Бог жалеет для тебя доброго.', 1],
    ['Может ли Бог забыть тебя сегодня? Никогда этого не будет.', 1],
    ['Он говорил: «Бог далеко от всех нас. Он не слышит молитвы бедных». Мы верим иначе вместе.', 1],
    ['Пётр вышел из дома и заплакал. Иоанн остался у креста с Марией.', 2],
    ['Божье желание — видеть нас ревностными. Но что же значит быть ревностным?', 2],
  ])('%s', (thought, count) => {
    expect(sayings(thought)).toHaveLength(count);
  });

  it('says which of the two governs the other', () => {
    expect(standTogether('Бог далеко от нас.', 'Бог далеко от нас.', 'Но это ложь.')).toBe('back');
    expect(standTogether('Фарисеи рассуждали так.', 'Фарисеи рассуждали так.', 'Бог любит только праведных людей.')).toBe('forward');
    expect(standTogether('Иисус сел в лодку.', 'Иисус сел в лодку.', 'Ученики пошли за Ним следом.')).toBeNull();
  });

  it('joins a half with no verb of its own to the half it hangs on, however far back, and leaves two full statements apart', () => {
    const first = 'С одной стороны, вы сталкиваетесь с сыном, чьи слова ласкают слух.';
    expect(sayings(`${first} С другой — с тем, кто исполняет дело.`)).toHaveLength(1);
    expect(sayings(`${first} Он обещает отцу и никуда не идёт. С другой стороны, с тем, кто исполняет дело.`)).toHaveLength(1);
    expect(sayings(`${first} С другой стороны, вы видите того, кто молча исполняет дело.`)).toHaveLength(2);
    expect(sayings('On the one hand, we are saved by grace. On the other hand, we still fight sin.')).toHaveLength(2);
  });

  it('keeps together the clauses of one long breath that mean nothing apart', () => {
    const breath = 'Несмотря на то что Аполлос был талантливым проповедником, сильным в риторике и одарённым человеком, о нём звучит горькая заметка: он обещал прийти к ним лишь тогда, когда ему самому это будет наконец удобно.';
    expect(planSentences([breath], 'ru').length).toBeGreaterThan(1);
    expect(sayings(breath)).toEqual([breath]);
  });
});

describe('a part of a verse reaches as far as its sense', () => {
  it.each([
    ['Сказал безумец в сердце своем: «нет Бога». Они развратились.', 'нет Бога', 'Сказал безумец в сердце своем: «нет Бога'],
    ['Не думайте, что Я пришел нарушить закон или пророков.', 'Я пришел нарушить закон', 'Не думайте, что Я пришел нарушить закон'],
    ['Все мне позволительно, но не все полезно; все мне позволительно.', 'Все мне позволительно', 'Все мне позволительно, но не все полезно'],
    ['Что же скажем? оставаться ли нам в грехе? Никак. Мы умерли для греха.', 'оставаться ли нам в грехе', 'оставаться ли нам в грехе? Никак.'],
    ['Не всякий, говорящий Мне, войдет в Царство Небесное.', 'войдет в Царство Небесное', 'Не всякий, говорящий Мне, войдет в Царство Небесное'],
    ['И услышал я голос Господа. И я сказал: вот я, пошли меня.', 'вот я, пошли меня', 'вот я, пошли меня'],
  ])('%s', (verse, words, expected) => {
    expect(part(verse, words)).toBe(expected);
  });
});
