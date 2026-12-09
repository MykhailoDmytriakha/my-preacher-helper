/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';
import { request } from '@test-utils/checkpointFixtures';

import { initializeCommit } from '../../atomicCommits';
import { prepareDomainCommand } from '../../domainPolicy';
import { processCommand } from '../../server';
import { planCellOpening } from '../../sermonPlanCellSession';
import { committedSermonText, sermonTextKey } from '../../sermonTextOpenings';

import { readSermonNoteText, withSermonNoteText } from '@/utils/sermonNoteText';
import { requestOwnerJson } from '@/services/ownerHttpTransport.client';

import type { CommitRequest } from '../../commits';
import type { DataCommand, DocumentData } from '../../types';
import type { SermonNoteTarget } from '@/utils/sermonNoteText';

const target: SermonNoteTarget = { kind: 'point', id: 'point' };
const opening = 'Opening words kept on purpose';
const earlier = 'Earlier words written offline';
const later = 'Later words written at the desk';
const unchanged = 'Keep the other cell exact';
const sermon = { ...sermonValue(), outline: { introduction: [], main: [{ id: 'point', text: 'A point', note: opening },
  { id: 'other', text: 'Another point', note: unchanged }], conclusion: [] }, planText: { point: opening, other: unchanged } };

const planWith = (words: string, other = unchanged): DocumentData => ({ point: words, other });
const planEdit = (words: string) => (value: DocumentData): DocumentData => ({ ...value, planText: planWith(words) });
const planOpening = sermonTextKey('planText', 'point');

describe('A delayed sermon text after a deliberate return', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());

  it.each(['cell', 'reminder'] as const)('compares a delayed %s without replacing the deliberate return', async field => {
    world = new DeviceWorld();
    const change = (text: string) => (value: DocumentData) => field === 'cell'
      ? { ...value, planText: { ...(value.planText as DocumentData), point: text } }
      : withSermonNoteText(value, target, text)!;
    const text = (value: DocumentData | null) => field === 'cell'
      ? (value?.planText as DocumentData | undefined)?.point : readSermonNoteText(value, target)?.text;
    await world.seed(sermonRef, sermon);
    const phone = await world.device('phone'), desktop = await world.device('desktop');
    await phone.open(sermonRef);
    await desktop.open(sermonRef);
    phone.goOffline();
    await phone.save(sermonRef, change(earlier));
    await world.advance(60_000);
    await desktop.save(sermonRef, change(later));
    expect(text((await world.snapshot(sermonRef)).value)).toBe(later);
    await desktop.save(sermonRef, change(opening));
    expect(text((await world.snapshot(sermonRef)).value)).toBe(opening);
    await phone.goOnline();
    expect(text((await world.snapshot(sermonRef)).value)).toBe(opening);
    expect(text(phone.shown(sermonRef).draft)).toBe(earlier);
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'phone', kind: 'conflict', document: 'sermons/sermon-x',
      fields: [field === 'cell' ? 'planText.point' : 'outline.main.id:point.note'] })]);
  });
  it('accepts two explicit saves for the same cell from one offline opening', async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, sermon);
    const phone = await world.device('phone');
    const editor = await phone.open(sermonRef);
    phone.goOffline();
    const action = { kind: 'sermon-plan-text' as const, openings: { point: 1 } };
    await phone.run(() => editor.commit(value => planEdit(later)(value!), action));
    await phone.run(() => editor.commit(value => planEdit(opening)(value!), action));
    await world.settle();
    await phone.goOnline();
    expect((await world.snapshot(sermonRef)).value?.planText).toEqual(planWith(opening));
    expect((await world.snapshot(sermonRef)).metadata?.revision).toBe(3);
    expect(await world.questions()).toEqual([]);
  });

  it('delivers typing queued just after Undo without asking about its own restored words', async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, sermon);
    const phone = await world.device('phone');
    const editor = await phone.open(sermonRef);
    phone.goOffline();
    await phone.save(sermonRef, value => ({ ...value, outline: { ...sermon.outline, main: [sermon.outline.main[1]] } }));
    await phone.run(() => editor.commit(value => ({ ...value!, outline: sermon.outline }),
      { kind: 'sermon-plan-text', openings: {}, undoWords: { point: opening } }));
    await phone.run(() => editor.commit(value => planEdit(later)(value!),
      { kind: 'sermon-plan-text', openings: { point: 1 } }));
    await phone.goOnline();

    const stored = await world.snapshot(sermonRef);
    expect(stored.value?.outline).toEqual(sermon.outline);
    expect(stored.value?.planText).toEqual(planWith(later));
    expect(stored.metadata?.revision).toBe(4);
    expect(await world.questions()).toEqual([]);
  });

  it.each([later, ''])('keeps newer text at Undo delivery, including a cell cleared again (%j)', async finalText => {
    world = new DeviceWorld();
    await world.seed(sermonRef, sermon);
    const desk = await world.device('desk');
    await desk.open(sermonRef);
    await desk.save(sermonRef, value => ({ ...value, outline: { ...sermon.outline, main: [sermon.outline.main[1]] } }));
    const retired = await world.snapshot(sermonRef);
    expect(retired.value?.planText).toEqual(planWith(''));
    const { command: undo } = prepareDomainCommand('owner', world.id('undo'), retired, { ...retired.value!, outline: sermon.outline }, [],
      { observedPlanTextRestore: { words: { point: opening }, revision: 1 } });

    await desk.save(sermonRef, planEdit(later));
    if (finalText === '') await desk.save(sermonRef, planEdit(''));

    expect((await processCommand('owner', undo)).kind).toBe('acknowledged');
    const stored = await world.snapshot(sermonRef);
    expect(stored.value?.outline).toEqual(sermon.outline);
    expect(stored.value?.planText).toEqual(planWith(finalText));
  });

  it('keeps an explicit clear that was delivered before the queued removal', async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, sermon);
    const phone = await world.device('phone'), desk = await world.device('desk');
    const editor = await phone.open(sermonRef);
    await desk.open(sermonRef);
    phone.goOffline();
    await phone.save(sermonRef, value => ({ ...value, outline: { ...sermon.outline, main: [sermon.outline.main[1]] } }));
    await phone.run(() => editor.commit(value => ({ ...value!, outline: sermon.outline }),
      { kind: 'sermon-plan-text', openings: {}, undoWords: { point: opening } }));

    await desk.save(sermonRef, planEdit(''));
    await phone.goOnline();

    const stored = await world.snapshot(sermonRef);
    expect(stored.value?.outline).toEqual(sermon.outline);
    expect(stored.value?.planText).toEqual(planWith(''));
    expect(stored.metadata?.revision).toBe(4);
    expect(await world.questions()).toEqual([]);
  });

  it('restores words after two offline removal and Undo cycles on one device', async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, sermon);
    const phone = await world.device('phone');
    const editor = await phone.open(sermonRef);
    phone.goOffline();
    const withoutPoint = { ...sermon.outline, main: [sermon.outline.main[1]] };
    for (let cycle = 0; cycle < 2; cycle += 1) {
      await phone.save(sermonRef, value => ({ ...value, outline: withoutPoint }));
      await phone.run(() => editor.commit(value => ({ ...value!, outline: sermon.outline }),
        { kind: 'sermon-plan-text', openings: {}, undoWords: { point: opening } }));
    }
    await phone.goOnline();

    const stored = await world.snapshot(sermonRef);
    expect(stored.value?.outline).toEqual(sermon.outline);
    expect(stored.value?.planText).toEqual(planWith(opening));
    expect(stored.metadata?.revision).toBe(5);
    expect(await world.questions()).toEqual([]);
  });

  it('keeps all text in an offline Undo of a whole plan larger than the text departure window', async () => {
    world = new DeviceWorld();
    const points = Array.from({ length: 110 }, (_, index) => ({ id: 'point-' + index, text: 'Heading ' + index }));
    const outline = { introduction: [], main: points, conclusion: [] };
    const words = Object.fromEntries(points.map(({ id }) => [id, 'Words under ' + id]));
    await world.seed(sermonRef, { ...sermon, outline, planText: words });
    const phone = await world.device('phone');
    const editor = await phone.open(sermonRef);
    phone.goOffline();
    await phone.save(sermonRef, value => ({ ...value, outline: { ...outline, main: [] } }));
    await phone.run(() => editor.commit(value => ({ ...value!, outline }),
      { kind: 'sermon-plan-text', openings: {}, undoWords: words }));
    await phone.goOnline();

    const stored = await world.snapshot(sermonRef);
    expect(stored.value?.outline).toEqual(outline);
    expect(stored.value?.planText).toEqual(words);
    expect(stored.metadata?.revision).toBe(3);
    expect(await world.questions()).toEqual([]);
  });

  it('keeps a retired cell eligible through a later save of 110 other cells', async () => {
    world = new DeviceWorld();
    const extra = Array.from({ length: 110 }, (_, index) => ({ id: 'extra-' + index, text: 'Heading ' + index }));
    const outline = { ...sermon.outline, main: [...sermon.outline.main, ...extra] };
    await world.seed(sermonRef, { ...sermon, outline, planText: { ...planWith(opening),
      ...Object.fromEntries(extra.map(({ id }) => [id, 'Earlier ' + id])) } });
    const desk = await world.device('desk');
    await desk.open(sermonRef);
    await desk.save(sermonRef, value => ({ ...value, outline: { ...outline, main: outline.main.slice(1) } }));
    const retired = await world.snapshot(sermonRef);
    const { command: undo } = prepareDomainCommand('owner', world.id('undo'), retired, { ...retired.value!, outline }, [],
      { observedPlanTextRestore: { words: { point: opening }, revision: 1 } });

    const laterWords = Object.fromEntries(extra.map(({ id }) => [id, 'Later ' + id]));
    await desk.save(sermonRef, value => ({ ...value, planText: { ...(value.planText as DocumentData), ...laterWords } }));
    expect((await processCommand('owner', undo)).kind).toBe('acknowledged');
    expect((await world.snapshot(sermonRef)).value?.planText).toEqual({ ...planWith(opening), ...laterWords });
  });

  it.each(['undo only', 'title', 'other cell', 'same cell', 'clear cell'])(
    'restores legacy plan words when the removal creates the sermon’s first revision (%s)', async next => {
    world = new DeviceWorld();
    const { planText: _cells, ...legacy } = sermon;
    world.server.documents.set(`${sermonRef.collection}/${sermonRef.id}`,
      { ...legacy, plan: { main: { outlinePoints: planWith(opening) } } });
    const phone = await world.device('phone');
    const editor = await phone.open(sermonRef);
    expect((await world.snapshot(sermonRef)).metadata).toBeNull();
    phone.goOffline();
    await phone.save(sermonRef, value => ({ ...value, outline: { ...sermon.outline, main: [sermon.outline.main[1]] } }));
    await phone.run(() => editor.commit(value => ({ ...value!, outline: sermon.outline }),
      { kind: 'sermon-plan-text', openings: {}, undoWords: { point: opening } }));
    if (next === 'title') await phone.save(sermonRef, value => ({ ...value, title: later }));
    if (next.endsWith('cell')) {
      const id = next === 'other cell' ? 'other' : 'point';
      await phone.run(async () => {
        const seen = planCellOpening(editor.getState().checkpoint, id, id === 'point' ? opening : unchanged)!;
        await editor.editPlanCell(seen, next === 'clear cell' ? '' : later);
        await editor.savePlanCells([id]);
      });
    }
    await phone.goOnline();

    const stored = await world.snapshot(sermonRef);
    expect(stored.value?.outline).toEqual(sermon.outline);
    const restored = next === 'same cell' ? later : next === 'clear cell' ? '' : opening;
    expect(stored.value?.planText).toEqual(next === 'other cell' ? { point: restored, other: later } : { point: restored });
    expect(stored.value?.plan).toEqual({ main: { outlinePoints: planWith(opening) } });
    expect(stored.value?.title).toBe(next === 'title' ? later : sermonValue().title);
    expect(stored.metadata?.revision).toBe(next === 'undo only' ? 2 : 3);
    expect(await world.questions()).toEqual([]);
  });

  it('keeps a restored legacy cell when another heading is edited between the two answers', async () => {
    world = new DeviceWorld();
    const { planText: _cells, ...legacy } = sermon;
    world.server.documents.set(`${sermonRef.collection}/${sermonRef.id}`,
      { ...legacy, plan: { main: { outlinePoints: planWith(opening) } } });
    const phone = await world.device('phone');
    const editor = await phone.open(sermonRef);
    phone.goOffline();
    await phone.save(sermonRef, value => ({ ...value, outline: { ...sermon.outline, main: [sermon.outline.main[1]] } }));
    await phone.run(() => editor.commit(value => ({ ...value!, outline: sermon.outline }),
      { kind: 'sermon-plan-text', openings: {}, undoWords: { point: opening } }));

    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const send = jest.mocked(requestOwnerJson).getMockImplementation()!;
    let blocked = false;
    jest.mocked(requestOwnerJson).mockImplementation(async (...args) => {
      const command = args[1]?.payload as DataCommand | undefined;
      if (!blocked && command?.kind === 'update' && command.observedPlanTextRestore) {
        blocked = true;
        await waiting;
      }
      return send(...args);
    });
    phone.online = true;
    phone.run(() => phone.engine.setOnline(true));
    const edited = { ...sermon.outline, main: [sermon.outline.main[0], { ...sermon.outline.main[1], text: later }] };
    try {
      for (let cycle = 0; cycle < 8000 && !blocked; cycle += 1) {
        if (cycle % 100 === 0) jest.advanceTimersByTime(0);
        await Promise.resolve();
      }
      expect(blocked).toBe(true);
      expect(phone.shown(sermonRef).draft?.planText).toEqual({ point: '' });
      await phone.run(() => editor.commit(value => ({ ...value!, outline: edited })));
    } finally {
      release();
    }
    await world.settle();

    const stored = await world.snapshot(sermonRef);
    expect(stored.value?.outline).toEqual(edited);
    expect(stored.value?.planText).toEqual({ point: opening });
    expect(await world.questions()).toEqual([]);
  });

  it('preserves an independently saved cell when the other cell is being compared', async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, sermon);
    const phone = await world.device('phone'), desktop = await world.device('desktop');
    const editor = await phone.open(sermonRef);
    await desktop.open(sermonRef);
    phone.goOffline();
    await phone.save(sermonRef, value => ({ ...value, planText: planWith(earlier, 'Independent phone words') }));
    await desktop.save(sermonRef, planEdit(later));
    await desktop.save(sermonRef, planEdit(opening));
    await phone.goOnline();
    expect((await world.snapshot(sermonRef)).value?.planText).toEqual(planWith(opening));
    await phone.run(() => editor.acceptRemote(undefined, editor.getState().checkpoint));
    await world.settle();
    expect((await world.snapshot(sermonRef)).value?.planText).toEqual(planWith(opening, 'Independent phone words'));
    expect(await world.questions()).toEqual([]);
  });

  it('detects the return of a reminder after its row was removed and restored', async () => {
    world = new DeviceWorld();
    await world.seed(sermonRef, sermon);
    const phone = await world.device('phone'), desktop = await world.device('desktop');
    await phone.open(sermonRef);
    await desktop.open(sermonRef);
    phone.goOffline();
    await phone.save(sermonRef, value => withSermonNoteText(value, target, earlier)!);
    await desktop.save(sermonRef, value => ({ ...value, outline: { ...sermon.outline, main: [sermon.outline.main[1]] } }));
    await desktop.save(sermonRef, value => ({ ...value, outline: sermon.outline }));
    await phone.goOnline();
    expect(readSermonNoteText((await world.snapshot(sermonRef)).value, target)?.text).toBe(opening);
    expect(await world.questions()).toEqual([expect.objectContaining({ device: 'phone', kind: 'conflict',
      fields: ['outline.main.id:point.note'] })]);
  });

  it('keeps a fresh observation and only raises the exact proven predecessor leaf for queued saves', () => {
    const metadata = { protocol: 1 as const, generation: 'sermon-generation', revision: 1, deleted: false };
    const baseline = { resource: sermonRef, value: sermon, metadata };
    const value = { ...sermon, planText: planWith(later, 'The other cell, already shown') };
    const committed = { ...metadata, revision: 2, operationId: 'prior' };
    const head = { ...baseline, value, metadata: { ...metadata, revision: 4, operationId: 'newer' } };
    const command: DataCommand = { protocol: 1, kind: 'update', resource: sermonRef, owner: 'owner',
      operationId: 'prior', generation: metadata.generation, dependsOn: [],
      changes: [{ path: ['planText'], before: { exists: true, value: planWith(opening) },
        after: { exists: true, value: planWith(later) } }], sermonTextObservedRevision: 1 };
    const reply = { kind: 'acknowledged' as const, operationId: 'prior', snapshot: head, committed };
    const prior: CommitRequest = { ...request('prior'), editorId: 'editor', baseline, working: head, value, intended: value,
      command: null, state: 'acknowledged', result: reply, committedSermonText: committedSermonText(command, reply) };
    const laterDraft = { ...sermon, planText: planWith(earlier, unchanged) };
    const successor: CommitRequest = { ...request('later'), editorId: 'editor', baseline, working: baseline,
      value: laterDraft, intended: laterDraft, predecessor: 'prior', initialized: false };
    expect(initializeCommit(successor, [prior, successor])).toMatchObject({
      sermonTextPredecessorRevision: 1, sermonTextContinuation: { [planOpening]: 2 },
    });
    const fresh = { ...successor, baseline: head };
    const initialized = initializeCommit(fresh, [prior, fresh]);
    expect(initialized?.sermonTextPredecessorRevision).toBe(4);
    expect(initialized?.sermonTextContinuation).toBeUndefined();
    const coalesced = { ...reply, committed: { ...committed, revision: 3 } };
    expect(committedSermonText(command, coalesced)).toBeUndefined();
  });
});
