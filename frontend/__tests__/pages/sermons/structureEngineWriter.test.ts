import { createEngineStructureWriter, savedPlacementVersion } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { validateResourceDocument } from '@/data-engine/resourceSchemas';
import { preservesSermonLinks } from '@/data-engine/sermonIntegrity';

import type { DocumentData, OutlineSubpointMove } from '@/data-engine/types';
import type { SermonOutline, Thought, ThoughtsBySection } from '@/models/models';

const thought = (id: string, text: string, extra: Partial<Thought> = {}): Thought => ({ id, text, tags: [], date: '2026-09-22', ...extra });
const structure = (value: Partial<ThoughtsBySection>): ThoughtsBySection => ({ introduction: [], main: [], conclusion: [], ambiguous: [], ...value });

/** An editor draft the writer edits through `update`, exactly as the engine hands it over. */
function draft(initial: DocumentData) {
  const state = { current: initial as DocumentData | null };
  const document = { update: async (updater: (current: DocumentData | null) => DocumentData | null) => { state.current = updater(state.current); } };
  return { state, writer: createEngineStructureWriter(document, 'owner-1') };
}

const base = () => ({
  userId: 'owner-1', title: 'Grace', verse: 'John 1:14', date: '2026-09-01',
  thoughts: [thought('a', 'First'), thought('b', 'Second')],
  structure: structure({ introduction: ['a'], main: ['b'] }),
  thoughtsBySection: structure({ introduction: ['a'], main: ['b'] }),
}) as unknown as DocumentData;

describe('structure writes on an engine document', () => {
  it('does not clear same-ID sketch words that changed after the note was shown', async () => {
    const shown = { id: 'scratch', createdAt: '2026-11-09T00:00:00.000Z', text: 'Words when editing started' };
    const newer = { ...shown, text: 'Words saved while the field was still open' };
    const { state, writer } = draft({ ...base(), scratch: [newer] });
    await expect(writer.deleteSketch!(shown)).rejects.toMatchObject({ code: 'decision-changed' });
    expect(state.current?.scratch).toEqual([newer]);
    await writer.deleteSketch!(newer);
    expect(state.current?.scratch).toEqual([]);
  });

  it('keeps a move made in another tab while laying this screen\'s own move over the current copy', async () => {
    const { state, writer } = draft(base());
    const opened = structure({ introduction: ['a'], main: ['b'] });
    // Another tab moved "b" to the conclusion after this screen opened.
    state.current = { ...state.current!, structure: structure({ introduction: ['a'], conclusion: ['b'] }) as unknown as DocumentData };
    // This screen moved "a" into the main section.
    await writer.updateStructure('s1', structure({ main: ['a', 'b'] }), opened);
    expect(state.current!.structure).toEqual(expect.objectContaining({ main: ['a'], conclusion: ['b'], introduction: [] }));
    expect(state.current!.thoughtsBySection).toEqual(state.current!.structure);
  });

  it('states only the fields this screen changed, so a text rewritten elsewhere survives a drag', async () => {
    const { state, writer } = draft(base());
    const opened = thought('b', 'Second');
    state.current = { ...state.current!, thoughts: [thought('a', 'First'), thought('b', 'Rewritten on the phone')] as unknown as DocumentData[] };
    const confirmed = await writer.updateThought('s1', { ...opened, position: 2000 }, opened);
    expect(confirmed).toEqual(expect.objectContaining({ id: 'b', text: 'Rewritten on the phone', position: 2000 }));
  });

  it('keeps an omitted position, replaces a number, and removes an explicitly cleared position', async () => {
    const opened = thought('b', 'Second', { position: 1000, outlinePointId: 'point' });
    const { state, writer } = draft({ ...base(), thoughts: [{ ...opened }] });

    const withoutPosition = thought('b', 'Edited', { outlinePointId: 'point' });
    const kept = await writer.updateThought('s1', withoutPosition, opened);
    expect(kept).toStrictEqual({ ...withoutPosition, position: 1000 });

    const renumbered = await writer.updateThought('s1', { ...kept, position: 2000 }, kept);
    expect(renumbered).toStrictEqual({ ...kept, position: 2000 });

    const cleared = await writer.updateThought('s1', { ...renumbered, position: undefined, outlinePointId: undefined }, renumbered);
    expect(() => validateResourceDocument('sermons', state.current!, { kind: 'update', changedFields: ['thoughts'] })).not.toThrow();
    const expected = thought('b', 'Edited', { outlinePointId: null, subPointId: null });
    expect(cleared).toStrictEqual(expected);
    expect(state.current!.thoughts).toStrictEqual([expected]);
  });

  it('keeps omitted optional fields and removes an explicitly cleared lock and key fragments', async () => {
    const stored = thought('b', 'Second', { isLocked: true, keyFragments: ['Second'] });
    const { state, writer } = draft({ ...base(), thoughts: [{ ...stored }] });

    const kept = await writer.updateThought('s1', thought('b', 'Edited'), stored);
    expect(kept).toStrictEqual({ ...stored, text: 'Edited' });

    const cleared = await writer.updateThought('s1', { ...kept, isLocked: undefined, keyFragments: undefined }, kept);
    expect(() => validateResourceDocument('sermons', state.current!, { kind: 'update', changedFields: ['thoughts'] })).not.toThrow();
    expect(cleared).toStrictEqual(thought('b', 'Edited'));
    expect(state.current!.thoughts).toStrictEqual([cleared]);
  });

  it('says whose fragments were marked, and whose place was chosen, so that each action keeps its own time', async () => {
    const stored = thought('b', 'Second', { keyFragments: ['Second'] });
    const update = jest.fn(async (updater: (current: DocumentData | null) => DocumentData | null, _options?: { action?: unknown }) => { updater({ ...base(), thoughts: [{ ...stored }] } as DocumentData); });
    const writer = createEngineStructureWriter({ update }, 'owner-1');
    await writer.updateThought('s1', { ...stored, keyFragments: [] }, stored);
    await writer.updateThought('s1', { ...stored, outlinePointId: 'point' }, stored);
    expect(update.mock.calls.map(([, options]) => options?.action)).toEqual([
      { kind: 'thought-fragments', rowId: 'b' }, { kind: 'thought-placement', rowIds: ['b'] }]);
  });

  it('removes a thought from the document and every section', async () => {
    const { state, writer } = draft(base());
    await writer.deleteThought('s1', thought('a', 'First'));
    const sections = state.current!.structure as unknown as ThoughtsBySection;
    expect(Object.values(sections).flat()).not.toContain('a');
    expect((state.current!.thoughts as unknown as Thought[]).map(item => item.id)).not.toContain('a');
  });

  it('keeps the two sections a board column never read when it hands over its own (BUG-20261010-column-outline-save-cancelled-on-leave)', async () => {
    // The column knows only its section; the other two go in as the same empty placeholder on both
    // sides of the merge, so the document's points there must survive the edit.
    const stored: SermonOutline = {
      introduction: [{ id: 'i1', text: 'Opening story' }],
      main: [{ id: 'm1', text: 'Point' }],
      conclusion: [{ id: 'c1', text: 'Call to act' }],
    };
    const { state, writer } = draft({ ...base(), outline: stored } as unknown as DocumentData);
    const placeholder = { introduction: [], conclusion: [] };
    const saved = await writer.updateSermonOutline('s1', { ...placeholder, main: [{ id: 'm1', text: 'Point, renamed' }] },
      { ...placeholder, main: [{ id: 'm1', text: 'Point' }] }, 'preferMine');
    expect(state.current!.outline).toEqual({ ...stored, main: [{ id: 'm1', text: 'Point, renamed' }] });
    expect(saved).toEqual(state.current!.outline);
  });

  it('merges a plan by point, keeping a point added elsewhere', async () => {
    const opened: SermonOutline = { introduction: [], main: [{ id: 'p1', text: 'One' }], conclusion: [] };
    const { state, writer } = draft({ ...base(), outline: { ...opened, main: [{ id: 'p1', text: 'One' }, { id: 'p2', text: 'Added on the phone' }] } } as unknown as DocumentData);
    const saved = await writer.updateSermonOutline('s1', { ...opened, main: [{ id: 'p1', text: 'One, renamed' }] }, opened, 'preferMine');
    expect(saved?.main.map(point => point.text)).toEqual(['One, renamed', 'Added on the phone']);
    expect((state.current!.outline as unknown as SermonOutline).main).toHaveLength(2);
  });

  it('never places a thought deleted on another device, so the server has nothing to refuse', async () => {
    const { state, writer } = draft(base());
    const opened = structure({ introduction: ['a'], main: ['b'] });
    // The phone deleted "b"; this board still shows it and moves "a" next to it.
    state.current = { ...state.current!, thoughts: [thought('a', 'First')] as unknown as DocumentData[],
      structure: structure({ introduction: ['a'] }) as unknown as DocumentData };
    const before = state.current!;
    await writer.updateStructure('s1', structure({ main: ['a', 'b', 'a'] }), opened);
    expect(state.current!.structure).toEqual(expect.objectContaining({ introduction: [], main: ['a'] }));
    // The server's own integrity rule accepts the result.
    expect(preservesSermonLinks(before, state.current!)).toBe(true);
  });

  it('refuses a document of another owner instead of writing into it', async () => {
    const { writer } = draft({ ...base(), userId: 'someone-else' } as unknown as DocumentData);
    await expect(writer.updateStructure('s1', structure({ main: ['a'] }), null)).rejects.toThrow('not available');
  });

  it('keeps a sub-point rewritten on the phone when this board rewrites another sub-point of the same point (BUG-20261011-outline-point-merge-loses-subpoint-edit)', async () => {
    const subs = (x: string, y: string) => [{ id: 'sx', text: x, position: 1 }, { id: 'sy', text: y, position: 2 }];
    const opened: SermonOutline = { introduction: [], main: [{ id: 'm1', text: 'Point', subPoints: subs('X', 'Y') }], conclusion: [] };
    const { state, writer } = draft({ ...base(), outline: opened as unknown as DocumentData });
    // The phone's rewrite of sub-point Y reached this document before the board handed its edit over.
    state.current = { ...state.current!, outline: { ...opened, main: [{ id: 'm1', text: 'Point', subPoints: subs('X', 'Y on the phone') }] } as unknown as DocumentData };

    await writer.updateSermonOutline('s1', { ...opened, main: [{ id: 'm1', text: 'Point', subPoints: subs('X on the board', 'Y') }] }, opened);

    const main = (state.current!.outline as unknown as SermonOutline).main;
    expect(main[0].subPoints?.map(sub => sub.text)).toEqual(['X on the board', 'Y on the phone']);
  });
});

describe('scoped structure placement intent', () => {
  const original = ['a', 'b', 'c', 'd'];
  const preview = ['d', 'c', 'b', 'a'];
  const initial = () => ({ ...base(),
    thoughts: original.map(id => thought(id, `Authored ${id}`)),
    structure: structure({ main: original }), thoughtsBySection: structure({ main: original }),
  }) as unknown as DocumentData;

  it('preserves every unselected stored section and relative order', async () => {
    const { state, writer } = draft(initial());
    state.current = { ...state.current!, structure: structure({ main: ['a', 'c', 'd'], conclusion: ['b'] }) as unknown as DocumentData };
    await writer.updateStructure('s1', structure({ main: preview }), structure({ main: original }), { thoughtIds: ['a'] });
    expect(state.current!.structure).toEqual(structure({ main: ['c', 'd', 'a'], conclusion: ['b'] }));
    expect(state.current!.thoughtsBySection).toEqual(state.current!.structure);
  });

  it('does not interpret an unseen newly created placement as deletion', async () => {
    const opened = initial();
    const stored = { ...opened,
      thoughts: [...original.map(id => thought(id, `Authored ${id}`)), thought('new', 'New thought')],
      structure: structure({ main: [...original, 'new'] }),
      thoughtsBySection: structure({ main: [...original, 'new'] }),
    } as unknown as DocumentData;
    const { state, writer } = draft(stored);
    await writer.updateStructure('s1', structure({ main: preview }), structure({ main: original }), { thoughtIds: ['new'] });
    expect((state.current!.structure as unknown as ThoughtsBySection).main).toEqual([...original, 'new']);
    expect(preservesSermonLinks(opened, state.current!)).toBe(true);
  });

  it('captures selected assignment and placement together without republishing its older words', async () => {
    const opened = initial();
    let current: DocumentData | null = { ...opened, thoughts: original.map(id => thought(id, id === 'a' ? 'Newer authored words' : `Authored ${id}`)) as unknown as DocumentData[] };
    const update = jest.fn(async (apply: (value: DocumentData | null) => DocumentData | null) => { current = apply(current); });
    const writer = createEngineStructureWriter({ update }, 'owner-1');
    const baseline = thought('a', 'Authored a');
    await writer.updateStructure('s1', structure({ main: preview }), structure({ main: original }), {
      thoughtIds: ['a'], thoughtUpdates: [{ thought: { ...baseline, outlinePointId: 'point', subPointId: null }, baseThought: baseline }],
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect((current!.structure as unknown as ThoughtsBySection).main).toEqual(['b', 'c', 'd', 'a']);
    expect((current!.thoughts as unknown as Thought[]).find(value => value.id === 'a')).toMatchObject({ text: 'Newer authored words', outlinePointId: 'point' });
    expect((current!.thoughts as unknown as Thought[]).filter(value => value.id !== 'a').map(value => value.outlinePointId)).toEqual([undefined, undefined, undefined]);
  });

  it('keeps every existing thought when the old sermon has no stored section arrays', async () => {
    const legacy = { ...initial(), structure: undefined, thoughtsBySection: undefined,
      thoughts: original.map((id, index) => thought(id, `Authored ${id}`, { tags: ['main'], date: `2026-09-${String(index + 1).padStart(2, '0')}` })),
    } as unknown as DocumentData;
    const { state, writer } = draft(legacy);
    await writer.updateStructure('s1', structure({ main: preview }), null, { thoughtIds: ['a'] });
    expect((state.current!.structure as unknown as ThoughtsBySection).main).toEqual(['b', 'c', 'd', 'a']);
    expect((state.current!.thoughts as unknown as Thought[]).map(value => value.text)).toEqual(original.map(id => `Authored ${id}`));
  });

  it('leaves unselected stored section membership unchanged when outline metadata differs', async () => {
    const value = { ...initial(), outline: { introduction: [{ id: 'intro', text: 'Opening' }], main: [], conclusion: [] },
      thoughts: original.map(id => thought(id, `Authored ${id}`, { outlinePointId: id === 'b' ? 'intro' : null })),
    } as unknown as DocumentData;
    const { state, writer } = draft(value);
    await writer.updateStructure('s1', structure({ main: preview }), structure({ main: original }), { thoughtIds: ['a'] });
    expect(state.current!.structure).toEqual(structure({ main: ['b', 'c', 'd', 'a'] }));
  });

  it('leaves unselected stored relative order unchanged across outline groups', async () => {
    const value = { ...initial(), outline: { introduction: [], main: [{ id: 'first', text: 'First' }, { id: 'second', text: 'Second' }], conclusion: [] },
      thoughts: original.map((id, index) => thought(id, `Authored ${id}`, { outlinePointId: index % 2 === 0 ? 'first' : 'second' })),
    } as unknown as DocumentData;
    const { state, writer } = draft(value);
    await writer.updateStructure('s1', structure({ main: preview }), structure({ main: original }), { thoughtIds: ['a'] });
    expect((state.current!.structure as unknown as ThoughtsBySection).main).toEqual(['b', 'c', 'd', 'a']);
  });

  it('fills unlisted thoughts in a partial old structure before moving only the selected thought', async () => {
    const value = { ...initial(), structure: structure({ main: ['a'] }), thoughtsBySection: undefined,
      thoughts: original.map((id, index) => thought(id, `Authored ${id}`, { tags: ['main'], date: `2026-09-${String(index + 1).padStart(2, '0')}` })),
    } as unknown as DocumentData;
    const { state, writer } = draft(value);
    await writer.updateStructure('s1', structure({ main: preview }), null, { thoughtIds: ['a'] });
    expect((state.current!.structure as unknown as ThoughtsBySection).main).toEqual(['b', 'c', 'd', 'a']);
  });

  it('allows explicit whole-board acceptance to retain the entire proposal', async () => {
    const { state, writer } = draft(initial());
    await writer.updateStructure('s1', structure({ main: preview }), structure({ main: original }));
    expect((state.current!.structure as unknown as ThoughtsBySection).main).toEqual(preview);
  });
});

describe('a sub-point carried to another point after an own save in the same editor (BUG-20261207-subpoint-move-to-other-point-asked-without-divergence)', () => {
  const plan = (first: string[], second: string[]): SermonOutline => ({ introduction: [], conclusion: [], main: [
    { id: 'p1', text: 'Grace given', subPoints: first.map((id, position) => ({ id, text: id, position })) },
    { id: 'p2', text: 'Grace received', subPoints: second.map((id, position) => ({ id, text: id, position })) },
  ] });
  // The editor opened on revision 1. Since then the person reordered two sub-points of the first point
  // in this same editor, and the server confirmed that save as revision 2.
  const afterOwnReorder = plan(['by faith', 'not by works', 'a gift'], ['received']);
  const carried = plan(['by faith', 'a gift'], ['received', 'not by works']);
  const openedWith = { generation: 'g1', observedRevision: 1 };

  /** The editor's document: `saved` is the copy the server last confirmed, the draft is what the screen shows. */
  function editorOn(saved: { outline: SermonOutline; revision: number; generation?: string }) {
    const state = { current: { ...base(), outline: afterOwnReorder } as unknown as DocumentData | null };
    const moves: OutlineSubpointMove[] = [];
    type Updater = (current: DocumentData | null) => DocumentData | null;
    const snapshot = { value: { outline: saved.outline } as unknown as DocumentData,
      metadata: { generation: saved.generation ?? 'g1', revision: saved.revision } as never };
    const document = {
      update: async (updater: Updater) => { state.current = updater(state.current); },
      commitSubpointMove: async (updater: Updater, move: OutlineSubpointMove) => { moves.push(move); state.current = updater(state.current); },
      outlinePlacementVersion: (shown?: SermonOutline, level?: 'subpoints') => savedPlacementVersion(snapshot, shown, level),
    };
    return { state, moves, writer: createEngineStructureWriter(document, 'owner-1') };
  }
  const carry = (writer: ReturnType<typeof editorOn>['writer'], signed = true) => writer.updateSermonOutline('s1', carried, afterOwnReorder, undefined,
    { apply: (inputBase, _input, edit) => edit(inputBase), subPointMove: { pointId: 'not by works', before: afterOwnReorder, ...(signed && { version: openedWith }) } });

  it('names the saved revision the hand has seen, not the one the editor opened with', async () => {
    const { state, moves, writer } = editorOn({ outline: afterOwnReorder, revision: 2 });

    await carry(writer);

    expect(moves).toEqual([{ subPointId: 'not by works', observedRevision: 2, time: null,
      opening: { parentId: 'p1', previous: 'by faith', next: 'a gift' }, destination: { parentId: 'p2', previous: 'received', next: null } }]);
    expect((state.current!.outline as unknown as SermonOutline).main[1].subPoints?.map(sub => sub.id)).toEqual(['received', 'not by works']);
  });

  it.each([true, false])('keeps a sub-point at its source when the receiving point was removed (signed: %s)', async signed => {
    const live = { ...afterOwnReorder, main: afterOwnReorder.main.slice(0, 1) };
    const { state, writer } = signed ? editorOn({ outline: afterOwnReorder, revision: 2 }) : draft(base());
    state.current!.outline = live as unknown as DocumentData;

    await expect(carry(writer, signed)).rejects.toMatchObject({ code: 'decision-changed' });

    expect(state.current!.outline).toEqual(live);
  });

  it('does not bring back the original point after the sub-point has already been moved out of it', async () => {
    const live = { ...carried, main: carried.main.slice(1) };
    const { state, writer } = draft({ ...base(), outline: live } as unknown as DocumentData);

    await expect(carry(writer, false)).rejects.toMatchObject({ code: 'decision-changed' });

    expect(state.current!.outline).toEqual(live);
  });

  it('keeps the opening revision while the saved copy shows the sub-points elsewhere', async () => {
    // Another device carried «a gift» to the second point; this editor still shows it under the first.
    const { moves, writer } = editorOn({ outline: plan(['by faith', 'not by works'], ['received', 'a gift']), revision: 2 });

    await carry(writer);

    expect(moves.map(move => move.observedRevision)).toEqual([1]);
  });

  it.each([false, true])('uses the order on the board to name the revision of a sub-point move (same display %s)', async same => {
    const snapshot = plan(['by faith', 'not by works', 'a gift'], ['received']);
    const children = snapshot.main[0].subPoints!;
    if (same) children.reverse(); // The storage order changed; the displayed order did not.
    else children[1].position = 3; // The same array now shows the middle sub-point last.
    const { moves, writer } = editorOn({ outline: snapshot, revision: 2 });
    await carry(writer);
    expect(moves.map(move => move.observedRevision)).toEqual([same ? 2 : 1]);
  });

  it('keeps the opening revision until the own save before it is confirmed', async () => {
    const { moves, writer } = editorOn({ outline: plan(['not by works', 'by faith', 'a gift'], ['received']), revision: 1 });

    await carry(writer);

    expect(moves.map(move => move.observedRevision)).toEqual([1]);
  });

  it('refuses a gesture begun on a document that has since been recreated', async () => {
    const { moves, writer } = editorOn({ outline: afterOwnReorder, revision: 1, generation: 'g2' });

    await expect(carry(writer)).rejects.toThrow('not available');
    expect(moves).toEqual([]);
  });

  it('reads the saved copy by where the sub-points are, whatever the words and the order of the points', () => {
    const saved = (outline: SermonOutline) => ({ value: { outline } as unknown as DocumentData, metadata: { generation: 'g1', revision: 7 } as never });
    const reworded: SermonOutline = { introduction: [afterOwnReorder.main[1]], conclusion: [],
      main: [{ ...afterOwnReorder.main[0], text: 'Grace, renamed on the phone' }] };

    expect(savedPlacementVersion(saved(reworded), afterOwnReorder, 'subpoints')).toEqual({ generation: 'g1', observedRevision: 7 });
    expect(savedPlacementVersion(saved(plan(['by faith', 'not by works', 'a gift', 'added elsewhere'], ['received'])), afterOwnReorder, 'subpoints')).toBeUndefined();
    expect(savedPlacementVersion(saved({ ...afterOwnReorder, main: [afterOwnReorder.main[0]] }), afterOwnReorder, 'subpoints')).toBeUndefined();
    // A point move asks about the order of points only, as before.
    expect(savedPlacementVersion(saved(reworded), afterOwnReorder)).toBeUndefined();
    expect(savedPlacementVersion(saved(carried), afterOwnReorder)).toEqual({ generation: 'g1', observedRevision: 7 });
  });
});

describe('a point added offline and moved before the server has seen the addition', () => {
  const plan = (ids: string): SermonOutline => ({
    introduction: [], main: [...ids].map(id => ({ id, text: id })), conclusion: [],
  });
  const data = (outline: SermonOutline) => ({ outline } as unknown as DocumentData);
  const saved = (outline: SermonOutline) => ({ value: data(outline), metadata: { generation: 'g1', revision: 7 } as never });
  const pending = (...orders: string[]) => Object.fromEntries(orders.map((order, i) => [
    'save' + i, { value: data(plan(order)), generation: i + 1 },
  ]));
  const scope = { pointId: 'n' };

  it.each([['abcdn'], ['abcdn', 'nabcd']])('carries the original revision through its own queued plans starting with %s', (...orders) => {
    expect(savedPlacementVersion(saved(plan('abcd')), plan(orders.at(-1)!), scope, pending(...orders)))
      .toEqual({ generation: 'g1', observedRevision: 7 });
  });

  it('does not claim an unseen plan, a repeated identifier or a promoted sub-point', () => {
    const opening = plan('abcd'), shown = plan('abcdn');
    for (const queue of [pending(), pending('nabcd'), pending('abcdn', 'abcd', 'abcdn'), pending('abcdnn')]) {
      expect(savedPlacementVersion(saved(opening), shown, scope, queue)).toBeUndefined();
    }
    opening.main[0].subPoints = [{ id: 'n', text: 'Nested', position: 1 }];
    expect(savedPlacementVersion(saved(opening), shown, scope, pending('abcdn'))).toBeUndefined();
  });
});
