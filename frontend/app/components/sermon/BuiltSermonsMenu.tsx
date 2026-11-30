'use client';

import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { PlusIcon } from '@heroicons/react/20/solid';
import { useCallback, useRef } from 'react';

import { USAGE_KIND_LOOK } from '@/components/bible/usageKinds';
import { BuiltSermonsList } from '@/components/sermon/BuiltSermonsList';
import { NOTE_TO_SERMON_COLORS } from '@/utils/themeColors';

import type { Sermon } from '@/models/models';
import type { ListReadState } from '@/utils/listReadState';

/**
 * The sermon's capsule: a light capsule with a thin border in the sermons' blue and a solid circle with the open book, the
 * look of a sermon's badge on the Bible's text (`usageKinds.ts`). Whole class names, so Tailwind finds them. The same
 * look is drawn by the analysis's sermons in the Bible (`AnalysisSermons.tsx`), which still spells it out by itself.
 * No height here: 32 px, or 44 px for a finger on a phone — two height classes on one element are decided by
 * Tailwind's own order, not by which is written last, and the 32 won (seen live, 2026-11-30).
 */
export const SERMON_CAPSULE = 'inline-flex max-w-[14rem] shrink-0 items-center gap-1.5 rounded-full border text-[13px] font-semibold transition-[filter] hover:brightness-95 active:brightness-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-60';

/** Marks every door to a new sermon, so a dialog can give the focus to the one on the page now. */
export const SERMON_OPENER_ATTRIBUTE = 'data-sermon-opener';

export function SermonCircle() {
  const { Icon, badge } = USAGE_KIND_LOOK.sermon;
  return (
    <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${badge.circle}`}>
      <Icon className="h-3 w-3 text-white" aria-hidden="true" />
    </span>
  );
}

type BuiltSermonsMenuProps = {
  sermons: Sermon[];
  readState: ListReadState;
  /** The list's heading, «Проповеди из заметки». */
  title: string;
  empty: string;
  openLabel: (title: string) => string;
  /** The capsule's words and name once there are sermons, «Проповеди · 3». */
  listLabel: (count: number) => string;
  /** The capsule's word while there are none, «Проповедь». */
  newWord: string;
  /** The name of every door to a new sermon, «Создать проповедь». */
  createLabel: string;
  /** Opens the new sermon's dialog; gets the capsule, for the dialog to give the focus back to. */
  onCreate: (opener: HTMLElement | null) => void;
  /** Set while a new sermon cannot be made yet: the doors are shut and say why. */
  createDisabledReason?: string;
  /**
   * A phone's title line has no room for words: the capsule shows the book and the number, or the book and «+», and
   * is 44 px tall for a finger.
   */
  compact?: boolean;
  /** Which edge of the capsule the list hangs from — the side of the screen the capsule stands on. */
  align?: 'left' | 'right';
  testId: string;
};

/**
 * THE SERMONS BUILT ON A NOTE, AS ONE CAPSULE IN A HEADER — for a screen with no side panel to list them in. One
 * capsule however many sermons there are (the owner, 31.10, on the analysis's header: three capsules side by side
 * crowded it): «Проповедь +» while there are none, and «Проповеди · 3» once there are, which opens their list —
 * `BuiltSermonsList`, the same as the side panel's — with the door to a new one under it. «Проповедь +» is a claim that
 * there are none, so it waits for a finished read: until then the capsule opens the list, which says it is loading or
 * that the read failed (Codex review, 2026-11-30). The list is anchored to the capsule and kept inside the screen —
 * it turns upwards and shortens on a low one.
 */
export function BuiltSermonsMenu({
  sermons, readState, title, empty, openLabel, listLabel, newWord, createLabel, onCreate, createDisabledReason,
  compact = false, align = 'left', testId,
}: BuiltSermonsMenuProps) {
  const { badge } = USAGE_KIND_LOOK.sermon;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const returnToReplacement = useRef(false);
  const setListTrigger = useCallback((button: HTMLButtonElement | null) => {
    const previous = triggerRef.current;
    if (!button) returnToReplacement.current = previous?.ownerDocument.activeElement === previous;
    triggerRef.current = button;
  }, []);
  const setCreateTrigger = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !returnToReplacement.current) return;
    returnToReplacement.current = false;
    if (button.ownerDocument.activeElement === button.ownerDocument.body) button.focus({ preventScroll: true });
  }, []);
  const size = compact ? 'h-11' : 'h-8';
  const disabled = Boolean(createDisabledReason);

  const hasCount = readState === 'ready' && sermons.length > 0;
  const label = hasCount ? listLabel(sermons.length) : title;

  return (
    <Popover className="inline-flex shrink-0" data-testid={testId}>
      {({ open, close }) => !open && readState === 'ready' && sermons.length === 0 ? (
        <button
          ref={setCreateTrigger}
          type="button"
          onClick={(event) => onCreate(event.currentTarget)}
          disabled={disabled}
          aria-label={createLabel}
          title={createDisabledReason ?? createLabel}
          data-testid={`${testId}-create`}
          {...{ [SERMON_OPENER_ATTRIBUTE]: '' }}
          className={`${SERMON_CAPSULE} ${badge.capsule} ${size} ${compact ? 'gap-1 px-2' : 'pl-[3px] pr-2.5'}`}
        >
          <SermonCircle />
          {!compact && <span className="truncate">{newWord}</span>}
          <PlusIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
        </button>
      ) : (
        <>
          <PopoverButton
            ref={setListTrigger}
            aria-label={label}
            data-testid={`${testId}-trigger`}
            {...{ [SERMON_OPENER_ATTRIBUTE]: '' }}
            className={`${SERMON_CAPSULE} ${badge.capsule} ${size} ${compact ? 'gap-1 px-2' : 'pl-[3px] pr-3'}`}
          >
            <SermonCircle />
            {compact
              ? (hasCount && <span className="tabular-nums" aria-hidden="true">{sermons.length}</span>)
              : <span className="truncate whitespace-nowrap" aria-hidden="true">{label}</span>}
          </PopoverButton>
          <PopoverPanel
            focus
            data-keyboard-overlay
            anchor={align === 'right' ? 'bottom end' : 'bottom start'}
            className="z-50 w-[min(20rem,calc(100vw-1rem))] overscroll-contain rounded-xl border border-gray-200 bg-white p-3 text-left shadow-xl [--anchor-gap:4px] [--anchor-max-height:26rem] [--anchor-padding:8px] focus:outline-none dark:border-gray-700 dark:bg-gray-900"
          >
            <BuiltSermonsList
              testId={`${testId}-list`}
              title={title}
              sermons={sermons}
              readState={readState}
              empty={empty}
              openLabel={openLabel}
            >
              <button
                type="button"
                onClick={() => {
                  const opener = triggerRef.current;
                  close();
                  onCreate(opener);
                }}
                disabled={disabled}
                title={createDisabledReason}
                data-testid={`${testId}-list-create`}
                className={`flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${NOTE_TO_SERMON_COLORS.openerButton}`}
              >
                <PlusIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{createLabel}</span>
              </button>
            </BuiltSermonsList>
          </PopoverPanel>
        </>
      )}
    </Popover>
  );
}
