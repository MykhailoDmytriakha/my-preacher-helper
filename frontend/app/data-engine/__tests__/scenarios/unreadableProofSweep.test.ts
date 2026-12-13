/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { droppedProof, takeDroppedProof } from '@test-utils/droppedEvidence';

import { editorIdentity } from '@/data-engine/editorIdentity';
import { describeSync } from '@/data-engine/status';

import type { AutosaveFieldStamp } from '@/data-engine/documentFieldAction';
import type { ManagedEditor } from '@/data-engine/engine';
import type { RowFieldStamp } from '@/data-engine/rowFieldAutosave';
import type { DocumentData, Json, ResourceRef } from '@/data-engine/types';

/**
 * BUG-20261113-unreadable-proof-does-not-ask. A draft typed offline keeps next to its words the proof of when and over what they
 * were typed. Another version of the application on the same device, or a record written in part, may leave that proof unreadable.
 * The words must then wait for the person (or be sent as a later action) and never be sent as if they were the latest: another
 * device has meanwhile returned the field to its opening value on purpose.
 */
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: 'owner', createdAt: day, updatedAt: day };
const lists = { introduction: [], main: ['card'], conclusion: [], ambiguous: [] };
const point = { id: 'point', text: 'Point', subPoints: [] };
const initial: Record<string, DocumentData> = {
  sermons: { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', structure: lists, thoughtsBySection: lists,
    thoughts: [{ id: 'card', text: 'Thought', tags: [], date: '2026-12-07', outlinePointId: 'point', isLocked: false }],
    outline: { introduction: [], main: [point], conclusion: [] },
    preachDates: [{ id: 'day', createdAt: day, date: '2026-12-20', status: 'planned', audience: 'Audience', notes: 'Notes', church: { id: 'church', name: 'Church', city: 'City' } }] },
  groups: { ...common, title: 'Group', status: 'draft',
    templates: [{ id: 'block', type: 'topic', title: 'Block', status: 'draft', content: 'Words', createdAt: day, updatedAt: day }],
    flow: [{ id: 'step', templateId: 'block', order: 1, instanceTitle: 'Step', instanceNotes: 'Notes', durationMin: 5 }] },
  councils: { ...common, title: 'Council', status: 'preparing', date: day,
    topics: [{ id: 'topic', title: 'Topic', summary: 'Summary', kind: 'decision', questions: [], options: [] }] },
};
type Kind = {
  name: string; collection: string; draft: string;
  read(doc: DocumentData): Json; set(doc: DocumentData, value: Json): DocumentData; mine: Json; other?: Json;
} & ({ stamp: 'title' | 'status'; rowId?: undefined } | { stamp: RowFieldStamp['field']; rowId: string });
const stamp = (kind: Kind, device: WorldDevice): AutosaveFieldStamp => {
  const time = device.clock.capture('owner') ?? null;
  return kind.rowId === undefined ? { field: kind.stamp, time } : { field: kind.stamp, rowId: kind.rowId, time };
};
const row = (root: string, leaf: string, id: string) => ({
  read: (doc: DocumentData) => (doc[root] as DocumentData[]).find(item => item.id === id)![leaf] ?? false,
  set: (doc: DocumentData, value: Json) => ({ ...doc, [root]: (doc[root] as DocumentData[]).map(item => item.id === id ? { ...item, [leaf]: value } : item) }),
});
const scalar = (leaf: string) => ({ read: (doc: DocumentData) => doc[leaf], set: (doc: DocumentData, value: Json) => ({ ...doc, [leaf]: value }) });
const kinds: Kind[] = [
  { name: 'group title (whole document field)', collection: 'groups', stamp: 'title', draft: 'groupTitleDraft', mine: 'My group', other: 'Other group', ...scalar('title') },
  { name: 'group status (whole document field)', collection: 'groups', stamp: 'status', draft: 'groupStatusDraft', mine: 'active', other: 'completed', ...scalar('status') },
  { name: 'council title (whole document field)', collection: 'councils', stamp: 'title', draft: 'councilTitleDraft', mine: 'My council', other: 'Other council', ...scalar('title') },
  { name: 'thought text', collection: 'sermons', stamp: 'thought-text', rowId: 'card', draft: 'thoughtTextDrafts', mine: 'My words', ...row('thoughts', 'text', 'card') },
  { name: 'thought lock', collection: 'sermons', stamp: 'thought-lock', rowId: 'card', draft: 'thoughtLockDrafts', mine: true, other: true, ...row('thoughts', 'isLocked', 'card') },
  { name: 'group block title', collection: 'groups', stamp: 'group-block-title', rowId: 'block', draft: 'groupBlockTitleDrafts', mine: 'My block', ...row('templates', 'title', 'block') },
  { name: 'group block status', collection: 'groups', stamp: 'group-block-status', rowId: 'block', draft: 'groupBlockStatusDrafts', mine: 'filled', other: 'empty', ...row('templates', 'status', 'block') },
  { name: 'group step duration', collection: 'groups', stamp: 'group-step-duration', rowId: 'step', draft: 'groupStepDurationDrafts', mine: 15, other: 10, ...row('flow', 'durationMin', 'step') },
  { name: 'group step notes', collection: 'groups', stamp: 'group-step-notes', rowId: 'step', draft: 'groupStepNotesDrafts', mine: 'My notes', ...row('flow', 'instanceNotes', 'step') },
  { name: 'council topic title', collection: 'councils', stamp: 'council-topic-title', rowId: 'topic', draft: 'councilTopicTitleDrafts', mine: 'My topic', ...row('topics', 'title', 'topic') },
  { name: 'council topic summary', collection: 'councils', stamp: 'council-topic-summary', rowId: 'topic', draft: 'councilTopicSummaryDrafts', mine: 'My summary', ...row('topics', 'summary', 'topic') },
  { name: 'group step title', collection: 'groups', stamp: 'group-step-title', rowId: 'step', draft: 'groupStepTitleDrafts', mine: 'My step', ...row('flow', 'instanceTitle', 'step') },
  { name: 'group block content', collection: 'groups', stamp: 'group-block-content', rowId: 'block', draft: 'groupBlockContentDrafts', mine: 'My content', ...row('templates', 'content', 'block') },
  { name: 'council topic outcome', collection: 'councils', stamp: 'council-topic-outcome', rowId: 'topic', draft: 'councilOutcomeDrafts', mine: 'Yes', other: 'Maybe', read: (doc: DocumentData) => (doc.topics as DocumentData[])[0].decision ?? '', set: (doc: DocumentData, value: Json) => ({ ...doc, topics: (doc.topics as DocumentData[]).map(topic => ({ ...topic, decision: value })) }) },
  { name: 'preach date audience', collection: 'sermons', stamp: 'preach-date-audience', rowId: 'day', draft: 'preachDateAudienceDrafts', mine: 'My audience', ...row('preachDates', 'audience', 'day') },
  { name: 'preach date notes', collection: 'sermons', stamp: 'preach-date-notes', rowId: 'day', draft: 'preachDateNotesDrafts', mine: 'My day notes', ...row('preachDates', 'notes', 'day') },
];
const sibling = 'the proof was lost for one title beside another';
const emptied = 'the last row is missing from the map';
const damages = ['control: the proof is whole', 'the proof is gone (another version wrote the record)', 'the proof is not an object', 'the proof has no revision', 'the proof names another generation', emptied, sibling] as const;

describe('a draft whose proof of order cannot be read', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); });
  const state = 'preacher-data-engine-state-v1';
  const damage = (device: WorldDevice, editorId: string, key: string, how: typeof damages[number]) => {
    const rows = device.storage.databases.get(state)!;
    const storageKey = JSON.stringify(['checkpoint', 'owner', editorId]);
    const record = JSON.parse(JSON.stringify(rows.get(storageKey))) as { checkpoint: Record<string, unknown> };
    const proofs = record.checkpoint[key] as Record<string, { action?: Record<string, unknown>; generation?: string }> | undefined;
    if (!proofs) throw new Error(`no proof ${key}: ${Object.keys(record.checkpoint)}`);
    if (how.startsWith('control')) return;
    if (how === sibling) {
      expect(Object.keys(proofs).sort()).toEqual(['block', 'second']);
      delete proofs.block;
    } else if (how === emptied) record.checkpoint[key] = {};
    else if (how.startsWith('the proof is gone')) delete record.checkpoint[key];
    else if (how.startsWith('the proof is not')) record.checkpoint[key] = 'garbage';
    else for (const entry of ('action' in proofs ? [proofs] : Object.values(proofs)) as { action?: Record<string, unknown>; generation?: string }[]) {
      if (how.includes('no revision')) delete entry.action?.observedRevision;
      else entry.generation = 'another-generation';
    }
    rows.set(storageKey, record);
  };

  const run = async (kind: Kind, how: typeof damages[number], returned: boolean, earlierDescription = false) => {
    world = new DeviceWorld();
    const ref: ResourceRef = { collection: kind.collection, id: 'doc' };
    const seed = initial[kind.collection];
    const first = (seed.templates as DocumentData[])?.[0];
    await world.seed(ref, how === sibling ? { ...seed, templates: [first, { ...first, id: 'second', title: 'Title two' }] } : seed);
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const identity = editorIdentity('phone', ref, 'default', 'draft');
    const open = () => phone.run(() => phone.engine.openEditor(ref, identity, { autoSaveOnResume: true }));
    const typed = async (editor: ManagedEditor) => phone.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit(kind.set(shown.draft!, kind.mine), shown, stamp(kind, phone));
    });
    let editor = await open();
    phone.goOffline();
    if (earlierDescription) await phone.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft!, description: 'Already requested' }, shown,
        { field: 'description', time: phone.clock.capture('owner') ?? null });
      await editor.save();
    });
    await typed(editor);
    if (how === sibling) await phone.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit(row('templates', 'title', 'second').set(shown.draft!, 'Second edit'), shown,
        { field: 'group-block-title', rowId: 'second', time: phone.clock.capture('owner') ?? null });
    });
    if (earlierDescription) expect(Object.keys(editor.getState().checkpoint.pending)).toHaveLength(1);
    await world.advance(1000);
    await phone.run(() => editor.close({ flush: false }));
    damage(phone, identity, kind.draft, how);
    await phone.reload(); phone.goOffline();
    editor = await open();
    // The other device, later and on purpose, brings the field back to its opening value.
    const other = await laptop.open(ref);
    await world.advance(60_000);
    if (returned) await laptop.run(async () => {
      const shown = other.getState().checkpoint;
      await other.edit(kind.set(shown.draft!, kind.other ?? 'Elsewhere'), shown, stamp(kind, laptop));
      await other.save();
    });
    await world.advance(60_000);
    if (returned) await laptop.run(async () => {
      const shown = other.getState().checkpoint;
      await other.edit(kind.set(shown.draft!, kind.read(initial[kind.collection])), shown, stamp(kind, laptop));
      await other.save();
    });
    await world.settle();
    await world.advance(60_000);
    const requests = earlierDescription ? jest.spyOn(phone.transport, 'send') : undefined;
    await phone.goOnline();
    await phone.run(async () => { if (describeSync(editor.getState(), editor.getObservation(), editor.getDelivery()).canSave) await editor.save(); });
    await world.settle();
    const saved = kind.read((await world.snapshot(ref)).value!);
    takeDroppedProof(...droppedProof().filter(field => field === kind.draft));
    const status = describeSync(editor.getState(), editor.getObservation(), editor.getDelivery());
    if (!returned) {
      expect(saved).toEqual(kind.mine);
      if (how === sibling) expect(((await world.snapshot(ref)).value!.templates as DocumentData[])[1].title).toBe('Second edit');
      expect(status.phase).toBe('saved');
      return;
    }
    if (requests) {
      expect((await world.snapshot(ref)).value?.description).toBe('Already requested');
      expect(requests.mock.calls).toHaveLength(1);
    }
    expect(saved).toEqual(kind.read(initial[kind.collection]));
    if (!how.startsWith('control')) {
      expect(status).toMatchObject({ phase: 'conflict', canKeepLocal: true, canAcceptRemote: true });
      expect(kind.read(editor.getState().checkpoint.draft!)).toEqual(kind.mine);
      expect(editor.getState().checkpoint.conflicts.length).toBeGreaterThan(0);
    }
  };
  it.each([damages[1], emptied, sibling] as const)('pending group description still protects a later row when %s', how =>
    run(kinds.find(kind => kind.stamp === 'group-block-title')!, how, true, true));

  const cases = kinds.flatMap(kind => damages.filter(how => how === sibling ? kind.stamp === 'group-block-title' : how !== emptied || kind.rowId)
    .map(how => ({ kind, how, title: `${kind.name}: ${how}` })));
  it.each(cases)('$title', ({ kind, how }) => run(kind, how, true));
  it.each(cases.filter(({ how }) => how !== damages[0]))('server still at the opening: $title', ({ kind, how }) => run(kind, how, false));
});
