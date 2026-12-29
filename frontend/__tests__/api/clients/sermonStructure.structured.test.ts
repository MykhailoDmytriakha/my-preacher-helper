import { askSermonStructure, structureOfAnswer } from '@/api/clients/sermonStructure.structured';
import { callWithStructuredOutput } from '@/api/clients/structuredOutput';

import type { SermonStructureResponse } from '@/config/schemas/zod/sermonStructure.zod';
import type { AiResultRecovery } from '@/services/recoverableAiResult.server';

jest.mock('@/api/clients/structuredOutput', () => ({ callWithStructuredOutput: jest.fn() }));

const answer: SermonStructureResponse = {
  goal: 'he goes', introduction: [{ name: 'народ во тьме', from: ['n1'], subPoints: [] }],
  main: [{ name: 'пришёл', subPoints: [{ name: 'савл', from: ['n2'] }, { name: ' ', from: [] }] }], conclusion: [{ name: 'молитва', from: ['n3'], subPoints: [] }],
};
const structure = { introduction: [{ name: 'Народ во тьме', subPoints: [] }], main: [{ name: 'Пришёл', subPoints: ['Савл'] }], conclusion: [{ name: 'Молитва', subPoints: [] }] };
const request = { title: 'Свет', verse: 'Ис 9:2', thoughts: ['Обычно на Рождество мы читаем пророка', 'Савл шёл в Дамаск'], present: null, earlier: [], edit: null };
const settled: unknown[] = [];
const recovery = { operationId: 'op', run: jest.fn(async (_parse, generate) => generate(async (value: unknown) => { settled.push(value); })) } as unknown as AiResultRecovery;
const operation = () => ({ recovery, deadline: performance.now() + 1000 });

beforeEach(() => {
  settled.length = 0;
  jest.mocked(callWithStructuredOutput).mockReset().mockImplementation(async (_system, _user, _schema, options) => {
    await options?.settleParsedResult?.(answer);
    return { success: true, data: answer, refusal: null, error: null } as never;
  });
});

it('keeps the names alone, raised and without empty ones', () => expect(structureOfAnswer(answer)).toEqual(structure));

it('shows and stores one and the same structure, and tells the model the thoughts under keys', async () => {
  expect(await askSermonStructure('s', request, 'owner', operation())).toEqual({ structure });
  expect(settled).toEqual([structure]);
  const [system, user, , options] = jest.mocked(callWithStructuredOutput).mock.calls[0];
  expect(system).toContain('LANGUAGE: Russian.');
  expect(user).toContain('n2: Савл шёл в Дамаск');
  expect(user).not.toContain('NEW EDIT');
  expect(options).toMatchObject({ userId: 'owner', requestOptions: { maxRetries: 0 } });
});

it.each([['without a main part', []], ['longer than the screen reads', [{ ...answer.main[0], name: 'я'.repeat(5001) }]]])('refuses an answer %s before it is kept and paid for', async (_name, main) => {
  jest.mocked(callWithStructuredOutput).mockReset().mockImplementation(async (_system, _user, _schema, options) => {
    const error = await Promise.resolve().then(() => options?.settleParsedResult?.({ ...answer, main })).then(() => null, cause => cause);
    return { success: false, data: null, refusal: null, error } as never;
  });
  expect(await askSermonStructure('s', request, 'owner', operation())).toMatchObject({ structure: null });
  expect(settled).toEqual([]);
});

it('gives the structure on the screen, the earlier words and the new ones last', async () => {
  await askSermonStructure('s', { ...request, present: structure, earlier: ['короче'], edit: 'пусть идёт свет' }, 'owner', operation());
  const user = jest.mocked(callWithStructuredOutput).mock.calls[0][1];
  expect(user).toContain('MAIN PART\n1. Пришёл\n   - Савл');
  expect(user.indexOf('1. «короче»')).toBeGreaterThan(user.indexOf('THE STRUCTURE SO FAR'));
  expect(user.trimEnd().endsWith('NEW EDIT: «пусть идёт свет»')).toBe(true);
});

it('has no structure without a main part, and tells a spent deadline apart', async () => {
  jest.mocked(callWithStructuredOutput).mockResolvedValueOnce({ success: true, data: { ...answer, main: [] }, refusal: null, error: null } as never);
  expect(await askSermonStructure('s', request, 'owner', operation())).toEqual({ structure: null, timedOut: false });
  jest.mocked(callWithStructuredOutput).mockResolvedValueOnce({ success: false, data: null, refusal: null, error: new Error('AI call timed out') } as never);
  expect(await askSermonStructure('s', request, 'owner', operation())).toEqual({ structure: null, timedOut: true });
});
