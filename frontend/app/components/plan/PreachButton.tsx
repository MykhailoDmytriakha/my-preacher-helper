import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { ChevronDown, Quote, ScrollText } from 'lucide-react';
import React from 'react';

import { useTranslation } from '@locales/useTranslation';

const FILL = 'bg-green-700 text-white transition-colors hover:bg-green-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900';
const ITEM = 'flex min-h-11 w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-gray-800 data-[focus]:bg-gray-100 dark:text-gray-100 dark:data-[focus]:bg-gray-700';

interface PreachButtonProps {
  onPreach: () => void;
  /** Absent when no thought stands in a part of the sermon: then there is one way to preach and no arrow. */
  onPreachByThoughts?: () => void;
  /** Thoughts still «under consideration»: not shown while preaching, so the choice says so beforehand. */
  leftOut?: number;
}

/**
 * «Preach» — one press opens the plan, as always; the arrow beside it offers the sermon's thoughts instead (the owner,
 * 2026-12-15). Two targets, not one menu: the press before going to the pulpit must not gain a step.
 */
export default function PreachButton({ onPreach, onPreachByThoughts, leftOut = 0 }: PreachButtonProps) {
  const { t } = useTranslation();
  return (
    <div className="flex w-full sm:w-auto">
      <button
        type="button"
        onClick={onPreach}
        className={`flex flex-1 items-center justify-center gap-2 px-4 py-1.5 text-sm font-medium sm:flex-none ${onPreachByThoughts ? 'rounded-l-md' : 'rounded-md'} ${FILL}`}
      >
        <ScrollText className="h-6 w-6" aria-hidden="true" />
        {t('plan.preachButton') || 'Preach'}
      </button>
      {onPreachByThoughts && (
        <Menu>
          <MenuButton
            aria-label={t('plan.preachOptions')}
            title={t('plan.preachOptions')}
            className={`flex w-11 shrink-0 items-center justify-center rounded-r-md border-l border-white/30 ${FILL}`}
          >
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </MenuButton>
          <MenuItems
            anchor="bottom end"
            aria-label={t('plan.preachOptions')}
            className="z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg [--anchor-gap:6px] [--anchor-padding:16px] focus:outline-none dark:border-gray-700 dark:bg-gray-800"
          >
            <MenuItem>
              <button type="button" onClick={onPreach} className={ITEM}>
                <ScrollText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {t('plan.preachByPlan')}
              </button>
            </MenuItem>
            <MenuItem>
              <button type="button" onClick={onPreachByThoughts} className={ITEM}>
                <Quote className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {t('plan.preachByThoughts')}
                  {leftOut > 0 && (
                    <span className="mt-0.5 block text-xs font-normal text-gray-500 dark:text-gray-400">
                      {t('plan.preachThoughtsLeftOut', { count: leftOut })}
                    </span>
                  )}
                </span>
              </button>
            </MenuItem>
          </MenuItems>
        </Menu>
      )}
    </div>
  );
}
