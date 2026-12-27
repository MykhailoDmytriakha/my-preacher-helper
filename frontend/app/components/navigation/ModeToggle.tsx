'use client';

import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import React, { useEffect, useMemo, useRef, useState } from 'react';

import { useKeyboardStays } from './useKeyboardStays';

export type SermonMode = 'prep' | 'classic' | 'raw';

export interface ModeToggleProps {
  currentMode: SermonMode;
  onSetMode: (mode: SermonMode) => void;
  tSwitchToClassic: string;
  tSwitchToPrep: string;
  tPrepLabel: string;
  tClassicLabel?: string;
  tRawLabel?: string;
  tSwitchToRaw?: string;
  compactBreakpoint?: number;
  /** In the page's own column: the three parts share its width, and one button opens them only where their names would not fit. */
  fluid?: boolean;
}

const COMPACT_BREAKPOINT = 640;
/** Three equal parts, each with room for the longest name ("Классический"); in rem — the names grow with the reader's own text size. */
const FLUID_LEAST_REM = 21.25;
const fluidLeast = () => FLUID_LEAST_REM * (typeof window === 'undefined' ? 16 : parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16);

function useIsCompact(breakpoint: number, expandedWidth: number) {
  const [isCompact, setIsCompact] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const sync = () => {
      const available = containerRef.current?.clientWidth ?? 0;
      setIsCompact(window.innerWidth < breakpoint || (available > 0 && available < expandedWidth));
    };
    sync();
    window.addEventListener('resize', sync);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    if (containerRef.current) observer?.observe(containerRef.current);
    return () => {
      window.removeEventListener('resize', sync);
      observer?.disconnect();
    };
  }, [breakpoint, expandedWidth]);

  return { isCompact, containerRef };
}

const ModeToggle: React.FC<ModeToggleProps> = ({
  currentMode: pageMode,
  onSetMode,
  tSwitchToClassic,
  tSwitchToPrep,
  tPrepLabel,
  tClassicLabel,
  tRawLabel,
  tSwitchToRaw,
  compactBreakpoint = COMPACT_BREAKPOINT,
  fluid = false,
}) => {
  // The press is answered at once, before the page draws the mode (it may take a second): what is shown is the mode asked for.
  const [{ mode: currentMode, page: answeredFor }, setShown] = useState({ mode: pageMode, page: pageMode });
  if (answeredFor !== pageMode) setShown({ mode: pageMode, page: pageMode });
  // Back before the page has drawn the mode asked for: the page never leaves its own, so there is no change to follow.
  useEffect(() => {
    const back = () => setShown({ mode: pageMode, page: pageMode });
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [pageMode]);
  const choose = (mode: SermonMode) => {
    if (mode === currentMode) return;
    setShown({ mode, page: pageMode });
    onSetMode(mode);
  };
  const segments = useMemo(
    () => [
      {
        mode: 'prep' as const,
        label: tPrepLabel,
        title: tSwitchToPrep,
        minWidth: 170,
        testId: 'toggle-prep',
        roundedClass: 'sm:rounded-l-full',
      },
      {
        mode: 'classic' as const,
        label: tClassicLabel ?? tSwitchToClassic,
        title: tSwitchToClassic,
        minWidth: 150,
        testId: 'toggle-classic',
        roundedClass: '',
      },
      {
        mode: 'raw' as const,
        label: tRawLabel ?? tSwitchToRaw ?? 'Scratch notes',
        title: tSwitchToRaw ?? tRawLabel ?? 'Scratch notes',
        minWidth: 150,
        testId: 'toggle-raw',
        roundedClass: 'sm:rounded-r-full',
      },
    ],
    [tClassicLabel, tPrepLabel, tRawLabel, tSwitchToClassic, tSwitchToPrep, tSwitchToRaw]
  );
  const activeIndex = Math.max(segments.findIndex((segment) => segment.mode === currentMode), 0);
  const activeSegment = segments[activeIndex];
  const activeOffset = segments
    .slice(0, activeIndex)
    .reduce((total, segment) => total + segment.minWidth, 0);
  const totalWidth = segments.reduce((total, segment) => total + segment.minWidth, 0);
  const { isCompact, containerRef } = useIsCompact(fluid ? 0 : compactBreakpoint, fluid ? fluidLeast() : totalWidth + 2);
  const keyboardStays = useKeyboardStays(containerRef, isCompact);

  return (
    <div ref={containerRef} className="flex w-full min-w-0 justify-center" {...keyboardStays}>
      {isCompact ? (
        <Listbox value={currentMode} onChange={choose}>
          <ListboxButton className={`group relative inline-flex h-12 w-full touch-none ${fluid ? '' : 'max-w-xs'} items-center justify-center gap-1 rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-600 pl-3 pr-8 text-sm font-semibold text-white shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2`}>
            <span className="truncate">{activeSegment.label}</span>
            <svg aria-hidden="true" className="absolute right-3 h-4 w-4 transition-transform duration-200 group-data-[open]:rotate-180 motion-reduce:transition-none" viewBox="0 0 20 20" fill="none">
              <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </ListboxButton>
          <ListboxOptions anchor="bottom" modal={false} className="z-50 w-max touch-none min-w-[var(--button-width)] rounded-[28px] border border-gray-200 bg-white p-1 shadow-lg [--anchor-gap:6px] focus:outline-none dark:border-gray-700 dark:bg-gray-800">
            {segments.map((segment) => (
              <ListboxOption key={segment.mode} value={segment.mode} className="group flex h-12 cursor-pointer items-center justify-center gap-1 rounded-full px-4 text-sm font-semibold text-gray-700 transition-colors data-[focus]:bg-violet-50 data-[selected]:bg-gradient-to-r data-[selected]:from-violet-600 data-[selected]:to-fuchsia-600 data-[selected]:text-white dark:text-gray-200 dark:data-[focus]:bg-gray-700">
                <span className="truncate">{segment.label}</span>
              </ListboxOption>
            ))}
          </ListboxOptions>
        </Listbox>
      ) : (
        /* `touch-none`: a finger that slides a little on it still presses — it does not start to scroll the page or to go back. */
        <div
          className={`relative inline-flex h-12 touch-none ${fluid ? 'w-full' : 'max-w-full'} items-center overflow-hidden rounded-full bg-white shadow-sm ring-1 ring-inset ring-gray-200 dark:bg-gray-800 dark:ring-gray-700`}
          style={fluid ? undefined : { minWidth: totalWidth }}
        >
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-600 transition-transform duration-200 ease-in-out"
            style={{
              width: fluid ? `${100 / segments.length}%` : activeSegment.minWidth,
              transform: fluid ? `translateX(${activeIndex * 100}%)` : `translateX(${activeOffset}px)`,
              willChange: 'transform',
            }}
          />
          {segments.map((segment) => {
            const isActive = currentMode === segment.mode;
            return (
              <button
                key={segment.mode}
                type="button"
                onClick={() => choose(segment.mode)}
                aria-pressed={isActive}
                className={`relative z-10 inline-flex h-12 items-center justify-center gap-1 ${fluid ? 'min-w-0 flex-1 basis-0 px-1' : 'px-4'} text-sm font-semibold leading-5 transition-colors duration-200 ease-in-out ${segment.roundedClass} ${
                  isActive ? 'text-white' : 'text-gray-700 dark:text-gray-200'
                }`}
                style={fluid ? undefined : { minWidth: segment.minWidth }}
                title={segment.title}
                data-testid={segment.testId}
              >
                <span className="truncate">{segment.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ModeToggle;
