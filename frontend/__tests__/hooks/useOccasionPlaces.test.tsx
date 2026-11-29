import { renderHook } from '@testing-library/react';

import { useDataCollection, useDocumentActions } from '@/data-engine/react.client';
import { chainKey, useOccasionPlaces } from '@/hooks/useOccasionPlaces';

/*
 * The pastor's own places as the hook reads and writes them — the real hook over the engine's seam, so what
 * reaches a document is proven here, not only what a screen hands the hook. A chain of passages is one place:
 * `refs` in order, `ref` its first (all an older app reads); a plain place keeps only `ref`.
 */
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataCollection: jest.fn(),
  useDocumentActions: jest.fn(),
}));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));

const heb = { bible: 'rst', book: 'Hebrews', chapter: 9, fromVerse: 27 } as const;
const cor = { bible: 'rst', book: '1 Corinthians', chapter: 15, fromVerse: 53 } as const;
const row = (id: string, value: Record<string, unknown>) => ({ resource: { collection: 'occasionPlaces', id }, value, deleting: false });
const mockCreate = jest.fn((..._args: unknown[]) => Promise.resolve());

beforeEach(() => {
  mockCreate.mockClear();
  jest.mocked(useDocumentActions).mockReturnValue({ create: mockCreate, remove: jest.fn() } as unknown as ReturnType<typeof useDocumentActions>);
});

describe('the pastor\'s own places — chains of passages', () => {
  it('reads a chain as one place with its passages in order, apart from a plain place that starts the same', () => {
    jest.mocked(useDataCollection).mockReturnValue({ state: { complete: true, documents: [
      row('single', { userId: 'owner', occasionId: 'grief', ref: heb, createdAt: '2026-11-28T00:00:01Z' }),
      row('chain', { userId: 'owner', occasionId: 'grief', ref: heb, refs: [heb, cor], createdAt: '2026-11-28T00:00:02Z' }),
    ] } } as unknown as ReturnType<typeof useDataCollection>);
    const { result } = renderHook(() => useOccasionPlaces('grief'));

    expect(result.current.places.map((place) => [place.ids, place.refs])).toEqual([[['single'], [heb]], [['chain'], [heb, cor]]]);
    expect(result.current.places[1].ref).toEqual(heb);
    expect(chainKey([heb])).not.toEqual(chainKey([heb, cor]));
  });

  it('writes a chain as one document with `refs` alone — an older app, reading `ref`, never sees it — and a plain place with `ref` alone', () => {
    jest.mocked(useDataCollection).mockReturnValue({ state: { complete: true, documents: [] } } as unknown as ReturnType<typeof useDataCollection>);
    const { result } = renderHook(() => useOccasionPlaces('grief'));

    void result.current.add([heb, cor]);
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'occasionPlaces' }),
      expect.objectContaining({ userId: 'owner', occasionId: 'grief', refs: [heb, cor] }),
    );
    expect(mockCreate.mock.calls[0][1]).not.toHaveProperty('ref');
    void result.current.add(heb);
    const plain = mockCreate.mock.calls[1][1] as Record<string, unknown>;
    expect(plain).toEqual(expect.objectContaining({ ref: heb }));
    expect(plain).not.toHaveProperty('refs');
  });
});
