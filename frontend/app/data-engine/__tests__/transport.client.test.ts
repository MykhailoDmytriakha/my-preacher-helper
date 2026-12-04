import { requestOwnerJson } from '@/services/ownerHttpTransport.client';
import { MAX_CLOCK_ROUND_TRIP_MS } from '@/utils/clockRoundTrip';
import { knockNow } from '@/utils/connectivityKnock';
import { resolveOwnerUid } from '@/utils/queryKeys';
import { createActionClock } from '../actionClock.client';
import { admitCommandActionTimes, validatedClockAdmission } from '../actionClockAdmission.server';
import { prepareCommandActionTimes } from '../commandActionTimes';
import { createHttpEngineTransport } from '../transport.client';
import type { DataCommand, ResourceSnapshot } from '../types';
jest.mock('@/services/ownerHttpTransport.client', () => ({ requestOwnerJson: jest.fn() }));
jest.mock('@/utils/connectivityKnock', () => ({ knockNow: jest.fn(async () => 'unreachable') }));
jest.mock('@/utils/queryKeys', () => ({ resolveOwnerUid: jest.fn(() => 'owner') }));
const command: DataCommand = { protocol: 1, operationId: 'op', owner: 'owner', resource: { collection: 'studyNotes', id: 'one' }, generation: null, dependsOn: [], kind: 'create', value: { text: 'mine' } };
// A server snapshot always names its owner (protocol: the server stamps userId).
const snapshot: ResourceSnapshot = { resource: command.resource, value: { text: 'mine', userId: 'owner' }, metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } };
describe('HTTP engine transport', () => {
  it('uses one request for a series catalog proof and binds every returned member to the opening', async () => {
    const source = { collection: 'series', id: 'source' }, destination = { collection: 'series', id: 'destination' };
    const second = { collection: 'series', id: 'other-source' }, sources = [source, second];
    const members = [{ collection: 'sermons', id: 'shared-id' }, { collection: 'groups', id: 'shared-id' }];
    const proof = { sources: sources.map(resource => ({ ...snapshot, resource })), destination: { ...snapshot, resource: destination }, members, catalogVersion: 3 };
    const http = jest.mocked(requestOwnerJson).mockClear();
    const read = createHttpEngineTransport().readSeriesCatalogProof!;
    http.mockResolvedValueOnce({ status: 200, value: proof });
    await expect(read('owner', sources, members, destination)).resolves.toEqual(proof);
    expect(http).toHaveBeenCalledTimes(1);
    expect(http).toHaveBeenCalledWith('/api/data-engine/documents/series/source/series-removal-proof',
      expect.objectContaining({ method: 'POST', payload: { members, destination: destination.id, otherSources: [second.id] } }));

    for (const invalid of [{ ...proof, members: [members[0], members[0]] }, { ...proof, sources: [proof.sources[0]] },
      { ...proof, destination: { ...proof.destination, value: { userId: 'another-owner' } } }]) {
      http.mockResolvedValueOnce({ status: 200, value: invalid });
      await expect(read('owner', sources, members, destination)).rejects.toMatchObject({ code: 'data-loss' });
    }
    http.mockResolvedValueOnce({ status: 405, value: null });
    await expect(read('owner', sources, members, destination)).resolves.toBeNull();
  });

  it('requests the catalog proof at the destination when the addition has no source series', async () => {
    const destination = { collection: 'series', id: 'destination' }, members = [{ collection: 'sermons', id: 'sermon' }];
    const proof = { sources: [], destination: { ...snapshot, resource: destination }, members, catalogVersion: 3 };
    const http = jest.mocked(requestOwnerJson).mockClear();
    const read = createHttpEngineTransport().readSeriesCatalogProof!;
    http.mockResolvedValueOnce({ status: 200, value: proof });
    await expect(read('owner', [], members, destination)).resolves.toEqual(proof);
    expect(http).toHaveBeenCalledWith('/api/data-engine/documents/series/destination/series-removal-proof',
      expect.objectContaining({ method: 'POST', payload: { members } }));

    http.mockResolvedValueOnce({ status: 200, value: { ...proof, destination: { ...proof.destination, resource: { ...destination, id: 'other' } } } });
    await expect(read('owner', [], members, destination)).rejects.toMatchObject({ code: 'data-loss' });
  });

  it('pairs the existing sermon list read with a fresh clock challenge and discards cached echoes', async () => {
    const receive = jest.fn();
    const clock = { begin: () => ({ challenge: 'challenge', receive }) };
    const page = { snapshots: [], nextCursor: null, version: 0 };
    jest.mocked(requestOwnerJson).mockClear().mockResolvedValueOnce({
      status: 200, value: { ...page, actionClock: { challenge: 'cached', serverMs: 1_800_000_000_000 } },
    }).mockResolvedValueOnce({
      status: 200, value: { ...page, actionClock: { challenge: 'challenge', serverMs: 1_800_000_000_001 } },
    });
    const transport = createHttpEngineTransport(clock);
    expect(await transport.list('owner', 'sermons')).toEqual(page);
    expect(receive).not.toHaveBeenCalled();
    expect(await transport.list('owner', 'sermons')).toEqual(page);
    expect(requestOwnerJson).toHaveBeenCalledTimes(2);
    expect(requestOwnerJson).toHaveBeenLastCalledWith('/api/data-engine/collections/sermons', expect.objectContaining({
      headers: { 'x-engine-action-clock': 'challenge' },
    }));
    expect(receive).toHaveBeenCalledWith('owner', 1_800_000_000_001);
  });

  // A device that already holds its list reads only the change feed; it must be calibrated there too.
  it('pairs the change feed read with a fresh clock challenge and discards cached echoes', async () => {
    const receive = jest.fn();
    const clock = { begin: () => ({ challenge: 'challenge', receive }) };
    const changes = { snapshots: [], cursor: 3, version: 3, hasMore: false };
    jest.mocked(requestOwnerJson).mockClear().mockResolvedValueOnce({
      status: 200, value: { ...changes, actionClock: { challenge: 'cached', serverMs: 1_800_000_000_000 } },
    }).mockResolvedValueOnce({
      status: 200, value: { ...changes, actionClock: { challenge: 'challenge', serverMs: 1_800_000_000_001 } },
    });
    const transport = createHttpEngineTransport(clock);
    expect(await transport.changes('owner', 'serviceOrders', 3)).toEqual(changes);
    expect(receive).not.toHaveBeenCalled();
    expect(await transport.changes('owner', 'serviceOrders', 3)).toEqual(changes);
    expect(requestOwnerJson).toHaveBeenLastCalledWith('/api/data-engine/changes/serviceOrders?after=3', expect.objectContaining({
      headers: { 'x-engine-action-clock': 'challenge' },
    }));
    expect(receive).toHaveBeenCalledWith('owner', 1_800_000_000_001);
  });

  it('asks no clock of a change feed whose collection keeps no action time', async () => {
    const begin = jest.fn();
    jest.mocked(requestOwnerJson).mockClear().mockResolvedValueOnce({ status: 200, value: { snapshots: [], cursor: 0, version: 0, hasMore: false } });
    await createHttpEngineTransport({ begin }).changes('owner', 'studyMaterials', 0);
    expect(begin).not.toHaveBeenCalled();
    expect(jest.mocked(requestOwnerJson).mock.calls[0][1]).not.toHaveProperty('headers');
  });

  it('accepts all tombstones of a large confirmed topic and refuses incomplete or substituted evidence', async () => {
    const places = Array.from({ length: 150 }, (_, index) => ({ id: `place-${index}`, opening: '{}', generation: `g-${index}` }));
    const topic: DataCommand = {
      protocol: 1, operationId: 'op', owner: 'owner', resource: { collection: 'occasionTopics', id: 'large' },
      generation: 'topic-generation', dependsOn: [], kind: 'relation', relation: 'occasion-topic-delete',
      baseline: { name: 'Large topic' }, places,
    };
    const metadata = { protocol: 1 as const, generation: topic.generation!, revision: 2, deleted: true, operationId: 'op' };
    const affected = places.map(({ id, generation }) => ({ resource: { collection: 'occasionPlaces', id }, metadata: { ...metadata, generation } }));
    const result = { kind: 'acknowledged', operationId: 'op',
      snapshot: { resource: topic.resource, metadata, value: null }, affected };
    const relatedSnapshots = affected.map(effect => ({ ...effect, value: null }));
    const transport = createHttpEngineTransport();
    for (const receipt of [result, { ...result, relatedSnapshots }]) {
      jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: receipt });
      await expect(transport.send(topic)).resolves.toEqual(receipt);
    }
    const original = affected[0];
    const bad = [
      affected.slice(1),
      [...affected.slice(1), affected[1]],
      [{ ...original, resource: { ...original.resource, id: 'not-confirmed' } }, ...affected.slice(1)],
      [{ ...original, metadata: { ...original.metadata, deleted: false } }, ...affected.slice(1)],
      [{ ...original, metadata: { ...original.metadata, generation: 'other' } }, ...affected.slice(1)],
    ];
    for (const effects of bad) {
      jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: { ...result, affected: effects } });
      await expect(transport.send(topic)).rejects.toMatchObject({ code: 'data-loss' });
    }
  });

  it('preserves proven related snapshots and rejects incomplete, ambiguous or foreign participant evidence', async () => {
    const metadata = { ...snapshot.metadata!, operationId: 'op' };
    const related: ResourceSnapshot = { resource: { collection: 'series', id: 'secondary' }, value: { userId: 'owner', theme: 'Related' }, metadata };
    const effect = { resource: related.resource, metadata };
    const result = { kind: 'acknowledged', operationId: 'op', snapshot, affected: [effect], relatedSnapshots: [related] };
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: result });
    expect(await createHttpEngineTransport().send(command)).toEqual(result);
    const second = { ...related, resource: { ...related.resource, id: 'second' } };
    for (const invalid of [
      { relatedSnapshots: [] }, { affected: undefined },
      { relatedSnapshots: [related, related], affected: [effect, effect] },
      { relatedSnapshots: [related, second], affected: [effect, effect] },
      { relatedSnapshots: [{ ...related, metadata: { ...metadata, generation: 'other' } }] },
      { affected: [{ ...effect, metadata: { ...metadata, revision: 2 } }] },
      { affected: [{ ...effect, metadata: { ...metadata, deleted: true } }] },
      { affected: [{ ...effect, metadata: { ...metadata, operationId: 'other' } }] },
      { relatedSnapshots: [{ ...related, value: { userId: 'other' } }] },
      { relatedSnapshots: [{ ...related, resource: snapshot.resource }], affected: [{ resource: snapshot.resource, metadata }] },
      { relatedSnapshots: [{ ...related, resource: { collection: 'secret', id: 'x' } }], affected: [{ resource: { collection: 'secret', id: 'x' }, metadata }] },
    ]) {
      jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: { ...result, ...invalid } });
      await expect(createHttpEngineTransport().send(command)).rejects.toMatchObject({ code: 'data-loss' });
    }
  });
  it('keeps the authored opening when decoding a reference conflict', async () => {
    const phone = { id: 'phone-ref', bible: 'kjv', book: 'John', chapter: 3, fromVerse: 17 };
    const saved = { ...phone, id: 'saved-ref', fromVerse: 16 };
    const list = (value: typeof phone[]) => ({ exists: true, value });
    const update: DataCommand = { protocol: 1, owner: 'owner', operationId: 'reference-edit', resource: command.resource,
      kind: 'update', generation: 'g1', dependsOn: [],
      changes: [{ path: ['scriptureRefs'], before: list([{ ...phone, fromVerse: 16 }]), after: list([phone]) }] };
    const result = { kind: 'conflict', operationId: update.operationId, snapshot: { ...snapshot,
      value: { ...snapshot.value, scriptureRefs: [saved] } },
    conflicts: [{ path: ['scriptureRefs'], code: 'study-note-reference-review', base: list([saved]),
      mine: list([{ ...phone, id: saved.id }]), theirs: list([saved]), studyNoteReferenceOpening: list([phone]) }] };
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: result });
    expect(await createHttpEngineTransport().send(update)).toEqual(result);
  });

  it('keeps both projected versions of a question list from the HTTP reply', async () => {
    const resource = { collection: 'hardQuestions', id: 'question-one' };
    const list = (value: string[]) => ({ exists: true, value });
    const update: DataCommand = { protocol: 1, owner: 'owner', operationId: 'question-words', resource,
      kind: 'update', generation: 'g1', dependsOn: [],
      changes: [{ path: ['alternates'], before: list(['Contested']), after: list(['Phone']) }] };
    const result = { kind: 'conflict', operationId: update.operationId, snapshot: { ...snapshot, resource,
      value: { userId: 'owner', title: 'Question', alternates: ['Contested', 'Computer'] } },
    conflicts: [{ path: ['alternates'], base: list(['Contested']), mine: list(['Phone']), theirs: list(['Contested', 'Computer']),
      hardQuestionListVersions: { local: list(['Computer', 'Phone']), remote: list(['Contested', 'Computer', 'Phone']), undecided: ['Contested'] } }] };
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: result });
    expect(await createHttpEngineTransport().send(update)).toEqual(result);
  });

  it('preserves the original committed metadata when a replay snapshot is newer', async () => {
    const committed = { ...snapshot.metadata!, operationId: 'op' };
    const current = { ...snapshot, metadata: { ...committed, revision: 2, operationId: 'later' } };
    const result = { kind: 'acknowledged', operationId: 'op', snapshot: current, committed };
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: result });
    expect(await createHttpEngineTransport().send(command)).toEqual(result);
    for (const invalid of [{ ...committed, revision: 3 }, { ...committed, generation: 'other' },
      { ...committed, operationId: 'other' }, { ...committed, deleted: true }]) {
      jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: { ...result, committed: invalid } });
      await expect(createHttpEngineTransport().send(command)).rejects.toMatchObject({ code: 'data-loss' });
    }
  });

  it('preserves causal operation metadata and relation effects in acknowledged receipts', async () => {
    const metadata = { ...snapshot.metadata!, operationId: 'operation-1' };
    const result = { kind: 'acknowledged', operationId: 'op', snapshot: { ...snapshot, metadata }, affected: [{ resource: { collection: 'sermons', id: 'sermon' }, metadata }] };
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: result });
    expect(await createHttpEngineTransport().send(command)).toEqual(result);
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: { ...result, snapshot: { ...snapshot, metadata: { ...metadata, operationId: 'bad/id' } } } });
    await expect(createHttpEngineTransport().send(command)).rejects.toMatchObject({ code: 'data-loss' });
  });

  beforeEach(() => { jest.mocked(resolveOwnerUid).mockReturnValue('owner'); });
  it('never accepts an older worker cache entry as a fresh document answer', async () => {
    let online = true;
    const cached = new Set<string>();
    jest.mocked(requestOwnerJson).mockImplementation(async url => {
      if (online) cached.add(url);
      else if (!cached.has(url)) throw Object.assign(new Error('Network unavailable'), { code: 'unavailable' });
      return { status: 200, value: snapshot as never };
    });
    const transport = createHttpEngineTransport();
    expect(await transport.read('owner', command.resource, { fresh: true })).toEqual(snapshot);
    online = false;
    await expect(transport.read('owner', command.resource, { fresh: true })).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('sends authenticated commands and validates successful snapshots', async () => {
    const result = { kind: 'acknowledged', operationId: 'op', snapshot };
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: result });
    expect(await createHttpEngineTransport().send(command)).toEqual(result);
    expect(requestOwnerJson).toHaveBeenCalledWith('/api/data-engine/commands', expect.objectContaining({ method: 'POST', payload: command }));
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: snapshot });
    expect(await createHttpEngineTransport().read('owner', command.resource)).toEqual(snapshot);
    expect(requestOwnerJson).toHaveBeenLastCalledWith('/api/data-engine/documents/studyNotes/one', expect.objectContaining({ method: 'GET', answerStatuses: [] }));
  });
  it.each([
    ['hard-question-evidence', false], ['hard-question-group-title', false],
    ['hard-question-evidence', true], ['hard-question-group-title', true],
  ] as const)(
    'keeps %s queued through an older server without falling back (provisional: %s)', async (capability, provisional) => {
      const change = (value: string) => ({ exists: true, value });
      const captured: DataCommand = capability === 'hard-question-evidence'
        ? { ...command, kind: 'update', resource: { collection: 'hardQuestions', id: 'question' },
          generation: 'birth', changes: [{ path: ['title'], before: change('First'), after: change('Second') }],
          hardQuestionFieldActions: { title: { observedRevision: 1, time: provisional ? stamp : null } } }
        : { ...command, kind: 'update', resource: { collection: 'hardQuestionThemes', id: 'theme' },
          generation: 'birth', changes: [{ path: ['groups'], before: { exists: true, value: [{ id: 'group', title: 'First' }] },
            after: { exists: true, value: [{ id: 'group', title: 'Second' }] } }],
          hardQuestionGroupTitleActions: { title: { rowId: 'group', rowCreatedAt: 'group', observedRevision: 1,
            before: 'First', after: 'Second', time: provisional ? stamp : null } } };
      const protectedCommand = prepareCommandActionTimes(captured);
      const accepted = { kind: 'acknowledged', operationId: protectedCommand.operationId,
        snapshot: { ...snapshot, resource: protectedCommand.resource } };
      const endpoint = `/api/data-engine/commands/${capability}`;
      const older = Object.assign(new Error('Route unavailable on older server'), { code: 'not-found' });
      jest.mocked(requestOwnerJson).mockClear().mockImplementationOnce(async url => {
        if (url === endpoint) throw older;
        return { status: 200, value: accepted as never };
      });
      const transport = createHttpEngineTransport({ begin: jest.fn(), deliveryWitness: () => witness });
      await expect(transport.send(protectedCommand)).rejects.toBe(older);
      expect(requestOwnerJson).toHaveBeenCalledTimes(1);
      expect(requestOwnerJson).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: 'POST', payload: protectedCommand }));
      jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: accepted });
      expect(await transport.send(protectedCommand)).toEqual(accepted);
      expect(requestOwnerJson).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({ payload: protectedCommand }));
    });
  it.each([
    { kind: 'refused', operationId: 'op', code: 'denied' },
    { kind: 'blocked', operationId: 'op', dependencies: ['before'] },
    { kind: 'conflict', operationId: 'op', snapshot, conflicts: [{ path: ['text'], base: { exists: false }, mine: { exists: true, value: 'mine' }, theirs: { exists: true, value: 'remote' } }] },
    { kind: 'deleted', operationId: 'op', snapshot: { ...snapshot, value: null, metadata: { ...snapshot.metadata, deleted: true } } },
  ])('retains protocol refusal $kind', async result => {
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 409, value: result });
    expect(await createHttpEngineTransport().send(command)).toEqual(result);
  });
  it('retains the explicit field comparison code through the HTTP response', async () => {
    const result = { kind: 'conflict', operationId: 'op', snapshot, conflicts: [{
      path: ['text'], code: 'authored-list-review', base: { exists: true, value: [] },
      mine: { exists: true, value: ['A'] }, theirs: { exists: true, value: ['B'] },
    }] };
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 409, value: result });
    expect(await createHttpEngineTransport().send(command)).toEqual(result);
  });

  it('retains an exact series membership comparison through the HTTP refusal', async () => {
    const resource = { collection: 'series', id: 'alpha' };
    const ref = { type: 'sermon' as const, refId: 's1' };
    const assign: DataCommand = { ...command, resource, kind: 'relation', relation: 'series-membership',
      edits: [{ resource, generation: null, beforeItems: [], afterItems: [{ ...ref, id: 'sermon-s1', position: 1 }],
        membership: { time: null, observedRevision: 0, added: [ref], removed: [] } }] };
    const compared = { ref, label: 'Sermon', proposed: { id: 'alpha', generation: null, label: 'Alpha' },
      stored: { id: 'beta', generation: 'g2', label: 'Beta' } };
    const result = { kind: 'refused', operationId: 'op', code: 'membership-already-assigned', seriesMembershipComparisons: [compared] };
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 409, value: result });
    const transport = createHttpEngineTransport();
    expect(await transport.send(assign)).toEqual(result);
    await expect(transport.send(command)).rejects.toMatchObject({ code: 'data-loss' });
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 409, value: {
      ...result, seriesMembershipComparisons: [{ ...compared, proposed: { ...compared.proposed, id: 'unrelated' } }],
    } });
    await expect(transport.send(assign)).rejects.toMatchObject({ code: 'data-loss' });
  });

  it('classifies invalid or mismatched replies and preserves network error codes', async () => {
    const transport = createHttpEngineTransport();
    for (const value of [{}, { kind: 'acknowledged', operationId: 'other', snapshot }, { kind: 'acknowledged', operationId: 'op', snapshot: { ...snapshot, resource: { ...snapshot.resource, id: 'other' } } }]) {
      jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value });
      await expect(transport.send(command)).rejects.toMatchObject({ code: 'data-loss' });
    }
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: { ...snapshot, resource: { collection: 'wrong', id: 'one' } } });
    await expect(transport.read('owner', command.resource)).rejects.toMatchObject({ code: 'data-loss' });
    jest.mocked(requestOwnerJson).mockRejectedValue(Object.assign(new Error('timeout'), { code: 'deadline-exceeded' }));
    await expect(transport.send(command)).rejects.toMatchObject({ code: 'deadline-exceeded' });
  });
  // Cross-account entry (BUGS.md): a cache on the way (the service worker) can hand back the answer
  // another account got for the same address; a document read must refuse it, as a list does.
  it('refuses a document that belongs to another account', async () => {
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: { ...snapshot, value: { text: 'theirs', userId: 'someone-else' } } });
    await expect(createHttpEngineTransport().read('owner', command.resource)).rejects.toMatchObject({ code: 'data-loss' });
  });
  it('checks the explicit owner before request and again after reply', async () => {
    jest.mocked(resolveOwnerUid).mockReturnValue('other');
    await expect(createHttpEngineTransport().send(command)).rejects.toMatchObject({ code: 'unauthenticated' });
    jest.mocked(resolveOwnerUid).mockReturnValueOnce('owner').mockReturnValue('other');
    jest.mocked(requestOwnerJson).mockResolvedValue({ status: 200, value: snapshot });
    await expect(createHttpEngineTransport().read('owner', command.resource)).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('requests owner-scoped list pages and incremental changes with encoded cursors', async () => {
    const transport = createHttpEngineTransport();
    const document = { ...snapshot, resource: { collection: 'studyNotes', id: 'c' }, value: { userId: 'owner', content: 'mine' } };
    const page = { snapshots: [document], nextCursor: 'c', version: 7 };
    jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: page });
    expect(await transport.list('owner', 'studyNotes', { limit: 2, cursor: 'a b' })).toEqual(page);
    expect(requestOwnerJson).toHaveBeenLastCalledWith('/api/data-engine/collections/studyNotes?limit=2&cursor=a+b', expect.objectContaining({ method: 'GET', answerStatuses: [] }));
    const changes = { snapshots: [document], cursor: 7, version: 9, hasMore: true };
    jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: changes });
    expect(await transport.changes('owner', 'studyNotes', 5, { limit: 2 })).toEqual(changes);
    expect(requestOwnerJson).toHaveBeenLastCalledWith('/api/data-engine/changes/studyNotes?after=5&limit=2', expect.objectContaining({ method: 'GET', answerStatuses: [] }));
    jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: { snapshots: [], nextCursor: null, version: 0 } });
    await transport.list('owner', 'studyNotes');
    expect(requestOwnerJson).toHaveBeenLastCalledWith('/api/data-engine/collections/studyNotes', expect.any(Object));
    jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: { snapshots: [], cursor: 0, version: 1, hasMore: true, resetRequired: true } });
    expect(await transport.changes('owner', 'studyNotes', 0)).toMatchObject({ resetRequired: true });
    expect(requestOwnerJson).toHaveBeenLastCalledWith('/api/data-engine/changes/studyNotes?after=0', expect.any(Object));
  });

  it('validates collection options before issuing requests', async () => {
    const transport = createHttpEngineTransport(); jest.mocked(requestOwnerJson).mockClear();
    for (const options of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { cursor: 'bad/id' }]) {
      await expect(transport.list('owner', 'studyNotes', options)).rejects.toMatchObject({ code: 'invalid-argument' });
    }
    await expect(transport.list('owner', '_dataEngineHeads')).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(transport.changes('owner', 'studyNotes', -1)).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(transport.changes('owner', 'studyNotes', Number.MAX_SAFE_INTEGER + 1)).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(requestOwnerJson).not.toHaveBeenCalled();
  });

  it('rejects malformed, duplicate and cross-owner collection responses', async () => {
    const transport = createHttpEngineTransport();
    const document = { ...snapshot, resource: { collection: 'studyNotes', id: 'one' }, value: { userId: 'owner' } };
    for (const value of [
      { snapshots: [document], nextCursor: null, version: -1 },
      { snapshots: [document, document], nextCursor: null, version: 1 },
      { snapshots: [{ ...document, value: { userId: 'other' } }], nextCursor: null, version: 1 },
      { snapshots: [{ ...document, resource: { collection: 'sermons', id: 'one' } }], nextCursor: null, version: 1 },
    ]) {
      jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value });
      await expect(transport.list('owner', 'studyNotes')).rejects.toMatchObject({ code: 'data-loss' });
    }
    jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: { snapshots: [document], cursor: 1.5, version: 2, hasMore: true } });
    await expect(transport.changes('owner', 'studyNotes', 0)).rejects.toMatchObject({ code: 'data-loss' });
  });

  it('supports owner-ID and read-only ownerId collections while retaining the owner fence after replies', async () => {
    const transport = createHttpEngineTransport();
    const user = { ...snapshot, resource: { collection: 'users', id: 'owner' }, value: { language: 'en' } };
    jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: { snapshots: [user], nextCursor: null, version: 1 } });
    expect((await transport.list('owner', 'users')).snapshots).toEqual([user]);
    const link = { ...snapshot, resource: { collection: 'studyNoteShareLinks', id: 'link' }, value: { ownerId: 'owner' } };
    jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: { snapshots: [link], nextCursor: null, version: 1 } });
    expect((await transport.list('owner', 'studyNoteShareLinks')).snapshots).toEqual([link]);
    jest.mocked(resolveOwnerUid).mockReturnValueOnce('owner').mockReturnValueOnce('other');
    jest.mocked(requestOwnerJson).mockResolvedValueOnce({ status: 200, value: { snapshots: [], cursor: 1, version: 1, hasMore: false } });
    await expect(transport.changes('owner', 'studyNotes', 0)).rejects.toMatchObject({ code: 'unauthenticated' });
  });
});


const now = 1_800_000_200_000;
const witness = { wallMs: now - 100, offsetMs: 0, marginMs: 2 };
const stamp = { earliestMs: now - 120_002, latestMs: now - 59_998, provisionalOffsetMs: 0 };
const queued: DataCommand = {
  ...command, kind: 'update',
  changes: [{ path: ['title'], before: { exists: true, value: 'First' }, after: { exists: true, value: 'New' } }],
  studyNoteTitleAction: { observedRevision: 1, time: null },
  provisionalActionTimes: [{ path: ['studyNoteTitleAction', 'time'], stamp }],
};

describe('First delivery of a queued provisional clock', () => {
  const request = jest.mocked(requestOwnerJson);
  const measure = jest.mocked(knockNow);
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
    measure.mockReset().mockResolvedValue('unreachable');
    request.mockReset().mockResolvedValue({ status: 200, value: { kind: 'acknowledged', operationId: 'op', snapshot } });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('measures the clock before the first queued POST after an online restart', async () => {
    let fresh: typeof witness | undefined;
    let finish!: () => void;
    measure.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => { fresh = witness; resolve('reached'); };
    }));
    const transport = createHttpEngineTransport({ begin: jest.fn(), deliveryWitness: () => fresh });
    const delivery = transport.send(queued);
    await Promise.resolve();
    expect(measure).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
    finish();
    await expect(delivery).resolves.toMatchObject({ kind: 'acknowledged' });
    expect(request).toHaveBeenCalledWith('/api/data-engine/commands', expect.objectContaining({
      payload: queued, headers: { 'x-engine-device-clock': String(now), 'x-engine-device-clock-witness': [witness.wallMs, 0, 2].join(':') },
    }));
  });

  it('refreshes an older witness before sending an edit made just after reconnect', async () => {
    const capture = now - 50;
    const time = { earliestMs: capture - 30_002, latestMs: capture + 30_002, provisionalOffsetMs: 0 };
    const edit = prepareCommandActionTimes({ ...queued, studyNoteTitleAction: { observedRevision: 1, time } });
    let measured = witness;
    measure.mockImplementationOnce(async () => {
      measured = { wallMs: now - 10, offsetMs: 0, marginMs: 5 };
      return 'reached';
    });

    await createHttpEngineTransport({ begin: jest.fn(), deliveryWitness: () => measured }).send(edit);

    expect(measure).toHaveBeenCalledTimes(1);
    const headers = new Headers(request.mock.calls[0][1].headers);
    const [wallMs, offsetMs, marginMs] = (headers.get('x-engine-device-clock-witness') ?? '').split(':').map(Number);
    const admitted = admitCommandActionTimes(edit, validatedClockAdmission({
      receivedAtMs: now, deviceWallMs: Number(headers.get('x-engine-device-clock')), witness: { wallMs, offsetMs, marginMs },
    }));
    expect(admitted).toMatchObject({ studyNoteTitleAction: { time: { earliestMs: time.earliestMs, latestMs: now } } });
  });

  it('caps the wait for a hanging probe and sends ordinary commands immediately', async () => {
    jest.useFakeTimers();
    measure.mockReturnValue(new Promise(() => {}));
    const stale = { ...witness, wallMs: now - 91_000 };
    const transport = createHttpEngineTransport({ begin: jest.fn(), deliveryWitness: () => stale });
    const waiting = transport.send(queued);
    await jest.advanceTimersByTimeAsync(MAX_CLOCK_ROUND_TRIP_MS - 1);
    expect(request).not.toHaveBeenCalled();
    await transport.send(command);
    expect(request.mock.calls[0][1]).not.toHaveProperty('headers');
    expect(request.mock.calls[0][1].payload).toBe(command);
    await jest.advanceTimersByTimeAsync(1);
    await waiting;
    expect(request.mock.calls[1][1].payload).toBe(queued);
    expect(request.mock.calls[1][1].headers).not.toHaveProperty('x-engine-device-clock-witness');
    // A second command shares the exhausted deadline of the same in-flight probe.
    await transport.send(queued);
    expect(measure).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it.each(['rejects', 'throws', 'is unreachable'])('sends the unchanged body when measurement %s', async failure => {
    if (failure === 'rejects') measure.mockRejectedValueOnce(new Error('Network failure'));
    if (failure === 'throws') measure.mockImplementationOnce(() => { throw new Error('Probe unavailable'); });
    const transport = createHttpEngineTransport({ begin: jest.fn() });
    await expect(transport.send(queued)).resolves.toMatchObject({ kind: 'acknowledged' });
    expect(request).toHaveBeenCalledWith('/api/data-engine/commands', expect.objectContaining({
      payload: queued, headers: { 'x-engine-device-clock': String(now) },
    }));
    expect(measure).toHaveBeenCalledTimes(1);
  });

  it.each(['blocked', 'full', 'corrupted'])('delivers an existing queued command with %s calibration storage', async mode => {
    const store = {
      getItem: jest.fn(() => {
        if (mode === 'blocked') throw new Error('Blocked');
        return mode === 'corrupted' ? '{' : null;
      }),
      setItem: jest.fn(() => { throw new Error('Cannot write'); }),
    };
    const boot = () => createActionClock(() => ({ wallMs: now, elapsedMs: 0, originMs: 1 }), () => 'probe', store);
    boot().begin().receive('owner', now);
    const clock = boot();
    expect(clock.capture('owner')).toBeUndefined();
    store.getItem.mockClear();
    store.setItem.mockClear();
    const transport = createHttpEngineTransport(clock);
    await transport.send(queued);
    await transport.send(command);
    expect(request.mock.calls.map(([, options]) => options.payload)).toEqual([queued, command]);
    expect(store.getItem).not.toHaveBeenCalled();
    expect(store.setItem).not.toHaveBeenCalled();
  });

  it('retries the same body on the ordinary route with the current delivery reading', async () => {
    request.mockRejectedValueOnce(new Error('Lost answer'));
    const begin = jest.fn();
    const transport = createHttpEngineTransport({ begin, deliveryWitness: () => witness });
    await expect(transport.send(queued)).rejects.toThrow('Lost answer');
    jest.mocked(Date.now).mockReturnValue(now + 30);
    await expect(transport.send(queued)).resolves.toMatchObject({ kind: 'acknowledged' });
    expect(request.mock.calls.map(([route, options]) => [route, options.payload, options.headers])).toEqual(
      [now, now + 30].map(wall => ['/api/data-engine/commands', queued, {
        'x-engine-device-clock': String(wall), 'x-engine-device-clock-witness': [witness.wallMs, 0, 2].join(':'),
      }]),
    );
    expect(request.mock.calls[0][1].payload).toBe(request.mock.calls[1][1].payload);
    expect(measure).not.toHaveBeenCalled();
    expect(begin).not.toHaveBeenCalled();
  });
});
