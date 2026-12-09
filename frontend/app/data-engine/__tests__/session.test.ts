import { request } from '@test-utils/checkpointFixtures';

import { projectExactManualChoice } from '../manualChoice';
import { applyCommand, validateCommand } from '../protocol';
import { readThoughtPlacementComparison } from '../rowConflictDetails';
import { keepUncontestedSermonFields } from '../sermonFieldChoice';
import { DataSession } from '../session';
import type { CommitRequest } from '../commits';
import type { PreachStatusAction } from '../preachStatusAction';
import type { DocumentData, ResourceSnapshot } from '../types';
const snap = (content = 'base', revision = 1): ResourceSnapshot => ({ resource: { collection: 'studyNotes', id: 'one' }, value: { content }, metadata: { protocol: 1, generation: 'g1', revision, deleted: false } });

describe('DataSession', () => {
  it('does not turn the retirement blank into a new edit when a reopened plan receives the Undo answer', () => {
    const point = { id: 'point', text: 'Point heading' };
    const outline = { introduction: [], main: [point], conclusion: [] };
    const retired: ResourceSnapshot = { resource: { collection: 'sermons', id: 'sermon' },
      metadata: { protocol: 1, generation: 'g1', revision: 2, deleted: false, operationId: 'remove' },
      value: { outline: { ...outline, main: [] }, planText: { point: '' } } };
    const words = 'The words restored by Undo';
    const saved: ResourceSnapshot = { ...retired, metadata: { ...retired.metadata!, revision: 3, operationId: 'undo' },
      value: { outline, planText: { point: words } } };
    const reopened = new DataSession(retired);
    reopened.edit({ ...retired.value!, outline });
    reopened.registerCommit('undo', reopened.checkpoint().editGeneration, saved.value);
    reopened.accept({ kind: 'acknowledged', operationId: 'undo', snapshot: saved, committed: saved.metadata! }, false, {
      ...request('undo'), planTextEvidence: { observedPlanTextRestore: { words: { point: words }, revision: 1 } },
      committedSermonText: { operationId: 'undo', changes: [{ key: '["planText","point",null]',
        path: ['planText', 'point'], after: { exists: true, value: words } }] },
    });

    expect(reopened.checkpoint()).toMatchObject({ confirmed: saved, draft: saved.value, conflicts: [], dirty: false });
  });

  it('keeps a deliberately reselected plan mode and words from both devices', () => {
    const base = { ...snap(), resource: { collection: 'sermons', id: 'sermon' },
      value: { planMode: 'manual', planText: { start: 'Opening', end: 'Closing' } } };
    const candidate = { ...base, metadata: { ...base.metadata!, revision: 2 },
      value: { planMode: 'ai', planText: { start: 'Opening', end: 'New closing' } } };
    const editor = new DataSession(base);
    const draft = { ...base.value, planText: { ...base.value.planText, start: 'My opening' } };
    editor.edit(draft);
    editor.registerCommit('mode-save', 1, draft);
    const manual = { exists: true, value: 'manual' };
    editor.accept({ kind: 'conflict', operationId: 'mode-save', snapshot: candidate, conflicts: [{
      path: ['planMode'], base: manual, mine: manual, theirs: { exists: true, value: 'ai' },
    }] });
    editor.release('mode-save');
    editor.keepLocal();
    expect(editor.checkpoint().draft).toEqual({
      planMode: 'manual', planText: { start: 'My opening', end: 'New closing' },
    });
  });

  it('keeps a reselected unlocked thought after an uncertain conflict without replacing its remote words', () => {
    const thought = { id: 'one', date: '2026-11-08', tags: [], text: 'Original words' };
    const neighbor = { ...thought, id: 'neighbor', isLocked: true };
    const base = { ...snap(), resource: { collection: 'sermons', id: 'sermon' }, value: { thoughts: [thought, neighbor] } };
    const saved = { ...thought, text: 'Later words', isLocked: true };
    const candidate = { ...base, metadata: { ...base.metadata!, revision: 2 }, value: { thoughts: [saved, neighbor] } };
    const editor = new DataSession(base);
    editor.registerCommit('lock-save', 1, base.value);
    editor.accept({ kind: 'conflict', operationId: 'lock-save', snapshot: candidate, conflicts: [{
      path: ['thoughts', 'id:one', 'isLocked'], base: { exists: true, value: false },
      mine: { exists: true, value: false }, theirs: { exists: true, value: true },
    }] });
    editor.release('lock-save');
    editor.keepLocal();
    expect(editor.checkpoint()).toMatchObject({
      confirmed: candidate, dirty: true, draft: { thoughts: [{ ...saved, isLocked: false }, neighbor] },
    });
  });

  it('accepts an omitted saved lock exactly and preserves independent thought edits', () => {
    const thought = { id: 'one', date: '2026-11-08', tags: [], text: 'Original words' };
    const neighbor = { ...thought, id: 'neighbor' };
    const base = { ...snap(), resource: { collection: 'sermons', id: 'sermon' }, value: { thoughts: [thought, neighbor] } };
    const saved = { ...thought, text: 'Later words' };
    const candidate = { ...base, metadata: { ...base.metadata!, revision: 2 }, value: { thoughts: [saved, neighbor] } };
    const conflicts = [{ path: ['thoughts', 'id:one', 'isLocked'], base: { exists: true, value: false },
      mine: { exists: true, value: true }, theirs: { exists: true, value: false } }];
    const locked = { ...thought, isLocked: true };
    expect(keepUncontestedSermonFields(base, { thoughts: [locked, neighbor] }, candidate, conflicts)).toEqual(candidate.value);
    const otherEdit = { ...neighbor, isLocked: true };
    expect(keepUncontestedSermonFields(base, { thoughts: [locked, otherEdit] }, candidate, conflicts)).toEqual({
      thoughts: [saved, otherEdit],
    });
  });

  it('offers complete thought destinations and retains independent words whichever side is chosen', () => {
    const location = (outlinePointId: string, subPointId: string | null) => ({ outlinePointId, subPointId });
    const opening = location('first', 'first-sub');
    const saved = location('last', null);
    const thought = { id: 'one', date: '2026-11-08', tags: [], text: 'Opening words', ...opening };
    const outline = { introduction: [{ id: 'first', text: 'First', subPoints: [{ id: 'first-sub', text: 'Sub', position: 0 }] }],
      main: [], conclusion: [{ id: 'last', text: 'Last' }] };
    const initialBoard = { introduction: ['one'], main: [], conclusion: [], ambiguous: [] };
    const savedBoard = { introduction: [], main: [], conclusion: ['one'], ambiguous: [] };
    const base = { ...snap(), resource: { collection: 'sermons', id: 'sermon' },
      value: { thoughts: [thought], outline, structure: initialBoard, thoughtsBySection: initialBoard } };
    const candidate = { ...base, metadata: { ...base.metadata!, revision: 2 },
      value: { ...base.value, thoughts: [{ ...thought, ...saved }], structure: savedBoard, thoughtsBySection: savedBoard } };
    const draft = { ...base.value, thoughts: [{ ...thought, text: 'Independent new words' }] };
    const conflicts = [{ path: ['thoughts', 'id:one', 'outlineLocation'], base: { exists: true, value: opening },
      mine: { exists: true, value: opening }, theirs: { exists: true, value: saved } }];
    const editor = new DataSession(base);
    editor.edit(draft);
    editor.registerCommit('placement-save', 1, draft);
    editor.accept({ kind: 'conflict', operationId: 'placement-save', snapshot: candidate, conflicts });
    expect(readThoughtPlacementComparison(editor.checkpoint())).toMatchObject({
      locations: [{ id: 'one', mine: opening, stored: saved }],
    });
    editor.release('placement-save');
    editor.keepLocal();
    expect(editor.checkpoint()).toMatchObject({ dirty: true, draft: {
      ...draft, thoughts: [{ ...thought, text: 'Independent new words' }],
    } });
    expect(keepUncontestedSermonFields(base, draft, candidate, conflicts)).toEqual({
      ...candidate.value, thoughts: [{ ...thought, ...saved, text: 'Independent new words' }],
    });
  });

  it('keeps a deliberately reselected empty duration without replacing the remote step title', () => {
    const step = { id: 'step', templateId: 'template', order: 1, durationMin: null, instanceTitle: 'Old title' };
    const base = { ...snap(), resource: { collection: 'groups', id: 'group' }, value: { flow: [step] } };
    const storedStep = { ...step, durationMin: 40, instanceTitle: 'New title' };
    const candidate = { ...base, metadata: { ...base.metadata!, revision: 2 }, value: { flow: [storedStep] } };
    const editor = new DataSession(base);
    editor.registerCommit('duration-save', 1, base.value);
    editor.accept({ kind: 'conflict', operationId: 'duration-save', snapshot: candidate, conflicts: [{
      path: ['flow', 'id:step', 'durationMin'], base: { exists: false }, mine: { exists: false },
      theirs: { exists: true, value: 40 },
    }] });
    editor.release('duration-save');
    editor.keepLocal();
    expect(editor.checkpoint()).toMatchObject({ confirmed: candidate, dirty: true,
      draft: { flow: [{ ...storedStep, durationMin: null }] },
    });
  });

  it('keeps a deliberately reselected block status without replacing remote text or a different block', () => {
    const block = { id: 'block', status: 'draft', createdAt: 'born', title: 'Name', content: 'Original words' };
    const other = { ...block, id: 'other' };
    const base = { ...snap(), resource: { collection: 'groups', id: 'group' }, value: { templates: [block, other] } };
    const storedBlock = { ...block, status: 'filled', content: 'Latest remote words' };
    const storedOther = { ...other, status: 'empty' };
    const candidate = { ...base, metadata: { ...base.metadata!, revision: 2 }, value: { templates: [storedBlock, storedOther] } };
    const editor = new DataSession(base);
    editor.registerCommit('status-save', 1, base.value);
    editor.accept({ kind: 'conflict', operationId: 'status-save', snapshot: candidate, conflicts: [{
      path: ['templates', 'id:block', 'status'], base: { exists: true, value: 'draft' },
      mine: { exists: true, value: 'draft' }, theirs: { exists: true, value: 'filled' },
    }] });
    editor.release('status-save');
    editor.keepLocal();
    expect(editor.checkpoint()).toMatchObject({ confirmed: candidate, dirty: true,
      draft: { templates: [{ ...storedBlock, status: 'draft' }, storedOther] },
    });
  });

  it.each(['sermons', 'serviceOrders'] as const)('keeps the exact list shown in an authored addition comparison for %s', collection => {
    const sermon = collection === 'sermons';
    const path = sermon ? ['preparation', 'textContext', 'repeatedWords'] : ['steps', 'id:reading', 'scriptureRefs'];
    const content = (items: string[], note: string): DocumentData => sermon
      ? { userId: 'owner', preparation: { textContext: { repeatedWords: items, contextNotes: note } } }
      : { userId: 'owner', steps: [{ id: 'reading', title: 'Reading', scriptureRefs: items, body: note }] };
    const base: ResourceSnapshot = { ...snap(), resource: { collection, id: 'one' }, value: content([], 'Opening words') };
    const mine = content(['A'], 'Opening words');
    const stored: ResourceSnapshot = { ...base, metadata: { ...base.metadata!, revision: 3 }, value: content(['B'], 'Server words') };
    const result = { kind: 'conflict' as const, operationId: 'first', snapshot: stored, conflicts: [{
      path, code: 'authored-list-review', base: { exists: true, value: [] },
      mine: { exists: true, value: ['A'] }, theirs: { exists: true, value: ['B'] },
    }] };
    const request: CommitRequest = {
      id: 'first', owner: 'owner', editorId: 'form', editGeneration: 1, baseline: base, value: mine,
      predecessor: null, revision: 1, initialized: false, working: base, intended: mine, command: null, submitted: null,
      sequence: 0, state: 'conflict', result, unfinalized: [],
    };
    const session = new DataSession(base);
    session.edit(mine);
    session.applyCommit(request);
    const checkpoint = session.checkpoint();
    if (sermon) {
      const record = { owner: 'owner', editorId: 'form', prepared: null, unfinalized: [], checkpoint };
      const decision = { request, stored, value: mine, selection: [path] };
      expect(projectExactManualChoice(record, { ...decision, choice: 'local' }, [request])[0].checkpoint.draft)
        .toEqual(content(['A'], 'Server words'));
      const amended = { ...decision, value: content(['C'], 'Opening words') };
      expect(projectExactManualChoice(record, { ...amended, choice: 'local' }, [request])[0].checkpoint.draft)
        .toEqual(content(['C'], 'Server words'));
      expect(projectExactManualChoice(record, { ...decision, choice: 'remote' }, [request])[0].checkpoint.draft)
        .toEqual(content(['B'], 'Server words'));
    } else {
      session.release(request.id);
      session.keepLocal();
      expect(session.checkpoint().draft).toEqual(content(['A'], 'Server words'));
    }
  });

  it.each(['kept', 'deleted', 'replaced', 'deleted with notes', 'replaced with notes'] as const)('keeps status intent only for the same date through local and recovered choices when the row is %s', scenario => {
    const birth = '2026-11-08T00:00:00.000Z';
    const row = { id: 'date', createdAt: birth, date: '2026-12-13', status: 'planned', notes: 'Base notes' };
    const neighbor = { ...row, id: 'other', status: 'preached' };
    const base: ResourceSnapshot = { ...snap(), resource: { collection: 'sermons', id: 'one' },
      value: { userId: 'owner', isPreached: true, preachDates: [row, neighbor] } };
    const withNotes = scenario.endsWith('with notes');
    const removed = scenario.startsWith('deleted'), replaced = scenario.startsWith('replaced');
    const ownRow = withNotes ? { ...row, notes: 'A new private note' } : row;
    const mine = { ...base.value!, isPreached: false, preachDates: [ownRow, { ...neighbor, status: 'planned' }] };
    const remoteRow = { ...row, status: 'preached', notes: 'Remote notes',
      ...(replaced && { createdAt: '2026-11-08T01:00:00.000Z' }) };
    const added = { ...row, id: 'new', status: 'preached' };
    const stored = { ...base, metadata: { ...base.metadata!, revision: 2 },
      value: { ...base.value!, preachDates: [...(removed ? [] : [remoteRow]), neighbor, added] } };
    const expected = { ...stored.value, preachDates: [
      ...(removed ? [] : [{ ...remoteRow, status: replaced ? 'preached' : 'planned' }]),
      { ...neighbor, status: 'planned' }, added,
    ] };
    const actions: PreachStatusAction[] = [row, neighbor].map(date => ({
      rowId: date.id, rowCreatedAt: birth, before: date.id === row.id ? 'planned' : 'preached',
      after: 'planned', observedRevision: 1, time: null,
    }));
    const conflict = { kind: 'conflict' as const, operationId: 'first', snapshot: stored, conflicts: [] };
    const request: CommitRequest = {
      id: 'first', owner: 'owner', editorId: 'form', editGeneration: 1,
      baseline: base, value: mine, predecessor: null, revision: 1, initialized: false,
      working: base, intended: mine, command: null, submitted: null, sequence: 0,
      state: 'conflict', result: conflict, unfinalized: [], preachStatusActions: actions,
    };
    const original = new DataSession(base);
    original.edit(mine);
    original.applyCommit(request);
    const checkpoint = original.checkpoint();
    original.release(request.id);
    if (withNotes) {
      expect(() => original.keepLocal(actions)).toThrow(expect.objectContaining({ code: 'preach-date-edits-retained' }));
      expect(original.checkpoint()).toMatchObject({ draft: mine, remoteCandidate: stored });
    } else {
      original.keepLocal(actions);
      expect(original.checkpoint().draft).toEqual(expected);
    }
    const record = { owner: 'owner', editorId: 'form', prepared: null, unfinalized: [], checkpoint };
    for (const choice of ['local', 'remote'] as const) {
      const project = () => projectExactManualChoice(record, { choice, request, stored, value: mine,
        selection: [['preachDates'], ['isPreached']] }, [request]);
      if (choice === 'local' && withNotes) {
        expect(project).toThrow(expect.objectContaining({ code: 'preach-date-edits-retained' }));
        expect(record.checkpoint).toMatchObject({ draft: mine, pending: { first: { value: mine } } });
      } else expect(project()[0].checkpoint.draft).toEqual(choice === 'local' ? expected : stored.value);
    }
  });

  it.each(['deleted', 'recorded'] as const)('does not erase or resurrect the row when a cleared day meets a %s preaching', scenario => {
    const date = { id: 'date', createdAt: '2026-11-08T00:00:00.000Z', date: '2026-12-13', status: 'planned', notes: 'Opening' };
    const base: ResourceSnapshot = { ...snap(), resource: { collection: 'sermons', id: 'one' },
      value: { userId: 'owner', title: 'Opening', isPreached: false, preachDates: [date] } };
    const stored: ResourceSnapshot = { ...base, metadata: { ...base.metadata!, revision: 2 },
      value: { ...base.value!, isPreached: scenario === 'recorded', preachDates: scenario === 'recorded' ? [{ ...date, status: 'preached' }] : [] } };
    const mine = { ...base.value!, title: 'My other edit', preachDates: [{ ...date, date: '' }] };
    const session = DataSession.restore({ ...new DataSession(base).checkpoint(), draft: mine, remoteCandidate: stored, dirty: true });
    session.keepLocal();
    expect(session.checkpoint().draft).toEqual({ ...stored.value, title: 'My other edit' });
    if (scenario === 'deleted') {
      const mixed = { ...mine, preachDates: [{ ...mine.preachDates[0], notes: 'My edits' }] };
      const pending = DataSession.restore({ ...new DataSession(base).checkpoint(), draft: mixed, remoteCandidate: stored, dirty: true });
      expect(() => pending.keepLocal()).toThrow(expect.objectContaining({ code: 'preach-date-edits-retained' }));
      expect(pending.checkpoint().draft).toEqual(mixed);
    }
  });

  it('keeps an unsent council outcome in its original type when a preceding ACK carries a new type', () => {
    const topic = { id: 'section', title: 'Section', kind: 'decision', resolution: 'postponed', questions: [], options: [] };
    const base: ResourceSnapshot = {
      resource: { collection: 'councils', id: 'council' },
      value: { userId: 'owner', title: 'Council', status: 'preparing', topics: [topic] },
      metadata: { protocol: 1, generation: 'council', revision: 1, deleted: false },
    };
    const editor = new DataSession(base);
    const submitted = { ...base.value, title: 'Renamed council' };
    editor.edit(submitted);
    editor.registerCommit('title', editor.checkpoint().editGeneration, submitted);
    const { resolution: _old, ...cleared } = topic;
    editor.edit({ ...submitted, topics: [cleared] });
    const remote = { ...base, value: { ...submitted, topics: [{ ...topic, kind: 'info' }] },
      metadata: { ...base.metadata!, operationId: 'title', revision: 2 } };
    editor.accept({ kind: 'acknowledged', operationId: 'title', snapshot: remote });
    expect(editor.checkpoint()).toMatchObject({
      draft: { title: 'Renamed council', topics: [cleared] },
      remoteCandidate: remote,
      conflicts: [{ code: 'council-topic-kind-changed' }],
    });
    expect(() => editor.keepLocal()).toThrow('The original section type and outcome must be reviewed separately');
    expect(editor.checkpoint().draft?.topics).toEqual([cleared]);
    editor.acceptRemote();
    expect(editor.checkpoint().draft).toEqual(remote.value);
  });

  it('rebases only post-submit edits over server metadata and independently merged siblings', () => {
    const base = { ...snap(), value: { userId: 'owner', title: 'A', content: 'B', tags: ['old'], rev: { note: 1 } } };
    const session = new DataSession(base);
    session.edit({ ...base.value, title: 'X' });
    const first = session.prepare('first', 'owner')!;
    session.edit({ ...session.getState().draft!, content: 'Y' });
    const remote = { ...base, value: { ...base.value, tags: ['remote'], rev: { note: 2 } }, metadata: { ...base.metadata!, revision: 2 } };
    const acknowledgement = applyCommand(first, remote);
    expect(acknowledgement.kind).toBe('acknowledged');
    session.accept(acknowledgement);
    expect(session.getState().draft).toEqual({ userId: 'owner', title: 'X', content: 'Y', tags: ['remote'], rev: { note: 3 } });
    const next = session.prepare('second', 'owner')!;
    expect(next).toMatchObject({ kind: 'update', changes: [{ path: ['content'], before: { exists: true, value: 'B' }, after: { exists: true, value: 'Y' } }] });
    expect(() => validateCommand(next)).not.toThrow();
  });
  it('retains conflicts in post-submit typing and blocks implicit overwrite after recovery', () => {
    const session = new DataSession(snap());
    session.edit({ content: 'A' }); session.prepare('first', 'owner');
    session.edit({ content: 'B' });
    session.accept({ kind: 'acknowledged', operationId: 'first', snapshot: snap('remote', 2) });
    expect(session.getState()).toMatchObject({ draft: { content: 'B' }, pending: {}, conflicts: [{ path: ['content'] }], remoteCandidate: snap('remote', 2) });
    const restored = DataSession.restore(session.checkpoint());
    expect(restored.prepare('second', 'owner')).toBeNull();
    restored.acceptRemote();
    expect(restored.getState()).toMatchObject({ draft: { content: 'remote' }, conflicts: [], dirty: false });
  });
  it('retains a newer observed snapshot when an older own ACK arrives', () => {
    const session = new DataSession(snap());
    session.edit({ content: 'A' }); session.prepare('first', 'owner');
    session.observe(snap('newer remote', 4), { source: 'server' });
    session.accept({ kind: 'acknowledged', operationId: 'first', snapshot: snap('A', 2) });
    expect(session.getState()).toMatchObject({ confirmed: snap('newer remote', 4), draft: { content: 'newer remote' }, pending: {}, dirty: false });
    session.observe(snap('A', 2), { source: 'server' });
    expect(session.getState().confirmed).toEqual(snap('newer remote', 4));
  });
  it('keeps the newer stored copy when a delayed deletion conflict answers an older revision', () => {
    const session = new DataSession(snap());
    session.edit(null);
    session.prepare('delete', 'owner');
    const newest = snap('latest stored words', 3);
    session.observe(newest, { source: 'server' });
    session.accept({ kind: 'conflict', operationId: 'delete', snapshot: snap('earlier stored words', 2), conflicts: [] });
    expect(session.getState()).toMatchObject({ draft: null, remoteCandidate: newest, pending: { delete: { value: null } } });
    session.release('delete');
    session.acceptRemote();
    expect(session.getState()).toMatchObject({ confirmed: newest, draft: newest.value });
  });
  it('preserves a user reversal while its previous write is still in flight', () => {
    const session = new DataSession(snap());
    session.edit({ content: 'A' }); session.prepare('first', 'owner');
    session.edit({ content: 'base' });
    session.observe(snap('newer', 4), { source: 'server' });
    session.accept({ kind: 'acknowledged', operationId: 'first', snapshot: snap('A', 2) });
    expect(session.getState()).toMatchObject({ confirmed: snap('newer', 4), draft: { content: 'base' }, pending: {}, conflicts: [{ path: ['content'] }] });
  });
  it('rejects reserved field changes before preparing any pending command', () => {
    const initial = { ...snap(), value: { content: 'base', rev: { note: 1 } } };
    const session = new DataSession(initial);
    session.edit({ content: 'mine', rev: { note: 0 } });
    expect(() => session.prepare('bad', 'owner')).toThrow('Invalid field change');
    expect(session.getState().pending).toEqual({});
  });
  it('keeps newer deletion intent and finalizes its accepted tombstone', () => {
    const session = new DataSession(snap());
    session.edit({ content: 'A' }); session.prepare('first', 'owner');
    session.edit(null);
    session.accept({ kind: 'acknowledged', operationId: 'first', snapshot: snap('A', 2) });
    expect(session.getState()).toMatchObject({ draft: null, dirty: true });
    const command = session.prepare('delete', 'owner');
    expect(command?.kind).toBe('delete');
    const deleted = { ...snap(), value: null, metadata: { ...snap().metadata!, deleted: true, revision: 3 } };
    session.accept({ kind: 'acknowledged', operationId: 'delete', snapshot: deleted });
    expect(session.getState()).toMatchObject({ draft: null, dirty: false, confirmed: deleted });
  });

  it('retains newer typing after an old ACK across checkpoint recovery', () => {
    const session = new DataSession(snap());
    expect(session.prepare('empty', 'owner')).toBeNull();
    session.edit({ content: 'A' });
    expect(session.prepare('first', 'owner')).toMatchObject({ kind: 'update', changes: [{ path: ['content'], before: { exists: true, value: 'base' }, after: { exists: true, value: 'A' } }] });
    expect(() => session.prepare('first', 'owner')).toThrow('already prepared');
    session.edit({ content: 'B' });
    expect(session.prepare('second', 'owner')).toBeNull();
    const recovered = DataSession.restore(session.checkpoint());
    recovered.accept({ kind: 'acknowledged', operationId: 'first', snapshot: snap('A', 2) });
    expect(recovered.getState()).toMatchObject({ confirmed: { value: { content: 'A' } }, draft: { content: 'B' }, dirty: true, pending: {} });
    expect(recovered.prepare('second', 'owner')).toMatchObject({ changes: [{ before: { value: 'A' }, after: { value: 'B' } }] });
    recovered.accept({ kind: 'acknowledged', operationId: 'second', snapshot: snap('B', 3) });
    expect(recovered.getState().dirty).toBe(false);
    recovered.observe(snap('A', 2), { source: 'server' });
    expect(recovered.getState().draft).toEqual({ content: 'B' });
  });
  it('keeps deleted remote separate from local work and ignores cache absence', () => {
    const session = new DataSession(snap());
    session.observe({ ...snap(), value: null, metadata: null }, { source: 'cache' });
    session.edit({ content: 'mine' });
    const deleted = { ...snap(), value: null, metadata: { ...snap().metadata!, deleted: true, revision: 2 } };
    session.observe(deleted, { source: 'server' });
    expect(session.getState()).toMatchObject({ draft: { content: 'mine' }, dirty: true, remoteCandidate: deleted });
    session.acceptRemote();
    expect(session.getState()).toMatchObject({ confirmed: deleted, draft: null, dirty: false, remoteCandidate: null });
    session.acceptRemote();
  });
  it('keeps the newest candidate and ignores unrelated or older generations', () => {
    const session = new DataSession(snap());
    session.observe(snap(), { source: 'server' });
    session.observe({ ...snap('wrong'), resource: { collection: 'studyNotes', id: 'other' } }, { source: 'server' });
    session.observe({ ...snap('wrong'), metadata: null }, { source: 'server' });
    session.observe({ ...snap('wrong'), metadata: { ...snap().metadata!, generation: 'old' } }, { source: 'server' });
    expect(session.getState().draft).toEqual({ content: 'base' });
    session.observe(snap('clean remote', 2), { source: 'server' });
    expect(session.getState().draft).toEqual({ content: 'clean remote' });
    session.edit({ content: 'mine' });
    session.observe(snap('newest', 4), { source: 'server' });
    session.observe(snap('older', 3), { source: 'server' });
    expect(session.getState().remoteCandidate?.value).toEqual({ content: 'newest' });
  });
  it('creates and deletes explicitly, retaining refused work', () => {
    const session = new DataSession({ ...snap(), value: null, metadata: null });
    session.observe({ ...snap(), value: null, metadata: null }, { source: 'cache' });
    session.edit({ content: 'new' });
    expect(session.prepare('create', 'owner')).toMatchObject({ kind: 'create', generation: null, value: { content: 'new' } });
    session.accept({ kind: 'refused', operationId: 'create', code: 'forbidden' });
    expect(session.getState().dirty).toBe(true);
    session.release('create');
    session.accept({ kind: 'acknowledged', operationId: 'missing', snapshot: snap('ignored', 4) });
    session.observe(snap('new', 1), { source: 'server' });
    session.acceptRemote();
    session.edit(null);
    expect(session.prepare('delete', 'owner')).toMatchObject({ kind: 'delete', baseline: { content: 'new' } });
    session.accept({ kind: 'deleted', operationId: 'delete', snapshot: { ...snap(), value: null, metadata: { ...snap().metadata!, deleted: true, revision: 2 } } });
    expect(session.getState().remoteCandidate?.value).toBeNull();
  });
  it('prevents an old ACK from regressing a user accepted remote copy', () => {
    const session = new DataSession(snap());
    session.edit({ content: 'A' });
    session.prepare('first', 'owner');
    session.observe(snap('remote', 4), { source: 'server' });
    expect(() => session.acceptRemote()).toThrow('Resolve pending');
    session.release('first');
    session.acceptRemote();
    session.accept({ kind: 'acknowledged', operationId: 'first', snapshot: snap('A', 2) });
    expect(session.getState().draft).toEqual({ content: 'remote' });
    const checkpoint = session.checkpoint();
    checkpoint.draft!.content = 'mutated';
    expect(session.getState().draft).toEqual({ content: 'remote' });
  });
});

describe('DataSession explicit local conflict resolution', () => {
  it('chooses the local conflicting field while preserving another device sibling', () => {
    const base = { ...snap(), value: { content: 'base', tags: ['old'] } };
    const session = new DataSession(base);
    session.edit({ content: 'mine', tags: ['old'] });
    const remote = { ...snap('theirs', 2), value: { content: 'theirs', tags: ['remote'] } };
    session.observe(remote, { source: 'server' });
    const generation = session.getState().editGeneration;
    session.keepLocal();
    expect(session.getState()).toMatchObject({ confirmed: remote, draft: { content: 'mine', tags: ['remote'] }, dirty: true, conflicts: [], remoteCandidate: null, editGeneration: generation + 1 });
    expect(session.prepare('resolved', 'owner')).toMatchObject({ changes: [{ path: ['content'], before: { exists: true, value: 'theirs' }, after: { exists: true, value: 'mine' } }] });
  });

  it('chooses an exact council completion together with its status when the other device reopened it', () => {
    const before = '2026-11-08T00:00:00.000Z', restored = '2026-11-08T00:00:01.000Z';
    const base = { ...snap(), resource: { collection: 'councils', id: 'council' },
      value: { userId: 'owner', title: 'Council', status: 'held', heldAt: before, topics: [] } };
    const session = new DataSession(base);
    session.edit({ ...base.value, heldAt: restored }, undefined, { field: 'heldAt', time: null });
    const remote = { ...base, metadata: { ...base.metadata!, revision: 2 },
      value: { userId: 'owner', title: 'Renamed on desktop', status: 'preparing', topics: [] } };
    session.observe(remote, { source: 'server' });
    session.keepLocal();
    expect(session.getState().draft).toMatchObject({ status: 'held', heldAt: restored, title: 'Renamed on desktop' });
    expect(session.prepare('resolved', 'owner')).toMatchObject({ changes: expect.arrayContaining([
      { path: ['status'], before: { exists: true, value: 'preparing' }, after: { exists: true, value: 'held' } },
      { path: ['heldAt'], before: { exists: false }, after: { exists: true, value: restored } },
    ]) });
  });

  it('requires settled pending identities and preserves deleted drafts for a new copy', () => {
    const session = new DataSession(snap()); session.edit({ content: 'mine' }); session.prepare('pending', 'owner');
    expect(() => session.keepLocal()).toThrow('Resolve pending');
    session.release('pending');
    session.observe({ ...snap(), value: null, metadata: { ...snap().metadata!, revision: 2, deleted: true } }, { source: 'server' });
    const before = session.checkpoint();
    expect(() => session.keepLocal()).toThrow('use a new copy');
    expect(session.checkpoint()).toEqual(before);
    const deleted = new DataSession({ ...snap(), value: null, metadata: { ...snap().metadata!, deleted: true } });
    deleted.edit({ content: 'recovered' });
    expect(() => deleted.keepLocal()).toThrow('use a new copy');
  });

  it('preserves a corrected draft without a candidate and supports explicit deletion intent', () => {
    const session = new DataSession(snap()); session.edit({ content: 'corrected' }); session.keepLocal();
    expect(session.getState()).toMatchObject({ confirmed: snap(), draft: { content: 'corrected' }, dirty: true });
    session.edit(null); session.observe(snap('remote', 2), { source: 'server' }); session.keepLocal();
    expect(session.getState()).toMatchObject({ confirmed: snap('remote', 2), draft: null, dirty: true, conflicts: [] });
    const newCopy = new DataSession({ ...snap(), value: null, metadata: null });
    newCopy.edit({ content: 'new' }); newCopy.observe(snap('existing'), { source: 'server' }); newCopy.keepLocal();
    expect(newCopy.getState()).toMatchObject({ confirmed: snap('existing'), draft: { content: 'new' }, dirty: true });
  });
});
