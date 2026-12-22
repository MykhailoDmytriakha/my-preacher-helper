'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { serviceOrderPlacementWords } from '@/components/care/serviceOrderPlacementWords';
import { OutdatedTabNotice } from '@/components/common/OutdatedTabNotice';
import { SyncNotice } from '@/components/common/SyncNoticeDock';
import { outlinePointConflictComparison } from '@/components/plan-editor/outlinePointPlacementWords';
import { SaveConflictBanner } from '@/components/SaveConflictBanner';
import { planModeComparison } from '@/components/sermon/planModeComparison';
import { studyNoteReferenceComparison } from '@/components/studyNoteReferenceComparison';
import { FieldComparison } from '@/data-engine/DataSyncStatus';
import { actionLineRecord, readServiceOrderTitleConflict, captureRecoveryChoice, commentPlaceChoiceRecord, councilRefusalHeldOpen, equalValues, isCollectionOnEngine, isDataEngineEnabled, isOneShotRecord, hasPrivateServiceOrderPosition, hasTwoPrivateServiceOrderMoves, isRecoveryHeldOpen, previewReviewedListChoice, privateServiceOrderPosition, readAccountPreferenceComparison, readCommentKindComparison, readCommentPlaceComparison, readCommentTextComparison, readDocumentTagComparison, readDocumentTextComparison, readOutlinePointPlacementComparison, readPlanTemplateNameConflict, readServiceStepConflict, readSourceNoteLinkComparison, readStudyNoteFieldsComparison, readStudyNoteReferenceComparison, readTagColorConflict, sourceNoteChoiceRecord, useDataEngine, useDocumentActions, useOpenDocumentAnswerScopes, waitsForDecision, waitsForHardQuestionExactReview, waitsForHardQuestionGroupTitleReview, waitsForOutlineParentReview, waitsForServiceOrderPosition, waitsForStudyNoteReferenceReview, type OpenDocumentAnswer, type RecoveryChoiceScope } from '@/data-engine/react.client';
import { useClipboard } from '@/hooks/useClipboard';
import { useConfirm, useDiscardQuestion } from '@/hooks/useConfirm';
import { useSettingsEngine } from '@/hooks/userSettingsEngineContext';
import { useStudyNoteDirectory } from '@/hooks/useSermonNoteLinks';
import { useShellPathname } from '@/hooks/useShellPathname';
import { refusalKey, refusalMessage } from '@/utils/actionFailureMessage';
import { resolveAppLocale } from '@/utils/appLocale';
import { bibleMarksRecoveryValue } from '@/utils/bibleMarksRecovery';
import { isBibleId } from '@/utils/bibles';
import { formatDateTimeForLocale } from '@/utils/dateFormatter';
import { DOCUMENT_BOOKKEEPING_FIELDS } from '@/utils/documentBookkeeping';
import { documentScreenHref, isOnDocumentScreen } from '@/utils/documentScreenHref';
import { occasionPlacePassages } from '@/utils/occasionPlacePassages';
import { outlineRecoveryValue } from '@/utils/outlineRecovery';
import { BOX_IN_CARD } from '@/utils/phoneWidth';
import { formatScriptureReference, type ScriptureRefShape } from '@/utils/scriptureReference';
import { fieldLabel } from '@/utils/storedFieldLabel';
import { storedFieldValue } from '@/utils/storedFieldValue';
import { studyNoteOwnName } from '@/utils/studyNoteUtils';
import { tagDeletionConfirmation } from '@/utils/tagDeletionConfirmation';
import { TAG_NAME_EXISTS } from '@/utils/tagName';
import { useTranslation } from '@locales/useTranslation';

import type { EditorRecord, RecoveryCheckpoint } from '@/data-engine/controller';
import type { TextComparison } from '@/data-engine/DataSyncStatus';
import type { SessionCheckpoint } from '@/data-engine/session';
import type { DocumentData, FieldValue, JournalEntry, ResourceRef } from '@/data-engine/types';

/**
 * conflict — another device changed the same field, one draft waits · refused — the server will
 * not take it · refusedCreate — a new record the server would not create · deletedThere — deleted
 * on another device, edited here · deletedHere — deleted here after another device changed it ·
 * refusedDelete — the server refused a deletion made here (another device may also have changed it) ·
 * several — more than one draft waits, and the engine cannot say which is newest.
 */
type Kind = 'conflict' | 'refused' | 'refusedCreate' | 'deletedThere' | 'deletedHere' | 'refusedDelete' | 'several';
/**
 * `screen`: the draft belongs to a screen's editor, so its words are kept on that screen, not here —
 * when `decidable`: a screen opened now takes the work over; the stored version is offered here as
 * well. Otherwise (several chains of requests, between which the engine never picks) no screen can,
 * and the stored version is the one choice, offered here.
 */
interface Waiting extends RecoveryChoiceScope { resource: ResourceRef; kind: Kind; mine: string[]; theirs: string; screen: boolean; screenValue?: DocumentData | null; decidable?: boolean; actionResolutionRequired?: boolean; questionExactReview?: boolean; retainedDraftsOnly?: boolean;
  /** The server refused one of its drafts — told apart from `kind`, which says `several` for many drafts, refused or not. */
  refused?: boolean; refusalCodes?: readonly string[]; retainedCommentText?: RecoveryCheckpoint; privateServiceMove?: RecoveryCheckpoint;
  /** Steps made from a list one after another: the question is about the compared fields alone, the later steps go on by themselves. */
  actionLine?: true;
  /** Editors of the copies that another open tab shows: their words are on that screen, not left behind. */
  openElsewhere?: readonly string[] }

/** The look both notices share: one for a change decided here, one for a screen's draft decided there. */
const REFUSED_TITLE = 'dataSync.phase.refused';
/** The kinds the server answered with a refusal, which an outdated tab may have caused. */
const REFUSAL_KINDS = new Set<Kind>(['refused', 'refusedCreate', 'refusedDelete']);
/** Refusal reasons a one-shot refused change says: the moved comment passage (as before) and the size limit. */
const ONE_SHOT_REFUSAL_REASONS: ReadonlySet<string> = new Set(['comment-kind-place-changed', 'resource-exhausted']);
/** One refused point on the sermon screen has no “keep mine” action while locked. */
const POINT_LOCK_REASON: ReadonlySet<string> = new Set(['outline-point-locked']);
const SIZE_REFUSAL_REASON: ReadonlySet<string> = new Set(['resource-exhausted']);
const refusalReason = (codes: readonly string[] | undefined, shown: ReadonlySet<string>): string | undefined =>
  refusalKey(codes?.find(code => shown.has(code)));
const CONFLICT_TITLE = 'freshness.conflictTitle';
const COPY_ACTION = 'freshness.copyTextAction';
const ACCEPT_REMOTE = 'dataSync.acceptRemote';
const BUTTON = 'rounded-lg px-3 py-1.5 font-medium transition-colors disabled:opacity-60';
const PRIMARY_BUTTON = `${BUTTON} bg-amber-700 text-white hover:bg-amber-800`;
const SECONDARY_BUTTON = `${BUTTON} border border-amber-300 text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:text-amber-200 dark:hover:bg-amber-500/20`;
const NOTICE_BOX = 'mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10';
const NOTICE_TITLE = 'font-medium text-amber-900 dark:text-amber-200';
const NOTICE_BODY = 'mt-0.5 text-amber-800/80 dark:text-amber-200/70';
const NOTICE_TEXT = `mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-white/70 ${BOX_IN_CARD[3]} py-2 text-gray-900 dark:bg-gray-900/40 dark:text-gray-100`;

/**
 * A value as the person wrote it. Text kept per node (a plan's cells, keyed by node ids nobody ever
 * sees) reads as the texts themselves; anything else is shown as stored.
 */
const show = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const texts = Object.values(value as Record<string, unknown>);
    if (texts.length && texts.every(text => typeof text === 'string')) return (texts as string[]).filter(text => text.trim()).join('\n\n');
  }
  return JSON.stringify(value, null, 2);
};
type Item = Record<string, unknown> & { id: string };
type DisplayValue = (scope: string, field: string, value: unknown, document?: DocumentData) => unknown;
const isItem = (value: unknown): value is Item => Boolean(value) && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string';
function fieldComparison(entry: Waiting, t: (key: string) => string, locale: ReturnType<typeof resolveAppLocale>): TextComparison | undefined {
  if (entry.records.length !== 1) return undefined;
  const placement = entry.records[0].checkpoint.serviceOrderPlacementComparison;
  if (['serviceOrders', 'groups', 'councils'].includes(entry.resource.collection) && placement) {
    const label = t(entry.resource.collection === 'councils' ? 'council.detail.sectionPosition'
      : placement.step ? 'serviceOrders.stepPosition' : 'serviceOrders.placementHistory.position');
    return { title: placement.step?.title ? `${label} · ${placement.step.title}` : label, valueKind: 'field',
      mine: serviceOrderPlacementWords(placement.mine, t),
      stored: placement.saved ? serviceOrderPlacementWords(placement.saved, t)
        : t(placement.step ? 'serviceOrders.placementHistory.positionUnavailable' : 'dataSync.storedVersion') };
  }
  if (entry.resource.collection === 'sermons') {
    const checkpoint = entry.records[0].checkpoint;
    return outlinePointConflictComparison(checkpoint, t) ?? planModeComparison(checkpoint, t);
  }
  if (entry.resource.collection === 'studyNotes') {
    const place = readCommentPlaceComparison(entry.records[0].checkpoint);
    if (place) {
      const label = (reference: DocumentData) => formatScriptureReference(reference as Item & ScriptureRefShape, { locale, style: 'long' });
      return { identity: place.identity, title: t('comment.changePlace'), valueKind: 'field', mine: label(place.mine), stored: label(place.stored) };
    }
    const words = readCommentTextComparison(entry.records[0].checkpoint);
    if (words) return { ...words, title: fieldLabel(t, 'content'), valueKind: 'field' };
    const kind = readCommentKindComparison(entry.records[0].checkpoint);
    if (kind) {
      const name = (value: boolean | undefined) => t(value === undefined ? 'comment.automaticKind' : value ? 'comment.kind.paragraph' : 'comment.kind.comment');
      return { identity: kind.identity, title: t('comment.kind.label'), valueKind: 'field', mine: name(kind.mine), stored: name(kind.stored) };
    }
  }
  if (entry.resource.collection === 'studyNotes' || entry.resource.collection === 'prayerRequests') {
    const comparison = readDocumentTagComparison(entry.records[0].checkpoint);
    if (!comparison) return undefined;
    const show = (side: 'mine' | 'stored') => comparison.choices.map(choice =>
      choice.tag + ' · ' + t(choice[side] ? 'thought.tagHistory.added' : 'thought.tagHistory.removed')).join('\n');
    return { identity: comparison.identity, title: t(entry.resource.collection === 'studyNotes' ? 'studiesWorkspace.tagComparison' : 'prayer.tagComparison'),
      valueKind: 'field', mine: show('mine'), stored: show('stored') };
  }
  if (entry.resource.collection === 'planTemplates') {
    const comparison = readPlanTemplateNameConflict(entry.records[0].checkpoint);
    return comparison && { ...comparison, title: fieldLabel(t, 'name'), valueKind: 'field' };
  }
  if (entry.resource.collection === 'tags') {
    const comparison = readTagColorConflict(entry.records[0].checkpoint);
    const unset = t('settings.tagColorHistory.notSet');
    return comparison && { title: fieldLabel(t, 'color'), valueKind: 'field', mine: comparison.mine || unset, stored: comparison.stored || unset };
  }
  if (entry.resource.collection !== 'serviceOrders') return undefined;
  const checkpoint = entry.records[0].checkpoint;
  const titleComparison = readServiceOrderTitleConflict(checkpoint);
  if (titleComparison) return { ...titleComparison, title: t('serviceOrders.orderTitle'), valueKind: 'field' };
  const comparison = readServiceStepConflict(checkpoint);
  if (!comparison) return undefined;
  if (comparison.field === 'flagged') {
    const title = comparison.title ?? t('serviceOrders.flag');
    const words = (flag: boolean) => t(flag ? 'serviceOrders.flagHistory.marked' : 'serviceOrders.flagHistory.unmarked');
    return { title, valueKind: 'field', mine: words(comparison.mine), stored: words(comparison.stored) };
  }
  if (comparison.field === 'scriptureRefs') {
    const words = (references: string[]) => references.join(', ') || t('legacyRecovery.empty');
    return { title: t('serviceOrders.refs'), valueKind: 'field', mine: words(comparison.mine), stored: words(comparison.stored) };
  }
  const { field, mine, stored } = comparison;
  const title = t(field === 'title' ? 'serviceOrders.stepTitle' : 'serviceOrders.stepWords');
  const empty = t(field === 'title' ? 'serviceOrders.flagHistory.untitled' : 'dataSync.emptyField');
  return { title, valueKind: 'field', mine: mine || empty, stored: stored || empty };
}

type SourceNoteComparison = NonNullable<ReturnType<typeof readSourceNoteLinkComparison>>;

function SourceNoteConflict({ comparison }: { comparison: SourceNoteComparison }) {
  const { t, language } = useTranslation();
  const { notes, isMissing } = useStudyNoteDirectory();
  const byId = new Map(notes.map(note => [note.id, note]));
  const locale = resolveAppLocale(language);
  const text = (side: 'mine' | 'stored') => comparison.choices.map(choice => {
    const note = byId.get(choice.noteId);
    const name = (note && studyNoteOwnName(note, locale)) || t(isMissing(choice.noteId)
      ? 'sermon.sourceNotes.picker.deletedNote' : 'studiesWorkspace.untitled');
    return name + ' · ' + t(choice[side] ? 'sermon.sourceNotes.linked' : 'sermon.sourceNotes.unlinked');
  }).join('\n');
  return <FieldComparison comparison={{ identity: comparison.identity, valueKind: 'field',
    title: t('sermon.sourceNotes.menuEdit'), mine: text('mine'), stored: text('stored') }} />;
}

const REFERENCE_COORDINATES = ['chapter', 'toChapter', 'fromVerse', 'endChapter', 'toVerseChapter', 'toVerse'];
const REFERENCE_FIELDS = new Set(['id', 'bible', 'book', 'text', ...REFERENCE_COORDINATES]);

/** The canonical reader owns the numbers; unsupported evidence stays complete rather than disappearing. */
function referenceItemText(item: Item, language: string): string {
  const supported = typeof item.book === 'string' && item.book.trim()
    && (item.bible === undefined || isBibleId(item.bible))
    && (item.text === undefined || typeof item.text === 'string')
    && REFERENCE_COORDINATES.every(field => item[field] === undefined || (Number.isSafeInteger(item[field]) && Number(item[field]) > 0))
    && Object.keys(item).every(field => REFERENCE_FIELDS.has(field) || DOCUMENT_BOOKKEEPING_FIELDS.has(field) || /Ids?$/.test(field));
  if (!supported) return show(item);
  return [formatScriptureReference(item as Item & ScriptureRefShape, { locale: resolveAppLocale(language), style: 'long' }),
    typeof item.text === 'string' ? item.text : ''].filter(text => text.trim()).join('\n');
}

/** Fields that name an item first, when it has them; any other words come after. */
const NAMING_FIELDS = ['text', 'title', 'name', 'instanceTitle'];
/**
 * What the person wrote in one item: words, short text lists and schema-labelled scalar choices;
 * never an id, placement, a link to another item or a moment written down by the app.
 */
function itemWords(item: Item, scope: string, display: DisplayValue, name: (field: string) => string): [string, string][] {
  const words = (field: string, value: unknown): string => {
    if (field === 'id' || /Ids?$/.test(field) || DOCUMENT_BOOKKEEPING_FIELDS.has(field)) return '';
    const shown = display(scope, field, value);
    if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}T/.test(value) ? '' : String(shown).trim();
    if (typeof shown === 'string') return `${name(field)}: ${shown}`;
    return Array.isArray(value) && value.every(entry => typeof entry === 'string') ? value.join(', ') : '';
  };
  const fields = [...NAMING_FIELDS.filter(field => field in item), ...Object.keys(item).filter(field => !NAMING_FIELDS.includes(field))];
  return fields.map((field): [string, string] => [field, words(field, item[field])]).filter(([, text]) => text);
}
/**
 * One changed item in words: the words that changed, with its name first when the name stayed;
 * just its name when only its place or links changed. Null when it has no words at all.
 */
function changedItem(item: Item, before: Item | undefined, scope: string, display: DisplayValue, label: (field: string) => string): string | null {
  const formatted = display(scope, '', item);
  if (typeof formatted === 'string') return formatted;
  const words = itemWords(item, scope, display, label);
  if (!words.length) return null;
  const was = new Map(before ? itemWords(before, scope, display, label) : []);
  const changed = words.filter(([field, text]) => was.get(field) !== text);
  const [name] = words;
  if (!changed.length) return name[1];
  return (changed.includes(name) ? changed : [name, ...changed]).map(([, text]) => text).join('\n');
}
/**
 * A list of items with ids reads as the words of the items this version added or changed — never
 * their ids, positions or links, and never the items it left as they were
 * (BUG-20261013-refused-thoughts-notice-shows-raw-data). An item changed without any words is
 * never hidden: then the whole structure is shown, with known choices labelled as on screen.
 */
const showList = (value: unknown[], base: unknown, scope: string, field: string, display: DisplayValue, name: (field: string) => string): string => {
  if (!value.every(isItem)) return show(display(scope, field, value));
  const before = new Map((Array.isArray(base) ? base.filter(isItem) : []).map(item => [item.id, item]));
  const changed = value.filter(item => JSON.stringify(before.get(item.id)) !== JSON.stringify(item))
    .map(item => changedItem(item, before.get(item.id), `${scope}.${field}`, display, name));
  return changed.includes(null) ? show(display(scope, field, value)) : changed.join('\n\n');
};
function documentFieldWords(document: DocumentData, previousValue: unknown, field: string,
  name: (field: string) => string, scope: string, display: DisplayValue): string {
  const value = document[field];
  return Array.isArray(value) ? showList(value, previousValue, scope, field, display, name) : show(display(scope, field, value, document));
}

/** Every field a version changed against its base, as "field: value" — steps, tags and structure included. */
function changedText(value: DocumentData | null | undefined, base: DocumentData | null | undefined, name: (field: string) => string, scope: string, display: DisplayValue): string {
  if (!value) return '';
  return Object.keys(value).filter(field => !DOCUMENT_BOOKKEEPING_FIELDS.has(field) && JSON.stringify(value[field]) !== JSON.stringify(base?.[field]))
    .map(field => {
      const shown = documentFieldWords(value, base?.[field], field, name, scope, display);
      return shown ? `${name(field)}: ${shown}` : '';
    }).filter(Boolean).join('\n\n');
}

/** The exact copies offered by the notice's existing whole-draft choice. */
function listVersionComparison(checkpoint: SessionCheckpoint, t: (key: string) => string,
  locale: ReturnType<typeof resolveAppLocale>, display: DisplayValue): TextComparison | undefined {
  const mine = previewReviewedListChoice(checkpoint);
  const stored = checkpoint.remoteCandidate?.value;
  if (!mine || !stored) return undefined;
  const collection = checkpoint.confirmed.resource.collection;
  const fields = [...new Set([...Object.keys(mine), ...Object.keys(stored)])].filter(field =>
    field !== 'id' && !DOCUMENT_BOOKKEEPING_FIELDS.has(field)
    && !equalValues(mine[field], stored[field]));
  if (!fields.length) return undefined;

  if (collection === 'occasionPlaces' && fields.every(field => field === 'ref' || field === 'refs')) {
    const localPlaces = occasionPlacePassages(mine);
    const storedPlaces = occasionPlacePassages(stored);
    if (localPlaces && storedPlaces) {
      const includeEdition = new Set([...localPlaces, ...storedPlaces].map(place => place.bible)).size > 1;
      const words = (places: typeof localPlaces) => places.map(place => {
        const name = formatScriptureReference(place, { locale, style: 'long', bible: place.bible });
        return includeEdition ? `${name} · ${t(`bible.translations.${place.bible}.short`)}` : name;
      }).join('\n');
      return { title: t('careWord.own.fieldLabel'), valueKind: 'field', mine: words(localPlaces), stored: words(storedPlaces) };
    }
  }

  const name = (field: string) => fieldLabel(t, field);
  const words = (document: DocumentData, other: DocumentData) => fields.map(field => {
    const value = document[field];
    const opening = checkpoint.confirmed.value?.[field];
    const opposite = other[field];
    // A row present on both sides compares to its counterpart. A removed row uses
    // its opening on the side where it survives, keeping unchanged details quiet.
    const oppositeRows = Array.isArray(opposite) ? (opposite as unknown[]).filter(isItem) : [];
    const oppositeIds = new Set(oppositeRows.map(row => row.id));
    const previousValue = oppositeRows.length
      ? [...oppositeRows, ...(Array.isArray(opening) ? opening.filter(row => isItem(row) && !oppositeIds.has(row.id)) : [])]
      : opening;
    const text = Array.isArray(value) && !value.length ? t('legacyRecovery.empty')
      : documentFieldWords(document, previousValue, field, name, collection, display)
        || documentFieldWords(document, opposite, field, name, collection, display)
        || documentFieldWords(document, undefined, field, name, collection, display);
    return `${name(field)}: ${text || t('legacyRecovery.absent')}`;
  }).join('\n\n');
  return { valueKind: 'field', mine: words(mine, stored), stored: words(stored, mine) };
}

const sameResource = (a: ResourceRef, b: ResourceRef) => a.collection === b.collection && a.id === b.id;
const sameWaitingChoice = (current: Waiting | null | undefined, target: Waiting) => Boolean(current && !current.retainedDraftsOnly && !target.retainedDraftsOnly
  && sameResource(current.resource, target.resource)
  && current.kind === target.kind
  && current.screen === target.screen
  && current.questionExactReview === target.questionExactReview
  && current.fingerprint === target.fingerprint
  && current.operationIds.length === target.operationIds.length
  && current.operationIds.every((id, index) => id === target.operationIds[index]));

/** A matching route can own the decision while other draft words remain copyable. */
export function visibleWaiting(candidates: readonly Waiting[] | null | undefined, pathname: string | null | undefined,
  answers: readonly OpenDocumentAnswer[], search: string): Waiting | undefined {
  for (const candidate of candidates ?? []) {
    if (!isOnDocumentScreen(pathname, candidate.resource, candidate.screenValue, search)) return candidate;
    // This screen asks the question itself. A copy that another open tab shows is not left behind: that tab keeps its own words.
    const left = candidate.records.filter(({ editorId }) => !candidate.openElsewhere?.includes(editorId));
    if (left.length ? isRecoveryHeldOpen(left, answers) : answers.some(answer => sameResource(answer.resource, candidate.resource))) continue;
    // A renewed form comparison may project different words from its closed document copy.
    // Leave separate or unsaved work visible even when one request belongs to the question.
    const [listRequest] = Object.keys(candidate.records[0]?.checkpoint.pending ?? {});
    if (candidate.questionExactReview && listRequest && candidate.records.every(({ checkpoint, prepared, unfinalized }) =>
      !prepared && !unfinalized.length && waitsForHardQuestionExactReview(checkpoint)
      && Object.keys(checkpoint.pending).length === 1 && checkpoint.pending[listRequest]
      && equalValues(checkpoint.draft, checkpoint.pending[listRequest].value))) continue;
    return candidate.screen && !candidate.actionResolutionRequired && councilRefusalHeldOpen(candidate.records, answers)
      ? { ...candidate, retainedDraftsOnly: true } : candidate;
  }
  return undefined;
}

function kindOf(drafts: EditorRecord[], refused: Set<string>): Kind {
  if (drafts.length > 1) return 'several';
  const { checkpoint } = drafts[0];
  const candidate = checkpoint.remoteCandidate;
  if (checkpoint.confirmed.value === null) return 'refusedCreate';
  if (candidate && (candidate.value === null || candidate.metadata?.deleted)) return 'deletedThere';
  const wasRefused = Object.keys(checkpoint.pending).some(id => refused.has(id));
  // A refusal is not proof of a conflict: naming "another device" as its reason may be false.
  if (checkpoint.draft === null) return wasRefused ? 'refusedDelete' : 'deletedHere';
  return wasRefused ? 'refused' : 'conflict';
}

interface SettingsAnswer {
  scope: OpenDocumentAnswer;
  remote: NonNullable<SessionCheckpoint['remoteCandidate']>;
}

function coveredBySettingsAnswer({ record, actionResolutionRequired, answer }: RecoveryCheckpoint, settings: SettingsAnswer | null): boolean {
  if (!settings || actionResolutionRequired || answer !== 'conflict') return false;
  const { pending, remoteCandidate } = record.checkpoint;
  const revision = remoteCandidate?.metadata;
  const shown = settings.remote.metadata;
  return !record.prepared && !record.unfinalized.length
    && Object.keys(pending).length === settings.scope.operationIds.length
    && Boolean(revision && shown && revision.generation === shown.generation && revision.revision === shown.revision)
    && isRecoveryHeldOpen([record], [settings.scope]);
}

/**
 * One entry per document whose change waits for the person, in any engine collection — a one-shot
 * change first, then a screen's draft.
 *
 * Chosen by what left the draft, not by collection: a list-row menu, a link made from the other
 * side of a relation or a sermon born from a note has no open editor to show a late answer — a
 * sermon's one-shot actions used to fall outside a fixed list of collections and were answered
 * nowhere. Those are decided here. A screen's draft, refused after the person left that screen, is
 * shown here with the way back: keeping its words needs that screen's editor. Only the stored
 * version is taken here, by `takeStoredVersion`, which settles every copy of the draft, a screen
 * still open in another tab included (BUG-20261013-screen-draft-notice-offers-no-choice). Once
 * decided, the draft stops waiting (`reconcileRecoveryRecord`) and the entry goes
 * (BUG-20260813-late-refusal-silent-after-navigation).
 */
export function waitingDocuments(records: readonly RecoveryCheckpoint[], journal: readonly JournalEntry[], name: (field: string) => string, display: DisplayValue, settings: SettingsAnswer | null): Waiting[] {
  const refused = new Set(journal.filter(entry => entry.state === 'refused').map(entry => entry.command.operationId));
  for (const { record, answer } of records) if (answer === 'refused') Object.keys(record.checkpoint.pending).forEach(id => refused.add(id));
  // Why a draft was refused: each notice says only the reasons it lists (`ONE_SHOT_REFUSAL_REASONS`, `SIZE_REFUSAL_REASON`, `POINT_LOCK_REASON`).
  const refusalCodes = new Map(journal.flatMap(entry =>
    entry.result?.kind === 'refused' ? [[entry.command.operationId, entry.result.code] as const] : []));
  const answered = new Set(journal.filter(entry => entry.state === 'refused' || entry.state === 'conflict').map(entry => entry.command.operationId));
  // A screen is listed for an answered saved request, including a local policy refusal.
  // A conflict in an unsent screen draft has no submitted request to settle here.
  const decided = records.filter(({ record, answer }) => isCollectionOnEngine(record.checkpoint.confirmed.resource.collection)
    && waitsForDecision(record, journal, answer) && (isOneShotRecord(record) || Boolean(answer)
      || Object.keys(record.checkpoint.pending).some(id => answered.has(id))))
    .filter(source => !coveredBySettingsAnswer(source, settings));
  const documents: Waiting[] = [];
  for (const screen of [false, true]) {
    for (const entry of decided.filter(({ record }) => isOneShotRecord(record) !== screen)) {
      const record = entry.record;
      const resource = record.checkpoint.confirmed.resource;
      if (documents.some(entry => entry.screen === screen && sameResource(entry.resource, resource))) continue;
      const waiting = decided.filter(candidate => isOneShotRecord(candidate.record) !== screen && sameResource(candidate.record.checkpoint.confirmed.resource, resource));
      const privateServiceMove = screen ? undefined : waiting.find(({ record: draft }) => hasPrivateServiceOrderPosition(draft.checkpoint));
      const exactAnswer = !screen && (sourceNoteChoiceRecord(waiting) || commentPlaceChoiceRecord(waiting) || privateServiceMove || actionLineRecord(waiting));
      const drafts = exactAnswer ? [exactAnswer] : waiting;
      const { checkpoint } = drafts[0].record;
      const scope = captureRecoveryChoice(drafts.map(draft => draft.record));
      // Every opening of a screen keeps its own copy of a draft it took over: the same words are said once.
      const screenValues = drafts.map(({ record: draft }) => draft.checkpoint.draft ?? draft.checkpoint.confirmed.value ?? draft.checkpoint.remoteCandidate?.value);
      const screenValue = screenValues[0];
      const sameScreen = screenValues.every(value => documentScreenHref(resource, value) === documentScreenHref(resource, screenValue));
      documents.push({ resource, kind: kindOf(drafts.map(draft => draft.record), refused), screen, screenValue: sameScreen ? screenValue : null,
        refused: drafts.some(({ record: draft }) => Object.keys(draft.checkpoint.pending).some(id => refused.has(id))),
        refusalCodes: scope.operationIds.flatMap(id => refusalCodes.get(id) ?? []),
        actionResolutionRequired: drafts.some(draft => draft.actionResolutionRequired),
        questionExactReview: drafts.some(({ record }) => waitsForHardQuestionExactReview(record.checkpoint)),
        ...(privateServiceMove && exactAnswer === privateServiceMove && { privateServiceMove }),
        ...(exactAnswer && exactAnswer === actionLineRecord(waiting) && { actionLine: true as const }),
        ...(drafts.some(draft => draft.openInTab) && { openElsewhere: drafts.flatMap(draft => draft.openInTab ? [draft.record.editorId] : []) }),
        mine: [...new Set(drafts.map(({ record: draft }) => changedText(previewReviewedListChoice(draft.checkpoint), draft.checkpoint.confirmed.value, name, resource.collection, display)).filter(Boolean))],
        theirs: changedText(checkpoint.remoteCandidate?.value ?? checkpoint.confirmed.value, null, name, resource.collection, display),
        ...scope });
    }
  }
  for (const source of records) {
    const { record } = source;
    const { checkpoint } = record;
    const text = checkpoint.draft?.content;
    if (!record.retainedManualChoice?.commentText || typeof text !== 'string' || !text.trim()) continue;
    documents.push({ ...captureRecoveryChoice([record]), resource: checkpoint.confirmed.resource, kind: 'conflict', screen: false,
      mine: [text], theirs: '', retainedCommentText: source });
  }
  return documents;
}

/**
 * AN ANSWER THE SERVER GAVE AFTER THIS DEVICE KEPT THE CHANGE, FOR A DOCUMENT NO SCREEN HAS OPEN.
 *
 * A one-shot action is accepted once the engine holds it on this device. When the server then
 * answers with a conflict or a refusal, the list shows the stored version while this device's
 * words wait in closed checkpoints, and further one-shot changes to that document are refused
 * until the person decides here. The banner never chooses for them: "keep mine" is offered only
 * for a single waiting draft of a document that still exists; otherwise every draft is shown in
 * full for copying and the one choice is the stored version. App-wide, like the legacy
 * OutboxConflictBanner.
 */
export function EngineConflictBanner({ pollMs = 5_000, search, withSettingsNotice = false }: {
  pollMs?: number; search?: string; withSettingsNotice?: boolean;
}) {
  return isDataEngineEnabled() ? <EngineConflicts pollMs={pollMs} search={search} withSettingsNotice={withSettingsNotice} /> : null;
}

function EngineConflicts({ pollMs, search, withSettingsNotice }: { pollMs: number; search?: string; withSettingsNotice: boolean }) {
  const { t, language: interfaceLanguage } = useTranslation();
  const { browser, owner } = useDataEngine();
  const { askBeforeDiscard, discardDialog, withdraw } = useDiscardQuestion('text');
  const { confirm, confirmDialog, withdraw: withdrawDelete } = useConfirm();
  const openAnswers = useOpenDocumentAnswerScopes();
  const settings = useSettingsEngine();
  const checkpoint = settings?.document.state?.checkpoint;
  const canAnswerSettings = withSettingsNotice && settings?.owner === owner && settings?.document.status?.phase === 'conflict'
    && settings.document.status.canAcceptRemote && settings.document.status.canKeepLocal;
  const settingsAnswer = useMemo<SettingsAnswer | null>(() => {
    if (!canAnswerSettings || !owner || !checkpoint?.remoteCandidate || !readAccountPreferenceComparison(checkpoint)) return null;
    const operationIds = Object.keys(checkpoint.pending);
    return operationIds.length ? { remote: checkpoint.remoteCandidate,
      scope: { owner, resource: checkpoint.confirmed.resource, draft: checkpoint.draft, operationIds } } : null;
  }, [canAnswerSettings, checkpoint, owner]);
  const settingsAnswerKey = settingsAnswer ? JSON.stringify([
    settingsAnswer.scope.owner, settingsAnswer.scope.resource, [...settingsAnswer.scope.operationIds].sort(),
    settingsAnswer.scope.draft, settingsAnswer.remote.metadata,
  ]) : null;
  const settingsAnswerRef = useRef(settingsAnswer);
  settingsAnswerRef.current = settingsAnswer;
  const previousSettingsAnswerKey = useRef(settingsAnswerKey);
  const actions = useDocumentActions();
  const { copyToClipboard } = useClipboard({
    onSuccess: () => { toast.success(t('freshness.copiedToast')); },
    onError: () => { toast.error(t('common.saveError')); },
  });
  // The offline shell's router stands at /~offline; the open screen is the window's address.
  const pathname = useShellPathname();
  const screenSearch = search ?? (typeof window === 'undefined' ? '' : window.location.search);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [busy, setBusy] = useState(false);
  const comparisonWarning = useRef<ReturnType<typeof toast.error> | null>(null);
  const sequence = useRef(0);
  const browserRef = useRef(browser);
  const ownerRef = useRef(owner);
  const entryRef = useRef<Waiting | null>(null);
  const pendingChoice = useRef<{ target: Waiting; browser: typeof browser; owner: typeof owner } | null>(null);
  browserRef.current = browser;
  ownerRef.current = owner;
  // Field names in the person's words, as on the list of legacy copies. Read through a ref: `t` is
  // no key for the list's effect — a new function on a render would restart it in a loop.
  const fieldNameRef = useRef((field: string) => fieldLabel(t, field));
  fieldNameRef.current = (field: string) => fieldLabel(t, field);

  const displayValue: DisplayValue = (scope, field, value, document) => {
    if (scope === 'studyNotes.scriptureRefs' && !field && isItem(value)) return referenceItemText(value, interfaceLanguage);
    if ((scope === 'planTemplates' && field === 'structure') || (scope === 'sermons' && field === 'outline')) return outlineRecoveryValue(t, value);
    if (scope === 'bibleMarks') return bibleMarksRecoveryValue(t, resolveAppLocale(interfaceLanguage), field, value, document);
    return storedFieldValue(t, scope, field, value);
  };
  const displayRef = useRef<DisplayValue>(displayValue);
  displayRef.current = displayValue;

  const readWaiting = useCallback(async (engine: NonNullable<typeof browser>['engine']) => {
    const view = await engine.readWorkspaceRecovery('notice');
    const documents = waitingDocuments(view.records, view.journal, fieldNameRef.current, displayRef.current, settingsAnswerRef.current);
    const routes = await view.routes(documents.filter(entry => entry.screen).map(entry => entry.resource));
    let index = 0;
    return documents.flatMap(entry => {
      if (!entry.screen) return [entry];
      const route = routes[index++];
      // An answer still owned by a form is resolved on that form.
      return route.formWork ? [] : [{ ...entry, decidable: route.decidable }];
    });
  }, []);

  const refresh = useCallback(async (): Promise<Waiting[] | null> => {
    const request = ++sequence.current;
    if (!browser || !owner) {
      if (browserRef.current === browser && ownerRef.current === owner) setWaiting([]);
      return [];
    }
    try {
      const documents = await readWaiting(browser.engine);
      // A slower, older pass must not bring back an entry a newer pass already settled.
      if (request === sequence.current && browserRef.current === browser && ownerRef.current === owner) {
        setWaiting(documents);
        return documents;
      }
      return null;
    } catch (error) {
      // Before the engine knows its owner there is nothing of this person's to list yet.
      if (!(error instanceof Error && error.message === 'Authentication required')) console.error('Engine conflicts could not be listed', error);
      return null;
    }
  }, [browser, owner, readWaiting]);

  const readCurrentWaiting = useCallback(async (targetBrowser: typeof browser, targetOwner: typeof owner): Promise<Waiting[] | null> => {
    if (!targetBrowser || !targetOwner || browserRef.current !== targetBrowser || ownerRef.current !== targetOwner) return null;
    try {
      const documents = await readWaiting(targetBrowser.engine);
      if (browserRef.current !== targetBrowser || ownerRef.current !== targetOwner) return null;
      return documents;
    } catch (error) {
      if (!(error instanceof Error && error.message === 'Authentication required')) console.error('Engine conflicts could not be listed', error);
      return null;
    }
  }, [readWaiting]);

  useEffect(() => {
    void refresh();
    if (!browser) return undefined;
    // A request answer can follow its journal result; both local streams refresh the shown choice.
    const stop = browser.engine.subscribeSavedWork(() => { void refresh(); }, { workspaceNotice: true });
    // Another tab can also update device storage. The visible-page fallback reads this device's
    // IndexedDB only, without database reads.
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, pollMs);
    return () => { stop(); window.clearInterval(timer); sequence.current += 1; withdraw(); };
  }, [browser, refresh, pollMs, interfaceLanguage, withdraw]);

  // Settings is mounted across routes. An equivalent checkpoint refresh is not a new notice.
  useEffect(() => {
    if (previousSettingsAnswerKey.current === settingsAnswerKey) return;
    previousSettingsAnswerKey.current = settingsAnswerKey;
    void refresh();
  }, [refresh, settingsAnswerKey]);

  // One question for the same held work, regardless of which editor originally captured it.
  // Other requests or unseen draft words keep their global notice.
  const entry = visibleWaiting(waiting, pathname, openAnswers, screenSearch);
  entryRef.current = entry ?? null;
  useEffect(() => {
    const pending = pendingChoice.current;
    if (pending && (browser !== pending.browser || owner !== pending.owner || !sameWaitingChoice(entryRef.current, pending.target))) {
      pendingChoice.current = null;
      withdraw();
      withdrawDelete();
    }
  }, [browser, owner, waiting, openAnswers, pathname, screenSearch, withdraw, withdrawDelete]);
  if (!entry) return <>{discardDialog}{confirmDialog}</>;

  const askBeforeSettling = async (target: Waiting, choice: 'mine' | 'theirs',
    { fieldOnly = false, multipleFields = false, verifyStored = false } = {}) => {
    const targetBrowser = browser;
    const targetOwner = owner;
    const pending = { target, browser: targetBrowser, owner: targetOwner };
    pendingChoice.current = pending;
    const isCurrent = () => browserRef.current === targetBrowser && ownerRef.current === targetOwner && sameWaitingChoice(entryRef.current, target);
    try {
      await askBeforeDiscard(true, async () => {
        const fresh = await readCurrentWaiting(targetBrowser, targetOwner);
        const currentEntry = visibleWaiting(fresh, pathname, openAnswers, screenSearch);
        if (browserRef.current !== targetBrowser || ownerRef.current !== targetOwner
          || !sameWaitingChoice(currentEntry, target) || !sameWaitingChoice(entryRef.current, target)) return;
        await settle(choice, targetBrowser, target, fieldOnly, verifyStored);
      }, isCurrent, multipleFields ? 'dataSync.confirmStoredFields' : fieldOnly ? 'dataSync.confirmStoredField' : undefined);
    } finally {
      if (pendingChoice.current === pending) pendingChoice.current = null;
    }
  };

  const askBeforeDelete = async (target: Waiting) => {
    const targetBrowser = browser;
    const targetOwner = owner;
    const isCurrent = () => browserRef.current === targetBrowser && ownerRef.current === targetOwner && sameWaitingChoice(entryRef.current, target);
    if (!isCurrent()) return;
    const pending = { target, browser: targetBrowser, owner: targetOwner };
    pendingChoice.current = pending;
    try {
      const accepted = await confirm({
        ...(target.resource.collection === 'tags'
          ? tagDeletionConfirmation(typeof target.screenValue?.name === 'string' ? target.screenValue.name : undefined)
          : { title: { key: 'common.deleteItem.title' }, description: { key: 'common.deleteItem.description' } }),
        confirmText: { key: 'common.delete' },
        cancelText: { key: 'common.cancel' },
      });
      if (!accepted || !isCurrent()) return;
      const fresh = await readCurrentWaiting(targetBrowser, targetOwner);
      const currentEntry = visibleWaiting(fresh, pathname, openAnswers, screenSearch);
      if (!sameWaitingChoice(currentEntry, target) || !isCurrent()) return;
      await settle('mine', targetBrowser, target);
    } finally {
      if (pendingChoice.current === pending) pendingChoice.current = null;
    }
  };

  const settle = async (choice: 'mine' | 'theirs', targetBrowser = browser, target = entry, exactField = false, verifyStored = false) => {
    if (busy) return;
    if (comparisonWarning.current !== null) {
      toast.dismiss(comparisonWarning.current);
      comparisonWarning.current = null;
    }
    setBusy(true);
    try {
      if (target.screen) await targetBrowser?.engine.takeStoredVersion(target.resource, target.operationIds);
      else if (verifyStored) await actions.resolve(target.resource, choice, target, false, target.records[0]);
      else if (exactField) await actions.resolve(target.resource, choice, target, true);
      else await actions.resolve(target.resource, choice, target);
    }
    catch (error) {
      console.error('Engine conflict could not be settled', error);
      // A refusal may be an instruction; it is said in words (BUG-20261003-engine-refusals-speak-english).
      const reported = toast.error(refusalMessage(error, t, 'common.saveError'));
      if (verifyStored || (error as { code?: string } | null)?.code === 'list-stored-version-changed') comparisonWarning.current = reported;
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const mine = entry.mine.join('\n\n———\n\n');
  // A refusal on a tab older than the server: the way out is a reload (BUG-20261107-outdated-tab-refusal-unexplained).
  const outdated = <OutdatedTabNotice refused={Boolean(entry.refused) || REFUSAL_KINDS.has(entry.kind)} className="mb-3" />;
  const notice = (body: ReactNode) => <><SyncNotice>{outdated}{body}</SyncNotice>{discardDialog}{confirmDialog}</>;
  const discardClosedDraft = (source: RecoveryCheckpoint) => askBeforeDiscard(true, async () => {
    if (!browser || browserRef.current !== browser || ownerRef.current !== owner || !sameWaitingChoice(entryRef.current, entry)) return;
    setBusy(true);
    try { await browser.engine.discardRecovery(source); }
    catch (error) { toast.error(refusalMessage(error, t, 'common.saveError')); }
    finally { setBusy(false); await refresh(); }
  });
  if (entry.retainedCommentText) {
    const source = entry.retainedCommentText;
    const href = documentScreenHref(entry.resource);
    return notice(<div role="status" className={NOTICE_BOX}>
      <p className={NOTICE_TITLE}>{t('unsavedDraft.title')}</p>
      <p className={NOTICE_BODY}>{t('unsavedDraft.description')}</p>
      <pre className={NOTICE_TEXT}>{mine}</pre>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={PRIMARY_BUTTON} onClick={() => { void copyToClipboard(mine); }}>{t(COPY_ACTION)}</button>
        {href && <Link href={href} className={SECONDARY_BUTTON}>{t('bible.preview.openNote')}</Link>}
        <button type="button" disabled={busy} className={SECONDARY_BUTTON} onClick={() => { void discardClosedDraft(source); }}>{t('unsavedDraft.discard')}</button>
      </div>
    </div>);
  }
  if (entry.retainedDraftsOnly) {
    return notice(mine && <div role="status" className={NOTICE_BOX}>
        <p className={NOTICE_TITLE}>{t('dataSync.retainedCouncilDrafts')}</p>
        <pre className={NOTICE_TEXT}>{mine}</pre>
        <button type="button" className={`mt-3 ${SECONDARY_BUTTON}`} onClick={() => { void copyToClipboard(mine); }}>{t(COPY_ACTION)}</button>
      </div>);
  }
  if (entry.questionExactReview || entry.actionResolutionRequired || entry.records.some(({ checkpoint }) => checkpoint.groupTextReview
    || waitsForOutlineParentReview(checkpoint))) {
    return notice(<ScreenDraftNotice entry={entry} mine={mine} busy={busy} onCopy={() => { void copyToClipboard(mine); }} />);
  }
  if (entry.screen) {
    return notice(entry.decidable
      ? <ScreenDraftNotice entry={entry} mine={mine} busy={busy} onCopy={() => { void copyToClipboard(mine); }} onTakeStored={() => { void askBeforeSettling(entry, 'theirs'); }} />
      : <UndecidableScreenDrafts entry={entry} mine={mine} busy={busy} onCopy={() => { void copyToClipboard(mine); }} onTakeStored={() => { void askBeforeSettling(entry, 'theirs'); }} />);
  }
  if (entry.privateServiceMove) {
    const source = entry.privateServiceMove;
    const checkpoint = source.record.checkpoint;
    const { draft, confirmed, remoteCandidate } = checkpoint;
    const serviceGone = remoteCandidate && (!remoteCandidate.value || remoteCandidate.metadata?.deleted
      || remoteCandidate.metadata?.generation !== confirmed.metadata?.generation);
    if (serviceGone) {
      const { rank: _draftRank, ...draftWords } = draft ?? {};
      const { rank: _savedRank, ...savedWords } = confirmed.value ?? {};
      const words = changedText(draftWords, savedWords, fieldNameRef.current, entry.resource.collection, displayValue);
      return notice(<div role="status" className={NOTICE_BOX}>
        <p className={NOTICE_TITLE}>{t('serviceOrders.placementHistory.positionUnavailable')}</p>
        <p className={NOTICE_BODY}>{t('serviceOrders.placementHistory.moveUnavailable')}</p>
        {words && <pre className={NOTICE_TEXT}>{words}</pre>}
        <div className="mt-3 flex flex-wrap gap-2">
          {words && <button type="button" className={PRIMARY_BUTTON} onClick={() => { void copyToClipboard(words); }}>{t(COPY_ACTION)}</button>}
          <button type="button" disabled={busy} className={SECONDARY_BUTTON} onClick={() => { void discardClosedDraft(source); }}>{t('unsavedDraft.discard')}</button>
        </div>
      </div>);
    }
    const step = privateServiceOrderPosition(checkpoint) === 'step';
    const needsReview = waitsForServiceOrderPosition(checkpoint) || hasTwoPrivateServiceOrderMoves(checkpoint)
      || Boolean(checkpoint.remoteCandidate) || checkpoint.conflicts.length > 0;
    const explanation = step
      ? needsReview ? 'serviceOrders.placementHistory.stepMoveNeedsReview' : 'serviceOrders.placementHistory.stepMoveReady'
      : needsReview ? 'serviceOrders.placementHistory.moveNeedsReview' : 'serviceOrders.placementHistory.moveReady';
    const title = checkpoint.confirmed.value?.title;
    return notice(<div role="status" className={NOTICE_BOX}>
      <p className={NOTICE_TITLE}>{t(step ? 'serviceOrders.stepPosition' : 'serviceOrders.placementHistory.position')}{typeof title === 'string' && ` · ${title}`}</p>
      <p className={NOTICE_BODY}>{t(explanation)}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {!needsReview && <button type="button" disabled={busy} className={PRIMARY_BUTTON} onClick={() => { void settle('mine', browser, entry, true); }}>{t(step ? 'serviceOrders.placementHistory.saveStepPosition' : 'serviceOrders.placementHistory.savePosition')}</button>}
        <button type="button" disabled={busy} className={needsReview ? PRIMARY_BUTTON : SECONDARY_BUTTON} onClick={() => { void settle('theirs', browser, entry, true); }}>{t(step ? 'serviceOrders.placementHistory.keepSavedStepOrder' : 'serviceOrders.placementHistory.keepSavedPosition')}</button>
      </div>
    </div>);
  }
  if (entry.kind === 'conflict') {
    const comparison = fieldComparison(entry, t, resolveAppLocale(interfaceLanguage));
    const checkpoint = entry.records[0].checkpoint;
    const placement = checkpoint.serviceOrderPlacementComparison || readOutlinePointPlacementComparison(checkpoint);
    const sourceNotes = entry.records.length === 1 ? readSourceNoteLinkComparison(checkpoint) : undefined;
    const referenceReview = entry.records.length === 1 ? readStudyNoteReferenceComparison(checkpoint) : undefined;
    const noteFields = entry.resource.collection === 'studyNotes' && entry.records.length === 1
      ? readStudyNoteFieldsComparison(checkpoint) : undefined;
    const textReview = entry.records.length === 1 ? readDocumentTextComparison(checkpoint) : undefined;
    const lineFields = entry.actionLine && !comparison && !sourceNotes && !referenceReview && !noteFields
      && checkpoint.conflicts.every(({ path }) => path.length === 1) ? checkpoint.conflicts : undefined;
    const textFields = textReview?.complete ? textReview.checkpoint.conflicts : lineFields;
    const prayer = entry.resource.collection === 'prayerRequests';
    const textValue = (field: string, value: FieldValue) => {
      if (prayer && field === 'answeredAt') {
        if (!value.exists) return t('prayer.history.notSet');
        if (typeof value.value === 'string') return formatDateTimeForLocale(value.value, interfaceLanguage);
      }
      if (!value.exists) return t('dataSync.emptyField');
      return show(prayer ? storedFieldValue(t, 'prayerRequests', field, value.value) : value.value);
    };
    const exactTagColor = entry.resource.collection === 'tags' && Boolean(comparison);
    if (!referenceReview && waitsForStudyNoteReferenceReview(checkpoint)) {
      return notice(<div role="status" className={NOTICE_BOX}>
        <p className={NOTICE_BODY}>{t('dataSync.referenceComparisonUnavailable')}</p>
        {mine && <button type="button" className={SECONDARY_BUTTON} onClick={() => { void copyToClipboard(mine); }}>{t(COPY_ACTION)}</button>}
      </div>);
    }
    const comparingField = Boolean(comparison || sourceNotes || referenceReview || noteFields || textFields);
    const listVersions = comparingField ? undefined : listVersionComparison(checkpoint, t, resolveAppLocale(interfaceLanguage), displayValue);
    const primaryComparison = comparison ?? listVersions;
    const showComparison = comparingField || Boolean(listVersions);
    const versionActions = comparingField || Boolean(listVersions && entry.resource.collection === 'occasionPlaces');
    const comparingTextFields = (noteFields?.length ?? 0) > 1 || (textFields?.length ?? 0) > 1;
    return notice(
      <>
        {showComparison && <section aria-label={t('dataSync.versionComparison')} className="mb-3">
          {sourceNotes ? <SourceNoteConflict comparison={sourceNotes} /> : noteFields
            ? noteFields.map(({ field, mine, stored }) => <FieldComparison key={field} comparison={{
                title: fieldLabel(t, field), valueKind: 'field',
                mine: field === 'type' ? t('studiesWorkspace.type.' + mine) : mine || t('dataSync.emptyField'),
                stored: field === 'type' ? t('studiesWorkspace.type.' + stored) : stored || t('dataSync.emptyField'),
              }} />)
            : textFields ? textFields.map(({ path: [field], mine, theirs }) => <FieldComparison key={field} comparison={{
                title: prayer && field === 'answeredAt'
                  ? t('prayer.detail.answeredOn') : fieldLabel(t, field), valueKind: 'field',
                mine: textValue(field, mine), stored: textValue(field, theirs),
              }} />)
              : primaryComparison && <FieldComparison comparison={primaryComparison} />}
          {referenceReview && <div className="space-y-2">
            {referenceReview.rows.length > 0 && <FieldComparison comparison={studyNoteReferenceComparison(referenceReview.rows, t, resolveAppLocale(interfaceLanguage))} />}
            {referenceReview.fields.map(({ path, mine, theirs }) => <FieldComparison key={path[0]} comparison={{
              title: fieldLabel(t, path[0]), valueKind: 'field',
              mine: mine.exists ? show(mine.value) : t('legacyRecovery.empty'),
              stored: theirs.exists ? show(theirs.value) : t('legacyRecovery.empty'),
            }} />)}
          </div>}
        </section>}
        <SaveConflictBanner
          entityKey={entry.resource.collection === 'studyNotes' ? 'entityNote' : entry.resource.collection === 'sermons' ? 'entitySermon' : 'entityRecord'}
          pendingText={showComparison ? undefined : mine || undefined}
          description={listVersions ? t('dataSync.listVersionsChanged')
            : comparingField ? t((referenceReview?.fields.length || comparingTextFields) ? 'dataSync.noteFieldsChanged' : 'dataSync.fieldVersionChanged') : undefined}
          keepMineLabel={versionActions ? t('dataSync.useLocalVersion') : undefined}
          takeTheirsLabel={versionActions ? t('dataSync.useStoredVersion') : undefined}
          keepMineDisabled={placement?.available === false}
          onKeepMine={() => { void settle('mine', browser, entry, Boolean(placement || sourceNotes || readStudyNoteReferenceComparison(checkpoint) || readCommentPlaceComparison(checkpoint) || readCommentTextComparison(checkpoint) || noteFields || textFields || exactTagColor)); }}
          onTakeTheirs={() => { void askBeforeSettling(entry, 'theirs', {
            fieldOnly: comparingField,
            multipleFields: Boolean((referenceReview?.fields.length && referenceReview.rows.length) || comparingTextFields),
            verifyStored: Boolean(listVersions),
          }); }}
          busy={busy}
          className="mb-3"
        />
      </>
    );
  }

  const sayReason = (shown: ReadonlySet<string>): string | null => {
    const key = refusalReason(entry.refusalCodes, shown);
    return key ? t(key) : null;
  };
  const heading: Record<Exclude<Kind, 'conflict'>, [string, string | null]> = {
    refused: [t(REFUSED_TITLE), sayReason(ONE_SHOT_REFUSAL_REASONS)],
    refusedCreate: [t(REFUSED_TITLE), entry.refusalCodes?.includes(TAG_NAME_EXISTS) ? t('settings.tagNameExists') : sayReason(SIZE_REFUSAL_REASON)],
    deletedThere: [t('freshness.deletedElsewhereTitle'), t('freshness.deletedElsewhereBody')],
    deletedHere: [t('dataSync.deleteConflictTitle'), t('dataSync.deleteConflictBody')],
    refusedDelete: [t('dataSync.deleteRefusedTitle'), t('dataSync.deleteRefusedBody')],
    several: [t(CONFLICT_TITLE), t('dataSync.severalDrafts')],
  };
  const [title, body] = heading[entry.kind];
  const severalReason = entry.kind === 'several' ? sayReason(SIZE_REFUSAL_REASON) : null;
  const deletion = entry.kind === 'deletedHere' || entry.kind === 'refusedDelete';
  const shown = deletion ? entry.theirs : mine;
  return notice(
    <div role="alert" className={NOTICE_BOX}>
      <p className={NOTICE_TITLE}>{title}</p>
      {body && <p className={NOTICE_BODY}>{body}</p>}
      {severalReason && <p className={NOTICE_BODY}>{severalReason}</p>}
      {shown && (
        <pre className={NOTICE_TEXT}>{shown}</pre>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {deletion ? (
          <>
            <button type="button" disabled={busy} onClick={() => { void settle('theirs'); }} className={PRIMARY_BUTTON}>{t('dataSync.keepRecord')}</button>
            <button type="button" disabled={busy} onClick={() => { void (entry.theirs ? askBeforeDelete(entry) : settle('mine')); }} className={SECONDARY_BUTTON}>
              {entry.kind === 'refusedDelete' ? t('dataSync.retryDelete') : t('dataSync.deleteAnyway')}
            </button>
          </>
        ) : (
          <>
            <button type="button" disabled={busy || !mine} onClick={() => { void copyToClipboard(mine); }} className={PRIMARY_BUTTON}>{t(COPY_ACTION)}</button>
            <button type="button" disabled={busy} onClick={() => { void askBeforeSettling(entry, 'theirs'); }} className={SECONDARY_BUTTON}>
              {entry.kind === 'deletedThere' || entry.kind === 'refusedCreate' ? t('freshness.discardAction') : t(ACCEPT_REMOTE)}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * A SCREEN'S DRAFT THE SERVER ANSWERED AFTER THE PERSON LEFT THAT SCREEN — said once, anywhere,
 * with its text. Keeping the words needs that screen's editor, so it is reached by the link; the
 * stored version is taken here (BUG-20261013-screen-draft-notice-offers-no-choice): a notice on
 * every page with nothing to decide in it was all the person saw. `takeStoredVersion` settles every
 * copy of the draft, the screen open in another tab included.
 */
/** A screen's draft refused as too large says why, in the notice's own secondary text; nothing else changes. */
function SizeRefusalLine({ entry }: { entry: Waiting }) {
  const { t } = useTranslation();
  const key = refusalReason(entry.refusalCodes, SIZE_REFUSAL_REASON);
  return key ? <p className={NOTICE_BODY}>{t(key)}</p> : null;
}

function ScreenDraftNotice({ entry, mine, busy, onCopy, onTakeStored }: {
  entry: Waiting; mine: string; busy: boolean; onCopy: () => void; onTakeStored?: () => void;
}) {
  const { t } = useTranslation();
  const href = documentScreenHref(entry.resource, entry.screenValue);
  const title = entry.kind === 'refused' || entry.kind === 'refusedCreate' || entry.kind === 'refusedDelete'
    ? t(REFUSED_TITLE) : t(CONFLICT_TITLE);
  const groupTitleReview = entry.records.some(({ checkpoint }) => waitsForHardQuestionGroupTitleReview(checkpoint));
  const lockedPoint = onTakeStored && entry.kind === 'refused' && entry.resource.collection === 'sermons' && entry.operationIds.length === 1
    ? refusalReason(entry.refusalCodes, POINT_LOCK_REASON) : undefined;
  const bodyKey = groupTitleReview ? 'dataSync.listVersionsChanged' : entry.questionExactReview
    ? entry.resource.collection === 'hardQuestionThemes' ? 'dataSync.basisReviewBody' : 'dataSync.screenReviewBody'
    : entry.actionResolutionRequired ? 'dataSync.wholeActionDraftBody' : lockedPoint ?? 'dataSync.screenDraftBody';
  return (
    <div role="alert" className={NOTICE_BOX}>
      <p className={NOTICE_TITLE}>{title}</p>
      <p className={NOTICE_BODY}>{t(bodyKey)}</p>
      <SizeRefusalLine entry={entry} />
      {mine && (
        <pre className={NOTICE_TEXT}>{mine}</pre>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {/* Marks belong to a translation's words. A repeated recovery link must enter that reader
            anew even after a manual translation choice on the same URL. The draft is durable. */}
        {href && (entry.resource.collection === 'bibleMarks'
          ? <a href={href} className={PRIMARY_BUTTON}>{t('dataSync.openToDecide')}</a>
          : <Link href={href} className={PRIMARY_BUTTON}>{t('dataSync.openToDecide')}</Link>)}
        {onTakeStored && <button type="button" disabled={busy} onClick={onTakeStored} className={SECONDARY_BUTTON}>{t(ACCEPT_REMOTE)}</button>}
        {mine && <button type="button" disabled={busy} onClick={onCopy} className={SECONDARY_BUTTON}>{t(COPY_ACTION)}</button>}
      </div>
    </div>
  );
}

/**
 * SCREEN DRAFTS NO SCREEN CAN DECIDE: several chains of requests answered for one document, between
 * which the engine never picks, so a screen opened on it takes none of them over. Every draft is shown
 * in full for copying, and the one choice is the server's version — as for several one-shot drafts.
 */
function UndecidableScreenDrafts({ entry, mine, busy, onCopy, onTakeStored }: {
  entry: Waiting; mine: string; busy: boolean; onCopy: () => void; onTakeStored: () => void;
}) {
  const { t } = useTranslation();
  const title = entry.kind === 'refused' || entry.kind === 'refusedCreate' || entry.kind === 'refusedDelete'
    ? t(REFUSED_TITLE) : t(CONFLICT_TITLE);
  return (
    <div role="alert" className={NOTICE_BOX}>
      <p className={NOTICE_TITLE}>{title}</p>
      <p className={NOTICE_BODY}>{t('dataSync.screenDraftsUndecidable')}</p>
      <SizeRefusalLine entry={entry} />
      {mine && <pre className={NOTICE_TEXT}>{mine}</pre>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy || !mine} onClick={onCopy} className={PRIMARY_BUTTON}>{t(COPY_ACTION)}</button>
        <button type="button" disabled={busy} onClick={onTakeStored}
          className={SECONDARY_BUTTON}>
          {t(ACCEPT_REMOTE)}
        </button>
      </div>
    </div>
  );
}
