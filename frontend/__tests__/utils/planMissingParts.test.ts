import { planMissingParts } from '@/utils/planMissingParts';

/** The owner, 2026-12-20: beside a point stands quietly «примера нет», «применения нет» — counted from what stands in the plan now. */
describe('which part of the law a plan lacks', () => {
  const text = '*Откр 3:19: "…Итак будь ревностен и покайся."*';

  it('names what a point of the main part has not, in the order of the law', () => {
    expect(planMissingParts('main', [`${text}\n\n**Объяснение:** Божье желание к Церкви`])).toEqual(['example', 'application']);
    expect(planMissingParts('main', [`1. **Любовь охладела**\n\n   ${text}\n\n   **Объяснение:** начало\n\n   **Пример:** замерзает\n\n2. **Два господина**\n\n   **Применение:** выбрать одного`])).toEqual([]);
  });

  it('counts his own typing: a name without bold, in another language, with a list under it, in any cell of the point', () => {
    expect(planMissingParts('main', [`${text}\n\nОбъяснение: моя мысль\n\nПрименение:\n- позвонить`, '**Ілюстрація**: семя в тернии'])).toEqual([]);
  });

  it('calls a name with nothing under it missing: he cleared the words and left the name', () => {
    expect(planMissingParts('main', ['**Объяснение:** есть\n\n**Пример:**\n\n**Применение:** есть'])).toEqual(['example']);
  });

  it('asks an introduction for a hook — a text or an example — and a lead-in', () => {
    expect(planMissingParts('introduction', ['**Пример:** дед пас стадо'])).toEqual(['bridge']);
    expect(planMissingParts('introduction', ['**Подводка:** чьими глазами смотрите вы?'])).toEqual(['hook']);
    expect(planMissingParts('introduction', [text, '**Подводка:** что это значит?'])).toEqual([]);
  });

  it('asks a conclusion for a repetition, an application and a last text — a place named in brackets is no text', () => {
    expect(planMissingParts('conclusion', ['**Повторение:**\n- говорили о ревности (Откр 3:19)'])).toEqual(['application', 'text']);
    expect(planMissingParts('conclusion', ['**Повторение:** кратко', '**Применение:** позвонить', '*Евр 6:10–12: "…верою и долготерпением…"*'])).toEqual([]);
  });

  it('calls everything missing under a bare verse: whoever wrote it, nothing else stands there', () => {
    expect(planMissingParts('main', [text])).toEqual(['explanation', 'example', 'application']);
  });

  it('says nothing of a text that names no part: an older plan, a plan from a note, his own way of writing', () => {
    expect(planMissingParts('main', [''])).toEqual([]);
    expect(planMissingParts('main', ['**→ один готов → другого уговаривать**\n\n- блудный сын\n\n*Лк. 15:18: встану, пойду*'])).toEqual([]);
    expect(planMissingParts('main', ['1. **Иосиф** — хотел тайно\n\n   *Мф. 1:19: хотел тайно отпустить Её*\n\n**Вывод:** Бог ведёт'])).toEqual([]);
  });
});
