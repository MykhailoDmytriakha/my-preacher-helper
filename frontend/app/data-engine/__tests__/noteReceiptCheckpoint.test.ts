import { deferred } from '@test-utils/deferred';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { recoveryEditorIdentity } from '../editorIdentity';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'offline-note' };

async function reopenWaitingNote(renameAt?: number) {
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
      if (n !== renameAt) {
        const typing = editor.getState().checkpoint;
        await editor.edit({ ...typing.draft!, content: 'Typ' + n }, typing);
      }
      const shown = editor.getState().checkpoint;
      const draft = { ...shown.draft! };
      if (n === renameAt) draft.title = 'Changed title';
      else draft.content = 'Paragraph ' + n;
      await editor.edit(draft, shown);
      await editor.save();
      await settleEngine();
    }
  } finally { original.dispose(); }
  const tab = h.createBrowser();
  tab.engine.setOnline(false);
  tab.engine.setOwner('owner');
  const editorId = tab.editorId(resource);
  const editor = await tab.engine.openEditor(resource, editorId);
  await settleEngine();
  return { h, tab, editor, editorId };
}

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

it('checkpoints a title change separately from the surrounding text', async () => {
  const { h, tab } = await reopenWaitingNote(4);
  try {
    const writes = jest.spyOn(h.checkpoints, 'put');
    tab.engine.setOnline(true);
    await tab.engine.retry();
    await settleEngine();
    expect(h.server.value).toMatchObject({ title: 'Changed title', content: 'Paragraph 24' });
    expect(writes.mock.calls.map(([record]) => record.completedCommits?.length)).toContain(4);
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

it.each([7, 14])('replays the answered prefix after a lost reply to Save %i', async cut => {
  const { h, tab, editorId, editor } = await reopenWaitingNote();
  const send = jest.mocked(h.transport.send);
  const deliver = send.getMockImplementation()!;
  const applied = deferred(), lost = deferred();
  let next: ReturnType<typeof h.createBrowser> | undefined;
  try {
    h.silentRemote({ title: 'From phone' });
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
    expect(restored.getState().checkpoint.draft).toMatchObject({ content: expected, title: 'From phone' });
    next.engine.setOnline(true);
    await next.engine.retry();
    await settleEngine();
    expect(restored.getState().checkpoint.pending).toEqual({});
    expect(restored.getState().checkpoint.draft?.content).toBe(expected);
    expect(h.server.value).toMatchObject({ content: 'Paragraph 24', title: 'From phone' });
    const sent = send.mock.calls.map(([command]) => command.operationId);
    expect(sent).toHaveLength(25);
    expect(new Set(sent).size).toBe(24);
    expect(sent[cut]).toBe(sent[cut - 1]);
    expect(stored?.completedCommits?.length ?? 0).toBe(cut === 7 ? 0 : 8);
  } finally { lost.resolve(); tab.dispose(); next?.dispose(); }
});
