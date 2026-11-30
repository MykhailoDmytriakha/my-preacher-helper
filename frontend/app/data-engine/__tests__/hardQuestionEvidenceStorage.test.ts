import { waitFor } from '@testing-library/react';

import { checkpointKey } from '../checkpointKeys';
import { collectionDocumentViews } from '../collectionView';
import { CommitQueue, type CommitRequest } from '../commits';
import { createIndexedDbCommitStore } from '../commits.client';
import { prepareDomainCommand } from '../domainPolicy';
import { actionEditorIdentity, groupTitleFallbackEditorIdentity, HARD_QUESTION_THEME_REVIEW_SLOT, recoveryEditorIdentity, retirableEditorIdentity } from '../editorIdentity';
import { DataEngineRuntime } from '../runtime';
import { DataSession } from '../session';
import { createEngineStorageTransaction, engineOwnerRange } from '../storage.client';
import { installStorageHarness } from './storageHarness';

import type { DocumentData, ResourceSnapshot } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const owner = 'owner';
const question: ResourceSnapshot = {
  resource: { collection: 'hardQuestions', id: 'question' },
  metadata: { protocol: 1, generation: 'question-birth', revision: 4, deleted: false },
  value: { userId: owner, title: 'Why suffering?', themeId: 'theme', groupId: 'group', rank: 100, scriptureRefs: ['Rom 8:28'] },
};
const theme: ResourceSnapshot = {
  resource: { collection: 'hardQuestionThemes', id: 'theme' },
  metadata: { protocol: 1, generation: 'theme-birth', revision: 3, deleted: false },
  value: { userId: owner, title: 'Suffering', rank: 10, groups: [{ id: 'group', title: 'Core' }],
    bases: [{ id: 'basis', title: 'Sovereignty', scriptureRefs: ['Rom 8:28'] }] },
};
const time = { earliestMs: 1_764_244_800_000, latestMs: 1_764_244_800_500 };
const ordinaryKey = (request: CommitRequest) => ['request', owner, request.editorId, request.editGeneration];

function setup() {
  const disk = installStorageHarness({ 'request-owner-collection': value => {
    const row = value as Partial<CommitRequest>;
    return row.owner && row.baseline ? [row.owner, row.baseline.resource.collection] : undefined;
  } });
  const store = createIndexedDbCommitStore();
  const transport = { read: jest.fn(), send: jest.fn() };
  let operation = 0;
  const runtime = new DataEngineRuntime({ journal: { list: async () => [], put: jest.fn(), remove: jest.fn() }, transport });
  const queue = new CommitQueue({ store, runtime, operationId: () => 'save-' + (++operation), readConfirmed: transport.read });
  queue.setOwner(owner);
  const readOrdinary = () => createEngineStorageTransaction()<CommitRequest[]>('readonly', (records, read, done) => {
    read(records.getAll(engineOwnerRange('request', owner)), done);
  });
  return { disk, store, queue, readOrdinary };
}

function reviewedNames(queue: CommitQueue) {
  const list = queue.choiceReplacement('list-review', new DataSession(question).checkpoint(), {
    action: { kind: 'document-metadata', time, hardQuestionFieldReview: { fields: ['scriptureRefs'],
      original: {}, confirmedLists: { scriptureRefs: ['Rom 8:28'] } } },
  })!;
  const placement = queue.choiceReplacement('place-review', new DataSession(question).checkpoint(), {
    action: { kind: 'document-metadata', time, hardQuestionPlacementReviewed: true,
      hardQuestionPlacementOpening: { place: { themeId: 'theme', groupId: 'group', rank: 100 }, observedRevision: 4 } },
  })!;
  const basis = queue.choiceReplacement('basis-review', new DataSession(theme).checkpoint(), {
    action: { kind: 'document-metadata', time, hardQuestionBasisReview: { id: 'basis', fields: ['title'], original: {} } },
  })!;
  return [list, placement, basis];
}

it('keeps confirmed question and theme choices outside the old request range while retaining their own resolutions', async () => {
  const { store, queue, readOrdinary } = setup();
  const [list, placement, basis] = reviewedNames(queue);
  expect(list.hardQuestionFieldActions?.scriptureRefs?.confirmedItems).toEqual(['Rom 8:28']);
  expect(placement.hardQuestionPlacement?.reviewed).toBe(true);
  expect(basis.hardQuestionBasisFieldActions?.title?.reviewed).toBe(true);
  for (const request of [list, placement, basis]) {
    expect(() => prepareDomainCommand(owner, request.id, request.working, request.intended, [], undefined, []))
      .toThrow(expect.objectContaining({ code: 'derived-field' }));
    await store.create(request);
  }
  expect(await readOrdinary()).toEqual([]);
  expect((await store.listForCollection!(owner, 'hardQuestions')).map(row => row.id)).toEqual([list.id, placement.id]);
  expect(await store.readByIds!(owner, [basis.id])).toEqual([expect.objectContaining({ id: basis.id, hardQuestionBasisFieldActions: basis.hardQuestionBasisFieldActions })]);
});

it('isolates a timed question edit without moving a plain update or changing its exact field proof', async () => {
  const { disk, store, queue, readOrdinary } = setup();
  const ordinary = new DataSession(question);
  ordinary.edit({ ...question.value!, title: 'A simple rename from a prior version' });
  const legacy = (await queue.save('plain-update', ordinary.checkpoint()))!;
  const session = new DataSession(question);
  session.edit({ ...question.value!, themeId: 'another-theme', groupId: null, rank: 200, scriptureRefs: ['Rom 8:28', 'Job 1:21'] });
  const timed = (await queue.save('timed-edit', session.checkpoint(), { action: { kind: 'document-metadata', time } }))!;
  expect(timed.hardQuestionPlacement).toBeDefined();
  expect(timed.hardQuestionFieldActions?.scriptureRefs).toBeDefined();
  expect(await readOrdinary()).toEqual([legacy]);
  expect(disk.rows.get(JSON.stringify(['identity', owner, legacy.id]))).toEqual(ordinaryKey(legacy));
  expect(await store.readByIds!(owner, [timed.id])).toEqual([expect.objectContaining({ id: timed.id,
    hardQuestionPlacement: timed.hardQuestionPlacement, hardQuestionFieldActions: timed.hardQuestionFieldActions })]);
});

it('moves only an unprepared legacy proof and preserves its operation, checkpoint references and old prepared neighbor', async () => {
  const { disk, store, queue, readOrdinary } = setup();
  const [queued, beforePreparation] = reviewedNames(queue);
  const prepared = { ...beforePreparation, state: 'prepared' as const,
    command: prepareDomainCommand(owner, beforePreparation.id, beforePreparation.working, beforePreparation.intended, [], undefined, ['rank']).command };
  for (const request of [queued, prepared]) {
    disk.rows.set(JSON.stringify(ordinaryKey(request)), request);
    disk.rows.set(JSON.stringify(['identity', owner, request.id]), ordinaryKey(request));
  }
  const reference = ['reference', owner, 'projection', queued.id];
  disk.rows.set(JSON.stringify(reference), { commitReferences: [queued.id] });
  expect(await store.create(queued)).toEqual(queued);

  const listed = await store.list(owner);
  const migrated = listed.find(request => request.id === queued.id)!;
  expect(migrated).toEqual({ ...queued, revision: queued.revision + 1, isolatedHardQuestionEvidence: true });
  expect(await readOrdinary()).toEqual([prepared]);
  expect(disk.rows.get(JSON.stringify(reference))).toEqual({ commitReferences: [queued.id] });
  expect(await store.readByIds!(owner, [queued.id, prepared.id])).toEqual([migrated, prepared]);
  await expect(store.compareAndSet(queued, queued)).rejects.toMatchObject({ code: 'commit-changed' });
  await expect(store.compareAndSet(migrated, migrated)).resolves.toMatchObject({ id: queued.id, revision: queued.revision + 2 });
});


it('keeps the prepared legacy command when the old writer wins after the current reader saw a queued request', async () => {
  const { disk, store, queue, readOrdinary } = setup();
  const [, queued] = reviewedNames(queue);
  disk.rows.set(JSON.stringify(ordinaryKey(queued)), queued);
  disk.rows.set(JSON.stringify(['identity', owner, queued.id]), ordinaryKey(queued));
  let releasedRead = false;
  disk.holdCompletionAfterCommit = (_rows, mode) => {
    if (releasedRead || mode !== 'readonly') return false;
    releasedRead = true;
    return true;
  };
  const reading = store.list(owner);
  await waitFor(() => expect(releasedRead).toBe(true));
  const command = prepareDomainCommand(owner, queued.id, queued.working, queued.intended, [], undefined, ['rank']).command;
  const prepared = await store.compareAndSet(queued, { ...queued, state: 'prepared', command });
  disk.finishCompletion();
  expect(await reading).toEqual([prepared]);
  expect(await readOrdinary()).toEqual([prepared]);
});

it('keeps a group rename outside both legacy request ranges and retains its exact identity', async () => {
  const { disk, store, queue, readOrdinary } = setup();
  const state = new DataSession(theme);
  state.edit({ ...theme.value!, groups: [{ id: 'group', title: 'New name' }] });
  const request = (await queue.save('rename', state.checkpoint(), { action: { kind: 'hard-question-group-title',
    groupTitle: { rowId: 'group', generation: 'theme-birth', observedRevision: 3, before: 'Core', after: 'New name', time },
  } }))!;
  expect(await readOrdinary()).toEqual([]);
  const legacyEvidence = await createEngineStorageTransaction()<CommitRequest[]>('readonly', (records, read, done) => {
    read(records.getAll(engineOwnerRange('hard-question-evidence-request', owner)), done);
  });
  expect(legacyEvidence).toEqual([]);
  expect(disk.rows.get(JSON.stringify(['identity', owner, request.id]))).toEqual(['hard-question-group-title-request', owner, request.editorId, request.editGeneration]);
  expect(await store.listForCollection!(owner, 'hardQuestionThemes')).toEqual([request]);
  expect(await store.readByIds!(owner, [request.id])).toEqual([request]);
});

it('protects tracked and lease-free rename checkpoints, including their recovery forks', () => {
  const fallback = groupTitleFallbackEditorIdentity('tab', theme.resource, 'fallback');
  const tracked = actionEditorIdentity('tab', theme.resource, 'tracked', 'hard-question-group-title');
  const themeScreen = retirableEditorIdentity('tab', theme.resource, HARD_QUESTION_THEME_REVIEW_SLOT, 'screen');
  for (const id of [fallback, tracked, themeScreen, recoveryEditorIdentity(fallback, 'resumed'), recoveryEditorIdentity(themeScreen, 'resumed')]) {
    expect(checkpointKey(owner, id)).toEqual(['hard-question-group-title-checkpoint', owner, id]);
  }
});

it('uses the exact queued creation that supplied a newly displayed group title', async () => {
  const { queue } = setup();
  const editor = new DataSession(theme);
  const newGroup = { id: 'new-group', title: 'Just made' };
  editor.edit({ ...theme.value!, groups: [...theme.value!.groups as DocumentData[], newGroup] });
  const creation = (await queue.save('created-group', editor.checkpoint()))!;
  const [projected] = collectionDocumentViews(owner, 'hardQuestionThemes', [theme], [creation]);
  const opening = projected.groupTitleOpenings?.[newGroup.id];
  expect(opening).toEqual({ rowId: newGroup.id, before: newGroup.title, observedRevision: 3, generation: 'theme-birth', shownOperationId: creation.id });
  const next = new DataSession(theme);
  next.edit({ ...theme.value!, groups: [...theme.value!.groups as DocumentData[], { ...newGroup, title: 'Renamed before delivery' }] });
  const rename = (await queue.save('renamed-group', next.checkpoint(), { predecessorId: creation.id,
    action: { kind: 'hard-question-group-title', groupTitle: { ...opening!, after: 'Renamed before delivery', time: null } },
  }))!;
  expect(rename.hardQuestionGroupTitleActions?.title).toMatchObject({ rowId: newGroup.id, before: newGroup.title, predecessorOperationId: creation.id });
});
