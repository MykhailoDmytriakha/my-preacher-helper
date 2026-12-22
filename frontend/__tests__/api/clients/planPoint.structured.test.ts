import { generatePlanPointContent, recoverPlanPointContent, type PlanPointInput } from '@/api/clients/planPoint.structured';
import { UsageCapReachedError } from '@/services/usageLimits';
import { referencesInText } from '@/utils/bibleLink';
import { storedPlanPoint } from '@/utils/planPointMarkdown';
import { planInboxItem } from '@/utils/planResultOrigin';

import type { AiResultRecovery } from '@/services/recoverableAiResult.server';

jest.mock('@clients/structuredOutput', () => ({ callWithStructuredOutput: jest.fn() }));
const model = (jest.requireMock('@clients/structuredOutput') as { callWithStructuredOutput: jest.Mock }).callWithStructuredOutput;

const answer = {
  places: [{ place: 'Ис 6:8', use: 'explained', words: 'вот я, пошли меня' }],
  steps: [{ subPoint: null, thoughts: [1], text: 'Ис 6:8', who: null, names: ['Исаия идёт'] }],
  lines: [{ sentence: '1.2', part: 'explanation', line: 'не спросил ни куда, ни надолго ли', weight: 'anchor' }],
};
const reply = (data: unknown) => ({ success: true, data, refusal: null, error: null });
const input = (more: Partial<PlanPointInput> = {}): PlanPointInput => ({
  sermonTitle: 'Вот я', sermonVerse: 'Ис 6:8', point: 'Ответ пророка', section: 'main',
  thoughts: [{ content: 'Исаия отвечает: «вот я, пошли меня» (Ис. 6:8). Он не спросил ни куда, ни надолго ли.', tags: ['Объяснение', 'Основная часть', 'Личное'] }], ...more,
});
const finished = '*Ис 6:8: "…вот я, пошли меня."*\n\n**Объяснение:** Он не спросил ни куда, ни надолго ли';

beforeEach(() => {
  model.mockReset().mockResolvedValue(reply(answer));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('a plan point from the preacher\'s thoughts', () => {
  it('writes the verse from the app\'s Bible and names the parts in the language of the thoughts', async () => {
    await expect(generatePlanPointContent(input(), 'user-1')).resolves.toEqual({ content: finished, success: true });
    expect(model.mock.calls[0][3]).toEqual(expect.objectContaining({
      userId: 'user-1', formatName: 'plan_point_main',
      promptBlueprint: expect.objectContaining({ promptName: 'sermon.conspect.point', promptVersion: 'v16', expectedLanguage: 'ru' }),
    }));
  });

  it('tells the model the Bible\'s words of each place, his marks and the address of every sentence', async () => {
    await generatePlanPointContent(input({ keyFragments: ['ни надолго ли'] }));
    const user: string = model.mock.calls[0][1];
    expect(user).toMatch(/- Ис 6:8 = И услышал я голос Господа/);
    expect(user).toContain('THOUGHT 1 [ROLE: explanation] [his mark: Личное]\n1.1 | Исаия отвечает');
    expect(user).toContain('1.2 | Он не спросил');
    // The mark of a section says where a thought lies, not what it is.
    expect(user).not.toContain('Основная часть');
    expect(user).toContain('MAIN TEXT OF THE SERMON');
    expect(user).toContain('- ни надолго ли');
  });

  it.each([['introduction', 'THE HOOK AND THE LEAD-IN', 'bridge'], ['conclusion', 'CLOSE ON THE TEXT', 'recap'], ['main', 'THE STEPS OF A POINT', 'argument']] as const)(
    'gives the %s its own law and its own schema', async (section, law, part) => {
      await generatePlanPointContent(input({ section }));
      const [system, , schema] = model.mock.calls[0];
      expect(system).toContain(law);
      expect(JSON.stringify(schema.shape.lines.element.shape.part.options)).toContain(part);
    });

  it('keeps the neighbouring points in sight and writes nothing for them', async () => {
    await generatePlanPointContent(input({ context: { previousPoint: { text: 'Видение' }, nextPoint: { text: 'Поручение' } } }));
    expect(model.mock.calls[0][0]).toContain('- before: Видение\n- after: Поручение');
  });

  it('reads a short thought in the language of its sermon, whatever the interface speaks', async () => {
    const thoughts = [{ content: 'Бог позвал Самуила (1Цар 3:10).' }];
    model.mockResolvedValue(reply({ places: [], steps: [], lines: [] }));
    const { content } = await generatePlanPointContent(input({ thoughts, documentLanguage: 'ru', interfaceLanguage: 'uk' }));
    expect(content).toContain('*1Цар 3:10: "И пришел Господь, и стал, и воззвал');
    expect(content).toContain('**Объяснение:** Бог позвал Самуила');
  });

  it('keeps the groups of a point with sub-points beside its text, by their ids', async () => {
    const subPoints = [{ id: 'a', text: 'Ответ', position: 1 }, { id: 'b', text: 'Ответ', position: 2 }];
    const thoughts = [{ content: 'Он не спросил ни куда, ни надолго ли.', subPointId: 'b' }];
    model.mockResolvedValue(reply({ places: [], steps: [], lines: [] }));
    const result = await generatePlanPointContent(input({ thoughts, subPoints }));
    expect(result).toEqual({ success: true, content: expect.stringMatching(/^### Ответ\n\n/), groups: [{ subPointId: 'b', title: 'Ответ', text: '**Объяснение:** Он не спросил ни куда, ни надолго ли' }] });
  });

  it('carries what stands in the point itself beside its groups, to the reply and to the server\'s list', async () => {
    const thoughts = [{ content: 'Начнём сегодня с молитвы.' }, { content: 'Он не спросил ни куда, ни надолго ли.', subPointId: 'b' }];
    model.mockResolvedValue(reply({ places: [], steps: [], lines: [] }));
    const { success: _success, ...answer } = await generatePlanPointContent(input({ thoughts, subPoints: [{ id: 'b', text: 'Ответ', position: 1 }] }));
    expect(answer.own).toBe('**Объяснение:** Начнём сегодня с молитвы');
    const item = planInboxItem.parse({ id: 'op', startedAtMs: 1, state: 'ready', value: { sermonId: 's', mode: 'thoughts', pointId: 'p', style: 'memory', openingKey: 'a'.repeat(64), contextKey: 'b'.repeat(64),
      ...storedPlanPoint({ markdown: answer.content, own: answer.own, groups: answer.groups }) } });
    expect(item.state === 'ready' && item.value).toMatchObject(answer);
  });

  it('takes a short Cyrillic text for the language of the interface', async () => {
    const thoughts = [{ content: 'Бог дав нам Слово (Лк. 24:16)' }];
    model.mockResolvedValue(reply({ places: [], steps: [], lines: [] }));
    const { content } = await generatePlanPointContent(input({ thoughts, interfaceLanguage: 'uk' }));
    expect(content).toContain('Очі ж їхні були');
  });

  it('answers failure, not a broken plan, when the model fails — and lets the usage cap through', async () => {
    model.mockResolvedValueOnce({ success: false, data: null, refusal: null, error: new Error('fail') });
    await expect(generatePlanPointContent(input())).resolves.toEqual({ content: '', success: false });
    const cap = new UsageCapReachedError('aiCalls' as never, 1, 1, 1, '2027-01-01');
    model.mockRejectedValueOnce(cap);
    await expect(generatePlanPointContent(input())).rejects.toBe(cap);
  });
});

describe('a point kept for another device', () => {
  type Run = AiResultRecovery['run'];
  const recovery = (run: unknown) => ({ operationId: 'op', run: run as Run }) as AiResultRecovery;

  it('settles the finished text before the reply, so it reads the same wherever it is taken', async () => {
    const settled: unknown[] = [];
    const run = async (_parse: unknown, generate: (settle: (value: unknown) => Promise<void>) => Promise<unknown>) => generate(async (value) => { settled.push(value); });
    model.mockImplementation(async (_system, _user, _schema, options) => { await options.settleParsedResult(answer); return reply(answer); });
    const { content } = await generatePlanPointContent(input(), 'user-1', { recovery: recovery(run), deadline: performance.now() + 5000 });
    expect(settled).toEqual([{ markdown: finished }]);
    expect(content).toBe(finished);
    expect(model.mock.calls[0][3].requestOptions).toEqual(expect.objectContaining({ maxRetries: 0 }));
  });

  it('never keeps an empty plan: there is nothing to offer, and taking it would clear his cell', async () => {
    const settled: unknown[] = [];
    const run = async (_parse: unknown, generate: (settle: (value: unknown) => Promise<void>) => Promise<unknown>) => generate(async (value) => { settled.push(value); });
    const empty = { places: [], steps: [], lines: [] };
    model.mockImplementation(async (_system, _user, _schema, options) => { await options.settleParsedResult(empty); return reply(empty); });
    await expect(generatePlanPointContent(input({ thoughts: [{ content: '…' }] }), 'user-1', { recovery: recovery(run), deadline: performance.now() + 5000 })).resolves.toEqual({ content: '', success: false });
    expect(settled).toEqual([]);
  });

  it('names the Bible beside a place when the sermon itself is in another language, so the place opens where it was read', async () => {
    const thoughts = [{ content: 'Бог з’явився Соломонові вві сні в Ґів’оні (1Цар 3:5).' }];
    model.mockResolvedValue(reply({ places: [{ place: '1Цар 3:5', use: 'explained', words: null }], steps: [{ subPoint: null, thoughts: [1], text: '1Цар 3:5', who: null, names: ['Бог з’явився'] }], lines: [] }));
    const { content } = await generatePlanPointContent(input({ thoughts, documentLanguage: 'ru' }));
    expect(content).toMatch(/^\*1Цар 3:5 \(Огієнко\): "/);
    expect(referencesInText(content, 'ru', 'ru')[0].reference).toEqual(expect.objectContaining({ book: '1 Kings', chapter: 3, fromVerse: 5, bible: 'ubio' }));
    // A place he himself marked with another Bible keeps that one, whatever the language of the thought around it.
    const marked = [{ content: 'Соломон просит у Бога мудрого сердца, и Бог слышит его (1Цар 3:5 (Огієнко)).' }];
    const mixed = await generatePlanPointContent(input({ thoughts: marked, documentLanguage: 'en' }));
    expect(mixed.content).toMatch(/1Цар 3:5 \(Ог[иі]енко\): "/);
    expect(referencesInText(mixed.content, 'en', 'en')[0].reference).toEqual(expect.objectContaining({ book: '1 Kings', bible: 'ubio' }));
    const own = await generatePlanPointContent(input({ thoughts, documentLanguage: 'uk' }));
    expect(own.content).toMatch(/^\*1Цар 3:5: "/);
  });

  it('recovers today\'s text and an answer of the older form, and never asks the model', async () => {
    const stored = (value: unknown) => recovery(async (parse: (value: unknown) => unknown) => reply(parse(value)));
    await expect(recoverPlanPointContent(stored({ markdown: finished }))).resolves.toEqual({ content: finished });
    await expect(recoverPlanPointContent(stored({ turn: null, groups: [{ heading: null, cues: ['встал'], sets: [], refs: [] }] }))).resolves.toEqual({ content: '- встал' });
    expect(model).not.toHaveBeenCalled();
  });
});
