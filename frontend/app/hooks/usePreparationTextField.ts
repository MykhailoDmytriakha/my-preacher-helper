import { useEffect } from 'react';

import { manualFormDecision } from '@/components/common/manualTextBinding';
import { useDataDocument, useDataEngine, useDataForm, useRecoveryDiscovery, type HomileticMoveInput } from '@/data-engine/react.client';
import { preparationSlot, preparationTextField } from '@/utils/preparationFieldValues';
import { useTranslation } from '@locales/useTranslation';

import type { PreparationFieldBinding, PreparationTextBinding } from '@/components/common/manualTextBinding';
import type { DocumentData, Json, ResourceRef } from '@/data-engine/types';
import type { PreparationValue } from '@/utils/preparationFieldValues';

function valueAt(document: DocumentData | null, path: readonly string[]): Json | undefined {
  let value: Json | undefined = document ?? undefined;
  for (const key of path) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    value = value[key];
  }
  return value;
}
function withValue(document: DocumentData, path: readonly string[], value: Json | undefined): DocumentData {
  const [key, ...rest] = path;
  if (!rest.length) {
    const next = { ...document };
    if (value === undefined) delete next[key]; else next[key] = value;
    return next;
  }
  const previous = document[key];
  const nested = previous !== null && typeof previous === 'object' && !Array.isArray(previous) ? previous : {};
  return { ...document, [key]: withValue(nested, rest, value) };
}

const textValue: PreparationValue<string> = {
  read: value => typeof value === 'string' ? value : '', save: value => value, describe: value => value,
};

export function usePreparationTextField(resource: ResourceRef | null, path: readonly string[], captionKey?: string,
  options?: { valid?: (value: string) => boolean; captureMetadataTime?: true }): PreparationTextBinding {
  const valid = options?.valid;
  return usePreparationField(resource, path, captionKey, valid ? { ...textValue, valid } : textValue,
    options?.captureMetadataTime ? { captureMetadataTime: true } : undefined);
}

/** The manual scope owns the raw stage and ancestry; normalization happens only at an explicit choice. */
export function usePreparationField<T>(resource: ResourceRef | null, path: readonly string[], captionKey: string | undefined,
  codec: PreparationValue<T>, options?: { captureMetadataTime: true }): PreparationFieldBinding<T> & { edit(updater: (current: T) => T, fieldInput?: HomileticMoveInput): Promise<void> } {
  const { owner } = useDataEngine();
  const captureTime = options?.captureMetadataTime || preparationTextField(path) !== undefined;
  const { t } = useTranslation();
  const document = useDataDocument(resource, { autoSave: false });
  const form = useDataForm(resource, preparationSlot(path), [[...path]]);
  const value = valueAt(form.data, path);
  const stored = valueAt(document.data, path);
  const stalePristine = form.active && !form.dirty && !form.capturing && JSON.stringify(value) !== JSON.stringify(stored);
  const { loading, active, busy, error, readOnly, data, follow } = form;
  useEffect(() => {
    if (loading || busy || error || readOnly || !data) return;
    if (active && stalePristine) void follow().catch(() => undefined);
    // Each failure stays with the form; unchanged input is not repeatedly submitted.
  }, [loading, active, busy, error, readOnly, data, follow, stalePristine]);
  const recovery = useRecoveryDiscovery({ identity: form.recoveryIdentity, enabled: !form.loading && form.active,
    version: form.recoveryVersion,
    list: async () => (await form.listRecoverable()).map(source => ({ id: source.scopeId,
      title: String(source.record.baseline.value?.title ?? resource?.id ?? ''),
      preview: source.record.stage[0]?.exists ? codec.describe(codec.read(source.record.stage[0].value)) : '',
      discard: () => form.discardRecovery(source) })),
    recover: form.recover });
  const encode = (next: T) => codec.save(next, codec.read(valueAt(form.initialData, path)));
  const reviewed = form.comparison;
  const shortThesisReview = reviewed?.preparationField !== undefined && reviewed.preparationField !== 'goalType';
  const describe = (value: Json | undefined) => {
    const words = codec.describe(codec.read(value));
    if (!shortThesisReview) return words;
    return value === undefined ? t('legacyRecovery.absent') : words || t('dataSync.emptyField');
  };
  const comparison = reviewed ? { identity: reviewed.identity, mine: describe(valueAt(reviewed.mine, path)),
    stored: describe(valueAt(reviewed.remotePreview ?? reviewed.stored.value, path)), title: captionKey ? t(captionKey) : undefined,
    ...(reviewed.preparationField && { scopedChoice: true as const,
      ...(reviewed.preparationField === 'goalType' && { valueKind: 'field' as const }) }) } : undefined;
  const selected = codec.read(value);
  const generation = document.confirmed?.metadata?.generation;
  const canSave = !codec.valid || codec.valid(selected);
  const decision = manualFormDecision(form, comparison);
  if (decision) decision.keepLocal = () => form.keepLocal(
    shortThesisReview ? undefined : current => withValue(current, path, encode(codec.read(valueAt(current, path)))),
    captureTime ? form.captureDocumentMetadataAction() : undefined,
  );
  if (decision?.status && (!canSave || form.comparison?.canKeepLocal === false)) decision.status = { ...decision.status, canKeepLocal: false };
  const edit = (updater: (current: T) => T, fieldInput?: HomileticMoveInput) => form.update(current => {
    const next = updater(codec.read(valueAt(current, path)));
    const opening = valueAt(form.initialData, path);
    const stage = JSON.stringify(next) === JSON.stringify(codec.read(opening)) ? opening : next as Json;
    return withValue(current, path, stage);
  }, fieldInput);
  return {
    canSave, canBegin: !loading && !busy && !error && !readOnly && Boolean(data),
    subject: JSON.stringify([owner, resource, path]),
    ...(owner && resource && generation && { documentIdentity: { owner, id: resource.id, generation } }),
    ready: form.active && !form.loading && !form.readOnly && !stalePristine,
    active: form.active, value: selected, busy: form.busy, dirty: form.dirty,
    error: form.localError ?? null,
    decision,
    comparison,
    begin: form.begin, cancel: form.cancel, retry: form.retry, recovery,
    edit, update: next => edit(() => next),
    save: next => codec.valid && !codec.valid(next) ? Promise.reject(new Error('The field value is not valid for saving')) : form.save(current => withValue(current, path, encode(next)), captureTime ? form.captureDocumentMetadataAction() : undefined),
  };
}
