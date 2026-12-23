import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';
import { act, render, screen } from '@testing-library/react';
import React from 'react';

import { EngineConflictBanner } from '@/components/EngineConflictBanner';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { DataEngineProvider } from '@/data-engine/react.client';

import type { CommitRequest } from '@/data-engine/commits';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }));

const resource = { collection: 'studyNotes', id: 'waiting' };
const now = '2026-12-19T12:00:00.000Z';
const snapshot = { resource, value: { userId: 'owner', title: 'Opening', content: 'First', scriptureRefs: [], tags: [], type: 'note', isDraft: false,
  createdAt: now, updatedAt: now }, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };
const indexes = {
  'request-owner-state': (value: unknown) => {
    const row = value as Partial<CommitRequest>;
    return row.owner && row.state ? [row.owner, row.state] : undefined;
  },
};

const key = 'NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS';
const original = process.env[key];
afterEach(() => {
  if (original === undefined) delete process.env[key];
  else process.env[key] = original;
  jest.restoreAllMocks();
});

// BUG-20261219-long-note-queue-slow-after-reconnect
async function setup(indexed = true) {
  process.env[key] = 'studyNotes';
  const h = documentEngineHarness(snapshot, { storageIndexes: indexed ? indexes : undefined });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  const interval = jest.spyOn(window, 'setInterval');
  const pollMs = 60983;
  render(<DataEngineProvider><EngineConflictBanner pollMs={pollMs} /></DataEngineProvider>);
  await act(async () => {
    await settleEngine();
    h.engine.setOnline(false);
    const editor = await h.engine.openEditor(resource, editorIdentity('test-tab', resource, 'study-note', 'closed'));
    for (let i = 1; i <= 10; i++) {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft, content: 'Paragraph ' + i }, shown, { field: 'content', time: null });
      await editor.save();
      await settleEngine();
    }
    await editor.close({ flush: false });
    await settleEngine();
  });
  const poll = interval.mock.calls.find(([, delay]) => delay === pollMs)?.[0];
  if (typeof poll !== 'function') throw new Error('Missing notice timer');
  const before = await h.engine.readWorkspaceRecovery();
  expect(before.records[0].record.checkpoint.draft?.content).toBe('Paragraph 10');
  expect(await h.commits.list('owner')).toHaveLength(10);
  const scans: number[] = [];
  h.storage.onFullRead = (kind, mode, count) => {
    if (kind === 'request' && mode === 'readonly' && count) scans.push(count);
  };
  return { h, scans, check: async () => act(async () => { poll(); await settleEngine(); }) };
}

it('checks the workspace notice without reopening the complete queue of a closed note', async () => {
  const { check, scans } = await setup();
  for (let i = 0; i < 3; i++) await check();
  expect(screen.queryByText('dataSync.openToDecide')).not.toBeInTheDocument();
  expect(scans).toEqual([]);
});

it('keeps the full check on storage without a state index', async () => {
  const { check, scans } = await setup(false);
  await check();
  expect(scans).toEqual([10]);
});

it.each(['refused', 'conflict'] as const)('shows a %s answer from another tab on the very next poll', async state => {
  const { check, scans, h } = await setup();
  await check();
  expect(screen.queryByText('dataSync.openToDecide')).not.toBeInTheDocument();
  const other = createIndexedDbCommitStore();
  const [saved] = await other.list('owner');
  await other.compareAndSet(saved, { ...saved, state, result: state === 'refused'
    ? { kind: state, operationId: saved.id, code: 'invalid-document' }
    : { kind: state, operationId: saved.id, snapshot, conflicts: [] } });
  scans.length = 0;
  await check();
  expect(scans).toContain(10);
  expect((await h.engine.readWorkspaceRecovery()).records[0].answer).toBe(state);
  expect(screen.getByText(state === 'refused' ? 'dataSync.phase.refused' : 'freshness.conflictTitle')).toBeInTheDocument();
});
