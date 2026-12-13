import { useMemo, useRef } from 'react';

import { manualFormDecision } from '@/components/common/manualTextBinding';
import { usePublishShellTitle } from '@/components/navigation/shellTitles';
import { sermonConflictComparison } from '@/components/sermon/sermonConflictComparison';
import { SERMON_METADATA_SELECTION } from '@/components/sermon/sermonMetadataForm';
import { churchFieldWords, equalValues, exegeticalDraftTitlePreview, exegeticalRecoveryOpeningTitle, isWorkspaceRecoveryCopy, isPreachDateSave, PREACH_DATE_SELECTION, sermonChurchDraft, sermonSketchRecovery, sermonPreparationCheckDraft, sermonTextDraft, sermonThoughtLockDraft, sermonThoughtPlacementDraft, sermonThoughtRemovalDraft, readOutlineNoteConflict, readOutlineTitleComparison, readSermonOutlineReview, readThoughtBirth, restoreExegeticalPoint, useDataDocument, useDataEngine, useDataForm, useMatchingSavedManualCopy, useRecoveryDiscovery, keptCopyTitleKey, keptRowCopy } from '@/data-engine/react.client';
import { dateFnsLocaleFor, formatDay } from '@/utils/appLocale';
import { preparationConfirmationPaths, preparationSavePathForSlot, preparationWords, type PreparationConfirmation } from '@/utils/preparationFieldValues';
import { fieldLabel } from '@/utils/storedFieldLabel';
import { useTranslation } from '@locales/useTranslation';

import { headingDraftLabels } from './headingDraftLabels';
import { useSermonPreparationFields } from './useSermonPreparationFields';

import type { ManualTextBinding } from '@/components/common/manualTextBinding';
import type { ClosedManualField } from '@/data-engine/closedManualSave';
import type { ExegeticalPointHistoryEntry } from '@/data-engine/exegeticalPointAction';
import type { StoredManualScope } from '@/data-engine/manualScopes.client';
import type { DocumentData, Json } from '@/data-engine/types';
import type { Preparation, Sermon } from '@/models/models';
import type { TFunction } from 'i18next';

export type SermonCorePatch = Partial<Pick<Sermon, 'title' | 'verse' | 'date' | 'church' | 'isPreached' | 'sourceNoteIds'>>;
export interface QueuedCoreDelivery { delivery: 'queued' }
const coreFields = new Set(['title', 'verse', 'date', 'church', 'isPreached', 'sourceNoteIds']);
const CORE_SLOT = 'core';
const METADATA_SLOT = 'sermon-metadata';
export const SERMON_WORKSPACE_SLOT = 'sermon';
const NOT_EDITABLE = 'The sermon is not available for editing';

function changedSketchWords(draft?: Json, stored?: Json) {
  if (!Array.isArray(draft)) return;
  const before = new Map<string, Json>();
  for (const note of Array.isArray(stored) ? stored : []) {
    if (note && typeof note === 'object' && !Array.isArray(note) && typeof note.id === 'string') before.set(note.id, note);
  }
  return draft.flatMap(note => note && typeof note === 'object' && !Array.isArray(note) && typeof note.text === 'string'
    && (typeof note.id !== 'string' || !equalValues(note, before.get(note.id))) ? [note.text] : []).join('\n').slice(0, 500) || undefined;
}

const preparationInputLabels = new Map([
  ['type', 'wizard.steps.goals.goal.typeLabel'],
  ['questionWord', 'wizard.steps.thesis.oneSentence.questionLabel'],
  ['pluralKey', 'wizard.steps.thesis.oneSentence.pluralKeyLabel'],
  ['repeatedWords', 'wizard.steps.textContext.repeatedInput.label'],
  ['verse', 'wizard.steps.textContext.passageInput.label'],
  ['contextNotes', 'wizard.steps.textContext.contextInput.label'],
  ['passageSummary', 'wizard.steps.textContext.passageSummary.label'],
]);

function savedPreparationFieldPreview(name: string, after: ClosedManualField['after'], t: TFunction) {
  const key = preparationInputLabels.get(name);
  const label = key ? t(key) : fieldLabel(t, name);
  const words = name === 'type' ? t('wizard.steps.goals.goal.types.' + after.value)
    : name === 'repeatedWords' ? preparationWords.read(after.value) : after.value;
  return [label, words || t('dataSync.emptyField')].join(' · ');
}

function savedSermonFieldPreview({ path: [field], after, calendarRow }: ClosedManualField, slot: string, t: TFunction, language: string) {
  const preparation = preparationSavePathForSlot(slot);
  if (preparation) return savedPreparationFieldPreview(preparation[preparation.length - 1], after, t);
  if (calendarRow?.field === 'status') return t(after.value === 'preached' ? 'calendar.status.preached' : 'calendar.status.planned');
  if (calendarRow?.field === 'church') return [t('calendar.title'), t('calendar.church'), churchFieldWords(after.value)].join(' · ');
  if (calendarRow?.field === 'churchCity' || calendarRow?.field === 'audience' || calendarRow?.field === 'notes') {
    const words = typeof after.value === 'string' && after.value;
    const label = calendarRow.field === 'churchCity' ? t('calendar.city') : t(`calendar.${calendarRow.field}`);
    const context = calendarRow.field === 'churchCity' ? [calendarRow.churchOpening.name] : [];
    return [...context, label, words || t('dataSync.emptyField')].join(' · ');
  }
  if (field === 'preachDates') {
    const day = typeof after.value === 'string' && formatDay(after.value, dateFnsLocaleFor(language));
    return day ? [t(isPreachDateSave(slot) ? 'calendar.date' : 'addSermon.plannedDateLabel'), day].join(' · ') : t('calendar.dateNotSet');
  }
  if (field !== 'church') return String(after.value ?? '');
  const words = churchFieldWords(after.value);
  return words ? [t('calendar.church'), words].join(' · ') : t('calendar.unspecifiedChurch');
}

/** Apply only supplied fields; undefined explicitly removes an optional field. */
function patchFields(current: DocumentData, patch: Record<string, unknown>, nested = false): DocumentData {
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else if (nested && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const previous = next[key];
      next[key] = patchFields(previous !== null && typeof previous === 'object' && !Array.isArray(previous) ? previous : {}, value as Record<string, unknown>, true);
    } else next[key] = value as Json;
  }
  return next;
}

/** The previous editor owns this answer. Offer its own dialog, never a document-wide retry. */
function savedThoughtToReview(document: ReturnType<typeof useDataDocument>) {
  const { status, state } = document;
  if (!state || document.error || status?.phase !== 'conflict' || status.readFailed || status.canKeepLocal || status.canAcceptRemote
    || state.borrowedManualAnswers?.length !== 1 || !state.failedManualSaveSlot?.startsWith('thought:')) return;
  const { confirmed, draft, remoteCandidate, conflicts } = state.checkpoint;
  const id = state.failedManualSaveSlot.slice('thought:'.length);
  if (!id || !draft || !confirmed.metadata || !remoteCandidate?.value || confirmed.metadata.generation !== remoteCandidate.metadata?.generation
    || conflicts.length !== 1 || !equalValues(conflicts[0].path, ['thoughts', 'id:' + id, 'text'])) return;
  const birth = readThoughtBirth(id, draft);
  if (birth && birth === readThoughtBirth(id, remoteCandidate.value)) return id;
}

/** Core and preparation operations share the same durable document contract as scratch. */
export function useSermonCoreDataDocument(sermonId: string | null) {
  const { owner } = useDataEngine();
  const { t, language } = useTranslation();
  const document = useDataDocument(sermonId ? { collection: 'sermons', id: sermonId } : null, { slot: CORE_SLOT });
  usePublishShellTitle('sermons', sermonId, document.data);
  const titleForm = useDataForm(sermonId ? { collection: 'sermons', id: sermonId } : null, 'title', [['title']]);
  const verseForm = useDataForm(sermonId ? { collection: 'sermons', id: sermonId } : null, 'verse', [['verse']]);
  const prepResource = sermonId ? { collection: 'sermons', id: sermonId } : null;
  const pending = Object.keys(document.state?.checkpoint.pending ?? {});
  const metadataRequest = (document.status?.phase === 'refused' || document.status?.phase === 'conflict')
    && pending.length === 1 ? pending[0] : undefined;
  const retainedSaveForm = useRef<{ sermonId: string | null; slot: string } | null>(null);
  if (metadataRequest) {
    const failedSlot = document.state?.failedManualSaveSlot;
    retainedSaveForm.current = { sermonId, slot: failedSlot && (isPreachDateSave(failedSlot) || preparationSavePathForSlot(failedSlot)) ? failedSlot : METADATA_SLOT };
  }
  // Keep the form identity until an accepted choice has finished retiring its request.
  const saveSlot = retainedSaveForm.current?.sermonId === sermonId ? retainedSaveForm.current.slot : METADATA_SLOT;
  const preparationPath = preparationSavePathForSlot(saveSlot);
  const metadataForm = useDataForm(prepResource, saveSlot, preparationPath ? [preparationPath] : isPreachDateSave(saveSlot) ? PREACH_DATE_SELECTION : SERMON_METADATA_SELECTION);
  const textBinding = (form: typeof titleForm, field: 'title' | 'verse'): ManualTextBinding => ({
    active: form.active, busy: form.busy, ready: form.recoveryReady, value: typeof form.data?.[field] === 'string' ? form.data[field] : '',
    begin: form.begin, cancel: form.cancel,
    update: value => form.update(current => ({ ...current, [field]: value })),
    save: value => form.save(current => ({ ...current, [field]: value }),
      form.captureDocumentMetadataAction()),
  });
  // A copy shown while device storage is silent is for reading: the page disables every editor,
  // the recorder first — a dictated thought must never meet a refusal after the fact
  // (BUG-20260927-engine-open-hangs-on-silent-device-storage).
  const isReadOnly = document.readOnly || !owner || !document.data || document.data.userId !== owner
    || Boolean(document.confirmed?.metadata?.deleted || (document.confirmed && document.confirmed.value === null && document.presence?.kind !== 'creating')
      || (document.remote && document.remote.value === null) || document.remote?.metadata?.deleted);
  const owned = (update: (current: DocumentData) => DocumentData) => (current: DocumentData | null) => {
    if (!current || current.userId !== owner) throw new Error(NOT_EDITABLE);
    return update(current);
  };
  const commit = async (update: (current: DocumentData) => DocumentData, action?: { kind: 'sermon-preparation-check'; field: PreparationConfirmation }): Promise<QueuedCoreDelivery> => {
    if (isReadOnly) throw new Error(NOT_EDITABLE);
    await document.commit(owned(update), action);
    return { delivery: 'queued' };
  };
  const patchCore = (patch: SermonCorePatch) => commit(current => {
    if (Object.keys(patch).some(key => !coreFields.has(key))) throw new Error('Unsupported sermon core field');
    return patchFields(current, patch);
  });
  const patchPreparation = (patch: Partial<Preparation>, field?: PreparationConfirmation) => commit(current => ({
    ...current,
    preparation: patchFields((current.preparation ?? {}) as DocumentData, patch, true),
  }), field && { kind: 'sermon-preparation-check', field });
  const setPreparationConfirmation = async (field: PreparationConfirmation, checked: boolean) => {
    const [, section] = preparationConfirmationPaths[field];
    await patchPreparation({ [section]: { [field]: checked } }, field);
  };
  /**
   * Typing: the change goes into the open document's draft, applied to its newest preparation; the
   * document saves it after a short pause, when the page is hidden and when it is left.
   */
  const editPreparation = (edit: (current: Preparation) => Preparation, delivery: 'draft' | 'commit' = 'draft', nodeId?: string) => {
    if (isReadOnly) return Promise.reject(new Error(NOT_EDITABLE));
    const update = owned(current => ({
      ...current,
      preparation: edit((current.preparation ?? {}) as Preparation) as DocumentData,
    }));
    if (delivery === 'commit') {
      return nodeId ? document.commit(update, { kind: 'exegetical-point', nodeId, intent: 'remove' }) : document.commit(update);
    }
    return nodeId ? document.update(update, { action: { kind: 'exegetical-point', nodeId, intent: 'title' } }) : document.update(update);
  };
  const restorePoint = async (entry: ExegeticalPointHistoryEntry) => {
    if (isReadOnly || document.status?.phase === 'conflict') throw new Error(NOT_EDITABLE);
    const update = owned(current => restoreExegeticalPoint(current, document.data, entry));
    await document.commit(update, { kind: 'exegetical-point', nodeId: entry.nodeId, intent: entry.value ? 'title' : 'remove' });
  };
  const headerForms = { title: titleForm, verse: verseForm };
  const borrowed = Object.values(headerForms).flatMap(form => form.borrowedRecoveryIds ?? []);
  const recoveringHeader = borrowed.length > 0 && document.state?.savedIntentReplaceable === false
    && !titleForm.exactChoice && !verseForm.exactChoice;
  const recoveryReady = titleForm.recoveryReady && verseForm.recoveryReady;
  const headingEditing = titleForm.active || titleForm.dirty || titleForm.busy
    || verseForm.active || verseForm.dirty || verseForm.busy;
  const metadataReady = Boolean(metadataRequest && metadataForm.recoveryReady && recoveryReady && !headingEditing);
  const savedMetadata = useRecoveryDiscovery({
    identity: metadataForm.recoveryIdentity,
    enabled: metadataReady,
    version: JSON.stringify([metadataRequest, metadataForm.recoveryVersion, metadataForm.dirty, metadataForm.active]),
    list: async () => (await metadataForm.listRecoverable()).flatMap(source => {
      const revision = metadataForm.matchingSavedCopyDetails(source)?.revision;
      if (revision === undefined) return [];
      return [{ id: source.scopeId, title: String(source.record.baseline.value?.title ?? sermonId ?? ''),
        canOpen: false, closedManual: { source, revision } }];
    }),
    recover: metadataForm.recover,
  });
  const canOfferCoreDraft = document.status?.phase === 'saved' && !isReadOnly;
  const canOfferAfterRefusal = document.status?.phase === 'refused' && !isReadOnly;
  const offerHeadingDrafts = canOfferCoreDraft && !recoveringHeader && !headingEditing;
  const recovery = useRecoveryDiscovery({
    identity: document.recoveryIdentity,
    enabled: recoveryReady,
    version: JSON.stringify([borrowed, recoveringHeader, canOfferCoreDraft, offerHeadingDrafts, titleForm.recoveryVersion,
      verseForm.recoveryVersion, language, document.status?.phase, document.confirmed?.metadata?.revision, document.discardVersion]),
    list: async () => {
      const preserved = canOfferCoreDraft || canOfferAfterRefusal ? document.listRecoverable() : document.listRecoverable({ manualChoiceCopies: 'only' });
      const forms = Object.values(headerForms).map(async form => {
        const reviewing = recoveringHeader && form.borrowedRecoveryIds?.length;
        if (!reviewing && !offerHeadingDrafts) return [];
        const copies = (await form.listRecoverable()).filter(source => reviewing
          ? form.borrowedRecoveryIds.includes(source.scopeId)
          : !equalValues(source.record.stage, source.record.savedSelection));
        const labels = reviewing ? undefined : headingDraftLabels(copies, t);
        return copies.map(source => {
          const details = reviewing && form.matchingSavedCopyDetails(source);
          return { id: source.scopeId,
            title: reviewing ? String(source.record.baseline.value?.title ?? sermonId ?? '') : fieldLabel(t, source.slot),
            preview: source.record.stage[0]?.exists ? String(source.record.stage[0].value ?? '') : '',
            ...(!reviewing && { headingDraft: source, discard: () => form.discardRecovery(source), ...labels?.get(source.scopeId) }),
            ...(details && { closedManual: { source, ...details } }) };
        });
      });
      const [copies, ...records] = await Promise.all([preserved, ...forms]);
      return [...records.flat(), ...copies.flatMap(source => {
        const { id, record } = source;
        const { checkpoint: { draft, confirmed } } = record;
        const laterPointTitle = canOfferAfterRefusal && source.answer === 'refused'
          && record.checkpoint.unreadableExegeticalProofs?.some(proof => proof.pendingAddition);
        if (readOutlineTitleComparison(record.checkpoint) || readOutlineNoteConflict(record.checkpoint) || readSermonOutlineReview(record.checkpoint)
          || !isWorkspaceRecoveryCopy(record, canOfferCoreDraft || laterPointTitle ? [SERMON_WORKSPACE_SLOT, CORE_SLOT] : [])) return [];
        const check = sermonPreparationCheckDraft(record.checkpoint);
        const recoveredText = sermonChurchDraft(record.checkpoint) ?? sermonTextDraft(record.checkpoint);
        const pointTitle = exegeticalRecoveryOpeningTitle(record);
        const recoveredField = check?.field ?? recoveredText?.field;
        const placement = sermonThoughtPlacementDraft(record.checkpoint);
        const removal = sermonThoughtRemovalDraft(record.checkpoint);
        const sketch = sermonSketchRecovery(record);
        const locked = sermonThoughtLockDraft(record.checkpoint);
        // The thought was deleted there: the saved sermon has no row to name this copy by, so its own words do.
        const deleted = removal === undefined && !sketch && !locked ? keptRowCopy(record) : undefined;
        const title = deleted ? t(keptCopyTitleKey(deleted.list)) : locked ? t('structure.thoughtLockState')
          : sketch ? t(sketch.titleKey)
          : removal !== undefined ? t('dataSync.thoughtRemovalTitle')
          : placement !== undefined ? t('structure.thoughtPlacementTitle')
          : recoveredField ? fieldLabel(t, recoveredField)
          : pointTitle !== undefined ? [t('dataSync.exegeticalPointTitle'), pointTitle].filter(Boolean).join(' · ')
            : String(draft?.title ?? confirmed.value?.title ?? sermonId ?? '');
        const preview = draft?.verse !== confirmed.value?.verse ? String(draft?.verse ?? '')
          : check ? t(check.checked ? 'common.confirmationChecked' : 'common.confirmationUnchecked')
          : deleted ? deleted.words
          : locked ? locked.text + ' · ' + t(locked.checked ? 'structure.locked' : 'structure.unlocked')
          : sketch?.text ?? removal ?? placement ?? recoveredText?.preview
            ?? (exegeticalDraftTitlePreview(record) || changedSketchWords(draft?.scratch, confirmed.value?.scratch));
        return [{ id, title, preview, documentCopy: source,
          discard: () => document.discardRecovery(source) }];
      })];
    },
    recover: id => {
      const form = Object.values(headerForms).find(candidate => candidate.borrowedRecoveryIds?.includes(id));
      return form ? form.recover(id) : document.recover(id);
    },
  });
  // These document choices always open and discard through the page's shared editor.
  // The independent manual forms have their own actions and never cover a note.
  const headerCopies = useMemo(() => recovery.choices.flatMap(choice => 'documentCopy' in choice && choice.documentCopy
    ? [choice.documentCopy] : []), [recovery.choices]);
  const headerFormFor = (source: StoredManualScope) => {
    if (source.slot === saveSlot) return metadataForm;
    return source.slot === 'verse' ? verseForm : titleForm;
  };
  const currentMetadata = metadataReady ? savedMetadata.choices.flatMap(choice => {
    const { source, revision } = choice.closedManual;
    try {
      const details = metadataForm.matchingSavedCopyDetails(source);
      if (details?.revision !== revision) return [];
      const preview = details.fields.filter(({ calendarRow }) => calendarRow?.field !== 'status' || isPreachDateSave(source.slot))
        .map(field => savedSermonFieldPreview(field, source.slot, t, language)).join('\n');
      return [{ ...choice, preview, closedManual: { source, ...details } }];
    } catch { return []; }
  }) : [];
  // A fresh editor has a new identity. Unsaved title and verse stages belong to their manual
  // forms; opening one must not replace the document or an edit already under way.
  const recover = async (id: string) => {
    const choice = recovery.choices.find(candidate => candidate.id === id);
    if (choice && 'headingDraft' in choice && choice.headingDraft) {
      if (!offerHeadingDrafts) throw new Error(NOT_EDITABLE);
      await headerFormFor(choice.headingDraft).recover(id);
      await recovery.refresh();
      return;
    }
    await recovery.recover(id);
  };
  const currentChoices = [...recovery.choices.filter(choice => offerHeadingDrafts || !('headingDraft' in choice && choice.headingDraft)), ...currentMetadata];
  const matchedChoices = useMatchingSavedManualCopy(document.recoveryIdentity, currentChoices, document.confirmed, document.remote,
    (source, revision) => headerFormFor(source).checkMatchingSavedCopy(source, revision),
    (source, revision) => headerFormFor(source).keepMatchingSavedCopy(source, revision));
  const recoveredDecision = (slot: 'title' | 'verse') => {
    const form = headerForms[slot];
    const comparison = form.active || form.exactChoice ? form.comparison : undefined;
    const decision = manualFormDecision(form, comparison ? { identity: comparison.identity,
      mine: String(comparison.mine[slot] ?? ''), stored: String(comparison.stored.value?.[slot] ?? ''),
      ...(comparison.kind === 'returned-sermon-verse' && form.exactChoice && { scopedChoice: true }) } : undefined);
    if (decision && comparison?.kind === 'returned-sermon-verse') {
      decision.keepLocal = () => form.keepLocal(undefined, form.captureDocumentMetadataAction());
    }
    return decision;
  };
  const headerDecision = recoveredDecision('title') ?? recoveredDecision('verse');
  const shownCopy = !headerDecision && preparationPath ? matchedChoices.find(choice => choice.canOpen === false && choice.keepServer)?.id : undefined;
  const preparationFields = useSermonPreparationFields(prepResource, shownCopy);
  const fieldDecision = headerDecision ?? preparationFields.decision;
  // Full-form recovery stays in its editor. The header can retire a verified Save without opening it.
  const recoveryChoices = matchedChoices.filter(choice => choice.canOpen !== false || (!fieldDecision && choice.keepServer));
  const metadataCovered = recoveryChoices.some(choice => choice.canOpen === false);
  // The exact server read can prove the Save before the observer receives that same revision.
  const checkpoint = !fieldDecision && !metadataCovered && document.status?.phase === 'conflict' ? document.state?.checkpoint : undefined;
  const comparison = checkpoint && sermonConflictComparison(checkpoint, t, language, (side, titles) =>
    side === 'local' ? document.keepLocal(checkpoint, titles) : document.acceptRemote(checkpoint, titles));
  return {
    ...document,
    ...(fieldDecision ? { syncSubject: fieldDecision.subject, status: fieldDecision.status, error: fieldDecision.error,
      errorWords: undefined, keepLocal: fieldDecision.keepLocal, acceptRemote: fieldDecision.acceptRemote, retry: fieldDecision.retry } : {}),
    ...(comparison && { keepLocal: () => document.keepLocal(checkpoint), acceptRemote: () => document.acceptRemote(checkpoint) }),
    syncComparison: fieldDecision?.comparison ?? comparison,
    reviewThoughtId: !isReadOnly && comparison ? savedThoughtToReview(document) : undefined,
    headerCopies: recoveryReady ? headerCopies : undefined,
    headerRecovery: recoveryReady ? { recoveryChoices, recoveryLoading: recovery.loading,
      recoveryError: recovery.error, onRecover: recover, onDiscardRecovery: recovery.discard,
      ...(metadataCovered && { deliveryCovered: true, selectSingleChoice: true }) } : undefined,
    titleForm, verseForm,
    ...preparationFields,
    titleBinding: textBinding(titleForm, 'title'), verseBinding: textBinding(verseForm, 'verse'),
    coreValues: {
      title: typeof document.data?.title === 'string' ? document.data.title : '',
      verse: typeof document.data?.verse === 'string' ? document.data.verse : '',
    },
    preparation: (document.data?.preparation ?? {}) as Preparation,
    isReadOnly,
    patchCore,
    patchPreparation,
    setPreparationConfirmation,
    editPreparation,
    restorePoint,
  };
}
