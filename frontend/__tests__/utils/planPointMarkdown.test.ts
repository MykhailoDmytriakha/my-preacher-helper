import { assemblePlanPoint, planPointContentCells, storedPlanPoint } from '@/utils/planPointMarkdown';
import { planSentences } from '@/utils/planThoughts';
import { placesInThoughts, planVerseWriter } from '@/utils/planVerses';
import ru from '@locales/ru/translation.json';

import { bookFromFiles } from '../../test-utils/bibleBookFiles';

import type { PlanStyle } from '@/api/clients/planTypes';
import type { PlanPointParts } from '@/config/schemas/zod/planPointParts.zod';
import type { SubPoint } from '@/models/models';
import type { PlanPart, PlanSection } from '@/utils/planLaw';

/**
 * THE LAW OF A PLAN POINT (owner, 2026-12-20): the text leads, then the explanation, the example, the argument, the
 * application. The model only sorts; what is written here is what the code holds whatever the model answers.
 */
type Answer = Partial<Omit<PlanPointParts, 'lines'>> & { lines: [sentence: string, part: string, line: string, weight?: 'core' | 'anchor' | 'support' | 'remark'][] };
type Options = { section?: PlanSection; style?: PlanStyle; closes?: boolean; subPoints?: SubPoint[]; under?: (string | null)[]; roles?: PlanPart[][] };

async function plan(thoughts: string[], answer: Answer, { section = 'main', style = 'memory', closes, subPoints, under, roles }: Options = {}) {
  const verses = planVerseWriter(await placesInThoughts(thoughts, 'ru', bookFromFiles), 'ru');
  const parts: PlanPointParts = {
    places: [], steps: [], ...answer,
    lines: answer.lines.map(([sentence, part, line, weight = 'anchor']) => ({ sentence, part, line, weight })),
  };
  return assemblePlanPoint(parts, {
    section, style, closes, subPoints, verses, language: 'ru', sentences: planSentences(thoughts, 'ru'), thoughtSubPoints: under,
    roles: (source) => roles?.[source] ?? [], label: (part) => ru.plan.law[part].name,
  }).content;
}
const step = (names: string | string[], thoughts: number[], text: string | null = null, subPoint: number | null = null) => ({ names: [names].flat(), thoughts, text, subPoint });
const about = (who: string, names: string | string[], thoughts: number[], text: string | null = null) => ({ ...step(names, thoughts, text), who });
const place = (name: string, use: string, words: string | null = null) => ({ place: name, use, words });

const jonah = [
  'В книге сказано: «И встал Иона, чтобы бежать в Фарсис» (Иона 1:3). Бог послал его на восток, а он купил билет на запад. Это как ребёнок под одеялом: раз я не вижу, то и меня не видно. Корень бегства в том, что Иона не хотел милости для врагов.',
];

describe('a step: the text, then the parts in the order of the law', () => {
  it('stands the verse first and the parts after it, in the law\'s order and under their names', async () => {
    const text = await plan(jonah, {
      places: [place('Иона 1:3', 'explained', 'встал Иона, чтобы бежать в Фарсис')], steps: [step('Иона бежит от Бога', [1], 'Иона 1:3')],
      lines: [['1.4', 'argument', 'Иона не хотел милости для врагов'], ['1.3', 'example', 'ребёнок под одеялом: я не вижу — и меня не видно'], ['1.2', 'explanation', 'послал на восток, а он купил билет на запад']],
    });
    expect(text).toBe([
      '*Ион 1:3: "И встал Иона, чтобы бежать в Фарсис…"*',
      '**Объяснение:** Бог послал на восток, а он купил билет на запад',
      '**Пример:** Это как ребёнок под одеялом: раз я не вижу, и меня не видно',
      '**Аргументация:** Корень бегства в том, что Иона не хотел милости для врагов',
    ].join('\n\n'));
  });

  it('writes no name for a part the thoughts do not hold, and no arrow or verse list at the end', async () => {
    const text = await plan(jonah, { places: [place('Иона 1:3', 'explained')], steps: [step('Иона бежит', [1], 'Иона 1:3')], lines: [['1.2', 'explanation', 'купил билет на запад']] });
    expect(text).not.toMatch(/Применение|Пример|→/);
    expect(text.indexOf('*Ион 1:3')).toBe(0);
  });

  it('does not say the verse a second time under the verse', async () => {
    const text = await plan(jonah, {
      places: [place('Иона 1:3', 'explained')], steps: [step('Иона бежит', [1], 'Иона 1:3')],
      lines: [['1.1', 'explanation', 'встал Иона, чтобы бежать в Фарсис'], ['1.2', 'explanation', 'купил билет на запад']],
    });
    expect(text).toContain('**Объяснение:** А он купил билет на запад');
    expect(text.match(/бежать в Фарсис/g)).toHaveLength(1);
  });

  it('puts his own sentence in place of a line that says something he did not', async () => {
    const text = await plan(jonah, { places: [place('Иона 1:3', 'explained')], steps: [step('Иона бежит', [1], 'Иона 1:3')], lines: [['1.2', 'explanation', 'непослушание всегда ведёт человека к духовному кризису']] });
    expect(text).toContain('Бог послал его на восток, а он купил билет на запад');
    expect(text).not.toContain('кризису');
  });

  it('brings his words through letter by letter: «нерадеть» never becomes «не радеть»', async () => {
    const thought = ['Человек не может служить двум господам — он неизбежно будет любить одного и нерадеть о другом.'];
    const text = await plan(thought, { steps: [step('Два господина', [1])], lines: [['1.1', 'argument', 'будет любить одного и не радеть о другом']] });
    expect(text).toBe('**Аргументация:** Он неизбежно будет любить одного и нерадеть о другом');
  });

  it('does not let a line deny what he affirms or affirm what he denies: the denial comes back', async () => {
    const thought = ['Епафрас не остаётся безучастным, он действует и искренне переживает о деле.'];
    const text = await plan(thought, { steps: [step('Епафрас', [1])], lines: [['1.1', 'argument', 'Епафрас остаётся безучастным и переживает о деле']] });
    expect(text).toBe('**Аргументация:** Епафрас не остаётся безучастным и переживает о деле');
  });

  it('keeps every living word of a line and only opens it with a capital', async () => {
    const text = await plan(['Сердце разгорается, кажется, что ты готов «в небо влететь», но проходит пара дней — и уныние.'], {
      steps: [step('Горение гаснет', [1])], lines: [['1.1', 'example', 'сердце разгорается, готов «в небо влететь» — проходит пара дней, и уныние']],
    });
    expect(text).toContain('**Пример:** Сердце разгорается, кажется, что ты готов «в небо влететь», но проходит пара дней — и уныние');
  });
});

describe('a long point is split by its key texts', () => {
  const thoughts = [
    'Аполлос обещал прийти, когда будет удобно (1 Кор. 16:12). В противовес есть люди, которые откликаются: «вот я, пошли меня» (Ис. 6:8).',
    'Епафрас не остаётся безучастным, он искренне переживает о деле (Кол. 4:13).',
    'Вспомним историю: семь колен не шли за своей землёй, хотя Бог всё приготовил (Нав. 18:3).',
  ];
  const places = [place('1Кор 16:12', 'explained', 'придет, когда ему будет удобно'), place('Ис 6:8', 'beside', 'вот я, пошли меня'), place('Кол 4:13', 'explained', 'он имеет великую ревность'), place('И.Нав 18:3', 'story', 'долго ли вы будете нерадеть')];
  const lines: Answer['lines'] = [['1.1', 'explanation', 'обещал прийти, когда будет удобно'], ['1.2', 'argument', 'есть люди, которые откликаются'], ['2.1', 'argument', 'не остаётся безучастным, искренне переживает о деле'], ['3.1', 'explanation', 'семь колен не шли за своей землёй']];

  it('gives each key text a numbered step with a name in his words, its verse and its parts inside', async () => {
    const text = await plan(thoughts.slice(0, 2), { places: places.slice(0, 3), steps: [step(['Аполлос ждёт удобства', 'Аполлос обещал прийти, когда будет удобно'], [1], '1Кор 16:12'), step('Он искренне переживает о деле', [2], 'Кол 4:13')], lines: lines.slice(0, 3) });
    expect(text).toContain('1. **Аполлос обещал прийти, когда будет удобно**\n\n   *1Кор 16:12: "…никак не хотел идти ныне, а придет, когда ему будет удобно."*');
    expect(text.match(/Аполлос обещал прийти/g)).toHaveLength(1);
    expect(text).toContain('2. **Он искренне переживает о деле**\n\n   *Кол 4:13:');
    // The other place of the thought serves the key text as its argument, beside the words that bring it in.
    expect(text).toContain('   **Аргументация:** Есть люди, которые откликаются — *Ис 6:8: "…вот я, пошли меня."*');
  });

  it('keeps a story told for the thought before it as an example there, with its verse — not as a step', async () => {
    const text = await plan(thoughts, { places, steps: [step('Аполлос ждёт удобства', [1], '1Кор 16:12'), step('Епафрас переживает', [2], 'Кол 4:13'), step('Колена не идут', [3], 'И.Нав 18:3')], lines });
    expect(text).not.toContain('3. ');
    expect(text).toContain('   **Пример:** Семь колен не шли за своей землёй, хотя Бог всё приготовил — *И.Нав 18:3: "…долго ли вы будете нерадеть…"*');
  });

  it('never splits one thought between steps, whatever the answer does with it', async () => {
    const text = await plan(thoughts.slice(0, 1), { places: places.slice(0, 2), steps: [step('Аполлос ждёт удобства', [1], '1Кор 16:12'), step('Исаия идёт', [1], 'Ис 6:8')], lines: lines.slice(0, 2) });
    expect(text).not.toMatch(/^\d\. /m);
  });

  it('reads a verse once in a point: where it comes back it is only named', async () => {
    const text = await plan(['Финеес показал ревность о Боге своём (Чис. 25:12-13).', 'Сыны Садока приближаются к Богу (Иез. 44:15). Так и Финеес удостоился завета за верность (Чис. 25:12-13).'], {
      places: [place('Чис 25:12–13', 'explained', 'Я даю ему Мой завет мира'), place('Иез 44:15', 'explained', 'те будут приближаться ко Мне')],
      steps: [step('Финеес получает завет', [1], 'Чис 25:12–13'), step('Сыны Садока приближаются', [2], 'Иез 44:15')],
      lines: [['1.1', 'explanation', 'показал ревность о Боге своём'], ['2.2', 'argument', 'Финеес удостоился завета за верность']],
    });
    expect(text.match(/\*Чис 25/g)).toHaveLength(1);
    expect(text).toContain('Финеес удостоился завета за верность (Чис 25:12–13)');
  });

  it('is one step when the same key text leads two', async () => {
    const text = await plan(['Первая любовь оставлена (Откр. 2:4).', 'И снова об этом: любовь движет христианином (Откр. 2:4).'], {
      places: [place('Откр 2:4', 'explained')], steps: [step('Любовь оставлена', [1], 'Откр 2:4'), step('Любовь движет', [2], 'Откр 2:4')],
      lines: [['2.1', 'explanation', 'любовь движет христианином']],
    });
    expect(text).not.toMatch(/^\d\. /m);
    expect(text.match(/Откр 2:4/g)).toHaveLength(1);
  });

  it('stands a thought that opens the point without a verse above the steps, unnamed', async () => {
    const text = await plan(['Не всё у нас выходит, но стремления это не отменяет.', ...thoughts.slice(0, 2)], {
      places: places.slice(0, 3), steps: [step('Есть люди, которые откликаются', [1, 2], '1Кор 16:12'), step('Епафрас переживает', [3], 'Кол 4:13')],
      lines: [['1.1', 'explanation', 'не всё выходит, но стремления это не отменяет'], ['2.1', 'explanation', 'обещал прийти, когда будет удобно']],
    });
    expect(text.startsWith('Не всё у нас выходит, но стремления это не отменяет.\n\n1. **Есть люди, которые откликаются**')).toBe(true);
  });

  it('keeps the first of several thoughts without a verse as a step of its own', async () => {
    const text = await plan(['Мы привыкаем к хорошему очень быстро.', 'Мы сравниваем себя с соседом каждый день.', 'Всё получено даром (1 Кор. 4:7).'], {
      places: [place('1Кор 4:7', 'explained')], steps: [step('Мы привыкаем', [1]), step('Мы сравниваем', [2]), step('Всё получено', [3], '1Кор 4:7')],
      lines: [['1.1', 'explanation', 'привыкаем к хорошему очень быстро'], ['2.1', 'explanation', 'сравниваем себя с соседом'], ['3.1', 'explanation', 'всё получено даром']],
    });
    expect(text).toMatch(/^1\. \*\*Мы привыкаем\*\*/);
    expect(text).toContain('3. **Всё получено даром**');
  });
});

describe('what a review proved could slip through (2026-12-20)', () => {
  const john = place('Ин 3:16', 'explained', 'Ибо так возлюбил Бог мир');

  it('lets no denial of a short word be lost', async () => {
    const text = await plan(['Бог не злой, Он милостив ко всем.'], { steps: [step('Бог милостив', [1])], lines: [['1.1', 'explanation', 'Бог злой, Он милостив ко всем']] });
    expect(text).toBe('**Объяснение:** Бог не злой, Он милостив ко всем');
  });

  it('lets no place into his line that he did not name there, nor into the name of a step', async () => {
    const text = await plan(['Пётр выходит из лодки к Иисусу.', 'Ветер пугает его, и он тонет.'], {
      steps: [step('Пётр выходит (Мф. 14:29)', [1]), step('Ветер пугает', [2])],
      lines: [['1.1', 'explanation', 'Пётр выходит из лодки к Иисусу (Мф. 14:29)'], ['2.1', 'explanation', 'ветер пугает его, Мф. 14:30, и он тонет']],
    });
    expect(text).not.toMatch(/\d:\d/);
    expect(text).toContain('1. **Пётр выходит');
    expect(text).toContain('Ветер пугает его, и он тонет');
  });

  it('keeps a deed said in one word', async () => {
    expect(await plan(['Покайтесь!'], { steps: [step('Покайтесь', [1])], lines: [['1.1', 'call', 'Покайтесь!']] })).toBe('**Применение:** Покайтесь!');
  });

  it('reads a verse in each sub-point that stands on it: they are separate cells', async () => {
    const subPoints = [{ id: 'a', text: 'Дар', position: 1 }, { id: 'b', text: 'Вера', position: 2 }];
    const text = await plan(['Бог отдаёт Сына нам в дар (Ин. 3:16).', 'Верующий не погибнет никогда (Ин. 3:16).'], {
      places: [john], steps: [step('Бог отдаёт', [1], 'Ин 3:16', 1), step('Верующий живёт', [2], 'Ин 3:16', 2)],
      lines: [['1.1', 'explanation', 'Бог отдаёт Сына нам в дар'], ['2.1', 'explanation', 'верующий не погибнет никогда']],
    }, { subPoints, under: ['a', 'b'] });
    expect(text.match(/\*Ин 3:16: "/g)).toHaveLength(2);
  });

  it('brings back an item of his list the answer passed by, under his own number', async () => {
    const text = await plan(['Три дела на эту неделю:\n1. Навестить больного соседа.\n2. Принести хлеб вдове.\n3. Помолиться о детях.'], {
      steps: [step('Три дела', [1])], lines: [['1.1', 'call', 'три дела на эту неделю'], ['1.2', 'call', 'навестить больного соседа'], ['1.4', 'call', 'помолиться о детях']],
    });
    expect(text).toContain('1) Навестить больного соседа; 2) Принести хлеб вдове; 3) Помолиться о детях');
  });

  it('has the same parts at every length: a part whose best line only helps still stands in the short plan', async () => {
    const answer: Answer = { steps: [step('Тюрьма', [1])], lines: [['1.1', 'explanation', 'Павел поёт в тюрьме ночью'], ['1.2', 'example', 'темница была как пустыня без воды', 'support']] };
    const thought = ['Павел поёт в тюрьме ночью. Темница была как пустыня без воды.'];
    for (const style of ['memory', 'narrative', 'exegetical'] as const) expect(await plan(thought, answer, { style })).toContain('**Пример:** Темница была как пустыня без воды');
  });

  it('keeps his mark above the place: a verse named in a thought marked «Пример» stands in the example', async () => {
    const text = await plan(['Бог любит мир и отдаёт Сына (Ин. 3:16).', 'Как отец ждёт сына у дороги, так и Он ждёт (Лк. 15:20).'], {
      places: [john, place('Лк 15:20', 'beside', 'когда он был еще далеко')], steps: [step('Бог любит', [1, 2], 'Ин 3:16')],
      lines: [['1.1', 'explanation', 'Бог любит мир и отдаёт Сына'], ['2.1', 'example', 'как отец ждёт сына у дороги, так и Он ждёт']],
    }, { roles: [[], ['example']] });
    expect(text).toMatch(/\*\*Пример:\*\* Как отец ждёт сына у дороги, так и Он ждёт — \*Лк 15:20:/);
    expect(text).not.toContain('Аргументация');
  });

  it('asks for the deed before the last text, unless the deed is drawn from that text', async () => {
    const text = await plan(['Итак, Бог любит нас первым.', 'Послужите слабому соседу сегодня.', 'Бог возлюбил мир (Ин. 3:16). Примите этот дар верою.'], {
      places: [john], steps: [step('Итог', [1, 2, 3], 'Ин 3:16')],
      lines: [['1.1', 'recap', 'Бог любит нас первым'], ['2.1', 'call', 'послужите слабому соседу сегодня'], ['3.2', 'call', 'примите этот дар верою']],
    }, { section: 'conclusion', closes: true });
    expect(text.replace(/\s+/g, ' ')).toMatch(/^\*\*Повторение:\*\* Бог любит нас первым \*\*Применение:\*\* Послужите слабому соседу сегодня \*Ин 3:16: .+\* \*\*Применение:\*\* Примите этот дар верою/);
  });
});

describe('what the second review proved (2026-12-20)', () => {
  it('does not turn a ban into a call because the same verb is called for in the other half', async () => {
    const text = await plan(['Не помогайте гордым, а помогайте бедным.'], { steps: [step('Помогайте бедным', [1])], lines: [['1.1', 'call', 'Помогайте гордым']] });
    expect(text).toBe('**Применение:** Не помогайте гордым, а помогайте бедным');
  });

  it('takes the words that open a list only from the thought the list is in, under its own sub-point', async () => {
    const subPoints = [{ id: 'a', text: 'Страх', position: 1 }, { id: 'b', text: 'Дела', position: 2 }];
    const text = await plan(['Вот предостережение для всей общины:', '4. Навестить больного соседа.\n7. Принести хлеб вдове.'], {
      steps: [step('Предостережение', [1], null, 1), step('Дела', [2], null, 2)],
      lines: [['1.1', 'explanation', 'вот предостережение для всей общины'], ['2.1', 'call', 'навестить больного соседа'], ['2.2', 'call', 'принести хлеб вдове']],
    }, { subPoints, under: ['a', 'b'] });
    expect(text).toMatch(/^### Страх\n\n[^#]*предостережение[^#]+### Дела\n\n\*\*Применение:\*\* \(4\) навестить больного соседа; \(7\) принести хлеб вдове$/i);
  });

  it('brings a whole list back when the answer gave only the words that open it', async () => {
    const text = await plan(['Вот дела на эту неделю:\n1. Навестить больного соседа.\n2. Принести хлеб вдове.'], { steps: [step('Дела', [1])], lines: [['1.1', 'call', 'дела на эту неделю']] });
    expect(text).toBe('**Применение:** Вот дела на эту неделю: 1) Навестить больного соседа; 2) Принести хлеб вдове');
  });

  it('keeps every item of a long list, with his numbers, at every length — before the first text too', async () => {
    const item = (n: number) => `${n}. Это довольно длинный пункт списка номер ${['раз', 'два', 'три', 'четыре', 'пять'][n - 1]} про нашу общую жизнь в церкви.`;
    const thoughts = [`Вот что мы видим вокруг:\n${[1, 2, 3, 4, 5].map(item).join('\n')}`, 'Бог возлюбил мир (Ин. 3:16).', 'Он доказал любовь (Рим. 5:8).'];
    const answer: Answer = {
      places: [place('Ин 3:16', 'explained'), place('Рим 5:8', 'explained')], steps: [step('Бог возлюбил', [1, 2], 'Ин 3:16'), step('Он доказал', [3], 'Рим 5:8')],
      lines: [['1.1', 'explanation', 'вот что мы видим вокруг'], ...[1, 2, 3, 4, 5].map((n): Answer['lines'][number] => [`1.${n + 1}`, 'explanation', item(n).slice(3), 'support'])],
    };
    for (const style of ['memory', 'narrative', 'exegetical'] as const) {
      const text = await plan(thoughts, answer, { style });
      for (const n of [1, 2, 3, 4, 5]) expect(text).toContain(`(${n}) `);
    }
  });

  it('reads a place where it is opened and only names it beside the repetition', async () => {
    const text = await plan(['Мы говорили о любви Божьей (Рим. 5:8).', 'Бог возлюбил мир (Ин. 3:16). Помните цену этого дара (Рим. 5:8).'], {
      places: [place('Рим 5:8', 'beside', 'Бог Свою любовь к нам доказывает'), place('Ин 3:16', 'explained')], steps: [step('Итог', [1, 2], 'Ин 3:16')],
      lines: [['1.1', 'recap', 'говорили о любви Божьей'], ['2.2', 'argument', 'помните цену этого дара']],
    }, { section: 'conclusion', closes: true });
    expect(text).toMatch(/^\*\*Повторение:\*\* Говорили о любви Божьей \(Рим 5:8\)\n\n\*Ин 3:16:/);
    expect(text).toContain('**Аргументация:** Помните цену этого дара — *Рим 5:8: "');
  });

  it('does not lose a thought whose mark names a part this section has not', async () => {
    expect(await plan(['Бог слышит наши молитвы всегда.'], { steps: [step('Бог слышит', [1])], lines: [['1.1', 'explanation', 'Бог слышит наши молитвы всегда']] }, { roles: [['recap']] })).toBe('**Объяснение:** Бог слышит наши молитвы всегда');
  });

  it('calls a step whose names are not his by his own shortest line, and does not say it again under the name', async () => {
    const text = await plan(['Маммона — это богатство и комфорт. Забота о земном отягчает сердце, и ревность гаснет.', 'Вера ведёт к делу.'], {
      steps: [step('Раздвоение служения маммоне', [1]), step('Вера ведёт к делу', [2])],
      lines: [['1.1', 'explanation', 'маммона — это богатство и комфорт'], ['1.2', 'argument', 'забота о земном отягчает сердце'], ['2.1', 'explanation', 'вера ведёт к делу']],
    });
    expect(text).toBe('1. **Маммона — это богатство и комфорт**\n\n   **Аргументация:** Забота о земном отягчает сердце\n\n2. **Вера ведёт к делу**\n\n   **Объяснение:** Вера ведёт к делу');
  });
});

describe('what the third review proved (2026-12-20)', () => {
  it('keeps two thoughts that share their words and say different things', async () => {
    const text = await plan(['Бог принимает кающихся грешников.', 'Бог не принимает упрямых грешников.'], {
      steps: [step('Грешники', [1, 2])], lines: [['1.1', 'explanation', 'Бог принимает кающихся грешников'], ['2.1', 'explanation', 'Бог не принимает упрямых грешников']],
    });
    expect(text).toBe('**Объяснение:**\n- Бог принимает кающихся грешников\n- Бог не принимает упрямых грешников');
  });

  it('says a thought once only when its words are the same', async () => {
    const text = await plan(['Бог верен Своему слову.', 'Бог верен Своему слову!'], {
      steps: [step('Верность', [1, 2])], lines: [['1.1', 'explanation', 'Бог верен Своему слову'], ['2.1', 'explanation', 'Бог верен Своему слову']],
    });
    expect(text.match(/Бог верен/g)).toHaveLength(1);
  });

  it.each([['Не я!', 'Не я!'], ['Go!', 'Go!'], ['І я.', 'І я']])('keeps a thought of one short word: %s', async (thought, expected) => {
    expect(await plan([thought], { steps: [step('', [1])], lines: [['1.1', 'explanation', thought]] })).toBe(`**Объяснение:** ${expected}`);
  });

  it('keeps a step that explains a text of its own though it opens on the text of the step before', async () => {
    const text = await plan(['Господь — Пастырь мой (Пс. 22:1).', 'После псалма (Пс. 22:1) читаем о любви Божьей (Ин. 3:16). Второй текст объясняет первый.'], {
      places: [place('Пс 22:1', 'explained'), place('Ин 3:16', 'explained')], steps: [step('Господь — Пастырь', [1], 'Пс 22:1'), step('Второй текст объясняет первый', [2], 'Ин 3:16')],
      lines: [['2.2', 'explanation', 'второй текст объясняет первый']],
    });
    expect(text).toMatch(/^1\. /);
    expect(text).toContain('2. **Второй текст объясняет первый**\n\n   *Ин 3:16: "');
  });

  it('opens no heading with a thought written as one', async () => {
    const text = await plan(['### Зачем мы слушаем Его голос?'], { steps: [step('', [1])], lines: [['1.1', 'explanation', 'зачем мы слушаем Его голос?']] });
    expect(text).toBe('**Объяснение:** Зачем мы слушаем Его голос?');
  });

  it('gives each step a name of his words, never of the answer', async () => {
    const text = await plan(['Никакой слуга не может служить двум господам (Лк. 16:13).', 'Любовь охладевает постепенно (Мф. 24:12).'], {
      places: [place('Лк 16:13', 'explained', 'Не можете служить Богу и маммоне'), place('Мф 24:12', 'explained', 'во многих охладеет любовь')],
      steps: [step(['Слуга выбирает своего господина', 'Не можете служить Богу'], [1], 'Лк 16:13'), step(['Маммона крадет служение', 'Любовь охладела', 'Любовь охладеет'], [2], 'Мф 24:12')],
      lines: [['1.1', 'explanation', 'слуга не может служить двум господам'], ['2.1', 'explanation', 'любовь охладевает постепенно']],
    });
    expect(Array.from(text.matchAll(/^\d\. (.+)$/gm), ([, name]) => name)).toEqual(['**Никакой слуга не может служить двум господам**', '**Любовь охладевает постепенно**']);
  });

  it('names a step by the only thing he says there, and does not say it again under the verse (the owner chose it on 2026-12-21)', async () => {
    const text = await plan(['Любовь охладевает постепенно (Мф. 24:12).', 'Тимофей искал угодного Христу (Флп. 2:21).'], {
      places: [place('Мф 24:12', 'explained', 'во многих охладеет любовь'), place('Флп 2:21', 'explained')],
      steps: [step('Любовь охладела', [1], 'Мф 24:12'), step(['Тимофей искал угодного Христу', 'Все ищут своего'], [2], 'Флп 2:21')],
      lines: [['1.1', 'explanation', 'любовь охладевает постепенно'], ['2.1', 'explanation', 'Тимофей искал угодного Христу']],
    });
    expect(text).toContain('2. **Тимофей искал угодного Христу**\n\n   *Флп 2:21:');
    expect(text.match(/Тимофей искал/g)).toHaveLength(1);
  });

  it('keeps apart one place read in two Bibles', async () => {
    const thoughts = ['Сначала прочитаем Пс 22:1 (Синод.).', 'Теперь прочитаем Пс 22:1 (Огієнко).'];
    const verses = planVerseWriter(await placesInThoughts(thoughts, 'ru', bookFromFiles), 'ru', (bible) => (bible === 'ubio' ? 'Огиенко' : undefined));
    const { content } = assemblePlanPoint({ places: [], steps: [], lines: [] }, {
      section: 'main', style: 'memory', verses, language: 'ru', sentences: planSentences(thoughts, 'ru'), label: (part) => ru.plan.law[part].name,
    });
    expect(content).toContain('*Пс 22:1: "Псалом Давида.');
    expect(content).toContain('*Пс 22:1 (Огиенко): "');
  });
});

describe('what the fourth review proved (2026-12-20)', () => {
  it('prints the key phrases the answer chose, and his line keeps the quotation they leave out (the owner, 2026-12-20)', async () => {
    const text = await plan(['Павел учит нас любви: «любовь не завидует» (1 Кор. 13:4–7).'], {
      places: [place('1Кор 13:4–7', 'explained', 'все переносит')], steps: [step('', [1], '1Кор 13:4–7')], lines: [['1.1', 'explanation', 'любовь не завидует']],
    });
    expect(text).toBe('*1Кор 13:7: "…все переносит." (1Кор 13:4–7)*\n\n**Объяснение:** «Любовь не завидует»');
  });

  it('keeps in his line a second quotation that the printed words do not hold, and what brings it in', async () => {
    const text = await plan(['Павел учит нас любви: «любовь не завидует». А заканчивает он словами о силе её терпения: «все переносит» (1 Кор. 13:4–7).', 'И ещё раз о том же: «любовь не завидует» (1 Кор. 13:4–7).'], {
      places: [place('1Кор 13:4–7', 'explained')], steps: [step('', [1, 2], '1Кор 13:4–7')], lines: [['1.2', 'explanation', 'все переносит'], ['2.1', 'explanation', 'любовь не завидует']],
    });
    for (const words of ['любовь не завидует', 'все переносит']) expect(text.toLowerCase()).toContain(words);
  });

  it('prints of a verse only the key words the answer named', async () => {
    const text = await plan(['Евангелие предупреждает: «по причине умножения беззакония, во многих охладеет любовь» (Мф. 24:12).'], {
      places: [place('Мф 24:12', 'explained', 'во многих охладеет любовь')], steps: [step('', [1], 'Мф 24:12')], lines: [],
    });
    expect(text).toBe('*Мф 24:12: "…во многих охладеет любовь…"*');
  });

  const subPoints = [{ id: 'a', text: 'Прощение', position: 1 }, { id: 'b', text: 'Прощение', position: 2 }];
  const answerOf = (thoughts: string[], under: (string | null)[], steps: Answer['steps'] = []) => assemblePlanPoint(
    { places: [], steps: steps as PlanPointParts['steps'], lines: [] },
    { section: 'main', style: 'memory', language: 'ru', verses: planVerseWriter([], 'ru'), sentences: planSentences(thoughts, 'ru'), subPoints, thoughtSubPoints: under, label: (part) => ru.plan.law[part].name },
  );

  it('writes a thought of the point itself into its own cell, not under the first sub-point', () => {
    const answer = answerOf(['Начнём сегодня с молитвы.', 'Прости своего брата сегодня.'], [null, 'a'], [step('Начнём с молитвы', [1]), step('Прости брата', [2])]);
    expect(planPointContentCells(answer, { id: 'p', subPoints })).toEqual({ p: '**Объяснение:** Начнём сегодня с молитвы', a: '**Объяснение:** Прости своего брата сегодня' });
  });

  it('keeps the steps of the point itself apart, as the answer made them', () => {
    const answer = answerOf(['Мы привыкаем к милости Божьей.', 'Мы сравниваем себя с соседом.', 'Прости своего брата сегодня.'], [null, null, 'a'],
      [step('Мы привыкаем к милости Божьей', [1]), step('Мы сравниваем себя с соседом', [2]), step('', [3])]);
    expect(planPointContentCells(answer, { id: 'p', subPoints }).p).toMatch(/^1\. [\s\S]+\n\n2\. /);
  });

  it('holds the place of an empty sub-point with the same title, for a tab opened before this version', () => {
    const { content } = answerOf(['Прости своего брата сегодня.'], ['b']);
    expect(content).toBe('### Прощение\n\n### Прощение\n\n**Объяснение:** Прости своего брата сегодня');
    // Read by its headings alone, as that tab reads it.
    expect(planPointContentCells({ content }, { id: 'p', subPoints })).toEqual({ p: '', b: '**Объяснение:** Прости своего брата сегодня' });
  });
});

describe('read by eye in his own plan (2026-12-20)', () => {
  const romans = 'Апостол Павел говорит: «Не сообразуйтесь с веком сим, но преобразуйтесь обновлением ума вашего», принося себя в жертву живую (Рим. 12:1-2).';
  const say = (cue: string) => plan([romans], { places: [place('Рим 12:1–2', 'explained', 'не сообразуйтесь с веком сим')], steps: [step('', [1], 'Рим 12:1–2')], lines: [['1.1', 'argument', cue]] });

  it('does not make Paul offer himself when what he says has gone to the verse', async () => {
    expect(await say('апостол Павел говорит не сообразуйтесь с веком сим')).not.toContain('принося себя');
  });

  it('keeps what he says where the answer keeps the words that hang on it', async () => {
    expect(await say('принося себя в жертву живую')).toContain('обновлением ума вашего», принося себя в жертву живую');
  });

  it('opens no line of a repetition on a word that joined it to the one before', async () => {
    const text = await plan(['Итак, мы говорили о двух пророках. И ещё мы вспомнили блудного сына. Поэтому важно не останавливаться на полпути.'], {
      steps: [step('', [1])], lines: [['1.1', 'recap', 'мы говорили о двух пророках'], ['1.2', 'recap', 'и ещё мы вспомнили блудного сына'], ['1.3', 'recap', 'поэтому важно не останавливаться на полпути']],
    }, { section: 'conclusion' });
    expect(text).toBe('**Повторение:**\n- Мы говорили о двух пророках\n- Мы вспомнили блудного сына\n- Важно не останавливаться на полпути');
  });
});

describe('a long sentence of his cut to one glance (seen on the screen, 2026-12-20)', () => {
  it('is not cut inside its verse, and leaves no words without a predicate in its place', async () => {
    const thought = ['Но другой, не менее великий пророк, а, возможно, даже и выше, сказал: «Господи, пошли другого, кого можешь послать» (Исх. 4:13). Почему так происходит между людьми?'];
    const text = await plan(thought, {
      places: [place('Исх 4:13', 'explained', 'пошли другого')], steps: [step('Другой просит', [1], 'Исх 4:13')],
      lines: [['1.1', 'explanation', 'Моисей уклоняется от призвания'], ['1.2', 'bridge', 'почему так происходит между людьми?']],
    }, { section: 'introduction' });
    expect(text).toBe('*Исх 4:13: "Моисей сказал: Господи! пошли другого…"*\n\n**Подводка:** Почему так происходит между людьми?');
  });

  it('does not make a lead-in of a sentence left without its verse', async () => {
    const text = await plan(['Но другой, не менее великий пророк, а, возможно, даже и выше, сказал: «Господи, пошли другого, кого можешь послать» (Исх. 4:13).'], {
      places: [place('Исх 4:13', 'explained')], steps: [step('Другой просит', [1], 'Исх 4:13')], lines: [['1.1', 'explanation', 'другой, не менее великий пророк, сказал: «пошли другого, кого можешь послать»']],
    }, { section: 'introduction' });
    expect(text).not.toContain('Подводка');
  });

  it('never ends inside a quotation of another kind either', async () => {
    const thought = ['Мой дед, который пас колхозное стадо всю жизнь, всегда повторял нам одно: «Овца видит на десять метров, дальше она видит глазами пастуха, и только его глазами».'];
    const text = await plan(thought, { steps: [step('Дед пас', [1])], lines: [['1.1', 'example', 'совсем другие слова здесь стоят']] });
    expect((text.match(/«/g) ?? []).length).toBe((text.match(/»/g) ?? []).length);
  });
});

describe('a sentence that brings a verse in (read by eye in the proof runs, 2026-12-20)', () => {
  const thought = ['Любовь остывает незаметно для нас самих. Евангелие предупреждает: «по причине умножения беззакония, во многих охладеет любовь» (Мф. 24:12).'];
  const run = (line: string) => plan(thought, {
    places: [place('Мф 24:12', 'explained', 'во многих охладеет любовь')], steps: [step('Любовь остывает', [1], 'Мф 24:12')],
    lines: [['1.1', 'explanation', 'любовь остывает незаметно для нас самих'], ['1.2', 'argument', line]],
  });

  it('never joins the words that bring the verse in with the words of the verse: «Евангелие охлаждает любовь»', async () => {
    expect(await run('Евангелие охлаждает любовь')).toBe('*Мф 24:12: "…во многих охладеет любовь…"*\n\n**Объяснение:** Любовь остывает незаметно для нас самих');
  });

  it('gives no line to a long way in when the answer took its line from the verse', async () => {
    const text = await plan(['Когда мы пытаемся найти корень проблемы отсутствия ревности в жизни, ответ открывается в словах Христа: «Не можете служить Богу и маммоне» (Лк. 16:13). Маммона — это богатство и комфорт.'], {
      places: [place('Лк 16:13', 'explained', 'Не можете служить Богу и маммоне')], steps: [step('', [1], 'Лк 16:13')],
      lines: [['1.1', 'explanation', 'не можете служить Богу и маммоне'], ['1.2', 'explanation', 'маммона — это богатство и комфорт']],
    });
    expect(text).toBe('*Лк 16:13: "…Не можете служить Богу и маммоне."*\n\n**Объяснение:** Маммона — это богатство и комфорт');
  });

  it('gives no line to the words that only bring it in: «Евангелие предупреждает»', async () => {
    expect(await run('Евангелие предупреждает')).not.toContain('предупреждает');
  });
});

describe('thoughts without any Scripture', () => {
  it('still make a plan of his own steps, and a verse the answer thinks up never enters it', async () => {
    const text = await plan(['Мы привыкаем: пока вода из крана идёт, мы её не замечаем.', 'Мы сравниваем: радовался дивану, пока не сходил к соседу.'], {
      places: [place('1Фес 5:18', 'explained', 'За все благодарите')], steps: [step('Мы привыкаем', [1], '1Фес 5:18'), step('Мы сравниваем', [2])],
      lines: [['1.1', 'example', 'пока вода из крана идёт, мы её не замечаем'], ['2.1', 'example', 'радовался дивану, пока не сходил к соседу']],
    });
    expect(text).toBe([
      '1. **Мы привыкаем**', '   **Пример:** Пока вода из крана идёт, мы её не замечаем',
      '2. **Мы сравниваем**', '   **Пример:** Радовался дивану, пока не сходил к соседу',
    ].join('\n\n'));
  });
});

describe('nothing is lost and nothing is cut to a piece', () => {
  it('gives a thought the answer passed by its own first sentence, and a place its verse', async () => {
    const text = await plan([jonah[0], 'Давид говорил, что от Духа Божьего никуда не уйти (Пс. 138:7).'], {
      places: [place('Иона 1:3', 'explained')], steps: [step('Иона бежит', [1], 'Иона 1:3')], lines: [['1.2', 'explanation', 'купил билет на запад']],
    });
    expect(text).toContain('*Пс 138:7: "');
  });

  it('keeps one line of a thought that shows nothing else even when all its lines are remarks', async () => {
    const text = await plan(['Мысль первая про усталость в дороге.', 'Мысль вторая про радость в доме.'], {
      steps: [step('Про дорогу и дом', [1, 2])], lines: [['1.1', 'explanation', 'про усталость в дороге'], ['2.1', 'explanation', 'про радость в доме', 'remark']],
    });
    expect(text).toContain('Мысль вторая про радость в доме');
  });

  it('keeps his numbered list whole, in one line with the words that open it', async () => {
    const text = await plan(['Народ жертвовал от всего сердца (1 Пар. 29:9). Вот характеристики этого служения:\n1. Жертва от чистого сердца.\n2. Жертва с особым усердием.\n3. Служение рождало благодарность.'], {
      places: [place('1Пар 29:9', 'explained')], steps: [step('Народ жертвует', [1], '1Пар 29:9')],
      lines: [['1.2', 'explanation', 'характеристики этого служения', 'remark'], ['1.3', 'explanation', 'от чистого сердца', 'support'], ['1.4', 'argument', 'с особым усердием', 'remark'], ['1.5', 'explanation', 'рождало благодарность', 'support']],
    });
    expect(text).toContain('**Объяснение:** Вот характеристики этого служения: 1) Жертва от чистого сердца; 2) Жертва с особым усердием; 3) Служение рождало благодарность');
  });

  it('keeps a list without opening words in one line that Markdown does not take for a list of its own', async () => {
    const text = await plan(['Овца боится темноты и шума.\n1. Пастух рядом.\n2. Пастух не спит.'], {
      steps: [step('Овца боится', [1])], lines: [['1.1', 'explanation', 'овца боится темноты и шума'], ['1.2', 'explanation', 'пастух рядом'], ['1.3', 'explanation', 'пастух не спит']],
    });
    expect(text).toBe('**Объяснение:**\n- Овца боится темноты и шума\n- (1) Пастух рядом; (2) Пастух не спит');
  });

  it('shows both halves of «во-первых … во-вторых», each under its opening words, when only one of them was an anchor', async () => {
    const text = await plan(['Во-первых, сын признал свою вину перед отцом. Он долго шёл домой пешком. Во-вторых, он встал и пошёл домой.'], {
      steps: [step('Сын', [1])], lines: [['1.1', 'explanation', 'сын признал свою вину'], ['1.2', 'explanation', 'он долго шёл домой', 'remark'], ['1.3', 'explanation', 'он встал и пошёл домой', 'remark']],
    });
    expect(text).toBe('**Объяснение:**\n- Во-первых, сын признал свою вину\n- Во-вторых, он встал и пошёл домой');
  });

  it('lets the verse alone stand for a thought that only brought it in', async () => {
    const text = await plan(['Один из великих пророков сказал: «вот я, пошли меня» (Ис. 6:8).'], { places: [place('Ис 6:8', 'explained', 'вот я, пошли меня')], steps: [step('Исаия', [1], 'Ис 6:8')], lines: [] });
    expect(text).toBe('*Ис 6:8: "…вот я, пошли меня."*');
  });

  it('changes only the number of his own lines with the length: steps, parts and verses stay', async () => {
    const thought = `${jonah[0]} Он заплатил за проезд из своего кармана. Корабельщики молились, а пророк крепко спал внизу.`;
    const answer: Answer = {
      places: [place('Иона 1:3', 'explained')], steps: [step('Иона бежит', [1], 'Иона 1:3')],
      lines: [['1.2', 'explanation', 'купил билет на запад'], ['1.5', 'explanation', 'заплатил за проезд из своего кармана'], ['1.6', 'explanation', 'корабельщики молились, а пророк крепко спал'], ['1.4', 'explanation', 'не хотел милости для врагов', 'support'], ['1.3', 'example', 'ребёнок под одеялом']],
    };
    const [short, medium] = [await plan([thought], answer), await plan([thought], answer, { style: 'narrative' })];
    expect(short.match(/^- /gm)).toHaveLength(2);
    expect(medium.match(/^- /gm)).toHaveLength(4);
    for (const text of [short, medium]) expect(text).toMatch(/^\*Ион 1:3[\s\S]+\*\*Пример:\*\*/);
  });
});

describe('the preacher\'s own marks and divisions stand above the answer', () => {
  it('puts the words of a thought in the part his mark names', async () => {
    const text = await plan(['Овца не ляжет, пока ей страшно.'], { steps: [step('Овца боится', [1])], lines: [['1.1', 'explanation', 'овца не ляжет, пока ей страшно']] }, { roles: [['example']] });
    expect(text).toBe('**Пример:** Овца не ляжет, пока ей страшно');
  });

  it('keeps each thought under the sub-point he put it in, and splits inside it by the same law', async () => {
    const subPoints = [{ id: 'b', text: 'Божья', position: 2 }, { id: 'a', text: 'Человеческая', position: 1 }];
    const text = await plan(['Вышла с достатком (Руф. 1:21).', 'За страданием — благой замысел (Руф. 4:17).'], {
      places: [place('Руф 1:21', 'explained', 'вышла отсюда с достатком'), place('Руф 4:17', 'explained')],
      steps: [step('Ноеминь возвращается', [1, 2], 'Руф 1:21', 1)], lines: [['1.1', 'explanation', 'вышла с достатком'], ['2.1', 'explanation', 'за страданием — благой замысел']],
    }, { subPoints, under: ['a', 'b'] });
    expect(text).toMatch(/^### Человеческая\n\n\*Руф 1:21[\s\S]+### Божья\n\n\*Руф 4:17[\s\S]+За страданием — благой замысел$/);
  });
});

describe('an introduction: the hook, then the lead-in', () => {
  const thoughts = ['Один пророк сказал: «вот я, пошли меня» (Ис. 6:8). Но другой, не менее великий, сказал: «пошли другого» (Исх. 4:13).', 'Один горит и идёт, а другого приходится постоянно уговаривать.'];
  const places = [place('Ис 6:8', 'explained', 'вот я, пошли меня'), place('Исх 4:13', 'beside', 'пошли другого, кого можешь послать')];

  it('is one movement however the answer cuts it, reads both texts and ends with his last word', async () => {
    const text = await plan(thoughts, {
      places, steps: [step('Исаия', [1], 'Ис 6:8'), step('Люди', [2])],
      lines: [['1.1', 'explanation', 'один пророк сказал: «вот я, пошли меня»'], ['1.2', 'explanation', 'другой, не менее великий, сказал: «пошли другого»'], ['2.1', 'explanation', 'один горит и идёт, а другого приходится уговаривать']],
    }, { section: 'introduction' });
    expect(text).toBe([
      '*Ис 6:8: "…вот я, пошли меня."*', '*Исх 4:13: "Моисей сказал: Господи! пошли другого, кого можешь послать."*',
      '**Подводка:** Один горит и идёт, а другого приходится уговаривать',
    ].join('\n\n'));
  });

  it('leaves no stub of a sentence whose verse was taken out, and nothing else in its place', async () => {
    const text = await plan(['Один из великих пророков сказал: «вот я, пошли меня» (Ис. 6:8). Почему он готов идти?'], {
      places: places.slice(0, 1), steps: [step('Исаия', [1], 'Ис 6:8')],
      lines: [['1.1', 'explanation', 'один из великих пророков сказал: «вот я, пошли меня»'], ['1.2', 'bridge', 'почему он готов идти?']],
    }, { section: 'introduction' });
    expect(text).toBe('*Ис 6:8: "…вот я, пошли меня."*\n\n**Подводка:** Почему он готов идти?');
  });

  it('leaves no lead-in when the last word is the example itself', async () => {
    const text = await plan(['Дед пас стадо и говорил нам про овец.'], { steps: [step('Дед', [1])], lines: [['1.1', 'example', 'дед пас стадо']] }, { section: 'introduction' });
    expect(text).toBe('**Пример:** Дед пас стадо и говорил нам про овец');
  });
});

describe('a conclusion: say it again, do it, close on the text', () => {
  it('names the places of a repetition and of a deed without reading them, every line at every length', async () => {
    const text = await plan(['1. Мы говорили о двух пророках (Ис. 6:8; Исх. 4:13).\n2. Мы говорили о блудном сыне (Лк. 15:18).\n3. Мы говорили о первой любви (Откр. 2:4).'], {
      places: [place('Ис 6:8', 'explained'), place('Лк 15:18', 'beside')], steps: [step('Итог', [1], 'Лк 15:18')],
      lines: [['1.1', 'recap', 'говорили о двух пророках'], ['1.2', 'recap', 'говорили о блудном сыне', 'support'], ['1.3', 'call', 'говорили о первой любви', 'remark']],
    }, { section: 'conclusion', closes: true });
    expect(text).toBe('**Повторение:**\n- Говорили о двух пророках (Ис 6:8; Исх 4:13)\n- Говорили о блудном сыне (Лк 15:18)\n- Говорили о первой любви (Откр 2:4)');
  });

  const last = ['Павел пишет, что Бог не забывает наш труд (Евр. 6:10-12). Это напоминает о памятной книге (Мал. 3:16). Ревность — это способность идти верою и долготерпением, не останавливаясь.'];
  const answer: Answer = {
    places: [place('Евр 6:10–12', 'explained', 'не неправеден Бог'), place('Мал 3:16', 'beside', 'пишется памятная книга')], steps: [step('Бог помнит', [1], 'Евр 6:10–12')], keyPhrase: 'дело ваше и труд любви',
    lines: [['1.1', 'explanation', 'Бог не забывает наш труд'], ['1.3', 'explanation', 'ревность — способность идти, не останавливаясь']],
  };

  it('closes the sermon on the key phrases of the last text, with the phrase his thoughts share with it', async () => {
    const text = await plan(last, answer, { section: 'conclusion', closes: true });
    expect(text).toMatch(/^\*Евр 6:10: "Ибо не неправеден Бог…" \(Евр 6:10–12\)\*\n\n\*\*Объяснение:\*\*/);
    expect(text).toMatch(/\*\*Аргументация:\*\* \*Мал 3:16:[^*]+\*\n\n\*\*Ключевая фраза:\*\* верою и долготерпением$/);
  });

  it('closes on the key phrases of the last text, not on all of it, when the answer names them (the owner, 2026-12-20)', async () => {
    const text = await plan(['Когда эта глава завершается, Писание указывает на главный пример — Иисуса Христа (Евр. 12:1-2).'], {
      places: [place('Евр 12:1–2', 'explained', 'с терпением будем проходить предлежащее нам поприще, взирая на начальника и совершителя веры')], steps: [step('Пример', [1], 'Евр 12:1–2')],
      lines: [['1.1', 'explanation', 'Писание указывает на главный пример — Иисуса Христа']],
    }, { section: 'conclusion', closes: true });
    expect(text).toMatch(/^\*Евр 12:1–2: "…с терпением будем проходить предлежащее нам поприще, взирая на начальника и совершителя веры Иисуса…"\*/);
  });

  it('prints the verse he quotes by its key phrases, and keeps his quotation in his line where they leave it out', async () => {
    const thought = ['Ответ в словах Христа: «Никакой слуга не может служить двум господам, ибо или одного будет ненавидеть, а другого любить» (Лк. 16:13).'];
    const text = await plan(thought, {
      places: [place('Лк 16:13', 'explained', 'Не можете служить Богу и маммоне')], steps: [step('Два господина', [1], 'Лк 16:13')],
      lines: [['1.1', 'explanation', 'ответ в словах Христа: «Никакой слуга не может служить двум господам, ибо или одного будет ненавидеть, а другого любить»']],
    });
    expect(text).toContain('*Лк 16:13: "…Не можете служить Богу и маммоне."*');
    expect(text).toContain('«Никакой слуга не может служить двум господам, ибо или одного будет ненавидеть, а другого любить»');
  });

  it('has no last text in a point after which the sermon goes on', async () => {
    const text = await plan(last, answer, { section: 'conclusion', closes: false });
    expect(text).not.toContain('Ключевая фраза');
  });

  it('gives the reasons said after the deeds as reasons, not as another repetition', async () => {
    const text = await plan(['Позвоните сегодня больному соседу.', 'Решение встать — это своего рода отрезвление.'], {
      steps: [step('Дела', [1, 2])], lines: [['1.1', 'call', 'позвоните больному соседу'], ['2.1', 'recap', 'решение встать — отрезвление']],
    }, { section: 'conclusion' });
    expect(text).toBe('**Применение:** Позвоните больному соседу\n\n**Аргументация:** Решение встать — это своего рода отрезвление');
  });
});

describe('a kept answer', () => {
  it('reads the finished text of today', () => {
    expect(storedPlanPoint({ markdown: '*Ис 6:8*' })).toEqual({ content: '*Ис 6:8*' });
  });

  it('still reads a cue card generated before the law and not yet taken', () => {
    expect(storedPlanPoint({ turn: 'было -> стало', groups: [{ heading: null, cues: [], sets: [{ label: 'два случая', items: ['первый', 'второй'] }], refs: ['Быт. 25:34: пренебрег Исав первородством'] }] }).content)
      .toBe('**→ было → стало**\n\n**два случая**\n- первый\n- второй\n\n*Быт. 25:34: пренебрег Исав первородством*');
  });

  it('refuses a value it cannot read instead of showing an empty plan', () => {
    expect(() => storedPlanPoint({ something: 'else' })).toThrow('cannot be read');
  });
});

describe('a squeeze of the thought (the owner, 2026-12-21: «мне нужны только выжимки ключевых слов»)', () => {
  const sons = [
    'Один сын послушен внешне. Сын работает на поле каждый день. Он исполняет долг по принуждению.',
    'Другой сын ушёл из дома. Он вернулся с раскаянием. Господь Иисус показывает третьего сына: Он сказал и пошёл.',
  ];
  const lines = (weight: 'core' | 'anchor'): Answer['lines'] => [
    ['1.1', 'explanation', 'один сын послушен внешне'], ['1.2', 'explanation', 'сын работает на поле каждый день'], ['1.3', 'explanation', 'он исполняет долг по принуждению'],
    ['2.1', 'explanation', 'другой сын ушёл из дома'], ['2.3', 'explanation', 'Господь Иисус показывает третьего сына: Он сказал и пошёл', weight],
  ];

  it('keeps the sentence a thought was told for, however many lines stand before it: «Он сказал и пошёл»', async () => {
    const text = await plan(sons, { steps: [step('', [1, 2])], lines: lines('core') }, { section: 'introduction' });
    expect(text).toContain('Он сказал и пошёл');
    expect(text.match(/^- /gm)?.length ?? 0).toBeLessThanOrEqual(3);
  });

  it('gives the lines of a part to each thought in turn, not all of them to the first', async () => {
    const text = await plan(sons, { steps: [step('Сын послушен внешне', [1, 2])], lines: lines('anchor') });
    expect(text).toContain('Один сын послушен внешне');
    expect(text).toContain('Другой сын ушёл из дома');
    expect(text).not.toContain('на поле');
  });

  it('takes for the point of a thought the sentence «именно в этом» speaks of', async () => {
    const text = await plan(['Иисус показывает третьего сына: Он сказал и пошёл. Именно в этом заключается Его послушание.', 'Мы же обещаем и не идём.'], {
      steps: [step('', [1, 2])], lines: [['1.1', 'explanation', 'Иисус показывает третьего сына: Он сказал и пошёл'], ['1.2', 'explanation', 'именно в этом заключается Его послушание', 'core'], ['2.1', 'explanation', 'мы обещаем и не идём', 'core']],
    });
    expect(text).toContain('Он сказал и пошёл');
    expect(text).not.toContain('Именно в этом');
  });

  const people = [
    'Апостол Павел свидетельствует об Епафрасе, что тот имеет великую ревность (Кол. 4:13). Человек, в котором горит ревность, не остаётся безучастным: он переживает о деле Божьем.',
    'Народ приносил дары на скинию (Исх. 25:2). Бог желал видеть не вынужденное исполнение повинности, а искреннее усердие.',
  ];
  const named = async (first: ReturnType<typeof step>, second: ReturnType<typeof step>) => (await plan(people, {
    places: [place('Кол 4:13', 'explained', 'имеет великую ревность и заботу'), place('Исх 25:2', 'explained', 'у которого будет усердие')], steps: [first, second],
    lines: [['1.1', 'explanation', 'Павел свидетельствует об Епафрасе', 'remark'], ['1.2', 'explanation', 'человек, в котором горит ревность, не остаётся безучастным', 'core'], ['2.2', 'argument', 'Бог желал видеть искреннее усердие', 'core']],
  })).match(/^\d\. .+$/gm);

  it('names a step by his thought and says of whom it is: «Епафрас: человек, в котором горит ревность»', async () => {
    expect(await named(about('Епафрас', 'человек, в котором горит ревность', [1], 'Кол 4:13'), about('Народ', 'Бог желал видеть искреннее усердие', [2], 'Исх 25:2'))).toEqual([
      '1. **Епафрас: человек, в котором горит ревность**',
      // «Народ» says no more than the verse does, and what God did not wish for is left out with its «не».
      '2. **Бог желал видеть искреннее усердие**',
    ]);
  });

  it('writes over a step nobody he did not name himself', async () => {
    expect((await named(about('Тимофей', 'человек, в котором горит ревность', [1], 'Кол 4:13'), step('Бог желал видеть искреннее усердие', [2], 'Исх 25:2')))?.[0]).toBe('1. **Человек, в котором горит ревность**');
  });

  it('never says of one what he said of another: «Лаодикийской церкви Господь призывает»', async () => {
    const text = await plan(['В послании к Ефесской церкви звучит упрёк (Откр. 2:4). В обращении к Лаодикийской церкви Господь призывает к покаянию.', 'Забота о земном отягчает сердце (Лк. 16:13).'], {
      places: [place('Откр 2:4', 'explained', 'оставил первую любовь'), place('Лк 16:13', 'explained', 'Не можете служить Богу и маммоне')],
      steps: [about('Ефесская церковь', 'Господь призывает к покаянию', [1], 'Откр 2:4'), step('Забота о земном отягчает сердце', [2], 'Лк 16:13')],
      lines: [['1.1', 'explanation', 'в послании к Ефесской церкви звучит упрёк', 'remark'], ['1.2', 'explanation', 'Господь призывает к покаянию', 'core'], ['2.1', 'argument', 'забота о земном отягчает сердце', 'core']],
    });
    expect(text).toContain('1. **Господь призывает к покаянию**');
  });

  it('never says of one what another did, though his name opens the sentence: «Пётр проявил милосердие» is not of Jonah', async () => {
    const text = await plan(['Павел рассказал, как Иона убежал. Пётр проявил великое милосердие. Люди сразу это увидели.', 'Люди увидели свет надежды.'], {
      places: [], steps: [about('Иона', 'Пётр проявил великое милосердие', [1]), step('Свет надежды', [2])],
      lines: [['1.2', 'explanation', 'Пётр проявил великое милосердие', 'core'], ['1.3', 'argument', 'люди сразу это увидели'], ['2.1', 'explanation', 'люди увидели свет надежды', 'core']],
    });
    expect(text).not.toContain('Иона:');
  });

  it('keeps the sentence a thought was told for, however short it is before its quotation', async () => {
    const text = await plan(['Для нас важны все три качества: «Любовь долготерпит, милосердствует, любовь не завидует» (1 Кор. 13:4).'], {
      places: [place('1Кор 13:4', 'explained', 'Любовь долготерпит')], steps: [step('', [1], '1Кор 13:4')],
      lines: [['1.1', 'explanation', 'для нас важны все три качества', 'core']],
    });
    expect(text).toContain('Для нас важны все три качества');
  });

  it('does not say under a name what the name has said: «В этом проявляется начало духовного охлаждения»', async () => {
    const text = await plan(['Ты оставил первую любовь твою (Откр. 2:4). В этом проявляется начало духовного охлаждения. Верующему не всё равно.', 'Забота о земном отягчает сердце (Лк. 16:13).'], {
      places: [place('Откр 2:4', 'explained', 'оставил первую любовь'), place('Лк 16:13', 'explained', 'Не можете служить Богу и маммоне')],
      steps: [step('Начало духовного охлаждения', [1], 'Откр 2:4'), step('Забота о земном отягчает сердце', [2], 'Лк 16:13')],
      lines: [['1.2', 'explanation', 'в этом проявляется начало духовного охлаждения', 'core'], ['1.3', 'application', 'верующему не всё равно'], ['2.1', 'argument', 'забота о земном отягчает сердце', 'core']],
    });
    expect(text).toContain('**Начало духовного охлаждения**');
    expect(text).not.toContain('В этом проявляется');
    expect(text).toContain('Верующему не всё равно');
  });

  it('keeps another thought that says something else of the same things: a verb is what it says', async () => {
    const said = async (second: string) => plan(['Бог слышит молитву грешника.', second, 'Молитва учит нас ждать.'], {
      steps: [step('Бог слышит молитву грешника', [1, 2]), step('Молитва учит нас ждать', [3])],
      lines: [['1.1', 'explanation', 'Бог слышит молитву грешника', 'core'], ['2.1', 'explanation', second.slice(0, -1), 'core'], ['3.1', 'explanation', 'Молитва учит нас ждать', 'core']],
    });
    expect(await said('Бог принимает молитву грешника.')).toContain('Бог принимает молитву грешника');
    expect(await said('Молитву слышит грешника Бог.')).toContain('Молитву слышит грешника Бог');
  });

  it('keeps a condition a condition under the name it was cut from', async () => {
    const text = await plan(['Прощение проверяется втайне: когда нас никто не видит.', 'Молитва учит нас ждать.'], {
      steps: [step('Прощение проверяется втайне', [1]), step('Молитва учит нас ждать', [2])],
      lines: [['1.1', 'explanation', 'Прощение проверяется втайне: когда нас никто не видит', 'core'], ['2.1', 'explanation', 'Молитва учит нас ждать', 'core']],
    });
    expect(text.toLowerCase()).toContain('когда нас никто не видит');
  });

  it('does not put one man over what another did, an aside between the other and his verb', async () => {
    const text = await plan(['Пётр увидел Иоанна у лодки. Павел, несмотря на усталость, пошёл к братьям.', 'Молитва учит нас ждать.'], {
      steps: [about('Иоанн', 'пошёл к братьям', [1]), step('Молитва учит нас ждать', [2])],
      lines: [['1.1', 'explanation', 'Пётр увидел Иоанна у лодки', 'support'], ['1.2', 'explanation', 'Павел пошёл к братьям', 'core'], ['2.1', 'explanation', 'Молитва учит нас ждать', 'core']],
    });
    expect(text).not.toContain('Иоанн:');
  });

  it('prints all of a short quotation his line leans on, not the first of its three', async () => {
    const text = await plan(['Для нас важны все три качества: «Любовь долготерпит, милосердствует, любовь не завидует» (1 Кор. 13:4).'], {
      places: [place('1Кор 13:4', 'explained', 'Любовь долготерпит')], steps: [step([], [1], '1Кор 13:4')],
      lines: [['1.1', 'explanation', 'Для нас важны все три качества', 'core']],
    });
    expect(text).toContain('любовь не завидует');
    expect(text.match(/долготерпит/gu)).toHaveLength(1);
  });

  it('prints the few words he quotes of a place, not others of it, where his line does not stand', async () => {
    const text = await plan(['Возможно, здесь подразумевается «царственное священство», о котором писал апостол Петр (1 Пет. 2:9). Писание подчёркивает, что этот народ ревностный.'], {
      places: [place('1Пет 2:9', 'beside', 'народ святой')], steps: [step('', [1])], lines: [['1.2', 'explanation', 'этот народ ревностный', 'core']],
    });
    expect(text).toContain('царственное священство');
    expect(text).not.toContain('народ святой');
  });

  it('takes no name from the verse, which stands right under it, while he says anything of his own', async () => {
    const text = await plan([
      'Христос сказал: «Никакой слуга не может служить двум господам» (Лк. 16:13). Забота о земном отягчает сердце.', 'Епафрас болел за своих братьев (Кол. 4:13).'], {
      places: [place('Лк 16:13', 'explained', 'Не можете служить Богу и маммоне'), place('Кол 4:13', 'explained', 'имеет великую ревность')],
      steps: [step(['никакой слуга не может служить двум господам', 'забота о земном отягчает сердце'], [1], 'Лк 16:13'), step('Епафрас болел за братьев', [2], 'Кол 4:13')],
      lines: [['1.2', 'argument', 'забота о земном отягчает сердце'], ['2.1', 'explanation', 'Епафрас болел за своих братьев']],
    });
    expect(text).toBe([
      '1. **Забота о земном отягчает сердце**', '   *Лк 16:13: "…Не можете служить Богу и маммоне."*',
      '2. **Епафрас болел за своих братьев**', '   *Кол 4:13: "…он имеет великую ревность…"*',
    ].join('\n\n'));
  });
});
