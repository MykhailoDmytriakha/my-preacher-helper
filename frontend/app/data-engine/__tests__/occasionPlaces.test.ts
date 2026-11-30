import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { collectionDocumentViews } from '../collectionView';
import { CommitQueue, createMemoryCommitStore } from '../commits';
import { EditorController } from '../controller';
import { ACTION_SLOT } from '../editorIdentity';
import { isEngineOwned } from '../engineOwnedCollections';
import { applyCommand, getResourcePolicy } from '../protocol';
import { validateResourceDocument } from '../resourceSchemas';
import { DataEngineRuntime } from '../runtime';
import { DataSession } from '../session';
import { submittedWorkCheckpoint } from '../submittedWork';

import type { BrowserDataEngine } from '../browser.client';
import type { JournalEntry, ResourceSnapshot } from '../types';
import { CHAIN_PLACES_MAX } from '@/utils/occasionChain';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

/**
 * The pastor's own places in a topic of the word for the occasion (`hooks/useOccasionPlaces.ts`):
 * one document per place, written only through the engine, made and removed, never edited.
 */
const place = (overrides: Record<string, unknown> = {}) => ({
  userId: 'owner',
  occasionId: 'assurance',
  ref: { bible: 'rst', book: 'Romans', chapter: 8, fromVerse: 16 },
  createdAt: '2026-11-10T00:00:00.000Z',
  updatedAt: '2026-11-10T00:00:00.000Z',
  ...overrides,
});

const resource = { collection: 'occasionPlaces', id: 'offline-place' };
const absent = { resource, value: null, metadata: null };

async function addPlace(browser: BrowserDataEngine) {
  const creator = await browser.engine.createEditor(resource, browser.editorId(resource, ACTION_SLOT));
  await creator.commit(() => place());
  await creator.close({ flush: false });
}

async function openPendingPlace() {
  let server: ResourceSnapshot = absent;
  let sequence = 0;
  const journal = new Map<string, JournalEntry>();
  const runtime = new DataEngineRuntime({
    journal: {
      list: async () => [...journal.values()],
      put: async entry => { journal.set(entry.command.operationId, entry); },
      remove: async (_owner, operation) => { journal.delete(operation); },
    },
    transport: { read: async () => server, send: async command => {
      const result = applyCommand(command, server);
      if (result.kind === 'acknowledged') server = result.snapshot;
      return result;
    } },
  });
  const queue = new CommitQueue({ store: createMemoryCommitStore(), runtime, operationId: () => 'place-' + ++sequence,
    readConfirmed: async () => server });
  runtime.setOwner('owner');
  queue.setOwner('owner');
  const creation = new DataSession(absent);
  creation.edit(place());
  const parent = (await queue.save('creator', creation.checkpoint()))!;
  const remover = await EditorController.open({ owner: 'owner', editorId: 'remover', snapshot: absent, runtime, commits: queue,
    submittedCheckpoint: submittedWorkCheckpoint('owner', resource, [parent])!,
    store: { read: async () => undefined, put: async () => undefined }, operationId: () => 'unused', isCurrentOwner: () => true });
  return { parent, remover, queue, runtime, stored: () => server };
}

describe('occasionPlaces — the pastor\'s own places', () => {
  it('is a collection the engine owns, its person writing the topic and the place and removing them', () => {
    expect(isEngineOwned('occasionPlaces')).toBe(true);
    const policy = getResourcePolicy('occasionPlaces');
    expect(policy.ownerField).toBe('userId');
    expect(policy.allowDelete).toBe(true);
    expect(policy.writableFields).toEqual(expect.arrayContaining(['occasionId', 'ref']));
  });

  it('keeps a place with its Bible, a chapter and optional verses', () => {
    expect(() => validateResourceDocument('occasionPlaces', place(), { kind: 'create' })).not.toThrow();
    expect(() => validateResourceDocument('occasionPlaces', place({ ref: { bible: 'kjv', book: 'Psalms', chapter: 23 } }), { kind: 'create' })).not.toThrow();
    expect(() => validateResourceDocument('occasionPlaces', place({ ref: { bible: 'ubio', book: 'John', chapter: 14, fromVerse: 1, toVerse: 3 } }), { kind: 'create' })).not.toThrow();
    // A run of whole chapters ("Мф 5-7") keeps its end.
    expect(() => validateResourceDocument('occasionPlaces', place({ ref: { bible: 'rst', book: 'Matthew', chapter: 5, toChapter: 7 } }), { kind: 'create' })).not.toThrow();
  });

  it('keeps a chain of places — every passage in `refs`, in order, and no `ref` — and refuses a chain of one, a broken link, both or neither', () => {
    const heb = { bible: 'rst', book: 'Hebrews', chapter: 9, fromVerse: 27 };
    const cor = { bible: 'rst', book: '1 Corinthians', chapter: 15, fromVerse: 53 };
    // Without `ref`: the app deployed before chains reads `ref` alone and folds documents of the same verses into one
    // place it removes together — a chain beginning with a passage it shows would go with it, unseen.
    const { ref: _plain, ...chain } = place();
    const chainOf = (refs: Record<string, string | number>[]) => ({ ...chain, refs });
    expect(getResourcePolicy('occasionPlaces').writableFields).toEqual(expect.arrayContaining(['refs']));
    expect(() => validateResourceDocument('occasionPlaces', chainOf([heb, cor]), { kind: 'create' })).not.toThrow();
    // The longest chain the form lets through is the longest the engine keeps.
    expect(() => validateResourceDocument('occasionPlaces', chainOf(Array.from({ length: CHAIN_PLACES_MAX }, () => cor)), { kind: 'create' })).not.toThrow();
    expect(() => validateResourceDocument('occasionPlaces', chainOf(Array.from({ length: CHAIN_PLACES_MAX + 1 }, () => cor)), { kind: 'create' })).toThrow();
    // A chain of one is not a chain; a broken link refuses the whole.
    expect(() => validateResourceDocument('occasionPlaces', chainOf([heb]), { kind: 'create' })).toThrow();
    expect(() => validateResourceDocument('occasionPlaces', chainOf([heb, { book: 'Romans', chapter: 8 }]), { kind: 'create' })).toThrow();
    // One of the two: a passage or a chain.
    expect(() => validateResourceDocument('occasionPlaces', place({ ref: heb, refs: [heb, cor] }), { kind: 'create' })).toThrow('A place is one passage (ref) or a chain (refs)');
    expect(() => validateResourceDocument('occasionPlaces', chain, { kind: 'create' })).toThrow('A place is one passage (ref) or a chain (refs)');
  });

  it('refuses an update that introduces both passage shapes or removes the last passage', () => {
    const value = place();
    const current = { resource, value, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };
    const command = { protocol: 1 as const, owner: 'owner', resource, operationId: 'invalid-place-update',
      dependsOn: [], kind: 'update' as const, generation: 'g1' };
    const refs = [value.ref, { ...value.ref, fromVerse: 17 }];
    const absent = { exists: false };
    const mixed = [{ path: ['refs'], before: absent, after: { exists: true, value: refs } }];
    const clear = [{ path: ['ref'], before: { exists: true, value: value.ref }, after: absent }];
    expect(applyCommand({ ...command, changes: mixed }, current)).toMatchObject({ kind: 'refused', code: 'invalid-document' });
    expect(applyCommand({ ...command, changes: clear }, current)).toMatchObject({ kind: 'refused', code: 'invalid-document' });
    expect(applyCommand({ ...command, changes: [...clear, ...mixed] }, current)).toMatchObject({
      kind: 'acknowledged', snapshot: { value: { refs } },
    });
    const legacy = { ...current, value: { ...value, refs } };
    const moved = [{ path: ['occasionId'], before: { exists: true, value: 'assurance' }, after: { exists: true, value: 'another' } }];
    expect(applyCommand({ ...command, changes: moved }, legacy)).toMatchObject({
      kind: 'acknowledged', snapshot: { value: { occasionId: 'another', ref: value.ref, refs } },
    });
  });

  it('refuses a place that does not say where it stands: no Bible, an unknown Bible, no chapter, no topic', () => {
    expect(() => validateResourceDocument('occasionPlaces', place({ ref: { book: 'Romans', chapter: 8 } }), { kind: 'create' })).toThrow();
    expect(() => validateResourceDocument('occasionPlaces', place({ ref: { bible: 'nrsv', book: 'Romans', chapter: 8 } }), { kind: 'create' })).toThrow();
    expect(() => validateResourceDocument('occasionPlaces', place({ ref: { bible: 'rst', book: 'Romans' } }), { kind: 'create' })).toThrow();
    expect(() => validateResourceDocument('occasionPlaces', place({ occasionId: '' }), { kind: 'create' })).toThrow();
    expect(() => validateResourceDocument('occasionPlaces', place({ note: 'words' }), { kind: 'create' })).toThrow('Unknown field in new document');
  });

  it('removes a locally added place before delivery and keeps it removed after reopening', async () => {
    const h = documentEngineHarness(absent);
    let browser = h.createBrowser();
    browser.engine.setOnline(false);
    browser.engine.setOwner('owner');
    try {
      await addPlace(browser);
      const remover = await browser.engine.openEditor(resource, browser.editorId(resource, ACTION_SLOT));
      expect(remover.getState().checkpoint.draft).toEqual(place());
      await expect(remover.remove()).resolves.toBeUndefined();
      expect(remover.getState().checkpoint.draft).toBeNull();
      await remover.close({ flush: false });
      expect(h.transport.send).not.toHaveBeenCalled();

      browser.dispose();
      await settleEngine();
      browser = h.createBrowser();
      browser.engine.setOnline(false);
      browser.engine.setOwner('owner');
      const reopened = await browser.engine.openEditor(resource, browser.editorId(resource, ACTION_SLOT));
      expect(reopened.getState().checkpoint.draft).toBeNull();
      browser.engine.setOnline(true);
      await browser.engine.retry();
      await settleEngine();

      expect(h.server.value).toBeNull();
      expect((await h.commits.list('owner')).every(request => ['acknowledged', 'cancelled'].includes(request.state))).toBe(true);
    } finally {
      browser.dispose();
      await settleEngine();
    }
  });

  it('waits for the exact creation response before delivering a removal', async () => {
    let started!: () => void;
    let release!: () => void;
    const sent = new Promise<void>(resolve => { started = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    const h = documentEngineHarness(absent, { apply: async (command, current) => {
      if (command.kind === 'create') {
        started();
        await held;
      }
      return applyCommand(command, current);
    } });
    const browser = h.createBrowser();
    browser.engine.setOnline(false);
    browser.engine.setOwner('owner');
    try {
      await addPlace(browser);
      browser.engine.setOnline(true);
      const delivery = browser.engine.retry();
      await sent;
      const remover = await browser.engine.openEditor(resource, browser.editorId(resource, ACTION_SLOT));
      await remover.remove();
      expect(remover.getState().checkpoint.draft).toBeNull();
      expect(h.transport.send).toHaveBeenCalledTimes(1);
      release();
      await delivery;
      await browser.engine.retry();
      await settleEngine();
      const commands = jest.mocked(h.transport.send).mock.calls.map(([command]) => command);
      expect(commands.map(command => command.kind)).toEqual(['create', 'delete']);
      expect(commands[1].generation).toBe(h.server.metadata?.generation);
      expect(h.server.metadata?.deleted).toBe(true);
    } finally {
      release();
      browser.dispose();
      await settleEngine();
    }
  });

  it('does not capture deletion of a pending creation already refused without a snapshot', async () => {
    const h = documentEngineHarness(absent, { apply: (command, current) => command.kind === 'create'
      ? { kind: 'refused', operationId: command.operationId, code: 'permission-denied' }
      : applyCommand(command, current) });
    const browser = h.createBrowser();
    browser.engine.setOnline(false);
    browser.engine.setOwner('owner');
    try {
      await addPlace(browser);
      const remover = await browser.engine.openEditor(resource, browser.editorId(resource, ACTION_SLOT));
      browser.engine.setOnline(true);
      await browser.engine.retry();
      await settleEngine();
      expect(remover.getState().result).toMatchObject({ kind: 'refused', code: 'permission-denied' });
      await expect(remover.remove()).rejects.toMatchObject({ code: 'pending-delivery-first' });
      expect(remover.getState().checkpoint.draft).toEqual(place());
      expect(await h.commits.list('owner')).toHaveLength(1);
    } finally {
      browser.dispose();
      await settleEngine();
    }
  });

  it('ends the removal without a delete command if the earlier creation was refused', async () => {
    const h = documentEngineHarness(absent, { apply: (command, current) => command.kind === 'create'
      ? { kind: 'refused', operationId: command.operationId, code: 'already-exists' }
      : applyCommand(command, current) });
    const browser = h.createBrowser();
    browser.engine.setOnline(false);
    browser.engine.setOwner('owner');
    try {
      await addPlace(browser);
      const remover = await browser.engine.openEditor(resource, browser.editorId(resource, ACTION_SLOT));
      await remover.remove();
      browser.engine.setOnline(true);
      await browser.engine.retry();
      await settleEngine();

      expect(jest.mocked(h.transport.send).mock.calls.map(([command]) => command.kind)).toEqual(['create']);
      const records = await h.commits.list('owner');
      expect(records.find(request => request.value === null)).toMatchObject({ state: 'refused', result: { kind: 'refused' } });
      const independent = { ...absent, value: place({ occasionId: 'another-topic' }),
        metadata: { protocol: 1 as const, generation: 'another-generation', revision: 1, deleted: false, operationId: 'another-generation' } };
      expect(collectionDocumentViews('owner', resource.collection, [independent], records)).toEqual([
        expect.objectContaining({ value: independent.value, needsAttention: true, deleting: false }),
      ]);
    } finally {
      browser.dispose();
      await settleEngine();
    }
  });

  it.each([false, true])('sends no delete if a creation response names an independent generation (receipt proof %s)', async withProof => {
    const h = documentEngineHarness(absent, { apply: (command, current) => {
      const result = applyCommand(command, current);
      if (command.kind !== 'create' || result.kind !== 'acknowledged' || !result.snapshot.metadata) return result;
      const committed = result.snapshot.metadata;
      return {
        ...result,
        ...(withProof && { committed }),
        snapshot: { ...result.snapshot, metadata: { ...committed, generation: 'another-generation', operationId: 'another-generation' } },
      };
    } });
    const browser = h.createBrowser();
    browser.engine.setOnline(false);
    browser.engine.setOwner('owner');
    try {
      await addPlace(browser);
      const remover = await browser.engine.openEditor(resource, browser.editorId(resource, ACTION_SLOT));
      await remover.remove();
      browser.engine.setOnline(true);
      await browser.engine.retry();
      await settleEngine();

      expect(jest.mocked(h.transport.send).mock.calls.map(([command]) => command.kind)).toEqual(['create']);
      expect(h.server.value).toMatchObject({ occasionId: 'assurance' });
      expect((await h.commits.list('owner')).find(request => request.value === null))
        .toMatchObject({ state: 'refused', result: { kind: 'refused' } });
    } finally {
      browser.dispose();
      await settleEngine();
    }
  });

  it('asks for a choice without sending delete when the creation receipt carries later words', async () => {
    const prayer = { collection: 'prayerRequests', id: 'new-prayer' };
    const opening = { resource: prayer, value: null, metadata: null };
    const prayerValue = { userId: 'owner', title: 'Prayer', status: 'active', updates: [],
      createdAt: '2026-11-12T20:00:00.000Z', updatedAt: '2026-11-12T20:00:00.000Z' };
    const h = documentEngineHarness(opening, { apply: (command, current) => {
      const answer = applyCommand(command, current);
      if (command.kind !== 'create' || answer.kind !== 'acknowledged' || !answer.snapshot.metadata) return answer;
      return { ...answer, committed: answer.snapshot.metadata, snapshot: { ...answer.snapshot,
        value: { ...answer.snapshot.value, description: 'Written later from the phone' },
        metadata: { ...answer.snapshot.metadata, revision: 2, operationId: 'phone-edit' } } };
    } });
    const browser = h.createBrowser();
    browser.engine.setOnline(false);
    browser.engine.setOwner('owner');
    try {
      const creator = await browser.engine.createEditor(prayer, browser.editorId(prayer, ACTION_SLOT));
      await creator.commit(() => prayerValue);
      await creator.close({ flush: false });
      const remover = await browser.engine.openEditor(prayer, browser.editorId(prayer, ACTION_SLOT));
      await remover.remove();
      browser.engine.setOnline(true);
      await browser.engine.retry();
      await settleEngine();

      expect(jest.mocked(h.transport.send).mock.calls.map(([command]) => command.kind)).toEqual(['create']);
      expect(h.server.value?.description).toBe('Written later from the phone');
      const records = await h.commits.list('owner');
      expect(records.find(request => request.value === null)).toMatchObject({ state: 'conflict' });
      expect(collectionDocumentViews('owner', 'prayerRequests', [h.server], records)[0])
        .toMatchObject({ value: { description: 'Written later from the phone' }, needsAttention: true, deleting: false });
    } finally {
      browser.dispose();
      await settleEngine();
    }
  });

  it('settles an already deleted place on replay of the same creation receipt', async () => {
    const h = documentEngineHarness(absent, { apply: (command, current) => {
      const result = applyCommand(command, current);
      if (command.kind !== 'create' || result.kind !== 'acknowledged' || !result.snapshot.metadata) return result;
      const committed = result.snapshot.metadata;
      return { ...result, committed, snapshot: { ...result.snapshot, value: null,
        metadata: { ...committed, revision: 2, operationId: 'previous-removal', deleted: true } } };
    } });
    const browser = h.createBrowser();
    browser.engine.setOnline(false);
    browser.engine.setOwner('owner');
    try {
      await addPlace(browser);
      const remover = await browser.engine.openEditor(resource, browser.editorId(resource, ACTION_SLOT));
      const receipt = await remover.removeWithReceipt();
      expect(receipt).toMatchObject({ kind: 'submitted' });
      browser.engine.setOnline(true);
      await browser.engine.retry();
      await settleEngine();

      expect(jest.mocked(h.transport.send).mock.calls.map(([command]) => command.kind)).toEqual(['create']);
      expect(h.server.metadata?.deleted).toBe(true);
      await expect(receipt.persistence).resolves.toEqual(h.server);
      const unsettled = (await h.commits.list('owner')).filter(request => !['acknowledged', 'cancelled'].includes(request.state));
      expect(unsettled).toEqual([]);
      expect(remover.getState().checkpoint).toMatchObject({ confirmed: h.server, draft: null, pending: {} });
      expect(Object.keys(remover.getState().checkpoint.pending)).toEqual([]);
    } finally {
      browser.dispose();
      await settleEngine();
    }
  });

  it('does not capture deletion when a different saved copy was already observed', async () => {
    const { remover, queue, runtime } = await openPendingPlace();
    const independent = { ...absent, value: place({ occasionId: 'another-topic' }),
      metadata: { protocol: 1 as const, generation: 'independent', revision: 1, deleted: false, operationId: 'independent' } };
    try {
      await remover.observe(independent, 'server');
      expect(remover.getState().checkpoint.remoteCandidate).toEqual(independent);
      await expect(remover.remove()).rejects.toMatchObject({ code: 'pending-delivery-first' });
      expect(remover.getState().checkpoint.draft).toEqual(place());
      expect(await queue.list()).toHaveLength(1);
    } finally {
      remover.dispose();
      queue.setOwner(null);
      runtime.setOwner(null);
    }
  });

  it('keeps the observed create as predecessor when its ACK reaches a different editor before remove capture', async () => {
    const { parent, remover, queue, runtime, stored } = await openPendingPlace();
    let removal: Promise<void> | undefined;
    let pendingAtPress: string[] = [];
    const stop = queue.subscribe(({ request }) => {
      if (request.id !== parent.id || request.state !== 'acknowledged' || removal) return;
      pendingAtPress = Object.keys(remover.getState().checkpoint.pending);
      removal = remover.remove();
    });
    try {
      await queue.drain(true);
      expect(pendingAtPress).toEqual([parent.id]);
      expect(removal).toBeDefined();
      await removal;
      const captured = (await queue.list()).find(request => request.editorId === 'remover');
      expect(captured).toMatchObject({ predecessor: parent.id, value: null });
      await queue.drain(true);
      expect(stored().metadata).toMatchObject({ generation: parent.id, deleted: true });
    } finally {
      stop();
      remover.dispose();
      queue.setOwner(null);
      runtime.setOwner(null);
    }
  });
});

/*
 * A place changed by hand is one write of its document (`useOccasionPlaces.replace`). Two devices that change the same
 * chain differently offline must meet as a conflict, never as a merge that makes a place neither wrote (Codex review,
 * 2026-11-29): a chain made John 3–4 on one device and John 3:16 on the other once merged into a reference with both a
 * chapter run and a verse.
 */
describe('a place changed on two devices', () => {
  const { mergeFields } = jest.requireActual('../protocol') as typeof import('../protocol');
  const run = { bible: 'rst', book: 'John', chapter: 3, toChapter: 4 };
  const verse = { bible: 'rst', book: 'John', chapter: 3, fromVerse: 16 };
  const other = { bible: 'rst', book: 'Romans', chapter: 8, fromVerse: 28 };

  it('keeps a reference whole: two different single places made from one chain are a conflict', () => {
    const merged = mergeFields({ exists: false }, { exists: true, value: run }, { exists: true, value: verse }, ['ref']);
    expect(merged.conflicts).toHaveLength(1);
    expect(merged.value).toEqual({ exists: true, value: run });
  });

  it('keeps a reference whole when both change the verse of one plain place differently', () => {
    const merged = mergeFields({ exists: true, value: verse }, { exists: true, value: { ...verse, fromVerse: 17 } }, { exists: true, value: { ...verse, toVerse: 18 } }, ['ref']);
    expect(merged.conflicts).toHaveLength(1);
  });

  it('meets two different chains made of one chain as a conflict, not a mixed list', () => {
    const merged = mergeFields({ exists: true, value: [run, verse] }, { exists: true, value: [run] as never }, { exists: true, value: [verse, other] as never }, ['refs']);
    expect(merged.conflicts).toHaveLength(1);
  });

  it('still takes the one side that changed', () => {
    const merged = mergeFields({ exists: true, value: verse }, { exists: true, value: verse }, { exists: true, value: other }, ['ref']);
    expect(merged).toEqual({ value: { exists: true, value: other }, conflicts: [] });
  });
});
