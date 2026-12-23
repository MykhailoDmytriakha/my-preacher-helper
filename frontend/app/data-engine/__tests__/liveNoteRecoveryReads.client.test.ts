import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import type { EditorRecord } from '../controller';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'waiting' };
const date = '2026-12-19T12:00:00.000Z';
const opening = { resource, value: { userId: 'owner', content: 'First words', title: 'Opening', tags: [], scriptureRefs: [],
  isDraft: false, createdAt: date, updatedAt: date }, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };

async function setup() {
  const h = documentEngineHarness(opening);
  const tab = h.createBrowser();
  const { engine } = tab;
  engine.setOnline(false);
  engine.setOwner('owner');
  const editorId = tab.editorId(resource);
  const editor = await engine.openEditor(resource, editorId);
  const edit = async (content: string) => {
    const shown = editor.getState().checkpoint;
    await editor.edit({ ...shown.draft!, content }, shown);
    await settleEngine();
  };
  return { h, engine, edit, editor, editorId, tab };
}

// BUG-20261213-long-offline-queue-reread-on-every-write. The recovery notice
// has no use for a copy that belongs to a live editor in this engine.
it('reads a closed draft but skips the body and queue of the open note', async () => {
  const { h, engine, edit, editor, editorId, tab } = await setup();
  try {
    for (let i = 1; i <= 5; i++) {
      await edit('Paragraph ' + i);
      await editor.save();
      await settleEngine();
    }
    const copy = (await h.checkpoints.read('owner', editorId))!;
    const otherId = tab.editorId(resource);
    const closed: EditorRecord = { ...copy, editorId: otherId,
      checkpoint: { ...copy.checkpoint, pending: {}, dirty: true, draft: { ...opening.value, content: 'Closed words' } } };
    await h.checkpoints.put(closed);
    const reads: string[] = [];
    h.storage.onGet = (key, keyOnly) => {
      if (!keyOnly && Array.isArray(key) && key[0] === 'checkpoint') reads.push(key[2]);
    };
    h.storage.onFullRead = (kind, mode, count) => {
      if (kind === 'checkpoint' && mode === 'readonly' && count) reads.push('all');
    };
    for (const list of [() => engine.listRecoverable(resource), async () => (await engine.readWorkspaceRecovery()).records]) {
      reads.length = 0;
      const visible = await list();
      expect(visible.map(source => source.record.checkpoint.draft?.content)).toEqual(['Closed words']);
      expect(reads).toEqual([otherId]);
    }
    reads.length = 0;
    await engine.retry();
    expect(reads).toContain(otherId);
    expect(reads.every(id => id === otherId)).toBe(true);
    expect((await h.checkpoints.read('owner', otherId))?.checkpoint.draft?.content).toBe('Closed words');
    expect(Object.keys(editor.getState().checkpoint.pending)).toHaveLength(5);
  } finally { tab.dispose(); }
});

it('does not read back the active draft to settle closed editors on each offline pause', async () => {
  const { h, edit, editor, tab } = await setup();
  try {
    const scans: number[] = [];
    h.storage.onFullRead = (kind, mode, count) => {
      if (kind === 'checkpoint' && mode === 'readonly' && count) scans.push(count);
    };
    for (let i = 1; i <= 14; i++) {
      await edit('Paragraph ' + i);
      await editor.save();
      await settleEngine();
    }
    expect(Object.keys(editor.getState().checkpoint.pending)).toHaveLength(14);
    expect(h.transport.send).not.toHaveBeenCalled();
    expect(scans).toEqual([]);
  } finally { tab.dispose(); }
});

it('still offers the latest draft if the editor closes during discovery', async () => {
  const { h, engine, edit, editor, tab } = await setup();
  try {
    await edit('Last private words');
    const list = h.checkpoints.listRecoverable.bind(h.checkpoints);
    jest.spyOn(h.checkpoints, 'listRecoverable').mockImplementationOnce(async (...args) => {
      const selected = await list(...args);
      editor.dispose();
      return selected;
    });
    const visible = await engine.listRecoverable(resource);
    expect(visible.map(source => source.record.checkpoint.draft?.content)).toEqual(['Last private words']);
  } finally { tab.dispose(); }
});

it('does not carry a closing editor across an account change during the fallback read', async () => {
  const { h, engine, edit, editor, tab } = await setup();
  try {
    await edit('Only on this account');
    const list = h.checkpoints.listRecoverable.bind(h.checkpoints);
    jest.spyOn(h.checkpoints, 'listRecoverable').mockImplementationOnce(async (...args) => {
      const selected = await list(...args);
      editor.dispose();
      return selected;
    }).mockImplementationOnce(async (...args) => {
      const selected = await list(...args);
      engine.setOwner('another');
      return selected;
    });
    await expect(engine.listRecoverable(resource)).rejects.toThrow('Account changed');
    expect(await engine.listRecoverable(resource)).toEqual([]);
  } finally { tab.dispose(); }
});
