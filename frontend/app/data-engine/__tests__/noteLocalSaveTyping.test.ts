import { request } from '@test-utils/checkpointFixtures';
import { deferred } from '@test-utils/deferred';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { DataSession } from '../session';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'typing-during-local-save' };

// BUG-20261219-note-typing-during-local-save and BUG-20261219-note-undo-during-local-save.
// The next words are on screen before the editor learns of the previous local write.
const cases = (['content', 'title'] as const).flatMap(field =>
  (['continue', 'undo', 'erase', 'save immediately', 'first Save'] as const).map(gesture => ({ field, gesture })));
it.each(cases)('keeps the final $field action across a slow Save and reopening ($gesture)', async ({ field, gesture }) => {
  const h = documentEngineHarness({ resource,
    value: { userId: 'owner', title: 'Opening', content: 'First', tags: [], scriptureRefs: [] },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  const original = h.createBrowser();
  const captured = deferred(), release = deferred();
  const earlier = { earliestMs: 1000, latestMs: 1200 };
  const time = { earliestMs: 2000, latestMs: 2200 };
  const initial = field === 'content' ? 'First' : 'Opening';
  const final = gesture === 'first Save' ? initial : gesture === 'continue' ? 'Bread for the crowd' : 'Bread';
  const count = gesture === 'first Save' ? 2 : 3;
  try {
    original.engine.setOnline(false);
    original.engine.setOwner('owner');
    const editor = await original.engine.openEditor(resource, original.editorId(resource));
    const type = (words: string, at = earlier) => {
      const shown = editor.getState().checkpoint;
      return editor.edit({ ...shown.draft, [field]: words }, shown, { field, time: at });
    };
    if (gesture !== 'first Save') {
      await type('Bread');
      await editor.save();
      await settleEngine();
    }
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
    const changes = gesture === 'erase' ? ['Bread fo', 'Bread f', 'Bread '] : [];
    const typing = changes.map(words => type(words));
    typing.push(gesture === 'continue' ? type('Bread for t') : type(final, time));
    const queued = gesture === 'save immediately' ? editor.save() : undefined;
    release.resolve();
    await Promise.all([...typing, saving, queued]);
    if (gesture === 'continue') await type(final, time);
    if (!queued) await editor.save();
    await settleEngine();
  } finally { release.resolve(); original.dispose(); }

  const next = h.createBrowser();
  try {
    next.engine.setOnline(false);
    next.engine.setOwner('owner');
    const editor = await next.engine.openEditor(resource, next.editorId(resource));
    const pending = Object.entries(editor.getState().checkpoint.pending);
    expect(pending).toHaveLength(count);
    next.engine.setOnline(true);
    await next.engine.retry();
    await settleEngine();
    expect(h.server.value?.[field]).toBe(final);
    expect(h.transport.send).toHaveBeenCalledTimes(count);
    expect(editor.getState().checkpoint).toMatchObject({ conflicts: [], draft: { [field]: final } });
    expect(editor.getState().checkpoint.pending).toEqual({});
    const action = field === 'content' ? 'studyNoteContentAction' : 'studyNoteTitleAction';
    expect(pending[count - 1][1][action]).toMatchObject({
      predecessorOperationId: pending[count - 2][0], before: { value: 'Bread for' }, after: { value: final }, time,
    });
  } finally { next.dispose(); }
});

it.each(['content', 'title'] as const)('cancels unsent %s typing when the original words return before any Save', field => {
  const value = { userId: 'owner', title: 'Opening', content: 'First' };
  const session = new DataSession({ resource, value, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  session.edit({ ...value, [field]: 'Another' }, session.checkpoint(), { field, time: null });
  session.edit(value, session.checkpoint(), { field, time: null });
  const state = session.checkpoint();
  expect(state).toMatchObject({ dirty: false, draft: value });
  expect(state.pending).toEqual({});
  expect(state[field === 'content' ? 'studyNoteContentDraft' : 'studyNoteTitleDraft']).toBeUndefined();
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
