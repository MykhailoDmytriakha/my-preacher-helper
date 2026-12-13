import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { editorIdentity } from '../editorIdentity';

import type { ResourceSnapshot } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

/**
 * BUG-20261204-general-editor-keeps-no-device-copy-when-store-refuses: the device's memory (IndexedDB) refuses the write of an
 * editor's words. Today they live only in the open page; a page that is closed, reloaded or killed before the store recovers takes
 * them. The words must then be kept in a second place that survives (the draft layer in localStorage), and offered at the next start.
 */
const resource = { collection: 'councils', id: 'council' };
const value = { userId: 'owner', title: 'Saved title', status: 'preparing', date: '2099-04-10', topics: [] };
const snapshot: ResourceSnapshot = { resource, value, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false } };

describe('an editor whose words the device store refuses', () => {
  beforeEach(() => localStorage.clear());
  const words = (records: { record: { checkpoint: { draft: Record<string, unknown> | null } } }[]) => records.map(({ record }) => record.checkpoint.draft?.title);

  it.each([
    ['the page is hidden (iPad: the tab may be killed afterwards)', (engine: { setVisible(visible: boolean): void }) => engine.setVisible(false)],
    ['the page is left (pagehide)', () => window.dispatchEvent(new Event('pagehide'))],
  ] as const)('keeps the typed words for the next start when %s', async (_name, leave) => {
    const harness = documentEngineHarness(snapshot);
    const first = harness.createBrowser();
    first.engine.setOwner('owner');
    const stop = (await import('../draftReserveLifecycle.client')).watchDraftReserves(first.engine);
    const editor = await first.engine.openEditor(resource, editorIdentity('tab', resource, 'council', 'one'), { autoSaveOnResume: true });
    harness.storage.writeFailureFor = key => Array.isArray(key) && key[0] === 'checkpoint';
    // The page shows the refusal (`localFailure`); the words stay in the editor.
    await editor.edit({ ...value, title: 'Words the store refused' }, editor.getState().checkpoint).catch(() => undefined);
    await settleEngine();
    expect(editor.getState().durable).toBe(false);
    leave(first.engine);
    stop(); first.dispose();

    // The next start: the store answers again, the page is new.
    harness.storage.writeFailureFor = undefined;
    const second = harness.createBrowser();
    second.engine.setOwner('owner');
    const offered = await second.engine.listRecoveryChoices(resource);
    expect(words(offered)).toContain('Words the store refused');
    second.dispose();
  });

  const reserves = () => Object.keys(localStorage).filter(key => key.includes('checkpoint-reserve'));
  const open = async (harness: ReturnType<typeof documentEngineHarness>) => {
    const browser = harness.createBrowser();
    browser.engine.setOwner('owner');
    const editor = await browser.engine.openEditor(resource, editorIdentity('tab', resource, 'council', 'one'), { autoSaveOnResume: true });
    return { browser, editor };
  };
  const refuse = (harness: ReturnType<typeof documentEngineHarness>, on: boolean) => {
    harness.storage.writeFailureFor = on ? key => Array.isArray(key) && key[0] === 'checkpoint' : undefined;
  };
  const type = (editor: Awaited<ReturnType<typeof open>>['editor'], title: string) =>
    editor.edit({ ...value, title }, editor.getState().checkpoint).catch(() => undefined);

  it('writes nothing while the device store works', async () => {
    const harness = documentEngineHarness(snapshot);
    const { browser, editor } = await open(harness);
    await type(editor, 'Words the store took'); await settleEngine();
    browser.engine.setVisible(false); window.dispatchEvent(new Event('pagehide'));
    expect(editor.getState().durable).toBe(true);
    expect(reserves()).toEqual([]);
    browser.dispose();
  });

  it('gives the copy up when the store takes the words after one refusal, so the next start offers nothing twice', async () => {
    const harness = documentEngineHarness(snapshot);
    const { browser, editor } = await open(harness);
    refuse(harness, true);
    await type(editor, 'Words refused once'); await settleEngine();
    expect(reserves()).toHaveLength(1);
    refuse(harness, false);
    await browser.engine.retry(resource); await settleEngine();
    expect(editor.getState().durable).toBe(true);
    expect(reserves()).toEqual([]);
    browser.dispose();
    const second = harness.createBrowser(); second.engine.setOwner('owner');
    expect(words(await second.engine.listRecoveryChoices(resource)).filter(title => title === 'Words refused once').length).toBeLessThanOrEqual(1);
    second.dispose();
  });

  it('keeps the copy made at the moment of the refusal, even if the page is killed without a last event', async () => {
    const harness = documentEngineHarness(snapshot);
    const { browser, editor } = await open(harness);
    refuse(harness, true);
    await type(editor, 'Words of a killed tab'); await settleEngine();
    expect(reserves()).toHaveLength(1);
    browser.dispose();
    refuse(harness, false);
    await settleEngine();
    const second = harness.createBrowser(); second.engine.setOwner('owner');
    expect(words(await second.engine.listRecoveryChoices(resource))).toContain('Words of a killed tab');
    // The copy was brought over once: listing again does not offer the words a second time.
    expect(words(await second.engine.listRecoveryChoices(resource)).filter(title => title === 'Words of a killed tab')).toHaveLength(1);
    second.dispose();
  });

  it('tells the person plainly when this copy cannot be kept either', async () => {
    const harness = documentEngineHarness(snapshot);
    const { browser, editor } = await open(harness);
    refuse(harness, true);
    const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await type(editor, 'Words nowhere'); await settleEngine();
    const { isDraftStorageRefused } = await import('@/utils/durableDraft');
    expect(isDraftStorageRefused()).toBe(true);
    spy.mockRestore(); jest.restoreAllMocks();
    browser.dispose();
  });

  it('does not trade a refused action for the same words still being edited in another tab', async () => {
    const harness = documentEngineHarness(snapshot);
    const held = new Set<string>();
    const tab = () => {
      const browser = harness.createBrowser({ recoveryPresence: {
        hold: (_owner, _kind, id) => { held.add(id); return () => { held.delete(id); }; },
        held: async (_owner, _kind, id) => held.has(id),
      } });
      browser.engine.setOwner('owner');
      return browser;
    };
    const old = tab(), writer = tab();
    const editor = await old.engine.openEditor(resource, editorIdentity('old', resource, 'council', 'one'));
    const refused = await writer.engine.openEditor(resource, editorIdentity('new', resource, 'council', 'two'));
    try {
      await type(editor, 'Started'); await type(editor, 'Same words'); await settleEngine();
      refuse(harness, true);
      await type(refused, 'Same words'); await settleEngine();
      expect(editor.getState().checkpoint.editGeneration).toBeGreaterThan(refused.getState().checkpoint.editGeneration);
      expect(reserves()).toHaveLength(1);
      writer.dispose(); await settleEngine();
      refuse(harness, false);
      const next = tab();
      try {
        await next.engine.listRecoveryChoices(resource);
        await type(editor, 'Other words'); await settleEngine();
        expect(words(await next.engine.listRecoveryChoices(resource))).toContain('Same words');
      } finally { next.dispose(); }
    } finally { old.dispose(); }
  });

  it.each(['screen', 'flush', 'owner'] as const)('keeps text on refused close, leaving via %s', async how => {
    const harness = documentEngineHarness(snapshot);
    const { browser, editor } = await open(harness);
    refuse(harness, true);
    const writing = type(editor, 'My words at close');
    expect(editor.getState().checkpoint.draft?.title).toBe('My words at close');
    if (how === 'owner') browser.engine.setOwner('another');
    else editor.close({ flush: how === 'flush' });
    await writing; await settleEngine();
    window.dispatchEvent(new Event('pagehide'));
    browser.dispose(); await settleEngine();
    refuse(harness, false);
    const next = harness.createBrowser();
    next.engine.setOwner('another');
    try {
      expect(words(await next.engine.listRecoveryChoices(resource))).toEqual([]);
      next.engine.setOwner('owner');
      expect(words(await next.engine.listRecoveryChoices(resource))).toEqual(['My words at close']);
    } finally { next.dispose(); }
  });

  it('retires a closed editor’s reserve after the original handoff succeeds', async () => {
    const harness = documentEngineHarness(snapshot);
    const { browser, editor } = await open(harness);
    refuse(harness, true);
    await type(editor, 'Latest'); await settleEngine();
    expect(reserves()).toHaveLength(1);
    editor.close({ flush: true }); await settleEngine();
    refuse(harness, false);
    await browser.engine.retry(resource); await settleEngine();
    expect(harness.server.value?.title).toBe('Latest');
    expect(words(await browser.engine.listRecoveryChoices(resource))).not.toContain('Latest');
    expect(reserves()).toEqual([]);
    browser.dispose();
  });
});
