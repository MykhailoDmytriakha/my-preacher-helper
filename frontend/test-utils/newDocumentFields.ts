import { councilTopicTextId } from '@/data-engine/councilTopicTextAction';
import { editedVersion } from '@/data-engine/editedVersion';
import { writeField } from '@/data-engine/fieldValues';

import type { DeviceWorld, WorldDevice } from './deviceWorld';
import type { ManagedEditor } from '@/data-engine/engine';
import type { RowFieldStamp } from '@/data-engine/rowFieldAutosave';
import type { ManualDocumentMetadataSave, ManualPath } from '@/data-engine/manualScope';
import type { ActionTime } from '@/data-engine/actionClock';
import type { CollectionDocumentView } from '@/data-engine/collectionView';
import type { DocumentData, EditorCommitAction, ResourceRef } from '@/data-engine/types';

/** One document of every kind with one row in each list, and every row field a person can edit in them. */
const day = '2026-11-12T12:00:00.000Z';
const common = { userId: 'owner', createdAt: day, updatedAt: day };
const lists = { introduction: [], main: ['card'], conclusion: [], ambiguous: [] };
const church = { id: 'church', name: 'Church', city: 'City' };
/** Points a thought can be carried to. */
const places = Array.from({ length: 13 }, (_, index) => ({ id: `place-${index}`, text: `Place ${index}` }));
const point = { id: 'point', text: 'Point', subPoints: [{ id: 'child', text: 'Sub-point', position: 1000 }] };
export const initial: Record<string, DocumentData> = {
  sermons: { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', structure: lists, thoughtsBySection: lists,
    thoughts: [{ id: 'card', text: 'Thought', tags: [], date: '2026-12-07', outlinePointId: 'point' }],
    outline: { introduction: [], main: [point, ...places], conclusion: [] },
    preachDates: [{ id: 'day', createdAt: day, date: '2026-12-20', status: 'planned', audience: 'Audience', notes: 'Notes', church }] },
  groups: { ...common, title: 'Group', status: 'draft',
    templates: [{ id: 'block', type: 'topic', title: 'Block', status: 'draft', content: 'Words', createdAt: day, updatedAt: day }],
    flow: [{ id: 'step', templateId: 'block', order: 1, instanceTitle: 'Step', instanceNotes: 'Notes', durationMin: 5 }] },
  councils: { ...common, title: 'Council', status: 'preparing', date: day,
    topics: [{ id: 'topic', title: 'Topic', summary: 'Summary', kind: 'decision', questions: [{ id: 'question', question: 'Question' }], options: [] }] },
  studyNotes: { ...common, title: 'Note', content: 'Words', type: 'note', tags: [], scriptureRefs: [], isDraft: false },
  tags: { userId: 'owner', name: 'Tag', color: '#000000', required: false, createdAt: day },
  prayerRequests: { ...common, title: 'Prayer', status: 'active', updates: [] },
  planTemplates: { ...common, name: 'Template', structure: { introduction: [], main: [point], conclusion: [] } },
};

type Detail = 'notes' | 'audience' | 'church' | 'churchCity';
export interface Field {
  name: string; collection: string; rowId: string; path: string;
  stamp?: RowFieldStamp['field'];
  /** Preaching dates are edited in their own form, which names the field. */
  detail?: Detail;
  /** Typed on the page of the document itself. */
  typed?: 'title' | 'status' | 'description' | 'date' | 'content' | 'type';
  /** Saved by a form, which brings the time of its Save. */
  form?: ManualPath;
  /** The rows the form says it changed. */
  formRows?: Omit<ManualDocumentMetadataSave['documentMetadata'], 'time'>;
  /** Saved at once by a switch, which brings the time of the touch. */
  action?: (time: ActionTime | null, editor: ManagedEditor, index: number, device: WorldDevice) => EditorCommitAction | Promise<EditorCommitAction>;
  /** In every document two devices' words of this field are compared by the person, or put together, whatever their times. */
  ownRule?: 'asks' | 'merges';
  /** With two or three values an "edit" can repeat the shown one and change nothing: only the comparison with an existing document holds. */
  fewValues?: true;
  at(index: number): (value: DocumentData) => DocumentData;
  read(value: DocumentData): unknown;
}

function rowField(name: string, collection: string, root: string, rowId: string, leaf: string, stamp: RowFieldStamp['field'],
  value: (index: number) => DocumentData[string] = index => `Words ${index}`, path = leaf): Field {
  return { name, collection, rowId, stamp, path: `${root}.id:${rowId}.${path}`,
    at: index => document => ({ ...document, [root]: (document[root] as DocumentData[]).map(row => ({ ...row, [leaf]: value(index) })) }),
    read: document => (document[root] as DocumentData[])[0][leaf] ?? false };
}
function pointTitle(name: string, collection: string, root: 'outline' | 'structure', child = false): Field {
  const parent = (document: DocumentData) => (document[root] as { main: (typeof point)[] }).main[0];
  const target = (document: DocumentData) => child ? parent(document).subPoints[0] : parent(document);
  return { name, collection, rowId: child ? 'child' : 'point', stamp: 'outline-title',
    path: `${root}.main.id:point${child ? '.subPoints.id:child' : ''}.text`,
    at: index => document => {
      const changed = { ...target(document), text: `Point ${index}` };
      const main = [child ? { ...parent(document), subPoints: [changed] } : changed, ...(document[root] as { main: DocumentData[] }).main.slice(1)];
      return { ...document, [root]: { ...(document[root] as DocumentData), main } };
    },
    read: document => target(document).text };
}
function dateField(name: string, detail: Detail, leaf: string, value?: (index: number) => DocumentData[string], path = leaf): Field {
  return { ...rowField(name, 'sermons', 'preachDates', 'day', leaf, 'preach-date-notes', value, path), stamp: undefined, detail };
}
export const city = dateField('the city of a preaching date', 'churchCity', 'church', index => ({ ...church, city: `City ${index}` }), 'church.city');
export const otherChurch = dateField('the church of a preaching date', 'church', 'church', index => ({ id: `church-${index}`, name: `Church ${index}`, city: `City ${index}` }));
export const fields: Field[] = [
  rowField('the text of a thought', 'sermons', 'thoughts', 'card', 'text', 'thought-text'),
  rowField('the lock of a thought', 'sermons', 'thoughts', 'card', 'isLocked', 'thought-lock', index => index % 2 === 1),
  rowField('the place of a thought', 'sermons', 'thoughts', 'card', 'outlinePointId', 'thought-placement', index => `place-${index}`, 'outlineLocation'),
  pointTitle('the title of a point', 'sermons', 'outline'),
  pointTitle('the title of a sub-point', 'sermons', 'outline', true),
  dateField('the notes of a preaching date', 'notes', 'notes'),
  dateField('the audience of a preaching date', 'audience', 'audience'),
  city, otherChurch,
  pointTitle('the title of a template point', 'planTemplates', 'structure'),
  pointTitle('the title of a template sub-point', 'planTemplates', 'structure', true),
  rowField('the title of a block', 'groups', 'templates', 'block', 'title', 'group-block-title'),
  rowField('the content of a block', 'groups', 'templates', 'block', 'content', 'group-block-content'),
  rowField('the status of a block', 'groups', 'templates', 'block', 'status', 'group-block-status', index => index % 2 ? 'filled' : 'draft'),
  rowField('the title of a step', 'groups', 'flow', 'step', 'instanceTitle', 'group-step-title'),
  rowField('the notes of a step', 'groups', 'flow', 'step', 'instanceNotes', 'group-step-notes'),
  rowField('the duration of a step', 'groups', 'flow', 'step', 'durationMin', 'group-step-duration', index => 10 + index),
  rowField('the title of a council section', 'councils', 'topics', 'topic', 'title', 'council-topic-title'),
  rowField('the summary of a council section', 'councils', 'topics', 'topic', 'summary', 'council-topic-summary'),
  { name: 'the words of a council question', collection: 'councils', rowId: councilTopicTextId('topic', 'question', 'question'), stamp: 'council-topic-text',
    path: 'topics.id:topic.questions.id:question.question',
    at: index => document => ({ ...document, topics: (document.topics as DocumentData[]).map(row => ({ ...row, questions: [{ id: 'question', question: `Words ${index}` }] })) }),
    read: document => ((document.topics as DocumentData[])[0].questions as DocumentData[])[0].question },
  { ...rowField('the outcome of a council section', 'councils', 'topics', 'topic', 'decision', 'council-topic-outcome', undefined, 'outcome'), ownRule: 'asks' },
];

function sermonField(name: string, path: string[], value: (index: number) => DocumentData[string] = index => `Words ${index}`): Field {
  return { name, collection: 'sermons', rowId: '', path: path.join('.'), form: path,
    at: index => document => writeField(document, path, { exists: true, value: value(index) }),
    read: document => path.reduce<unknown>((found, key) => (found as DocumentData | undefined)?.[key], document) };
}
export const sermonFields: Field[] = [
  sermonField('the title of a sermon', ['title']),
  { ...sermonField('the verse of a sermon', ['verse']), ownRule: 'asks' },
  sermonField('the church of a sermon', ['church'], index => ({ id: `church-${index}`, name: `Church ${index}`, city: `City ${index}` })),
  sermonField('the goal of a sermon', ['preparation', 'preachingGoal', 'type'], index => ['informative', 'proclamation', 'didactic', 'exhortative'][Math.min(index, 4) - 1]),
  sermonField('the question word of a thesis', ['preparation', 'thesis', 'questionWord']),
  sermonField('a preparation text', ['preparation', 'authorIntent']),
  { ...sermonField('the repeated words', ['preparation', 'textContext', 'repeatedWords'], index => [`word ${index}`]), ownRule: 'merges' },
];

const saved = (name: string, stamp: RowFieldStamp['field'], form: ManualPath, formRows?: Field['formRows']): Field => {
  const field = fields.find(item => item.stamp === stamp)!;
  return { ...field, name, stamp: undefined, form, formRows };
};
/** The same row fields saved by a form: the thought window, the AI review of a structure, the plan editor. */
export const formRowFields: Field[] = [
  saved('the text of a thought saved by its window', 'thought-text', ['thoughts', { id: 'card' }], { thoughtTextId: 'card' }),
  saved('the place of a thought saved by a form', 'thought-placement', ['thoughts', { id: 'card' }], { thoughtPlacementIds: ['card'] }),
  saved('the title of a point saved by a form', 'outline-title', ['outline']),
  saved('the duration of a step saved by a form', 'group-step-duration', ['flow']),
];
const councilKind = (index: number) => index % 2 ? 'info' as const : 'decision' as const;
/** What a switch of a council section shows and what it is turned to. */
function shownRow<Value extends string | boolean>(editor: ManagedEditor, time: ActionTime | null, leaf: 'kind' | 'forAssembly', after: Value) {
  const { checkpoint } = editor.getState();
  const { generation, revision } = editedVersion(checkpoint)!;
  const before = ((checkpoint.draft!.topics as DocumentData[])[0][leaf] ?? false) as Value;
  return { rowId: 'topic', before, after, generation, observedRevision: revision, time };
}
/** Lists stamp a row the way `usePlanTemplates.observeName` and `useTags.observeColor` do: the queued edit it shows, else the saved copy. */
export async function shownInList(device: WorldDevice, resource: ResourceRef, submitted: (row: CollectionDocumentView) => { generation: string; revision: number; requestId?: string } | undefined) {
  const { documents, snapshots } = await device.engine.readCollection(resource.collection);
  const row = documents?.find(item => item.resource.id === resource.id);
  const queued = row && submitted(row);
  const saved = row?.acknowledged?.metadata ?? snapshots.find(item => item.resource.id === resource.id)?.metadata;
  return queued ?? (saved ? { generation: saved.generation, revision: saved.revision } : undefined);
}
/** Renamed or recoloured in a list, where the document itself is not open. */
export const listFields: Field[] = [
  { name: 'the name of a plan template', collection: 'planTemplates', rowId: '', path: 'name',
    at: index => document => ({ ...document, name: `Template ${index}` }), read: document => document.name,
    action: async (time, editor, _index, device) => {
      const { confirmed, draft } = editor.getState().checkpoint, title = draft!.name as string;
      const seen = await shownInList(device, confirmed.resource, row => row.submittedTitle?.title === title ? row.submittedTitle : undefined);
      return { kind: 'plan-template-name', name: { time, seen: { title, ...seen! } } };
    } },
  { name: 'the colour of a tag', collection: 'tags', rowId: '', path: 'color',
    at: index => document => ({ ...document, color: `#00000${index}` }), read: document => document.color,
    action: async (time, editor, _index, device) => {
      const { confirmed, draft } = editor.getState().checkpoint, color = draft!.color as string;
      const seen = await shownInList(device, confirmed.resource, row => row.submittedColor?.color === color ? row.submittedColor : undefined);
      return { kind: 'tag-color', color: { time, seen: { color, ...seen! } } };
    } },
];
export const switchFields: Field[] = [
  { ...sermonField('a confirmation of the preparation', ['preparation', 'spiritual', 'readAndPrayedConfirmed'], index => index % 2 === 1), form: undefined, fewValues: true,
    action: time => ({ kind: 'sermon-preparation-check', field: 'readAndPrayedConfirmed', time }) },
  { ...rowField('the kind of a council section', 'councils', 'topics', 'topic', 'kind', 'council-topic-title', councilKind), stamp: undefined, fewValues: true,
    action: (time, editor, index) => ({ kind: 'council-topic-kind', topicKind: shownRow(editor, time, 'kind', councilKind(index)) }) },
  { ...rowField('the assembly flag of a council section', 'councils', 'topics', 'topic', 'forAssembly', 'council-topic-title', index => index % 2 === 1), stamp: undefined, fewValues: true,
    action: (time, editor, index) => ({ kind: 'council-assembly', flag: shownRow(editor, time, 'forAssembly', index % 2 === 1) }) },
  { name: 'the status of a prayer', collection: 'prayerRequests', rowId: '', path: 'status', fewValues: true,
    at: index => document => ({ ...document, status: ['active', 'answered', 'not_answered'][index % 3] }), read: document => document.status,
    action: time => ({ kind: 'prayer-status', status: { time, fields: ['status'] } }) },
];

const typedField = (name: string, collection: string, typed: NonNullable<Field['typed']>, value: (index: number) => DocumentData[string], fewValues?: true): Field =>
  ({ name, collection, rowId: '', path: typed, typed, fewValues, at: index => document => ({ ...document, [typed]: value(index) }), read: document => document[typed] });
const words = (index: number) => `Words ${index}`;
/** The document's own fields typed on its page, each saved by itself. */
export const typedFields: Field[] = [
  typedField('the title of a group', 'groups', 'title', words),
  typedField('the status of a group', 'groups', 'status', index => ['draft', 'active', 'completed'][index % 3], true),
  typedField('the description of a group', 'groups', 'description', words),
  typedField('the title of a council', 'councils', 'title', words),
  typedField('the date of a council', 'councils', 'date', index => `2026-12-${10 + index}`),
  { name: 'the end of a council', collection: 'councils', rowId: '', path: 'heldAt', fewValues: true,
    at: index => ({ heldAt: _held, ...document }) => index % 2 ? { ...document, status: 'held', heldAt: `2026-12-1${index}T12:00:00.000Z` } : { ...document, status: 'preparing' },
    read: document => document.heldAt ?? null, action: time => ({ kind: 'council-lifecycle', time }) },
  typedField('the title of a note', 'studyNotes', 'title', words),
  typedField('the text of a note', 'studyNotes', 'content', words),
  typedField('the type of a note', 'studyNotes', 'type', index => index % 2 ? 'question' : 'note', true),
];

/** The earlier words kept in the history of a document. A row names its field in a list; a single field has an entry of its own. */
export function displacedWords(world: DeviceWorld, resource: ResourceRef) {
  return world.history(resource).flatMap((entry): { name: unknown; rowId?: unknown; value: unknown }[] => {
    const words: Record<string, unknown> = { ...entry };
    if (Array.isArray(words.fields)) return (words.fields as DocumentData[]).map(({ field, rowId, value }) => ({ name: field, rowId, value }));
    return Object.keys(words).filter(key => key.startsWith('winner') && key !== 'winnerActionTime').map(key => {
      const name = key[6].toLowerCase() + key.slice(7);
      return { name, value: words[name] };
    });
  });
}

/** One edit and its Save, stamped the way the screens stamp it. */
export function writeEdit(device: WorldDevice, editor: ManagedEditor, field: Field, index: number): Promise<void> {
  return device.run(async () => {
    const time = device.clock.capture('owner') ?? null;
    if (field.action) {
      const action = await field.action(time, editor, index, device);
      return editor.commit(current => field.at(index)(current!), action);
    }
    if (field.form || field.detail) {
      const form = editor.form(`field:${field.path}`, [field.form ?? ['preachDates']]);
      await form.begin();
      await form.update(field.at(index), field.detail && { detail: field.detail, rowId: field.rowId });
      return form.save(undefined, field.form ? { documentMetadata: { ...field.formRows, time } } : time ? { rowId: field.rowId, time } : undefined);
    }
    const shown = editor.getState().checkpoint;
    await editor.edit(field.at(index)(shown.draft!), shown, field.typed ? { field: field.typed, time } : { field: field.stamp!, rowId: field.rowId, time });
    return editor.save();
  });
}
