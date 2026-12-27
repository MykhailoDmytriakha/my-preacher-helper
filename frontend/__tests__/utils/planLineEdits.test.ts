import { addressPlan, applyPlanEdit, type EditedLine, type EditedPlan, type PlanEditWriter } from '@/utils/planLineEdits';

const PLAN = [
  '1. **Свет пришёл к нам**',
  '',
  '   *Ис 9:2: "Народ, ходящий во тьме…"*',
  '',
  '   **Объяснение:**',
  '   - сначала тьма',
  '   - потом свет',
  '',
  '2. **Свет для всех**',
  '',
  '   **Объяснение:** Симеон берёт Младенца',
  '',
  '**Подводка:** смотрим или идём за ним?',
].join('\n');
const writer: PlanEditWriter = {
  label: (part) => ({ explanation: 'Объяснение', example: 'Пример', argument: 'Аргумент', application: 'Применение', bridge: 'Подводка', recap: 'Повторение', keyPhrase: 'Ключевая фраза' }[part]),
  verse: (place, words) => (place === 'Лк 2:32' ? `Лк 2:32: "…${words ?? 'свет к просвещению язычников'}…"` : null),
  his: (words) => (/любуйся/.test(words) ? 0.4 : 1),
};
const cells = (text: string) => [{ nodeId: 'p', title: 'Пункт', text }];
const stay = (...ids: string[]): EditedLine[] => ids.map((from) => ({ from, kind: null, place: null, text: null }));
const line = (kind: EditedLine['kind'], text: string | null, from: string | null = null, place: string | null = null): EditedLine => ({ from, kind, place, text });
const edit = (text: string, lines: EditedLine[], removed: string[] = []): string => {
  const own = cells(text);
  return applyPlanEdit(own, addressPlan(own), { cells: [{ cell: 0, lines }], removed }, writer)[0];
};
const all = (text: string) => addressPlan(cells(text)).map(({ id }) => id);

describe('a round of edits changes only the lines it speaks of', () => {
  it.each([
    ['a generated plan of steps', PLAN],
    ['one step without a number', '**Свет**\n\n*Ис 9:2: "Народ…"*\n\n**Пример:** фонарь'],
    ['a table and a quotation of his own', '| a | b |\n| --- | --- |\n| 1 | 2 |\n\n> слова\n\nпросто строка'],
    ['numbers, breaks and code of his own', '7) Start  \n   дальше\n\n```\n1. не шаг\n  отступ\n```\n\n8) End'],
    ['a table right after a list', '1. шаг\n| a | b |\n| --- | --- |\n| 1 | 2 |'],
    ['the name of a part over a paragraph', '**Пример:**\n\nпросто абзац\n\n\nещё один'],
    ['a tight list of his own', '1. первое\n2. второе\n\n- пункт\n  - под ним\n- ещё'],
  ])('copies %s letter for letter when every line stays', (_name, text) => {
    expect(edit(text, stay(...all(text)))).toBe(text);
  });

  it('puts back every line the answer has forgotten, in its place', () => {
    expect(edit(PLAN, [])).toBe(PLAN);
    expect(edit(PLAN, stay('L1', 'L7'))).toBe(PLAN);
  });

  it('takes out a step with its lines and numbers the plan anew', () => {
    const three = `${PLAN.split('\n\n**Подводка')[0]}\n\n3. **Свет ведёт**\n\n   **Пример:** фонарь`;
    const text = edit(three, stay('L1', 'L2', 'L3', 'L4', 'L5', 'L8', 'L9'), ['L6', 'L7']);
    expect(text).not.toContain('Симеон');
    expect(text).toContain('2. **Свет ведёт**\n\n   **Пример:** фонарь');
  });

  it('leaves a single step without a number, and its lines without the indent', () => {
    expect(edit(PLAN, stay('L1', 'L2', 'L3', 'L4', 'L5', 'L8'), ['L6', 'L7']))
      .toBe('**Свет пришёл к нам**\n\n*Ис 9:2: "Народ, ходящий во тьме…"*\n\n**Объяснение:**\n- сначала тьма\n- потом свет\n\n**Подводка:** смотрим или идём за ним?');
  });

  it('moves a line to the front and gives a new one the label of its part', () => {
    const text = edit(PLAN, [line('plain', 'смотрим или идём за ним?', 'L8'), ...stay('L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'), line('example', 'огни: посмотрели и поехали')]);
    expect(text.startsWith('смотрим или идём за ним?\n\n1. **Свет пришёл к нам**')).toBe(true);
    expect(text.endsWith('   **Объяснение:** Симеон берёт Младенца\n\n   **Пример:** огни: посмотрели и поехали')).toBe(true);
  });

  it('changes the words of a line and keeps its name', () => {
    expect(edit(PLAN, [...stay('L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'), line(null, 'идём за ним', 'L8')])).toBe(PLAN.replace('смотрим или идём за ним?', 'идём за ним'));
  });

  it('makes a list of a part that gets a second line', () => {
    expect(edit('**Пример:** фонарь', [...stay('L1'), line('item', 'огни')])).toBe('**Пример:**\n- фонарь\n- огни');
  });

  it('takes the name of a part away with its last line', () => {
    expect(edit(PLAN, stay('L1', 'L2', 'L3', 'L6', 'L7', 'L8'), ['L4', 'L5'])).not.toContain('**Объяснение:**\n');
  });

  it('prints a verse in the words of the Bible, and none that is not his', () => {
    const text = edit('**Пример:** фонарь', [line('verse', 'свет к просвещению', null, 'Лк 2:32'), line('verse', 'выдуманный стих', null, 'Мф 99:1'), ...stay('L1')]);
    expect(text).toBe('*Лк 2:32: "…свет к просвещению…"*\n\n**Пример:** фонарь');
  });

  it('takes a line written anew for the line it is: moved, it stands once; shorter, it keeps its name and place', () => {
    expect(edit(PLAN, [line('plain', 'Смотрим или идём за ним?'), ...stay(...all(PLAN))]).match(/идём за ним/gi)).toHaveLength(1);
    expect(edit(PLAN, [line('bridge', 'смотрим или идём за ним?'), ...stay(...all(PLAN))]).startsWith('смотрим или идём')).toBe(true);
    expect(edit(PLAN, [...stay('L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'), line('plain', 'идём за ним?')], ['L8'])).toBe(PLAN.replace('смотрим или идём', 'идём'));
  });

  it('writes no line he did not say, and leaves the one it was to change', () => {
    expect(edit('**Пример:** фонарь', [line('plain', 'не просто любуйся'), line(null, 'не просто любуйся', 'L1')])).toBe('**Пример:** фонарь');
  });

  it('lets no word of the answer open a heading, a list or a tag', () => {
    expect(edit('**Пример:** фонарь', [...stay('L1'), line('plain', '### - <b>огни</b>\nи дальше')])).toBe('**Пример:** фонарь\n\n&lt;b>огни&lt;/b> и дальше');
  });

  it('does not double a line named twice, nor lose words under a wrong address', () => {
    expect(edit('первая\n\nвторая', [...stay('L1', 'L1', 'L2'), line('plain', 'третья', 'L9')])).toBe('первая\n\nвторая\n\nтретья');
  });

  it('leaves every other line of a changed cell as it was written', () => {
    const text = '7) Start  \n   дальше\n\n8) End\n\n**Пример:**\n\nабзац\n\n```\n1. код\n```';
    const answer = edit(text, [...stay(...all(text)), line('closing', 'новая')]);
    expect(answer).toBe(`${text}\n\nновая`);
  });

  it('takes a line of another cell only when it is told to go from there', () => {
    const own = [{ nodeId: 'p', title: 'П', text: '' }, { nodeId: 's1', title: 'А', text: 'один' }];
    const taken = (removed: string[]) => applyPlanEdit(own, addressPlan(own), { cells: [{ cell: 0, lines: stay('L1') }, { cell: 1, lines: [] }], removed }, writer);
    expect(taken([])).toEqual(['', 'один']);
    expect(taken(['L1'])).toEqual(['один', '']);
  });

  it('keeps to its cell: a sub-point is changed and the others stand', () => {
    const own = [{ nodeId: 'p', title: 'П', text: '' }, { nodeId: 's1', title: 'А', text: 'один' }, { nodeId: 's2', title: 'Б', text: 'два' }];
    const answer: EditedPlan = { cells: [{ cell: 2, lines: [line('plain', 'три', 'L2')] }], removed: [] };
    expect(applyPlanEdit(own, addressPlan(own), answer, writer)).toEqual(['', 'один', 'три']);
  });
});
