import { useId, useLayoutEffect, useRef, useState } from 'react';

import ConfirmModal from '@/components/ui/ConfirmModal';
import { useTranslation } from '@locales/useTranslation';

import type { ServiceOrdersApi } from '@/hooks/useServiceOrders';
import type { ServiceOrder } from '@/models/models';

type Props = {
  shown: ServiceOrder;
  online: boolean;
  comparing: boolean;
  flush?: () => Promise<void>;
  remove: ServiceOrdersApi['deleteOrder'];
  onDeleted: () => void;
  onFailure: (error: unknown) => void;
};

/** Each question holds its own copy, even if a subscription changes the page behind it. */
export function ServiceOrderDelete({ shown, online, comparing, flush, remove, onDeleted, onFailure }: Props) {
  const { t } = useTranslation();
  const hintId = useId();
  const [question, setQuestion] = useState<{ order: ServiceOrder; changed: boolean; remove: Props['remove'] } | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const confirm = async () => {
    if (!question || busy || !online || comparing) return;
    setBusy(true);
    try {
      // Save what was typed first, so a refused deletion cannot swallow those words.
      await flush?.();
      if (!active.current) return;
      const changed = await question.remove(question.order, () => active.current);
      if (changed) setQuestion({ ...question, order: changed, changed: true });
      else onDeleted();
    } catch (error) {
      setQuestion(null);
      if (active.current) onFailure(error);
    } finally {
      setBusy(false);
    }
  };

  const trigger = (
    <button
      type="button"
      onClick={() => setQuestion({ order: shown, changed: false, remove })}
      disabled={!online || comparing}
      aria-describedby={comparing ? hintId : undefined}
      title={!online ? t('serviceOrders.deleteOffline') : undefined}
      className="text-sm font-semibold text-rose-600 transition hover:text-rose-700 disabled:opacity-40 dark:text-rose-400"
    >
      {t('serviceOrders.deleteOrder')}
    </button>
  );
  if (comparing) return (
    <div className="min-w-0 max-w-xs sm:text-right">
      <p role="status" id={hintId} className="mb-1 text-xs text-gray-600 dark:text-gray-300">
        {t('serviceOrders.deleteAfterComparison')}
      </p>
      {trigger}
    </div>
  );
  return <>
    {trigger}
    <ConfirmModal isOpen={Boolean(question)} onClose={() => setQuestion(null)} onConfirm={confirm}
      isDeleting={busy} confirmDisabled={!online}
      title={t(question?.changed ? 'serviceOrders.deleteChanged' : 'serviceOrders.deleteConfirm')}
      confirmText={t(question?.changed ? 'dataSync.deleteAnyway' : 'common.delete')}
      cancelText={t(question?.changed ? 'dataSync.keepRecord' : 'common.cancel')}>
      {question?.changed && (
        <div className="max-h-[45dvh] overflow-y-auto whitespace-pre-wrap text-left text-sm [overflow-wrap:anywhere]">
          <strong>{question.order.title}</strong>
          {question.order.summary && <p>{question.order.summary}</p>}
          <ol className="mt-2 list-inside list-decimal space-y-2">
            {question.order.steps.map(step => <li key={step.id}>
              {step.flagged && '⚑ '}{step.title}
              {step.body && <p>{step.body}</p>}
              {step.scriptureRefs?.length ? <p>{step.scriptureRefs.join(', ')}</p> : null}
            </li>)}
          </ol>
        </div>
      )}
    </ConfirmModal>
  </>;
}
