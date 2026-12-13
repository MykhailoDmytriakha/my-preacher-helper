/** @jest-environment node */
import { writeFileSync } from 'node:fs';

import { DeviceWorld } from '@test-utils/deviceWorld';

import { requestOwnerJson } from '@/services/ownerHttpTransport.client';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * THE PROMISES OF `answersWithWaitingSaves.test.ts`, OVER THE OTHER DOCUMENTS. Several of the person's own Saves wait behind a
 * question about one field while another device changed it. Whatever else happens (a row deleted, a tab, a reload, an answer
 * without a network) the answer closes the question; «Take saved» gives the stored words; «Keep mine» the latest own ones; every
 * other field written meanwhile is ON THE SERVER, or in a copy only when the other device changed that field too.
 */
type Words = Record<string, string>;
type Json = any;
interface Field { get(value: Json): string; set(value: Json, words: string): Json; stamp?(time: unknown): unknown; match: RegExp; /** Items joined by «+» or «,»: lists merge, so each side's items must be present rather than equal. */ list?: true }
interface Row { fields: string[]; remove(value: Json): Json; restore(value: Json, was: Json): Json; read(value: Json): Json }
interface Kind { ref: ResourceRef; opening: DocumentData; fields: Record<string, Field>; row?: Row; words?: Record<string, string[]> }
interface Events {
  /** The compared row is deleted by a later Save of the person, or by the other device instead of its change. */
  deleteBy?: 'person' | 'phone'; undoDelete?: true;
  /** The other device saves again after the question was read, before the answer reaches the engine. */
  phoneBetween?: string;
  reload?: 'before-typing' | 'after-typing';
  offlineAnswer?: true;
  /** A second tab of the same device saves its own words meanwhile. */
  tab?: Words;
}
interface History extends Events { kind: string; compared: string; saves: Words[]; phone: string; choice: 'keep' | 'take'; phoneAlso?: Words; typing?: Words; clocks?: boolean }

const day = '2026-11-12T12:00:00.000Z';
const base = { userId: 'owner', createdAt: day, updatedAt: day };
const plain = (key: string): Field => ({ get: v => String(v[key]), set: (v, w) => ({ ...v, [key]: w }), match: new RegExp(`^${key}$`) });
const at = (root: string, rowId: string, leaf: string, stamp?: string, match = new RegExp(`^${root}\\.id:${rowId}\\.${leaf}$`)): Field => ({
  get: v => String(v[root].find((r: Json) => r.id === rowId)[leaf]),
  set: (v, w) => ({ ...v, [root]: v[root].map((r: Json) => r.id === rowId ? { ...r, [leaf]: w } : r) }),
  ...(stamp && { stamp: (time: unknown) => ({ field: stamp, rowId, time }) }), match });
const list = (root: string, rowId: string, leaf: string, match: RegExp): Field => ({ list: true,
  get: v => v[root].find((r: Json) => r.id === rowId)[leaf].join('+'),
  set: (v, w) => ({ ...v, [root]: v[root].map((r: Json) => r.id === rowId ? { ...r, [leaf]: w.split('+') } : r) }), match });
const lists = { introduction: ['card'], main: [], conclusion: [], ambiguous: [] };
const thoughtRow = (value: Json) => value.thoughts.find((t: Json) => t.id === 'card');
const kinds: Record<string, Kind> = {
  sermon: { ref: { collection: 'sermons', id: 's' },
    opening: { ...base, title: 'Prior', verse: 'John 1:1', date: '2026-11-12', structure: lists, thoughtsBySection: lists,
      thoughts: [{ id: 'card', text: 'T0', tags: ['a'], date: day }], outline: { introduction: [], main: [{ id: 'law', text: 'Law' }], conclusion: [] },
      planText: { law: 'P0' }, scratch: [{ id: 'sk', text: 'S0', createdAt: day }], preparation: { mainIdea: { textIdea: 'M0' } } },
    fields: { title: plain('title'), verse: plain('verse'), thoughtText: at('thoughts', 'card', 'text', 'thought-text'), thoughtTags: list('thoughts', 'card', 'tags', /^thoughts\.id:card(\.tags)?$/),
      plan: { get: v => String(v.planText.law), set: (v, w) => ({ ...v, planText: { ...v.planText, law: w } }), match: /^planText/ },
      scratch: at('scratch', 'sk', 'text', undefined, /^scratch/),
      prep: { get: v => String(v.preparation.mainIdea.textIdea), set: (v, w) => ({ ...v, preparation: { ...v.preparation, mainIdea: { ...v.preparation.mainIdea, textIdea: w } } }), match: /^preparation/ } },
    row: { fields: ['thoughtText', 'thoughtTags'], read: v => thoughtRow(v),
      remove: v => ({ ...v, thoughts: [], structure: { ...lists, introduction: [] }, thoughtsBySection: { ...lists, introduction: [] } }),
      restore: (v, was) => ({ ...v, thoughts: [was], structure: lists, thoughtsBySection: lists }) } },
  serviceOrder: { ref: { collection: 'serviceOrders', id: 'o' },
    opening: { ...base, title: 'O0', rank: 1000, steps: [{ id: 'step-1', title: 'A0', body: 'B0', scriptureRefs: ['John 1:1'] }, { id: 'step-2', title: 'A2', body: 'B2', scriptureRefs: [] }] },
    fields: { orderTitle: plain('title'), stepTitle: at('steps', 'step-1', 'title'), stepBody: at('steps', 'step-1', 'body'),
      places: list('steps', 'step-1', 'scriptureRefs', /^steps\.id:step-1\.scriptureRefs/),
      order: { get: v => v.steps[0].id === 'step-2' ? 'swapped' : 'original', set: (v, w) => ({ ...v, steps: w === 'swapped' ? [...v.steps].sort((a: Json, b: Json) => b.id.localeCompare(a.id)) : v.steps }), match: /^steps$/ } },
    words: { order: ['swapped'] },
    row: { fields: ['stepTitle', 'stepBody', 'places'], read: v => v.steps.find((s: Json) => s.id === 'step-1'),
      remove: v => ({ ...v, steps: v.steps.filter((s: Json) => s.id !== 'step-1') }), restore: (v, was) => ({ ...v, steps: [was, ...v.steps] }) } },
  series: { ref: { collection: 'series', id: 'se' },
    opening: { ...base, title: 'Opening', theme: 'Opening', description: 'Opening', bookOrTopic: 'Romans', status: 'draft', items: [], sermonIds: [], seriesKind: 'sermon' },
    fields: { title: plain('title'), theme: plain('theme'), description: plain('description') } },
  prayer: { ref: { collection: 'prayerRequests', id: 'p' },
    opening: { ...base, title: 'Prayer', description: 'D0', tags: ['x'], status: 'active', updates: [{ id: 'one', text: 'U0', createdAt: day }] },
    fields: { title: plain('title'), description: plain('description'), tags: { list: true, get: v => v.tags.join('+'), set: (v, w) => ({ ...v, tags: w.split('+') }), match: /^tags/ },
      update: at('updates', 'one', 'text') },
    row: { fields: ['update'], read: v => v.updates[0], remove: v => ({ ...v, updates: [] }), restore: (v, was) => ({ ...v, updates: [was] }) } },
  planTemplate: { ref: { collection: 'planTemplates', id: 'pt' }, opening: { ...base, name: 'Reusable outline', structure: { introduction: [], main: [], conclusion: [] } },
    fields: { name: plain('name') } },
  tag: { ref: { collection: 'tags', id: 'tg' }, opening: { ...base, name: 'Patience', color: '#000000', required: false },
    fields: { name: plain('name'), color: plain('color') }, words: { color: ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666', '#777777', '#888888', '#999999'] } },
  theme: { ref: { collection: 'hardQuestionThemes', id: 'th' },
    opening: { ...base, title: 'Theme', rank: 1000, bases: [{ id: 'basis-a', title: 'First', text: 'Opening words', scriptureRefs: ['John 3:16'] }, { id: 'basis-b', title: 'Second', scriptureRefs: ['John 3:18'] }] },
    fields: { title: plain('title'), basisTitle: at('bases', 'basis-a', 'title'), basisText: at('bases', 'basis-a', 'text'), otherTitle: at('bases', 'basis-b', 'title') },
    row: { fields: ['basisTitle', 'basisText'], read: v => v.bases[0], remove: v => ({ ...v, bases: v.bases.slice(1) }), restore: (v, was) => ({ ...v, bases: [was, ...v.bases] }) } },
  noteMore: { ref: { collection: 'studyNotes', id: 'n' }, opening: { ...base, title: 'T0', content: 'C0', tags: ['a'], scriptureRefs: [], isDraft: false },
    fields: { content: { ...plain('content'), stamp: time => ({ field: 'content', time }) }, tags: { list: true, get: v => v.tags.join('+'), set: (v, w) => ({ ...v, tags: w.split('+') }), match: /^tags/ },
      references: { list: true, get: v => v.scriptureRefs.map((r: Json) => r.fromVerse).join(','), match: /^scriptureRefs/,
        set: (v, w) => ({ ...v, scriptureRefs: w.split(',').filter(Boolean).map(n => ({ id: 'r' + n, bible: 'kjv', book: 'John', chapter: 3, fromVerse: Number(n) })) }) } },
    words: { references: ['16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31'] } },
  councilMore: { ref: { collection: 'councils', id: 'c' }, opening: { ...base, title: 'Council', status: 'preparing', date: day,
      topics: [{ id: 'topic', title: 'S0', kind: 'decision', summary: '', questions: [{ id: 'question', question: 'Q0' }], options: [] }] },
    fields: { topic: at('topics', 'topic', 'title', 'council-topic-title'), kind: at('topics', 'topic', 'kind'), summary: at('topics', 'topic', 'summary') },
    words: { kind: ['info'] },
    row: { fields: ['topic', 'summary'], read: v => v.topics[0], remove: v => ({ ...v, topics: [] }), restore: (v, was) => ({ ...v, topics: [was] }) } },
};
const nameOf = (kind: Kind, path: string[], compared?: string) => Object.entries(kind.fields).find(([, field]) => field.match.test(path.join('.')))?.[0]
  ?? (compared && kind.row?.fields.includes(compared) && /^[a-zA-Z]+\.id:[^.]+$/.test(path.join('.')) ? compared : undefined);

const items = (words: string) => new Set(words.split(/[+,]/).filter(Boolean));
const has = (field: Field, saved: string, words: string) => field.list ? [...items(words)].every(item => items(saved).has(item)) : saved === words;

async function broken(history: History): Promise<string[]> {
  const kind = kinds[history.kind], { fields } = kind, problems: string[] = [], latest: Words = {};
  const world = new DeviceWorld();
  try {
    await world.seed(kind.ref, kind.opening);
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    let editor = await laptop.open(kind.ref); const other = await phone.open(kind.ref);
    let tick = 0;
    const write = (device: typeof laptop, target: typeof editor, words: Words, save: boolean) => device.run(async () => {
      for (const [id, text] of Object.entries(words)) {
        const checkpoint = target.getState().checkpoint;
        // The compared field carries no time, so that the other device's change of it is a question; the other fields carry theirs.
        const time = history.clocks && id !== history.compared ? { earliestMs: world.now - 600_000 + (tick += 1000), latestMs: world.now - 600_000 + tick + 1 } : null;
        await target.edit(fields[id].set(JSON.parse(JSON.stringify(checkpoint.draft)), text), checkpoint, fields[id].stamp?.(time) as never);
      }
      if (save) await target.save();
    });
    const change = (device: typeof laptop, target: typeof editor, make: (value: Json) => Json) => device.run(async () => {
      const checkpoint = target.getState().checkpoint;
      await target.edit(make(JSON.parse(JSON.stringify(checkpoint.draft))), checkpoint); await target.save();
    });
    laptop.goOffline();
    for (const words of history.saves) { await write(laptop, editor, words, true); Object.assign(latest, words); }
    let removedRow: Json;
    if (history.deleteBy === 'person' && kind.row) {
      removedRow = kind.row.read(editor.getState().checkpoint.draft);
      await change(laptop, editor, kind.row.remove);
      if (history.undoDelete) await change(laptop, editor, value => kind.row!.restore(value, removedRow));
    }
    const contested: Words = { [history.compared]: history.phone, ...history.phoneAlso };
    if (history.deleteBy === 'phone' && kind.row) await change(phone, other, kind.row.remove); else await write(phone, other, contested, true);
    await world.settle();
    await laptop.goOnline();
    await world.settle(); await world.advance(5000);
    if (history.reload === 'before-typing') { await laptop.leave(kind.ref, true); await laptop.reload(); editor = await laptop.open(kind.ref); await world.settle(); await world.advance(3000); }
    if (history.typing) { await write(laptop, editor, history.typing, false); Object.assign(latest, history.typing); }
    if (history.reload === 'after-typing') { await laptop.leave(kind.ref, true); await laptop.reload(); editor = await laptop.open(kind.ref); await world.settle(); await world.advance(3000); }
    if (history.tab) {
      const tab = await world.device('tab', 0, { storage: laptop.storage });
      const second = await tab.run(() => tab.engine.openEditor(kind.ref, `tab-2:${kind.ref.collection}`));
      try { await write(tab, second, history.tab, true); Object.assign(latest, history.tab); } catch (error) { problems.push(`the second tab cannot save while the question waits: ${String((error as Error).message).slice(0, 60)}`); }
      await world.settle(); await world.advance(3000);
    }
    const questioned = () => { const status = laptop.shown(kind.ref).status; return status.canKeepLocal || status.canAcceptRemote; };
    if (!questioned() && !history.reload) return problems;
    if (history.offlineAnswer) laptop.goOffline();

    const answers: Record<string, 'keep' | 'take'> = {};
    let staleChecked = false, rowWentAway = false;
    // The council page has its own comparison of a section's title and switches «Keep mine» off in it.
    const sectionGone = (id: string) => history.kind === 'councilMore' && history.deleteBy === 'phone' && id === 'topic';
    for (let step = 0; step < 8; step += 1) {
      const { canKeepLocal, canAcceptRemote, canSave, editedRowGone } = laptop.shown(kind.ref).status;
      if (canSave) { await laptop.save(kind.ref); await world.settle(); await world.advance(5000); continue; }
      if (!canKeepLocal && !canAcceptRemote) break;
      const checkpoint = editor.getState().checkpoint, first = checkpoint.conflicts[0];
      if (!first) { problems.push('a question without a comparison'); break; }
      const id = nameOf(kind, first.path, history.compared);
      if (!id) { problems.push(`asks about an unknown path ${first.path.join('.')}`); break; }
      if (!(id in contested) && history.deleteBy !== 'phone') problems.push(`asks about ${id}, which the other device never changed`);
      // The screen switches «Keep mine» off for a row that is no longer there: only the saved version can be taken.
      const deleted = editedRowGone || sectionGone(id);
      if (deleted) rowWentAway = true;
      const choice = deleted ? 'take' : id === history.compared ? history.choice : 'keep';
      answers[id] = choice;
      let refused: string | undefined;
      if (history.phoneBetween && !staleChecked) {
        staleChecked = true;
        await write(phone, other, { [history.compared]: history.phoneBetween }, true); await world.settle();
        contested[history.compared] = history.phoneBetween;
      }
      await laptop.run(() => choice === 'keep' ? editor.keepLocal(undefined, checkpoint) : editor.acceptRemote(undefined, checkpoint))
        .catch((error: { code?: string }) => { refused = String(error.code ?? error); if (!['decision-changed', 'commit-changed'].includes(refused) && !(history.offlineAnswer && refused === 'fresh-read-required')) problems.push(`the answer failed with ${refused}`); });
      await world.settle(); await world.advance(5000);
      if (refused) delete answers[id];
    }
    if (history.offlineAnswer) {
      await laptop.goOnline(); await world.settle(); await world.advance(5000);
      for (let again = 0; again < 6 && (laptop.shown(kind.ref).status.canKeepLocal || laptop.shown(kind.ref).status.canAcceptRemote); again += 1) {
        const checkpoint = editor.getState().checkpoint, first = checkpoint.conflicts[0];
        const id = first && nameOf(kind, first.path, history.compared);
        if (!id) break;
        const { editedRowGone } = laptop.shown(kind.ref).status;
        const deleted = editedRowGone || sectionGone(id);
        if (deleted) rowWentAway = true;
        const choice = deleted ? 'take' : id === history.compared ? history.choice : 'keep';
        answers[id] = choice;
        await laptop.run(() => choice === 'keep' ? editor.keepLocal(undefined, checkpoint) : editor.acceptRemote(undefined, checkpoint)).catch(() => undefined);
        await world.settle(); await world.advance(5000);
      }
    }
    for (let again = 0; again < 3 && laptop.shown(kind.ref).status.canSave; again += 1) { await laptop.save(kind.ref); await world.settle(); await world.advance(5000); }
    const { canKeepLocal, canAcceptRemote } = laptop.shown(kind.ref).status;
    if (canKeepLocal || canAcceptRemote) problems.push('the question never closes');
    const server = (await world.snapshot(kind.ref)).value!;
    const copies = (await laptop.run(() => laptop.engine.listRecoverable())).map(({ record }) => record.checkpoint.draft!);
    const rowFields = new Set(kind.row?.fields ?? []);
    const written = latest[history.compared];
    if (rowWentAway && written && !JSON.stringify(copies).includes(written.split('+').at(-1)!)) problems.push(`${written} was written in a deleted row and is kept nowhere`);
    const gone = history.deleteBy && kind.row && rowFields.has(history.compared);
    for (const [id, words] of Object.entries(latest)) {
      if (gone && rowFields.has(id) && !history.undoDelete) continue;
      let saved: string;
      try { saved = fields[id].get(server); } catch { if (gone) continue; throw new Error(`cannot read ${id}`); }
      if (answers[id] === 'take') {
        if (!has(fields[id], saved, contested[id])) problems.push(`took the saved ${id} ${contested[id]}, the server holds ${saved}`);
        if (!fields[id].list && copies.some(copy => { try { return fields[id].get(copy) !== saved; } catch { return false; } })) problems.push(`${id} is answered and offered again`);
      } else if (answers[id] === 'keep') { if (!has(fields[id], saved, words)) problems.push(`${id}: ${words} expected, the server holds ${saved}`); }
      else if (!has(fields[id], saved, words) && !has(fields[id], saved, contested[id] ?? '\u0000') && !history.clocks) problems.push(`${id}: ${words} is not on the server (${saved})`);
      // A field nobody asked about gives way only to a later edit: the other device wrote it after the laptop's Saves, with known times.
      if (history.clocks && !(id in answers) && id in contested && !history.typing?.[id] && !has(fields[id], saved, contested[id])) problems.push(`${id}: the later ${contested[id]} of the other device was replaced by ${saved}`);
    }
    if (process.env.REPLAY) { const st = laptop.shown(kind.ref).status; const cp = editor.getState().checkpoint; problems.push('STATUS ' + JSON.stringify({ phase: st.phase, keep: st.canKeepLocal, take: st.canAcceptRemote, save: st.canSave, conflicts: cp.conflicts.map(c => c.path.join('.')), pending: Object.keys(cp.pending).length, draft: Object.fromEntries(Object.keys(fields).map(id => { try { return [id, fields[id].get(cp.draft)]; } catch { return [id, '(gone)']; } })) })); }
    if (process.env.REPLAY) problems.push('SERVER ' + JSON.stringify(Object.fromEntries(Object.keys(fields).map(id => { try { return [id, fields[id].get(server)]; } catch { return [id, '(gone)']; } }))) + ' COPIES ' + JSON.stringify(copies.map(copy => Object.fromEntries(Object.keys(fields).map(id => { try { return [id, fields[id].get(copy)]; } catch { return [id, '(gone)']; } })))));
    return problems;
  } finally { world.dispose(); }
}
export { broken, kinds };
export type { History };

it.each<[string, History]>([
  // Another field saved and accepted first is part of the copy the answered Save was made on. Taken for another device's change, it made the answer fall back to the
  // FIRST words of the compared field: «Keep mine» saved them, and the latest ones were nowhere.
  ['theme: another field saved first, «Keep mine» saves the latest title', { kind: 'theme', compared: 'title', saves: [{ basisText: 'B1' }, { basisText: 'B2', title: 'T1' }, { title: 'T2' }], phone: 'TP', choice: 'keep' }],
  ['prayer: another field saved first, «Keep mine» saves the latest words of an entry', { kind: 'prayer', compared: 'update', saves: [{ description: 'D1' }, { update: 'U1', description: 'D2' }, { update: 'U2' }], phone: 'UP', choice: 'keep' }],
  ['tag: another field saved first, both latest values reach the server', { kind: 'tag', compared: 'name', saves: [{ color: '#666666' }, { name: 'N1', color: '#999999' }, { color: '#111111' }, { name: 'N2' }], phone: 'NP', choice: 'keep' }],
  ['council: a title saved before and after the answered summary goes on to the server', { kind: 'councilMore', compared: 'summary', saves: [{ topic: 'A1' }, { summary: 'S1' }, { topic: 'A2' }], phone: 'SP', choice: 'keep' }],
  ['sermon: a title saved before and after the answered sketch goes on to the server', { kind: 'sermon', compared: 'scratch', saves: [{ title: 'T1' }, { title: 'T2' }, { scratch: 'S1' }, { title: 'T3', prep: 'P1' }], phone: 'SP', choice: 'take' }],
  ['series: another field saved first, the answer closes the question', { kind: 'series', compared: 'description', saves: [{ theme: 'H1' }, { description: 'D1', theme: 'H2' }, { description: 'D2', theme: 'H3' }], phone: 'DP', choice: 'take', clocks: true }],
  ['service order: a later Save of another field goes on behind the answered body', { kind: 'serviceOrder', compared: 'stepBody', saves: [{ stepBody: 'B1' }, { orderTitle: 'O1' }], phone: 'BP', choice: 'keep' }],
  ['service order: the other device deleted the step, the answer closes the question', { kind: 'serviceOrder', compared: 'stepTitle', saves: [{ stepTitle: 'S1' }], phone: 'SP', choice: 'keep', deleteBy: 'phone' }],
  ['prayer: the other device deleted the update, the answer closes the question', { kind: 'prayer', compared: 'update', saves: [{ update: 'U1' }], phone: 'UP', choice: 'keep', deleteBy: 'phone' }],
  ['hard question theme: the other device deleted the basis, the answer closes the question', { kind: 'theme', compared: 'basisTitle', saves: [{ basisTitle: 'B1' }], phone: 'BP', choice: 'keep', deleteBy: 'phone' }],
  ['council: the section summary deleted by the other device, «Keep mine» closes the question', { kind: 'councilMore', compared: 'summary', saves: [{ summary: 'U1' }], phone: 'UP', choice: 'keep', deleteBy: 'phone' }],
])('%s', async (_name, history) => { expect(await broken(history)).toEqual([]); }, 30_000);

it('sermon: the other device deleted the thought, the saved version closes the question and the words stay in a copy',
  async () => { expect(await broken({ kind: 'sermon', compared: 'thoughtText', saves: [{ thoughtText: 'T1' }], phone: 'TP', choice: 'keep', deleteBy: 'phone' })).toEqual([]); }, 30_000);
it('council: the other device deleted the section, the saved version closes the question and the words stay in a copy',
  async () => { expect(await broken({ kind: 'councilMore', compared: 'topic', saves: [{ topic: 'S1' }], phone: 'SP', choice: 'keep', deleteBy: 'phone' })).toEqual([]); }, 30_000);
it('sermon: a field saved after the answered sketch goes on to the server',
  async () => { expect(await broken({ kind: 'sermon', compared: 'scratch', saves: [{ scratch: 'S1' }, { prep: 'P1' }], phone: 'SP', choice: 'take' })).toEqual([]); }, 30_000);
it('sermon: words typed in the answered sketch are not offered again after «Take saved»',
  async () => { expect(await broken({ kind: 'sermon', compared: 'scratch', saves: [{ scratch: 'S1' }], phone: 'SP', choice: 'take', typing: { scratch: 'S2' } })).toEqual([]); }, 30_000);

/**
 * WORDS TYPED AND NOT SENT YET. Another device saves the same field, the screen shows that the document changed, and the person answers
 * «Keep mine» about the whole draft. That answer is his latest decision: his words are stored by one answer, with and without a known
 * clock, and the time when he first typed them must not make them older than the other device's.
 */
const unsent: Record<string, Pick<Kind, 'ref' | 'opening' | 'fields' | 'words'>> = { ...kinds,
  noteWords: { ref: { collection: 'studyNotes', id: 'n' }, opening: { ...base, title: 'T0', content: 'C0', tags: [], scriptureRefs: [], isDraft: false },
    fields: { title: { ...plain('title'), stamp: time => ({ field: 'title', time }) }, content: { ...plain('content'), stamp: time => ({ field: 'content', time }) } } },
  group: { ref: { collection: 'groups', id: 'g' }, opening: { ...base, title: 'G0', description: 'D0', status: 'draft', meetingDates: [],
      templates: [{ id: 'block', type: 'topic', title: 'B0', status: 'draft', content: 'K0', createdAt: day, updatedAt: day }], flow: [{ id: 'step', templateId: 'block', order: 1, durationMin: 5 }] },
    fields: { title: { ...plain('title'), stamp: time => ({ field: 'title', time }) }, blockTitle: at('templates', 'block', 'title', 'group-block-title') } } };
const unsentCases = Object.entries(unsent).flatMap(([name, kind]) => Object.entries(kind.fields).filter(([, field]) => !field.list)
  .flatMap(([id]) => [[name, id, 'a known clock', true], [name, id, 'an unknown clock', false]] as [string, string, string, boolean][]));
it.each(unsentCases)('%s: «Keep mine» stores the unsent words of «%s» with %s', async (name, id, _clock, known) => {
  const kind = unsent[name], field = kind.fields[id], world = new DeviceWorld();
  const [mine, theirs] = [0, 1].map(n => kind.words?.[id]?.[n % kind.words[id].length] ?? `${id}-${n + 1}`);
  try {
    await world.seed(kind.ref, kind.opening);
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(kind.ref), other = await phone.open(kind.ref);
    let tick = 0;
    const type = (device: typeof laptop, target: typeof editor, words: string, save: boolean) => device.run(async () => {
      const checkpoint = target.getState().checkpoint, moment = world.now - 600_000 + (tick += 10_000);
      await target.edit(field.set(JSON.parse(JSON.stringify(checkpoint.draft)), words), checkpoint,
        field.stamp?.(known ? { earliestMs: moment, latestMs: moment + 1 } : null) as never);
      if (save) await target.save();
    });
    await type(laptop, editor, mine, false);
    await type(phone, other, theirs, true);
    await world.settle(); await world.advance(3000);
    if (laptop.shown(kind.ref).status.canKeepLocal) {
      await laptop.run(() => editor.keepLocal(undefined, editor.getState().checkpoint, known ? { earliestMs: world.now - 1000, latestMs: world.now - 999 } : null));
    }
    for (let turn = 0; turn < 4; turn += 1) {
      if (laptop.shown(kind.ref).status.canSave) await laptop.save(kind.ref);
      await world.settle(); await world.advance(3000);
    }
    expect({ stored: field.get((await world.snapshot(kind.ref)).value), phase: laptop.shown(kind.ref).status.phase }).toEqual({ stored: mine, phase: 'saved' });
  } finally { world.dispose(); }
}, 30_000);

/**
 * That answer is as late as the moment it was given. What the other device saves AFTER it stays without a question, in the field the person chose
 * and in the one beside it that he typed earlier.
 */
it.each([['group', 'title', 'blockTitle'], ['group', 'blockTitle', 'title'], ['noteWords', 'title', 'content'], ['noteWords', 'content', 'title']])(
  '%s: «Keep mine» about «%s» gives way to what the other device saves later, «%s» beside it', async (name, id, besideId) => {
    const { ref, opening, fields } = unsent[name], world = new DeviceWorld();
    try {
      await world.seed(ref, opening);
      const laptop = await world.device('laptop'), phone = await world.device('phone');
      const editor = await laptop.open(ref), other = await phone.open(ref), began = world.now - 600_000;
      const moment = (second: number) => ({ earliestMs: began + second * 1000, latestMs: began + second * 1000 + 1 });
      const type = (device: typeof laptop, target: typeof editor, field: string, words: string, second: number, save: boolean) => device.run(async () => {
        const checkpoint = target.getState().checkpoint;
        await target.edit(fields[field].set(JSON.parse(JSON.stringify(checkpoint.draft)), words), checkpoint, fields[field].stamp!(moment(second)) as never);
        if (save) await target.save();
      });
      laptop.goOffline();
      await type(laptop, editor, besideId, 'typed first', 10, false);
      await type(phone, other, id, 'phone', 20, true);
      await type(laptop, editor, id, 'chosen', 25, false);
      await laptop.goOnline(); await laptop.refresh(ref); await world.settle(); await world.advance(3000);
      laptop.goOffline();
      await laptop.run(() => editor.keepLocal(undefined, editor.getState().checkpoint, moment(30)));
      await world.settle();
      if (laptop.shown(ref).status.canSave) await laptop.save(ref);
      await world.settle();
      await type(phone, other, besideId, 'phone, later', 40, true);
      await laptop.goOnline(); await world.settle(); await world.advance(5000);
      const stored = (await world.snapshot(ref)).value;
      expect({ chosen: fields[id].get(stored), beside: fields[besideId].get(stored), questions: await world.questions() }).toEqual({ chosen: 'chosen', beside: 'phone, later', questions: [] });
    } finally { world.dispose(); }
  }, 30_000);

/** Random histories over every kind and event; the failures are listed in the report with their shortest form. */
const wordFor = (kind: string, id: string, n: number) => kinds[kind].words?.[id]?.[n % kinds[kind].words![id].length] ?? (id === 'tags' || id === 'thoughtTags' ? `a+t${n}` : `${id}-${n}`);

/** The explorer runs only on request: MORE_N=200 MORE_SEED=7 MORE_KIND=sermon MORE_OUT=/absolute/file.json npx jest answersMoreKinds -t explores. */
(process.env.MORE_N ? it : it.skip)('explores the other kinds', async () => {
  let seed = Number(process.env.MORE_SEED ?? 20261214), count = 0;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  const only = process.env.MORE_KIND;
  const names = Object.keys(kinds).filter(name => !only || name === only);
  const failures: { history: History; problems: string[] }[] = [];
  const total = Number(process.env.MORE_N ?? 8);
  const word = (kind: string, id: string) => wordFor(kind, id, ++count);
  for (let index = 0; index < total; index += 1) {
    const kind = pick(names), ids = Object.keys(kinds[kind].fields), compared = pick(ids);
    // Half of the sittings begin with some other field: its Save is accepted before the one that meets the other device's change.
    const otherFirst = random() < 0.5;
    const saves: Words[] = Array.from({ length: pick([2, 3, 6]) }, (_, step) => Object.fromEntries((step || otherFirst ? [pick(ids), ...(random() < 0.3 ? [pick(ids)] : [])] : [compared]).map(id => [id, word(kind, id)])));
    if (!saves.some(save => compared in save)) saves.push({ [compared]: word(kind, compared) });
    const row = kinds[kind].row;
    const events: Events = {
      ...(row && row.fields.includes(compared) && random() < 0.25 && { deleteBy: pick(['person', 'phone'] as const) }),
      ...(random() < 0.15 && { phoneBetween: word(kind, compared) }), ...(random() < 0.15 && { reload: pick(['before-typing', 'after-typing'] as const) }),
      ...(random() < 0.15 && { offlineAnswer: true as const }), ...(random() < 0.15 && ids.length > 1 && (id => ({ tab: { [id]: word(kind, id) } }))(pick(ids.filter(i => i !== compared))) ),
    };
    if (events.deleteBy === 'person' && random() < 0.5) events.undoDelete = true;
    const history: History = { kind, compared, saves, phone: word(kind, compared), choice: pick(['keep', 'take'] as const), clocks: random() < 0.3,
      ...(random() < 0.35 && { typing: (id => ({ [id]: word(kind, id) }))(pick(ids)) }), ...events };
    let problems: string[];
    try { problems = await broken(history); } catch (error) { problems = [`harness: ${String((error as Error).message).slice(0, 140)}`]; }
    if (problems.length) failures.push({ history, problems });
  }
  if (process.env.MORE_OUT) writeFileSync(process.env.MORE_OUT, JSON.stringify({ total, failures }));
  else process.stdout.write(failures.map(failure => `\n${JSON.stringify(failure)}`).join(''));
}, 3_000_000);

/** REPLAY='{"kind":…}' npx jest answersMoreKinds -t replays prints what one history ended with. */
(process.env.REPLAY ? it : it.skip)('replays one history', async () => {
  process.stdout.write(`\n${JSON.stringify(await broken(JSON.parse(process.env.REPLAY!) as History), null, 1)}\n`);
}, 60_000);

/**
 * A NOTE MADE WITHOUT THE NETWORK, ITS PLACE AND THEN A TAG. The answer to its creation is lost, the other device changes the place, and
 * the person takes the saved place: the tag was never part of the question, so it reaches the server or waits in a copy.
 */
it('«Take saved» on a place of a note made offline keeps the tag written after it', async () => {
  const world = new DeviceWorld();
  try {
    const ref: ResourceRef = { collection: 'studyNotes', id: 'offline-note' };
    const place = (verse: number) => [{ id: 'r1', bible: 'kjv', book: 'John', chapter: 3, fromVerse: verse }];
    const day = '2026-11-12T12:00:00.000Z';
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    laptop.goOffline();
    const editor = await laptop.open(ref, true);
    const save = (change: (draft: DocumentData) => DocumentData) => laptop.run(async () => {
      const checkpoint = editor.getState().checkpoint;
      await editor.edit(change(checkpoint.draft ?? {} as DocumentData), checkpoint);
      await editor.save();
    });
    await save(() => ({ userId: 'owner', createdAt: day, updatedAt: day, title: 'Made', content: 'Words', tags: ['a'], scriptureRefs: place(16), isDraft: false }));
    await save(draft => ({ ...draft, scriptureRefs: place(17) }));
    await save(draft => ({ ...draft, tags: ['a', 'b'] }));
    const send = jest.mocked(requestOwnerJson).getMockImplementation()!;
    let lost = false;
    jest.mocked(requestOwnerJson).mockImplementation(async (url, options) => {
      const result = await send(url, options);
      if (!lost && url.includes('/commands') && (options.payload as { kind?: string })?.kind === 'create') {
        lost = true;
        throw Object.assign(new Error('The answer was lost'), { code: 'unavailable' });
      }
      return result;
    });
    await laptop.goOnline();
    await world.settle();
    laptop.goOffline();
    const other = await phone.open(ref);
    await phone.run(async () => {
      const checkpoint = other.getState().checkpoint;
      await other.edit({ ...checkpoint.draft!, scriptureRefs: place(18) }, checkpoint);
      await other.save();
    });
    await world.settle();
    await laptop.goOnline();
    await world.settle();
    await world.advance(5000);
    await laptop.run(() => editor.acceptRemote(undefined, editor.getState().checkpoint));
    await world.settle();
    await world.advance(5000);
    for (let turn = 0; turn < 4 && laptop.shown(ref).status.canSave; turn += 1) { await laptop.save(ref); await world.settle(); await world.advance(5000); }
    const stored = (await world.snapshot(ref)).value!;
    const copies = await laptop.run(() => laptop.engine.listRecoverable());
    expect({ place: (stored.scriptureRefs as { fromVerse: number }[])[0].fromVerse, tagKept: (stored.tags as string[]).includes('b') || copies.length > 0 })
      .toEqual({ place: 18, tagKept: true });
  } finally { world.dispose(); jest.restoreAllMocks(); }
}, 30_000);

/**
 * AN OWN ACCEPTED TEXT, TYPED ON, MEETS NOBODY. A block text is saved and accepted (the other device's change of the duration came
 * between, so the accepted copy is two revisions after the one the editor held), the duration is saved, the block text is typed on, and
 * the person takes the saved duration. The typed text goes on over its own accepted words without a question about them.
 */
it('«Take saved» on the duration does not ask about the own block text typed on after its accepted Save', async () => {
  const world = new DeviceWorld();
  try {
    const day = '2026-11-12T12:00:00.000Z', ref: ResourceRef = { collection: 'groups', id: 'g-own-text' };
    await world.seed(ref, { userId: 'owner', createdAt: day, updatedAt: day, title: 'G0', status: 'draft', meetingDates: [],
      templates: [{ id: 'block', type: 'topic', title: 'B0', status: 'draft', content: 'K0', createdAt: day, updatedAt: day }],
      flow: [{ id: 'step', templateId: 'block', order: 1, durationMin: 5 }] });
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(ref), other = await phone.open(ref);
    const content = (value: DocumentData, text: string) => ({ ...value, templates: (value.templates as DocumentData[]).map(row => ({ ...row, content: text })) });
    const duration = (value: DocumentData, minutes: number) => ({ ...value, flow: (value.flow as DocumentData[]).map(row => ({ ...row, durationMin: minutes })) });
    const type = (device: typeof laptop, target: typeof editor, change: (value: DocumentData) => DocumentData, stamp: object, save: boolean) => device.run(async () => {
      const checkpoint = target.getState().checkpoint;
      await target.edit(change(checkpoint.draft!), checkpoint, stamp as never);
      if (save) await target.save();
    });
    laptop.goOffline();
    await type(laptop, editor, value => content(value, 'K1'), { field: 'group-block-content', rowId: 'block', time: null }, true);
    await type(laptop, editor, value => duration(value, 20), { field: 'group-step-duration', rowId: 'step', time: null }, true);
    await type(laptop, editor, value => content(value, 'K2'), { field: 'group-block-content', rowId: 'block', time: null }, false);
    await type(phone, other, value => duration(value, 45), { field: 'group-step-duration', rowId: 'step', time: null }, true);
    await world.settle();
    await laptop.goOnline();
    await world.settle();
    await world.advance(3000);
    await laptop.run(() => editor.acceptRemote(undefined, editor.getState().checkpoint));
    await world.settle();
    await world.advance(5000);
    for (let turn = 0; turn < 4 && laptop.shown(ref).status.canSave; turn += 1) { await laptop.save(ref); await world.settle(); await world.advance(5000); }
    const stored = (await world.snapshot(ref)).value!;
    expect({ content: (stored.templates as DocumentData[])[0].content, duration: (stored.flow as DocumentData[])[0].durationMin, questions: await world.questions() })
      .toEqual({ content: 'K2', duration: 45, questions: [] });
  } finally { world.dispose(); }
}, 30_000);

/**
 * A SERMON'S TITLE AND VERSE ARE SAVED BY FORMS, EACH WITH THE TIME OF ITS OWN SAVE. The laptop saves both without a network; the phone changes both
 * later, the title without a time (so that it is a question) and the verse with one. «Keep mine» on the title leaves the later verse of the phone alone.
 */
it.each([[1, 'keep'], [2, 'keep'], [1, 'take']] as const)('a sermon with %s Save(s) of the verse: the answer about the title leaves the later verse of the other device alone (%s)', async (verses, choice) => {
  const world = new DeviceWorld();
  try {
    const ref: ResourceRef = { collection: 'sermons', id: 'sermon-forms' };
    await world.seed(ref, kinds.sermon.opening);
    const laptop = await world.device('laptop'), phone = await world.device('phone');
    const editor = await laptop.open(ref), other = await phone.open(ref);
    let tick = 0;
    const timed = () => ({ earliestMs: world.now - 600_000 + (tick += 1000), latestMs: world.now - 600_000 + tick + 1 });
    const form = (device: typeof laptop, target: typeof editor, field: 'title' | 'verse', value: string, time: ReturnType<typeof timed> | null) => device.run(async () => {
      const saving = target.form(`field:${field}`, [[field]]);
      await saving.begin();
      await saving.update(draft => ({ ...draft, [field]: value }));
      await saving.save(undefined, { documentMetadata: { time } });
    });
    laptop.goOffline();
    await form(laptop, editor, 'title', 'T1', null);
    await form(laptop, editor, 'verse', 'V1', timed());
    if (verses === 2) await form(laptop, editor, 'verse', 'V2', timed());
    await form(phone, other, 'title', 'TP', null);
    await form(phone, other, 'verse', 'VP', timed());
    await world.settle();
    await laptop.goOnline();
    await world.settle();
    await world.advance(5000);
    for (let turn = 0; turn < 6 && (laptop.shown(ref).status.canKeepLocal || laptop.shown(ref).status.canAcceptRemote); turn += 1) {
      const checkpoint = editor.getState().checkpoint;
      await laptop.run(() => choice === 'keep' ? editor.keepLocal(undefined, checkpoint) : editor.acceptRemote(undefined, checkpoint));
      await world.settle();
      await world.advance(5000);
    }
    for (let turn = 0; turn < 4 && laptop.shown(ref).status.canSave; turn += 1) { await laptop.save(ref); await world.settle(); await world.advance(5000); }
    const stored = (await world.snapshot(ref)).value!;
    expect({ title: stored.title, verse: stored.verse, questions: await world.questions() })
      .toEqual({ title: choice === 'keep' ? 'T1' : 'TP', verse: 'VP', questions: [] });
  } finally { world.dispose(); }
}, 30_000);
