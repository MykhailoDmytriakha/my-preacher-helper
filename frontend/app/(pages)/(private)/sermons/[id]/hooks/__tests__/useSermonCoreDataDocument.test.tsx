import { renderHook } from '@testing-library/react';

import { editorIdentity, manualChoiceRecoveryIdentity, recoveryEditorIdentity } from '@/data-engine/editorIdentity';
import { useDataDocument, useDataEngine, useDataForm, useRecoveryDiscovery } from '@/data-engine/react.client';
import { UNKNOWN_RECORD_PRESENCE } from '@/data-engine/recordPresence';
import { DataSession } from '@/data-engine/session';

import { useSermonCoreDataDocument } from '../useSermonCoreDataDocument';

import type { SermonCorePatch } from '../useSermonCoreDataDocument';
import type { RecoveryCheckpoint } from '@/data-engine/controller';
import type { DocumentData } from '@/data-engine/types';

jest.mock('@/data-engine/react.client', () => ({ ...jest.requireActual('@/data-engine/react.client'), useDataDocument: jest.fn(), useDataEngine: jest.fn(), useDataForm: jest.fn(), useRecoveryDiscovery: jest.fn(() => ({ choices: [], loading: false, error: null, recover: jest.fn(), refresh: jest.fn(), discard: jest.fn(async (action: () => Promise<void>) => action()) })) }));
function setup(value: DocumentData | null = { userId: 'owner', title: 'Original', verse: 'John 1', thoughts: [], preparation: {
  authorIntent: 'Keep', textContext: { passage: 'Keep passage', contextNotes: 'Old notes' },
} }) {
  const session = new DataSession({ resource: { collection: 'sermons', id: 'sermon' }, value, metadata: null });
  let durable = Promise.resolve();
  const api = {
    actions: [], carryCouncilTopicToNew: jest.fn(), carryCouncilTopicToExisting: jest.fn(), discardAction: jest.fn(),
    outlineReviewVersion: 0,
    recoveryIdentity: {}, presence: UNKNOWN_RECORD_PRESENCE, readOnly: false, copySource: null, readOnlyReason: null,
    data: value, confirmed: session.checkpoint().confirmed, version: null, remote: null,
    state: null, status: null, loading: false, error: null,
    commit: jest.fn(),
    importLegacyStudyNote: jest.fn(), holdDraftAlternative: jest.fn(), holdPlanCellAlternative: jest.fn(),
    capturePlanCellOpening: jest.fn(), editPlanCell: jest.fn(), stagePlanCells: jest.fn(),
    editUnverifiedPlanCell: jest.fn(), assertPlanCellsStored: jest.fn(), retainPlanCellAlternative: jest.fn(), savePlanCells: jest.fn(), restored: false, flushServiceOrderInputs: jest.fn(),
    saveServiceOrderInput: jest.fn(), useStoredServiceOrderInput: jest.fn(),
    backsUpPlanCell: jest.fn(), bindPlanCellBackups: jest.fn(),
    captureTemplateTitle: jest.fn(), captureSermonNoteText: jest.fn(),
    editSermonOutlineTitle: jest.fn(),
    captureSermonPlanMode: jest.fn(),
    update: jest.fn(async (updater: (current: DocumentData | null) => DocumentData | null) => {
      session.edit(updater(session.checkpoint().draft));
      api.data = session.checkpoint().draft;
      await durable;
    }),
    save: jest.fn(async () => undefined),
    propose: jest.fn(), keepLocal: jest.fn(), applyAccountPreferenceReview: jest.fn(), acceptRemote: jest.fn(), recover: jest.fn(), discardRecovery: jest.fn(), retry: jest.fn(), getManualForm: jest.fn(), listRecoverable: jest.fn(), edit: jest.fn(), remove: jest.fn(),
  } as ReturnType<typeof useDataDocument>;
  api.commit = jest.fn(async updater => {
    const staged = api.update(updater);
    await staged;
    await api.save();
  });
  jest.mocked(useDataDocument).mockImplementation(() => api);
  jest.mocked(useDataEngine).mockReturnValue({ owner: 'owner', browser: null, failures: {} });
  jest.mocked(useDataForm).mockImplementation(() => ({
    data: api.data, initialData: api.data, openingGeneration: undefined, openingData: api.data, recoveryIdentity: {}, recoveryReady: true, recoveryVersion: 'test-form', borrowedRecoveryIds: [], exactChoice: false, readOnly: false, active: false, busy: false, loading: false, durable: true, capturing: false, comparison: null, canDiscardStage: false, discardStageAndAcceptRemote: jest.fn(), dirty: false, status: null, error: null,
    propose: jest.fn(), keepLocal: jest.fn(), acceptRemote: jest.fn(), resolveOutlineReview: jest.fn(), begin: jest.fn(async () => undefined), follow: jest.fn(async () => undefined), update: jest.fn(), captureOutlineSubpoint: jest.fn(),
      captureDocumentMetadataAction: jest.fn(), captureMeetingDateInput: jest.fn(), captureDateAction: jest.fn(), captureMeetingField: jest.fn(), save: jest.fn(), cancel: jest.fn(), retry: jest.fn(), listRecoverable: jest.fn().mockResolvedValue([]), recover: jest.fn(), discardRecovery: jest.fn(),
  matchingSavedCopyDetails: jest.fn(),
    checkMatchingSavedCopy: jest.fn(async () => null), keepMatchingSavedCopy: jest.fn(),
  }));
  return { api, session, defer: (promise: Promise<void>) => { durable = promise; } };
}

/** The preparation fields look for copies of their own after the document does: take the search that belongs to the document. */
const documentCopies = () => {
  const { recoveryIdentity } = jest.mocked(useDataDocument).mock.results.at(-1)!.value;
  return jest.mocked(useRecoveryDiscovery).mock.calls.findLast(([options]) => options.identity === recoveryIdentity)![0];
};

describe('useSermonCoreDataDocument', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('uses the public core slot and exposes draft values plus canonical recovery actions', () => {
    const s = setup(); const { result, rerender } = renderHook(({ id }) => useSermonCoreDataDocument(id), { initialProps: { id: 'sermon' as string | null } });
    expect(useDataDocument).toHaveBeenCalledWith({ collection: 'sermons', id: 'sermon' }, { slot: 'core' });
    expect(result.current.coreValues).toEqual({ title: 'Original', verse: 'John 1' });
    expect(result.current.preparation.authorIntent).toBe('Keep');
    expect(result.current.isReadOnly).toBe(false);
    expect(result.current.recover).toBe(s.api.recover);
    expect(result.current.keepLocal).toBe(s.api.keepLocal);
    rerender({ id: null }); expect(useDataDocument).toHaveBeenCalledWith(null, { slot: 'core' });
  });

  it('previews only changed cards when a new sketch was added above existing words', async () => {
    const { api, session } = setup();
    api.status = { phase: 'saved' } as NonNullable<typeof api.status>;
    const { confirmed } = session.checkpoint();
    const old = { id: 'first', text: 'Already stored', createdAt: '2026-09-12' };
    const next = { ...old, id: 'second', text: 'Another note' };
    const base = { ...confirmed.value!, scratch: [old, next] };
    const draft = { ...base, scratch: [{ ...old, id: 'new', text: 'Fresh words' }, old, { ...next, text: 'Corrected' }] };
    const source: RecoveryCheckpoint = { id: 'earlier', record: {
      owner: 'owner', editorId: editorIdentity('earlier-tab', confirmed.resource, 'sermon', 'first'), prepared: null, unfinalized: [],
      checkpoint: { ...session.checkpoint(), confirmed: { ...confirmed, value: base }, draft, dirty: true },
    } };
    jest.mocked(api.listRecoverable).mockImplementation(async options => options?.manualChoiceCopies === 'only' ? [] : [source]);
    renderHook(() => useSermonCoreDataDocument('sermon'));
    const discovery = documentCopies();
    await expect(discovery.list()).resolves.toEqual([expect.objectContaining({ id: source.id, preview: 'Fresh words\nCorrected' })]);
  });

  it('offers ordinary core drafts and reopened core forks with the point title, with no offer for scratch drafts', async () => {
    const { api, session } = setup();
    api.status = { phase: 'saved' } as NonNullable<typeof api.status>;
    const { confirmed } = session.checkpoint();
    const base = { ...confirmed.value!, preparation: { exegeticalPlan: [{ id: 'point', title: 'Opening' }] } };
    const changed = { ...base, preparation: { exegeticalPlan: [{ id: 'point', title: 'Typed point' }] } };
    const source = (slot: string, checkpointId: string, recovery = false): RecoveryCheckpoint => {
      const editor = editorIdentity('earlier-tab', confirmed.resource, slot, checkpointId);
      return { id: checkpointId, record: {
        owner: 'owner', editorId: recovery ? recoveryEditorIdentity(editor, 'fork') : editor, prepared: null, unfinalized: [],
        checkpoint: { ...session.checkpoint(), confirmed: { ...confirmed, value: base }, draft: changed, dirty: true },
      } };
    };
    const ordinary = source('sermon', 'core-copy');
    const fork = source('sermon', 'core-fork', true);
    const isolated = source('core', 'isolated-core-copy');
    const scratch = source('scratch', 'scratch-copy');
    const submitted = source('core', 'submitted-copy');
    submitted.record.checkpoint.pending.send = { value: changed, generation: 0 };
    const reviewed = source('core', 'reviewed-copy');
    reviewed.record.editorId = manualChoiceRecoveryIdentity('chosen', 'later');
    jest.mocked(api.listRecoverable).mockImplementation(async options =>
      options?.manualChoiceCopies === 'only' ? [reviewed] : [ordinary, fork, isolated, scratch, submitted, reviewed]);

    renderHook(() => useSermonCoreDataDocument('sermon'));
    const options = documentCopies();
    const choices = await options.list();
    expect(choices).toEqual([
      expect.objectContaining({ id: ordinary.id, preview: 'Typed point' }),
      expect.objectContaining({ id: fork.id, preview: 'Typed point' }),
      expect.objectContaining({ id: isolated.id, preview: 'Typed point' }),
      expect.objectContaining({ id: reviewed.id }),
    ]);
    await options.recover(ordinary.id);
    expect(api.recover).toHaveBeenCalledWith(ordinary.id);
  });

  it('offers an independent saved point title while the earlier point addition is refused', async () => {
    const { api, session } = setup();
    api.status = { phase: 'refused' } as NonNullable<typeof api.status>;
    const { confirmed } = session.checkpoint();
    const sibling = { id: 'existing', title: 'Saved point' };
    const added = { id: 'new', title: '' };
    const value = { ...confirmed.value!, preparation: { exegeticalPlan: [sibling] } };
    const pending = { ...value, preparation: { exegeticalPlan: [sibling, added] } };
    const draft = { ...value, preparation: { exegeticalPlan: [sibling, { ...added, title: 'Words typed after Save' }] } };
    const source: RecoveryCheckpoint = { id: 'saved-point-draft', answer: 'refused', record: {
      owner: 'owner', editorId: editorIdentity('previous-tab', confirmed.resource, 'core', 'draft'),
      prepared: null, unfinalized: [], checkpoint: { ...session.checkpoint(), dirty: true, editGeneration: 2,
        confirmed: { ...confirmed, value }, draft, pending: { addition: { value: pending, generation: 1 } },
        unreadableExegeticalProofs: [{ nodeId: added.id, kind: 'title', generation: 'current', ancestors: [], pendingAddition: true }] },
    } };
    const unrelated = { ...source, id: 'unrelated', record: { ...source.record, checkpoint: {
      ...source.record.checkpoint, unreadableExegeticalProofs: undefined,
    } } };
    jest.mocked(api.listRecoverable).mockImplementation(async options => options?.manualChoiceCopies === 'only' ? [] : [source, unrelated]);
    renderHook(() => useSermonCoreDataDocument('sermon'));
    const discovery = documentCopies();
    await expect(discovery.list()).resolves.toEqual([expect.objectContaining({ id: source.id, preview: 'Words typed after Save' })]);
  });

  it('binds title and verse forms to selected fields and stages typing without a document commit', async () => {
    const s = setup(); const { result } = renderHook(() => useSermonCoreDataDocument('sermon'));
    expect(useDataForm).toHaveBeenCalledWith({ collection: 'sermons', id: 'sermon' }, 'title', [['title']]);
    expect(useDataForm).toHaveBeenCalledWith({ collection: 'sermons', id: 'sermon' }, 'verse', [['verse']]);
    for (const field of ['title', 'verse'] as const) {
      const binding = result.current[`${field}Binding`]; const form = result.current[`${field}Form`];
      await binding.begin(); await binding.update('Stage only');
      expect(form.begin).toHaveBeenCalledTimes(1);
      const updater = jest.mocked(form.update).mock.calls[0][0];
      expect(updater({ title: 'Other title', verse: 'Other verse', scratch: ['Unsaved sibling'] })).toEqual({
        title: 'Other title', verse: 'Other verse', scratch: ['Unsaved sibling'], [field]: 'Stage only',
      });
      expect(form.save).not.toHaveBeenCalled();
      await binding.save('Explicit save');
      expect(jest.mocked(form.save).mock.calls[0][0]!({ [field]: 'Stage only', scratch: ['Sibling'] })).toEqual({ [field]: 'Explicit save', scratch: ['Sibling'] });
      await binding.cancel(); expect(form.cancel).toHaveBeenCalledTimes(1);
    }
    expect(s.api.commit).not.toHaveBeenCalled();
  });

  it.each(['title', 'verse'] as const)('captures the %s action only when saving from the sermon header', async field => {
    setup();
    const { result } = renderHook(() => useSermonCoreDataDocument('sermon'));
    const capture = { documentMetadata: { time: { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_000_010 } } };
    const form = result.current[`${field}Form`], binding = result.current[`${field}Binding`];
    jest.mocked(form.captureDocumentMetadataAction).mockReturnValue(capture);
    await binding.update('New value');
    expect(form.captureDocumentMetadataAction).not.toHaveBeenCalled();
    await binding.save('New value');
    expect(form.captureDocumentMetadataAction).toHaveBeenCalledTimes(1);
    expect(form.save).toHaveBeenCalledWith(expect.any(Function), capture);
  });

  it('applies rapid core patches from stale callbacks to the current draft without replacing siblings', async () => {
    const s = setup(); const { result, rerender } = renderHook(() => useSermonCoreDataDocument('sermon'));
    const patch = result.current.patchCore;
    const a = patch({ title: 'First' });
    const b = patch({ verse: 'John 2', isPreached: false, sourceNoteIds: [] });
    await expect(a).resolves.toEqual({ delivery: 'queued' });
    await expect(b).resolves.toEqual({ delivery: 'queued' });
    expect(s.session.checkpoint().draft).toMatchObject({ title: 'First', verse: 'John 2', isPreached: false, sourceNoteIds: [], preparation: { authorIntent: 'Keep' }, thoughts: [] });
    rerender(); expect(result.current.coreValues).toEqual({ title: 'First', verse: 'John 2' });
    expect(s.api.save).toHaveBeenCalledTimes(2);
  });

  it('patches individual nested preparation leaves and preserves newer sibling values', async () => {
    const s = setup(); const { result } = renderHook(() => useSermonCoreDataDocument('sermon'));
    const patch = result.current.patchPreparation;
    await patch({ textContext: { passageSummary: 'Summary', repeatedWords: ['word'] } });
    await patch({ textContext: { contextNotes: 'New notes' }, mainIdea: { textIdea: 'Idea' } });
    expect(s.session.checkpoint().draft?.preparation).toEqual({ authorIntent: 'Keep', textContext: {
      passage: 'Keep passage', contextNotes: 'New notes', passageSummary: 'Summary', repeatedWords: ['word'],
    }, mainIdea: { textIdea: 'Idea' } });
    await patch({ textContext: { passageSummary: undefined, repeatedWords: [] }, authorIntent: undefined });
    expect(s.session.checkpoint().draft?.preparation).toEqual({ textContext: {
      passage: 'Keep passage', contextNotes: 'New notes', repeatedWords: [],
    }, mainIdea: { textIdea: 'Idea' } });
  });

  it('deletes optional core fields and rejects ownership or unrelated field mutation', async () => {
    const s = setup({ userId: 'owner', title: 'Original', verse: '', church: { name: 'Church' } });
    const { result } = renderHook(() => useSermonCoreDataDocument('sermon'));
    await result.current.patchCore({ church: undefined, date: '2026-09-12' });
    expect(s.session.checkpoint().draft).toEqual({ userId: 'owner', title: 'Original', verse: '', date: '2026-09-12' });
    await expect(result.current.patchCore({ userId: 'other' } as SermonCorePatch)).rejects.toThrow('Unsupported');
    expect(s.session.checkpoint().draft?.userId).toBe('owner');
  });

  it('does not submit until the draft is durable and retains it when local persistence fails', async () => {
    const s = setup(); let resolve!: () => void; s.defer(new Promise<void>(done => { resolve = done; }));
    const { result } = renderHook(() => useSermonCoreDataDocument('sermon'));
    const saving = result.current.patchCore({ title: 'Queued title' });
    expect(s.api.save).not.toHaveBeenCalled();
    resolve(); await expect(saving).resolves.toEqual({ delivery: 'queued' });
    s.defer(Promise.reject(new Error('Disk full')));
    await expect(result.current.patchPreparation({ authorIntent: 'Retain locally' })).rejects.toThrow('Disk full');
    expect(s.api.save).toHaveBeenCalledTimes(1);
    expect(s.session.checkpoint().draft?.preparation).toMatchObject({ authorIntent: 'Retain locally' });
  });

  it('propagates submission refusal without rewriting or clearing the draft', async () => {
    const s = setup(); jest.mocked(s.api.save).mockRejectedValueOnce(new Error('Journal failed'));
    const { result } = renderHook(() => useSermonCoreDataDocument('sermon'));
    await expect(result.current.patchCore({ title: 'Still mine' })).rejects.toThrow('Journal failed');
    expect(s.session.checkpoint().draft?.title).toBe('Still mine');
  });

  it('locks a copy shown for reading while device storage is silent, so the recorder and editors stay off', async () => {
    const s = setup(); const { result, rerender } = renderHook(() => useSermonCoreDataDocument('sermon'));
    expect(result.current.isReadOnly).toBe(false);
    s.api.readOnly = true; rerender();
    expect(result.current.isReadOnly).toBe(true);
    await expect(result.current.patchCore({ title: 'Typed into a copy' })).rejects.toThrow('not available');
  });

  it('locks absent, foreign-owner and confirmed or candidate deleted documents', async () => {
    const s = setup(); const { result, rerender } = renderHook(() => useSermonCoreDataDocument('sermon'));
    s.api.remote = { ...s.api.confirmed!, value: null }; rerender();
    expect(result.current.isReadOnly).toBe(true);
    await expect(result.current.patchCore({ title: 'Forbidden' })).rejects.toThrow('not available');
    s.api.remote = null; s.api.confirmed = { ...s.api.confirmed!, value: null }; rerender(); expect(result.current.isReadOnly).toBe(true);
    s.api.confirmed = { ...s.api.confirmed!, value: s.api.data, metadata: { protocol: 1, generation: 'g', revision: 2, deleted: true } };
    rerender(); expect(result.current.isReadOnly).toBe(true);
    s.api.confirmed = null; s.api.remote = { resource: { collection: 'sermons', id: 'sermon' }, value: s.api.data, metadata: { protocol: 1, generation: 'g', revision: 2, deleted: true } };
    rerender(); expect(result.current.isReadOnly).toBe(true);
    s.api.remote = null; jest.mocked(useDataEngine).mockReturnValue({ owner: 'other', browser: null, failures: {} });
    rerender(); expect(result.current.isReadOnly).toBe(true);
    jest.mocked(useDataEngine).mockReturnValue({ owner: null, browser: null, failures: {} });
    rerender(); expect(result.current.isReadOnly).toBe(true);
    expect(s.api.update).not.toHaveBeenCalled();
  });

  it('checks current draft ownership inside the updater even when a callback was captured earlier', async () => {
    const s = setup(); const { result } = renderHook(() => useSermonCoreDataDocument('sermon'));
    const patch = result.current.patchCore;
    s.session.edit({ userId: 'other' });
    await expect(patch({ title: 'Do not write' })).rejects.toThrow('not available');
    s.session.edit(null);
    await expect(patch({ title: 'Do not create' })).rejects.toThrow('not available');
    expect(s.api.save).not.toHaveBeenCalled();
  });

  it('queues confirmed plan deletion immediately while ordinary plan edits remain buffered', async () => {
    const s = setup();
    const { result } = renderHook(() => useSermonCoreDataDocument('sermon'));
    const edit = result.current.editPreparation;
    await edit(current => ({ ...current, exegeticalPlan: [{ id: 'first', title: 'Written words' }] }));
    expect(s.api.commit).not.toHaveBeenCalled();
    expect(s.api.save).not.toHaveBeenCalled();

    let accept!: () => void;
    s.defer(new Promise<void>(resolve => { accept = resolve; }));
    const deletion = edit(current => ({ ...current, exegeticalPlan: [] }), 'commit');
    expect(s.api.commit).toHaveBeenCalledTimes(1);
    expect(s.api.save).not.toHaveBeenCalled();
    accept();
    await deletion;
    expect(s.api.save).toHaveBeenCalledTimes(1);
    expect(s.session.checkpoint().draft?.preparation).toMatchObject({ authorIntent: 'Keep', exegeticalPlan: [] });
  });

  it('reads empty defaults and adds preparation to a legacy document without that map', async () => {
    const s = setup(null); const { result, rerender } = renderHook(() => useSermonCoreDataDocument(null));
    expect(result.current.coreValues).toEqual({ title: '', verse: '' });
    expect(result.current.preparation).toEqual({}); expect(result.current.isReadOnly).toBe(true);
    s.api.data = { userId: 'owner' }; s.session.edit(s.api.data); s.api.confirmed = null; rerender();
    await result.current.patchPreparation({ spiritual: { readAndPrayedConfirmed: true } });
    expect(s.session.checkpoint().draft?.preparation).toEqual({ spiritual: { readAndPrayedConfirmed: true } });
  });
});

it('offers a route to the saved thought only for the matching conflict and the same card', () => {
  const card = { id: 'a', date: 'day', text: 'Laptop words', tags: [] };
  const draft = { userId: 'owner', title: 'A sermon', thoughts: [card] };
  const { api, session } = setup(draft);
  const phone = { ...card, text: 'Phone words' };
  const metadata = { protocol: 1 as const, generation: 'same', revision: 1, deleted: false };
  const opening = session.checkpoint();
  const checkpoint = { ...opening, confirmed: { ...opening.confirmed, metadata },
    remoteCandidate: { ...opening.confirmed, value: { ...draft, thoughts: [phone] }, metadata: { ...metadata, revision: 2 } },
    pending: { editing: { generation: 1, value: draft, borrowedManualScope: 'separate' } },
    conflicts: [{ path: ['thoughts', 'id:a', 'text'], base: { exists: true, value: 'Opening' },
      mine: { exists: true, value: card.text }, theirs: { exists: true, value: phone.text } }] };
  api.state = { checkpoint, error: null, durable: true, result: null, borrowedManualAnswers: ['separate'], failedManualSaveSlot: 'thought:a' };
  api.status = { phase: 'conflict', canKeepLocal: false, canAcceptRemote: false } as NonNullable<typeof api.status>;
  const { result, rerender } = renderHook(() => useSermonCoreDataDocument('sermon'));
  expect(result.current.reviewThoughtId).toBe('a');
  const state = api.state;
  api.state = { ...state, failedManualSaveSlot: 'thought:b' };
  rerender(); expect(result.current.reviewThoughtId).toBeUndefined();
  api.state = { ...state, borrowedManualAnswers: [] };
  rerender(); expect(result.current.reviewThoughtId).toBeUndefined();
  api.state = state;
  api.status = { ...api.status, readFailed: true };
  rerender(); expect(result.current.reviewThoughtId).toBeUndefined();
  api.status = { ...api.status, readFailed: false };
  checkpoint.remoteCandidate.value.thoughts = [{ ...phone, date: 'different' }];
  rerender(); expect(result.current.reviewThoughtId).toBeUndefined();
});
