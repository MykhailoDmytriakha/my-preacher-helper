import { renderHook } from '@testing-library/react';

import { useDataCollection, useDocumentActions, useOccasionTopicDeletion } from '@/data-engine/react.client';
import { useOccasionTopics } from '@/hooks/useOccasionTopics';

/** A topic of his own as the hook writes it: the real hook over the engine's seam. */
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataCollection: jest.fn(),
  useDocumentActions: jest.fn(),
  useOccasionTopicDeletion: jest.fn(),
}));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));

const stored = { userId: 'owner', name: 'Moving house', createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' };
const time = { wallMs: 1 };

function rename(captured: unknown, typed: string) {
  const commit = jest.fn((_resource: unknown, _update: (current: typeof stored | null) => unknown, _action: unknown) => Promise.resolve());
  jest.mocked(useDataCollection).mockReturnValue({ state: { complete: true, documents: [], snapshots: [] } } as unknown as ReturnType<typeof useDataCollection>);
  jest.mocked(useOccasionTopicDeletion).mockReturnValue(jest.fn());
  jest.mocked(useDocumentActions).mockReturnValue({ commit, captureActionTime: () => captured } as unknown as ReturnType<typeof useDocumentActions>);
  const { result } = renderHook(() => useOccasionTopics());
  return { commit, done: result.current.rename('topic', typed) };
}

it('sends a new name with the moment it was given', async () => {
  const { commit, done } = rename(time, '  moving   to a new flat ');
  await done;
  const [resource, update, action] = commit.mock.calls[0];
  expect(resource).toEqual({ collection: 'occasionTopics', id: 'topic' });
  expect(update(stored)).toMatchObject({ name: 'Moving to a new flat', createdAt: stored.createdAt });
  expect(update(null)).toBeNull();
  expect(action).toEqual({ kind: 'document-metadata', time });
});

it('says that the moment is not known instead of leaving it out', async () => {
  const { commit, done } = rename(undefined, 'Farewell');
  await done;
  expect(commit.mock.calls[0][2]).toEqual({ kind: 'document-metadata', time: null });
});
