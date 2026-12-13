import { act, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { DataDocumentProvider, DataEngineProvider } from '@/data-engine/react.client';
import { useCouncilDataDocument } from '@/hooks/useCouncilDataDocument';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'councils', id: 'council' };
const value = { userId: 'owner', title: 'Saved title', status: 'preparing', date: '2099-04-10', topics: [] };
const latest = 'Last words before leaving';

function setup() {
  const harness = documentEngineHarness({ resource, value, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(options => harness.createBrowser({ ...options,
    recoveryPresence: { held: async () => false, hold: () => () => undefined } }));
  let shown!: ReturnType<typeof useCouncilDataDocument>;
  function Council() {
    shown = useCouncilDataDocument(resource.id);
    return <>
      <h1>{shown.council?.title}</h1>
      <DataSyncStatus subject={shown.recoveryIdentity} status={shown.status} error={shown.error}
        errorWords={shown.errorWords} onRetry={shown.refresh} />
    </>;
  }
  const workspace = (open: boolean) => <DataEngineProvider>{open &&
    <DataDocumentProvider resource={resource} options={{ readOnlyCopy: true }}><Council /></DataDocumentProvider>
  }</DataEngineProvider>;
  const view = render(workspace(true));
  const go = async (open: boolean) => { view.rerender(workspace(open)); await act(settleEngine); };
  const type = (title: string) => shown.updateCouncil(resource.id, previous => ({ ...previous, title }), 'title');
  const refuse = async () => {
    await screen.findByText(value.title);
    harness.storage.writeFailureFor = key => Array.isArray(key) && key[0] === 'checkpoint';
    await act(async () => { await expect(type(latest)).rejects.toThrow('disk full'); await settleEngine(); });
    expect(shown.status?.phase).toBe('localFailure');
    expect(screen.getByRole('button', { name: 'dataSync.retry' })).toBeVisible();
  };
  return { harness, go, refuse, type, get shown() { return shown; } };
}

describe('returning to words refused by the device', () => {
  beforeEach(() => localStorage.clear());

  it('retires the original warning when a background retry has delivered this exact edit', async () => {
    const ui = setup();
    await ui.refuse();
    ui.harness.storage.writeFailureFor = undefined;
    await act(async () => { await ui.harness.engine.retry(resource); await settleEngine(); });
    await waitFor(() => expect(ui.shown.status?.phase).toBe('saved'), { timeout: 2200 });
    expect(ui.harness.server.value?.title).toBe(latest);
    expect(ui.shown.error).toBeNull();
    expect(ui.shown.errorWords).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'dataSync.retry' })).toBeNull();
  });

  it('shows the refused words read-only on return and delivers them once when retry succeeds', async () => {
    const ui = setup();
    await ui.refuse();
    await ui.go(false);
    await ui.go(true);
    expect(ui.shown.council?.title).toBe(latest);
    expect(ui.shown.readOnly).toBe(true);
    expect(ui.shown.confirmed).toBeNull();
    expect(ui.shown.error).toBe('dataSync.readOnly.pending');
    expect(ui.harness.engine.peekClosingDraft(resource, 'other-slot')).toBeNull();
    expect(ui.harness.engine.peekClosingDraft({ ...resource, id: 'other' }, 'default')).toBeNull();
    const otherLook = ui.harness.engine.peekClosingDraft(resource, 'default');
    if (otherLook) otherLook.title = 'A reader does not own a pending change';
    expect(screen.getByRole('button', { name: 'dataSync.retry' })).toBeVisible();
    await act(async () => { await expect(ui.type('Cannot replace the pending copy')).rejects.toMatchObject({ code: 'read-only' }); });
    expect(ui.harness.transport.send).not.toHaveBeenCalled();
    await act(async () => { await ui.shown.refresh(); await settleEngine(); });
    expect(ui.shown.council?.title).toBe(latest);
    expect(ui.shown.readOnly).toBe(true);
    ui.harness.storage.writeFailureFor = undefined;
    await act(async () => { await ui.shown.refresh(); await settleEngine(); });
    await waitFor(() => expect(ui.harness.server.value?.title).toBe(latest));
    expect(ui.harness.transport.send).toHaveBeenCalledTimes(1);
    expect(ui.shown.council?.title).toBe(latest);
    expect(ui.shown.readOnly).toBe(false);
    expect(ui.harness.engine.peekClosingDraft(resource, 'default')).toBeNull();
  });
});
