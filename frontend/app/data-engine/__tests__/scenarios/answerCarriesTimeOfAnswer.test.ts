/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * THE COMPARED FIELD GOES AS LATE AS THE ANSWER. «Keep mine» about a field that the other device changed too sends the person's words with the time of
 * the answer and the version the answer was given about (`stageReviewedGroupField`), like the whole draft (`chosenOver`). A later edit of the other
 * device then wins without a question, and the version the person saw never wins over the person's own words, whatever its time.
 */
const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };

type ManagedEditor = Awaited<ReturnType<WorldDevice['open']>>;

interface Subject {
  name: string;
  ref: ResourceRef;
  opening: DocumentData;
  setPrimary: (doc: DocumentData, v: string) => DocumentData;
  getPrimary: (doc: DocumentData) => string;
  primaryStamp: (t: { earliestMs: number; latestMs: number } | null) => unknown;
  setNeighbour: (doc: DocumentData, v: string) => DocumentData;
  getNeighbour: (doc: DocumentData) => string;
  neighbourStamp: (t: { earliestMs: number; latestMs: number } | null) => unknown;
}

const subjects: Subject[] = [
  {
    name: 'group (title + block.title)',
    ref: { collection: 'groups', id: 'g1' },
    opening: {
      ...base, title: 'G0', description: 'D0', status: 'draft', meetingDates: [],
      templates: [{ id: 'block', type: 'topic', title: 'B0', status: 'draft', content: 'K0', createdAt: day, updatedAt: day }],
      flow: [{ id: 'step', templateId: 'block', order: 1, durationMin: 5 }],
    },
    setPrimary: (doc, v) => ({ ...doc, title: v }),
    getPrimary: doc => String(doc.title),
    primaryStamp: time => ({ field: 'title', time }),
    setNeighbour: (doc, v) => ({ ...doc, templates: (doc.templates as DocumentData[]).map(b => b.id === 'block' ? { ...b, title: v } : b) }),
    getNeighbour: doc => String((doc.templates as DocumentData[])[0].title),
    neighbourStamp: time => ({ field: 'group-block-title', rowId: 'block', time }),
  },
  {
    name: 'group (title + description)',
    ref: { collection: 'groups', id: 'g2' },
    opening: {
      ...base, title: 'G0', description: 'D0', status: 'draft', meetingDates: [],
      templates: [{ id: 'block', type: 'topic', title: 'B0', status: 'draft', content: 'K0', createdAt: day, updatedAt: day }],
      flow: [{ id: 'step', templateId: 'block', order: 1, durationMin: 5 }],
    },
    setPrimary: (doc, v) => ({ ...doc, title: v }),
    getPrimary: doc => String(doc.title),
    primaryStamp: time => ({ field: 'title', time }),
    setNeighbour: (doc, v) => ({ ...doc, description: v }),
    getNeighbour: doc => String(doc.description),
    neighbourStamp: time => ({ field: 'description', time }),
  },
  {
    name: 'council (title + topic.title)',
    ref: { collection: 'councils', id: 'c1' },
    opening: {
      ...base, title: 'C0', status: 'preparing', date: day,
      topics: [{ id: 'topic', title: 'S0', kind: 'decision', summary: 'Sum0', questions: [], options: [] }],
    },
    setPrimary: (doc, v) => ({ ...doc, title: v }),
    getPrimary: doc => String(doc.title),
    primaryStamp: time => ({ field: 'title', time }),
    setNeighbour: (doc, v) => ({ ...doc, topics: (doc.topics as DocumentData[]).map(t => t.id === 'topic' ? { ...t, title: v } : t) }),
    getNeighbour: doc => String((doc.topics as DocumentData[])[0].title),
    neighbourStamp: time => ({ field: 'council-topic-title', rowId: 'topic', time }),
  },
  {
    name: 'studyNote (title + content)',
    ref: { collection: 'studyNotes', id: 'n1' },
    opening: { ...base, title: 'N0', content: 'Body0', tags: [], scriptureRefs: [], isDraft: false },
    setPrimary: (doc, v) => ({ ...doc, title: v }),
    getPrimary: doc => String(doc.title),
    primaryStamp: time => ({ field: 'title', time }),
    setNeighbour: (doc, v) => ({ ...doc, content: v }),
    getNeighbour: doc => String(doc.content),
    neighbourStamp: time => ({ field: 'content', time }),
  },
];

describe('the answer to a compared field carries the time of the answer', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); });

  const at = (offsetMs: number) => ({ earliestMs: world.now - 600_000 + offsetMs, latestMs: world.now - 600_000 + offsetMs + 1 });

  async function editField(device: WorldDevice, editor: ManagedEditor, fn: (doc: DocumentData) => DocumentData, stamp: unknown, save: boolean) {
    await device.run(async () => {
      const cp = editor.getState().checkpoint;
      await editor.edit(fn(JSON.parse(JSON.stringify(cp.draft))), cp, stamp as never);
      if (save) await editor.save();
    });
    await world.settle();
  }

  it.each(subjects)('a later edit of the other device wins over the answer without a question ($name)', async subject => {
    world = new DeviceWorld();
    await world.seed(subject.ref, subject.opening);
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(subject.ref), other = await phone.open(subject.ref);

    laptop.goOffline();
    await editField(laptop, editor, d => subject.setPrimary(d, 'Laptop-Primary'), subject.primaryStamp(null), true);
    await editField(phone, other, d => subject.setPrimary(d, 'Phone-Primary-1'), subject.primaryStamp(null), true);

    await laptop.goOnline();
    await world.settle(); await world.advance(3000);
    expect(editor.getState().checkpoint.conflicts.length).toBeGreaterThan(0);

    // Answer offline with known choiceTime t3 = 30_000.
    laptop.goOffline();
    await laptop.run(() => editor.keepLocal(undefined, editor.getState().checkpoint, at(30_000)));
    await world.settle();
    if (laptop.shown(subject.ref).status.canSave) await laptop.save(subject.ref);
    await world.settle();

    // Phone edits primary later at t4 = 40_000.
    await editField(phone, other, d => subject.setPrimary(d, 'Phone-Primary-2'), subject.primaryStamp(at(40_000)), true);

    await laptop.goOnline();
    await world.settle(); await world.advance(5000);

    const server = (await world.snapshot(subject.ref)).value!;
    expect({
      primary: subject.getPrimary(server),
      questions: await world.questions(),
    }).toEqual({
      primary: 'Phone-Primary-2',
      questions: [],
    });
  });
  // The version the person saw never wins over the person's own words, even when its time is later than the answer's (a clock that runs ahead).
  it.each(subjects)('the version seen by the person does not win over the answer, whatever its time ($name)', async subject => {
    world = new DeviceWorld();
    await world.seed(subject.ref, subject.opening);
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(subject.ref), other = await phone.open(subject.ref);

    laptop.goOffline();
    await editField(laptop, editor, d => subject.setPrimary(d, 'Laptop-Primary'), subject.primaryStamp(null), true);
    await editField(phone, other, d => subject.setPrimary(d, 'Phone-Primary'), subject.primaryStamp(at(50_000)), true);

    await laptop.goOnline();
    await world.settle(); await world.advance(3000);
    laptop.goOffline();
    await laptop.run(() => editor.keepLocal(undefined, editor.getState().checkpoint, at(30_000)));
    await world.settle();
    if (laptop.shown(subject.ref).status.canSave) await laptop.save(subject.ref);
    await laptop.goOnline();
    await world.settle(); await world.advance(5000);

    const server = (await world.snapshot(subject.ref)).value!;
    expect({ primary: subject.getPrimary(server), questions: await world.questions() }).toEqual({ primary: 'Laptop-Primary', questions: [] });
  });
});
