import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { localCheckpointReserveStorage } from '../checkpointReserve.client';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'note' };
const value = { userId: 'owner', title: 'Stored', content: 'Original words', tags: [], scriptureRefs: [], isDraft: false,
  createdAt: '2026-10-21', updatedAt: '2026-10-21' };
const reserves = () => localCheckpointReserveStorage.list('owner', resource.id);
const presence = (held: boolean | null) => ({ held: async () => held, hold: () => () => undefined });

async function start() {
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value });
  const writer = harness.createBrowser();
  writer.engine.setOwner('owner');
  const id = writer.editorId(resource, 'study-note');
  const source = await writer.engine.openEditor(resource, id);
  harness.storage.writeFailureFor = key => Array.isArray(key) && key[0] === 'checkpoint' && key[2] === id;
  const type = async (title: string) => {
    await expect(source.edit({ ...value, title }, source.getState().checkpoint)).rejects.toThrow('disk full');
    await settleEngine();
  };
  await type('Before');
  const reader = (held: boolean | null) => {
    const browser = harness.createBrowser({ recoveryPresence: presence(held) });
    browser.engine.setOwner('owner');
    return browser;
  };
  return { harness, writer, reader, type };
}

describe('a checkpoint reserve when the browser cannot check other tabs', () => {
  beforeEach(() => localStorage.clear());

  it.each([null, false])('does not bring an accepted draft back when presence is %s', async held => {
    const { harness, reader, writer } = await start();
    writer.dispose(); await settleEngine();
    harness.storage.writeFailureFor = undefined;
    const next = reader(held);
    try {
      const [copy] = await next.engine.listRecoverable(resource);
      const editor = await next.engine.recoverEditor(resource, next.editorId(resource, 'study-note'), copy.id, { autoSaveOnResume: true });
      expect(editor.getState().checkpoint.draft?.title).toBe('Before');
      await editor.save(); await settleEngine();
      await next.engine.retry(); await settleEngine();
      expect(harness.server.value?.title).toBe('Before');
      expect(harness.transport.send).toHaveBeenCalledTimes(1);
      expect(await next.engine.listRecoverable(resource)).toEqual([]);
      expect(reserves()).toHaveLength(0);
    } finally { next.dispose(); }
  });

  it('leaves an open writer alone and cannot retire its next refusal during an import with unknown presence', async () => {
    const { harness, writer, reader, type } = await start();
    const live = reader(true);
    try {
      expect(await live.engine.listRecoverable(resource)).toEqual([]);
      expect(reserves()).toHaveLength(1);
    } finally { live.dispose(); }
    const next = reader(null);
    const previous = reserves()[0].token;
    const create = harness.checkpoints.create;
    const delayed = jest.spyOn(harness.checkpoints, 'create').mockImplementationOnce(async (...args) => {
      await create(...args);
      await type('Written during import');
    });
    try {
      await next.engine.listRecoverable(resource);
      const [pending] = reserves();
      expect(pending.token).not.toBe(previous);
      expect(pending.record.checkpoint.draft?.title).toBe('Written during import');
      const found = await next.engine.listRecoverable(resource);
      expect(found.filter(item => item.record.checkpoint.draft?.title === 'Written during import')).toHaveLength(1);
      expect(harness.transport.send).not.toHaveBeenCalled();
      expect(reserves()).toHaveLength(0);
    } finally {
      delayed.mockRestore(); next.dispose(); writer.dispose(); await settleEngine();
    }
  });

  it('hiding a still open writer does not offer the same imported action twice', async () => {
    const { writer, reader, type } = await start();
    const next = reader(null);
    try {
      expect(await next.engine.listRecoverable(resource)).toHaveLength(1);
      writer.engine.setVisible(false);
      expect(await next.engine.listRecoverable(resource)).toHaveLength(1);
      await type('After');
      await type('Before');
      const [returned] = reserves();
      expect(returned.record.checkpoint.draft?.title).toBe('Before');
      expect(returned.record.checkpoint.editGeneration).toBe(3);
    } finally { next.dispose(); writer.dispose(); await settleEngine(); }
  });
});
