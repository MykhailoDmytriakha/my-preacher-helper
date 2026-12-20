import { placesInThoughts, planVerseWriter, withoutPlaces, wordsToRead } from '@/utils/planVerses';

import { bookFromFiles } from '../../test-utils/bibleBookFiles';

import type { AppLocale } from '@/utils/appLocale';

const writer = async (thoughts: string[], language: AppLocale = 'ru', fetchText = bookFromFiles) =>
  planVerseWriter(await placesInThoughts(thoughts, language, fetchText), language);

/** The owner, 2026-12-20: the plan stands on the verse in the Bible's own words, not in the words a model gives it. */
describe('the verses of a plan are the words of the app\'s Bible', () => {
  it('lists every place the thoughts name once, in their order, with its words', async () => {
    const places = await placesInThoughts(['«Вот я» (Ис. 6:8), а другой (Исх. 4:13).', 'И снова Ис. 6:8; весь Мал. 3'], 'ru', bookFromFiles);
    expect(places.map(({ label }) => label)).toEqual(['Ис 6:8', 'Исх 4:13', 'Мал 3']);
    expect(places[0].verses[0].words).toContain('вот я, пошли меня');
    // A whole chapter is named, not quoted.
    expect(places[2].verses).toEqual([]);
  });

  it('shows the named part in the Bible\'s own letters, whole clauses of it, marked where it was cut', async () => {
    const verses = await writer(['(Ис. 6:8)', '(1 Пар. 29:9)']);
    expect(verses.quote('Ис 6:8', 'ВОТ Я пошли меня')).toBe('Ис 6:8: "…вот я, пошли меня."');
    // «народ усердию их» opens in the middle of a clause: the clause is completed.
    expect(verses.quote('1Пар 29:9', 'народ усердию их, потому что они от всего сердца жертвовали Господу'))
      .toBe('1Пар 29:9: "И радовался народ усердию их, потому что они от всего сердца жертвовали Господу…"');
  });

  it('never shows words that do not stand there: the whole place stands instead', async () => {
    const verses = await writer(['он обещал прийти, когда ему самому будет удобно (1 Кор. 16:12)']);
    const quote = verses.quote('1Кор 16:12', 'обещал прийти, когда ему самому будет удобно');
    expect(quote).not.toContain('обещал');
    expect(quote).toContain('а придет, когда ему будет удобно.');
    expect(quote).toMatch(/^1Кор 16:12: "А что до брата Аполлоса/);
  });

  it('writes a long place by its part, under the name of the verses shown, and by its name alone when no part of it was found', async () => {
    const verses = await writer(['(Мф. 25:31-46)']);
    expect(verses.quote('Мф 25:31–46', 'так как вы сделали это одному из сих братьев Моих меньших, то сделали Мне'))
      .toBe('Мф 25:40: "И Царь скажет им в ответ: «истинно говорю вам: так как вы сделали это одному из сих братьев Моих меньших, то сделали Мне»." (Мф 25:31–46)');
    expect(verses.quote('Мф 25:31–46', 'они не помогли никому')).toBe('Мф 25:31–46');
  });

  it('shows no question without its answer, and names the verse it shows', async () => {
    const verses = await writer(['Прочитаем Рим 6:1–2 целиком.']);
    expect(verses.quote('Рим 6:1–2', 'оставаться ли нам в грехе')).toBe('Рим 6:1: "…оставаться ли нам в грехе, чтобы умножилась благодать? Никак." (Рим 6:1–2)');
  });

  it('takes with an answer the question it answers, and leaves alone what is said by a speaker of its own', async () => {
    const verses = await writer(['(1 Кор. 15:32)', '(Ис. 6:8)']);
    expect(verses.quote('1Кор 15:32', 'станем есть и пить')).toContain('если мертвые не воскресают? Станем есть и пить');
    expect(verses.quote('Ис 6:8', 'вот я, пошли меня')).toBe('Ис 6:8: "…вот я, пошли меня."');
  });

  it('takes his quotation for said only when its words are the ones printed', async () => {
    const verses = await writer(['(1 Кор. 13:4-7)']);
    expect(verses.reads('1Кор 13:4–7', 'все переносит', 'любовь не завидует')).toBe(false);
    expect(verses.reads('1Кор 13:4–7', 'любовь не завидует', 'любовь не завидует')).toBe(true);
  });

  it('never lets a part of a verse say the opposite of the verse', async () => {
    const verses = await writer(['(Мф. 5:17)', '(1 Кор. 6:12)', '(1 Ин. 1:8)']);
    expect(verses.quote('Мф 5:17', 'Я пришел нарушить закон')).toContain('Не думайте, что Я пришел нарушить закон');
    expect(verses.quote('1Кор 6:12', 'Все мне позволительно')).toContain('но не все полезно');
    expect(verses.quote('1Ин 1:8', 'не имеем греха')).toContain('Если говорим, что не имеем греха');
    expect(verses.phrase('Мф 5:17', 'Я пришел нарушить закон')).toBeNull();
  });

  it('gives the model no page after page of a long reading, only its name', async () => {
    const [sermon, verse] = await placesInThoughts(['Прочитаем целиком Нагорную проповедь (Мф 5:1–7:29), а потом Ис. 6:8.'], 'ru', bookFromFiles);
    expect(sermon.verses.length).toBeGreaterThan(100);
    expect(wordsToRead(sermon)).toBe('');
    expect(wordsToRead(verse)).toContain('вот я, пошли меня');
  });

  it('keeps a bracket in which he says more than a place', () => {
    expect(withoutPlaces('Он оставил их (см. Ис. 6:8).', 'ru')).toBe('Он оставил их.');
    expect(withoutPlaces('Он оставил их (но не навсегда, Ис. 54:7).', 'ru')).toContain('но не навсегда');
  });

  it('knows a place however it is written and a piece of a place he named, and no place he did not name', async () => {
    const verses = await writer(['(Евр. 6:10-12)']);
    expect(verses.place('Евр. 6:10-12')).toBe('Евр 6:10–12');
    expect(verses.quote('Евр 6:12', null)).toMatch(/^Евр 6:12: "…дабы вы не обленились/);
    expect(verses.quote('Ин 3:16', null)).toBeNull();
  });

  it('gives the key phrase only when the place says it, and finds the one he and the verse share', async () => {
    const verses = await writer(['(Евр. 6:10-12)']);
    expect(verses.phrase('Евр 6:10–12', 'верою и терпением')).toBeNull();
    const said = ['Служат святым во имя Его.', 'Взирайте на тех, кто верою и долготерпением наследует обетования.'];
    expect(verses.sharedPhrase('Евр 6:10–12', said, { least: 3, most: 10 })).toBe('верою и долготерпением');
  });

  it('reads the Bible of the language the thoughts are written in', async () => {
    const ukrainian = await writer(['Очі їхні були стримані (Лк. 24:16)'], 'uk');
    // The printed stress marks of the Ukrainian text are no obstacle to finding the part.
    expect(ukrainian.quote('Лк 24:16', 'щоб Його не пізнали')).toBe('Лк 24:16: "…щоб Його не пізнали."');
    const english = await writer(['an anchor of the soul (Heb. 6:19)'], 'en');
    expect(english.quote('Heb 6:19', 'an anchor of the soul')).toContain('Which hope we have as an anchor of the soul');
  });

  it('writes the place alone when the book cannot be read — never the words of the answer', async () => {
    const verses = await writer(['(Ис. 6:8)'], 'ru', async () => { throw new Error('no file'); });
    expect(verses.quote('Ис 6:8', 'вот я, пошли меня')).toBe('Ис 6:8');
  });
});
