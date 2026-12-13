import { keepUncontestedFormFields } from '../documentTextChoice';

import type { ConflictDetail, DocumentData, ResourceSnapshot } from '../types';

const snapshot = (collection: string, value: DocumentData | null, generation = 'g'): ResourceSnapshot => ({
  resource: { collection, id: 'one' }, value, metadata: { protocol: 1, generation, revision: 1, deleted: false } });
const conflict = (field: string, base: unknown, mine: unknown, theirs: unknown): ConflictDetail => ({ path: [field],
  base: { exists: true, value: base as never }, mine: { exists: true, value: mine as never }, theirs: { exists: true, value: theirs as never } });

/** One rule for every form: an answer decides the compared fields and no other field of the same Save. */
describe.each(['series', 'planTemplates', 'councils', 'prayerRequests', 'groups', 'hardQuestionThemes'])('keepUncontestedFormFields (%s)', collection => {
  const basis = snapshot(collection, { name: 'Opening', notes: 'Opening', colour: 'blue' });
  const saved = snapshot(collection, { name: 'Adopted', notes: 'Opening', colour: 'blue' });
  const draft = { name: 'Final', notes: 'MineNotes', colour: 'red' };

  it('keeps every field of the Save that was not compared, and takes the saved side of the compared one', () => {
    const retained = keepUncontestedFormFields(basis, draft, saved, [conflict('name', 'Opening', 'Final', 'Adopted')]);
    expect(retained).toEqual({ name: 'Adopted', notes: 'MineNotes', colour: 'red' });
  });

  it('keeps words typed since in another field, over the saved copy', () => {
    const retained = keepUncontestedFormFields(basis, { ...draft, notes: 'MineNotes, then more' }, saved, [conflict('name', 'Opening', 'Final', 'Adopted')]);
    expect(retained).toMatchObject({ name: 'Adopted', notes: 'MineNotes, then more' });
  });

  it('says the comparison changed when another field met a different change on the other device', () => {
    const both = snapshot(collection, { name: 'Adopted', notes: 'Theirs', colour: 'blue' });
    expect(() => keepUncontestedFormFields(basis, draft, both, [conflict('name', 'Opening', 'Final', 'Adopted')]))
      .toThrow(expect.objectContaining({ code: 'decision-changed' }));
  });

  it('gives nothing to keep when nothing was compared, the copy is of another generation, or it was deleted', () => {
    expect(keepUncontestedFormFields(basis, draft, saved, [])).toBeUndefined();
    expect(keepUncontestedFormFields(basis, draft, snapshot(collection, saved.value, 'other'), [conflict('name', 'Opening', 'Final', 'Adopted')])).toBeUndefined();
    expect(keepUncontestedFormFields(basis, draft, { ...saved, value: null }, [conflict('name', 'Opening', 'Final', 'Adopted')])).toBeUndefined();
  });
});
