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
type Named = { book: string; chapter: number; verse: number; words: string; last?: number };
const answered = (...places: Named[]) => mockCall.mockResolvedValue({ success: true, data: { about: '', heard: 'Головня из огня.', meant: [], pictures: [], thought: ' Бог спасает от гибели. ', shades: [{ says: ' Спасенный ', places }, { says: 'Повтор', places }], ideas: [{ name: ' Гибель ', of: 'огня', sense: ' суд, а не тепло ', words: ['Уголь', 'уголь', 'два слова', 'пень'] }, { name: 'Пусто', of: '', sense: '', words: [] }], sets: [['Огонь', 'спасти'], ['огонь', 'два слова'], ['а', 'б', 'в', 'г'], []] } });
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
    ['a page for a phrase', { ...question, phrase: 'я'.repeat(2_001) }],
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
    expect(await response.json()).toEqual({ about: '', thought: 'Бог спасает от гибели.', shades: [{ says: 'Спасенный', places: ['Amos 4:11', '1 Corinthians 3:15'] }], ideas: [{ name: 'Гибель', of: 'огня', sense: 'суд, а не тепло', words: ['уголь', 'пень'] }], sets: [['огонь', 'спасти']] });
    const [, prompt, , options] = mockCall.mock.calls[0];
    expect(prompt).toContain('Phrase: головня из огня');
    expect(prompt).toMatch(/Found by the words:\nAmos 4:11 .*выхвачены, как головня из огня/);
    // Linked with the verse, but by another part of it: without a word of the phrase it is not shown.
    expect(prompt).toMatch(/Linked with them:\nJude 1:23 .*исторгая из огня[^\n]*$/);
    expect(options).toMatchObject({ userId: 'owner', promptName: 'bible.thought' });
  });

  it('asked for more, shows the model what is known', async () => {
    answered();
    const known = { ideas: [{ name: 'Гибель', words: ['уголь'] }], places: ['Amos 4:11', 'Jude 1:23'] };
    expect((await POST(request({ ...question, known }))).status).toBe(200);
    expect(mockCall.mock.calls[0][1]).toMatch(/ALREADY KNOWN[\s\S]*Гибель: уголь\nVerses: Amos 4:11; Jude 1:23$/);
    for (const wrong of [null, { ideas: 'а', places: [] }, { ideas: [{ name: 'а' }], places: [] }, { ideas: [], places: ['Enoch 1:1'] }]) expect((await POST(request({ ...question, known: wrong }))).status).toBe(400);
  });

  it('answers a question twice at once: the second for the places the first leaves out; it may fail alone', async () => {
    const place = (book: string, chapter: number, verse: number, words: string) => ({ book, chapter, verse, words });
    const data = (says: string, places: Named[], words: string[]) => ({ success: true, data: { about: 'Огонь', heard: '', meant: [], pictures: [], thought: 'а', shades: [{ says, places }], ideas: [{ name: 'Огонь', of: 'огне', sense: 'суд', words }], sets: [[words[0]]] } });
    const amos = place('Amos', 4, 11, 'выхвачены, как головня из огня');
    const corinthians = place('1 Corinthians', 3, 15, 'но так, как бы из огня');
    mockCall.mockResolvedValueOnce(data('Первое', [amos], ['огонь'])).mockResolvedValueOnce(data('Ещё', [amos, corinthians], ['пламя']));
    const asked = { ...question, phrase: 'где говорится об огне' };
    expect(await (await POST(request(asked))).json()).toMatchObject({ about: 'огонь', shades: [{ says: 'Первое', places: ['Amos 4:11'] }, { says: 'Ещё', places: ['1 Corinthians 3:15'] }], ideas: [{ words: ['огонь', 'пламя'] }], sets: [['огонь'], ['пламя']] });
    expect(mockCall.mock.calls.map(([, prompt]) => /EVERY PLACE/.test(String(prompt)))).toEqual([false, true]);
    mockCall.mockResolvedValueOnce(data('Первое', [amos], ['огонь'])).mockRejectedValueOnce(new Error('late'));
    expect((await (await POST(request(asked))).json()).shades).toHaveLength(1);
    mockCall.mockClear();
    answered();
    await POST(request(question));
    expect(mockCall).toHaveBeenCalledTimes(1);
  });

  it('shows the model what earlier searches gave for the words, each in its sense', async () => {
    answered();
    const dictionary = [{ of: 'Огня', sense: 'гнев  Божий', words: ['пламя', 'два слова'], out: ['уголь'] }];
    expect((await POST(request({ ...question, dictionary }))).status).toBe(200);
    expect(mockCall.mock.calls[0][1]).toMatch(/FROM HIS DICTIONARY[^\n]*\nогня \(гнев Божий\): пламя; he left out: уголь$/);
    for (const wrong of ['а', [null], [{ of: '', sense: 'а', words: [] }], Array.from({ length: 25 }, () => dictionary[0])]) expect((await POST(request({ ...question, dictionary: wrong }))).status).toBe(400);
  });

  it('tells the phrase as it was said and the verse meant, checked against the text; nothing when there is nothing to tell', async () => {
    const answer = (meant: Named[], heard: string) => mockCall.mockResolvedValue({ success: true, data: { about: '', heard, meant: meant.map((one) => ({ last: one.verse, ...one })), thought: 'а', ideas: [], sets: [], shades: [], pictures: [] } });
    const told = async () => { const { heard, meant } = await (await POST(request({ ...question, phrase: 'Скинь я Молоха' }))).json(); return { heard, meant }; };
    answer([{ book: 'Amos', chapter: 5, verse: 26, words: 'Вы носили скинию Молохову' }], ' скиния Молоха ');
    expect(await told()).toEqual({ heard: 'скиния Молоха', meant: 'Amos 5:26' });
    answer([{ book: 'John', chapter: 3, verse: 16, words: 'Вы носили скинию Молохову' }], 'скинь я молоха');
    expect(await told()).toEqual({});
  });

  it('a passage meant is told with its last verse, never longer than six; the pictures stand after the sides', async () => {
    const eunuchs = { book: 'Isaiah', chapter: 56, verse: 3, words: 'да не говорит евнух' };
    const told = async (last: number) => {
      mockCall.mockResolvedValue({ success: true, data: { about: '', heard: '', meant: [{ ...eunuchs, last }], thought: 'а', ideas: [], sets: [], shades: [{ says: 'Сторона', places: [eunuchs] }], pictures: [{ picture: 'Имя вечное', places: [{ ...eunuchs, verse: 5, words: 'дам им вечное имя' }] }] } });
      return (await POST(request({ ...question, phrase: 'обетование евнухам' }))).json();
    };
    expect(await told(5)).toMatchObject({ meant: 'Isaiah 56:3', meantTo: 5, shades: [{ says: 'Сторона' }, { says: 'Имя вечное', places: ['Isaiah 56:5'] }] });
    expect((await told(12)).meantTo).toBe(8);
    expect((await told(3)).meantTo).toBeUndefined();
  });

  it('shows the model the words this Bible sets beside his', async () => {
    answered();
    expect((await POST(request({ ...question, companions: [{ of: 'вино', words: ['сикера', 'два слова'] }] }))).status).toBe(200);
    expect(mockCall.mock.calls[0][1]).toMatch(/OFTEN BESIDE HIS WORDS[^\n]*\nвино: сикера$/);
    for (const wrong of ['а', [null], [{ of: 'а б', words: [] }], Array.from({ length: 7 }, () => ({ of: 'вино', words: [] }))]) expect((await POST(request({ ...question, companions: wrong }))).status).toBe(400);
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
