import { request as storedRequest } from '@test-utils/checkpointFixtures';

import { DataEngine } from '../engine';
import { createMemoryCommitStore } from '../commits';
import { ResourceObserver } from '../observer';
import { recoveryCheckpointId, selectRecoverableCheckpoints } from '../recovery.client';
import { DataEngineRuntime } from '../runtime';
import { DataSession } from '../session';

import type { CheckpointRecoveryStore, EditorRecord } from '../controller';
import type { EngineTransport, ResourceSnapshot } from '../types';

const resource = { collection: 'studyNotes', id: 'note' };
const snapshot: ResourceSnapshot = { resource, value: { userId: 'owner', content: 'base' }, metadata: { protocol: 1, generation: 'gen', revision: 1, deleted: false } };
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const tick = async () => { for (let index = 0; index < 50; index += 1) await Promise.resolve(); };
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
function setup(creating = false, opening = snapshot) {
  const { resource } = opening;
  const session = new DataSession(creating ? { resource, value: null, metadata: null } : opening);
  session.edit(creating ? { content: 'new' } : { userId: 'owner', content: 'mine' });
  const source: EditorRecord = { owner: 'owner', editorId: 'previous-tab', checkpoint: session.checkpoint(), prepared: null, unfinalized: [] };
  const records = new Map([[recoveryCheckpointId('owner', source.editorId), clone(source)]]);
  const store: CheckpointRecoveryStore = {
    read: jest.fn(async (owner, id) => { const value = records.get(recoveryCheckpointId(owner, id)); return value && clone(value); }),
    put: jest.fn(async record => { records.set(recoveryCheckpointId(record.owner, record.editorId), clone(record)); }),
    create: jest.fn(async record => {
      const key = recoveryCheckpointId(record.owner, record.editorId);
      if (records.has(key)) throw new Error('Recovery target already exists');
      records.set(key, clone(record));
    }),
    listRecoverable: jest.fn(async (owner, ref) => selectRecoverableCheckpoints([...records], owner, ref)),
  };
  const transport: EngineTransport = { read: jest.fn(async () => opening), send: jest.fn() };
  const runtime = new DataEngineRuntime({ transport, journal: { list: async () => [], put: async () => undefined, remove: async () => undefined } });
  const sourceAdapter = { listen: jest.fn(() => jest.fn()) };
  const observer = new ResourceObserver({ transport, source: sourceAdapter });
  const commits = createMemoryCommitStore();
  const engine = new DataEngine({ runtime, observer, transport, checkpoints: store, commits,
    snapshots: { read: async () => opening, put: async () => undefined }, operationId: () => 'new-operation' });
  engine.setOnline(false); engine.setOwner('owner');
  return { engine, store, records, source, sourceAdapter, commits, transport };
}

describe('DataEngine explicit recovery', () => {
  it('keeps an unchosen editor alternative independently of the open draft and the delivery queue', async () => {
    const s = setup();
    try {
      s.records.clear();
      const editor = await s.engine.openEditor(resource, 'ordinary');
      await editor.edit({ ...snapshot.value, userId: 'owner', title: 'Another local edit' });
      const alternative = await editor.holdDraftAlternative?.(confirmed => ({ ...confirmed, content: 'Confirmed keyboard text' }));
      expect(editor.getState().checkpoint.draft).toMatchObject({ content: 'base', title: 'Another local edit' });
      expect(await s.commits.list('owner')).toEqual([]);
      const copies = await s.engine.listRecoverable(resource);
      expect(copies.map(copy => copy.record.checkpoint.draft)).toEqual([{ userId: 'owner', content: 'Confirmed keyboard text' }]);
      expect(alternative?.id).toBe(copies[0].id);
      editor.close({ flush: false });
      const reopened = await s.engine.recoverEditor(resource, 'restored-alternative', copies[0].id);
      expect(reopened.getState().checkpoint.draft).toEqual({ userId: 'owner', content: 'Confirmed keyboard text' });
      expect(await s.commits.list('owner')).toEqual([]);
      reopened.dispose();
    } finally { s.engine.dispose(); }
  });

  it('proves the exact selected field reached a durable checkpoint before it can retire the alternative', async () => {
    const s = setup();
    try {
      s.records.clear();
      const editor = await s.engine.openEditor(resource, 'ordinary');
      const alternative = await editor.holdDraftAlternative(confirmed => ({ ...confirmed, content: 'Confirmed keyboard text' }));
      expect(alternative).not.toBeNull();
      jest.mocked(s.store.put).mockResolvedValueOnce(undefined);
      await editor.edit({ ...snapshot.value, userId: 'owner', content: 'Confirmed keyboard text' });
      expect(editor.getState().checkpoint.draft?.content).toBe('Confirmed keyboard text');
      expect(await alternative?.isStaged?.()).toBe(false);
      await editor.edit({ ...snapshot.value, userId: 'owner', content: 'Different input' });
      expect(await alternative?.isStaged?.()).toBe(false);
      await editor.edit({ ...snapshot.value, userId: 'owner', content: 'Confirmed keyboard text', title: 'Independent edit' });
      expect(await alternative?.isStaged?.()).toBe(true);
    } finally { s.engine.dispose(); }
  });

  it('does not read queued Saves when there is no saved editor to recover', async () => {
    const s = setup();
    try {
      s.records.clear();
      await tick();
      const list = jest.spyOn(s.commits, 'list');
      await expect(s.engine.listRecoverable(resource)).resolves.toEqual([]);
      expect(list).not.toHaveBeenCalled();
    } finally { s.engine.dispose(); }
  });

  it('reads each unrelated request address at most once while projecting several closed drafts', async () => {
    const s = setup();
    try {
      await tick();
      const second = { ...snapshot, resource: { ...resource, id: 'another-note' } };
      for (let index = 0; index < 8; index += 1) {
        const opening = index % 2 === 0 ? snapshot : second;
        const session = new DataSession(opening);
        session.edit({ userId: 'owner', content: 'Private draft ' + index });
        const editorId = 'private-editor-' + index;
        s.records.set(recoveryCheckpointId('owner', editorId),
          { ...s.source, editorId, checkpoint: session.checkpoint() });
      }
      let addressReads = 0;
      const unrelated = Array.from({ length: 1000 }, (_, index) => {
        const ref = { collection: 'groups', id: 'unrelated-group-' + index };
        const request = storedRequest('request-' + index, 'group-editor-' + index);
        return { ...request, state: 'refused' as const, baseline: { ...request.baseline, get resource() {
          addressReads += 1;
          return ref;
        } } };
      });
      jest.spyOn(s.commits, 'list').mockResolvedValue(unrelated);

      const view = await s.engine.readWorkspaceRecovery();

      expect(view.records.map(({ record }) => record.checkpoint.draft?.content))
        .toEqual(['mine', ...Array.from({ length: 8 }, (_, index) => 'Private draft ' + index)]);
      expect(addressReads).toBeLessThanOrEqual(unrelated.length);
    } finally { s.engine.dispose(); }
  });

  it('projects a whole-action cancellation in queue order even when another document moves its slot', async () => {
    const s = setup();
    try {
      await tick();
      const second = { ...snapshot, resource: { ...resource, id: 'other-note' } };
      const other = { ...storedRequest('other-cancelled', 'closed-other-editor'),
        baseline: second, working: second, state: 'cancelled' as const, cancelledByAction: true };
      const cancelled = { ...storedRequest('cancelled', s.source.editorId),
        baseline: snapshot, working: snapshot, state: 'cancelled' as const, cancelledByAction: true };
      const saved = { ...storedRequest('saved', s.source.editorId), baseline: snapshot, working: snapshot };
      const updated = { ...snapshot, value: saved.value, metadata: { ...snapshot.metadata!, revision: 2 } };
      const acknowledged = { ...saved, state: 'acknowledged' as const,
        result: { kind: 'acknowledged' as const, operationId: saved.id, snapshot: updated } };
      const editor = DataSession.restore(s.source.checkpoint);
      editor.registerCommit(cancelled.id, cancelled.editGeneration, cancelled.value);
      editor.registerCommit(saved.id, saved.editGeneration, saved.value);
      editor.edit({ userId: 'owner', content: 'Independent note words' });
      s.records.set(recoveryCheckpointId('owner', s.source.editorId), { ...s.source, checkpoint: editor.checkpoint() });

      const otherEditor = new DataSession(second);
      otherEditor.edit({ userId: 'owner', content: 'Other note words' });
      otherEditor.registerCommit(other.id, other.editGeneration, other.value);
      s.records.set(recoveryCheckpointId('owner', other.editorId),
        { ...s.source, editorId: other.editorId, checkpoint: otherEditor.checkpoint() });
      const foreign = { ...acknowledged, owner: 'other-owner', id: 'foreign-ack',
        result: { ...acknowledged.result, operationId: 'foreign-ack' } };
      jest.spyOn(s.commits, 'list').mockResolvedValue([cancelled, acknowledged, other, foreign]);

      const { records } = await s.engine.readWorkspaceRecovery();

      expect(records.map(({ record }) => record.completedCommits)).toEqual([[saved.id, cancelled.id], [other.id]]);
      expect(records.map(({ record }) => record.checkpoint.draft?.content)).toEqual(['Independent note words', 'Other note words']);
      expect(records[0].record.checkpoint.confirmed).toEqual(updated);
    } finally { s.engine.dispose(); }
  });

  it('exposes explicit removal on the managed editor and refuses a second unresolved deletion', async () => {
    const s = setup(); const editor = await s.engine.openEditor(resource, 'ordinary');
    await editor.remove(); await tick();
    const record = (await s.commits.list('owner'))[0];
    expect(record?.command).toMatchObject({ kind: 'delete', baseline: snapshot.value });
    expect(editor.getState().checkpoint.draft).toBeNull();
    await expect(editor.remove()).rejects.toThrow('pending commands');
    editor.dispose(); s.engine.dispose();
  });
  it('lists stable owner/resource-scoped records and opens a fork without changing the source', async () => {
    const s = setup();
    const listed = await s.engine.listRecoverable(resource);
    expect(listed).toEqual([{ id: '["owner","previous-tab"]', record: s.source }]);
    listed[0].record.checkpoint.draft!.content = 'caller mutation';
    const editor = await s.engine.recoverEditor(resource, 'fresh-tab', listed[0].id);
    expect(editor.getState().checkpoint.draft?.content).toBe('mine');
    expect(s.records.get('["owner","previous-tab"]')).toEqual(s.source);
    await expect(s.engine.recoverEditor(resource, 'fresh-tab', listed[0].id)).rejects.toThrow('already open');
    editor.dispose();
    await expect(s.engine.recoverEditor(resource, 'fresh-tab', listed[0].id)).rejects.toThrow('already exists');
    s.engine.setOwner('other'); expect(await s.engine.listRecoverable()).toEqual([]);
    s.engine.dispose();
  });

  it.each(['offline', 'unreachable', 'newer', 'replacement'] as const)('preserves an unreadable point draft when the saved choice is %s', async situation => {
    const ref = { collection: 'sermons', id: 'point-recovery' };
    const pointId = 'point';
    const value = (title: string) => ({ userId: 'owner', preparation: { exegeticalPlan: [{ id: pointId, title }] } });
    const opening = { resource: ref, value: value('Opening title'), metadata: snapshot.metadata! };
    const s = setup(false, opening);
    try {
      const draft = value('Private title');
      const { checkpoint } = s.source;
      checkpoint.draft = draft;
      checkpoint.unreadableExegeticalProofs = [{ nodeId: pointId, kind: 'title', generation: opening.metadata.generation, ancestors: [] }];
      const sourceId = recoveryCheckpointId('owner', s.source.editorId);
      s.records.set(sourceId, clone(s.source));
      const editor = await s.engine.recoverEditor(ref, 'review', sourceId);
      const compared = editor.getState().checkpoint;
      expect(compared.conflicts[0]?.theirs.value).toMatchObject({ title: 'Opening title' });
      const saved = { ...opening, value: value('Newer saved title'), metadata: { ...opening.metadata,
        revision: 2, generation: situation === 'replacement' ? 'new-generation' : opening.metadata.generation } };
      if (situation !== 'offline') {
        jest.mocked(s.transport.read).mockImplementation(async (_owner, _resource, options) => {
          if (!options?.fresh) return opening;
          if (situation === 'unreachable') throw new Error('Network unavailable');
          return saved;
        });
        s.engine.setOnline(true);
        await tick();
      }
      const result = situation === 'newer' ? 'decision-changed' : 'fresh-read-required';
      await expect(editor.acceptRemote(undefined, compared)).rejects.toMatchObject({ code: result });
      expect(editor.getState().checkpoint.draft).toEqual(draft);
      expect(s.records.get(sourceId)?.checkpoint.draft).toEqual(draft);
      expect(s.transport.send).not.toHaveBeenCalled();
      if (situation === 'newer') {
        const latest = editor.getState().checkpoint;
        expect(latest.conflicts[0]?.theirs.value).toMatchObject({ title: 'Newer saved title' });
        await editor.acceptRemote(undefined, latest);
        expect(editor.getState().checkpoint.draft).toEqual(saved.value);
      }
    } finally { s.engine.dispose(); }
  });

  it('preserves recovered create intent before any observation can turn it into an update', async () => {
    const s = setup(true);
    const editor = await s.engine.recoverEditor(resource, 'fresh-tab', '["owner","previous-tab"]');
    expect(editor.getState().checkpoint.confirmed).toEqual({ resource, value: null, metadata: null });
    expect(editor.getState().checkpoint.draft).toEqual({ content: 'new' });
    expect(s.sourceAdapter.listen).not.toHaveBeenCalled();
    s.engine.setOnline(true); await tick();
    expect(s.sourceAdapter.listen).not.toHaveBeenCalled();
    editor.dispose(); s.engine.dispose();
  });

  it('fences late discovery and source reads after an account transition, without creating the target', async () => {
    const s = setup(); const listing = deferred<Awaited<ReturnType<CheckpointRecoveryStore['listRecoverable']>>>();
    jest.mocked(s.store.listRecoverable).mockReturnValueOnce(listing.promise);
    const pendingList = s.engine.listRecoverable(); s.engine.setOwner('other'); listing.resolve([{ id: 'old', record: s.source }]);
    await expect(pendingList).rejects.toThrow('Account changed');
    s.engine.setOwner('owner'); const reading = deferred<EditorRecord>();
    jest.mocked(s.store.read).mockReturnValueOnce(reading.promise);
    const pendingFork = s.engine.recoverEditor(resource, 'fresh', '["owner","previous-tab"]');
    await expect(s.engine.openEditor(resource, 'fresh')).rejects.toThrow('already open');
    await expect(s.engine.recoverEditor(resource, 'fresh', '["owner","previous-tab"]')).rejects.toThrow('already open');
    s.engine.setOwner('other'); reading.resolve(s.source);
    await expect(pendingFork).rejects.toThrow('Account changed');
    expect(s.store.create).not.toHaveBeenCalled(); s.engine.dispose();
  });

  it('cancels recovery before or during a source read and releases its reserved identity', async () => {
    const s = setup(); const cancelled = new AbortController(); cancelled.abort();
    await expect(s.engine.recoverEditor(resource, 'fresh', '["owner","previous-tab"]', { signal: cancelled.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(s.store.read).not.toHaveBeenCalled();
    const reading = deferred<EditorRecord>(); jest.mocked(s.store.read).mockReturnValueOnce(reading.promise);
    const active = new AbortController();
    const pending = s.engine.recoverEditor(resource, 'fresh', '["owner","previous-tab"]', { signal: active.signal });
    active.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' }); expect(s.store.create).not.toHaveBeenCalled();
    const editor = await s.engine.openEditor(resource, 'fresh');
    reading.resolve(s.source); await tick(); expect(s.store.create).not.toHaveBeenCalled();
    editor.dispose(); s.engine.dispose();
  });

  it('keeps a committed fork recoverable when owner changes during storage and never opens it for the next account', async () => {
    const s = setup(); const commit = deferred<void>();
    jest.mocked(s.store.create).mockImplementationOnce(async record => { s.records.set(recoveryCheckpointId(record.owner, record.editorId), clone(record)); await commit.promise; });
    const pending = s.engine.recoverEditor(resource, 'fresh', '["owner","previous-tab"]'); await tick();
    s.engine.setOwner('other'); commit.resolve();
    await expect(pending).rejects.toThrow('Account changed');
    expect(s.records.has('["owner","fresh"]')).toBe(true);
    expect(s.sourceAdapter.listen).not.toHaveBeenCalled(); expect(await s.engine.listRecoverable()).toEqual([]);
    s.engine.dispose();
  });

  it('does not let an old A-to-B-to-A recovery release the new account-generation reservation', async () => {
    const s = setup(); const oldRead = deferred<EditorRecord>(); const newRead = deferred<EditorRecord>();
    jest.mocked(s.store.read).mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise);
    const oldOpening = s.engine.recoverEditor(resource, 'fresh', '["owner","previous-tab"]');
    s.engine.setOwner('other'); s.engine.setOwner('owner');
    const newOpening = s.engine.recoverEditor(resource, 'fresh', '["owner","previous-tab"]');
    oldRead.resolve(s.source); await expect(oldOpening).rejects.toThrow('Account changed');
    await expect(s.engine.openEditor(resource, 'fresh')).rejects.toThrow('already open');
    newRead.resolve(s.source); const editor = await newOpening;
    expect(editor.getState().checkpoint.draft?.content).toBe('mine');
    editor.dispose(); s.engine.dispose();
  });

  it('surfaces unsupported stores and storage errors, and validates the target before reading disk', async () => {
    const s = setup();
    await expect(s.engine.recoverEditor(resource, '', '["owner","previous-tab"]')).rejects.toThrow('identity');
    await expect(s.engine.listRecoverable({ collection: 'users', id: 'other' })).rejects.toThrow('Owner identity mismatch');
    expect(s.store.read).not.toHaveBeenCalled();
    jest.mocked(s.store.create).mockRejectedValueOnce(new Error('quota'));
    await expect(s.engine.recoverEditor(resource, 'fresh', '["owner","previous-tab"]')).rejects.toThrow('quota');
    expect(s.records.get('["owner","previous-tab"]')).toEqual(s.source);
    const editor = await s.engine.recoverEditor(resource, 'fresh', '["owner","previous-tab"]'); editor.dispose();
    Object.assign(s.store, { listRecoverable: undefined });
    await expect(s.engine.listRecoverable()).rejects.toThrow('not supported');
    s.engine.dispose();
  });
});
