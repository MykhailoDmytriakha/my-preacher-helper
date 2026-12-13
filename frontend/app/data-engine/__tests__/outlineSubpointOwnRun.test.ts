import { initializeCommit } from '../atomicCommits';
import { captureOutlineSubpointMove } from '../outlineSubpointMove';

import type { CommitRequest } from '../commits';
import type { DocumentData, ResourceSnapshot } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

/**
 * WHEN A QUEUED SUB-POINT MOVE MAY NAME THE ANSWER TO THE COMMAND BEFORE IT (`outlineSubpointSeen`).
 * The gesture was made before that answer came, so its stamp names an older revision. The prepared command names
 * the answer's revision only when both hold: every revision since the one the gesture named is this device's own
 * writing (`ownRun`), and the answer shows every sub-point where the gesture found it. The chains through the
 * device queue and the command server are in `scenarios/ownSubpointMoveChain.test.ts`; here are the edges a
 * chain cannot reach.
 */
const resource = { collection: 'sermons', id: 'sermon' };
const metadata = { protocol: 1 as const, generation: 'g', deleted: false };
const sub = (id: string, position: number) => ({ id, text: id, position });
const plan = (welcome: string[], grace: string[]) => ({
  introduction: [{ id: 'welcome', text: 'Welcome', subPoints: welcome.map((id, index) => sub(id, (index + 1) * 1000)) }],
  main: [{ id: 'grace', text: 'Grace', subPoints: grace.map((id, index) => sub(id, (index + 1) * 1000)) }], conclusion: [],
});
const value = (welcome: string[], grace: string[]): DocumentData => ({ userId: 'owner', title: 'Sermon', outline: plan(welcome, grace) as unknown as DocumentData });
const saved = (revision: number, document: DocumentData, operationId?: string): ResourceSnapshot =>
  ({ resource, value: document, metadata: { ...metadata, revision, ...(operationId && { operationId }) } });
function request(id: string, after: DocumentData, baseline: ResourceSnapshot, predecessor: string | null = null): CommitRequest {
  return { id, owner: 'owner', editorId: 'editor', editGeneration: 1, predecessor, baseline, working: baseline, value: after, intended: after,
    initialized: false, command: null, submitted: null, state: 'queued', sequence: 0, revision: 0, result: null, unfinalized: [] };
}
const answered = (record: CommitRequest, answer: ResourceSnapshot): CommitRequest =>
  ({ ...record, state: 'acknowledged', working: answer, result: { kind: 'acknowledged', operationId: record.id, snapshot: answer } });

// Revision 1: «hook», «question» under «welcome»; «given» under «grace». The person, without an answer yet,
// swaps the two (an ordinary write), then carries «question» under «grace» (a signed move that names revision 1).
const opening = saved(1, value(['hook', 'question'], ['given']));
const swappedValue = value(['question', 'hook'], ['given']), movedValue = value(['hook'], ['given', 'question']);
const swap = request('swap', swappedValue, opening);
const move = (observedRevision = 1): CommitRequest => ({ ...request('move', movedValue, opening, 'swap'),
  outlineSubpointMoves: [captureOutlineSubpointMove(swappedValue.outline, movedValue.outline, 'question', observedRevision, null)!] });
const prepared = (predecessor: CommitRequest, record = move()) => initializeCommit(record, [predecessor, record])!;

it('names the answer when it is the device\'s own writing right after the revision the gesture named', () => {
  const ready = prepared(answered(swap, saved(2, swappedValue, 'swap')));
  expect(ready).toMatchObject({ outlineSubpointSeen: 2, ownRun: { base: 1, head: 2 } });
  // The stamp itself stays as the hand made it.
  expect(ready.outlineSubpointMoves![0].observedRevision).toBe(1);
});

it('names nothing when the answer\'s revision is somebody else\'s writing', () => {
  // The own command changed nothing on the server; the answer is a copy another device wrote, sub-points in place.
  const ready = prepared(answered(swap, saved(2, swappedValue, 'other-device')));
  expect(ready).not.toHaveProperty('outlineSubpointSeen');
  expect(ready).not.toHaveProperty('ownRun');
});

it.each([false, true])('checks where the hand saw the sub-points before naming a queued answer (same display %s)', same => {
  const outline = plan(['question', 'hook'], ['given']);
  const children = outline.introduction[0].subPoints;
  if (same) children.reverse();
  else children[0].position = 3000;
  const answer = { ...swappedValue, outline };
  const ready = prepared(answered(swap, saved(2, answer, 'swap')));
  expect(ready.outlineSubpointSeen).toBe(same ? 2 : undefined);
  expect(prepared(answered(swap, saved(2, answer, 'phone'))).outlineSubpointSeen).toBeUndefined();
});

it('names nothing when another device wrote between the revision the gesture named and the answer', () => {
  const ready = prepared(answered(swap, saved(3, swappedValue, 'swap')));
  expect(ready).not.toHaveProperty('outlineSubpointSeen');
  expect(ready.ownRun).toEqual({ base: 2, head: 3 });
});

it('names nothing when the answer shows a sub-point elsewhere than the gesture found it', () => {
  // The server's copy after the own command holds the two in the other order (it merged, or placed them itself).
  const ready = prepared(answered(swap, saved(2, value(['hook', 'question'], ['given']), 'swap')));
  expect(ready).not.toHaveProperty('outlineSubpointSeen');
});

it.each([
  ['a save by another device', saved(1, swappedValue, 'phone')],
  ['an intervening save', saved(2, swappedValue, 'swap')],
  ['a different order', saved(1, opening.value!, 'swap')],
] as const)('does not claim an own adoption on %s', (_label, answer) => {
  const old = { ...opening, metadata: null };
  const first = request('swap', swappedValue, old);
  const ready = prepared(answered(first, answer), { ...move(0), baseline: old });
  expect(ready).not.toHaveProperty('outlineSubpointSeen');
  expect(ready.baseline.metadata).toBeNull();
});

describe('a run of several own commands', () => {
  // A third step before the move: a sub-point is added. The command before the move was itself prepared on an answer.
  const addedValue = value(['question', 'hook'], ['given', 'kept']), finalValue = value(['hook'], ['given', 'kept', 'question']);
  const add = (run: CommitRequest['ownRun']): CommitRequest => ({ ...request('add', addedValue, opening, 'swap'), ...(run && { ownRun: run }) });
  const last: CommitRequest = { ...request('move', finalValue, opening, 'add'),
    outlineSubpointMoves: [captureOutlineSubpointMove(addedValue.outline, finalValue.outline, 'question', 1, null)!] };

  it('reaches back through each answer that came right after the one before', () => {
    const ready = prepared(answered(add({ base: 1, head: 2 }), saved(3, addedValue, 'add')), last);
    expect(ready).toMatchObject({ outlineSubpointSeen: 3, ownRun: { base: 1, head: 3 } });
  });

  it('starts anew where another device wrote in between, and then names nothing for an older gesture', () => {
    const ready = prepared(answered(add({ base: 1, head: 2 }), saved(4, addedValue, 'add')), last);
    expect(ready.ownRun).toEqual({ base: 3, head: 4 });
    expect(ready).not.toHaveProperty('outlineSubpointSeen');
  });

  it('forgets what an earlier preparation noted when the command is prepared again on another answer', () => {
    const stale: CommitRequest = { ...last, outlineSubpointSeen: 3, ownRun: { base: 1, head: 3 } };
    const ready = prepared(answered(add({ base: 1, head: 2 }), saved(4, addedValue, 'other-device')), stale);
    expect(ready).not.toHaveProperty('outlineSubpointSeen');
    expect(ready).not.toHaveProperty('ownRun');
  });
});

it('keeps the run through a command that changed nothing: it is answered with the copy it was prepared on', () => {
  // «again» repeats the plan as it already stands: the answer is revision 2 still, written by «swap».
  const again: CommitRequest = { ...request('again', swappedValue, opening, 'swap'), ownRun: { base: 1, head: 2 } };
  const later: CommitRequest = { ...move(), predecessor: 'again' };
  const ready = prepared(answered(again, saved(2, swappedValue, 'swap')), later);
  expect(ready).toMatchObject({ outlineSubpointSeen: 2, ownRun: { base: 1, head: 2 } });
});

it('compares with the operation the server committed for the command, not with the name the queue gave it', () => {
  // A retried delivery is committed under another operation id: the receipt says which (`committed`), and the
  // answer's head names that one.
  const answer = saved(2, swappedValue, 'swap~2');
  const retried: CommitRequest = { ...answered(swap, answer),
    result: { kind: 'acknowledged', operationId: 'swap', snapshot: answer, committed: answer.metadata! } };
  expect(prepared(retried)).toMatchObject({ outlineSubpointSeen: 2, ownRun: { base: 1, head: 2 } });
  // A replayed receipt proves the own operation, but the copy it returns was written by another device since.
  const newer = saved(3, swappedValue, 'other-device');
  const replayed: CommitRequest = { ...answered(swap, newer),
    result: { kind: 'acknowledged', operationId: 'swap', snapshot: newer, committed: answer.metadata! } };
  expect(prepared(replayed)).not.toHaveProperty('outlineSubpointSeen');
});

it('drops what an earlier preparation noted from a command of any kind', () => {
  // An ordinary command, prepared again behind an answer that is somebody else's writing.
  const ordinary: CommitRequest = { ...request('title', { ...swappedValue, title: 'Renamed' }, opening, 'swap'), outlineSubpointSeen: 2, ownRun: { base: 1, head: 2 } };
  const ready = prepared(answered(swap, saved(5, swappedValue, 'other-device')), ordinary);
  expect(ready).not.toHaveProperty('outlineSubpointSeen');
  expect(ready).not.toHaveProperty('ownRun');
});

