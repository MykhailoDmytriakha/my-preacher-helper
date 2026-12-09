'use client';

import { OUTLINE_RIGHT_BAND, insideDropFromMover, isOutlineKind } from '@/(pages)/(private)/sermons/[id]/structure/outlineMover';
import { MoverGap, useMoverCarried, useMoverGap } from '@/mover/react';

import type { Translate } from './types';
import type { SermonOutline } from '@/models/models';
import type { CSSProperties } from 'react';

export function useOutlineInsideDrop(container: string, outline: SermonOutline | undefined, held: boolean) {
  const carried = useMoverCarried();
  const target = useMoverGap(container);
  const drop = !held && outline && target && carried && isOutlineKind(carried.kind)
    ? insideDropFromMover(outline, { ...target, container }, carried)
    : undefined;
  return drop && carried && target ? { ...drop, id: carried.id, height: target.height } : undefined;
}

export function OutlineInsideGap({ height, movesChildren, className, laneInset = '0px', t }: {
  height: number; movesChildren: boolean; className?: string; laneInset?: string; t: Translate;
}) {
  return (
    <MoverGap height={height} className={`[margin-left:var(--outline-gap-margin)] ${className ?? ''}`}
      style={{ '--outline-gap-margin': `calc(${OUTLINE_RIGHT_BAND.offset}px - ${laneInset})` } as CSSProperties}>
      {movesChildren && <div className="px-2 py-1 text-xs text-slate-600 dark:text-slate-300">{t('structure.movePointNestChildren')}</div>}
    </MoverGap>
  );
}
