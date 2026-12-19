import { request } from '@test-utils/checkpointFixtures';

import { manualScopeIdentity, sharesEditorOpening } from '../editorIdentity';
import { openedOn, ownLine } from '../ownSaveLine';

import type { CommitRequest } from '../commits';
import type { DocumentData, ResourceSnapshot } from '../types';

const page = JSON.stringify(['tab', 'studyNotes', 'note', 'default']), form = manualScopeIdentity(page, 'window');
const saved: ResourceSnapshot = { resource: { collection: 'studyNotes', id: 'note' }, value: { userId: 'owner', title: 'Title', content: 'Text', type: 'note' },
  metadata: { protocol: 1, generation: 'made', revision: 1, deleted: false } };
const words = (change: DocumentData): DocumentData => ({ ...saved.value!, ...change });
const save = (id: string, editorId: string, value: DocumentData, predecessor: string | null = null, rest: Partial<CommitRequest> = {}): CommitRequest =>
  ({ ...request(id, editorId), baseline: saved, value, predecessor, ...rest });
/** The Saves of a screen in their order. The document it showed is the one after the last of them. */
const on = (editorId: string, screen: DocumentData, ...ids: string[]) => ({ editorId, knows: (item: CommitRequest) => sharesEditorOpening(item.editorId, page),
  shown: Object.fromEntries(ids.map((id, index) => [id, { generation: index + 1, screen }])) });

describe('the line of own Saves', () => {
  // The page wrote the title, its window wrote the text from a copy without that title, and the page goes on with the title.
  const title = save('title', page, words({ title: 'Mine' })), text = save('text', form, words({ content: 'Window' }));
  const draft = words({ title: 'Mine again', content: 'Window' });

  it('starts the next edit of the page from the words of every Save it has shown', () => {
    const line = ownLine(saved, draft, text, [title, text], on(page, words({ title: 'Mine', content: 'Window' }), 'title', 'text'));
    expect(line.predecessor).toMatchObject({ id: 'text', predecessor: 'title', value: words({ title: 'Mine', content: 'Window' }) });
    expect(line.opening).toEqual([{ field: 'title', value: { exists: true, value: 'Mine' } }]);
    const requests = new Map(line.records.map(item => [item.id, item]));
    expect(openedOn(requests.get('text')!, requests)).toEqual(saved.value);
  });

  it('leaves out a Save of another tab and one that an answer retired', () => {
    const elsewhere = save('elsewhere', JSON.stringify(['other tab', 'studyNotes', 'note', 'default']), words({ title: 'Other tab' }));
    expect(ownLine(saved, draft, text, [elsewhere, text], on(page, text.value!, 'text'))).toEqual({ baseline: saved, predecessor: text, records: [elsewhere, text] });
    const joined = { ...elsewhere, predecessor: 'title' };
    expect(ownLine(saved, draft, joined, [title, text, joined], on(page, joined.value!, 'title', 'text', 'elsewhere')).predecessor).toBe(joined);
    const retired = { ...title, state: 'cancelled' as const };
    expect(ownLine(saved, draft, text, [retired, text], on(page, text.value!, 'title', 'text')).predecessor).toBe(text);
  });

  it('takes nothing but the fields a form replaces from the Saves outside it', () => {
    const later = save('later', page, words({ title: 'Mine', content: 'Page' }), 'text');
    const again = words({ content: 'Window again' });
    const line = ownLine(saved, again, text, [title, text, later], on(form, later.value!, 'title', 'text', 'later'));
    expect(line.predecessor).toMatchObject({ id: 'later', value: words({ content: 'Page' }) });
    expect(line.opening).toEqual([{ field: 'content', value: { exists: true, value: 'Page' } }]);
  });

  it('keeps a queue without branches as it was saved', () => {
    const next = save('next', page, words({ title: 'Next' }), 'title');
    const line = ownLine(saved, draft, next, [title, next], on(page, next.value!, 'title', 'next'));
    expect(line).toMatchObject({ predecessor: { id: 'next', predecessor: 'title', value: next.value } });
    expect(line.opening).toBeUndefined();
  });
});
