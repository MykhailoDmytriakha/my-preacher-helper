import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';

import { EngineConflictBanner } from '@/components/EngineConflictBanner';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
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
