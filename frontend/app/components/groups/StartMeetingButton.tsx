'use client';

import { Menu, MenuButton, MenuHeading, MenuItem, MenuItems, MenuSection } from '@headlessui/react';
import { ChevronDownIcon, PlayIcon } from '@heroicons/react/24/outline';
import Link from 'next/link';

import { conductHref } from '@/utils/conductAddress';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import type { GroupBlockTemplate, GroupFlowItem } from '@/models/models';

// 7 px and the border make the 36 px of «Add block» beside it.
const PART = 'inline-flex items-center border-emerald-200 bg-emerald-50 py-[7px] text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100 focus:outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/60';

/**
 * «Start Meeting» — one press opens the meeting's setup, as always; the arrow beside it lists the blocks and starts
 * the meeting at the chosen one, without the setup (the owner, 2026-12-18). Two targets, as on «Preach»
 * (`PreachButton`): the ordinary start must not gain a step.
 *
 * A step whose block is gone is not offered: the meeting screen has nothing to show for it. With one block there is
 * nothing to choose and no arrow.
 */
export default function StartMeetingButton({ groupId, flow, templates }: {
  groupId: string;
  /** In the meeting's order: a step's number here is the number on its card. */
  flow: readonly GroupFlowItem[];
  templates: readonly GroupBlockTemplate[];
}) {
  const { t } = useTranslation();
  const blocks = new Map(templates.map((template) => [template.id, template]));
  const steps = flow.flatMap((item, index) => {
    const block = blocks.get(item.templateId);
    return block ? [{ id: item.id, number: index + 1, title: item.instanceTitle || block.title, durationMin: item.durationMin }] : [];
  });
  const choice = steps.length > 1;
  const startFrom = t('conduct.startFrom');

  return (
    <div className="inline-flex shrink-0 rounded-xl shadow-sm">
      <Link href={conductHref(groupId)} className={`${PART} gap-2 whitespace-nowrap border px-4 ${choice ? 'rounded-l-xl' : 'rounded-xl'}`}>
        <PlayIcon className="h-4 w-4" aria-hidden="true" />
        {t('conduct.startButton', { defaultValue: 'Start Meeting' })}
      </Link>
      {choice && (
        <Menu>
          <MenuButton
            aria-label={startFrom}
            title={startFrom}
            className={`${PART} group w-11 justify-center rounded-r-xl border border-l-0 data-[open]:bg-emerald-100 dark:data-[open]:bg-emerald-950/60`}
          >
            <ChevronDownIcon className="h-3.5 w-3.5 transition group-data-[open]:rotate-180" aria-hidden="true" />
          </MenuButton>
          <MenuItems
            anchor="bottom end"
            className="z-50 w-[min(22rem,calc(100vw-2rem))] overscroll-contain rounded-xl border border-gray-200 bg-white px-1.5 pb-1.5 shadow-xl [--anchor-gap:6px] [--anchor-max-height:31rem] [--anchor-padding:16px] focus:outline-none dark:border-gray-700 dark:bg-gray-800"
          >
            <MenuSection>
              {/* Stays in sight while a long meeting scrolls under it. */}
              <MenuHeading className={`sticky top-0 z-10 bg-white px-3 pb-1.5 pt-3 text-xs font-semibold dark:bg-gray-800 ${NEUTRAL_CAPTION}`}>
                {startFrom}
              </MenuHeading>
              {steps.map((step) => (
                <MenuItem key={step.id}>
                  {/* Not prefetched: an open menu would ask the server once per block. */}
                  <Link
                    href={conductHref(groupId, step.id)}
                    prefetch={false}
                    className="flex min-h-11 w-full items-start gap-2.5 rounded-lg px-3 py-3 text-sm text-gray-800 focus:outline-none data-[focus]:bg-gray-100 dark:text-gray-100 dark:data-[focus]:bg-gray-700"
                  >
                    <span className={`w-5 shrink-0 text-center text-xs font-bold leading-5 tabular-nums ${NEUTRAL_CAPTION}`}>{step.number}</span>
                    <span className="line-clamp-2 min-w-0 flex-1 font-medium leading-5 [overflow-wrap:anywhere]">{step.title}</span>
                    {step.durationMin ? (
                      <span className={`shrink-0 text-xs leading-5 tabular-nums ${NEUTRAL_CAPTION}`}>
                        {step.durationMin} {t('groupFlow.minutesShort', { defaultValue: 'min' })}
                      </span>
                    ) : null}
                  </Link>
                </MenuItem>
              ))}
            </MenuSection>
          </MenuItems>
        </Menu>
      )}
    </div>
  );
}
