import { renderHook } from '@testing-library/react';

import { useOwnWords } from '@/components/bible/wordPick/useOwnWords';
import { useDataCollection, useDocumentActions } from '@/data-engine/react.client';

/** A person's own close words as the hook reads and writes them: the real hook over the engine's seam. */
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataCollection: jest.fn(),
  useDocumentActions: jest.fn(),
}));
let mockUser: { uid: string } | null = { uid: 'owner' };
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: mockUser }) }));

const at = { bible: 'rst' as const, verse: 'Revelation 3:19', term: 'ревностен' };
const row = (id: string, value: Record<string, unknown>, more = {}) => ({ resource: { collection: 'bibleOwnWords', id }, value: { userId: 'owner', ...at, ...value }, deleting: false, ...more });
const create = jest.fn((..._: unknown[]) => Promise.resolve());
const remove = jest.fn((..._: unknown[]) => Promise.resolve());
const holding = (documents: unknown[]) => jest.mocked(useDataCollection).mockReturnValue({ state: { complete: true, documents } } as unknown as ReturnType<typeof useDataCollection>);

beforeEach(() => {
  mockUser = { uid: 'owner' };
  create.mockClear(); remove.mockClear();
  jest.mocked(useDocumentActions).mockReturnValue({ create, remove } as unknown as ReturnType<typeof useDocumentActions>);
  holding([]);
});

it('reads the words there are, in the order he wrote them: not one being removed, one the server refused, or one it cannot read', () => {
  holding([row('a', { word: 'рвение', createdAt: '2026-12-20T02:00:00.000Z' }), row('b', { word: 'пыл' }, { deleting: true }), row('c', { word: 'жар' }, { needsAttention: true }), row('d', { word: 'огонь', bible: 'mine' }), row('e', { word: 'старание', createdAt: '2026-12-20T01:00:00.000Z' })]);
  expect(renderHook(() => useOwnWords(true)).result.current.words).toEqual([{ id: 'e', ...at, word: 'старание' }, { id: 'a', ...at, word: 'рвение' }]);
});

it('keeps a word as one document of its own, and takes it away with every document that holds it', async () => {
  const { result } = renderHook(() => useOwnWords(true));
  await result.current.add({ ...at, word: 'рвение' });
  expect(create).toHaveBeenCalledWith({ collection: 'bibleOwnWords', id: expect.any(String) }, { userId: 'owner', ...at, word: 'рвение', createdAt: expect.any(String), updatedAt: expect.any(String) });
  await result.current.remove([{ id: 'a', ...at, word: 'рвение' }, { id: 'b', ...at, word: 'рвение' }]);
  expect(remove.mock.calls.map(([resource]) => resource)).toEqual([{ collection: 'bibleOwnWords', id: 'a' }, { collection: 'bibleOwnWords', id: 'b' }]);
});

it('asks for nothing while no words are searched, and keeps nothing for nobody', async () => {
  renderHook(() => useOwnWords(false));
  expect(useDataCollection).toHaveBeenLastCalledWith(null);
  mockUser = null;
  const { result } = renderHook(() => useOwnWords(true));
  expect(useDataCollection).toHaveBeenLastCalledWith(null);
  expect(result.current.canAdd).toBe(false);
  await expect(result.current.add({ ...at, word: 'рвение' })).rejects.toThrow('Nobody is signed in');
});
