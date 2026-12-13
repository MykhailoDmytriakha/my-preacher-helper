/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { readCouncilTopicTextComparison } from '@/data-engine/councilTopicTextReview';
import { readGroupFlowFieldConflict } from '@/data-engine/groupTextReview';

import type { ManagedEditor } from '@/data-engine/engine';
import type { RowFieldStamp } from '@/data-engine/rowFieldAutosave';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * BUG-20261204-keep-mine-writes-older-own-words. One person works in turn: «Keep my changes» keeps the latest words they see
 * in the field, not the Save that happened to raise the question.
 */
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: 'owner', createdAt: day, updatedAt: day };
const lists = { introduction: ['card', 'other'], main: [], conclusion: [], ambiguous: [] };
interface Field { name: string; ref: ResourceRef; opening: DocumentData; stamp?: RowFieldStamp['field']; rowId?: string; root?: string; leaf: string }
const sermon: DocumentData = { ...common, title: 'Opening', verse: 'John 1:1', date: '2026-11-12', structure: lists, thoughtsBySection: lists,
  thoughts: ['card', 'other'].map(id => ({ id, text: 'Opening', tags: [], date: day })) };
const group: DocumentData = { ...common, title: 'Group', status: 'draft', flow: [],
  templates: [{ id: 'block', type: 'topic', title: 'Opening', status: 'draft', content: 'Opening', createdAt: day, updatedAt: day }] };
const council: DocumentData = { ...common, title: 'Council', status: 'preparing', date: day, topics: [{ id: 'topic', title: 'Opening', kind: 'decision', questions: [], options: [] }] };
const note: DocumentData = { ...common, title: 'Opening', content: 'Opening', tags: [], scriptureRefs: [], isDraft: false };
const fields: Field[] = [
  { name: 'a sermon title', ref: { collection: 'sermons', id: 'mine' }, opening: sermon, leaf: 'title' },
  { name: 'the text of a thought', ref: { collection: 'sermons', id: 'mine' }, opening: sermon, root: 'thoughts', rowId: 'card', leaf: 'text', stamp: 'thought-text' },
  { name: 'the title of a group block', ref: { collection: 'groups', id: 'mine' }, opening: group, root: 'templates', rowId: 'block', leaf: 'title', stamp: 'group-block-title' },
  { name: 'the content of a group block', ref: { collection: 'groups', id: 'mine' }, opening: group, root: 'templates', rowId: 'block', leaf: 'content', stamp: 'group-block-content' },
  { name: 'the title of a council section', ref: { collection: 'councils', id: 'mine' }, opening: council, root: 'topics', rowId: 'topic', leaf: 'title', stamp: 'council-topic-title' },
  { name: 'the title of a note', ref: { collection: 'studyNotes', id: 'mine' }, opening: note, leaf: 'title' },
  { name: 'the text of a note', ref: { collection: 'studyNotes', id: 'mine' }, opening: note, leaf: 'content' },
];
const rowOf = ({ root, rowId }: Field, value: DocumentData) => (value[root!] as DocumentData[]).find(row => row.id === rowId)!;
const read = (field: Field, value: DocumentData | null) => field.root ? rowOf(field, value!)[field.leaf] : value![field.leaf];
const write = (field: Field, value: DocumentData, words: string): DocumentData => field.root
  ? { ...value, [field.root]: (value[field.root] as DocumentData[]).map(row => row.id === field.rowId ? { ...row, [field.leaf]: words } : row) }
  : { ...value, [field.leaf]: words };

describe('«Keep my changes» after several own edits', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());
  // No action time on purpose: with one, the later edit wins and nobody is asked.
  const type = (device: WorldDevice, editor: ManagedEditor, field: Field, words: string) => device.run(async () => {
    const shown = editor.getState().checkpoint;
    await editor.edit(write(field, shown.draft!, words), shown, field.stamp ? { field: field.stamp, rowId: field.rowId!, time: null } as RowFieldStamp : undefined);
    await editor.save();
    await world.settle();
  });
  async function start(field: Field) {
    world = new DeviceWorld();
    await world.seed(field.ref, field.opening);
    const mac = await world.device('mac'), phone = await world.device('phone');
    const editor = await mac.open(field.ref), other = await phone.open(field.ref);
    mac.goOffline();
    const choose = async (choice: 'local' | 'remote', review?: () => void) => {
      await mac.goOnline();
      await world.settle();
      expect(mac.shown(field.ref).status).toMatchObject({ phase: 'conflict', canKeepLocal: true });
      review?.();
      // A group or a council compares its fields one by one, and the screen passes the copy it showed.
      const { checkpoint } = editor.getState(), compared = ['groups', 'councils'].includes(field.ref.collection) ? checkpoint : undefined;
      await mac.run(() => choice === 'local' ? editor.keepLocal(undefined, compared) : editor.acceptRemote(undefined, compared));
      if (mac.shown(field.ref).status.canSave) await mac.save(field.ref);
      await world.settle();
      return { shown: editor.getState().checkpoint.draft!, stored: (await world.snapshot(field.ref)).value!, questions: await world.questions() };
    };
    return { mac, phone, editor, other, choose };
  }

  // Nothing can be saved while the question is open. Words typed meanwhile must neither block the answer nor be lost by it.
  const typedBeside: Record<string, DocumentData> = { sermons: { verse: 'John 3:16' }, groups: { description: 'Typed beside' },
    councils: { title: 'Typed beside' }, studyNotes: { tags: ['beside'] } };
  it.each(fields.flatMap(field => [1, 2].flatMap(saves => (['local', 'remote'] as const).map(choice => ({ field, name: field.name, saves, choice })))))(
    '$name, own saves waiting: $saves, answered $choice: what was typed in another field meanwhile stays', async ({ field, saves, choice }) => {
      const { mac, phone, editor, other, choose } = await start(field);
      for (let i = 1; i <= saves; i += 1) await type(mac, editor, field, `My words ${i}`);
      await type(phone, other, field, 'Words of the phone');
      await mac.goOnline();
      await world.settle();
      const beside = typedBeside[field.ref.collection];
      await mac.run(async () => { const { checkpoint } = editor.getState(); await editor.edit({ ...checkpoint.draft, ...beside }, checkpoint); });
      const { shown, stored, questions } = await choose(choice);
      const kept = choice === 'local' ? `My words ${saves}` : 'Words of the phone';
      expect([read(field, shown), read(field, stored)]).toEqual([kept, kept]);
      expect(shown).toMatchObject(beside);
      expect(stored).toMatchObject(beside);
      // The later own Save that lost to the stored words may still be offered among the unsent copies. Nothing is asked again.
      expect(questions.filter(({ kind }) => choice === 'local' || kind !== 'recovery')).toEqual([]);
    });

  it.each(fields)('$name: returning to the original words is the last local edit', async field => {
    const { mac, phone, editor, other, choose } = await start(field);
    await type(mac, editor, field, 'Older laptop text');
    await type(mac, editor, field, 'Opening');
    await type(phone, other, field, 'Phone text');
    const { shown, stored, questions } = await choose('local', () => {
      expect(read(field, editor.getState().checkpoint.draft)).toBe('Opening');
    });
    expect(read(field, stored)).toBe('Opening');
    expect(read(field, shown)).toBe('Opening');
    expect(questions).toEqual([]);
  });

  it.each(fields.flatMap(field => [1, 2, 3].map(edits => ({ ...field, edits }))))('$name, own edits waiting: $edits, the latest stays', async ({ edits, ...field }) => {
    const { mac, phone, editor, other, choose } = await start(field);
    for (let edit = 1; edit <= edits; edit += 1) await type(mac, editor, field, `My words ${edit}`);
    await type(phone, other, field, 'Words of the phone');
    const { shown, stored, questions } = await choose('local', () => {
      // The comparison of a group or a council offers exactly the words its button keeps.
      const compared = { groups: readGroupFlowFieldConflict, councils: readCouncilTopicTextComparison }[field.ref.collection];
      if (compared) expect(compared(editor.getState().checkpoint)).toMatchObject({ mine: `My words ${edits}`, stored: 'Words of the phone' });
    });
    expect(read(field, shown)).toBe(`My words ${edits}`);
    expect(read(field, stored)).toBe(`My words ${edits}`);
    expect(questions).toEqual([]);
  });

  it.each(fields)('$name: the stored version still wins when it is chosen', async field => {
    const { mac, phone, editor, other, choose } = await start(field);
    for (const words of ['My words 1', 'My words 2']) await type(mac, editor, field, words);
    await type(phone, other, field, 'Words of the phone');
    const { shown, stored } = await choose('remote');
    expect(read(field, shown)).toBe('Words of the phone');
    expect(read(field, stored)).toBe('Words of the phone');
  });

  const title = fields[0], card = fields[1], otherCard: Field = { ...card, rowId: 'other' };
  it('keeps the latest title while another field still needs a decision', async () => {
    const { mac, phone, editor, other, choose } = await start(title);
    await type(mac, editor, title, 'First title');
    await type(mac, editor, otherCard, 'My other thought');
    await type(mac, editor, title, 'My latest title');
    await type(phone, other, title, 'Phone title');
    await type(phone, other, otherCard, 'Unreviewed phone thought');
    const { stored, questions } = await choose('local', () => {
      expect(read(title, editor.getState().checkpoint.draft)).toBe('My latest title');
    });
    expect(read(otherCard, stored)).toBe('Unreviewed phone thought');
    expect(questions).not.toEqual([]);
    expect(read(title, stored)).toBe('My latest title');
  });

  it('keeps the latest title and preserves an independent field when no further decision is needed', async () => {
    const { mac, phone, editor, other, choose } = await start(title);
    await type(mac, editor, title, 'First title');
    await type(mac, editor, otherCard, 'My other thought');
    await type(mac, editor, title, 'My latest title');
    await type(phone, other, title, 'Phone title');
    const { stored, questions } = await choose('local');
    expect(read(otherCard, stored)).toBe('My other thought');
    expect(read(title, stored)).toBe('My latest title');
    expect(questions).toEqual([]);
  });

  it('keeps the latest title after both devices reach the same words', async () => {
    const { mac, phone, editor, other, choose } = await start(title);
    await type(mac, editor, title, 'First title');
    await type(mac, editor, title, 'Shared words');
    await type(phone, other, title, 'Shared words');
    await mac.goOnline();
    await world.settle();
    if (mac.shown(title.ref).status.canKeepLocal) await choose('local');
    expect(read(title, (await world.snapshot(title.ref)).value!)).toBe('Shared words');
  });

  it('keeps a later edit of another field on the screen and on the server', async () => {
    const { mac, phone, editor, other, choose } = await start(title);
    await type(mac, editor, title, 'My title');
    await type(mac, editor, otherCard, 'My later thought');
    await type(phone, other, title, 'Title of the phone');
    const { stored, questions } = await choose('local');
    expect(read(title, stored)).toBe('My title');
    expect(read(otherCard, stored)).toBe('My later thought');
    expect(questions).toEqual([]);
  });

  it.each(fields)('$name: a phone update after the comparison was shown is protected', async field => {
    const { mac, phone, editor, other } = await start(field);
    await type(mac, editor, field, 'Earlier local words');
    await type(mac, editor, field, 'Later local words');
    await type(phone, other, field, 'Compared phone text');
    await mac.goOnline();
    await world.settle();
    const compared = editor.getState().checkpoint;
    expect(mac.shown(field.ref).status.canKeepLocal).toBe(true);
    expect(read(field, compared.remoteCandidate!.value)).toBe('Compared phone text');
    await type(phone, other, field, 'Unseen phone text');
    expect(read(field, (await world.snapshot(field.ref)).value)).toBe('Unseen phone text');
    try {
      await mac.run(() => editor.keepLocal(undefined, compared));
      if (mac.shown(field.ref).status.canSave) await mac.save(field.ref);
    } catch (error) {
      expect(error).toMatchObject({ code: 'decision-changed' });
    }
    await world.settle();
    expect(read(field, (await world.snapshot(field.ref)).value)).toBe('Unseen phone text');
  });

  it('never overwrites another device’s change that was not compared', async () => {
    const { mac, phone, editor, other, choose } = await start(title);
    await type(mac, editor, title, 'My title');
    await type(mac, editor, otherCard, 'My later thought');
    await type(phone, other, title, 'Title of the phone');
    await type(phone, other, otherCard, 'Thought of the phone');
    const { stored, questions } = await choose('local');
    expect(read(title, stored)).toBe('My title');
    expect(read(otherCard, stored)).toBe('Thought of the phone');
    // My later thought is not lost: it waits for the person's decision.
    expect(questions).not.toEqual([]);
  });
});
