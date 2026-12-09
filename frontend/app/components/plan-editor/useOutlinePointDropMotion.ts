'use client';

import { defaultDropAnimationSideEffects, type DropAnimation } from '@dnd-kit/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { notePointContainerId } from '@/utils/boardDnd';

import type { SermonOutline } from '@/models/models';

const DURATION = 220;
const EASING = 'ease-in-out';
const POINT_ROWS = 'ul > li[data-note-container^="note-point:"]';
const POINT_DROP_ANIMATION: DropAnimation = {
  duration: DURATION,
  easing: EASING,
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0.4' } } }),
};

type Outcome = 'landed' | 'skipped' | 'refused';
type Position = { x: number; y: number };
type Landing = {
  targetOrder: string;
  source: string;
  previous: Map<string, Position>;
  finish: (outcome: Outcome) => void;
};

const order = ({ introduction, main, conclusion }: SermonOutline) =>
  JSON.stringify([introduction, main, conclusion].map(points => (points ?? []).map(point => point.id)));

const measure = (row: HTMLElement): Position => {
  const { left, top } = row.getBoundingClientRect();
  return { x: left + window.scrollX, y: top + window.scrollY };
};

/** Keep the lifted copy in place until the locally captured move reaches the board. */
export function useOutlinePointDropMotion(outline: SermonOutline) {
  const board = useRef<HTMLDivElement>(null);
  const waiting = useRef<Landing | null>(null);
  const animations = useRef<Animation[]>([]);
  const [overlay, setOverlay] = useState(false);
  const [capturing, setCapturing] = useState(false);

  const reset = () => {
    waiting.current?.finish('skipped');
    for (const motion of animations.current) motion.cancel();
    animations.current = [];
    setOverlay(false);
    setCapturing(false);
  };

  useEffect(() => () => {
    waiting.current?.finish('skipped');
    for (const motion of animations.current) motion.cancel();
  }, []);

  useLayoutEffect(() => {
    const landing = waiting.current;
    if (!landing || !board.current || landing.targetOrder !== order(outline)) return;
    const rows = [...board.current.querySelectorAll<HTMLElement>(POINT_ROWS)];
    const moves = rows.flatMap(row => {
      const previous = landing.previous.get(row.dataset.noteContainer ?? '');
      if (!previous) return [];
      const now = measure(row);
      const x = previous.x - now.x, y = previous.y - now.y;
      return Math.abs(x) < 1 && Math.abs(y) < 1 ? [] : [{ row, x, y }];
    });
    animations.current = moves.map(({ row, x, y }) => row.animate([
      { transform: `translate(${x}px, ${y}px)` }, { transform: 'none' },
    ], { duration: DURATION, easing: EASING }));
    const target = rows.find(row => row.dataset.noteContainer === landing.source)?.getBoundingClientRect();
    // dnd-kit scrolls a wholly offscreen target into view before animating the copy.
    const visible = target && target.bottom > 0 && target.right > 0 && target.top < window.innerHeight && target.left < window.innerWidth;
    landing.finish(visible ? 'landed' : 'skipped');
  }, [outline]);

  const begin = (next: SermonOutline, pointId: string) => {
    const rows = board.current?.querySelectorAll<HTMLElement>(POINT_ROWS);
    if (!rows?.length || typeof HTMLElement.prototype.animate !== 'function'
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const source = notePointContainerId(pointId);
    const previous = new Map([...rows].flatMap(row => {
      const label = row.dataset.noteContainer;
      return label && label !== source ? [[label, measure(row)] as const] : [];
    }));
    const targetOrder = order(next);
    if (targetOrder === order(outline)) return;

    setOverlay(true);
    setCapturing(true);
    let finish!: Landing['finish'];
    const outcome = new Promise<Outcome>(resolve => {
      const expiry = window.setTimeout(() => finish('skipped'), 450);
      finish = result => {
        if (waiting.current?.finish !== finish) return;
        window.clearTimeout(expiry);
        waiting.current = null;
        resolve(result);
      };
    });
    waiting.current = { targetOrder, source, previous, finish };
    return {
      refuse: () => finish('refused'),
      complete: outcome.then(result => {
        if (result !== 'landed') setOverlay(false);
        return result === 'refused';
      }),
    };
  };

  return { board, begin, reset, capturing, endCapture: () => setCapturing(false), animation: overlay ? POINT_DROP_ANIMATION : null };
}
