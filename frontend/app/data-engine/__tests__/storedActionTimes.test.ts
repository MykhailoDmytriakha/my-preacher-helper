import { record, request, snapshot } from '@test-utils/checkpointFixtures';
import { readDraft, listDraftKeys } from '@/utils/durableDraft';

import { createIndexedDbCheckpoints } from '../checkpoint.client';
import { checkpointKey } from '../checkpointKeys';
import { createIndexedDbCommitStore } from '../commits.client';
import { editorIdentity } from '../editorIdentity';
import { createIndexedDbJournal } from '../journal.client';
import { createIndexedDbManualScopes } from '../manualScopes.client';
import { createIndexedDbMembershipScopes } from '../membershipScopes.client';
import { membershipStageKey } from '../membershipStageKey';
import { commitRowKey } from '../retention.client';
import { serviceOrderInputKey } from '../serviceOrderInput';
import { SERVICE_ORDER_INPUT_SLOT } from '../serviceOrderInputReserve';
import { localServiceOrderReserveStorage } from '../serviceOrderInputReserve.client';
import { DataSession } from '../session';
import { readDraftActionTimes, storeDraftActionTimes } from '../storedActionTimes';
import { installStorageHarness } from './storageHarness';

import type { EditorRecord } from '../controller';
import type { StoredManualScope } from '../manualScopes.client';
import type { MembershipScopeRecord } from '../membershipScope';
import type { ServiceOrderReservePayload } from '../serviceOrderInputReserve';
import type { JournalEntry } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const owner = 'owner';
const time = { earliestMs: 1_800_000_300_000, latestMs: 1_800_000_360_004, provisionalOffsetMs: 0 };
const metadata = { protocol: 1 as const, generation: 'birth', revision: 1, deleted: false };
const titleAction = { before: { exists: true as const, value: 'First' }, after: { exists: true as const, value: 'Later' }, observedRevision: 1, time };
const service = { collection: 'serviceOrders', id: 'service' };
const reserve: ServiceOrderReservePayload = {
  input: { field: 'orderTitle', before: 'First', value: 'Later', raw: 'Later ', time },
  generation: 'birth', editGeneration: 1,
};
const inputKey = serviceOrderInputKey(reserve.input);
const reserveEditor = editorIdentity('tab', service, SERVICE_ORDER_INPUT_SLOT, 'opening');
const series = { collection: 'series', id: 'series' };
const membership: MembershipScopeRecord = {
  kind: 'membership', version: 1, owner, scopeId: 'membership', revision: 0, generation: 1, phase: 'saving',
  action: { kind: 'assign', targetId: series.id, refs: [{ type: 'group', refId: 'group' }] }, requestIds: [],
  pins: [{ predecessor: null, baseline: { resource: series, metadata,
    value: { userId: owner, title: 'Series', theme: 'Series', bookOrTopic: '', status: 'draft',
      createdAt: 'now', updatedAt: 'now', items: [], sermonIds: [], seriesKind: 'group' } } }],
  seriesMembershipTime: time,
};
const group = { collection: 'groups', id: 'group' };
const day = '2026-12-13', moved = '2026-12-20';
const rows = (date: string) => [{ id: 'date', date, createdAt: '2026-11-01' }];
const manual: StoredManualScope = {
  owner, scopeId: 'manual-scope', parentEditorId: 'editor', slot: 'meeting', commitReferences: [],
  record: {
    kind: 'manual', version: 1, owner, scopeId: 'manual-scope', resource: group, selection: [['meetingDates']],
    baseline: { resource: group, metadata, value: { userId: owner, meetingDates: rows(day) } },
    predecessor: null, stage: [{ exists: true, value: rows(moved) }], savedSelection: [{ exists: true, value: rows(day) }],
    generation: 1, savedGeneration: null, active: true,
    meetingDateCapture: { rowId: 'date', rowCreatedAt: '2026-11-01', after: moved, time },
  },
};

let storage: ReturnType<typeof installStorageHarness>;
beforeEach(() => { storage = installStorageHarness(); localStorage.clear(); });

it('keeps the recovery checkpoint readable with a clockless title for an older tab', async () => {
  const source = record();
  source.checkpoint.confirmed = { ...snapshot, metadata, value: { ...snapshot.value, title: 'First' } };
  source.checkpoint.draft = { ...source.checkpoint.confirmed.value, title: 'Later' };
  source.checkpoint.studyNoteTitleDraft = { generation: 'birth', action: titleAction };
  const checkpoints = createIndexedDbCheckpoints();
  await checkpoints.put(source);
  const key = JSON.stringify(checkpointKey(owner, source.editorId));
  const raw = storage.rows.get(key) as EditorRecord;
  expect(raw.checkpoint.studyNoteTitleDraft?.action).toEqual({ ...titleAction, time: null });
  expect(raw.checkpoint.draft?.title).toBe('Later');
  expect((await createIndexedDbCheckpoints().read(owner, source.editorId))?.checkpoint.studyNoteTitleDraft?.action.time).toEqual(time);
});

it('keeps an unmaterialized request behind a predecessor clockless for an older tab', async () => {
  const commits = createIndexedDbCommitStore();
  const prior = await commits.create(request());
  const next = { ...request('later', prior.editorId, 2), predecessor: prior.id, initialized: false, studyNoteTitleAction: titleAction };
  const saved = await commits.create(next);
  const raw = storage.rows.get(JSON.stringify(commitRowKey(saved)));
  expect(raw).toMatchObject({ predecessor: prior.id, command: null, studyNoteTitleAction: { time: null } });
  expect((await createIndexedDbCommitStore().list(owner)).find(row => row.id === next.id)).toEqual(saved);
  const updated = { ...saved, initialized: true };
  await expect(commits.compareAndSetBatch!([{ previous: saved, next: updated }]))
    .resolves.toMatchObject([{ studyNoteTitleAction: { time } }]);
  expect(storage.rows.get(JSON.stringify(commitRowKey(saved)))).toMatchObject({ studyNoteTitleAction: { time: null } });
});

it('keeps the edits of a document not yet created clockless for an older tab, in the request and in the draft', async () => {
  const row = { rowId: 'card', rowCreatedAt: 'now', before: 'First', after: 'Later', observedRevision: 1, time };
  const title = { before: 'First', after: 'Later', observedRevision: 1, time };
  const saved = await createIndexedDbCommitStore().create({ ...request(), creationRowOpening: { thoughtTextActions: [row] },
    creationFieldOpening: { generation: 'creation', actions: { sermonTitleAction: title, sermonThesisFieldActions: { pluralKey: titleAction } } } });
  expect(storage.rows.get(JSON.stringify(commitRowKey(saved)))).toMatchObject({ creationRowOpening: { thoughtTextActions: [{ time: null }] },
    creationFieldOpening: { actions: { sermonTitleAction: { time: null }, sermonThesisFieldActions: { pluralKey: { time: null } } } } });
  expect(await createIndexedDbCommitStore().list(owner)).toEqual([saved]);
  expect(saved).toMatchObject({ creationRowOpening: { thoughtTextActions: [{ time }] }, creationFieldOpening: { actions: { sermonTitleAction: { time } } } });

  const source = record();
  const sermon = { collection: 'sermons', id: 'sermon' };
  const thoughts = (text: string) => ({ userId: owner, title: 'Sermon', thoughts: [{ id: 'card', date: 'now', text }] });
  source.checkpoint = { ...source.checkpoint, confirmed: { resource: sermon, value: null, metadata: null }, draft: thoughts('Later'), dirty: true, editGeneration: 2,
    pending: { [saved.id]: { generation: 1, value: thoughts('First') } }, thoughtTextDrafts: { card: { generation: saved.id, action: row } } };
  await createIndexedDbCheckpoints().put(source);
  const raw = storage.rows.get(JSON.stringify(checkpointKey(owner, source.editorId))) as EditorRecord;
  expect(raw.checkpoint.thoughtTextDrafts?.card.action).toEqual({ ...row, time: null });
  expect((await createIndexedDbCheckpoints().read(owner, source.editorId))?.checkpoint.thoughtTextDrafts).toEqual({ card: { generation: saved.id, action: row } });
});

it('keeps a frozen series stage and its compacted receipt clockless for an older tab', async () => {
  const scopes = createIndexedDbMembershipScopes();
  const saved = await scopes.persist(membership, null);
  const key = JSON.stringify(membershipStageKey(owner, saved.scopeId));
  expect(storage.rows.get(key)).toMatchObject({ seriesMembershipTime: null });
  expect(await createIndexedDbMembershipScopes().read(owner, saved.scopeId)).toEqual(saved);
  const accepted = await createIndexedDbCommitStore().create({ ...request(), state: 'acknowledged' });
  await scopes.persist({ ...saved, phase: 'submitted', requestIds: [accepted.id] }, saved.revision);
  await scopes.compact(owner, saved.scopeId);
  expect(storage.rows.get(key)).toMatchObject({ closed: true, save: { seriesMembershipTime: null } });
  expect(await scopes.readSaveReceipt(saved)).toMatchObject({ seriesMembershipTime: time });
});

it('keeps a restored manual meeting stage readable with no action time for an older tab', async () => {
  await createIndexedDbManualScopes().create(manual);
  const key = JSON.stringify(['manual', owner, manual.scopeId]);
  const raw = storage.rows.get(key) as StoredManualScope;
  expect(raw).toMatchObject({ record: { meetingDateCapture: { time: null } } });
  expect(await createIndexedDbManualScopes().read(owner, manual.scopeId)).toMatchObject({ record: manual.record });

  // The old manual store copies unknown fields but always renews the recovery version on put.
  storage.rows.set(key, { ...raw, recoveryVersion: 'older-tab-write' });
  expect(await createIndexedDbManualScopes().read(owner, manual.scopeId)).toMatchObject({
    record: { meetingDateCapture: { time: null } },
  });
});

it('keeps the checkpoint service input readable with no action time for an older tab', async () => {
  const source = record('Later', reserveEditor);
  source.checkpoint.confirmed = { resource: service, metadata, value: { userId: owner, title: 'First' } };
  source.checkpoint.draft = { userId: owner, title: 'Later' };
  source.checkpoint.serviceOrderInputs = { [inputKey]: reserve.input };
  await createIndexedDbCheckpoints().put(source);
  const raw = storage.rows.get(JSON.stringify(checkpointKey(owner, source.editorId)));
  expect(raw).toMatchObject({ checkpoint: { serviceOrderInputs: { [inputKey]: { ...reserve.input, time: null } } } });
  expect((await createIndexedDbCheckpoints().read(owner, source.editorId))?.checkpoint.serviceOrderInputs?.[inputKey]).toEqual(reserve.input);
});

it('keeps the synchronous reserve readable with no action time for an older tab', () => {
  const written = localServiceOrderReserveStorage.write(owner, service.id, reserveEditor, reserve);
  const [key] = listDraftKeys();
  expect(readDraft(key)?.value).toMatchObject({ input: { ...reserve.input, time: null } });
  expect(written?.payload).toEqual(reserve);
  expect(localServiceOrderReserveStorage.list(owner, service.id)[0]?.payload).toEqual(reserve);
  expect(written?.retire()).toBe(true);
  expect(localServiceOrderReserveStorage.list(owner, service.id)).toEqual([]);
});


it('keeps a directly prepared thought edit clockless in both its checkpoint and journal entry', async () => {
  const thought = { id: 'thought', text: 'First', tags: [], date: day };
  const value = { userId: owner, title: 'Sermon', thoughts: [thought] };
  const confirmed = { resource: { collection: 'sermons', id: 'sermon' }, value, metadata };
  const session = new DataSession(confirmed);
  session.edit({ ...value, thoughts: [{ ...thought, text: 'Later' }] }, undefined, { field: 'thought-text', rowId: thought.id, time });
  const prepared = session.prepare('thought-edit', owner);
  if (!prepared) throw new Error('Expected a prepared thought edit');
  const checkpoint = { owner, editorId: 'direct-editor', checkpoint: session.checkpoint(), prepared, unfinalized: [] };
  await createIndexedDbCheckpoints().put(checkpoint);
  const entry: JournalEntry = { command: prepared, state: 'queued', createdAt: time.latestMs, attempts: 0 };
  await createIndexedDbJournal().put(entry);

  // Protocol 1 reads the nullable time on a thought stamp and ignores an extra command field.
  const expected = { thoughtTextActions: [{ rowId: thought.id, time: null }],
    provisionalActionTimes: [{ path: ['thoughtTextActions', '0', 'time'], stamp: time }] };
  const stored = storage.rows.get(JSON.stringify(checkpointKey(owner, checkpoint.editorId)));
  expect(stored).toMatchObject({ prepared: expected });
  expect(storage.rows.get(JSON.stringify(JSON.stringify([owner, prepared.operationId])))).toMatchObject({ command: expected });
  expect((await createIndexedDbCheckpoints().read(owner, checkpoint.editorId))?.prepared).toEqual(prepared);
});

// BUG-20261213-long-offline-queue-reread-on-every-write. One typed letter writes the editor
// checkpoint. It must not scan all waiting Saves separately for every unrelated kind of action.
it.each([true, false])('only visits clock paths present in a long draft (provisional: %s)', provisional => {
  const { provisionalOffsetMs: _offset, ...ordinary } = time;
  const stamp = provisional ? time : ordinary;
  const entries = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [
    'save.' + i,
    { value: { time }, [i === 21 ? 'studyNoteTitleAction' : 'studyNoteContentAction']: { ...titleAction, time: stamp } },
  ]));
  let scans = 0;
  const pending = new Proxy(entries, { ownKeys: target => { scans++; return Reflect.ownKeys(target); } });
  const input = { checkpoint: { pending } };
  const encoded = storeDraftActionTimes(input, 'checkpoint');
  const writing = scans;
  const stored = JSON.parse(JSON.stringify(encoded));
  if (provisional) {
    expect(stored.provisionalDraftTimes.entries).toHaveLength(60);
    expect(stored.checkpoint.pending['save.21'].studyNoteTitleAction.time).toBeNull();
    expect(stored.checkpoint.pending['save.59'].studyNoteContentAction.time).toBeNull();
  } else expect(encoded).toBe(input);
  expect(stored.checkpoint.pending['save.59'].value.time).toEqual(time);
  expect(readDraftActionTimes(stored, 'checkpoint')).toEqual({ checkpoint: { pending: entries } });
  expect(writing).toBeLessThanOrEqual(4);
});

it('restores multiple missing reference times without changing the old reader’s copy', () => {
  const later = { ...time, provisionalOffsetMs: 3 };
  const { provisionalOffsetMs: _offset, ...ordinary } = time;
  const times = Object.freeze({ 'first.ref': time, unchanged: ordinary, 'last.ref': later });
  const input = { studyNoteReferenceEvidence: { times } };
  const encoded = storeDraftActionTimes(input, 'commit');
  const stored = JSON.parse(JSON.stringify(encoded));
  expect(stored.studyNoteReferenceEvidence.times).toEqual({ unchanged: ordinary });
  expect(readDraftActionTimes(stored, 'commit')).toEqual(input);
  expect(stored.studyNoteReferenceEvidence.times).toEqual({ unchanged: ordinary });
  expect(input.studyNoteReferenceEvidence.times).toBe(times);
});

it('keeps ordinary and clockless records byte-identical, including clock-shaped authored values', () => {
  const { provisionalOffsetMs: _offset, ...ordinary } = time;
  for (const stamp of [ordinary, null]) {
    const cases = [
      ['checkpoint', { checkpoint: { studyNoteTitleDraft: { action: { ...titleAction, time: stamp } }, draft: { time } } }],
      ['commit', { studyNoteTitleAction: { ...titleAction, time: stamp }, value: { time } }],
      ['manual', { record: { ...manual.record, meetingDateCapture: { ...manual.record.meetingDateCapture, time: stamp } } }],
      ['membership', { ...membership, seriesMembershipTime: stamp }],
      ['serviceOrderReserve', { ...reserve, input: { ...reserve.input, time: stamp } }],
    ] as const;
    for (const [kind, value] of cases) {
      const encoded = storeDraftActionTimes(value, kind);
      expect(JSON.stringify(encoded)).toBe(JSON.stringify(value));
      expect(readDraftActionTimes(encoded, kind)).toBe(value);
    }
  }
});
