import { request } from '@test-utils/checkpointFixtures';
import { deferred } from '@test-utils/deferred';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { DataSession } from '../session';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'typing-during-local-save' };

// BUG-20261219-note-typing-during-local-save. The next words are on screen
// before the editor receives confirmation of the previous local write.
it.each(['content', 'title'] as const)('continues %s typed across a slow local Save after reopening', async field => {
  const h = documentEngineHarness({ resource,
    value: { userId: 'owner', title: 'Opening', content: 'First', tags: [], scriptureRefs: [] },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  const original = h.createBrowser();
  const captured = deferred(), release = deferred();
  const time = { earliestMs: 1000, latestMs: 1200 };
  try {
    original.engine.setOnline(false);
    original.engine.setOwner('owner');
    const editor = await original.engine.openEditor(resource, original.editorId(resource));
    const type = (words: string) => {
      const shown = editor.getState().checkpoint;
      return editor.edit({ ...shown.draft, [field]: words }, shown, { field, time });
    };
    await type('Bread');
    await editor.save();
    await settleEngine();
    await type('Bread for');
    const create = h.commits.createWithCheckpoint!;
    h.commits.createWithCheckpoint = async (...args) => {
      const saved = await create(...args);
      captured.resolve();
      await release.promise;
      return saved;
    };
    const saving = editor.save();
    await captured.promise;
    const typing = type('Bread for t');
    release.resolve();
    await Promise.all([typing, saving]);
    await type('Bread for the crowd');
    await editor.save();
    await settleEngine();
  } finally { release.resolve(); original.dispose(); }

  const next = h.createBrowser();
  try {
    next.engine.setOnline(false);
    next.engine.setOwner('owner');
    const editor = await next.engine.openEditor(resource, next.editorId(resource));
    const pending = Object.entries(editor.getState().checkpoint.pending);
    expect(pending).toHaveLength(3);
    next.engine.setOnline(true);
    await next.engine.retry();
    await settleEngine();
    expect(h.server.value?.[field]).toBe('Bread for the crowd');
    expect(h.transport.send).toHaveBeenCalledTimes(3);
    expect(editor.getState().checkpoint).toMatchObject({ conflicts: [], draft: { [field]: 'Bread for the crowd' } });
    expect(editor.getState().checkpoint.pending).toEqual({});
    const action = field === 'content' ? 'studyNoteContentAction' : 'studyNoteTitleAction';
    expect(pending[2][1][action]).toMatchObject({
      predecessorOperationId: pending[1][0], before: { value: 'Bread for' }, after: { value: 'Bread for the crowd' }, time,
    });
  } finally { next.dispose(); }
});

it.each(['another editor', 'another generation', 'different opening', 'another revision', 'already registered'])(
  'does not claim an unrelated Save as the start of new words (%s)', mismatch => {
    const baseline = { resource, value: { userId: 'owner', title: 'Opening', content: 'First' },
      metadata: { protocol: 1 as const, generation: 'g1', revision: 2, deleted: false } };
    const session = new DataSession(baseline);
    const stamp = { field: 'content', time: null } as const;
    const value = { ...baseline.value, content: 'First sentence' };
    session.edit(value, session.checkpoint(), stamp);
    const saved = {
      ...request('local', 'writer', session.checkpoint().editGeneration), value,
      baseline: mismatch === 'another generation' ? { ...baseline, metadata: { ...baseline.metadata, generation: 'g2' } } : baseline,
      studyNoteContentAction: {
        before: { exists: true as const, value: mismatch === 'different opening' ? 'Phone' : 'First' },
        after: { exists: true as const, value: value.content },
        observedRevision: mismatch === 'another revision' ? 1 : 2, time: null,
      },
    };
    session.edit({ ...value, content: 'First sentence and more' }, session.checkpoint(), stamp);
    if (mismatch === 'already registered') session.registerCommit(saved.id, saved.editGeneration, value, undefined, saved);
    const before = session.checkpoint();
    expect(before.studyNoteContentDraft?.action.before).toEqual({ exists: true, value: 'First' });
    session.continueTypingAfterCapture(saved, mismatch === 'another editor' ? 'other' : 'writer');
    expect(session.checkpoint()).toEqual(before);
  },
);
