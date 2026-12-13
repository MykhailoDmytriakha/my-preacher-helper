/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { everyField, fieldResource, initial, openField, seedField, writeEdit, type Field, type FieldWrite } from '@test-utils/newDocumentFields';

import { writeField } from '@/data-engine/fieldValues';
import { compatibleQuestionConfirmations, nextHardQuestionListMemberships, planHardQuestionList } from '@/data-engine/hardQuestionListOrder.server';
import { captureSourceNoteChoices, projectSourceNoteChoices } from '@/data-engine/sourceNoteLinkCapture';
import { repeatedWordsPath } from '@/utils/preparationFieldValues';

import type { DocumentData } from '@/data-engine/types';

/**
 * EVERY LIST A PERSON CHANGES ONE ITEM AT A TIME (`itemLists.ts`), in random queues: one person, two devices, the network now here, now gone, other
 * fields edited between. The last action about an item decides whether the list has it. With known times nobody is asked. Where the order cannot be
 * known (no clocks, a document an earlier server wrote without a record of its items, more items at once than the record holds) a question is right, an
 * item lost or brought back in silence is not. Each list plays a few queues here; LISTS_N=60 LISTS_SEED=7 LISTS=<part of a name> plays more.
 */
const row = (document: DocumentData, rows: string, id: string) => (document[rows] as DocumentData[]).find(item => item.id === id)!;
const inRow = (rows: string, id: string, leaf: string) => (document: DocumentData, items: string[]): DocumentData =>
  ({ ...document, [rows]: (document[rows] as DocumentData[]).map(item => item.id === id ? { ...item, [leaf]: items } : item) });
const inDocument = (leaf: string) => (document: DocumentData, items: string[]): DocumentData => ({ ...document, [leaf]: items });
type ItemList = { name: string; pool: string[]; read?: (document: DocumentData) => unknown; set: (document: DocumentData, items: string[]) => DocumentData;
  write?: (edit: FieldWrite, items: string[]) => Promise<void> };
const places = ['John 1:1', 'John 1:2', 'John 1:3'], tags = ['kept', 'grace', 'hope'], notes = ['kept', 'linked'];
const lists: ItemList[] = [
  { name: 'the repeated words', pool: ['grace', 'peace', 'word 0'], set: (document, items) => writeField(document, [...repeatedWordsPath], { exists: true, value: items }) },
  { name: 'the key fragments of a thought', pool: ['a', 'b', 'Words 0'], set: inRow('thoughts', 'card', 'keyFragments') },
  { name: 'a tag of a thought', pool: tags, set: inRow('thoughts', 'card', 'tags') },
  { name: 'a tag of a note', pool: tags, set: inDocument('tags') },
  { name: 'a tag of a prayer', pool: tags, set: inDocument('tags') },
  { name: 'the Scripture of a service step', pool: places, read: document => row(document, 'steps', 'step').scriptureRefs, set: inRow('steps', 'step', 'scriptureRefs') },
  { name: 'a linked note of a sermon', pool: notes, set: inDocument('sourceNoteIds'), write: async ({ editor, draft, time }, items) => {
    const linked = draft.sourceNoteIds as string[] ?? [];
    const selection = captureSourceNoteChoices(editor.getSourceNoteLinkOpening!(), items, notes.filter(id => items.includes(id) !== linked.includes(id)), time);
    await editor.commit(current => projectSourceNoteChoices(current!, selection.action.changes), { kind: 'sermon-source-note-links', selection });
  } },
  { name: 'the Scripture of a question', pool: places, set: inDocument('scriptureRefs') },
  { name: 'another wording of a question', pool: ['Kept', 'b', 'c'], set: inDocument('alternates') },
  { name: 'what a question rests on', pool: ['basis', 'basis-b'], set: inDocument('basisIds') },
  // A basis keeps at least one place, so the one it has stays out of the game.
  { name: 'the Scripture of a basis', pool: ['John 1:2', 'John 1:3', 'John 1:4'], set: inRow('bases', 'basis', 'scriptureRefs') },
];

type Device = 'mac' | 'phone';
type Step = { device: Device } & ({ item: string } | { online: boolean } | { beside: string } | { many: string[] }) | { forgets: true };

async function play(list: ItemList, steps: readonly Step[], clocks: boolean, beside?: DocumentData, oldPage = false) {
  const field = everyField.find(({ name }) => name === list.name)!, ref = fieldResource(field), world = new DeviceWorld(), log: string[] = [];
  const items = (document: DocumentData | null): string[] => [...(list.read ?? field.read)(document!) as string[] ?? []];
  try {
    await seedField(world, field);
    const path = `${ref.collection}/${ref.id}`;
    if (beside) world.server.documents.set(path, { ...world.server.documents.get(path)!, ...beside });
    const devices = { mac: await world.device('mac'), phone: await world.device('phone') };
    const editors = { mac: await openField(world, devices.mac, field), phone: await openField(world, devices.phone, field) };
    if (!clocks) for (const device of Object.values(devices)) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
    // An older page does not say which Save an edit follows: its commands arrive without `predecessorOperationId`.
    if (oldPage) for (const device of Object.values(devices)) {
      const send = device.transport.send.bind(device.transport);
      jest.spyOn(device.transport, 'send').mockImplementation((command, ...rest) => {
        const older = JSON.parse(JSON.stringify(command)) as typeof command & { hardQuestionFieldActions?: Record<string, Record<string, unknown>> };
        if (older.hardQuestionFieldActions) for (const action of Object.values(older.hardQuestionFieldActions)) delete action.predecessorOperationId;
        return send(older, ...rest);
      });
    }
    const last = new Map(items(field.opening ?? initial[field.collection]).map(item => [item, true]));
    for (const step of steps) {
      if ('forgets' in step) {
        log.push('the document is as an earlier server left it');
        const stored = world.server.documents.get(path)!, { generation, revision, operationId, deleted, protocol } = stored._dataEngine as DocumentData;
        world.server.documents.set(path, { ...stored, _dataEngine: { generation, revision, operationId, deleted, protocol } });
        continue;
      }
      const device = devices[step.device], editor = editors[step.device];
      if ('online' in step) {
        log.push(`${step.device} ${step.online ? 'online' : 'offline'}`);
        if (step.online) await device.goOnline(); else device.goOffline();
        await world.settle();
        continue;
      }
      if ('beside' in step) {
        log.push(`${step.device} edits another field`);
        await device.run(() => editor.commit(current => ({ ...current!, [ref.collection === 'sermons' ? 'verse' : 'title']: step.beside }),
          { kind: 'document-metadata', time: device.clock.capture('owner') ?? null }));
      } else {
        const shown = items(device.shown(ref).draft), { write } = list, chosen = 'many' in step ? step.many.filter(item => !shown.includes(item)) : [step.item];
        const has = shown.includes(chosen[0]), next = has ? shown.filter(item => item !== chosen[0]) : [...shown, ...chosen];
        if (!chosen.length) continue;
        log.push(`${step.device} ${has ? 'takes out' : 'puts in'} ${chosen.slice(0, 2)}${chosen.length > 2 ? ` and ${chosen.length - 2} more` : ''}`);
        for (const item of chosen) last.set(item, !has);
        const edited: Field = { ...field, at: () => document => list.set(document, next), ...(write && { write: edit => write(edit, next) }) };
        await writeEdit(device, editor, edited, 0);
      }
      await world.settle();
      await world.advance(65_000);
    }
    for (const device of Object.values(devices)) { await device.goOnline(); await world.settle(); }
    for (const device of Object.values(devices)) { await device.refresh(ref); await world.settle(); }
    const stored = items((await world.snapshot(ref)).value).sort(), expected = [...last].flatMap(([item, there]) => there ? [item] : []).sort();
    const shown = Object.values(devices).map(device => items(device.shown(ref).draft).sort());
    return { log, stored, expected, shown, questions: (await world.questions()).length, proofs: Object.keys(world.server.documents.get(path)!._dataEngine as DocumentData) };
  } catch (error) {
    // Typing on while a question stands open waits for its answer.
    if ((error as { code?: string }).code !== 'resolve-version-first') throw error;
    return { log, stored: [], expected: [], shown: [], questions: 1, proofs: [] };
  } finally { world.dispose(); jest.restoreAllMocks(); }
}

/** `few`: one item is put in and taken out again and again, so the list is empty in between. `unrecorded`: the server has no record of some of it. */
type Kind = 'ordinary' | 'few' | 'unrecorded' | 'many';
function* queues(pool: readonly string[], count: number, kind: Kind): Generator<Step[]> {
  let seed = Number(process.env.LISTS_SEED ?? 5) + kind.length * 1000;
  const random = (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % below; };
  const items = kind === 'few' ? pool.slice(0, 1) : pool;
  for (let made = 0; made < count; made += 1) {
    const online = { mac: false, phone: random(2) === 0 };
    const steps: Step[] = [...(random(2) ? [{ device: 'mac', beside: `John ${made + 1}:30` } as const] : []), { device: 'mac', online: false },
      ...(online.phone ? [] : [{ device: 'phone', online: false } as const])];
    for (let length = 4 + random(4); length > 0; length -= 1) {
      const device: Device = random(2) ? 'mac' : 'phone', step = random(8);
      if (step === 0) steps.push({ device, online: online[device] = !online[device] });
      else if (step === 1) steps.push({ device: 'phone', beside: `John ${made + 1}:${length}` });
      else if (step === 2 && kind === 'unrecorded') steps.push({ forgets: true });
      else if (step === 2 && kind === 'many') steps.push({ device, many: [...Array.from({ length: 66 }, (_, index) => `${items.at(-1)}${index}`), items[0]] });
      else steps.push({ device, item: items[random(items.length)] });
    }
    yield steps;
  }
}

const chosen = lists.filter(({ name }) => name.includes(process.env.LISTS ?? ''));
const kinds: Kind[] = ['ordinary', 'few', 'unrecorded', 'many'];
// A linked note is another document, linked one at a time.
it.each(chosen.flatMap(list => kinds.filter(kind => kind !== 'many' || list.name !== 'a linked note of a sermon').map(kind => [list.name, kind, list] as const)))('%s: %s queues', async (name, kind, list) => {
  for (const steps of queues(list.pool, Number(process.env.LISTS_N ?? 1), kind)) {
    for (const clocks of [true, false]) {
      const { log, stored, expected, shown, questions } = await play(list, steps, clocks);
      if (clocks && (kind === 'ordinary' || kind === 'few')) expect({ log, questions }).toEqual({ log, questions: 0 });
      // Nobody is asked about a fragment: one of an unknown order stays.
      if (!questions) expect({ log, clocks, stored, shown }).toEqual({ log, clocks, shown: [stored, stored],
        stored: name === 'the key fragments of a thought' ? expect.arrayContaining(expected) : expected });
    }
  }
}, 900_000);

/** The queues an independent reviewer broke the lists with. `item` stands in each list at first. */
const named = (name: string) => lists.find(list => list.name === name)!;
const typedLines = ['the repeated words', 'the Scripture of a service step'], recorded: [string, string, string][] = [...typedLines, 'the key fragments of a thought', 'the Scripture of a basis']
  .map(name => [name, name.includes('Scripture') ? 'John 1:1' : name === 'the repeated words' ? 'word 0' : 'Words 0', name.includes('Scripture') ? 'John 1:9' : 'new']);
const putBackEarly = (item: string): Step[] => [{ device: 'mac', online: false }, { device: 'mac', item }, { device: 'mac', item }, { device: 'phone', item }, { device: 'phone', beside: 'John 3:1' }];

it.each(recorded.filter(([name]) => name !== 'the Scripture of a basis'))('%s: an item put back earlier does not return to a list emptied later', async (name, item, other) => {
  // A list with nothing in it at first gets its one item before the network goes.
  const steps: Step[] = name !== 'the Scripture of a service step' ? [{ device: 'mac', item: other }, ...putBackEarly(other)] : putBackEarly(item);
  const { log, stored, shown, questions } = await play(named(name), steps, true);
  expect({ log, stored, shown, questions }).toEqual({ log, stored: [], shown: [[], []], questions: 0 });
});

it.each(recorded)('%s: an earlier action does not win in silence over a document without a record', async (name, _item, other) => {
  const { log, stored, questions } = await play(named(name), [{ device: 'mac', item: other }, ...putBackEarly(other), { forgets: true }], true);
  // Nobody is asked about a fragment: it stays, where a line and a basis ask.
  expect({ log, stored, asked: questions > 0 }).toEqual({ log, stored: expect.any(Array), asked: name !== 'the key fragments of a thought' });
  if (questions) expect(stored).not.toContain(other);
});

it.each(recorded)('%s: an item of a record that cannot hold them all is not taken out in silence', async (name, _item, other) => {
  const many = [...Array.from({ length: 70 }, (_, index) => `${other}${index}`), other];
  const { log, stored } = await play(named(name), [{ device: 'mac', online: false }, { device: 'mac', item: other }, { device: 'mac', item: other }, { device: 'phone', many }], true);
  expect({ log, stored }).toEqual({ log, stored: expect.arrayContaining(many) });
});

// One device, one sitting without a network, more items in its first Save than the record holds: what it does next is no news to itself.
it.each(recorded.flatMap(entry => [[entry[0], entry[2], true], [entry[0], entry[2], false]] as const))(
  '%s: a long Save of one person does not dispute his next one (%s, known clock: %s)', async (name, other, clocks) => {
    const many = Array.from({ length: 70 }, (_, index) => `${other}${index}`);
    const { log, stored, expected, questions } = await play(named(name), [{ device: 'mac', online: false }, { device: 'mac', many }, { device: 'mac', item: other }, { device: 'mac', item: many[69] },
      { device: 'mac', item: many[0] }], clocks);
    expect({ log, stored, questions }).toEqual({ log, stored: expected, questions: 0 });
    expect(stored).toEqual(expect.not.arrayContaining([many[69]]));
    expect(stored).not.toContain(many[0]);
  });

// The server before this one kept a record only for a line of one place. A step with two places beside it must not make the whole order look unknown.
it('the Scripture of a service step: a step whose line is on record keeps it when the order is first written with the record of items', async () => {
  const world = new DeviceWorld(), ref = { collection: 'serviceOrders', id: 'order' }, path = 'serviceOrders/order';
  const step = (id: string, ...scriptureRefs: string[]) => ({ id, title: id, body: id, scriptureRefs });
  try {
    await world.seed(ref, { userId: 'owner', createdAt: '2026-11-12T12:00:00.000Z', updatedAt: '2026-11-12T12:00:00.000Z', title: 'Order', rank: 1000, steps: [step('one', 'John 1:1'), step('two', 'Rom 1:1', 'Rom 1:2')] });
    const mac = await world.device('mac'), phone = await world.device('phone'), editor = await mac.open(ref), other = await phone.open(ref);
    const retitle = async (title: string) => { await phone.run(() => other.commit(current => ({ ...current!, title }))); await world.settle(); };
    mac.goOffline();
    await retitle('Second'); await retitle('Third');
    const stored = world.server.documents.get(path)!, { authoredLists: _lists, authoredListsSince: _since, ...earlier } = stored._dataEngine as DocumentData;
    world.server.documents.set(path, { ...stored, _dataEngine: earlier });
    await phone.refresh(ref);
    await retitle('Fourth');
    const { generation, revision: observedRevision } = editor.getState().checkpoint.confirmed.metadata!, before = ['John 1:1'], after = ['John 1:1', 'John 1:2'];
    await mac.run(() => editor.commit(current => ({ ...current!, steps: (current!.steps as DocumentData[]).map(item => item.id === 'one' ? { ...item, scriptureRefs: after } : item) }),
      { kind: 'service-order-step-scripture', scripture: { rowId: 'one', before, after, generation, observedRevision, time: { earliestMs: world.now - 1000, latestMs: world.now - 999 } } }));
    await mac.goOnline();
    await world.settle(); await world.advance(5000);
    expect({ questions: (await world.questions()).length, places: row((await world.snapshot(ref)).value!, 'steps', 'one').scriptureRefs }).toEqual({ questions: 0, places: after });
  } finally { world.dispose(); }
});

// One person, one device, no network and no clock: what he did to an item and then undid is no question to him.
it.each(lists.flatMap(list => [[list.name, true], [list.name, false]] as const))('%s: nobody is asked about his own edits in turn, known clock: %s', async (name, clocks) => {
  const [first, second] = named(name).pool.slice(-2);
  const { log, stored, expected, questions } = await play(named(name), [{ device: 'mac', online: false }, ...[first, second, first, first].map(item => ({ device: 'mac', item } as const))], clocks);
  expect({ log, stored, questions }).toEqual({ log, stored: expected, questions: 0 });
});

// A page from before the fix sends no `predecessorOperationId`: its commands are judged as they always were, and nothing breaks.
const questionLists = lists.filter(({ name }) => /of a question|question rests/.test(name));
it.each(questionLists.map(list => [list.name] as const))('%s: a command from an older page, without the Save it follows, is judged as before and is stored whole', async name => {
  const [first, second] = named(name).pool.slice(-2);
  const { stored, expected, questions } = await play(named(name), [{ device: 'mac', online: false }, ...[first, second, first, first].map(item => ({ device: 'mac', item } as const))], false, undefined, true);
  expect({ stored, questions }).toEqual({ stored: expected, questions: 1 });
});

const bulk = 'x'.repeat(983_500);
const beside: Record<string, DocumentData> = { 'the repeated words': { planText: { bulk } }, 'the Scripture of a basis': { intro: bulk } };
it.each(recorded.filter(([name]) => name in beside))('%s: a document without room for the record is still saved, and an earlier action does not win in silence', async (name, _item, other) => {
  const { log, stored, questions, proofs } = await play(named(name), [{ device: 'mac', item: other }, ...putBackEarly(other)], true, beside[name]);
  expect(proofs.filter(key => key.endsWith('Since'))).toEqual([]);
  expect({ log, right: questions > 0 || !stored.includes(other) }).toEqual({ log, right: true });
  expect(log).toHaveLength(6);
}, 60_000);

it.each(typedLines)('%s: a word typed twice is the same word', async name => {
  const list = named(name), item = name === 'the repeated words' ? 'grace' : 'John 1:1', twice: ItemList = { ...list, set: (document, items) => list.set(document, items.flatMap(word => word === 'again' ? [item] : [word])) };
  const { stored, questions } = await play(twice, [...(name === 'the repeated words' ? [{ device: 'mac', item } as const] : []), { device: 'mac', online: false }, { device: 'mac', item: 'again' },
    { device: 'phone', item: 'John 1:7' }], true);
  expect({ stored, questions }).toEqual({ stored: [item, 'John 1:7'].sort(), questions: 0 });
});

it.each(typedLines)('%s: a line put in another order keeps what the other device added', async name => {
  const list = named(name), order: ItemList = { ...list, set: (document, items) => list.set(document, items.includes('turned') ? items.filter(item => item !== 'turned').reverse() : items) };
  const { stored, questions } = await play(order, [{ device: 'mac', item: 'John 1:5' }, { device: 'mac', item: 'John 1:6' }, { device: 'mac', online: false }, { device: 'mac', item: 'turned' },
    { device: 'phone', item: 'John 1:7' }], true);
  expect({ stored, questions }).toEqual({ stored: [...(name === 'the repeated words' ? [] : ['John 1:1']), 'John 1:5', 'John 1:6', 'John 1:7'], questions: 0 });
});

it('an item a person confirmed on an earlier copy is not known to be the last action about it', () => {
  const time = { earliestMs: 10, latestMs: 20 }, full = { memberships: { floor: 2, changes: [] } };
  expect(compatibleQuestionConfirmations(['Words'], { observedRevision: 1, time }, full, 2)).toEqual([]);
  expect(compatibleQuestionConfirmations(['Words'], { observedRevision: 2, time }, full, 2)).toHaveLength(1);
});

// The answer to the long Save was lost, and the other device put one item in before the next Save came: it pushed one more item of that Save off the record.
it('a long Save still knows its own items after another device pushed one of them off the record, and nothing of the other device', () => {
  const field = (items: string[]) => ({ exists: true as const, value: items }), own = Array.from({ length: 65 }, (_, index) => `own ${index}`);
  const saved = nextHardQuestionListMemberships(undefined, field(['a']), field(['a', ...own]), 2, 1, 'long', { time: null });
  const after = nextHardQuestionListMemberships({ memberships: saved }, field(['a', ...own]), field(['a', ...own, 'phone']), 3, 2, 'phone', { time: null });
  const plan = (item: string, predecessorOperationId: string) => {
    const before = field(['a', ...own, 'phone']);
    return planHardQuestionList({ path: ['list'], before, after: field(before.value.filter(entry => entry !== item)) }, before, { memberships: after }, 3,
      { before, after: before, observedRevision: 1, time: null, predecessorOperationId }, {});
  };
  expect(after!.floor).toBe(2);
  for (const item of [own[63], own[64]]) {
    expect(plan(item, 'long')).toMatchObject({ value: { value: expect.not.arrayContaining([item]) } });
    expect(plan(item, 'somebody else')).toMatchObject({ review: true });
  }
  expect(plan('phone', 'long')).toMatchObject({ review: true });
});
