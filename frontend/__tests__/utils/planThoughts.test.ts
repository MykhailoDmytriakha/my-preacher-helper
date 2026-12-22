import { planSentences } from '@/utils/planThoughts';

const ids = (thoughts: string[]) => planSentences(thoughts, 'ru').map(({ id, text }) => `${id} ${text}`);

describe('thoughts taken apart sentence by sentence', () => {
  it('gives every sentence an address and never cuts a reference in two', () => {
    expect(ids(['Бог обращается к церкви: «будь ревностен» (Откр. 3:19). Что это значит для нас?', 'Пётр пишет об этом в 1 Пет. 2:9 и дальше.'])).toEqual([
      '1.1 Бог обращается к церкви: «будь ревностен» (Откр. 3:19).', '1.2 Что это значит для нас?', '2.1 Пётр пишет об этом в 1 Пет. 2:9 и дальше.',
    ]);
  });

  it('leaves a short tail with the sentence it belongs to', () => {
    expect(ids(['Ветер не изменился, изменился взгляд Петра. Вот и всё.'])).toEqual(['1.1 Ветер не изменился, изменился взгляд Петра. Вот и всё.']);
  });

  it('keeps each item of a numbered list whole, dictated on lines or in one breath', () => {
    const lines = planSentences(['Три черты:\n1. Сердце открыто. Оно не считает.\n2. Рука открыта.'], 'ru');
    expect(lines.map(({ text, item }) => [text, item])).toEqual([['Три черты:', undefined], ['1. Сердце открыто. Оно не считает.', 1], ['2. Рука открыта.', 2]]);
    const inline = planSentences(['Пять вещей происходят в буре: 1. Сердце открывается. 2. Вера учится ходить. 3. Бог прославлен.'], 'ru');
    expect(inline.map(({ item }) => item)).toEqual([undefined, 1, 2, 3]);
  });

  it('gives each clause of a long breath without full stops its own address', () => {
    const breath = 'надо навестить больного соседа который лежит один уже вторую неделю и принести вдове хлеб и молоко чтобы ей хватило до пятницы а потом сесть и научить внука молитве которой меня научила мама и помолиться вместе с ним о его друзьях во дворе';
    const pieces = planSentences([breath], 'ru').map(({ text }) => text);
    expect(pieces.length).toBeGreaterThan(2);
    expect(pieces.join(' ')).toBe(breath);
  });

  it('never parts a long breath inside a reference', () => {
    const breath = 'Мы на прошлой неделе дома долго обсуждали слова Иисуса в (Ин. 3:16, 18) особенно подробно разбирая вопрос о том как передать эти слова людям которые слышат Евангелие в первый раз и ничего не знают';
    const pieces = planSentences([breath], 'ru').map(({ text }) => text);
    expect(pieces.join(' ')).toBe(breath);
    expect(pieces.filter((text) => text.includes('(Ин. 3:16, 18)'))).toHaveLength(1);
  });

  it('reads a list dictated in one line from its very first item', () => {
    expect(planSentences(['1. Навестить больного соседа. 2. Принести хлеб вдове.'], 'ru').map(({ item }) => item)).toEqual([1, 2]);
  });

  it('takes apart only a thought too long for one text, where it opens the next place', () => {
    const filler = (about: string) => Array.from({ length: 6 }, (_, index) => `Вот мысль про это место номер ${index} ${about}.`).join(' ');
    const long = `Первый стих читаем сейчас (Ин. 3:16). ${filler('первое')} А теперь второй стих (Рим. 5:8). ${filler('второе')}`;
    expect([...new Set(planSentences([long], 'ru').map(({ thought, source }) => `${thought}/${source}`))]).toEqual(['1/0', '2/0']);
    expect(new Set(planSentences(['Коротко (Ин. 3:16). И ещё одно место (Рим. 5:8).'], 'ru').map(({ thought }) => thought)).size).toBe(1);
  });
});
