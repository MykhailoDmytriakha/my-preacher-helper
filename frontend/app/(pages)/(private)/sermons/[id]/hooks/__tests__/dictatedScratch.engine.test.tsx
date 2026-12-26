import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';

import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataDocumentProvider, DataEngineProvider } from '@/data-engine/react.client';

import { documentEngineHarness, settleEngine } from '../../../../../../../test-utils/documentEngineHarness';
import { useScratchDataDocument } from '../useScratchDataDocument';
import { SERMON_WORKSPACE_SLOT } from '../useSermonCoreDataDocument';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 's1' };
const old = { id: 'older', text: 'Earlier words', createdAt: '2026-07-20T20:00:00Z' };

function device() {
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Sermon', scratch: [old] } });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  return harness;
}

function mount() {
  return renderHook(() => useScratchDataDocument(resource.id), {
    wrapper: ({ children }) => (
      <DataEngineProvider>
        <DataDocumentProvider resource={resource} options={{ slot: SERMON_WORKSPACE_SLOT, readOnlyCopy: true }}>
          {children}
        </DataDocumentProvider>
      </DataEngineProvider>
    ),
  });
}

beforeEach(() => { process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons'; });
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

it.each(['online', 'offline'])('delivers one dictated sketch after an immediate reload before autosave (%s)', async connection => {
  const harness = device();
  const first = mount();
  await waitFor(() => expect(first.result.current.notes).toEqual([old]));
  if (connection === 'offline') await act(async () => { harness.engine.setOnline(false); await settleEngine(); });
  await act(async () => {
    await expect(first.result.current.addRecordedScratchNote('  A voice note  ', 'recording-1')).resolves.toMatchObject({
      id: 'audio:recording-1', text: 'A voice note',
    });
  });
  const spoken = first.result.current.notes[0];
  if (connection === 'offline') {
    expect(harness.transport.send).not.toHaveBeenCalled();
    expect(await harness.commits.list('owner')).toHaveLength(1);
  }
  first.unmount();
  const next = mount();
  await waitFor(() => expect(next.result.current.loading).toBe(false));
  await act(settleEngine);
  expect(harness.server.value?.scratch).toEqual([spoken, old]);
  expect(next.result.current.notes).toEqual([spoken, old]);
  const corrected = { ...spoken, text: 'Edited on the phone' };
  await act(async () => { await harness.remote({ scratch: [corrected, old] }); });
  await act(async () => {
    await expect(next.result.current.addRecordedScratchNote('Second transcription', 'recording-1')).resolves.toEqual(corrected);
    await settleEngine();
  });
  expect(next.result.current.notes).toEqual([corrected, old]);
  expect(harness.server.value?.scratch).toEqual([corrected, old]);
  expect(await harness.engine.listRecoveryChoices(resource)).toHaveLength(0);
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
});

it('keeps the recording retryable if queueing the note fails, then sends the original words once', async () => {
  const harness = device();
  const page = mount();
  await waitFor(() => expect(page.result.current.notes).toEqual([old]));
  const blocked = jest.spyOn(harness.commits, 'createWithCheckpoint').mockRejectedValueOnce(new Error('temporary capture failure'));
  await act(async () => {
    await expect(page.result.current.addRecordedScratchNote('First transcription', 'recording-1')).rejects.toThrow();
    await settleEngine();
  });
  expect(blocked).toHaveBeenCalled();
  expect(harness.transport.send).not.toHaveBeenCalled();
  const spoken = page.result.current.notes[0];
  expect(spoken).toMatchObject({ id: 'audio:recording-1', text: 'First transcription' });
  await act(async () => {
    await expect(page.result.current.addRecordedScratchNote('Different retry words', 'recording-1')).resolves.toEqual(spoken);
    await settleEngine();
  });
  expect(harness.server.value?.scratch).toEqual([spoken, old]);
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
});

it('puts a recording recognized late below the notes spoken after it', async () => {
  const harness = device();
  const page = mount();
  await waitFor(() => expect(page.result.current.notes).toEqual([old]));
  const at = Date.parse('2026-07-21T10:00:00Z');
  await act(async () => { await page.result.current.addRecordedScratchNote('Spoken second', 'second', at + 60_000); await settleEngine(); });
  await act(async () => { await page.result.current.addRecordedScratchNote('Spoken first', 'first', at); await settleEngine(); });
  const order = ['Spoken second', 'Spoken first', old.text];
  expect(page.result.current.notes.map(note => note.text)).toEqual(order);
  expect((harness.server.value?.scratch as { text: string }[]).map(note => note.text)).toEqual(order);
});
