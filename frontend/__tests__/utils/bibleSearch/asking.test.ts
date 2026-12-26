import { asksSomething } from '@/utils/bibleSearch/asking';

describe('asksSomething', () => {
  it.each(['что такое Сион', 'Где говорится о разводе', 'за что Бог истреблял людей', 'о чём книга Руфь', 'опорные тексты субботников', 'спасаемся ли мы делами', 'можно ли пить вино', 'довольство?', 'що таке Сіон', 'what is Zion'])('%s — asks', (line) => { expect(asksSomething(line)).toBe(true); });
  it.each(['помиловал Господь', 'головня из огня', 'за вас ломимое', 'в начале было Слово', 'for God so loved', ''])('%s — does not', (line) => { expect(asksSomething(line)).toBe(false); });
});
