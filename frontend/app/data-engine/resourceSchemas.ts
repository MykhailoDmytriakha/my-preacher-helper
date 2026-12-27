import { z } from 'zod';

import { providerIds } from '@/api/clients/ai/providerId';
import { PLAN_STYLES } from '@/api/clients/planTypes';
import { isFirestoreFieldName } from '@/utils/firestoreDocumentConstraints';
import { GROUP_STATUSES } from '@/utils/groupDocument';
import { groupMeetingDay } from '@/utils/groupMeeting';
import { SERVICE_ORDER_CATALOG } from '@/utils/serviceOrderCatalog';
import { preservesStudyAnalysisSource } from '@/utils/studyAnalysisSource';

import { boundedActionTime } from './actionClock';
import { equalValues } from './fieldValues';
import { keepsBasisScripture } from './hardQuestionThemeLists';
import { childIdentityIssue, childIdentityIssues, keepsExistingChildIdentities } from './legacyChildIdentity';
import { hasOneOccasionPlaceShape } from './occasionPlaceChoice';

import type { DocumentData } from './types';

const text = z.string();
const id = text.min(1);
const number = z.number().finite();
const boolean = z.boolean();
const strings = z.array(text);
const status = z.enum(['draft', 'active', 'completed']);
const section = z.enum(['introduction', 'main', 'conclusion']);
const outcome = z.enum(['excellent', 'good', 'average', 'poor']);
const object = <T extends z.ZodRawShape>(shape: T) => z.object(shape).passthrough();
/** A verse layer of Bible marks: one string of runs (`utils/bibleMarks.ts`); a list is the form tried first, 2026-10-16. */
const markRuns = z.union([text, strings]);
const optionalStrings = (keys: readonly string[]): z.ZodRawShape => Object.fromEntries(keys.map(key => [key, text.optional()]));

/** IDs are the merge identity, so duplicates would make a later edit ambiguous. */
function children<T extends z.ZodTypeAny>(schema: T) {
  return z.array(schema).superRefine((values, context) => {
    childIdentityIssues(values).forEach(issue => context.addIssue(issue));
  });
}

const subPoint = object({ id, text, position: number, note: text.optional() });
const point = object({ id, text, isReviewed: boolean.optional(), subPoints: children(subPoint).optional(), note: text.optional() });
const outline = object({ introduction: children(point), main: children(point), conclusion: children(point) }).superRefine((value, context) => {
  const ids = new Map<string, number>();
  for (const name of ['introduction', 'main', 'conclusion'] as const) {
    value[name].forEach((entry, index) => {
      for (const child of [entry, ...(entry.subPoints ?? [])]) {
        const count = (ids.get(child.id) ?? 0) + 1;
        if (count > 1) context.addIssue(childIdentityIssue('outline', child.id, count, [name, index]));
        ids.set(child.id, count);
      }
    });
  }
});
const thought = object({ id, text, tags: strings, date: text, outlinePointId: id.nullable().optional(), subPointId: id.nullable().optional(), position: number.optional(), isLocked: boolean.optional(), keyFragments: strings.optional() });
const scratch = object({ id, text, createdAt: text, section: section.optional(), outlinePointId: id.optional(), subPointId: id.optional(), source: object({ noteId: id, heading: text }).optional() });
const bySection = object({ introduction: strings, main: strings, conclusion: strings, ambiguous: strings.optional() });
const planSection = object({ outline: text, outlinePoints: z.record(text).optional() });
const plan = object({ introduction: planSection, main: planSection, conclusion: planSection });
const church = object({ id: text, name: text, city: text.optional() });
const preachDate = object({ id, date: z.union([id, z.literal('')]), status: z.enum(['planned', 'preached']).optional(), church, audience: text.optional(), notes: text.optional(), outcome: outcome.optional(), createdAt: text })
  .refine(row => row.date !== '' || row.status !== 'preached', { path: ['date'], message: 'A recorded preaching needs a day' });
const audioChunk = object({ text, sectionId: z.enum(['introduction', 'mainPart', 'conclusion']), createdAt: text, index: number.int().nonnegative(), kind: z.enum(['body', 'transition']).optional(), role: z.enum(['intro', 'bridge', 'outro']).optional() });
const audioRevision = number.int().safe().nonnegative();
const preparedAudioSet = object({
  id, revision: number.int().nonnegative(), sections: z.array(z.enum(['introduction', 'mainPart', 'conclusion'])), chunks: z.array(audioChunk),
  sectionRevisions: object({ introduction: audioRevision, mainPart: audioRevision, conclusion: audioRevision }).optional(),
});
const preparedAudioSources = object({ ai: preparedAudioSet.optional(), raw: preparedAudioSet.optional() });
const planNode: z.ZodType<{ id: string; title: string; children?: unknown[] }> = z.lazy(() => object({ id, title: text, children: children(planNode).optional() }));
const preparation = object({
  spiritual: object({ readAndPrayedConfirmed: boolean.optional() }).optional(),
  textContext: object({ ...optionalStrings(['passage', 'passageSummary', 'contextNotes']), repeatedWords: strings.optional(), readWholeBookOnceConfirmed: boolean.optional() }).optional(),
  exegeticalPlan: children(planNode).optional(),
  authorIntent: text.optional(),
  mainIdea: object(optionalStrings(['contextIdea', 'textIdea', 'argumentation'])).optional(),
  thesis: object({ ...optionalStrings(['exegetical', 'homiletical', 'oneSentence', 'questionWord', 'pluralKey', 'transitionSentence', 'sermonInOneSentence']), homileticalAnswers: object(optionalStrings(['whyPreach', 'impactOnChurch', 'practicalQuestions'])).optional() }).optional(),
  timelessTruth: text.optional(), christConnection: text.optional(),
  preachingGoal: object({ type: z.enum(['informative', 'proclamation', 'didactic', 'exhortative']).optional(), statement: text.optional() }).optional(),
  homileticPlan: object({ modernTranslation: text.optional(), updatedPlan: children(object({ id, title: text })).optional(), sermonPlan: children(object({ id, title: text })).optional() }).optional(),
});
// A place in the numbering of the Bible it was written in (`bible`), as `ScriptureRefShape` keeps it.
const placeRef = object({ bible: z.enum(['kjv', 'rst', 'ubio']), book: id, chapter: number.int().positive(), fromVerse: number.int().positive().optional(), toVerse: number.int().positive().optional(), endChapter: number.int().positive().optional(), toChapter: number.int().positive().optional() });
const scripture = object({ id, book: id, chapter: number.int().positive().optional(), toChapter: number.int().positive().optional(), endChapter: number.int().positive().optional(), toVerseChapter: number.int().positive().optional(), fromVerse: number.int().positive().optional(), toVerse: number.int().positive().optional(), text: text.optional() });
const seriesItem = object({ id, type: z.enum(['sermon', 'group']), refId: id, position: number, plannedDate: text.optional(), completedAt: text.optional() });
const block = object({ id, type: z.enum(['announcement', 'topic', 'scripture', 'questions', 'explanation', 'notes', 'prayer', 'custom']), title: text, summary: text.optional(), content: text, scriptureRefs: strings.optional(), questions: strings.optional(), status: z.enum(['empty', 'draft', 'filled']), createdAt: text, updatedAt: text });
const flowItem = object({ id, templateId: id, order: number, durationMin: number.nonnegative().nullable().optional(), instanceTitle: text.optional(), instanceNotes: text.optional() });
const meeting = object({ id, date: text, location: text.optional(), audience: text.optional(), notes: text.optional(), outcome: outcome.optional(), createdAt: text });
const councilTopic = object({
  id, title: text, kind: z.enum(['decision', 'info']).optional(), summary: text.optional(),
  questions: children(object({ id, question: text, answer: text.optional() })),
  options: children(object({ id, text })), forAssembly: boolean.optional(), discussed: boolean.optional(),
  resolution: z.enum(['postponed', 'dropped']).optional(), acceptedOptionId: id.optional(), decision: text.optional(),
  changes: z.array(object({ at: text, from: text, to: text })).optional(), carriedToCouncilId: id.optional(),
});
// A hard-question theme's groups and bases (`HardQuestionTheme` in models.ts): children merged by id.
const hardQuestionGroup = object({ id, title: text });
const hardQuestionBasis = object({ id, title: text, label: text.optional(), text: text.optional(), scriptureRefs: strings.optional() });
const orderStep = object({ id, title: text, body: text.optional(), scriptureRefs: strings.optional(), flagged: boolean.optional() });
const preference = object({ providerId: z.enum(providerIds), modelId: id });
// The reader's settings in the account (`ReadingSettings`): each part whole, every field optional.
const planVolume = z.enum(PLAN_STYLES);
const reading = object({
  trail: object({ history: number.int().positive(), recent: number.int().positive(), shown: boolean, verseStart: boolean }).partial().optional(),
  crossReferences: object({ show: boolean, inWindow: boolean, mode: z.enum(['main', 'all']), othersAsVerses: boolean }).partial().optional(),
  mine: object({ show: boolean, comments: z.enum(['text', 'badge']), marksInWindow: boolean }).partial().optional(),
  analysisHelp: object({ short: boolean }).partial().optional(),
  planVolume: object({ introduction: planVolume, main: planVolume, conclusion: planVolume }).partial().optional(),
});
const owner = { userId: id };
const timestamps = { createdAt: text, updatedAt: text };

/** Shapes mirror models.ts; defaults belong to the existing domain factories, not validation. */
const shapes: Record<string, z.ZodRawShape> = {
  studyNoteShareLinks: {
    ownerId: id, noteId: id, token: id, createdAt: text, viewCount: number.int().nonnegative(),
    authorLanguage: z.enum(['en', 'ru', 'uk']).optional(),
  },
  sermons: {
    ...owner, title: id, verse: id, date: id, thoughts: children(thought), scratch: children(scratch).optional(),
    outline: outline.optional(), thoughtsBySection: bySection.optional(), structure: bySection.optional(),
    insights: object({ topics: strings, relatedVerses: z.array(object({ reference: text, relevance: text })), possibleDirections: z.array(object({ ...optionalStrings(['area', 'suggestion', 'title', 'description', 'id']), examples: strings.optional() })), sectionHints: object({ introduction: text, main: text, conclusion: text }).optional() }).optional(),
    draft: plan.optional(), plan: plan.optional(), planText: z.record(text).optional(), planMode: z.enum(['manual', 'ai', 'note']).optional(),
    isPreached: boolean.optional(), preparation: preparation.optional(), seriesId: id.nullable().optional(), seriesPosition: number.nullable().optional(),
    sourceNoteIds: z.array(id).optional(), church: church.optional(), preachDates: children(preachDate).optional(),
    audioChunks: z.array(audioChunk).optional(),
    // Optimizing text creates partial metadata before the first audio generation.
    audioMetadata: object({ ...optionalStrings(['provider', 'voice', 'model', 'lastGenerated', 'lastOptimized']), chunksCount: number.int().nonnegative().optional(), mode: z.enum(['ai', 'raw']).optional() }).optional(),
    audioSources: preparedAudioSources.optional(),
    createdAt: text.optional(), updatedAt: text.optional(),
  },
  studyNotes: { ...owner, ...timestamps, dictationSourceIds: z.array(id).optional(), recordingSourceIds: z.array(id).optional(), content: text, title: text.optional(), scriptureRefs: children(scripture), tags: strings, isDraft: boolean, materialIds: z.array(id).optional(), type: z.enum(['note', 'question', 'comment', 'analysis']).optional(), paragraph: boolean.optional(),
    analysis: object({ bible: id, words: number.int().nonnegative(), cuts: z.array(number.int().positive()), links: z.record(number.int().nonnegative()),
      relations: z.record(object({ dir: z.enum(['fwd', 'back', 'both', 'none']), color: id })).optional(),
      drawn: z.array(number.int().nonnegative()).optional() }).optional() },
  studyMaterials: { ...owner, ...timestamps, title: id, description: text.optional(), type: z.enum(['sermon', 'study', 'group', 'guide']), noteIds: z.array(id), sections: children(object({ id, title: text, noteIds: z.array(id), connector: text.optional() })).optional() },
  groups: { ...owner, ...timestamps, title: text, description: text.optional(), status: z.enum(GROUP_STATUSES), templates: children(block), flow: children(flowItem), meetingDates: children(meeting).optional(), seriesId: id.nullable().optional(), seriesPosition: number.nullable().optional() },
  series: { ...owner, ...timestamps, title: text.optional(), description: text.optional(), theme: text, bookOrTopic: text, sermonIds: z.array(id), items: children(seriesItem).optional(), seriesKind: z.enum(['sermon', 'group', 'mixed']).optional(), startDate: text.optional(), duration: number.optional(), color: text.optional(), status },
  prayerRequests: { ...owner, ...timestamps, title: id, description: text.optional(), categoryId: id.optional(), tags: strings.optional(), status: z.enum(['active', 'answered', 'not_answered']), updates: children(object({ id, text, createdAt: text })), answeredAt: text.optional(), answerText: text.optional() },
  prayerCategories: { ...owner, createdAt: text, updatedAt: text.optional(), name: id, color: text.optional() },
  serviceOrders: { ...owner, ...timestamps, title: id, summary: text.optional(), steps: children(orderStep), rank: number, catalogKey: text.refine(value => SERVICE_ORDER_CATALOG.includes(value as typeof SERVICE_ORDER_CATALOG[number]), 'Unknown catalog identity').optional() },
  councils: { ...owner, ...timestamps, title: text, date: text.optional(), status: z.enum(['preparing', 'held']), heldAt: text.optional(), topics: children(councilTopic) },
  planTemplates: { ...owner, ...timestamps, name: id, structure: outline },
  // A run is one string "first-last-colour": Firestore keeps no array inside an array (`encodeBookMarks`).
  bibleMarks: { ...owner, ...timestamps, bible: id, book: id, verses: z.record(text, object({ m: markRuns.optional(), p: markRuns.optional() })), markedAt: z.record(text, text).optional() },
  tags: { ...owner, name: id, color: text, required: boolean, createdAt: text.optional(), updatedAt: text.optional() },
  // A place is one passage (`ref`) or a chain of them in their order (`refs`, without `ref`: the app deployed before
  // chains reads `ref` alone, so it does not see a chain and cannot remove it with a passage it shows).
  occasionPlaces: { ...owner, ...timestamps, occasionId: id, ref: placeRef.optional(), refs: z.array(placeRef).min(2).max(50).optional() },
  occasionWords: { ...owner, ...timestamps, words: z.array(id).max(24), topics: z.array(id).max(24), source: z.enum(['meaning', 'choice', 'not']), asked: id.max(40).optional(), askedAt: text.optional(), target: id.max(200).optional(), replaces: z.array(id.max(200)).max(500).optional(), clears: z.array(id.max(200)).max(500).optional() },
  occasionTopics: { ...owner, ...timestamps, name: id.max(120) },
  bibleOwnWords: {
    ...owner, ...timestamps, bible: id.max(20), verse: id.max(60), term: id.max(40),
    word: id.max(40).optional(), removedKey: id.uuid().optional(), afterRemovals: z.array(id.max(200)).max(500).optional(),
    actedAt: z.object({ earliestMs: number, latestMs: number }).strict().refine(time => Boolean(boundedActionTime(time))).optional(),
  },
  // `part` — one part of what is known (`ThoughtPart`), as text: Firestore keeps no array inside an array.
  bibleThoughts: { ...owner, ...timestamps, bible: id.max(20), phrase: id.max(2_200), part: id.max(60_000) },
  // The plan of a round is kept cell by cell, by the id of the point and of its sub-points (`PlanEdit`).
  planEdits: { ...owner, ...timestamps, sermonId: id, pointId: id, text: id.max(4_000), rank: number.int().positive(), parent: id.optional(), base: z.record(text).optional(), cells: z.record(text) },
  hardQuestionThemes: { ...owner, ...timestamps, title: id, intro: text.optional(), rank: number, groups: children(hardQuestionGroup).optional(), bases: children(hardQuestionBasis).optional() },
  hardQuestions: { ...owner, ...timestamps, title: id, themeId: text.optional(), groupId: text.optional(), rank: number, alternates: strings.optional(), short: text.optional(), detail: text.optional(), differ: text.optional(), scriptureRefs: strings.optional(), basisIds: strings.optional() },
  users: { lastSeenAt: text.optional(), language: text.optional(), email: text.optional(), displayName: text.optional(), firstDayOfWeek: z.enum(['sunday', 'monday']).optional(), enablePrepMode: boolean.optional(), enableAudioGeneration: boolean.optional(), enableStructurePreview: boolean.optional(), enableGroups: boolean.optional(), showAppVersion: boolean.optional(), reading: reading.optional(), preferredProviderId: z.enum(providerIds).optional(), preferredModelId: id.optional(), preferredTranscription: preference.optional(), preferredText: preference.optional(), preferredTts: preference.optional(), createdAt: text.optional(), updatedAt: text.optional() },
};

/** Every leaf a stored document can hold, by collection: `thoughts.text`, `preparation.mainIdea.textIdea`. A list of plain values is one leaf. */
export function resourceFields(): Record<string, string[]> {
  const leaves = (type: z.ZodTypeAny, path: string): string[] => {
    if (type instanceof z.ZodOptional || type instanceof z.ZodNullable) return leaves(type.unwrap(), path);
    if (type instanceof z.ZodEffects) return leaves(type.innerType(), path);
    if (type instanceof z.ZodArray) return type.element instanceof z.ZodArray ? [path] : leaves(type.element, path);
    if (type instanceof z.ZodObject) return Object.entries(type.shape as z.ZodRawShape).flatMap(([key, child]) => leaves(child, `${path}.${key}`));
    return [path];
  };
  return Object.fromEntries(Object.entries(shapes).map(([collection, shape]) =>
    [collection, [...new Set(Object.entries(shape).flatMap(([key, child]) => leaves(child, key)))]]));
}

function invalid(message: string): never {
  throw Object.assign(new Error(message), { code: 'invalid-argument' });
}

/** Firestore's map/array depth limit applies to the document, not the command envelope. */
function validateStorage(value: unknown, depth = 0, parentArray = false): void {
  if (depth > 20) invalid('Document exceeds Firestore nesting depth');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (Array.isArray(value)) {
    if (parentArray) invalid('Firestore does not support directly nested arrays');
    value.forEach(item => validateStorage(item, depth + (item !== null && typeof item === 'object' ? 1 : 0), true));
    return;
  }
  if (!value || typeof value !== 'object') invalid('Document must contain JSON values');
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (!isFirestoreFieldName(key)) invalid('Invalid Firestore field name');
    validateStorage(child, depth + (child !== null && typeof child === 'object' ? 1 : 0));
  }
}

export interface ResourceValidationOptions {
  kind: 'create' | 'update';
  /** Top-level fields touched by the command, after its merge has been calculated. */
  changedFields?: readonly string[];
  /** Trusted existing state for unchanged legacy dates and ambiguous child rows. */
  previous?: DocumentData | null;
  /** Internal relation staging may project section membership without changing authored rows. */
  derivedSectionNoteIds?: boolean;
}

/**
 * Checks the accepted candidate, never changes it. Existing unknown fields and
 * malformed untouched legacy fields are not removed or made newly mandatory.
 * Authorization, derived fields and cross-document relationships remain separate.
 */
export function validateResourceDocument(collection: string, value: DocumentData, options: ResourceValidationOptions): void {
  if (!Object.prototype.hasOwnProperty.call(shapes, collection)) invalid('Unknown resource schema');
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Expected a document object');
  validateStorage(value);
  const shape = shapes[collection];
  if (options.kind === 'create' && Object.keys(value).some(key => !Object.prototype.hasOwnProperty.call(shape, key))) invalid('Unknown field in new document');
  const fields = options.kind === 'create' ? Object.keys(shape) : options.changedFields ?? Object.keys(value).filter(key => Object.prototype.hasOwnProperty.call(shape, key));
  for (const key of new Set(fields)) {
    if (!Object.prototype.hasOwnProperty.call(shape, key)) invalid(`Unknown changed field: ${key}`);
    const result = shape[key].safeParse(value[key]);
    if (!result.success && !(options.kind === 'update'
      && keepsExistingChildIdentities(shape[key], value[key], options.previous?.[key], result.error.issues,
        options.derivedSectionNoteIds && collection === 'studyMaterials' && key === 'sections' ? ['noteIds'] : []))) {
      invalid(`Invalid ${collection}.${key}: ${result.error.issues.map(issue => issue.message).join('; ')}`);
    }
  }
  if (collection === 'bibleOwnWords' && ((value.word === undefined) === (value.removedKey === undefined)
    || (value.removedKey !== undefined && value.afterRemovals !== undefined))) {
    invalid('An own word records either an addition or a removal');
  }
  if (collection === 'studyNotes' && !preservesStudyAnalysisSource(options.previous, value)) invalid('An analysis must keep its original word source');
  validateGroupMeetingDays(collection, value, options, fields);
  if (collection === 'hardQuestionThemes' && fields.includes('bases') && !keepsBasisScripture(options.previous?.bases, value.bases)) {
    invalid('A changed basis needs at least one readable place of Scripture');
  }
  validateOccasionPlace(collection, value, options, fields);
  if (options.kind === 'create' && collection === 'sermons') {
    if (Array.isArray(value.sourceNoteIds) && value.sourceNoteIds.length > 20) invalid('Too many source notes at birth');
    if (Array.isArray(value.scratch) && value.scratch.length > 300) invalid('Too many scratch notes at birth');
  }
}

/** A place of the word for the occasion is a passage (`ref`) or a chain (`refs`): one of the two, never both or neither. */
function validateOccasionPlace(collection: string, value: DocumentData, options: ResourceValidationOptions, fields: readonly string[]): void {
  if (collection !== 'occasionPlaces' || hasOneOccasionPlaceShape(value)) return;
  if (options.kind === 'create' || fields.some(field => (field === 'ref' || field === 'refs')
    && !equalValues(options.previous?.[field], value[field]))) {
    invalid('A place is one passage (ref) or a chain (refs)');
  }
}

/** Date admission is separate from structural validation and never rewrites legacy values. */
function validateGroupMeetingDays(collection: string, value: DocumentData, options: ResourceValidationOptions, fields: readonly string[]): void {
  if (collection === 'groups' && (options.kind === 'create' || fields.includes('meetingDates'))) {
    const previous = Array.isArray(options.previous?.meetingDates) ? options.previous.meetingDates : [];
    const dates = (value.meetingDates ?? []) as DocumentData[];
    for (const meeting of dates) {
      const unchanged = options.kind === 'update' && previous.some(item => item && typeof item === 'object' && !Array.isArray(item)
        && item.id === meeting.id && item.date === meeting.date);
      if (!unchanged && meeting.date !== '' && !groupMeetingDay(meeting.date as string)) invalid('A meeting needs a finished date or no date');
    }
  }
}
