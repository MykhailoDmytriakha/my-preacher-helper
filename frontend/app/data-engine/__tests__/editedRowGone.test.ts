import { editedRowGone, goneRowsCopy } from '../editedRowGone';

import type { SessionCheckpoint } from '../session';
import type { ConflictDetail, DocumentData, ResourceSnapshot } from '../types';

const born = '2026-11-08';
const word = (value: unknown) => ({ exists: true as const, value: value as never });
const snapshot = (collection: string, value: DocumentData, revision = 1): ResourceSnapshot => ({ resource: { collection, id: 'one' }, value,
  metadata: { protocol: 1, generation: 'g', revision, deleted: false } });
const thought = (text: string, date = born) => ({ id: 'one', date, tags: [], text });
const sermon = (...thoughts: DocumentData[]) => ({ title: 'Sermon', thoughts });
const step = (body: string) => ({ id: 'step', title: 'Step', body });
const order = (...steps: DocumentData[]) => ({ title: 'Sunday', steps });
const edit = (before: string, after: string) => [{ rowId: 'one', rowCreatedAt: born, before: word(before), after: word(after), observedRevision: 1, time: null }];

/** The laptop saved A, then B (two Saves wait) and typed C; the phone deleted the row. */
function thoughtCheckpoint(stored: DocumentData, conflicts: ConflictDetail[] | 'none' | 'path' = 'path'): SessionCheckpoint {
  const path = ['thoughts', 'id:one', 'text'];
  return {
    confirmed: snapshot('sermons', sermon(thought('Opening'))), remoteCandidate: snapshot('sermons', stored, 2),
    draft: sermon(thought('Words C')), editGeneration: 3, dirty: true,
    conflicts: conflicts === 'none' ? [] : conflicts === 'path' ? [{ path, base: word('Opening'), mine: word('Words A'), theirs: { exists: false } }] : conflicts,
    pending: {
      a: { generation: 1, value: sermon(thought('Words A')), thoughtTextActions: edit('Opening', 'Words A') } as never,
      b: { generation: 2, value: sermon(thought('Words B')), thoughtTextActions: edit('Words A', 'Words B') } as never,
    },
  };
}
function stepCheckpoint(stored: DocumentData): SessionCheckpoint {
  return {
    confirmed: snapshot('serviceOrders', order(step('Opening'))), remoteCandidate: snapshot('serviceOrders', stored, 2),
    draft: order(step('Words C')), editGeneration: 3, dirty: true,
    conflicts: [{ path: ['steps', 'id:step', 'body'], base: word('Opening'), mine: word('Words A'), theirs: { exists: false } }],
    pending: { a: { generation: 1, value: order(step('Words A')) }, b: { generation: 2, value: order(step('Words B')) } },
  };
}

describe('a preaching date has its own draft decision', () => {
  const date = (notes: string) => ({ id: 'one', createdAt: born, date: '2026-12-13', status: 'planned', notes });
  it.each([false, true])('leaves that decision to the calendar and still protects other deleted rows (also a thought %s)', alsoThought => {
    const copy = thoughtCheckpoint(sermon());
    const value = (notes: string, text: string) => ({
      ...sermon(...(alsoThought ? [thought(text)] : [])), preachDates: [date(notes)],
    });
    const checkpoint: SessionCheckpoint = {
      ...copy, confirmed: snapshot('sermons', value('Before', 'Opening')),
      draft: value('New note', 'Words C'), remoteCandidate: snapshot('sermons', { ...sermon(), preachDates: [] }, 2),
      pending: {},
      conflicts: [
        { path: ['preachDates', 'id:one', 'notes'], base: word('Before'), mine: word('New note'), theirs: { exists: false } },
        ...(alsoThought ? copy.conflicts : []),
      ],
    };
    expect(editedRowGone(checkpoint)).toEqual(alsoThought
      ? { words: ['Words C'], rows: [{ list: 'thoughts', id: 'one' }] } : undefined);
  });
});

describe('a thought edited here and deleted there', () => {
  it.each([
    ['another thought stays', sermon({ id: 'two', date: born, tags: [], text: 'Other' })],
    ['it was the last one', sermon()],
    ['the stored document has no list at all', { title: 'Sermon' }],
  ])('is found when %s, with the LATEST words and a copy that holds them', (_name, stored) => {
    const checkpoint = thoughtCheckpoint(stored);
    const gone = editedRowGone(checkpoint);
    expect(gone).toEqual({ words: ['Words C'], rows: [{ list: 'thoughts', id: 'one' }] });
    const copy = goneRowsCopy(checkpoint, gone!);
    expect(copy?.base).toEqual(stored);
    expect((copy?.value.thoughts as DocumentData[]).find(item => item.id === 'one')).toMatchObject({ text: 'Words C' });
  });

  it('is found when the conflict has no path of the form [list, id:…]: waiting Saves alone are enough, and still leave a copy', () => {
    const checkpoint = thoughtCheckpoint(sermon(), []);
    const gone = editedRowGone(checkpoint);
    expect(gone).toMatchObject({ words: ['Words C'], rows: [{ list: 'thoughts', id: 'one' }] });
    expect(goneRowsCopy(checkpoint, gone!)?.value.thoughts).toEqual([thought('Words C')]);
    // The same without any conflict at all.
    expect(editedRowGone(thoughtCheckpoint(sermon(), 'none'))).toBeDefined();
  });

  it('keeps a replacement and assigns the earlier words a separate, repeatable identity', () => {
    const recreated = thought('Phone new words', '2026-12-01');
    const checkpoint = thoughtCheckpoint(sermon(recreated), [{ path: ['thoughts', 'id:one', 'text'], base: word('Opening'), mine: word('Words A'), theirs: word('Phone new words') }]);
    const gone = editedRowGone(checkpoint);
    expect(gone).toMatchObject({ words: ['Words C'], rows: [{ list: 'thoughts', id: 'one' }] });
    const copy = goneRowsCopy(checkpoint, gone!);
    expect(copy?.base).toEqual(sermon(recreated));
    const rows = copy?.value.thoughts as DocumentData[];
    expect(rows).toEqual([recreated, { ...thought('Words C'), id: expect.any(String) }]);
    expect(rows[1].id).not.toBe('one');
    expect(goneRowsCopy(checkpoint, gone!)).toEqual(copy);
    const other = { ...recreated, id: rows[1].id };
    const collision = thoughtCheckpoint(sermon(recreated, other));
    const again = goneRowsCopy(collision, gone!)?.value.thoughts as DocumentData[];
    expect(again.slice(0, 2)).toEqual([recreated, other]);
    expect(new Set(again.map(item => item.id)).size).toBe(3);
  });

  it('finds nothing while the row is there with the same birth', () => {
    expect(editedRowGone(thoughtCheckpoint(sermon(thought('Phone words')), [{ path: ['thoughts', 'id:one', 'text'], base: word('Opening'), mine: word('Words A'), theirs: word('Phone words') }]))).toBeUndefined();
  });

  it('finds nothing when the stored copy is itself deleted: that is another question', () => {
    const checkpoint = thoughtCheckpoint(sermon());
    checkpoint.remoteCandidate = { ...checkpoint.remoteCandidate!, metadata: { ...checkpoint.remoteCandidate!.metadata!, deleted: true } };
    expect(editedRowGone(checkpoint)).toBeUndefined();
  });
});

describe('a conflict path is not proof that a row disappeared', () => {
  it.each(['position', 'text'])('leaves an outline %s to its own comparison', field => {
    const a = { id: 'one', text: 'First' }, b = { id: 'two', text: 'Second' };
    const before = { outline: { introduction: [], main: [a, b], conclusion: [] } };
    const after = { outline: { introduction: [], main: [b, a], conclusion: [] } };
    const checkpoint = thoughtCheckpoint(after, [
      { path: ['outline', 'id:one', field], base: word('First'), mine: word('After'), theirs: word('Before') },
    ]);
    checkpoint.confirmed = snapshot('sermons', before);
    checkpoint.draft = before;
    checkpoint.pending = {};
    expect(editedRowGone(checkpoint)).toBeUndefined();
  });

  it('does not call a local addition a deletion or offer to bring back a row removed here', () => {
    const added = stepCheckpoint(order());
    added.confirmed = snapshot('serviceOrders', order());
    expect(editedRowGone(added)).toBeUndefined();
    const removed = stepCheckpoint(order());
    removed.draft = order();
    expect(editedRowGone(removed)).toBeUndefined();
  });
});

describe('a question whose «keep mine» still works', () => {
  it.each([
    ['another step stays', order({ id: 'other', title: 'Other', body: 'Other' })],
    ['it was the last step', order()],
    ['the stored order has no list of steps', { title: 'Sunday' }],
  ])('a service step deleted there is written back by the answer: %s', (_name, stored) => {
    expect(editedRowGone(stepCheckpoint(stored))).toBeUndefined();
  });

  it('so are the tags of a thought: its words did not change here', () => {
    const tagged = { ...thought('Opening'), tags: ['mine'] };
    const checkpoint = thoughtCheckpoint(sermon(), [{ path: ['thoughts', 'id:one', 'tags'], base: word([]), mine: word(['mine']), theirs: { exists: false } }]);
    checkpoint.draft = sermon(tagged);
    checkpoint.pending = { a: { generation: 1, value: sermon(tagged) } as never };
    expect(editedRowGone(checkpoint)).toBeUndefined();
  });

  it('a preaching date that was deleted keeps its own question', () => {
    const date = { id: 'first', date: '2026-12-13', createdAt: born, status: 'planned', notes: 'Old note' };
    const checkpoint = thoughtCheckpoint({ title: 'Sermon', thoughts: [], preachDates: [] }, [
      { path: ['preachDates', 'id:first'], base: word(date), mine: word({ ...date, notes: 'My note' }), theirs: { exists: false } }]);
    checkpoint.confirmed = snapshot('sermons', { title: 'Sermon', thoughts: [], preachDates: [date] });
    checkpoint.draft = { title: 'Sermon', thoughts: [], preachDates: [{ ...date, notes: 'My note' }] };
    checkpoint.pending = {};
    expect(editedRowGone(checkpoint)).toBeUndefined();
  });
});
