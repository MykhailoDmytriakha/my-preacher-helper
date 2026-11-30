import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';

import { EngineConflictBanner } from '@/components/EngineConflictBanner';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { EditorController } from '@/data-engine/controller';
import { actionEditorIdentity, editorIdentity } from '@/data-engine/editorIdentity';
import { applyCommand } from '@/data-engine/protocol';
import { captureRecoveryChoice, DataEngineProvider, useDocumentActions } from '@/data-engine/react.client';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import type { CommitRequest } from '@/data-engine/commits';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('next/navigation', () => ({ usePathname: () => '/settings' }));
jest.mock('@/data-engine/react.client', () => {
  const actual = jest.requireActual<typeof import('@/data-engine/react.client')>('@/data-engine/react.client');
  return { ...actual, useDocumentActions: () => {
    const current = actual.useDocumentActions();
    return { ...current, resolve: (...args: Parameters<typeof current.resolve>) => {
      mockResolution = current.resolve(...args);
      return mockResolution;
    } };
  } };
});
let mockResolution: Promise<number> | null = null;


let actions: ReturnType<typeof useDocumentActions> | null = null;
function Probe() { const current = useDocumentActions(); useEffect(() => { actions = current; }); return null; }
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; };
const resource = { collection: 'series', id: 'qa-choice' };
const value = { userId: 'owner', title: 'Base title', theme: 'Scope', bookOrTopic: 'James', status: 'active', items: [], sermonIds: [], seriesKind: 'sermon', createdAt: '2026-10-16', updatedAt: '2026-10-16' };

beforeEach(() => { process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'series'; actions = null; mockResolution = null; });
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

it.each(['document', 'action'].flatMap(slot => ['independent save', 'later typing'].map(arrival => [slot, arrival])))('retains unseen %s %s after the final shown-copy check', async (slot, arrival) => {
  const h = documentEngineHarness({ resource, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  const view = render(<DataEngineProvider><Probe /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
  const resume = deferred(), done = deferred(); let entered = false;
  const cancelled = jest.spyOn(h.commits, 'compareAndSet');
  const restore: (() => void)[] = [() => cancelled.mockRestore()];
  try {
    await waitFor(() => expect(actions?.ready).toBe(true));
    const first = await h.engine.openEditor(resource, editorIdentity('test-tab', resource, slot, 'first'));
    const late = await h.engine.openEditor(resource, editorIdentity('test-tab', resource, slot, 'late'));
    await act(async () => {
      await late.edit({ ...value, title: 'Unseen later words' });
      await first.edit({ ...value, title: 'Shown earlier words' });
      h.silentRemote({ title: 'Stored title' }); await first.save(); await settleEngine(); await settleEngine();
      first.close({ flush: false });
    });
    await waitFor(() => expect(screen.getByText(/Shown earlier words/)).toBeInTheDocument());
    expect(screen.queryByText(/Unseen later words/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^(dataSync.acceptRemote|freshness.conflictTakeTheirs)$/ }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    if (slot === 'document') {
      const take = h.engine.takeStoredVersion.bind(h.engine), read = h.commits.list.bind(h.commits);
      const spy = jest.spyOn(h.engine, 'takeStoredVersion').mockImplementation(async (...args) => {
        const held = jest.spyOn(h.commits, 'list').mockImplementationOnce(async owner => { entered = true; await resume.promise; return read(owner); });
        try { return await take(...args); } finally { held.mockRestore(); done.resolve(); }
      });
      restore.push(() => spy.mockRestore());
    } else {
      const read = h.engine.listRecoverable.bind(h.engine);
      const spy = jest.spyOn(h.engine, 'listRecoverable').mockImplementation(async ref => {
        if (ref?.collection === resource.collection && ref.id === resource.id && !entered) {
          entered = true; await resume.promise;
        }
        return read(ref);
      });
      restore.push(() => spy.mockRestore());
    }
    fireEvent.click(screen.getByRole('button', { name: 'common.discardText.confirm' }));
    await waitFor(() => expect(entered).toBe(true));
    await act(async () => {
      if (arrival === 'independent save') {
        await late.save(); await settleEngine(); await h.engine.retry(); await settleEngine();
      } else {
        const reopened = await h.engine.openEditor(resource, editorIdentity('test-tab', resource, slot, 'first'));
        await reopened.edit({ ...reopened.getState().checkpoint.draft, title: 'Unseen later words' });
        reopened.close({ flush: false });
      }
      late.close({ flush: false });
    });
    const requests = await h.commits.list('owner');
    expect(requests).toHaveLength(arrival === 'independent save' ? 2 : 1);
    expect(requests.every(request => request.predecessor === null && request.state === 'conflict')).toBe(true);
    await act(async () => { resume.resolve(); if (slot === 'document') await done.promise; else await mockResolution; await settleEngine(); await settleEngine(); });
    const remaining = (await h.engine.listRecoverable(resource)).map(({ record }) => record.checkpoint.draft?.title);
    expect(remaining).toContain('Unseen later words');
    expect(remaining).not.toContain('Shown earlier words');
    const settled = await h.commits.list('owner');
    expect(cancelled.mock.calls.some(([, next]) => next.id === requests[0].id && next.state === 'cancelled' && next.cancelledByChoice)).toBe(true);
    if (arrival === 'independent save') {
      const unseen = settled.find(request => request.id === requests[1].id);
      expect(unseen).toMatchObject({ state: 'conflict' });
      expect(unseen?.cancelledByChoice).not.toBe(true);
    }
  } finally { resume.resolve(); restore.forEach(stop => stop()); view.unmount(); }
});


it.each(['mine', 'theirs'] as const)('keeps legacy direct-command recovery working for %s through the scoped global notice', async choice => {
  const snapshot = { resource, value, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };
  const h = documentEngineHarness(snapshot);
  jest.mocked(createBrowserDataEngine).mockImplementation(h.createBrowser);
  const view = render(<DataEngineProvider><Probe /><EngineConflictBanner pollMs={50} /></DataEngineProvider>);
  try {
    await waitFor(() => expect(actions?.ready).toBe(true));
    const editor = await EditorController.open({ owner: 'owner', editorId: editorIdentity('old-tab', resource, 'action', 'legacy'),
      snapshot, store: h.checkpoints, runtime: h.runtime, operationId: () => 'legacy-choice', isCurrentOwner: owner => owner === 'owner' });
    await act(async () => {
      await editor.edit({ ...value, title: 'Legacy shown words' });
      h.silentRemote({ title: 'Stored title' });
      await editor.save(); await h.runtime.drain(); await editor.settled(); editor.dispose(); await settleEngine();
    });
    expect(await h.commits.list('owner')).toHaveLength(0);
    await waitFor(() => expect(screen.getByText(/Legacy shown words/)).toBeInTheDocument());
    if (choice === 'mine') {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'freshness.conflictKeepMine' })); await settleEngine(); });
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'freshness.conflictTakeTheirs' }));
      await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'common.discardText.confirm' })); await settleEngine(); });
    }
    expect(mockResolution).not.toBeNull();
    await act(async () => { await mockResolution; await settleEngine(); await settleEngine(); });
    await waitFor(() => expect(screen.queryByText(/Legacy shown words/)).not.toBeInTheDocument());
    expect(await h.engine.listRecoverable(resource)).toHaveLength(0);
    expect(await h.engine.listPending()).toHaveLength(0);
    expect(h.server.value?.title).toBe(choice === 'mine' ? 'Legacy shown words' : 'Stored title');
  } finally { view.unmount(); }
});

it.each(['empty', 'unknown', 'another resource'] as const)('does not broaden a %s request selection', async selection => {
  const h = documentEngineHarness({ resource, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  const browser = h.createBrowser(); browser.engine.setOwner('owner');
  try {
    const editor = await h.engine.openEditor(resource, editorIdentity('test-tab', resource, 'document', 'boundary'));
    await editor.edit({ ...value, title: 'Retained words' }); h.silentRemote({ title: 'Stored title' });
    await editor.save(); await settleEngine(); await settleEngine(); editor.close({ flush: false });
    const [request] = await h.commits.list('owner'); expect(request.state).toBe('conflict');
    const ids = selection === 'empty' ? [] : selection === 'unknown' ? ['unseen-operation'] : [request.id];
    expect(await h.engine.takeStoredVersion(selection === 'another resource' ? { ...resource, id: 'other-series' } : resource, ids)).toBe(0);
    expect((await h.engine.listRecoverable(resource)).map(({ record }) => record.checkpoint.draft?.title)).toContain('Retained words');
    expect((await h.commits.list('owner'))[0].state).toBe('conflict');
  } finally { browser.dispose(); }
});


it.each(['unknown legacy', 'missing modern'] as const)('retains undecidable %s work behind the strict queue/runtime guard', async scenario => {
  const snapshot = { resource, value, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };
  const h = documentEngineHarness(snapshot); const browser = h.createBrowser(); browser.engine.setOwner('owner');
  let restore = () => undefined;
  try {
    const editorId = editorIdentity('guard-tab', resource, 'action', 'guard');
    if (scenario === 'unknown legacy') {
      jest.mocked(h.transport.send).mockRejectedValue(new TypeError('Lost delivery result'));
      const old = await EditorController.open({ owner: 'owner', editorId, snapshot, store: h.checkpoints, runtime: h.runtime,
        operationId: () => 'unknown-legacy', isCurrentOwner: owner => owner === 'owner' });
      await old.edit({ ...value, title: 'Undecidable words' }); await old.save(); await h.runtime.drain(); await old.settled(); old.dispose();
      expect((await h.runtime.list())[0].state).toBe('unknown');
    } else {
      const first = await h.engine.openEditor(resource, editorId);
      await first.edit({ ...value, title: 'Undecidable words' }); h.silentRemote({ title: 'Stored title' });
      await first.save(); await settleEngine(); await settleEngine(); first.close({ flush: false });
    }
    const [{ record }] = await h.engine.listRecoverable(resource);
    const editor = await h.engine.openEditor(resource, editorId);
    if (scenario === 'missing modern') {
      expect(editor.getState().preparedOperationId).toBeUndefined();
      const read = jest.spyOn(h.commits, 'list').mockResolvedValue([]); restore = () => { read.mockRestore(); return undefined; };
    }
    if (scenario === 'unknown legacy') await expect(editor.acceptRemote(record)).rejects.toThrow('Cannot discard an unresolved command');
    else await expect(editor.acceptRemote(record)).rejects.toMatchObject({ code: 'pending-delivery-first' });
    expect(editor.getState().checkpoint.draft?.title).toBe('Undecidable words');
    expect(Object.keys(editor.getState().checkpoint.pending)).toHaveLength(1);
    editor.close({ flush: false });
  } finally { restore(); browser.dispose(); }
});


async function renderClosedTagComparison(beforeSnapshotWrite?: () => Promise<void>, presence: boolean | null = false) {
  const tag = { collection: 'tags', id: 'tag-with-returned-color' };
  const storedColor = '#557799';
  const localColor = '#9B5B41';
  const original = { userId: 'owner', name: 'Keep this tag name', color: '#123456', required: false };
  let needsComparison = true;
  const h = documentEngineHarness({ resource: tag, value: original,
    metadata: { protocol: 1, generation: 'tag-generation', revision: 1, deleted: false } }, {
    editorLeases: { acquire: jest.fn().mockResolvedValueOnce({ id: 'original-lock', release: async () => undefined }).mockResolvedValue(null) },
    apply: (command, current) => {
      if (!needsComparison) return applyCommand(command, current);
      needsComparison = false;
      return { kind: 'conflict', operationId: command.operationId, snapshot: current,
        conflicts: [{ path: ['color'], base: { exists: true, value: original.color },
          mine: { exists: true, value: localColor }, theirs: { exists: true, value: storedColor } }] };
    },
  });
  jest.mocked(createBrowserDataEngine).mockImplementation(() => h.createBrowser({
    withCollections: true, beforeSnapshotWrite, recoveryPresence: { hold: () => () => undefined, held: async () => presence },
  }));
  const view = render(<DataEngineProvider><Probe /></DataEngineProvider>);
  try {
    await waitFor(() => expect(actions?.ready).toBe(true));
    const editorId = actionEditorIdentity('tab', tag, 'color', 'tag-color');
    const editor = await h.engine.openEditor(tag, editorId, { actionOpening: 'tag-color' });
    await act(async () => {
      h.silentRemote({ color: storedColor });
      await editor.commit(value => ({ ...value!, color: localColor }), { kind: 'tag-color',
        color: { seen: { generation: 'tag-generation', revision: 1, color: original.color }, time: null } });
      editor.close({ flush: false });
      await h.engine.retry();
      await settleEngine();
    });
    await waitFor(async () => expect(await h.commits.list('owner')).toMatchObject([{ state: 'conflict' }]));
    const copies = await h.engine.listRecoverable(tag);
    expect(copies).toHaveLength(1);
    const source = copies[0].record;
    expect(source.checkpoint).toMatchObject({ draft: { color: localColor }, remoteCandidate: { value: { color: storedColor } } });
    const storedCheckpoint = (await h.checkpoints.read('owner', editorId))!;
    const [originalRequest] = await h.commits.list('owner');
    return { h, view, original, storedColor, localColor, tag, editorId, source, storedCheckpoint, originalRequest,
      scope: captureRecoveryChoice([source]) };
  } catch (error) {
    view.unmount();
    throw error;
  }
}

it.each(['closed', 'reopened', 'updated checkpoint', 'later save', 'updated server', 'server rename'] as const)(
  'honors a saved tag color comparison without browser locks only for the exact closed copy (%s)', async outcome => {
    let duringPublication: (() => Promise<void>) | undefined;
    const { h, view, original, storedColor, localColor, tag, editorId, source, scope, storedCheckpoint, originalRequest } =
      await renderClosedTagComparison(async () => {
        const work = duringPublication;
        duringPublication = undefined;
        await work?.();
      });
    try {
      const reopened = createIndexedDbCommitStore(undefined, {
        acquire: async () => ({ id: 'new-lock', release: async () => undefined }),
      });
      let changedCheckpoint: typeof storedCheckpoint | undefined;
      let laterSave: CommitRequest | undefined;
      if (outcome === 'reopened') {
        duringPublication = async () => { await reopened.activateOrdinaryEditor!('owner', editorId, source); };
      } else if (outcome === 'updated checkpoint') {
        duringPublication = async () => {
          const draft = { ...storedCheckpoint.checkpoint.draft!, name: 'A newer unsaved name' };
          await h.checkpoints.put({ ...storedCheckpoint, checkpoint: { ...storedCheckpoint.checkpoint, draft } });
          changedCheckpoint = await h.checkpoints.read('owner', editorId);
        };
      } else if (outcome === 'later save') {
        duringPublication = async () => {
          const words = { ...originalRequest.value, name: 'Name in a separately captured Save' };
          laterSave = await h.commits.create({ ...originalRequest, id: 'later-name', editorId: editorIdentity('other-tab', tag, 'action', 'later-name'),
            value: words, intended: words, predecessor: originalRequest.id, revision: 0, initialized: false,
            command: null, submitted: null, sequence: 0, state: 'queued', result: null, unfinalized: [], tagColorAction: undefined });
        };
      } else if (outcome === 'updated server') h.silentRemote({ color: '#BBAACC' });
      else if (outcome === 'server rename') h.silentRemote({ name: 'Renamed on the server' });
      const succeedsImmediately = outcome === 'closed' || outcome === 'server rename';

      await act(async () => {
        const choice = actions!.resolve(tag, 'theirs', scope, true);
        if (succeedsImmediately) await expect(choice).resolves.toBe(1);
        else {
          const code = outcome === 'updated server' ? 'list-stored-version-changed'
            : outcome === 'later save' ? 'decision-changed' : 'commit-changed';
          await expect(choice).rejects.toMatchObject({ code });
        }
        await settleEngine();
      });

      expect(h.server.value).toEqual({ ...original, color: outcome === 'updated server' ? '#BBAACC' : storedColor,
        ...(outcome === 'server rename' && { name: 'Renamed on the server' }) });
      expect(h.transport.send).toHaveBeenCalledTimes(1);
      if (outcome === 'updated server') {
        expect(await h.commits.list('owner')).toEqual([originalRequest]);
        const refreshed = await h.engine.listRecoverable(tag);
        expect(refreshed).toHaveLength(1);
        expect(refreshed[0].record.checkpoint).toMatchObject({ draft: { color: localColor }, remoteCandidate: { value: { color: '#BBAACC' } } });
        await act(async () => {
          await expect(actions!.resolve(tag, 'theirs', captureRecoveryChoice([refreshed[0].record]), true)).resolves.toBe(1);
          await settleEngine();
        });
      }
      if (succeedsImmediately || outcome === 'updated server') {
        expect(await h.engine.listRecoverable(tag)).toEqual([]);
        expect(await h.commits.list('owner')).toEqual([]);
      } else {
        const requests = await h.commits.list('owner');
        expect(requests).toHaveLength(outcome === 'later save' ? 2 : 1);
        expect(requests).toContainEqual(originalRequest);
        if (outcome === 'later save') expect(requests).toContainEqual(laterSave);
        expect(await h.checkpoints.read('owner', editorId)).toEqual(changedCheckpoint ?? storedCheckpoint);
        if (outcome === 'updated checkpoint') expect(changedCheckpoint?.checkpoint.draft?.name).toBe('A newer unsaved name');
      }
      if (outcome === 'reopened') await reopened.retireOrdinaryEditor!('owner', editorId);
    } finally {
      view.unmount();
    }
});


async function renderClosedTemplateNameComparison() {
  const template = { collection: 'planTemplates', id: 'template-with-compared-name' };
  const original = 'First outline name';
  const mine = 'My outline name';
  const stored = 'Saved outline name';
  const openingStructure = { introduction: [], main: [], conclusion: [] };
  const changedStructure = { ...openingStructure, conclusion: [{ id: 'ending', text: 'Independent outline point', subPoints: [] }] };
  let needsComparison = true;
  const h = documentEngineHarness({ resource: template, value: { userId: 'owner', name: original, structure: openingStructure },
    metadata: { protocol: 1, generation: 'template-generation', revision: 1, deleted: false } }, {
    editorLeases: { acquire: jest.fn().mockResolvedValueOnce({ id: 'original-lock', release: async () => undefined }).mockResolvedValue(null) },
    apply: (command, current) => {
      if (!needsComparison) return applyCommand(command, current);
      needsComparison = false;
      return { kind: 'conflict', operationId: command.operationId, snapshot: current,
        conflicts: [{ path: ['name'], base: { exists: true, value: original },
          mine: { exists: true, value: mine }, theirs: { exists: true, value: stored } }] };
    },
  });
  jest.mocked(createBrowserDataEngine).mockImplementation(() => h.createBrowser({
    withCollections: true, recoveryPresence: { hold: () => () => undefined, held: async () => null },
  }));
  const view = render(<DataEngineProvider><Probe /></DataEngineProvider>);
  try {
    await waitFor(() => expect(actions?.ready).toBe(true));
    const editorId = actionEditorIdentity('tab', template, 'name', 'update');
    const editor = await h.engine.openEditor(template, editorId, { actionOpening: 'update' });
    await act(async () => {
      h.silentRemote({ name: stored, structure: changedStructure });
      await editor.commit(value => ({ ...value!, name: mine }), { kind: 'plan-template-name',
        name: { seen: { generation: 'template-generation', revision: 1, title: original }, time: null } });
      editor.close({ flush: false });
      await h.engine.retry();
      await settleEngine();
    });
    await waitFor(async () => expect(await h.commits.list('owner')).toMatchObject([{ state: 'conflict' }]));
    const [originalRequest] = await h.commits.list('owner');
    const [{ record }] = await h.engine.listRecoverable(template);
    expect(record.checkpoint).toMatchObject({ draft: { name: mine }, remoteCandidate: { value: { name: stored } } });
    return { h, view, template, mine, stored, changedStructure, originalRequest, record, editorId };
  } catch (error) {
    view.unmount();
    throw error;
  }
}

it.each(['original name', 'updated name'] as const)(
  'takes the reviewed template name after reopening without browser locks (%s)', async outcome => {
    const { h, view, template, mine, stored, changedStructure, originalRequest, record } = await renderClosedTemplateNameComparison();
    const newer = 'Newer saved outline name';
    try {
      if (outcome === 'updated name') h.silentRemote({ name: newer });
      await act(async () => {
        const resolution = actions!.resolve(template, 'theirs', captureRecoveryChoice([record]), true);
        if (outcome === 'updated name') await expect(resolution).rejects.toMatchObject({ code: 'list-stored-version-changed' });
        else await expect(resolution).resolves.toBe(1);
        await settleEngine();
      });
      if (outcome === 'updated name') {
        expect(await h.commits.list('owner')).toEqual([originalRequest]);
        const [{ record: refreshed }] = await h.engine.listRecoverable(template);
        expect(refreshed.checkpoint).toMatchObject({ draft: { name: mine }, remoteCandidate: { value: { name: newer } } });
        await act(async () => {
          await expect(actions!.resolve(template, 'theirs', captureRecoveryChoice([refreshed]), true)).resolves.toBe(1);
          await settleEngine();
        });
      }
      expect(h.transport.send).toHaveBeenCalledTimes(1);
      expect(h.server.value).toMatchObject({ name: outcome === 'updated name' ? newer : stored, structure: changedStructure });
      expect(await h.engine.listRecoverable(template)).toEqual([]);
      expect(await h.commits.list('owner')).toEqual([]);
    } finally { view.unmount(); }
  });

it.each([false, true])('keeps my template name without locks and retains the comparison on capture failure (%s)', async diskFailure => {
  const { h, view, template, mine, stored, changedStructure, originalRequest, record, editorId } = await renderClosedTemplateNameComparison();
  const scope = captureRecoveryChoice([record]);
  try {
    if (diskFailure) {
      const storedCheckpoint = await h.checkpoints.read('owner', editorId);
      let triedReplacement = false;
      h.storage.writeFailureFor = (key, value) => {
        if (!Array.isArray(key) || key[0] !== 'request' || !value || typeof value !== 'object'
          || !('id' in value) || value.id === originalRequest.id) return false;
        triedReplacement = true;
        return true;
      };
      await act(async () => {
        await expect(actions!.resolve(template, 'mine', scope, true)).rejects.toThrow('disk full');
        await settleEngine();
      });
      expect(triedReplacement).toBe(true);
      expect(await h.commits.list('owner')).toEqual([originalRequest]);
      expect(await h.checkpoints.read('owner', editorId)).toEqual(storedCheckpoint);
      expect(h.server.value).toMatchObject({ name: stored, structure: changedStructure });
      expect(h.transport.send).toHaveBeenCalledTimes(1);
      h.storage.writeFailureFor = undefined;
    }
    await act(async () => {
      await expect(actions!.resolve(template, 'mine', scope, true)).resolves.toBe(1);
      await h.engine.retry();
      await settleEngine();
    });
    expect(h.server.value).toMatchObject({ name: mine, structure: changedStructure });
    expect(h.transport.send).toHaveBeenCalledTimes(2);
    expect(h.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'update', changes: [{ path: ['name'], before: { exists: true, value: stored }, after: { exists: true, value: mine } }],
      planTemplateNameAction: expect.objectContaining({ observedRevision: 2 }),
    }));
    expect(await h.engine.listRecoverable(template)).toEqual([]);
    expect(await h.checkpoints.read('owner', editorId)).toBeUndefined();
    expect(await h.commits.list('owner')).toEqual([]);
  } finally {
    h.storage.writeFailureFor = undefined;
    view.unmount();
  }
});

it.each([false, true])('keeps my compared color without locks and preserves the original if capture fails (disk failure: %s)', async diskFailure => {
  const { h, view, tag, editorId, scope, localColor, storedColor, originalRequest, storedCheckpoint } = await renderClosedTagComparison(undefined, null);
  try {
    if (diskFailure) {
      let blockedReplacement = false;
      h.storage.writeFailureFor = (key, value) => {
        if (!Array.isArray(key) || key[0] !== 'request' || !value || typeof value !== 'object'
          || !('id' in value) || value.id === originalRequest.id) return false;
        blockedReplacement = true;
        return true;
      };
      await act(async () => {
        await expect(actions!.resolve(tag, 'mine', scope, true)).rejects.toThrow('disk full');
        await settleEngine();
      });
      expect(blockedReplacement).toBe(true);
      expect(await h.commits.list('owner')).toEqual([originalRequest]);
      expect(await h.checkpoints.read('owner', editorId)).toEqual(storedCheckpoint);
      expect(h.server.value?.color).toBe(storedColor);
      expect(h.transport.send).toHaveBeenCalledTimes(1);
      h.storage.writeFailureFor = undefined;
    }

    await act(async () => {
      await expect(actions!.resolve(tag, 'mine', scope, true)).resolves.toBe(1);
      await h.engine.retry();
      await settleEngine();
    });

    expect(h.server.value?.color).toBe(localColor);
    expect(h.transport.send).toHaveBeenCalledTimes(2);
    expect(h.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'update', changes: [{ path: ['color'], before: { exists: true, value: storedColor }, after: { exists: true, value: localColor } }],
      tagColorAction: expect.objectContaining({ observedRevision: 2 }),
    }));
    expect(await h.engine.listRecoverable(tag)).toEqual([]);
    expect(await h.checkpoints.read('owner', editorId)).toBeUndefined();
    expect(await h.commits.list('owner')).toEqual([]);
  } finally {
    h.storage.writeFailureFor = undefined;
    view.unmount();
  }
});


it('never removes a newer checkpoint while collecting a confirmed closed color choice', async () => {
  const { h, view, tag, editorId, scope, localColor } = await renderClosedTagComparison(undefined, null);
  const started = deferred(), resume = deferred();
  const send = jest.mocked(h.transport.send).getMockImplementation()!;
  jest.mocked(h.transport.send).mockImplementationOnce(async command => {
    started.resolve();
    await resume.promise;
    return send(command);
  });
  try {
    await act(async () => {
      await expect(actions!.resolve(tag, 'mine', scope, true)).resolves.toBe(1);
      await started.promise;
    });
    const active = (await h.checkpoints.read('owner', editorId))!;
    const newerName = 'A name written after choosing the color';
    await h.checkpoints.put({ ...active, checkpoint: { ...active.checkpoint,
      draft: { ...active.checkpoint.draft!, name: newerName }, editGeneration: active.checkpoint.editGeneration + 1 } });
    const updated = await h.checkpoints.read('owner', editorId);

    await act(async () => {
      resume.resolve();
      await h.engine.retry();
      await settleEngine();
    });

    expect(h.server.value?.color).toBe(localColor);
    expect(await h.checkpoints.read('owner', editorId)).toEqual(updated);
    expect((await h.engine.listRecoverable(tag)).map(({ record }) => record.checkpoint.draft?.name)).toEqual([newerName]);
  } finally {
    resume.resolve();
    view.unmount();
  }
});
