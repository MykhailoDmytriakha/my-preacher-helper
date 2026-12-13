import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';

import { useSermonCoreDataDocument } from '@/(pages)/(private)/sermons/[id]/hooks/useSermonCoreDataDocument';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataDocumentProvider, DataEngineProvider } from '@/data-engine/react.client';

import { documentEngineHarness, settleEngine } from '../../../test-utils/documentEngineHarness';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 'sermon-1' };
const stored = { userId: 'owner', title: 'Original', verse: 'John 1', date: '2026-10-01', thoughts: [] };
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <DataEngineProvider><DataDocumentProvider resource={resource}>{children}</DataDocumentProvider></DataEngineProvider>
);

describe('sermon title saved offline, page reopened, saved again', () => {
  beforeEach(() => { process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons'; });
  afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });
  it('offers nothing in the header panel at any step of a title saved twice offline', async () => {
    const harness = documentEngineHarness({ resource, value: stored, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
    const offline = true;
    jest.mocked(createBrowserDataEngine).mockImplementation(options => { const browser = harness.createBrowser(options); if (offline) browser.engine.setOnline(false); return browser; });
    const choices = (view: { result: { current: ReturnType<typeof useSermonCoreDataDocument> } }) =>
      (view.result.current.headerRecovery?.recoveryChoices ?? []).map(c => ({ title: c.title, preview: c.preview }));
    const save = async (view: any, title: string) => {
      await waitFor(() => expect(view.result.current.titleForm.recoveryReady).toBe(true));
      await act(async () => { await view.result.current.titleBinding.begin(); });
      await act(async () => { await view.result.current.titleBinding.save(title); await settleEngine(); await settleEngine(); });
    };
    let view = renderHook(() => useSermonCoreDataDocument('sermon-1'), { wrapper });
    await waitFor(() => expect(view.result.current.titleBinding.value).toBe('Original'));
    await save(view, 'Title one');
    expect({ shown: view.result.current.titleBinding.value, phase: view.result.current.status?.phase, choices: choices(view) }).toEqual({ shown: 'Title one', phase: 'queued', choices: [] });
    view.unmount();
    await act(async () => { await settleEngine(); });
    view = renderHook(() => useSermonCoreDataDocument('sermon-1'), { wrapper });
    await waitFor(() => expect(view.result.current.titleBinding.value).toBe('Title one'));
    await act(async () => { await settleEngine(); await settleEngine(); });
    expect({ shown: view.result.current.titleBinding.value, phase: view.result.current.status?.phase, choices: choices(view) }).toEqual({ shown: 'Title one', phase: 'queued', choices: [] });
    await save(view, 'Title two');
    await act(async () => { await settleEngine(); await settleEngine(); });
    expect({ shown: view.result.current.titleBinding.value, phase: view.result.current.status?.phase, choices: choices(view) }).toEqual({ shown: 'Title two', phase: 'queued', choices: [] });
    await act(async () => { harness.engine.setOnline(true); await settleEngine(); await settleEngine(); });
    await act(async () => { await settleEngine(); await settleEngine(); });
    expect({ server: harness.server.value?.title, shown: view.result.current.titleBinding.value, phase: view.result.current.status?.phase, choices: choices(view) })
      .toEqual({ server: 'Title two', shown: 'Title two', phase: 'saved', choices: [] });
  });
});
