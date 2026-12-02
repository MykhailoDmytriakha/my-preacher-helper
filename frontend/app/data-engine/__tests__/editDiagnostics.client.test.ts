import { buildDiagnosticReport, recordDiagnostic } from '@/utils/appDiagnostics';

import { watchEditQueue } from '../editDiagnostics.client';

import type { JournalEntry } from '../types';

jest.mock('@/utils/appDiagnostics', () => ({
  ...jest.requireActual('@/utils/appDiagnostics'),
  recordDiagnostic: jest.fn(),
}));

function fakeEngine() {
  let pending: JournalEntry[] = [];
  const listeners = new Set<() => void>();
  return {
    getPending: () => pending,
    subscribePending: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    set(next: JournalEntry[]) { pending = next; listeners.forEach(listener => listener()); },
  };
}
const entry = (operationId: string, state: JournalEntry['state'], collection = 'studyNotes', createdAt = Date.now() - 1500) =>
  ({ command: { operationId, resource: { collection, id: 'private-document-id' } }, state, createdAt, attempts: 0 }) as unknown as JournalEntry;

beforeEach(() => {
  jest.mocked(recordDiagnostic).mockClear();
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: jest.fn(() => ({ matches: false })) });
});

/**
 * WHAT THE PERSON DID, AS THE QUEUE SAW IT (owner, 2026-10-10: the report must let us reproduce a bug).
 * Each edit leaves a short trail — queued, then delivered or what stopped it — with the collection and
 * the time it took, never the document or its words.
 */
it('tells the path of each edit: queued, then delivered or what stopped it', () => {
  const engine = fakeEngine();
  const stop = watchEditQueue(engine);
  engine.set([entry('a', 'queued')]);
  engine.set([entry('a', 'sending')]);
  engine.set([entry('a', 'acknowledged')]);
  engine.set([]);
  engine.set([entry('b', 'queued', 'sermons')]);
  engine.set([entry('b', 'conflict', 'sermons')]);
  expect(jest.mocked(recordDiagnostic).mock.calls).toEqual([
    ['edit', { collection: 'studyNotes', result: 'queued' }],
    ['edit', { collection: 'studyNotes', result: 'delivered', elapsedMs: expect.any(Number) }],
    ['edit', { collection: 'sermons', result: 'queued' }],
    ['edit', { collection: 'sermons', result: 'conflict', elapsedMs: expect.any(Number) }],
  ]);
  expect(JSON.stringify(jest.mocked(recordDiagnostic).mock.calls)).not.toContain('private-document-id');

  stop();
  engine.set([]);
  expect(recordDiagnostic).toHaveBeenCalledTimes(4);
});

// The real engine shows queued → acknowledged → gone; only the acknowledgement proves delivery.
it('calls an edit delivered on the acknowledgement, and an edit that only vanished — cancelled in another tab — left', () => {
  const engine = fakeEngine();
  const stop = watchEditQueue(engine);
  engine.set([entry('a', 'queued')]);
  engine.set([entry('a', 'acknowledged')]);
  engine.set([]);
  engine.set([entry('b', 'queued')]);
  engine.set([]);
  expect(jest.mocked(recordDiagnostic).mock.calls).toEqual([
    ['edit', { collection: 'studyNotes', result: 'queued' }],
    ['edit', { collection: 'studyNotes', result: 'delivered', elapsedMs: expect.any(Number) }],
    ['edit', { collection: 'studyNotes', result: 'queued' }],
    ['edit', { collection: 'studyNotes', result: 'left', elapsedMs: expect.any(Number) }],
  ]);
  stop();
});

it('does not call an edit delivered when it only left the view with a change of account', () => {
  const engine = fakeEngine();
  let owner: string | null = 'owner-a';
  const stop = watchEditQueue(engine, () => owner);
  engine.set([entry('a', 'queued')]);
  owner = null;
  engine.set([]);
  expect(jest.mocked(recordDiagnostic).mock.calls).toEqual([['edit', { collection: 'studyNotes', result: 'queued' }]]);
  stop();
});

it('puts the queue as it stands into the report', () => {
  const engine = fakeEngine();
  const stop = watchEditQueue(engine);
  engine.set([entry('a', 'queued'), entry('b', 'unknown', 'sermons', Date.now() - 90_000)]);
  expect(buildDiagnosticReport().edits).toEqual({
    pending: 2,
    byState: { queued: 1, unknown: 1 },
    byCollection: { studyNotes: 1, sermons: 1 },
    oldestAgeMs: expect.any(Number),
  });
  stop();
  expect(buildDiagnosticReport().edits).toBeNull();
});

/**
 * BUG-20261107-outdated-tab-refusal-unexplained: the report said eight edits were "refused" and not why —
 * the reason had to be read from the owner's own device storage. A refusal keeps the server's code: a short
 * word the protocol speaks (`decision-required`), never the document or its words.
 */
it('keeps the code the server refused an edit with', () => {
  const engine = fakeEngine();
  const stop = watchEditQueue(engine);
  const refused = { ...entry('a', 'refused'), result: { kind: 'refused', operationId: 'a', code: 'decision-required' } } as unknown as JournalEntry;
  engine.set([entry('a', 'queued')]);
  engine.set([refused]);
  expect(jest.mocked(recordDiagnostic).mock.calls).toEqual([
    ['edit', { collection: 'studyNotes', result: 'queued' }],
    ['edit', { collection: 'studyNotes', result: 'refused', code: 'decision-required', elapsedMs: expect.any(Number) }],
  ]);
  stop();
});

// BUG-20261201-own-edit-conflict-one-device: a conflict on one iPad said only «conflict», and the field it
// was about could not be told afterwards. Only fields the command itself changes may be named — never a
// document id (even one of letters only) or the words.
it('names the fields a conflict is about, never a document id or its words', () => {
  const engine = fakeEngine();
  const stop = watchEditQueue(engine);
  const conflicted = (operationId: string, command: Record<string, unknown>, conflicts: unknown, collection = 'sermons') => ({
    ...entry(operationId, 'conflict', collection),
    command: { operationId, resource: { collection, id: 'privateDocumentId' }, ...command },
    result: { kind: 'conflict', conflicts },
  }) as unknown as JournalEntry;
  const changes = (...fields: string[]) => fields.map(field => ({ path: [field], before: { exists: false }, after: { exists: true, value: 'My private words' } }));
  engine.set([entry('a', 'queued', 'sermons')]);
  engine.set([conflicted('a', { kind: 'update', changes: changes('outline', 'verse', 'title') },
    [{ path: ['outline', 'introduction'], mine: { exists: true, value: 'My private words' } }, { path: ['verse'] }, { path: ['outline', 'main'] }])]);
  engine.set([entry('b', 'queued', 'series')]);
  engine.set([conflicted('b', { kind: 'relation', relation: 'series-membership' }, [{ path: ['topics', 'items'] }], 'series')]);
  engine.set([entry('c', 'queued', 'series')]);
  engine.set([conflicted('c', { kind: 'relation', relation: 'series-membership' }, [{ path: ['items', 'id:item-a', 'position'] }], 'series')]);
  engine.set([entry('d', 'queued', 'councils')]);
  engine.set([conflicted('d', { kind: 'relation', relation: 'council-carry' }, [{ path: ['lettersOnlyId', 'topics'] }, { path: ['lettersOnlyId'] }], 'councils')]);
  engine.set([entry('e', 'queued', 'sermons')]);
  engine.set([conflicted('e', { kind: 'update', changes: changes('title') }, 'not a list')]);
  expect(jest.mocked(recordDiagnostic).mock.calls).toEqual([
    ['edit', { collection: 'sermons', result: 'queued' }],
    ['edit', { collection: 'sermons', result: 'conflict', source: 'outline-verse', elapsedMs: expect.any(Number) }],
    ['edit', { collection: 'series', result: 'queued' }],
    ['edit', { collection: 'series', result: 'conflict', source: 'items', elapsedMs: expect.any(Number) }],
    ['edit', { collection: 'series', result: 'queued' }],
    ['edit', { collection: 'series', result: 'conflict', source: 'items', elapsedMs: expect.any(Number) }],
    ['edit', { collection: 'councils', result: 'queued' }],
    ['edit', { collection: 'councils', result: 'conflict', source: 'topics', elapsedMs: expect.any(Number) }],
    ['edit', { collection: 'sermons', result: 'queued' }],
    ['edit', { collection: 'sermons', result: 'conflict', elapsedMs: expect.any(Number) }],
  ]);
  expect(JSON.stringify(jest.mocked(recordDiagnostic).mock.calls)).not.toMatch(/private|lettersOnlyId|item-a/i);
  stop();
});
