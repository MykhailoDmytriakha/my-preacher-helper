import { editPlanPointContent } from '@/api/clients/planPointEdit.structured';
import { callWithStructuredOutput } from '@/api/clients/structuredOutput';

jest.mock('@/api/clients/structuredOutput', () => ({ callWithStructuredOutput: jest.fn() }));

const answer = (data: unknown) => jest.mocked(callWithStructuredOutput).mockResolvedValue({ success: true, data, refusal: null, error: null } as never);
const ask = (over = {}) => editPlanPointContent({
  sermonTitle: 'Свет', sermonVerse: '', point: 'Рождество', pointId: 'p', section: 'introduction', thoughts: [{ content: 'Симеон берёт Младенца на руки (Лк. 2:32).' }],
  edit: { round: { text: 'Верни Симеона', rank: 2 }, cells: { p: '**Пример:** фонарь на тропе' }, earlier: ['Начни с вопроса'] }, documentLanguage: 'ru', ...over,
});

it('tells the model the plan by its lines, the edits in their order and the new one last', async () => {
  answer({ goal: '', removed: [], cells: [] });
  await ask();
  const [system, user] = jest.mocked(callWithStructuredOutput).mock.calls[0];
  expect(system).toContain('Russian');
  expect(user).toContain('L1 example | фонарь на тропе');
  expect(user.indexOf('1. «Начни с вопроса»')).toBeLessThan(user.indexOf('NEW EDIT: «Верни Симеона»'));
});

it('writes what came by the law of the plan and keeps the rest', async () => {
  answer({ goal: '', removed: [], cells: [{ cell: 0, lines: [{ from: 'L1', kind: null, place: null, text: null }, { from: null, kind: 'verse', place: 'Лк 2:32', text: 'свет к просвещению язычников' }] }] });
  const { content, success } = await ask();
  expect(success).toBe(true);
  expect(content).toMatch(/^\*\*Пример:\*\* фонарь на тропе\n\n\*Лк 2:32: ".*свет к просвещению язычников.*\*$/);
});

it('gives an emptied plan as an answer, and a sub-point he has emptied as empty', async () => {
  answer({ goal: '', removed: ['L1'], cells: [] });
  expect(await ask()).toEqual({ content: '', success: true });
  expect(await ask({ subPoints: [{ id: 's1', text: 'Один', position: 1 }], edit: { round: { text: 'Убери', rank: 1 }, cells: { p: '', s1: 'строка' }, earlier: [] } }))
    .toMatchObject({ groups: [{ subPointId: 's1', text: '' }], success: true });
});
