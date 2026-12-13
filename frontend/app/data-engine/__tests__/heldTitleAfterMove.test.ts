import { documentEngineHarness, settleEngine } from '../../../test-utils/documentEngineHarness';
import { heldTitleAfterPlacement } from '../heldOutlineTitle';
import { captureOutlinePointPlacement, readOutlinePointPlacementComparison } from '../outlinePointPlacement';
import { readSermonOutlineReview } from '../sermonOutlineReview';
import { planDataCommand } from '../serverRelations';
import { DataSession } from '../session';

import type { SessionCheckpoint } from '../session';
import type { DocumentData } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 'old-plan' };
const metadata = { protocol: 1 as const, generation: 'sermon-generation', revision: 1, deleted: false };
const one = { id: 'one', text: 'Opening picture' };
const two = { id: 'two', text: one.text };
const three = { id: 'three', text: 'The harvest' };
const four = { id: 'four', text: 'A conclusion' };
const opening = { introduction: [{ id: 'intro', text: 'Welcome' }], main: [one, two, three, four], conclusion: [] };
const moved = { ...opening, main: [two, one, three, four] };
const renamed = { ...one, text: 'Gentle answer on Thursday' };
const edited = { ...moved, main: [two, renamed, three, four] };

it.each([
  ['open', 'local', 'keep'], ['open', 'remote', 'keep'],
  ['reopen', 'local', 'keep'], ['reopen', 'remote', 'keep'], ['reopen', 'local', 'drop'],
  ['reopen', 'remote', 'renewed'], ['reopen', 'remote', 'replaced'], ['reopen', 'remote', 'offline'],
])('%s, %s position, title handling %s', async (mode, side, words) => {
  const value = { userId: 'owner', title: 'A growing seed', verse: 'Mark 4:26', date: '2026-12-12', thoughts: [], outline: opening, scratch: [] };
  const h = documentEngineHarness({ resource, value, metadata }, { apply: async (command, stored) =>
    (await planDataCommand(command, stored, { get: async () => stored, list: async () => [stored] })).result });
  let browser = h.createBrowser();
  try {
    let engine = browser.engine;
    engine.setOnline(false);
    engine.setOwner('owner');
    let editor = await engine.openEditor(resource, browser.editorId(resource), { autoSaveOnResume: true });
    await editor.commit(current => ({ ...current, outline: moved }), { kind: 'outline-point-placement',
      move: captureOutlinePointPlacement(opening, moved, one.id, metadata.generation, 1, null)! });
    const stored = { ...opening, main: side === 'local' ? [two, three, four, one] : [three, one, two, four] };
    h.silentRemote({ outline: stored });
    engine.setOnline(true);
    await engine.retry(); await settleEngine();
    const state = editor.getState();
    expect(state.result?.kind).toBe('conflict');
    expect(readOutlinePointPlacementComparison(state.checkpoint)?.pointId).toBe('one');
    // An older plan allowed a rename while the move was waiting for an answer.
    await editor.edit({ ...state.checkpoint.draft, outline: edited });
    await settleEngine();

    if (mode === 'reopen') {
      editor.close({ flush: false });
      await settleEngine();
      browser.dispose();
      browser = h.createBrowser();
      engine = browser.engine;
      engine.setOwner('owner');
      editor = await engine.openEditor(resource, browser.editorId(resource), { autoSaveOnResume: true });
      await settleEngine();
    }
    if (side === 'local') await editor.keepLocal();
    else await editor.acceptRemote();
    await engine.retry(); await settleEngine();
    const chosen = side === 'local' ? moved : stored;
    expect(h.server.value?.outline).toEqual(chosen);
    editor.close({ flush: false });
    await settleEngine();

    const choices = await engine.listRecoveryChoices(resource);
    expect(choices).toHaveLength(1);
    expect(readSermonOutlineReview(choices[0].record.checkpoint)?.heldTitle).toEqual({ mine: renamed.text, stored: one.text });
    const resumed = await engine.recoverEditor(resource, browser.editorId(resource), choices[0].id, { autoSaveOnResume: true });
    await settleEngine();
    const shown = resumed.getState().checkpoint;
    const titled = { ...chosen, main: chosen.main.map(point => point.id === one.id ? renamed : point) };
    expect(readSermonOutlineReview(shown)).toMatchObject({ mine: titled, stored: chosen, canKeep: true, requiresWholeChoice: false });
    expect(h.server.value?.outline).toEqual(chosen);
    if (words === 'renewed' || words === 'replaced' || words === 'offline') {
      if (words === 'renewed') h.silentRemote({ outline: { ...chosen, main: [two, three, four] } });
      if (words === 'replaced') jest.mocked(h.transport.read).mockResolvedValueOnce({
        ...h.server, metadata: { ...metadata, generation: 'replacement' },
      });
      if (words === 'offline') engine.setOnline(false);
      await expect(resumed.keepLocal(undefined, shown)).rejects.toMatchObject({
        code: words === 'renewed' ? 'decision-changed' : 'fresh-read-required',
      });
      expect(readSermonOutlineReview(resumed.getState().checkpoint)?.mine.main).toContainEqual(renamed);
      expect(h.server.value?.outline).toEqual(words === 'renewed' ? { ...chosen, main: [two, three, four] } : chosen);
      return;
    }
    if (words === 'keep') {
      await resumed.keepLocal(undefined, shown);
      await resumed.save();
    } else await resumed.acceptRemote(undefined, shown);
    await engine.retry(); await settleEngine();
    expect(h.server.value?.outline).toEqual(words === 'keep' ? titled : chosen);
    resumed.close({ flush: false }); await settleEngine();
    expect(await engine.listRecoveryChoices(resource)).toHaveLength(0);
  } finally { browser.dispose(); }
});

const move = captureOutlinePointPlacement(opening, moved, one.id, metadata.generation, 1, null)!;
const pending = { generation: 1, value: { outline: moved }, outlinePointPlacement: move };
const saved = { resource, value: { outline: opening }, metadata: { ...metadata, revision: 2 } };
const source: SessionCheckpoint = {
  confirmed: { resource, value: { outline: opening }, metadata }, draft: { outline: edited }, dirty: true, editGeneration: 2,
  remoteCandidate: saved, pending: { old: pending }, conflicts: [{ path: ['outline', 'id:one', 'position'],
    base: { exists: false }, mine: { exists: true, value: move.placement.destination }, theirs: { exists: false } }],
};

it.each<[string, { main: DocumentData[] }, number, string]>([
  ['missing', { main: [two, three, four] }, 3, metadata.generation],
  ['same id with different content', { main: [{ ...one, note: 'Another point' }, two] }, 3, metadata.generation],
  ['duplicate', { main: [one, two, one] }, 3, metadata.generation],
  ['moved under a parent', { main: [{ ...two, subPoints: [one] }] }, 3, metadata.generation],
  ['possible removal and recreation', opening, 4, metadata.generation],
])('leaves a copy-only title when the target is %s', (_, outline, revision, generation) => {
  const session = DataSession.restore(heldTitleAfterPlacement(source, pending)!);
  const latest = { ...saved, value: { outline: { ...opening, main: [...outline.main] } }, metadata: { ...metadata, generation, revision } };
  session.observe(latest, { source: 'server' });
  const copy = readSermonOutlineReview(session.checkpoint());
  expect(copy?.mine.main).toContainEqual(renamed);
  expect(copy?.canKeep).toBe(false);
  expect(() => session.chooseSermonOutlineReview('local')).toThrow();
  session.chooseSermonOutlineReview('remote');
  expect(session.checkpoint().draft).toEqual(latest.value);
});

it('does not fold other words or another movement into a single title decision', () => {
  expect(heldTitleAfterPlacement({ ...source, draft: { outline: edited, title: 'Other words' } }, pending)).toBeUndefined();
  const second = { ...edited, main: [renamed, two, three, four] };
  expect(heldTitleAfterPlacement({ ...source, draft: { outline: second } }, pending)).toBeUndefined();
});

it('does not turn a copy-only title back into an offered rename if the original point is recreated', () => {
  const without = { ...opening, main: [two, three, four] };
  const held = heldTitleAfterPlacement({ ...source, remoteCandidate: { ...saved, value: { outline: without } } }, pending);
  const session = DataSession.restore(held!);
  session.observe({ ...saved, metadata: { ...metadata, revision: 3 } }, { source: 'server' });
  expect(readSermonOutlineReview(session.checkpoint())?.canKeep).toBe(false);
});

it.each(['same', 'moved'])('offers a previously settled draft before startup can submit it (%s position)', async mode => {
  const stored = { ...opening, main: [two, three, four, one] };
  const oldDraft = { ...stored, main: [two, three, four, renamed] };
  const original = { userId: 'owner', title: 'A growing seed', thoughts: [], outline: stored, scratch: [] };
  const chosen = mode === 'moved' ? moved : stored;
  const titled = mode === 'moved' ? edited : oldDraft;
  const h = documentEngineHarness({ resource, metadata: { ...metadata, revision: mode === 'moved' ? 3 : 2 }, value: { ...original, outline: chosen } });
  const browser = h.createBrowser({ recoveryPresence: { held: async () => false, hold: () => () => undefined } });
  try {
    const { engine } = browser;
    const editorId = browser.editorId(resource);
    const checkpoint = { confirmed: { ...saved, value: original }, draft: { ...original, outline: oldDraft },
      dirty: true, editGeneration: 3, remoteCandidate: null, conflicts: [], pending: {} };
    await h.checkpoints.put({ owner: 'owner', editorId, autoSaveOnResume: true, completedCommits: ['old'],
      checkpoint, prepared: null, unfinalized: [] });
    engine.setOwner('owner');
    await engine.retry(); await settleEngine();
    expect(h.transport.send).not.toHaveBeenCalled();
    const [copy] = await engine.listRecoveryChoices(resource);
    expect(readSermonOutlineReview(copy.record.checkpoint)?.heldTitle?.mine).toBe(renamed.text);
    const resumed = await engine.recoverEditor(resource, browser.editorId(resource), copy.id, { autoSaveOnResume: true });
    const shown = resumed.getState().checkpoint;
    expect(readSermonOutlineReview(shown)?.mine).toEqual(titled);
    expect(h.server.value?.outline).toEqual(chosen);
    await resumed.keepLocal(undefined, shown);
    await resumed.save();
    await engine.retry(); await settleEngine();
    expect(h.server.value?.outline).toEqual(titled);
  } finally { browser.dispose(); }
});

it('still resumes an ordinary change to another field after a previous save', async () => {
  const value = { userId: 'owner', outline: opening, title: 'A growing seed', thoughts: [], scratch: [] };
  const snapshot = { resource, metadata, value };
  const h = documentEngineHarness(snapshot);
  const browser = h.createBrowser({ recoveryPresence: { held: async () => false, hold: () => () => undefined } });
  try {
    const draft = { ...value, title: 'A different sermon title' };
    const checkpoint = { confirmed: snapshot, draft, dirty: true, editGeneration: 3, remoteCandidate: null, conflicts: [], pending: {} };
    await h.checkpoints.put({ owner: 'owner', editorId: browser.editorId(resource), autoSaveOnResume: true, completedCommits: ['old'],
      checkpoint, prepared: null, unfinalized: [] });
    browser.engine.setOwner('owner');
    await browser.engine.retry(); await settleEngine();
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.server.value?.title).toBe(draft.title);
  } finally { browser.dispose(); }
});
