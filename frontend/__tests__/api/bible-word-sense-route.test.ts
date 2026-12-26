import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { GET, POST } from '@/api/bible/word-sense/route';
import { consumeSlidingWindowRateLimit } from '@/services/rateLimit.server';
import { UsageCapReachedError } from '@/services/usageLimits';
import { SENSE_EDITION, type WordSense } from '@/utils/wordSense';
import { callWithStructuredOutput } from '@clients/structuredOutput';

jest.mock('@/api/auth/requireAuthenticatedUid.server', () => ({ getRequiredAuthenticatedUid: jest.fn() }));
jest.mock('@clients/structuredOutput', () => ({ callWithStructuredOutput: jest.fn() }));
jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn().mockImplementation((data, options = {}) => ({ status: options.status || 200, json: async () => data })),
  },
}));
/** The words of every Bible in the database, in memory: «rst/<row>». */
const mockMap = new Map<string, Record<string, unknown>>();
let mockStoreDown = false;
jest.mock('@/config/firebaseAdminConfig', () => {
  const ask = async <T,>(answer: () => T) => { if (mockStoreDown) throw Object.assign(new Error('quota'), { code: 8 }); return answer(); };
  type Row = { id: string; at: number; value: Record<string, unknown> };
  const inOrder = (a: Row, b: Row) => a.at - b.at || (a.id < b.id ? -1 : 1);
  const words = (bible: string) => {
    const rows = (): Row[] => [...mockMap].filter(([key]) => key.startsWith(`${bible}/`)).map(([key, value]) => ({ id: key.slice(bible.length + 1), at: value.at as number, value })).sort(inOrder);
    const from = (keeps: (row: Row) => boolean) => ({ limit: (most: number) => ({ get: () => ask(() => ({ docs: rows().filter(keeps).slice(0, most).map(({ id, value }) => ({ id, data: () => value })) })) }) });
    return {
      doc: (id: string) => ({ get: () => ask(() => ({ data: () => mockMap.get(`${bible}/${id}`) })), set: (value: Record<string, unknown>) => ask(() => { mockMap.set(`${bible}/${id}`, value); }) }),
      orderBy: (first: string) => ({ orderBy: (second: string) => {
        if (first !== 'at' || second !== '__name__') throw new Error('another order');
        return {
          startAt: (at: number) => from((row) => row.at >= at),
          startAfter: (at: number, id: string) => from((row) => row.at > at || (row.at === at && row.id > id)),
        };
      } }),
    };
  };
  /** One transaction after another, each seeing what the last one wrote. */
  let last: Promise<unknown> = Promise.resolve();
  type Ref = { get: () => Promise<{ data: () => unknown }>; set: (value: Record<string, unknown>) => Promise<void> };
  const runTransaction = <T,>(work: (transaction: { get: (ref: Ref) => Promise<unknown>; set: (ref: Ref, value: Record<string, unknown>) => void }) => Promise<T>) => {
    const mine = last.then(() => work({ get: (ref) => ref.get(), set: (ref, value) => { void ref.set(value); } }));
    last = mine.catch(() => undefined);
    return mine;
  };
  return { adminDb: { runTransaction, collection: () => ({ doc: (bible: string) => ({ collection: () => words(bible) }) }) } };
});

jest.mock('@/services/rateLimit.server', () => ({ consumeSlidingWindowRateLimit: jest.fn() }));
const mockBudget = jest.mocked(consumeSlidingWindowRateLimit);
const mockGetUid = getRequiredAuthenticatedUid as jest.Mock;
const mockCall = callWithStructuredOutput as jest.Mock;
const request = (body: unknown) => ({ headers: new Headers(), json: jest.fn().mockResolvedValue(body) }) as unknown as Request;
const asking = (since: string) => ({ headers: new Headers(), url: `https://app.example/api/bible/word-sense${since}` }) as unknown as Request;
/** The real Synodal text stands behind the route: it reads every verse itself. */
const question = { bible: 'rst', verse: 'Revelation 3:19', term: 'ревностен', shown: 'ревностен', others: ['Numbers 5:14', 'Titus 2:14'] };
const answered = (data: Partial<{ sense: string; same: number[]; other: number[]; close: string[] }> = {}) =>
  mockCall.mockResolvedValue({ success: true, data: { sense: 'усердное стремление', same: [2], other: [1], close: ['усердие'], ...data } });

beforeEach(async () => {
  mockMap.clear();
  mockStoreDown = false;
  mockGetUid.mockReset().mockResolvedValue('owner');
  mockCall.mockReset();
  mockBudget.mockReset().mockResolvedValue({ allowed: true, remaining: 1 });
  (await import('@/services/storeAvailability.server')).__resetStoreAvailabilityForTests();
});

describe('POST /api/bible/word-sense', () => {
  it('answers 401 before reading the body when nobody is signed in', async () => {
    mockGetUid.mockResolvedValue(null);
    const req = request(question);
    expect((await POST(req)).status).toBe(401);
    expect(req.json as jest.Mock).not.toHaveBeenCalled();
    expect(mockCall).not.toHaveBeenCalled();
  });

  it.each([
    ['no object', null],
    ['another Bible', { ...question, bible: 'mine' }],
    ['no word', { ...question, shown: ' ' }],
    ['no verse', { ...question, verse: undefined }],
    ['a verse of no book', { ...question, verse: 'Enoch 1:1' }],
    ['a verse the book lacks', { ...question, verse: 'Revelation 3:99' }],
    ['a word the verse does not have', { ...question, term: 'любовь', shown: 'любовь' }],
    ['a word printed as another one', { ...question, shown: 'покайся' }],
    ['places that are not places', { ...question, others: ['Numbers'] }],
    ['more verses than a question may hold', { ...question, others: Array.from({ length: 121 }, () => 'Titus 2:14') }],
  ])('refuses %s: no model is asked and nothing is kept', async (_, body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(mockCall).not.toHaveBeenCalled();
    expect(mockMap.size).toBe(0);
  });

  it('asks with the words of its own Bible, and keeps of the answer only what can be true', async () => {
    answered({ sense: ' усердное стремление ', same: [2, 2, 7, 0, 1.5], other: [2, 1, 9], close: ['усердие', 'Усердие', 'два слова', '', 'старание'] });
    const response = await POST(request(question));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      bible: 'rst', verse: 'Revelation 3:19', term: 'ревностен', sense: 'усердное стремление', same: ['Titus 2:14'], other: ['Numbers 5:14'], close: ['усердие', 'старание'], asked: 2, at: expect.any(Number),
    });
    const [, prompt, , options] = mockCall.mock.calls[0];
    expect(prompt).toContain('Translation: Синодальный перевод');
    expect(prompt).toContain('Verse Откр 3:19: Кого Я люблю, тех обличаю и наказываю. Итак будь ревностен и покайся.');
    expect(prompt).toContain('2. Тит 2:14 Который дал Себя за нас');
    expect(options).toMatchObject({ userId: 'owner', promptName: 'bible.word.sense' });
  });

  // The owner, 2026-12-25: «скинию Молохову» stood twice, over each of its two words.
  it.each(['будь ревностен', 'diligent in good works', 'будь ревностен shrine', 'σπουδή και ζήλος', 'будь ревностен и покайся усердно'])('«%s» — the verse again, or another language — is no caption', async (sense) => {
    answered({ sense });
    expect(await (await POST(request(question))).json()).toMatchObject({ sense: '', same: ['Titus 2:14'] });
  });

  it('a word asked once is known to everyone: the second person spends no question', async () => {
    answered();
    const first = await (await POST(request(question))).json();
    mockGetUid.mockResolvedValue('another');
    expect(await (await POST(request(question))).json()).toEqual(first);
    expect(mockCall).toHaveBeenCalledTimes(1);
    // Nothing of who asked is in the map.
    expect(JSON.stringify([...mockMap.values()])).not.toContain('owner');
  });

  it('an answer judged by far fewer verses than the search finds now is asked again', async () => {
    answered();
    await POST(request(question));
    await POST(request({ ...question, others: ['Numbers 5:14', 'Titus 2:14', 'John 2:17'] }));
    expect(mockCall).toHaveBeenCalledTimes(1);
    await POST(request({ ...question, others: ['Numbers 5:14', 'Titus 2:14', 'John 2:17', 'Romans 10:2', 'Galatians 4:18'] }));
    expect(mockCall).toHaveBeenCalledTimes(2);
    expect([...mockMap.values()]).toEqual([expect.objectContaining({ asked: 5 })]);
  });

  // The owner, 2026-12-20: «перезапустить поиск не с тем, чтобы стереть слова, а чтобы проверить или добавить какие-то новые».
  describe('asked once more', () => {
    const again = { ...question, again: { verse: 'Revelation 3:19', term: 'ревностен' } };

    it('judges the verses anew, keeps the words there were and adds the others; every device gets it', async () => {
      answered();
      const first = await (await POST(request(question))).json();
      answered({ sense: 'горячее усердие', same: [1, 2], other: [], close: ['старание', 'усердие'] });
      const second = await (await POST(request(again))).json();
      expect(second).toMatchObject({ sense: 'горячее усердие', same: ['Numbers 5:14', 'Titus 2:14'], other: [], close: ['усердие', 'старание'] });
      expect(second.at).toBeGreaterThanOrEqual(first.at);
      expect(mockCall.mock.calls[0][1]).not.toContain('asks for others');
      expect(mockCall.mock.calls[1][1]).toContain('The preacher has these close words and asks for others: усердие.');
      // The same question from another device is answered by the new entry.
      expect(await (await POST(request(question))).json()).toEqual(second);
      expect(mockCall).toHaveBeenCalledTimes(2);
    });

    it('in another verse of the same sense it starts from the entry that spoke for it', async () => {
      answered();
      await POST(request(question));
      // The model leaves the verse it came from unsure: it stays of the same sense, with what was written there.
      answered({ sense: 'старательный', same: [], other: [], close: ['старание'] });
      const there = await (await POST(request({ bible: 'rst', verse: 'Titus 2:14', term: 'ревностный', shown: 'ревностный', others: ['Revelation 3:19'], again: again.again }))).json();
      expect(there).toMatchObject({ verse: 'Titus 2:14', term: 'ревностный', same: ['Revelation 3:19'], close: ['усердие', 'старание'] });
      expect(mockMap.size).toBe(2);
    });

    // Codex review, 2026-12-20: both read the same words, and the later one wrote over what the other had found.
    it('two devices asking at once each add their words', async () => {
      answered();
      await POST(request(question));
      const answers: ((close: string[]) => void)[] = [];
      mockCall.mockImplementation(() => new Promise((resolve) => { answers.push((close) => resolve({ success: true, data: { sense: 'с', same: [2], other: [1], close } })); }));
      const both = [POST(request(again)), POST(request(again))];
      for (let n = 0; answers.length < 2 && n < 200; n += 1) await new Promise((go) => { setTimeout(go, 5); });
      answers[0](['старание']);
      answers[1](['рвение']);
      const [first, second] = await Promise.all(both.map(async (one) => (await one).json()));
      // The joined answer is the later one, or the device that has the first would not take it.
      expect(second.at).toBeGreaterThan(first.at);
      expect(first.close).toEqual(['усердие', 'старание']);
      expect(second.close).toEqual(['усердие', 'старание', 'рвение']);
      expect([...mockMap.values()]).toEqual([expect.objectContaining({ close: ['усердие', 'старание', 'рвение'] })]);
    });

    it('takes no words from an entry that does not speak for this verse', async () => {
      answered({ same: [], other: [1], close: ['усердие'] });
      await POST(request(question));
      answered({ same: [], other: [], close: ['подозрение'] });
      const there = await (await POST(request({ bible: 'rst', verse: 'Numbers 5:14', term: 'ревности', shown: 'ревности', others: ['Titus 2:14'], again: again.again }))).json();
      expect(there.close).toEqual(['подозрение']);
    });

    it('asks nothing and writes nothing over an entry it could not read', async () => {
      const quiet = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      answered();
      await POST(request(question));
      mockStoreDown = true;
      expect((await POST(request(again))).status).toBe(503);
      mockStoreDown = false;
      expect(mockCall).toHaveBeenCalledTimes(1);
      expect([...mockMap.values()]).toEqual([expect.objectContaining({ close: ['усердие'] })]);
      quiet.mockRestore();
    });

    it.each([['no entry', null], ['a verse of no book', { verse: 'Enoch 1:1', term: 'x' }], ['no word', { verse: 'Titus 2:14' }]])('refuses %s', async (_, entry) => {
      expect((await POST(request({ ...question, again: entry }))).status).toBe(400);
      expect(mockCall).not.toHaveBeenCalled();
    });
  });

  it('a store that does not answer costs the person nothing but the map', async () => {
    const quiet = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockStoreDown = true;
    answered();
    expect((await POST(request(question))).status).toBe(200);
    expect(mockMap.size).toBe(0);
    quiet.mockRestore();
  });

  it('counts a verse named many times as one: the answer does not pass for a full one', async () => {
    answered();
    const body = await (await POST(request({ ...question, others: Array.from({ length: 120 }, () => 'Titus 2:14') }))).json();
    expect(body.asked).toBe(1);
  });

  it('says the allowance is used up, and a failed answer is no empty answer', async () => {
    mockCall.mockRejectedValue(new UsageCapReachedError('ai', 10, 10, 10, '2027-01-01T00:00:00.000Z'));
    expect((await POST(request(question))).status).toBe(429);
    const silent = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCall.mockResolvedValue({ success: false, data: null, error: new Error('down') });
    expect((await POST(request(question))).status).toBe(502);
    expect(mockMap.size).toBe(0);
    silent.mockRestore();
  });
});

describe('GET /api/bible/word-sense: a device catching up', () => {
  const kept = (verse: string, at: number, edition = SENSE_EDITION): WordSense & { edition: number } => ({ bible: 'rst', verse, term: 'ревностен', sense: 's', same: [], other: [], close: [], asked: 1, at, edition });

  it('gives what was kept since of the Bible asked, oldest first, of this edition of the question', async () => {
    mockMap.set('rst/a', kept('Titus 2:14', 30)); mockMap.set('rst/b', kept('John 2:17', 20)); mockMap.set('rst/c', kept('Romans 10:2', 5)); mockMap.set('rst/d', kept('Galatians 4:18', 25, 0));
    mockMap.set('kjv/e', { ...kept('Titus 2:14', 22), bible: 'kjv' });
    const body = await (await GET(asking('?bible=rst&since=10'))).json();
    expect(body.senses.map((one: WordSense) => one.verse)).toEqual(['John 2:17', 'Titus 2:14']);
    expect(body.senses[0]).not.toHaveProperty('edition');
    expect(body.next).toBeNull();
  });

  // Rows of one moment, more than a pass holds: by the moment alone the second pass would be the first again.
  it('goes on after the very row a full pass ended with', async () => {
    const row = (n: number) => n.toString(16).padStart(40, '0');
    Array.from({ length: 201 }, (_, n) => mockMap.set(`rst/${row(n)}`, kept(`Titus 2:${n}`, 30)));
    const first = await (await GET(asking('?bible=rst'))).json();
    expect(first.senses).toHaveLength(200);
    expect(first.next).toEqual({ at: 30, row: row(199) });
    const rest = await (await GET(asking(`?bible=rst&since=${first.next.at}&row=${first.next.row}`))).json();
    expect(rest).toEqual({ senses: [expect.objectContaining({ verse: 'Titus 2:200' })], next: null });
  });

  it('has a budget: one device cannot spend the reads the whole app shares', async () => {
    mockBudget.mockResolvedValue({ allowed: false, remaining: 0, retryAfterMs: 90_000 });
    expect((await GET(asking('?bible=rst'))).status).toBe(429);
    expect(mockBudget).toHaveBeenCalledWith(expect.objectContaining({ key: 'owner', limit: 20 }));
  });

  it('is for a person signed in, with a moment that is one, and says when the store is silent', async () => {
    for (const asked of ['?bible=rst&since=soon', '?since=1', '?bible=mine', '?bible=rst&since=1&row=../x']) expect((await GET(asking(asked))).status).toBe(400);
    mockStoreDown = true;
    expect((await GET(asking('?bible=rst'))).status).toBe(503);
    mockGetUid.mockResolvedValue(null);
    expect((await GET(asking('?bible=rst'))).status).toBe(401);
  });
});
