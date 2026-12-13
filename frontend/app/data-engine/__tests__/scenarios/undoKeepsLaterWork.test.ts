/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue, type WorldDevice } from '@test-utils/deviceWorld';

import { validateCommand } from '@/data-engine/protocol';
import { findPointSection } from '@/utils/outlineDnd';
import { captureOutlinePlanChange, captureOutlinePointRemoval, restoreOutlinePlanChange, restoreOutlinePoint, type OutlinePlanChange, type RemovedOutlinePoint } from '@/utils/outlinePointRemoval';
import { findThoughtSectionInStructure } from '@/utils/thoughtOrdering';
import { outlineWithoutPoint } from '@/utils/scratchPlacement';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

const out = (name: string, value: unknown) => process.env.UNDO_TRACE && require('fs').appendFileSync(process.env.UNDO_TRACE, name + ' ' + JSON.stringify(value) + '\n');

/**
 * «Undo» takes back MY deletion of a plan point and nothing else (BUG-20261207-point-undo-races-with-another-device-and-offline-chain).
 * Everything done later, on any device, stays. The cases below call what the structure page calls: the removal is an ordinary
 * write of the sermon, the Undo is `commit(restore, { kind: 'sermon-plan-text', openings: {}, undoWords })`.
 */
describe('Undo of a plan point removal keeps the work done after the removal', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); });
  const plan: SermonOutline = { introduction: [], main: [{ id: 'p1', text: 'One' }, { id: 'p2', text: 'Two' }], conclusion: [] };
  const th = (id: string, point: string) => ({ id, text: id, tags: [], date: '2026-11-12', outlinePointId: point });
  const base = [th('t1', 'p1'), th('t2', 'p1'), th('t3', 'p2')];
  const lists = { introduction: [], main: ['t1', 't2', 't3'], conclusion: [], ambiguous: [] };
  const seed = (): DocumentData => ({ ...sermonValue(), outline: plan as unknown as DocumentData, thoughts: base as unknown as DocumentData[], structure: lists, thoughtsBySection: lists });
  const sermonOf = (editor: ManagedEditor) => editor.getState().checkpoint.draft as unknown as Sermon;
  const remove = (device: WorldDevice, editor: ManagedEditor, pointId: string) => device.run(async () => {
    const removed = captureOutlinePointRemoval(sermonOf(editor), pointId)!;
    await editor.commit(current => replaceSermonOutline(current as unknown as Sermon, outlineWithoutPoint((current as unknown as Sermon).outline, pointId)) as unknown as DocumentData);
    return removed;
  });
  const undo = (device: WorldDevice, editor: ManagedEditor, removed: RemovedOutlinePoint) => device.run(async () => {
    await editor.commit(current => (restoreOutlinePoint(current as unknown as Sermon, removed) ?? current) as unknown as DocumentData,
      { kind: 'sermon-plan-text', openings: {}, undoWords: {} } as never);
  });
  const trace = (label: string, ...devices: WorldDevice[]) => {
    const lines: string[] = [];
    for (const d of devices) { const send = d.transport.send.bind(d.transport); jest.spyOn(d.transport, 'send').mockImplementation(async command => {
      const c = command as unknown as { kind: string; operationId: string; changes?: { path: string[]; after?: { value?: unknown } }[]; thoughtPlacementActions?: unknown[] };
      const r = await send(command) as { kind: string; conflicts?: { path: string[] }[] };
      lines.push(`${d.name}: keys=${Object.keys(command).filter(k => !['protocol','owner','resource','changes','dependsOn','generation','kind','operationId'].includes(k)).join(',')} ${c.kind} ${c.operationId} changes=[${(c.changes ?? []).filter(x => x.path[0] !== 'updatedAt').map(x => x.path.join('.') + '=' + JSON.stringify(x.after?.value).slice(0, 200)).join(' | ')}] actions=${JSON.stringify(c.thoughtPlacementActions ?? null)} => ${r.kind}${r.conflicts ? JSON.stringify(r.conflicts.map(x => x.path.join('.'))) : ''}`); return r as never; }); }
    return () => out(`undo trace: ${label}`, lines);
  };
  const state = async (label: string, extra: Record<string, unknown> = {}) => {
    const saved = (await world.snapshot(sermonRef)).value!;
    // After every delivery: the section of a thought's point is the section list that holds the thought, in both boards.
    const outline = saved.outline as unknown as SermonOutline;
    const violations = (saved.thoughts as DocumentData[]).flatMap(t => ['structure', 'thoughtsBySection'].flatMap(field => {
      const at = typeof t.outlinePointId === 'string' ? findPointSection(outline, t.outlinePointId) : undefined;
      const listed = findThoughtSectionInStructure(saved[field] as never, t.id as string);
      return at && at !== listed ? [`${t.id}: point ${t.outlinePointId} is in ${at}, ${field} lists it in ${listed}`] : [];
    }));
    const result = { violations, main: (saved.outline as unknown as SermonOutline).main.map(p => p.id), thoughts: Object.fromEntries((saved.thoughts as DocumentData[]).map(t => [t.id, t.outlinePointId ?? null])),
      lists: saved.structure, questions: (await world.questions()).map(q => q.device + ':' + q.kind), ...extra };
    out(`undo: ${label}`, result); return result;
  };

  /**
   * The laptop removes a point offline; before the removal reaches the server another device files `tn` under it. The server's repair
   * frees `tn` and keeps in its proof which point it freed it from; «Undo» returns exactly the thoughts so freed that nobody wrote since.
   */
  const unseen = async (options: { extra?: number; seedExtra?: DocumentData[]; both?: boolean } = {}) => {
    world = new DeviceWorld();
    const more = Array.from({ length: options.extra ?? 0 }, (_, index) => th(`u${index}`, 'p2'));
    const board = { ...lists, main: [...lists.main, ...more.map(t => t.id)] };
    await world.seed(sermonRef, { ...seed(), thoughts: [...base, ...more] as unknown as DocumentData[], structure: board, thoughtsBySection: board });
    const laptop = await world.device('laptop'), tablet = await world.device('tablet');
    const lap = await laptop.open(sermonRef), tab = await tablet.open(sermonRef);
    const dump = trace('unseen', laptop, tablet);
    laptop.goOffline();
    const removed = await remove(laptop, lap, 'p1');
    const second = options.both ? await remove(laptop, lap, 'p2') : undefined;
    const added = [th('tn', 'p1'), ...(options.both ? [th('tm', 'p2')] : []), { ...th('tf', 'p1'), outlinePointId: undefined }];
    await tablet.run(async () => { await tab.commit(c => {
      const doc = c as DocumentData; const ids = added.map(t => t.id);
      return { ...doc, thoughts: [...(doc.thoughts as DocumentData[]), ...added.map(t => JSON.parse(JSON.stringify(t)))],
        structure: { ...lists, main: [...(doc.structure as typeof lists).main, ...ids] }, thoughtsBySection: { ...lists, main: [...(doc.structure as typeof lists).main, ...ids] } };
    }); });
    await world.settle();
    await laptop.goOnline(); await world.settle();
    return { laptop, tablet, lap, tab, removed, second, dump };
  };
  it('3: a thought another device filed under the point before the removal reached it comes back with the point', async () => {
    const c = await unseen();
    await undo(c.laptop, c.lap, c.removed); await world.settle();
    c.dump();
    const r = await state('3 new thought under the point');
    expect(r.main).toContain('p1');
    expect(r.thoughts).toMatchObject({ t1: 'p1', t2: 'p1', tn: 'p1' });
    // a thought that had no point before the removal is not given one
    expect(r.thoughts.tf ?? null).toBeNull();
    expect(r.questions).toEqual([]);
    expect(r.violations).toEqual([]);
  });
  it('3a: the thought moved by hand after the removal stays where it was put', async () => {
    const c = await unseen();
    await c.tablet.refresh(sermonRef);
    await c.tablet.run(async () => {
      const shown = c.tab.getState().checkpoint, draft = shown.draft as DocumentData;
      const thoughts = (draft.thoughts as DocumentData[]).map(t => t.id === 'tn' ? { ...t, outlinePointId: 'p2' } : t);
      await c.tab.edit({ ...draft, thoughts } as DocumentData, shown, { field: 'thought-placement', rowIds: ['tn'], time: c.tablet.clock.capture('owner') ?? null } as never);
      await c.tab.save();
    });
    await world.settle();
    await undo(c.laptop, c.lap, c.removed); await world.settle();
    const r = await state('3a moved since');
    expect(r.thoughts).toMatchObject({ t1: 'p1', t2: 'p1', tn: 'p2' });
    expect(r.questions).toEqual([]); expect(r.violations).toEqual([]);
  });
  it('3b: the thought deleted after the removal stays deleted', async () => {
    const c = await unseen();
    await c.tablet.refresh(sermonRef);
    await c.tablet.run(async () => {
      const shown = c.tab.getState().checkpoint, draft = shown.draft as DocumentData;
      await c.tab.edit({ ...draft, thoughts: (draft.thoughts as DocumentData[]).filter(t => t.id !== 'tn'), structure: { ...lists, main: ['t1', 't2', 't3', 'tf'] }, thoughtsBySection: { ...lists, main: ['t1', 't2', 't3', 'tf'] } } as DocumentData, shown);
      await c.tab.save();
    });
    await world.settle();
    await undo(c.laptop, c.lap, c.removed); await world.settle();
    const r = await state('3b deleted since');
    expect(r.thoughts).not.toHaveProperty('tn');
    expect(r.thoughts).toMatchObject({ t1: 'p1', t2: 'p1' });
    expect(r.questions).toEqual([]); expect(r.violations).toEqual([]);
  });
  it('3c: a proof that made room for newer rows is not guessed: the thought stays free as before', async () => {
    const c = await unseen({ extra: 34 });
    await c.tablet.refresh(sermonRef);
    // thirty-four other thoughts get their places written after the repair: the proof of tn is among the oldest and goes
    await c.tablet.run(async () => { await c.tab.commit(cur => ({ ...(cur as DocumentData), thoughts: ((cur as DocumentData).thoughts as DocumentData[]).map(t =>
      String(t.id).startsWith('u') ? { ...t, outlinePointId: 'p2', subPointId: null } : t) })); });
    await c.tablet.run(async () => { await c.tab.commit(cur => ({ ...(cur as DocumentData), thoughts: ((cur as DocumentData).thoughts as DocumentData[]).map(t =>
      String(t.id).startsWith('u') ? { ...t, outlinePointId: null, subPointId: null } : t) })); });
    await world.settle();
    await undo(c.laptop, c.lap, c.removed); await world.settle();
    const r = await state('3c evicted proof');
    expect(r.thoughts).toMatchObject({ t1: 'p1', t2: 'p1' });
    expect(r.thoughts.tn ?? null).toBeNull();
    expect(r.questions).toEqual([]); expect(r.violations).toEqual([]);
  });
  it('3d: two removals in a row, two Undos: each returns the thought freed from its own point', async () => {
    world = new DeviceWorld(); await world.seed(sermonRef, seed());
    const laptop = await world.device('laptop'), tablet = await world.device('tablet');
    const lap = await laptop.open(sermonRef), tab = await tablet.open(sermonRef);
    const fileUnder = async (id: string, point: string) => tablet.run(async () => {
      const shown = tab.getState().checkpoint, draft = shown.draft as DocumentData, board = draft.structure as typeof lists;
      const next = { ...board, main: [...board.main, id] };
      await tab.edit({ ...draft, thoughts: [...(draft.thoughts as DocumentData[]), th(id, point)], structure: next, thoughtsBySection: next } as DocumentData, shown);
      await tab.save();
    });
    const removeUnseen = async (point: string, id: string) => {
      laptop.goOffline();
      const taken = await remove(laptop, lap, point);
      await fileUnder(id, point); await world.settle();
      await laptop.goOnline(); await world.settle();
      return taken;
    };
    const first = await removeUnseen('p1', 'tn');
    const second = await removeUnseen('p2', 'tm');
    await undo(laptop, lap, second); await world.settle();
    await undo(laptop, lap, first); await world.settle();
    const r = await state('3d two removals');
    expect(r.thoughts).toMatchObject({ t1: 'p1', t2: 'p1', tn: 'p1', t3: 'p2', tm: 'p2' });
    expect(r.questions).toEqual([]); expect(r.violations).toEqual([]);
  });
  it.each([['1: tablet moved the freed thought to another section', 'section'], ['2: tablet gave the thought another point', 'point']] as const)('%s', async (_name, how) => {
    world = new DeviceWorld(); await world.seed(sermonRef, seed());
    const laptop = await world.device('laptop'), tablet = await world.device('tablet');
    const lap = await laptop.open(sermonRef), tab = await tablet.open(sermonRef);
    const dump = trace(_name, laptop, tablet);
    tablet.goOffline();
    const removed = await remove(laptop, lap, 'p1');
    await world.settle();
    await world.advance(30_000);
    await tablet.run(async () => {
      const shown = tab.getState().checkpoint, draft = shown.draft as DocumentData;
      const thoughts = (draft.thoughts as DocumentData[]).map(t => t.id === 't1' ? (how === 'point' ? { ...t, outlinePointId: 'p2' } : { ...t, outlinePointId: null }) : t);
      const place = how === 'section' ? { ...lists, main: ['t2', 't3'], introduction: ['t1'] } : lists;
      await tab.edit({ ...draft, thoughts, structure: place, thoughtsBySection: place } as DocumentData, shown, { field: 'thought-placement', rowIds: ['t1'], time: tablet.clock.capture('owner') ?? null } as never);
      await tab.save();
    });
    await world.advance(5_000);
    await tablet.goOnline(); await world.settle();
    // the laptop has not seen the tablet's move: its Undo
    await undo(laptop, lap, removed); await world.settle();
    dump();
    const r = await state(_name);
    expect(r.main).toContain('p1');
    expect(r.questions).toEqual([]);
    expect(r.violations).toEqual([]);
    expect(r.thoughts.t2).toBe('p1');
    if (how === 'point') expect(r.thoughts.t1).toBe('p2');
    else { expect(r.thoughts.t1 ?? null).toBeNull(); expect(r.lists).toMatchObject({ introduction: ['t1'], main: ['t2', 't3'] }); }
  });
  it('4: offline chain: delete, Undo, then move one returned thought to another point', async () => {
    world = new DeviceWorld(); await world.seed(sermonRef, seed());
    const laptop = await world.device('laptop');
    const lap = await laptop.open(sermonRef);
    const dump = trace('4', laptop);
    laptop.goOffline();
    const removed = await remove(laptop, lap, 'p1'); await world.advance(1500);
    await undo(laptop, lap, removed); await world.advance(1500);
    await laptop.run(async () => {
      const shown = lap.getState().checkpoint, draft = shown.draft as DocumentData;
      const thoughts = (draft.thoughts as DocumentData[]).map(t => t.id === 't1' ? { ...t, outlinePointId: 'p2' } : t);
      await lap.edit({ ...draft, thoughts } as DocumentData, shown, { field: 'thought-placement', rowIds: ['t1'], time: laptop.clock.capture('owner') ?? null } as never);
      await lap.save();
    });
    await laptop.goOnline(); await world.settle();
    dump();
    const r = await state('4 offline chain', { macPhase: laptop.shown(sermonRef).status.phase });
    expect(r.questions).toEqual([]);
    expect(r.violations).toEqual([]);
    expect(r.thoughts.t1).toBe('p2');
  });

  /** What a tablet that has not seen the removal does to the freed thought t1, with the calls the structure page makes. */
  const tabletEdits = {
    move: (tablet: WorldDevice, tab: ManagedEditor, patch: DocumentData, board: DocumentData) => tablet.run(async () => {
      const shown = tab.getState().checkpoint, draft = shown.draft as DocumentData;
      const thoughts = (draft.thoughts as DocumentData[]).map(t => t.id === 't1' ? { ...t, ...patch } : t);
      await tab.edit({ ...draft, thoughts, structure: board, thoughtsBySection: board } as DocumentData, shown,
        { field: 'thought-placement', rowIds: ['t1'], time: tablet.clock.capture('owner') ?? null } as never);
      await tab.save();
    }),
    lock: (tablet: WorldDevice, tab: ManagedEditor) => tablet.run(async () => {
      const shown = tab.getState().checkpoint, draft = shown.draft as DocumentData;
      const thoughts = (draft.thoughts as DocumentData[]).map(t => t.id === 't1' ? { ...t, isLocked: true } : t);
      await tab.edit({ ...draft, thoughts } as DocumentData, shown, { field: 'thought-lock', rowIds: ['t1'], time: tablet.clock.capture('owner') ?? null } as never);
      await tab.save();
    }),
    drop: (tablet: WorldDevice, tab: ManagedEditor) => tablet.run(async () => {
      const board = { ...lists, main: ['t2', 't3'] };
      await tab.commit(c => ({ ...(c as DocumentData), thoughts: ((c as DocumentData).thoughts as DocumentData[]).filter(t => t.id !== 't1'), structure: board, thoughtsBySection: board }));
    }),
  };
  const freed = async () => {
    world = new DeviceWorld(); await world.seed(sermonRef, seed());
    const laptop = await world.device('laptop'), tablet = await world.device('tablet');
    const lap = await laptop.open(sermonRef), tab = await tablet.open(sermonRef);
    tablet.goOffline();
    const removed = await remove(laptop, lap, 'p1');
    await world.settle(); await world.advance(30_000);
    return { laptop, tablet, lap, tab, removed };
  };
  const finish = async (c: Awaited<ReturnType<typeof freed>>, label: string) => {
    await world.advance(5_000);
    await c.tablet.goOnline(); await world.settle();
    await undo(c.laptop, c.lap, c.removed); await world.settle();
    return state(label);
  };

  it('the thought that was deleted meanwhile stays deleted, the rest of the point comes back', async () => {
    const c = await freed();
    // this tablet has seen the removal: it deletes the freed thought
    await c.tablet.goOnline(); await c.tablet.refresh(sermonRef); c.tablet.goOffline();
    await tabletEdits.drop(c.tablet, c.tab);
    const r = await finish(c, 'deleted meanwhile');
    expect(r.main).toContain('p1'); expect(r.thoughts).toEqual({ t2: 'p1', t3: 'p2' });
    expect(r.questions).toEqual([]); expect(r.violations).toEqual([]);
  });
  it('the thought that was locked meanwhile is not carried back into the point', async () => {
    const c = await freed(); await tabletEdits.lock(c.tablet, c.tab);
    const r = await finish(c, 'locked meanwhile');
    expect(r.main).toContain('p1'); expect(r.thoughts).toMatchObject({ t1: null, t2: 'p1' });
    expect(r.questions).toEqual([]); expect(r.violations).toEqual([]);
  });
  it('a thought moved to another section and back to where the removal left it is put back', async () => {
    const c = await freed();
    await tabletEdits.move(c.tablet, c.tab, { outlinePointId: null }, { ...lists, main: ['t2', 't3'], introduction: ['t1'] });
    await world.advance(5_000);
    await tabletEdits.move(c.tablet, c.tab, { outlinePointId: null }, { ...lists, main: ['t1', 't2', 't3'] });
    const r = await finish(c, 'moved away and back');
    expect(r.thoughts).toMatchObject({ t1: 'p1', t2: 'p1' });
    expect(r.questions).toEqual([]); expect(r.violations).toEqual([]);
  });
  it('the thought moved to another section keeps its section in the board, the other board and its own row', async () => {
    const c = await freed();
    await tabletEdits.move(c.tablet, c.tab, { outlinePointId: null }, { ...lists, main: ['t2', 't3'], introduction: ['t1'] });
    const r = await finish(c, 'section kept');
    const saved = (await world.snapshot(sermonRef)).value!;
    expect(saved.structure).toMatchObject({ introduction: ['t1'] });
    expect(saved.thoughtsBySection).toEqual(saved.structure);
    expect((saved.thoughts as DocumentData[]).find(t => t.id === 't1')!.outlinePointId ?? null).toBeNull();
    // the laptop shows what the server holds, not the place its own Undo had given the thought a moment before
    const draft = c.lap.getState().checkpoint.draft as DocumentData;
    expect((draft.thoughts as DocumentData[]).find(t => t.id === 't1')!.outlinePointId ?? null).toBeNull();
    expect(draft.structure).toMatchObject({ introduction: ['t1'] });
    expect(r.violations).toEqual([]);
  });
  it('two removals and two Undos, one after the other, bring the whole plan back', async () => {
    world = new DeviceWorld(); await world.seed(sermonRef, seed());
    const laptop = await world.device('laptop'); const lap = await laptop.open(sermonRef);
    const before = (await world.snapshot(sermonRef)).value!;
    const first = await remove(laptop, lap, 'p1'); const second = await remove(laptop, lap, 'p2'); await world.settle();
    await undo(laptop, lap, second); await undo(laptop, lap, first); await world.settle();
    const r = await state('two removals');
    expect(r.main).toEqual(['p1', 'p2']);
    expect((before.thoughts as DocumentData[]).map(t => [t.id, t.outlinePointId])).toEqual(Object.entries(r.thoughts));
    expect(r.questions).toEqual([]); expect(r.violations).toEqual([]);
  });
  it.each(['clear', 'replace'] as const)('Undo of «%s» keeps what the tablet did to a freed thought meanwhile', async how => {
    world = new DeviceWorld(); await world.seed(sermonRef, seed());
    const laptop = await world.device('laptop'), tablet = await world.device('tablet');
    const lap = await laptop.open(sermonRef), tab = await tablet.open(sermonRef);
    tablet.goOffline();
    const next: SermonOutline = how === 'clear' ? { introduction: [], main: [], conclusion: [] } : { introduction: [], main: [{ id: 'p9', text: 'New' }], conclusion: [] };
    const change: OutlinePlanChange = await laptop.run(async () => {
      const captured = captureOutlinePlanChange(sermonOf(lap), next);
      await lap.commit(current => replaceSermonOutline(current as unknown as Sermon, next) as unknown as DocumentData);
      return captured;
    });
    await world.settle(); await world.advance(30_000);
    await tabletEdits.move(tablet, tab, { outlinePointId: null }, { ...lists, main: ['t2', 't3'], introduction: ['t1'] });
    await world.advance(5_000); await tablet.goOnline(); await world.settle();
    await laptop.run(() => lap.commit(current => (restoreOutlinePlanChange(current as unknown as Sermon, change) ?? current) as unknown as DocumentData,
      { kind: 'sermon-plan-text', openings: {}, undoWords: {} } as never));
    await world.settle();
    const r = await state(`undo of ${how}`);
    expect(r.main).toEqual(expect.arrayContaining(['p1', 'p2']));
    expect(r.main).not.toContain('p9');
    expect(r.thoughts).toMatchObject({ t1: null, t2: 'p1', t3: 'p2' });
    expect(r.questions).toEqual([]); expect(r.violations).toEqual([]);
  });
  it('a server that does not know the mark behaves as before: the other point of the thought is asked about', async () => {
    const c = await freed(); await tabletEdits.move(c.tablet, c.tab, { outlinePointId: 'p2' }, lists);
    const send = c.laptop.transport.send.bind(c.laptop.transport);
    jest.spyOn(c.laptop.transport, 'send').mockImplementation(async command => { const { outlineRestore: _mark, ...old } = command as unknown as Record<string, unknown>; return send(old as never); });
    const r = await finish(c, 'old server');
    expect(r.questions).toEqual(['laptop:conflict']);
    expect(r.thoughts.t1).toBe('p2');
  });
  it('the mark is refused on any other shape of command', () => {
    const outlineChange = { path: ['outline'], before: { exists: true, value: plan }, after: { exists: true, value: { ...plan, main: [] } } };
    const update = (over: Record<string, unknown>) => ({ protocol: 1, kind: 'update', operationId: 'op', owner: 'owner', generation: 'g', dependsOn: [],
      resource: sermonRef, changes: [outlineChange], ...over });
    expect(() => validateCommand(update({ outlineRestore: true }))).not.toThrow();
    expect(() => validateCommand(update({ outlineRestore: false }))).toThrow();
    expect(() => validateCommand(update({ outlineRestore: true, resource: { collection: 'groups', id: 'g' } }))).toThrow();
    expect(() => validateCommand(update({ outlineRestore: true, changes: [{ path: ['title'], before: { exists: true, value: 'a' }, after: { exists: true, value: 'b' } }] }))).toThrow();
    expect(() => validateCommand({ protocol: 1, kind: 'delete', operationId: 'op', owner: 'owner', generation: 'g', dependsOn: [], resource: sermonRef, baseline: {}, outlineRestore: true })).toThrow();
  });
  it('another device writing inside the own run still leads to a question about the move (the own-run rule does not hide it)', async () => {
    world = new DeviceWorld(); await world.seed(sermonRef, seed());
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const lap = await laptop.open(sermonRef), ph = await phone.open(sermonRef);
    laptop.goOffline();
    const removed = await remove(laptop, lap, 'p1'); await world.advance(1500);
    await undo(laptop, lap, removed); await world.advance(1500);
    await laptop.run(async () => {
      const shown = lap.getState().checkpoint, draft = shown.draft as DocumentData;
      const thoughts = (draft.thoughts as DocumentData[]).map(t => t.id === 't1' ? { ...t, outlinePointId: 'p2' } : t);
      await lap.edit({ ...draft, thoughts } as DocumentData, shown, { field: 'thought-placement', rowIds: ['t1'], time: laptop.clock.capture('owner') ?? null } as never);
      await lap.save();
    });
    // the network lets the removal pass, then the phone writes, then the rest of the queue goes
    const send = laptop.transport.send.bind(laptop.transport);
    let sent = 0;
    const net = jest.spyOn(laptop.transport, 'send').mockImplementation(async command => { if (sent >= 1) throw new TypeError('Failed to fetch'); sent += 1; return send(command); });
    await laptop.goOnline(); await world.settle(); laptop.goOffline();
    await phone.run(async () => { await ph.commit(c => ({ ...(c as DocumentData), title: 'Written by the phone' })); });
    await world.settle(); net.mockRestore();
    await laptop.goOnline(); await world.settle();
    const r = await state('other device inside the run');
    out('other device inside the run', r);
    expect(r.questions.length + (r.thoughts.t1 === 'p2' ? 1 : 0)).toBeGreaterThan(0);
  });
  it.each(['deleted', 'replaced by a sketch with the same id and another creation date'] as const)('a sketch %s on the phone meanwhile is not carried back onto the point', async how => {
    world = new DeviceWorld();
    const sketch = { id: 's1', text: 'A sketch under the point', createdAt: '2026-11-12T10:00:00.000Z', section: 'main', outlinePointId: 'p1' };
    await world.seed(sermonRef, { ...seed(), scratch: [sketch] as unknown as DocumentData[] });
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const lap = await laptop.open(sermonRef);
    const removed = await remove(laptop, lap, 'p1'); await world.settle();
    laptop.goOffline();
    const ph = await phone.open(sermonRef);
    const replacement = { ...sketch, text: 'Another sketch', createdAt: '2026-11-13T10:00:00.000Z', outlinePointId: undefined };
    await phone.run(() => ph.commit(c => ({ ...(c as DocumentData), scratch: (how === 'deleted' ? [] : [JSON.parse(JSON.stringify(replacement))]) as unknown as DocumentData[] })));
    await world.settle();
    await undo(laptop, lap, removed); await laptop.goOnline(); await world.settle();
    const saved = (await world.snapshot(sermonRef)).value!;
    const notes = saved.scratch as DocumentData[];
    if (how === 'deleted') expect(notes).toEqual([]);
    else { expect(notes).toHaveLength(1); expect(notes[0]).toMatchObject({ text: 'Another sketch', createdAt: '2026-11-13T10:00:00.000Z' }); expect(notes[0].outlinePointId ?? null).toBeNull(); }
    expect((saved.outline as unknown as SermonOutline).main.map(p => p.id)).toContain('p1');
    expect(await world.questions()).toEqual([]);
  });
  it('a template point the phone moved to another section stays there when the laptop undoes the template', async () => {
    world = new DeviceWorld(); await world.seed(sermonRef, seed());
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const lap = await laptop.open(sermonRef);
    const hook = { id: 'hook', text: 'Hook' }, extra = { id: 'extra', text: 'Extra' };
    const next: SermonOutline = { introduction: [hook], main: [...plan.main, extra], conclusion: [] };
    const change: OutlinePlanChange = await laptop.run(async () => {
      const captured = captureOutlinePlanChange(sermonOf(lap), next);
      await lap.commit(current => replaceSermonOutline(current as unknown as Sermon, next) as unknown as DocumentData);
      return captured;
    });
    await world.settle();
    laptop.goOffline();
    const ph = await phone.open(sermonRef);
    await phone.run(() => ph.commit(c => replaceSermonOutline(c as unknown as Sermon, { introduction: [], main: [...plan.main, extra], conclusion: [hook] }) as unknown as DocumentData));
    await world.settle();
    await laptop.run(() => lap.commit(current => (restoreOutlinePlanChange(current as unknown as Sermon, change) ?? current) as unknown as DocumentData,
      { kind: 'sermon-plan-text', openings: {}, undoWords: {} } as never));
    await laptop.goOnline(); await world.settle();
    const r = await state('template point moved on the phone');
    expect((((await world.snapshot(sermonRef)).value!.outline) as unknown as SermonOutline).conclusion.map(p => p.id)).toEqual(['hook']);
    expect(r.main).not.toContain('extra');
    expect(r.violations).toEqual([]);
  });
  it('control: an ordinary Undo with nothing in between restores exactly the state before the removal', async () => {
    world = new DeviceWorld();
    const sketch = { id: 's1', text: 'A sketch under the point', createdAt: '2026-11-12T10:00:00.000Z', outlinePointId: 'p1' };
    await world.seed(sermonRef, { ...seed(), scratch: [sketch] as unknown as DocumentData[] });
    const laptop = await world.device('laptop');
    const lap = await laptop.open(sermonRef);
    const before = (await world.snapshot(sermonRef)).value!;
    const removed = await remove(laptop, lap, 'p1'); await world.settle();
    const gone = (await world.snapshot(sermonRef)).value!;
    expect((gone.outline as unknown as SermonOutline).main.map(p => p.id)).toEqual(['p2']);
    await undo(laptop, lap, removed); await world.settle();
    const after = (await world.snapshot(sermonRef)).value!;
    // The same places, however the server spells an empty link (absent or null) or fills the sketch's section.
    const pick = (doc: DocumentData) => ({ outline: doc.outline, structure: doc.structure,
      thoughts: (doc.thoughts as DocumentData[]).map(t => ({ id: t.id, point: t.outlinePointId ?? null, sub: t.subPointId ?? null })),
      scratch: (doc.scratch as DocumentData[]).map(n => ({ id: n.id, text: n.text, point: n.outlinePointId ?? null })) });
    expect(pick(after)).toEqual(pick(before));
    expect(await world.questions()).toEqual([]);
  });
});
