/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData, Json, ResourceRef } from '@/data-engine/types';

/**
 * BUG-20261204-reselected-value-waiting-in-queue-is-never-sent: choosing the value that is already shown is an action
 * of its own. While an earlier save of the same value waits and another device has changed the field, the later
 * choice must reach the server and be ordered by its action time. The rule is general (every captured row action
 * with `before === after`), so the same scenarios run over several fields.
 */
const day = '2026-11-12T12:00:00.000Z';
type Case = {
  name: string; ref: ResourceRef; seed: DocumentData; field: string; rowId: string; stamp: 'rowId' | 'rowIds';
  /** The value the person's explicit choice repeats, and the values the other device passes through (last one is kept). */
  mine: Json; others: Json[]; conflictField: string;
  read: (value: DocumentData | null) => unknown; write: (value: DocumentData, next: Json) => DocumentData;
};
const groupSeed: DocumentData = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Group', status: 'draft',
  templates: [{ id: 'block', type: 'topic', title: 'Block', status: 'draft', content: 'Words', createdAt: day, updatedAt: day }],
  flow: [{ id: 'step', templateId: 'block', order: 1, instanceTitle: 'Step', instanceNotes: 'Notes', durationMin: 5 }] };
const sermonSeed: DocumentData = { userId: 'owner', title: 'Sermon', verse: 'John 1:1', date: '2026-11-12',
  thoughts: [{ id: 't1', text: 'Thought', tags: [], date: day, isLocked: false }] };
const mapRows = (value: DocumentData, key: string, change: DocumentData): DocumentData =>
  ({ ...value, [key]: (value[key] as DocumentData[]).map(row => ({ ...row, ...change })) });
const CASES: Case[] = [
  { name: 'step duration', ref: { collection: 'groups', id: 'g1' }, seed: groupSeed, field: 'group-step-duration', rowId: 'step', stamp: 'rowId',
    mine: 10, others: [15], conflictField: 'flow.id:step.durationMin', read: value => ((value?.flow as DocumentData[])[0]).durationMin, write: (value, next) => mapRows(value, 'flow', { durationMin: next }) },
  { name: 'group block status', ref: { collection: 'groups', id: 'g1' }, seed: groupSeed, field: 'group-block-status', rowId: 'block', stamp: 'rowId',
    mine: 'filled', others: ['empty'], conflictField: 'templates.id:block.status', read: value => ((value?.templates as DocumentData[])[0]).status, write: (value, next) => mapRows(value, 'templates', { status: next }) },
  { name: 'thought lock', ref: { collection: 'sermons', id: 'sermon-x' }, seed: sermonSeed, field: 'thought-lock', rowId: 't1', stamp: 'rowIds',
    mine: true, others: [true, false], conflictField: 'thoughts.id:t1.isLocked', read: value => ((value?.thoughts as DocumentData[])[0]).isLocked, write: (value, next) => mapRows(value, 'thoughts', { isLocked: next }) },
];

describe.each(CASES)('$name chosen again', (c) => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); });
  const { ref } = c;
  const serverValue = async () => c.read((await world.snapshot(ref)).value);
  const revision = async () => (await world.snapshot(ref)).metadata!.revision;
  /** Mirrors the screens: the action carries the time of the choice, the draft is what the screen shows. */
  const choose = (device: WorldDevice, editor: ManagedEditor, value: Json, clocked = true) => device.run(async () => {
    const time = clocked ? device.clock.capture('owner') ?? null : null;
    const shown = editor.getState().checkpoint;
    await editor.edit(c.write(shown.draft!, value), shown,
      { field: c.field, time, ...(c.stamp === 'rowIds' ? { rowIds: [c.rowId] } : { rowId: c.rowId }) } as never);
    await editor.save();
  });
  async function setup(seed = c.seed) {
    world = new DeviceWorld();
    await world.seed(ref, seed);
    const mac = await world.device('mac'), phone = await world.device('phone');
    return { mac, phone, macEditor: await mac.open(ref), phoneEditor: await phone.open(ref) };
  }
  const other = async (phone: WorldDevice, editor: ManagedEditor) => {
    for (const value of c.others) await choose(phone, editor, value);
    await world.settle();
  };
  const keptByOther = c.others[c.others.length - 1];

  it('sends the later choice of the shown value when another device changed the field in between', async () => {
    const { mac, phone, macEditor, phoneEditor } = await setup();
    mac.goOffline();
    await choose(mac, macEditor, c.mine);
    await world.advance(60000);
    await other(phone, phoneEditor);
    await world.advance(60000);
    expect(c.read(mac.shown(ref).draft)).toBe(c.mine);
    await choose(mac, macEditor, c.mine);
    await mac.goOnline(); await world.settle(); await mac.refresh(ref);
    expect(await serverValue()).toBe(c.mine);
    expect(c.read(mac.shown(ref).draft)).toBe(c.mine);
  });

  it('keeps the later action of the other device when it came after the repeat', async () => {
    const { mac, phone, macEditor, phoneEditor } = await setup();
    mac.goOffline();
    await choose(mac, macEditor, c.mine);
    await world.advance(60000);
    await choose(mac, macEditor, c.mine);
    await world.advance(60000);
    await other(phone, phoneEditor);
    await mac.goOnline(); await world.settle(); await mac.refresh(ref);
    expect(await serverValue()).toBe(keptByOther);
    expect(c.read(mac.shown(ref).draft)).toBe(keptByOther);
  });

  // Pinned: with no action time the order is unknown, so the person is asked (never silently overwritten, never silent loss).
  // The question shows the repeated value as "mine" and the other device's value as the saved one.
  it('without action times the person is asked, mine is the repeated value and the saved one is the other device value', async () => {
    const { mac, phone, macEditor, phoneEditor } = await setup();
    mac.goOffline();
    await choose(mac, macEditor, c.mine);
    await world.advance(60000);
    await other(phone, phoneEditor);
    await world.advance(60000);
    await choose(mac, macEditor, c.mine, false);
    await mac.goOnline(); await world.settle(); await mac.refresh(ref);
    expect(await serverValue()).toBe(keptByOther);
    expect((await world.questions()).map(({ device, kind, fields }) => ({ device, kind, fields }))).toEqual([{ device: 'mac', kind: 'conflict', fields: [c.conflictField] }]);
    const { conflicts, draft, remoteCandidate } = macEditor.getState().checkpoint;
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].mine).toEqual({ exists: true, value: c.mine });
    expect(conflicts[0].theirs).toEqual({ exists: true, value: keptByOther });
    expect(c.read(draft)).toBe(c.mine);
    expect(c.read(remoteCandidate?.value ?? null)).toBe(keptByOther);
  });

  it('control: looking at the form that shows the value sends nothing', async () => {
    const { mac, macEditor } = await setup();
    const before = await revision();
    mac.goOffline();
    await choose(mac, macEditor, c.mine);
    await mac.goOnline(); await world.settle();
    const afterChoice = await revision();
    await world.advance(120000); await world.settle(); await mac.refresh(ref);
    expect(c.read(mac.shown(ref).draft)).toBe(c.mine);
    expect(afterChoice).toBe(before + 1);
    expect(await revision()).toBe(afterChoice);
  });

  // An explicit choice of the shown value is already delivered today as a reaffirmation: one revision per choice.
  // The carry-through must not add a write beyond that.
  it('control: choosing the shown value again with nothing pending costs the one reaffirmation it cost before', async () => {
    const { mac, macEditor } = await setup();
    await choose(mac, macEditor, c.mine);
    await world.settle();
    const afterChoice = await revision();
    await world.advance(60000);
    await choose(mac, macEditor, c.mine);
    await world.settle(); await mac.refresh(ref);
    expect(await revision()).toBe(afterChoice + 1);
    expect(await serverValue()).toBe(c.mine);
    expect(world.history(ref)).toHaveLength(0);
  });

  it('control: choosing it twice offline with nobody else writes the same two revisions as before', async () => {
    const { mac, macEditor } = await setup();
    const before = await revision();
    mac.goOffline();
    await choose(mac, macEditor, c.mine);
    await world.advance(60000);
    await choose(mac, macEditor, c.mine);
    await mac.goOnline(); await world.settle();
    expect(await revision()).toBe(before + 2);
    expect(await serverValue()).toBe(c.mine);
  });
});
