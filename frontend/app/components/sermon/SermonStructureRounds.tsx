'use client';

import React, { useEffect, useRef } from 'react';

import { useTranslation } from '@locales/useTranslation';

import type { StructureRound } from '@/utils/sermonStructure';

interface SermonStructureRoundsProps {
  rounds: StructureRound[];
  index: number;
  disabled: boolean;
  asking: boolean;
  goTo: (at: number) => void;
}

/** Everything he asked for, top to bottom: a press brings back the structure those words gave. Not shown on a phone. */
export default function SermonStructureRounds({ rounds, index, disabled, asking, goTo }: SermonStructureRoundsProps) {
  const { t } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  const here = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const [box, own] = [list.current?.getBoundingClientRect(), here.current?.getBoundingClientRect()];
    if (!box || !own || !list.current) return;
    if (asking) list.current.scrollTop = list.current.scrollHeight;
    else if (own.top < box.top || own.bottom > box.bottom) list.current.scrollTop += own.bottom - box.bottom + 8;
  }, [index, rounds.length, asking]);

  return (
    <>
      <h3 className="hidden px-5 pb-1 pt-6 text-base font-bold text-gray-900 dark:text-gray-100 lg:block">{t('structure.overview.versions')}</h3>
      <div className="relative hidden min-h-0 flex-1 sm:block">
        <ul ref={list} data-testid="structure-rounds" className="flex max-h-48 flex-col gap-2 overflow-y-auto overscroll-contain px-6 pt-3 lg:absolute lg:inset-0 lg:max-h-none lg:px-4">
          {rounds.map(({ id, said, own }, at) => (
            <li key={id} className="shrink-0 lg:first:mt-auto">
              <button ref={at === index ? here : undefined} type="button" disabled={disabled} aria-current={at === index || undefined} onClick={() => goTo(at)}
                className={`block w-full rounded-2xl border-2 px-3.5 py-2.5 text-left text-base leading-snug transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-default ${at === index
                  ? 'border-blue-500 bg-blue-50 text-gray-900 dark:border-blue-400 dark:bg-blue-900/40 dark:text-gray-50'
                  : 'border-transparent bg-gray-200/70 text-gray-800 enabled:hover:bg-gray-200 dark:bg-gray-700/60 dark:text-gray-200 dark:enabled:hover:bg-gray-700'}`}>
                <span className="block whitespace-pre-line break-words">{said ?? t(own ? 'structure.overview.own' : 'structure.overview.first')}</span>
                <span className="mt-1 block text-sm text-gray-600 dark:text-gray-400">{t('structure.overview.version', { at: at + 1 })}</span>
              </button>
            </li>
          ))}
          {asking && <li aria-hidden="true" className="shrink-0 px-3.5 py-1 text-sm text-gray-600 dark:text-gray-400">{t('structure.overview.rebuilding')}…</li>}
        </ul>
      </div>
    </>
  );
}
