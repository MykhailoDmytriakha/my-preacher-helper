import { PLAN_STYLES } from '@/api/clients/planTypes';
import { accountPreferencePath, ACCOUNT_PREFERENCE_TARGETS } from '@/data-engine/accountPreference';
import { captureCouncilTopicPlacement } from '@/data-engine/councilTopicPlacement';
import { councilTopicTextId, replaceCouncilTopicText } from '@/data-engine/councilTopicTextAction';
import { makeDocumentTagIntents } from '@/data-engine/documentTagCapture';
import { editedVersion } from '@/data-engine/editedVersion';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { writeField } from '@/data-engine/fieldValues';
import { captureGroupStepPlacement } from '@/data-engine/groupStepPlacement';
import { captureOutlinePointPlacement } from '@/data-engine/outlinePointPlacement';
import { captureOutlineSubpointMove } from '@/data-engine/outlineSubpointMove';
import { planCellOpening } from '@/data-engine/sermonPlanCellSession';
import { captureSourceNoteChoices, projectSourceNoteChoices } from '@/data-engine/sourceNoteLinkCapture';
import { captureStudyNoteReferenceChange } from '@/data-engine/studyNoteReferenceMerge';
import { stepGap } from '@/utils/serviceOrderStepPlacement';
import { preparationConfirmationPaths, preparationTextPaths, preparationThesisPaths } from '@/utils/preparationFieldValues';
import { placeScratchNotes } from '@/utils/scratchPlacement';
import { withSermonNoteText } from '@/utils/sermonNoteText';

import type { DeviceWorld, WorldDevice } from './deviceWorld';
import type { ManagedEditor } from '@/data-engine/engine';
import type { RowFieldStamp } from '@/data-engine/rowFieldAutosave';
import type { ManualDocumentMetadataSave, ManualFieldInput, ManualPath } from '@/data-engine/manualScope';
import type { SessionCheckpoint } from '@/data-engine/session';
import type { ActionTime } from '@/data-engine/actionClock';
import type { CollectionDocumentView } from '@/data-engine/collectionView';
import type { DocumentData, EditorCommitAction, Json, ResourceRef } from '@/data-engine/types';
import type { ScratchNote, SermonOutline } from '@/models/models';
import type { SermonNoteTarget } from '@/utils/sermonNoteText';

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
  series: { ...common, title: 'Series', theme: 'Series', bookOrTopic: 'John', description: 'Words', sermonIds: [], items: [], status: 'draft', color: '#000000' },
  hardQuestionThemes: { ...common, title: 'Theme', intro: 'Words', rank: 0 },
  hardQuestions: { ...common, title: 'Question', rank: 0, short: 'Words', detail: 'Words', differ: 'Words', alternates: ['Other words'] },
};
const passage = { id: 'passage', book: 'John', chapter: 1, fromVerse: 1 };
const listedComment: DocumentData = { ...initial.studyNotes, type: 'comment', paragraph: false, scriptureRefs: [passage] };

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
  action?: (time: ActionTime | null, editor: ManagedEditor, index: number, device: WorldDevice) => EditorCommitAction | undefined | Promise<EditorCommitAction | undefined>;
  /** In every document two devices' words of this field are compared by the person, or put together, whatever their times. */
  ownRule?: 'asks' | 'merges';
  /** With two or three values an "edit" can repeat the shown one and change nothing: only the comparison with an existing document holds. */
  fewValues?: true;
  at(index: number): (value: DocumentData) => DocumentData;
  read(value: DocumentData): unknown;
  /** The document this field is edited in, when the shared one of its collection is not enough. */
  opening?: DocumentData;
  /** The slot of the page's editor, when the engine treats it in a special way. */
  slot?: string;
  /** Documents that stand beside it. */
  beside?: readonly { ref: ResourceRef; value: DocumentData }[];
  /** Saved through another document, so this one shows the edit only once the server has answered. */
  apart?: true;
  /** What a history entry keeps of `value`, when that is not the value itself. */
  keeps?(entry: DocumentData, value: unknown): boolean;
  /** The engine call the screen makes, when it is none of the calls above. */
  write?(edit: FieldWrite): Promise<unknown>;
}
/** One edit on one device: the field's value number `index`, at the moment `time`, over what the screen shows. */
export interface FieldWrite {
  device: WorldDevice; editor: ManagedEditor; field: Field; index: number; time: ActionTime | null;
  shown: SessionCheckpoint; draft: DocumentData; version: { generation: string; revision: number };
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
export const city: Field = { ...dateField('the city of a preaching date', 'churchCity', 'church', index => ({ ...church, city: `City ${index}` }), 'church.city'),
  keeps: (entry, value) => entry.field === 'churchCity' && entry.value === (value as DocumentData).city };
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
  sermonField('the verse of a sermon', ['verse']),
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
type ListedText = { value: string; generation: string; revision: number; requestId?: string };
/** The screen of a list names the words it showed and the version they came from (`observeTitle`, `observeType`, `observeText`). */
async function shownWords(editor: ManagedEditor, device: WorldDevice, leaf: string, submitted: (row: CollectionDocumentView) => Partial<ListedText> | undefined) {
  const { confirmed, draft } = editor.getState().checkpoint, value = draft![leaf] as string;
  const seen = await shownInList(device, confirmed.resource, row => { const item = submitted(row); return item?.value === value ? item as ListedText : undefined; });
  return seen && { value, generation: seen.generation, revision: seen.revision, ...(seen.requestId && { requestId: seen.requestId }) };
}
const listed = (name: string, collection: string, leaf: string, value: (index: number) => DocumentData[string], action: Field['action'], rest: Partial<Field> = {}): Field =>
  ({ name, collection, rowId: '', path: leaf, at: index => document => ({ ...document, [leaf]: value(index) }), read: document => document[leaf], action, ...rest });
const title = async (editor: ManagedEditor, device: WorldDevice) => {
  const shown = await shownWords(editor, device, 'title', ({ submittedTitle }) => submittedTitle && { ...submittedTitle, value: submittedTitle.title });
  if (!shown) return;
  const { value, ...seen } = shown;
  return { title: value, ...seen };
};
const prayerText = (name: string, leaf: 'description' | 'answerText') => listed(name, 'prayerRequests', leaf, index => `Words ${index}`, async (time, editor, _index, device) => {
  const shown = await shownWords(editor, device, leaf, row => { const item = row.submittedPrayerText?.[leaf]; return item && { ...item, value: item.value.value as string }; });
  if (!shown) return;
  const { value, ...seen } = shown;
  return { kind: 'prayer-text', text: { time, openings: { [leaf]: { ...seen, value: { exists: true, value } } } } };
}, { opening: { ...initial.prayerRequests, [leaf]: 'Words' } });
const toggled = (tags: string[], tag: string) => tags.includes(tag) ? tags.filter(item => item !== tag) : [...tags, tag];
const listedTag = (name: string, collection: string): Field => ({ name, collection, rowId: '', path: 'tags', ownRule: 'merges',
  at: index => document => ({ ...document, tags: toggled((document.tags ?? []) as string[], `tag ${index}`) }), read: document => document.tags ?? [],
  action: async (time, editor, index, device) => {
    const { confirmed, draft } = editor.getState().checkpoint, tags = (draft!.tags ?? []) as string[];
    const seen = await shownInList(device, confirmed.resource, row => row.submittedTagBasis);
    const tagMembership = seen && makeDocumentTagIntents(tags, toggled(tags, `tag ${index}`), seen, time);
    return tagMembership && { kind: 'document-tags', tagMembership };
  } });
/** Saved from a list or from a window that opened on a row of that list. */
export const listedFields: Field[] = [
  listedTag('a tag of a note', 'studyNotes'), listedTag('a tag of a prayer', 'prayerRequests'),
  listed('the title of a note saved from a list', 'studyNotes', 'title', index => `Words ${index}`,
    async (time, editor, _index, device) => { const seen = await title(editor, device); return seen && { kind: 'study-note-title', title: { time, seen } }; }),
  listed('the type of a note saved from a list', 'studyNotes', 'type', index => index % 2 ? 'question' : 'note', async (time, editor, _index, device) => {
    const shown = await shownWords(editor, device, 'type', ({ submittedNoteType }) => submittedNoteType && { ...submittedNoteType, value: submittedNoteType.type });
    if (!shown) return;
    const { value, ...seen } = shown;
    return { kind: 'study-note-type', type: { time, seen: { type: value as 'note' | 'question', ...seen } } };
  }, { fewValues: true }),
  listed('the title of a prayer', 'prayerRequests', 'title', index => `Words ${index}`,
    async (time, editor, _index, device) => { const seen = await title(editor, device); return seen && { kind: 'prayer-title', title: { time, seen } }; }),
  prayerText('the text of a prayer', 'description'), prayerText('the answer to a prayer', 'answerText'),
  listed('the kind of a comment', 'studyNotes', 'paragraph', index => index % 2 === 1, async (time, editor, index, device) => {
    const { confirmed, draft } = editor.getState().checkpoint;
    if (draft!.paragraph === (index % 2 === 1)) return;
    const kind = { exists: true, value: draft!.paragraph as boolean }, reference = { exists: true, value: draft!.scriptureRefs };
    const seen = await shownInList(device, confirmed.resource, row => row.submittedCommentKind?.kind.value === kind.value ? row.submittedCommentKind : undefined);
    return seen && { kind: 'comment-kind', commentKind: { time, seen: { ...seen, kind, reference } } };
  }, { opening: listedComment, fewValues: true }),
  { ...listed('the place of a comment', 'studyNotes', 'scriptureRefs', index => [{ ...passage, chapter: 1 + index }], async (time, editor, _index, device) => {
    const { confirmed, draft } = editor.getState().checkpoint;
    const [value] = draft!.scriptureRefs as DocumentData[], reference = { exists: true, value }, paragraph = { exists: true, value: draft!.paragraph };
    const seen = await shownInList(device, confirmed.resource, row => JSON.stringify(row.submittedCommentPlace?.reference.value) === JSON.stringify(value) ? row.submittedCommentPlace : undefined);
    return seen && { kind: 'comment-place', commentPlace: { time, seen: { ...seen, reference, paragraph } } };
  }, { opening: listedComment }), read: document => (document.scriptureRefs as DocumentData[])[0].chapter },
  listed('the mode of a plan', 'sermons', 'planMode', index => ['manual', 'ai', 'note'][index % 3],
    (time, editor) => { const seen = editor.getSermonPlanModeOpening!(editor.getState().checkpoint); return seen && { kind: 'sermon-plan-mode', mode: { time, seen } }; }, { fewValues: true }),
];
const formField = (name: string, collection: string, leaf: string, value: (index: number) => DocumentData[string] = index => `Words ${index}`, rest: Partial<Field> = {}): Field =>
  ({ ...listed(name, collection, leaf, value, undefined), form: [leaf], ...rest });
/** The windows of a series, a theme and a hard question. */
export const windowFields: Field[] = [
  formField('the title of a series', 'series', 'title'), formField('the book of a series', 'series', 'bookOrTopic'),
  formField('the description of a series', 'series', 'description'), formField('the colour of a series', 'series', 'color', index => `#00000${index}`),
  formField('the status of a series', 'series', 'status', index => ['draft', 'active', 'completed'][index % 3], { fewValues: true }),
  formField('the title of a theme', 'hardQuestionThemes', 'title'), formField('the introduction of a theme', 'hardQuestionThemes', 'intro'),
  formField('the title of a hard question', 'hardQuestions', 'title'), formField('the short answer of a hard question', 'hardQuestions', 'short'),
  formField('the detail of a hard question', 'hardQuestions', 'detail'), formField('the other views of a hard question', 'hardQuestions', 'differ'),
  formField('the other wordings of a hard question', 'hardQuestions', 'alternates', index => [`Wording ${index}`], { ownRule: 'merges' }),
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
    at: index => ({ heldAt: _held, ...document }) => index % 2 ? { ...document, status: 'held', heldAt: `2026-12-${10 + index}T12:00:00.000Z` } : { ...document, status: 'preparing' },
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
    if (field.write) {
      const shown = editor.getState().checkpoint, { generation, revision } = editedVersion(shown)!;
      await field.write({ device, editor, field, index, time, shown, draft: shown.draft!, version: { generation, revision } });
      return;
    }
    if (field.action) {
      const action = await field.action(time, editor, index, device);
      return action ? editor.commit(current => field.at(index)(current!), action) : editor.commit(current => field.at(index)(current!));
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

/**
 * THE REST OF WHAT A PERSON CAN EDIT. Each row writes through the same engine call as its screen, named beside it. A call that
 * passes no time is written without one here too: that is how the screen makes it.
 */
type Rows = DocumentData[];
const rowsAt = (document: DocumentData, root: string) => document[root] as Rows;
const patchRow = (document: DocumentData, root: string, id: string, patch: DocumentData) =>
  ({ ...document, [root]: rowsAt(document, root).map(row => row.id === id ? { ...row, ...patch } : row) }) as DocumentData;
const rowOf = (document: DocumentData, root: string, id: string) => rowsAt(document, root).find(row => row.id === id);
const order = (rows: Rows) => rows.map(row => row.id).join(' ');
const movedTo = (rows: Rows, id: string, index: number) => {
  const others = rows.filter(row => row.id !== id);
  return [...others.slice(0, index), rows.find(row => row.id === id)!, ...others.slice(index)];
};
/** Committed at once, the way `useDocumentActions().commit` and `document.commit` do. */
const committed = (action?: (edit: FieldWrite, after: DocumentData) => EditorCommitAction | undefined) => (edit: FieldWrite) => {
  const update = edit.field.at(edit.index), capture = action?.(edit, update(edit.draft));
  return capture ? edit.editor.commit(current => update(current!), capture) : edit.editor.commit(current => update(current!));
};
/** Typed into the page: staged with an optional stamp and saved by the autosave. */
const typedIn = (stamp?: (edit: FieldWrite) => Record<string, unknown>) => async ({ editor, field, index, shown, draft, ...edit }: FieldWrite) => {
  const fieldStamp = stamp?.({ editor, field, index, shown, draft, ...edit });
  await (fieldStamp ? editor.edit(field.at(index)(draft), shown, fieldStamp as never) : editor.edit(field.at(index)(draft), shown));
  await editor.save();
};
type FormSave = Parameters<ReturnType<ManagedEditor['form']>['save']>[1];
/** A window with a Save button. */
const inForm = (slot: string, selection: readonly ManualPath[], save: (edit: FieldWrite) => FormSave, input?: (edit: FieldWrite) => ManualFieldInput) =>
  async (edit: FieldWrite) => {
    const form = edit.editor.form(slot, selection);
    await form.begin();
    await form.update(edit.field.at(edit.index), input?.(edit));
    await form.save(undefined, save(edit));
  };
const timed = ({ time }: FieldWrite): FormSave => ({ documentMetadata: { time } });
/** A place in a list is kept as the neighbours it had. */
const keepsPlace = (entry: DocumentData) => Boolean(entry.earlier && entry.kept);
const keepsTag = (entry: DocumentData, value: unknown) => (entry.tag ?? entry.field) === 'grace' && entry.value === (value as string[]).includes('grace');

const sermonBase = { ...common, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12' };
const cards = ['card', 'second', 'third', 'fourth'];
const board = { introduction: [], main: cards, conclusion: [], ambiguous: [] };
const sketch = { id: 'sketch', text: 'Sketch', createdAt: day };
const planNodes = ['node', 'node-b', 'node-c', 'node-d'].map(id => ({ id, title: id }));
const subPoints = ['sub-a', 'sub-b', 'sub-c', 'sub-d'].map((id, index) => ({ id, text: id, position: 1000 * (index + 1) }));
const richSermon: DocumentData = { ...sermonBase, structure: board, thoughtsBySection: board,
  thoughts: cards.map(id => ({ id, text: id, tags: ['kept'], date: '2026-12-07', outlinePointId: 'point' })),
  outline: { introduction: [], main: [{ id: 'point', text: 'Point', note: 'Reminder', subPoints }, ...places], conclusion: [] },
  scratch: [sketch, { ...sketch, id: 'other', text: 'Other' }], planText: { point: 'Plan words' }, planMode: 'manual', sourceNoteIds: ['kept'],
  preachDates: rowsAt(initial.sermons, 'preachDates'),
  preparation: { exegeticalPlan: planNodes.map(node => ({ ...node, children: [] })), homileticPlan: { updatedPlan: planNodes, sermonPlan: planNodes } } };
const linkedNotes = ['kept', 'linked'].map(id => ({ ref: { collection: 'studyNotes', id }, value: { ...initial.studyNotes, title: id } as DocumentData }));
const inRichSermon = (name: string, path: string, rest: Pick<Field, 'at' | 'read' | 'write'> & Partial<Field>): Field =>
  ({ name, collection: 'sermons', rowId: '', path, opening: richSermon, beside: linkedNotes, ...rest });
const outlineOf = (document: DocumentData, root = 'outline') => document[root] as unknown as SermonOutline;
const noteText = (target: SermonNoteTarget) => committed(({ shown, draft, field, time }) => ({ kind: 'sermon-note-text', time, opening: {
  sermonId: shown.confirmed.resource.id, generation: shown.confirmed.metadata?.generation ?? null, pending: Object.keys(shown.pending),
  observedRevision: shown.confirmed.metadata?.revision ?? null, target, text: field.read(draft) as string } }));
const homiletic = (list: 'updatedPlan' | 'sermonPlan', plan: (rows: Rows, index: number) => Rows, read: (rows: Rows) => unknown, moves = false) => {
  const path = ['preparation', 'homileticPlan', list];
  const rows = (document: DocumentData) => path.reduce<unknown>((found, key) => (found as DocumentData)[key], document) as Rows;
  return { at: (index: number) => (document: DocumentData) => writeField(document, path, { exists: true, value: plan(rows(document), index) as unknown as Json }),
    read: (document: DocumentData) => read(rows(document)), ...(moves && { keeps: keepsPlace }),
    write: inForm(`prep-${path.slice(1).join('-')}`, [path], timed, moves ? () => ({ homileticMove: { list, rowId: 'node' } }) : undefined) };
};
const pointOrder = (root: 'outline' | 'structure', storeBeforeShowing: boolean): Pick<Field, 'at' | 'read' | 'write' | 'keeps'> => ({
  keeps: keepsPlace,
  at: index => document => ({ ...document, [root]: { ...(document[root] as DocumentData), main: movedTo(outlineOf(document, root).main as unknown as Rows, 'point', index) } }),
  read: document => order(outlineOf(document, root).main as unknown as Rows).split(' ').slice(0, 5).join(' '),
  write: committed(({ draft, version, time }, after) => ({ kind: 'outline-point-placement', ...(storeBeforeShowing && { storeBeforeShowing: true }),
    move: captureOutlinePointPlacement(outlineOf(draft, root), outlineOf(after, root), 'point', version.generation, version.revision, time)! })) });
const subPointOrder = (root: 'outline' | 'structure', storeBeforeShowing: boolean): Pick<Field, 'at' | 'read' | 'write' | 'keeps'> => {
  const children = (document: DocumentData) => outlineOf(document, root).main.find(item => item.id === 'point')!.subPoints as unknown as Rows;
  return { keeps: keepsPlace,
    at: index => document => {
      const moved = movedTo(children(document), 'sub-a', index);
      const at = moved.findIndex(row => row.id === 'sub-a'), around = [moved[at - 1]?.position, moved[at + 1]?.position] as (number | undefined)[];
      const position = around[0] === undefined ? around[1]! / 2 : around[1] === undefined ? around[0] + 1000 : (around[0] + around[1]) / 2;
      return patchOutline(document, root, 'point', { subPoints: moved.map(row => row.id === 'sub-a' ? { ...row, position } : row) });
    },
    read: document => order(children(document)),
    write: committed(({ draft, version, time }, after) => ({ kind: 'outline-subpoint-placement', ...(storeBeforeShowing && { storeBeforeShowing: true }),
      move: captureOutlineSubpointMove(draft[root], after[root], 'sub-a', version.revision, time)! })) };
};
function patchOutline(document: DocumentData, root: string, id: string, patch: DocumentData): DocumentData {
  const outline = document[root] as DocumentData;
  return { ...document, [root]: { ...outline, main: (outline.main as Rows).map(row => row.id === id ? { ...row, ...patch } : row) } };
}
const scriptureRef = (index: number) => ({ id: 'ref', bible: 'kjv', book: 'John', chapter: index + 1 });
const preachStatus = (index: number) => index % 2 ? 'preached' : 'planned';

/** `/sermons/[id]` and its structure, plan, scratch and preparation pages. */
export const moreSermonFields: Field[] = [
  inRichSermon('the day of a preaching date', 'preachDates.id:day.date', { // EnginePreachDateModal, edit
    at: index => document => patchRow(document, 'preachDates', 'day', { date: `2026-12-${10 + index}` }), read: document => rowOf(document, 'preachDates', 'day')?.date,
    write: inForm('preach-date:edit:day', [['preachDates'], ['isPreached']], ({ time }) => time ? { rowId: 'day', time } : undefined) }),
  inRichSermon('the planned day in the sermon card', 'preachDates.id:day.date', { // EngineEditSermonModal
    at: index => document => patchRow(document, 'preachDates', 'day', { date: `2026-12-${10 + index}` }), read: document => rowOf(document, 'preachDates', 'day')?.date,
    write: inForm('sermon-metadata', ['title', 'verse', 'church', 'preachDates'].map(field => [field]), ({ time, index }) => ({ documentMetadata: { time,
      ...(time && { dateAction: { rowId: 'day', after: `2026-12-${10 + index}`, time } }) } })) }),
  inRichSermon('the preached mark of a date', 'preachDates.id:day.status', { // EnginePreachDateModal, mark and unmark
    at: index => document => ({ ...patchRow(document, 'preachDates', 'day', { status: preachStatus(index) }), isPreached: index % 2 === 1 }),
    read: document => rowOf(document, 'preachDates', 'day')?.status,
    write: inForm('preach-date:mark:day', [['preachDates'], ['isPreached']], ({ index, time }) => ({ preachStatus: index % 2
      ? { status: 'preached', rowId: 'day', time } : { status: 'planned', time } })) }),
  inRichSermon('a tag of a thought', 'thoughts.id:card.tags', { // EngineThoughtModal
    at: index => document => patchRow(document, 'thoughts', 'card', { tags: index % 2 ? ['kept', 'grace'] : ['kept'] }), read: document => rowOf(document, 'thoughts', 'card')?.tags,
    write: inForm('thought:card', [['thoughts', { id: 'card' }]], ({ time }) => ({ documentMetadata: { time, thoughtTagId: 'card', thoughtTextId: 'card' } })), keeps: keepsTag }),
  inRichSermon('the key fragments of a thought', 'thoughts.id:card.keyFragments', { // KeyFragmentsModal -> updateThought
    at: index => document => patchRow(document, 'thoughts', 'card', { keyFragments: [`Words ${index}`] }), read: document => rowOf(document, 'thoughts', 'card')?.keyFragments, write: typedIn(({ time }) => ({ field: 'thought-fragments', rowId: 'card', time })) }),
  inRichSermon('the order of the thoughts of a point', 'structure.main', { // useThoughtMover -> updateStructure, handMove
    at: index => document => { const main = movedTo(cards.map(id => ({ id })).sort((a, b) => ((document.structure as DocumentData).main as string[]).indexOf(a.id)
      - ((document.structure as DocumentData).main as string[]).indexOf(b.id)), 'card', index).map(row => row.id as string);
    const next = { ...(document.structure as DocumentData), main }; return { ...document, structure: next, thoughtsBySection: next }; },
    read: document => ((document.structure as DocumentData).main as string[]).join(' '),
    keeps: keepsPlace, write: async ({ editor, field, index, shown, time }) => {
      await editor.storeStructureEdit!(current => field.at(index)(current!), shown, { field: 'thought-placement', rowIds: ['card'], time });
      await editor.save();
    } }),
  inRichSermon('the words of a sketch', 'scratch.id:sketch.text', { // captureScratchText -> captureSermonNoteText
    at: index => document => withSermonNoteText(document, { kind: 'scratch', id: 'sketch', createdAt: day }, `Words ${index}`)!, read: document => rowOf(document, 'scratch', 'sketch')?.text,
    write: noteText({ kind: 'scratch', id: 'sketch', createdAt: day }) }),
  inRichSermon('the old reminder of a point', 'outline.main.id:point.note', { // captureNoteEdit -> captureSermonNoteText
    at: index => document => withSermonNoteText(document, { kind: 'point', id: 'point' }, `Words ${index}`)!, read: document => outlineOf(document).main.find(item => item.id === 'point')?.note,
    write: noteText({ kind: 'point', id: 'point' }) }),
  inRichSermon('the old reminder of a sub-point', 'outline.main.id:point.subPoints.id:sub-a.note', {
    at: index => document => withSermonNoteText(document, { kind: 'subpoint', id: 'sub-a' }, `Words ${index}`)!,
    read: document => outlineOf(document).main.find(item => item.id === 'point')?.subPoints?.find(item => item.id === 'sub-a')?.note ?? null,
    write: noteText({ kind: 'subpoint', id: 'sub-a' }) }),
  inRichSermon('the place of a sketch', 'scratch.id:sketch.outlinePointId', { keeps: keepsPlace, // placeScratchNotes
    at: index => document => ({ ...document, scratch: placeScratchNotes(document.scratch as unknown as ScratchNote[], ['sketch'],
      { section: 'main', pointId: `place-${index}`, subPointId: null }) as unknown as Json }), read: document => rowOf(document, 'scratch', 'sketch')?.outlinePointId ?? null,
    write: committed(({ index, time }) => ({ kind: 'sermon-scratch-placement', move: { ids: ['sketch'], place: { section: 'main', pointId: `place-${index}`, subPointId: null }, beforeId: null, time } })) }),
  inRichSermon('the order of the points', 'outline.main', pointOrder('outline', true)), // updateSermonOutline, pointMove
  inRichSermon('the order of the sub-points', 'outline.main.id:point.subPoints', subPointOrder('outline', true)), // updateSermonOutline, subPointMove
  inRichSermon('the plan text of a point', 'planText.point', { // PlanCellEditor
    at: index => document => ({ ...document, planText: { ...(document.planText as DocumentData), point: `Words ${index}` } }), read: document => (document.planText as DocumentData).point,
    write: async ({ editor, index, shown, draft, time }) => {
      await editor.editPlanCell(planCellOpening(shown, 'point', (draft.planText as DocumentData).point as string)!, `Words ${index}`, undefined, undefined, time);
      await editor.savePlanCells(['point']);
    } }),
  inRichSermon('the way the plan is made', 'planMode', { // preparePlanMode -> sermon-plan-mode
    at: index => document => ({ ...document, planMode: ['manual', 'ai', 'note'][index % 3] }), read: document => document.planMode,
    write: committed(({ editor, shown, time }) => ({ kind: 'sermon-plan-mode', mode: { seen: editor.getSermonPlanModeOpening!(shown)!, time } })) }),
  ...(Object.keys(preparationTextPaths) as (keyof typeof preparationTextPaths)[]).map(key => ({ ...sermonField(`the preparation text "${key}"`, [...preparationTextPaths[key]]), opening: richSermon, beside: linkedNotes })),
  ...(Object.keys(preparationThesisPaths) as (keyof typeof preparationThesisPaths)[]).map(key => ({ ...sermonField(`the thesis field "${key}"`, [...preparationThesisPaths[key]]), opening: richSermon, beside: linkedNotes })),
  ...(Object.keys(preparationConfirmationPaths) as (keyof typeof preparationConfirmationPaths)[]).map(key => ({ ...sermonField(`the confirmation "${key}"`, [...preparationConfirmationPaths[key]], index => index % 2 === 1),
    opening: richSermon, beside: linkedNotes, form: undefined, fewValues: true as const, action: (time: ActionTime | null) => ({ kind: 'sermon-preparation-check' as const, field: key, time }) })),
  inRichSermon('the words of an exegetical point', 'preparation.exegeticalPlan.id:node.title', { // editPreparation, exegetical-point
    at: index => document => writeField(document, ['preparation', 'exegeticalPlan'], { exists: true, value: ((document.preparation as DocumentData).exegeticalPlan as Rows)
      .map(row => row.id === 'node' ? { ...row, title: `Words ${index}` } : row) as unknown as Json }),
    read: document => rowOf(document.preparation as DocumentData, 'exegeticalPlan', 'node')?.title,
    write: typedIn(({ time }) => ({ field: 'exegetical-point', nodeId: 'node', intent: 'title', time })) }),
  ...(['updatedPlan', 'sermonPlan'] as const).flatMap(list => [
    inRichSermon(`the words of a point in "${list}"`, `preparation.homileticPlan.${list}.id:node.title`, homiletic(list,
      (rows, index) => rows.map(row => row.id === 'node' ? { ...row, title: `Words ${index}` } : row), rows => rows.find(row => row.id === 'node')?.title)),
    inRichSermon(`the order of the points in "${list}"`, `preparation.homileticPlan.${list}`, homiletic(list, (rows, index) => movedTo(rows, 'node', index), order, true)),
  ]),
  inRichSermon('a linked note of a sermon', 'sourceNoteIds', { // saveSourceNoteLinks
    at: index => document => ({ ...document, sourceNoteIds: index % 2 ? ['kept', 'linked'] : ['kept'] }), read: document => document.sourceNoteIds,
    keeps: (entry, value) => entry.noteId === 'linked' && entry.linked === (value as string[]).includes('linked'),
    write: ({ editor, index, time }) => {
      const selection = captureSourceNoteChoices(editor.getSourceNoteLinkOpening!(), index % 2 ? ['kept', 'linked'] : ['kept'], ['linked'], time);
      return editor.commit(current => projectSourceNoteChoices(current!, selection.action.changes), { kind: 'sermon-source-note-links', selection });
    } }),
];

const steps = ['step', 'step-b', 'step-c', 'step-d'];
const meeting = { id: 'meeting', date: '2026-12-20', location: 'Hall', audience: 'All', createdAt: day };
const richGroup: DocumentData = { ...common, title: 'Group', status: 'draft', meetingDates: [meeting],
  templates: steps.map(id => ({ id: `block-${id}`, type: 'topic', title: id, status: 'draft', content: '', createdAt: day, updatedAt: day })),
  flow: steps.map((id, index) => ({ id, templateId: `block-${id}`, order: index + 1 })) };
const meetingField = (name: string, leaf: 'date' | 'location' | 'audience', value: (index: number) => string): Field => ({ name, collection: 'groups', rowId: 'meeting',
  path: `meetingDates.id:meeting.${leaf}`, opening: richGroup, at: index => document => patchRow(document, 'meetingDates', 'meeting', { [leaf]: value(index) }),
  read: document => rowOf(document, 'meetingDates', 'meeting')?.[leaf],
  write: async ({ device, editor, field, index, time }) => { // useGroupMeetingEditor, autosaved
    const form = editor.form('group-meeting', [['meetingDates']]);
    if (!form.getState()?.record.active) await form.begin();
    await form.update(field.at(index), leaf === 'date' ? { meetingDate: { time } } : { field: leaf, rowId: 'meeting', time }, true);
    await device.world.advance(1_500);
  } });
/** `/groups/[id]`. */
export const moreGroupFields: Field[] = [
  { name: 'the order of the steps', collection: 'groups', keeps: keepsPlace, rowId: '', path: 'flow', opening: richGroup, // moveStep
    at: index => document => ({ ...document, flow: movedTo(rowsAt(document, 'flow'), 'step', index).map((row, at) => ({ ...row, order: at + 1 })) }), read: document => order(rowsAt(document, 'flow')),
    write: committed(({ draft, version, time }, after) => ({ kind: 'group-flow-step-placement', move: captureGroupStepPlacement(draft.flow, after.flow, 'step', version.generation, version.revision, time)! })) },
  meetingField('the date of a meeting', 'date', index => `2026-12-${10 + index}`),
  meetingField('the place of a meeting', 'location', words),
  meetingField('the audience of a meeting', 'audience', words),
];

const topics = ['topic', 'topic-b', 'topic-c', 'topic-d'];
const richCouncil: DocumentData = { ...common, title: 'Council', status: 'preparing', date: day, topics: topics.map(id => ({ id, title: id, kind: 'decision',
  questions: [{ id: 'question', question: 'Question', answer: 'Answer' }], options: [{ id: 'option', text: 'Option' }] })) };
const councilText = (name: string, item: string, leaf: 'question' | 'answer' | 'option'): Field => {
  const rowId = councilTopicTextId('topic', item, leaf);
  return { name, collection: 'councils', rowId, path: `topics.id:topic.${leaf === 'option' ? 'options.id:option.text' : `questions.id:question.${leaf}`}`, stamp: 'council-topic-text', opening: richCouncil,
    at: index => document => ({ ...document, topics: replaceCouncilTopicText(document.topics, rowId, `Words ${index}`)! }),
    read: document => { const topic = rowOf(document, 'topics', 'topic')!; return leaf === 'option' ? rowOf(topic, 'options', 'option')?.text : rowOf(topic, 'questions', 'question')?.[leaf]; } };
};
/** `/care/council/[id]`. */
export const moreCouncilFields: Field[] = [
  councilText('a question of a council section', 'question', 'question'), councilText('an answer of a council section', 'question', 'answer'), councilText('an option of a council section', 'option', 'option'),
  { name: 'the option a council accepted', collection: 'councils', rowId: 'topic', path: 'topics.id:topic.acceptedOptionId', stamp: 'council-topic-outcome', // recordTopicOutcome
    opening: { ...richCouncil, topics: rowsAt(richCouncil, 'topics').map(topic => ({ ...topic, options: [1, 2, 3].map(id => ({ id: `option-${id}`, text: `Option ${id}` })) })) },
    at: index => document => patchRow(document, 'topics', 'topic', { acceptedOptionId: `option-${index}` }), read: document => rowOf(document, 'topics', 'topic')?.acceptedOptionId ?? null,
    keeps: (entry, value) => entry.acceptedOptionId === value },
  { name: 'the order of the council sections', collection: 'councils', keeps: keepsPlace, rowId: '', path: 'topics', opening: richCouncil, // moveTopic
    at: index => document => ({ ...document, topics: movedTo(rowsAt(document, 'topics'), 'topic', index) }), read: document => order(rowsAt(document, 'topics')),
    write: committed(({ draft, version, time }, after) => ({ kind: 'council-topic-placement', move: captureCouncilTopicPlacement(draft.topics, after.topics, 'topic', version.generation, version.revision, time)! })) },
];

const note: DocumentData = { ...common, title: 'Note', content: 'Words', type: 'note', tags: ['kept'], scriptureRefs: [scriptureRef(0)], isDraft: false };
const comment: DocumentData = { ...note, type: 'comment', tags: [], paragraph: false };
const analysis = (index: number) => ({ analysis: { bible: 'kjv', words: 12, cuts: index ? [index + 1] : [], links: {} }, content: `Analysis ${index}` });
const tagged = (index: number) => index % 2 ? ['kept', 'grace'] : ['kept'];
const tagMembership = ({ draft, field, index, time, version }: FieldWrite) => ({ kind: 'document-tags' as const,
  tagMembership: makeDocumentTagIntents(draft.tags, field.at(index)(draft).tags, version, time)! });
/** `/studies/[id]`, the comment window of the Bible and the analysis of a passage. */
export const moreNoteFields: Field[] = [
  { name: 'a tag of a note', collection: 'studyNotes', rowId: '', path: 'tags', opening: note, at: index => document => ({ ...document, tags: tagged(index) }), read: document => document.tags,
    keeps: keepsTag, write: committed(tagMembership) }, // changeTags
  { name: 'a Scripture reference of a note', collection: 'studyNotes', rowId: '', path: 'scriptureRefs', opening: note, at: index => document => ({ ...document, scriptureRefs: [scriptureRef(index)] }),
    read: document => rowsAt(document, 'scriptureRefs')[0]?.chapter, // changeReferences
    write: committed(({ draft, version, time }, after) => ({ kind: 'study-note-references', referenceEvidence: { shownChange: captureStudyNoteReferenceChange(draft, after)!,
      observedRevisions: { ref: version.revision }, ...(time && { times: { ref: time } }) } })) },
  { name: 'the words of a comment', collection: 'studyNotes', rowId: '', path: 'content', typed: 'content', opening: comment, at: index => document => ({ ...document, content: `Words ${index}` }), read: document => document.content },
  { name: 'the kind of a comment', collection: 'studyNotes', rowId: '', path: 'paragraph', opening: comment, at: index => document => ({ ...document, paragraph: index % 2 === 1 }), read: document => document.paragraph,
    write: typedIn(({ time }) => ({ field: 'paragraph', time })) },
  { name: 'the place of a comment', collection: 'studyNotes', rowId: '', path: 'scriptureRefs', opening: comment, at: index => document => ({ ...document, scriptureRefs: [scriptureRef(index)] }),
    read: document => rowsAt(document, 'scriptureRefs')[0]?.chapter, write: typedIn(({ time }) => ({ field: 'scriptureRefs', time })) },
  { name: 'the analysis of a passage', collection: 'studyNotes', rowId: '', path: 'analysis', opening: { ...note, type: 'analysis', title: 'John 3:16', tags: [], ...analysis(0) }, // useAnalysisNote.lay
    at: index => document => ({ ...document, ...analysis(index) }), read: document => document.content, write: committed(({ time }) => ({ kind: 'analysis-frame', time })) },
];

const series: DocumentData = { ...common, title: 'Series', theme: 'Series', bookOrTopic: 'John', status: 'draft', color: '#000000', description: 'About', sermonIds: [], items: [] };
const seriesSelection = ['title', 'theme', 'description', 'bookOrTopic', 'status', 'color', 'startDate', 'duration'].map(field => [field]);
const seriesField = (name: string, path: string, value: (index: number) => DocumentData): Field => ({ name, collection: 'series', rowId: '', path, opening: series,
  at: index => document => ({ ...document, ...value(index) }), read: document => document[path], write: inForm('series-metadata', seriesSelection, timed) });
type Membership = Awaited<ReturnType<WorldDevice['engine']['beginMembership']>>;
const inSeriesDialog = (choose: (scope: Membership, edit: FieldWrite) => Promise<void>) => async (edit: FieldWrite) => { // SeriesMembershipDialog
  const { engine } = edit.device, scope = await engine.beginMembership();
  await choose(scope, edit);
  await scope.save(edit.time);
  engine.releaseMembership(scope.getState().record.scopeId);
};
const members = ['member', 'member-b', 'member-c', 'member-d'].map((id, index) => ({ id, type: 'sermon', refId: `${id}-sermon`, position: index + 1 }));
const memberSermons = members.map(({ refId }) => ({ ref: { collection: 'sermons', id: refId }, value: { ...initial.sermons, title: refId } as DocumentData }));
const richSeries: DocumentData = { ...series, sermonIds: members.map(member => member.refId), items: members };
/** `EngineEditSeriesModal` and `SeriesMembershipDialog`. */
export const seriesFields: Field[] = [
  { name: 'the series of a sermon', collection: 'series', rowId: '', path: 'items.refId', apart: true, opening: richSeries,
    beside: [...memberSermons, { ref: { collection: 'sermons', id: 'guest' }, value: { ...initial.sermons, title: 'Guest' } as DocumentData }],
    at: index => document => ({ ...document, items: index % 2 ? [...rowsAt(document, 'items'), { id: 'guest', type: 'sermon', refId: 'guest', position: 5 }] : rowsAt(document, 'items') }),
    read: document => rowsAt(document, 'items').some(row => row.refId === 'guest'), keeps: entry => 'former' in entry && 'current' in entry,
    write: inSeriesDialog((scope, { index }) => scope.update(index % 2 ? { kind: 'assign', targetId: 'document', refs: [{ type: 'sermon', refId: 'guest' }] }
      : { kind: 'remove', refs: [{ type: 'sermon', refId: 'guest' }] })) },
  { name: 'the order of a series', collection: 'series', rowId: '', path: 'items', apart: true, opening: richSeries, beside: memberSermons, keeps: keepsPlace,
    at: index => document => ({ ...document, items: movedTo(rowsAt(document, 'items'), 'member', index).map((row, at) => ({ ...row, position: at + 1 })) }), read: document => order(rowsAt(document, 'items')),
    write: inSeriesDialog((scope, { index }) => scope.update({ kind: 'reorder', seriesId: 'document', itemIds: movedTo(members as unknown as Rows, 'member', index).map(row => row.id as string) }, 'member')) },
  seriesField('the title of a series', 'title', index => ({ title: `Words ${index}`, theme: `Words ${index}` })),
  seriesField('the book of a series', 'bookOrTopic', index => ({ bookOrTopic: `Words ${index}` })),
  seriesField('the description of a series', 'description', index => ({ description: `Words ${index}` })),
  seriesField('the status of a series', 'status', index => ({ status: ['draft', 'active', 'completed'][index % 3] })),
  seriesField('the colour of a series', 'color', index => ({ color: `#00000${index}` })),
];

const prayer: DocumentData = { ...common, title: 'Prayer', description: 'About', status: 'answered', answeredAt: day, answerText: 'Answer', tags: ['kept'], updates: [] };
const prayerField = (name: string, path: 'title' | 'description' | 'answerText'): Field => ({ name, collection: 'prayerRequests', rowId: '', path, opening: prayer,
  at: index => document => ({ ...document, [path]: `Words ${index}` }), read: document => document[path],
  write: async edit => { // updatePrayer, setStatus with an answer
    const { device, draft, time, shown } = edit, value = draft[path] as string;
    if (path === 'title') {
      const seen = await shownInList(device, shown.confirmed.resource, row => row.submittedTitle?.title === value ? row.submittedTitle : undefined);
      return committed(() => ({ kind: 'prayer-title', title: { time, seen: { title: value, ...seen! } } }))(edit);
    }
    const seen = await shownInList(device, shown.confirmed.resource, row => row.submittedPrayerText?.[path]?.value.value === value ? row.submittedPrayerText[path] : undefined);
    return committed(() => ({ kind: 'prayer-text', text: { time, openings: { [path]: { ...seen!, value: { exists: true, value } } } } }))(edit);
  } });
/** `/prayers` and `/prayers/[id]`. */
export const morePrayerFields: Field[] = [
  prayerField('the title of a prayer', 'title'), prayerField('the description of a prayer', 'description'), prayerField('the answer to a prayer', 'answerText'),
  { name: 'a tag of a prayer', collection: 'prayerRequests', rowId: '', path: 'tags', opening: prayer, at: index => document => ({ ...document, tags: tagged(index) }), read: document => document.tags, keeps: keepsTag, write: committed(tagMembership) },
];

const orderSteps = ['step', 'step-b', 'step-c', 'step-d'];
const service: DocumentData = { ...common, title: 'Service', rank: 500, steps: orderSteps.map(id => ({ id, title: id, body: 'Words', scriptureRefs: ['John 1:1'], flagged: false })) };
const serviceInput = (name: string, input: 'orderTitle' | 'title' | 'body' | 'scriptureRefs', value: (index: number) => Json): Field => {
  const leaf = input === 'orderTitle' ? 'title' : input;
  const read = (document: DocumentData) => input === 'orderTitle' ? document.title : rowOf(document, 'steps', 'step')?.[leaf];
  return { name, collection: 'serviceOrders', rowId: 'step', path: input === 'orderTitle' ? 'title' : `steps.id:step.${leaf}`, slot: 'service-order-input', opening: service, read,
    at: index => document => input === 'orderTitle' ? { ...document, title: value(index) } : patchRow(document, 'steps', 'step', { [leaf]: value(index) }),
    write: async ({ editor, field, index, time, shown, draft, version }) => { // useServiceOrderInputDraft.stage and flush
      const typed = read(field.at(index)(draft)) as Json, scope = { before: read(draft), value: typed, time, version: { generation: version.generation, observedRevision: version.revision },
        ...(input === 'scriptureRefs' && { raw: (typed as string[]).join(', ') }), ...(input !== 'orderTitle' && { stepId: 'step' }) };
      await editor.stageServiceOrderInput(field.at(index)(draft), shown, { field: input, ...scope } as never);
      await editor.flushServiceOrderInputs();
    } };
};
const besideServices = [1000, 2000, 3000].map((rank, index) => ({ ref: { collection: 'serviceOrders', id: `service-${index}` }, value: { ...service, rank } as DocumentData }));
/** `/care/orders` and `/care/orders/[id]`. */
export const serviceFields: Field[] = [
  serviceInput('the name of a service', 'orderTitle', words), serviceInput('the title of a service step', 'title', words), serviceInput('the words of a service step', 'body', words),
  { ...serviceInput('the Scripture of a service step', 'scriptureRefs', index => [`John 1:${index + 1}`]),
    keeps: (entry, value) => (value as string[]).includes(entry.item as string) },
  { name: 'the reminder mark of a service step', collection: 'serviceOrders', rowId: 'step', path: 'steps.id:step.flagged', opening: service, // setStepFlag
    at: index => document => patchRow(document, 'steps', 'step', { flagged: index % 2 === 1 }), read: document => rowOf(document, 'steps', 'step')?.flagged ?? false,
    write: committed(({ draft, index, version, time }) => ({ kind: 'service-order-flag', flag: { rowId: 'step', before: Boolean(rowOf(draft, 'steps', 'step')?.flagged), after: index % 2 === 1,
      generation: version.generation, observedRevision: version.revision, time } })) },
  { name: 'the order of the service steps', collection: 'serviceOrders', keeps: keepsPlace, rowId: '', path: 'steps', opening: service, // captureStepPlacement
    at: index => document => ({ ...document, steps: movedTo(rowsAt(document, 'steps'), 'step', index) }), read: document => order(rowsAt(document, 'steps')),
    write: async edit => {
      const { device, shown, draft, version, time } = edit, { documents } = await device.engine.readCollection('serviceOrders');
      const row = documents?.find(item => item.resource.id === shown.confirmed.resource.id);
      const prior = row?.submittedServiceOrderStepPlacements?.findLast(pending => pending.move.placement.stepId === 'step');
      return committed((_edit, after) => ({ kind: 'service-order-step-placement', move: { generation: version.generation, shownIds: rowsAt(draft, 'steps').map(step => step.id as string),
        placement: { stepId: 'step', opening: stepGap(draft.steps as never, 'step')!, destination: stepGap(after.steps as never, 'step')!, time, observedRevision: version.revision,
          ...(prior && { predecessorOperationId: prior.requestId }) } } }))(edit);
    } },
  { name: 'the order of the services', collection: 'serviceOrders', keeps: keepsPlace, rowId: '', path: 'rank', opening: service, beside: besideServices, // moveOrder
    // The server may choose another number in the same gap.
    at: index => document => ({ ...document, rank: index * 1000 + 500 }), read: document => Math.ceil((document.rank as number) / 1000) - 1,
    write: async edit => {
      const { device, shown, draft, index, version, time } = edit, { documents, snapshots } = await device.engine.readCollection('serviceOrders');
      const anchor = (at: number) => { const found = snapshots.find(item => item.resource.id === `service-${at}`);
        return found ? { id: found.resource.id, generation: found.metadata!.generation } : null; };
      const gap = (at: number) => ({ previous: anchor(at - 1), next: anchor(at) });
      const pending = documents?.find(item => item.resource.id === shown.confirmed.resource.id)?.submittedServiceOrderPlacement;
      return committed(() => ({ kind: 'service-order-placement', move: { generation: version.generation, before: { exists: true, value: draft.rank as number }, rank: index * 1000 + 500, placement: {
        observedRevision: pending?.move.placement.observedRevision ?? version.revision, time, opening: gap(Math.ceil((draft.rank as number) / 1000) - 1), destination: gap(index),
        ...(pending && { predecessorOperationId: pending.requestId }) } } }))(edit);
    } },
];

const template: DocumentData = { ...common, name: 'Template', structure: { introduction: [], main: [{ id: 'point', text: 'Point', subPoints }, ...places.slice(0, 4)], conclusion: [] } };
/** The template editor in the settings. */
export const moreTemplateFields: Field[] = [
  { name: 'the order of the template points', collection: 'planTemplates', rowId: '', path: 'structure.main', opening: template, ...pointOrder('structure', false) },
  { name: 'the order of the template sub-points', collection: 'planTemplates', rowId: '', path: 'structure.main.id:point.subPoints', opening: template, ...subPointOrder('structure', false) },
];

const markColours = ['red', 'green', 'yellow', 'orange'];
const marked = (layer: 'm' | 'p') => (index: number) => (document: DocumentData): DocumentData => ({ ...document, verses: { ...(document.verses as DocumentData), v3_16: { [layer]: `0-3-${markColours[index]}` } } });
/** `markStore`: a stroke over the same words. */
export const markFields: Field[] = (['m', 'p'] as const).map(layer => ({ name: layer === 'm' ? 'a marker stroke in the Bible' : 'a pencil line in the Bible', collection: 'bibleMarks', rowId: '', path: 'verses.v3_16',
  opening: { ...common, bible: 'kjv', book: 'John', verses: {} }, at: marked(layer), read: document => ((document.verses as DocumentData).v3_16 as DocumentData | undefined)?.[layer] ?? null,
  keeps: (entry, value) => typeof value === 'string' && entry.colour === value.split('-')[2],
  write: committed(({ time }) => time ? { kind: 'bible-mark-stroke', time } : undefined) }));

/** `/care/word`: a topic of one's own and the passages put into a topic. Neither screen passes a time. */
export const occasionFields: Field[] = [
  { name: 'the name of an own topic', collection: 'occasionTopics', rowId: '', path: 'name', opening: { ...common, name: 'Words 0' }, at: index => document => ({ ...document, name: `Words ${index}` }), read: document => document.name,
    write: committed(({ time }) => ({ kind: 'document-metadata', time })) }, // useOccasionTopics.rename
  { name: 'the passages of an own place', collection: 'occasionPlaces', rowId: '', path: 'refs', opening: { ...common, occasionId: 'topic', refs: [1, 2].map(chapter => ({ bible: 'kjv', book: 'John', chapter })) },
    at: index => document => ({ ...document, refs: [1, 2 + index].map(chapter => ({ bible: 'kjv', book: 'John', chapter })) }), read: document => rowsAt(document, 'refs')[1].chapter,
    write: committed(({ time }) => ({ kind: 'document-metadata', time })) }, // useOccasionPlaces.replace
];

const bases = ['basis', 'basis-b', 'basis-c', 'basis-d'].map(id => ({ id, title: id, text: 'Words', scriptureRefs: ['John 1:1'] }));
const groups = ['group', 'group-b', 'group-c', 'group-d'].map(id => ({ id, title: id }));
const theme: DocumentData = { ...common, title: 'Theme', intro: 'About', rank: 500, groups, bases };
const question: DocumentData = { ...common, title: 'Question', themeId: 'theme', groupId: 'group', rank: 500, short: 'Short', detail: 'Detail', differ: 'Differ', alternates: ['Kept'], scriptureRefs: ['John 1:1'], basisIds: ['basis'] };
const besideQuestion = [{ ref: { collection: 'hardQuestionThemes', id: 'theme' }, value: theme }];
const questionForm = ['title', 'alternates', 'short', 'detail', 'differ', 'scriptureRefs', 'basisIds'].map(field => [field]);
const basisForm = ['title', 'label', 'text', 'scriptureRefs'].map(field => ['bases', { id: 'basis' }, field]);
const questionField = (name: string, path: string, value: (index: number) => Json): Field => ({ name, collection: 'hardQuestions', rowId: '', path, opening: question, beside: besideQuestion,
  at: index => document => ({ ...document, [path]: value(index) }), read: document => document[path], write: inForm('question-words', questionForm, timed) });
const basisField = (name: string, leaf: string, value: (index: number) => Json): Field => ({ name, collection: 'hardQuestionThemes', rowId: 'basis', path: `bases.id:basis.${leaf}`, opening: theme,
  at: index => document => patchRow(document, 'bases', 'basis', { [leaf]: value(index) }), read: document => rowOf(document, 'bases', 'basis')?.[leaf], write: inForm('basis:basis', basisForm, timed) });
const themeList = (name: string, root: 'groups' | 'bases', id: string): Field => ({ name, collection: 'hardQuestionThemes', rowId: '', path: root, opening: theme,
  at: index => document => ({ ...document, [root]: movedTo(rowsAt(document, root), id, index) }), read: document => order(rowsAt(document, root)), keeps: keepsPlace,
  write: committed(({ time }) => ({ kind: 'document-metadata', time, hardQuestionThemeRow: { list: root, rowId: id } })) });
/** `/care/questions`. */
export const hardQuestionFields: Field[] = [
  questionField('the words of a question', 'title', words), questionField('the short answer', 'short', words), questionField('the detailed answer', 'detail', words), questionField('where churches differ', 'differ', words),
  questionField('another wording of a question', 'alternates', index => ['Kept', `Words ${index}`]), questionField('the Scripture of a question', 'scriptureRefs', index => ['John 1:1', `John 1:${index + 1}`]),
  questionField('what a question rests on', 'basisIds', index => index % 2 ? ['basis', 'basis-b'] : ['basis']),
  { name: 'the group of a question', collection: 'hardQuestions', rowId: '', path: 'groupId', opening: question, beside: besideQuestion, // placeQuestion
    at: index => document => ({ ...document, groupId: groups[index].id, rank: 500 + index }), read: document => document.groupId,
    write: committed(({ draft, version, time }) => ({ kind: 'document-metadata', time, hardQuestionPlacementOpening: { observedRevision: version.revision,
      place: { themeId: 'theme', groupId: draft.groupId as string, rank: draft.rank as number } } })) },
  { name: 'the order of the questions', collection: 'hardQuestions', rowId: '', path: 'rank', opening: question, beside: besideQuestion, // moveQuestion -> changeQuestion
    at: index => document => ({ ...document, rank: index * 1000 + 500 }), read: document => document.rank, write: committed(({ time }) => ({ kind: 'document-metadata', time })) },
  ...['title', 'intro'].map((path): Field => ({ name: path === 'title' ? 'the title of a theme' : 'the introduction of a theme', collection: 'hardQuestionThemes', rowId: '', path, opening: theme,
    at: index => document => ({ ...document, [path]: `Words ${index}` }), read: document => document[path], write: inForm('theme-words', [['title'], ['intro']], timed) })),
  { name: 'the title of a group of questions', collection: 'hardQuestionThemes', rowId: 'group', path: 'groups.id:group.title', opening: theme, // renameGroup
    at: index => document => patchRow(document, 'groups', 'group', { title: `Words ${index}` }), read: document => rowOf(document, 'groups', 'group')?.title,
    write: async edit => {
      const { device, shown, index, time } = edit, { documents } = await device.engine.readCollection('hardQuestionThemes');
      const opening = documents?.find(item => item.resource.id === shown.confirmed.resource.id)?.groupTitleOpenings?.group;
      return committed(() => opening && { kind: 'hard-question-group-title', groupTitle: { ...opening, after: `Words ${index}`, time } })(edit);
    } },
  basisField('the title of a basis', 'title', words), basisField('the words of a basis', 'text', words), basisField('the Scripture of a basis', 'scriptureRefs', index => ['John 1:1', `John 1:${index + 1}`]),
  themeList('the order of the groups of a theme', 'groups', 'group'), themeList('the order of the bases of a theme', 'bases', 'basis'),
  { name: 'the order of the themes', collection: 'hardQuestionThemes', rowId: '', path: 'rank', opening: theme, at: index => document => ({ ...document, rank: index * 1000 + 500 }), read: document => document.rank, write: committed(({ time }) => ({ kind: 'document-metadata', time })) },
];

const preferenceValue = (field: string, index: number): Json => {
  if (field === 'firstDayOfWeek') return index % 2 ? 'monday' : 'sunday';
  if (field === 'language') return ['en', 'ru', 'uk'][index % 3];
  if (field.startsWith('preferred')) return { providerId: 'openai', modelId: `model-${index}` };
  if (field.endsWith('.history') || field.endsWith('.recent')) return 10 + index;
  if (field.endsWith('.mode')) return index % 2 ? 'all' : 'main';
  if (field.endsWith('.comments')) return index % 2 ? 'badge' : 'text';
  if (field.startsWith('reading.planVolume.')) return PLAN_STYLES[index % PLAN_STYLES.length];
  return index % 2 === 1;
};
/** `useUserSettings` and `ReadingSettingsSync`. */
export const accountFields: Field[] = ACCOUNT_PREFERENCE_TARGETS.map(({ field }): Field => {
  const path = [...accountPreferencePath(field)];
  const all = ACCOUNT_PREFERENCE_TARGETS.reduce<DocumentData>((document, target) =>
    writeField(document, [...target.path], { exists: true, value: preferenceValue(target.field, 0) }), { language: 'en', createdAt: day, updatedAt: day });
  return { name: `the setting "${field}"`, collection: 'users', rowId: '', path: path.join('.'), opening: all,
    at: index => document => writeField(document, path, { exists: true, value: preferenceValue(field, index) }),
    read: document => path.reduce<unknown>((found, key) => (found as DocumentData | undefined)?.[key], document),
    write: committed(({ time }) => ({ kind: 'account-preference', time, fields: [field] })) };
});

/** Every field of every collection a person can edit in an existing document. */
export const everyField: readonly Field[] = [...fields, ...formRowFields, ...sermonFields, ...moreSermonFields, ...moreGroupFields, ...moreCouncilFields, ...switchFields, ...listFields, ...typedFields,
  ...moreNoteFields, ...seriesFields, ...morePrayerFields, ...serviceFields, ...moreTemplateFields, ...markFields, ...occasionFields, ...hardQuestionFields, ...accountFields];

/** The document an existing field is edited in, and the page of it on one device, as its screen opens them. */
export const fieldResource = ({ collection }: Field): ResourceRef => ({ collection,
  id: collection === 'users' ? 'owner' : collection === 'bibleMarks' ? 'owner_kjv_john' : 'document' });
export async function seedField(world: DeviceWorld, field: Field): Promise<void> {
  for (const { ref, value } of field.beside ?? []) await world.seed(ref, value);
  await world.seed(fieldResource(field), field.opening ?? initial[field.collection]);
}
export async function openField(world: DeviceWorld, device: WorldDevice, field: Field): Promise<ManagedEditor> {
  const ref = fieldResource(field);
  // The account has no list: its document is read by itself.
  const lists = new Set([ref, ...(field.beside ?? []).map(item => item.ref)].map(({ collection }) => collection).filter(name => name !== 'users'));
  for (const collection of lists) await device.openList(collection);
  const editor = field.slot ? await device.run(() => device.engine.openEditor(ref, editorIdentity(device.name, ref, field.slot!, world.id('editor')))) : await device.open(ref);
  device.editors.set(`${ref.collection}/${ref.id}`, editor);
  await world.settle();
  return editor;
}
