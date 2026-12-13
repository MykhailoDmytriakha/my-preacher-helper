import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';

import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { editorIdentity, protectSermonRecoveryEditor } from '@/data-engine/editorIdentity';
import { projectThoughtRemoval } from '@/data-engine/sermonThoughtRemovalRecovery';
import { DataSession } from '@/data-engine/session';
import { DataDocumentProvider, DataEngineProvider, PREACH_DATE_SELECTION, useDataForm } from '@/data-engine/react.client';

import { documentEngineHarness, settleEngine } from '../../../../../../../test-utils/documentEngineHarness';
import { useScratchDataDocument } from '../useScratchDataDocument';
import { SERMON_WORKSPACE_SLOT } from '../useSermonCoreDataDocument';

import type { ResourceSnapshot } from '@/data-engine/types';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'sermons', id: 's1' };
const old = { id: 'audio:earlier', text: 'Earlier words', createdAt: '2026-07-20T20:00:00Z' };
const added = { id: 'new', text: 'An independent thought', createdAt: '2026-12-12T15:00:00Z' };
const preparation = (text: string, readAndPrayedConfirmed = false) => ({
  spiritual: { readAndPrayedConfirmed }, mainIdea: { contextIdea: text },
});
const initial = {
  resource, metadata: { protocol: 1 as const, generation: 'g', revision: 1, deleted: false },
  value: {
    userId: 'owner', title: 'Sermon', verse: 'Mark 1:1', date: '2026-12-12', thoughts: [], planMode: 'manual',
    preparation: preparation('Opening'), scratch: [old]
  }
};

function mount(kind?: 'date' | 'thought' | 'tag') {
  return renderHook(() => {
    const sketch = useScratchDataDocument(resource.id);
    const form = useDataForm(resource, kind === 'date' ? 'preach-date:edit:first' : kind ? 'thought:thought' : 'prep-mainIdea-contextIdea',
      kind === 'date' ? PREACH_DATE_SELECTION : kind ? [['thoughts', { id: 'thought' }], ['structure'], ['thoughtsBySection']]
        : [['preparation', 'mainIdea', 'contextIdea']]);
    return { sketch, form };
  }, {
    wrapper: ({ children }) => (
      <DataEngineProvider>
        <DataDocumentProvider resource={resource} options={{ slot: SERMON_WORKSPACE_SLOT, readOnlyCopy: true }}>
          {children}
        </DataDocumentProvider>
      </DataEngineProvider>
    )
  });
}

async function open(seed: ResourceSnapshot = initial, kind?: 'date' | 'thought' | 'tag') {
  const device = documentEngineHarness(seed);
  jest.mocked(createBrowserDataEngine).mockImplementation(device.createBrowser);
  const page = mount(kind);
  const sketch = () => page.result.current.sketch;
  const form = () => page.result.current.form;
  await waitFor(() => expect(sketch().notes).toEqual([old]));
  const settle = () => act(async () => { await settleEngine(); await device.engine.retry(resource); await settleEngine(); });
  const add = async () => {
    const question = sketch().state!.checkpoint;
    const visible = sketch().notes;
    await act(async () => { await expect(sketch().addScratchNote(added)).resolves.toEqual(added); });
    await act(settleEngine);
    expect(sketch().state!.checkpoint).toEqual(question);
    expect(sketch().notes).toEqual([added, ...visible]);
    return question;
  };
  return { device, page, sketch, form, settle, add };
}

beforeEach(() => { process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons'; });
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

it.each(['local', 'stored'])('allows the %s answer to an open preparation field while a new note waits', async side => {
  const { device, form, settle, add, sketch } = await open();
  await waitFor(() => expect(form().recoveryReady).toBe(true));
  await act(async () => { await form().begin(); });
  device.silentRemote({ preparation: preparation('Phone') });
  await act(async () => { await form().save(v => ({ ...v, preparation: preparation('Laptop') })); });
  await settle();
  expect(sketch().status?.phase).toBe('conflict');
  await add();
  await act(async () => { if (side === 'local') await form().keepLocal(); else await form().acceptRemote(); });
  await settle();
  expect(device.server.value?.preparation).toEqual(preparation(side === 'local' ? 'Laptop' : 'Phone'));
  expect(device.server.value?.scratch).toEqual([added, old]);
});

it.each(['local', 'stored', 'refused'])('keeps the note through the %s plan mode answer', async side => {
  const { device, sketch, settle, add, page } = await open();
  device.silentRemote({ planText: { opening: 'Unrelated edit' } });
  const field = (value: string) => ({ exists: true, value });
  jest.mocked(device.transport.send).mockImplementationOnce(async ({ operationId }) => ({
    kind: 'conflict', operationId, snapshot: device.server,
    conflicts: [{ path: ['planMode'], base: field('manual'), mine: field('note'), theirs: field('manual') }],
  }));
  await act(async () => { await sketch().commit(draft => ({ ...draft, planMode: 'note' })); });
  await settle();
  expect(sketch().status?.phase).toBe('conflict');
  const question = await add();
  expect(device.transport.send).toHaveBeenCalledTimes(1);
  if (side === 'refused') jest.mocked(device.transport.send).mockImplementationOnce(async ({ operationId }) => ({ kind: 'refused', operationId, code: 'invalid-document' }));
  await act(async () => { if (side === 'stored') await sketch().acceptRemote(question); else await sketch().keepLocal(question); });
  await settle();
  if (side === 'refused') {
    expect(sketch().status?.phase).toBe('refused');
    expect(sketch().notes).toEqual([added, old]);
    expect(device.server.value?.scratch).toEqual([old]);
    await act(async () => { await sketch().acceptRemote(sketch().state!.checkpoint); });
    await settle();
  }
  expect(device.server.value?.planMode).toBe(side === 'local' ? 'note' : 'manual');
  expect(device.server.value?.scratch).toEqual([added, old]);
  page.unmount();
  const reopened = mount();
  await waitFor(() => expect(reopened.result.current.sketch.notes).toEqual([added, old]));
  await settle();
  expect(await device.engine.listRecoveryChoices(resource, true)).toEqual([]);
});

describe.each(['preparation', 'scratch removal', 'scratch words'])('restoring a private %s question', field => {
  it.each(['local', 'stored', 'reopen/local', 'reopen/stored', 'discard'])('adds a separate sketch before the %s choice', async answer => {
    const side = answer.replace('reopen/', '');
    const { device, sketch, add, settle, page } = await open();
    const check = field === 'preparation';
    const remove = field === 'scratch removal';
    const source = protectSermonRecoveryEditor(editorIdentity('previous', resource, 'sermon', 'source'),
      check ? 'sermon-preparation-check' : remove ? 'sermon-scratch-removal' : 'sermon-scratch-text');
    const changed = { ...old, text: 'Phone' };
    const mine = { ...old, text: 'Laptop' };
    const proof = check ? { unreadableScalarProof: ['readAndPrayedConfirmed' as const] }
      : remove ? { unreadableRowProofs: [{ field: 'scratchRemoval' as const, rowId: old.id, birth: old.createdAt, generation: 'g' }] }
        : {
          guardedScratchText: {
            sermonId: resource.id, generation: 'g', observedRevision: 1, pending: [], text: old.text,
            target: { kind: 'scratch' as const, id: old.id, createdAt: old.createdAt }
          }
        };
    const draft = { ...initial.value, ...(check ? { preparation: preparation('Opening', true) } : { scratch: remove ? [] : [mine] }) };
    await act(async () => { await device.remote(check ? { title: 'Phone heading' } : { scratch: [changed] }); });
    await device.checkpoints.put({
      owner: 'owner', editorId: source, autoSaveOnResume: false, prepared: null, unfinalized: [], checkpoint: {
        ...new DataSession(initial).checkpoint(), draft, dirty: true, editGeneration: 1, remoteCandidate: device.server, ...proof,
      }
    });
    const [copy] = await device.engine.listRecoveryChoices(resource, true);
    expect(copy).toBeDefined();
    let recovery!: Promise<void>;
    act(() => { recovery = sketch().recover(copy.id); });
    await act(async () => { await recovery; await settleEngine(); });
    await settle();
    expect(sketch().status?.phase).toBe('conflict');
    await add();
    let opened = page;
    const current = () => opened.result.current.sketch;
    if (answer !== side || side === 'discard') {
      page.unmount();
      if (side === 'discard') jest.mocked(createBrowserDataEngine).mockImplementation(() =>
        device.createBrowser({ recoveryPresence: { held: async () => false, hold: () => () => undefined } }));
      opened = mount();
      await act(settleEngine);
      await settle();
      expect(device.server.value?.scratch).toEqual(check ? [old] : [changed]);
      expect(current().notes).toEqual([added, ...(check ? [old] : [changed])]);
      const rest = await device.engine.listRecoveryChoices(resource);
      const other = rest.find(({ record }) => record.editorId !== current().scratchAdditions?.editorId)!;
      if (side === 'discard') {
        await act(async () => { await current().discardRecovery(other); });
        await settle();
        // Discarding a recovered copy may expose its still-independent source.
        const original = (await current().listRecoverable()).find(({ record }) => record.editorId === source);
        if (original) {
          expect(device.server.value?.scratch).toEqual(check ? [old] : [changed]);
          await act(async () => { await current().discardRecovery(original); });
          await settle();
        }
        expect(device.server.value?.scratch).toEqual([added, check ? old : changed]);
        return;
      }
      act(() => { recovery = current().recover(other.id); });
      await act(async () => { await recovery; await settleEngine(); });
      await settle();
    }
    expect(current().status?.phase).toBe('conflict');
    const question = current().state!.checkpoint;
    await act(async () => { if (side === 'local') await current().keepLocal(question); else await current().acceptRemote(question); });
    await settle();
    const expected = [added, ...(check ? [old] : side === 'stored' ? [changed] : remove ? [] : [mine])];
    expect(device.server.value?.scratch).toEqual(expected);
    if (check) expect(device.server.value?.preparation).toEqual(preparation('Opening', side === 'local'));
    opened.unmount();
    const reopened = mount();
    await waitFor(() => expect(reopened.result.current.sketch.notes).toEqual(expected));
    await settle();
    expect(await device.engine.listRecoveryChoices(resource, true)).toEqual([]);
  });
});

const waiting = JSON.stringify(['checkpoint','owner',editorIdentity('unsent',resource,'scratch-addition','g')]);

async function titleQuestion() {
  const setup = await open();
  const { device, sketch, settle } = setup;
  device.silentRemote({ title: 'Phone' });
  await act(async () => { await sketch().commit(current => ({ ...current, title: 'Laptop' })); });
  await settle();
  expect(sketch().status?.phase).toBe('conflict');
  return setup;
}

it('reopens the same question with its own typed and dictated notes before anyone answers', async () => {
  const { device, sketch, settle, page, add } = await titleQuestion();
  await add();
  await act(async () => {
    await sketch().addScratchNote(added);
    await sketch().addRecordedScratchNote('Voice', 'recording');
    await sketch().addRecordedScratchNote('Different retry transcript', 'recording');
  });
  const spoken = sketch().notes[0];
  expect(spoken).toMatchObject({ id: 'audio:recording', text: 'Voice' });
  expect((await device.engine.listRecoverable()).some(({record}) => JSON.stringify(record.checkpoint.draft?.scratch).includes('Voice'))).toBe(true);
  page.unmount();
  const next = mount();
  const current = () => next.result.current.sketch;
  await waitFor(() => expect(current().notes).toEqual([spoken, added, old]));
  await settle();
  expect(current().status?.phase).toBe('conflict');
  expect(device.transport.send).toHaveBeenCalledTimes(1);
  await act(async () => { await current().acceptRemote(current().state!.checkpoint); });
  await settle();
  expect(device.server.value).toMatchObject({ title: 'Phone', scratch: [spoken, added, old] });
  expect(device.storage.rows.has(waiting)).toBe(false);
  expect(device.transport.send).toHaveBeenCalledTimes(2);
});

it('keeps the add retryable after a local storage failure and waits for the transaction before accepting words', async () => {
  const { device, sketch } = await titleQuestion();
  device.storage.writeFailureFor = key => JSON.stringify(key) === waiting;
  await act(async () => { await expect(sketch().addScratchNote(added)).rejects.toThrow(); });
  expect(sketch().notes).toEqual([old]);
  expect(sketch().isScratchNoteCaptured(added)).toBe(false);
  device.storage.writeFailureFor = undefined;
  let held = false, accepted = false;
  device.storage.holdCompletionAfterCommit = (rows, mode) => {
    if (held || mode !== 'readwrite' || !rows.has(waiting)) return false;
    held = true;
    return true;
  };
  let attempt!: Promise<void>;
  await act(async () => { attempt = sketch().addScratchNote(added).then(() => { accepted = true; }); await settleEngine(); });
  try {
    expect(held).toBe(true);
    expect(accepted).toBe(false);
  } finally {
    await act(async () => { device.storage.finishCompletion(); await attempt; });
  }
  expect(accepted).toBe(true);
  expect(sketch().notes).toEqual([added, old]);
});

it('only delivers the additions for this account, sermon and generation', async () => {
  const { device, sketch, settle, add } = await titleQuestion();
  const unrelated = [['other', 's1', 'g'], ['owner', 'another', 'g'], ['owner', 's1', 'earlier']];
  const privateNote = { ...added, id: 'other', text: 'Unrelated words' };
  const records = await Promise.all(unrelated.map(async ([owner, id, generation]) => {
    const basis = { ...initial, resource: { ...resource, id }, metadata: { ...initial.metadata, generation },
      value: { ...initial.value, userId: owner } };
    const editorId = editorIdentity('unsent', basis.resource, 'scratch-addition', generation);
    const session = new DataSession(basis);
    session.edit({ ...basis.value, scratch: [privateNote, old] });
    await device.checkpoints.create({ owner, editorId, checkpoint: session.checkpoint(), prepared: null, unfinalized: [], autoSaveOnResume: true });
    return [owner, editorId] as const;
  }));
  const question = await add();
  await act(async () => { await sketch().acceptRemote(question); });
  await settle();
  expect(device.server.value?.scratch).toEqual([added, old]);
  expect(device.storage.rows.has(waiting)).toBe(false);
  for (const [owner, editorId] of records) expect((await device.checkpoints.read(owner, editorId))?.checkpoint.draft?.scratch).toEqual([privateNote, old]);
});

it('transfers the note to the offline journal on the stored choice and delivers it once after a restart', async () => {
  const { device, sketch, page, add, settle } = await titleQuestion();
  const question = await add();
  await act(async () => { device.engine.setOnline(false); await settleEngine(); });
  await act(async () => { await sketch().acceptRemote(question); await settleEngine(); });
  expect(device.server.value?.scratch).toEqual([old]);
  expect(sketch().notes).toEqual([added, old]);
  expect(device.storage.rows.has(waiting)).toBe(false);
  expect(await device.engine.listPending()).toMatchObject([{ state: 'queued', command: { kind: 'update', changes: [{ path: ['scratch'] }] } }]);
  page.unmount();
  const next = mount();
  await waitFor(() => expect(next.result.current.sketch.notes).toEqual([added, old]));
  await settle();
  expect(device.server.value?.scratch).toEqual([added, old]);
  expect(device.transport.send).toHaveBeenCalledTimes(2);
});

it('retains the local note if queueing fails and the panel retries', async () => {
  const { device, sketch, add } = await titleQuestion();
  const question = await add();
  device.storage.writeFailureFor = (key, value) => JSON.stringify(key) === waiting && value === undefined;
  await act(async () => { await sketch().acceptRemote(question); await settleEngine(); });
  await act(settleEngine);
  expect(device.storage.rows.get(waiting)).toMatchObject({checkpoint: {draft: {scratch: [added, old]}}});
  expect(device.server.value?.scratch).toEqual([old]);
  expect(sketch().notes).toEqual([added, old]);
  device.storage.writeFailureFor = undefined;
  await act(async () => {
    await sketch().retryScratchAdditions?.();
    await settleEngine();
  });
  await act(settleEngine);
  expect(device.server.value?.scratch).toEqual([added, old]);
  expect(device.storage.rows.has(waiting)).toBe(false);
  expect(device.transport.send).toHaveBeenCalledTimes(2);
  expect(sketch().retryScratchAdditions).toBeUndefined();
  await act(async () => { await sketch().deleteScratchNote(added.id); await settleEngine(); });
  expect(sketch().notes).toEqual([old]);
});

it('never stages the same recording or a conflicting copy of a previously accepted note again', async () => {
  const { device, sketch, settle } = await titleQuestion();
  await act(async () => {
    await expect(sketch().addRecordedScratchNote('Retry transcript', 'earlier')).resolves.toEqual(old);
    await expect(sketch().addScratchNote(old)).resolves.toEqual(old);
    await expect(sketch().addScratchNote({ ...old, text: 'Stale retry' })).rejects.toMatchObject({ code: 'decision-changed' });
  });
  expect(device.storage.rows.has(waiting)).toBe(false);
  await act(async () => { await sketch().acceptRemote(sketch().state!.checkpoint); });
  await settle();
  expect(device.server.value?.scratch).toEqual([old]);
  expect(device.transport.send).toHaveBeenCalledTimes(1);
});

it('does not show a removable note with no backing copy after choosing the laptop version offline', async () => {
  const { device, sketch, add, settle } = await titleQuestion();
  const question = await add();
  await act(async () => { device.engine.setOnline(false); await settleEngine(); });
  await act(async () => { await sketch().keepLocal(question); await settleEngine(); });
  await act(settleEngine);
  expect(sketch().notes).toEqual([added, old]);
  await waitFor(() => expect(sketch().status?.phase).toBe('queued'), { timeout: 2500 });
  await act(async () => { await sketch().deleteScratchNote(added.id); await settleEngine(); });
  expect(sketch().notes).toEqual([old]);
  await act(async () => { device.engine.setOnline(true); await settleEngine(); });
  await settle();
  expect(device.server.value?.scratch).toEqual([old]);
});

it('leaves an ordinary recoverable draft containing only new words if the sermon disappears while the page is closed', async () => {
  const { device, page, add } = await titleQuestion();
  await add();
  const recoverable = async () => {
    const records = (await device.engine.listRecoverable()).filter(({ record }) =>
      JSON.stringify(record.checkpoint.draft?.scratch).includes(added.text));
    expect(records).toHaveLength(1);
    const { draft, confirmed } = records[0].record.checkpoint;
    expect(draft).toEqual({ ...confirmed.value, scratch: [added, old] });
    expect(draft?.title).not.toBe('Laptop');
  };
  await recoverable();
  page.unmount();
  await act(settleEngine);
  device.silentRemoteDelete();
  const next = mount();
  await act(settleEngine);
  await act(async () => { await device.refreshObservedResource(); });
  await recoverable();
  expect(device.server.value).toBeNull();
  expect(device.transport.send).toHaveBeenCalledTimes(1);
  next.unmount();
});

it('keeps the exact last typed words across a reopen and one answer without reviving the rejected heading', async () => {
  const { device, sketch, page, add, settle } = await titleQuestion();
  const checkpoint = await add();
  const capture = sketch().captureScratchText(added);
  const revised = { ...added, text: 'Finished on the laptop' };
  await act(async () => { await capture(revised.text); });
  await act(async () => { await expect(capture('Stale input')).rejects.toMatchObject({ code: 'decision-changed' }); });
  expect(sketch().notes).toEqual([revised, old]);
  expect(sketch().state!.checkpoint).toEqual(checkpoint);
  page.unmount();
  const next = mount();
  const current = () => next.result.current.sketch;
  await waitFor(() => expect(current().notes).toEqual([revised, old]));
  await settle();
  expect(current().status?.phase).toBe('conflict');
  await act(async () => { await current().updateScratchNote(added.id, { text: 'Newer still' }); });
  await act(async () => { await current().acceptRemote(current().state!.checkpoint); });
  await settle();
  expect(device.server.value).toMatchObject({ title: 'Phone', scratch: [{ ...added, text: 'Newer still' }, old] });
  expect(device.transport.send).toHaveBeenCalledTimes(2);
  expect(await device.engine.listRecoveryChoices(resource)).toEqual([]);
});

it('undoes removal during review and keeps that single copy after answering', async () => {
  const { device, sketch, settle, add } = await titleQuestion();
  const question = await add();
  const restore = sketch().restoreScratchNote;
  await act(async () => { await sketch().deleteScratchNote(added.id); });
  expect(sketch().notes).toEqual([old]);
  expect(device.storage.rows.has(waiting)).toBe(false);
  await act(async () => { await restore(added); await settleEngine(); });
  expect(sketch().notes).toEqual([added, old]);
  await act(async () => { await sketch().keepLocal(question); });
  await settle();
  await waitFor(() => expect(device.server.value?.scratch).toEqual([added, old]), { timeout: 3000 });
});

it('rechecks the draft version in the journal transaction before consuming a note edited in the meantime', async () => {
  const { device, sketch, settle, add } = await titleQuestion();
  const question = await add();
  const source = sketch().scratchAdditions!;
  const stale = await source.capture();
  const revised = { ...added, text: 'Words written before the handoff' };
  await act(async () => { await sketch().updateScratchNote(added.id, { text: revised.text }); });
  jest.spyOn(source, 'capture').mockResolvedValueOnce(stale);
  await act(async () => { await sketch().acceptRemote(question); });
  await settle();
  expect(device.server.value?.scratch).toEqual([old]);
  expect(sketch().notes).toEqual([revised, old]);
  expect(sketch().retryScratchAdditions).toBeDefined();
  await act(async () => { await sketch().retryScratchAdditions!(); });
  await settle();
  expect(device.server.value?.scratch).toEqual([revised, old]);
  expect(device.transport.send).toHaveBeenCalledTimes(2);
});

it('does not reread the new-note draft while typing in a different form', async () => {
  const { sketch, form } = await open();
  await waitFor(() => expect(form().recoveryReady).toBe(true));
  const probe = jest.spyOn(sketch().scratchAdditions!, 'list');
  await act(async () => { await form().begin(); });
  for (const text of ['N', 'Ne', 'New']) {
    await act(async () => { await form().update(v => ({ ...v, preparation: preparation(text) })); });
  }
  expect(probe).not.toHaveBeenCalled();
});

it('rejects an earlier move handler before the old card can change either side of a comparison', async () => {
  const { device, sketch, form, settle, add } = await open();
  const move = sketch().placeScratchNotes;
  const collect = sketch().createPointWithScratch;
  await waitFor(() => expect(form().recoveryReady).toBe(true));
  await act(async () => { await form().begin(); });
  device.silentRemote({ preparation: preparation('Phone') });
  await act(async () => { await form().save(v => ({ ...v, preparation: preparation('Laptop') })); });
  await settle();
  expect(sketch().status?.phase).toBe('conflict');
  const question = await add();
  const intro = { section: 'introduction' as const, pointId: null, subPointId: null };
  await act(async () => {
    await expect(move([old.id], intro)).rejects.toMatchObject({ code: 'resolve-version-first' });
    await expect(collect('introduction', 'An idea', [old.id], 'p1')).rejects.toMatchObject({ code: 'resolve-version-first' });
  });
  expect(sketch().state!.checkpoint).toEqual(question);
  expect(sketch().notes).toEqual([added, old]);
  expect(device.transport.send).toHaveBeenCalledTimes(1);
  await act(async () => { await form().acceptRemote(); });
  await settle();
  expect(device.server.value?.scratch).toEqual([added, old]);
  await act(async () => { await sketch().placeScratchNotes([old.id], intro); });
  await settle();
  expect(device.server.value?.scratch).toContainEqual(expect.objectContaining({ id: old.id, section: 'introduction' }));
  expect(device.server.value?.preparation).toEqual(preparation('Phone'));
});

it.each(['local', 'stored'])('keeps outline buttons out of the pending %s answer even for an old handler', async answer => {
  const outline = { introduction: [], main: [{ id: 'p1', text: 'Point', subPoints: [{ id: 's1', text: 'Child', position: 1 }] }], conclusion: [] };
  const device = documentEngineHarness({ ...initial, value: { ...initial.value, outline } });
  jest.mocked(createBrowserDataEngine).mockImplementation(device.createBrowser);
  const page = mount();
  const form = () => page.result.current.form;
  const sketch = () => page.result.current.sketch;
  await waitFor(() => expect(form().recoveryReady).toBe(true));
  const previous = sketch();
  await act(async () => { await form().begin(); });
  device.silentRemote({ preparation: preparation('Phone') });
  await act(async () => { await form().save(v => ({ ...v, preparation: preparation('Laptop') })); });
  await act(settleEngine);
  expect(sketch().status?.phase).toBe('conflict');
  const before = sketch().state!.checkpoint;
  await act(async () => {
    expect(previous.addOutlinePoint('introduction', 'New point')).toBe(false);
    expect(previous.addOutlineSubPoint('p1', 'Another child')).toBe(false);
    expect(previous.renameOutlineTitle({ kind: 'point', id: 'p1' }, 'Changed')).toBe(false);
    expect(previous.renameOutlineTitle({ kind: 'subpoint', id: 's1' }, 'Changed child')).toBe(false);
    await previous.removeOutlineSubPoint('s1');
    await previous.removeOutlinePoint('p1');
    await settleEngine();
  });
  expect(sketch().state!.checkpoint).toEqual(before);
  await act(async () => { if (answer === 'stored') await form().acceptRemote(); else await form().keepLocal(); });
  await act(settleEngine);
  expect(device.server.value?.preparation).toEqual(preparation(answer === 'stored' ? 'Phone' : 'Laptop'));
  expect(device.server.value?.outline).toEqual(outline);
  await act(async () => {
    sketch().addOutlinePoint('introduction', 'New point');
    await settleEngine();
  });
  expect(sketch().outline?.introduction).toEqual([expect.objectContaining({ text: 'New point' })]);
});

it('does not stage a point if a form question reaches the engine just before Enter', async () => {
  const { device, form, settle, sketch } = await open();
  await waitFor(() => expect(form().recoveryReady).toBe(true));
  await act(async () => { await form().begin(); });
  device.silentRemote({ preparation: preparation('Phone') });
  const enter = sketch().addOutlinePoint;
  let admitted: unknown;
  await act(async () => {
    await form().save(value => ({ ...value, preparation: preparation('Laptop') }));
    await settleEngine();
    await device.engine.retry(resource);
    await settleEngine();
    admitted = enter('main', 'Keep this title');
  });
  expect(sketch().status?.phase).toBe('conflict');
  expect(sketch().outline).toBeUndefined();
  expect(admitted).toBe(false);
  await act(async () => { await form().acceptRemote(); });
  await settle();
  expect(device.server.value?.preparation).toEqual(preparation('Phone'));
  await act(async () => { expect(sketch().addOutlinePoint('main', 'Keep this title')).toBe(true); });
  expect(sketch().outline?.main.map(point => point.text)).toEqual(['Keep this title']);
});

const thought = { id: 'thought', date: old.createdAt, text: 'Earlier thought', tags: ['Earlier'], isLocked: false };
const structure = { introduction: [thought.id], main: [], conclusion: [], ambiguous: [] };
const church = (name: string) => ({ id: name, name, city: 'City' });
const sermon = { ...initial, value: { ...initial.value, thoughts: [thought], structure, thoughtsBySection: structure, church: church('Opening') } };

describe.each(['church', 'thought-lock', 'thought-removal', 'preparation-check'] as const)('adding a sketch to a recovered %s decision', kind => {
  it.each(kind === 'preparation-check' ? ['refused'] : ['local', 'stored'])('completes the %s answer and reopens without a detached copy', async side => {
    const setup = await open(sermon);
    const { device, sketch, settle } = setup;
    const source = protectSermonRecoveryEditor(editorIdentity('previous', resource, 'sermon', 'source'), `sermon-${kind}`);
    const changed = { ...thought, text: 'Phone' };
    const row = { rowId: thought.id, birth: thought.date, generation: 'g' };
    const held = {
      'preparation-check': { unreadableScalarProof: ['readAndPrayedConfirmed' as const],
        draft: { ...sermon.value, preparation: preparation('Opening', true) } },
      church: { unreadableScalarProof: ['church' as const], draft: { ...sermon.value, church: church('Laptop') } },
      'thought-lock': { unreadableRowProofs: [{ ...row, field: 'thoughtLockDrafts' as const }],
        draft: { ...sermon.value, thoughts: [{ ...thought, isLocked: true }] } },
      'thought-removal': { unreadableRowProofs: [{ ...row, field: 'thoughtRemoval' as const }],
        draft: projectThoughtRemoval(sermon.value, thought.id) },
    }[kind];
    await act(async () => { await device.remote({ thoughts: [changed], church: church('Phone') }); });
    await device.checkpoints.put({ owner: 'owner', editorId: source, autoSaveOnResume: false, prepared: null, unfinalized: [],
      checkpoint: { ...new DataSession(sermon).checkpoint(), ...held, dirty: true, editGeneration: 1, remoteCandidate: device.server } });
    const [copy] = await device.engine.listRecoveryChoices(resource, true);
    let recovery!: Promise<void>;
    act(() => { recovery = sketch().recover(copy.id); });
    await act(async () => { await recovery; await settleEngine(); });
    await settle();
    await answerWithSketch(setup, side);
    expect(device.server.value?.preparation).toEqual(preparation('Opening'));
    const removed = side === 'local' && kind === 'thought-removal';
    const expected = { ...changed, isLocked: side === 'local' && kind === 'thought-lock' };
    expect(device.server.value?.thoughts).toEqual(removed ? [] : [expected]);
    expect(device.server.value?.structure).toEqual(removed ? { ...structure, introduction: [] } : structure);
    expect(device.server.value?.church).toEqual(church(side === 'local' && kind === 'church' ? 'Laptop' : 'Phone'));
  });
});

const date = { id: 'first', date: '2026-12-13', createdAt: old.createdAt, status: 'planned', church: church('Opening'), notes: 'Keep this note' };
const rowSermon = { ...sermon, value: { ...sermon.value, preachDates: [date], isPreached: false } };

it.each([
  ['date', 'local', 'form'], ['date', 'stored', 'form'], ['date', 'refused', 'form'], ['date', 'refused', 'page'],
  ['tag', 'local', 'form'], ['tag', 'stored', 'form'],
  ['thought', 'local', 'page'], ['thought', 'stored', 'page'], ['thought', 'local', 'form'], ['thought', 'stored', 'form'],
] as const)('keeps the sketch after the %s decision (%s via the %s)', async (field, side, via) => {
  const setup = await open(rowSermon, field);
  const { device, settle, form } = setup;
  const isDate = field === 'date';
  await waitFor(() => expect(form().recoveryReady).toBe(true));
  await act(async () => { await form().begin(); });
  const phone = { ...thought, ...(field === 'thought' && { text: 'Phone' }) };
  const local = { ...thought, ...(field === 'thought' ? { text: 'Laptop' } : { tags: [] }) };
  const remote = { ...date, date: '2026-12-27' };
  const mine = { ...date, date: '2026-12-20' };
  device.silentRemote(isDate ? { preachDates: [remote] } : { thoughts: [phone], title: 'New heading' });
  if (field === 'tag') jest.mocked(device.transport.send).mockImplementationOnce(async ({ operationId }) => ({
    kind: 'conflict', operationId, snapshot: device.server, conflicts: [{
      path: ['thoughts', 'id:thought', 'tags', 'string:Earlier'], base: { exists: true, value: true },
      mine: { exists: true, value: false }, theirs: { exists: true, value: true },
    }],
  }));
  await act(async () => {
    const action = isDate ? { preachDateId: date.id } : form().captureDocumentMetadataAction({ thoughtTagId: thought.id, thoughtTextId: thought.id });
    await form().save(current => ({ ...current, ...(isDate ? { preachDates: [mine] } : { thoughts: [local] }) }), action);
    await settleEngine();
  });
  await settle();
  await answerWithSketch(setup, side, via);
  expect(device.server.value?.preachDates).toEqual([isDate ? side === 'local' ? mine : remote : date]);
  expect(device.server.value?.thoughts).toEqual([isDate ? thought : side === 'local' ? local : phone]);
});

async function answerWithSketch({ device, sketch, settle, form, add, page }: Awaited<ReturnType<typeof open>>, side: string, via = 'page') {
  expect(sketch().status?.phase).toBe('conflict');
  const question = await add();
  if (via === 'form') {
    // The modal closes on Save. Reopen it to make this choice through the form.
    await act(async () => { await form().begin(); });
    await settle();
    expect(form().active).toBe(true);
    expect(form().status?.phase).toBe('conflict');
  }
  if (side === 'refused') jest.mocked(device.transport.send).mockImplementationOnce(async ({ operationId }) =>
    ({ kind: 'refused', operationId, code: 'invalid-document' }));
  await act(async () => {
    if (via === 'page') {
      if (side === 'stored') await sketch().acceptRemote(question); else await sketch().keepLocal(question);
    } else if (side === 'stored') await form().acceptRemote();
    else await form().keepLocal(undefined, form().captureDocumentMetadataAction());
  });
  await settle();
  if (side === 'refused') {
    await waitFor(() => expect(sketch().status?.phase).toBe('refused'));
    expect(sketch().notes).toEqual([added, old]);
    expect(device.server.value?.scratch).toEqual([old]);
    await act(async () => { await sketch().acceptRemote(sketch().state!.checkpoint); });
    await settle();
  }
  await waitFor(() => expect(device.server.value?.scratch).toEqual([added, old]));
  page.unmount();
  const reopened = mount();
  await waitFor(() => expect(reopened.result.current.sketch.notes).toEqual([added, old]));
  await settle();
  expect(await device.engine.listRecoveryChoices(resource, true)).toEqual([]);
}
