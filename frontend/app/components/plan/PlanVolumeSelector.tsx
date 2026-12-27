import { AlignLeft, List, ListTree } from 'lucide-react';
import React from 'react';

import { PLAN_STYLES } from '@/api/clients/planTypes';
import { savePlanVolume, usePlanVolume, usePlanVolumeWritable } from '@/components/plan/planVolume';
import { useTranslation } from '@locales/useTranslation';

import type { PlanStyle } from '@/api/clients/planTypes';
import type { PlanPart } from '@/components/plan/planVolume';

const ICONS: Record<PlanStyle, typeof List> = { memory: AlignLeft, narrative: List, exegetical: ListTree };

/** The choice's full name, for a screen reader. */
const PLAN_VOLUME_LABELS: Record<PlanPart, string> = {
  introduction: 'plan.style.forIntroduction',
  main: 'plan.style.forMain',
  conclusion: 'plan.style.forConclusion',
};

/**
 * Short, Medium or Detailed for one part of the sermon, in the part's own heading (`planVolume.ts`).
 *
 * It stays live while a point is being written: a request carries the volume it was asked with. On a phone it takes a
 * row of its own under the heading, three equal places for a finger. Each save closes the account for some 30 ms
 * (`accountChoice.ts`), so the dimming waits: it speaks only of an account that stays closed.
 */
export default function PlanVolumeSelector({ part, className = '' }: { part: PlanPart; className?: string }) {
  const { t } = useTranslation();
  const chosen = usePlanVolume()[part];
  const writable = usePlanVolumeWritable();

  return (
    <div
      role="group"
      aria-label={t(PLAN_VOLUME_LABELS[part])}
      data-testid={`plan-volume-${part}`}
      className={`flex gap-1 rounded-lg bg-white/70 p-1 dark:bg-gray-900/50 ${writable ? '' : 'opacity-60 transition-opacity delay-300'} ${className}`}
    >
      {PLAN_STYLES.map((volume) => {
        const Icon = ICONS[volume];
        return (
          <button
            key={volume}
            type="button"
            onClick={() => savePlanVolume(part, volume)}
            disabled={!writable}
            aria-pressed={volume === chosen}
            title={t(`plan.style.${volume}Desc`)}
            className={`inline-flex min-h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:cursor-not-allowed sm:flex-none ${
              volume === chosen
                ? 'bg-white text-gray-900 shadow-sm ring-1 ring-gray-300 dark:bg-gray-700 dark:text-white dark:ring-gray-500'
                : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t(`plan.style.${volume}`)}
          </button>
        );
      })}
    </div>
  );
}
