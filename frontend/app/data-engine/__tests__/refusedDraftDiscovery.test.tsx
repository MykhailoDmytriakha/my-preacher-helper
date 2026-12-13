import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import { StudyNoteSessionFeedback } from '@/(pages)/(private)/studies/[id]/StudyNoteSessionFeedback';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider, useDataDocument } from '@/data-engine/react.client';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'interrupted' };
const value = { userId: 'owner', title: 'Original title', content: 'Original words', tags: [], scriptureRefs: [], isDraft: false,
  createdAt: '2026-10-21', updatedAt: '2026-10-21' };
const latest = 'My last title';
const presence = { held: async () => false, hold: () => () => undefined };

function Note() {
  const document = useDataDocument(resource, { slot: 'study-note' });
  return <>
    <h1>{String(document.data?.title ?? '')}</h1>
    <StudyNoteSessionFeedback document={document} onRecover={() => undefined} />
  </>;
}

it('can retry opening the reserved words after a restart without sending or accepting them', async () => {
  localStorage.clear();
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value });
  const old = harness.createBrowser({ recoveryPresence: presence });
  old.engine.setOwner('owner');
  const editor = await old.engine.openEditor(resource, old.editorId(resource, 'study-note'));
  harness.storage.writeFailureFor = key => Array.isArray(key) && key[0] === 'checkpoint';
  await expect(editor.edit({ ...value, title: latest }, editor.getState().checkpoint)).rejects.toThrow('disk full');
  old.dispose(); await settleEngine();
  const backups = () => Object.keys(localStorage).filter(key => key.includes('checkpoint-reserve'));
  expect(backups()).toHaveLength(1);
  jest.mocked(createBrowserDataEngine).mockImplementation(options => harness.createBrowser({ ...options, recoveryPresence: presence }));
  render(<DataEngineProvider><Note /></DataEngineProvider>);
  await screen.findByText(value.title);
  await act(settleEngine);
  expect(await screen.findByRole('alert')).toHaveTextContent('dataSync.failure.reserveWaiting');
  const retry = () => screen.getByRole('button', { name: 'dataSync.retryDrafts' });
  fireEvent.click(retry());
  await act(settleEngine);
  expect(backups()).toHaveLength(1);
  expect(retry()).toBeEnabled();
  harness.storage.writeFailureFor = undefined;
  fireEvent.click(retry());
  await waitFor(() => expect(screen.getByRole('option', { name: latest })).toBeVisible());
  expect(screen.getAllByRole('option', { name: latest })).toHaveLength(1);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(backups()).toHaveLength(0);
  expect(screen.getByRole('heading')).toHaveTextContent(value.title);
  expect(harness.transport.send).not.toHaveBeenCalled();
});
