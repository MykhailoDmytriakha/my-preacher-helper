/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { captureCouncilTopicPlacement } from '@/data-engine/councilTopicPlacement';
import { captureGroupStepPlacement } from '@/data-engine/groupStepPlacement';
import { captureOutlinePointPlacement } from '@/data-engine/outlinePointPlacement';

import type { ActionTime } from '@/data-engine/actionClock';
import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData, EditorCommitAction } from '@/data-engine/types';
import type { SermonOutline } from '@/models/models';

/**
 * ONE PERSON, ONE DEVICE: a document is created without the network and its rows are put into another order. The server
 * numbers those copies only later, so each move named an older version than the one it was made on. Every version in
 * between is this device's own writing: nobody is asked about their own moves, in any list that can be reordered.
 */
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: 'owner', createdAt: day, updatedAt: day };
const ids = [...'abcd'];
type Rows = DocumentData[];
type Version = { generation: string | null; observedRevision: number; time: ActionTime | null };
interface List {
  name: string; collection: string; opening: DocumentData;
  rows(document: DocumentData): Rows;
  put(document: DocumentData, rows: Rows): DocumentData;
  move(before: DocumentData, after: DocumentData, id: string, version: Version): EditorCommitAction;
}
function outline(name: string, collection: string, root: 'outline' | 'structure', opening: DocumentData, boardStoresFirst: boolean): List {
  const at = (document: DocumentData) => document[root] as unknown as SermonOutline;
  return { name, collection, opening: { ...opening, [root]: { introduction: [], main: ids.map(id => ({ id, text: id })), conclusion: [] } },
    rows: document => at(document).main as unknown as Rows,
    put: (document, rows) => ({ ...document, [root]: { ...(document[root] as DocumentData), main: rows } }),
    move: (before, after, id, { generation, observedRevision, time }) => ({ kind: 'outline-point-placement',
      move: captureOutlinePointPlacement(at(before), at(after), id, generation, observedRevision, time)!, ...(boardStoresFirst && { storeBeforeShowing: true }) }) };
}
const lists: List[] = [
  outline('the points of a sermon plan', 'sermons', 'outline', { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [] }, true),
  outline('the points of a plan template', 'planTemplates', 'structure', { ...common, name: 'Template' }, false),
  { name: 'the steps of a group', collection: 'groups', opening: { ...common, title: 'Group', status: 'draft',
    templates: ids.map(id => ({ id: `block-${id}`, type: 'topic', title: id, status: 'draft', content: '', createdAt: day, updatedAt: day })),
    flow: ids.map((id, index) => ({ id, templateId: `block-${id}`, order: index + 1, instanceTitle: id })) },
  rows: document => document.flow as Rows, put: (document, rows) => ({ ...document, flow: rows.map((row, index) => ({ ...row, order: index + 1 })) }),
  move: (before, after, id, { generation, observedRevision, time }) => ({ kind: 'group-flow-step-placement',
    move: captureGroupStepPlacement(before.flow, after.flow, id, generation, observedRevision, time)! }) },
  { name: 'the sections of a council', collection: 'councils', opening: { ...common, title: 'Council', status: 'preparing', date: day,
    topics: ids.map(id => ({ id, title: id, kind: 'decision', questions: [], options: [] })) },
  rows: document => document.topics as Rows, put: (document, rows) => ({ ...document, topics: rows }),
  move: (before, after, id, { generation, observedRevision, time }) => ({ kind: 'council-topic-placement',
    move: captureCouncilTopicPlacement(before.topics, after.topics, id, generation, observedRevision, time)! }) },
];

describe('rows of a new document put into another order without the network', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });
  const ref = ({ collection }: List) => ({ collection, id: 'new-document' });
  const order = (list: List, document: DocumentData | null) => list.rows(document!).map(row => row.id).join('');
  const stored = async (list: List) => order(list, (await world.snapshot(ref(list))).value);

  const place = (device: WorldDevice, editor: ManagedEditor, list: List, id: string, to: number) => device.run(async () => {
    const { confirmed, draft } = editor.getState().checkpoint;
    const rows = list.rows(draft!), others = rows.filter(row => row.id !== id);
    const after = list.put(draft!, [...others.slice(0, to), rows.find(row => row.id === id)!, ...others.slice(to)]);
    await editor.commit(() => after, list.move(draft!, after, id, { generation: confirmed.metadata?.generation ?? null,
      observedRevision: confirmed.metadata?.revision ?? 0, time: device.clock.capture('owner') ?? null }));
  });
  /** a b c d → b c d a → c d b a → a c d b → a d c b */
  const moves: [string, number][] = [['a', 3], ['b', 2], ['a', 0], ['d', 1]];
  async function create(list: List, count: number, { rowsComeLater = false, existing = false } = {}) {
    world = new DeviceWorld();
    if (existing) await world.seed(ref(list), list.opening);
    const mac = await world.device('mac');
    await mac.openList(list.collection);
    const opened = existing ? await mac.open(ref(list)) : undefined;
    mac.goOffline();
    const editor = opened ?? await mac.open(ref(list), true);
    if (rowsComeLater) await mac.save(ref(list), () => list.put(list.opening, []));
    if (!existing) await mac.save(ref(list), () => list.opening);
    for (const [id, to] of moves.slice(0, count)) { await place(mac, editor, list, id, to); await world.advance(1500); }
    return { mac, editor };
  }

  it.each(lists.flatMap(list => [1, 4].flatMap(count => [false, true].map(rowsComeLater => ({ ...list, count, rowsComeLater })))))(
    '$name, $count moves, rows added after the creation: $rowsComeLater: no question', async ({ count, rowsComeLater, ...list }) => {
      const { mac } = await create(list, count, { rowsComeLater });
      await mac.goOnline();
      await world.settle();
      await mac.refresh(ref(list));
      expect(await world.questions()).toEqual([]);
      expect(await stored(list)).toBe(count === 1 ? 'bcda' : 'adcb');
    });

  // The same holds in a document the server knows: the row is added and put in its place before the addition is answered.
  it.each(lists)('$name of an existing document: a row added and moved at once, no question', async list => {
    world = new DeviceWorld();
    const all = list.rows(list.opening);
    await world.seed(ref(list), list.put(list.opening, all.slice(0, 3)));
    const mac = await world.device('mac');
    const editor = await mac.open(ref(list));
    mac.goOffline();
    await mac.save(ref(list), document => list.put(document, [...list.rows(document), all[3]]));
    await place(mac, editor, list, 'd', 0);
    await mac.goOnline();
    await world.settle();
    await mac.refresh(ref(list));
    expect(await world.questions()).toEqual([]);
    expect(await stored(list)).toBe('dabc');
  });

  it.each(lists)('$name, moved again while the creation is being answered: no question', async list => {
    const { mac, editor } = await create(list, 4);
    const send = mac.transport.send.bind(mac.transport);
    let moved: Promise<void> | undefined;
    jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
      const result = await send(command);
      if (!moved) { moved = place(mac, editor, list, 'a', 3); for (let turn = 0; turn < 200; turn += 1) await Promise.resolve(); }
      return result;
    });
    await mac.goOnline();
    await world.settle();
    await moved;
    await world.settle();
    await mac.refresh(ref(list));
    expect(await world.questions()).toEqual([]);
    expect(await stored(list)).toBe('dcba');
  });

  // A document from before the data engine has no versions either, and an older app may still have moved its rows meanwhile.
  it.each(lists.flatMap(list => [false, true].map(reordered => ({ ...list, reordered }))))('$name of a document without versions, reordered by an older app: $reordered', async ({ reordered, ...list }) => {
    world = new DeviceWorld();
    const { collection, id } = ref(list), path = `${collection}/${id}`;
    world.server.documents.set(path, JSON.parse(JSON.stringify(list.opening)));
    const mac = await world.device('mac');
    const editor = await mac.open(ref(list));
    mac.goOffline();
    const named = collection === 'planTemplates' ? 'name' : 'title';
    await mac.save(ref(list), document => ({ ...document, [named]: 'Renamed' }));
    await place(mac, editor, list, 'a', 3);
    if (reordered) {
      const raw = world.server.documents.get(path)! as DocumentData, [a, b, ...rest] = list.rows(raw);
      world.server.documents.set(path, list.put(raw, [b, a, ...rest]));
    }
    await mac.goOnline();
    await world.settle();
    await mac.refresh(ref(list));
    expect(await world.questions()).toEqual(reordered ? [expect.objectContaining({ device: 'mac', kind: 'conflict' })] : []);
    expect(await stored(list)).toBe(reordered ? 'bacd' : 'bcda');
  });

  /** This device made four moves without the network; `delivered` of them arrived before another device moved a row. */
  async function interrupted(list: List, delivered: number, existing: boolean) {
    const { mac } = await create(list, 4, { existing });
    const send = mac.transport.send.bind(mac.transport);
    const answers = existing ? delivered : delivered + 1;
    let sent = 0;
    const network = jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
      if (sent === answers) throw new TypeError('Failed to fetch');
      sent += 1;
      return send(command);
    });
    await mac.goOnline();
    await world.settle();
    mac.goOffline();
    const phone = await world.device('phone');
    await place(phone, await phone.open(ref(list)), list, 'a', delivered === 0 ? 2 : 1);
    await world.settle();
    const chosen = await stored(list);
    network.mockRestore();
    await mac.goOnline();
    await world.settle();
    await mac.refresh(ref(list));
    const result = { chosen, stored: await stored(list), questions: await world.questions() };
    world.dispose();
    return result;
  }
  // Another device's move ends the run of this device's own revisions, and the answer is the one any other document gets.
  it.each(lists.flatMap(list => [0, 1, 2].map(delivered => ({ ...list, delivered }))))(
    '$name, moved on another device after $delivered own moves arrived: the answer of an existing document, or a question where no version is named', async ({ delivered, ...list }) => {
      const created = await interrupted(list, delivered, false), existing = await interrupted(list, delivered, true);
      if (list.collection === 'sermons' && delivered !== 1) {
        // In a document it has seen, a point stays beside the neighbour nobody moved: d was put between a and c, a has left, c stands.
        // A move made before the document existed names no version, so nothing tells which neighbour stood still: it is asked about.
        expect(existing).toEqual({ chosen: delivered ? 'cadb' : 'bcad', stored: 'dcab', questions: [] });
        expect(created.chosen).toBe(existing.chosen);
      } else expect(created).toEqual(existing);
      expect(created.questions).toEqual([expect.objectContaining({ device: 'mac', kind: 'conflict' })]);
      expect(created.stored).toBe(created.chosen);
    });
});
