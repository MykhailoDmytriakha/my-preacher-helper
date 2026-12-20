import { planPointSystemPrompt } from '@/config/prompts/system/planPointContent';
import { PART_MEANING, planPartOfName, STEP_PARTS } from '@/utils/planLaw';
import en from '@locales/en/translation.json';
import ru from '@locales/ru/translation.json';
import uk from '@locales/uk/translation.json';

import type { PlanPart } from '@/utils/planLaw';

const names = { en: en.plan.law, ru: ru.plan.law, uk: uk.plan.law };

describe('the law of a plan point lives in one place', () => {
  it('has the order the owner gave: text, explanation, example, argument, application', () => {
    expect(STEP_PARTS).toEqual(['text', 'explanation', 'example', 'argument', 'application']);
  });

  it('reads back every name a part has on screen, in every language', () => {
    for (const law of Object.values(names)) {
      for (const part of Object.keys(PART_MEANING) as PlanPart[]) {
        expect([law[part].name, planPartOfName(law[part].name)]).toEqual([law[part].name, part]);
        expect(planPartOfName(`${law[part].name}:`)).toBe(part);
      }
    }
  });

  it('knows the preacher\'s own tags for the parts and takes no other word for one', () => {
    expect(['Стих', 'объяснение', 'Примеры', 'АРГУМЕНТАЦИЯ', 'Применение', 'Ілюстрація'].map(planPartOfName))
      .toEqual(['text', 'explanation', 'example', 'argument', 'application', 'example']);
    expect(['Личное', 'Вступление', 'Примечание', ''].map(planPartOfName)).toEqual([null, null, null, null]);
  });

  it('is what the generator is told, part by part', () => {
    const prompt = planPointSystemPrompt('main');
    STEP_PARTS.forEach((part) => expect(prompt).toContain(PART_MEANING[part]));
  });
});
