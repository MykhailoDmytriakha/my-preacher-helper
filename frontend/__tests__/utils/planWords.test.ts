import { sameWords, shareFrom, wordKey } from '@/utils/planWords';

describe('how the plan compares words', () => {
  it('takes two lines for one only when their words are the same', () => {
    expect(sameWords('Бог принимает кающихся грешников.', 'бог принимает кающихся грешников')).toBe(true);
    expect(sameWords('Бог принимает кающихся грешников', 'Бог не принимает упрямых грешников')).toBe(false);
    expect(sameWords('Всё готово', 'все готово')).toBe(true);
  });

  it('knows which sentence a cue points at by the stems of its words, and a short word only whole', () => {
    expect(shareFrom('охлаждение первой любви', 'первая любовь')).toBe(1);
    expect(shareFrom('вот я, пошли меня', 'почему один готов идти')).toBe(0);
    expect(shareFrom('что он имеет', '')).toBe(0);
  });

  it('drops printed stress and the dots of «ё», and keeps «ї» and «й»', () => {
    expect(wordKey('Па́стир йде, її ёж')).toBe('пастир йде, її еж');
  });
});
