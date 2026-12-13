import { keepUncontestedStudyNoteFields, readStudyNoteFieldsComparison } from '../studyNoteTypeChoice';

import type { SessionCheckpoint } from '../session';
import type { ConflictDetail, ResourceSnapshot } from '../types';

it('keeps the queued paragraph when taking the saved title of the same note', () => {
  const resource = { collection: 'studyNotes', id: 'note' };
  const metadata = { protocol: 1 as const, generation: 'generation', revision: 1, deleted: false };
  const basis: ResourceSnapshot = { resource, metadata, value: { title: 'Opening title', type: 'note', content: 'Opening body' } };
  const draft = { ...basis.value, title: 'Offline title', content: 'Offline paragraph' };
  const stored: ResourceSnapshot = { resource, metadata: { ...metadata, revision: 3 },
    value: { ...basis.value, title: 'Stored title' } };
  const conflicts: ConflictDetail[] = [{ path: ['title'], base: { exists: true, value: 'Opening title' },
    mine: { exists: true, value: 'Offline title' }, theirs: { exists: true, value: 'Stored title' } }];
  expect(keepUncontestedStudyNoteFields(basis, draft, stored, conflicts))
    .toEqual({ title: 'Stored title', type: 'note', content: 'Offline paragraph' });
});


it('keeps an independent paragraph when the queued title and type both conflict', () => {
  const resource = { collection: 'studyNotes', id: 'note' };
  const metadata = { protocol: 1 as const, generation: 'generation', revision: 1, deleted: false };
  const basis: ResourceSnapshot = { resource, metadata, value: { title: 'Original', type: 'note', content: 'Opening body' } };
  const draft = { ...basis.value, title: 'Offline', type: 'question', content: 'Offline paragraph' };
  const stored: ResourceSnapshot = { resource, metadata: { ...metadata, revision: 4 },
    value: { ...basis.value, title: 'Stored title' } };
  const conflicts: ConflictDetail[] = [
    { path: ['title'], base: { exists: true, value: 'Original' }, mine: { exists: true, value: 'Offline' }, theirs: { exists: true, value: 'Stored title' } },
    { path: ['type'], base: { exists: true, value: 'note' }, mine: { exists: true, value: 'question' }, theirs: { exists: true, value: 'note' } },
  ];
  expect(keepUncontestedStudyNoteFields(basis, draft, stored, conflicts))
    .toEqual({ title: 'Stored title', type: 'note', content: 'Offline paragraph' });
});

it('keeps the recording available when the saved body excludes its transcript', () => {
  const resource = { collection: 'studyNotes', id: 'note' };
  const metadata = { protocol: 1 as const, generation: 'generation', revision: 1, deleted: false };
  const basis: ResourceSnapshot = { resource, metadata, value: { title: 'Opening title', type: 'note', content: 'Opening body',
    dictationSourceIds: ['earlier-source'], recordingSourceIds: ['earlier-source', 'unapplied-source'] } };
  const draft = { ...basis.value, title: 'Independent phone title', content: 'Opening body\n\nNew dictated words',
    dictationSourceIds: ['earlier-source', 'unapplied-source'] };
  const stored: ResourceSnapshot = { resource, metadata: { ...metadata, revision: 4 },
    value: { ...basis.value, content: 'Saved body', dictationSourceIds: ['earlier-source', 'other-device-source'] } };
  const conflicts: ConflictDetail[] = [{ path: ['content'], base: { exists: true, value: 'Opening body' },
    mine: { exists: true, value: draft.content }, theirs: { exists: true, value: 'Saved body' } }];
  expect(keepUncontestedStudyNoteFields(basis, draft, stored, conflicts)).toEqual({
    ...stored.value, title: draft.title,
  });
});

// A real reconnect can deliver the first conflict before the observer reads the remote snapshot again.
describe.each(['title', 'content'] as const)('queued note %s before another observation', field => {
  const key = field === 'title' ? 'studyNoteTitleAction' : 'studyNoteContentAction';
  const word = (value: string) => ({ exists: true as const, value });
  const snapshot = (revision: number, value: string) => ({
    resource: { collection: 'studyNotes', id: 'note' },
    metadata: { protocol: 1 as const, generation: 'gen', revision, deleted: false },
    value: { [field]: value },
  });
  const pending = (generation: number, before: string, after: string, predecessorOperationId?: string) => ({
    generation, value: { [field]: after },
    [key]: { before: word(before), after: word(after), observedRevision: 1, time: null, predecessorOperationId },
  });
  const checkpoint = (): SessionCheckpoint => ({
    confirmed: snapshot(1, 'Opening'), draft: { [field]: 'Latest' }, remoteCandidate: snapshot(2, 'Phone'),
    editGeneration: 48, dirty: true, conflicts: [{ path: [field], base: word('Opening'), mine: word('First'), theirs: word('Phone') }],
    pending: { first: pending(17, 'Opening', 'First'), middle: pending(29, 'First', 'Second', 'first'),
      last: pending(48, 'Second', 'Latest', 'middle') },
  });

  it('shows the last linked Save, keeping the actual first answer intact', () => {
    const shown = checkpoint();
    const original = JSON.stringify(shown);
    expect(readStudyNoteFieldsComparison(shown)).toEqual([{ field, mine: 'Latest', stored: 'Phone' }]);
    expect(JSON.stringify(shown)).toBe(original);
  });

  it('shows the words still being typed after the queued Save', () => {
    const typing = checkpoint();
    typing.pending = { first: typing.pending.first };
    typing.draft = { [field]: 'Typing' };
    expect(readStudyNoteFieldsComparison(typing)).toEqual([{ field, mine: 'Typing', stored: 'Phone' }]);
    expect(typing.conflicts[0].mine).toEqual({ exists: true, value: 'First' });
  });

  it('does not follow a missing link, a second branch or changed server words', () => {
    const missing = checkpoint();
    delete missing.pending.middle;
    const branch = checkpoint();
    branch.pending.other = pending(27, 'First', 'Other words', 'first');
    const newer = checkpoint();
    newer.remoteCandidate = snapshot(3, 'Phone again');
    for (const changed of [missing, branch, newer]) expect(readStudyNoteFieldsComparison(changed)).toBeUndefined();
  });
});
