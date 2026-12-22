import { cancellationScope } from '../atomicCommits';
import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { protectSermonRecoveryEditor } from '../editorIdentity';
import { createIndexedDbManualScopes } from '../manualScopes.client';
import { OpenEditorJournal, OpenEditorRequests } from '../openEditorRequests';
import { recoveryCheckpointId } from '../recovery.client';
import { DataSession } from '../session';
import { acknowledge, record, request, seedHistory, seedRequest } from '@test-utils/checkpointFixtures';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';
import { installStorageHarness } from './storageHarness';

import type { CommitRequest } from '../commits';
import type { JournalEntry } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
let storage: ReturnType<typeof installStorageHarness>;
beforeEach(() => { jest.clearAllMocks(); storage = installStorageHarness(); });
const budget = (gets = 1, puts = 1, deletes = 0) => ({ transactions: 1, enumerations: 0, rows: 0, gets, puts, deletes });

it('shows queued delivery without copying the whole note and its history to look for unanswered work', async () => {
  const resource = { collection: 'studyNotes', id: 'offline' };
  const h = documentEngineHarness({ resource,
    value: { userId: 'owner', content: 'First', title: 'Opening', tags: [], scriptureRefs: [] },
    metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false } });
  const tab = h.createBrowser(), engine = tab.engine;
  engine.setOnline(false); engine.setOwner('owner');
  try {
    const editor = await engine.openEditor(resource, tab.editorId(resource));
    for (let index = 1; index <= 8; index++) {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft, content: 'Paragraph ' + index }, shown);
      await editor.save();
      await settleEngine();
    }
    expect(Object.keys(editor.getState().checkpoint.pending)).toHaveLength(8);
    const copies = jest.spyOn(DataSession.prototype, 'checkpoint');
    try {
      expect(editor.getDelivery()[0]).toMatchObject({ state: 'queued' });
      engine['publishOpenAnswers']();
      expect(engine.getOpenAnswerScopes()).toEqual([]);
      expect(copies).not.toHaveBeenCalled();
    } finally { copies.mockRestore(); }
  } finally { tab.dispose(); }
});

it.each([0, 100, 1000])('keeps an open editor independent of %i unrelated unfinished Saves when typing', async size => {
  const resource = { collection: 'groups', id: 'group' };
  const baseline = { resource, value: { userId: 'owner', title: 'Original group', description: '' },
    metadata: { protocol: 1 as const, generation: 'group-generation', revision: 1, deleted: false } };
  const h = documentEngineHarness(baseline);
  const browser = h.createBrowser(), engine = browser.engine;
  for (let index = 0; index < size; index += 1) {
    const saved = request('other-' + index, 'other-editor-' + index);
    const baseline = { ...saved.baseline, resource: { collection: 'studyNotes', id: saved.id } };
    seedRequest(h.storage, { ...saved, baseline, working: baseline, state: 'refused',
      result: { kind: 'refused', operationId: saved.id, code: 'test-refusal' } });
  }
  engine.setOnline(false); engine.setOwner('owner');
  try {
    const editorId = browser.editorId(resource);
    const editor = await engine.openEditor(resource, editorId);
    const publish = () => { editor.getState(); editor.getPresence?.(); editor.getDelivery(); editor.getActions?.(); };
    const stop = editor.subscribe(publish);
    await settleEngine();
    const remembered = (engine as unknown as { commitRecords: Map<string, CommitRequest> }).commitRecords;
    expect(remembered.size).toBe(size);
    let unrelated = 0;
    const original = remembered.values.bind(remembered);
    const visit = jest.spyOn(remembered, 'values').mockImplementation(function* (): Generator<CommitRequest, undefined> {
      for (const saved of original()) {
        if (saved.baseline.resource.id !== resource.id) unrelated += 1;
        yield saved;
      }
      return undefined;
    });
    try {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft, description: 'Typed letter' });
      expect((await h.checkpoints.read('owner', editorId))?.checkpoint.draft?.description).toBe('Typed letter');
      expect(editor.getState().checkpoint.draft?.description).toBe('Typed letter');
      expect(unrelated).toBe(0);
    } finally { visit.mockRestore(); stop(); }
  } finally { browser.dispose(); }
});

it.each([0, 100, 1000])('publishes only the requested collection with %i unrelated requests in memory', async size => {
  const baseline = request().baseline;
  const h = documentEngineHarness(baseline), browser = h.createBrowser({ withCollections: true });
  const engine = browser.engine;
  const local = request('own note words');
  seedRequest(h.storage, local);
  for (let index = 0; index < size; index++) {
    const saved = request('unrelated-' + index, 'unrelated-editor-' + index);
    const other = { ...baseline, resource: { collection: 'groups', id: saved.id } };
    seedRequest(h.storage, { ...saved, baseline: other, working: other, state: 'refused' });
  }
  engine.setOnline(false); engine.setOwner('owner');
  const first = await engine.readCollection('studyNotes');
  const remembered = (engine as unknown as { commitRecords: Map<string, CommitRequest> }).commitRecords;
  // Warm the complete presentation cache through the ordinary return-to-tab path.
  engine.setVisible(true);
  for (let attempt = 0; remembered.size !== size + 1 && attempt < 10; attempt++) await settleEngine();
  expect(remembered.size).toBe(size + 1);
  let unrelated = 0;
  const all = remembered.values.bind(remembered);
  const visit = jest.spyOn(remembered, 'values').mockImplementation(function* (): Generator<CommitRequest, undefined> {
    for (const saved of all()) {
      if (saved.baseline.resource.collection !== 'studyNotes') unrelated++;
      yield saved;
    }
    return undefined;
  });
  const updates = jest.fn();
  const stop = engine.watchCollection('studyNotes', updates);
  try {
    await settleEngine();
    const expected = [expect.objectContaining({ resource: baseline.resource,
      value: { userId: 'owner', content: 'own note words' }, pending: true, needsAttention: false })];
    expect(first.documents).toEqual(expected);
    expect(updates).toHaveBeenLastCalledWith(expect.objectContaining({ documents: expected }));
    expect((await engine.readCollection('studyNotes')).documents).toEqual(expected);
    expect(unrelated).toBe(0);
  } finally { stop(); visit.mockRestore(); browser.dispose(); }
});

it.each([0, 1000])('reads the note receipt without visiting %i unrelated remembered Saves', async size => {
  const baseline = request().baseline;
  const revision = { protocol: 1 as const, generation: 'note-generation', deleted: false };
  const original = { ...baseline, metadata: { ...revision, revision: 1 } };
  const acknowledged = { ...original, value: { ...original.value, content: 'Latest saved words' },
    metadata: { ...revision, revision: 2 } };
  const h = documentEngineHarness(original);
  const browser = h.createBrowser(), engine = browser.engine;
  for (let index = 0; index < size; index++) {
    const saved = request('unrelated-' + index, 'unrelated-editor-' + index);
    const other = { ...baseline, resource: index % 2
      ? { collection: 'groups', id: baseline.resource.id }
      : { collection: baseline.resource.collection, id: saved.id } };
    seedRequest(h.storage, { ...saved, baseline: other, working: other, state: 'refused' });
  }
  engine.setOnline(false);
  engine.setOwner('owner');
  try {
    const remembered = (engine as unknown as { commitRecords: Map<string, CommitRequest> }).commitRecords;
    engine.setVisible(true);
    for (let attempt = 0; remembered.size !== size && attempt < 10; attempt++) await settleEngine();
    expect(remembered.size).toBe(size);

    const save = request('accepted-note-save', 'receipt-editor');
    seedRequest(h.storage, { ...save, baseline: original, working: acknowledged,
      value: acknowledged.value, intended: acknowledged.value, state: 'acknowledged',
      result: { kind: 'acknowledged', operationId: save.id, snapshot: acknowledged } });

    let otherVisits = 0;
    const values = remembered.values.bind(remembered);
    const visit = jest.spyOn(remembered, 'values').mockImplementation(function* (): Generator<CommitRequest, undefined> {
      for (const saved of values()) {
        const { collection, id } = saved.baseline.resource;
        if (collection !== original.resource.collection || id !== original.resource.id) otherVisits++;
        yield saved;
      }
      return undefined;
    });
    try {
      expect(await engine.read(original.resource)).toEqual(acknowledged);
      expect(h.transport.read).not.toHaveBeenCalled();
      expect(h.transport.send).not.toHaveBeenCalled();
      expect(otherVisits).toBe(0);
    } finally { visit.mockRestore(); }
  } finally { browser.dispose(); }
});

it.each([0, 1000])('opens a manual form without copying %i unrelated remembered Saves', async size => {
  const resource = { collection: 'groups', id: 'group' };
  const original = { resource, value: { userId: 'owner', title: 'Saved group title' },
    metadata: { protocol: 1 as const, generation: 'group-generation', revision: 1, deleted: false } };
  const h = documentEngineHarness(original);
  const browser = h.createBrowser(), engine = browser.engine;
  for (let index = 0; index < size; index++) {
    const saved = request('unrelated-' + index, 'unrelated-editor-' + index);
    const other = { ...saved.baseline, resource: { collection: 'studyNotes', id: saved.id } };
    seedRequest(h.storage, { ...saved, baseline: other, working: other, state: 'refused' });
  }
  engine.setOnline(false);
  engine.setOwner('owner');
  try {
    const editor = await engine.openEditor(resource, browser.editorId(resource));
    await settleEngine();
    const remembered = (engine as unknown as { commitRecords: Map<string, CommitRequest> }).commitRecords;
    expect(remembered.size).toBe(size);
    let otherVisits = 0;
    const values = remembered.values.bind(remembered);
    const visit = jest.spyOn(remembered, 'values').mockImplementation(function* (): Generator<CommitRequest, undefined> {
      for (const saved of values()) {
        if (saved.baseline.resource.collection !== resource.collection) otherVisits++;
        yield saved;
      }
      return undefined;
    });
    try {
      const form = editor.form('group-title', [['title']]);
      await form.begin();
      expect(form.getState()?.value).toEqual(original.value);
      expect(h.transport.send).not.toHaveBeenCalled();
      expect(otherVisits).toBe(0);
    } finally { visit.mockRestore(); }
  } finally { browser.dispose(); }
});

it.each([false, true])('opens a study note with the right saved work (has pending Save: %s)', async pending => {
  const resource = { collection: 'studyNotes', id: 'note' };
  const original = { resource, value: { userId: 'owner', title: 'Existing study note', content: 'The saved study words.',
    tags: [], scriptureRefs: [], isDraft: false, createdAt: '2026-12-01', updatedAt: '2026-12-01' },
    metadata: { protocol: 1 as const, generation: 'note-generation', revision: 1, deleted: false } };
  const h = documentEngineHarness(original);
  const browser = h.createBrowser(), engine = browser.engine;
  engine.setOnline(false);
  engine.setOwner('owner');

  try {
    await settleEngine();
    for (let index = 0; index < 1000; index++) {
      const unrelated = { collection: 'groups', id: 'group-' + index };
      const saved = request('group-save-' + index, browser.editorId(unrelated));
      const other = { ...saved.baseline, resource: unrelated };
      seedRequest(h.storage, { ...saved, baseline: other, working: other, state: 'refused' });
    }
    const previous = request('pending-note-save', browser.editorId(resource, 'study-note'));
    const savedWords = { ...original.value, content: 'The still-pending words.' };
    if (pending) seedRequest(h.storage, { ...previous, baseline: original, working: original, value: savedWords, intended: savedWords });
    let requestRows = 0;
    h.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readonly') requestRows += count; };

    const note = await engine.openEditor(resource, browser.editorId(resource, 'study-note'));
    const checkpoint = note.getState().checkpoint;
    expect(checkpoint.confirmed).toEqual(original);
    expect(checkpoint.draft).toEqual(pending ? savedWords : original.value);
    expect(Object.keys(checkpoint.pending)).toEqual(pending ? [previous.id] : []);
    expect(h.transport.send).not.toHaveBeenCalled();
    if (!pending) expect(requestRows).toBe(0);
  } finally { browser.dispose(); }
});

it.each([false, true])('offers an unsent note draft when a later Save was captured: %s', async captured => {
  const resource = { collection: 'studyNotes', id: 'note' };
  const original = { resource, value: { userId: 'owner', type: 'note', title: 'Saved note', content: 'Current words.',
    tags: [], scriptureRefs: [], isDraft: false, createdAt: '2026-12-01', updatedAt: '2026-12-01' },
    metadata: { protocol: 1 as const, generation: 'note-generation', revision: 1, deleted: false } };
  const h = documentEngineHarness(original);
  const browser = h.createBrowser(), engine = browser.engine;
  engine.setOnline(false);
  engine.setOwner('owner');

  try {
    await settleEngine();
    const draftEditor = browser.editorId(resource, 'study-note');
    const draftWords = { ...original.value, content: 'Unsent words from the previous opening.' };
    const draft = new DataSession(original);
    draft.edit(draftWords);
    await h.checkpoints.create({ owner: 'owner', editorId: draftEditor, checkpoint: draft.checkpoint(), prepared: null, unfinalized: [] });
    await settleEngine();
    for (let index = 0; index < 1000; index++) {
      const unrelated = { collection: 'groups', id: 'group-' + index };
      const saved = request('group-save-' + index, browser.editorId(unrelated));
      const other = { ...saved.baseline, resource: unrelated };
      seedRequest(h.storage, { ...saved, baseline: other, working: other, state: 'refused' });
    }
    const later = request('note-save-after-checkpoint', draftEditor);
    if (captured) seedRequest(h.storage, { ...later, baseline: original, working: original, value: draftWords, intended: draftWords });
    let requestRows = 0;
    h.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readonly') requestRows += count; };

    const choices = await engine.listRecoveryChoices(resource);
    expect(choices).toHaveLength(1);
    expect(choices[0].record.checkpoint).toMatchObject({ confirmed: original, draft: draftWords });
    expect(Object.keys(choices[0].record.checkpoint.pending)).toEqual(captured ? [later.id] : []);
    expect(h.transport.send).not.toHaveBeenCalled();
    if (!captured) expect(requestRows).toBe(0);
  } finally { browser.dispose(); }
});

it.each(['readonly', 'readwrite'] as const)('opens a manual form without loading unrelated Saves in %s transactions', async openingMode => {
  const resource = { collection: 'series', id: 'series' };
  const original = { resource, value: { userId: 'owner', title: 'Saved series title' },
    metadata: { protocol: 1 as const, generation: 'series-generation', revision: 1, deleted: false } };
  const h = documentEngineHarness(original);
  const browser = h.createBrowser(), engine = browser.engine;
  engine.setOnline(false);
  engine.setOwner('owner');

  try {
    const editor = await engine.openEditor(resource, browser.editorId(resource));
    await settleEngine();
    for (let index = 0; index < 1000; index++) {
      const otherResource = { collection: 'groups', id: 'group-' + index };
      const saved = request('group-save-' + index, browser.editorId(otherResource));
      const other = { ...saved.baseline, resource: otherResource };
      seedRequest(h.storage, { ...saved, baseline: other, working: other, state: 'refused' });
    }
    let requestRows = 0;
    h.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === openingMode) requestRows += count; };

    const form = editor.form('series-metadata', [['title']]);
    await form.begin();
    expect(form.getState()?.value).toEqual(original.value);
    expect(h.transport.send).not.toHaveBeenCalled();
    expect(requestRows).toBe(0);
  } finally { browser.dispose(); }
});

it('keeps manual form typing durable without collecting unrelated Saves', async () => {
  const resource = { collection: 'series', id: 'series' };
  const original = { resource, value: { userId: 'owner', title: 'Saved series title' },
    metadata: { protocol: 1 as const, generation: 'series-generation', revision: 1, deleted: false } };
  const h = documentEngineHarness(original);
  const browser = h.createBrowser(), engine = browser.engine;
  engine.setOnline(false);
  engine.setOwner('owner');

  try {
    const editor = await engine.openEditor(resource, browser.editorId(resource));
    const form = editor.form('series-metadata', [['title']]);
    await form.begin();
    await settleEngine();
    for (let index = 0; index < 1000; index++) {
      const otherResource = { collection: 'groups', id: 'group-' + index };
      const saved = request('group-save-' + index, browser.editorId(otherResource));
      const other = { ...saved.baseline, resource: otherResource };
      seedRequest(h.storage, { ...saved, baseline: other, working: other, state: 'refused' });
    }
    let requestRows = 0;
    h.storage.onFullRead = (kind, mode, count) => { if (kind === 'request' && mode === 'readwrite') requestRows += count; };

    await form.update(value => ({ ...value, title: 'New series title' }));
    await form.update(value => ({ ...value, title: 'New series title, continued' }));
    const state = form.getState()!;
    expect(state).toMatchObject({ durable: true, dirty: true, value: { title: 'New series title, continued' } });
    expect((await createIndexedDbManualScopes().read('owner', state.record.scopeId))?.record).toEqual(state.record);
    expect(h.transport.send).not.toHaveBeenCalled();
    expect(requestRows).toBe(0);
  } finally { browser.dispose(); }
});

it.each([false, true])('discovers manual recovery without reading unrelated Saves (unsaved draft: %s)', async hasDraft => {
  const resource = { collection: 'series', id: 'series' };
  const original = { resource, value: { userId: 'owner', title: 'Saved series title' },
    metadata: { protocol: 1 as const, generation: 'series-generation', revision: 1, deleted: false } };
  const h = documentEngineHarness(original);
  const browser = h.createBrowser(), engine = browser.engine;
  engine.setOnline(false);
  engine.setOwner('owner');

  try {
    let scopeId: string | undefined;
    if (hasDraft) {
      const draftEditor = await engine.openEditor(resource, browser.editorId(resource));
      const draftForm = draftEditor.form('series-metadata', [['title']]);
      await draftForm.begin();
      await draftForm.update(current => ({ ...current, title: 'Unsaved series title' }));
      scopeId = draftForm.getState()!.record.scopeId;
      draftEditor.dispose();
      await settleEngine();
    }
    const editor = await engine.openEditor(resource, browser.editorId(resource));
    const form = editor.form('series-metadata', [['title']]);
    await form.begin();
    await settleEngine();
    for (let index = 0; index < 1000; index++) {
      const saved = request('unrelated-' + index, 'unrelated-editor-' + index);
      const other = { ...saved.baseline, resource: { collection: 'groups', id: saved.id } };
      seedRequest(h.storage, { ...saved, baseline: other, working: other, state: 'refused' });
    }
    let requestRows = 0;
    h.storage.onFullRead = (kind, _mode, count) => { if (kind === 'request') requestRows += count; };

    const recoverable = await form.listRecoverable();
    expect(recoverable.map(value => value.scopeId)).toEqual(scopeId ? [scopeId] : []);
    expect(h.transport.send).not.toHaveBeenCalled();
    expect(requestRows).toBe(0);
  } finally { browser.dispose(); }
});

it.each([
  { state: 'queued', lookup: 'identity', privateWords: false, recoverable: false, fullRows: 0 },
  { state: 'queued', lookup: 'identity', privateWords: true, recoverable: true, fullRows: 0 },
  { state: 'acknowledged', lookup: 'identity', privateWords: false, recoverable: false, fullRows: 0 },
  { state: 'cancelled', lookup: 'identity', privateWords: false, recoverable: false, fullRows: 0 },
  { state: 'acknowledged', lookup: 'legacy', privateWords: false, recoverable: false, fullRows: 1001 },
  { state: 'queued', lookup: 'custom', privateWords: false, recoverable: false, fullRows: 1001 },
  { state: 'queued', lookup: 'custom', privateWords: true, recoverable: true, fullRows: 0 },
  { state: 'cancelled', lookup: 'wrong index row', privateWords: false, recoverable: false, fullRows: 1001 },
] as const)('uses $lookup to check a $state manual Save with private words = $privateWords', async ({ state, lookup, privateWords, recoverable, fullRows }) => {
  const resource = { collection: 'series', id: 'series' };
  const original = { resource, value: { userId: 'owner', title: 'Saved series title' },
    metadata: { protocol: 1 as const, generation: 'series-generation', revision: 1, deleted: false } };
  const h = documentEngineHarness(original);
  const browser = h.createBrowser(), engine = browser.engine;
  engine.setOnline(false);
  engine.setOwner('owner');

  try {
    const editor = await engine.openEditor(resource, browser.editorId(resource));
    const form = editor.form('series-metadata', [['title']]);
    await form.begin();
    await settleEngine();

    const scopeId = 'earlier-series-scope';
    const queued = request('earlier-series-save', scopeId);
    const value = { ...original.value, title: 'Earlier submitted series title' };
    const saved = { ...queued, baseline: original, working: original, value, intended: value };
    seedRequest(h.storage, saved);
    const field = [{ exists: true as const, value: value.title }];
    const stage = privateWords ? [{ exists: true as const, value: 'Words after the queued Save' }] : field;
    await createIndexedDbManualScopes().create({
      owner: 'owner', scopeId, parentEditorId: 'earlier-series-editor', slot: 'series-metadata', commitReferences: [saved.id],
      record: { kind: 'manual', version: 1, owner: 'owner', resource, scopeId, selection: [['title']], baseline: original,
        predecessor: { id: saved.id, owner: 'owner', resource, value, predecessorId: null },
        stage, savedSelection: field, generation: privateWords ? 2 : 1, savedGeneration: 1, active: false },
    });

    if (state === 'acknowledged') {
      const snapshot = { ...original, value };
      seedRequest(h.storage, { ...saved, state, result: { kind: 'acknowledged', operationId: saved.id, snapshot } });
    } else if (state === 'cancelled') {
      seedRequest(h.storage, { ...saved, state });
    }
    if (lookup === 'legacy') h.storage.rows.delete(JSON.stringify(['identity', 'owner', saved.id]));
    if (lookup === 'custom') delete h.commits.readByIds;
    if (lookup === 'wrong index row') h.commits.readByIds = async () => [request('wrong-id')];

    for (let index = 0; index < 1000; index++) {
      const unrelated = request('unrelated-' + index, 'unrelated-editor-' + index);
      const other = { ...unrelated.baseline, resource: { collection: 'groups', id: unrelated.id } };
      seedRequest(h.storage, { ...unrelated, baseline: other, working: other, state: 'refused' });
    }
    let requestRows = 0;
    h.storage.onFullRead = (kind, _mode, count) => { if (kind === 'request') requestRows += count; };

    const choices = await form.listRecoverable();
    expect(choices.map(choice => choice.scopeId)).toEqual(recoverable ? [scopeId] : []);
    expect(h.transport.send).not.toHaveBeenCalled();
    expect(requestRows).toBe(fullRows);
  } finally { browser.dispose(); }
});

it('keeps the recovery list from visiting unrelated requests when a sketch removal has been accepted', async () => {
  const resource = { collection: 'sermons', id: 'sermon' };
  const sketch = { id: 'sketch', text: 'An earlier sketch', createdAt: '2026-11-30T00:00:00Z' };
  const original = { resource, value: { userId: 'owner', title: 'Sermon', scratch: [sketch] },
    metadata: { protocol: 1 as const, generation: 'sermon-generation', revision: 1, deleted: false } };
  const h = documentEngineHarness(original);
  const browser = h.createBrowser(), engine = browser.engine;
  for (let index = 0; index < 1000; index++) {
    const saved = request('unrelated-' + index, 'unrelated-editor-' + index);
    const other = { ...saved.baseline, resource: { collection: 'studyNotes', id: saved.id } };
    seedRequest(h.storage, { ...saved, baseline: other, working: other, state: 'refused' });
  }
  engine.setOnline(false);
  engine.setOwner('owner');
  try {
    await engine.openEditor(resource, browser.editorId(resource));
    await settleEngine();
    const oldIdentity = protectSermonRecoveryEditor(browser.editorId(resource), 'sermon-scratch-removal');
    const deleted = { ...original.value, scratch: [] };
    const accepted = { ...original, value: deleted, metadata: { ...original.metadata, revision: 2 } };
    const save = request('accepted-sketch-removal', oldIdentity);
    seedRequest(h.storage, { ...save, baseline: original, working: accepted,
      value: deleted, intended: deleted, state: 'acknowledged',
      result: { kind: 'acknowledged', operationId: save.id, snapshot: accepted } });
    expect(await engine.read(resource)).toEqual(accepted);
    const stale = new DataSession(original);
    stale.edit(deleted);
    stale.registerCommit(save.id, 1, deleted);
    await h.checkpoints.put({ owner: 'owner', editorId: oldIdentity, checkpoint: stale.checkpoint(), prepared: null, unfinalized: [] });
    const keptIdentity = protectSermonRecoveryEditor(browser.editorId(resource), 'sermon-scratch-text');
    const kept = new DataSession(accepted);
    kept.edit({ ...deleted, scratch: [{ ...sketch, id: 'independent', text: 'Other unsaved words' }] });
    await h.checkpoints.put({ owner: 'owner', editorId: keptIdentity, checkpoint: kept.checkpoint(), prepared: null, unfinalized: [] });

    const remembered = (engine as unknown as { commitRecords: Map<string, CommitRequest> }).commitRecords;
    expect(remembered.size).toBe(1001);
    let otherVisits = 0;
    const values = remembered.values.bind(remembered);
    const visit = jest.spyOn(remembered, 'values').mockImplementation(function* (): Generator<CommitRequest, undefined> {
      for (const saved of values()) {
        if (saved.baseline.resource.collection !== resource.collection) otherVisits++;
        yield saved;
      }
      return undefined;
    });
    try {
      const recovery = await engine.listRecoveryChoices(resource, true);
      expect(recovery.map(({ record }) => record.editorId)).toEqual([keptIdentity]);
      expect(recovery[0].record.checkpoint.draft?.scratch).toEqual(kept.checkpoint().draft?.scratch);
      expect((await h.checkpoints.read('owner', oldIdentity))?.checkpoint.pending[save.id]).toBeDefined();
      expect(h.transport.send).not.toHaveBeenCalled();
      expect(otherVisits).toBe(0);
    } finally { visit.mockRestore(); }
  } finally { browser.dispose(); }
});

it('retains all participants and dependent requests required for a choice across documents', () => {
  const answered = { ...request('answered'), state: 'refused' as const };
  const atomic = { id: 'atomic-root', participants: ['atomic-root', 'atomic-other'], kind: 'analysis-reshape' as const };
  const root = { ...request('atomic-root', 'root-editor'), atomic, predecessor: answered.id };
  const other = { ...request('atomic-other', 'other-editor'), atomic,
    baseline: { ...root.baseline, resource: { collection: 'studyNotes', id: 'a-second-note' } } };
  const tail = { ...request('third', 'third-editor'), baseline: other.baseline, predecessor: other.id };
  const unrelated = request('unrelated', 'unrelated-editor');
  const records = new Map<string, CommitRequest>();
  const index = new OpenEditorRequests();
  const remember = (saved: CommitRequest) => {
    index.set(saved, records.get(saved.id));
    records.set(saved.id, saved);
  };
  expect(index.hasDecision()).toBe(false);
  [unrelated, other, tail, answered, root].forEach(remember);
  expect(index.hasDecision()).toBe(true);
  remember({ ...other, revision: 1 });
  const select = () => cancellationScope(index.forChoice(records, 'owner', [answered.id]), '', [answered.id]);
  expect(select()).toEqual(cancellationScope([...records.values()], '', [answered.id]));
  expect(select().map(saved => saved.id)).toEqual([other.id, tail.id, answered.id, root.id]);
  expect([...index.forResource('owner', other.baseline.resource).keys()]).toEqual([other.id, tail.id]);
  index.delete(tail);
  records.delete(tail.id);
  expect(select().map(saved => saved.id)).toEqual([other.id, answered.id, root.id]);
  index.delete(other);
  records.delete(other.id);
  expect(select).toThrow('Incomplete atomic commit ownership');
  remember({ ...answered, state: 'cancelled', revision: 1 });
  expect(index.hasDecision()).toBe(false);
  remember({ ...tail, state: 'conflict', revision: 1 });
  expect(index.hasDecision()).toBe(true);
  index.delete(tail);
  expect(index.hasDecision()).toBe(false);
  remember(answered);
  index.clear(); records.clear();
  expect(index.hasDecision()).toBe(false);
  expect(index.forChoice(records, 'owner', [answered.id], answered.editorId)).toEqual([]);
});

it('reads the requested deliveries in journal order, including operation aliases', () => {
  const entry = (operationId: string, state: JournalEntry['state'], createdAt: number): JournalEntry => ({
    command: { protocol: 1, owner: 'owner', resource: request().baseline.resource, operationId,
      kind: 'delete', generation: 'g', dependsOn: [], baseline: { userId: 'owner' } },
    state, attempts: 1, createdAt,
  });
  const original = [entry('whole-action', 'sending', 1), entry('unrelated', 'refused', 2), entry('direct-save', 'queued', 3)];
  const journal = new OpenEditorJournal(original);
  expect(journal.forOperations(['direct-save', 'whole-action', 'direct-save'])).toEqual([original[0], original[2]]);
});

it.each([0, 100, 1000])('writes first and second letters without sweeping %i unrelated retained pairs', async size => {
  seedHistory(storage, size);
  const checkpoints = createIndexedDbCheckpoints();
  for (const content of ['a', 'ab']) {
    storage.resetCounts();
    await checkpoints.put(record(content));
    console.info('typing-cost', JSON.stringify({ size, content, ...storage.counts }));
    expect(storage.counts).toEqual(budget());
    expect((await checkpoints.read('owner', 'editor'))?.checkpoint.draft?.content).toBe(content);
  }
});

it.each([0, 100, 1000])('validates only D pending references with %i unrelated pairs', async size => {
  seedHistory(storage, size);
  const pending = Array.from({ length: 4 }, (_, index) => request(`pending-${index}`, 'editor', index + 1));
  pending.forEach(saved => seedRequest(storage, saved));
  const checkpoints = createIndexedDbCheckpoints();
  for (const content of ['after four Saves a', 'after four Saves ab']) {
    storage.resetCounts();
    await checkpoints.put(record(content, 'editor', pending));
    expect(storage.counts).toEqual(budget(1 + 2 * pending.length));
    expect((await checkpoints.read('owner', 'editor'))?.checkpoint.draft?.content).toBe(content);
  }
});

it.each([0, 100, 1000])('does not scan prior acknowledged history or dirty recovery origins with %i pairs', async size => {
  seedHistory(storage, size);
  seedRequest(storage, acknowledge(request('old-ack', 'old-editor')));
  const checkpoints = createIndexedDbCheckpoints();
  await checkpoints.put(record('source words', 'source'));
  const source = (await checkpoints.read('owner', 'source'))!;
  const target = record('recovered and typed words');
  target.recoveryOrigins = [{ id: recoveryCheckpointId('owner', 'source'), version: source.recoveryVersion! }];
  storage.resetCounts();
  await checkpoints.put(target);
  expect(storage.counts).toEqual(budget());
  expect((await checkpoints.read('owner', 'editor'))?.checkpoint.draft?.content).toBe('recovered and typed words');
  expect((await checkpoints.read('owner', 'source'))?.checkpoint.draft?.content).toBe('source words');
});

it.each([0, 100, 1000])('retires only exact settled recovery origins with %i unrelated pairs', async size => {
  seedHistory(storage, size);
  const checkpoints = createIndexedDbCheckpoints();
  await checkpoints.put(record('source words', 'source'));
  const source = (await checkpoints.read('owner', 'source'))!;
  const target = record(); target.checkpoint.dirty = false;
  target.recoveryOrigins = [{ id: recoveryCheckpointId('owner', 'source'), version: source.recoveryVersion! }];
  storage.resetCounts();
  await checkpoints.put(target);
  expect(storage.counts).toEqual(budget(2, 0, 2));
  expect(await checkpoints.read('owner', 'source')).toBeUndefined();
  expect(await checkpoints.read('owner', 'editor')).toBeUndefined();
});
