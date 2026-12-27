import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import AddUpdateModal from '@/components/prayer/AddUpdateModal';
import { transcribeAudioWithRetry } from '@/utils/transcriptionRetryClient';

// BUG-20261226-two-tabs-same-prayer-recording: the take of one window is offered in another one as unfinished.
const mockRows = new Map<string, unknown>();
jest.mock('idb-keyval', () => ({
  createStore: jest.fn(() => ({})),
  get: jest.fn(async (id: string) => mockRows.get(id)),
  entries: jest.fn(async () => Array.from(mockRows.entries())),
  update: jest.fn(async (id: string, change: (old: unknown) => unknown) => { mockRows.set(id, change(mockRows.get(id))); }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'alice' }, loading: false }) }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub() }));
jest.mock('@/utils/transcriptionRetryClient', () => ({
  ...jest.requireActual('@/utils/transcriptionRetryClient'), transcribeAudioWithRetry: jest.fn(),
}));
jest.mock('@/components/FocusRecorderButton', () => ({
  FocusRecorderButton: ({ onRecordingComplete }: { onRecordingComplete: (blob: Blob) => void }) =>
    <button type="button" onClick={() => onRecordingComplete(new Blob(['voice'], { type: 'audio/webm' }))}>Record</button>,
}));

function openTab() {
  const saved = jest.fn(async () => undefined), closed = jest.fn();
  const container = document.body.appendChild(document.createElement('div'));
  const before = new Set(screen.queryAllByRole('dialog'));
  render(<AddUpdateModal prayerId="p1" onClose={closed} onSubmit={saved} />, { container });
  const dialog = screen.getAllByRole('dialog').find(candidate => !before.has(candidate))!;
  const tab = within(dialog);
  return { tab, saved, closed, save: () => fireEvent.click(tab.getByRole('button', { name: 'prayer.update.submit' })) };
}

beforeEach(() => {
  mockRows.clear();
  localStorage.clear();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
  jest.mocked(transcribeAudioWithRetry).mockReset().mockResolvedValue({ polishedText: 'We prayed together', originalText: '' } as never);
});

it('names the one recording in both saves, so the second one can find the first', async () => {
  const first = openTab();
  fireEvent.click(first.tab.getByRole('button', { name: 'Record' }));
  await waitFor(() => expect(first.tab.getByRole('textbox')).toHaveValue('We prayed together'));

  const second = openTab();
  fireEvent.click(await second.tab.findByRole('button', { name: 'audio.draft.resend' }));
  await waitFor(() => expect(second.tab.getByRole('textbox')).toHaveValue('We prayed together'));
  // Recognized once: the second window took the words kept with the recording.
  expect(transcribeAudioWithRetry).toHaveBeenCalledTimes(1);

  await act(async () => { first.save(); });
  await waitFor(() => expect(first.closed).toHaveBeenCalled());
  await act(async () => { second.save(); });
  await waitFor(() => expect(second.closed).toHaveBeenCalled());
  expect(first.saved.mock.calls).toEqual([['We prayed together', { recordingId: expect.any(String) }]]);
  expect(second.saved.mock.calls).toEqual(first.saved.mock.calls);
});

it('names no recording once the field was emptied and spoken anew, or holds two recordings', async () => {
  const words = (tab: ReturnType<typeof openTab>) => tab.tab.getByRole('textbox') as HTMLTextAreaElement;
  const record = async (tab: ReturnType<typeof openTab>, text: string) => {
    jest.mocked(transcribeAudioWithRetry).mockResolvedValueOnce({ polishedText: text, originalText: '' } as never);
    fireEvent.click(tab.tab.getByRole('button', { name: 'Record' }));
    await waitFor(() => expect(words(tab).value).toContain(text));
    await waitFor(() => expect(tab.tab.getByRole('button', { name: 'prayer.update.submit' })).toBeEnabled());
  };
  const form = openTab();
  await record(form, 'First');
  await record(form, 'Second');
  await act(async () => { form.save(); });
  expect(form.saved.mock.calls).toEqual([['First\n\nSecond']]);

  const again = openTab();
  await record(again, 'Third');
  const firstTake = [...mockRows.keys()].at(-1);
  fireEvent.change(words(again), { target: { value: '' } });
  await record(again, 'Fourth');
  await act(async () => { again.save(); });
  const [[text, options]] = again.saved.mock.calls as unknown as [string, { recordingId: string }][];
  expect(text).toBe('Fourth');
  expect(options.recordingId).not.toBe(firstTake);
});
