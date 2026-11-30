import { render, screen } from '@testing-library/react';

import { CommentWayBar } from '@/components/CommentDialogFields';
import { legacyCommentEdits } from '@/components/commentDraftBase';
import { COMMENT_DRAFT_AGGREGATE, findCommentDraftCopies } from '@/utils/commentDrafts';
import { draftKey, saveDraft } from '@/utils/durableDraft';

import type { StudyNote } from '@/models/models';

const reference = { id: 'r', bible: 'rst' as const, book: 'Isaiah', chapter: 40, fromVerse: 31 };
const stored: StudyNote = {
  id: 'c1', userId: 'owner', type: 'comment', content: 'Сила приходит в ожидании.', scriptureRefs: [reference],
  tags: [], createdAt: '', updatedAt: '', isDraft: false, rev: { note: 4 },
};

afterEach(() => window.localStorage.clear());

it('starts the way to a note with what is being written: a comment, or a paragraph', () => {
  const { rerender } = render(<CommentWayBar text="Жёны и мужья" />);
  expect(screen.getByTestId('comment-way')).toHaveTextContent(/^studiesWorkspace\.type\.comment/);
  rerender(<CommentWayBar text="Жёны и мужья" paragraph />);
  expect(screen.getByTestId('comment-way')).toHaveTextContent(/^comment\.kind\.paragraph/);
});

it('imports only the fields authored in an older comment copy and keeps the still-raw opening reference', () => {
  const authored = { ...stored, content: 'My earlier words', title: 'My earlier title', paragraph: false };
  const { bible: _bible, ...storedPlace } = reference;
  const opened = { ...stored, content: 'Words after a version choice', title: 'A title from the phone',
    paragraph: false, scriptureRefs: [storedPlace] };
  const shown = { ...stored, content: 'Latest words', title: 'Latest title' };

  expect(legacyCommentEdits({ opened, mine: authored }, {
    text: authored.content, title: authored.title, reference: null, paragraph: true,
  }, shown, 'en')).toEqual([{
    field: 'paragraph', value: { exists: true, value: true }, opening: { exists: true, value: false },
    referenceOpening: { exists: true, value: storedPlace },
  }]);
});

it('leaves the opening unknown for a historical comment copy that kept only words', () => {
  expect(legacyCommentEdits(undefined, { text: 'Offline words', reference: null }, stored, 'en'))
    .toEqual([{ field: 'content', value: { exists: true, value: 'Offline words' } }]);
});

it.each([
  ['owner', { ...reference, fromVerse: 30 }],
  ['owner-extra', reference],
] as const)('leaves an unscoped copy at its original address when the stored owner or verse does not match (%s)', (owner, retained) => {
  const door = 'new:rst:Isaiah:40:31';
  const key = draftKey(owner, door, COMMENT_DRAFT_AGGREGATE);
  expect(saveDraft(key, { text: 'Words preserved for the original opening.', reference: retained })).toBe(true);
  const bytes = localStorage.getItem(key);
  expect(findCommentDraftCopies('owner', door, COMMENT_DRAFT_AGGREGATE)).toEqual([]);
  expect(localStorage.getItem(key)).toBe(bytes);
});
