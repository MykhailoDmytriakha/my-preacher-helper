import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { POST } from '@/api/bible/thought/saying/route';
import { UsageCapReachedError } from '@/services/usageLimits';
import { callWithStructuredOutput } from '@clients/structuredOutput';

jest.mock('@/api/auth/requireAuthenticatedUid.server', () => ({ getRequiredAuthenticatedUid: jest.fn() }));
jest.mock('@clients/structuredOutput', () => ({ callWithStructuredOutput: jest.fn() }));
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn().mockImplementation((data, options = {}) => ({ status: options.status || 200, json: async () => data })) },
}));

const mockGetUid = getRequiredAuthenticatedUid as jest.Mock;
const mockCall = callWithStructuredOutput as jest.Mock;
const request = (body: unknown) => ({ headers: new Headers(), json: jest.fn().mockResolvedValue(body) }) as unknown as Request;
/** The real Synodal text stands behind the route. */
const question = { bible: 'rst', phrase: 'возлюбил Бог', thought: 'Бог любит людей.', verses: ['Deuteronomy 6:5', 'John 16:27', 'John 999:1', 'Jeremiah 31:3'] };

beforeEach(() => {
  mockGetUid.mockReset().mockResolvedValue('owner');
  mockCall.mockReset();
});

describe('POST /api/bible/thought/saying', () => {
  it('answers 401 before reading the body when nobody is signed in', async () => {
    mockGetUid.mockResolvedValue(null);
    const req = request(question);
    expect((await POST(req)).status).toBe(401);
    expect(req.json as jest.Mock).not.toHaveBeenCalled();
  });

  it.each([
    ['no object', null],
    ['another Bible', { ...question, bible: 'mine' }],
    ['no phrase', { ...question, phrase: ' ' }],
    ['no thought', { ...question, thought: undefined }],
    ['a page for a thought', { ...question, thought: 'я'.repeat(601) }],
    ['no verses', { ...question, verses: [] }],
    ['more verses than are read', { ...question, verses: Array.from({ length: 101 }, () => 'John 3:16') }],
    ['a place of no book', { ...question, verses: ['Enoch 1:1'] }],
    ['only verses the Bible has not', { ...question, verses: ['John 999:1'] }],
  ])('refuses %s without asking the model', async (_, body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(mockCall).not.toHaveBeenCalled();
  });

  it('tells the verses that say the thought from those that say something else; one the model passed over is in neither', async () => {
    const judged = (number: number, says: boolean) => ({ number, what: 'кто кого', says });
    mockCall.mockResolvedValue({ success: true, data: { verses: [judged(1, false), judged(2, true), judged(9, true)] } });
    expect(await (await POST(request(question))).json()).toEqual({ yes: ['John 16:27'], no: ['Deuteronomy 6:5'] });
    const [, prompt, , options] = mockCall.mock.calls[0];
    expect(prompt).toMatch(/Idea: Бог любит людей\.\n\n1\. Deuteronomy 6:5 .*\n2\. John 16:27 .*\n3\. Jeremiah 31:3 /);
    expect(options).toMatchObject({ userId: 'owner', promptName: 'bible.saying' });
  });

  it('a spent allowance is said as such, a silent model as a failure', async () => {
    mockCall.mockRejectedValueOnce(new UsageCapReachedError('ai', 10, 10, 10, '2027-01-01T00:00:00.000Z'));
    expect((await POST(request(question))).status).toBe(429);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCall.mockResolvedValue({ success: false, error: new Error('silent') });
    expect((await POST(request(question))).status).toBe(502);
    mockCall.mockResolvedValue({ success: true, data: { verses: [] } });
    expect((await POST(request(question))).status).toBe(502);
    jest.mocked(console.error).mockRestore();
  });
});
