import { act, renderHook } from '@testing-library/react';

import { useDataDocument, useDocumentActions } from '@/data-engine/react.client';
import { UNKNOWN_RECORD_PRESENCE } from '@/data-engine/recordPresence';
import { DataSession } from '@/data-engine/session';
import { newClientId } from '@/utils/clientId';
import { materializedNoteId, outlineNoteSketchId } from '@/utils/scratchPlacement';

import { useScratchDataDocument } from '../useScratchDataDocument';

import type { EditorState } from '@/data-engine/controller';
import type { SyncStatus } from '@/data-engine/status';
import type { DocumentData, Json, ResourceSnapshot } from '@/data-engine/types';
import type { ScratchNote } from '@/models/models';

jest.mock('@/data-engine/react.client', () => ({ useDataDocument: jest.fn(), useDocumentActions: jest.fn() }));
jest.mock('@/utils/clientId', () => ({ newClientId: jest.fn() }));

const note = (id: string, text = id): ScratchNote => ({ id, text, createdAt: '2026-09-12' });
const json = (value: unknown) => value as Json;

function setup(initial: DocumentData | null = { userId: 'owner', title: 'Keep title', scratch: json([note('a'), note('b')]) }) {
  const session = new DataSession({ resource: { collection: 'sermons', id: 'sermon' }, value: initial, metadata: null });
  let state: EditorState | null = { checkpoint: session.checkpoint(), durable: true, error: null, result: null };
  let error: string | null = null;
  let phase: SyncStatus['phase'] = 'saved';
  let persistence = Promise.resolve();
  const update = jest.fn(async (updater: (current: DocumentData | null) => DocumentData | null) => {
    try {
      session.edit(updater(session.checkpoint().draft));
      state = { checkpoint: session.checkpoint(), durable: false, error: null, result: null };
      await persistence;
      state = { ...state, durable: true };
    } catch (failure) {
      error = (failure as Error).message;
      throw failure;
    }
  });
  const save = jest.fn(async () => undefined);
  const captured: (DocumentData | null)[] = [];
  const commit = jest.fn(async (updater: (current: DocumentData | null, confirmed?: ResourceSnapshot) => DocumentData | null) => {
    const staged = update(current => updater(current, session.checkpoint().confirmed));
    captured.push(session.checkpoint().draft);
    await staged;
    await save();
  });
  jest.mocked(useDocumentActions).mockReturnValue({
    commit: (_resource, updater) => commit(updater),
    captureActionTime: () => undefined,
  } as ReturnType<typeof useDocumentActions>);
  const actions = { acceptRemote: jest.fn(), keepLocal: jest.fn(), applyAccountPreferenceReview: jest.fn(), getManualForm: jest.fn(), listRecoverable: jest.fn(), discardRecovery: jest.fn(), recover: jest.fn(), retry: jest.fn(), remove: jest.fn() };
  jest.mocked(useDataDocument).mockImplementation(() => ({
    actions: [], carryCouncilTopicToNew: jest.fn(), carryCouncilTopicToExisting: jest.fn(), discardAction: jest.fn(),
    outlineReviewVersion: 0,
    recoveryIdentity: {}, presence: UNKNOWN_RECORD_PRESENCE, readOnly: false, copySource: null, readOnlyReason: null,
    data: session.checkpoint().draft,
    confirmed: session.checkpoint().confirmed, version: null,
    remote: null, state, status: { phase } as SyncStatus,
    loading: false, error, edit: jest.fn(), update, save, commit, ...actions,
    importLegacyStudyNote: jest.fn(), holdDraftAlternative: jest.fn(), holdPlanCellAlternative: jest.fn(),
    capturePlanCellOpening: jest.fn(), editPlanCell: jest.fn(), stagePlanCells: jest.fn(),
    editUnverifiedPlanCell: jest.fn(), assertPlanCellsStored: jest.fn(), retainPlanCellAlternative: jest.fn(), savePlanCells: jest.fn(), restored: false, flushServiceOrderInputs: jest.fn(),
    saveServiceOrderInput: jest.fn(), useStoredServiceOrderInput: jest.fn(),
    backsUpPlanCell: jest.fn(), bindPlanCellBackups: jest.fn(),
    captureTemplateTitle: jest.fn(), captureSermonNoteText: jest.fn(),
    editSermonOutlineTitle: jest.fn(),
    captureSermonPlanMode: jest.fn(),
  }));
  let sequence = 0;
  jest.mocked(newClientId).mockImplementation(() => `new-${++sequence}`);
  return {
    update, save, commit, captured, actions, session,
    draft: () => session.checkpoint().draft!,
    notes: () => session.checkpoint().draft!.scratch as unknown as ScratchNote[],
    defer: (promise: Promise<void>) => { persistence = promise; },
    setState: (next: EditorState | null) => { state = next; },
    getState: () => state!,
    phase: (next: SyncStatus['phase']) => { phase = next; },
  };
}

describe('useScratchDataDocument', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('uses the shared sermon editor slot and forwards canonical state and recovery actions', () => {
    const s = setup();
    const { result, rerender } = renderHook(({ id }) => useScratchDataDocument(id), { initialProps: { id: 'sermon' as string | null } });
    expect(useDataDocument).toHaveBeenCalledWith({ collection: 'sermons', id: 'sermon' }, { slot: 'scratch' });
    expect(result.current.notes).toEqual([note('a'), note('b')]);
    expect(result.current.isWritePending).toBe(false);
    expect(result.current.scratchRevision).toBe(0);
    expect(result.current.keepLocal).toBe(s.actions.keepLocal);
    expect(result.current.acceptRemote).toBe(s.actions.acceptRemote);
    expect(result.current.listRecoverable).toBe(s.actions.listRecoverable);
    expect(result.current.discardRecovery).toBe(s.actions.discardRecovery);
    expect(result.current.recover).toBe(s.actions.recover);
    expect(result.current.retry).toBe(s.actions.retry);
    rerender({ id: null });
    expect(useDataDocument).toHaveBeenLastCalledWith(null, { slot: 'scratch' });
  });

  it('captures rapid manual adds immediately without dropping notes from an earlier render', async () => {
    const s = setup(); const { result, rerender } = renderHook(() => useScratchDataDocument('sermon'));
    const add = result.current.addScratchNote;
    const firstNote = { ...note('new-1', 'first'), section: 'main' as const };
    let first!: ScratchNote | null;
    await act(async () => {
      const firstSave = add(firstNote);
      const secondSave = add(note('new-2', 'second'));
      first = await firstSave;
      await secondSave;
    });
    expect(first).toMatchObject({ id: 'new-1', text: 'first', section: 'main' });
    expect(first?.createdAt).toEqual(expect.any(String));
    expect(s.notes().map(item => item.id)).toEqual(['new-2', 'new-1', 'a', 'b']);
    expect(s.draft().title).toBe('Keep title');
    expect(s.save).toHaveBeenCalledTimes(2);
    rerender();
    expect(result.current.scratchRevision).toBe(2);
    expect(result.current.isWritePending).toBe(true);
  });

  it('rejects blank captures and restores the exact identity, words and provenance once', async () => {
    const s = setup({ userId: 'owner', title: 'Keep title', scratch: json([note('b')]) }); const { result } = renderHook(() => useScratchDataDocument('sermon'));
    expect(await result.current.addScratchNote(note('blank', ' '))).toBeNull();
    expect(await result.current.restoreScratchNote(note('empty', '\n'))).toBeNull();
    expect(s.update).not.toHaveBeenCalled();
    expect(newClientId).not.toHaveBeenCalled();
    const restored = { ...note('a', '  restored  '), source: { noteId: 'source', heading: 'Heading' } };
    await act(async () => { await result.current.restoreScratchNote(restored); await result.current.restoreScratchNote(restored); });
    expect(s.notes()).toEqual([restored, note('b')]);
  });

  it('keeps newer words when the thought identity already exists', async () => {
    const s = setup(); const { result } = renderHook(() => useScratchDataDocument('sermon'));
    let restored: ScratchNote | null = null;
    await act(async () => { restored = await result.current.restoreScratchNote(note('a', 'Stale deleted words')); });
    expect(restored).toEqual(note('a'));
    expect(s.notes()).toEqual([note('a'), note('b')]);
  });

  it('edits text and optional sections, reorders and deletes without changing sibling notes', async () => {
    const s = setup(); const { result } = renderHook(() => useScratchDataDocument('sermon'));
    await act(async () => {
      result.current.updateScratchNote('a', { text: 'Edited' });
      result.current.setScratchNoteSection('a', 'conclusion');
      result.current.updateScratchNote('missing', { text: 'Do not insert' });
      result.current.moveScratchNote('a', ['b'], 1);
    });
    expect(s.notes()).toEqual([note('b'), { ...note('a', 'Edited'), section: 'conclusion' }]);
    await act(async () => { result.current.setScratchNoteSection('a', null); result.current.deleteScratchNote('b'); });
    expect(s.notes()).toEqual([note('a', 'Edited')]);
  });

  it('captures collection as one write and retries the same point if the first local capture failed', async () => {
    const s = setup();
    const { result } = renderHook(() => useScratchDataDocument('sermon'));
    let fail!: (reason: Error) => void;
    s.defer(new Promise((_resolve, reject) => { fail = reject; }));
    const collect = result.current.createPointWithScratch;
    const attempt = ['main', 'Saved point words', ['a'], 'same-point'] as const;
    await act(async () => {
      const started = collect(attempt[0], attempt[1], attempt[2], attempt[3]);
      fail(new Error('Local store refused the first capture'));
      await expect(started).rejects.toThrow('Local store refused');
    });
    s.defer(Promise.resolve());
    await act(async () => { await expect(collect(attempt[0], attempt[1], attempt[2], attempt[3], 'same')).resolves.toBe(true); });

    expect(s.draft().outline).toMatchObject({ main: [{ id: 'same-point', text: 'Saved point words' }] });
    expect(s.notes()).toEqual([note('b'), { ...note('a'), section: 'main', outlinePointId: 'same-point' }]);
    expect(s.save).toHaveBeenCalledTimes(1);
  });

  it('does not repeat an already captured collection over later edits to the point or its notes', async () => {
    const later = { userId: 'owner', outline: json({ introduction: [], main: [], conclusion: [{ id: 'same-point', text: 'Later title' }] }),
      scratch: json([note('a', 'Later words'), note('b')]) };
    const s = setup(later);
    const { result } = renderHook(() => useScratchDataDocument('sermon'));
    await act(async () => {
      await expect(result.current.createPointWithScratch('main', 'Earlier title', ['a'], 'same-point', 'same')).resolves.toBe(false);
    });
    expect(s.draft()).toEqual(later);
  });

  it('keeps a staged point deleted when the original collection form retries', async () => {
    const s = setup();
    const { result } = renderHook(() => useScratchDataDocument('sermon'));
    let fail!: (reason: Error) => void;
    s.defer(new Promise((_resolve, reject) => { fail = reject; }));
    const collect = (retry?: 'same') => result.current.createPointWithScratch('main', 'Point from note A', ['a'], 'then-removed', retry);
    await act(async () => {
      const started = collect();
      fail(new Error('Local store refused the first capture'));
      await expect(started).rejects.toThrow();
    });
    expect(s.draft().outline).toMatchObject({ main: [{ id: 'then-removed' }] });
    const afterDeletion = { ...s.draft(), outline: json({ introduction: [], main: [], conclusion: [] }), scratch: json([note('a'), note('b')]) };
    s.session.edit(afterDeletion);
    s.defer(Promise.resolve());
    await act(async () => { await expect(collect('same')).resolves.toBe(false); });
    expect(s.draft()).toEqual(afterDeletion);
  });

  it('keeps other notes and does not create an incomplete point if a selected card is gone', async () => {
    const s = setup();
    const { result } = renderHook(() => useScratchDataDocument('sermon'));
    await act(async () => {
      await expect(result.current.createPointWithScratch('main', 'Point from two notes', ['a', 'removed'], 'not-created'))
        .rejects.toMatchObject({ code: 'scratch-collection-selection-changed' });
    });
    expect(s.draft().outline).toBeUndefined();
    expect(s.notes()).toEqual([note('a'), note('b')]);
    expect(s.save).not.toHaveBeenCalled();
  });

  const destination = { section: 'conclusion', pointId: 'end', subPointId: 'end-sub' } as const;
  const moving = { ...note('moving', 'Keep every word'), section: 'introduction' as const, outlinePointId: 'intro' };
  const first = { ...note('first'), section: destination.section, outlinePointId: destination.pointId, subPointId: destination.subPointId };
  const next = { ...first, ...note('next') };
  const moveOutline = {
    introduction: [{ id: 'intro', text: 'Opening' }], main: [],
    conclusion: [{ id: 'end', text: 'Close', subPoints: [{ id: 'end-sub', text: 'Application', position: 1 }] }],
  };

  it('captures a move from a point to a gap under another section’s sub-point with its words intact', async () => {
    const s = setup({ userId: 'owner', outline: json(moveOutline), scratch: json([moving, first, next]) });
    const { result } = renderHook(() => useScratchDataDocument('sermon'));

    await act(async () => { await result.current.placeScratchNotes([moving.id], destination, next.id); });

    expect(s.update).toHaveBeenCalledTimes(1);
    expect(s.notes()).toEqual([first, { ...moving, section: 'conclusion', outlinePointId: 'end', subPointId: 'end-sub' }, next]);
    expect(s.draft().outline).toEqual(moveOutline);
  });

  it('preserves the order and fields of all other rows after inserting at a gap', async () => {
    const others = [note('pool'), first, { ...note('at-source'), outlinePointId: 'intro' }, next, note('last')];
    const s = setup({ userId: 'owner', outline: json(moveOutline), scratch: json([others[0], moving, ...others.slice(1)]) });
    const { result } = renderHook(() => useScratchDataDocument('sermon'));

    await act(async () => { await result.current.placeScratchNotes([moving.id], destination, next.id); });

    expect(s.notes().filter(row => row.id !== moving.id)).toEqual(others);
  });

  it.each(['missing', 'at another point'])('refuses a named neighbour that is already %s at capture', async kind => {
    const live = [moving, first, ...(kind === 'missing' ? [] : [{ ...note('next'), section: 'introduction' as const, outlinePointId: 'intro' }])];
    const s = setup({ userId: 'owner', outline: json(moveOutline), scratch: json(live) });
    const { result } = renderHook(() => useScratchDataDocument('sermon'));

    await act(async () => {
      await expect(result.current.placeScratchNotes([moving.id], destination, next.id)).rejects.toMatchObject({ code: 'scratch-placement-gap-gone' });
    });
    expect(s.notes()).toEqual(live);
  });

  it('materializes both a moved legacy reminder and a legacy gap anchor in one write', async () => {
    const from = { kind: 'point', id: 'intro' } as const;
    const before = { kind: 'subpoint', id: 'end-sub' } as const;
    const legacy = {
      ...moveOutline, introduction: [{ ...moveOutline.introduction[0], note: 'Opening words' }],
      conclusion: [{ ...moveOutline.conclusion[0], subPoints: [{ ...moveOutline.conclusion[0].subPoints[0], note: 'Application words' }] }],
    };
    const s = setup({ userId: 'owner', outline: json(legacy), scratch: json([first]) });
    const { result } = renderHook(() => useScratchDataDocument('sermon'));

    await act(async () => { await result.current.placeScratchNotes([outlineNoteSketchId(from)], destination, outlineNoteSketchId(before)); });

    expect(s.update).toHaveBeenCalledTimes(1);
    expect(s.draft().outline).toEqual(moveOutline);
    expect(s.notes()).toEqual([
      expect.objectContaining({ id: materializedNoteId(from, 'Opening words'), text: 'Opening words', outlinePointId: 'end', subPointId: 'end-sub' }),
      expect.objectContaining({ id: materializedNoteId(before, 'Application words'), text: 'Application words', subPointId: 'end-sub' }),
      first,
    ]);
  });

  it('uses canonical durability, dirty, delivery and error state to block composing unconfirmed notes', () => {
    const s = setup(); const clean = s.getState();
    const { result, rerender } = renderHook(() => useScratchDataDocument('sermon'));
    s.setState({ ...clean, durable: false }); rerender(); expect(result.current.isWritePending).toBe(true);
    s.setState(clean);
    for (const phase of ['queued', 'sending', 'unknown', 'conflict', 'refused', 'remoteChanged', 'deleted'] as const) {
      s.phase(phase); rerender(); expect(result.current.isWritePending).toBe(true);
    }
    s.phase('saved'); rerender(); expect(result.current.isWritePending).toBe(false);
    s.setState(null); rerender(); expect(result.current.scratchRevision).toBe(0);
    expect(result.current.isWritePending).toBe(false);
  });

  it('supports legacy sermons without a scratch field', async () => {
    const s = setup({ userId: 'owner' }); const { result } = renderHook(() => useScratchDataDocument('sermon'));
    expect(result.current.notes).toEqual([]);
    await act(async () => { await result.current.addScratchNote(note('first')); });
    expect(s.notes()).toEqual([expect.objectContaining({ text: 'first' })]);
  });

  it('keeps the same note identity when a manual capture is retried', async () => {
    const s = setup(); const { result } = renderHook(() => useScratchDataDocument('sermon'));
    const candidate = note('new-note', 'Save these words');
    await act(async () => {
      await result.current.addScratchNote(candidate);
      await result.current.addScratchNote(candidate);
    });
    expect(s.notes()).toEqual([candidate, note('a'), note('b')]);
  });

  it('recognizes a locally captured note by its exact identity, date and words', () => {
    const s = setup(); const { result, rerender } = renderHook(() => useScratchDataDocument('sermon'));
    const candidate = note('new-note', 'Save these words');
    const state = s.getState();
    const value = { ...state.checkpoint.confirmed.value, scratch: json([candidate]) };
    const draft = { ...state.checkpoint, draft: value, editGeneration: 1 };
    s.setState({ ...state, checkpoint: draft });
    rerender();
    expect(result.current.isScratchNoteCaptured(candidate)).toBe(false);
    s.setState({ ...state, checkpoint: { ...draft, pending: { request: { generation: 1, value } } } });
    rerender();
    expect(result.current.isScratchNoteCaptured(candidate)).toBe(true);
    expect(result.current.isScratchNoteCaptured({ ...candidate, text: 'Later words' })).toBe(false);
    expect(result.current.isScratchNoteCaptured({ ...candidate, createdAt: 'later' })).toBe(false);

    const revised = { ...candidate, text: 'Corrected words' };
    const edited = { ...value, scratch: json([revised]) };
    const pending = { first: { generation: 1, value }, second: { generation: 2, value: edited } };
    s.setState({ ...state, checkpoint: { ...draft, draft: edited, editGeneration: 2, pending } });
    rerender();
    expect(result.current.isScratchNoteCaptured(candidate)).toBe(false);
    expect(result.current.isScratchNoteCaptured(revised)).toBe(true);
    s.setState({ ...state, captureFailed: true, checkpoint: { ...draft, editGeneration: 3, pending } });
    rerender();
    expect(result.current.isScratchNoteCaptured(candidate)).toBe(false);
  });

  it.each([true, false])('keeps a corrected retry on one note and protects unfamiliar words (%s)', async known => {
    const prior = { ...note('new-note', known ? 'First attempt' : 'Unfamiliar words'), section: 'main' as const };
    const s = setup({ userId: 'owner', title: 'Keep title', scratch: json([prior, note('neighbor')]) });
    const { result } = renderHook(() => useScratchDataDocument('sermon'));
    const latest = { ...prior, text: 'Latest correction' };
    const submit = () => result.current.addScratchNote(latest, ['First attempt', 'Second attempt']);

    if (known) await act(async () => { await expect(submit()).resolves.toEqual(latest); });
    else await expect(submit()).rejects.toMatchObject({ code: 'decision-changed' });
    expect(s.notes()).toEqual([known ? latest : prior, note('neighbor')]);
  });
});

it('waits for the durable voice note and reuses its recording identity after retry', async () => {
  const s = setup();
  let accept!: () => void;
  s.defer(new Promise<void>(resolve => { accept = resolve; }));
  const view = renderHook(() => useScratchDataDocument('sermon'));
  const controller = view.result.current as typeof view.result.current & { addRecordedScratchNote?: (text: string, recordingId: string) => Promise<ScratchNote> };
  expect(typeof controller.addRecordedScratchNote).toBe('function');
  let finished = false;
  const pending = controller.addRecordedScratchNote!('Original voice text', 'source-1').then(() => { finished = true; });
  await act(async () => { await Promise.resolve(); });
  expect(finished).toBe(false);
  await act(async () => { accept(); await pending; });
  expect(s.notes().filter(note => note.id === 'audio:source-1')).toHaveLength(1);
  await act(async () => { await controller.addRecordedScratchNote!('Original voice text', 'source-1'); });
  expect(s.notes().filter(note => note.id === 'audio:source-1')).toHaveLength(1);
  view.unmount();
});
