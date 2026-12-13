/** @jest-environment node */
import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { shownInList } from '@test-utils/newDocumentFields';

import { editedVersion } from '@/data-engine/editedVersion';

import type { ManagedEditor } from '@/data-engine/engine';
import type { ActionTime } from '@/data-engine/actionClock';
import type { DocumentData, Json, ResourceRef } from '@/data-engine/types';

/**
 * ONE PERSON, TWO DEVICES, ONE CHOICE: the Mac keeps several queued edits of one choice that returns to an earlier
 * value; the phone later sets a value EQUAL to one of the Mac's undelivered intermediate values. The later action of the
 * phone must stay on the server, or the person must be asked: an older edit of the Mac never overwrites it in silence.
 * Every row calls the same engine entry point as the screen that changes the field (hook or page named per row).
 *
 * Cell result: right (phone's choice stays) · asked (a question names it) · SILENT (older Mac edit won, no question).
 */
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: 'owner', createdAt: day, updatedAt: day };
const lists = { introduction: [], main: ['card'], conclusion: [], ambiguous: [] };
const point = { id: 'point', text: 'Point', subPoints: [] };

interface Ctx {
  device: WorldDevice; editor: ManagedEditor; value: Json; before: Json;
  time: ActionTime | null; meta: { generation: string; revision: number } | undefined;
}
interface Spec {
  name: string; screen: string; collection: string; initial: DocumentData; values: [Json, Json];
  /** The UI offers no creation without the network. */
  onlineCreationOnly?: boolean;
  read(doc: DocumentData): unknown;
  put(ctx: Ctx): Promise<void>;
}
type Draft = DocumentData;
const ref = (collection: string): ResourceRef => ({ collection, id: 'doc' });
const rows = (doc: Draft, key: string) => doc[key] as DocumentData[];
const mapRows = (doc: Draft, key: string, change: (row: DocumentData) => DocumentData) => ({ ...doc, [key]: rows(doc, key).map(change) });

/** The screen path for a stamped row edit: `useDataDocument.update` -> `editor.edit(next, shown, { field, rowId(s), time })`. */
async function stamped(ctx: Ctx, next: (draft: Draft) => Draft, stamp: Record<string, unknown>) {
  const shown = ctx.editor.getState().checkpoint;
  await ctx.editor.edit(next(shown.draft as Draft), shown, { ...stamp, time: ctx.time } as never);
  await ctx.editor.save();
}

const specs: Spec[] = [
  { name: 'council topic kind', screen: 'useCouncilDataDocument.changeTopicKind', collection: 'councils', values: ['decision', 'info'],
    initial: { ...common, title: 'Council', status: 'preparing', date: day, topics: [{ id: 'topic', title: 'Topic', summary: 'S', kind: 'decision', questions: [], options: [] }] },
    read: doc => rows(doc, 'topics')[0].kind,
    put: ctx => ctx.editor.commit(current => mapRows(current as Draft, 'topics', row => ({ ...row, kind: ctx.value })),
      ctx.meta ? { kind: 'council-topic-kind', topicKind: { rowId: 'topic', before: ctx.before, after: ctx.value, generation: ctx.meta.generation, observedRevision: ctx.meta.revision, time: ctx.time } } as never : undefined) as Promise<void> },
  { name: 'council assembly flag', screen: 'useCouncilDataDocument.setAssembly', collection: 'councils', values: [false, true],
    initial: { ...common, title: 'Council', status: 'preparing', date: day, topics: [{ id: 'topic', title: 'Topic', summary: 'S', kind: 'decision', forAssembly: false, questions: [], options: [] }] },
    read: doc => rows(doc, 'topics')[0].forAssembly ?? false,
    put: ctx => ctx.editor.commit(current => mapRows(current as Draft, 'topics', row => ({ ...row, forAssembly: ctx.value })),
      ctx.meta ? { kind: 'council-assembly', flag: { rowId: 'topic', before: ctx.before, after: ctx.value, generation: ctx.meta.generation, observedRevision: ctx.meta.revision, time: ctx.time } } as never : undefined) as Promise<void> },
  { name: 'council topic outcome', screen: 'useCouncilDataDocument.recordTopicOutcome (update, council-topic-outcome)', collection: 'councils', values: ['Yes', 'No'],
    initial: { ...common, title: 'Council', status: 'preparing', date: day, topics: [{ id: 'topic', title: 'Topic', summary: 'S', kind: 'decision', decision: 'Yes', questions: [], options: [] }] },
    read: doc => rows(doc, 'topics')[0].decision,
    put: ctx => stamped(ctx, d => mapRows(d, 'topics', row => ({ ...row, decision: ctx.value })), { field: 'council-topic-outcome', rowId: 'topic' }) },
  { name: 'group block status', screen: 'useGroupPageEditor.setBlockStatus (update, group-block-status)', collection: 'groups', values: ['draft', 'filled'],
    initial: { ...common, title: 'Group', status: 'draft', flow: [], templates: [{ id: 'block', type: 'topic', title: 'Block', status: 'draft', content: 'Words', createdAt: day, updatedAt: day }] },
    read: doc => rows(doc, 'templates')[0].status,
    put: ctx => stamped(ctx, d => mapRows(d, 'templates', row => ({ ...row, status: ctx.value })), { field: 'group-block-status', rowId: 'block' }) },
  { name: 'group step duration', screen: 'useGroupPageEditor.setStepDuration (update, group-step-duration)', collection: 'groups', values: [5, 15],
    initial: { ...common, title: 'Group', status: 'draft', templates: [{ id: 'block', type: 'topic', title: 'Block', status: 'draft', content: 'Words', createdAt: day, updatedAt: day }],
      flow: [{ id: 'step', templateId: 'block', order: 1, instanceTitle: 'Step', instanceNotes: 'Notes', durationMin: 5 }] },
    read: doc => rows(doc, 'flow')[0].durationMin,
    put: ctx => stamped(ctx, d => mapRows(d, 'flow', row => ({ ...row, durationMin: ctx.value })), { field: 'group-step-duration', rowId: 'step' }) },
  { name: 'thought lock', screen: 'useEngineStructureWriter (update, thought-lock rowIds)', collection: 'sermons', values: [false, true],
    initial: { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', structure: lists, thoughtsBySection: lists,
      thoughts: [{ id: 'card', text: 'Thought', tags: [], date: '2026-12-07', outlinePointId: 'point', isLocked: false }],
      outline: { introduction: [], main: [point], conclusion: [] } },
    read: doc => rows(doc, 'thoughts')[0].isLocked ?? false,
    put: ctx => stamped(ctx, d => mapRows(d, 'thoughts', row => ({ ...row, isLocked: ctx.value })), { field: 'thought-lock', rowIds: ['card'] }) },
  { name: 'service step flag', screen: 'care/orders/[id] setStepFlag -> commit service-order-flag', collection: 'serviceOrders', values: [false, true], onlineCreationOnly: true,
    initial: { ...common, title: 'Order', rank: 1, steps: [{ id: 'step', title: 'Step', flagged: false }] },
    read: doc => rows(doc, 'steps')[0].flagged ?? false,
    put: ctx => ctx.editor.commit(current => mapRows(current as Draft, 'steps', row => ({ ...row, flagged: ctx.value })),
      ctx.meta ? { kind: 'service-order-flag', flag: { rowId: 'step', before: ctx.before, after: ctx.value, generation: ctx.meta.generation, observedRevision: ctx.meta.revision, time: ctx.time } } as never : undefined) as Promise<void> },
  { name: 'plan template name', screen: 'usePlanTemplates.updateTemplate -> commit plan-template-name', collection: 'planTemplates', values: ['Template A', 'Template B'],
    initial: { ...common, name: 'Template A', structure: { introduction: [], main: [point], conclusion: [] } },
    read: doc => doc.name,
    put: async ctx => {
      const seen = await shownInList(ctx.device, ref('planTemplates'), row => row.submittedTitle?.title === ctx.before ? row.submittedTitle : undefined);
      await ctx.editor.commit(current => ({ ...(current as Draft), name: ctx.value }),
        seen && { kind: 'plan-template-name', name: { time: ctx.time, seen: { title: ctx.before as string, ...seen } } });
    } },
  { name: 'tag colour', screen: 'useTags.updateTag -> commit tag-color', collection: 'tags', values: ['#111111', '#222222'],
    initial: { userId: 'owner', name: 'tag', color: '#111111', required: false, createdAt: day },
    read: doc => doc.color,
    put: async ctx => {
      const seen = await shownInList(ctx.device, ref('tags'), row => row.submittedColor?.color === ctx.before ? row.submittedColor : undefined);
      await ctx.editor.commit(current => ({ ...(current as Draft), color: ctx.value }),
        seen && { kind: 'tag-color', color: { time: ctx.time, seen: { color: ctx.before as string, ...seen } } });
    } },
  { name: 'study note type', screen: 'studies/[id] changeType (update, study-note-field type)', collection: 'studyNotes', values: ['note', 'question'],
    initial: { ...common, title: 'Note', content: 'Words', tags: [], scriptureRefs: [], isDraft: false, type: 'note' },
    read: doc => doc.type,
    put: ctx => stamped(ctx, d => ({ ...d, type: ctx.value }), { field: 'type' }) },
  { name: 'prayer status', screen: 'usePrayerRequestsEngine.setStatus -> commit prayer-status', collection: 'prayerRequests', values: ['active', 'not_answered'],
    initial: { ...common, title: 'Prayer', status: 'active', updates: [] },
    read: doc => doc.status,
    put: ctx => ctx.editor.commit(current => ({ ...(current as Draft), status: ctx.value }),
      { kind: 'prayer-status', status: { time: ctx.time, fields: ['status'],
        ...(ctx.meta && { opening: { generation: ctx.meta.generation, revision: ctx.meta.revision, status: ctx.before, answeredAt: { exists: false } } }) } } as never) as Promise<void> },
  { name: 'sermon preparation confirmation', screen: 'useSermonCoreDataDocument.setPreparationConfirmation -> commit sermon-preparation-check', collection: 'sermons', values: [false, true],
    initial: { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [], preparation: { spiritual: { readAndPrayedConfirmed: false } } },
    read: doc => ((doc.preparation as DocumentData).spiritual as DocumentData).readAndPrayedConfirmed ?? false,
    put: ctx => ctx.editor.commit(current => ({ ...(current as Draft), preparation: { spiritual: { readAndPrayedConfirmed: ctx.value } } }),
      { kind: 'sermon-preparation-check', field: 'readAndPrayedConfirmed', time: ctx.time } as never) as Promise<void> },
];

type Cell = { clocks: boolean; created: 'online' | 'offline'; delivered: 'create only' | 'create + first edit' };
const cells: Cell[] = [];
for (const clocks of [true, false]) for (const created of ['online', 'offline'] as const)
  for (const delivered of ['create only', 'create + first edit'] as const) cells.push({ clocks, created, delivered });
const label = (cell: Cell) => `${cell.clocks ? 'clocks' : 'no clocks'} / created ${cell.created} / delivered ${cell.delivered}`;

const summarize = (device: string, command: Record<string, unknown>, result: Record<string, unknown>) => {
  const actionKeys = Object.keys(command).filter(key => /Action|Capture|Flag|Kind/.test(key) && command[key] !== undefined);
  const change = (command.changes as { path: string[]; after: { value?: unknown } }[] | undefined)?.filter(item => item.path[0] !== 'updatedAt')
    .map(item => `${item.path.join('.')}=${JSON.stringify(item.after?.value)}`);
  const timed = actionKeys.map(key => `${key}${JSON.stringify(command[key]).includes('"earliestMs"') ? '(timed)' : '(untimed)'}`);
  return `${device}: ${command.kind} ${String(command.operationId)} dependsOn=${JSON.stringify(command.dependsOn)} ${(change ?? []).join(',')} [${timed.join(' ')}] => ${String(result.kind)}${result.kind === 'conflict' ? ' ' + JSON.stringify((result.conflicts as { path: string[] }[]).map(item => item.path.join('.'))) : ''}`;
};
const results = new Map<string, string>();
const record = (spec: Spec, cell: Cell, verdict: string) => { results.set(`${spec.name} | ${label(cell)}`, verdict); };

describe('an equal value is not the same action', () => {
  let world: DeviceWorld;
  // EQUAL_CHOICE_TABLE=<file> prints one line per cell: field | cell | verdict.
  afterAll(() => {
    const file = process.env.EQUAL_CHOICE_TABLE;
    if (file) require('fs').writeFileSync(file, [...results].map(([cell, verdict]) => `${cell} | ${verdict.split(' | ')[0]}`).join('\n') + '\n');
  });
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });
  const serverValue = async (spec: Spec) => spec.read((await world.snapshot(ref(spec.collection))).value!);
  const put = async (spec: Spec, device: WorldDevice, editor: ManagedEditor, value: Json, clocks: boolean) => device.run(async () => {
    const checkpoint = editor.getState().checkpoint;
    // The screens read `document.version`: the confirmed one or the one the queued creation will make.
    const meta = editedVersion(checkpoint) ?? undefined;
    const time = clocks ? device.clock.capture('owner') ?? null : null;
    await spec.put({ device, editor, value, before: spec.read(checkpoint.draft as Draft) as Json, time, meta });
  });

  async function openMac(spec: Spec, cell: Cell) {
    world = new DeviceWorld();
    const mac = await world.device('mac');
    let editor: ManagedEditor;
    if (cell.created === 'online') {
      await world.seed(ref(spec.collection), spec.initial);
      editor = await mac.open(ref(spec.collection));
      mac.goOffline();
    } else {
      await mac.openList(spec.collection);
      mac.goOffline();
      editor = await mac.open(ref(spec.collection), true);
      await mac.save(ref(spec.collection), () => spec.initial);
    }
    return { mac, editor };
  }

  const applicable = (spec: Spec) => cells.filter(cell => !(spec.onlineCreationOnly && cell.created === 'offline'));
  const each = specs.flatMap(spec => applicable(spec).map(cell => ({ spec, cell, title: `${spec.name}: ${label(cell)}` })));

  const runCell = async ({ spec, cell }: { spec: Spec; cell: Cell }) => {
    const [X, Y] = spec.values;
    const firstDelivered = cell.delivered === 'create + first edit';
    const { mac, editor } = await openMac(spec, cell);
    const length = firstDelivered ? 3 : 2;
    const queue = Array.from({ length }, (_, index) => index % 2 === 0 ? Y : X);
    for (const value of queue) { await put(spec, mac, editor, value, cell.clocks); await world.advance(1500); }
    // The network passes the creation (when it is queued) and, in the second column, the first edit; then it drops.
    const allowed = (cell.created === 'offline' ? 1 : 0) + (firstDelivered ? 1 : 0);
    const send = mac.transport.send.bind(mac.transport);
    let sent = 0;
    const trace: string[] = [];
    const network = jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
      if (sent >= allowed) throw new TypeError('Failed to fetch');
      sent += 1; const result = await send(command); trace.push(summarize('mac', command as never, result as never)); return result;
    });
    await mac.goOnline(); await world.settle(); mac.goOffline();
    const phone = await world.device('phone');
    const phoneSend = phone.transport.send.bind(phone.transport);
    jest.spyOn(phone.transport, 'send').mockImplementation(async command => { const result = await phoneSend(command); trace.push(summarize('phone', command as never, result as never)); return result; });
    const phoneEditor = await phone.open(ref(spec.collection));
    await world.advance(60000);
    const phoneChoice = firstDelivered ? X : Y;
    const seenByPhone = await serverValue(spec);
    await put(spec, phone, phoneEditor, phoneChoice, cell.clocks);
    await world.settle();
    const afterPhone = await serverValue(spec);
    network.mockRestore();
    const macSend = mac.transport.send.bind(mac.transport);
    jest.spyOn(mac.transport, 'send').mockImplementation(async command => { const result = await macSend(command); trace.push(summarize('mac', command as never, result as never)); return result; });
    await mac.goOnline(); await world.settle(); await mac.refresh(ref(spec.collection));
    const final = await serverValue(spec);
    const questions = await world.questions();
    const verdict = final === phoneChoice ? (questions.length ? 'right (and asked)' : 'right')
      : questions.length ? `asked (server ${JSON.stringify(final)})` : 'SILENT OVERWRITE';
    record(spec, cell, `${verdict} | phone saw ${JSON.stringify(seenByPhone)} set ${JSON.stringify(phoneChoice)} -> ${JSON.stringify(afterPhone)}; final ${JSON.stringify(final)}; questions ${JSON.stringify(questions.map(q => q.kind))}; history ${world.history(ref(spec.collection)).length}`);
    if (verdict === 'SILENT OVERWRITE' && process.env.EQUAL_CHOICE_TRACES) require('fs').appendFileSync(process.env.EQUAL_CHOICE_TRACES, `## ${spec.name} | ${label(cell)}\n${trace.join('\n')}\nserver document: ${JSON.stringify((await world.snapshot(ref(spec.collection))).value)}\n\n`);
    expect(afterPhone).toEqual(phoneChoice);
    expect(verdict).not.toBe('SILENT OVERWRITE');
  };
  for (const row of each) it(row.title, () => runCell(row));

  /** One device, one person: the whole queue is the person's own and must go through without a question. */
  const own = specs.flatMap(spec => applicable(spec).filter(cell => cell.delivered === 'create only').map(cell => ({ spec, cell, title: `${spec.name}: own queue, ${cell.clocks ? 'clocks' : 'no clocks'} / created ${cell.created}` })));
  const runOwn = async ({ spec, cell }: { spec: Spec; cell: Cell }) => {
    const [X, Y] = spec.values;
    const { mac, editor } = await openMac(spec, cell);
    const queue = [Y, X, Y, X, Y];
    for (const value of queue) { await put(spec, mac, editor, value, cell.clocks); await world.advance(1500); }
    await mac.goOnline(); await world.settle(); await mac.refresh(ref(spec.collection));
    const questions = await world.questions();
    const final = await serverValue(spec);
    if (process.env.EQUAL_CHOICE_OWN) require('fs').appendFileSync(process.env.EQUAL_CHOICE_OWN, `${spec.name} | ${cell.clocks ? 'clocks' : 'no clocks'} | created ${cell.created} | ${questions.length ? 'QUESTION TO ONESELF ' + JSON.stringify(questions.map(q => q.kind)) : 'quiet'} | final ${JSON.stringify(final)}\n`);
    expect(questions).toEqual([]);
    expect(final).toEqual(Y);
  };
  for (const row of own) it(row.title, () => runOwn(row));
});
