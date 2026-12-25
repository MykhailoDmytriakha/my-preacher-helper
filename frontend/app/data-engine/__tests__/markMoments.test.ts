import { prepareDomainCommand } from '../domainPolicy';
import { applyCommand, mergeFields } from '../protocol';
import { documentEngineHarness, settleEngine } from '../../../test-utils/documentEngineHarness';

import type { DataCommand, DocumentData, ResourceSnapshot } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

/*
 * When a verse was marked (`markedAt`, 2026-12-25) follows from the marks that came of a merge: a stroke that lost, an
 * eraser and an app from before moments must not put a mark under a day it was not made on.
 */
const MONDAY = '2026-12-21T08:00:00.000Z', TUESDAY = '2026-12-22T08:00:00.000Z', WEDNESDAY = '2026-12-23T08:00:00.000Z';
const resource = { collection: 'bibleMarks', id: 'owner_rst_isaiah' };
const fields = { userId: 'owner', bible: 'rst', book: 'Isaiah', createdAt: MONDAY, updatedAt: MONDAY };
const stored = (verses: DocumentData, markedAt?: DocumentData): ResourceSnapshot => ({ resource,
  value: { ...fields, verses, ...(markedAt && { markedAt }) }, metadata: { protocol: 1, generation: 'book', revision: 1, deleted: false } });
const update = (from: ResourceSnapshot, changes: DocumentData) => prepareDomainCommand('owner', 'stroke', from, { ...from.value!, ...changes }).command;
const accepted = (command: DataCommand, current: ResourceSnapshot) => {
  const result = applyCommand(command, current);
  if (result.kind !== 'acknowledged') throw new Error(result.kind);
  return result.snapshot.value!;
};

it('keeps the day of the mark that stayed when a late stroke in its verse lost to an eraser', () => {
  const seen = stored({ v1_1: { m: '0-0-red', p: '1-1-gray' } }, { v1_1: MONDAY });
  const late = update(seen, { verses: { v1_1: { m: '0-0-blue', p: '1-1-gray' } }, markedAt: { v1_1: TUESDAY } });
  const erased = stored({ v1_1: { p: '1-1-gray' } }, { v1_1: MONDAY });
  // What the engine's own order makes of a stroke that lost: it changes nothing of the marks.
  const lost = { ...late, changes: (late as Extract<DataCommand, { kind: 'update' }>).changes.map(change => change.path[0] === 'verses'
    ? { ...change, before: { exists: true, value: erased.value!.verses }, after: { exists: true, value: erased.value!.verses } } : change) } as DataCommand;
  expect(accepted(lost, erased).markedAt).toEqual({ v1_1: MONDAY });
});

it('dates a verse an app from before moments marked by its stroke\'s own time, and forgets a verse it erased', () => {
  const current = stored({ v1_1: { p: '0-0-gray' }, v1_2: { p: '0-0-gray' }, v1_3: { p: '0-0-gray' } }, { v1_1: MONDAY, v1_2: MONDAY, v1_3: MONDAY });
  const command = { ...update(current, { verses: { v1_1: { p: '3-4-gray' }, v1_3: { p: '0-0-gray' } } }),
    bibleMarkStroke: { observedRevision: 1, time: { earliestMs: Date.parse(WEDNESDAY), latestMs: Date.parse(WEDNESDAY) } } } as DataCommand;
  expect(accepted(command, current).markedAt).toEqual({ v1_1: WEDNESDAY, v1_3: MONDAY });
});

it('adds nothing to a book whose marks have no days', () => {
  const current = stored({ v1_1: { p: '0-0-gray' } });
  expect(accepted(update(current, { verses: {} }), current)).not.toHaveProperty('markedAt');
});

it('sends only its own verse\'s moment from a book marked everywhere', () => {
  const verses = Object.fromEntries(Array.from({ length: 2400 }, (_, index) => [`v1_${index + 1}`, { p: '0-0-gray' }]));
  const markedAt = Object.fromEntries(Object.keys(verses).map(verse => [verse, MONDAY]));
  const current = stored(verses, markedAt);
  const command = update(current, { verses: { ...verses, v1_1: { p: '0-1-gray' } }, markedAt: { ...markedAt, v1_1: TUESDAY } });
  expect(command).toMatchObject({ changes: expect.arrayContaining([{ path: ['markedAt'], before: { exists: true, value: { v1_1: MONDAY } }, after: { exists: true, value: { v1_1: TUESDAY } } }]) });
  expect(accepted(command, current).markedAt).toEqual({ ...markedAt, v1_1: TUESDAY });
});

it('delivers offline strokes with their days beside another device\'s, and asks nothing', async () => {
  const harness = documentEngineHarness(stored({ v1_1: { p: '0-0-gray' } }, { v1_1: MONDAY }));
  const browser = harness.createBrowser(), { engine } = browser;
  engine.setOnline(false); engine.setOwner('owner');
  const editor = await engine.openEditor(resource, browser.editorId(resource));
  try {
    await editor.commit(value => ({ ...value!, verses: { ...value!.verses as DocumentData, v1_2: { p: '0-0-gray' } }, markedAt: { ...value!.markedAt as DocumentData, v1_2: TUESDAY } }));
    await editor.commit(value => ({ ...value!, verses: { ...value!.verses as DocumentData, v1_1: { p: '0-3-gray' } }, markedAt: { ...value!.markedAt as DocumentData, v1_1: TUESDAY } }));
    harness.silentRemote({ verses: { v1_1: { p: '0-0-gray', m: '5-6-red' }, v1_3: { p: '0-0-gray' } }, markedAt: { v1_1: WEDNESDAY, v1_3: WEDNESDAY } });
    engine.setOnline(true); await engine.retry(); await settleEngine(); await settleEngine();
    expect(editor.getState().checkpoint.conflicts).toEqual([]);
    expect(harness.server.value).toMatchObject({
      verses: { v1_1: { p: '0-3-gray', m: '5-6-red' }, v1_2: { p: '0-0-gray' }, v1_3: { p: '0-0-gray' } },
      markedAt: { v1_2: TUESDAY, v1_3: WEDNESDAY },
    });
    // Built on a copy that already held Wednesday, the stroke claims no day of its own: it is dated no earlier.
    const { v1_1 } = harness.server.value?.markedAt as Record<string, string>;
    expect(Date.parse(v1_1)).toBeGreaterThanOrEqual(Date.parse(WEDNESDAY));
  } finally { engine.dispose(); }
});

it('delivers the next stroke after one that lost, in a book whose marks had no days', async () => {
  const harness = documentEngineHarness(stored({ v1_1: { m: '0-0-red' } }));
  const browser = harness.createBrowser(), { engine } = browser;
  engine.setOnline(false); engine.setOwner('owner');
  const editor = await engine.openEditor(resource, browser.editorId(resource));
  try {
    await editor.commit(value => ({ ...value!, verses: { v1_1: { m: '0-0-blue' } }, markedAt: { v1_1: TUESDAY } }));
    await editor.commit(value => ({ ...value!, verses: { v1_1: { m: '0-0-blue' }, v1_2: { p: '0-0-gray' } }, markedAt: { v1_1: TUESDAY, v1_2: TUESDAY } }));
    const send = harness.transport.send as jest.Mock, real = send.getMockImplementation()!;
    // The first stroke meets an eraser that came later: the server takes it and changes no mark, so no moment either.
    send.mockImplementationOnce(async (command: DataCommand, ...rest: unknown[]) => real({ ...command, changes: (command as Extract<DataCommand, { kind: 'update' }>).changes
      .filter(({ path }) => path[0] === 'updatedAt') }, ...rest));
    engine.setOnline(true); await engine.retry(); await settleEngine(); await settleEngine();
    expect(editor.getState().checkpoint.conflicts).toEqual([]);
    expect(harness.server.value?.verses).toMatchObject({ v1_2: { p: '0-0-gray' } });
    expect(harness.server.value?.markedAt).toMatchObject({ v1_2: TUESDAY });
  } finally { engine.dispose(); }
});

it.each([
  ['nothing here', undefined, { v1_1: TUESDAY }, { v1_2: MONDAY }, { v1_1: TUESDAY, v1_2: MONDAY }],
  ['none left there', { v1_1: MONDAY }, { v1_1: MONDAY, v1_2: TUESDAY }, undefined, { v1_2: TUESDAY }],
  ['none there ever', {}, { v1_1: TUESDAY, v1_2: TUESDAY }, undefined, { v1_1: TUESDAY, v1_2: TUESDAY }],
])('merges a missing map as an empty one: %s', (_name, base, mine, theirs, merged) => {
  const map = (value: DocumentData | undefined) => (value === undefined ? { exists: false } : { exists: true, value });
  expect(mergeFields(map(base), map(mine), map(theirs), ['markedAt'])).toEqual({ value: map(merged), conflicts: [] });
});

it('dates the first mark an app from before moments made in a book, by the middle of its clock interval', () => {
  const at = Date.parse(WEDNESDAY);
  const result = applyCommand({ protocol: 1, owner: 'owner', operationId: 'first', resource, generation: null, dependsOn: [], kind: 'create',
    value: { ...fields, verses: { v1_1: { p: '0-0-gray' } } }, bibleMarkStroke: { observedRevision: 0, time: { earliestMs: at - 20_000, latestMs: at + 20_000 } } },
  { resource, value: null, metadata: null });
  expect(result).toMatchObject({ kind: 'acknowledged', snapshot: { value: { markedAt: { v1_1: WEDNESDAY } } } });
});

it('brings the days of a first book made offline into the book another device made', async () => {
  const harness = documentEngineHarness(stored({ v1_1: { p: '0-0-gray' } }, { v1_1: MONDAY }), { cached: false });
  const { engine } = harness.createBrowser();
  engine.setOnline(false); engine.setOwner('owner');
  const editor = await engine.createEditor(resource, 'offline-book');
  try {
    await editor.commit(() => ({ ...fields, verses: { v1_2: { m: '0-0-red' } }, markedAt: { v1_2: TUESDAY } }));
    engine.setOnline(true); await engine.retry(); await settleEngine();
    expect(harness.server.value?.markedAt).toEqual({ v1_1: MONDAY, v1_2: TUESDAY });
  } finally { engine.dispose(); }
});
