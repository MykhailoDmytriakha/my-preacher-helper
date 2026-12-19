/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue, type WorldDevice } from '@test-utils/deviceWorld';

import type { DocumentData, Json, ResourceRef } from '@/data-engine/types';

/**
 * THE WORDS OF SEVERAL WAITING SAVES GO ON WITH THE TIME OF THEIR OWN EDIT. Save 1 changes a compared field and a sibling, Save 2 changes the sibling again
 * or Save 3 returns it, the other device changes both, and the person answers the compared field, with and without a reload. The later words of the sibling
 * are an edit of their own: not the first Save's settled words, not folded into an edit that changes nothing, and with the time they were written at.
 */
const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };

type ManagedEditor = Awaited<ReturnType<WorldDevice['open']>>;

describe('answers after a later save returned words', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); });

  const at = (offsetMs: number) => ({ earliestMs: world.now - 600_000 + offsetMs, latestMs: world.now - 600_000 + offsetMs + 1 });

  async function editAndSave(
    device: WorldDevice,
    editor: ManagedEditor,
    edits: Array<{ apply: (d: DocumentData) => DocumentData; stamp: unknown }>,
    save = true,
  ) {
    await device.run(async () => {
      for (const { apply, stamp } of edits) {
        const cp = editor.getState().checkpoint;
        await editor.edit(apply(JSON.parse(JSON.stringify(cp.draft))), cp, stamp as never);
      }
      if (save) await editor.save();
    });
    await world.settle();
    await world.advance(2000);
  }

  async function finishAnswer(device: WorldDevice, ref: ResourceRef) {
    for (let i = 0; i < 4; i += 1) {
      await world.settle();
      await world.advance(3000);
      if (device.shown(ref).status.canSave) await device.save(ref);
    }
  }

  // Story 1: Return to opening (A -> B @ t1 -> A @ t4, Phone P @ t3 with t1 < t3 < t4) on studyNotes, groups, councils!
  // Compare WITH reload vs WITHOUT reload, for both «Keep mine» and «Take saved».
  interface ReturnOpeningCase {
    name: string;
    ref: ResourceRef;
    opening: DocumentData;
    setConflict: (d: DocumentData, v: string) => DocumentData;
    conflictStamp: (t: null) => unknown;
    setSibling: (d: DocumentData, v: string) => DocumentData;
    getSibling: (d: DocumentData) => string;
    siblingStamp: (t: { earliestMs: number; latestMs: number } | null) => unknown;
    v0: string;
    v1: string;
    vPhone: string;
  }

  const returnOpeningCases: ReturnOpeningCase[] = [
    {
      name: 'studyNote (title conflict beside content return to opening)',
      ref: { collection: 'studyNotes', id: 'n-3a1' },
      opening: { ...base, title: 'T0', content: 'C0', tags: [], scriptureRefs: [], isDraft: false },
      setConflict: (d, v) => ({ ...d, title: v }),
      conflictStamp: t => ({ field: 'title', time: t }),
      setSibling: (d, v) => ({ ...d, content: v }),
      getSibling: d => String(d.content),
      siblingStamp: t => ({ field: 'content', time: t }),
      v0: 'C0', v1: 'C1', vPhone: 'CP',
    },
    {
      name: 'group (title conflict beside description return to opening)',
      ref: { collection: 'groups', id: 'g-3a1' },
      opening: {
        ...base, title: 'G0', description: 'D0', status: 'draft', meetingDates: [],
        templates: [{ id: 'b1', type: 'topic', title: 'B0', status: 'draft', content: 'K0', createdAt: day, updatedAt: day }],
        flow: [{ id: 's1', templateId: 'b1', order: 1, durationMin: 5 }],
      },
      setConflict: (d, v) => ({ ...d, title: v }),
      conflictStamp: t => ({ field: 'title', time: t }),
      setSibling: (d, v) => ({ ...d, description: v }),
      getSibling: d => String(d.description),
      siblingStamp: t => ({ field: 'description', time: t }),
      v0: 'D0', v1: 'D1', vPhone: 'DP',
    },
    {
      name: 'council (date conflict beside title return to opening)',
      ref: { collection: 'councils', id: 'c-3a1' },
      opening: {
        ...base, title: 'CT0', status: 'preparing', date: '2026-11-12',
        topics: [{ id: 't1', title: 'Top0', kind: 'decision', summary: 'S0', questions: [], options: [] }],
      },
      setConflict: (d, v) => ({ ...d, date: v === 'LT' ? '2026-11-15' : '2026-11-18' }),
      conflictStamp: t => ({ field: 'date', time: t }),
      setSibling: (d, v) => ({ ...d, title: v }),
      getSibling: d => String(d.title),
      siblingStamp: t => ({ field: 'title', time: t }),
      v0: 'CT0', v1: 'CT1', vPhone: 'CTP',
    },
  ];

  it.each(returnOpeningCases.flatMap(c => [
    [c.name, false, 'keep', c] as const,
    [c.name, true, 'keep', c] as const,
    [c.name, true, 'take', c] as const,
  ]))(
    'a return to the opening words stays (%s, reload: %s, choice: %s)',
    async (_name, doReload, choice, c) => {
      world = new DeviceWorld();
      await world.seed(c.ref, c.opening);
      const laptop = await world.device('laptop'), phone = await world.device('phone');
      const editor = await laptop.open(c.ref), other = await phone.open(c.ref);

      laptop.goOffline();
      // Save 1: untimed conflict field + sibling v0 -> v1 @ t1
      await editAndSave(laptop, editor, [
        { apply: d => c.setConflict(d, 'LT'), stamp: c.conflictStamp(null) },
        { apply: d => c.setSibling(d, c.v1), stamp: c.siblingStamp(at(10_000)) },
      ]);
      // Phone: untimed conflict field + sibling v0 -> vPhone @ t3
      await editAndSave(phone, other, [
        { apply: d => c.setConflict(d, 'PT'), stamp: c.conflictStamp(null) },
        { apply: d => c.setSibling(d, c.vPhone), stamp: c.siblingStamp(at(30_000)) },
      ]);
      // Save 2 (Laptop offline): sibling returns v1 -> v0 @ t4 (LATER than Phone's t3!)
      await editAndSave(laptop, editor, [
        { apply: d => c.setSibling(d, c.v0), stamp: c.siblingStamp(at(40_000)) },
      ]);

      await laptop.goOnline();
      await world.settle(); await world.advance(3000);

      let active = editor;
      if (doReload) {
        await laptop.leave(c.ref, true);
        await laptop.reload();
        active = await laptop.open(c.ref);
        await world.settle(); await world.advance(3000);
      }

      const shown = active.getState().checkpoint;
      expect(shown.conflicts.length).toBeGreaterThan(0);
      await laptop.run(() => choice === 'keep' ? active.keepLocal(undefined, shown) : active.acceptRemote(undefined, shown));
      await finishAnswer(laptop, c.ref);

      const server = (await world.snapshot(c.ref)).value!;
      // P2: Laptop's newer return to v0 @ t4 MUST win over Phone's older vPhone @ t3!
      expect({ sibling: c.getSibling(server), questions: await world.questions() }).toEqual({
        sibling: c.v0,
        questions: [],
      });
    },
  );

  // Story 2: Row fields AFTER A RELOAD (groups block.title, councils topic.title, sermons thought.text)!
  // Tests BOTH 1C1-style (Save 1 B1@t1, Save 2 B2@t2, Phone BP@t3, Save 3 B1@t4>t3 -> reload + answer)
  // and 1C2-style (Save 1 B1@t1, Save 2 B2@t2, Phone conflict field only -> reload -> answer offline while Phone saves BP@t3>t2)!
  interface RowReloadCase {
    name: string;
    ref: ResourceRef;
    opening: DocumentData;
    setConflict: (d: DocumentData, v: string) => DocumentData;
    conflictStamp: (t: null) => unknown;
    setRow: (d: DocumentData, v: string) => DocumentData;
    getRow: (d: DocumentData) => string;
    rowStamp: (t: { earliestMs: number; latestMs: number } | null) => unknown;
  }

  const rowReloadCases: RowReloadCase[] = [
    {
      name: 'group (title conflict beside block.title)',
      ref: { collection: 'groups', id: 'g-3a2' },
      opening: {
        ...base, title: 'G0', description: 'D0', status: 'draft', meetingDates: [],
        templates: [{ id: 'b1', type: 'topic', title: 'B0', status: 'draft', content: 'K0', createdAt: day, updatedAt: day }],
        flow: [{ id: 's1', templateId: 'b1', order: 1, durationMin: 5 }],
      },
      setConflict: (d, v) => ({ ...d, title: v }),
      conflictStamp: t => ({ field: 'title', time: t }),
      setRow: (d, v) => ({ ...d, templates: (d.templates as DocumentData[]).map(b => b.id === 'b1' ? { ...b, title: v } : b) }),
      getRow: d => String((d.templates as DocumentData[])[0].title),
      rowStamp: t => ({ field: 'group-block-title', rowId: 'b1', time: t }),
    },
    {
      name: 'council (title conflict beside topic.title)',
      ref: { collection: 'councils', id: 'c-3a2' },
      opening: {
        ...base, title: 'C0', status: 'preparing', date: '2026-11-12',
        topics: [{ id: 't1', title: 'Top0', kind: 'decision', summary: 'S0', questions: [], options: [] }],
      },
      setConflict: (d, v) => ({ ...d, title: v }),
      conflictStamp: t => ({ field: 'title', time: t }),
      setRow: (d, v) => ({ ...d, topics: (d.topics as DocumentData[]).map(t => t.id === 't1' ? { ...t, title: v } : t) }),
      getRow: d => String((d.topics as DocumentData[])[0].title),
      rowStamp: t => ({ field: 'council-topic-title', rowId: 't1', time: t }),
    },
    {
      name: 'sermon (title conflict beside thought.text)',
      ref: sermonRef,
      opening: {
        ...sermonValue(),
        thoughts: [{ id: 'th1', text: 'Th0', tags: [], date: day }] as unknown as Json,
        structure: { introduction: ['th1'], main: [], conclusion: [], ambiguous: [] },
        thoughtsBySection: { introduction: ['th1'], main: [], conclusion: [], ambiguous: [] },
      },
      setConflict: (d, v) => ({ ...d, title: v }),
      conflictStamp: () => undefined,
      setRow: (d, v) => ({ ...d, thoughts: (d.thoughts as DocumentData[]).map(t => t.id === 'th1' ? { ...t, text: v } : t) }),
      getRow: d => String((d.thoughts as DocumentData[])[0].text),
      rowStamp: t => ({ field: 'thought-text', rowId: 'th1', time: t }),
    },
  ];

  it.each(rowReloadCases.flatMap(c => [
    [c.name, 'keep', c] as const,
    [c.name, 'take', c] as const,
  ]))(
    'the newer return of a row after a reload goes on with its own time (%s, choice: %s)',
    async (_name, choice, c) => {
      world = new DeviceWorld();
      await world.seed(c.ref, c.opening);
      const laptop = await world.device('laptop'), phone = await world.device('phone');
      const editor = await laptop.open(c.ref), other = await phone.open(c.ref);

      laptop.goOffline();
      // Save 1: conflict field + row='R1' @ t1
      await editAndSave(laptop, editor, [
        { apply: d => c.setConflict(d, 'LT'), stamp: c.conflictStamp(null) },
        { apply: d => c.setRow(d, 'R1'), stamp: c.rowStamp(at(10_000)) },
      ]);
      // Save 2: row='R2' @ t2
      await editAndSave(laptop, editor, [
        { apply: d => c.setRow(d, 'R2'), stamp: c.rowStamp(at(20_000)) },
      ]);
      // Phone: conflict field + row='RP' @ t3
      await editAndSave(phone, other, [
        { apply: d => c.setConflict(d, 'PT'), stamp: c.conflictStamp(null) },
        { apply: d => c.setRow(d, 'RP'), stamp: c.rowStamp(at(30_000)) },
      ]);
      // Save 3: row returns 'R1' @ t4 > t3!
      await editAndSave(laptop, editor, [
        { apply: d => c.setRow(d, 'R1'), stamp: c.rowStamp(at(40_000)) },
      ]);

      await laptop.goOnline();
      await world.settle(); await world.advance(3000);
      await laptop.leave(c.ref, true);
      await laptop.reload();
      const reopened = await laptop.open(c.ref);
      await world.settle(); await world.advance(3000);

      const shown = reopened.getState().checkpoint;
      expect(shown.conflicts.length).toBeGreaterThan(0);
      await laptop.run(() => choice === 'keep' ? reopened.keepLocal(undefined, shown) : reopened.acceptRemote(undefined, shown));
      await finishAnswer(laptop, c.ref);

      const server = (await world.snapshot(c.ref)).value!;
      expect({ row: c.getRow(server), questions: await world.questions() }).toEqual({
        row: 'R1',
        questions: [],
      });
    },
  );

  it.each(rowReloadCases.flatMap(c => [
    [c.name, 'keep', c] as const,
    [c.name, 'take', c] as const,
  ]))(
    'the second Save of a row keeps its time after a reload (%s, choice: %s)',
    async (_name, choice, c) => {
      world = new DeviceWorld();
      await world.seed(c.ref, c.opening);
      const laptop = await world.device('laptop'), phone = await world.device('phone');
      const editor = await laptop.open(c.ref), other = await phone.open(c.ref);

      laptop.goOffline();
      // Save 1: conflict field + row='R1' @ t1
      await editAndSave(laptop, editor, [
        { apply: d => c.setConflict(d, 'LT'), stamp: c.conflictStamp(null) },
        { apply: d => c.setRow(d, 'R1'), stamp: c.rowStamp(at(10_000)) },
      ]);
      // Save 2: row='R2' @ t2
      await editAndSave(laptop, editor, [
        { apply: d => c.setRow(d, 'R2'), stamp: c.rowStamp(at(20_000)) },
      ]);
      // Phone: ONLY conflict field (row untouched!)
      await editAndSave(phone, other, [
        { apply: d => c.setConflict(d, 'PT'), stamp: c.conflictStamp(null) },
      ]);

      await laptop.goOnline();
      await world.settle(); await world.advance(3000);
      await laptop.leave(c.ref, true);
      await laptop.reload();
      const reopened = await laptop.open(c.ref);
      await world.settle(); await world.advance(3000);

      // Answer offline, then Phone edits row='RP' @ t3 > t2
      laptop.goOffline();
      const shown = reopened.getState().checkpoint;
      expect(shown.conflicts.length).toBeGreaterThan(0);
      await laptop.run(() => choice === 'keep' ? reopened.keepLocal(undefined, shown) : reopened.acceptRemote(undefined, shown));
      await world.settle();
      if (laptop.shown(c.ref).status.canSave) await laptop.save(c.ref);
      await world.settle();

      await editAndSave(phone, other, [
        { apply: d => c.setRow(d, 'RP'), stamp: c.rowStamp(at(30_000)) },
      ]);

      await laptop.goOnline();
      await finishAnswer(laptop, c.ref);

      const server = (await world.snapshot(c.ref)).value!;
      // P2: Save 2's row='R2' @ t2 must yield cleanly to Phone's later row='RP' @ t3 without conflict!
      expect({ row: c.getRow(server), questions: await world.questions() }).toEqual({
        row: 'RP',
        questions: [],
      });
    },
  );

  // Story 3: Group `groupTextReview` (conflict on block.title -> reviewingText=true) beside multi-save `description`
  // (D1 @ t1 -> D2 @ t2, Phone DP @ t3, D1 @ t4 > t3) — BOTH without reload and with reload!
  it.each([false, true])('a group text review keeps the newer return of a scalar (reload: %s)', async doReload => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'groups', id: 'g-3a3' };
    await world.seed(ref, {
      ...base, title: 'G0', description: 'D0', status: 'draft', meetingDates: [],
      templates: [{ id: 'b1', type: 'topic', title: 'B0', status: 'draft', content: 'K0', createdAt: day, updatedAt: day }],
      flow: [{ id: 's1', templateId: 'b1', order: 1, durationMin: 5 }],
    });
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(ref), other = await phone.open(ref);

    const setBlock = (d: DocumentData, v: string): DocumentData => ({
      ...d, templates: (d.templates as DocumentData[]).map(b => b.id === 'b1' ? { ...b, title: v } : b),
    });

    laptop.goOffline();
    // Save 1: untimed block.title + description='D1' @ t1
    await editAndSave(laptop, editor, [
      { apply: d => setBlock(d, 'BL'), stamp: { field: 'group-block-title', rowId: 'b1', time: null } },
      { apply: d => ({ ...d, description: 'D1' }), stamp: { field: 'description', time: at(10_000) } },
    ]);
    // Save 2: description='D2' @ t2
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, description: 'D2' }), stamp: { field: 'description', time: at(20_000) } },
    ]);
    // Phone: untimed block.title + description='DP' @ t3
    await editAndSave(phone, other, [
      { apply: d => setBlock(d, 'BP'), stamp: { field: 'group-block-title', rowId: 'b1', time: null } },
      { apply: d => ({ ...d, description: 'DP' }), stamp: { field: 'description', time: at(30_000) } },
    ]);
    // Save 3: description returns 'D1' @ t4 > t3!
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, description: 'D1' }), stamp: { field: 'description', time: at(40_000) } },
    ]);

    await laptop.goOnline();
    await world.settle(); await world.advance(3000);

    let active = editor;
    if (doReload) {
      await laptop.leave(ref, true);
      await laptop.reload();
      active = await laptop.open(ref);
      await world.settle(); await world.advance(3000);
    }

    const shown = active.getState().checkpoint;
    expect(shown.conflicts.length).toBeGreaterThan(0);
    await laptop.run(() => active.keepLocal(undefined, shown, at(50_000)));
    await finishAnswer(laptop, ref);

    const server = (await world.snapshot(ref)).value!;
    expect({ description: server.description, questions: await world.questions() }).toEqual({
      description: 'D1',
      questions: [],
    });
  });

  // Story 4: Multi-save scalar return AFTER reload on groups (`description`) & councils (`title`),
  // plus prayerRequests (`description` 1C2-style after reload).
  it.each(['keep', 'take'] as const)('the newer return of a group description after a reload (%s)', async choice => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'groups', id: 'g-3a4' };
    await world.seed(ref, {
      ...base, title: 'G0', description: 'D0', status: 'draft', meetingDates: [],
      templates: [{ id: 'b1', type: 'topic', title: 'B0', status: 'draft', content: 'K0', createdAt: day, updatedAt: day }],
      flow: [{ id: 's1', templateId: 'b1', order: 1, durationMin: 5 }],
    });
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(ref), other = await phone.open(ref);

    laptop.goOffline();
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, title: 'GL' }), stamp: { field: 'title', time: null } },
      { apply: d => ({ ...d, description: 'D1' }), stamp: { field: 'description', time: at(10_000) } },
    ]);
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, description: 'D2' }), stamp: { field: 'description', time: at(20_000) } },
    ]);
    await editAndSave(phone, other, [
      { apply: d => ({ ...d, title: 'GP' }), stamp: { field: 'title', time: null } },
      { apply: d => ({ ...d, description: 'DP' }), stamp: { field: 'description', time: at(30_000) } },
    ]);
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, description: 'D1' }), stamp: { field: 'description', time: at(40_000) } },
    ]);

    await laptop.goOnline();
    await world.settle(); await world.advance(3000);
    await laptop.leave(ref, true);
    await laptop.reload();
    const reopened = await laptop.open(ref);
    await world.settle(); await world.advance(3000);

    const shown = reopened.getState().checkpoint;
    await laptop.run(() => choice === 'keep' ? reopened.keepLocal(undefined, shown) : reopened.acceptRemote(undefined, shown));
    await finishAnswer(laptop, ref);

    const server = (await world.snapshot(ref)).value!;
    expect({ description: server.description, questions: await world.questions() }).toEqual({
      description: 'D1',
      questions: [],
    });
  });

  it.each(['keep', 'take'] as const)('the newer return of a council title after a reload (%s)', async choice => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: 'councils', id: 'c-3a4' };
    await world.seed(ref, {
      ...base, title: 'CT0', status: 'preparing', date: '2026-11-12',
      topics: [{ id: 't1', title: 'Top0', kind: 'decision', summary: 'S0', questions: [], options: [] }],
    });
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(ref), other = await phone.open(ref);

    laptop.goOffline();
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, date: '2026-11-15' }), stamp: { field: 'date', time: null } },
      { apply: d => ({ ...d, title: 'CT1' }), stamp: { field: 'title', time: at(10_000) } },
    ]);
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, title: 'CT2' }), stamp: { field: 'title', time: at(20_000) } },
    ]);
    await editAndSave(phone, other, [
      { apply: d => ({ ...d, date: '2026-11-18' }), stamp: { field: 'date', time: null } },
      { apply: d => ({ ...d, title: 'CTP' }), stamp: { field: 'title', time: at(30_000) } },
    ]);
    await editAndSave(laptop, editor, [
      { apply: d => ({ ...d, title: 'CT1' }), stamp: { field: 'title', time: at(40_000) } },
    ]);

    await laptop.goOnline();
    await world.settle(); await world.advance(3000);
    await laptop.leave(ref, true);
    await laptop.reload();
    const reopened = await laptop.open(ref);
    await world.settle(); await world.advance(3000);

    const shown = reopened.getState().checkpoint;
    await laptop.run(() => choice === 'keep' ? reopened.keepLocal(undefined, shown) : reopened.acceptRemote(undefined, shown));
    await finishAnswer(laptop, ref);

    const server = (await world.snapshot(ref)).value!;
    expect({ title: server.title, questions: await world.questions() }).toEqual({
      title: 'CT1',
      questions: [],
    });
  });
});
