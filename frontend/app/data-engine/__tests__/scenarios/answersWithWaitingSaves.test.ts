/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import { councilTopicTextId } from '@/data-engine/councilTopicTextAction';
import { readCouncilTopicTextComparison } from '@/data-engine/councilTopicTextReview';
import { readGroupFlowFieldConflict } from '@/data-engine/groupTextReview';
import { readStudyNoteFieldsComparison } from '@/data-engine/studyNoteTypeChoice';

import type { SessionCheckpoint } from '@/data-engine/session';
import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * A QUESTION WITH SEVERAL OF THE PERSON'S OWN SAVES WAITING BEHIND IT. Without a connection every pause in typing leaves one more
 * Save in the queue; meanwhile the other device changes the same field. Whatever the order, the person is promised:
 * the question shows their latest words beside the stored ones; «Keep mine» saves exactly those; «Take saved» gives the stored
 * ones; the answer always closes the question; nobody asks about a field the other device never touched; every other field
 * written meanwhile reaches the server or waits in a copy.
 */
type Words = Record<string, string>;
interface History {
  kind: 'note' | 'group' | 'council'; compared: string; saves: Words[]; phone: string; choice: 'keep' | 'take';
  /** The other device changed these too, in the same Save. */
  phoneAlso?: Words;
  /** Typed while the question is open, not saved. */
  typing?: Words;
  clocks?: boolean;
  /** The laptop is closed and opened again before it answers: only what the saved Saves hold is left of its edits. */
  reload?: true;
}
interface Field { get(value: DocumentData): string; set(value: DocumentData, words: string): DocumentData; stamp(time: unknown): unknown }
interface Kind { ref: ResourceRef; opening: DocumentData; fields: Record<string, Field>; shown(checkpoint: SessionCheckpoint): { field: string; mine: string; stored: string } | undefined }

const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };
const rows = (value: DocumentData, root: string) => value[root] as unknown as DocumentData[];
const ofRow = (root: string, rowId: string, leaf: string, field: string): Field => ({
  get: value => String(rows(value, root).find(row => row.id === rowId)![leaf]),
  set: (value, words) => ({ ...value, [root]: rows(value, root).map(row => row.id === rowId
    ? { ...row, [leaf]: leaf === 'durationMin' ? Number(words) : words } : row) }) as DocumentData,
  stamp: time => ({ field, rowId, time }),
});
const ofDocument = (field: string): Field => ({ get: value => String(value[field]), set: (value, words) => ({ ...value, [field]: words }), stamp: time => ({ field, time }) });
const question: Field = {
  get: value => String((rows(value, 'topics')[0].questions as unknown as DocumentData[])[0].question),
  set: (value, words) => ({ ...value, topics: rows(value, 'topics').map(topic => ({ ...topic,
    questions: (topic.questions as unknown as DocumentData[]).map(item => ({ ...item, question: words })) })) }) as unknown as DocumentData,
  stamp: time => ({ field: 'council-topic-text', rowId: councilTopicTextId('topic', 'question', 'question'), time }),
};
const compared = (comparison: object | undefined, names: Words = {}) => {
  const { field, mine, stored } = (comparison ?? {}) as { field?: string; mine?: unknown; stored?: unknown };
  return field && mine !== undefined ? { field: names[field] ?? field, mine: String(mine), stored: String(stored) } : undefined;
};
const kinds: Record<History['kind'], Kind> = {
  note: { ref: { collection: 'studyNotes', id: 'n' }, opening: { ...base, title: 'T0', content: 'C0', tags: [], scriptureRefs: [], isDraft: false },
    fields: { title: ofDocument('title'), content: ofDocument('content') }, shown: checkpoint => compared(readStudyNoteFieldsComparison(checkpoint)?.[0]) },
  group: { ref: { collection: 'groups', id: 'g' }, opening: { ...base, title: 'G0', status: 'draft', meetingDates: [],
      templates: [{ id: 'block', type: 'topic', title: 'B0', status: 'draft', content: 'K0', createdAt: day, updatedAt: day }],
      flow: [{ id: 'step', templateId: 'block', order: 1, durationMin: 5 }] },
    fields: { block: ofRow('templates', 'block', 'title', 'group-block-title'), content: ofRow('templates', 'block', 'content', 'group-block-content'),
      duration: ofRow('flow', 'step', 'durationMin', 'group-step-duration') },
    shown: checkpoint => compared(readGroupFlowFieldConflict(checkpoint)) },
  council: { ref: { collection: 'councils', id: 'c' }, opening: { ...base, title: 'Council', status: 'preparing', date: day,
      topics: [{ id: 'topic', title: 'S0', kind: 'decision', summary: '', questions: [{ id: 'question', question: 'Q0' }], options: [] }] },
    fields: { topic: ofRow('topics', 'topic', 'title', 'council-topic-title'), question },
    shown: checkpoint => compared(readCouncilTopicTextComparison(checkpoint), { 'topic-title': 'topic' }) },
};

/** Plays one history to its end and returns every promise it broke. */
async function broken(history: History): Promise<string[]> {
  const { ref, opening, fields, shown } = kinds[history.kind];
  const problems: string[] = [], latest: Words = {};
  const world = new DeviceWorld();
  try {
    await world.seed(ref, opening);
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    let editor = await laptop.open(ref);
    const other = await phone.open(ref);
    let tick = 0;
    const write = (device: typeof laptop, target: typeof editor, words: Words, save: boolean) => device.run(async () => {
      for (const [id, text] of Object.entries(words)) {
        const checkpoint = target.getState().checkpoint;
        // Known times of the past: a time ahead of the server's is not believed.
        // The compared field carries no time, so that the other device's change of it is a question; the other fields carry theirs.
        const time = history.clocks && id !== history.compared ? { earliestMs: world.now - 600_000 + (tick += 1000), latestMs: world.now - 600_000 + tick + 1 } : null;
        await target.edit(fields[id].set(checkpoint.draft!, text), checkpoint, fields[id].stamp(time) as never);
      }
      if (save) await target.save();
    });
    laptop.goOffline();
    for (const words of history.saves) { await write(laptop, editor, words, true); Object.assign(latest, words); }
    const contested: Words = { [history.compared]: history.phone, ...history.phoneAlso };
    await write(phone, other, contested, true);
    await world.settle();
    await laptop.goOnline();
    await world.settle(); await world.advance(5000);
    if (!laptop.shown(ref).status.canAcceptRemote) return problems;
    if (history.reload) { await laptop.leave(ref, true); await laptop.reload(); editor = await laptop.open(ref); await world.settle(); await world.advance(3000); }
    if (history.typing) { await write(laptop, editor, history.typing, false); Object.assign(latest, history.typing); }

    const answers: Record<string, 'keep' | 'take'> = {};
    for (let step = 0; step < 6; step += 1) {
      const { canKeepLocal, canAcceptRemote, canSave } = laptop.shown(ref).status;
      if (canSave) { await laptop.save(ref); await world.settle(); await world.advance(5000); continue; }
      if (!canKeepLocal && !canAcceptRemote) break;
      const checkpoint = editor.getState().checkpoint, asked = shown(checkpoint);
      if (!asked) { problems.push('a question without a comparison'); return problems; }
      if (!(asked.field in contested)) problems.push(`asks about ${asked.field}, which the other device never changed`);
      if (asked.mine !== latest[asked.field]) problems.push(`shows ${asked.mine} as mine, the latest own words are ${latest[asked.field]}`);
      const choice = asked.field === history.compared ? history.choice : 'keep';
      answers[asked.field] = choice;
      await laptop.run(() => choice === 'keep' ? editor.keepLocal(undefined, checkpoint) : editor.acceptRemote(undefined, checkpoint));
      await world.settle(); await world.advance(5000);
    }
    const { canKeepLocal, canAcceptRemote } = laptop.shown(ref).status;
    if (canKeepLocal || canAcceptRemote) problems.push('the question never closes');
    const server = (await world.snapshot(ref)).value!;
    const copies = (await laptop.run(() => laptop.engine.listRecoverable())).map(({ record }) => record.checkpoint.draft!);
    for (const [id, words] of Object.entries(latest)) {
      const saved = fields[id].get(server);
      if (answers[id] === 'take') {
        if (saved !== contested[id]) problems.push(`took the saved ${id} ${contested[id]}, the server holds ${saved}`);
        if (copies.some(copy => fields[id].get(copy) !== saved)) problems.push(`${id} is answered and offered again`);
      } else if (answers[id] === 'keep' ? saved !== words : saved !== words && saved !== contested[id]) problems.push(`${id}: ${words} expected, the server holds ${saved}`);
      else if (saved !== words && !copies.some(copy => fields[id].get(copy) === words) && !history.clocks) problems.push(`${id}: ${words} is nowhere`);
      // A field nobody asked about gives way only to a later edit: the other device wrote it after the laptop's Saves, with known times.
      if (history.clocks && !(id in answers) && id in contested && !history.typing?.[id] && saved !== contested[id]) problems.push(`${id}: the later ${contested[id]} of the other device was replaced by ${saved}`);
    }
    return problems;
  } finally { world.dispose(); }
}

it.each<[string, History]>([
  ['«Take saved» after typing in the same field does not bring the first Save back',
    { kind: 'group', compared: 'duration', saves: [{ duration: '71' }], phone: '78', typing: { duration: '79' }, choice: 'take' }],
  ['an answer is not refused because of words typed in the other field',
    { kind: 'note', compared: 'title', saves: [{ title: 'T1' }, { content: 'C1' }], phone: 'TP', typing: { content: 'C2' }, choice: 'take' }],
  ['two compared fields in one Save and a later Save behind it',
    { kind: 'council', compared: 'topic', saves: [{ topic: 'S1', question: 'Q1' }, { question: 'Q2' }], phone: 'SP', phoneAlso: { question: 'QP' }, choice: 'keep' }],
  ['the comparison stays when another field was saved later',
    { kind: 'group', compared: 'duration', saves: [{ duration: '61' }, { block: 'B1' }], phone: '63', choice: 'keep' }],
  ['the comparison stays when the answered Save holds another field too',
    { kind: 'group', compared: 'duration', saves: [{ duration: '61', content: 'K1' }], phone: '63', choice: 'take' }],
  ['a neighbour saved and then typed on is not asked about, group',
    { kind: 'group', compared: 'content', saves: [{ content: 'K1' }, { duration: '21' }], phone: 'KP', typing: { duration: '23' }, choice: 'take' }],
  ['a neighbour saved and then typed on is not asked about, note',
    { kind: 'note', compared: 'title', saves: [{ title: 'T1' }, { content: 'C1' }], phone: 'TP', typing: { content: 'C2' }, choice: 'keep' }],
  ['a neighbour saved twice is not asked about, council, known times',
    { kind: 'council', compared: 'topic', saves: [{ topic: 'S1' }, { question: 'Q1' }, { question: 'Q2' }], phone: 'SP', choice: 'keep', clocks: true }],
  ['«Take saved» leaves the neighbour of the compared field on its way to the server',
    { kind: 'group', compared: 'duration', saves: [{ duration: '66' }, { block: 'B1' }], phone: '73', choice: 'take' }],
  ['a copy of another field does not offer the answered one again',
    { kind: 'council', compared: 'question', saves: [{ question: 'Q1' }, { topic: 'S1' }], phone: 'QP', phoneAlso: { topic: 'SP' }, choice: 'take' }],
  // A field saved and accepted first is the person's own opening of what he writes there next: it is never another device's change.
  ['another field saved first: the comparison still has words, note',
    { kind: 'note', compared: 'title', saves: [{ content: 'C1' }, { title: 'T1' }, { title: 'T2' }], phone: 'TP', choice: 'keep' }],
  ['another field saved first and in the answered Save again, note',
    { kind: 'note', compared: 'title', saves: [{ content: 'C1' }, { title: 'T1', content: 'C2' }, { title: 'T2' }], phone: 'TP', choice: 'take' }],
  ['another field saved three times around the answered Save, note',
    { kind: 'note', compared: 'title', saves: [{ content: 'C1' }, { title: 'T1', content: 'C2' }, { content: 'C3' }], phone: 'TP', choice: 'take' }],
  ['another field saved three times around the answered Save, group',
    { kind: 'group', compared: 'duration', saves: [{ content: 'K1' }, { duration: '72' }, { content: 'K2' }, { content: 'K3' }], phone: '78', choice: 'keep' }],
  ['another field saved three times around the answered Save, council',
    { kind: 'council', compared: 'question', saves: [{ topic: 'S1' }, { topic: 'S2', question: 'Q1' }, { topic: 'S3' }], phone: 'QP', choice: 'take' }],
  ['«Keep mine» on the title leaves the later content of the other device alone, after a reload',
    { kind: 'note', compared: 'title', saves: [{ title: 'T1', content: 'C1' }], phone: 'TP', phoneAlso: { content: 'CP' }, choice: 'keep', clocks: true, reload: true }],
  ['«Keep mine» on the title leaves the later content of the other device alone, two Saves, after a reload',
    { kind: 'note', compared: 'title', saves: [{ title: 'T1', content: 'C1' }, { content: 'C2' }], phone: 'TP', phoneAlso: { content: 'CP' }, choice: 'keep', clocks: true, reload: true }],
  ['«Keep mine» on the title leaves the later content of the other device alone',
    { kind: 'note', compared: 'title', saves: [{ title: 'T1', content: 'C1' }, { content: 'C2' }], phone: 'TP', phoneAlso: { content: 'CP' }, choice: 'keep', clocks: true }],
  // The server knows which text is later, so the question is about the title alone. The answer about it must not be refused for ever because of the text.
  ['«Take saved» on a title closes the question when the text beside it has a known order, note',
    { kind: 'note', compared: 'title', saves: [{ title: 'T1', content: 'C1' }], phone: 'TP', phoneAlso: { content: 'CP' }, choice: 'take', clocks: true }],
  ['«Take saved» on a title with a later text saved behind it and a known order of the texts, note',
    { kind: 'note', compared: 'title', saves: [{ title: 'T1', content: 'C1' }, { content: 'C2' }], phone: 'TP', phoneAlso: { content: 'CP' }, choice: 'take', clocks: true }],
  // A text with a known order beside the compared title made the answer fall back to the FIRST title: «Keep mine» saved it and the latest one was nowhere.
  ['«Keep mine» saves the latest title when the text beside it has a known order, note',
    { kind: 'note', compared: 'title', saves: [{ title: 'T1', content: 'C1' }, { title: 'T2', content: 'C2' }], phone: 'TP', phoneAlso: { content: 'CP' }, choice: 'keep', clocks: true }],
  // The latest text was shown and sent, but with the time of nobody's edit: it looked newer than the phone's later text and replaced it without a question.
  ['an answer about a title sends the latest text beside it with its own time, «Keep mine», note',
    { kind: 'note', compared: 'title', saves: [{ content: 'C1' }, { title: 'T1', content: 'C2' }, { title: 'T2', content: 'C3' }], phone: 'TP', phoneAlso: { content: 'CP' }, choice: 'keep', clocks: true }],
  ['an answer about a title sends the latest text beside it with its own time, «Take saved», note',
    { kind: 'note', compared: 'title', saves: [{ content: 'C1' }, { title: 'T1' }, { content: 'C2' }], phone: 'TP', phoneAlso: { content: 'CP' }, choice: 'take', clocks: true }],
])('%s', async (_name, history) => {
  expect(await broken(history)).toEqual([]);
}, 30_000);

it('keeps every promise over random histories', async () => {
  let seed = 20261213, count = 0;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  const word = (id: string) => id === 'duration' ? String(20 + (count++ % 70)) : `${id}-${++count}`;
  const failures: { history: History; problems: string[] }[] = [];
  for (let index = 0; index < 60; index += 1) {
    const kind = pick(['note', 'group', 'council'] as const), ids = Object.keys(kinds[kind].fields), first = pick(ids);
    const saves = Array.from({ length: pick([2, 3, 6]) }, (_, step) => Object.fromEntries(
      [step ? pick(ids) : first, ...(random() < 0.3 ? [pick(ids)] : [])].map(id => [id, word(id)])));
    // Half of the sittings begin with some other field: its Save is accepted before the one that meets the other device's change.
    const compared = random() < 0.5 ? first : pick(Object.keys(saves[saves.length - 1]));
    const history: History = { kind, compared, saves, phone: word(compared), choice: pick(['keep', 'take'] as const), clocks: random() < 0.3,
      ...(random() < 0.35 && { typing: (id => ({ [id]: word(id) }))(pick(ids)) }) };
    const problems = await broken(history);
    if (problems.length) failures.push({ history, problems });
  }
  expect(failures).toEqual([]);
}, 120_000);
