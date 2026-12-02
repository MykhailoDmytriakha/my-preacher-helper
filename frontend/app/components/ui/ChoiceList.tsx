'use client';

import type { ChangeEventHandler, ReactNode } from 'react';

/**
 * A list of choices in one frame: rows divided by a thin line, the mark centred on its row. The look
 * of the AI model list in the settings, so a picker in a window reads as one list, not a stack of
 * text fields (the owner, 2026-11-30: «Выбор серии выглядит ужасно»).
 */
export function ChoiceList({ children, label, scrollable = false }: { children: ReactNode; label?: string; scrollable?: boolean }) {
  // A long list scrolls inside its frame, so the frame's edges stay put.
  const overflow = scrollable ? 'max-h-80 overflow-y-auto' : 'overflow-hidden';
  return <div role="group" aria-label={label} className={`divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-800 ${overflow}`}>
    {children}
  </div>;
}

/** The round mark of a single choice, or the square of one among several; drawn by the hidden input's state. */
export function ChoiceMark({ type, checked }: { type: 'radio' | 'checkbox'; checked: boolean }) {
  const shape = type === 'radio' ? 'rounded-full' : 'rounded';
  return <span aria-hidden="true" data-testid={checked ? 'selected-choice-mark' : undefined}
    className={`flex h-4 w-4 shrink-0 items-center justify-center border-2 border-slate-400 bg-white ${shape} peer-checked:border-blue-600 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 peer-disabled:border-slate-300 dark:border-slate-500 dark:bg-slate-800 dark:peer-checked:border-blue-400 dark:peer-disabled:border-slate-600 dark:peer-focus-visible:ring-offset-slate-800`}>
    {checked && (type === 'radio'
      ? <span className="h-2 w-2 rounded-full bg-blue-600 dark:bg-blue-400" />
      : <span className="h-2 w-2 rounded-sm bg-blue-600 dark:bg-blue-400" />)}
  </span>;
}

/** One row of a `ChoiceList`; the whole row is the label of its input. */
export function ChoiceRow({ type = 'radio', name, checked, disabled, pinned = false, onChange, children }: {
  type?: 'radio' | 'checkbox'; name?: string; checked: boolean; disabled?: boolean;
  /** Stays at the top of a scrolling list (a way out such as «Без серии»). */
  pinned?: boolean;
  onChange: ChangeEventHandler<HTMLInputElement>; children: ReactNode;
}) {
  const pin = pinned ? 'sticky top-0 z-10 border-b border-slate-100 bg-white dark:border-slate-700 dark:bg-slate-800' : '';
  return <label className={`flex items-center gap-3 px-3 py-2.5 ${pin} ${disabled ? 'cursor-default opacity-50' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/40'}`}>
    <input type={type} name={name} checked={checked} disabled={disabled} onChange={onChange} className="peer sr-only" />
    <ChoiceMark type={type} checked={checked} />
    <span className={`min-w-0 flex-1 break-words text-sm ${checked ? 'font-medium text-slate-900 dark:text-slate-50' : 'text-slate-800 dark:text-slate-200'}`}>{children}</span>
  </label>;
}
