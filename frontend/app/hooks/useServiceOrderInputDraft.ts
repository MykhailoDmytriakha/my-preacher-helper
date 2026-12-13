import { isReturnedServiceOrderInput, isUnfinishedServiceOrderReference, readServiceOrderInputComparison, readServiceOrderInputValue, useDataDocument, useRecoveryDiscovery, type ServiceOrderInput } from '@/data-engine/react.client';

const SLOT = 'service-order-input';
const words = (value: unknown) => Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : '';

/** The engine stages the input and owns its pause, queue admission, and departure. */
export function useServiceOrderInputDraft(orderId: string) {
  const document = useDataDocument(orderId ? { collection: 'serviceOrders', id: orderId } : null,
    { slot: SLOT, autoSave: false, readOnlyCopy: true });
  // A field is saved against the saved copy this editor holds. Until the server has answered the rite's creation
  // the editor holds none: a save is refused and the words are lost
  // (BUG-20261203-new-service-name-lost-before-creation-confirmed). The fields open when that copy arrives.
  // The test is the copy's value, not its engine metadata: a rite saved before the engine carries none.
  const holdsSavedCopy = Boolean(document.state?.checkpoint.confirmed.value);
  const ready = Boolean(document.state?.checkpoint.draft && !document.readOnly && holdsSavedCopy);
  const stage = (edit: ServiceOrderInput) => document.update(current => {
    if (!current) return current;
    if (edit.field === 'orderTitle') return { ...current, title: edit.value };
    const steps = current.steps;
    if (!Array.isArray(steps)) return current;
    return { ...current, steps: steps.map(step => step && typeof step === 'object' && !Array.isArray(step) && step.id === edit.stepId
      ? { ...step, [edit.field]: edit.value } : step) };
  }, { action: { kind: 'service-order-input', input: edit } });
  const latest = document.remote ?? document.confirmed;
  const recovery = useRecoveryDiscovery({
    identity: document.recoveryIdentity,
    enabled: !document.loading && document.status !== null && !document.restored,
    version: JSON.stringify([document.status?.phase, latest?.metadata?.revision]),
    list: async () => (await document.listRecoverable({ slot: SLOT })).flatMap(source => {
      const { checkpoint } = source.record;
      const inputs = Object.values(checkpoint.serviceOrderInputs ?? {});
      if (!inputs.length) return [];
      return [{ id: source.id, title: words(checkpoint.draft?.title) || orderId,
        preview: inputs.map(input => 'raw' in input ? input.raw ?? words(input.value) : words(input.value)).join('\n').slice(0, 500),
        discard: () => document.discardRecovery(source) }];
    }),
    recover: document.recover,
  });
  const checkpoint = document.state?.checkpoint;
  const inputs = Object.values(checkpoint?.serviceOrderInputs ?? {});
  const referenceContinuations = new Map<string, { raw: string; value: string[]; generation?: string }>();
  for (const input of inputs) {
    if (input.field !== 'scriptureRefs' || input.retainedOnly || !isUnfinishedServiceOrderReference(input)) continue;
    const generation = input.version?.generation ?? checkpoint?.confirmed.metadata?.generation;
    if (latest?.metadata?.deleted || latest?.metadata?.generation !== generation) continue;
    const savedList = readServiceOrderInputValue(latest?.value ?? null, input);
    if (JSON.stringify(savedList) === JSON.stringify(input.value)) {
      referenceContinuations.set(input.stepId, { raw: input.raw, value: input.value, generation });
    }
  }
  const recoveredInputs = Object.entries(checkpoint?.serviceOrderInputs ?? {}).filter(([, input]) => {
    if (document.restored || input.retainedOnly) return true;
    if (input.field === 'scriptureRefs' && isUnfinishedServiceOrderReference(input)) return !referenceContinuations.has(input.stepId);
    if (checkpoint && document.state?.result?.kind === 'conflict' && isReturnedServiceOrderInput(checkpoint, input)) return true;
    if (input.version) return false;
    const stored = readServiceOrderInputComparison(latest, input)?.value;
    return stored !== undefined && JSON.stringify(stored) !== JSON.stringify(input.before);
  });
  return { ready, stage, inputs, referenceContinuations, latest, flush: document.flushServiceOrderInputs, recovery, subject: document.recoveryIdentity, restored: document.restored, status: document.status,
    error: document.error, errorWords: document.errorWords, refresh: document.retry, save: document.saveServiceOrderInput,
    recoveredFields: recoveredInputs.flatMap(([key, input]) => {
      const stored = readServiceOrderInputValue(latest?.value ?? null, input);
      const available = !input.retainedOnly && stored !== undefined && (!input.version || latest?.metadata?.generation === input.version.generation);
      const returned = available && document.state?.result?.kind === 'conflict' && checkpoint && isReturnedServiceOrderInput(checkpoint, input);
      if (available && !returned && JSON.stringify(stored) === JSON.stringify(input.value)) return [];
      if (isUnfinishedServiceOrderReference(input)) {
        return [{ key, input, stored: words(stored), mine: input.field === 'scriptureRefs' ? input.raw : '',
          available, copyOnly: true, mayApply: false, mayUseLocal: false, choose: undefined }];
      }
      const originalValue = JSON.stringify(stored) === JSON.stringify(input.before);
      const mayUseLocal = input.field !== 'orderTitle' || Boolean(input.value.trim());
      const compared = available && !input.version && !originalValue ? readServiceOrderInputComparison(latest, input) : undefined;
      const choose = returned ? {
        local: () => document.keepLocal(checkpoint),
        stored: () => document.acceptRemote(checkpoint),
      } : compared ? {
        local: () => document.saveServiceOrderInput(input, compared),
        stored: () => document.useStoredServiceOrderInput(input, compared),
      } : undefined;
      return [{ key, input, stored: words(stored), mine: 'raw' in input ? input.raw ?? words(input.value) : words(input.value),
        available, copyOnly: !available, mayApply: available && !choose && (Boolean(input.version) || originalValue) && mayUseLocal, mayUseLocal, choose }];
    }),
  };
}
