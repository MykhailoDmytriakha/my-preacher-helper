/**
 * How many, in a small grey circle beside a name — a list's heading, a theme in a list, a topic's line in
 * the word for the occasion; nothing for none. `label` says the number in words («6 вопросов») to a screen
 * reader and as a pointer's tooltip. Moved here from the hard questions (2026-11-28), its first screen.
 */
export function CountChip({ count, label, className = '' }: { count?: number | null; label?: string; className?: string }) {
  if (!count) return null;
  return (
    <span title={label} className={`inline-flex h-5 min-w-[1.25rem] shrink-0 items-center justify-center rounded-full bg-gray-200 px-1.5 text-[11px] font-semibold leading-none tabular-nums text-gray-700 dark:bg-gray-700 dark:text-gray-200 ${className}`}>
      {label ? <><span aria-hidden="true">{count}</span><span className="sr-only">{label}</span></> : count}
    </span>
  );
}
