import { act, renderHook, waitFor } from '@testing-library/react';

import { useThoughtRecordings } from '@/hooks/useThoughtRecordings';
import { createAudioThought } from '@/services/thought.service';
import { UsageCapReachedError } from '@/services/usageLimits';
import { markConnectionFailure } from '@/utils/connectionFailure';
import { placeOfRecording } from '@/utils/recordedThoughtPlace';
import { claimRecordingDraftWork, deleteRecordingDraft, saveRecordingDraft } from '@/utils/recordingDraftStore';

import type { SermonOutline, Thought } from '@/models/models';
import type { RecordingDraft } from '@/utils/recordingDraftStore';

const mockRows = new Map<string, unknown>();
let mockOnline = true;
jest.mock('idb-keyval', () => ({
  createStore: jest.fn(() => ({})),
  get: jest.fn(async (id: string) => mockRows.get(id)),
  entries: jest.fn(async () => Array.from(mockRows.entries())),
  update: jest.fn(async (id: string, change: (old: unknown) => unknown) => { mockRows.set(id, change(mockRows.get(id))); }),
}));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'alice' }, loading: false }) }));
jest.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => mockOnline }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub({}) }));
jest.mock('@/services/thought.service', () => ({ createAudioThought: jest.fn() }));

const plan = (sections: Partial<SermonOutline>): SermonOutline => ({ introduction: [], main: [], conclusion: [], ...sections });
const outline = plan({ main: [{ id: 'faith', text: 'Faith', subPoints: [{ id: 'hope', text: 'Hope', position: 1 }] }] });
const take = (words: string) => new Blob([words], { type: 'audio/webm' });
const kept = () => Array.from(mockRows.values()).filter((row): row is RecordingDraft => Boolean(row && typeof row === 'object' && 'blob' in row));
const answers: { resolve: (thought: Thought) => void; reject: (error: unknown) => void }[] = [];
const create = jest.mocked(createAudioThought);
const onThought = jest.fn(async () => undefined);
const onElsewhere = jest.fn();
const onFailed = jest.fn();
type Props = { outline?: SermonOutline; paused?: boolean; sermonId?: string };
const mount = (initialProps: Props = {}) => renderHook((props: Props) => useThoughtRecordings({
  sermonId: 'sermon', outline, paused: false, onThought, onElsewhere, onFailed, ...props }), { initialProps });
const answer = (index: number, id: string) => act(async () => { answers[index].resolve({ id, text: id, tags: [], date: '2026-12-26' }); });
const fail = (index: number, error: unknown) => act(async () => { answers[index].reject(error); });
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

beforeEach(() => {
  mockRows.clear(); mockOnline = true; answers.length = 0;
  jest.clearAllMocks();
  create.mockImplementation(() => new Promise<Thought>((resolve, reject) => { answers.push({ resolve, reject }); }));
  let clock = 1_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock += 1_000); // Every recording has its own moment.
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
});

it('keeps one line for the page and the board: thoughts are stored one at a time, in the order they were spoken, each in its place', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  await act(async () => { view.result.current.enqueue(take('two'), { sectionId: 'main', pointId: 'faith', subPointId: 'hope' }); });
  await act(async () => { view.result.current.enqueue(take('three'), { sectionId: 'conclusion' }); });
  await waitFor(() => expect(view.result.current.takes.map(row => [row.state, row.thoughtPlace])).toEqual([
    ['waiting', { section: 'conclusion' }], ['waiting', { section: 'main', pointId: 'faith', subPointId: 'hope' }], ['working', { section: null }]]));
  expect(kept()).toHaveLength(3);
  expect(create).toHaveBeenCalledTimes(1);

  await answer(0, 'One');
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  await answer(1, 'Two');
  await waitFor(() => expect(create).toHaveBeenCalledTimes(3));
  await answer(2, 'Three');
  await waitFor(() => expect(view.result.current.takes).toEqual([]));

  expect(create.mock.calls.map(([, sermonId, , , pointId, subPointId, recording]) => [sermonId, pointId, subPointId, recording?.sectionId])).toEqual([
    ['sermon', undefined, undefined, undefined], ['sermon', 'faith', 'hope', 'main'], ['sermon', undefined, undefined, 'conclusion']]);
  expect(onThought.mock.calls).toEqual([
    [expect.objectContaining({ id: 'One' }), null], [expect.objectContaining({ id: 'Two' }), 'main'], [expect.objectContaining({ id: 'Three' }), 'conclusion']]);
  expect(kept()).toEqual([]);
  expect(onElsewhere).not.toHaveBeenCalled();
  expect(onFailed).not.toHaveBeenCalled();
});

it('takes a waiting recording along with its point carried to another section, and leaves it in the section when the point is deleted', async () => {
  mockOnline = false;
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one'), { sectionId: 'main', pointId: 'faith' }); });
  await waitFor(() => expect(view.result.current.takes.map(row => row.state)).toEqual(['offline']));
  view.rerender({ outline: plan({ conclusion: outline.main }) });
  expect(view.result.current.takes[0].thoughtPlace).toEqual({ section: 'conclusion', pointId: 'faith' });
  view.rerender({ outline: plan({}) });
  mockOnline = true;
  view.rerender({ outline: plan({}) });
  await waitFor(() => expect(create).toHaveBeenCalledWith(expect.any(Blob), 'sermon', 0, 3, undefined, undefined, { id: expect.any(String), sectionId: 'main' }));
});

it('finds a sub-point under the point it was carried to', () => {
  const carried = plan({ main: [{ id: 'faith', text: 'Faith' }], conclusion: [{ id: 'love', text: 'Love', subPoints: [{ id: 'hope', text: 'Hope', position: 1 }] }] });
  expect(placeOfRecording({ sectionId: 'main', pointId: 'faith', subPointId: 'hope' }, carried))
    .toEqual({ section: 'conclusion', pointId: 'love', subPointId: 'hope' });
});

it('goes on on the other page with what a page left, and asks that page to read the finished thought', async () => {
  const board = mount();
  await act(async () => { board.result.current.enqueue(take('one'), { sectionId: 'main' }); });
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  await act(async () => { board.result.current.enqueue(take('two'), { sectionId: 'main' }); });
  board.unmount();

  const page = mount();
  await waitFor(() => expect(page.result.current.takes.map(row => row.state)).toEqual(['waiting', 'working']));
  expect(create).toHaveBeenCalledTimes(1);
  await answer(0, 'One'); // The upload of the left board ends after it is gone.
  await waitFor(() => expect(onElsewhere).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  await answer(1, 'Two');
  await waitFor(() => expect(kept()).toEqual([]));
  expect(onThought).toHaveBeenCalledTimes(1);
});

it('gives a failed recording to the person, goes on with the next one, and sends the failed one again under the same identity', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  await act(async () => { view.result.current.enqueue(take('two')); });
  await fail(0, new Error('HTTP 500'));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  expect(onFailed).toHaveBeenCalledWith({ key: 'errors.audioProcessing' });
  await answer(1, 'Two');
  await waitFor(() => expect(kept()).toHaveLength(1));
  expect(view.result.current.isUnfinished(kept()[0])).toBe(true);

  await act(async () => { await view.result.current.requeue(kept()[0]); });
  await waitFor(() => expect(create).toHaveBeenCalledTimes(3));
  expect(create.mock.calls[2][6]).toEqual(create.mock.calls[0][6]);
  await answer(2, 'One');
  await waitFor(() => expect(kept()).toEqual([]));
});

it('waits for the connection in silence, and says plainly that the allowance is spent', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  mockOnline = false;
  const unreached = new TypeError('Failed to fetch'); markConnectionFailure(unreached);
  await fail(0, unreached);
  await waitFor(() => expect(view.result.current.takes.map(row => row.state)).toEqual(['offline']));
  expect(onFailed).not.toHaveBeenCalled();
  mockOnline = true;
  view.rerender({});
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  await fail(1, new UsageCapReachedError('transcription', 10, 10, 10, 'tomorrow'));
  await waitFor(() => expect(onFailed).toHaveBeenCalledWith({ key: 'audio.limitReached' }));
  expect(kept()).toHaveLength(1);
});

it('starts nothing before the plan is known, and never touches another sermon or an earlier unfinished recording', async () => {
  await saveRecordingDraft({ id: 'old', ownerId: 'alice', context: 'sermon', contextId: 'sermon', blob: take('old'), mimeType: 'audio/webm' });
  await saveRecordingDraft({ id: 'foreign', ownerId: 'alice', context: 'outline', contextId: JSON.stringify(['other', 'main']), blob: take('foreign'), mimeType: 'audio/webm', queued: true });
  const view = mount({ paused: true, outline: undefined });
  await act(async () => { view.result.current.enqueue(take('one')); });
  await settle();
  expect(create).not.toHaveBeenCalled();
  expect(view.result.current.takes).toHaveLength(1);
  view.rerender({});
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  await answer(0, 'One');
  await waitFor(() => expect(kept().map(row => row.id).sort()).toEqual(['foreign', 'old']));
  await settle();
  expect(create).toHaveBeenCalledTimes(1);
});

it('says a failure only on the sermon it was dictated in', async () => {
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('one')); });
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  view.rerender({ sermonId: 'other' });
  await fail(0, new Error('HTTP 500'));
  await settle();
  expect(onFailed).not.toHaveBeenCalled();
  expect(kept()).toHaveLength(1);
});

it('lets a background tab wait with its own recording for an earlier one of another tab', async () => {
  await saveRecordingDraft({ id: 'earlier', ownerId: 'alice', context: 'sermon', contextId: 'sermon', blob: take('earlier'), mimeType: 'audio/webm', queued: true });
  const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const view = mount();
  await act(async () => { view.result.current.enqueue(take('later')); });
  await settle();
  expect(create).not.toHaveBeenCalled();
  visibility.mockReturnValue('visible');
  view.rerender({});
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(create.mock.calls[0][6]).toEqual({ id: 'earlier' });
  visibility.mockRestore();
});

it('does not send a recording another tab is working on', async () => {
  await saveRecordingDraft({ id: 'busy', ownerId: 'alice', context: 'sermon', contextId: 'sermon', blob: take('busy'), mimeType: 'audio/webm', queued: true });
  const release = await claimRecordingDraftWork('busy');
  const view = mount();
  await waitFor(() => expect(view.result.current.takes.map(row => row.state)).toEqual(['working']));
  expect(create).not.toHaveBeenCalled();
  await act(async () => { await deleteRecordingDraft('busy', 'alice'); await release?.(); });
  await waitFor(() => expect(onElsewhere).toHaveBeenCalledTimes(1));
  expect(create).not.toHaveBeenCalled();
});
