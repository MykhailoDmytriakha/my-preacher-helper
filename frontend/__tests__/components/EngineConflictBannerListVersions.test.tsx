import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { toast } from 'sonner';

import { EngineConflictBanner } from '@/components/EngineConflictBanner';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { ACTION_SLOT, editorIdentity } from '@/data-engine/editorIdentity';
import { DataEngineProvider, useDocumentActions } from '@/data-engine/react.client';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('next/navigation', () => ({ usePathname: () => '/care/word/own-topic' }));

const onEngine = 'NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS';
const timestamp = '2026-11-29T00:00:00.000Z';
const john = { bible: 'kjv', book: 'John', chapter: 3 };
const chapters = { ...john, toChapter: 4 };
const verse = { ...john, fromVerse: 16 };
const next = { ...john, chapter: 5 };
const originalChain = [chapters, verse, next];
const owner = { userId: 'owner', createdAt: timestamp, updatedAt: timestamp };
let actions: ReturnType<typeof useDocumentActions> | undefined;

function Actions() {
  const current = useDocumentActions();
  useEffect(() => { actions = current; });
  return null;
}

async function open(collection: string, value: DocumentData) {
  process.env[onEngine] = collection;
  const resource = { collection, id: 'own-topic' };
  const harness = documentEngineHarness({ resource, value: { ...owner, ...value },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><Actions /><EngineConflictBanner pollMs={25} /></DataEngineProvider>);
  await waitFor(() => expect(actions?.ready).toBe(true));
  return { harness, resource };
}

async function shortenOnOtherDevice(harness: ReturnType<typeof documentEngineHarness>, resource: ResourceRef, ref: typeof john) {
  const result = await harness.transport.send({
    kind: 'update', protocol: 1, owner: 'owner', resource, operationId: 'other-device', generation: 'g1', dependsOn: [],
    changes: [
      { path: ['refs'], before: { exists: true, value: originalChain }, after: { exists: false } },
      { path: ['ref'], before: { exists: false }, after: { exists: true, value: ref } },
    ],
  });
  expect(result.kind).toBe('acknowledged');
}

async function compare() {
  const section = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  return { mine: within(section).getByLabelText('dataSync.yourVersion'), stored: within(section).getByLabelText('dataSync.storedVersion') };
}

afterEach(() => {
  jest.restoreAllMocks();
  actions = undefined;
  delete process.env[onEngine];
});

it.each(['local', 'stored'])('shows both ways the same chain was shortened before using %s', async choice => {
  const { harness, resource } = await open('occasionPlaces', { occasionId: 'topic', refs: originalChain });
  await shortenOnOtherDevice(harness, resource, chapters);
  await act(async () => {
    await actions!.commit(resource, () => ({ ...owner, occasionId: 'topic', ref: verse }));
    await settleEngine();
  });
  await screen.findByText('freshness.conflictTitle');
  const { mine, stored } = await compare();
  expect(mine).toHaveTextContent('John 3:16');
  expect(stored).toHaveTextContent('John 3-4');
  expect(stored).not.toHaveTextContent('3:16');
  expect(mine).not.toHaveTextContent('occasionId');

  fireEvent.click(screen.getByRole('button', { name: choice === 'local' ? 'dataSync.useLocalVersion' : 'dataSync.useStoredVersion' }));
  if (choice === 'stored') {
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'common.discardText.confirm' }));
  }
  await waitFor(() => expect(screen.queryByText('freshness.conflictTitle')).not.toBeInTheDocument());
  expect(harness.server.value?.ref).toEqual(choice === 'local' ? verse : chapters);
  expect(harness.server.value?.refs).toBeUndefined();
});

it('shows the whole ordered chain against a single reference even when only refs conflicts', async () => {
  const { harness, resource } = await open('occasionPlaces', { occasionId: 'topic', refs: originalChain });
  await shortenOnOtherDevice(harness, resource, verse);
  await act(async () => {
    await actions!.commit(resource, current => ({ ...current!, refs: [chapters, next] }));
    await settleEngine();
  });
  const { mine, stored } = await compare();
  expect(mine.textContent?.split('\n')).toEqual(['John 3-4', 'John 5']);
  expect(stored).toHaveTextContent('John 3:16');
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.useLocalVersion' }));
  await waitFor(() => expect(harness.server.value?.refs).toEqual([chapters, next]));
  expect(harness.server.value?.ref).toBeUndefined();
});

it('shows both authored names for another list document with no specialist comparison', async () => {
  const { harness, resource } = await open('occasionTopics', { name: 'Opening topic' });
  harness.silentRemote({ name: 'Name kept on the first device' });
  await act(async () => {
    await actions!.commit(resource, current => ({ ...current!, name: 'Name from this device' }));
    await settleEngine();
  });
  const { mine, stored } = await compare();
  expect(mine).toHaveTextContent('Name from this device');
  expect(stored).toHaveTextContent('Name kept on the first device');
  expect(stored).not.toHaveTextContent('Opening topic');
});

it('keeps the comparison absent when an ordinary list change is saved without a conflict', async () => {
  const { harness, resource } = await open('occasionTopics', { name: 'Opening topic' });
  await act(async () => {
    await actions!.commit(resource, current => ({ ...current!, name: 'Saved without a conflict' }));
    await settleEngine();
  });
  await waitFor(() => expect(harness.server.value?.name).toBe('Saved without a conflict'));
  expect(screen.queryByRole('region', { name: 'dataSync.versionComparison' })).not.toBeInTheDocument();
  expect(screen.queryByText('freshness.conflictTitle')).not.toBeInTheDocument();
});

it('does not describe a shortened list as absent when its remaining row is unchanged', async () => {
  const opening = { id: 'opening-step', title: 'Opening prayer', body: 'Opening words' };
  const remaining = { id: 'last-step', title: 'Closing prayer', body: 'Closing words' };
  const { harness, resource } = await open('serviceOrders', { title: 'Sunday evening', rank: 1, steps: [opening, remaining] });
  harness.silentRemote({ steps: [{ ...opening, body: 'Edited opening prayer' }, remaining] });
  await act(async () => {
    await actions!.commit(resource, current => ({ ...current!, steps: [remaining] }));
    await settleEngine();
  });
  const { mine, stored } = await compare();
  expect(mine).toHaveTextContent('Closing prayer');
  expect(mine).not.toHaveTextContent('legacyRecovery.absent');
  expect(stored).toHaveTextContent('Edited opening prayer');
});

it('keeps the local edit until a new saved passage has been reviewed', async () => {
  const warning = 'saved-version-changed';
  jest.spyOn(toast, 'error').mockReturnValue(warning);
  const dismiss = jest.spyOn(toast, 'dismiss');
  const local = { ...john, fromVerse: 18 };
  const { harness, resource } = await open('occasionPlaces', { occasionId: 'topic', ref: chapters });
  const freshReads = () => jest.mocked(harness.transport.read).mock.calls.filter(([, target, options]) =>
    target.collection === resource.collection && target.id === resource.id && options?.fresh);
  harness.silentRemote({ ref: verse });
  await act(async () => {
    await actions!.commit(resource, current => ({ ...current!, ref: local }));
    await settleEngine();
  });
  expect((await compare()).stored).toHaveTextContent('John 3:16');
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.useStoredVersion' }));
  const dialog = await screen.findByRole('dialog');
  expect(freshReads()).toHaveLength(0);
  harness.silentRemote({ ref: next });
  fireEvent.click(within(dialog).getByRole('button', { name: 'common.discardText.confirm' }));

  await waitFor(() => expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent('John 5'));
  expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('John 3:18');
  expect((await harness.engine.listRecoverable(resource)).some(({ record }) => record.checkpoint.draft?.ref)).toBe(true);
  expect(harness.server.value?.ref).toEqual(next);

  expect(freshReads()).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.useStoredVersion' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'common.discardText.confirm' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'dataSync.versionComparison' })).not.toBeInTheDocument());
  expect(await harness.engine.listRecoverable(resource)).toHaveLength(0);
  expect(freshReads()).toHaveLength(2);
  expect(dismiss).toHaveBeenCalledWith(warning);
  expect(harness.server.value?.ref).toEqual(next);
});

it('keeps both compared copies available when the user is offline at confirmation', async () => {
  const { harness, resource } = await open('occasionPlaces', { occasionId: 'topic', ref: chapters });
  harness.silentRemote({ ref: verse });
  await act(async () => {
    await actions!.commit(resource, current => ({ ...current!, ref: next }));
    await settleEngine();
  });
  await compare();
  await act(async () => {
    harness.engine.setOnline(false);
    await settleEngine();
  });
  const errorToast = jest.spyOn(toast, 'error').mockReturnValue(0);
  try {
    fireEvent.click(screen.getByRole('button', { name: 'dataSync.useStoredVersion' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'common.discardText.confirm' }));
    await waitFor(() => expect(errorToast).toHaveBeenCalledWith('dataSync.failure.freshReadRequired'));
    expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent('John 5');
    expect(screen.getByLabelText('dataSync.storedVersion')).toHaveTextContent('John 3:16');
    expect((await harness.engine.listRecoverable(resource)).some(({ record }) => record.checkpoint.draft?.ref)).toBe(true);
  } finally {
    errorToast.mockRestore();
  }
});

it('reports an unseen deletion before removing the local saved edit', async () => {
  const { harness, resource } = await open('occasionPlaces', { occasionId: 'topic', ref: chapters });
  harness.silentRemote({ ref: verse });
  await act(async () => {
    await actions!.commit(resource, current => ({ ...current!, ref: next }));
    await settleEngine();
  });
  await compare();
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.useStoredVersion' }));
  const dialog = await screen.findByRole('dialog');
  harness.silentRemoteDelete();
  fireEvent.click(within(dialog).getByRole('button', { name: 'common.discardText.confirm' }));
  await screen.findByText('freshness.deletedElsewhereTitle');
  const [retained] = await harness.engine.listRecoverable(resource);
  expect(retained.record.checkpoint.draft?.ref).toEqual(next);
  expect(retained.record.checkpoint.remoteCandidate?.metadata?.deleted).toBe(true);
});

it('does not cancel a separate local Save captured during verification of the shown version', async () => {
  const { harness, resource } = await open('occasionPlaces', { occasionId: 'topic', ref: chapters });
  harness.silentRemote({ ref: verse });
  await act(async () => {
    await actions!.commit(resource, current => ({ ...current!, ref: { ...john, fromVerse: 18 } }));
    await settleEngine();
  });
  await compare();
  const [root] = await harness.commits.list('owner');
  expect(root.state).toBe('conflict');
  const value = { ...root.value!, ref: next };
  const late = { ...root, id: 'other-local-save', editorId: editorIdentity('other-tab', resource, ACTION_SLOT, 'later'),
    editGeneration: 1, predecessor: root.id, revision: 0, initialized: false, value, intended: value, command: null,
    submitted: null, state: 'queued' as const, result: null, unfinalized: [] };
  const read = jest.mocked(harness.transport.read);
  const live = read.getMockImplementation()!;
  read.mockImplementation(async (owner, target, options) => {
    if (options?.fresh) await harness.commits.create(late);
    return live(owner, target, options);
  });
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.useStoredVersion' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'common.discardText.confirm' }));
  await waitFor(() => expect(read.mock.calls.some(([, , options]) => options?.fresh)).toBe(true));
  await act(async () => { await settleEngine(); await settleEngine(); });
  const remaining = await harness.commits.list('owner');
  expect(remaining.find(request => request.id === late.id)).toMatchObject({ state: 'queued', value });
  expect(remaining.find(request => request.id === root.id)?.state).toBe('conflict');
});
