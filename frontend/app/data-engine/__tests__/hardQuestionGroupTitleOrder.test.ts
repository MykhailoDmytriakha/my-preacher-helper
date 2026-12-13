/** @jest-environment node */
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';
import { installWorldFirestore } from '@test-utils/deviceWorld/firestore';

import { processCommand, readDocument } from '../server';

import type { DataCommand, DocumentData } from '../types';

jest.mock('@/config/firebaseAdminConfig', () => ({ adminDb: { collection: jest.fn(), runTransaction: jest.fn() }, FieldValue: { increment: (amount: number) => ({ __testIncrement: amount }) } }));
jest.mock('@/data-engine/activation', () => ({ ...jest.requireActual('@/data-engine/activation'), isCollectionServed: () => true }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const epoch = 1_800_000_000_000;
const time = (offset: number) => ({ earliestMs: epoch + offset, latestMs: epoch + offset + 5 });
const owner = 'owner';
const resource = { collection: 'hardQuestionThemes', id: 'theme-group-title' };
const metadata = { protocol: 1, generation: 'theme-generation', revision: 1, deleted: false } as const;
const group = { id: 'group-a', title: 'Opening title' };
const neighbor = { id: 'group-b', title: 'Other group' };
const opening = { userId: owner, title: 'Theme', intro: 'Theme introduction', rank: 1000,
  createdAt: '2026-11-25T00:00:00.000Z', updatedAt: '2026-11-25T00:00:00.000Z', groups: [group, neighbor], bases: [] };
const field = (value: DocumentData[]) => ({ exists: true as const, value });
const words = (value: string) => ({ exists: true, value });
const withTitle = (title: string) => [{ ...group, title }, neighbor];

function rename(operationId: string, title: string, clicked: ReturnType<typeof time> | null | undefined,
  before = group.title, observedRevision = 1, predecessorOperationId?: string, reviewed?: true) {
  const command: Extract<DataCommand, { kind: 'update' }> = { protocol: 1, owner, resource, operationId,
    dependsOn: predecessorOperationId ? [predecessorOperationId] : [], generation: metadata.generation, kind: 'update',
    changes: [{ path: ['groups'], before: field(withTitle(before)), after: field(withTitle(title)) }] };
  if (clicked === undefined) return processCommand(owner, command);
  const withEvidence = { ...command, hardQuestionGroupTitleActions: { title: {
    rowId: group.id, rowCreatedAt: group.id, before, after: title, time: clicked, observedRevision,
    ...(predecessorOperationId && { predecessorOperationId }), ...(reviewed && { reviewed }),
  } } };
  return processCommand(owner, withEvidence);
}

function seed() {
  const db = installWorldFirestore(() => epoch + 300);
  db.documents.set(`${resource.collection}/${resource.id}`, { ...opening, _dataEngine: metadata });
  return db;
}

it.each([['earlier', 40, 'Computer title'], ['later', 130, 'Phone title']] as const)(
  'settles a delayed %s rename and retains the displaced title without touching the other group', async (_, clicked, winner) => {
    const db = seed();
    expect(await rename('computer', 'Computer title', time(95))).toMatchObject({ kind: 'acknowledged' });
    expect(await rename('phone', 'Phone title', time(clicked))).toMatchObject({ kind: 'acknowledged' });
    expect((await readDocument(owner, resource)).value).toMatchObject({ intro: opening.intro, groups: withTitle(winner) });
    expect([...db.documents.entries()].filter(([path]) => path.includes('/_groupTitleHistory/'))).toEqual([
      [expect.any(String), expect.objectContaining({ fields: [expect.objectContaining({
        field: 'title', rowId: group.id,
        value: winner === 'Phone title' ? 'Computer title' : 'Phone title', winnerValue: winner,
      })] })],
    ]);
  });

it.each([null, undefined])('shows both actual versions when the delayed save has no proved time (%s)', async clicked => {
  seed();
  expect(await rename('computer', 'Computer title', time(95))).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('phone', 'Phone title', clicked)).toMatchObject({ kind: 'conflict', conflicts: [
    expect.objectContaining({ path: ['groups', 'id:group-a', 'title'], base: words(group.title),
      mine: words('Phone title'), theirs: words('Computer title') }),
  ] });
  expect((await readDocument(owner, resource)).value?.groups).toEqual(withTitle('Computer title'));
});

it('retains a known return to the first title even against an old unstamped bundle', async () => {
  seed();
  expect(await rename('computer', 'Temporary title', time(95))).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('computer-return', group.title, time(120), 'Temporary title', 2)).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('old-phone', 'Phone title', undefined)).toMatchObject({ kind: 'conflict', conflicts: [
    expect.objectContaining({ path: ['groups', 'id:group-a', 'title'], mine: words('Phone title'), theirs: words(group.title) }),
  ] });
});

it('preserves a repeat of an already stored title as a later Save from the shown opening', async () => {
  seed();
  expect(await rename('computer', 'Same intended title', time(95))).toMatchObject({ kind: 'acknowledged' });
  const h = documentEngineHarness(await readDocument(owner, resource), { apply: command => processCommand(owner, command) });
  const browser = h.createBrowser();
  browser.engine.setOwner(owner);
  try {
    const editor = await browser.engine.openEditor(resource, browser.editorId(resource));
    await editor.commit(current => current, { kind: 'hard-question-group-title', groupTitle: {
      generation: metadata.generation, observedRevision: 1, rowId: group.id, before: group.title, after: 'Same intended title', time: time(155),
    } });
    await browser.engine.retry();
    await settleEngine();
    expect(jest.mocked(h.transport.send).mock.calls[0]?.[0]).toMatchObject({ hardQuestionGroupTitleActions: { title: {
      rowId: group.id, before: group.title, after: 'Same intended title', observedRevision: 1, time: time(155),
    } } });
    expect(await rename('delayed', 'Between two Saves', time(110))).toMatchObject({ kind: 'acknowledged' });
    expect((await readDocument(owner, resource)).value?.groups).toEqual(withTitle('Same intended title'));
  } finally {
    browser.dispose();
    await settleEngine();
  }
});

it('accepts the exact immediately preceding Save without a clock and guards against a later change to the compared title', async () => {
  seed();
  expect(await rename('first', 'First', null)).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('second', 'Second', null, 'First', 1, 'first')).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('computer', 'Computer title', time(95), 'Second', 3)).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('old-choice', 'My title', time(140), 'Second', 3, undefined, true)).toMatchObject({ kind: 'conflict' });
  expect(await rename('shown-choice', 'Computer title', time(150), 'Computer title', 4, undefined, true))
    .toMatchObject({ kind: 'acknowledged' });
  expect(await rename('delayed', 'Earlier name', time(120), 'Second', 3)).toMatchObject({ kind: 'acknowledged' });
  expect((await readDocument(owner, resource)).value?.groups).toEqual(withTitle('Computer title'));
});

it('acknowledges the comparison when a different device already saved the exact chosen title', async () => {
  seed();
  expect(await rename('computer', 'Computer title', time(95))).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('computer-followup', 'Selected title', time(120), 'Computer title', 2)).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('selected', 'Selected title', null, 'Computer title', 2, undefined, true))
    .toMatchObject({ kind: 'acknowledged' });
  expect(await rename('earlier', 'Earlier title', time(110), 'Computer title', 2)).toMatchObject({ kind: 'acknowledged' });
  expect((await readDocument(owner, resource)).value?.groups).toEqual(withTitle('Selected title'));
});

// The same words are not the same action: BUG-20261204-equal-value-is-taken-for-the-same-action-outside-row-text.
it('asks when a queue without a clock goes on from words another device has saved', async () => {
  seed();
  expect(await rename('computer', 'First', time(95))).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('phone-first', 'First', null)).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('phone-final', 'Final', null, 'First', 1, 'phone-first')).toMatchObject({ kind: 'conflict', conflicts: [
    expect.objectContaining({ path: ['groups', 'id:group-a', 'title'], mine: words('Final'), theirs: words('First') }),
  ] });
  expect((await readDocument(owner, resource)).value?.groups).toEqual(withTitle('First'));
});

// Two devices saved the same words in one moment: nobody can say who was first, yet a later or an earlier edit is still known.
it.each([
  ['a continuation made after both', 'Final', 150, 'First', 'phone-first', 'acknowledged', 'Final'],
  ['a delayed edit made before both', 'Older', 40, group.title, undefined, 'acknowledged', 'First'],
  ['an edit made in the same moment', 'Final', 99, 'First', 'phone-first', 'conflict', 'First'],
] as const)('orders %s by the shared time of two equal saves', async (_, title, at, before, predecessor, kind, stays) => {
  seed();
  expect(await rename('computer', 'First', time(95))).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('phone-first', 'First', time(97))).toMatchObject({ kind: 'acknowledged' });
  expect(await rename('next', title, time(at), before, 1, predecessor)).toMatchObject({ kind });
  expect((await readDocument(owner, resource)).value?.groups).toEqual(withTitle(stays));
});
