/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { readGroupFlowFieldConflict } from '@/data-engine/groupTextReview';
import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData } from '@/data-engine/types';

const date = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', title: 'Opening', createdAt: date, updatedAt: date };
const block = { id: 'block', title: 'Welcome', type: 'custom', content: 'Words', status: 'draft', createdAt: date, updatedAt: date };
const group = { ...base, status: 'draft', templates: [block], flow: [{ id: 'step', templateId: block.id, order: 1, durationMin: 5 }] };
const point = { id: 'point', text: 'Begin here', subPoints: [] };
const thought = { id: 'thought', text: 'A first note', date, tags: [], isLocked: false };
const sermon = { ...base, date, verse: 'John 1:1', outline: { introduction: [point], main: [], conclusion: [] }, thoughts: [thought] };
const topic = { id: 'topic', title: 'Agenda', kind: 'decision', questions: [{ id: 'question', question: 'Where next?' }], options: [] };
const council = { ...base, date, status: 'preparing', topics: [topic] };

let world: DeviceWorld;
afterEach(() => world?.dispose());
const row = (value: DocumentData, key: string) => (value[key] as DocumentData[])[0];
async function start(collection: string, initial: DocumentData) {
  const ref = { collection, id: 'mine' };
  world = new DeviceWorld();
  await world.seed(ref, initial);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editor = await mac.open(ref), other = await phone.open(ref);
  mac.goOffline();
  const answer = async (local: boolean) => {
    await mac.goOnline();
    await world.settle();
    const shown = editor.getState().checkpoint;
    const compared = collection === 'groups' && readGroupFlowFieldConflict(shown);
    if (mac.shown(ref).status.canKeepLocal) {
      await mac.run(() => local ? editor.keepLocal(undefined, shown) : editor.acceptRemote(undefined, shown));
      if (mac.shown(ref).status.canSave) await mac.save(ref);
      await world.settle();
    }
    return { saved: (await world.snapshot(ref)).value!, shown: shown.draft!, compared, questions: await world.questions() };
  };
  const change = async (device: WorldDevice, view: ManagedEditor, value: DocumentData, field: 'thought-lock' | 'outline-title' | 'group-block-status' | 'group-block-title' | 'group-step-duration' | 'title', rowId: string) => device.run(async () => {
    const shown = view.getState().checkpoint;
    await view.edit({ ...shown.draft, ...value }, shown, field === 'title' ? { field, time: null } : { field, rowId, time: null });
    await view.save();
    await world.settle();
  });
  return { mac, phone, editor, other, answer, change };
}

it.each([true, false])('a group minute goes 5 → 10 → 5, keep local %s', async local => {
  const { mac, phone, editor, other, answer, change } = await start('groups', group);
  const duration = (n: number) => ({ flow: [{ ...group.flow[0], durationMin: n }] });
  await change(mac, editor, { templates: [{ ...block, status: 'filled' }] }, 'group-block-status', block.id);
  await change(mac, editor, duration(10), 'group-step-duration', 'step');
  await change(phone, other, duration(15), 'group-step-duration', 'step');
  await change(mac, editor, duration(5), 'group-step-duration', 'step');
  const { shown, saved, compared } = await answer(local);
  expect(row(shown, 'flow').durationMin).toBe(5);
  expect(row(saved, 'flow').durationMin).toBe(local ? 5 : 15);
  expect(row(saved, 'templates').status).toBe('filled');
  expect(compared).toMatchObject({ mine: 5, stored: 15 });
});

it('taking the saved minute leaves a block title typed later in place', async () => {
  const { mac, phone, editor, other, change } = await start('groups', group);
  const ref = { collection: 'groups', id: 'mine' };
  const duration = (n: number) => ({ flow: [{ ...group.flow[0], durationMin: n }] });
  await change(mac, editor, duration(10), 'group-step-duration', 'step');
  await change(mac, editor, duration(12), 'group-step-duration', 'step');
  await change(phone, other, duration(15), 'group-step-duration', 'step');
  await mac.goOnline();
  await world.settle();
  // Nothing can be saved while the question is open, so the title waits in the field.
  await mac.run(async () => {
    const { checkpoint } = editor.getState();
    await editor.edit({ ...checkpoint.draft, templates: [{ ...block, title: 'A later title' }] }, checkpoint, { field: 'group-block-title', rowId: block.id, time: null });
  });
  const shown = editor.getState().checkpoint;
  await mac.run(() => editor.acceptRemote(undefined, shown));
  if (mac.shown(ref).status.canSave) await mac.save(ref);
  await world.settle();
  const saved = (await world.snapshot(ref)).value!;
  expect(row(saved, 'flow').durationMin).toBe(15);
  expect(row(saved, 'templates').title).toBe('A later title');
  expect(row(editor.getState().checkpoint.draft!, 'templates').title).toBe('A later title');
  expect((await world.questions()).filter(({ kind }) => kind !== 'recovery')).toEqual([]);
});

it('the lock goes off → on → off', async () => {
  const { mac, phone, editor, other, answer, change } = await start('sermons', sermon);
  const lock = (isLocked: boolean) => ({ thoughts: [{ ...thought, isLocked }] });
  await change(mac, editor, { outline: { ...sermon.outline, introduction: [{ ...point, text: 'Hear the word' }] } }, 'outline-title', point.id);
  await change(mac, editor, lock(true), 'thought-lock', thought.id);
  await change(phone, other, lock(false), 'thought-lock', thought.id);
  await change(mac, editor, lock(false), 'thought-lock', thought.id);
  const { shown, saved } = await answer(true);
  expect(row(shown, 'thoughts').isLocked).toBe(false);
  expect(row(saved, 'thoughts').isLocked).toBe(false);
});

it('the council section goes decision → info → decision', async () => {
  const { mac, phone, editor, other, answer, change } = await start('councils', council);
  const kind = async (device: WorldDevice, view: ManagedEditor, after: 'decision' | 'info') => device.run(async () => {
    const { confirmed, draft } = view.getState().checkpoint;
    const { generation, revision: observedRevision } = confirmed.metadata!;
    const before = row(draft!, 'topics').kind as 'decision' | 'info';
    await view.commit(current => ({ ...current, topics: [{ ...topic, kind: after }] }), { kind: 'council-topic-kind',
      topicKind: { rowId: topic.id, before, after, generation, observedRevision, time: null } });
    await world.settle();
  });
  await change(mac, editor, { title: 'Next meeting' }, 'title', '');
  await kind(mac, editor, 'info');
  await kind(phone, other, 'info');
  await kind(mac, editor, 'decision');
  const { shown, saved } = await answer(true);
  expect(row(shown, 'topics').kind).toBe('decision');
  expect(row(saved, 'topics').kind).toBe('decision');
  expect(saved.title).toBe('Next meeting');
});

it('a list returned to its opening shows what the phone added while the own saves still wait', async () => {
  const note = { ...base, content: 'Words', tags: ['grace'], scriptureRefs: [], isDraft: false };
  const ref = { collection: 'studyNotes', id: 'mine' };
  world = new DeviceWorld();
  await world.seed(ref, note);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editor = await mac.open(ref), other = await phone.open(ref);
  mac.goOffline();
  const save = (device: WorldDevice, view: ManagedEditor, value: DocumentData) => device.run(async () => {
    await view.edit({ ...view.getState().checkpoint.draft, ...value });
    await view.save();
  });
  await save(mac, editor, { title: 'Own title' });
  await save(mac, editor, { tags: ['grace', 'faith'] });
  await save(mac, editor, { tags: ['grace'] });
  await save(phone, other, { tags: ['grace', 'hope'] });
  await world.settle();
  // Only the first Save gets through before the connection drops again.
  const send = mac.transport.send.bind(mac.transport);
  let sent = 0;
  const network = jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
    if (sent++) throw new TypeError('Failed to fetch');
    return send(command);
  });
  await mac.goOnline();
  await world.settle();
  expect(editor.getState().checkpoint.draft).toMatchObject({ title: 'Own title', tags: ['grace', 'hope'] });
  expect(Object.keys(editor.getState().checkpoint.pending)).toHaveLength(2);

  network.mockRestore();
  mac.goOffline();
  await mac.goOnline();
  await world.settle();
  expect(editor.getState().checkpoint.draft!.tags).toEqual(['grace', 'hope']);
  expect((await world.snapshot(ref)).value!.tags).toEqual(['grace', 'hope']);
  expect(await world.questions()).toEqual([]);
});
