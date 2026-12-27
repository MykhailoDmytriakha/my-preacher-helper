import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { ChevronDown, MessageCirclePlus, Sparkles } from 'lucide-react';
import React, { type ComponentProps } from 'react';

import { useAfterMenuCloses } from '@/hooks/useAfterMenuCloses';
import { useTranslation } from '@locales/useTranslation';

import PlanGenerationButton from './PlanGenerationButton';

/**
 * The sparkles of a point (owner, 2026-12-27, variant 1 of the board: «двойная, звёздочки как сейчас»): one press makes
 * the text as before; once there is a text, the arrow beside it leads to the window where he says what to change.
 */
export default function PlanGenerateControl({ onEdit, ...button }: ComponentProps<typeof PlanGenerationButton> & {
  /** Absent while the point has no text: then there is nothing to change and no arrow. */
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  const menu = useAfterMenuCloses();
  if (!onEdit) return <PlanGenerationButton {...button} />;
  const { colors } = button;
  return (
    <span className="inline-flex shrink-0">
      <PlanGenerationButton {...button} joined />
      <Menu>
        <MenuButton aria-label={t('plan.edits.menu')} title={t('plan.edits.menu')} onFocus={menu.onButtonFocus}
          className="section-button inline-flex h-8 w-8 items-center justify-center rounded-r-md border-l border-white/30 text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
          style={{ backgroundColor: colors.action, '--hover-bg': colors.actionHover, '--active-bg': colors.actionHover } as React.CSSProperties}>
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </MenuButton>
        <MenuItems anchor="bottom end" aria-label={t('plan.edits.menu')}
          className="z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg [--anchor-gap:6px] [--anchor-padding:16px] focus:outline-none dark:border-gray-700 dark:bg-gray-800">
          <MenuItem>
            <button type="button" onClick={menu.later(onEdit)}
              className="flex min-h-11 w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-gray-800 data-[focus]:bg-gray-100 dark:text-gray-100 dark:data-[focus]:bg-gray-700">
              <span className="mt-0.5 flex shrink-0 gap-0.5 text-amber-700 dark:text-amber-300" aria-hidden="true"><Sparkles className="h-4 w-4" /><MessageCirclePlus className="h-4 w-4" /></span>
              <span>
                {t('plan.edits.open')}
                <span className="mt-0.5 block text-xs font-normal text-gray-500 dark:text-gray-400">{t('plan.edits.openHint')}</span>
              </span>
            </button>
          </MenuItem>
        </MenuItems>
      </Menu>
    </span>
  );
}
