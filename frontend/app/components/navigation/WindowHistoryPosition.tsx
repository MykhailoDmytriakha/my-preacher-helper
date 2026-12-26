'use client';

import { useEffect } from 'react';

import { insideBeside } from '@/components/bible/beside/frame';
import { installWindowHistoryPosition } from '@/utils/windowHistoryPosition.client';

/** One window-history owner across route, shell and document lifetimes. */
export function WindowHistoryPosition() {
  // The Bible beside a page keeps its own place, and must not write over the positions of the tab it shares.
  useEffect(() => (insideBeside() ? undefined : installWindowHistoryPosition()), []);
  return null;
}
