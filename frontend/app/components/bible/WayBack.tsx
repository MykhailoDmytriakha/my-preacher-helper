'use client';

import { useLayoutEffect, useRef } from 'react';

import { useTranslation } from '@locales/useTranslation';

/**
 * Whether the way back says its place or is its arrow alone: the place stands only while the whole line fits with it and with
 * the book's name in one row. Measured before the paint, by the line's natural width, so the answer never depends on what is
 * shown now. The button is then as wide as what it holds and the room left over goes to the line's free space: shrunk by the
 * line itself, it kept the arrow in a pill of 82 px (2026-12-26). A line too narrow even for the arrow and a name of two rows
 * — «1 Фессалоникийцам» with the tools under 800 px — is drawn tighter (`data-tight`, `BookLine`).
 */
function useLabelWhenItFits() {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const fit = () => {
    const label = labelRef.current;
    const line = buttonRef.current?.closest('header');
    if (!label || !line) return;
    const name = line.querySelector('h1');
    line.removeAttribute('data-tight');
    label.hidden = false;
    if (name) { name.style.flexShrink = '0'; name.style.whiteSpace = 'nowrap'; }
    const fits = line.scrollWidth <= line.clientWidth;
    if (name) { name.style.flexShrink = ''; name.style.whiteSpace = ''; }
    label.hidden = !fits;
    line.toggleAttribute('data-tight', line.scrollWidth > line.clientWidth);
  };
  const fitRef = useRef(fit);
  // Every drawing of the line: the tools come, the colours open, the place grows a digit.
  useLayoutEffect(fit);
  useLayoutEffect(() => {
    const line = buttonRef.current?.closest('header');
    if (!line || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => fitRef.current());
    observer.observe(line);
    return () => { observer.disconnect(); line.removeAttribute('data-tight'); };
  }, []);
  return { buttonRef, labelRef };
}

/** "← Rom 5" in the reader's line: back to the place in the book this one was opened from. */
export function WayBack({ label, onClick }: { label: string; onClick: () => void }) {
  const { t } = useTranslation();
  const { buttonRef, labelRef } = useLabelWhenItFits();
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onClick}
      aria-label={t('bible.backToLabel', { place: label })}
      className="mr-3 inline-flex min-h-9 min-w-11 shrink-0 items-center justify-center gap-x-1 whitespace-nowrap rounded-full border border-gray-200 bg-white px-3 text-[13px] font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-50 dark:border-gray-700 dark:bg-gray-900 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
    >
      <span>←</span>
      <span ref={labelRef}>{label}</span>
    </button>
  );
}

/** The same in a phone's header, where the book's name is already beside it. */
export function PhoneWayBack({ label, onClick }: { label: string; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t('bible.backToLabel', { place: label })}
      className="inline-flex min-h-9 min-w-4 max-w-[4.5rem] items-center truncate whitespace-nowrap text-xs font-semibold text-indigo-700 dark:text-indigo-300"
    >
      {t('bible.backTo', { place: label })}
    </button>
  );
}
