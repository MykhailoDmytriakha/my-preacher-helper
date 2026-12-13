/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';

import { captureCouncilTopicPlacement } from '@/data-engine/councilTopicPlacement';
import { captureGroupStepPlacement } from '@/data-engine/groupStepPlacement';
import { captureOutlinePointPlacement } from '@/data-engine/outlinePointPlacement';

import type { ManagedEditor } from '@/data-engine/engine';
import type { DocumentData, EditorCommitAction } from '@/data-engine/types';
import type { SermonOutline } from '@/models/models';

// A move and text may be captured together before an earlier save has returned.
// Each edit must stay in the draft until it reaches the server.
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: 'owner', createdAt: day, updatedAt: day };
const ids = [...'abc'];
type Rows = DocumentData[];
interface List {
  name: string; collection: string; opening: DocumentData; titleField: string; wordsField: string;
  rows(document: DocumentData): Rows;
  put(document: DocumentData, rows: Rows): DocumentData;
  move(before: DocumentData, after: DocumentData, id: string, generation: string | null, revision: number): EditorCommitAction;
}
function outline(name: string, collection: string, root: 'outline' | 'structure', opening: DocumentData, titleField: string): List {
  const at = (document: DocumentData) => document[root] as unknown as SermonOutline;
  return { name, collection, titleField, wordsField: 'text',
    opening: { ...opening, [root]: { introduction: [], main: ids.map(id => ({ id, text: id })), conclusion: [] } },
    rows: document => at(document).main as unknown as Rows,
    put: (document, rows) => ({ ...document, [root]: { ...(document[root] as DocumentData), main: rows } }),
    move: (before, after, id, generation, revision) => ({ kind: 'outline-point-placement',
      move: captureOutlinePointPlacement(at(before), at(after), id, generation, revision, null)! }) };
}
const lists: List[] = [
  outline('sermon plan', 'sermons', 'outline', { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [] }, 'title'),
  outline('plan template', 'planTemplates', 'structure', { ...common, name: 'Template' }, 'name'),
  { name: 'group steps', collection: 'groups', titleField: 'title', wordsField: 'instanceTitle',
    opening: { ...common, title: 'Group', status: 'draft',
      templates: ids.map(id => ({ id: `block-${id}`, type: 'topic', title: id, status: 'draft', content: '', createdAt: day, updatedAt: day })),
      flow: ids.map((id, index) => ({ id, templateId: `block-${id}`, order: index + 1, instanceTitle: id })) },
    rows: document => document.flow as Rows, put: (document, rows) => ({ ...document, flow: rows.map((row, index) => ({ ...row, order: index + 1 })) }),
    move: (before, after, id, generation, revision) => ({ kind: 'group-flow-step-placement',
      move: captureGroupStepPlacement(before.flow, after.flow, id, generation, revision, null)! }) },
  { name: 'council sections', collection: 'councils', titleField: 'title', wordsField: 'title',
    opening: { ...common, title: 'Council', status: 'preparing', date: day,
      topics: ids.map(id => ({ id, title: id, kind: 'decision', questions: [], options: [] })) },
    rows: document => document.topics as Rows, put: (document, rows) => ({ ...document, topics: rows }),
    move: (before, after, id, generation, revision) => ({ kind: 'council-topic-placement',
      move: captureCouncilTopicPlacement(before.topics, after.topics, id, generation, revision, null)! }) },
  { name: 'service order steps', collection: 'serviceOrders', titleField: 'title', wordsField: 'text',
    opening: { ...common, title: 'Order', rank: 1, steps: ids.map(id => ({ id, text: id, title: id, type: 'custom', subPoints: [] })) },
    rows: document => document.steps as Rows, put: (document, rows) => ({ ...document, steps: rows }),
    move: (before, after, id, generation, revision) => {
      const shown = (before.steps as Rows).map(row => row.id as string), next = (after.steps as Rows).map(row => row.id as string);
      const at = next.indexOf(id);
      return { kind: 'service-order-step-placement', move: { generation: generation ?? 'g', shownIds: shown, placement: { stepId: id,
        opening: { previous: shown[shown.indexOf(id) - 1] ?? null, next: shown[shown.indexOf(id) + 1] ?? null },
        destination: { previous: next[at - 1] ?? null, next: next[at + 1] ?? null }, observedRevision: revision, time: null } } };
    } },
];

const PREDECESSOR = 'Predecessor title';
const TYPED = 'Words typed with the move';
const ROW_WORDS = 'Words of another row';

describe('words captured with a move that waits for an unanswered earlier save', () => {
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });
  const ref = (list: List) => ({ collection: list.collection, id: 'doc' });
  const order = (list: List, document: DocumentData | null) => list.rows(document!).map(row => row.id).join('');

  const move = (device: WorldDevice, editor: ManagedEditor, list: List, edit: (document: DocumentData) => DocumentData) => device.run(async () => {
    const { confirmed, draft } = editor.getState().checkpoint;
    const rows = list.rows(draft!), others = rows.filter(row => row.id !== 'a');
    const moved = list.put(draft!, [...others.slice(0, 1), rows.find(row => row.id === 'a')!, ...others.slice(1)]);
    const after = edit(moved);
    await editor.commit(() => after, list.move(draft!, moved, 'a', confirmed.metadata?.generation ?? null, confirmed.metadata?.revision ?? 0));
  });
  const withRowWords = (list: List, document: DocumentData) =>
    list.put(document, list.rows(document).map(row => row.id === 'c' ? { ...row, [list.wordsField]: ROW_WORDS } : row));

  const cases = lists.flatMap(list => ['alone', 'queued', 'restored neighbour'].map(mode => ({ ...list, mode })));
  it.each(cases)('$name keeps the title and the other row ($mode)', async ({ mode, ...list }) => {
    world = new DeviceWorld();
    await world.seed(ref(list), list.opening);
    const mac = await world.device('mac');
    const editor = await mac.open(ref(list));
    mac.goOffline();
    if (mode !== 'alone') {
      await mac.save(ref(list), document => ({ ...document, [list.titleField]: PREDECESSOR }));
      await world.advance(1500);
    }
    await move(mac, editor, list, document => ({ ...withRowWords(list, document), [list.titleField]: TYPED }));
    const neighbour = mode === 'restored neighbour';
    if (neighbour) {
      const phone = await world.device('phone');
      await phone.open(ref(list));
      const row = list.rows(list.opening).find(candidate => candidate.id === 'b')!;
      await phone.save(ref(list), document => list.put(document, list.rows(document).filter(candidate => candidate.id !== 'b')));
      await phone.save(ref(list), document => list.put(document, [list.rows(document)[0], row, ...list.rows(document).slice(1)]));
    }
    await mac.goOnline();
    await world.settle();
    await mac.refresh(ref(list));
    const server = (await world.snapshot(ref(list))).value!;
    const checkpoint = editor.getState().checkpoint;
    const questions = await world.questions();
    const rowOf = (document: DocumentData) => list.rows(document).find(row => row.id === 'c')![list.wordsField];
    expect(checkpoint.draft?.[list.titleField]).toBe(TYPED);
    expect(rowOf(checkpoint.draft!)).toBe(ROW_WORDS);
    if (!checkpoint.dirty) {
      expect(server[list.titleField]).toBe(TYPED);
      expect(rowOf(server)).toBe(ROW_WORDS);
    }
    if (!neighbour || ['sermons', 'serviceOrders'].includes(list.collection)) {
      expect(questions).toEqual([]);
      expect(order(list, server)).toBe('bac');
    }
    if (!questions.length) {
      await mac.save(ref(list));
      const saved = (await world.snapshot(ref(list))).value!;
      expect(saved[list.titleField]).toBe(TYPED);
      expect(rowOf(saved)).toBe(ROW_WORDS);
      expect(order(list, saved)).toBe('bac');
      expect(editor.getState().checkpoint.dirty).toBe(false);
      expect(await world.questions()).toEqual([]);
    } else {
      expect(checkpoint.dirty).toBe(true);
    }
  });
});
