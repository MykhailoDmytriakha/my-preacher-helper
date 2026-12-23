import { deferred } from '@test-utils/deferred';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { recoveryEditorIdentity } from '../editorIdentity';
import { createIndexedDbManualScopes } from '../manualScopes.client';
import { OpenEditorRequests } from '../openEditorRequests';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'offline-note' };

it('does not compact manual forms on either receipt of a document editor Save', async () => {
  const h = documentEngineHarness({ resource, value: { userId: 'owner', title: 'Opening', content: 'First' },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  const manualScopes = createIndexedDbManualScopes();
  const compact = jest.spyOn(manualScopes, 'compact');
  const tab = h.createBrowser({ manualScopes });
  try {
    tab.engine.setOnline(false);
    tab.engine.setOwner('owner');
    const id = tab.editorId(resource, 'study-note');
    const editor = await tab.engine.openEditor(resource, id);
    for (const content of ['One', 'Two', 'Last']) {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft!, content }, shown, { field: 'content', time: null });
      await editor.save();
      await settleEngine();
    }
    tab.engine.setOnline(true);
    await tab.engine.retry();
    await settleEngine();
    expect(h.server.value?.content).toBe('Last');
    expect(h.transport.send).toHaveBeenCalledTimes(3);
    expect(compact.mock.calls.filter(([, scope]) => scope === id)).toHaveLength(0);
  } finally { tab.dispose(); }
});

async function reopenWaitingNote({ renameAt = [], stampFields = false, addTag = false, withCollections = false }: {
  renameAt?: number[]; stampFields?: boolean; addTag?: boolean; withCollections?: boolean;
} = {}) {
  const h = documentEngineHarness({ resource,
    value: { userId: 'owner', title: 'Opening', content: 'First', tags: [], scriptureRefs: [] },
    metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
  const original = h.createBrowser();
  try {
    original.engine.setOnline(false);
    original.engine.setOwner('owner');
    const editor = await original.engine.openEditor(resource, original.editorId(resource));
    for (let n = 1; n <= 24; n++) {
      // Several keystrokes share a Save. Reopening numbers the submitted
      // versions consecutively, unlike the original editor's edit counter.
      const rename = renameAt.includes(n);
      if (!rename) {
        const typing = editor.getState().checkpoint;
        await editor.edit({ ...typing.draft!, content: 'Typ' + n }, typing, stampFields ? { field: 'content', time: null } : undefined);
      }
      const shown = editor.getState().checkpoint;
      const draft = { ...shown.draft! };
      if (rename) {
        draft.title = 'Changed title ' + n;
        if (addTag) draft.tags = ['study'];
      } else draft.content = 'Paragraph ' + n;
      await editor.edit(draft, shown, stampFields ? { field: rename ? 'title' : 'content', time: null } : undefined);
      await editor.save();
      await settleEngine();
    }
  } finally { original.dispose(); }
  const tab = h.createBrowser({ withCollections });
  tab.engine.setOnline(false);
  tab.engine.setOwner('owner');
  const editorId = tab.editorId(resource);
  const editor = await tab.engine.openEditor(resource, editorId);
  await settleEngine();
  return { h, tab, editor, editorId };
}

it('keeps the latest words in the list without replaying the whole list and decision tree for each receipt', async () => {
  const { h, tab, editor } = await reopenWaitingNote({ withCollections: true });
  const updates = jest.fn();
  const stop = tab.engine.watchCollection('studyNotes', updates);
  const stopEditor = editor.subscribe(() => editor.getState());
  const choices = jest.spyOn(OpenEditorRequests.prototype, 'forChoice');
  try {
    await settleEngine();
    updates.mockClear();
    choices.mockClear();
    tab.engine.setOnline(true);
    await tab.engine.retry();
    await settleEngine();
    expect(h.transport.send).toHaveBeenCalledTimes(24);
    expect(updates).toHaveBeenLastCalledWith(expect.objectContaining({
      documents: [expect.objectContaining({ value: expect.objectContaining({ content: 'Paragraph 24' }), pending: false })],
    }));
    expect(updates.mock.calls.length).toBeLessThan(24);
    expect(choices).not.toHaveBeenCalled();
  } finally { choices.mockRestore(); stopEditor(); stop(); tab.dispose(); }
});

it('refreshes the note list during a stalled send and shows refusals without waiting for its timer', async () => {
  const { h, tab } = await reopenWaitingNote({ withCollections: true });
  const updates = jest.fn();
  const stop = tab.engine.watchCollection('studyNotes', updates);
  const blocked = deferred(), release = deferred();
  const send = jest.mocked(h.transport.send);
  const deliver = send.getMockImplementation()!;
  send.mockImplementation(async command => {
    if (send.mock.calls.length !== 3) return deliver(command);
    blocked.resolve();
    await release.promise;
    return { kind: 'refused', operationId: command.operationId, code: 'note-refused' };
  });
  jest.useFakeTimers();
  try {
    await settleEngine();
    tab.engine.setOnline(true);
    await blocked.promise;
    await settleEngine();
    updates.mockClear();
    jest.advanceTimersByTime(200);
    expect(updates).toHaveBeenCalledWith(expect.objectContaining({
      documents: [expect.objectContaining({ pending: true, needsAttention: false })],
    }));
    updates.mockClear();
    release.resolve();
    await settleEngine();
    expect(updates).toHaveBeenCalledWith(expect.objectContaining({
      documents: [expect.objectContaining({ needsAttention: true })],
    }));
    expect(send).toHaveBeenCalledTimes(3);
  } finally { release.resolve(); stop(); tab.dispose(); jest.useRealTimers(); }
});

// BUG-20261219-long-note-queue-slow-after-reconnect. Each answer is already
// stored in its own request. Count rewrites of the entire remaining note.
it('keeps each Save but checkpoints a reopened note at bounded intervals and on the last answer', async () => {
  const { h, tab, editor } = await reopenWaitingNote();
  try {
    const writes = jest.spyOn(h.checkpoints, 'put');
    tab.engine.setOnline(true);
    await tab.engine.retry();
    await settleEngine();
    expect(editor.getState().checkpoint.pending).toEqual({});
    expect(h.server.value?.content).toBe('Paragraph 24');
    expect(h.transport.send).toHaveBeenCalledTimes(24);
    expect(writes.mock.calls.map(([record]) => record.completedCommits?.length)).toEqual([8, 16, 24]);
  } finally { tab.dispose(); }
});

it.each([false, true])('checkpoints a rename separately without rewriting each surrounding Save (field stamps %s)', async stamps => {
  const { h, tab, editor } = await reopenWaitingNote({ renameAt: [4, 12, 20], stampFields: stamps });
  try {
    const opening = editor.getState().checkpoint;
    const title = Object.values(opening.pending)[3];
    expect(Boolean(title.studyNoteTitleAction)).toBe(stamps);
    const writes = jest.spyOn(h.checkpoints, 'put');
    tab.engine.setOnline(true);
    await tab.engine.retry();
    await settleEngine();
    expect(h.transport.send).toHaveBeenCalledTimes(24);
    expect(h.server.value).toMatchObject({ title: 'Changed title 20', content: 'Paragraph 24' });
    expect(editor.getState().checkpoint.pending).toEqual({});
    const written = writes.mock.calls.map(([record]) => record.completedCommits?.length);
    expect(written).toEqual(expect.arrayContaining([4, 12, 20, 24]));
    expect(written.length).toBeLessThanOrEqual(7);
  } finally { tab.dispose(); }
});

it('does not assume that a rename with new tags is a title-only step', async () => {
  const { h, tab } = await reopenWaitingNote({ renameAt: [4], stampFields: true, addTag: true });
  try {
    const writes = jest.spyOn(h.checkpoints, 'put');
    tab.engine.setOnline(true);
    await tab.engine.retry();
    await settleEngine();
    expect(h.server.value).toMatchObject({ tags: ['study'], title: 'Changed title 4', content: 'Paragraph 24' });
    expect(writes.mock.calls.slice(0, 4).map(([record]) => record.completedCommits?.length)).toEqual([1, 2, 3, 4]);
  } finally { tab.dispose(); }
});

it('immediately checkpoints separate typing and never submits it with the earlier Saves', async () => {
  const { h, tab, editor, editorId } = await reopenWaitingNote();
  try {
    const seen = editor.getState().checkpoint;
    await editor.edit({ ...seen.draft!, content: 'Not submitted' }, seen);
    const writes = jest.spyOn(h.checkpoints, 'put');
    tab.engine.setOnline(true);
    await tab.engine.retry();
    await settleEngine();
    const copy = await h.checkpoints.read('owner', editorId);
    expect(copy?.checkpoint.draft?.content).toBe('Not submitted');
    expect(copy?.checkpoint.pending).toEqual({});
    expect(h.server.value?.content).toBe('Paragraph 24');
    expect(writes.mock.calls[0][0].completedCommits).toHaveLength(1);
  } finally { tab.dispose(); }
});

it.each([
  { cut: 7, renameAt: [], checkpoint: 0 },
  { cut: 14, renameAt: [], checkpoint: 8 },
  { cut: 15, renameAt: [4, 12, 20], checkpoint: 12 },
])('replays the answered prefix after a lost reply to Save $cut', async ({ cut, renameAt, checkpoint }) => {
  const { h, tab, editorId, editor } = await reopenWaitingNote({ renameAt, stampFields: renameAt.length > 0 });
  const send = jest.mocked(h.transport.send);
  const deliver = send.getMockImplementation()!;
  const applied = deferred(), lost = deferred();
  let next: ReturnType<typeof h.createBrowser> | undefined;
  try {
    const title = renameAt.length ? 'Changed title 20' : 'From phone';
    if (!renameAt.length) h.silentRemote({ title });
    send.mockImplementation(async command => {
      const answer = await deliver(command);
      if (send.mock.calls.length === cut) {
        applied.resolve();
        await lost.promise;
        throw new Error('Connection lost before receiving the answer');
      }
      return answer;
    });
    tab.engine.setOnline(true);
    await applied.promise;
    await settleEngine();
    expect(h.server.value?.content).toBe('Paragraph ' + cut);
    const stored = await h.checkpoints.read('owner', editorId);
    const seen = editor.getState().checkpoint;
    expect(Object.keys(seen.pending)).toHaveLength(25 - cut);
    if (cut === 14) {
      await editor.edit({ ...seen.draft!, content: 'Private ending' }, seen);
      expect((await h.checkpoints.read('owner', editorId))?.checkpoint.draft?.content).toBe('Private ending');
    }
    tab.dispose();
    lost.resolve();
    await settleEngine();
    next = h.createBrowser();
    next.engine.setOnline(false);
    next.engine.setOwner('owner');
    const id = next.editorId(resource);
    const expected = cut === 14 ? 'Private ending' : 'Paragraph 24';
    const choice = (await next.engine.listRecoverable(resource)).find(item => item.record.checkpoint.draft?.content === expected);
    const restored = cut === 14
      ? await next.engine.recoverEditor(resource, recoveryEditorIdentity(id, 'unsent'), choice!.id)
      : await next.engine.openEditor(resource, id);
    expect(restored.getState().checkpoint.draft).toMatchObject({ content: expected, title });
    next.engine.setOnline(true);
    await next.engine.retry();
    await settleEngine();
    expect(restored.getState().checkpoint.pending).toEqual({});
    expect(restored.getState().checkpoint.draft?.content).toBe(expected);
    expect(h.server.value).toMatchObject({ content: 'Paragraph 24', title });
    const sent = send.mock.calls.map(([command]) => command.operationId);
    expect(sent).toHaveLength(25);
    expect(new Set(sent).size).toBe(24);
    expect(sent[cut]).toBe(sent[cut - 1]);
    expect(stored?.completedCommits?.length ?? 0).toBe(checkpoint);
  } finally { lost.resolve(); tab.dispose(); next?.dispose(); }
});
