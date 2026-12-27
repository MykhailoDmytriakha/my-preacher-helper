import { getRequiredAuthenticatedUid } from '@/api/auth/requireAuthenticatedUid.server';
import { editPlanPointContent } from '@/api/clients/planPointEdit.structured';
import { sermonsRepository } from '@/api/repositories/sermons.repository';
import { POST } from '@/api/sermons/[id]/plan/route';
import { aiResultRecoveryForRequest } from '@/services/recoverableAiResult.server';

jest.mock('@/api/repositories/sermons.repository');
jest.mock('@/api/clients/planPoint.structured');
jest.mock('@/api/clients/planPointEdit.structured');
jest.mock('@/api/auth/requireAuthenticatedUid.server', () => ({ getRequiredAuthenticatedUid: jest.fn() }));
jest.mock('@/services/recoverableAiResult.server', () => ({ ...jest.requireActual('@/services/recoverableAiResult.server'), aiResultRecoveryForRequest: jest.fn(() => ({ operationId: 'op', recovery: {} })) }));
jest.mock('@/config/firebaseAdminConfig', () => ({ adminDb: {}, initAdmin: jest.fn() }));
jest.mock('next/server', () => ({ NextResponse: { json: (data: unknown, options: { status?: number } = {}) => ({ status: options.status ?? 200, json: async () => data }) } }));

const sermon = { id: 's', userId: 'owner', title: 'T', verse: 'Ис 9:2', thoughts: [], outline: { introduction: [{ id: 'p', text: 'Point', subPoints: [{ id: 'sub', text: 'Sub', position: 1 }] }], main: [], conclusion: [] } };
const edit = { round: { text: 'Shorter', rank: 1 }, cells: { p: 'plan', sub: '' }, earlier: ['Begin with a question'] };
const ask = (body: unknown = edit, { operation = 'f0e5b194-b526-4747-9068-8e86df3ef302' as string | null, query = 'outlinePointId=p&style=narrative' } = {}) => POST({
  headers: new Headers(operation ? { 'X-AI-Operation-Id': operation } : {}), nextUrl: new URL(`http://x/api/sermons/s/plan?${query}`), json: async () => body,
} as never, { params: Promise.resolve({ id: 's' }) });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.mocked(getRequiredAuthenticatedUid).mockResolvedValue('owner');
  jest.mocked(sermonsRepository.fetchSermonById).mockResolvedValue(sermon as never);
  jest.mocked(editPlanPointContent).mockResolvedValue({ content: '', success: true });
});

it('gives the whole round to the model, also over a point whose thoughts are gone, and an emptied plan is an answer', async () => {
  const response = await ask();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ content: '' });
  expect(editPlanPointContent).toHaveBeenCalledWith(expect.objectContaining({ pointId: 'p', style: 'narrative', section: 'introduction', edit }), 'owner', expect.anything());
});

it('binds the answer to these very words over this very plan', async () => {
  await ask();
  expect(jest.mocked(aiResultRecoveryForRequest).mock.calls[0][1].source).toEqual(['sermon-plan-point-edit-v1', 's', 'p', 'narrative', edit]);
});

it.each([
  ['a round without words', { ...edit, round: { text: ' ', rank: 1 } }, {}, 400],
  ['no plan', { round: edit.round, earlier: [] }, {}, 400],
  ['a request without its identity', edit, { operation: null }, 400],
  ['a plan with a sub-point the sermon no longer has', { ...edit, cells: { ...edit.cells, gone: 'words' } }, {}, 409],
  ['a plan that lacks a sub-point the sermon has', { ...edit, cells: { p: 'plan' } }, {}, 409],
])('refuses %s', async (_name, body, options, status) => {
  expect((await ask(body, options)).status).toBe(status);
  expect(editPlanPointContent).not.toHaveBeenCalled();
});

it('refuses the sermon of another person', async () => {
  jest.mocked(getRequiredAuthenticatedUid).mockResolvedValue('stranger');
  expect((await ask()).status).toBe(403);
});
