/** @jest-environment node */
import { copyCheckpoint, isSaved, keepPending, keepSaved } from '@/data-engine/checkpointCopy';

import type { SessionCheckpoint } from '@/data-engine/session';

const document = (content: string) => ({ userId: 'owner', title: 'Note', content, tags: ['a'] });
const state = (): SessionCheckpoint => ({
  confirmed: { resource: { collection: 'studyNotes', id: 'note' }, value: document('Opening'), metadata: null },
  draft: document('Third'), dirty: true, editGeneration: 3, remoteCandidate: null, conflicts: [],
  pending: {
    first: { generation: 1, value: document('First') },
    second: { generation: 2, value: document('Second'), screen: document('First and second'), operations: ['second'], planCells: undefined },
    removal: { generation: 3, value: null },
  },
});

it('copies the state as the written form did, in the same order of fields', () => {
  expect(JSON.stringify(copyCheckpoint(state()))).toBe(JSON.stringify(state()));
  expect(Object.hasOwn(copyCheckpoint(state()).pending.second, 'planCells')).toBe(false);
});

it('hands out the same content of a Save with every copy, and a separate draft', () => {
  const own = state();
  keepPending(own.pending);
  const [one, two] = [copyCheckpoint(own), copyCheckpoint(own)];
  expect(one.pending.second.value).toBe(two.pending.second.value);
  expect(one.pending.second.screen).toBe(two.pending.second.screen);
  expect(one.draft).not.toBe(two.draft);
  expect(one.confirmed.value).not.toBe(own.confirmed.value);
});

it('lets a field of a Save be replaced in one copy without touching another', () => {
  const own = state();
  keepPending(own.pending);
  const changed = copyCheckpoint(own);
  changed.pending.first.value = document('Replaced');
  delete changed.pending.second;
  expect(copyCheckpoint(own).pending.first.value).toEqual(document('First'));
  expect(Object.keys(copyCheckpoint(own).pending)).toEqual(['first', 'second', 'removal']);
});

it('refuses a change inside the content of a Save, however deep', () => {
  const { pending } = copyCheckpoint(state());
  expect(() => { pending.first.value!.content = 'Changed'; }).toThrow(TypeError);
  expect(() => { (pending.first.value!.tags as string[]).push('b'); }).toThrow(TypeError);
});

it('never freezes what the caller gave', () => {
  const given = document('Mine');
  const kept = keepSaved(given);
  expect(isSaved(given)).toBe(false);
  expect(isSaved(kept)).toBe(true);
  expect(keepSaved(kept)).toBe(kept);
  given.content = 'Still mine';
  expect(kept.content).toBe('Mine');
});
