import { act, renderHook, waitFor } from '@testing-library/react';

import { useTextDictation } from '@/hooks/useTextDictation';
import { UsageCapReachedError } from '@/services/usageLimits';
import { listRecordingDrafts, listUnfinishedRecordingDrafts } from '@/utils/recordingDraftStore';
import { transcribeAudioWithRetry } from '@/utils/transcriptionRetryClient';

const mockRows = new Map<string, unknown>();
const mockRefresh = jest.fn();
let mockWriteError: Error | null = null;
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
jest.mock('@/hooks/useAiUsage', () => ({
  useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub({ refresh: mockRefresh }),
}));
jest.mock('@/utils/transcriptionRetryClient', () => ({
  ...jest.requireActual('@/utils/transcriptionRetryClient'), transcribeAudioWithRetry: jest.fn(),
}));
const transcribe = jest.mocked(transcribeAudioWithRetry);
const blob = new Blob(['unfinished speech'], { type: 'audio/webm' });
const contextId = 'sermon-a:thought-a';
const options = () => Object.assign({
  onText: jest.fn(), onEmpty: jest.fn(), onError: jest.fn(),
}, { recordingContext: { context: 'thought' as const, contextId } });
const kept = () => Array.from(mockRows.values()).filter(value => value && typeof value === 'object' && 'blob' in value);
beforeEach(() => {
  mockRows.clear(); mockWriteError = null; transcribe.mockReset();
  mockRefresh.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
});

it('has durably scoped the raw source before asking the transcription provider', async () => {
  transcribe.mockReturnValue(new Promise(() => undefined));
  const view = renderHook(() => useTextDictation(options()));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  expect(kept().length).toBe(1);
  const row = kept()[0] as { ownerId: string; contextId: string };
  expect(row.ownerId).toBe('alice');
  expect(row.contextId).toBe(contextId);
  view.unmount();
  expect(kept().length).toBe(1);
});

it('parks a new take before the browser grants the work lock, even if the field leaves', async () => {
  const oldLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
  let grantLock!: () => void;
  const pending = new Promise<void>(resolve => { grantLock = resolve; });
  const request = jest.fn(async (name: string, _options: LockOptions, run: LockGrantedCallback) => {
    await pending;
    return run({ name, mode: 'exclusive' });
  });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
  const callbacks = options();
  const view = renderHook(() => useTextDictation(callbacks));

  try {
    await act(async () => { view.result.current.complete(blob); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(transcribe).not.toHaveBeenCalled();
    expect(await listUnfinishedRecordingDrafts({ ownerId: 'alice', ...callbacks.recordingContext })).toEqual([]);

    act(() => window.dispatchEvent(new Event('pagehide')));
    view.unmount();
    const recorded = await listRecordingDrafts({ ownerId: 'alice', ...callbacks.recordingContext });
    expect(recorded).toHaveLength(1);
    expect(recorded[0].blob).toBe(blob);
    expect(recorded[0]).toMatchObject({ mimeType: blob.type, sizeBytes: blob.size });
  } finally {
    await act(async () => { grantLock(); });
    if (oldLocks) Object.defineProperty(navigator, 'locks', oldLocks);
    else Reflect.deleteProperty(navigator, 'locks');
  }

  expect(transcribe).not.toHaveBeenCalled();
  expect(await listUnfinishedRecordingDrafts({ ownerId: 'alice', ...callbacks.recordingContext })).toHaveLength(1);
});

it('retains the raw source after text appears locally until the field save accepts it', async () => {
  transcribe.mockResolvedValue({ originalText: 'Words waiting for Save', polishedText: '' } as never);
  const callbacks = options();
  const view = renderHook(() => useTextDictation(callbacks));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(callbacks.onText).toHaveBeenCalledWith('Words waiting for Save', expect.any(String)));
  expect(kept().length).toBe(1);
  view.unmount();
  expect(kept().length).toBe(1);
});

it('does not lose a take whose transcription result is empty', async () => {
  transcribe.mockResolvedValue({ originalText: '', polishedText: '' } as never);
  const callbacks = options();
  const view = renderHook(() => useTextDictation(callbacks));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(callbacks.onEmpty).toHaveBeenCalledTimes(1));
  expect(kept().length).toBe(1);
});

it('keeps the take when an account has used its transcription allowance', async () => {
  transcribe.mockRejectedValue(new UsageCapReachedError('transcription', 10, 10, 10, 'tomorrow'));
  const view = renderHook(() => useTextDictation(options()));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
  expect(kept().length).toBe(1);
});

it('does not send audio after the device refused to preserve its only source', async () => {
  mockWriteError = new Error('Device storage refused this source');
  transcribe.mockResolvedValue({ originalText: 'Not safely held', polishedText: '' } as never);
  const callbacks = options();
  const view = renderHook(() => useTextDictation(callbacks));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
  expect(transcribe).not.toHaveBeenCalled();
  expect(callbacks.onText).not.toHaveBeenCalled();
  expect(view.result.current.error).not.toBeNull();
  expect(view.result.current.canChangeDestination()).toBe(false);
});

it('releases only the takes included when a save started, keeping later words recoverable', async () => {
  transcribe.mockResolvedValue({ originalText: 'First fragment', polishedText: '' } as never);
  const callbacks = options();
  const view = renderHook(() => useTextDictation(callbacks));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
  const controller = view.result.current as typeof view.result.current & { captureAcceptance?: () => () => Promise<void> };
  expect(typeof controller.captureAcceptance).toBe('function');
  const acceptFirst = controller.captureAcceptance!();
  transcribe.mockResolvedValue({ originalText: 'Later fragment', polishedText: '' } as never);
  act(() => view.result.current.complete(new Blob(['later source'])));
  await waitFor(() => expect(callbacks.onText).toHaveBeenCalledWith('Later fragment', expect.any(String)));
  await act(async () => { await acceptFirst(); });
  const remaining = kept() as { transcript: string }[];
  expect(remaining.map(row => row.transcript)).toEqual(['Later fragment']);
});

it('uses the original study transcription endpoint with the same durable field contract', async () => {
  transcribe.mockResolvedValue({ originalText: 'Study words', polishedText: '' } as never);
  const callbacks = Object.assign(options(), { endpoint: '/api/studies/transcribe' });
  const view = renderHook(() => useTextDictation(callbacks));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(callbacks.onText).toHaveBeenCalledWith('Study words', expect.any(String)));
  expect(transcribe).toHaveBeenCalledWith(blob, { endpoint: '/api/studies/transcribe' });
});

it('does not insert a late transcript after the person discarded that recording elsewhere', async () => {
  let answer!: (value: { originalText: string; polishedText: string }) => void;
  transcribe.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  const callbacks = options();
  const view = renderHook(() => useTextDictation(callbacks));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  const source = kept()[0] as { id: string };
  const store = await import('@/utils/recordingDraftStore');
  await act(async () => { await store.deleteRecordingDraft(source.id, 'alice'); });
  await act(async () => { answer({ originalText: 'Discarded words', polishedText: '' }); });
  expect(callbacks.onText).not.toHaveBeenCalled();
  expect(kept()).toHaveLength(0);
});

it('does not send the audio from a stale recovery card after its take was discarded', async () => {
  const callbacks = options();
  const view = renderHook(() => useTextDictation(callbacks));
  const source = { id: 'retired-elsewhere', ownerId: 'alice', context: 'thought' as const, contextId,
    blob, mimeType: blob.type, sizeBytes: blob.size, createdAt: 10 };
  mockRows.set(source.id, { id: source.id, ownerId: source.ownerId, discarded: true });
  transcribe.mockResolvedValue({ originalText: 'Words from the discarded take', polishedText: '' } as never);
  await act(async () => { await view.result.current.recover(source); });
  expect(transcribe).not.toHaveBeenCalled();
  expect(callbacks.onText).not.toHaveBeenCalled();
  expect(kept()).toEqual([]);
});

it('reuses the transcript saved by another tab after this card was rendered', async () => {
  const callbacks = options();
  const view = renderHook(() => useTextDictation(callbacks));
  const source = { id: 'transcribed-elsewhere', ownerId: 'alice', context: 'thought' as const, contextId,
    blob, mimeType: blob.type, sizeBytes: blob.size, createdAt: 10 };
  mockRows.set(source.id, { ...source, transcript: 'Words that are already saved' });
  transcribe.mockResolvedValue({ originalText: 'An unnecessary second transcription', polishedText: '' } as never);
  await act(async () => { await view.result.current.recover(source); });
  expect(transcribe).not.toHaveBeenCalled();
  expect(callbacks.onText).toHaveBeenCalledWith('Words that are already saved', source.id, true);
  expect(kept()).toEqual([{ ...source, transcript: 'Words that are already saved' }]);
});

it('does not send a second take from the inline retry if another tab retired the source', async () => {
  const callbacks = options();
  const view = renderHook(() => useTextDictation(callbacks));
  transcribe.mockRejectedValueOnce(new Error('The first attempt failed'));
  act(() => { view.result.current.complete(blob); });
  await waitFor(() => expect(view.result.current.error).not.toBeNull());
  const source = kept()[0] as { id: string };
  const { deleteRecordingDraft } = await import('@/utils/recordingDraftStore');
  await act(async () => { await deleteRecordingDraft(source.id, 'alice'); });
  await act(async () => { view.result.current.retry(); });
  await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
  expect(transcribe).toHaveBeenCalledTimes(1);
  expect(callbacks.onText).not.toHaveBeenCalled();
  expect(kept()).toEqual([]);
});

it('releases a durably staged transcript even if its field unmounts before staging resolves', async () => {
  let staged!: () => void;
  const persistence = new Promise<void>(resolve => { staged = resolve; });
  transcribe.mockResolvedValue({ originalText: 'Durable words', polishedText: '' } as never);
  const callbacks = Object.assign(options(), { acceptAfterText: true, onText: jest.fn(() => persistence) });
  const view = renderHook(() => useTextDictation(callbacks));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(callbacks.onText).toHaveBeenCalledTimes(1));
  expect(kept()).toHaveLength(1);
  view.unmount();
  await act(async () => { staged(); await persistence; });
  expect(kept()).toHaveLength(0);
});

it('retries a failed transcript-cache write before publishing and reuses it after remount', async () => {
  transcribe.mockImplementationOnce(async () => { mockWriteError = new Error('Transcript cache refused'); return { originalText: 'Cached once', polishedText: '' } as never; });
  const first = options(); const view = renderHook(() => useTextDictation(first));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(view.result.current.error).not.toBeNull());
  expect(first.onText).not.toHaveBeenCalled(); mockWriteError = null;
  act(() => view.result.current.retry());
  await waitFor(() => expect(first.onText).toHaveBeenCalledTimes(1));
  const saved = kept()[0] as import('@/utils/recordingDraftStore').RecordingDraft;
  expect(saved.transcript).toBe('Cached once'); view.unmount();
  const next = options(); const returned = renderHook(() => useTextDictation(next));
  await act(async () => { await returned.result.current.recover(saved); });
  expect(next.onText).toHaveBeenCalledWith('Cached once', saved.id, true);
  expect(transcribe).toHaveBeenCalledTimes(1);
});

it('recovers only the exact new-study source linked to this created note', async () => {
  const draft: import('@/utils/recordingDraftStore').RecordingDraft = { id: 'linked-study-source', ownerId: 'alice', context: 'study', contextId: 'new', blob, mimeType: blob.type, sizeBytes: blob.size, createdAt: 10, transcript: 'Waiting study words' };
  mockRows.set(draft.id, draft);
  const callbacks = Object.assign(options(), { recordingContext: { context: 'study' as const, contextId: 'created-note' }, linkedSourceIds: [draft.id] });
  const view = renderHook(() => useTextDictation(callbacks));
  await act(async () => { await view.result.current.recover(draft); });
  expect(callbacks.onText).toHaveBeenCalledWith(draft.transcript, draft.id, true);
  await act(async () => { await view.result.current.recover({ ...draft, id: 'unrelated-source' }); });
  expect(callbacks.onText).toHaveBeenCalledTimes(1); expect(transcribe).not.toHaveBeenCalled();
});


it.each(['cached', 'fresh'] as const)(
  'releases published %s words for note creation while usage refresh stays pending', async source => {
    mockRefresh.mockReturnValue(new Promise<void>(() => undefined));
    const callbacks = Object.assign(options(), { recordingContext: { context: 'study' as const, contextId: 'new' } });
    const view = renderHook(() => useTextDictation(callbacks));
    const draft: import('@/utils/recordingDraftStore').RecordingDraft = {
      id: 'offline-cached-source', ownerId: 'alice', context: 'study', contextId: 'new',
      blob, mimeType: blob.type, sizeBytes: blob.size, createdAt: 10, transcript: 'Published words',
    };
    if (source === 'cached') {
      mockRows.set(draft.id, draft);
      act(() => { void view.result.current.recover(draft); });
    } else {
      transcribe.mockResolvedValue({ originalText: 'Published words', polishedText: '' } as never);
      act(() => view.result.current.complete(blob));
    }
    await waitFor(() => expect(callbacks.onText).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
    expect(view.result.current.canChangeDestination()).toBe(true);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(transcribe).toHaveBeenCalledTimes(source === 'cached' ? 0 : 1);
    expect(kept()).toHaveLength(1);
    expect(kept()[0]).toMatchObject({ ownerId: 'alice', context: 'study', contextId: 'new', transcript: 'Published words' });
    const saved = kept()[0] as import('@/utils/recordingDraftStore').RecordingDraft;
    await act(async () => { await view.result.current.recover(saved); });
    expect(callbacks.onText).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(view.result.current.error).toBeNull();
    view.unmount();
  }
);

it('keeps destination ownership until the text writer finishes before refreshing usage', async () => {
  let publish!: () => void;
  const publication = new Promise<void>(resolve => { publish = resolve; });
  const callbacks = Object.assign(options(), { onText: jest.fn(() => publication) });
  transcribe.mockResolvedValue({ originalText: 'Still being published', polishedText: '' } as never);
  const view = renderHook(() => useTextDictation(callbacks));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(callbacks.onText).toHaveBeenCalledTimes(1));
  expect(view.result.current.isProcessing).toBe(true);
  expect(view.result.current.canChangeDestination()).toBe(false);
  expect(mockRefresh).not.toHaveBeenCalled();
  expect(kept()).toHaveLength(1);
  await act(async () => { publish(); });
  await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  expect(kept()).toHaveLength(1);
});

it('keeps published words successful when the auxiliary usage read fails', async () => {
  mockRefresh.mockRejectedValue(new Error('Usage read unavailable'));
  transcribe.mockResolvedValue({ originalText: 'Already published', polishedText: '' } as never);
  const callbacks = options();
  const view = renderHook(() => useTextDictation(callbacks));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(callbacks.onText).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
  expect(view.result.current.canChangeDestination()).toBe(true);
  expect(view.result.current.error).toBeNull();
  expect(callbacks.onError).not.toHaveBeenCalled();
  expect(kept()).toHaveLength(1);
});

it('retires only the confirmed take while a later dictated fragment remains recoverable', async () => {
  const callbacks = options();
  const view = renderHook(({ accepted }: { accepted: string[] }) => useTextDictation({ ...callbacks, acceptedSourceIds: accepted }),
    { initialProps: { accepted: [] as string[] } });
  transcribe.mockResolvedValue({ originalText: 'First accepted words' } as never);
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(callbacks.onText).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
  const first = callbacks.onText.mock.calls[0][1] as string;
  transcribe.mockResolvedValue({ originalText: 'Later unconfirmed words' } as never);
  act(() => view.result.current.complete(new Blob(['later voice'])));
  await waitFor(() => expect(callbacks.onText).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
  const second = callbacks.onText.mock.calls[1][1] as string;
  expect(kept()).toHaveLength(2);
  view.rerender({ accepted: [first] });
  await waitFor(() => expect(kept()).toHaveLength(1));
  expect((kept()[0] as { id: string; transcript: string })).toMatchObject({ id: second, transcript: 'Later unconfirmed words' });
  view.rerender({ accepted: [first, second] });
  await waitFor(() => expect(kept()).toHaveLength(0));
});

it('retires an already confirmed restored source after restart without inserting it again', async () => {
  mockRows.set('accepted-before-restart', { id: 'accepted-before-restart', ownerId: 'alice', context: 'thought', contextId,
    blob, mimeType: blob.type, sizeBytes: blob.size, createdAt: 1, transcript: 'Already accepted words' });
  const callbacks = options();
  renderHook(() => useTextDictation({ ...callbacks, acceptedSourceIds: ['accepted-before-restart'] }));
  await waitFor(() => expect(kept()).toHaveLength(0));
  expect(callbacks.onText).not.toHaveBeenCalled();
  expect(transcribe).not.toHaveBeenCalled();
});

it('retains another destination original despite a mismatched confirmed source identity', async () => {
  mockRows.set('other-destination', { id: 'other-destination', ownerId: 'alice', context: 'thought', contextId: 'other-thought',
    blob, mimeType: blob.type, sizeBytes: blob.size, createdAt: 1, transcript: 'Other destination words' });
  const callbacks = options();
  renderHook(() => useTextDictation({ ...callbacks, acceptedSourceIds: ['other-destination'] }));
  await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); });
  expect(kept()).toHaveLength(1);
  expect(callbacks.onText).not.toHaveBeenCalled();
});

// BUG-20261117-recording-card-during-transcription: the take is parked before the provider is asked, and
// the «unfinished recording» card listed it during «Processing…» as if transcription had failed.
it('does not offer the take as unfinished while it is transcribed, and offers it once transcription failed', async () => {
  let fail!: (error: Error) => void;
  transcribe.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
  const view = renderHook(() => useTextDictation(options()));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
  expect(kept().length).toBe(1);
  const unfinished = () => listUnfinishedRecordingDrafts({ ownerId: 'alice', context: 'thought', contextId });
  expect(await unfinished()).toEqual([]);
  await act(async () => { fail(new Error('Transcription failed')); });
  expect((await unfinished()).length).toBe(1);
  view.unmount();
});

it('keeps a pending transcript through an unrelated submitted save, then retries and retires its exact source', async () => {
  transcribe.mockResolvedValue({ originalText: 'Waiting words', polishedText: '' } as never);
  let rejectPublication!: (reason: Error) => void;
  const onText = jest.fn<Promise<void>, [string, string?]>()
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectPublication = reject; }))
    .mockResolvedValue(undefined);
  const view = renderHook(() => useTextDictation({ ...options(), onText }));
  act(() => view.result.current.complete(blob));
  await waitFor(() => expect(onText).toHaveBeenCalledTimes(1));
  const sourceId = onText.mock.calls[0][1]!;
  await act(async () => { await view.result.current.captureAcceptance([])(); });
  expect(kept()).toHaveLength(1);
  expect(kept()[0]).toMatchObject({ id: sourceId, transcript: 'Waiting words' });
  expect((kept()[0] as { blob: Blob }).blob).toBe(blob);
  await act(async () => { rejectPublication(new Error('The editor closed')); });
  expect(view.result.current.error).not.toBeNull();
  expect(kept()).toHaveLength(1);
  act(() => view.result.current.retry());
  await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
  expect(onText).toHaveBeenCalledTimes(2);
  expect(transcribe).toHaveBeenCalledTimes(1);
  expect(onText.mock.calls[1]).toEqual(['Waiting words', sourceId]);
  expect(kept()).toHaveLength(1);
  await act(async () => { await view.result.current.captureAcceptance([sourceId])(); });
  expect(kept()).toHaveLength(0);
});

describe('takes recorded while an earlier one is recognized', () => {
  const take = (words: string) => new Blob([words], { type: 'audio/webm' });
  type Answer = { polishedText: string; originalText: string };
  const answers: { resolve: (answer: Answer) => void; reject: (error: unknown) => void }[] = [];
  const mount = () => {
    const callbacks = options();
    return { callbacks, view: renderHook(() => useTextDictation(callbacks)) };
  };
  const answer = (index: number, text: string) => act(async () => { answers[index].resolve({ polishedText: text, originalText: text }); });
  const texts = (callbacks: ReturnType<typeof options>) => callbacks.onText.mock.calls.map((call: unknown[]) => call[0]);
  const cards = async (represented: readonly string[] = []) => (await listUnfinishedRecordingDrafts({ ownerId: 'alice', context: 'thought', contextId }))
    .filter(draft => !represented.includes(draft.id));
  beforeEach(() => {
    answers.length = 0;
    transcribe.mockImplementation(() => new Promise((resolve, reject) => { answers.push({ resolve: resolve as (answer: Answer) => void, reject }); }) as ReturnType<typeof transcribeAudioWithRetry>);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('go into the field in the order they were spoken, and none is offered as unfinished meanwhile', async () => {
    const { view, callbacks } = mount();
    act(() => view.result.current.complete(take('one')));
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    await act(async () => { view.result.current.complete(take('two')); view.result.current.complete(take('three')); });
    expect(view.result.current.inWork).toBe(3);
    await waitFor(() => expect(kept()).toHaveLength(3));
    expect(await cards()).toEqual([]);
    expect(view.result.current.canChangeDestination()).toBe(false);

    await answer(0, 'One');
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
    expect(view.result.current.isProcessing).toBe(true);
    await answer(1, 'Two');
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(3));
    await answer(2, 'Three');
    await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
    expect(texts(callbacks)).toEqual(['One', 'Two', 'Three']);
    await act(async () => { await view.result.current.accept(); });
    expect(kept()).toEqual([]);
  });

  it('do not wait for a failed one: it is offered as unfinished, and the field is not held', async () => {
    const { view, callbacks } = mount();
    act(() => view.result.current.complete(take('one')));
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    await act(async () => { view.result.current.complete(take('two')); });
    await act(async () => { answers[0].reject(new Error('HTTP 500')); });
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
    expect(callbacks.onError).toHaveBeenCalledTimes(1);
    expect(view.result.current.error).toBeNull();
    await answer(1, 'Two');
    await waitFor(() => expect(view.result.current.isProcessing).toBe(false));
    expect(texts(callbacks)).toEqual(['Two']);
    expect(await cards(view.result.current.appliedDraftIds)).toHaveLength(1);
  });

  it('that failed are offered by the circle alone until he lets the failure go, and never counted as written down', async () => {
    const { view } = mount();
    act(() => view.result.current.complete(take('one')));
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    await act(async () => { answers[0].reject(new Error('no answer')); });
    await waitFor(() => expect(view.result.current.error).not.toBeNull());
    expect(await cards(view.result.current.shownDraftIds)).toHaveLength(0);
    expect(view.result.current.appliedDraftIds).toEqual([]);
    act(() => view.result.current.clear());
    expect(await cards(view.result.current.shownDraftIds)).toHaveLength(1);
  });

  it('are kept and offered as unfinished when the field is closed', async () => {
    const { view, callbacks } = mount();
    act(() => view.result.current.complete(take('one')));
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    await act(async () => { view.result.current.complete(take('two')); });
    view.unmount();
    await waitFor(async () => expect(await cards()).toHaveLength(1));
    await answer(0, 'One');
    await waitFor(async () => expect(await cards()).toHaveLength(2));
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(texts(callbacks)).toEqual([]);
  });

  it('keep the audio when the browser finishes it only after the field was left', async () => {
    const { view } = mount();
    const { complete } = view.result.current;
    view.unmount();
    await act(async () => { complete(take('one')); });
    await waitFor(async () => expect(await cards()).toHaveLength(1));
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('keep the first one when a new recording starts while the device is still storing it, and let it be discarded', async () => {
    const { view } = mount();
    const first = take('one');
    mockWriteError = new Error('storage is full');
    act(() => { view.result.current.complete(first); view.result.current.clear(); });
    await waitFor(() => expect(view.result.current.error).toEqual({ key: 'audio.draft.saveFailed' }));
    expect(view.result.current.failedAudio).toBe(first);
    await act(async () => { await view.result.current.discard(); });
    expect(view.result.current.error).toBeNull();
    expect(view.result.current.failedAudio).toBeNull();
  });

  it('wait behind one the device refused to keep, and a new recording does not throw it away', async () => {
    const { view, callbacks } = mount();
    mockWriteError = new Error('storage is full');
    const first = take('one');
    act(() => view.result.current.complete(first));
    await act(async () => { view.result.current.complete(take('two')); });
    await waitFor(() => expect(view.result.current.error).toEqual({ key: 'audio.draft.saveFailed' }));
    expect(view.result.current.failedAudio).toBe(first);
    act(() => view.result.current.clear()); // The recorder says so when a new recording starts.
    expect(view.result.current.failedAudio).toBe(first);
    expect(transcribe).not.toHaveBeenCalled();

    mockWriteError = null;
    act(() => view.result.current.retry());
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    await answer(0, 'One');
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
    await answer(1, 'Two');
    await waitFor(() => expect(texts(callbacks)).toEqual(['One', 'Two']));
  });
});
