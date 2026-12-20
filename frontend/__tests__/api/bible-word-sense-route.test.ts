import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { POST } from '@/api/bible/word-sense/route';
import { UsageCapReachedError } from '@/services/usageLimits';
import { callWithStructuredOutput } from '@clients/structuredOutput';

jest.mock('@/api/auth/requireAuthenticatedUid.server', () => ({ getRequiredAuthenticatedUid: jest.fn() }));
jest.mock('@clients/structuredOutput', () => ({ callWithStructuredOutput: jest.fn() }));
jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn().mockImplementation((data, options = {}) => ({ status: options.status || 200, json: async () => data })),
  },
}));

const mockGetUid = getRequiredAuthenticatedUid as jest.Mock;
const mockCall = callWithStructuredOutput as jest.Mock;
const request = (body: unknown) => ({ headers: new Headers(), json: jest.fn().mockResolvedValue(body) }) as unknown as Request;
const question = {
  translation: 'Синодальный перевод',
  place: 'Откр 3:19',
  verse: 'Кого Я люблю, тех обличаю и наказываю. Итак будь ревностен и покайся.',
  word: 'ревностен',
  others: [{ place: 'Чис 5:14', text: 'и найдет на него дух ревности' }, { place: 'Тит 2:14', text: 'народ особенный, ревностный к добрым делам' }],
};

describe('POST /api/bible/word-sense', () => {
  beforeEach(() => {
    mockGetUid.mockReset().mockResolvedValue('owner');
    mockCall.mockReset();
  });

  it('answers 401 before reading the body when nobody is signed in', async () => {
    mockGetUid.mockResolvedValue(null);
    const req = request(question);
    expect((await POST(req)).status).toBe(401);
    expect(req.json as jest.Mock).not.toHaveBeenCalled();
    expect(mockCall).not.toHaveBeenCalled();
  });

  it.each([
    ['no object', null],
    ['no word', { ...question, word: ' ' }],
    ['no verse', { ...question, verse: undefined }],
    ['verses that are not verses', { ...question, others: [{ place: 'Чис 5:14' }] }],
    ['more verses than a question may hold', { ...question, others: Array.from({ length: 121 }, () => question.others[0]) }],
  ])('refuses %s and calls no model', async (_, body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(mockCall).not.toHaveBeenCalled();
  });

  it('gives the model the verse with the found ones numbered, and keeps of its answer only what can be true', async () => {
    mockCall.mockResolvedValue({ success: true, data: { sense: ' усердное стремление ', same: [2, 2, 7, 0, 1.5], other: [2, 1, 9], close: ['усердие', 'Усердие', 'два слова', '', 'старание'] } });
    const response = await POST(request(question));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sense: 'усердное стремление', same: [1], other: [0], close: ['усердие', 'старание'] });
    const [, prompt, , options] = mockCall.mock.calls[0];
    expect(prompt).toContain('Word: ревностен');
    expect(prompt).toContain('2. Тит 2:14 народ особенный, ревностный к добрым делам');
    expect(options).toMatchObject({ userId: 'owner', promptName: 'bible.word.sense' });
  });

  it('asks about a word found nowhere else too', async () => {
    mockCall.mockResolvedValue({ success: true, data: { sense: 'x', same: [1], other: [1], close: [] } });
    expect(await (await POST(request({ ...question, others: [] }))).json()).toEqual({ sense: 'x', same: [], other: [], close: [] });
  });

  it('says the allowance is used up, and a failed answer is no empty answer', async () => {
    mockCall.mockRejectedValue(new UsageCapReachedError('ai', 10, 10, 10, '2027-01-01T00:00:00.000Z'));
    expect((await POST(request(question))).status).toBe(429);
    const silent = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCall.mockResolvedValue({ success: false, data: null, error: new Error('down') });
    expect((await POST(request(question))).status).toBe(502);
    silent.mockRestore();
  });
});
