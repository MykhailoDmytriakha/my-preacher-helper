import { readCouncilSummaryChoice } from '../councilPrivateFields';
import { readDocumentTextChoice } from '../documentTextChoice';
import { readGroupFlowTextChoice } from '../groupTextReview';
import { hasOwnWaitingSaves } from '../ownSaveLine';
import { readCouncilTopicConflict, readPlanTemplateNameConflict, readServiceOrderTitleConflict, readServiceStepConflict, readTagColorConflict,
  readThoughtLockComparison, readThoughtPlacementComparison, readThoughtTagComparison } from '../rowConflictDetails';
import { isReturnedServiceOrderInput } from '../serviceOrderInput';
import { readServiceStepTextChoice } from '../serviceOrderStepChoice';
import { DataSession } from '../session';

import type { ConflictDetail, DocumentData, ResourceSnapshot } from '../types';

const word = (value: unknown) => ({ exists: true as const, value: value as never });
const snapshot = (collection: string, value: DocumentData, revision = 1): ResourceSnapshot => ({ resource: { collection, id: 'one' }, value,
  metadata: { protocol: 1, generation: 'g', revision, deleted: false } });

/**
 * The most ordinary case: offline, typed and saved A, typed and saved B. The server answers the first Save with a conflict
 * because another device saved P. The checkpoint then holds both Saves, and the question must show B (the latest own words)
 * and P, as it does for a single Save.
 */
function twoSaves(base: ResourceSnapshot, a: DocumentData, b: DocumentData, stored: ResourceSnapshot, conflict: ConflictDetail) {
  const session = new DataSession(base);
  session.edit(a);
  session.registerCommit('a', 1, a);
  session.edit(b);
  session.registerCommit('b', 2, b);
  session.accept({ kind: 'conflict', operationId: 'a', snapshot: stored, conflicts: [conflict] });
  const checkpoint = session.checkpoint();
  expect(Object.keys(checkpoint.pending).sort()).toEqual(['a', 'b']);
  return checkpoint;
}
const exact = (field: string, collection: string, extra: DocumentData = {}) => {
  const base = snapshot(collection, { [field]: 'Opening', ...extra });
  const stored = snapshot(collection, { [field]: 'P', ...extra }, 2);
  return twoSaves(base, { [field]: 'A', ...extra }, { [field]: 'B', ...extra }, stored,
    { path: [field], base: word('Opening'), mine: word('A'), theirs: word('P') });
};

describe('readers that asked for exactly one waiting Save show the question for a line of two', () => {
  it('plan template name', () => { expect(readPlanTemplateNameConflict(exact('name', 'planTemplates'))).toEqual({ mine: 'B', stored: 'P' }); });
  it('service order title', () => { expect(readServiceOrderTitleConflict(exact('title', 'serviceOrders'))).toEqual({ mine: 'B', stored: 'P' }); });
  it('tag colour', () => { expect(readTagColorConflict(exact('color', 'tags', { required: false }))).toEqual({ mine: 'B', stored: 'P' }); });

  const thought = (extra: DocumentData = {}) => ({ id: 'one', date: '2026-11-08', tags: [], text: 'Words', ...extra });
  const row = (extra: DocumentData) => ({ thoughts: [thought(extra)] });

  it('thought lock', () => {
    const base = snapshot('sermons', row({ isLocked: false }));
    const stored = snapshot('sermons', row({ isLocked: false }), 2);
    const checkpoint = twoSaves(base, row({ isLocked: true }), row({ isLocked: true, text: 'Words and more' }), stored,
      { path: ['thoughts', 'id:one', 'isLocked'], base: word(false), mine: word(true), theirs: word(false) });
    expect(readThoughtLockComparison(checkpoint)?.locks).toEqual([expect.objectContaining({ text: 'Words and more', mine: true, stored: false })]);
  });

  it('thought tag', () => {
    const base = snapshot('sermons', row({ tags: [] }));
    const stored = snapshot('sermons', row({ tags: [] }), 2);
    const checkpoint = twoSaves(base, row({ tags: ['custom'] }), row({ tags: ['custom'], text: 'Words and more' }), stored,
      { path: ['thoughts', 'id:one', 'tags', 'string:custom'], base: word(false), mine: word(true), theirs: word(false) });
    expect(readThoughtTagComparison(checkpoint)?.tags).toEqual([expect.objectContaining({ tag: 'custom', text: 'Words and more' })]);
  });

  it('does not grant a placement choice without the exact queued placement', () => {
    const location = (outlinePointId: string, subPointId: string | null) => ({ outlinePointId, subPointId });
    const opening = location('first', 'first-sub'), saved = location('last', null);
    const outline = { introduction: [{ id: 'first', text: 'First', subPoints: [{ id: 'first-sub', text: 'Sub', position: 0 }] }],
      main: [], conclusion: [{ id: 'last', text: 'Last' }] };
    const board = (list: 'introduction' | 'conclusion') => ({ introduction: list === 'introduction' ? ['one'] : [], main: [], conclusion: list === 'conclusion' ? ['one'] : [], ambiguous: [] });
    const value = (placed: typeof opening, list: 'introduction' | 'conclusion', text: string) =>
      ({ thoughts: [thought({ ...placed, text })], outline, structure: board(list), thoughtsBySection: board(list) });
    const base = snapshot('sermons', value(opening, 'introduction', 'Words'));
    const stored = snapshot('sermons', value(saved, 'conclusion', 'Words'), 2);
    const checkpoint = twoSaves(base, value(opening, 'introduction', 'Independent A'), value(opening, 'introduction', 'Independent B'), stored,
      { path: ['thoughts', 'id:one', 'outlineLocation'], base: word(opening), mine: word(opening), theirs: word(saved) });
    expect(readThoughtPlacementComparison(checkpoint)).toBeUndefined();
  });

  it('council section title', () => {
    const topics = (title: string) => ({ topics: [{ id: 't', title, questions: [] }] });
    const checkpoint = twoSaves(snapshot('councils', topics('Opening')), topics('A'), topics('B'), snapshot('councils', topics('P'), 2),
      { path: ['topics', 'id:t', 'title'], base: word('Opening'), mine: word('A'), theirs: word('P') });
    expect(readCouncilTopicConflict(checkpoint)).toMatchObject({ field: 'title', mine: 'B', stored: 'P' });
  });

  it('service step body and title', () => {
    for (const field of ['body', 'title'] as const) {
      const steps = (words: string) => ({ steps: [{ id: 's', title: 'T', body: 'Body', order: 1, [field]: words }] });
      const checkpoint = twoSaves(snapshot('serviceOrders', steps('Opening')), steps('A'), steps('B'), snapshot('serviceOrders', steps('P'), 2),
        { path: ['steps', 'id:s', field], base: word('Opening'), mine: word('A'), theirs: word('P') });
      expect(readServiceStepTextChoice(checkpoint)).toMatchObject({ rowId: 's', field, mine: 'B', stored: 'P' });
      expect(readServiceStepConflict(checkpoint)).toMatchObject({ field, mine: 'B', stored: 'P' });
    }
  });

  it('council topic summary', () => {
    const topics = (summary: string) => ({ topics: [{ id: 't', title: 'Title', summary, questions: [] }] });
    const checkpoint = twoSaves(snapshot('councils', topics('Opening')), topics('A'), topics('B'), snapshot('councils', topics('P'), 2),
      { path: ['topics', 'id:t', 'summary'], base: word('Opening'), mine: word('A'), theirs: word('P') });
    expect(readCouncilSummaryChoice(checkpoint)).toMatchObject({ field: 'summary', mine: 'B', stored: 'P' });
  });

  it('plan template name through the text choice', () => {
    const checkpoint = exact('name', 'planTemplates');
    expect(readDocumentTextChoice(checkpoint)).toBeDefined();
  });

  it('reads the live words without changing the answered Save or its conflict', () => {
    const checkpoint = exact('name', 'planTemplates');
    expect(readPlanTemplateNameConflict(checkpoint)).toEqual({ mine: 'B', stored: 'P' });
    expect(Object.keys(checkpoint.pending)).toEqual(['a', 'b']);
    expect(checkpoint.conflicts[0].mine).toEqual(word('A'));
    expect(checkpoint.draft).toEqual({ name: 'B' });
  });

  it.each(['borrowed form', 'borrowed row', 'ambiguous order', 'removed document'])(
    'does not grant a field choice for a %s', mode => {
      const checkpoint = exact('name', 'planTemplates');
      const { a, b } = checkpoint.pending;
      if (mode === 'borrowed form') b.borrowedManualScope = 'other-tab';
      if (mode === 'borrowed row') b.borrowedRowText = true;
      if (mode === 'ambiguous order') b.generation = a.generation;
      if (mode === 'removed document') b.value = null;
      expect(hasOwnWaitingSaves(checkpoint)).toBe(false);
      expect(readDocumentTextChoice(checkpoint)).toBeUndefined();
      expect(readPlanTemplateNameConflict(checkpoint)).toBeUndefined();
    });

  it('shows only the latest value of a group description or a returned series title', () => {
    expect(readGroupFlowTextChoice(exact('description', 'groups'))).toMatchObject({ mine: 'B', stored: 'P' });
    const base = snapshot('series', { title: 'Opening' });
    const checkpoint = twoSaves(base, { title: 'A' }, { title: 'B' }, snapshot('series', { title: 'Opening' }, 3),
      { path: ['title'], base: word('Opening'), mine: word('A'), theirs: word('Opening') });
    expect(readDocumentTextChoice(checkpoint)?.checkpoint.conflicts[0].mine).toEqual(word('B'));
    checkpoint.pending.b.borrowedManualScope = 'other-tab';
    expect(readDocumentTextChoice(checkpoint)).toBeUndefined();
  });

  it('keeps a service order input attached to the exact field', () => {
    const checkpoint = exact('title', 'serviceOrders');
    const input = { field: 'orderTitle' as const, before: 'A', value: 'B', time: null };
    expect(isReturnedServiceOrderInput(checkpoint, input)).toBe(true);
    expect(isReturnedServiceOrderInput(checkpoint, { ...input, field: 'title', stepId: 'x' })).toBe(false);
    checkpoint.pending.b.borrowedManualScope = 'other-tab';
    expect(isReturnedServiceOrderInput(checkpoint, input)).toBe(false);
  });

  it('and still shows nothing when the saved words equal the latest own words', () => {
    const base = snapshot('planTemplates', { name: 'Opening' });
    const stored = snapshot('planTemplates', { name: 'B' }, 2);
    const checkpoint = twoSaves(base, { name: 'A' }, { name: 'B' }, stored, { path: ['name'], base: word('Opening'), mine: word('A'), theirs: word('B') });
    expect(readPlanTemplateNameConflict(checkpoint)).toBeUndefined();
  });
});
