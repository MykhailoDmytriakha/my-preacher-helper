import { motion } from 'framer-motion';
import { useRef, type ReactNode, type RefObject } from 'react';

import { usePanelPosition } from '@/hooks/usePanelPosition';

import { OutlinePointOptions, type OutlinePointOptionsProps } from './OutlinePointOptions';

interface OutlinePointListProps extends OutlinePointOptionsProps {
  /** The button that opened the list. */
  anchor: RefObject<HTMLElement | null>;
  widthClassName: string;
  heading?: ReactNode;
}

/**
 * The points under the button that opened them, or above it when the room below is short: the last thought of a
 * phone's page left the list a few pixels, and it read as a menu that did not open (2026-12-19). Mounted only while
 * the list is shown, its closing fade included, so it fades where it stood.
 */
export function OutlinePointList({ anchor, widthClassName, heading, ...options }: OutlinePointListProps) {
  const ref = useRef<HTMLDivElement>(null);
  usePanelPosition(ref, true, '', { anchor, side: 'below', staysWithAnchor: true });
  return (
    <motion.div ref={ref} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
      className={`absolute z-50 mt-2 max-h-60 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-800 ${widthClassName}`}>
      {heading}
      <OutlinePointOptions {...options} />
    </motion.div>
  );
}
