'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import MarkdownDisplay from '@/components/MarkdownDisplay';
import { BufferedTextScope } from '@/components/ui/useBufferedText';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { readThoughtBirth, restoreThoughtTag, useDataForm, useRecoveryDiscovery } from '@/data-engine/react.client';
import { useDiscardQuestion } from '@/hooks/useConfirm';
import { useScrollLock } from '@/hooks/useScrollLock';
import { useTextDictation } from '@/hooks/useTextDictation';
import { sayFailure } from '@/utils/actionFailureMessage';
import { newClientId } from '@/utils/clientId';
import { deepCleanUndefined } from '@/utils/deepCleanUndefined';
import { trimKeepingIndent } from '@/utils/lineIndent';
import { observeRejection } from '@/utils/observeRejection';
import { addSermonThought, patchSermonThought } from '@/utils/sermonThoughtEdits';
import { customTagNameKey, isStructureTag, normalizeStructureTag } from '@/utils/tagUtils';
import { findThoughtSectionInStructure } from '@/utils/thoughtOrdering';
import { useTranslation } from '@locales/useTranslation';

import FormDialog, { FormActions } from '../ui/FormDialog';
import { RichMarkdownEditor } from '../ui/RichMarkdownEditor';

import { ThoughtOutlineField } from './ThoughtOutlineField';
import { ThoughtTagHistory } from './ThoughtTagHistory';
import { ThoughtTagsField } from './ThoughtTagsField';
import { ThoughtTextHeader } from './ThoughtTextHeader';

import type { ObservedTextAppend } from '../ui/richMarkdownComposition';
import type { DocumentData, Json } from '@/data-engine/types';
import type { Sermon, Thought } from '@/models/models';
import type { ThoughtFieldPatch } from '@/utils/sermonThoughtEdits';
import type { VisualSectionKey } from '@/utils/sermonVisualOrder';

const json = (value: Sermon) => deepCleanUndefined(value) as unknown as DocumentData;
const placement = [['structure'], ['thoughtsBySection']] as const;
interface Props {
  away?: boolean;
  sermonId: string;
  thoughtId?: string;
  boardSection?: VisualSectionKey;
  initialOutlinePointId?: string;
  allowedTags: { name: string; color: string; translationKey?: string }[];
  onClose: () => void;
}

function recoveryPreview(value: Json | undefined, initialThoughts: Json | undefined): string {
  if (!value || typeof value !== 'object') return '';
  if (!Array.isArray(value)) return typeof value.text === 'string' ? value.text.slice(0, 500) : '';
  const original = Array.isArray(initialThoughts) ? initialThoughts : [];
  return value.flatMap(item => item && typeof item === 'object' && !Array.isArray(item) && typeof item.text === 'string'
    && !original.some(before => before && typeof before === 'object' && !Array.isArray(before) && before.id === item.id)
    ? [item.text] : []).join('\n').slice(0, 500);
}

function thoughtInForm(sermon: Sermon | null, initial: Sermon | null, thoughtId?: string) {
  if (thoughtId) return sermon?.thoughts.find(item => item.id === thoughtId);
  if (!initial) return undefined;
  return sermon?.thoughts.find(item => !initial.thoughts.some(original => original.id === item.id));
}

/** Typing changes only a durable manual stage; Save captures its opening ancestor. */
export function EngineThoughtModal({ sermonId, thoughtId, boardSection, initialOutlinePointId, allowedTags, onClose, away }: Props) {
  const { t } = useTranslation();
  const { askBeforeDiscard, discardDialog } = useDiscardQuestion();
  const [newThought] = useState<Thought>(() => ({
    id: newClientId(), text: '', tags: [], date: new Date().toISOString(),
    ...(initialOutlinePointId ? { outlinePointId: initialOutlinePointId } : {}),
  }));
  // Each creation opening is independent, including while earlier creations are offline.
  // Creation selects the array and explicitly shares recovery across unique creation slots,
  // so discovery can restore the original embedded ID. Existing thought selection differs.
  // Existing thoughts select their stable child identity, never a display index.
  const sameThought = useCallback((opening: DocumentData, saved: DocumentData) => {
    if (!thoughtId) return false;
    const birth = readThoughtBirth(thoughtId, opening);
    return Boolean(birth && readThoughtBirth(thoughtId, saved) === birth);
  }, [thoughtId]);
  const form = useDataForm({ collection: 'sermons', id: sermonId }, thoughtId ? `thought:${thoughtId}` : `thought-create:${newThought.id}`,
    thoughtId ? [['thoughts', { id: thoughtId }], ...placement] : [['thoughts'], ...placement],
    thoughtId ? 'same-slot' : 'same-selection', { followUntouched: thoughtId ? sameThought : undefined });
  const { loading, begin } = form;
  useEffect(() => { if (!loading) void begin().catch(() => undefined); }, [loading, begin]);
  const sermon = form.data as unknown as Sermon | null;
  const initial = form.openingData as unknown as Sermon | null;
  const thought = thoughtInForm(sermon, initial, thoughtId);
  const shown = thought ?? newThought;
  const creationSection = boardSection === 'ambiguous' ? undefined : boardSection;
  // A recovered creation keeps the placement of its own draft.
  const outlineSection = boardSection && !thoughtId && thought
    ? findThoughtSectionInStructure(sermon?.structure ?? sermon?.thoughtsBySection, thought.id) ?? boardSection
    : boardSection;
  const addThought = (current: Sermon, patch: ThoughtFieldPatch) => addSermonThought(current, { ...newThought, ...patch }, creationSection);
  const missingOpening = !thoughtId && form.active && !initial;
  const hasEditor = !missingOpening && !loading && form.active && form.status?.phase !== 'deleted' && (!thoughtId || Boolean(thought));
  const readOnly = !hasEditor || form.busy;
  const change = (patch: ThoughtFieldPatch) => {
    if (readOnly) return;
    return observeRejection(form.update(current => {
      const value = current as unknown as Sermon;
      const existing = value.thoughts.find(item => item.id === shown.id);
      if (thoughtId && !existing) throw new Error('The thought was deleted');
      return json(existing ? patchSermonThought(value, existing.id, patch)
        : addThought(value, patch));
    }));
  };
  const recordedAppend = useRef<{ scope: object; append: ObservedTextAppend } | null>(null);
  const dictation = useTextDictation({
    acceptAfterText: true,
    recordingContext: { context: 'thought', contextId: JSON.stringify([sermonId, thoughtId ?? 'new']) },
    onText: async text => {
      if (readOnly) throw new Error('The thought is not available for dictation');
      await form.update(current => {
        const value = current as unknown as Sermon;
        const existing = value.thoughts.find(item => item.id === shown.id);
        const before = existing?.text ?? '';
        const after = [before, text].filter(Boolean).join('\n\n');
        const previous = recordedAppend.current;
        const first = previous?.scope === form.recoveryIdentity && previous.append.after === before ? previous.append.before : before;
        recordedAppend.current = { scope: form.recoveryIdentity, append: { before: first, after } };
        const patch = { text: after };
        return json(existing ? patchSermonThought(value, existing.id, patch) : addThought(value, patch));
      });
    },
    onEmpty: () => toast.error(t('errors.audioProcessing')), onError: words => toast.error(sayFailure(words, t)),
  });
  const observedAppend = recordedAppend.current?.scope === form.recoveryIdentity ? recordedAppend.current.append : undefined;
  const isBusy = form.busy || dictation.isProcessing || dictation.isRecording;
  const paused = Boolean(away && !isBusy);
  useScrollLock(!paused);
  const recovery = useRecoveryDiscovery({ identity: form.recoveryIdentity, enabled: !loading && form.recoveryReady, version: form.recoveryVersion,
    list: async () => (await form.listRecoverable()).map(source => ({ id: source.scopeId,
      title: String(source.record.baseline.value?.title ?? sermonId),
      preview: recoveryPreview(source.record.stage[0].value, source.record.openingSelection?.[0]?.value ?? source.record.baseline.value?.thoughts),
      discard: () => form.discardRecovery(source) })),
    recover: form.recover });
  // A reopened page may show a manual answer owned by its previous editor. Only that
  // exact durable copy can restore the choice. Never preselect it over new typing.
  const borrowed = thoughtId && form.status?.phase === 'conflict' && !form.dirty && !form.exactChoice
    && form.borrowedRecoveryIds?.length === 1 ? form.borrowedRecoveryIds[0] : undefined;
  const reviewRecoveryId = borrowed && recovery.choices.some(choice => choice.id === borrowed) ? borrowed : undefined;
  const save = async () => {
    if (isBusy || dictation.error || readOnly || !form.durable || !form.dirty || !form.status?.canSave || !shown.text.trim()) return;
    const original = (form.initialData as unknown as Sermon | null)?.thoughts.find(item => item.id === shown.id);
    const locationChanged = original && ((original.outlinePointId ?? null) !== (shown.outlinePointId ?? null)
      || (original.subPointId ?? null) !== (shown.subPointId ?? null));
    const metadata = thoughtId ? form.captureDocumentMetadataAction({
      thoughtTagId: thoughtId, thoughtTextId: thoughtId, ...(locationChanged && { thoughtPlacementId: thoughtId }),
    }) : undefined;
    try {
      const trim = (current: DocumentData) => json(patchSermonThought(current as unknown as Sermon, shown.id, { text: trimKeepingIndent(shown.text) }));
      if (metadata) await form.save(trim, metadata);
      else await form.save(trim);
      await dictation.accept().catch(() => undefined);
      onClose();
    }
    catch { /* The shared form retains the draft and exposes the failure. */ }
  };
  const restoreTag = async (tag: string, present: boolean) => {
    if (!thoughtId || !thought || readOnly || isBusy || !form.durable || form.dirty
      || !form.status || form.status.phase === 'conflict') throw new Error('The thought is not available for editing');
    const metadata = form.captureDocumentMetadataAction({ thoughtTagId: thoughtId });
    await form.save(current => restoreThoughtTag(current, thoughtId, thought.date, tag, thought.tags.includes(tag), present), metadata);
    onClose();
  };
  const cancel = async () => {
    if (isBusy) return;
    const discard = async () => { await Promise.all([form.cancel(), dictation.discard()]); onClose(); };
    // The form already asks for dirty text; a failed raw take can exist without any typed edit.
    await askBeforeDiscard(Boolean(dictation.error) && !form.dirty, discard);
  };
  const resolve = async (choice: 'local' | 'remote') => {
    if (isBusy) return;
    if (choice === 'local') await form.keepLocal(undefined, thoughtId ? form.captureDocumentMetadataAction() : undefined);
    else await form.acceptRemote();
    if (!thoughtId) onClose();
  };
  const versions = form.comparison;
  const words = versions?.thoughtText;
  const comparison = words && words.id === thoughtId ? { mine: words.mine, stored: words.stored, identity: versions?.identity,
    title: t('editThought.textLabel'), valueKind: 'field' as const, scopedChoice: true as const } : undefined;
  const visibleTags = shown.tags.flatMap((name, index) => {
    if (boardSection === undefined) return [{ name, index }];
    if (isStructureTag(name)) return [];
    const canonical = allowedTags.find(tag => customTagNameKey(tag.name) === customTagNameKey(name));
    return [{ name: canonical?.name ?? name, index }];
  });
  const tags = visibleTags.map(tag => tag.name);
  const availableTags = allowedTags.filter(allowed => !tags.some(tag => tag === allowed.name
    || (normalizeStructureTag(tag) !== null && normalizeStructureTag(tag) === normalizeStructureTag(allowed.name))));
  const discardAndClose = async () => {
    if (isBusy) return;
    await Promise.all([form.cancel(), dictation.discard()]);
    onClose();
  };
  return <><FormDialog size="standard" away={paused} title={t(thoughtId ? 'editThought.editTitle' : 'createThought.title')}
    eyebrow={t('thought.editorLabel')} onClose={() => { void discardAndClose().catch(() => undefined); }}
    unsaved={form.dirty || Boolean(dictation.error)} closeDisabled={isBusy} dismissOnBackdrop showCloseButton
    onSubmit={event => { event.preventDefault(); void save(); }}
    footer={<FormActions onCancel={() => { void cancel().catch(() => undefined); }} cancelLabel={t('buttons.cancel')}
        submitLabel={t('buttons.save')} savingLabel={t('buttons.saving')} saving={form.busy} cancelDisabled={isBusy} unsaved={form.dirty}
        submitDisabled={isBusy || Boolean(dictation.error) || readOnly || !form.durable || !form.dirty || !form.status?.canSave || !shown.text.trim()} />}>
    <div className="space-y-5">
      <DataSyncStatus comparison={comparison} subject={form.recoveryIdentity} status={form.status} error={form.error ?? (missingOpening ? t('dataSync.missingOpeningVersion') : null)} errorWords={form.error ? form.errorWords : undefined} onRetry={reviewRecoveryId && !form.status?.readFailed && !form.error ? undefined : form.retry}
        onKeepLocal={() => resolve('local')} onAcceptRemote={() => resolve('remote')}
        recoveryChoices={recovery.choices} reviewRecoveryId={reviewRecoveryId} recoveryLoading={recovery.loading} recoveryError={recovery.error}
        onRecover={recovery.recover} onDiscardRecovery={recovery.discard} />
      <ThoughtOutlineField sermonOutline={sermon?.outline} section={outlineSection} outlinePointId={shown.outlinePointId} subPointId={shown.subPointId}
        disabled={readOnly} onSelect={(outlinePointId, subPointId) => change({ outlinePointId, subPointId })} />
      <ThoughtTagsField tags={tags} allowedTags={allowedTags} availableTags={availableTags} disabled={readOnly}
        onAddTag={tag => change({ tags: [...shown.tags, tag] })}
        onRemoveTag={index => change({ tags: shown.tags.filter((_, i) => i !== visibleTags[index]?.index) })} />
      {thoughtId && thought && sermon?.userId && form.openingGeneration && <ThoughtTagHistory
        key={JSON.stringify([sermon.userId, sermonId, form.openingGeneration, thoughtId, thought.date])}
        owner={sermon.userId} sermonId={sermonId} generation={form.openingGeneration} thought={thought}
        disabled={readOnly || isBusy || !form.durable || form.dirty || form.status?.phase === 'conflict'} onRestore={restoreTag} />}
      <div className="space-y-3">
        <ThoughtTextHeader dictation={dictation} saving={form.busy} readOnly={readOnly} />
        {!hasEditor ? <MarkdownDisplay content={shown.text} />
          : <BufferedTextScope.Provider value={form.recoveryIdentity}>
            <RichMarkdownEditor editable={!readOnly} valueIsUserAction={form.active && !form.showsObservedOpening} value={shown.text} observedAppend={observedAppend} onChange={text => change({ text })} placeholder={t('manualThought.placeholder')} />
          </BufferedTextScope.Provider>}
      </div>
    </div>
  </FormDialog>{discardDialog}</>;
}
