import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import React from 'react';

import { useAuth } from '@/providers/AuthProvider';
import { createEngineStructureWriter, useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { useEnginePlanWriter } from '@/(pages)/(private)/sermons/[id]/plan/useEnginePlanWriter';

import { actionClock } from '../actionClock.client';
import { createBrowserDataEngine, type BrowserDataEngine } from '../browser.client';
import { DataSyncStatus } from '../DataSyncStatus';
import { ENGINE_OWNED_COLLECTIONS } from '../engineOwnedCollections';
import { PausedReadFailure } from '../failures';
import { useRecoveryDiscovery } from '../useRecoveryDiscovery';
import { UNKNOWN_RECORD_PRESENCE } from '../recordPresence';
import { DataDocumentProvider, DataEngineProvider, DataEngineWorkspace, isCollectionOnEngine, isDataEngineEnabled, shouldPersistLegacyQuery, useDataCollection, useDataDocument, useDataEngine, useDataForm, useShareCapabilityActions } from '../react.client';

import type { CollectionState } from '../collections';
import type { DocumentWriteReceipt } from '../commitReceipt';
import type { EditorState, RecoveryCheckpoint } from '../controller';
import type { ManagedEditor, ManagedManualForm } from '../engine';
import type { Observation } from '../observer';
import type { DocumentData, JournalEntry, ResourceRef, ResourceSnapshot } from '../types';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../browser.client', () => ({ createBrowserDataEngine: jest.fn() }));

it('keeps legacy settings session-only regardless of activation switches', () => {
  const enabled = process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED;
  const collections = process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
  try {
    delete process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED;
    process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'users';
    expect(shouldPersistLegacyQuery(['user-settings', 'owner'])).toBe(false);
    expect(shouldPersistLegacyQuery(['me', 'entitlement'])).toBe(true);
    process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'councils';
    expect(shouldPersistLegacyQuery(['user-settings', 'owner'])).toBe(false);
    expect(shouldPersistLegacyQuery(['referral-stats', 'owner'])).toBe(true);
  } finally {
    if (enabled === undefined) delete process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED;
    else process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED = enabled;
    if (collections === undefined) delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
    else process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = collections;
  }
});

const resource = { collection: 'studyNotes', id: 'note' };
const snapshot = (content = 'base', revision = 1): ResourceSnapshot => ({ resource, value: { content }, metadata: { protocol: 1, generation: 'gen', revision, deleted: false } });
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const owner = (uid: string | null) => jest.mocked(useAuth).mockReturnValue({ user: uid ? { uid } : null, loading: false, isAuthenticated: Boolean(uid) } as ReturnType<typeof useAuth>);
const deferred = <T,>() => { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const Wrapper = ({ children }: { children: React.ReactNode }) => <DataEngineProvider>{children}</DataEngineProvider>;

function makeEditor() {
  let state: EditorState = { durable: true, error: null, result: null, checkpoint: { confirmed: snapshot(), draft: { content: 'base' }, dirty: false, editGeneration: 0, pending: {}, conflicts: [], remoteCandidate: null } };
  let observation: Observation = { snapshot: snapshot(), source: 'server', readiness: 'server', checking: false, error: false };
  let delivery: JournalEntry[] = [];
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach(listener => listener());
  let sequence = 0;
  const editor: ManagedEditor = {
    importLegacyStudyNote: jest.fn(), editPlanCell: jest.fn(), stagePlanCells: jest.fn(), assertPlanCellsStored: jest.fn(), savePlanCells: jest.fn(), stageServiceOrderInput: jest.fn(), flushServiceOrderInputs: jest.fn().mockResolvedValue(undefined), saveServiceOrderInput: jest.fn(), useStoredServiceOrderInput: jest.fn(), holdDraftAlternative: jest.fn(),
    editOutlineTitle: jest.fn(), commitWithReceipt: jest.fn(), removeWithReceipt: jest.fn(),
    getActions: jest.fn(() => []), carryCouncilTopicToNew: jest.fn(), carryCouncilTopicToExisting: jest.fn(), discardAction: jest.fn(),
    form: jest.fn(),
    getPresence: () => UNKNOWN_RECORD_PRESENCE,
    getState: jest.fn(() => clone(state)), getObservation: jest.fn(() => clone(observation)), getDelivery: jest.fn(() => clone(delivery)),
    subscribe: jest.fn(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }),
    edit: jest.fn(async value => {
      state = { ...state, durable: true, checkpoint: { ...state.checkpoint, draft: value, dirty: true, editGeneration: state.checkpoint.editGeneration + 1 } }; emit();
    }),
    commit: jest.fn(async updater => {
      const staged = editor.edit(updater(state.checkpoint.draft, state.checkpoint.confirmed));
      const saved = editor.save();
      await Promise.all([staged, saved]);
    }),
    save: jest.fn(async () => {
      const id = `op-${++sequence}`;
      state = { ...state, checkpoint: { ...state.checkpoint, pending: { ...state.checkpoint.pending, [id]: { generation: state.checkpoint.editGeneration, value: state.checkpoint.draft } } } }; emit();
    }),
    acceptRemote: jest.fn(async () => undefined), keepLocal: jest.fn(async () => undefined), applyAccountPreferenceReview: jest.fn(async () => undefined), remove: jest.fn(async () => undefined), dispose: jest.fn(), close: jest.fn(),
  };
  return {
    editor, emit,
    get state() { return state; },
    setState: (next: EditorState) => { state = clone(next); emit(); },
    setObservation: (next: Observation) => { observation = next; emit(); },
    setDelivery: (next: JournalEntry[]) => { delivery = next; emit(); },
  };
}
function makeBrowser(editor = makeEditor().editor) {
  const collectionWatches: { collection: string; next: (state: CollectionState) => void; stop: jest.Mock }[] = [];
  let pending: JournalEntry[] = [];
  const pendingListeners = new Set<() => void>();
  const engine = {
    listWriteCaptures: jest.fn(async () => []), releaseWriteCapture: jest.fn(async () => undefined),
    subscribeSavedWork: jest.fn(() => () => undefined),
    setOwner: jest.fn(), openEditor: jest.fn<Promise<ManagedEditor>, [ResourceRef, string, { signal?: AbortSignal }?]>(async () => editor),
    createEditor: jest.fn<Promise<ManagedEditor>, [ResourceRef, string, { signal?: AbortSignal }?]>(async () => editor), retry: jest.fn(async () => undefined),
    createShareLink: jest.fn(async () => undefined), revokeShareLink: jest.fn(async () => undefined), retryShareCapability: jest.fn(async () => undefined),
    getPending: jest.fn(() => clone(pending)), subscribePending: jest.fn((listener: () => void) => { pendingListeners.add(listener); return () => { pendingListeners.delete(listener); }; }),
    listPending: jest.fn(async () => clone(pending)), reportFailure: jest.fn(),
    recoverEditor: jest.fn<Promise<ManagedEditor>, [ResourceRef, string, string, { signal?: AbortSignal }?]>(async () => editor),
    listRecoverable: jest.fn<Promise<RecoveryCheckpoint[]>, [ResourceRef?]>(async () => []),
    listRecoveryChoices: jest.fn<Promise<RecoveryCheckpoint[]>, [ResourceRef?]>(async () => []),
    watchCollection: jest.fn((collection: string, next: (state: CollectionState) => void) => { const stop = jest.fn(); collectionWatches.push({ collection, next, stop }); return stop; }),
    refreshCollection: jest.fn<Promise<CollectionState>, [string]>(),
  };
  const browser: BrowserDataEngine = { engine: engine as unknown as BrowserDataEngine['engine'], dispose: jest.fn(), editorId: jest.fn((ref, slot) => JSON.stringify([ref.collection, ref.id, slot])) };
  return { browser, engine, collectionWatches,
    publishPending: (entries: JournalEntry[]) => { pending = clone(entries); pendingListeners.forEach(listener => listener()); },
    get pendingListeners() { return [...pendingListeners]; },
  };
}

function shareCapabilityEntry(options: { operationId: string; relation?: 'share-link-create' | 'share-link-revoke'; state?: JournalEntry['state']; attempts?: number; owner?: string; collection?: string }): JournalEntry {
  const relation = options.relation ?? 'share-link-create';
  const resource = { collection: options.collection ?? 'studyNoteShareLinks', id: `link-${options.operationId}` };
  const base = { protocol: 1 as const, operationId: options.operationId, owner: options.owner ?? 'owner', resource,
    generation: null, dependsOn: [], kind: 'relation' as const };
  const command: JournalEntry['command'] = relation === 'share-link-create'
    ? { ...base, relation, note: { id: `note-${options.operationId}`, generation: 'note-generation' }, authorLanguage: 'en' }
    : { ...base, relation };
  return { command, state: options.state ?? 'queued', createdAt: 1, attempts: options.attempts ?? 0 };
}

function makeManualForm() {
  let state: ReturnType<ManagedManualForm['getState']> = null;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach(listener => listener());
  const form: ManagedManualForm = {
    propose: jest.fn(),
    follow: jest.fn(async () => undefined),
    resolve: jest.fn(),
    getState: () => state && clone(state),
    subscribe: jest.fn(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }),
    begin: jest.fn(async () => {
      state = { capturing: false, value: { content: 'base' }, openingValue: { content: 'base' }, durable: true, dirty: false, record: { kind: 'manual', version: 1, owner: 'owner', scopeId: 'scope', resource,
        selection: [['content']], baseline: snapshot(), predecessor: null, stage: [{ exists: true, value: 'base' }], savedSelection: [{ exists: true, value: 'base' }], openingGeneration: 0, generation: 0, savedGeneration: null, active: true } }; emit();
    }),
    update: jest.fn(async updater => { state = { ...state!, value: updater(state!.value), dirty: true }; emit(); }),
    save: jest.fn(async updater => { if (updater) state!.value = updater(state!.value); state!.record.active = false; state!.dirty = false; emit(); }),
    cancel: jest.fn(async () => { state!.record.active = false; emit(); }),
    discardRecovery: jest.fn(async () => undefined),
    retry: jest.fn(async () => undefined), listRecoverable: jest.fn(async () => []), recover: jest.fn(async () => { await form.begin(); }),
  };
  return { form, emit, listeners };
}

function usePlanOutlineWriter(id: string, uid: string) {
  const { writer, outlineRecovery } = useEnginePlanWriter(id, uid);
  return { writer, document: outlineRecovery.document, recovery: outlineRecovery.recovery };
}

describe('share capability React facade', () => {
  beforeEach(() => { jest.clearAllMocks(); owner('owner'); });

  it('captures create, exact-link revoke, and exact-operation retry through the public facade', async () => {
    const browser = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const { result } = renderHook(() => useShareCapabilityActions(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.actions).toEqual([]);

    await act(async () => { await result.current.create('note-42', 'uk'); });
    await act(async () => { await result.current.revoke('link-exact-9'); });
    await act(async () => { await result.current.retry('operation-exact-7'); });

    expect(browser.engine.createShareLink).toHaveBeenCalledTimes(1);
    expect(browser.engine.createShareLink).toHaveBeenCalledWith('note-42', 'uk');
    expect(browser.engine.revokeShareLink).toHaveBeenCalledTimes(1);
    expect(browser.engine.revokeShareLink).toHaveBeenCalledWith('link-exact-9');
    expect(browser.engine.retryShareCapability).toHaveBeenCalledTimes(1);
    expect(browser.engine.retryShareCapability).toHaveBeenCalledWith('operation-exact-7');
  });

  it('projects only this owner’s relation entries and applies the unanswered-attempt threshold', async () => {
    const browser = makeBrowser();
    browser.publishPending([
      shareCapabilityEntry({ operationId: 'early-unknown', state: 'unknown', attempts: 1 }),
      shareCapabilityEntry({ operationId: 'spent-unknown', relation: 'share-link-revoke', state: 'unknown', attempts: 4 }),
      shareCapabilityEntry({ operationId: 'other-owner', owner: 'another-owner' }),
      shareCapabilityEntry({ operationId: 'other-collection', collection: 'studyNotes' }),
    ]);
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const { result } = renderHook(() => useShareCapabilityActions(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.actions).toHaveLength(2));
    expect(result.current.actions).toEqual([
      { id: 'early-unknown', kind: 'create', targetId: 'note-early-unknown', state: 'sending' },
      { id: 'spent-unknown', kind: 'revoke', targetId: 'link-spent-unknown', state: 'unknown' },
    ]);
  });

  it('does not let a late initial list overwrite a newer pending publication', async () => {
    const browser = makeBrowser(); const listing = deferred<JournalEntry[]>();
    browser.engine.listPending.mockReturnValueOnce(listing.promise);
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const { result } = renderHook(() => useShareCapabilityActions(), { wrapper: Wrapper });
    await waitFor(() => expect(browser.engine.subscribePending).toHaveBeenCalledTimes(1));
    expect(result.current.actions).toEqual([]);

    const newer = shareCapabilityEntry({ operationId: 'newer-publication' });
    await act(async () => { browser.publishPending([newer]); });
    await waitFor(() => expect(result.current.actions.map(action => action.id)).toEqual(['newer-publication']));
    await act(async () => { listing.resolve([shareCapabilityEntry({ operationId: 'stale-list' })]); await listing.promise; });

    expect(result.current.actions.map(action => action.id)).toEqual(['newer-publication']);
  });

  it('clears old-owner rows and rejects retained action and subscription callbacks after account change', async () => {
    const first = makeBrowser(), second = makeBrowser();
    jest.mocked(createBrowserDataEngine).mockReturnValueOnce(first.browser).mockReturnValueOnce(second.browser);
    const { result, rerender } = renderHook(() => useShareCapabilityActions(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => { first.publishPending([shareCapabilityEntry({ operationId: 'old-owner-row' })]); });
    await waitFor(() => expect(result.current.actions.map(action => action.id)).toEqual(['old-owner-row']));
    const retainedCreate = result.current.create;
    const retainedSubscription = first.pendingListeners[0];

    owner('new-owner'); rerender();
    await waitFor(() => expect(second.engine.setOwner).toHaveBeenCalledWith('new-owner'));
    expect(result.current.actions).toEqual([]);
    await act(async () => { retainedSubscription(); });
    expect(result.current.actions).toEqual([]);
    await expect(retainedCreate('old-note', 'ru')).rejects.toThrow('The data engine is not ready');
    expect(first.engine.createShareLink).not.toHaveBeenCalled();
    expect(second.engine.createShareLink).not.toHaveBeenCalled();
  });
});

describe('React DataEngine contract', () => {
  beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); owner('owner'); });
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

  it.each([['structure', useEngineStructureWriter], ['plan', usePlanOutlineWriter]] as const)(
    'keeps a handled outline refusal inside the actual %s screen writer and recovery hook', async (screenName, useWriter) => {
      localStorage.clear();
      const id = `hook-${screenName}`, target = { collection: 'sermons', id };
      const base = { introduction: [{ id: 'p', text: 'Opening' }], main: [], conclusion: [] };
      const mine = { ...base, introduction: [{ id: 'p', text: 'Local words' }] };
      const saved = { ...base, introduction: [{ id: 'p', text: 'Saved words' }] };
      const value = { userId: 'owner', title: 'Title', thoughts: [], outline: saved };
      const editor = makeEditor(), browser = makeBrowser(editor.editor);
      const confirmed = { ...snapshot(), resource: target, value };
      editor.setState({ ...editor.state, checkpoint: { ...editor.state.checkpoint, confirmed, draft: value } });
      editor.setObservation({ snapshot: confirmed, source: 'server', readiness: 'server', checking: false, error: false });
      jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
      const hook = renderHook(() => useWriter(id, 'owner'), { wrapper: Wrapper });
      try {
        await waitFor(() => expect(hook.result.current.document.state).not.toBeNull());
        await act(async () => { await expect(hook.result.current.writer.updateSermonOutline(id, mine, base, 'preferMine')).rejects.toMatchObject({ name: 'OutlineCollisionError' }); });
        expect(hook.result.current.document.error).toBeNull();
        expect(hook.result.current.recovery.record?.payload.outline).toEqual(mine);
        expect(hook.result.current.document.data?.outline).toEqual(saved);
        expect(editor.editor.edit).not.toHaveBeenCalled();
      } finally { hook.unmount();localStorage.clear(); }
    }
  );

  it.each([
    ['structure outline', useEngineStructureWriter, 'outline'],
    ['plan outline', usePlanOutlineWriter, 'outline'],
    ['plan text', usePlanOutlineWriter, 'text'],
    ['plan mode', usePlanOutlineWriter, 'mode'],
  ] as const)('keeps a retired %s writer out of a recovered opening of the same sermon', async (_screen, useWriter, kind) => {
    const id = 'sermon', target = { collection: 'sermons', id };
    const base = { introduction: [], main: [{ id: 'point', text: 'Opening' }], conclusion: [] };
    const value = { userId: 'owner', title: 'Original', thoughts: [], outline: base };
    const earlier = makeEditor(), restored = makeEditor();
    const confirmed = { ...snapshot(), resource: target, value };
    const recovered = { ...value, title: 'Recovered' };
    earlier.setState({ ...earlier.state, checkpoint: { ...earlier.state.checkpoint, confirmed, draft: value } });
    restored.setState({ ...restored.state, checkpoint: { ...restored.state.checkpoint, confirmed, draft: recovered, dirty: true } });
    const browser = makeBrowser(earlier.editor);
    browser.engine.recoverEditor.mockResolvedValue(restored.editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);

    const { result } = renderHook(() => useWriter(id, 'owner'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.document.data?.title).toBe('Original'));
    const departed = result.current.writer;
    let recovering!: Promise<void>;
    await act(async () => { recovering = result.current.document.recover('["owner","earlier-copy"]'); });
    await act(async () => recovering);
    expect(earlier.editor.close).toHaveBeenCalledWith({ flush: true });
    expect(result.current.document.data?.title).toBe('Recovered');

    const changed = { ...base, main: [{ id: 'point', text: 'Words from retired opening' }] };
    const lateEdit = () => {
      if (kind === 'text' && 'savePlanText' in departed) return departed.savePlanText(id, { point: 'Retired plan text' });
      if (kind === 'mode' && 'savePlanMode' in departed) return departed.savePlanMode(id, 'manual');
      return departed.updateSermonOutline(id, changed, base);
    };
    await act(async () => { await expect(lateEdit()).rejects.toThrow('The active editor changed'); });
    expect(restored.editor.edit).not.toHaveBeenCalled();

    const active = result.current.writer;
    const next = { ...base, main: [{ id: 'point', text: 'Words from the active opening' }] };
    await act(async () => { await active.updateSermonOutline(id, next, base); });
    expect(result.current.writer).toBe(active);
    expect(result.current.document.data).toMatchObject({ title: 'Recovered', outline: next });
  });

  it('names the moment a plan cell was typed, and one moment for a plan made anew', async () => {
    const time = { earliestMs: 10, latestMs: 20 }, clock = jest.spyOn(actionClock, 'capture').mockReturnValue(time);
    const editor = makeEditor(); jest.mocked(createBrowserDataEngine).mockReturnValue(makeBrowser(editor.editor).browser);
    const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.state).not.toBeNull());
    const opening = (nodeId: string) => ({ sermonId: 'note', nodeId, text: '', generation: 'gen', observedRevision: 1 });
    act(() => { void result.current.editPlanCell(opening('a'), 'Words'); });
    act(() => { void result.current.stagePlanCells([{ opening: opening('a'), text: 'One' }, { opening: opening('b'), text: 'Two' }]); });
    expect(jest.mocked(editor.editor.editPlanCell).mock.calls[0].at(4)).toEqual(time);
    expect(jest.mocked(editor.editor.stagePlanCells).mock.calls[0][0].map(edit => edit.time)).toEqual([time, time]);
    clock.mockReturnValue(undefined);
    act(() => { void result.current.editPlanCell(opening('a'), 'Words of an unknown moment'); });
    expect(jest.mocked(editor.editor.editPlanCell).mock.calls[1].at(4)).toBeNull();
    clock.mockRestore();
  });

  /** Feature comparison must not become a document failure or cancel unrelated saved intent. */
  it.each([false, true])('keeps a handled outline question out of document errors and preserves earlier autosave=%s', async dirty => {
    const outline = (text: string) => ({ introduction: [{ id: 'p', text }], main: [], conclusion: [] });
    const base = outline('Opening'), mine = outline('Local words'), saved = outline('Saved words');
    const value = { userId: 'owner', title: 'Opening title', thoughts: [], outline: saved };
    const editor = makeEditor(), browser = makeBrowser(editor.editor), retained = jest.fn();
    editor.setState({ ...editor.state, checkpoint: { ...editor.state.checkpoint,
      confirmed: { ...snapshot(), value }, draft: value } });
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const hook = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(hook.result.current.state).not.toBeNull());
    if (dirty) await act(async () => { await hook.result.current.update(current => ({ ...current, title: 'Earlier typed title' })); });
    const captures = jest.mocked(editor.editor.edit).mock.calls.length;
    const writer = createEngineStructureWriter(hook.result.current, 'owner', retained);
    await act(async () => { await expect(writer.updateSermonOutline('sermon', mine, base, 'preferMine')).rejects.toMatchObject({ name: 'OutlineCollisionError' }); });
    expect(hook.result.current.error).toBeNull();
    expect(editor.editor.edit).toHaveBeenCalledTimes(captures);
    expect(hook.result.current.data?.outline).toEqual(saved);
    expect(retained).toHaveBeenCalledWith(mine, base, saved);
    await act(async () => { await jest.advanceTimersByTimeAsync(800); });
    expect(editor.editor.save).toHaveBeenCalledTimes(dirty ? 1 : 0);
    if (dirty) expect(hook.result.current.data?.title).toBe('Earlier typed title');
    hook.unmount();
  });

  it('retains an already refused outline in its original owner after departure during the result microtask', async () => {
    const base = { introduction: [{ id: 'p', text: 'Opening' }], main: [], conclusion: [] };
    const mine = { ...base, introduction: [{ id: 'p', text: 'Local words' }] };
    const saved = { ...base, introduction: [{ id: 'p', text: 'Saved words' }] };
    const value = { userId: 'owner', title: 'Title', thoughts: [], outline: saved };
    const editor = makeEditor(), browser = makeBrowser(editor.editor), retained = jest.fn();
    editor.setState({ ...editor.state, checkpoint: { ...editor.state.checkpoint,
      confirmed: { ...snapshot(), value }, draft: value } });
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const hook = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(hook.result.current.state).not.toBeNull());
    const writer = createEngineStructureWriter(hook.result.current, 'owner', retained);
    let writing!: Promise<unknown>;
    act(() => { writing = writer.updateSermonOutline('sermon', mine, base, 'preferMine'); });
    const caught = writing.catch(error => error);
    owner(null);hook.rerender();
    await act(async () => { expect(await caught).toMatchObject({ name: 'OutlineCollisionError' }); });
    expect(retained).toHaveBeenCalledWith(mine, base, saved);
    expect(hook.result.current.error).toBeNull();
    expect(editor.editor.edit).not.toHaveBeenCalled();
    hook.unmount();
  });

  it('still reports a real storage failure when an ordinary outline edit cannot be captured', async () => {
    const value = { userId: 'owner', title: 'Title', thoughts: [], outline: { introduction: [], main: [], conclusion: [] } };
    const editor = makeEditor(), browser = makeBrowser(editor.editor), retained = jest.fn();
    editor.setState({ ...editor.state, checkpoint: { ...editor.state.checkpoint,
      confirmed: { ...snapshot(), value }, draft: value } });
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    jest.mocked(editor.editor.edit).mockRejectedValueOnce(new Error('Storage unavailable'));
    const hook = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(hook.result.current.state).not.toBeNull());
    const writer = createEngineStructureWriter(hook.result.current, 'owner', retained);
    const mine = { ...value.outline, introduction: [{ id: 'new', text: 'New point' }] };
    await act(async () => { await expect(writer.updateSermonOutline('sermon', mine, value.outline, 'preferMine')).rejects.toThrow('Storage unavailable'); });
    expect(hook.result.current.error).toBe('Storage unavailable');
    expect(retained).not.toHaveBeenCalled();
    hook.unmount();
  });

  /** BUG-20261003-engine-refusals-speak-english: a refusal kept in the editor state is said in words when coded. */
  it('says a coded refusal kept in the editor state in words, and an unknown one as the engine wrote it', async () => {
    const editor = makeEditor(), browser = makeBrowser(editor.editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const hook = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(hook.result.current.state).not.toBeNull());
    act(() => editor.setState({ ...editor.state, error: 'Read the current document before resolving a generation mismatch', errorCode: 'fresh-read-required' }));
    expect(hook.result.current.error).toBe('dataSync.failure.freshReadRequired');
    act(() => editor.setState({ ...editor.state, error: 'Resolve the requested series before saving', errorCode: null }));
    expect(hook.result.current.error).toBe('Resolve the requested series before saving');
  });

  it.each(['draft-done', 'draft-gone', 'fresh-read-required'])('reopens the workspace when recovery answers %s', async code => {
    const editor = makeEditor(), browser = makeBrowser(editor.editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data?.content).toBe('base'));
    const failure = Object.assign(new Error('The recovery copy is no longer pending'), { code });
    browser.engine.recoverEditor.mockRejectedValueOnce(failure);
    let recovery!: Promise<void>;
    await act(async () => {
      recovery = result.current.recover('expired-copy');
      void recovery.catch(() => undefined);
    });
    await expect(recovery).rejects.toBe(failure);
    await waitFor(() => expect(result.current.data?.content).toBe('base'));
    expect(browser.engine.openEditor).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBe(code === 'fresh-read-required' ? 'dataSync.failure.freshReadRequired' : null);
  });

  it('exposes asynchronous checkpoint failures and clears them after durable recovery', async () => {
    const editor = makeEditor(), browser = makeBrowser(editor.editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const hook = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(hook.result.current.state).not.toBeNull());
    act(() => editor.setState({ ...editor.state, durable: false, error: 'Checkpoint transaction failed' }));
    expect(hook.result.current.status?.phase).toBe('localFailure');
    expect(hook.result.current.error).toBe('Checkpoint transaction failed');
    act(() => editor.setState({ ...editor.state, durable: true, error: null }));
    expect(hook.result.current.error).toBeNull();
  });

  it('shares its parent editor and stages manual typing without autosave or per-key busy state', async () => {
    const parent = makeEditor(), manual = makeManualForm(), browser = makeBrowser(parent.editor);
    jest.mocked(parent.editor.form).mockReturnValue(manual.form); jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const wrapper = ({ children }: { children: React.ReactNode }) => <Wrapper><DataDocumentProvider resource={resource}>{children}</DataDocumentProvider></Wrapper>;
    const hook = renderHook(() => useDataForm(resource, 'content', [['content']]), { wrapper });
    await waitFor(() => expect(manual.form.subscribe).toHaveBeenCalledTimes(1));
    expect(browser.engine.openEditor).toHaveBeenCalledTimes(1); expect(manual.form.begin).not.toHaveBeenCalled();
    await act(async () => { await hook.result.current.begin(); }); expect(hook.result.current.active).toBe(true);
    const pending = deferred<void>(); const update = jest.mocked(manual.form.update).getMockImplementation()!;
    jest.mocked(manual.form.update).mockImplementationOnce(updater => { void update(updater); return pending.promise; });
    let typing!: Promise<void>; act(() => { typing = hook.result.current.update(value => ({ ...value, content: 'typed' })); });
    expect(hook.result.current.busy).toBe(false);
    expect(hook.result.current.status).toMatchObject({ phase: 'draft', canSave: true });
    act(() => parent.setState({ ...parent.state, checkpoint: { ...parent.state.checkpoint,
      confirmed: snapshot('remote', 2), draft: { content: 'remote' } } }));
    expect(hook.result.current.data?.content).toBe('typed');
    expect(hook.result.current.initialData?.content).toBe('base');
    expect(hook.result.current.status).toMatchObject({ phase: 'remoteChanged', hasForeignChange: true });
    await act(async () => { pending.resolve(); await typing; });
    await act(async () => { jest.advanceTimersByTime(2000); });
    expect(parent.editor.save).not.toHaveBeenCalled(); expect(manual.form.save).not.toHaveBeenCalled();
    await act(async () => { await hook.result.current.save(value => ({ ...value, content: 'trimmed' })); });
    expect(manual.form.save).toHaveBeenCalledTimes(1); expect(hook.result.current.active).toBe(false);
    hook.unmount(); expect(manual.listeners.size).toBe(0);
  });

  it('shows an untouched opted-in form with its newer confirmed version without a storage write', async () => {
    const parent = makeEditor(), manual = makeManualForm(), browser = makeBrowser(parent.editor);
    jest.mocked(parent.editor.form).mockReturnValue(manual.form); jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const hook = renderHook(() => useDataForm(resource, 'content', [['content']], 'same-slot', { followUntouched: true }), { wrapper: Wrapper });
    await waitFor(() => expect(manual.form.subscribe).toHaveBeenCalled());
    await act(async () => { await hook.result.current.begin(); });
    expect(manual.form.follow).not.toHaveBeenCalled();
    act(() => parent.setState({ ...parent.state, checkpoint: { ...parent.state.checkpoint,
      confirmed: snapshot('remote', 2), draft: { content: 'remote' } } }));
    expect(hook.result.current.data?.content).toBe('remote');
    expect(hook.result.current.initialData?.content).toBe('remote');
    expect(manual.form.follow).not.toHaveBeenCalled();
    expect(manual.form.save).not.toHaveBeenCalled();
    expect(manual.form.update).not.toHaveBeenCalled();
    const edit = (value: DocumentData) => ({ ...value, content: 'typed from remote' });
    await act(async () => { await hook.result.current.update(edit); });
    expect(manual.form.update).toHaveBeenCalledWith(edit, undefined, undefined, { snapshot: snapshot('remote', 2), follow: true });
  });

  it('exposes manual recovery explicitly and fences old-owner failures and actions', async () => {
    const parent = makeEditor(), manual = makeManualForm(), browser = makeBrowser(parent.editor);
    jest.mocked(parent.editor.form).mockReturnValue(manual.form); jest.mocked(createBrowserDataEngine).mockReturnValue(browser.browser);
    const hook = renderHook(() => useDataForm(resource, 'content', [['content']]), { wrapper: Wrapper });
    await waitFor(() => expect(manual.form.subscribe).toHaveBeenCalled());
    expect(manual.form.listRecoverable).not.toHaveBeenCalled(); expect(manual.form.recover).not.toHaveBeenCalled();
    await act(async () => { expect(await hook.result.current.listRecoverable()).toEqual([]); await hook.result.current.recover('chosen'); });
    expect(manual.form.recover).toHaveBeenCalledWith('chosen');
    const pending = deferred<void>(); jest.mocked(manual.form.save).mockReturnValueOnce(pending.promise);
    let saving!: Promise<void>; act(() => { saving = hook.result.current.save(); }); const caught = saving.catch(error => error);
    expect(hook.result.current.busy).toBe(true);
    const stale = hook.result.current;
    owner(null); hook.rerender();
    await act(async () => { pending.reject(new Error('old owner quota')); await caught; });
    expect(hook.result.current.error).not.toBe('old owner quota'); expect(hook.result.current.active).toBe(false);
    await expect(stale.begin()).rejects.toThrow('not ready');
    hook.unmount();
  });

  it('shares one document baseline and journal across workspace fields with different slots', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    let core!: ReturnType<typeof useDataDocument>;
    let scratch!: ReturnType<typeof useDataDocument>;
    function Core() { core = useDataDocument(resource, { slot: 'core' }); return <p>{String(core.data?.title ?? '')}</p>; }
    function Scratch() { scratch = useDataDocument(resource, { slot: 'scratch' }); return null; }
    function Workspace({ showScratch = true }) {
      return <Wrapper><DataDocumentProvider resource={resource} options={{ autoSave: false }}><Core />{showScratch && <Scratch />}</DataDocumentProvider></Wrapper>;
    }
    const view = render(<Workspace />);
    await waitFor(() => expect(core.data?.content).toBe('base'));
    expect(b.browser.engine.openEditor).toHaveBeenCalledTimes(1);
    expect(core).toBe(scratch);
    await act(async () => {
      const first = core.update(current => ({ ...current, title: 'New title' }));
      const second = scratch.update(current => ({ ...current, content: 'New note' }));
      await Promise.all([first, second]);
    });
    expect(core.data).toEqual({ content: 'New note', title: 'New title' });
    expect(scratch.data).toBe(core.data);
    await act(async () => jest.advanceTimersByTime(2_000));
    expect(s.editor.save).not.toHaveBeenCalled();
    view.rerender(<Workspace showScratch={false} />);
    expect(s.editor.dispose).not.toHaveBeenCalled();
    expect(core.data?.content).toBe('New note');
    await act(async () => core.save());
    expect(s.editor.save).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(s.editor.close).toHaveBeenCalledTimes(1);
  });

  it('captures an explicit commit before later typing while persistence is still pending', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const durable = deferred<void>();
    const originalEdit = s.editor.edit;
    jest.mocked(s.editor.edit).mockImplementationOnce(value => {
      // The draft changes synchronously; storage may take arbitrarily long.
      s.setState({ ...s.state, checkpoint: { ...s.state.checkpoint, draft: value } });
      return durable.promise;
    });
    const { result } = renderHook(() => useDataDocument(resource, { autoSave: false }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    let saving!: Promise<void>;
    act(() => { saving = result.current.commit(current => ({ ...current, content: 'Saved B' })); });
    expect(s.editor.commit).toHaveBeenCalledTimes(1);
    expect(s.state.checkpoint.pending['op-1'].value).toEqual({ content: 'Saved B' });
    await act(async () => result.current.update(current => ({ ...current, content: 'Unsaved C' })));
    expect(s.state.checkpoint.draft).toEqual({ content: 'Unsaved C' });
    expect(s.state.checkpoint.pending['op-1'].value).toEqual({ content: 'Saved B' });
    await act(async () => { durable.resolve(); await saving; });
    expect(originalEdit).toHaveBeenCalledTimes(2);
    expect(s.editor.save).toHaveBeenCalledTimes(1);
  });

  it('opens an independent editor for another resource under a document provider', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const other = { collection: 'studyNotes', id: 'other' };
    const { result } = renderHook(() => useDataDocument(other), {
      wrapper: ({ children }) => <Wrapper><DataDocumentProvider resource={resource}>{children}</DataDocumentProvider></Wrapper>,
    });
    await waitFor(() => expect(result.current.data?.content).toBe('base'));
    expect(b.browser.engine.openEditor).toHaveBeenCalledTimes(2);
    expect(b.browser.engine.openEditor).toHaveBeenCalledWith(other, expect.any(String), expect.anything());
  });

  it('mounts the engine on every deployment, because collections are engine-owned in code', () => {
    const original = process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED;
    const listed = process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
    try {
      delete process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED;
      delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
      expect(isDataEngineEnabled()).toBe(true);
      const s = makeEditor(); const b = makeBrowser(s.editor);
      jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
      const mounted = render(<DataEngineWorkspace><p>Engine workspace</p></DataEngineWorkspace>);
      expect(screen.getByText('Engine workspace')).toBeInTheDocument();
      expect(createBrowserDataEngine).toHaveBeenCalledTimes(1);
      mounted.unmount();
      expect(b.browser.dispose).toHaveBeenCalledTimes(1);
    } finally {
      if (original === undefined) delete process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED;
      else process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED = original;
      if (listed === undefined) delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
      else process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = listed;
    }
  });

  // A domain migrates as a whole, so the switch is per collection: an engine-owned collection needs
  // no switch, and a switch adds a collection without routing an unlisted one through the engine.
  it('routes engine-owned collections through the engine and lets the switches add only the listed ones', () => {
    const enabled = process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED;
    const collections = process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
    try {
      delete process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED;
      delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
      for (const owned of ENGINE_OWNED_COLLECTIONS) expect(isCollectionOnEngine(owned)).toBe(true);
      expect(isCollectionOnEngine('users')).toBe(true);
      expect(isCollectionOnEngine('prayerCategories')).toBe(false);

      process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = ' prayerCategories ';
      expect(isCollectionOnEngine('prayerCategories')).toBe(true);
      expect(isCollectionOnEngine('studyNoteShareLinks')).toBe(true);

      delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
      process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED = 'true';
      expect(isCollectionOnEngine('studyNoteShareLinks')).toBe(true);
    } finally {
      if (enabled === undefined) delete process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED;
      else process.env.NEXT_PUBLIC_DATA_ENGINE_ENABLED = enabled;
      if (collections === undefined) delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
      else process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = collections;
    }
  });

  it('waits for durable typing and queues a successor once without requiring the earlier ACK', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, unmount } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    await act(async () => s.setState({ ...s.state, durable: false, checkpoint: { ...s.state.checkpoint, draft: { content: 'A' }, dirty: true, editGeneration: 1 } }));
    expect(s.editor.save).not.toHaveBeenCalled(); expect(result.current.status?.phase).toBe('savingLocally');
    await act(async () => s.setState({ ...s.state, durable: true }));
    await act(async () => jest.advanceTimersByTime(749)); expect(s.editor.save).not.toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(1));
    expect(s.editor.save).toHaveBeenCalledTimes(1);
    await act(async () => { await result.current.edit({ content: 'B' }); });
    await act(async () => { s.emit(); jest.advanceTimersByTime(2_000); });
    expect(s.editor.save).toHaveBeenCalledTimes(2);
    expect(s.state.checkpoint.pending['op-1'].value).toEqual({ content: 'A' });
    expect(s.state.checkpoint.pending['op-2'].value).toEqual({ content: 'B' });
    await act(async () => s.setState({ ...s.state, checkpoint: { ...s.state.checkpoint, confirmed: snapshot('A', 2), pending: { 'op-2': s.state.checkpoint.pending['op-2'] } } }));
    expect(result.current.data).toEqual({ content: 'B' });
    await act(async () => { s.emit(); jest.advanceTimersByTime(2_000); });
    expect(s.editor.save).toHaveBeenCalledTimes(2);
    unmount(); expect(b.browser.dispose).toHaveBeenCalledTimes(1); expect(s.editor.close).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('keeps resolution explicit with autoSave=%s', async autoSave => {
    const s = makeEditor(); const b = makeBrowser(s.editor); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    s.setState({ ...s.state, checkpoint: { ...s.state.checkpoint, draft: { content: 'mine' }, dirty: true, conflicts: [{ path: ['content'], base: { exists: true, value: 'base' }, mine: { exists: true, value: 'mine' }, theirs: { exists: true, value: 'remote' } }], remoteCandidate: snapshot('remote', 2) } });
    jest.mocked(s.editor.keepLocal).mockImplementation(async () => { s.setState({ ...s.state, checkpoint: { ...s.state.checkpoint, confirmed: snapshot('remote', 2), remoteCandidate: null, conflicts: [], editGeneration: 1 } }); });
    const { result } = renderHook(() => useDataDocument(resource, { autoSave }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.status?.canKeepLocal).toBe(true));
    expect(s.editor.save).not.toHaveBeenCalled();
    await act(async () => { await result.current.keepLocal(); });
    expect(s.editor.keepLocal).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(750));
    expect(s.editor.save).toHaveBeenCalledTimes(autoSave ? 1 : 0);
    if (!autoSave) { await act(async () => { await result.current.save(); }); expect(s.editor.save).toHaveBeenCalledTimes(1); }
  });

  it('retries a failed open, supports explicit create, and forwards refresh and remote acceptance', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor); b.engine.openEditor.mockRejectedValueOnce(new Error('read unavailable'));
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, rerender } = renderHook(({ create }) => useDataDocument(resource, { create, autoSave: false }), { wrapper: Wrapper, initialProps: { create: false } });
    await waitFor(() => expect(result.current.error).toBe('dataSync.documentFailed'));
    await act(async () => { await result.current.retry(); });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    expect(b.engine.openEditor).toHaveBeenCalledTimes(2);
    await act(async () => { await result.current.retry(); await result.current.acceptRemote(); });
    expect(b.engine.retry).toHaveBeenCalledTimes(1); expect(s.editor.acceptRemote).toHaveBeenCalledTimes(1);
    rerender({ create: true });
    await waitFor(() => expect(b.engine.createEditor).toHaveBeenCalledTimes(1));
  });

  /** BUG-20261003-document-retry-error-hidden */
  it('says why a retry of an open document failed, and clears it once a retry succeeds', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource, { autoSave: false }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    b.engine.retry.mockRejectedValueOnce(new Error('queue unreadable'));
    await act(async () => { await expect(result.current.retry()).rejects.toThrow('queue unreadable'); });
    expect(result.current.error).toBeTruthy();
    await act(async () => { await result.current.retry(); });
    expect(result.current.error).toBeNull();
  });

  /** Review of BUG-20261003-document-retry-error-hidden: the screen's own retry elsewhere ends the message. */
  it('stops saying a failed retry once a retry from elsewhere on the screen succeeds', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    let document!: ReturnType<typeof useDataDocument>;
    function Screen() {
      document = useDataDocument(resource, { autoSave: false });
      // A status with trouble, so the block offers its Retry beside the page's own Refresh.
      const status = document.status && { ...document.status, phase: 'unknown' as const };
      return <DataSyncStatus subject={document.recoveryIdentity} status={status} error={document.error} onRetry={document.retry} />;
    }
    render(<Wrapper><Screen /></Wrapper>);
    await waitFor(() => expect(document.data).toEqual({ content: 'base' }));
    b.engine.retry.mockRejectedValueOnce(new Error('queue unreadable'));
    fireEvent.click(await screen.findByRole('button', { name: 'dataSync.retry' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    await act(async () => { await document.retry(); });
    expect(document.error).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  /** BUG-20261003-draft-search-failure-shown-twice: the draft search owns its failure. */
  describe('a draft search', () => {
    it('leaves its failure to the search: the document does not say it', async () => {
      const s = makeEditor(); const b = makeBrowser(s.editor);
      b.engine.listRecoveryChoices.mockRejectedValue(new Error('drafts unreadable'));
      jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
      const { result } = renderHook(() => useDataDocument(resource, { autoSave: false }), { wrapper: Wrapper });
      await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
      await act(async () => { await expect(result.current.listRecoverable()).rejects.toThrow('drafts unreadable'); });
      expect(result.current.error).toBeNull();
    });

    it('does not erase the document\'s own failure when it succeeds', async () => {
      const s = makeEditor(); const b = makeBrowser(s.editor);
      jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
      const { result } = renderHook(() => useDataDocument(resource, { autoSave: false }), { wrapper: Wrapper });
      await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
      jest.mocked(s.editor.save).mockRejectedValueOnce(new Error('save refused'));
      await act(async () => { await result.current.save().catch(() => undefined); });
      const failure = result.current.error;
      expect(failure).toBeTruthy();
      await act(async () => { await result.current.listRecoverable(); });
      expect(result.current.error).toBe(failure);
    });

    it('is said once under the block when it fails', async () => {
      const s = makeEditor(); const b = makeBrowser(s.editor);
      b.engine.listRecoveryChoices.mockRejectedValue(new Error('drafts unreadable'));
      jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
      function Screen() {
        const document = useDataDocument(resource, { autoSave: false });
        const recovery = useRecoveryDiscovery({ identity: document.recoveryIdentity, enabled: !document.loading, version: '1',
          list: async () => (await document.listRecoverable()).map(({ id }) => ({ id, title: id })), recover: document.recover });
        return <DataSyncStatus subject={document.recoveryIdentity} status={document.status} error={document.error}
          recoveryChoices={recovery.choices} recoveryError={recovery.error} />;
      }
      render(<Wrapper><Screen /></Wrapper>);
      await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));
      await act(async () => { await Promise.resolve(); });
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    });
  });

  it('disposes an editor that finishes opening after unmount', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor); const opening = deferred<ManagedEditor>(); b.engine.openEditor.mockReturnValue(opening.promise);
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, unmount } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(b.engine.openEditor).toHaveBeenCalledTimes(1));
    const signal = b.engine.openEditor.mock.calls[0][2]?.signal;
    expect(signal?.aborted).toBe(false);
    expect(result.current.loading).toBe(true); unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => opening.resolve(s.editor));
    expect(s.editor.dispose).toHaveBeenCalledTimes(1); expect(s.editor.subscribe).not.toHaveBeenCalled();
  });

  it('never opens the old owner engine after the provider owner changes', async () => {
    const first = makeBrowser(), second = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValueOnce(first.browser).mockReturnValue(second.browser);
    const { result, rerender } = renderHook(() => useDataDocument(resource, { autoSave: false }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    owner('other'); rerender();
    await waitFor(() => expect(second.engine.openEditor).toHaveBeenCalledTimes(1));
    expect(first.engine.openEditor).toHaveBeenCalledTimes(1);
    expect(first.browser.dispose).toHaveBeenCalledTimes(1); expect(second.engine.setOwner).toHaveBeenCalledWith('other');
  });

  it('keeps errors from late old-owner actions out of the new owner view', async () => {
    const old = makeEditor(); const first = makeBrowser(old.editor), second = makeBrowser();
    const saving = deferred<void>(); jest.mocked(old.editor.save).mockReturnValue(saving.promise);
    jest.mocked(createBrowserDataEngine).mockReturnValueOnce(first.browser).mockReturnValue(second.browser);
    const { result, rerender } = renderHook(() => useDataDocument(resource, { autoSave: false }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    let action!: Promise<void>;
    await act(async () => { action = result.current.save(); void action.catch(() => undefined); });
    owner('other'); rerender(); await waitFor(() => expect(second.engine.openEditor).toHaveBeenCalledTimes(1));
    await act(async () => { saving.reject(new Error('old owner failure')); await action.catch(() => undefined); });
    expect(result.current.error).toBeNull();
  });

  it('suppresses late autosave and provider errors after owner replacement', async () => {
    const old = makeEditor(); old.setState({ ...old.state, checkpoint: { ...old.state.checkpoint, draft: { content: 'mine' }, dirty: true } });
    const pending = deferred<void>(); jest.mocked(old.editor.save).mockReturnValue(pending.promise);
    const first = makeBrowser(old.editor), second = makeBrowser();
    jest.mocked(createBrowserDataEngine).mockReturnValueOnce(first.browser).mockReturnValue(second.browser);
    const { result, rerender } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(old.editor.save).toHaveBeenCalledTimes(1));
    const oldError = jest.mocked(createBrowserDataEngine).mock.calls[0][0]?.onError;
    owner('other'); rerender(); await waitFor(() => expect(second.engine.openEditor).toHaveBeenCalledTimes(1));
    await act(async () => { pending.reject(new Error('old autosave failure')); oldError?.(new Error('old provider failure')); });
    expect(result.current.error).toBeNull();
  });

  it('does not reuse a disposed editor when navigation returns before an intervening open finishes', async () => {
    const first = makeEditor(), replacement = makeEditor(), middle = makeEditor(); const b = makeBrowser(first.editor);
    const middleOpen = deferred<ManagedEditor>(), replacementOpen = deferred<ManagedEditor>();
    b.engine.openEditor.mockResolvedValueOnce(first.editor).mockReturnValueOnce(middleOpen.promise).mockReturnValueOnce(replacementOpen.promise);
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, rerender, unmount } = renderHook(({ id }) => useDataDocument({ ...resource, id }, { autoSave: false }), { wrapper: Wrapper, initialProps: { id: 'note' } });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    rerender({ id: 'middle' }); await waitFor(() => expect(b.engine.openEditor).toHaveBeenCalledTimes(2));
    rerender({ id: 'note' }); await waitFor(() => expect(b.engine.openEditor).toHaveBeenCalledTimes(3));
    expect(first.editor.close).toHaveBeenCalledWith({ flush: false });
    expect(result.current.loading).toBe(true); expect(result.current.data).toBeNull();
    await act(async () => { middleOpen.resolve(middle.editor); replacementOpen.resolve(replacement.editor); });
    expect(middle.editor.dispose).toHaveBeenCalledTimes(1);
    expect(result.current.loading).toBe(false); unmount();
  });

  it('does not show a failed old action after navigating away and reopening the same resource', async () => {
    const first = makeEditor(), replacement = makeEditor(); const b = makeBrowser(first.editor);
    const middleOpen = deferred<ManagedEditor>(), saving = deferred<void>(); jest.mocked(first.editor.save).mockReturnValue(saving.promise);
    b.engine.openEditor.mockResolvedValueOnce(first.editor).mockReturnValueOnce(middleOpen.promise).mockResolvedValueOnce(replacement.editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, rerender } = renderHook(({ id }) => useDataDocument({ ...resource, id }, { autoSave: false }), { wrapper: Wrapper, initialProps: { id: 'note' } });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    let action!: Promise<void>; await act(async () => { action = result.current.save(); void action.catch(() => undefined); });
    rerender({ id: 'middle' }); await waitFor(() => expect(b.engine.openEditor).toHaveBeenCalledTimes(2));
    rerender({ id: 'note' }); await waitFor(() => expect(replacement.editor.subscribe).toHaveBeenCalledTimes(1));
    await act(async () => { saving.reject(new Error('obsolete same-resource failure')); await action.catch(() => undefined); });
    expect(result.current.error).toBeNull();
  });

  it('does not open without a resource and stays silent about background failures elsewhere', async () => {
    const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(null), { wrapper: Wrapper });
    expect(result.current.loading).toBe(false); expect(b.engine.openEditor).not.toHaveBeenCalled();
    await act(async () => jest.mocked(createBrowserDataEngine).mock.calls[0][0]?.onError?.(new Error('storage failed')));
    expect(result.current.error).toBeNull();
    await expect(result.current.edit({ content: 'not ready' })).rejects.toThrow('not ready');
  });

  it('does not open documents after logout', async () => {
    owner(null); const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    expect(result.current.loading).toBe(false); expect(result.current.data).toBeNull();
    expect(b.engine.openEditor).not.toHaveBeenCalled();
  });

  // BUG-20260919-engine-leaving-strands-last-edit: leaving is a moment to save, not to forget.
  it.each([true, false])('asks the engine to keep what was typed when the screen goes away (autoSave=%s)', async autoSave => {
    const s = makeEditor(); const b = makeBrowser(s.editor); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, unmount } = renderHook(() => useDataDocument(resource, { autoSave }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.edit({ content: 'typed and gone' }); });
    unmount();
    expect(s.editor.close).toHaveBeenCalledWith({ flush: autoSave });
    expect(s.editor.dispose).not.toHaveBeenCalled();
  });

  it.each(['captured', 'rejected'])('settles an unmounted document delete according to its %s local capture', async outcome => {
    const { editor } = makeEditor();
    const { browser } = makeBrowser(editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser);
    const capture = deferred<DocumentWriteReceipt>();
    const delivery = deferred<ResourceSnapshot>();
    jest.mocked(editor.removeWithReceipt).mockReturnValue(capture.promise);
    jest.mocked(editor.remove).mockImplementation(async () => {
      await capture.promise;
      throw new Error('Editor is no longer active');
    });
    const hook = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));

    const deletion = hook.result.current.remove({ allowClosedReceipt: true }).then(() => 'locally captured', (error: unknown) => error);
    hook.unmount();
    expect(editor.close).toHaveBeenCalled();

    const failure = new Error('Could not write the removal on this device');
    if (outcome === 'captured') {
      capture.resolve({ kind: 'submitted', requestId: 'original-delete', persistence: delivery.promise });
      await expect(deletion).resolves.toBe('locally captured');
    } else {
      capture.reject(failure);
      await expect(deletion).resolves.toBe(failure);
    }
  });

  it('keeps the default remove caller tied to its original editor even when the engine completes', async () => {
    const { editor } = makeEditor();
    const { browser } = makeBrowser(editor);
    jest.mocked(createBrowserDataEngine).mockReturnValue(browser);
    const capture = deferred<void>();
    jest.mocked(editor.remove).mockReturnValue(capture.promise);
    const hook = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));

    const deletion = hook.result.current.remove().then(() => 'locally captured', (error: unknown) => error);
    hook.unmount();
    capture.resolve();
    await expect(deletion).resolves.toMatchObject({ message: 'The active editor changed' });
    expect(editor.removeWithReceipt).not.toHaveBeenCalled();
  });

  it('saves at once when the page is hidden instead of waiting out the autosave delay', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.edit({ content: 'typed, then the app was switched' }); });
    expect(s.editor.save).not.toHaveBeenCalled();
    const visibility = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(s.editor.save).toHaveBeenCalledTimes(1);
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
      if (visibility) Object.defineProperty(Document.prototype, 'visibilityState', visibility);
    }
  });

  it('persists each keystroke immediately and debounces a typing burst without status-only timer resets', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    for (const content of ['A', 'AB', 'ABC']) {
      await act(async () => { await result.current.edit({ content }); });
      expect(result.current.data).toEqual({ content });
      expect(s.editor.save).not.toHaveBeenCalled();
      if (content !== 'ABC') await act(async () => jest.advanceTimersByTime(500));
    }
    expect(s.editor.edit).toHaveBeenCalledTimes(3);
    await act(async () => jest.advanceTimersByTime(500));
    await act(async () => s.setObservation({ snapshot: snapshot(), source: 'server', readiness: 'server', checking: true, error: false }));
    await act(async () => jest.advanceTimersByTime(249)); expect(s.editor.save).not.toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(1)); expect(s.editor.save).toHaveBeenCalledTimes(1);
    expect(s.state.checkpoint.pending['op-1'].value).toEqual({ content: 'ABC' });
  });

  it('reports a delivery failure even after pending status cancels the completed debounce effect', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor); const saving = deferred<void>();
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    jest.mocked(s.editor.save).mockImplementation(async () => {
      s.setState({ ...s.state, checkpoint: { ...s.state.checkpoint, pending: { submitted: { generation: 1, value: s.state.checkpoint.draft } } } });
      await saving.promise;
    });
    const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.edit({ content: 'mine' }); });
    await act(async () => jest.advanceTimersByTime(750));
    expect(s.editor.save).toHaveBeenCalledTimes(1);
    await act(async () => saving.reject(new Error('journal persistence failed')));
    expect(result.current.error).toBe('journal persistence failed');
  });

  it('honors a custom delay and cancels the timer when explicit save runs immediately', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource, { autoSaveDelayMs: 1_500 }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.edit({ content: 'mine' }); });
    await act(async () => jest.advanceTimersByTime(1_000)); expect(s.editor.save).not.toHaveBeenCalled();
    await act(async () => { await result.current.save(); }); expect(s.editor.save).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(1_500)); expect(s.editor.save).toHaveBeenCalledTimes(1);
  });

  // The late timer never fires for a screen that is gone; what it would have sent is handed to
  // the engine as the editor closes (BUG-20260919-engine-leaving-strands-last-edit).
  it.each(['owner', 'navigation', 'unmount'] as const)('cancels scheduled delivery on %s changes and hands the draft over on close', async change => {
    const s = makeEditor(); const first = makeBrowser(s.editor), second = makeBrowser();
    jest.mocked(createBrowserDataEngine).mockReturnValueOnce(first.browser).mockReturnValue(second.browser);
    const { result, rerender, unmount } = renderHook(({ id }) => useDataDocument({ ...resource, id }), { wrapper: Wrapper, initialProps: { id: 'note' } });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.edit({ content: 'durable before leaving' }); });
    expect(s.editor.edit).toHaveBeenCalledTimes(1); expect(s.editor.save).not.toHaveBeenCalled();
    if (change === 'owner') { owner('other'); rerender({ id: 'note' }); }
    else if (change === 'navigation') { first.engine.openEditor.mockResolvedValueOnce(makeEditor().editor); rerender({ id: 'other' }); }
    else unmount();
    await act(async () => jest.advanceTimersByTime(1_000));
    expect(s.editor.save).not.toHaveBeenCalled();
    expect(s.editor.close).toHaveBeenCalledWith({ flush: true });
  });

  it('requires the provider boundary', () => {
    const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderHook(() => useDataEngine())).toThrow('Mount DataEngineProvider'); report.mockRestore();
  });

  // A screen that also exists without the engine reads a collection the same way in both
  // deployments. No engine means no rows to show — an absence, not a programming error — while a
  // document editor keeps the strict boundary, where a missing provider really is a mistake.
  it('reports an absent engine as an empty collection rather than throwing', () => {
    const { result } = renderHook(() => useDataCollection('councils'));
    expect(result.current.state).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(createBrowserDataEngine).not.toHaveBeenCalled();
  });

  it('fences an input callback rendered before the engine moved a Bible marks editor to another birth', async () => {
    const book = { collection: 'bibleMarks', id: 'owner_kjv_john' };
    const s = makeEditor();
    const old = { ...snapshot(), resource: book, value: { userId: 'owner', bible: 'kjv', book: 'John', verses: {} } };
    const current = { ...old, metadata: { ...old.metadata!, generation: 'new-book' },
      value: { ...old.value, verses: { v3_16: { m: '0-1:y' } } } };
    s.setState({ ...s.state, checkpoint: { ...s.state.checkpoint, confirmed: old, draft: old.value } });
    jest.mocked(createBrowserDataEngine).mockReturnValue(makeBrowser(s.editor).browser);
    const { result } = renderHook(() => useDataDocument(book), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.confirmed).toEqual(old));
    const fromEarlierScreen = result.current.commit;
    await act(async () => {
      s.setState({ ...s.state, checkpoint: { ...s.state.checkpoint, confirmed: current, draft: current.value } });
    });
    const erase = jest.fn(value => ({ ...value, verses: {} }));
    await act(async () => {
      await expect(fromEarlierScreen(erase, 'bible-mark-stroke')).rejects.toMatchObject({ code: 'decision-changed' });
    });
    expect(erase).not.toHaveBeenCalled();
    expect(s.editor.commit).not.toHaveBeenCalled();
    expect(result.current.data).toEqual(current.value);
  });

  it('forwards explicit remove and cancels the pending autosave timer', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    await act(async () => { await result.current.edit({ content: 'draft' }); });
    await act(async () => { await result.current.remove(); });
    expect(s.editor.remove).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(750)); expect(s.editor.save).not.toHaveBeenCalled();
  });
});

const collectionState = (snapshots: ResourceSnapshot[] = [snapshot()]): CollectionState => ({ snapshots, complete: true, freshness: 'server', checking: false, version: 1, error: null });

describe('React collection and explicit recovery APIs', () => {
  it('shows submitted local rows before an initial server list answers', async () => {
    const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataCollection('studyNotes'), { wrapper: Wrapper });
    await waitFor(() => expect(b.collectionWatches).toHaveLength(1));
    await act(async () => b.collectionWatches[0].next({ ...collectionState([]), complete: false, freshness: 'unknown', documents: [{
      resource: snapshot().resource, value: snapshot().value, pending: true, needsAttention: false, deleting: false,
    }] }));
    expect(result.current.loading).toBe(false);
    expect(result.current.state?.complete).toBe(false);
    expect(result.current.state?.freshness).toBe('unknown');
  });
  beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); owner('owner'); });
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

  it('explains the unavailable offline list without logging a device error', async () => {
    const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataCollection('studyNotes'), { wrapper: Wrapper });
    await waitFor(() => expect(b.collectionWatches).toHaveLength(1));
    const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const offline = { ...collectionState([]), complete: false, freshness: 'unknown' as const,
      error: 'Collection cache is unavailable', errorCode: 'cache-unavailable' as const };
    try {
      await act(async () => b.collectionWatches[0].next(offline));
      expect(result.current.error).toBeTruthy();
      expect(result.current.loading).toBe(false);
      expect(report).not.toHaveBeenCalled();
      await act(async () => b.collectionWatches[0].next({ ...collectionState([]), error: 'IndexedDB failed' }));
      expect(report).toHaveBeenCalledWith('[data-engine]', 'IndexedDB failed');
      await act(async () => b.collectionWatches[0].next(collectionState()));
      expect(result.current.error).toBeNull();
    } finally { report.mockRestore(); }
  });

  it('subscribes to collection updates including remote deletion and never regresses them with an older refresh result', async () => {
    const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, unmount } = renderHook(() => useDataCollection('studyNotes'), { wrapper: Wrapper });
    await waitFor(() => expect(b.collectionWatches).toHaveLength(1));
    expect(result.current.loading).toBe(true);
    await act(async () => b.collectionWatches[0].next(collectionState()));
    expect(result.current.state?.snapshots[0].value).toEqual({ content: 'base' }); expect(result.current.loading).toBe(false);
    const refreshing = deferred<CollectionState>(); b.engine.refreshCollection.mockReturnValue(refreshing.promise);
    let refresh!: Promise<CollectionState>;
    await act(async () => { refresh = result.current.refresh(); });
    const deleted = collectionState([{ ...snapshot('base', 2), value: null, metadata: { ...snapshot().metadata!, revision: 2, deleted: true } }]);
    await act(async () => b.collectionWatches[0].next(deleted));
    await act(async () => { refreshing.resolve(collectionState()); await refresh; });
    expect(result.current.state).toEqual(deleted); expect(result.current.error).toBeNull();
    unmount(); expect(b.collectionWatches[0].stop).toHaveBeenCalledTimes(1);
  });

  it('classifies the exact refreshed collection before its React observation echoes', async () => {
    const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataCollection('studyNotes'), { wrapper: Wrapper });
    await waitFor(() => expect(b.collectionWatches).toHaveLength(1));
    await act(async () => b.collectionWatches[0].next({ ...collectionState([]), freshness: 'cache', complete: false }));
    expect(result.current.presence(resource.id).kind).toBe('unknown');
    b.engine.refreshCollection.mockResolvedValueOnce(collectionState());
    await act(async () => {
      await expect(result.current.refreshPresence(resource.id)).resolves.toMatchObject({ kind: 'present', source: 'server', snapshot: snapshot() });
    });
    expect(result.current.presence(resource.id).kind).toBe('unknown');
    expect(b.engine.refreshCollection).toHaveBeenCalledTimes(1);
  });

  it('rejects a late presence refresh after its owner is replaced', async () => {
    const first = makeBrowser(), second = makeBrowser();
    jest.mocked(createBrowserDataEngine).mockReturnValueOnce(first.browser).mockReturnValue(second.browser);
    const { result, rerender } = renderHook(() => useDataCollection('studyNotes'), { wrapper: Wrapper });
    await waitFor(() => expect(first.collectionWatches).toHaveLength(1));
    const answer = deferred<CollectionState>(); first.engine.refreshCollection.mockReturnValueOnce(answer.promise);
    const request = result.current.refreshPresence(resource.id).catch(error => error);
    owner('other'); rerender();
    await waitFor(() => expect(second.collectionWatches).toHaveLength(1));
    let failure: unknown;
    await act(async () => { answer.resolve(collectionState([])); failure = await request; });
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('active collection changed');
    expect(result.current.presence(resource.id).kind).toBe('unknown');
  });

  it('fences collection A-to-B-to-A callbacks and late refresh failures, and disables a null collection', async () => {
    const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, rerender } = renderHook(({ name }: { name: string | null }) => useDataCollection(name), { wrapper: Wrapper, initialProps: { name: 'studyNotes' as string | null } });
    await waitFor(() => expect(b.collectionWatches).toHaveLength(1));
    const refreshing = deferred<CollectionState>(); b.engine.refreshCollection.mockReturnValueOnce(refreshing.promise);
    let stale!: Promise<CollectionState>;
    await act(async () => { stale = result.current.refresh(); void stale.catch(() => undefined); });
    rerender({ name: 'sermons' }); rerender({ name: 'studyNotes' });
    await waitFor(() => expect(b.collectionWatches).toHaveLength(3));
    await act(async () => { b.collectionWatches[0].next(collectionState([snapshot('stale')])); refreshing.reject(new Error('old failure')); await stale.catch(() => undefined); });
    expect(result.current.state).toBeNull(); expect(result.current.error).toBeNull();
    await act(async () => b.collectionWatches[2].next(collectionState([snapshot('fresh')])));
    expect(result.current.state?.snapshots[0].value?.content).toBe('fresh');
    rerender({ name: null }); expect(result.current.state).toBeNull(); expect(result.current.loading).toBe(false);
    await expect(result.current.refresh()).rejects.toThrow('active collection changed');
  });

  it('reports collection watch and refresh failures and fences callbacks after owner replacement', async () => {
    const first = makeBrowser(), second = makeBrowser(); first.engine.watchCollection.mockImplementationOnce(() => { throw new Error('watch unavailable'); });
    jest.mocked(createBrowserDataEngine).mockReturnValueOnce(first.browser).mockReturnValue(second.browser);
    const { result, rerender } = renderHook(() => useDataCollection('studyNotes'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.error).toBe('dataSync.backgroundFailure'));
    first.engine.refreshCollection.mockRejectedValueOnce(new Error('refresh unavailable'));
    await act(async () => { await result.current.refresh().catch(() => undefined); });
    expect(result.current.error).toBe('dataSync.backgroundFailure');
    first.engine.refreshCollection.mockResolvedValueOnce(collectionState());
    await act(async () => { await result.current.refresh(); });
    expect(first.engine.watchCollection).toHaveBeenCalledTimes(2);
    await act(async () => first.collectionWatches[0].next(collectionState()));
    expect(result.current.error).toBeNull();
    owner('other'); rerender(); await waitFor(() => expect(second.collectionWatches).toHaveLength(1));
    expect(result.current.error).toBeNull();
    await act(async () => second.collectionWatches[0].next({ ...collectionState(), error: 'feed unavailable' }));
    expect(result.current.error).toBe('dataSync.backgroundFailure');
  });

  it('rejects superseded recovery actions even when navigation happens before their opening effect', async () => {
    const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, rerender } = renderHook(({ id }) => useDataDocument({ ...resource, id }, { autoSave: false }), { wrapper: Wrapper, initialProps: { id: 'note' } });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    let first!: Promise<void>, second!: Promise<void>;
    await act(async () => {
      first = result.current.recover('first'); void first.catch(() => undefined);
      second = result.current.recover('second'); void second.catch(() => undefined);
      rerender({ id: 'other' });
    });
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await expect(second).rejects.toMatchObject({ name: 'AbortError' });
    expect(b.engine.recoverEditor).not.toHaveBeenCalled();
  });

  it('applies same-tick functional updates against the latest controller draft and persists each immediately', async () => {
    const s = makeEditor(); const b = makeBrowser(s.editor); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    await act(async () => {
      const update = result.current.update;
      const first = update(current => ({ ...current, content: `${current?.content} A` }));
      const second = update(current => ({ ...current, content: `${current?.content} B` }));
      expect(s.editor.edit).toHaveBeenCalledTimes(2);
      expect(s.state.checkpoint.draft?.content).toBe('base A B');
      await Promise.all([first, second]);
    });
    expect(result.current.data?.content).toBe('base A B'); expect(s.editor.save).not.toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(750)); expect(s.editor.save).toHaveBeenCalledTimes(1);
  });

  it('rejects a captured update callback before touching an old account editor', async () => {
    const old = makeEditor(); const first = makeBrowser(old.editor), second = makeBrowser();
    jest.mocked(createBrowserDataEngine).mockReturnValueOnce(first.browser).mockReturnValue(second.browser);
    const { result, rerender } = renderHook(() => useDataDocument(resource, { autoSave: false }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    const staleUpdate = result.current.update;
    owner('other'); rerender(); await waitFor(() => expect(second.engine.openEditor).toHaveBeenCalledTimes(1));
    const updater = jest.fn(current => current);
    await expect(staleUpdate(updater)).rejects.toThrow('active editor changed');
    expect(updater).not.toHaveBeenCalled(); expect(old.editor.edit).not.toHaveBeenCalled();
  });

  it.each([false, true])('discovers without changing the open draft and explicitly recovers with normal autoSave=%s', async autoSave => {
    const old = makeEditor(), restored = makeEditor();
    restored.setState({ ...restored.state, checkpoint: { ...restored.state.checkpoint, draft: { content: 'recovered' }, dirty: true, editGeneration: 3 } });
    const b = makeBrowser(old.editor); b.engine.recoverEditor.mockResolvedValue(restored.editor);
    const recoveryRecord: RecoveryCheckpoint = { id: '["owner","previous-tab"]', record: { owner: 'owner', editorId: 'previous-tab', checkpoint: restored.state.checkpoint, prepared: null, unfinalized: [] } };
    b.engine.listRecoveryChoices.mockResolvedValue([recoveryRecord]); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource, { autoSave }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    expect(b.engine.listRecoveryChoices).not.toHaveBeenCalled(); expect(b.engine.recoverEditor).not.toHaveBeenCalled();
    let listed!: RecoveryCheckpoint[];
    await act(async () => { listed = await result.current.listRecoverable(); });
    expect(listed).toEqual([recoveryRecord]); expect(result.current.data).toEqual({ content: 'base' });
    expect(b.engine.listRecoveryChoices).toHaveBeenCalledWith(resource);
    expect(b.engine.listRecoverable).not.toHaveBeenCalled();
    let recovering!: Promise<void>;
    await act(async () => { recovering = result.current.recover(listed[0].id); });
    await act(async () => recovering);
    expect(old.editor.close).toHaveBeenCalledWith({ flush: autoSave }); expect(old.editor.edit).not.toHaveBeenCalled();
    expect(result.current.data).toEqual({ content: 'recovered' });
    expect(b.engine.recoverEditor).toHaveBeenCalledWith(resource, expect.stringContaining(':recovery:'), recoveryRecord.id,
      { signal: expect.any(AbortSignal), autoSaveOnResume: autoSave, broughtBackAt: null });
    await act(async () => jest.advanceTimersByTime(750)); expect(restored.editor.save).toHaveBeenCalledTimes(autoSave ? 1 : 0);
  });

  it('queues a recovered successor once while retaining the unknown predecessor', async () => {
    const old = makeEditor(), restored = makeEditor();
    restored.setState({ ...restored.state, checkpoint: { ...restored.state.checkpoint, draft: { content: 'B' }, dirty: true, editGeneration: 2, pending: { original: { generation: 1, value: { content: 'A' } } } } });
    const b = makeBrowser(old.editor); b.engine.recoverEditor.mockResolvedValue(restored.editor); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    let recovering!: Promise<void>; await act(async () => { recovering = result.current.recover('["owner","old"]'); }); await act(async () => recovering);
    await act(async () => jest.advanceTimersByTime(2_000)); expect(restored.editor.save).toHaveBeenCalledTimes(1);
    expect(restored.state.checkpoint.pending.original.value).toEqual({ content: 'A' });
    expect(restored.state.checkpoint.pending['op-1'].value).toEqual({ content: 'B' });
    await act(async () => restored.setState({ ...restored.state, checkpoint: { ...restored.state.checkpoint, confirmed: snapshot('A', 2), pending: { 'op-1': restored.state.checkpoint.pending['op-1'] } } }));
    await act(async () => jest.advanceTimersByTime(750)); expect(restored.editor.save).toHaveBeenCalledTimes(1);
    expect(result.current.data).toEqual({ content: 'B' });
  });

  it('aborts recovery on navigation, disposes its late result and never reactivates it after A-to-B-to-A', async () => {
    const old = makeEditor(), late = makeEditor(), fresh = makeEditor();
    const b = makeBrowser(old.editor); const pending = deferred<ManagedEditor>(); b.engine.recoverEditor.mockReturnValueOnce(pending.promise);
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, rerender } = renderHook(({ id }) => useDataDocument({ ...resource, id }, { autoSave: false }), { wrapper: Wrapper, initialProps: { id: 'note' } });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    let recovering!: Promise<void>; await act(async () => { recovering = result.current.recover('source'); void recovering.catch(() => undefined); });
    const signal = b.engine.recoverEditor.mock.calls[0][3]?.signal;
    b.engine.openEditor.mockResolvedValue(fresh.editor); rerender({ id: 'other' }); rerender({ id: 'note' });
    await act(async () => recovering.catch(() => undefined)); expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(late.editor));
    expect(late.editor.dispose).toHaveBeenCalledTimes(1); expect(b.engine.recoverEditor).toHaveBeenCalledTimes(1);
    expect(result.current.data).toEqual({ content: 'base' }); expect(result.current.error).toBeNull();
  });

  it('keeps an interrupted explicit recovery for the person to retry', async () => {
    const b = makeBrowser();
    const original = Object.assign(new Error('The server could not be reached'), { code: 'unavailable' });
    const failure = new PausedReadFailure(original);
    b.engine.recoverEditor.mockRejectedValueOnce(failure);
    const onceReachable = jest.fn(() => () => undefined);
    Object.assign(b.engine, { onceReachable });
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource, { autoSave: false }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    let recovering!: Promise<void>;
    await act(async () => { recovering = result.current.recover('source'); void recovering.catch(() => undefined); });
    let rejected: unknown;
    await act(async () => { await recovering.catch(error => { rejected = error; }); });
    expect(rejected).toBe(failure);
    expect(failure.code).toBe('unavailable'); expect(failure.cause).toBe(original);
    expect(b.engine.recoverEditor).toHaveBeenCalledTimes(1);
    expect(onceReachable).not.toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(10000));
    expect(b.engine.recoverEditor).toHaveBeenCalledTimes(1);
    let retry!: Promise<void>;
    await act(async () => { retry = result.current.retry(); });
    await act(async () => retry);
    expect(b.engine.recoverEditor).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
  });

  it('uses fresh IDs on repeated recovery, retries errors, and fences old-owner discovery results', async () => {
    const first = makeBrowser(), second = makeBrowser(); first.engine.recoverEditor.mockRejectedValueOnce(new Error('disk unavailable'));
    jest.mocked(createBrowserDataEngine).mockReturnValueOnce(first.browser).mockReturnValue(second.browser);
    const { result, rerender } = renderHook(() => useDataDocument(resource, { autoSave: false }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));
    let recovering!: Promise<void>; await act(async () => { recovering = result.current.recover('source'); void recovering.catch(() => undefined); });
    await act(async () => recovering.catch(() => undefined)); expect(result.current.error).toBe('disk unavailable');
    let retry!: Promise<void>; await act(async () => { retry = result.current.retry(); }); await act(async () => retry);
    expect(result.current.error).toBeNull();
    expect(first.engine.recoverEditor.mock.calls[0][1]).not.toBe(first.engine.recoverEditor.mock.calls[1][1]);
    const listing = deferred<RecoveryCheckpoint[]>(); first.engine.listRecoveryChoices.mockReturnValueOnce(listing.promise);
    let oldList!: Promise<RecoveryCheckpoint[]>; await act(async () => { oldList = result.current.listRecoverable(); void oldList.catch(() => undefined); });
    owner('other'); rerender(); await waitFor(() => expect(second.engine.openEditor).toHaveBeenCalledTimes(1));
    await act(async () => { listing.resolve([]); await oldList.catch(() => undefined); });
    await expect(oldList).rejects.toThrow('active editor changed'); expect(result.current.error).toBeNull();
  });
});

describe('a background failure elsewhere in the engine (BUG-20260927-engine-background-error-sticks-on-every-screen)', () => {
  beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); owner('owner'); });
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });
  const failInBackground = (text: string) => act(async () => { jest.mocked(createBrowserDataEngine).mock.calls.at(-1)?.[0]?.onError?.(new Error(text)); });

  it('does not reach a document that is already open', async () => {
    const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ content: 'base' }));

    await failInBackground('Collection cache is unavailable');

    expect(result.current.error).toBeNull();
    expect(result.current.data).toEqual({ content: 'base' });
  });

  it('does not reach a list that already shows its rows', async () => {
    const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataCollection('studyNotes'), { wrapper: Wrapper });
    await waitFor(() => expect(b.collectionWatches).toHaveLength(1));
    await act(async () => b.collectionWatches[0].next(collectionState([snapshot()])));

    await failInBackground('Data engine unavailable');

    expect(result.current.error).toBeNull();
    expect(result.current.state?.snapshots).toHaveLength(1);
  });

  it('does not explain a wait that began after it', async () => {
    const b = makeBrowser(); b.engine.openEditor.mockImplementation(() => new Promise(() => undefined));
    jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useDataDocument(id ? { ...resource, id } : null),
      { wrapper: Wrapper, initialProps: { id: null as string | null } });
    await failInBackground('an older failure');

    rerender({ id: 'opened-later' });
    await waitFor(() => expect(b.engine.openEditor).toHaveBeenCalled());

    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(true);
  });

  /** BUG-20261003-background-failure-without-address */
  describe('by what it was about', () => {
    const failAbout = (about: { collection: string; id?: string }) => act(async () => {
      jest.mocked(createBrowserDataEngine).mock.calls.at(-1)?.[0]?.onError?.(new Error('delivery failed'), about);
    });

    it('does not explain a waiting list with another collection\'s failure, and does with its own', async () => {
      const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
      const { result } = renderHook(() => useDataCollection('studyNotes'), { wrapper: Wrapper });
      await waitFor(() => expect(b.collectionWatches).toHaveLength(1));

      await failAbout({ collection: 'sermons', id: 'sermon-1' });
      await failAbout({ collection: 'sermons' });
      expect(result.current.error).toBeNull();

      await failAbout({ collection: 'studyNotes' });
      expect(result.current.error).toBe('dataSync.backgroundFailure');
    });

    it('does not explain a waiting document with another document\'s failure, and does with its own', async () => {
      const b = makeBrowser(); b.engine.openEditor.mockImplementation(() => new Promise(() => undefined));
      jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
      const { result } = renderHook(() => useDataDocument(resource), { wrapper: Wrapper });
      await waitFor(() => expect(b.engine.openEditor).toHaveBeenCalled());

      await failAbout({ collection: resource.collection, id: 'another-document' });
      await failAbout({ collection: resource.collection });
      expect(result.current.error).toBeNull();

      await failAbout(resource);
      expect(result.current.error).toBe('dataSync.backgroundFailure');
    });
  });

  it('still explains a list that is waiting when it happens', async () => {
    const b = makeBrowser(); jest.mocked(createBrowserDataEngine).mockReturnValue(b.browser);
    const { result } = renderHook(() => useDataCollection('studyNotes'), { wrapper: Wrapper });
    await waitFor(() => expect(b.collectionWatches).toHaveLength(1));

    await failInBackground('Data engine unavailable');

    expect(result.current.error).toBe('dataSync.backgroundFailure');
  });
});
