import { act, render, screen } from '@testing-library/react';

import ScratchPanel from '@/components/sermon/ScratchPanel';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { useDataEngine } from '@/data-engine/react.client';

import { useScratchDataDocument } from '../../hooks/useScratchDataDocument';
import { EngineScratchWorkspace } from '../EngineScratchWorkspace';

import type { RecoveryCheckpoint } from '@/data-engine/controller';
import type { Json, ResourceSnapshot } from '@/data-engine/types';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/data-engine/react.client', () => ({
  useDataEngine: jest.fn(),
  scratchDraftPreview: jest.requireActual('@/data-engine/react.client').scratchDraftPreview,
  waitsForOutlineParentReview: jest.requireActual('@/data-engine/react.client').waitsForOutlineParentReview,
  useRecoveryDiscovery: jest.requireActual('@/data-engine/useRecoveryDiscovery').useRecoveryDiscovery,
}));
jest.mock('../../hooks/useScratchDataDocument', () => ({ useScratchDataDocument: jest.fn() }));
jest.mock('@/data-engine/DataSyncStatus', () => ({ DataSyncStatus: jest.fn(() => <div data-testid="sync-status" />) }));
jest.mock('@/components/sermon/ScratchPanel', () => ({ __esModule: true, default: jest.fn(() => <div data-testid="scratch-panel" />) }));

const snapshot = (revision = 1, title = 'Confirmed'): ResourceSnapshot => ({
  resource: { collection: 'sermons', id: 'sermon' },
  value: { userId: 'owner', title, scratch: [{ id: 'note', text: 'Confirmed note', createdAt: '2026-09-12' }] },
  metadata: { protocol: 1, generation: 'generation', revision, deleted: false },
});
const syncStatus = (phase: string) => ({ phase }) as unknown as ReturnType<typeof useScratchDataDocument>['status'];
function setup(overrides: Partial<ReturnType<typeof useScratchDataDocument>> = {}) {
  const confirmed = snapshot();
  const scratch = {
    confirmed, remote: null, data: confirmed.value, state: null,
    status: syncStatus('saved'), recoveryIdentity: {}, error: null, loading: false, notes: [{ id: 'note', text: 'Local note', createdAt: '2026-09-12' }],
    outline: { introduction: [], main: [], conclusion: [] }, scratchRevision: 3, isWritePending: true,
    addScratchNote: jest.fn(), isScratchNoteCaptured: jest.fn(), restoreScratchNote: jest.fn(), updateScratchNote: jest.fn(), deleteScratchNote: jest.fn(),
    placeScratchNotes: jest.fn(), createPointWithScratch: jest.fn(), addOutlinePoint: jest.fn(), addOutlineSubPoint: jest.fn(),
    removeOutlinePoint: jest.fn(), renameOutlineTitle: jest.fn(), removeOutlineSubPoint: jest.fn(),
    keepLocal: jest.fn(async () => undefined), acceptRemote: jest.fn(async () => undefined), retry: jest.fn(async () => undefined),
    listRecoverable: jest.fn(async (): Promise<RecoveryCheckpoint[]> => []), discardRecovery: jest.fn(async () => undefined), recover: jest.fn(async () => undefined),
    ...overrides,
  } as ReturnType<typeof useScratchDataDocument>;
  jest.mocked(useDataEngine).mockReturnValue({ owner: 'owner', browser: null, failures: {} });
  jest.mocked(useScratchDataDocument).mockImplementation(() => scratch);
  return scratch;
}
const statusProps = () => jest.mocked(DataSyncStatus).mock.calls.at(-1)![0];
const panelProps = () => jest.mocked(ScratchPanel).mock.calls.at(-1)![0];
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const recovered = (id: string, title: unknown = 'Recovery', scratch: unknown = [{ text: 'Unsaved text' }]): RecoveryCheckpoint => ({
  id,
  record: { owner: 'owner', editorId: id, prepared: null, unfinalized: [], checkpoint: {
    draft: { title: title as Json, scratch: scratch as Json }, confirmed: snapshot(), dirty: true,
    editGeneration: 1, remoteCandidate: null, conflicts: [], pending: {},
  } },
});

describe('EngineScratchWorkspace', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('passes the note and plan operations, counts thoughts per point, leaves delivery of the document to the header and lists saved drafts once the document is ready', async () => {
    const scratch = setup(); scratch.data = { ...scratch.data!, thoughts: [{ outlinePointId: 'p1' }, { outlinePointId: 'p1' }, { outlinePointId: 'p2' }] as unknown as Json };
    render(<EngineScratchWorkspace sermonId="sermon" />);
    expect(useScratchDataDocument).toHaveBeenCalledWith('sermon');
    expect(screen.getByTestId('sync-status')).toBeInTheDocument();
    expect(panelProps()).toMatchObject({ sermonId: 'sermon', notes: scratch.notes, outline: scratch.outline, isScratchWritePending: true, isReadOnly: false });
    for (const key of ['addScratchNote', 'restoreScratchNote', 'updateScratchNote', 'deleteScratchNote', 'placeScratchNotes', 'createPointWithScratch', 'addOutlinePoint', 'addOutlineSubPoint', 'removeOutlinePoint', 'renameOutlineTitle', 'removeOutlineSubPoint'] as const) expect(panelProps()[key]).toBe(scratch[key]);
    expect(panelProps().pointThoughtCount('p1')).toBe(2);
    expect(panelProps().pointThoughtCount('p2')).toBe(1);
    expect(panelProps().pointThoughtCount('none')).toBe(0);
    await act(async () => {});
    expect(scratch.listRecoverable).toHaveBeenCalledTimes(1);
    expect(scratch.recover).not.toHaveBeenCalled();
    // The page's header speaks for this document's delivery (BUG-20261006-sermon-conflict-choice-shown-twice).
    expect(statusProps()).toMatchObject({ status: null, error: null });
    expect(statusProps().onKeepLocal).toBeUndefined(); expect(statusProps().onAcceptRemote).toBeUndefined(); expect(statusProps().onRetry).toBeUndefined();
  });

  it.each([
    ['queued', true, true], ['sending', true, true], ['unknown', true, true],
    ['savingLocally', false, false], ['localFailure', false, false], ['refused', true, false],
  ])('derives the note-editing permission for %s with durable=%s', (phase, durable, allowed) => {
    const state = { durable } as ReturnType<typeof useScratchDataDocument>['state'];
    setup({ state, status: syncStatus(phase) });
    render(<EngineScratchWorkspace sermonId="sermon" />);
    expect(panelProps()).toMatchObject({ canEditQueuedNotes: allowed, isScratchWritePending: true });
  });

  it('emits only distinct confirmed snapshots, never the dirty visible draft', () => {
    const scratch = setup(); const publish = jest.fn(); const view = render(<EngineScratchWorkspace sermonId="sermon" onConfirmed={publish} />);
    expect(publish).toHaveBeenCalledWith(scratch.confirmed);
    scratch.data = { ...scratch.data!, title: 'Unsaved local words' };
    scratch.confirmed = JSON.parse(JSON.stringify(scratch.confirmed));
    view.rerender(<EngineScratchWorkspace sermonId="sermon" onConfirmed={publish} />);
    expect(publish).toHaveBeenCalledTimes(1);
    scratch.confirmed = snapshot(2, 'Acknowledged');
    view.rerender(<EngineScratchWorkspace sermonId="sermon" onConfirmed={publish} />);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[1][0].value.title).toBe('Acknowledged');
    scratch.confirmed = { ...snapshot(2, 'Legacy content change'), metadata: null };
    view.rerender(<EngineScratchWorkspace sermonId="sermon" onConfirmed={publish} />);
    expect(publish).toHaveBeenCalledTimes(3);
  });

  it('shows loading and absence separately, the error being said by the header', () => {
    const scratch = setup({ loading: true, data: null, confirmed: null, error: 'Read failed' });
    const view = render(<EngineScratchWorkspace sermonId="sermon" />);
    expect(screen.getByText('common.loading')).toBeInTheDocument();
    expect(screen.queryByTestId('scratch-panel')).not.toBeInTheDocument();
    expect(statusProps().error).toBeNull();
    scratch.loading = false; view.rerender(<EngineScratchWorkspace sermonId="sermon" />);
    expect(screen.getByText('common.noData')).toBeInTheDocument();
  });

  it('retains visible dirty notes while locking all editing after remote deletion', () => {
    const scratch = setup(); const view = render(<EngineScratchWorkspace sermonId="sermon" />);
    scratch.remote = { ...snapshot(2), value: null, metadata: { ...snapshot(2).metadata!, deleted: true } };
    view.rerender(<EngineScratchWorkspace sermonId="sermon" />);
    expect(panelProps().notes).toEqual(scratch.notes);
    expect(panelProps().isReadOnly).toBe(true);
    scratch.remote = null; scratch.confirmed = { ...snapshot(2), value: null };
    view.rerender(<EngineScratchWorkspace sermonId="sermon" />); expect(panelProps().isReadOnly).toBe(true);
    scratch.confirmed = { ...snapshot(3), metadata: { ...snapshot(3).metadata!, deleted: true } };
    view.rerender(<EngineScratchWorkspace sermonId="sermon" />); expect(panelProps().isReadOnly).toBe(true);
    scratch.confirmed = snapshot();
    view.rerender(<EngineScratchWorkspace sermonId="sermon" isReadOnly />); expect(panelProps().isReadOnly).toBe(true);
  });

  it('lists human recovery titles and previews automatically and recovers only the explicit selection', async () => {
    const scratch = setup();
    const sources = [
      recovered('source', 'My draft', [{ text: 'First' }, null, ['skip'], { text: 4 }, { text: 'Second' }]),
      recovered('fallback', ' ', null), recovered('confirmed', null, [{ text: 'x'.repeat(600) }]),
    ];
    jest.mocked(scratch.listRecoverable).mockResolvedValue(sources);
    render(<EngineScratchWorkspace sermonId="sermon" />);
    await act(async () => {});
    expect(statusProps().recoveryChoices).toEqual([
      { id: 'source', title: 'My draft', preview: 'First\nSecond', discard: expect.any(Function) },
      { id: 'fallback', title: 'freshness.entitySermon', discard: expect.any(Function) },
      { id: 'confirmed', title: 'Confirmed', preview: 'x'.repeat(500), discard: expect.any(Function) },
    ]);
    expect(scratch.recover).not.toHaveBeenCalled();
    const selected = statusProps().recoveryChoices![0];
    await act(async () => { await statusProps().onDiscardRecovery?.(selected.discard!); });
    expect(scratch.discardRecovery).toHaveBeenCalledWith(sources[0]);
    jest.mocked(scratch.listRecoverable).mockResolvedValue([]);
    await act(async () => { await statusProps().onRecover?.('source'); });
    expect(scratch.recover).toHaveBeenCalledWith('source');
    expect(statusProps().recoveryChoices).toEqual([]);
  });

  it('only offers the waiting words once, with full copyable text when the original sermon is gone', async () => {
    const text = 'Stored while choosing. '.repeat(50);
    const source = recovered('waiting');
    source.record.owner = 'owner';
    source.record.editorId = JSON.stringify(['unsent', 'sermons', 'sermon', 'scratch-addition', 'generation']);
    const { confirmed } = source.record.checkpoint;
    source.record.checkpoint.draft = { ...confirmed.value!, scratch: [{ id: 'new', text, createdAt: '2026-12-12' }, ...(confirmed.value!.scratch as Json[])] };
    const scratch = setup({ scratchAdditions: { editorId: source.record.editorId } as NonNullable<ReturnType<typeof useScratchDataDocument>['scratchAdditions']> });
    jest.mocked(scratch.listRecoverable).mockResolvedValue([source]);
    const view = render(<EngineScratchWorkspace sermonId="sermon" />);
    await act(async () => {});
    expect(statusProps().recoveryChoices).toEqual([]);
    scratch.confirmed = { ...confirmed, value: null, metadata: { ...confirmed.metadata!, deleted: true } };
    scratch.scratchAdditions = undefined;
    view.rerender(<EngineScratchWorkspace sermonId="sermon" isReadOnly recoveryOnly />);
    await act(async () => {});
    expect(statusProps().recoveryChoices).toEqual([expect.objectContaining({ id: source.id, preview: text, canOpen: false })]);
    expect(screen.queryByTestId('scratch-panel')).not.toBeInTheDocument();
  });

  it('offers direct review for the saved subpoint comparison without hiding another draft', async () => {
    const outline = (parent: string) => ({ introduction: [], main: ['a', 'b', 'c'].map(id => ({ id, text: id,
      subPoints: id === parent ? [{ id: 'child', text: 'Subpoint', position: 0 }] : [] })), conclusion: [] });
    const source = recovered('answered');
    source.answer = 'conflict';
    source.record.checkpoint.conflicts = [{ path: ['outline'], base: { exists: true, value: outline('a') },
      mine: { exists: true, value: outline('b') }, theirs: { exists: true, value: outline('c') } }];
    const scratch = setup();
    jest.mocked(scratch.listRecoverable).mockResolvedValue([source, recovered('unfinished')]);
    render(<EngineScratchWorkspace sermonId="sermon" />);
    await act(async () => {});
    expect(statusProps().reviewRecoveryId).toBe('answered');
    expect(statusProps().recoveryChoices?.map(({ id }) => id)).toEqual(['answered', 'unfinished']);
    expect(scratch.recover).not.toHaveBeenCalled();
    await act(async () => { await statusProps().onRecover?.('answered'); });
    expect(scratch.recover).toHaveBeenCalledWith('answered');
  });

  it('waits for the owner, the loaded document and a status before listing, and re-lists when phase or revision changes', async () => {
    const scratch = setup({ status: null }); const view = render(<EngineScratchWorkspace sermonId="sermon" />);
    await act(async () => {});
    expect(scratch.listRecoverable).not.toHaveBeenCalled();
    scratch.status = syncStatus('saved');
    view.rerender(<EngineScratchWorkspace sermonId="sermon" />); await act(async () => {});
    expect(scratch.listRecoverable).toHaveBeenCalledTimes(1);
    view.rerender(<EngineScratchWorkspace sermonId="sermon" />); await act(async () => {});
    expect(scratch.listRecoverable).toHaveBeenCalledTimes(1);
    scratch.status = syncStatus('saving');
    view.rerender(<EngineScratchWorkspace sermonId="sermon" />); await act(async () => {});
    expect(scratch.listRecoverable).toHaveBeenCalledTimes(2);
    scratch.confirmed = snapshot(2);
    view.rerender(<EngineScratchWorkspace sermonId="sermon" />); await act(async () => {});
    expect(scratch.listRecoverable).toHaveBeenCalledTimes(3);
    expect(scratch.recover).not.toHaveBeenCalled();
  });

  it('publishes listing errors and rejects an explicit recovery that fails', async () => {
    const scratch = setup();
    jest.mocked(scratch.listRecoverable).mockRejectedValueOnce(new Error('Storage failed'));
    const view = render(<EngineScratchWorkspace sermonId="sermon" />); await act(async () => {});
    // The screen reads words; the engine's sentence goes to the console (BUG-20261003-engine-error-sentence-on-screen).
    expect(statusProps().recoveryError).toBe('dataSync.documentFailed');
    jest.mocked(scratch.listRecoverable).mockRejectedValueOnce('unexpected');
    scratch.status = syncStatus('saving');
    view.rerender(<EngineScratchWorkspace sermonId="sermon" />); await act(async () => {});
    expect(statusProps().recoveryError).toBe('dataSync.documentFailed');
    jest.mocked(scratch.listRecoverable).mockResolvedValue([recovered('source')]);
    scratch.status = syncStatus('saved');
    view.rerender(<EngineScratchWorkspace sermonId="sermon" />); await act(async () => {});
    expect(statusProps().recoveryError).toBeNull();
    expect(statusProps().recoveryChoices).toHaveLength(1);
    jest.mocked(scratch.recover).mockRejectedValueOnce(new Error('Recovery failed'));
    await act(async () => { await expect(statusProps().onRecover!('source')).rejects.toThrow('Recovery failed'); });
    expect(statusProps().recoveryChoices).toHaveLength(1);
  });

  it('fences a late recovery list and a stale recovery callback after the document identity changes', async () => {
    const scratch = setup(); const pending = deferred<RecoveryCheckpoint[]>();
    jest.mocked(scratch.listRecoverable).mockReturnValueOnce(pending.promise);
    const publish = jest.fn(); const view = render(<EngineScratchWorkspace sermonId="sermon" onConfirmed={publish} />);
    const oldActions = statusProps();
    expect(statusProps().recoveryLoading).toBe(true);
    jest.mocked(useDataEngine).mockReturnValue({ owner: null, browser: null, failures: {} });
    scratch.recoveryIdentity = {};
    view.rerender(<EngineScratchWorkspace sermonId="sermon" onConfirmed={publish} />);
    await act(async () => { pending.resolve([recovered('old-account')]); });
    expect(statusProps().recoveryChoices).toEqual([]);
    expect(panelProps().isReadOnly).toBe(true);
    await expect(oldActions.onRecover!('old')).rejects.toThrow();
    expect(scratch.recover).not.toHaveBeenCalled();
    expect(scratch.listRecoverable).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('ignores a late recovery completion and a late listing failure after navigation and unmount', async () => {
    const scratch = setup(); const pending = deferred<void>(); jest.mocked(scratch.recover).mockReturnValueOnce(pending.promise);
    const publish = jest.fn(); const view = render(<EngineScratchWorkspace sermonId="sermon" onConfirmed={publish} />);
    await act(async () => {});
    let request!: Promise<void>; act(() => { request = statusProps().onRecover!('source') as Promise<void>; });
    scratch.recoveryIdentity = {};
    view.rerender(<EngineScratchWorkspace sermonId="other" onConfirmed={publish} />);
    await act(async () => { pending.resolve(); await request.catch(() => undefined); });
    expect(statusProps().recoveryChoices).toEqual([]);
    expect(publish).toHaveBeenCalledTimes(1);
    const listing = deferred<RecoveryCheckpoint[]>(); jest.mocked(scratch.listRecoverable).mockReturnValueOnce(listing.promise);
    scratch.status = syncStatus('saving');
    view.rerender(<EngineScratchWorkspace sermonId="other" onConfirmed={publish} />);
    const actions = statusProps();
    view.unmount(); await act(async () => { listing.reject(new Error('Late failure')); });
    await expect(actions.onRecover!('source')).rejects.toThrow(); expect(scratch.recover).toHaveBeenCalledTimes(1);
  });

  it('lets the newest listing win over an older success', async () => {
    const scratch = setup(); const old = deferred<RecoveryCheckpoint[]>();
    jest.mocked(scratch.listRecoverable).mockReturnValueOnce(old.promise).mockResolvedValueOnce([recovered('new')]);
    const view = render(<EngineScratchWorkspace sermonId="sermon" />);
    scratch.status = syncStatus('saving');
    view.rerender(<EngineScratchWorkspace sermonId="sermon" />); await act(async () => {});
    await act(async () => { old.resolve([recovered('stale')]); });
    expect(statusProps().recoveryChoices?.[0].id).toBe('new');
  });
});

it('keeps pending-created sermon scratch editable while retaining actual deletion and reading locks', () => {
  const scratch = setup();
  scratch.confirmed = { resource: snapshot().resource, value: null, metadata: null };
  scratch.presence = { kind: 'creating', source: 'local', snapshot: { ...scratch.confirmed, value: scratch.data } };
  const view = render(<EngineScratchWorkspace sermonId="sermon" />);
  expect(panelProps().isReadOnly).toBe(false);
  scratch.presence = { kind: 'unknown', source: 'cache', snapshot: scratch.confirmed };
  view.rerender(<EngineScratchWorkspace sermonId="sermon" />); expect(panelProps().isReadOnly).toBe(true);
  scratch.presence = { kind: 'creating', source: 'local', snapshot: { ...scratch.confirmed, value: scratch.data } };
  scratch.remote = { ...snapshot(2), value: null, metadata: { ...snapshot(2).metadata!, deleted: true } };
  view.rerender(<EngineScratchWorkspace sermonId="sermon" />); expect(panelProps().isReadOnly).toBe(true);
  scratch.remote = null;
  view.rerender(<EngineScratchWorkspace sermonId="sermon" isReadOnly />); expect(panelProps().isReadOnly).toBe(true);
});
