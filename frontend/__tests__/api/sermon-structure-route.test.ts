import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { askSermonStructure } from '@/api/clients/sermonStructure.structured';
import { sermonsRepository } from '@/api/repositories/sermons.repository';
import { POST } from '@/api/sermons/[id]/propose-structure/route';
import { aiResultRecoveryForRequest } from '@/services/recoverableAiResult.server';

jest.mock('@/api/repositories/sermons.repository');
jest.mock('@/api/clients/sermonStructure.structured', () => ({ askSermonStructure: jest.fn(), SERMON_STRUCTURE_DEADLINE_MS: 45_000 }));
jest.mock('@/api/auth/requireAuthenticatedUid.server', () => ({ getRequiredAuthenticatedUid: jest.fn() }));
jest.mock('@/services/recoverableAiResult.server', () => ({ ...jest.requireActual('@/services/recoverableAiResult.server'), aiResultRecoveryForRequest: jest.fn(() => ({ operationId: 'op', recovery: {} })) }));
jest.mock('@/config/firebaseAdminConfig', () => ({ adminDb: {}, initAdmin: jest.fn() }));
jest.mock('next/server', () => ({ NextResponse: { json: (data: unknown, options: { status?: number } = {}) => ({ status: options.status ?? 200, json: async () => data }) } }));

const structure = { introduction: [], main: [{ name: 'Пришёл', subPoints: ['Савл'] }], conclusion: [] };
const first = { title: 'T', verse: 'Ис 9:2', thoughts: ['свет'], present: null, earlier: [], edit: null };
const ask = (body: unknown = first) => POST({ headers: new Headers(), json: async () => body } as never, { params: Promise.resolve({ id: 's' }) });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getRequiredAuthenticatedUid).mockResolvedValue('owner');
  jest.mocked(sermonsRepository.fetchSermonById).mockResolvedValue({ id: 's', userId: 'owner' } as never);
  jest.mocked(askSermonStructure).mockResolvedValue({ structure });
});

it('gives the structure of the thoughts on the screen, bound to these very words', async () => {
  const response = await ask();
  expect([response.status, await response.json()]).toEqual([200, { structure }]);
  expect(askSermonStructure).toHaveBeenCalledWith('s', first, 'owner', expect.objectContaining({ deadline: expect.any(Number) }));
  expect(jest.mocked(aiResultRecoveryForRequest).mock.calls[0][1].source).toEqual(['sermon-structure-v1', 's', first]);
});

it('takes a change over the structure on the screen', async () => {
  const change = { ...first, present: structure, earlier: ['короче'], edit: 'пусть свет идёт' };
  expect((await ask(change)).status).toBe(200);
  expect(askSermonStructure).toHaveBeenCalledWith('s', change, 'owner', expect.anything());
});

it.each([
  ['a stranger', () => jest.mocked(getRequiredAuthenticatedUid).mockResolvedValue('stranger'), first, 403],
  ['a caller without a sign-in', () => jest.mocked(getRequiredAuthenticatedUid).mockResolvedValue(null), first, 401],
  ['words without a structure', () => undefined, { ...first, edit: 'короче' }, 400],
  ['a body that is not JSON', () => undefined, null, 400],
])('refuses %s before the model is asked', async (_name, prepare, body, status) => {
  prepare();
  expect((await ask(body)).status).toBe(status);
  expect(askSermonStructure).not.toHaveBeenCalled();
});

it('says that the time ran out apart from an answer that cannot be used', async () => {
  jest.mocked(askSermonStructure).mockResolvedValueOnce({ structure: null, timedOut: true }).mockResolvedValueOnce({ structure: null });
  expect((await ask()).status).toBe(504);
  expect((await ask()).status).toBe(500);
});
