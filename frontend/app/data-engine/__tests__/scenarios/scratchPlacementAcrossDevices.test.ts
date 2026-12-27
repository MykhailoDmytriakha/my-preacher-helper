/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { nestPointUnderPoint, outdentSubPoint } from '@/utils/outlineDnd';
import { materializedNoteId, OLD_REMINDER_CREATED_AT, outlineNoteSketchId, placeScratchNotes, placeScratchNotesWithReminders, type ScratchPlace } from '@/utils/scratchPlacement';

import { resolveScratchReminderIds, scratchPlacementReviewVersions, type ScratchPlacementAction } from '../../scratchPlacementAction';

import type { WorldDevice } from '@test-utils/deviceWorld';

import type { DocumentData, Json } from '../../types';
import type { ScratchNote, SermonOutline } from '@/models/models';

const notes: ScratchNote[] = [
  { id: 'first', text: 'The first written note', createdAt: '2026-12-05T12:00:00.000Z' },
  { id: 'second', text: 'The second written note', createdAt: '2026-12-05T12:01:00.000Z' },
  { id: 'kept', text: 'An independent note', createdAt: '2026-12-05T12:02:00.000Z' },
];
const outline = {
  introduction: [{ id: 'opening', text: 'Opening' }], main: [{ id: 'body', text: 'Main point' }], conclusion: [],
};
const opening: ScratchPlace = { section: 'introduction', pointId: 'opening', subPointId: null };
const body: ScratchPlace = { section: 'main', pointId: 'body', subPointId: null };
const scratchOf = (value: DocumentData | null) => value?.scratch as unknown as ScratchNote[];
const scratchValue = (notes: ScratchNote[]) => notes as unknown as Json;
type Editor = Awaited<ReturnType<WorldDevice['open']>>;

function move(device: WorldDevice, editor: Editor, id: string | string[], place: ScratchPlace, beforeId: string | null = null, timed = true, undoOf?: string) {
  const ids = typeof id === 'string' ? [id] : id;
  return device.run(() => editor.commit(value => ({
    ...value!, scratch: scratchValue(placeScratchNotes(scratchOf(value), ids, place, beforeId ?? undefined)),
  }), { kind: 'sermon-scratch-placement', move: { ids, place, beforeId,
    time: timed ? device.clock.capture('owner') ?? null : null, ...(undoOf && { undoOf }) } }));
}

const reminder = { kind: 'point', id: 'opening' } as const;
const reminderWords = 'Read the verse before the first story';
const closing: ScratchPlace = { section: 'conclusion', pointId: 'closing', subPointId: null };

function reminderMoveDraft(value: DocumentData, ids: string[], place: ScratchPlace, beforeId: string | null = null): DocumentData {
  const placed = placeScratchNotesWithReminders(value.outline as unknown as SermonOutline, scratchOf(value), ids, place, beforeId ?? undefined);
  return { ...value, outline: placed.outline as unknown as Json, scratch: scratchValue(placed.notes) };
}

function moveWithReminder(device: WorldDevice, editor: Editor, ids: string[], place: ScratchPlace, beforeId: string | null = null, timed = true) {
  return device.run(() => editor.commit(value => reminderMoveDraft(value!, ids, place, beforeId), {
    kind: 'sermon-scratch-placement', move: { ids, place, beforeId, time: timed ? device.clock.capture('owner') ?? null : null },
  }));
}

describe('moving scratch notes from two devices signed into the same account', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());

  async function openPair(initial = notes) {
    world = new DeviceWorld();
    await world.seed(sermonRef, { ...sermonValue(), scratch: scratchValue(initial), outline });
    const phone = await world.device('phone'), desk = await world.device('desk');
    const phoneEditor = await phone.open(sermonRef), deskEditor = await desk.open(sermonRef);
    phone.goOffline();
    return { phone, desk, phoneEditor, deskEditor };
  }

  async function openReminderPair(kind: 'point' | 'subpoint' = 'point') {
    world = new DeviceWorld();
    const initial = {
      ...outline, introduction: [{ ...outline.introduction[0], note: reminderWords }],
      conclusion: [{ id: 'closing', text: 'Closing' }],
    };
    const seeded = kind === 'point' ? initial : nestPointUnderPoint(initial, 'opening', 'body');
    await world.seed(sermonRef, { ...sermonValue(), scratch: scratchValue(notes), outline: seeded as unknown as Json });
    const phone = await world.device('phone'), desk = await world.device('desk');
    const phoneEditor = await phone.open(sermonRef), deskEditor = await desk.open(sermonRef);
    phone.goOffline();
    return { phone, desk, phoneEditor, deskEditor };
  }

  it.each([false, true])('undoes only the original move when another note arrives in its gap (same note moved again: %s)', async movedAgain => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair([
      { ...notes[0], section: 'introduction', outlinePointId: 'opening' }, notes[1],
      { ...notes[2], id: 'left', section: 'main', outlinePointId: 'body' },
      { ...notes[2], id: 'right', section: 'main', outlinePointId: 'body' },
    ]);
    const bodyOrder = (snapshot: Awaited<ReturnType<DeviceWorld['snapshot']>>) =>
      scratchOf(snapshot.value).filter(note => note.outlinePointId === 'body').map(note => note.id);
    await phone.goOnline();
    await move(phone, phoneEditor, 'first', body, 'right');
    await world.settle();
    const original = await world.snapshot(sermonRef);
    const undoOf = original.metadata!.operationId!;
    expect(undoOf).toBeTruthy();
    expect(bodyOrder(original)).toEqual(['left', 'first', 'right']);

    await desk.refresh(sermonRef);
    await move(desk, deskEditor, 'second', body, 'right');
    await world.settle();
    if (movedAgain) {
      await move(desk, deskEditor, 'first', body, 'right');
      await world.settle();
    }
    const latest = await world.snapshot(sermonRef);
    expect(bodyOrder(latest)).toEqual(movedAgain ? ['left', 'second', 'first', 'right'] : ['left', 'first', 'second', 'right']);

    await phone.refresh(sermonRef);
    await move(phone, phoneEditor, 'first', opening, null, true, undoOf);
    await world.settle();
    const final = await world.snapshot(sermonRef);
    expect(bodyOrder(final)).toEqual(movedAgain ? bodyOrder(latest) : ['left', 'second', 'right']);
    if (movedAgain) expect(scratchOf(final.value)).toEqual(scratchOf(latest.value));
    expect(scratchOf(phone.shown(sermonRef).draft)).toEqual(scratchOf(final.value));
    expect(await world.questions()).toEqual([]);
  });

  it('delivers Undo after its own earlier move when both were captured offline', async () => {
    const { phone, phoneEditor } = await openPair();
    const placed = await phone.run(() => phoneEditor.commitWithReceipt(value => ({
      ...value!, scratch: scratchValue(placeScratchNotes(scratchOf(value), ['first'], body)),
    }), { action: { kind: 'sermon-scratch-placement', move: { ids: ['first'], place: body, beforeId: null, time: null } } }));
    expect(placed.requestId).toBeTruthy();
    await move(phone, phoneEditor, 'first', { section: null, pointId: null, subPointId: null }, 'second', false, placed.requestId!);

    await phone.goOnline();

    const final = await world.snapshot(sermonRef);
    expect(scratchOf(final.value)).toEqual(notes);
    expect(final.metadata?.revision).toBe(3);
    expect(await world.questions()).toEqual([]);
  });

  // BUG-20261226-offline-sketch-move-under-newly-locked-point
  describe('when the point is locked on the other device', () => {
    const thought = { id: 'thought', text: 'Words', tags: [], date: '2026-12-05', outlinePointId: 'body' };
    const lists = { introduction: [], main: ['thought'], conclusion: [], ambiguous: [] };
    async function openLockable(plan: object = outline) {
      world = new DeviceWorld();
      await world.seed(sermonRef, { ...sermonValue(), outline: plan, thoughts: [thought], structure: lists, thoughtsBySection: lists,
        scratch: scratchValue([{ ...notes[0], section: 'introduction', outlinePointId: 'opening' }]) } as unknown as DocumentData);
      const phone = await world.device('phone'), desk = await world.device('desk');
      const phoneEditor = await phone.open(sermonRef), deskEditor = await desk.open(sermonRef);
      phone.goOffline();
      const lock = async () => {
        await desk.run(async () => {
          const shown = deskEditor.getState().checkpoint;
          await deskEditor.edit({ ...shown.draft!, thoughts: [{ ...thought, isLocked: true }] }, shown,
            { field: 'thought-lock', rowIds: ['thought'], time: desk.clock.capture('owner') ?? null });
          await deskEditor.save();
        });
        await world.settle();
      };
      const pointOf = async () => scratchOf((await world.snapshot(sermonRef)).value)[0].outlinePointId;
      const meet = async () => { await phone.goOnline(); await world.settle(); };
      return { phone, desk, phoneEditor, deskEditor, lock, pointOf, meet };
    }

    it('carries out a move made before the lock', async () => {
      const { phone, phoneEditor, lock, pointOf, meet } = await openLockable();
      await move(phone, phoneEditor, 'first', body);
      await jest.advanceTimersByTimeAsync(60_000);
      await lock();
      await meet();
      expect(await pointOf()).toBe('body');
      expect(await world.questions()).toEqual([]);
    });

    it('asks when the sub-point it was put under has gone to a point that is locked', async () => {
      const { phone, phoneEditor, deskEditor, desk, lock, pointOf, meet } = await openLockable({ ...outline,
        introduction: [{ ...outline.introduction[0], subPoints: [{ id: 'sub', text: 'Sub-point', position: 0 }] }] });
      await desk.run(() => deskEditor.commit(value => ({ ...value!, outline: { introduction: [outline.introduction[0]],
        main: [{ ...outline.main[0], subPoints: [{ id: 'sub', text: 'Sub-point', position: 0 }] }], conclusion: [] } })));
      await lock();
      await jest.advanceTimersByTimeAsync(60_000);
      await move(phone, phoneEditor, 'first', { ...opening, subPointId: 'sub' });
      await meet();
      expect(await pointOf()).toBe('opening');
      expect(scratchPlacementReviewVersions(phoneEditor.getState().checkpoint)).toMatchObject({ lockedPoint: true });
    });

    it.each(['local', 'remote'] as const)('asks about a move made after a lock the device had not seen, and keeps the %s answer', async side => {
      const { phone, phoneEditor, lock, pointOf, meet } = await openLockable();
      await lock();
      await jest.advanceTimersByTimeAsync(60_000);
      await move(phone, phoneEditor, 'first', body);
      await meet();
      expect(await pointOf()).toBe('opening');
      expect(scratchPlacementReviewVersions(phoneEditor.getState().checkpoint)).toMatchObject({ lockedPoint: true, keepMineDisabled: false,
        mine: [{ text: notes[0].text, point: 'Main point' }], stored: [{ text: notes[0].text, point: 'Opening' }] });
      await phone.run(() => side === 'local' ? phoneEditor.keepLocal() : phoneEditor.acceptRemote());
      await world.settle();
      expect(await pointOf()).toBe(side === 'local' ? 'body' : 'opening');
      expect(await world.questions()).toEqual([]);
    });
  });

  it('keeps both placements when distinct notes are moved before the offline device returns', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    await move(phone, phoneEditor, 'first', opening);
    await world.advance(3000);
    await move(desk, deskEditor, 'second', body);
    await world.settle();
    await phone.goOnline();

    const stored = scratchOf((await world.snapshot(sermonRef)).value);
    expect(stored.find(note => note.id === 'first')).toMatchObject({ outlinePointId: 'opening', text: notes[0].text });
    expect(stored.find(note => note.id === 'second')).toMatchObject({ outlinePointId: 'body', text: notes[1].text });
    expect(stored.find(note => note.id === 'kept')).toEqual(notes[2]);
    expect(await world.questions()).toEqual([]);
  });

  it.each([false, true])('keeps the latest action on the same note when the offline move was later: %s', async offlineLater => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    expect(phone.clock.capture('owner')).toBeDefined();
    expect(desk.clock.capture('owner')).toBeDefined();
    if (!offlineLater) await move(phone, phoneEditor, 'first', opening);
    await world.advance(7000);
    await move(desk, deskEditor, 'first', body);
    await world.advance(7000);
    if (offlineLater) await move(phone, phoneEditor, 'first', opening);
    await phone.goOnline();
    const destination = offlineLater ? 'opening' : 'body';
    const snapshot = await world.snapshot(sermonRef);
    expect(scratchOf(snapshot.value).find(note => note.id === 'first')?.outlinePointId).toBe(destination);
    expect(scratchOf(phone.shown(sermonRef).draft)).toEqual(scratchOf(snapshot.value));
    expect(await world.questions()).toEqual([]);
    expect(world.history(sermonRef)).toMatchObject([{
      generation: snapshot.metadata!.generation, entries: [{
        id: 'first', createdAt: notes[0].createdAt,
        earlier: { place: offlineLater ? body : opening, anchor: null },
        kept: { place: offlineLater ? opening : body, anchor: null },
        actionTime: expect.objectContaining({ latestMs: expect.any(Number) }),
        winnerActionTime: expect.objectContaining({ earliestMs: expect.any(Number) }),
      }],
    }]);
  });

  it.each(['left', 'right'])('skips history when the same gap survives a change of the %s neighbour', async departed => {
    const anchored = ['left', 'right', 'after'].map(id => ({
      ...notes[2], id, outlinePointId: 'opening', section: 'introduction' as const,
    }));
    const { phone, desk, phoneEditor, deskEditor } = await openPair([...notes, ...anchored]);
    await move(phone, phoneEditor, 'first', opening, 'right');
    await world.advance(7000);
    await move(desk, deskEditor, departed, body);
    await world.advance(7000);
    await move(desk, deskEditor, 'first', opening, departed === 'left' ? 'right' : 'after');
    await phone.goOnline();
    const list = scratchOf((await world.snapshot(sermonRef)).value);
    expect(list.filter(note => note.outlinePointId === 'opening').map(note => note.id))
      .toEqual(departed === 'left' ? ['first', 'right', 'after'] : ['left', 'first', 'after']);
    expect(await world.questions()).toEqual([]);
    expect(world.history(sermonRef)).toEqual([]);
  });

  it.each([false, true])('records only the competing notes of a batch, both selected on desktop: %s', async both => {
    const target = { ...notes[2], outlinePointId: 'opening', section: 'introduction' as const };
    const { phone, desk, phoneEditor, deskEditor } = await openPair([notes[0], notes[1], target]);
    await move(desk, deskEditor, both ? ['first', 'second'] : ['first'], body);
    await world.advance(7000);
    await move(phone, phoneEditor, ['first', 'second'], opening, 'kept');
    await phone.goOnline();
    const list = scratchOf((await world.snapshot(sermonRef)).value);
    expect(list.filter(note => note.outlinePointId === 'opening').map(note => note.id)).toEqual(['first', 'second', 'kept']);
    expect(await world.questions()).toEqual([]);
    const entries = notes.slice(0, both ? 2 : 1).map(({ id, createdAt }) => ({
      id, createdAt, earlier: { place: body, anchor: null },
      kept: { place: opening, anchor: { id: target.id, createdAt: target.createdAt } },
    }));
    expect(world.history(sermonRef)).toMatchObject([{ entries }]);
    for (const note of notes) expect(JSON.stringify(world.history(sermonRef))).not.toContain(note.text);
  });

  it.each(['agree', 'different notes', 'unknown clocks'])('writes no displaced scratch move for %s', async scenario => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    const timed = scenario !== 'unknown clocks';
    await move(phone, phoneEditor, 'first', opening, null, timed);
    await world.advance(7000);
    await move(desk, deskEditor, scenario === 'different notes' ? 'second' : 'first', scenario === 'agree' ? opening : body, null, timed);
    await phone.goOnline();
    expect((await world.questions()).length > 0).toBe(!timed);
    expect(world.history(sermonRef)).toEqual([]);
  });

  it.each([false, true])('orders moves of one inline reminder by action time when the offline move was later: %s', async offlineLater => {
    const { phone, desk, phoneEditor, deskEditor } = await openReminderPair();
    const ids = [outlineNoteSketchId(reminder)];
    if (!offlineLater) await moveWithReminder(phone, phoneEditor, ids, closing);
    await world.advance(7000);
    await moveWithReminder(desk, deskEditor, ids, body);
    await world.advance(7000);
    if (offlineLater) await moveWithReminder(phone, phoneEditor, ids, closing);
    await phone.goOnline();

    const { value } = await world.snapshot(sermonRef);
    expect(scratchOf(value).filter(note => note.text === reminderWords)).toEqual([
      expect.objectContaining({ id: materializedNoteId(reminder, reminderWords), outlinePointId: offlineLater ? 'closing' : 'body' }),
    ]);
    expect(scratchOf(value).filter(note => note.text !== reminderWords)).toEqual(notes);
    expect((value!.outline as unknown as SermonOutline).introduction[0].note).toBeUndefined();
    expect(scratchOf(phone.shown(sermonRef).draft)).toEqual(scratchOf(value));
    expect(await world.questions()).toEqual([]);
  });

  it.each(['point', 'subpoint'] as const)('applies a queued reminder move after its source changes from %s', async kind => {
    const { phone, desk, phoneEditor } = await openReminderPair(kind);
    const source = { ...reminder, kind };
    await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(source)], closing);
    await world.advance(7000);
    await desk.save(sermonRef, value => {
      const stored = value.outline as unknown as SermonOutline;
      const next = kind === 'point' ? nestPointUnderPoint(stored, 'opening', 'body') : outdentSubPoint(stored, 'opening', 'introduction', 0);
      return { ...value, outline: next as unknown as Json };
    });
    await world.settle();
    await phone.goOnline();

    const { value } = await world.snapshot(sermonRef);
    const savedOutline = value!.outline as unknown as SermonOutline;
    expect(scratchOf(value).filter(note => note.text === reminderWords)).toEqual([
      expect.objectContaining({ id: materializedNoteId(source, reminderWords), outlinePointId: 'closing' }),
    ]);
    const changedNode = kind === 'point' ? savedOutline.main[0].subPoints?.[0] : savedOutline.introduction[0];
    expect(changedNode).toMatchObject({ id: 'opening', text: 'Opening' });
    expect(changedNode?.note).toBeUndefined();
    expect(scratchOf(value).filter(note => note.text !== reminderWords)).toEqual(notes);
    expect(await world.questions()).toEqual([]);
  });

  it.each([false, true])('uses the established card when the queued old-role placement is later: %s', async offlineLater => {
    const { phone, desk, phoneEditor, deskEditor } = await openReminderPair();
    const newSource = { ...reminder, kind: 'subpoint' } as const;
    const newId = materializedNoteId(newSource, reminderWords);
    const edited = 'Keep these words from the converted card';
    if (!offlineLater) await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(reminder)], closing);
    await world.advance(7000);
    await desk.save(sermonRef, value => ({
      ...value, outline: nestPointUnderPoint(value.outline as unknown as SermonOutline, 'opening', 'body') as unknown as Json,
    }));
    await moveWithReminder(desk, deskEditor, [outlineNoteSketchId(newSource)], body);
    await desk.save(sermonRef, value => ({
      ...value, scratch: scratchValue(scratchOf(value).map(note => note.id === newId ? { ...note, text: edited } : note)),
    }));
    await world.advance(7000);
    if (offlineLater) await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(reminder)], closing);
    await phone.goOnline();

    const { value } = await world.snapshot(sermonRef);
    expect(scratchOf(value).filter(note => note.id.startsWith('from-outline:'))).toEqual([
      expect.objectContaining({ id: newId, text: edited, outlinePointId: offlineLater ? 'closing' : 'body' }),
    ]);
    expect(scratchOf(phone.shown(sermonRef).draft)).toEqual(scratchOf(value));
    expect(await world.questions()).toEqual([]);
  });

  it.each(['local', 'remote'] as const)('offers a %s placement when the same converted card has no proven order', async side => {
    const { phone, desk, phoneEditor, deskEditor } = await openReminderPair();
    const newSource = { ...reminder, kind: 'subpoint' } as const;
    const newId = materializedNoteId(newSource, reminderWords);
    await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(reminder)], closing, null, false);
    await desk.save(sermonRef, value => ({
      ...value, outline: nestPointUnderPoint(value.outline as unknown as SermonOutline, 'opening', 'body') as unknown as Json,
    }));
    await moveWithReminder(desk, deskEditor, [outlineNoteSketchId(newSource)], body, null, false);
    await world.settle();
    await phone.goOnline();

    const { checkpoint } = phoneEditor.getState();
    const originalId = materializedNoteId(reminder, reminderWords);
    expect(checkpoint.conflicts[0].mine.value).toMatchObject({ move: { notes: [{ id: originalId }] }, competing: [originalId] });
    expect(scratchPlacementReviewVersions(checkpoint)).toMatchObject({ keepMineDisabled: false,
      stored: [{ text: reminderWords, place: body }], mine: [{ text: reminderWords, place: closing }] });
    await phone.run(() => side === 'local' ? phoneEditor.keepLocal() : phoneEditor.acceptRemote());
    await world.settle();

    const { value } = await world.snapshot(sermonRef);
    expect(scratchOf(value).filter(note => note.text === reminderWords)).toEqual([
      expect.objectContaining({ id: newId, outlinePointId: side === 'local' ? 'closing' : 'body' }),
    ]);
    expect(await world.questions()).toEqual([]);
  });

  it('applies two queued placements after the first one finds the established card under the other role', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openReminderPair();
    const newSource = { ...reminder, kind: 'subpoint' } as const;
    const oldId = materializedNoteId(reminder, reminderWords);
    const newId = materializedNoteId(newSource, reminderWords);
    await desk.save(sermonRef, value => ({
      ...value, outline: nestPointUnderPoint(value.outline as unknown as SermonOutline, 'opening', 'body') as unknown as Json,
    }));
    await moveWithReminder(desk, deskEditor, [outlineNoteSketchId(newSource)], body);
    await world.settle();
    await world.advance(7000);
    await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(reminder)], closing);
    await world.advance(7000);
    await move(phone, phoneEditor, oldId, { section: null, pointId: null, subPointId: null });
    await phone.goOnline();

    const { value } = await world.snapshot(sermonRef);
    expect(scratchOf(value).find(note => note.id === newId)).toEqual({ id: newId, text: reminderWords,
      createdAt: OLD_REMINDER_CREATED_AT });
    expect(scratchOf(value).filter(note => note.text === reminderWords)).toHaveLength(1);
    expect(await world.questions()).toEqual([]);
  });

  it('does not bind a converted card to a reminder whose ID is duplicated in the saved outline', () => {
    const oldId = materializedNoteId(reminder, reminderWords);
    const newId = materializedNoteId({ ...reminder, kind: 'subpoint' }, reminderWords);
    const value = { scratch: scratchValue([{ id: newId, text: reminderWords, createdAt: OLD_REMINDER_CREATED_AT }]),
      outline: { ...outline, introduction: [{ ...outline.introduction[0], note: reminderWords }],
        main: [{ ...outline.main[0], subPoints: [{ id: reminder.id, text: 'Other point', position: 1000 }] }] } };
    const action: ScratchPlacementAction = { notes: [{ id: oldId, createdAt: OLD_REMINDER_CREATED_AT }], place: closing,
      anchor: null, observedRevision: 1, time: null };
    expect(resolveScratchReminderIds(value, action)).toBe(action);
  });

  it('keeps a replacement reminder that was converted after its words changed in the new outline role', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openReminderPair();
    const newSource = { ...reminder, kind: 'subpoint' } as const;
    const replacement = 'Read the verse after the second story instead';
    await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(reminder)], closing);
    await desk.save(sermonRef, value => {
      const moved = nestPointUnderPoint(value.outline as unknown as SermonOutline, 'opening', 'body');
      moved.main[0].subPoints![0] = { ...moved.main[0].subPoints![0], note: replacement };
      return { ...value, outline: moved as unknown as Json };
    });
    await moveWithReminder(desk, deskEditor, [outlineNoteSketchId(newSource)], body);
    await world.settle();
    await phone.goOnline();

    expect(scratchPlacementReviewVersions(phoneEditor.getState().checkpoint)).toMatchObject({ sourceChanged: true,
      keepMineDisabled: true, stored: [{ text: replacement, place: body, next: undefined }] });
    await phone.run(() => phoneEditor.acceptRemote());
    await world.settle();
    const { value } = await world.snapshot(sermonRef);
    expect(scratchOf(value).filter(note => note.id.startsWith('from-outline:'))).toEqual([
      expect.objectContaining({ id: materializedNoteId(newSource, replacement), text: replacement, outlinePointId: 'body' }),
    ]);
    expect(await world.questions()).toEqual([]);
  });

  it('keeps the changed reminder words and shows where they are after the source changes role', async () => {
    const { phone, desk, phoneEditor } = await openReminderPair();
    const changed = 'Words added to the reminder on the desk';
    await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(reminder), 'second'], closing);
    await world.advance(7000);
    await desk.save(sermonRef, value => {
      const stored = value.outline as unknown as SermonOutline;
      const moved = nestPointUnderPoint(stored, 'opening', 'body');
      moved.main[0].subPoints![0] = { ...moved.main[0].subPoints![0], note: changed };
      return { ...value, outline: moved as unknown as Json };
    });
    await world.settle();
    await phone.goOnline();

    const comparison = scratchPlacementReviewVersions(phoneEditor.getState().checkpoint);
    expect(comparison).toMatchObject({ sourceChanged: true, keepMineDisabled: true, stored: [{ text: changed,
      place: { ...body, subPointId: 'opening' } }] });
    await phone.run(() => phoneEditor.acceptRemote());
    await world.settle();
    const { value } = await world.snapshot(sermonRef);
    expect((value!.outline as unknown as SermonOutline).main[0].subPoints?.[0].note).toBe(changed);
    expect(scratchOf(value).find(note => note.id === 'second')?.outlinePointId).toBe('closing');
    expect(scratchOf(value).some(note => note.text === reminderWords || note.text === changed)).toBe(false);
    expect(await world.questions()).toEqual([]);
  });

  it.each(['local', 'remote'] as const)('carries the verified reminder through a %s choice about another card', async side => {
    const { phone, desk, phoneEditor, deskEditor } = await openReminderPair();
    await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(reminder), 'first'], closing, null, false);
    await desk.save(sermonRef, value => ({
      ...value, outline: nestPointUnderPoint(value.outline as unknown as SermonOutline, 'opening', 'body') as unknown as Json,
    }));
    await move(desk, deskEditor, 'first', body, null, false);
    await world.settle();
    await phone.goOnline();
    expect(scratchPlacementReviewVersions(phoneEditor.getState().checkpoint)).toMatchObject({ keepMineDisabled: false });

    await phone.run(() => side === 'local' ? phoneEditor.keepLocal() : phoneEditor.acceptRemote());
    await world.settle();

    const { value } = await world.snapshot(sermonRef);
    expect(scratchOf(value).filter(note => note.text === reminderWords)).toEqual([
      expect.objectContaining({ id: materializedNoteId(reminder, reminderWords), outlinePointId: 'closing' }),
    ]);
    expect(scratchOf(value).find(note => note.id === 'first')?.outlinePointId).toBe(side === 'local' ? 'closing' : 'body');
    expect((value!.outline as unknown as SermonOutline).main[0].subPoints?.[0].note).toBeUndefined();
    expect(await world.questions()).toEqual([]);
  });

  it('keeps the captured gap when both its destination and inline neighbour follow the same node into a subpoint', async () => {
    const { phone, desk, phoneEditor } = await openReminderPair();
    await moveWithReminder(phone, phoneEditor, ['first'], opening, outlineNoteSketchId(reminder));
    await desk.save(sermonRef, value => ({
      ...value, outline: nestPointUnderPoint(value.outline as unknown as SermonOutline, 'opening', 'body') as unknown as Json,
    }));
    await world.settle();
    await phone.goOnline();

    const { value } = await world.snapshot(sermonRef);
    expect(scratchOf(value).filter(note => note.outlinePointId === 'body' && note.subPointId === 'opening').map(note => note.id))
      .toEqual(['first', materializedNoteId(reminder, reminderWords)]);
    expect(await world.questions()).toEqual([]);
  });

  it('asks about a different place when an old client converted the reminder without recording its move', async () => {
    const { phone, desk, phoneEditor } = await openReminderPair();
    const id = outlineNoteSketchId(reminder);
    await moveWithReminder(phone, phoneEditor, [id], closing);
    await world.advance(7000);
    await desk.save(sermonRef, value => reminderMoveDraft(value, [id], body));
    await world.settle();
    await phone.goOnline();

    const noteId = materializedNoteId(reminder, reminderWords);
    expect(scratchOf((await world.snapshot(sermonRef)).value).find(note => note.id === noteId)?.outlinePointId).toBe('body');
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'phone', kind: 'conflict' })]);

    await phone.run(() => phoneEditor.keepLocal());
    await world.settle();
    expect(scratchOf((await world.snapshot(sermonRef)).value).find(note => note.id === noteId)).toMatchObject({ text: reminderWords, outlinePointId: 'closing' });
    expect(await world.questions()).toEqual([]);
  });

  it('does not ask about the same location after an old conversion and another lane’s append', async () => {
    const { phone, desk, phoneEditor } = await openReminderPair();
    const ids = [outlineNoteSketchId(reminder)];
    await moveWithReminder(phone, phoneEditor, ids, body);
    await world.advance(7000);
    await desk.save(sermonRef, value => reminderMoveDraft(value, ids, body));
    await world.settle();
    await desk.save(sermonRef, value => ({ ...value, scratch: scratchValue([
      ...scratchOf(value), { id: 'appended', text: 'An unrelated note', createdAt: '2026-12-06T00:00:00Z' },
    ]) }));
    await world.settle();
    await phone.goOnline();

    expect(scratchOf((await world.snapshot(sermonRef)).value).map(note => note.id)).toEqual([
      ...notes.map(note => note.id), materializedNoteId(reminder, reminderWords), 'appended',
    ]);
    expect(await world.questions()).toEqual([]);
  });

  it('retains an independent inline move when keeping the stored place of a competing ordinary card', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openReminderPair();
    await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(reminder), 'first'], closing, null, false);
    await move(desk, deskEditor, 'first', body, null, false);
    await world.settle();
    await phone.goOnline();
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'phone', kind: 'conflict' })]);

    await phone.run(() => phoneEditor.acceptRemote());
    await world.settle();
    const { value } = await world.snapshot(sermonRef);
    expect(scratchOf(value).find(note => note.id === 'first')?.outlinePointId).toBe('body');
    expect(scratchOf(value).find(note => note.id === materializedNoteId(reminder, reminderWords))?.outlinePointId).toBe('closing');
    expect((value!.outline as unknown as SermonOutline).introduction[0].note).toBeUndefined();
    expect(await world.questions()).toEqual([]);
  });

  it('shows the stored inline location when the destination is removed before delivery', async () => {
    const { phone, desk, phoneEditor } = await openReminderPair();
    await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(reminder)], closing);
    await desk.save(sermonRef, value => ({ ...value, outline: { ...(value.outline as DocumentData), conclusion: [] } }));
    await world.settle();
    await phone.goOnline();

    const comparison = scratchPlacementReviewVersions(phoneEditor.getState().checkpoint);
    expect(comparison).toMatchObject({ keepMineDisabled: true, stored: [{ text: reminderWords, place: opening }] });
    await phone.run(() => phoneEditor.acceptRemote());
    await world.settle();
    const { value } = await world.snapshot(sermonRef);
    expect((value!.outline as unknown as SermonOutline).introduction[0].note).toBe(reminderWords);
    expect(scratchOf(value)).toEqual(notes);
  });

  it.each([undefined, 'Changed words in the outline'])('leaves an edited or cleared inline source intact: %s', async replacement => {
    const { phone, desk, phoneEditor } = await openReminderPair();
    await moveWithReminder(phone, phoneEditor, [outlineNoteSketchId(reminder), 'second'], closing);
    await desk.save(sermonRef, value => {
      const savedOutline = value.outline as unknown as SermonOutline;
      const row = { ...savedOutline.introduction[0] };
      delete row.note;
      if (replacement) row.note = replacement;
      return { ...value, outline: { ...savedOutline, introduction: [row] } as unknown as Json };
    });
    await world.settle();
    await phone.goOnline();

    const { value } = await world.snapshot(sermonRef);
    expect((value!.outline as unknown as SermonOutline).introduction[0].note).toBe(replacement);
    expect(scratchOf(value)).toHaveLength(notes.length);
    expect(scratchOf(value).find(note => note.id === 'second')?.outlinePointId).toBe('closing');
    expect(scratchOf(value).some(note => note.text === reminderWords)).toBe(false);
  });

  it('keeps the chosen gap when an inline reminder is its right neighbour', async () => {
    const { desk, deskEditor } = await openReminderPair();
    await moveWithReminder(desk, deskEditor, ['first'], opening, outlineNoteSketchId(reminder));
    await world.settle();

    const { value } = await world.snapshot(sermonRef);
    expect(scratchOf(value).filter(note => note.outlinePointId === 'opening').map(note => note.id))
      .toEqual(['first', materializedNoteId(reminder, reminderWords)]);
    expect((value!.outline as unknown as SermonOutline).introduction[0].note).toBeUndefined();
    expect(await world.questions()).toEqual([]);
  });

  it('combines changes to the order inside two different outline points', async () => {
    const initial = [
      ...notes.slice(0, 2).map(note => ({ ...note, outlinePointId: 'opening', section: 'introduction' as const })),
      { ...notes[2], outlinePointId: 'body', section: 'main' as const },
      { ...notes[2], id: 'other', text: 'Another independent note', outlinePointId: 'body', section: 'main' as const },
    ];
    const { phone, desk, phoneEditor, deskEditor } = await openPair(initial);
    await move(phone, phoneEditor, 'second', opening, 'first');
    await move(desk, deskEditor, 'other', body, 'kept');
    await phone.goOnline();
    const stored = scratchOf((await world.snapshot(sermonRef)).value);
    expect(stored.filter(note => note.outlinePointId === 'opening').map(note => note.id)).toEqual(['second', 'first']);
    expect(stored.filter(note => note.outlinePointId === 'body').map(note => note.id)).toEqual(['other', 'kept']);
    expect(await world.questions()).toEqual([]);
  });

  it('combines a placement with a change to the same note’s words', async () => {
    const { phone, desk, phoneEditor } = await openPair();
    await move(phone, phoneEditor, 'first', opening);
    await desk.save(sermonRef, value => ({
      ...value, scratch: scratchValue(scratchOf(value).map(note => note.id === 'first' ? { ...note, text: 'Edited at the desk' } : note)),
    }));
    await phone.goOnline();
    const snapshot = await world.snapshot(sermonRef);
    expect(scratchOf(snapshot.value).find(note => note.id === 'first')).toMatchObject({ outlinePointId: 'opening', text: 'Edited at the desk' });
    expect(scratchOf(phone.shown(sermonRef).draft)).toEqual(scratchOf(snapshot.value));
    expect(await world.questions()).toEqual([]);
  });

  it('delivers the same device’s offline moves in order even without a clock', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    await move(phone, phoneEditor, 'first', opening, null, false);
    await move(phone, phoneEditor, 'first', body, null, false);
    await move(desk, deskEditor, 'second', opening);
    await phone.goOnline();
    const snapshot = await world.snapshot(sermonRef);
    expect(scratchOf(snapshot.value).find(note => note.id === 'first')?.outlinePointId).toBe('body');
    expect(scratchOf(snapshot.value).find(note => note.id === 'second')?.outlinePointId).toBe('opening');
    expect(scratchOf(phone.shown(sermonRef).draft)).toEqual(scratchOf(snapshot.value));
    expect(await world.questions()).toEqual([]);
  });

  it('keeps the same-device sequence through another offline move and an independent desktop edit', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    await move(phone, phoneEditor, 'first', opening, null, false);
    await move(phone, phoneEditor, 'second', opening, null, false);
    await move(phone, phoneEditor, 'first', body, null, false);
    await move(desk, deskEditor, 'kept', body, null, false);
    await phone.goOnline();
    const snapshot = await world.snapshot(sermonRef);
    expect(scratchOf(snapshot.value).map(note => [note.id, note.outlinePointId])).toEqual([
      ['kept', 'body'], ['second', 'opening'], ['first', 'body'],
    ]);
    expect(scratchOf(phone.shown(sermonRef).draft)).toEqual(scratchOf(snapshot.value));
    expect(await world.questions()).toEqual([]);
  });

  it.each(['keepLocal', 'acceptRemote'] as const)('lets the user %s only the competing placement when clocks are unknown', async choice => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    await move(phone, phoneEditor, ['first', 'kept'], opening, null, false);
    await move(desk, deskEditor, 'first', body, null, false);
    await world.settle();
    await move(desk, deskEditor, 'second', opening, null, false);
    await world.settle();
    await phone.goOnline();
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'phone' })]);
    await phone.run(() => phoneEditor[choice]());
    await world.settle();
    const stored = scratchOf((await world.snapshot(sermonRef)).value);
    expect(stored.find(note => note.id === 'first')?.outlinePointId).toBe(choice === 'keepLocal' ? 'opening' : 'body');
    expect(stored.find(note => note.id === 'second')?.outlinePointId).toBe('opening');
    expect(stored.find(note => note.id === 'kept')?.outlinePointId).toBe('opening');
    expect(await world.questions()).toEqual([]);
  });

  it('does not give another card a new move time when the person answers about a different card', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    const tablet = await world.device('tablet');
    const tabletEditor = await tablet.open(sermonRef);
    tablet.goOffline();
    await move(phone, phoneEditor, ['first', 'second'], opening);
    await move(desk, deskEditor, 'first', body, null, false);
    await world.advance(7000);
    await move(tablet, tabletEditor, 'second', body);
    await phone.goOnline();
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'phone' })]);
    await world.advance(7000);
    await phone.run(() => phoneEditor.keepLocal(undefined, undefined, phone.clock.capture('owner')));
    await world.settle();
    await tablet.goOnline();
    const snapshot = await world.snapshot(sermonRef);
    expect(scratchOf(snapshot.value).find(note => note.id === 'first')?.outlinePointId).toBe('opening');
    expect(scratchOf(snapshot.value).find(note => note.id === 'second')?.outlinePointId).toBe('body');
    expect(await world.questions()).toEqual([]);
  });

  it('keeps unsent words on a sibling when the person resolves a move', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    await move(phone, phoneEditor, 'first', opening, null, false);
    await phone.update(sermonRef, value => ({ ...value, scratch: scratchValue(scratchOf(value).map(note =>
      note.id === 'second' ? { ...note, text: 'A later unsent edit' } : note)), title: 'A later unsent title' }), { autosave: false });
    await move(desk, deskEditor, 'first', body, null, false);
    await phone.goOnline();
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'phone' })]);
    await phone.run(() => phoneEditor.keepLocal());
    await world.settle();
    expect(scratchOf(phone.shown(sermonRef).draft).find(note => note.id === 'second')?.text).toBe('A later unsent edit');
    expect(phone.shown(sermonRef).draft?.title).toBe('A later unsent title');
    expect((await world.snapshot(sermonRef)).value?.title).toBe('Original');
    await phone.save(sermonRef);
    const stored = scratchOf((await world.snapshot(sermonRef)).value);
    expect(stored.find(note => note.id === 'first')?.outlinePointId).toBe('opening');
    expect(stored.find(note => note.id === 'second')?.text).toBe('A later unsent edit');
    expect((await world.snapshot(sermonRef)).value?.title).toBe('A later unsent title');
    expect(await world.questions()).toEqual([]);
  });

  it('can settle the first move without discarding a later queued move and unsent typing', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    await move(phone, phoneEditor, 'first', opening, null, false);
    await move(phone, phoneEditor, 'second', opening, null, false);
    await phone.update(sermonRef, value => ({ ...value, scratch: scratchValue(scratchOf(value).map(note =>
      note.id === 'kept' ? { ...note, text: 'Do not lose the newest words' } : note)) }), { autosave: false });
    await move(desk, deskEditor, 'first', body, null, false);
    await world.settle();
    await phone.goOnline();
    await phone.run(() => phoneEditor.keepLocal());
    await world.settle();
    const stored = (await world.snapshot(sermonRef)).value;
    expect(scratchOf(stored).find(note => note.id === 'first')?.outlinePointId).toBe('opening');
    const alternatives = await phone.run(() => phone.engine.listRecoverable());
    const available = [stored, phone.shown(sermonRef).draft, ...alternatives.map(item => item.record.checkpoint.draft)];
    expect(available.some(value => scratchOf(value).some(note => note.id === 'second' && note.outlinePointId === 'opening'))).toBe(true);
    expect(available.some(value => scratchOf(value).some(note => note.id === 'kept' && note.text === 'Do not lose the newest words'))).toBe(true);
  });

  it('lets the person take the saved place after a different selected card was deleted', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    await move(phone, phoneEditor, ['first', 'second'], opening, null, false);
    await move(desk, deskEditor, 'first', body, null, false);
    await world.settle();
    await phone.goOnline();
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'phone' })]);
    await desk.save(sermonRef, value => ({ ...value, scratch: scratchValue(scratchOf(value).filter(note => note.id !== 'second')) }));
    await phone.refresh(sermonRef);
    await phone.run(() => phoneEditor.acceptRemote());
    await world.settle();
    const stored = scratchOf((await world.snapshot(sermonRef)).value);
    expect(stored.find(note => note.id === 'first')?.outlinePointId).toBe('body');
    expect(stored.some(note => note.id === 'second')).toBe(false);
    expect(await world.questions()).toEqual([]);
  });

  it('accepts a newly added card’s first offline placement after an unrelated edit', async () => {
    const { phone, desk, phoneEditor } = await openPair([]);
    await phone.save(sermonRef, value => ({ ...value, scratch: scratchValue([notes[0]]) }));
    await move(phone, phoneEditor, 'first', opening, null, false);
    await desk.saveField(sermonRef, 'title', 'A separate title edit');
    await phone.goOnline();
    const stored = await world.snapshot(sermonRef);
    expect(scratchOf(stored.value)).toEqual([{ ...notes[0], section: 'introduction', outlinePointId: 'opening' }]);
    expect(stored.value?.title).toBe('A separate title edit');
    expect(await world.questions()).toEqual([]);
  });

  it('uses the remaining neighbour when another card leaves the chosen gap', async () => {
    const anchored = ['left', 'right', 'after'].map(id => ({
      ...notes[0], id, outlinePointId: 'opening', section: 'introduction' as const,
    }));
    const { phone, desk, phoneEditor, deskEditor } = await openPair([...notes, ...anchored]);
    await move(phone, phoneEditor, 'first', opening, 'right');
    await move(desk, deskEditor, 'right', body);
    await phone.goOnline();
    const snapshot = await world.snapshot(sermonRef);
    expect(scratchOf(snapshot.value).filter(note => note.outlinePointId === 'opening').map(note => note.id)).toEqual(['left', 'first', 'after']);
    expect(await world.questions()).toEqual([]);
  });

  it.each(['removed', 'moved'])('keeps the card at its saved place when its only gap neighbour was %s', async changed => {
    const anchored = ['right', 'last'].map(id => ({
      ...notes[0], id, outlinePointId: 'opening', section: 'introduction' as const,
    }));
    const { phone, desk, phoneEditor, deskEditor } = await openPair([...notes, ...anchored]);
    await move(phone, phoneEditor, 'first', opening, 'right');
    if (changed === 'moved') await move(desk, deskEditor, 'right', body);
    else await desk.save(sermonRef, value => ({ ...value, scratch: scratchValue(scratchOf(value).filter(card => card.id !== 'right')) }));
    await world.settle();
    await phone.goOnline();

    const stored = scratchOf((await world.snapshot(sermonRef)).value);
    expect(stored.filter(card => card.outlinePointId === 'opening').map(card => card.id)).toEqual(['last']);
    expect(stored.find(card => card.id === 'first')).toEqual(notes[0]);
    expect(stored.find(card => card.id === 'right')?.outlinePointId).toBe(changed === 'moved' ? 'body' : undefined);
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'phone' })]);
    expect(scratchPlacementReviewVersions(phoneEditor.getState().checkpoint)).toMatchObject({ keepMineDisabled: true });
    await phone.run(() => phoneEditor.acceptRemote());
    await world.settle();
    expect(await world.questions()).toEqual([]);
  });

  it('keeps the typed placement review when an earlier offline save acknowledges the missing neighbour', async () => {
    const anchored = ['right', 'last'].map(id => ({
      ...notes[0], id, outlinePointId: 'opening', section: 'introduction' as const,
    }));
    const { phone, desk, phoneEditor } = await openPair([...notes, ...anchored]);
    await phone.saveField(sermonRef, 'title', 'The title saved before the move');
    await move(phone, phoneEditor, 'first', opening, 'right');
    await desk.save(sermonRef, value => ({ ...value, scratch: scratchValue(scratchOf(value).filter(card => card.id !== 'right')) }));
    await world.settle();
    await phone.goOnline();

    const saved = (await world.snapshot(sermonRef)).value;
    expect(saved?.title).toBe('The title saved before the move');
    expect(scratchOf(saved)).toEqual([...notes, anchored[1]]);
    expect(scratchPlacementReviewVersions(phoneEditor.getState().checkpoint)).toMatchObject({ keepMineDisabled: true });
    await phone.run(() => phoneEditor.acceptRemote());
    await world.settle();
    expect((await world.snapshot(sermonRef)).value).toEqual(saved);
    expect(await world.questions()).toEqual([]);
  });

  it('retains a later move through removal and restoration of the same card', async () => {
    const { phone, desk, phoneEditor, deskEditor } = await openPair();
    await move(phone, phoneEditor, 'first', opening);
    await world.advance(7000);
    await move(desk, deskEditor, 'first', body);
    await world.settle();
    const saved = scratchOf((await world.snapshot(sermonRef)).value).find(note => note.id === 'first')!;
    await desk.save(sermonRef, value => ({ ...value, scratch: scratchValue(scratchOf(value).filter(note => note.id !== saved.id)) }));
    await desk.save(sermonRef, value => ({ ...value, scratch: scratchValue([...scratchOf(value), saved]) }));
    await phone.goOnline();
    expect(scratchOf((await world.snapshot(sermonRef)).value).find(note => note.id === 'first')?.outlinePointId).toBe('body');
    expect(await world.questions()).toEqual([]);
  });

  it('leaves malformed legacy cards intact during an unrelated sermon edit', async () => {
    world = new DeviceWorld();
    world.server.documents.set(`${sermonRef.collection}/${sermonRef.id}`, { ...sermonValue(), scratch: [null] });
    const desk = await world.device('legacy-desk');
    await desk.open(sermonRef);
    await desk.saveField(sermonRef, 'title', 'Updated legacy sermon');
    expect((await world.snapshot(sermonRef)).value).toMatchObject({ title: 'Updated legacy sermon', scratch: [null] });
    expect(await world.questions()).toEqual([]);
  });
});
