import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { POST } from '@/api/bible/thought/route';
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
const question = { bible: 'rst', phrase: 'головня из огня', found: ['Amos 4:11'], beside: ['Jude 1:23', 'Isaiah 9:13'] };
type Named = { book: string; chapter: number; verse: number; words: string };
const answered = (...places: Named[]) => mockCall.mockResolvedValue({ success: true, data: { thought: ' Бог спасает от гибели. ', shades: [{ says: ' Спасенный ', places }, { says: 'Повтор', places }], close: [{ of: 'Головня', words: ['Уголь', 'уголь', 'два слова', 'пень'] }, { of: 'полено', words: ['дрова'] }, { of: 'из', words: [] }] } });
const places = async (...named: Named[]) => { answered(...named); return (await (await POST(request(question))).json()).shades.flatMap((shade: { places: string[] }) => shade.places); };

beforeEach(() => {
  mockGetUid.mockReset().mockResolvedValue('owner');
  mockCall.mockReset();
});

describe('POST /api/bible/thought', () => {
  it('answers 401 before reading the body when nobody is signed in', async () => {
    mockGetUid.mockResolvedValue(null);
    const req = request(question);
    expect((await POST(req)).status).toBe(401);
    expect(req.json as jest.Mock).not.toHaveBeenCalled();
  });

  it.each([
    ['no object', null],
    ['another Bible', { ...question, bible: 'mine' }],
    ['no phrase', { ...question, phrase: '  ' }],
    ['a page for a phrase', { ...question, phrase: 'я'.repeat(201) }],
    ['more linked verses than it holds', { ...question, beside: Array.from({ length: 61 }, () => 'Jude 1:23') }],
    ['a place of no book', { ...question, found: ['Enoch 1:1'] }],
    ['more verses than a question holds', { ...question, found: Array.from({ length: 6 }, () => 'Jude 1:23') }],
    ['no lists', { ...question, found: undefined }],
    ['signs for a phrase', { ...question, phrase: '— …' }],
    ['verse nought', { ...question, found: ['John 0:0'] }],
    ['a verse found where the Bible has none', { ...question, found: ['John 999:999'] }],
  ])('refuses %s without asking the model', async (_, body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(mockCall).not.toHaveBeenCalled();
  });

  it('asks with the words of its own Bible and gives the thought and the verses back in the model’s order', async () => {
    answered({ book: 'Amos', chapter: 4, verse: 11, words: 'как головня из огня' }, { book: '1 Corinthians', chapter: 3, verse: 15, words: 'так, как бы из огня' });
    const response = await POST(request(question));
    expect(await response.json()).toEqual({ thought: 'Бог спасает от гибели.', shades: [{ says: 'Спасенный', places: ['Amos 4:11', '1 Corinthians 3:15'] }], close: [{ of: 'головня', words: ['уголь', 'пень'] }] });
    const [, prompt, , options] = mockCall.mock.calls[0];
    expect(prompt).toContain('Phrase: головня из огня');
    expect(prompt).toMatch(/Found by the words:\nAmos 4:11 .*выхвачены, как головня из огня/);
    // Linked with the verse, but by another part of it: without a word of the phrase it is not shown.
    expect(prompt).toMatch(/Linked with them:\nJude 1:23 .*исторгая из огня[^\n]*$/);
    expect(options).toMatchObject({ userId: 'owner', promptName: 'bible.thought' });
  });

  it('gives a verse only where the words quoted stand', async () => {
    // Numbered as the King James has it: Psalm 112:4 is 111:4 here; a verse away; words the verse does not have; a verse no chapter has.
    expect(await places({ book: 'Psalms', chapter: 112, verse: 4, words: 'во тьме восходит свет правым' })).toEqual(['Psalms 111:4']);
    expect(await places({ book: '1 Corinthians', chapter: 3, verse: 14, words: 'сам спасется, но так' })).toEqual(['1 Corinthians 3:15']);
    expect(await places({ book: 'John', chapter: 3, verse: 16, words: 'головня исторгнутая из огня' })).toEqual([]);
    expect(await places({ book: 'John', chapter: 3, verse: 16, words: 'и и и и' }, { book: 'John', chapter: 3, verse: 16, words: 'Бог' })).toEqual([]);
    expect(await places({ book: 'Jude', chapter: 1, verse: 99, words: 'исторгая из огня' }, { book: 'Jude', chapter: 0, verse: -1, words: 'исторгая из огня' })).toEqual([]);
  });

  it('names a verse once, under the first side that has it', async () => {
    const one = { book: 'Jude', chapter: 1, verse: 23, words: 'исторгая из огня' };
    expect(await places(one, one)).toEqual(['Jude 1:23']);
  });

  it('a spent allowance is said as such, a silent model as a failure', async () => {
    mockCall.mockRejectedValueOnce(new UsageCapReachedError('ai', 10, 10, 10, '2027-01-01T00:00:00.000Z'));
    expect((await POST(request(question))).status).toBe(429);
    mockCall.mockResolvedValue({ success: false, error: new Error('silent') });
    jest.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    expect((await POST(request(question))).status).toBe(502);
  });
});
