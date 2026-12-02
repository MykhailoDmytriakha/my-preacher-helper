import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { createIndexedDbManualScopes } from '../manualScopes.client';

import type { CommitRequest } from '../commits';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'studyNotes', id: 'note' };
const snapshot = { resource, value: { userId: 'owner', title: 'Opening title', content: 'Kept words', tags: [], scriptureRefs: [], isDraft: false,
  createdAt: '2026-10-18', updatedAt: '2026-10-18' }, metadata: { protocol: 1 as const, generation: 'g1', revision: 1, deleted: false } };

it.each(['manual form', 'editor manual restore', 'collection watcher'] as const)
  ('keeps an accepted collection row settled after an older %s read finishes', async mode => {
  const h = documentEngineHarness(snapshot);
  const manualScopes = createIndexedDbManualScopes();
  const browser = h.createBrowser({ withCollections: true, manualScopes });
  const engine = browser.engine;
  engine.setOnline(false); engine.setOwner('owner');
  const originalList = h.commits.list.bind(h.commits);
  const originalManualList = manualScopes.list.bind(manualScopes);
  const restoringEditorId = mode === 'editor manual restore' ? browser.editorId(resource) : null;
  let release!: () => void;
  let opening: Promise<unknown> | undefined;
  let stop: (() => void) | undefined;
  try {
    if (restoringEditorId) {
      const previous = await engine.openEditor(resource, restoringEditorId);
      const linked = previous.form('content', [['content']]);
      await linked.begin();
      await linked.update(value => ({ ...value, content: 'Unsent linked words' }));
      previous.dispose();
      await engine.retry();
      const scopes = await originalManualList('owner', resource);
      expect(scopes).toEqual(expect.arrayContaining([expect.objectContaining({ parentEditorId: restoringEditorId })]));
    }
    const editor = await engine.openEditor(resource, browser.editorId(resource));
    await editor.commit(value => ({ ...value, title: 'Accepted title' }));
    await settleEngine();
    expect((await engine.peekCollectionCached('studyNotes')).documents?.[0]).toMatchObject({ pending: true, value: { title: 'Accepted title' } });
    const queued = await originalList('owner');
    expect(['queued', 'prepared']).toContain(queued[0].state);
    const held = new Promise<CommitRequest[]>(resolve => { release = () => resolve(queued); });
    let readyToHold = !restoringEditorId;
    let heldRead = false;
    const holdThisRead = () => {
      if (!readyToHold || heldRead) return false;
      heldRead = true;
      return true;
    };
    if (restoringEditorId) {
      jest.spyOn(manualScopes, 'list').mockImplementation(async (owner, forResource) => {
        const scopes = await originalManualList(owner, forResource);
        // This is the only queue reread paired with the restored editor's own form.
        if (scopes.some(scope => scope.parentEditorId === restoringEditorId)) readyToHold = true;
        return scopes;
      });
    }
    if (mode !== 'editor manual restore') {
      const scoped = h.commits.listForCollection!.bind(h.commits);
      jest.spyOn(h.commits, 'listForCollection').mockImplementation((owner, collection) => holdThisRead() ? held : scoped(owner, collection));
    } else jest.spyOn(h.commits, 'list').mockImplementation(owner => holdThisRead() ? held : originalList(owner));
    const form = editor.form('content', [['content']]);
    if (restoringEditorId) opening = engine.openEditor(resource, restoringEditorId);
    else if (mode === 'manual form') opening = form.begin();
    else { stop = engine.watchCollection('studyNotes', () => undefined); opening = Promise.resolve(); }
    void opening.catch(() => undefined);
    await settleEngine();
    expect(heldRead).toBe(true);
    engine.setOnline(true); await engine.retry(); await settleEngine();
    expect(h.server.value?.title).toBe('Accepted title');
    expect((await engine.peekCollectionCached('studyNotes')).documents?.[0]).toMatchObject({ pending: false, value: { title: 'Accepted title' } });
    release(); await opening;
    if (mode === 'manual form') expect(form.getState()?.value.content).toBe('Kept words');
    if (restoringEditorId) {
      const linked = (await originalManualList('owner', resource)).find(scope => scope.parentEditorId === restoringEditorId);
      expect(linked?.record.stage[0]).toEqual({ exists: true, value: 'Unsent linked words' });
    }
    expect((await engine.peekCollectionCached('studyNotes')).documents?.[0]).toMatchObject({ pending: false, value: { title: 'Accepted title' } });
    expect(h.server.value?.title).toBe('Accepted title');
    engine.setOnline(false);
    await editor.commit(value => ({ ...value, content: 'Later unsent words' }));
    await settleEngine();
    expect((await engine.peekCollectionCached('studyNotes')).documents?.[0]).toMatchObject({ pending: true, value: { content: 'Later unsent words' } });
    expect(h.server.value?.content).toBe('Kept words');
    engine.setOnline(true); await engine.retry(); await settleEngine();
    expect((await engine.peekCollectionCached('studyNotes')).documents?.[0]).toMatchObject({ pending: false, value: { content: 'Later unsent words' } });
  } finally { release?.(); await opening?.catch(() => undefined); stop?.(); browser.dispose(); }
});


it('rejects an old owner form load before it can repopulate the next owner map', async () => {
  const h = documentEngineHarness(snapshot), browser = h.createBrowser({ withCollections: true });
  const engine = browser.engine;
  engine.setOnline(false); engine.setOwner('owner');
  let release!: () => void;
  let opening: Promise<void> | undefined;
  try {
    const editor = await engine.openEditor(resource, browser.editorId(resource));
    await editor.commit(value => ({ ...value, title: 'Original owner words' }));
    await settleEngine();
    const originalList = h.commits.list.bind(h.commits), records = await originalList('owner');
    const held = new Promise<CommitRequest[]>(resolve => { release = () => resolve(records); });
    const scoped = jest.spyOn(h.commits, 'listForCollection').mockImplementationOnce(() => held);
    opening = editor.form('content', [['content']]).begin();
    void opening.catch(() => undefined);
    await settleEngine();
    expect(scoped).toHaveBeenCalledWith('owner', 'studyNotes');
    engine.setOwner('next-owner');
    release();
    await expect(opening).rejects.toThrow('Account changed');
    expect((await engine.peekCollectionCached('studyNotes')).documents).toEqual([]);
    expect((await originalList('owner'))[0].value?.title).toBe('Original owner words');
    expect(h.transport.send).not.toHaveBeenCalled();
  } finally { release?.(); await opening?.catch(() => undefined); browser.dispose(); }
});
