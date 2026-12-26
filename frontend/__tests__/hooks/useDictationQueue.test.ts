import { act, renderHook, waitFor } from '@testing-library/react';

import { useDictationQueue } from '@/hooks/useDictationQueue';
import { markConnectionFailure } from '@/utils/connectionFailure';
import { deleteRecordingDraft, listUnfinishedRecordingDrafts, saveRecordingDraft, saveRecordingDraftText, setRecordingDraftQueued } from '@/utils/recordingDraftStore';

import type { RecordingDraft } from '@/utils/recordingDraftStore';

const mockRows = new Map<string, unknown>();
let mockWriteError: Error | null = null;
let mockOnline = true;
let mockBlocked = false;
jest.mock('idb-keyval', () => ({
  createStore: jest.fn(() => ({})),
  get: jest.fn(async (id: string) => mockRows.get(id)),
  entries: jest.fn(async () => Array.from(mockRows.entries())),
  update: jest.fn(async (id: string, change: (old: unknown) => unknown) => {
    if (mockWriteError) throw mockWriteError;
    mockRows.set(id, change(mockRows.get(id)));
  }),
}));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'alice' }, loading: false }) }));
jest.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => mockOnline }));
jest.mock('@/hooks/useAiUsage', () => ({
  useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub({ transcriptionBlocked: mockBlocked }),
}));

type Answer = { polishedText: string };
const take = (words: string) => new Blob([words], { type: 'audio/webm' });
const kept = () => Array.from(mockRows.values()).filter((row): row is RecordingDraft => Boolean(row && typeof row === 'object' && 'blob' in row));
const answers: { resolve: (answer: Answer) => void; reject: (error: unknown) => void }[] = [];
const transcribe = jest.fn((_blob: Blob) => new Promise<Answer>((resolve, reject) => { answers.push({ resolve, reject }); }));
const onText = jest.fn(async (_text: string, _id: string) => undefined);
const onFailed = jest.fn();
const options = (paused = false) => ({ context: 'scratch' as const, contextId: 'sermon-a', transcribe, onText, onFailed, fallbackErrorKey: 'own.error', paused });
const mount = () => renderHook(() => useDictationQueue(options()));
const answer = (index: number, polishedText: string) => act(async () => { answers[index].resolve({ polishedText }); });
const fail = (index: number, error: unknown) => act(async () => { answers[index].reject(error); });
const unreached = () => { const error = new TypeError('Failed to fetch'); markConnectionFailure(error); return error; };
const texts = () => onText.mock.calls.map(([text]) => text);

beforeEach(() => {
  mockRows.clear(); mockWriteError = null; mockOnline = true; mockBlocked = false; answers.length = 0;
  jest.clearAllMocks();
  let clock = 1_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock += 1_000); // Every recording has its own moment.
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
});

it('takes new recordings while the first is recognized and delivers them in the order they were spoken', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  await act(async () => { view.result.current.enqueue(take('two')); });
  await act(async () => { view.result.current.enqueue(take('three')); });

  await waitFor(() => expect(view.result.current.takes.map(item => item.state)).toEqual(['waiting', 'waiting', 'working']));
  expect(kept()).toHaveLength(3);
  expect(transcribe).toHaveBeenCalledTimes(1);

  await answer(0, 'One');
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
  await answer(1, 'Two');
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(3));
  await answer(2, 'Three');

  await waitFor(() => expect(view.result.current.takes).toEqual([]));
  expect(texts()).toEqual(['One', 'Two', 'Three']);
  expect(kept()).toEqual([]);
  expect(onFailed).not.toHaveBeenCalled();
});

it('gives a failed recording back to the person and goes on with the next one', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  await act(async () => { view.result.current.enqueue(take('two')); });
  await fail(0, new Error('HTTP 500'));
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
  expect(onFailed).toHaveBeenCalledWith({ key: 'own.error' });
  await answer(1, 'Two');
  await waitFor(() => expect(view.result.current.takes).toEqual([]));

  const [failed] = await listUnfinishedRecordingDrafts({ ownerId: 'alice', context: 'scratch', contextId: 'sermon-a' });
  expect(kept()).toHaveLength(1);
  expect(view.result.current.inLine(failed)).toBe(false);

  await act(async () => { await view.result.current.requeue(failed); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(3));
  await answer(2, 'One');
  await waitFor(() => expect(kept()).toEqual([]));
  expect(texts()).toEqual(['Two', 'One']);
});

it('says so when nothing was recognized and keeps the audio', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('silence')); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  await answer(0, '  ');
  await waitFor(() => expect(onFailed).toHaveBeenCalledWith({ key: 'own.error' }));
  expect(kept()).toHaveLength(1);
  expect(transcribe).toHaveBeenCalledTimes(1);
});

it('waits without the network and goes on when it is back, silently', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  mockOnline = false;
  await fail(0, unreached());
  await act(async () => { view.result.current.enqueue(take('two')); });
  await waitFor(() => expect(view.result.current.takes.map(item => item.state)).toEqual(['offline', 'offline']));
  expect(transcribe).toHaveBeenCalledTimes(1);
  expect(onFailed).not.toHaveBeenCalled();

  mockOnline = true;
  view.rerender();
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
  await answer(1, 'One');
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(3));
  await answer(2, 'Two');
  await waitFor(() => expect(texts()).toEqual(['One', 'Two']));
});

it('hands a recording to the person when its upload fails to get through three times', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  for (let index = 0; index < 3; index += 1) {
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(index + 1));
    await fail(index, unreached());
  }
  await waitFor(() => expect(onFailed).toHaveBeenCalledTimes(1));
  expect(view.result.current.takes).toEqual([]);
  expect(transcribe).toHaveBeenCalledTimes(3);
  expect(kept()).toHaveLength(1);
});

it('takes up by itself what was left when the screen was closed, without paying for recognized words twice', async () => {
  const first = mount();
  await act(async () => { first.result.current.enqueue(take('one')); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  await act(async () => { first.result.current.enqueue(take('two')); });
  first.unmount();

  const second = mount();
  await waitFor(() => expect(second.result.current.takes.map(item => item.state)).toEqual(['waiting', 'working']));
  await answer(0, 'One');
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
  await answer(1, 'Two');
  await waitFor(() => expect(second.result.current.takes).toEqual([]));
  expect(texts()).toEqual(['One', 'Two']);
  expect(transcribe).toHaveBeenCalledTimes(2);
  expect(kept()).toEqual([]);
});

it('leaves an earlier unfinished recording to the person', async () => {
  await saveRecordingDraft({ id: 'old', ownerId: 'alice', context: 'scratch', contextId: 'sermon-a', blob: take('old'), mimeType: 'audio/webm' });
  const view = mount();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(transcribe).not.toHaveBeenCalled();
  expect(view.result.current.takes).toEqual([]);
});

it('offers waiting recordings as unfinished once the limit is reached', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  await act(async () => { view.result.current.enqueue(take('two')); });
  mockBlocked = true;
  view.rerender();
  await answer(0, 'One');
  await waitFor(() => expect(kept()).toHaveLength(1));
  expect(view.result.current.takes).toEqual([]);
  expect(view.result.current.inLine(kept()[0])).toBe(false);
  expect(transcribe).toHaveBeenCalledTimes(1);
});

it('keeps the audio on screen when the device refuses to store it, and saves it again on request', async () => {
  const view = mount();
  mockWriteError = new Error('storage is full');
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(view.result.current.unsaved).toHaveLength(1));
  expect(transcribe).not.toHaveBeenCalled();
  mockWriteError = null;
  await act(async () => { view.result.current.saveAgain(view.result.current.unsaved[0].id); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  await answer(0, 'One');
  await waitFor(() => expect(texts()).toEqual(['One']));
  expect(view.result.current.unsaved).toEqual([]);
});

it('tells the writer when a recording sent again was spoken', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  const spokenAt = kept()[0].createdAt;
  await fail(0, new Error('HTTP 500'));
  await waitFor(() => expect(onFailed).toHaveBeenCalledTimes(1));
  await act(async () => { await view.result.current.requeue(kept()[0]); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
  await answer(1, 'One');
  await waitFor(() => expect(onText).toHaveBeenCalledWith('One', expect.any(String), spokenAt));
});

it('drops the row of a recording that another tab finished', async () => {
  mockOnline = false;
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(view.result.current.takes).toHaveLength(1));
  await act(async () => { await deleteRecordingDraft(kept()[0].id, 'alice'); });
  await waitFor(() => expect(view.result.current.takes).toEqual([]));
});

it('does not send again a recording another tab gave back to the person a moment ago', async () => {
  const view = mount();
  mockOnline = false;
  view.rerender();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(view.result.current.takes).toHaveLength(1));
  const row = kept()[0];
  // The list on this screen is older than the store.
  const { queued: _queued, ...givenBack } = row;
  mockRows.set(row.id, givenBack);
  mockOnline = true;
  view.rerender();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  expect(transcribe).not.toHaveBeenCalled();
  await waitFor(() => expect(view.result.current.takes).toEqual([]));
});

it('delivers words already recognized even when the limit is reached', async () => {
  await saveRecordingDraft({ id: 'known', ownerId: 'alice', context: 'scratch', contextId: 'sermon-a', blob: take('known'), mimeType: 'audio/webm' });
  await saveRecordingDraftText('known', 'alice', 'Known words');
  await setRecordingDraftQueued('known', 'alice', true);
  mockBlocked = true;
  mount();
  await waitFor(() => expect(texts()).toEqual(['Known words']));
  expect(transcribe).not.toHaveBeenCalled();
});

it('only lets the audio go when a delivered recording is sent again, and holds nobody up', async () => {
  const view = mount();
  onText.mockImplementationOnce(async () => { mockWriteError = new Error('storage refused'); });
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  await answer(0, 'One');
  await waitFor(() => expect(texts()).toEqual(['One']));
  expect(kept()).toHaveLength(1);
  mockWriteError = null;
  await act(async () => { await view.result.current.requeue(kept()[0]); });
  await waitFor(() => expect(kept()).toEqual([]));
  expect(texts()).toEqual(['One']);
  await act(async () => { view.result.current.enqueue(take('two')); });
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
});
