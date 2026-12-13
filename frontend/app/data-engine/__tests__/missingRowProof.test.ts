/** @jest-environment node */
import { takeDroppedProof } from '@test-utils/droppedEvidence';

import { validateRecoveryRecord } from '../recovery.client';
import { DataSession } from '../session';

import type { SessionCheckpoint } from '../session';
import type { ResourceSnapshot } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const row = (id: string, title: string) => ({ id, title, content: 'Words', type: 'topic', createdAt: '2026-12-01', status: 'draft' });
const value = { userId: 'owner', title: 'Group', templates: [row('one', 'One'), row('two', 'Two')] };
const saved = (revision: number): ResourceSnapshot => ({
  resource: { collection: 'groups', id: 'group' }, value,
  metadata: { protocol: 1, generation: 'g', deleted: false, revision },
});
const restore = (checkpoint: SessionCheckpoint) => DataSession.restore(validateRecoveryRecord(
  { owner: 'owner', editorId: 'editor', prepared: null, unfinalized: [], checkpoint }, 'owner', 'editor').checkpoint);

function typed(second = false) {
  const session = new DataSession(saved(1));
  const first = row('one', 'New one');
  session.edit({ ...value, templates: [first, value.templates[1]] }, session.checkpoint(),
    { field: 'group-block-title', rowId: 'one', time: null });
  if (second) session.edit({ ...value, templates: [first, row('two', 'New two')] }, session.checkpoint(),
    { field: 'group-block-title', rowId: 'two', time: null });
  const current = session.checkpoint();
  expect(Object.keys(current.groupBlockTitleDrafts!)).toHaveLength(second ? 2 : 1);
  delete current.groupBlockTitleDrafts!.one;
  return current;
}

describe('a missing row observation', () => {
  it.each([false, true])('keeps the exact missing title for review, sibling proof %s', second => {
    const current = typed(second);
    const session = restore(current);
    session.observe(saved(3), { source: 'server' });
    const recovered = session.checkpoint();
    expect(recovered.conflicts.map(item => item.path)).toEqual([['templates', 'id:one', 'title']]);
    expect(recovered.draft).toEqual(current.draft);
    if (second) expect(recovered.groupBlockTitleDrafts?.two).toEqual(current.groupBlockTitleDrafts?.two);
  });

  it('waits through a cache hit and another reopen for a matching server read', () => {
    const current = typed();
    const recovered = restore(current);
    recovered.observe(saved(1), { source: 'cache' });
    expect(recovered.checkpoint().conflicts).toHaveLength(1);
    const again = restore(recovered.checkpoint());
    expect(again.checkpoint().unreadableRowProofs).toHaveLength(1);
    again.observe(saved(1), { source: 'server' });
    expect(again.checkpoint().conflicts).toEqual([]);
    expect(again.checkpoint().unreadableRowProofs).toBeUndefined();
    expect(again.checkpoint().draft).toEqual(current.draft);
    expect(again.checkpoint().dirty).toBe(true);
  });

  it('keeps both edits and their original revision after a matching read with a missing and a damaged proof', () => {
    const current = typed();
    delete current.groupBlockTitleDrafts;
    const damaged = { ...current, draft: { ...value, templates: [{ ...row('one', 'New one'), content: 'New words' }, value.templates[1]] },
      groupBlockContentDrafts: { one: null } };
    const session = restore(damaged as unknown as SessionCheckpoint);
    takeDroppedProof('groupBlockContentDrafts');
    expect(session.checkpoint().conflicts).toHaveLength(2);
    session.observe(saved(1), { source: 'server' });
    expect(session.checkpoint()).toMatchObject({
      conflicts: [], dirty: true, draft: damaged.draft,
      groupBlockTitleDrafts: { one: { action: { before: 'One', after: 'New one', observedRevision: 1, time: null } } },
      groupBlockContentDrafts: { one: { action: { before: 'Words', after: 'New words', observedRevision: 1, time: null } } },
    });
    expect(session.checkpoint().unreadableRowProofs).toBeUndefined();
  });

  it('a matching read can bind a damaged title without replacing an independent proof', () => {
    const current = typed(true);
    const session = restore({ ...current, draft: { ...current.draft!, title: 'Changed' }, groupTitleDraft: 'bad' } as unknown as SessionCheckpoint);
    takeDroppedProof('groupTitleDraft');
    session.observe(saved(1), { source: 'cache' });
    expect(session.checkpoint().conflicts).toHaveLength(2);
    session.observe(saved(1), { source: 'server' });
    expect(session.checkpoint()).toMatchObject({
      conflicts: [], dirty: true,
      groupTitleDraft: { action: { before: 'Group', after: 'Changed', observedRevision: 1, time: null } },
      groupBlockTitleDrafts: { one: { action: { before: 'One', after: 'New one', observedRevision: 1, time: null } } },
    });
    expect(session.checkpoint().groupBlockTitleDrafts?.two).toEqual(current.groupBlockTitleDrafts?.two);
  });

  it('keeps a deliberate lock comparison from a rejected request even when that server copy still matches', () => {
    const thought = { id: 'thought', date: 'born', text: 'Words', tags: [], isLocked: false };
    const opening = { ...saved(1), resource: { collection: 'sermons', id: 'sermon' },
      value: { userId: 'owner', title: 'Sermon', thoughts: [thought] } };
    const session = restore({
      ...new DataSession(opening).checkpoint(), dirty: true, editGeneration: 1,
      draft: { ...opening.value, thoughts: [{ ...thought, isLocked: true }] },
      unreadableRowProofs: [{ field: 'thoughtLockDrafts', rowId: thought.id, birth: thought.date, generation: 'g' }],
    });
    session.observe(opening, { source: 'server' });
    expect(session.checkpoint().unreadableRowProofs).toHaveLength(1);
    expect(session.prepare('keep-lock-question', 'owner')).toBeNull();
  });

  it.each(['title', 'row'])('a late read of an earlier Save acknowledgement cannot release a damaged %s', field => {
    const session = new DataSession(saved(1));
    const queued = { ...value, description: 'Earlier description' };
    session.edit(queued, undefined, { field: 'description', time: null });
    session.registerCommit('earlier', session.checkpoint().editGeneration, queued);
    if (field === 'title') session.edit({ ...queued, title: 'My title' }, undefined, { field: 'title', time: null });
    else session.edit({ ...queued, templates: [row('one', 'New one'), value.templates[1]] }, undefined, { field: 'group-block-title', rowId: 'one', time: null });
    const key = field === 'title' ? 'groupTitleDraft' : 'groupBlockTitleDrafts';
    const held = restore({ ...session.checkpoint(), [key]: 'bad' } as unknown as SessionCheckpoint);
    takeDroppedProof(key);
    // Another device changed the title away and back before this device's earlier independent description arrived.
    const latest = { ...saved(4), value: queued };
    held.accept({ kind: 'acknowledged', operationId: 'earlier', snapshot: latest });
    expect(held.checkpoint().conflicts).toHaveLength(1);
    const again = restore(held.checkpoint());
    again.observe(latest, { source: 'server' });
    expect(again.checkpoint().conflicts).toHaveLength(1);
    expect(again.prepare('wait-for-choice', 'owner')).toBeNull();
  });

  it.each(['map', 'empty', 'sibling'] as const)('holds an unsent row beside a different pending field, missing %s', how => {
    const session = new DataSession(saved(1));
    const queued = { ...value, description: 'Earlier description' };
    session.edit(queued, undefined, { field: 'description', time: null });
    session.registerCommit('earlier', session.checkpoint().editGeneration, queued);
    const edited = { ...queued, templates: [row('one', 'New one'), value.templates[1]] };
    session.edit(edited, undefined, { field: 'group-block-title', rowId: 'one', time: null });
    if (how === 'sibling') session.edit({ ...edited, templates: [edited.templates[0], row('two', 'New two')] }, undefined,
      { field: 'group-block-title', rowId: 'two', time: null });
    const copy = session.checkpoint();
    if (how === 'map') delete copy.groupBlockTitleDrafts;
    else delete copy.groupBlockTitleDrafts!.one;
    const held = restore(copy);
    // The title on the other device changed away and back before the independent description was delivered.
    const latest = { ...saved(4), value: queued };
    held.accept({ kind: 'acknowledged', operationId: 'earlier', snapshot: latest });
    held.observe(latest, { source: 'server' });
    expect(held.checkpoint().conflicts.map(item => item.path)).toEqual([['templates', 'id:one', 'title']]);
    if (how === 'sibling') expect(held.checkpoint().groupBlockTitleDrafts?.two).toEqual(copy.groupBlockTitleDrafts?.two);
    expect(held.prepare('wait-for-choice', 'owner')).toBeNull();
    const again = restore(held.checkpoint());
    again.observe(latest, { source: 'server' });
    expect(again.prepare('still-waiting', 'owner')).toBeNull();
  });

  it.each(['acknowledged', 'cancelled'] as const)('only asks for a later row when an earlier title was %s', state => {
    const session = new DataSession(saved(1));
    const queued = { ...value, templates: [value.templates[0], row('two', 'Submitted')] };
    session.edit(queued, undefined, { field: 'group-block-title', rowId: 'two', time: null });
    const request = { id: 'earlier', owner: 'owner', editorId: 'editor', editGeneration: session.checkpoint().editGeneration,
      baseline: saved(1), working: saved(1), value: queued, intended: queued, predecessor: null,
      revision: 0, initialized: false, command: null, submitted: null, sequence: 0, result: null, unfinalized: [] };
    session.applyCommit({ ...request, state: 'queued' });
    session.edit({ ...queued, templates: [row('one', 'Later'), queued.templates[1]] }, undefined,
      { field: 'group-block-title', rowId: 'one', time: null });
    const copy = session.checkpoint();
    delete copy.groupBlockTitleDrafts;
    const held = restore(copy);
    const latest = { ...saved(4), value: state === 'cancelled' ? value : queued };
    if (state === 'acknowledged') held.accept({ kind: state, operationId: request.id, snapshot: latest });
    else {
      held.observe(latest, { source: 'server' });
      held.applyCommit({ ...request, state, cancelledByChoice: true });
    }
    expect(held.checkpoint().conflicts.map(item => item.path)).toEqual([['templates', 'id:one', 'title']]);
    expect(held.checkpoint().draft?.templates).toEqual([row('one', 'Later'), latest.value.templates[1]]);
  });

  it('does not ask about an already submitted title when a later edit is unrelated', () => {
    const session = new DataSession(saved(1));
    const queued = { ...value, templates: [row('one', 'New one'), value.templates[1]] };
    session.edit(queued, undefined, { field: 'group-block-title', rowId: 'one', time: null });
    session.registerCommit('earlier', session.checkpoint().editGeneration, queued);
    session.edit({ ...queued, title: 'Updated group' }, undefined, { field: 'title', time: null });
    const copy = session.checkpoint();
    delete copy.groupBlockTitleDrafts;
    const held = restore(copy);
    expect(held.checkpoint().unreadableRowProofs).toBeUndefined();
    held.accept({ kind: 'acknowledged', operationId: 'earlier', snapshot: { ...saved(2), value: queued } });
    expect(held.checkpoint().conflicts).toEqual([]);
    expect(held.checkpoint().draft).toEqual(copy.draft);
  });

  it('waits for the earlier title when the unsent row returned to its opening', () => {
    const session = new DataSession(saved(1));
    const queued = { ...value, templates: [row('one', 'Submitted'), value.templates[1]] };
    session.edit(queued, undefined, { field: 'group-block-title', rowId: 'one', time: null });
    session.registerCommit('earlier', session.checkpoint().editGeneration, queued);
    session.edit(value, undefined, { field: 'group-block-title', rowId: 'one', time: null });
    const copy = session.checkpoint();
    delete copy.groupBlockTitleDrafts;
    const held = restore(copy);
    expect(held.checkpoint().unreadableRowProofs).toMatchObject([{ rowId: 'one', returnedToOpening: true }]);
    held.accept({ kind: 'acknowledged', operationId: 'earlier', snapshot: { ...saved(2), value: queued } });
    expect(held.checkpoint().conflicts.map(item => item.path)).toEqual([['templates', 'id:one', 'title']]);
    expect(held.checkpoint().draft).toEqual(copy.draft);
  });

  it('ignores an earlier reply once the server showed a later revision', () => {
    const current = typed();
    delete current.groupBlockTitleDrafts;
    const session = restore(current);
    session.observe(saved(3), { source: 'server' });
    session.observe(saved(1), { source: 'server' });
    expect(session.checkpoint().remoteCandidate?.metadata?.revision).toBe(3);
    expect(session.checkpoint().conflicts.map(item => item.path)).toEqual([['templates', 'id:one', 'title']]);
  });
});
