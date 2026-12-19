import { relationRebaseHarness } from '@test-utils/relationRebaseHarness';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React, { useEffect } from 'react';

import { EngineConflictBanner } from '@/components/EngineConflictBanner';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider, isOneShotRecord, useDataDocument, useDocumentActions } from '@/data-engine/react.client';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';
import { deferred } from '@test-utils/deferred';
import { knownRefusalCodes, refusalKey } from '@/utils/actionFailureMessage';

import type { DocumentData } from '@/data-engine/types';
import type { CommitRequest } from '@/data-engine/commits';
import type { ManagedEditor } from '@/data-engine/engine';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
let mockPathname = '/dashboard';
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname }));

const ON_ENGINE = 'NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS';
const resource = { collection: 'studyNotes', id: 'note-1' };
const stored = { userId: 'owner', title: 'Grace', content: 'Opening text', scriptureRefs: [], tags: [], isDraft: true, type: 'note',
  createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' };
const confirmTextAction = async (label: string, confirmation = 'common.discardText.confirm') => {
  fireEvent.click(screen.getByText(label));
  await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: confirmation }));
    for (let index = 0; index < 20; index += 1) await Promise.resolve();
  });
  await act(async () => { await settleEngine(); await settleEngine(); });
};
const confirmDeleteAction = async (label: string) => {
  fireEvent.click(screen.getByText(label));
  await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'common.delete' }));
    for (let index = 0; index < 20; index += 1) await Promise.resolve();
  });
  await act(async () => { await settleEngine(); await settleEngine(); });
};
const waitForRemoteCandidate = async (harness: ReturnType<typeof documentEngineHarness>, content: string) => {
  await waitFor(async () => {
    const records = await harness.engine.listRecoverable();
    expect(records.some(({ record }) => record.checkpoint.remoteCandidate?.value?.content === content)).toBe(true);
  });
  // Let the banner's polling read publish the checkpoint just observed in the harness.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
};

let actions: ReturnType<typeof useDocumentActions> | null = null;
function Actions() { const current = useDocumentActions(); useEffect(() => { actions = current; }); return null; }

function setup(pollMs = 50) {
  const harness = documentEngineHarness({ resource, value: stored, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={pollMs} /></DataEngineProvider>);
  return harness;
}

// BUG-20261214-prayer-status-return-beside-title, through the notice and its buttons: the question is about the first step alone.
const steps: { collection: string; opening: DocumentData; asked: string; later: Record<string, string> }[] = [
  { collection: 'prayerRequests', opening: { userId: 'owner', title: 'Opening', status: 'active', updates: [] }, asked: 'title', later: { status: 'not_answered' } },
  { collection: 'groups', opening: { userId: 'owner', title: 'Opening', description: 'About', status: 'draft', templates: [], flow: [], meetingDates: [] }, asked: 'title', later: { description: 'Written after it' } },
  { collection: 'studyNotes', opening: { userId: 'owner', title: 'Name', content: 'Opening', tags: [], scriptureRefs: [], isDraft: false }, asked: 'content', later: { title: 'Named after it' } },
];
it.each(steps.flatMap(step => (['mine', 'theirs'] as const).map(choice => ({ ...step, choice }))))(
  'asks about the first of two steps in $collection and keeps the second one ($choice)', async ({ collection, opening, asked, later, choice }) => {
    actions = null;
    const target = { collection, id: 'line-1' };
    const h = documentEngineHarness({ resource: target, value: opening, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
    jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    const send = jest.mocked(h.transport.send), deliver = send.getMockImplementation()!;
    send.mockImplementation(async () => { throw Object.assign(new TypeError('Failed to fetch'), { code: 'unavailable' }); });
    for (const patch of [{ [asked]: 'Mine' }, later]) await act(async () => { await actions!.commit(target, current => ({ ...current!, ...patch })); await settleEngine(); });
    h.silentRemote({ [asked]: 'Theirs' });
    send.mockImplementation(deliver);
    await act(async () => { await h.engine.retry(target); await settleEngine(); await settleEngine(); });
    const comparison = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
    expect(comparison).toHaveTextContent('Mine');
    expect(comparison).toHaveTextContent('Theirs');
    expect(comparison).not.toHaveTextContent(Object.values(later)[0]);
    if (choice === 'mine') await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'dataSync.useLocalVersion' })); await settleEngine(); });
    else await confirmTextAction('dataSync.useStoredVersion', 'dataSync.confirmStoredField.confirm');
    await waitFor(async () => { await settleEngine(); expect(h.server.value).toMatchObject({ [asked]: choice === 'mine' ? 'Mine' : 'Theirs', ...later }); });
    await waitFor(() => expect(comparison).not.toBeInTheDocument());
    expect(await h.engine.listRecoverable(target)).toEqual([]);
  });

// The story found in Chrome: the prayer is marked three times after its title, and the other device changed the title and the mark.
it.each(['mine', 'theirs'] as const)('answers the title of a prayer marked again and again, and the last mark stays (%s)', async choice => {
  actions = null;
  const target = { collection: 'prayerRequests', id: 'marked-again' };
  const h = documentEngineHarness({ resource: target, value: { userId: 'owner', title: 'Opening', status: 'active', updates: [] }, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
  await waitFor(() => expect(actions?.ready).toBe(true));
  const send = jest.mocked(h.transport.send), deliver = send.getMockImplementation()!;
  send.mockImplementation(async () => { throw Object.assign(new TypeError('Failed to fetch'), { code: 'unavailable' }); });
  const day = '2026-12-18T12:00:00.000Z';
  const made: Record<string, string>[] = [{ title: 'Mine' }, { status: 'answered', answeredAt: day }, { status: 'not_answered' }, { status: 'answered', answeredAt: day }];
  for (const patch of made) {
    await act(async () => { await actions!.commit(target, current => ({ ...current!, ...patch })); await settleEngine(); });
  }
  h.silentRemote({ title: 'Theirs', status: 'not_answered' });
  // The harness merges without the times of the actions. The real server puts a later mark over an earlier one.
  send.mockImplementation(command => deliver(command.kind !== 'update' ? command : { ...command, changes: command.changes.map(change => {
    const [field] = change.path, stored = h.server.value?.[field];
    return field === 'status' || field === 'answeredAt' ? { ...change, before: stored === undefined ? { exists: false } : { exists: true, value: stored } } : change;
  }) }));
  await act(async () => { await h.engine.retry(target); await settleEngine(); await settleEngine(); });
  const comparison = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(comparison).toHaveTextContent('Mine');
  expect(comparison).not.toHaveTextContent(/answered/i);
  if (choice === 'mine') await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'dataSync.useLocalVersion' })); await settleEngine(); });
  else await confirmTextAction('dataSync.useStoredVersion', 'dataSync.confirmStoredField.confirm');
  await waitFor(async () => { await settleEngine(); expect(h.server.value).toMatchObject({ title: choice === 'mine' ? 'Mine' : 'Theirs', status: 'answered' }); });
  await waitFor(() => expect(comparison).not.toBeInTheDocument());
  expect(await h.engine.listRecoverable(target)).toEqual([]);
});

it.each([['#54A0FF', '#54A0FF'], ['', 'settings.tagColorHistory.notSet']])(
  'compares both exact colors when one recolor needs a decision (%s)', async (storedColor, displayed) => {
  process.env[ON_ENGINE] = 'tags';
  actions = null;
  const tag = { collection: 'tags', id: 'tag-1' };
  const h = documentEngineHarness({ resource: tag,
    value: { userId: 'owner', name: 'Hope', color: '#808E9B', required: false },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  try {
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    h.silentRemote({ color: storedColor });
    await act(async () => {
      await actions!.commit(tag, current => ({ ...current!, color: '#FF6B6B' }));
      await settleEngine();
    });
    await screen.findByText('freshness.conflictTitle');
    expect(screen.getByRole('region', { name: 'dataSync.versionComparison' })).toBeInTheDocument();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('#FF6B6B');
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent(displayed);
    await confirmTextAction('dataSync.useStoredVersion', 'dataSync.confirmStoredField.confirm');
    expect(h.server.value).toMatchObject({ name: 'Hope', color: storedColor, required: false });
  } finally {
    delete process.env[ON_ENGINE];
  }
});

it.each([false, true])('uses the current tag color as the basis for an explicit recolor (new color while reviewing: %s)', async changed => {
  process.env[ON_ENGINE] = 'tags';
  actions = null;
  const tag = { collection: 'tags', id: 'tag-return' };
  const opening = '#808E9B', offered = '#FF6B6B', newest = '#54A0FF';
  const name = 'Keep the tag name';
  const h = documentEngineHarness({ resource: tag, value: { userId: 'owner', name, color: opening, required: false },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  try {
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    h.silentRemote({ color: newest });
    h.silentRemote({ color: opening, name: 'New tag name' });
    const field = (color: string) => ({ exists: true, value: color });
    jest.mocked(h.transport.send).mockImplementationOnce(async command => ({
      kind: 'conflict', operationId: command.operationId, snapshot: h.server,
      conflicts: [{ path: ['color'], base: field(opening), mine: field(offered), theirs: field(opening) }],
    }));
    await act(async () => {
      await actions!.commit(tag, current => ({ ...current!, color: offered }));
      await settleEngine();
    });
    await screen.findByRole('region', { name: 'dataSync.versionComparison' });
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent(offered);
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent(opening);
    if (changed) {
      h.silentRemote({ color: newest });
      fireEvent.click(screen.getByRole('button', { name: 'dataSync.useLocalVersion' }));
      await waitFor(() => expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent(newest));
      expect(h.transport.send).toHaveBeenCalledTimes(1);
    }
    await waitFor(() => expect(screen.getByRole('button', { name: 'dataSync.useLocalVersion' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'dataSync.useLocalVersion' }));
    await waitFor(() => expect(h.server.value).toMatchObject({ color: offered, name: 'New tag name' }));
    expect(h.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({
      tagColorAction: { observedRevision: changed ? 4 : 3, time: null },
      changes: [{ path: ['color'], before: field(changed ? newest : opening), after: field(offered) }],
    }));
  } finally { delete process.env[ON_ENGINE]; }
});

it.each([
  { side: 'mine', ordering: 'none' }, { side: 'stored', ordering: 'none' },
  { side: 'mine', ordering: 'settled' }, { side: 'stored', ordering: 'settled' },
  { side: 'mine', ordering: 'queued' }, { side: 'stored', ordering: 'queued' },
  { side: 'mine', ordering: 'return' }, { side: 'stored', ordering: 'return' },
  { side: 'mine', ordering: 'overlap' }, { side: 'stored', ordering: 'overlap' },
  { side: 'mine', ordering: 'moved-title' }, { side: 'stored', ordering: 'moved-title' },
  { side: 'mine', ordering: 'tag' }, { side: 'stored', ordering: 'tag' },
])('reviews a restored prayer title and keeps a separate description ($side, $ordering)', async ({ side, ordering }) => {
  process.env[ON_ENGINE] = 'prayerRequests';
  actions = null;
  const prayer = { collection: 'prayerRequests', id: 'prayer-title-restore' };
  const value = { userId: 'owner', title: 'Restored prayer', description: 'Opening description', status: 'active',
    updates: [{ id: 'answer-1', text: 'Keep this update', createdAt: '2026-11-20T00:00:00.000Z' }] };
  const localTitle = 'Phone prayer';
  const newStoredTitle = 'The title changed again';
  const tag = 'An older tag';
  const localDescription = 'An independent change to the description';
  const remoteDescription = 'Description written on the desktop';
  const serverOrder = ordering === 'settled' || ordering === 'queued';
  const originalTime = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_035 };
  const h = documentEngineHarness({ resource: prayer, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  const field = (words: string) => ({ exists: true, value: words });
  try {
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    h.silentRemote({ title: 'Intermediate title', ...(serverOrder && { description: remoteDescription }) });
    h.silentRemote({ title: value.title });
    const send = jest.mocked(h.transport.send);
    const updateTransport = send.getMockImplementation()!;
    send.mockImplementationOnce(async command => ({ kind: 'conflict', operationId: command.operationId, snapshot: h.server,
      conflicts: [{ path: ['title'], base: field(value.title), mine: field(localTitle), theirs: field(value.title) },
        ...(serverOrder ? [{ path: ['description'], code: 'prayer-text-' + ordering, base: field(value.description),
          mine: field(localDescription), theirs: field(remoteDescription) }] : [])],
    }));
    // This transport implements plain merges. Reproduce the server's known later description decision.
    if (ordering === 'queued') send.mockImplementationOnce(command => {
      if (command.kind !== 'update') throw new Error('Expected the replacement prayer update');
      expect(command.prayerTextActions?.description).toMatchObject({ observedRevision: 1, time: originalTime });
      return updateTransport({ ...command, changes: command.changes.map(change => change.path[0] === 'description'
        ? { ...change, before: field(remoteDescription) } : change) });
    });
    const membership = { tag, before: false, after: true, time: originalTime, generation: 'g1', revision: 1 };
    if (ordering === 'tag') send.mockImplementationOnce(command => {
      if (command.kind !== 'update') throw new Error('Expected the replacement prayer update');
      expect(command.tagMembershipActions).toMatchObject([{ tag, before: false, after: true, observedRevision: 1, time: originalTime }]);
      return updateTransport({ ...command, changes: command.changes.filter(change => change.path[0] !== 'tags') });
    });
    await act(async () => {
      await actions!.commit(prayer, current => ({ ...current!, title: localTitle, description: localDescription,
        ...(ordering === 'tag' && { tags: [tag] }) }), {
        kind: 'prayer-text', ...(ordering === 'tag' && { tagMembership: [membership] }), text: { time: originalTime, openings: {
          description: { generation: 'g1', revision: 1, value: field(value.description) },
        } },
      });
      await settleEngine();
    });
    expect(await screen.findByRole('region', { name: 'dataSync.versionComparison' })).toBeInTheDocument();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent(localTitle);
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent(value.title);
    if (ordering === 'return') {
      await act(async () => {
        h.silentRemote({ description: remoteDescription });
        await h.remote({ description: value.description });
      });
    }
    const choose = async () => {
      const confirmation = screen.queryAllByLabelText('dataSync.storedVersion').length > 1
        ? 'dataSync.confirmStoredFields.confirm' : 'dataSync.confirmStoredField.confirm';
      if (side === 'stored') await confirmTextAction('dataSync.useStoredVersion', confirmation);
      else fireEvent.click(screen.getByRole('button', { name: 'dataSync.useLocalVersion' }));
    };
    const storedTitle = ordering === 'moved-title' ? newStoredTitle : value.title;
    if (ordering === 'overlap' || ordering === 'moved-title') {
      h.silentRemote(ordering === 'overlap' ? { description: remoteDescription } : { title: storedTitle });
      await choose();
      const names = ordering === 'overlap' ? [storedTitle, remoteDescription] : [storedTitle];
      await waitFor(() => expect(screen.getAllByLabelText('dataSync.storedVersion').map(element => element.textContent)).toEqual(names));
      expect(send).toHaveBeenCalledTimes(1);
    }

    await choose();
    const useRemoteDescription = ordering === 'settled' || (ordering === 'overlap' && side === 'stored');
    await waitFor(() => expect(h.server.value).toMatchObject({ title: side === 'mine' ? localTitle : storedTitle,
      description: useRemoteDescription ? remoteDescription : localDescription, updates: value.updates }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'dataSync.versionComparison' })).not.toBeInTheDocument());
    const replacement = jest.mocked(h.transport.send).mock.calls.at(-1)?.[0];
    if (side === 'mine') expect(replacement).toMatchObject({ prayerTitleAction: {
      before: storedTitle, after: localTitle, observedRevision: ['overlap', 'moved-title'].includes(ordering) ? 4 : ordering === 'return' ? 5 : 3, time: null,
    } });
    if (ordering === 'tag') expect(h.server.value?.tags).toBeUndefined();
    if (ordering !== 'settled' && ordering !== 'overlap') expect(replacement).toMatchObject({
      prayerTextActions: { description: { observedRevision: 1, time: originalTime } },
    });
  } finally { delete process.env[ON_ENGINE]; }
});

it.each(['mine', 'stored'] as const)('compares the restored prayer status and answer date, then uses %s', async side => {
  actions = null;
  const prayer = { collection: 'prayerRequests', id: 'prayer-status-return' };
  const date = '2026-11-20T14:40:00.000Z';
  const original = { userId: 'owner', title: 'Restored prayer', status: 'active', answerText: 'Opening answer', updates: [] };
  const h = documentEngineHarness({ resource: prayer, value: original, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
  await waitFor(() => expect(actions?.ready).toBe(true));
  h.silentRemote({ status: 'not_answered' });
  h.silentRemote({ status: 'active' });
  const send = jest.mocked(h.transport.send);
  const present = (value: string) => ({ exists: true, value });
  const absent = { exists: false };
  send.mockImplementationOnce(async command => ({ kind: 'conflict', operationId: command.operationId, snapshot: h.server, conflicts: [
    { path: ['status'], code: 'prayer-status-review', base: present('active'), mine: present('answered'), theirs: present('active') },
    { path: ['answeredAt'], code: 'prayer-status-review', base: absent, mine: present(date), theirs: absent },
  ] }));
  await act(async () => {
    await actions!.commit(prayer, current => ({ ...current!, status: 'answered', answeredAt: date, answerText: 'New answer words' }));
    await settleEngine();
  });
  await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(screen.getAllByLabelText('dataSync.yourVersion')[0]).toHaveTextContent('prayer.status.answered');
  expect(screen.getAllByLabelText('dataSync.storedVersion').map(element => element.textContent)).toEqual(['prayer.status.active', 'prayer.history.notSet']);
  if (side === 'stored') await confirmTextAction('dataSync.useStoredVersion', 'dataSync.confirmStoredFields.confirm');
  else fireEvent.click(screen.getByRole('button', { name: 'dataSync.useLocalVersion' }));
  await waitFor(() => expect(h.server.value).toMatchObject({ status: side === 'mine' ? 'answered' : 'active', answerText: 'New answer words' }));
  expect(h.server.value?.answeredAt).toBe(side === 'mine' ? date : undefined);
  const replacement = send.mock.calls.at(-1)?.[0];
  if (side === 'mine') expect(replacement).toMatchObject({
    prayerStatusAction: { before: 'active', after: 'answered', observedRevision: 3, reviewed: true },
    prayerAnsweredAtAction: { observedRevision: 3, reviewed: true },
  });
  else expect(replacement?.kind === 'update' && replacement.changes.map(change => change.path)).toEqual([['answerText']]);
});

it.each(['settled', 'queued'] as const)('preserves the %s original answer and date when only prayer status needs a choice', async order => {
  actions = null;
  const resource = { collection: 'prayerRequests', id: 'prayer-status-order' };
  const firstDate = '2026-11-18T14:40:00.000Z', deskDate = '2026-11-19T14:40:00.000Z', phoneDate = '2026-11-20T14:40:00.000Z';
  const firstWords = 'Opening answer', deskWords = 'Desk answer', phoneWords = 'Phone answer';
  const value = { userId: 'owner', title: 'Prayer with an answer', status: 'active', answeredAt: firstDate, answerText: firstWords };
  const h = documentEngineHarness({ resource, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
  await waitFor(() => expect(actions?.ready).toBe(true));
  h.silentRemote({ status: 'answered', answeredAt: deskDate, answerText: deskWords });
  h.silentRemote({ status: 'active' });
  const send = jest.mocked(h.transport.send), post = send.getMockImplementation()!;
  const field = (value: string) => ({ exists: true, value });
  const time = { earliestMs: 1_800_000_000_030, latestMs: 1_800_000_000_035 };
  send.mockImplementationOnce(async command => ({ kind: 'conflict', operationId: command.operationId, snapshot: h.server, conflicts: [
    { path: ['status'], code: 'prayer-status-review', base: field('active'), mine: field('answered'), theirs: field('active') },
    { path: ['answeredAt'], code: `prayer-status-${order}`, base: field(firstDate), mine: field(phoneDate), theirs: field(deskDate) },
    { path: ['answerText'], code: `prayer-text-${order}`, base: field(firstWords), mine: field(phoneWords), theirs: field(deskWords) },
  ] }));
  if (order === 'queued') send.mockImplementationOnce(command => {
    if (command.kind !== 'update') throw new Error('Expected the original answer and date');
    expect(command.prayerStatusAction).toBeUndefined();
    expect(command.prayerAnsweredAtAction).toEqual({ observedRevision: 1, time });
    expect(command.prayerTextActions?.answerText).toEqual({ observedRevision: 1, time });
    return post({ ...command, changes: command.changes.map(change => ({ ...change,
      before: field(change.path[0] === 'answeredAt' ? deskDate : deskWords),
    })) });
  });
  await act(async () => {
    await actions!.commit(resource, current => ({ ...current!, status: 'answered', answeredAt: phoneDate, answerText: phoneWords }), {
      kind: 'prayer-text', text: { time, openings: { answerText: { generation: 'g1', revision: 1, value: field(firstWords) } } },
      status: { time, fields: ['status', 'answeredAt'], opening: { generation: 'g1', revision: 1, status: 'active', answeredAt: field(firstDate) } },
    });
    await settleEngine();
  });
  const panel = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('prayer.status.answered');
  expect(panel).not.toHaveTextContent(phoneWords);
  if (order === 'settled') fireEvent.click(screen.getByRole('button', { name: 'dataSync.useLocalVersion' }));
  else await confirmTextAction('dataSync.useStoredVersion', 'dataSync.confirmStoredField.confirm');
  await waitFor(() => expect(h.server.value).toMatchObject(order === 'settled'
    ? { status: 'answered', answeredAt: deskDate, answerText: deskWords }
    : { status: 'active', answeredAt: phoneDate, answerText: phoneWords }));
  await waitFor(() => expect(panel).not.toBeInTheDocument());
  const retried = send.mock.calls.at(-1)?.[0];
  if (order === 'settled') expect(retried?.kind === 'update' && retried.changes.map(change => change.path)).toEqual([['status']]);
});

it.each(['stored', 'mine', 'newer words', 'signed kind', 'reaffirmed kind'] as const)('reviews returned comment text while preserving other fields (%s)', async side => {
  actions = null;
  const comment = { collection: 'studyNotes', id: 'returned-comment' };
  const original = 'Opening comment body', earlier = 'Earlier offline comment', newer = 'Newer comment during comparison';
  const scriptureRefs = [{ id: 'verse', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 }];
  const reaffirmed = side === 'reaffirmed kind';
  const signedKind = side === 'signed kind' || reaffirmed;
  const openingKind = !signedKind, paragraph = openingKind || reaffirmed;
  const choice = side === 'stored' || signedKind ? 'stored' : 'mine';
  const originalTime = { earliestMs: 1_800_000_000_015, latestMs: 1_800_000_000_019 };
  const value = { userId: 'owner', type: 'comment', content: original, paragraph: openingKind, scriptureRefs, tags: ['Initial tag'], isDraft: false };
  const h = documentEngineHarness({ resource: comment, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
  await waitFor(() => expect(actions?.ready).toBe(true));
  h.silentRemote({ content: 'Temporary computer comment', ...(signedKind && { paragraph: true }) });
  h.silentRemote({ content: original, paragraph });
  const send = jest.mocked(h.transport.send);
  const field = (value: string | boolean | typeof scriptureRefs) => ({ exists: true, value });
  const post = send.getMockImplementation()!;
  send.mockImplementationOnce(async command => ({ kind: 'conflict', operationId: command.operationId, snapshot: h.server, conflicts: [
    { path: ['content'], code: 'comment-text-review', base: field(original), mine: field(earlier), theirs: field(original) },
  ] }));
  if (signedKind) send.mockImplementationOnce(command => {
    if (command.kind !== 'update') throw new Error('Expected the retry of the original comment kind');
    expect(command.commentKindAction).toEqual({ observedRevision: 1, time: originalTime, reference: field(scriptureRefs) });
    expect(command.studyNoteContentAction).toBeUndefined();
    // The transactional server keeps the later return of kind. The harness uses a plain merge.
    return reaffirmed ? post(command) : post({ ...command, changes: command.changes.filter(change => change.path[0] !== 'paragraph') });
  });
  await act(async () => {
    await actions!.submit(comment, { kind: 'update', update: current => ({ ...current!, content: earlier,
      ...(signedKind && { paragraph: true }), ...(reaffirmed ? {} : { tags: ['Initial tag', 'Independent tag'] }) }) }, { noteContent: null,
      ...(signedKind && { action: { kind: 'comment-kind' as const, commentKind: { time: originalTime,
        seen: { generation: 'g1', revision: 1, kind: field(false), reference: field(scriptureRefs) } } } }),
    });
    await settleEngine();
  });
  const panel = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent(earlier);
  expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent(original);
  const keep = () => fireEvent.click(screen.getByRole('button', { name: 'dataSync.useLocalVersion' }));
  if (side === 'newer words') {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      h.silentRemote({ content: newer });
      keep();
      await waitFor(() => expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent(newer));
      expect(send).toHaveBeenCalledTimes(1);
    } finally { error.mockRestore(); }
  }
  if (choice === 'stored') await confirmTextAction('dataSync.useStoredVersion', 'dataSync.confirmStoredField.confirm');
  else keep();
  await waitFor(() => expect(h.server.value).toMatchObject({ type: 'comment', content: choice === 'stored' ? original : earlier,
    paragraph, scriptureRefs, tags: reaffirmed ? ['Initial tag'] : ['Initial tag', 'Independent tag'] }));
  await waitFor(() => expect(panel).not.toBeInTheDocument());
  if (reaffirmed) await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  const replacement = send.mock.calls.at(-1)?.[0];
  if (choice === 'stored') expect(replacement?.kind === 'update' && replacement.changes.map(change => change.path))
    .toEqual(reaffirmed ? [['paragraph']] : signedKind ? [['paragraph'], ['tags']] : [['tags']]);
  else expect(replacement).toMatchObject({ studyNoteContentAction: { observedRevision: side === 'mine' ? 3 : 4, reviewed: true } });
});

it('shows the projected Scripture list in a choice that also changes the service title', async () => {
  process.env[ON_ENGINE] = 'serviceOrders';
  actions = null;
  const order = { collection: 'serviceOrders', id: 'service-list-projection' };
  const step = { id: 'opening', title: 'Opening', body: 'Original words', scriptureRefs: [] as string[] };
  const value = { userId: 'owner', title: 'Opening service title', rank: 100, steps: [step] };
  const h = documentEngineHarness({ resource: order, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  const storedRef = 'John 3:18', suppressedRef = 'John 3:17', addedRef = 'Psalm 23:1';
  const remoteStep = { ...step, body: 'Keep the stored words', scriptureRefs: [storedRef] };
  const field = (value: string | string[]) => ({ exists: true, value });
  try {
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    h.silentRemote({ title: 'Stored service title', steps: [remoteStep] });
    jest.mocked(h.transport.send).mockImplementationOnce(async command => ({ kind: 'conflict', operationId: command.operationId, snapshot: h.server,
      conflicts: [{ path: ['title'], base: field(value.title), mine: field('My service title'), theirs: field('Stored service title') },
        { path: ['steps', 'id:opening', 'scriptureRefs'], code: 'authored-list-projection', base: field([]),
          mine: field([storedRef, addedRef]), theirs: field([storedRef]) }],
    }));
    await act(async () => {
      await actions!.commit(order, current => ({ ...current!, title: 'My service title', steps: [{ ...step, scriptureRefs: [suppressedRef, addedRef] }] }));
      await settleEngine();
    });
    const shown = await screen.findByText(/My service title/, { selector: 'p' });
    expect(shown).toHaveTextContent(storedRef + ', ' + addedRef);
    expect(shown).not.toHaveTextContent(suppressedRef);
    fireEvent.click(screen.getByRole('button', { name: 'freshness.conflictKeepMine' }));
    await waitFor(() => expect(h.server.value).toMatchObject({ title: 'My service title', steps: [{ ...remoteStep, scriptureRefs: [storedRef, addedRef] }] }));
  } finally { delete process.env[ON_ENGINE]; }
});

it('explains a duplicate tag refused after local capture with its original name and colour', async () => {
  actions = null;
  const tag = { collection: 'tags', id: 'new-tag' };
  const h = documentEngineHarness({ resource: tag, value: null, metadata: null });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  jest.mocked(h.transport.send).mockImplementationOnce(async command => ({
    kind: 'refused', operationId: command.operationId, code: 'tag-name-exists',
  }));

  render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
  await waitFor(() => expect(actions?.ready).toBe(true));
  await act(async () => {
    await actions!.create(tag, { userId: 'owner', name: 'Hope', color: '#FF6B6B', required: false });
    await settleEngine();
  });

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('settings.tagNameExists');
  expect(alert).toHaveTextContent('Hope');
  expect(alert).toHaveTextContent('#FF6B6B');
});

it('shows both names when a single template rename needs a decision', async () => {
  process.env[ON_ENGINE] = 'planTemplates';
  actions = null;
  const template = { collection: 'planTemplates', id: 'template-1' };
  const structure = { introduction: [], main: [{ id: 'keep', text: 'Keep this point' }], conclusion: [] };
  const h = documentEngineHarness({ resource: template,
    value: { userId: 'owner', name: 'Opening template', structure, createdAt: '2026-11-08', updatedAt: '2026-11-08' },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  try {
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    h.silentRemote({ name: 'Saved template name' });
    await act(async () => {
      await actions!.commit(template, current => ({ ...current!, name: 'My template name' }));
      await settleEngine();
    });
    await screen.findByText('freshness.conflictTitle');
    expect(screen.getByRole('region', { name: 'dataSync.versionComparison' })).toBeInTheDocument();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('My template name');
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent('Saved template name');
    await confirmTextAction('dataSync.useStoredVersion', 'dataSync.confirmStoredField.confirm');
    expect(h.server.value).toMatchObject({ name: 'Saved template name', structure });
  } finally {
    delete process.env[ON_ENGINE];
  }
});

it.each([
  { side: 'mine', combined: false }, { side: 'stored', combined: false },
  { side: 'mine', combined: true }, { side: 'stored', combined: true },
])('resolves a restored template name while keeping independent point edits ($side, combined=$combined)', async ({ side, combined }) => {
  process.env[ON_ENGINE] = 'planTemplates';
  actions = null;
  const template = { collection: 'planTemplates', id: 'template-restore' };
  const originalName = 'Restored template';
  const proposal = 'Phone template';
  const opening = { introduction: [{ id: 'phone-point', text: 'Opening text on the first point' }],
    main: [{ id: 'desktop-point', text: 'Opening text on the second point' }], conclusion: [] };
  const authored = { ...opening, introduction: [{ id: 'phone-point', text: 'Phone words' }] };
  const saved = { ...opening, main: [{ id: 'desktop-point', text: 'Desktop words' }] };
  const h = documentEngineHarness({ resource: template, value: { name: originalName, userId: 'owner', structure: opening },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  const field = (value: string) => ({ exists: true, value });
  try {
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    h.silentRemote({ name: 'Temporary template', structure: saved });
    h.silentRemote({ name: originalName });
    jest.mocked(h.transport.send).mockImplementationOnce(async command => ({ kind: 'conflict', operationId: command.operationId, snapshot: h.server,
      conflicts: [{ path: ['name'], base: field(originalName), mine: field(proposal), theirs: field(originalName) }],
    }));
    await act(async () => {
      await actions!.commit(template, current => ({ ...current!, name: proposal, ...(combined && { structure: authored }) }));
      await settleEngine();
    });
    expect(await screen.findByRole('region', { name: 'dataSync.versionComparison' })).toBeInTheDocument();
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent(proposal);
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent(originalName);

    if (side === 'stored') await confirmTextAction('dataSync.useStoredVersion', 'dataSync.confirmStoredField.confirm');
    else fireEvent.click(screen.getByRole('button', { name: 'dataSync.useLocalVersion' }));
    await waitFor(() => expect(h.server.value).toMatchObject({ name: side === 'mine' ? proposal : originalName,
      structure: { ...saved, introduction: combined ? authored.introduction : saved.introduction } }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'dataSync.versionComparison' })).not.toBeInTheDocument());
    const replacement = jest.mocked(h.transport.send).mock.calls.at(-1)?.[0];
    if (side === 'mine') expect(replacement).toMatchObject({ planTemplateNameAction: { observedRevision: 3, time: null } });
  } finally { delete process.env[ON_ENGINE]; }
});

it.each([false, true])('anchors a manual comment-kind choice even when it includes a move (%s)', async moveAfterReview => {
  process.env[ON_ENGINE] = 'studyNotes';
  actions = null;
  const original = { id: 'place', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 16 };
  const movedHere = { ...original, fromVerse: 17 }, movedElsewhere = { ...original, fromVerse: 18 };
  const note = { ...stored, type: 'comment', title: '', isDraft: false, scriptureRefs: [original] };
  const h = documentEngineHarness({ resource, value: note, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  try {
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    h.silentRemote({ paragraph: false, content: 'Words from the phone' });
    await act(async () => {
      await actions!.commit(resource, current => ({ ...current!, paragraph: true, scriptureRefs: [movedHere], content: 'Words from the computer' }));
      await settleEngine();
    });
    await waitForRemoteCandidate(h, 'Words from the phone');
    const keep = await screen.findByRole('button', { name: 'freshness.conflictKeepMine' });
    if (moveAfterReview) h.silentRemote({ scriptureRefs: [movedElsewhere] });
    await act(async () => { fireEvent.click(keep); await settleEngine(); await settleEngine(); });
    await waitFor(() => expect(jest.mocked(h.transport.send).mock.calls.at(-1)?.[0]).toMatchObject({
      commentKindAction: { observedRevision: 2, reference: { exists: true, value: [original] } },
    }));
    expect(h.server.value).toMatchObject(moveAfterReview
      ? { paragraph: false, scriptureRefs: [movedElsewhere], content: 'Words from the phone' }
      : { paragraph: true, scriptureRefs: [movedHere], content: 'Words from the computer' });
  } finally {
    delete process.env[ON_ENGINE];
  }
});

describe('a late conflict on a document no screen has open', () => {
  beforeEach(() => { process.env[ON_ENGINE] = 'studyNotes'; actions = null; });
  afterEach(() => { delete process.env[ON_ENGINE]; });

  const conflict = async (harness: ReturnType<typeof setup>) => {
    await waitFor(() => expect(actions?.ready).toBe(true));
    harness.silentRemote({ content: 'Written on the phone' });
    await act(async () => { await actions!.commit(resource, current => ({ ...current!, content: 'Written on the laptop' })); });
    await act(async () => { await settleEngine(); await settleEngine(); });
    await waitForRemoteCandidate(harness, 'Written on the phone');
  };

  it.each(['mine', 'stored'] as const)('refreshes a newly answered request before the first %s choice without waiting for the poll', async choice => {
    const harness = setup(60_000);
    await waitFor(() => expect(actions?.ready).toBe(true));
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const compareAndSet = harness.commits.compareAndSet.bind(harness.commits);
    let held = false;
    const transition = jest.spyOn(harness.commits, 'compareAndSet').mockImplementation(async (previous, next) => {
      if (!held && next.state === 'conflict') { held = true; await blocked; }
      return compareAndSet(previous, next);
    });
    try {
      harness.silentRemote({ content: 'Written on the phone' });
      await act(async () => { await actions!.commit(resource, current => ({ ...current!, content: 'Written on the laptop' })); await settleEngine(); });
      await waitFor(() => expect(screen.getByText('freshness.conflictTitle')).toBeInTheDocument());
      expect(held).toBe(true);
      await act(async () => { release(); await settleEngine(); await settleEngine(); });
      expect((await harness.commits.list('owner'))[0].state).toBe('conflict');
      if (choice === 'mine') {
        await act(async () => { fireEvent.click(screen.getByText('dataSync.useLocalVersion')); await settleEngine(); await settleEngine(); });
        await waitFor(() => expect(harness.server.value?.content).toBe('Written on the laptop'));
      } else {
        await confirmTextAction('dataSync.useStoredVersion', 'dataSync.confirmStoredField.confirm');
        expect(harness.server.value?.content).toBe('Written on the phone');
      }
      await waitFor(() => expect(screen.queryByText('freshness.conflictTitle')).not.toBeInTheDocument());
      expect(await harness.engine.listRecoverable(resource)).toHaveLength(0);
      expect(await harness.engine.listPending()).toHaveLength(0);
    } finally { release(); transition.mockRestore(); }
  });

  it('shows the words this device kept and saves them when kept', async () => {
    const harness = setup();
    await conflict(harness);
    await waitFor(() => expect(screen.getByText('freshness.conflictTitle')).toBeInTheDocument());
    expect(screen.getByText(/Written on the laptop/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByText('dataSync.useLocalVersion')); await settleEngine(); await settleEngine(); });
    await waitFor(() => expect(harness.server.value?.content).toBe('Written on the laptop'));
    await waitFor(() => expect(screen.queryByText('freshness.conflictTitle')).not.toBeInTheDocument());
  });

  it('takes the other version when asked and leaves nothing waiting', async () => {
    const harness = setup();
    await conflict(harness);
    await waitFor(() => expect(screen.getByText('dataSync.useStoredVersion')).toBeInTheDocument());
    await confirmTextAction('dataSync.useStoredVersion', 'dataSync.confirmStoredField.confirm');
    await waitFor(() => expect(screen.queryByText('freshness.conflictTitle')).not.toBeInTheDocument());
    expect(harness.server.value?.content).toBe('Written on the phone');
  });

  it.each(['conflict', 'refused'] as const)('shows a %s before an older workspace check and the final request write finish', async answer => {
    const h = setup(60_000);
    await waitFor(() => expect(actions?.ready).toBe(true));
    const earlier = await h.engine.readWorkspaceRecovery();
    const before = deferred(), publish = deferred();
    const check = jest.spyOn(h.engine, 'readWorkspaceRecovery').mockImplementationOnce(async () => {
      await before.promise;
      return earlier;
    });
    const persist = h.commits.compareAndSet.bind(h.commits);
    let held = false;
    const write = jest.spyOn(h.commits, 'compareAndSet').mockImplementation(async (previous, next) => {
      if (next.state === answer) { held = true; await publish.promise; }
      return persist(previous, next);
    });
    try {
      if (answer === 'refused') jest.mocked(h.transport.send).mockImplementationOnce(async command =>
        ({ kind: 'refused', operationId: command.operationId, code: 'invalid-document' }));
      else h.silentRemote({ content: 'Words on the phone' });
      await act(async () => {
        h.engine.setOnline(false);
        await actions!.commit(resource, current => ({ ...current!, content: 'Words on this device' }));
        await settleEngine();
      });
      expect(check).toHaveBeenCalled();
      await act(async () => { h.engine.setOnline(true); await settleEngine(); });
      const message = answer === 'refused' ? 'dataSync.phase.refused' : 'freshness.conflictTitle';
      await screen.findByText(message);
      expect(held).toBe(true);
      await act(async () => { before.resolve(); await settleEngine(); });
      expect(screen.getByText(message)).toBeInTheDocument();
      await act(async () => { publish.resolve(); await h.engine.retry(); await settleEngine(); });
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(screen.getByText(/Words on this device/)).toBeInTheDocument();
    } finally {
      before.resolve(); publish.resolve(); check.mockRestore(); write.mockRestore();
    }
  });

  it('withdraws acceptance when the same checkpoint has newer draft words at the final storage read', async () => {
    const harness = setup();
    await conflict(harness);
    await waitFor(() => expect(screen.getByText('dataSync.useStoredVersion')).toBeInTheDocument());
    fireEvent.click(screen.getByText('dataSync.useStoredVersion'));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());

    const [checkpoint] = await harness.engine.listRecoverable();
    if (!checkpoint) throw new Error('Expected the settled conflict checkpoint');
    const latestRead = [{ ...checkpoint, record: { ...checkpoint.record,
      checkpoint: { ...checkpoint.record.checkpoint,
        draft: { ...checkpoint.record.checkpoint.draft!, content: 'A newer draft from another editor' } } } }];
    const resolve = jest.spyOn(actions!, 'resolve');
    const workspace = harness.engine.readWorkspaceRecovery.bind(harness.engine);
    const readRecoverable = jest.spyOn(harness.engine, 'readWorkspaceRecovery').mockImplementationOnce(async () => ({
      ...await workspace(), records: latestRead,
    }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
      for (let index = 0; index < 20; index += 1) await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(resolve).not.toHaveBeenCalled();
    readRecoverable.mockRestore();
    resolve.mockRestore();
    const [retained] = await harness.engine.listRecoverable();
    expect(retained.record.checkpoint.draft?.content).toBe('Written on the laptop');
    expect(harness.server.value?.content).toBe('Written on the phone');
  });

  it('stays silent for a change that is only waiting for the network', async () => {
    const harness = setup();
    await waitFor(() => expect(actions?.ready).toBe(true));
    jest.mocked(harness.transport.send).mockImplementation(async () => { throw Object.assign(new TypeError('Failed to fetch'), { code: 'unavailable' }); });
    await act(async () => { await actions!.commit(resource, current => ({ ...current!, content: 'Typed offline' })); await settleEngine(); });
    expect(screen.queryByText('freshness.conflictTitle')).not.toBeInTheDocument();
  });

  it('keeps a refused change copyable and replaces it with the stored version when asked', async () => {
    const harness = setup();
    await waitFor(() => expect(actions?.ready).toBe(true));
    await act(async () => { await actions!.commit(resource, current => ({ ...current!, title: 'Refused title', content: 42 as never })); await settleEngine(); await settleEngine(); });
    await waitFor(() => expect(screen.getByText('dataSync.phase.refused')).toBeInTheDocument());
    expect(screen.getByText(/legacyRecovery\.field\.title: Refused title/)).toBeInTheDocument();
    expect(screen.getByText('freshness.copyTextAction')).toBeInTheDocument();
    await confirmTextAction('dataSync.acceptRemote');
    await waitFor(() => expect(screen.queryByText('dataSync.phase.refused')).not.toBeInTheDocument());
    expect(harness.server.value?.content).toBe('Opening text');
  });

  it('says why a closed draft was refused when the text was too large to save in one piece', async () => {
    const harness = setup();
    await waitFor(() => expect(actions?.ready).toBe(true));
    jest.mocked(harness.transport.send).mockImplementation(async command => ({ kind: 'refused', operationId: command.operationId, code: 'resource-exhausted' }));
    await act(async () => { await actions!.commit(resource, current => ({ ...current!, content: 'Too long to save' })); await settleEngine(); await settleEngine(); });
    await waitFor(() => expect(screen.getByText('dataSync.phase.refused')).toBeInTheDocument());
    expect(screen.getByText('dataSync.failure.tooLargeToSave')).toBeInTheDocument();
    expect(screen.getByText(/Too long to save/)).toBeInTheDocument();
  });

  // A refused one-shot change says the moved comment passage (as before) and the size limit; no other code gained a sentence.
  it('says a refusal reason on a refused one-shot change only for the moved comment passage and the size limit', async () => {
    const shown: string[] = [];
    for (const code of knownRefusalCodes()) {
      const harness = documentEngineHarness({ resource, value: stored, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
      jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
      const view = render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
      await waitFor(() => expect(actions?.ready).toBe(true));
      jest.mocked(harness.transport.send).mockImplementation(async command => ({ kind: 'refused', operationId: command.operationId, code }));
      await act(async () => { await actions!.commit(resource, current => ({ ...current!, content: 'Refused words ' + code })); await settleEngine(); await settleEngine(); });
      await waitFor(() => expect(screen.getByText('dataSync.phase.refused')).toBeInTheDocument());
      if (screen.queryByText(refusalKey(code)!)) shown.push(code);
      view.unmount(); actions = null;
    }
    expect(shown.sort()).toEqual(['comment-kind-place-changed', 'resource-exhausted']);
  });

  it('says the size limit on a screen draft refused after the person left that screen', async () => {
    const harness = setup();
    await waitFor(() => expect(actions?.ready).toBe(true));
    jest.mocked(harness.transport.send).mockImplementation(async command => ({ kind: 'refused', operationId: command.operationId, code: 'resource-exhausted' }));
    const editor = await harness.engine.openEditor(resource, editorIdentity('test-tab', resource, 'default', 'note-screen'));
    await act(async () => {
      await editor.edit({ ...stored, content: 'Words too long to save' }); await editor.save(); await settleEngine(); await settleEngine();
    });
    editor.close({ flush: false });
    await screen.findByText('dataSync.screenDraftBody');
    expect(screen.getByText('dataSync.failure.tooLargeToSave')).toBeInTheDocument();
    expect(screen.getByText(/Words too long to save/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'dataSync.openToDecide' })).toBeInTheDocument();
  });

  // BUG-20261107-outdated-tab-refusal-unexplained: the app-wide notice of a refusal says the way out on a tab older than the server.
  it('adds the reload way out to a refused change when this tab is older than the server', async () => {
    const originalVersion = process.env.NEXT_PUBLIC_APP_VERSION;
    const originalFetch = global.fetch;
    process.env.NEXT_PUBLIC_APP_VERSION = '391f890';
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ version: '9eac14b' }) }) as unknown as typeof fetch;
    try {
      setup();
      await waitFor(() => expect(actions?.ready).toBe(true));
      await act(async () => { await actions!.commit(resource, current => ({ ...current!, title: 'Refused title', content: 42 as never })); await settleEngine(); await settleEngine(); });
      await waitFor(() => expect(screen.getByText('dataSync.phase.refused')).toBeInTheDocument());
      expect(await screen.findByText('dataSync.outdatedTab.body')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'dataSync.outdatedTab.action' })).toBeInTheDocument();
      expect(screen.getByText('freshness.copyTextAction')).toBeInTheDocument();
    } finally {
      process.env.NEXT_PUBLIC_APP_VERSION = originalVersion;
      global.fetch = originalFetch;
    }
  });

  // Several refused drafts of one document are presented as `several`; the refusal still says the reload way out (Codex review, 07.11).
  it('adds the reload way out when several drafts of one document were all refused on an outdated tab', async () => {
    const originalVersion = process.env.NEXT_PUBLIC_APP_VERSION;
    const originalFetch = global.fetch;
    process.env.NEXT_PUBLIC_APP_VERSION = '391f890';
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ version: '9eac14b' }) }) as unknown as typeof fetch;
    try {
      const harness = setup();
      await waitFor(() => expect(actions?.ready).toBe(true));
      const send = jest.mocked(harness.transport.send);
      send.mockImplementation(async () => { throw Object.assign(new TypeError('Failed to fetch'), { code: 'unavailable' }); });
      for (const content of ['Offline one', 'Offline two']) {
        await act(async () => { await actions!.commit(resource, current => ({ ...current!, content })); await settleEngine(); });
      }
      send.mockImplementation(async command => ({ kind: 'refused', operationId: command.operationId, code: 'decision-required' }));
      await act(async () => { await harness.engine.retry(resource); await settleEngine(); await settleEngine(); });
      await waitFor(() => expect(screen.getByText('dataSync.severalDrafts')).toBeInTheDocument());
      expect(await screen.findByText('dataSync.outdatedTab.body')).toBeInTheDocument();
    } finally {
      process.env.NEXT_PUBLIC_APP_VERSION = originalVersion;
      global.fetch = originalFetch;
    }
  });

  it('asks before deleting a record another device changed, and keeps it when asked', async () => {
    const harness = setup();
    await waitFor(() => expect(actions?.ready).toBe(true));
    harness.silentRemote({ content: 'Three new paragraphs from the phone' });
    await act(async () => { await actions!.remove(resource); await settleEngine(); await settleEngine(); });
    await waitFor(() => expect(screen.getByText('dataSync.deleteConflictTitle')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText(/Three new paragraphs from the phone/)).toBeInTheDocument());
    expect(screen.queryByText('freshness.conflictKeepMine')).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByText('dataSync.keepRecord')); await settleEngine(); await settleEngine(); });
    await waitFor(() => expect(screen.queryByText('dataSync.deleteConflictTitle')).not.toBeInTheDocument());
    expect(harness.server.metadata?.deleted).toBe(false);
    expect(harness.server.value?.content).toBe('Three new paragraphs from the phone');
  });

  it('names a refused deletion as a refusal, not as another device, and deletes when retried', async () => {
    const harness = setup();
    await waitFor(() => expect(actions?.ready).toBe(true));
    jest.mocked(harness.transport.send).mockImplementationOnce(async command => ({ kind: 'refused', operationId: command.operationId, code: 'related-collection-not-enabled' }));
    await act(async () => { await actions!.remove(resource); await settleEngine(); await settleEngine(); });
    await waitFor(() => expect(screen.getByText('dataSync.deleteRefusedTitle')).toBeInTheDocument());
    expect(screen.queryByText('dataSync.deleteConflictTitle')).not.toBeInTheDocument();
    expect(screen.getByText('dataSync.keepRecord')).toBeInTheDocument();
    await confirmDeleteAction('dataSync.retryDelete');
    await waitFor(() => expect(screen.queryByText('dataSync.deleteRefusedTitle')).not.toBeInTheDocument());
    expect(harness.server.metadata?.deleted).toBe(true);
  });

  it('asks once about steps made one after another, and «keep mine» saves the last of them', async () => {
    const harness = setup();
    await waitFor(() => expect(actions?.ready).toBe(true));
    const send = jest.mocked(harness.transport.send);
    const deliver = send.getMockImplementation()!;
    send.mockImplementation(async () => { throw Object.assign(new TypeError('Failed to fetch'), { code: 'unavailable' }); });
    for (const content of ['Offline one', 'Offline two']) {
      await act(async () => { await actions!.commit(resource, current => ({ ...current!, content })); await settleEngine(); });
    }
    harness.silentRemote({ content: 'Written on the phone' });
    send.mockImplementation(deliver);
    await act(async () => { await harness.engine.retry(resource); await settleEngine(); await settleEngine(); });
    await waitForRemoteCandidate(harness, 'Written on the phone');
    const keep = await screen.findByRole('button', { name: /freshness\.conflictKeepMine|dataSync\.useLocalVersion/ });
    expect(screen.queryByText('dataSync.severalDrafts')).not.toBeInTheDocument();
    expect(screen.getByText(/Offline two/)).toBeInTheDocument();
    expect(screen.queryByText(/Offline one/)).not.toBeInTheDocument();
    fireEvent.click(keep);
    await waitFor(async () => { await settleEngine(); expect(harness.server.value?.content).toBe('Offline two'); });
    await waitFor(() => expect(keep).not.toBeInTheDocument());
  });

  it('keeps the words of an edit to a record deleted elsewhere copyable, with no dead "keep mine"', async () => {
    const harness = setup();
    await waitFor(() => expect(actions?.ready).toBe(true));
    harness.silentRemoteDelete();
    await act(async () => { await actions!.commit(resource, current => ({ ...current!, content: 'Typed on the laptop' })); await settleEngine(); await settleEngine(); });
    await waitFor(() => expect(screen.getByText('freshness.deletedElsewhereTitle')).toBeInTheDocument());
    expect(screen.getByText(/Typed on the laptop/)).toBeInTheDocument();
    expect(screen.queryByText('freshness.conflictKeepMine')).not.toBeInTheDocument();
    await confirmTextAction('freshness.discardAction');
    await waitFor(() => expect(screen.queryByText('freshness.deletedElsewhereTitle')).not.toBeInTheDocument());
  });
});

/**
 * A SERMON'S ONE-SHOT CHANGES WERE ANSWERED NOWHERE (BUG-20260813-late-refusal-silent-after-navigation).
 *
 * A link made from a note, a delete from the list, a sermon born from a note: each is a one-shot
 * action with no open editor, but the banner chose by a fixed list of collections that left
 * sermons out. It now chooses by what left the draft. A screen editor's draft of the same sermon
 * is that screen's to decide: the banner shows it with the way there, never settles it, and is
 * silent on that screen, which says it itself.
 */
describe('a late answer to a one-shot change of a sermon', () => {
  const sermon = { collection: 'sermons', id: 'sermon-1' };
  const storedSermon = { userId: 'owner', title: 'Grace', verse: 'John 1:14', date: '2026-09-01', thoughts: [],
    createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' };
  beforeEach(() => { process.env[ON_ENGINE] = 'sermons'; actions = null; mockPathname = '/dashboard'; });
  afterEach(() => { delete process.env[ON_ENGINE]; });

  const setupSermon = (value: DocumentData = storedSermon) => {
    const harness = documentEngineHarness({ resource: sermon, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    const view = render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
    return Object.assign(harness, { view });
  };

  it('is shown app-wide, like the other collections', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    harness.silentRemote({ title: 'Renamed on the phone' });
    await act(async () => { await actions!.commit(sermon, current => ({ ...current!, title: 'Renamed from the note' })); await settleEngine(); await settleEngine(); });
    await waitFor(() => expect(screen.getByText('freshness.conflictTitle')).toBeInTheDocument());
    expect(screen.getByText(/Renamed from the note/)).toBeInTheDocument();
  });

  it.each(['outline-point-locked', 'resource-exhausted'])(
    'describes a refused position from a closed sermon screen without offering a blocked retry (%s)', async code => {
      const main = [{ id: 'grace', text: 'Grace' }, { id: 'faith', text: 'Faith' }];
      const value = { ...storedSermon, outline: { introduction: [], conclusion: [], main } };
      const harness = setupSermon(value);
      await waitFor(() => expect(actions?.ready).toBe(true));
      jest.mocked(harness.transport.send).mockImplementation(async command => ({ kind: 'refused', operationId: command.operationId, code }));
      const editor = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'sermon', 'point'));
      await act(async () => {
        await editor.edit({ ...value, outline: { ...value.outline, main: [main[1], main[0]] } });
        await editor.save();
        await settleEngine();
        await settleEngine();
        editor.close({ flush: false });
      });
      await screen.findByText('dataSync.phase.refused');
      expect(screen.getByText(refusalKey(code)!)).toBeInTheDocument();
      expect(Boolean(screen.queryByText('dataSync.screenDraftBody'))).toBe(code !== 'outline-point-locked');
      expect(screen.getByRole('link', { name: 'dataSync.openToDecide' })).toHaveAttribute('href', '/sermons/sermon-1');
      expect(screen.getByRole('button', { name: 'freshness.copyTextAction' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'dataSync.acceptRemote' })).toBeInTheDocument();
    });

  /** The sermon page's own editor, refused (a date that is not a date) and closed before the answer was read. */
  const screenDraftLeftBehind = async (harness: ReturnType<typeof setupSermon>, suffix = 'page') => {
    const screenEditor = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', suffix));
    await act(async () => { await screenEditor.edit({ ...storedSermon, verse: 'Typed on the sermon page', date: 8 as never }); await screenEditor.save(); await settleEngine(); await settleEngine(); });
    screenEditor.close({ flush: false });
    await act(async () => { await settleEngine(); });
  };

  it('reads the persisted queue once to discover and classify multiple retained screen edits', async () => {
    const second = { ...sermon, id: 'sermon-2' };
    const firstSnapshot = { resource: sermon, value: storedSermon,
      metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };
    const h = documentEngineHarness(firstSnapshot, {
      readInitial: ref => ref.id === second.id ? { ...firstSnapshot, resource: second, value: { ...storedSermon, title: 'Mercy' } } : undefined,
      apply: command => ({ kind: 'refused', operationId: command.operationId, code: 'invalid-document' }),
    });
    jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
    const tree = (show: boolean) => <DataEngineProvider><Actions />{show && <EngineConflictBanner pollMs={60000} />}</DataEngineProvider>;
    const rendered = render(tree(false));
    await waitFor(() => expect(actions?.ready).toBe(true));
    for (const [index, ref] of [sermon, second].entries()) {
      const editor = await h.engine.openEditor(ref, editorIdentity('test-tab', ref, 'default', 'list-draft'));
      await act(async () => {
        await editor.edit({ ...editor.getState().checkpoint.draft, verse: `Retained scripture ${index + 1}` });
        await editor.save();
        await settleEngine();
        editor.close({ flush: false });
      });
    }
    const retained = await h.engine.listRecoverable();
    expect(retained.filter(entry => entry.answer === 'refused')).toHaveLength(2);
    await act(settleEngine);
    const reads: number[] = [];
    h.storage.onFullRead = (kind, mode, count) => {
      if (kind === 'request' && mode === 'readonly') reads.push(count);
    };
    const journalStarted = deferred<void>(), resumeJournal = deferred<void>();
    const listJournal = h.engine.listPending.bind(h.engine);
    const journal = jest.spyOn(h.engine, 'listPending').mockImplementationOnce(async () => {
      journalStarted.resolve();
      await resumeJournal.promise;
      return listJournal();
    });
    try {
      rendered.rerender(tree(true));
      await act(async () => { await journalStarted.promise; await settleEngine(); });
      expect(reads).toEqual([]);

      resumeJournal.resolve();
      const first = await screen.findByRole('link', { name: 'dataSync.openToDecide' });
      expect(first).toHaveAttribute('href', '/sermons/sermon-1');
      expect(reads).toEqual([2]);
      expect(h.transport.send).toHaveBeenCalledTimes(2);
    } finally { resumeJournal.resolve(); journal.mockRestore(); }
  });

  it('decides a one-shot change here and leaves the screen\'s own words to that screen', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    // A one-shot change the server will not take...
    await act(async () => { await actions!.commit(sermon, current => ({ ...current!, title: 'Renamed from the note', date: 7 as never })); await settleEngine(); await settleEngine(); });
    // ...and the sermon page's own editor, refused the same way, left before the answer.
    await screenDraftLeftBehind(harness);

    // The one-shot change is decided here first; the page's words are not taken as decided with it.
    await waitFor(() => expect(screen.getByText('dataSync.phase.refused')).toBeInTheDocument());
    expect(screen.getByText(/Renamed from the note/)).toBeInTheDocument();
    expect(screen.queryByText(/Typed on the sermon page/)).not.toBeInTheDocument();
    await confirmTextAction('dataSync.acceptRemote');
    await waitFor(() => expect(screen.queryByText(/Renamed from the note/)).not.toBeInTheDocument());

    const left = await harness.engine.listRecoverable(sermon);
    expect(left.map(({ record }) => record.checkpoint.draft?.verse)).toContain('Typed on the sermon page');
  });

  it('points to the screen that decides a draft refused after the person left it', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    await screenDraftLeftBehind(harness);

    await waitFor(() => expect(screen.getByText(/Typed on the sermon page/)).toBeInTheDocument());
    expect(screen.getByText('dataSync.phase.refused')).toBeInTheDocument();
    expect(screen.getByText('dataSync.screenDraftBody')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'dataSync.openToDecide' })).toHaveAttribute('href', '/sermons/sermon-1');
    // Keeping the words needs the screen's editor; taking the stored version does not (owner, 2026-10-13).
    expect(screen.getByText('dataSync.acceptRemote')).toBeInTheDocument();
    expect(screen.queryByText('freshness.conflictKeepMine')).not.toBeInTheDocument();
  });

  it('opens the sermon to compare subpoint placement rather than dropping the whole saved change', async () => {
    const outline = (parent: string, title = 'Third point') => ({ introduction: [], conclusion: [], main: [
      { id: 'a', text: 'Original point' }, { id: 'b', text: 'Second point' }, { id: 'c', text: title },
    ].map(point => ({ ...point, subPoints: point.id === parent ? [{ id: 'subpoint', text: 'Keep these words', position: 0 }] : [] })) });
    const value = { ...storedSermon, outline: outline('a') };
    const harness = setupSermon(value);
    await waitFor(() => expect(actions?.ready).toBe(true));
    const editor = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'subpoint-choice'));
    harness.silentRemote({ outline: outline('c') });
    await act(async () => { await editor.edit({ ...value, outline: outline('b', 'Independent local point title') });
      await editor.save(); await settleEngine(); await settleEngine(); editor.close({ flush: false }); });
    await waitFor(() => expect(screen.getByRole('link', { name: 'dataSync.openToDecide' })).toHaveAttribute('href', '/sermons/sermon-1'));
    expect(screen.queryByRole('button', { name: 'dataSync.acceptRemote' })).not.toBeInTheDocument();
    await expect(harness.engine.takeStoredVersion(sermon)).rejects.toMatchObject({ code: 'decision-changed' });
    expect((await harness.engine.listRecoverable(sermon)).map(({ record }) => record.checkpoint.draft?.outline))
      .toContainEqual(outline('b', 'Independent local point title'));
  });

  /** BUG-20261013-screen-draft-notice-offers-no-choice: the notice stood on every page with nothing to decide. */
  it('takes the stored version from any page, and the refused draft does not come back', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    await screenDraftLeftBehind(harness);
    await waitFor(() => expect(screen.getByText(/Typed on the sermon page/)).toBeInTheDocument());

    await confirmTextAction('dataSync.acceptRemote');
    await waitFor(() => expect(screen.queryByText(/Typed on the sermon page/)).not.toBeInTheDocument());
    expect(await harness.engine.listRecoverable(sermon)).toHaveLength(0);
    expect((await harness.engine.listPending()).filter(entry => entry.state === 'refused')).toHaveLength(0);

    // The screen opened again starts from the stored version, with nothing refused to answer.
    const reopened = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'after-choice'));
    await act(async () => { await settleEngine(); });
    expect(reopened.getState().checkpoint.draft?.verse).toBe('John 1:14');
    reopened.close({ flush: false });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); });
    expect(screen.queryByText('dataSync.screenDraftBody')).not.toBeInTheDocument();
  });

  it('keeps the refused draft and engine journal until accepting the stored version is confirmed', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    await screenDraftLeftBehind(harness);
    await waitFor(() => expect(screen.getByText(/Typed on the sermon page/)).toBeInTheDocument());

    const refused = async () => (await harness.engine.listPending()).filter(entry => entry.state === 'refused');
    const retained = async () => (await harness.engine.listRecoverable(sermon))
      .some(({ record }) => record.checkpoint.draft?.verse === 'Typed on the sermon page');
    await waitFor(async () => expect(await retained()).toBe(true));
    expect(await refused()).toHaveLength(1);

    fireEvent.click(screen.getByText('dataSync.acceptRemote'));
    await act(async () => { await settleEngine(); });
    expect({
      retainedDraft: await retained(),
      refusedJournalEntries: (await refused()).length,
      confirmationTitle: screen.queryByRole('dialog')?.textContent ?? null,
    }).toEqual({
      retainedDraft: true,
      refusedJournalEntries: 1,
      confirmationTitle: expect.stringContaining('common.discardText.title'),
    });

    fireEvent.click(screen.getByRole('button', { name: 'common.discardText.keep' }));
    await act(async () => { await settleEngine(); });
    expect(await retained()).toBe(true);
    expect(await refused()).toHaveLength(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('dataSync.acceptRemote'));
    fireEvent.click(screen.getByRole('button', { name: 'common.discardText.confirm' }));
    await waitFor(async () => expect(await harness.engine.listRecoverable(sermon)).toHaveLength(0));
    expect(await refused()).toHaveLength(0);
  });

  it('says the same words once however many openings of the screen kept a copy of the draft', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    await screenDraftLeftBehind(harness);
    // The screen opened again and left again without a choice: one more copy of the same draft.
    for (const suffix of ['second-visit', 'third-visit']) {
      const visit = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', suffix));
      await act(async () => { await settleEngine(); });
      visit.close({ flush: false });
      await act(async () => { await settleEngine(); });
    }
    await waitFor(() => expect(screen.getByText(/Typed on the sermon page/)).toBeInTheDocument());
    const shown = screen.getByText(/Typed on the sermon page/).textContent ?? '';
    expect(shown.match(/Typed on the sermon page/g)).toHaveLength(1);
  });

  it('shows changed thoughts by their words, without ids, positions or the thoughts left as they were', async () => {
    const kept = { id: 'thought-kept-1', text: 'A thought nobody touched', tags: [], position: 1000, outlinePointId: null, date: '2026-09-01T00:00:00.000Z' };
    const harness = setupSermon({ ...storedSermon, thoughts: [kept] });
    await waitFor(() => expect(actions?.ready).toBe(true));
    const screenEditor = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'thoughts'));
    await act(async () => {
      await screenEditor.edit({ ...storedSermon, date: 8 as never, thoughts: [kept,
        { id: 'thought-new-7f2a', text: 'My new thought', tags: ['intro'], position: 2000, outlinePointId: 'op-1740984747334', date: '2026-09-02T00:00:00.000Z' }] });
      await screenEditor.save(); await settleEngine(); await settleEngine();
    });
    screenEditor.close({ flush: false });

    await waitFor(() => expect(screen.getByText(/My new thought/)).toBeInTheDocument());
    const shown = screen.getByText(/My new thought/).textContent ?? '';
    expect(shown).not.toMatch(/thought-new-7f2a|op-1740984747334|position|outlinePointId|"tags"/);
    expect(shown).not.toMatch(/A thought nobody touched/);
    // The field is named in the person's words, as on the list of legacy copies — not "thoughts:".
    expect(shown).toMatch(/legacyRecovery\.field\.thoughts: /);
    expect(shown).not.toMatch(/(^|\n)thoughts: /);
  });

  it('shows a plan\'s refused text as the text, without node ids or the mode it picked itself', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    const screenEditor = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'plan'));
    await act(async () => {
      await screenEditor.edit({ ...storedSermon, planMode: 'ai', planText: { 'node-1f3a': 'The paragraph I wrote' }, date: 8 as never });
      await screenEditor.save(); await settleEngine(); await settleEngine();
    });
    screenEditor.close({ flush: false });

    await waitFor(() => expect(screen.getByText(/The paragraph I wrote/)).toBeInTheDocument());
    const shown = screen.getByText(/The paragraph I wrote/).textContent ?? '';
    expect(shown).not.toMatch(/node-1f3a/);
    expect(shown).not.toMatch(/planMode/);
  });

  it('hands the notice to a screen opened after navigation without waiting for its poll', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    await screenDraftLeftBehind(harness);
    await screen.findByText('dataSync.screenDraftBody');
    mockPathname = '/sermons/sermon-1';
    harness.view.rerender(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={60_000} /></DataEngineProvider>);
    await act(async () => { await settleEngine(); });
    // The route alone cannot hide a draft: the screen has not opened its editor yet.
    expect(screen.getByText('dataSync.screenDraftBody')).toBeInTheDocument();
    const editor = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'late-screen'));
    await act(async () => { await settleEngine(); });
    await waitFor(() => expect(screen.queryByText('dataSync.screenDraftBody')).not.toBeInTheDocument(), { timeout: 250 });
    expect(editor.getState().checkpoint.draft?.verse).toBe('Typed on the sermon page');
    editor.close({ flush: false });
  });

  it('restores a waiting notice as soon as the answering editor closes, without a journal change', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    await screenDraftLeftBehind(harness);
    await screen.findByText('dataSync.screenDraftBody');
    mockPathname = '/sermons/sermon-1';
    const editor = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'closing-screen'));
    harness.view.rerender(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={60_000} /></DataEngineProvider>);
    await waitFor(() => expect(screen.queryByText('dataSync.screenDraftBody')).not.toBeInTheDocument());
    await act(async () => { editor.close({ flush: false }); await settleEngine(); });
    await waitFor(() => expect(screen.getByText('dataSync.screenDraftBody')).toBeInTheDocument(), { timeout: 250 });
    expect(screen.getByRole('link', { name: 'dataSync.openToDecide' })).toHaveAttribute('href', '/sermons/sermon-1');
  });

  it('is silent about a screen\'s draft on that screen once it holds the answer, which it then says itself', async () => {
    mockPathname = '/sermons/sermon-1/plan';
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    await screenDraftLeftBehind(harness);
    const reopened = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'reopened'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); await settleEngine(); });
    expect(screen.queryByText(/Typed on the sermon page/)).not.toBeInTheDocument();
    expect(screen.queryByText('dataSync.phase.refused')).not.toBeInTheDocument();
    reopened.close({ flush: false });
  });

  /** The offline shell's router stands at /~offline; the page the person opened is in the window. */
  it('is silent about a screen\'s draft on that screen when the offline shell renders it', async () => {
    mockPathname = '/~offline';
    window.history.replaceState(null, '', '/sermons/sermon-1/plan');
    try {
      const harness = setupSermon();
      await waitFor(() => expect(actions?.ready).toBe(true));
      await screenDraftLeftBehind(harness);
      const reopened = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'reopened'));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); await settleEngine(); });
      expect(screen.queryByText(/Typed on the sermon page/)).not.toBeInTheDocument();
      expect(screen.queryByText('dataSync.phase.refused')).not.toBeInTheDocument();
      reopened.close({ flush: false });
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  /** Codex, round 2: a screen opened before the request existed holds nothing and says nothing. */
  it('speaks on the screen when the editor open there does not hold the answer', async () => {
    mockPathname = '/sermons/sermon-1';
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    const alreadyOpen = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'already-open'));
    await screenDraftLeftBehind(harness);
    await waitFor(() => expect(screen.getByText(/Typed on the sermon page/)).toBeInTheDocument());
    alreadyOpen.close({ flush: false });
  });

  it('goes once the screen opened again has decided', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    await screenDraftLeftBehind(harness);
    await waitFor(() => expect(screen.getByText(/Typed on the sermon page/)).toBeInTheDocument());

    const reopened = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'again'));
    await act(async () => {
      await reopened.acceptRemote();
      const { checkpoint } = reopened.getState();
      if (checkpoint.dirty) await reopened.edit(checkpoint.confirmed.value);
      await settleEngine(); await settleEngine();
    });
    await waitFor(() => expect(screen.queryByText(/Typed on the sermon page/)).not.toBeInTheDocument());
    expect(await harness.engine.listRecoverable(sermon)).toHaveLength(0);
    reopened.close({ flush: false });
  });

  it('offers the stored version, even on the screen, when no screen can decide between several drafts', async () => {
    mockPathname = '/sermons/sermon-1';
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    const first = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'tab-one'));
    const second = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'tab-two'));
    await act(async () => {
      await first.edit({ ...storedSermon, title: 'Typed in one tab', date: 8 as never }); await first.save();
      await second.edit({ ...storedSermon, verse: 'Typed in another tab', date: 9 as never }); await second.save();
      await settleEngine(); await settleEngine();
      first.close({ flush: false }); second.close({ flush: false }); await settleEngine();
    });

    await waitFor(() => expect(screen.getByText('dataSync.screenDraftsUndecidable')).toBeInTheDocument());
    expect(screen.getByText(/Typed in one tab/)).toBeInTheDocument();
    expect(screen.getByText(/Typed in another tab/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'dataSync.openToDecide' })).not.toBeInTheDocument();
    await confirmTextAction('dataSync.acceptRemote');
    await waitFor(() => expect(screen.queryByText('dataSync.screenDraftsUndecidable')).not.toBeInTheDocument());
    expect(await harness.engine.listRecoverable(sermon)).toHaveLength(0);
  });

  /** A form's refused save is resolved by that form, as it always was; the banner stays out of it. */
  it('says nothing about a form\'s refused save', async () => {
    const harness = setupSermon();
    await waitFor(() => expect(actions?.ready).toBe(true));
    const editor = await harness.engine.openEditor(sermon, editorIdentity('test-tab', sermon, 'default', 'with-form'));
    const form = editor.form('date', [['date']]);
    await act(async () => {
      await form.begin(); await form.update(value => ({ ...value, date: 8 as never })); await form.save();
      await settleEngine(); await settleEngine();
    });
    editor.close({ flush: false });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); await settleEngine(); });
    expect(screen.queryByText('dataSync.phase.refused')).not.toBeInTheDocument();
    expect(screen.queryByText('dataSync.screenDraftsUndecidable')).not.toBeInTheDocument();
  });

  it('keeps the one-shot slot out of reach of screen editors', () => {
    setupSermon();
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    function ScreenOnActionSlot() { useDataDocument(sermon, { slot: 'action' }); return null; }
    expect(() => render(<DataEngineProvider><ScreenOnActionSlot /></DataEngineProvider>)).toThrow(/reserved for one-shot actions/);
    spy.mockRestore();
  });
});

/** Codex-style review 2026-10-13: a list's changed item must never lose the words the person typed. */
describe('a group\'s refused screen draft shows every word the person changed', () => {
  const group = { collection: 'groups', id: 'group-1' };
  const at = '2026-09-01T00:00:00.000Z';
  const prayer = { id: 'tpl-1', type: 'prayer', title: 'Opening prayer', summary: '', content: 'Old words', questions: [], status: 'draft', createdAt: at, updatedAt: at };
  const step = { id: 'flow-1', templateId: 'tpl-1', order: 1, durationMin: 5, instanceNotes: 'Old note' };
  const storedGroup = { userId: 'owner', title: 'Home group', description: '', status: 'active', templates: [prayer], flow: [step], meetingDates: [],
    createdAt: at, updatedAt: at };
  beforeEach(() => { actions = null; mockPathname = '/dashboard'; });

  const refusedGroupDraft = async (changes: Record<string, unknown>) => {
    const harness = documentEngineHarness({ resource: group, value: storedGroup, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));
    const editor = await harness.engine.openEditor(group, editorIdentity('test-tab', group, 'default', 'group-page'));
    // A title that is not text: the server refuses the whole change.
    await act(async () => { await editor.edit({ ...storedGroup, ...changes, title: 42 as never }); await editor.save(); await settleEngine(); await settleEngine(); });
    editor.close({ flush: false });
    await act(async () => { await settleEngine(); });
    await waitFor(() => expect(screen.getByText('dataSync.screenDraftBody')).toBeInTheDocument());
    return screen.getByText('dataSync.screenDraftBody').closest('[role="alert"]')?.querySelector('pre')?.textContent ?? '';
  };

  it('shows a block\'s rewritten content, with its title to say which block', async () => {
    const shown = await refusedGroupDraft({ templates: [{ ...prayer, content: 'The words I prayed over', updatedAt: '2026-09-02T00:00:00.000Z' }] });
    expect(shown).toMatch(/The words I prayed over/);
    expect(shown).toMatch(/Opening prayer/);
    expect(shown).not.toMatch(/tpl-1|Old words/);
  });

  it('shows a step\'s note, which has none of a thought\'s fields', async () => {
    const shown = await refusedGroupDraft({ flow: [{ ...step, instanceNotes: 'Ask about last week first' }] });
    expect(shown).toMatch(/Ask about last week first/);
    expect(shown).not.toMatch(/flow-1|templateId/);
  });

  it('shows a status choice with the same label as the group screen', async () => {
    const shown = await refusedGroupDraft({ status: 'completed' });
    expect(shown).toContain('legacyRecovery.field.status: workspaces.series.form.statuses.completed');
    expect(shown).not.toMatch(/status: completed/);
  });

  it('labels changed choices inside a block without rewriting its authored words', async () => {
    const shown = await refusedGroupDraft({ templates: [{ ...prayer, title: 'draft', status: 'filled', type: 'custom' }] });
    expect(shown).toContain('draft');
    expect(shown).toContain('groupFlow.status.filled');
    expect(shown).toContain('groupFlow.types.custom');
    expect(shown).not.toMatch(/\nfilled|\ncustom/);
  });

  it('never hides a changed item it has no words for: it is shown as stored', async () => {
    const shown = await refusedGroupDraft({ flow: [{ ...step, instanceNotes: undefined, durationMin: 12 }] });
    expect(shown).toMatch(/12/);
    expect(screen.getByText('freshness.copyTextAction')).toBeInTheDocument();
  });
});


describe('a screen request conflict after an acknowledged relation', () => {
  beforeEach(() => { process.env[ON_ENGINE] = 'series,sermons'; actions = null; mockPathname = '/settings/user'; });
  afterEach(() => { delete process.env[ON_ENGINE]; });

  it.each(['open', 'take'] as const)('finds the preserved title after leaving and can %s the request', async choice => {
    const h = await relationRebaseHarness();
    h.editor.close({ flush: true }); await settleEngine();
    jest.mocked(createBrowserDataEngine).mockImplementation(() => h.browser);
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
    const link = await screen.findByRole('link', { name: 'dataSync.openToDecide' });
    expect(link).toHaveAttribute('href', '/series/primary');
    expect(screen.getByText(/My title/)).toBeInTheDocument();
    if (choice === 'take') {
      await confirmTextAction('dataSync.acceptRemote');
      await waitFor(() => expect(screen.queryByText('dataSync.screenDraftBody')).not.toBeInTheDocument());
      expect((await h.commits.list('owner'))[0].state).toBe('cancelled');
      expect(h.transport.send).toHaveBeenCalledTimes(1);
    } else {
      mockPathname = '/series/primary';
      await act(async () => { await h.engine.openEditor(h.primary.resource, h.browser.editorId(h.primary.resource)); await settleEngine(); });
      await waitFor(() => expect(screen.queryByText('dataSync.screenDraftBody')).not.toBeInTheDocument());
    }
    expect(h.server.get(JSON.stringify(h.primary.resource))?.value).toMatchObject({ title: 'Remote title', sermonIds: ['member'] });
  });
});

describe('a failed participant in a council carry', () => {
  const council = { collection: 'councils', id: 'council-1' };
  const otherCouncil = { collection: 'councils', id: 'council-2' };
  const councilValue = { userId: 'owner', title: 'Council', theme: 'Romans', bookOrTopic: 'Romans', status: 'active', topics: [],
    createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' };
  beforeEach(() => { process.env[ON_ENGINE] = 'councils'; actions = null; mockPathname = '/settings/user'; });
  afterEach(() => { delete process.env[ON_ENGINE]; });

  it('keeps both later council drafts visible while their shared refusal is decided inline', async () => {
    const initial = { resource: council, value: councilValue, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };
    const h = documentEngineHarness(initial);
    jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
    const transport = jest.mocked(h.transport.send);
    transport.mockImplementationOnce(async command => ({ kind: 'refused', operationId: command.operationId, code: 'receipt-too-large' }));
    function CouncilEditor() {
      const document = useDataDocument(council);
      return <section aria-label="Council editor">
        <button type="button" disabled={!document.data} onClick={() => { void document.commit(value => ({ ...value, title: 'Earlier refused title' })); }}>Save earlier title</button>
        <DataSyncStatus subject={document.recoveryIdentity} status={document.status} error={document.error}
          onKeepLocal={document.keepLocal} onAcceptRemote={document.acceptRemote} onRetry={document.retry} />
      </section>;
    }
    mockPathname = '/care/council/council-1';
    const tree = (open: boolean) => <DataEngineProvider>{open && <CouncilEditor />}<EngineConflictBanner pollMs={50} /></DataEngineProvider>;
    const view = render(tree(true));
    const save = screen.getByRole('button', { name: 'Save earlier title' });
    await waitFor(() => expect(save).toBeEnabled());
    await act(async () => { fireEvent.click(save); await settleEngine(); });
    await waitFor(() => expect(h.engine.getOpenAnswerScopes()[0]?.councilRefusal).toBeDefined());
    const [request] = await h.commits.list('owner');
    const earlier = await h.checkpoints.read('owner', request.editorId);
    if (!earlier) throw new Error('Missing earlier council checkpoint');
    expect(earlier.checkpoint.draft?.title).toBe('Earlier refused title');
    for (const [index, title] of ['First later title', 'Second later title'].entries()) {
      const { checkpoint } = earlier;
      await h.checkpoints.create({ ...earlier, editorId: editorIdentity('other-tab', council, 'default', `later-${index}`),
        checkpoint: { ...checkpoint, draft: { ...checkpoint.draft, title }, editGeneration: checkpoint.editGeneration + 1 } });
    }

    const drafts = await screen.findByText(/First later title/);
    expect(drafts).toHaveTextContent('Second later title');
    expect(screen.getAllByRole('button', { name: 'dataSync.acceptRemote' })).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Council editor' })).toContainElement(screen.getByRole('button', { name: 'dataSync.acceptRemote' }));
    expect(screen.getByRole('button', { name: 'freshness.copyTextAction' })).toBeInTheDocument();

    mockPathname = '/settings/user'; view.rerender(tree(false));
    await screen.findByRole('link', { name: 'dataSync.openToDecide' });
    expect(screen.getByRole('button', { name: 'dataSync.acceptRemote' })).toBeInTheDocument();
    expect(screen.getByText(/First later title/)).toHaveTextContent('Second later title');
  });

  it.each(['source', 'destination'] as const)('does not offer a participant-level choice for the closed %s checkpoint', async participant => {
    const initial = { resource: council, value: councilValue, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };
    const h = documentEngineHarness(initial);
    jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
    render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
    await waitFor(() => expect(actions?.ready).toBe(true));

    const changed = { ...councilValue, topics: [{ id: 'topic-1', title: 'Carried words', content: 'The captured topic', carriedToCouncilId: otherCouncil.id }] };
    const target = { resource: otherCouncil, value: { ...councilValue, title: 'Destination' }, metadata: { protocol: 1 as const, generation: 'g2', revision: 1, deleted: false } };
    const atomic = { id: 'carry-primary', participants: ['carry-primary', 'carry-secondary'], kind: 'council-carry' as const };
    const command = { protocol: 1 as const, operationId: atomic.id, owner: 'owner', resource: council, generation: 'g1', dependsOn: [],
      kind: 'relation' as const, relation: 'council-carry' as const, edits: [] };
    const request = (id: string, editorId: string, baseline: typeof initial | typeof target, value: typeof changed | typeof target.value): CommitRequest => ({
      id, atomic, owner: 'owner', editorId, editGeneration: 1, baseline, value, predecessor: null, revision: 1, initialized: true,
      working: baseline, intended: value, command, submitted: value, sequence: 0, state: 'refused',
      result: { kind: 'refused', operationId: id, code: 'atomic-operation-conflict' }, unfinalized: [],
    });
    const requests = [request(atomic.participants[0], JSON.stringify(['tab-council', 'carry', 'topic-1', 'copy-1']), initial, changed),
      request(atomic.participants[1], JSON.stringify(['tab-council', 'carry-destination', 'copy-1']), target, target.value)];
    await h.commits.createBatch!(requests);
    const checkpointResource = participant === 'source' ? council : otherCouncil;
    const checkpointBaseline = participant === 'source' ? initial : target;
    const checkpointDraft = participant === 'source' ? changed : target.value;
    const participantRequest = requests[participant === 'source' ? 0 : 1];
    const editorId = editorIdentity('test-tab', checkpointResource, 'default', 'left-reader');
    await h.checkpoints.create({ owner: 'owner', editorId, prepared: null, unfinalized: [], checkpoint: {
      confirmed: checkpointBaseline, draft: checkpointDraft, dirty: true, editGeneration: 1, remoteCandidate: null, conflicts: [],
      pending: { [participantRequest.id]: { generation: 1, value: checkpointDraft } },
    } });

    expect(await h.engine.listRecoverable()).toEqual(expect.arrayContaining([
      expect.objectContaining({ actionResolutionRequired: true }),
    ]));
    if (participant === 'destination') {
      await waitFor(async () => expect((await h.engine.screenRecoveryRoutes([otherCouncil]))[0].formWork).toBe(true));
      expect(screen.queryByText('dataSync.screenDraftBody')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'dataSync.openToDecide' })).not.toBeInTheDocument();
      return;
    }
    await screen.findByText('dataSync.wholeActionDraftBody');
    expect(screen.getByRole('link', { name: 'dataSync.openToDecide' })).toHaveAttribute('href', '/care/council/council-1');
    expect(screen.getByRole('button', { name: 'freshness.copyTextAction' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'dataSync.acceptRemote' })).not.toBeInTheDocument();
  });
});

describe('an exact list comparison saved for a hard question', () => {
  beforeEach(() => { process.env[ON_ENGINE] = 'hardQuestions'; actions = null; mockPathname = '/dashboard'; });
  afterEach(() => { delete process.env[ON_ENGINE]; mockPathname = '/dashboard'; });

  const question = { collection: 'hardQuestions', id: 'question-1' };
  const contested = 'Contested alternative', saved = 'Independent computer wording', written = 'Independent phone wording';
  const value = { userId: 'owner', title: 'Question', alternates: [contested], themeId: 'theme-1' };
  const field = (items: string[]) => ({ exists: true as const, value: items });

  async function waitingListReview() {
    const h = documentEngineHarness({ resource: question, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } }, {
      apply: (command, snapshot) => ({ kind: 'conflict', operationId: command.operationId, snapshot, conflicts: [{
        code: 'hard-question-field-review-changed', path: ['alternates'], base: field([contested]), mine: field([written]), theirs: field([contested, saved]),
        hardQuestionListVersions: { local: field([saved, written]), remote: field([contested, saved, written]), undecided: [contested] },
      }] }),
    });
    jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
    const tree = () => <DataEngineProvider><Actions /><EngineConflictBanner pollMs={50} /></DataEngineProvider>;
    const view = render(tree());
    await waitFor(() => expect(actions?.ready).toBe(true));
    const editor = await h.engine.openEditor(question, editorIdentity('test-tab', question, 'default', 'list-choice'));
    h.silentRemote({ alternates: [contested, saved] });
    await act(async () => {
      await editor.edit({ ...value, alternates: [written] });
      await editor.save();
      await settleEngine();
      editor.close({ flush: false });
    });
    await screen.findByText(new RegExp(written));
    return { h, tree, view };
  }

  it('points to the question and keeps the words copyable without offering a generic server choice', async () => {
    await waitingListReview();
    expect(screen.getByRole('link', { name: 'dataSync.openToDecide' })).toHaveAttribute('href', '/care/questions/theme-1/question-1');
    expect(screen.getByRole('button', { name: 'freshness.copyTextAction' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'dataSync.acceptRemote' })).not.toBeInTheDocument();
    expect(screen.getByText('dataSync.screenReviewBody')).toBeInTheDocument();
  });

  it('keeps later unsent words visible even when the question can compare the saved list', async () => {
    const { h, tree, view } = await waitingListReview();
    const source = (await h.engine.listRecoverable(question))[0];
    if (!source) throw new Error('Expected the saved list checkpoint');
    const editor = await h.engine.openEditor(question, source.record.editorId);
    const later = 'Unsent detail after the comparison request';
    await act(async () => {
      await editor.edit({ ...editor.getState().checkpoint.draft!, detail: later });
      editor.close({ flush: false });
      await settleEngine();
    });
    await screen.findByText(new RegExp(later));
    mockPathname = '/care/questions/theme-1/question-1';
    view.rerender(tree());
    expect(screen.getByText(new RegExp(later))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'freshness.copyTextAction' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'dataSync.acceptRemote' })).not.toBeInTheDocument();
  });

  it('leaves the exact choice to the question screen and restores discovery on leaving', async () => {
    const { h, tree, view } = await waitingListReview();
    mockPathname = '/care/questions/old-theme/question-1';
    view.rerender(tree());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(await h.commits.list('owner')).toContainEqual(expect.objectContaining({ state: 'conflict' }));
    mockPathname = '/dashboard';
    view.rerender(tree());
    expect(screen.getByRole('link', { name: 'dataSync.openToDecide' })).toBeInTheDocument();
  });
});


describe('a request refused locally before transport preparation', () => {
  beforeEach(() => { process.env[ON_ENGINE] = 'studyNotes'; actions = null; mockPathname = '/settings/user'; });
  afterEach(() => { delete process.env[ON_ENGINE]; });
  const refusedWithoutReceipt = async () => {
    const h = setup();
    await waitFor(() => expect(actions?.ready).toBe(true));
    await act(async () => { await actions!.commit(resource, current => ({ ...current!, materialIds: ['material'] })); await settleEngine(); });
    expect((await h.commits.list('owner'))[0]).toMatchObject({ state: 'refused', result: { kind: 'refused', code: 'relation-owner-required' } });
    expect(await h.engine.listPending()).toEqual([]);
    expect(h.transport.send).not.toHaveBeenCalled();
    return h;
  };

  it('names the saved refusal without claiming that another device changed the text', async () => {
    await refusedWithoutReceipt();
    await screen.findByText('dataSync.phase.refused');
    expect(screen.queryByText('freshness.conflictTitle')).not.toBeInTheDocument();
    await confirmTextAction('dataSync.acceptRemote');
    await waitFor(() => expect(screen.queryByText('dataSync.phase.refused')).not.toBeInTheDocument());
  });

  it('requires deciding the refused request before capturing a further one-shot edit', async () => {
    const h = await refusedWithoutReceipt();
    await expect(actions!.commit(resource, current => ({ ...current!, content: 'Next words' }))).rejects.toMatchObject({ code: 'decision-required' });
    expect(await h.commits.list('owner')).toHaveLength(1);
  });
});


/** A document may adopt a closed one-shot request; that is still one question for the person. */
describe('one-shot answers on their answering document screen', () => {
  beforeEach(() => { process.env[ON_ENGINE] = 'studyNotes'; actions = null; mockPathname = '/settings'; });
  afterEach(() => { delete process.env[ON_ENGINE]; mockPathname = '/dashboard'; });

  function AnsweringNote() {
    const document = useDataDocument(resource);
    return <section aria-label="Answering note">
      <h2>{String(document.data?.content ?? '')}</h2>
      <DataSyncStatus subject={document.recoveryIdentity} status={document.status} error={document.error}
        onKeepLocal={document.keepLocal} onAcceptRemote={document.acceptRemote} onRetry={document.retry} />
    </section>;
  }

  function twoNotes() {
    const first = { ...resource, id: 'a-stalled' };
    const initial = { resource, value: stored, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };
    const h = documentEngineHarness(initial, { readInitial: ref => ({ ...initial, resource: ref }) });
    jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
    const tree = (open: boolean) => <DataEngineProvider><Actions />{open && <AnsweringNote />}<EngineConflictBanner pollMs={60_000} /></DataEngineProvider>;
    const view = render(tree(false));
    const gate = deferred();
    const send = jest.mocked(h.transport.send).getMockImplementation()!;
    return { h, first, tree, view, gate, send };
  }

  it('opens a previously saved draft while a different note is still sending', async () => {
    const { h, first, tree, view, gate, send } = twoNotes();
    try {
      await waitFor(() => expect(actions?.ready).toBe(true));
      const sending = await h.engine.openEditor(first, editorIdentity('tab', first, 'default', 'earlier'));
      const reading = await h.engine.openEditor(resource, editorIdentity('tab', resource, 'default', 'later'));
      await act(async () => {
        h.engine.setOnline(false);
        await sending.edit({ ...stored, content: 'Work in another note' }); await sending.save();
        // Each document can send its first request independently. The second edit
        // still belongs to the local copy while the first pass waits for the other note.
        await reading.edit({ ...stored, content: 'Earlier saved words' }); await reading.save();
        await reading.edit({ ...stored, content: 'Words kept on this device' }); await reading.save();
        sending.close({ flush: false }); reading.close({ flush: false });
        await settleEngine();
      });
      jest.mocked(h.transport.send).mockImplementation(async command => {
        if (command.resource.id === first.id) await gate.promise;
        return send(command);
      });
      await act(async () => { h.engine.setOnline(true); await settleEngine(); });
      await waitFor(() => expect(h.transport.send).toHaveBeenCalledWith(expect.objectContaining({ resource: first })));
      await waitFor(() => expect(h.server.value?.content).toBe('Earlier saved words'));
      mockPathname = '/studies/note-1';
      view.rerender(tree(true));
      await screen.findByRole('heading', { name: 'Words kept on this device' });
      expect(h.server.value?.content).toBe('Earlier saved words');
      expect(h.transport.send).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => { gate.resolve(); await h.engine.retry(); await settleEngine(); });
      view.unmount();
    }
    expect(h.server.value?.content).toBe('Words kept on this device');
  });

  it.each(['conflict', 'refused'] as const)('shows the %s answer while a different note is still sending', async answer => {
    const { h, first, view, gate, send } = twoNotes();
    try {
      await waitFor(() => expect(actions?.ready).toBe(true));
      const sending = await h.engine.openEditor(first, editorIdentity('tab', first, 'default', 'earlier'));
      await act(async () => {
        h.engine.setOnline(false);
        await sending.edit({ ...stored, content: 'Work in another note' }); await sending.save();
        await actions!.commit(resource, current => ({ ...current!, content: 'The words I sent' }));
        sending.close({ flush: false });
        await settleEngine();
      });
      if (answer === 'conflict') h.silentRemote({ content: 'The phone words' });
      jest.mocked(h.transport.send).mockImplementation(async command => {
        if (command.resource.id === first.id) await gate.promise;
        else if (answer === 'refused') return { kind: 'refused', operationId: command.operationId, code: 'invalid-document' };
        return send(command);
      });
      await act(async () => { h.engine.setOnline(true); await settleEngine(); });
      await waitFor(async () => expect((await h.engine.listPending()).map(entry => entry.state)).toEqual(expect.arrayContaining(['sending', answer])));
      await screen.findByText(answer === 'refused' ? 'dataSync.phase.refused' : 'freshness.conflictTitle');
      expect(screen.getByText(/The words I sent/)).toBeInTheDocument();
    } finally {
      await act(async () => { gate.resolve(); await h.engine.retry(); await settleEngine(); });
      view.unmount();
    }
  });

  async function waitingAction(beforeCapture?: (h: ReturnType<typeof documentEngineHarness>) => Promise<void>) {
    const h = documentEngineHarness({ resource, value: stored, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
    jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
    const tree = (open: boolean, pollMs: number) => <DataEngineProvider><Actions />{open && <AnsweringNote />}<EngineConflictBanner pollMs={pollMs} /></DataEngineProvider>;
    const view = render(tree(false, 50));
    await waitFor(() => expect(actions?.ready).toBe(true));
    if (beforeCapture) await beforeCapture(h);
    h.silentRemote({ content: 'Accepted phone words' });
    await act(async () => {
      await actions!.commit(resource, current => ({ ...current!, content: 'Saved action words' }));
      await settleEngine(); await settleEngine();
    });
    await screen.findByText(/Saved action words/);
    return { h, view, tree };
  }

  it('shows one decision after the document adopts the answered one-shot request and restores global discovery on leaving', async () => {
    const { h, view, tree } = await waitingAction();
    expect(screen.getAllByRole('button', { name: 'dataSync.useLocalVersion' })).toHaveLength(1);
    mockPathname = '/studies/note-1';
    view.rerender(tree(true, 60_000));
    await screen.findByRole('heading', { name: 'Saved action words' });
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'freshness.conflictKeepMine' })).toHaveLength(1), { timeout: 300 });
    expect(h.engine.getOpenAnswers()).toEqual([resource]);
    mockPathname = '/settings';
    view.rerender(tree(false, 60_000));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'dataSync.useLocalVersion' })).toHaveLength(1), { timeout: 300 });
    expect(screen.getByText(/Saved action words/)).toBeInTheDocument();
    expect(await h.commits.list('owner')).toHaveLength(1);
    expect(h.server.value?.content).toBe('Accepted phone words');
    view.unmount();
  });

  it('keeps unseen words visible when the screen holds the same request but a different draft', async () => {
    const { h, view, tree } = await waitingAction();
    mockPathname = '/studies/note-1'; view.rerender(tree(true, 50));
    await screen.findByRole('heading', { name: 'Saved action words' });
    const saved = (await h.engine.listRecoverable(resource)).find(({ record }) => isOneShotRecord(record));
    if (!saved) throw new Error('Expected the saved action checkpoint');
    const reopened = await h.engine.openEditor(resource, saved.record.editorId);
    await act(async () => {
      await reopened.edit({ ...reopened.getState().checkpoint.draft!, content: 'Unseen ordinary words' });
      reopened.close({ flush: false }); await settleEngine();
    });
    await screen.findByText(/Unseen ordinary words/);
    expect(screen.getByRole('heading', { name: 'Saved action words' })).toBeInTheDocument();
    expect(await h.commits.list('owner')).toHaveLength(1);
    view.unmount();
  });

  it.each(['action', 'document'])('keeps an independent %s request visible while the screen holds only the earlier answer', async slot => {
    let late: ManagedEditor | null = null;
    const { h, view, tree } = await waitingAction(async harness => {
      late = await harness.engine.openEditor(resource, editorIdentity('test-tab', resource, slot, 'unseen'));
      await late.edit({ ...stored, content: 'Independent saved words' });
    });
    mockPathname = '/studies/note-1'; view.rerender(tree(true, 50));
    await screen.findByRole('heading', { name: 'Saved action words' });
    await act(async () => {
      await late!.save(); late!.close({ flush: false });
      await settleEngine(); await h.engine.retry(); await settleEngine();
    });
    const pending = await h.commits.list('owner');
    expect(pending).toHaveLength(2);
    expect(pending.map(request => request.state)).toEqual(['conflict', 'conflict']);
    await screen.findByText(/Independent saved words/);
    expect(screen.getByRole('heading', { name: 'Saved action words' })).toBeInTheDocument();
    view.unmount();
  });
});
