import { request as storedRequest, seedRequest } from '@test-utils/checkpointFixtures';
import { membershipEngineHarness } from '@test-utils/membershipEngineHarness';

import { documentEngineHarness, settleEngine } from '../../../test-utils/documentEngineHarness';
import { retirableEditorIdentity } from '../editorIdentity';
import type { CollectionState } from '../collections';
import type { ResourceSnapshot } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
const resource = { collection: 'groups', id: 'g' };
const value = { userId: 'owner', title: 'Original', status: 'draft', flow: [], templates: [], createdAt: 'now', updatedAt: 'now' };
const metadata = { protocol: 1 as const, generation: 'g', revision: 1, deleted: false };

it('updates an already-open list when work is submitted offline, without changing confirmed rows', async () => {
  const harness = documentEngineHarness({ resource, value, metadata });
  const engine = harness.createBrowser({ withCollections: true }).engine;
  engine.setOnline(false); engine.setOwner('owner');
  const listener = jest.fn<void, [CollectionState]>();
  const stop = engine.watchCollection('groups', listener);
  await settleEngine();
  const editor = await engine.openEditor(resource, 'editor');
  await editor.commit(current => ({ ...current, title: 'Queued' }));
  await settleEngine();
  const state = listener.mock.calls.at(-1)![0];
  expect(state.snapshots[0].value?.title).toBe('Original');
  expect(state.documents?.[0]).toMatchObject({ value: { title: 'Queued' }, pending: true });
  expect((await engine.readCollection('groups')).documents?.[0].value?.title).toBe('Queued');
  expect(harness.transport.send).not.toHaveBeenCalled();
  stop(); const count = listener.mock.calls.length;
  await editor.commit(current => ({ ...current, title: 'Next' })); await settleEngine();
  expect(listener).toHaveBeenCalledTimes(count);
  engine.dispose();
});

it('publishes the complete group list once when a batch of stored refusals is replayed', async () => {
  const harness = documentEngineHarness({ resource, value, metadata });
  const browser = harness.createBrowser({ withCollections: true });
  const { engine } = browser;
  engine.setOnline(false);
  engine.setOwner('owner');
  try {
    await engine.retry();
    const listener = jest.fn<void, [CollectionState]>();
    const stop = engine.watchCollection('groups', listener);
    try {
      await settleEngine();
      const original = listener.mock.calls.at(-1)?.[0];
      expect(original?.documents?.[0].value?.title).toBe('Original');
      listener.mockClear();

      for (let index = 0; index < 40; index += 1) {
        const address = { collection: 'groups', id: 'old-group-' + index };
        const opening = { resource: address, value: { ...value, title: address.id }, metadata };
        const request = storedRequest('refused-' + index, browser.editorId(address));
        seedRequest(harness.storage, { ...request, baseline: opening, working: opening, value: { ...opening.value, title: 'Attempted title' },
          state: 'refused', result: { kind: 'refused', operationId: request.id, code: 'invalid-document' } });
      }

      await engine.retry();
      await settleEngine();

      expect(listener).toHaveBeenCalledTimes(1);
      const { snapshots, documents } = listener.mock.calls[0][0];
      expect(snapshots).toEqual(original?.snapshots);
      expect(documents?.filter(row => row.needsAttention)).toHaveLength(40);
      expect(harness.transport.send).not.toHaveBeenCalled();
    } finally { stop(); }
  } finally { browser.dispose(); }
});

it('restores queued creation in an incomplete offline list after restart and confirms it on reconnect', async () => {
  const harness = documentEngineHarness({ resource, value: null, metadata: null });
  let engine = harness.createBrowser({ withCollections: true }).engine;
  engine.setOnline(false); engine.setOwner('owner');
  const editor = await engine.createEditor(resource, 'creator');
  await editor.commit(() => value); await editor.close({ flush: false }); engine.dispose();
  engine = harness.createBrowser({ withCollections: true }).engine;
  engine.setOnline(false); engine.setOwner('owner');
  const listener = jest.fn<void, [CollectionState]>();
  engine.watchCollection('groups', listener); await settleEngine();
  expect(listener.mock.calls.at(-1)![0]).toMatchObject({ complete: false, freshness: 'unknown',
    documents: [{ resource, value, pending: true }] });
  expect(await engine.readCollection('groups')).toMatchObject({ complete: false, freshness: 'unknown',
    documents: [{ resource, value, pending: true }] });
  engine.setOnline(true); await engine.retry(); await settleEngine();
  const state = await engine.refreshCollection('groups');
  expect(state).toMatchObject({ complete: true, freshness: 'server', documents: [{ value, pending: false }] });
  expect(listener.mock.calls.at(-1)![0].documents?.[0]).toMatchObject({ value, pending: false });
  engine.dispose();
});

it.each([false, true])('keeps a saved offline series, its rename and its membership out of recovery across restart (moving: %s)', async moving => {
  const series = { collection: 'series', id: 'new-series' };
  const olderSeries = { collection: 'series', id: 'older-series' };
  const sermon = { collection: 'sermons', id: 'existing-sermon' };
  const initialSeries = { userId: 'owner', title: 'Offline series', theme: 'Offline series', bookOrTopic: 'Ruth', status: 'draft',
    items: [], sermonIds: [], createdAt: 'now', updatedAt: 'now' };
  const snapshots: ResourceSnapshot[] = [{ resource: sermon, metadata,
    value: { userId: 'owner', title: 'Existing sermon', date: '2026-12-03', verse: 'Ruth 1:1', thoughts: [] } }];
  if (moving) snapshots.push({ resource: olderSeries, metadata, value: { ...initialSeries, title: 'Other series', theme: 'Other series',
    items: [{ id: 'sermon-' + sermon.id, type: 'sermon', refId: sermon.id, position: 1 }], sermonIds: [sermon.id] } });
  const harness = membershipEngineHarness(snapshots);
  const first = harness.createBrowser(), { engine } = first;
  engine.setOwner('owner');
  try {
    await engine.refreshCollection('series');
    engine.setOnline(false);
    const creator = await engine.createEditor(series, retirableEditorIdentity('before-reload', series, 'series-create', 'create'));
    await creator.commit(() => initialSeries);
    creator.close({ flush: false });
    const detail = await engine.openEditor(series, retirableEditorIdentity('before-reload', series, 'default', 'detail'));
    const metadataForm = detail.form('series-metadata', ['title', 'theme', 'description', 'bookOrTopic', 'status', 'color', 'startDate', 'duration'].map(field => [field]));
    await metadataForm.begin();
    await metadataForm.save(current => ({ ...current, title: 'Renamed series', theme: 'Renamed series' }), { documentMetadata: { time: null } });
    const members = await engine.beginMembership();
    await members.update({ kind: 'assign', targetId: series.id, refs: [{ type: 'sermon', refId: sermon.id }] });
    expect(await members.save(null)).toHaveLength(moving ? 2 : 1);
    engine.releaseMembership(members.getState().record.scopeId);
    expect(jest.mocked(harness.transport.send)).not.toHaveBeenCalled();
  } finally { first.dispose(); }

  const second = harness.createBrowser();
  second.engine.setOnline(false);
  second.engine.setOwner('owner');
  try {
    const detail = await second.engine.openEditor(series, retirableEditorIdentity('after-reload', series, 'default', 'detail'));
    expect(detail.getState().checkpoint.draft).toMatchObject({ title: 'Renamed series', items: [{ type: 'sermon', refId: sermon.id }] });
    expect(await second.engine.listRecoveryChoices(series)).toEqual([]);
    expect(await second.engine.listMembershipRecoveryChoices()).toEqual([]);
    detail.close({ flush: false });
    await second.engine.retry(); await settleEngine();
    expect(await second.engine.listRecoveryChoices()).toEqual([]);
    expect(jest.mocked(harness.transport.send)).not.toHaveBeenCalled();

    second.engine.setOnline(true);
    await second.engine.retry(); await settleEngine();
    expect(harness.read(series).value).toMatchObject({ title: 'Renamed series', items: [{ type: 'sermon', refId: sermon.id }] });
    if (moving) expect(harness.read(olderSeries).value?.items).toEqual([]);
    expect(await second.engine.listRecoveryChoices()).toEqual([]);
  } finally { second.dispose(); }
});

it('notifies an open series recovery list when delivery retries are exhausted', async () => {
  const harness = membershipEngineHarness([]);
  const browser = harness.createBrowser();
  browser.engine.setOnline(false);
  browser.engine.setOwner('owner');
  try {
    const updated = jest.fn();
    const stop = browser.engine.subscribeCollectionRecoveryChanges('series', updated);
    const unrelated = jest.fn();
    const stopUnrelated = browser.engine.subscribeCollectionRecoveryChanges('groups', unrelated);
    try {
      const send = jest.mocked(harness.transport.send);
      const deliver = send.getMockImplementation()!;
      send.mockRejectedValue(new Error('No reply'));
      const address = { collection: 'series', id: 'series-with-unanswered-write' };
      await harness.runtime.submit({ protocol: 1, owner: 'owner', operationId: 'new-series-write', resource: address,
        generation: null, kind: 'create', dependsOn: [], value: { userId: 'owner', title: 'Series', theme: 'Theme', bookOrTopic: 'Ruth',
          status: 'draft', items: [], sermonIds: [], createdAt: 'now', updatedAt: 'now' } });
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        await harness.runtime.drain();
        expect(updated).not.toHaveBeenCalled();
      }
      await harness.runtime.drain();
      expect(browser.engine.getPending()).toEqual([expect.objectContaining({ state: 'unknown', attempts: 4 })]);
      expect(updated).toHaveBeenCalledTimes(1);

      send.mockImplementation(deliver);
      await harness.runtime.drain();
      expect(browser.engine.getPending()).toEqual([expect.objectContaining({ state: 'acknowledged' })]);
      expect(updated).toHaveBeenCalledTimes(2);
      expect(unrelated).not.toHaveBeenCalled();
    } finally { stop(); stopUnrelated(); }
  } finally { browser.dispose(); }
});

it('fences an old collection subscription when the owner changes', async () => {
  const harness = documentEngineHarness({ resource, value, metadata });
  const engine = harness.createBrowser({ withCollections: true }).engine;
  engine.setOnline(false); engine.setOwner('owner');
  const listener = jest.fn<void, [CollectionState]>();
  engine.watchCollection('groups', listener); await settleEngine();
  engine.setOwner('other'); const count = listener.mock.calls.length;
  const other = jest.fn<void, [CollectionState]>();
  engine.watchCollection('groups', other); await settleEngine();
  expect(listener).toHaveBeenCalledTimes(count);
  expect(other.mock.calls.at(-1)![0].documents).toEqual([]);
  engine.dispose();
});
