/** @jest-environment node */
import { advanceResourceSnapshot } from '@/data-engine/protocol';
import { DataSession } from '@/data-engine/session';

import type { DocumentData, ResourceSnapshot } from '@/data-engine/types';

const opening: ResourceSnapshot = {
  resource: { collection: 'studyNotes', id: 'note' },
  metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
  value: { title: 'Opening', content: 'First', rev: { note: 1 }, updatedAt: 'before', scriptureRefs: [], tags: [] },
};
const save = (editor: DataSession, id: string, value: DocumentData) => {
  editor.edit(value);
  editor.registerCommit(id, editor.checkpoint().editGeneration, value);
};
const accept = (editor: DataSession, value: DocumentData) => editor.accept({
  kind: 'acknowledged', operationId: 'first',
  snapshot: advanceResourceSnapshot(opening, value, 'first', ['title', 'content']),
});

// BUG-20261219-long-note-queue-slow-after-reconnect. Rebuilding the note list replays every
// acknowledged Save. Comparing all the remaining bodies on each answer makes that quadratic.
it('does not compare every later note body when a receipt only changed the revision and timestamp', () => {
  const editor = new DataSession(opening);
  const first = { ...opening.value, title: 'Edited' };
  save(editor, 'first', first);
  const marker = 'intermediate-';
  for (let i = 0; i < 40; i++) save(editor, 'later-' + i, { ...first, content: marker + i });
  save(editor, 'last', { ...first, content: 'Latest' });
  const stringify = JSON.stringify;
  let bodies = 0;
  const spy = jest.spyOn(JSON, 'stringify').mockImplementation(((...args: Parameters<typeof stringify>) => {
    const json = stringify(...args);
    if (json?.includes(marker)) bodies++;
    return json;
  }) as typeof stringify);
  try { accept(editor, { ...first, updatedAt: 'after' }); } finally { spy.mockRestore(); }
  expect(editor.checkpoint().draft).toMatchObject({ title: 'Edited', content: 'Latest', updatedAt: 'after', rev: { note: 2 } });
  expect(Object.keys(editor.checkpoint().pending)).toHaveLength(41);
  expect(bodies).toBeLessThan(4);
});

it.each([true, false])('keeps a returned title only if the person changed it in between (edited: %s)', edited => {
  const editor = new DataSession(opening);
  const submitted = { ...opening.value, title: 'Opening', content: 'Submitted' };
  save(editor, 'first', submitted);
  save(editor, 'middle', { ...submitted, title: edited ? 'Temporary' : 'Opening', content: 'More' });
  save(editor, 'last', { ...submitted, content: 'Latest' });
  accept(editor, { ...submitted, title: 'From phone', updatedAt: 'after' });
  expect(editor.checkpoint().draft).toMatchObject({ title: edited ? 'Opening' : 'From phone', content: 'Latest', updatedAt: 'after' });
  expect(editor.checkpoint().conflicts).toEqual([]);
});
