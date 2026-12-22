import { comparePlanTexts, countPlanChanges, planLines, readsTheSame, type ComparisonLine } from '@/utils/planComparison';

/** A line as a person sees it: its sign, its words, the changed ones in brackets. */
const drawn = (lines: ComparisonLine[]) => lines.map(({ op, words }) =>
  `${op} ${words.map(({ text, changed }) => (changed ? `[${text}]` : text)).join('')}`);
const compare = (before: string, after: string) => drawn(comparePlanTexts(before, after));

/**
 * The two texts of one point of the owner's sermon, 2026-12-21: what he had saved and what the AI wrote. On the page they
 * stood as two whole blocks under each other, and he could not see that three of his lines were gone.
 */
describe('two texts of a plan cell, line under line', () => {
  it('leaves what stands plain, puts the going line over the coming one and marks the changed words', () => {
    expect(compare(
      '*Мф 21:28*: "…сын! пойди сегодня работай."\n\n**Объяснение:**\n\n- Тот, кто был непослушным, стал послушным от сердца\n- Старший сын не любил брата',
      '*Мф 21:28–29*: "…сын! пойди сегодня работай."\n\n**Объяснение:**\n\n- Тот, кто был непослушным, стал послушным',
    )).toEqual([
      '- [Мф 21:28]: "…сын! пойди сегодня работай."',
      '+ [Мф 21:28–29]: "…сын! пойди сегодня работай."',
      '  Объяснение:',
      '- Тот, кто был непослушным, стал послушным [от сердца]',
      '+ Тот, кто был непослушным, стал послушным',
      '- Старший сын не любил брата',
    ]);
  });

  it('counts a place in Scripture as one word, whatever stands after the colon', () => {
    const [gone, came] = comparePlanTexts('Прочитать 1Кор 16:12 вслух всем', 'Прочитать 1Кор 16:13–14 вслух всем');
    expect(gone.words.find(({ changed }) => changed)?.text).toBe('1Кор 16:12');
    expect(came.words.find(({ changed }) => changed)?.text).toBe('1Кор 16:13–14');
  });

  it('shows two lines with nothing in common as one that left and one that came, unmarked', () => {
    expect(compare('- Отец ждёт сына', '- Виноградник стоит пустой')).toEqual(['- Отец ждёт сына', '+ Виноградник стоит пустой']);
  });

  it('does not call a step changed because its number moved', () => {
    const lines = comparePlanTexts('1. **Призыв**\n2. **Отказ**', '1. **Начало**\n2. **Призыв**\n3. **Отказ**');
    expect(drawn(lines)).toEqual(['+ Начало', '  Призыв', '  Отказ']);
    expect(lines.map(({ kind, number }) => [kind, number])).toEqual([['step', 1], ['step', 2], ['step', 3]]);
  });

  it('shows a text against an empty cell as coming whole, and the other way round', () => {
    expect(compare('', '- Одна мысль')).toEqual(['+ Одна мысль']);
    expect(compare('- Одна мысль', '')).toEqual(['- Одна мысль']);
    expect(compare('', '')).toEqual([]);
  });

  it('still shows both texts when they are too long to compare word by word', () => {
    const long = (word: string) => Array.from({ length: 220 }, (_, index) => `- ${word} ${index}`).join('\n');
    const lines = comparePlanTexts(long('old'), long('new'));
    expect(lines.filter(({ op }) => op === '-')).toHaveLength(220);
    expect(lines.filter(({ op }) => op === '+')).toHaveLength(220);
  });
});

describe('how much changes', () => {
  it('counts the lines that go and the lines that come over all the cells of a point', () => {
    expect(countPlanChanges([['- one\n- two\n- three', '- one\n- 2'], ['', '**Пример:** отец ждёт']])).toEqual({ goes: 2, comes: 3 });
    expect(countPlanChanges([['- one', '* one']])).toEqual({ goes: 0, comes: 0 });
  });
});

describe('the lines a person reads', () => {
  it('knows a verse, the name of a part, a step and a thought', () => {
    expect(planLines('### First\n\n*Ис 6:8*: пошли меня\n\n*Исх 4:13*\n\n**Пример:** отец ждёт\n\n1. **Идти**').map(({ kind, text }) => [kind, text])).toEqual([
      ['heading', 'First'], ['text', 'Ис 6:8: пошли меня'], ['verse', 'Исх 4:13'], ['part', 'Пример:'], ['text', 'отец ждёт'], ['step', 'Идти'],
    ]);
  });
});

describe('texts that read the same', () => {
  it('does not ask about a text that differs only in how it is typed', () => {
    expect(readsTheSame('**Объяснение:** отец ждёт', '**Объяснение:**\n\n- отец ждёт\n')).toBe(true);
    expect(readsTheSame('- one\n- two', '* one\n* two')).toBe(true);
  });
  it('says where a link leads: the same word that leads elsewhere is another text', () => {
    expect(readsTheSame('[Read](https://example.org/a)', '[Read](https://example.org/b)')).toBe(false);
    expect(comparePlanTexts('[Read](https://example.org/a) today', '[Read](https://example.org/b) tomorrow').map(({ text }) => text))
      .toEqual(['Read (https://example.org/a) today', 'Read (https://example.org/b) tomorrow']);
    expect(readsTheSame('![Map](https://example.org/a.png)', '![Map](https://example.org/b.png)')).toBe(false);
  });

  it('sees one changed word and a changed order', () => {
    expect(readsTheSame('- отец ждёт', '- отец ждал')).toBe(false);
    expect(readsTheSame('- one\n- two', '- two\n- one')).toBe(false);
    expect(readsTheSame('', '- one')).toBe(false);
    // Inside the condition or beside it: what the line hangs on is a part of what it says.
    const inside = '- Когда помогаем ближнему:\n  - Молимся за него\n- Благодарим Бога';
    const beside = '- Когда помогаем ближнему:\n- Молимся за него\n- Благодарим Бога';
    expect(readsTheSame(inside, beside)).toBe(false);
    expect(comparePlanTexts(inside, beside).map(({ op, text }) => `${op}${text}`)).toEqual([
      ' Когда помогаем ближнему:', '-Молимся за него', '+Молимся за него', ' Благодарим Бога']);
    // The lines of a step hang on its number, not on one another.
    expect(readsTheSame('1. **Шаг**\n\n   **Пример:** Он ждёт', '1. **Шаг**\n\n   **Пример:**\n   - Он ждёт')).toBe(true);
  });
});
