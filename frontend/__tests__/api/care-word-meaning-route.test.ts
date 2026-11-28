import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { POST } from '@/api/care/word/meaning/route';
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
const topics = [{ id: 'bereaved', name: 'Утрата близкого' }, { id: 'death', name: 'Смерть' }, { id: 'own-1', name: 'Похороны в общине' }];

describe('POST /api/care/word/meaning — find by meaning', () => {
  beforeEach(() => {
    mockGetUid.mockReset();
    mockCall.mockReset();
  });

  it('answers 401 before reading the body when nobody is signed in', async () => {
    mockGetUid.mockResolvedValue(null);
    const req = request({ query: 'похороны', topics });
    const response = await POST(req);
    expect(response.status).toBe(401);
    expect((req.json as jest.Mock)).not.toHaveBeenCalled();
    expect(mockCall).not.toHaveBeenCalled();
  });

  it('refuses an empty line or a list that is not topics, and calls no model', async () => {
    mockGetUid.mockResolvedValue('owner');
    expect((await POST(request({ query: '   ', topics }))).status).toBe(400);
    expect((await POST(request({ query: 'похороны', topics: [] }))).status).toBe(400);
    expect((await POST(request({ query: 'похороны', topics: [{ id: 'x' }] }))).status).toBe(400);
    expect((await POST(request({ query: 'x'.repeat(301), topics }))).status).toBe(400);
    // A JSON body that is not an object is refused, never read field by field (Codex probe, 2026-11-28).
    expect((await POST(request(null))).status).toBe(400);
    expect((await POST(request(['похороны']))).status).toBe(400);
    expect(mockCall).not.toHaveBeenCalled();
  });

  it('gives back only topics the request listed, and short words for the situation — metered to the caller', async () => {
    mockGetUid.mockResolvedValue('owner');
    mockCall.mockResolvedValue({ success: true, data: {
      topics: ['bereaved', 'made-up', 'own-1', 'bereaved', ' death '],
      words: ['похороны', 'погребение', 'похороны Ивана Петровича', '', 'Вали', 'Avery'],
    } });
    const response = await POST(request({ query: 'похороны   бабушки Вали', topics }));
    expect(response.status).toBe(200);
    // A phrase, an empty word, and a word the model wrote with a capital (a name) are not kept.
    expect(await response.json()).toEqual({ topics: ['bereaved', 'own-1', 'death'], words: ['похороны', 'погребение'] });
    const [, prompt, , options] = mockCall.mock.calls[0];
    expect(prompt).toContain('Request: похороны бабушки Вали');
    expect(prompt).toContain('own-1 — Похороны в общине');
    expect(options).toEqual(expect.objectContaining({ userId: 'owner', promptName: 'care.word.meaning', formatName: 'occasion_meaning' }));
  });

  it('says plainly when the model gave nothing', async () => {
    mockGetUid.mockResolvedValue('owner');
    mockCall.mockResolvedValue({ success: false, data: null, error: new Error('provider down') });
    expect((await POST(request({ query: 'похороны', topics }))).status).toBe(502);
  });

  it('passes the usage cap on as the app\'s 429, never as an empty success', async () => {
    mockGetUid.mockResolvedValue('owner');
    mockCall.mockRejectedValue(new UsageCapReachedError('ai', 10, 10, 10, '2026-12-01T00:00:00.000Z'));
    const response = await POST(request({ query: 'похороны', topics }));
    expect(response.status).toBe(429);
  });
});
