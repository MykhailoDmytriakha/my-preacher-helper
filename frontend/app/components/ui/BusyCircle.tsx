/**
 * The turning circle beside words that say what is being waited for, or inside the button that was pressed. It turns with reduced
 * motion too: a circle that stands still says «stuck».
 */
export function BusyCircle({ className = 'h-4 w-4' }: { className?: string }) {
  return <span data-busy-circle="" aria-hidden="true" className={`inline-block shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} />;
}
