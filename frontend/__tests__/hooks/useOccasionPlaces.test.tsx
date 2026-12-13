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

/*
 * A place changed by hand (the owner's pick, 2026-11-29: the pencil and drag and drop). Each writing of the place is
 * changed in ONE write of its document, the check against what he opened made inside that write; nothing is removed
 * (Codex review, three rounds: a new document plus a removal could lose the place; a removal from an older view could
 * take a newer version).
 */
describe('the pastor\'s own places — changed by hand', () => {
  const mat = { bible: 'rst', book: 'Matthew', chapter: 19, fromVerse: 6 } as const;
  const order: string[] = [];
  const stored: Record<string, Record<string, unknown> | null> = {};
  const mockRemove = jest.fn((target: { id: string }) => { order.push(`remove:${target.id}`); return Promise.resolve(); });
  const created = jest.fn((target: { id: string }, value: Record<string, unknown>) => { order.push('create'); stored.created = value; return Promise.resolve(); });
  const committed = jest.fn((target: { id: string }, updater: (current: Record<string, unknown> | null) => Record<string, unknown> | null) => {
    order.push(`commit:${target.id}`);
    stored[target.id] = updater(stored[target.id] ?? null);
    return Promise.resolve();
  });
  // `shown` — the list the screen has; `held` — what the device holds when the write is made (it may be newer).
  const hookWith = (shown: { id: string; value: Record<string, unknown> }[], held: Record<string, Record<string, unknown> | null> = {}) => {
    for (const key of Object.keys(stored)) delete stored[key];
    for (const document of shown) stored[document.id] = document.value;
    Object.assign(stored, held);
    jest.mocked(useDocumentActions).mockReturnValue({ create: created, remove: mockRemove, commit: committed, captureActionTime: () => time } as unknown as ReturnType<typeof useDocumentActions>);
    jest.mocked(useDataCollection).mockReturnValue({ state: { complete: true, documents: shown.map((d) => row(d.id, d.value)) } } as unknown as ReturnType<typeof useDataCollection>);
    return renderHook(() => useOccasionPlaces('grief')).result;
  };
  const time = { earliestMs: 100, latestMs: 110 };
  const single = (createdAt: string) => ({ userId: 'owner', occasionId: 'grief', ref: mat, createdAt });
  beforeEach(() => { order.length = 0; mockRemove.mockClear(); created.mockClear(); committed.mockClear(); });

  it('makes a single place a chain in its own documents: `refs` alone, `ref` gone, dates kept — twins too, nothing removed', async () => {
    const result = hookWith([{ id: 'a', value: single('2026-11-01T00:00:00Z') }, { id: 'b', value: single('2026-11-02T00:00:00Z') }]);
    await expect(result.current.replace(result.current.places[0], [mat, heb])).resolves.toBe('changed');

    expect(order).toEqual(['commit:a', 'commit:b']);
    // Both twins were changed by one touch, so they carry its one moment.
    for (const id of ['a', 'b']) expect(committed).toHaveBeenCalledWith({ collection: 'occasionPlaces', id }, expect.any(Function), { kind: 'document-metadata', time });
    expect(stored.a).toEqual(expect.objectContaining({ refs: [mat, heb], createdAt: '2026-11-01T00:00:00Z' }));
    expect(stored.a).not.toHaveProperty('ref');
    expect(stored.b).toEqual(expect.objectContaining({ refs: [mat, heb], createdAt: '2026-11-02T00:00:00Z' }));
    expect(mockRemove).not.toHaveBeenCalled();
    expect(created).not.toHaveBeenCalled();
  });

  it('makes a chain shortened to one passage a plain place: `ref` alone, `refs` gone', async () => {
    const result = hookWith([{ id: 'c', value: { userId: 'owner', occasionId: 'grief', refs: [heb, cor], createdAt: '2026-11-03T00:00:00Z' } }]);
    await result.current.replace(result.current.places[0], [cor]);
    expect(stored.c).toEqual(expect.objectContaining({ ref: cor, createdAt: '2026-11-03T00:00:00Z' }));
    expect(stored.c).not.toHaveProperty('refs');
  });

  it('writes nothing for the passages as he opened them, nor for none at all — emptying a place is the bin\'s', async () => {
    const result = hookWith([{ id: 'c', value: { userId: 'owner', occasionId: 'grief', refs: [heb, cor], createdAt: '2026-11-03T00:00:00Z' } }]);
    await expect(result.current.replace(result.current.places[0], [heb, cor])).resolves.toBe('unchanged');
    await expect(result.current.replace(result.current.places[0], [])).resolves.toBe('unchanged');
    expect(order).toEqual([]);
  });

  it('leaves a writing the device already holds in a newer shape, and puts his change in apart', async () => {
    const result = hookWith(
      [{ id: 'c', value: { userId: 'owner', occasionId: 'grief', refs: [heb, cor], createdAt: '2026-11-03T00:00:00Z' } }],
      { c: { userId: 'owner', occasionId: 'grief', refs: [heb, mat], createdAt: '2026-11-03T00:00:00Z' } },
    );
    await expect(result.current.replace(result.current.places[0], [heb])).resolves.toBe('apart');
    expect(stored.c).toEqual(expect.objectContaining({ refs: [heb, mat] }));
    expect(order).toEqual(['commit:c', 'create']);
    expect(stored.created).toEqual(expect.objectContaining({ ref: heb }));
  });

  it('changes the twin that still holds what he saw and leaves the one that became another place', async () => {
    const result = hookWith(
      [{ id: 'a', value: single('2026-11-01T00:00:00Z') }, { id: 'b', value: single('2026-11-02T00:00:00Z') }],
      { b: { userId: 'owner', occasionId: 'grief', refs: [cor, heb], createdAt: '2026-11-02T00:00:00Z' } },
    );
    await expect(result.current.replace(result.current.places[0], [mat, heb])).resolves.toBe('changed');
    expect(stored.a).toEqual(expect.objectContaining({ refs: [mat, heb] }));
    expect(stored.b).toEqual(expect.objectContaining({ refs: [cor, heb] }));
  });

  it('keeps his version as a new place when the place is gone, asking nothing of the removed document', async () => {
    const result = hookWith([{ id: 'c', value: { userId: 'owner', occasionId: 'grief', refs: [heb, cor], createdAt: '2026-11-03T00:00:00Z' } }]);
    const gone = { ...result.current.places[0], ids: ['removed-meanwhile'] };
    await expect(result.current.replace(gone, [heb, mat], [heb, cor])).resolves.toBe('apart');
    expect(order).toEqual(['create']);
  });

  it('does not reshape a writing that keeps both `ref` and `refs`: the change goes in apart', async () => {
    const result = hookWith([{ id: 'old', value: { userId: 'owner', occasionId: 'grief', ref: heb, refs: [heb, cor], createdAt: '2026-11-03T00:00:00Z' } }]);
    await expect(result.current.replace(result.current.places[0], [heb])).resolves.toBe('apart');
    expect(stored.old).toEqual(expect.objectContaining({ ref: heb, refs: [heb, cor] }));
  });

  it('still groups the same reference across translations and twice in the same Bible', () => {
    const synodal = { bible: 'rst', book: 'Psalms', chapter: 22, fromVerse: 1 } as const;
    const english = { bible: 'kjv', book: 'Psalms', chapter: 23, fromVerse: 1 } as const;
    const variants = [synodal, english, synodal];
    const result = hookWith(variants.map((ref, index) => ({
      id: `same-${index}`, value: { userId: 'owner', occasionId: 'grief', ref, createdAt: `2026-11-0${index + 1}T00:00:00Z` },
    })));
    expect(result.current.places.map(place => place.ids)).toEqual([['same-0', 'same-1', 'same-2']]);
  });

  it('writes nothing more when the change itself could not be kept', async () => {
    const result = hookWith([{ id: 'a', value: single('2026-11-01T00:00:00Z') }]);
    committed.mockImplementationOnce(() => Promise.reject(new Error('refused')));
    await expect(result.current.replace(result.current.places[0], [mat, heb])).rejects.toThrow('refused');
    expect(created).not.toHaveBeenCalled();
  });

  // Two separately written Synodal places can share one verse number in the King James.
  it('shows two places and changes only the writing he opened when the King James joins their verses', async () => {
    // The Synodal 1 Samuel (1 Царств) 20:42 and 20:43 are one King James verse, 1 Samuel 20:42.
    const v42 = { bible: 'rst', book: '1 Samuel', chapter: 20, fromVerse: 42 } as const;
    const v43 = { bible: 'rst', book: '1 Samuel', chapter: 20, fromVerse: 43 } as const;
    const result = hookWith([
      { id: 'a', value: { userId: 'owner', occasionId: 'grief', ref: v42, createdAt: '2026-11-01T00:00:00Z' } },
      { id: 'b', value: { userId: 'owner', occasionId: 'grief', ref: v43, createdAt: '2026-11-02T00:00:00Z' } },
    ]);
    expect(result.current.places.map(place => place.ids)).toEqual([['a'], ['b']]);
    const card = result.current.places[0];
    await result.current.replace(card, [v42, heb], [v42]);
    expect(stored.a).toEqual(expect.objectContaining({ refs: [v42, heb] }));
    expect(stored.b).toEqual(expect.objectContaining({ ref: v43 }));
    // And 20:42 made 20:43 is a change, not «nothing to change».
    await expect(result.current.replace({ ...card, refs: [v42], ref: v42 }, [v43], [v42])).resolves.not.toBe('unchanged');
  });

  it('says the change is in when a twin refuses after it, the twin left in sight', async () => {
    const result = hookWith([{ id: 'a', value: single('2026-11-01T00:00:00Z') }, { id: 'b', value: single('2026-11-02T00:00:00Z') }]);
    committed.mockImplementationOnce((target, updater) => { order.push(`commit:${target.id}`); stored[target.id] = updater(stored[target.id] ?? null); return Promise.resolve(); })
      .mockImplementationOnce(() => Promise.reject(new Error('refused')));
    await expect(result.current.replace(result.current.places[0], [mat, heb])).resolves.toBe('changed');
    expect(stored.a).toEqual(expect.objectContaining({ refs: [mat, heb] }));
    expect(stored.b).toEqual(expect.objectContaining({ ref: mat }));
  });

  // The two Russian verses remain individually readable and removable.
  it('gives a psalm title and its first verse separate cards and deletion IDs', async () => {
    const title = { bible: 'rst', book: 'Psalms', chapter: 3, fromVerse: 1 } as const;
    const first = { bible: 'rst', book: 'Psalms', chapter: 3, fromVerse: 2 } as const;
    const result = hookWith([
      { id: 't', value: { userId: 'owner', occasionId: 'grief', ref: title, createdAt: '2026-11-01T00:00:00Z' } },
      { id: 'f', value: { userId: 'owner', occasionId: 'grief', ref: first, createdAt: '2026-11-02T00:00:00Z' } },
    ]);
    expect(result.current.places.map(place => place.ids)).toEqual([['t'], ['f']]);
    await result.current.remove(result.current.places[0]);
    expect(order).toEqual(['remove:t']);
    expect(result.current.deletionTargets.map(place => place.id)).toEqual(['t', 'f']);
    expect(result.current.deletionTargets[0].opening).not.toEqual(result.current.deletionTargets[1].opening);
  });
});
