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

  it('never shows words that do not stand there: the shortest piece of the verse around them stands instead', async () => {
    const verses = await writer(['он обещал прийти, когда ему самому будет удобно (1 Кор. 16:12)']);
    expect(verses.quote('1Кор 16:12', 'обещал прийти, когда ему самому будет удобно')).toBe('1Кор 16:12: "…но он никак не хотел идти ныне, а придет, когда ему будет удобно."');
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
    const verses = await writer(['(1 Кор. 13:4-7)', '(Лк. 16:13)']);
    expect(verses.reads('Лк 16:13', 'Никакой слуга не может служить двум господам … Не можете служить Богу и маммоне', 'Никакой слуга не может служить двум господам, ибо или одного будет ненавидеть, а другого любить, или одному станет усердствовать, а о другом нерадеть')).toBe(false);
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

  it('prints the key phrases of a verse, not all of it: «для конспекта этого должно быть достаточно» (the owner, 2026-12-20)', async () => {
    const verses = await writer(['(Евр. 12:1-2)', '(Лк. 16:13)', '(Рим. 12:11)', '(Откр. 3:19)']);
    expect(verses.quote('Евр 12:1–2', 'с терпением будем проходить предлежащее нам поприще, взирая на начальника и совершителя веры'))
      .toBe('Евр 12:1–2: "…с терпением будем проходить предлежащее нам поприще, взирая на начальника и совершителя веры Иисуса…"');
    const contrast = 'Лк 16:13: "Никакой слуга не может служить двум господам, … или одному станет усердствовать, а о другом нерадеть. Не можете служить Богу и маммоне."';
    expect(verses.quote('Лк 16:13', 'Никакой слуга не может служить двум господам … или одному станет усердствовать, а о другом нерадеть. Не можете служить Богу и маммоне')).toBe(contrast);
    // Each phrase keeps what governs it: «нерадеть» is said under «Никакой … не может», «а о другом» with its «одному».
    expect(verses.quote('Лк 16:13', 'Никакой слуга не может служить двум господам … а о другом нерадеть … Не можете служить Богу и маммоне')).toBe(contrast);
    expect(verses.quote('Лк 16:13', 'или одному станет усердствовать, а о другом нерадеть')).toBe('Лк 16:13: "Никакой слуга не может служить двум господам, ибо или одного будет ненавидеть, а другого любить, или одному станет усердствовать, а о другом нерадеть…"');
    // Phrases of verses side by side keep the «…» between them, wherever the words were left out.
    const more = await writer(['(Чис. 25:12-13)', '(Флп. 2:19-21)']);
    expect(more.quote('Чис 25:12–13', 'Я даю ему Мой завет мира … за то, что он показал ревность по Боге своем')).toBe('Чис 25:12–13: "…Я даю ему Мой завет мира, … за то, что он показал ревность по Боге своем и заступил сынов Израилевых."');
    expect(more.quote('Флп 2:19–21', 'вскоре послать к вам Тимофея … Ибо я не имею никого равно усердного')).toMatch(/Тимофея, … Ибо я не имею никого равно усердного/u);
    // A verse of one printed line stands whole; a longer one by its phrase.
    expect(verses.quote('Рим 12:11', 'духом пламенейте')).toBe('Рим 12:11: "…в усердии не ослабевайте; духом пламенейте; Господу служите…"');
    expect(verses.quote('Откр 3:19', 'будь ревностен и покайся')).toBe('Откр 3:19: "…Итак будь ревностен и покайся."');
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
    const ukrainian = await writer(['Зостаньтеся в місті (Лк. 24:49)'], 'uk');
    // The printed stress marks of the Ukrainian text are no obstacle to finding the part.
    expect(ukrainian.quote('Лк 24:49', 'а ви позостаньтеся в місті, аж поки зодягнетесь силою з висоти')).toMatch(/^Лк 24:49: "…а ви позоста́ньтеся в місті, аж поки зодя́гнетесь силою з висоти/u);
    const english = await writer(['an anchor of the soul (Heb. 6:19)'], 'en');
    expect(english.quote('Heb 6:19', 'an anchor of the soul')).toContain('Which hope we have as an anchor of the soul');
  });

  it('writes the place alone when the book cannot be read — never the words of the answer', async () => {
    const verses = await writer(['(Ис. 6:8)'], 'ru', async () => { throw new Error('no file'); });
    expect(verses.quote('Ис 6:8', 'вот я, пошли меня')).toBe('Ис 6:8');
  });
});
