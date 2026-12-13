import { documentEngineHarness, settleEngine } from '../../../test-utils/documentEngineHarness';
import { captureOutlinePointPlacement } from '../outlinePointPlacement';
import { applyCommand } from '../protocol';
import { sermonSketchRecovery } from '../sermonPlacedSketchRecovery';
import { describeSync } from '../status';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 'locked-point' };
const metadata = { protocol: 1 as const, generation: 'sermon-generation', revision: 1, deleted: false };
const point = { id: 'a', text: 'Opening' };
const other = { id: 'b', text: 'Faith' };
const last = { id: 'c', text: 'Works' };
const opening = { introduction: [], main: [point, other, last], conclusion: [] };
const after = { ...opening, main: [other, last, point] };
const thought = { id: 'thought', text: 'Kept', tags: ['main'], date: '2026-12-12', isLocked: false, outlinePointId: 'a' };
const scratch = [{ id: 'words', text: 'A new sketch for Faith', createdAt: '2026-12-12', outlinePointId: 'b' }];

it.each([['move', 'unsubmitted'], ['move', 'next save'], ['move', 'reopen'], ['remove', 'unsubmitted'], ['remove', 'next save'], ['remove', 'reopen']] as const)(
  'takes the stored locked point after a refused %s and preserves later words (%s)', async (step, mode) => {
  const value = { userId: 'owner', title: 'Sermon', verse: 'Eph 2:8', date: '2026-12-12', thoughts: [thought], outline: opening, scratch: [] };
  const h = documentEngineHarness({ resource, value, metadata }, { apply: async (command, stored) =>
    command.kind === 'update' && command.changes.some(change => change.path[0] === 'outline')
      ? { kind: 'refused', code: 'outline-point-locked', operationId: command.operationId } : applyCommand(command, stored) });
  let browser = h.createBrowser();
  let engine = browser.engine;
  try {
    engine.setOnline(false);
    engine.setOwner('owner');
    let editor = await engine.openEditor(resource, browser.editorId(resource), { autoSaveOnResume: true });
    if (step === 'remove') await editor.commit(current => ({ ...current, outline: { ...opening, main: [other, last] },
      thoughts: [{ ...thought, outlinePointId: null }] }));
    else await editor.commit(current => ({ ...current, outline: after }), { kind: 'outline-point-placement',
      move: captureOutlinePointPlacement(opening, after, point.id, metadata.generation, 1, null)! });
    if (mode !== 'next save') await editor.edit({ ...editor.getState().checkpoint.draft, scratch });
    else await editor.commit(current => ({ ...current, scratch }), { kind: 'sermon-scratch-add' });
    h.silentRemote({ thoughts: [{ ...thought, isLocked: true }] });
    engine.setOnline(true);
    await engine.retry(); await settleEngine();
    if (mode === 'reopen') {
      editor.close({ flush: false }); await settleEngine();
      browser.dispose();
      browser = h.createBrowser();
      engine = browser.engine;
      engine.setOwner('owner');
      editor = await engine.openEditor(resource, browser.editorId(resource), { autoSaveOnResume: true });
      await settleEngine();
    }
    const state = editor.getState();
    expect(state.result).toMatchObject({ kind: 'refused', code: 'outline-point-locked' });
    const status = describeSync(state, editor.getObservation(), editor.getDelivery());
    await editor.acceptRemote(); await settleEngine();
    if (mode === 'reopen') {
      const sources = await engine.listRecoveryChoices(resource);
      const savedSketch = sources.find(({ record }) => sermonSketchRecovery(record)?.text === scratch[0].text);
      expect(savedSketch).toBeDefined();
      const record = savedSketch!.record;
      // No unrelated edit is offered as a sketch.
      const altered = { ...record.checkpoint.draft, title: 'A different title' };
      expect(sermonSketchRecovery({ ...record, checkpoint: { ...record.checkpoint, draft: altered } })).toBeUndefined();
      editor.close({ flush: false }); await settleEngine();
      editor = await engine.recoverEditor(resource, browser.editorId(resource), savedSketch!.id);
    }
    const retained = (await engine.listRecoveryChoices(resource, true)).map(copy => copy.record.checkpoint.draft?.scratch);
    expect([editor.getState().checkpoint.draft?.scratch, ...retained]).toContainEqual(scratch);
    expect(editor.getState().checkpoint.draft).toMatchObject({ outline: opening, thoughts: [{ ...thought, isLocked: true }] });
    expect(status).toMatchObject({ phase: 'refused', canAcceptRemote: true, canKeepLocal: false });
  } finally { browser.dispose(); }
});
