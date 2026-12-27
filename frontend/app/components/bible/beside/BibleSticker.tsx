'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import { inPageSpring } from '@/utils/pageSpring';
import { useTranslation } from '@locales/useTranslation';

import { BibleIcon } from '../BibleIcon';

import styles from './BibleSticker.module.css';
import { onlyOurs } from './onlyOurs';
import { coversPage, findSpot, scrollbarAt, stickerBox, type Box, type Spot } from './stickerSize';


import type { StickerPlace } from './geometry';


/** Unattended this long, it begins to fade (the owner, 2026-12-26: «чтобы она не всегда висела»). */
export const FADES_AFTER = 4000;
/** The pointer this near the sticker, or this near its edge of the window, brings it back. */
const NEAR = 110;
const NEAR_EDGE = 36;
/** The thin edge takes no presses — there may be a button of the page under it. It grows into a sticker for a pointer that stays on it. */
const DWELL_MS = 160;
const FINGER = 20;
/** The page draws itself in steps: it is measured when it first stands, and once more when it has settled. */
const MEASURED_AT = [120, 1200] as const;
/** A press or a key may have changed the page. */
const CHANGED_MS = 300;
/** While the page is still being drawn, a thing may appear under the sticker without the page growing. */
const DRAWN_MS = 3000;
const LOOK_EVERY_MS = 100;
const GLIDE_MS = 180;

function near(box: Box, place: StickerPlace, area: { width: number; height: number }, x: number, y: number): boolean {
  const dx = Math.max(box.left - x, 0, x - box.left - box.width);
  const dy = Math.max(box.top - y, 0, y - box.top - box.height);
  if (Math.hypot(dx, dy) < NEAR) return true;
  if (y < 0) return false;
  if (place.edge === 'top') return y < NEAR_EDGE;
  if (place.edge === 'bottom') return y > area.height - NEAR_EDGE;
  return place.side === 'left' ? x < NEAR_EDGE : x > area.width - NEAR_EDGE;
}

type Found = {
  spot: Spot | null;
  /** The place `spot` was found for. */
  of: string;
  /** Already shown on this page: from here on it moves, rather than appears. */
  seen: boolean;
  glides: boolean;
};
const UNSEEN: Found = { spot: null, of: '', seen: false, glides: false };

/**
 * The free place it stands at; none until the page has been measured. While the page stays, it moves only when something comes under
 * it — so it does not breathe with the scroll — and a new page, place or window is measured anew.
 *
 * A spot counts only for the place it was found for. Carried and let go, the sticker stands where the hand left it until that place is
 * measured, and from there goes to the free one, if it must: never back to where it was taken.
 */
function useSpot(place: StickerPlace, area: { width: number; height: number; top: number }, gone: boolean, carrying: boolean, page: string) {
  const [found, setFound] = useState<Found>(UNSEEN);
  const standsOn = useRef('');
  const letGo = useRef('');
  const { edge, side, tx, ty } = place;
  const { width, height, top } = area;
  const of = `${edge} ${side} ${tx} ${ty}`;
  useEffect(() => {
    if (gone || !width) {
      standsOn.current = '';
      return undefined;
    }
    // On another page it is seen again only where it has been found to stand: its last place may be a button there.
    const here = `${page} ${gone}`;
    if (standsOn.current !== here) {
      standsOn.current = here;
      letGo.current = '';
      setFound(UNSEEN);
    }
    if (carrying) {
      letGo.current = here;
      setFound((was) => (was.seen && !was.spot ? was : { ...UNSEEN, seen: true }));
      return undefined;
    }
    // The page under a sticker just let go has long been drawn: one look is enough, and a second could only move it again.
    const dropped = letGo.current === here;
    letGo.current = '';
    let now: Spot | null = null;
    const look = (anew: boolean) => {
      const own = document.querySelector('[data-bible-beside]');
      const free = (box: Box) => !coversPage({ ...box, top: box.top + top }, own);
      if (!anew && now && now.size !== 'edge' && free(now)) return;
      const scrollbar = edge === 'side' ? scrollbarAt(side, top + height * ty, own) : 0;
      now = findSpot({ edge, side, tx, ty }, { width, height }, free, { scrollbar, settled: !anew });
      const spot = now;
      setFound((was) => ({ spot, of, seen: true, glides: was.seen }));
    };
    const timers = dropped ? [] : MEASURED_AT.map((wait) => window.setTimeout(() => look(true), wait));
    // At once, not on the next frame: until then it would go on flying to the hand's place. Looking lays out that place, and the move
    // begins there.
    if (dropped) look(true);
    let frame = 0;
    const next = () => { if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; if (now && !inPageSpring()) look(false); }); };
    const drawing = window.setInterval(next, LOOK_EVERY_MS);
    timers.push(window.setTimeout(() => window.clearInterval(drawing), DRAWN_MS));
    let changing = 0;
    const changed = () => {
      window.clearTimeout(changing);
      changing = window.setTimeout(next, CHANGED_MS);
    };
    window.addEventListener('scroll', next, { passive: true, capture: true });
    window.addEventListener('pointerup', changed, true);
    window.addEventListener('keyup', changed, true);
    const grown = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(next);
    grown?.observe(document.body);
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      window.clearInterval(drawing);
      window.clearTimeout(changing);
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', next, { capture: true });
      window.removeEventListener('pointerup', changed, true);
      window.removeEventListener('keyup', changed, true);
      grown?.disconnect();
    };
  }, [carrying, edge, gone, height, of, page, side, top, tx, ty, width]);
  return found.spot && found.of !== of ? { ...found, spot: null, glides: true } : found;
}

/** Awake while someone is near, for a while after, and at first on every page; then it fades. */
function useAttention(isNear: (x: number, y: number) => boolean, onPointer: (event: globalThis.PointerEvent) => void, key: string) {
  const [awake, setAwake] = useState(true);
  const nearRef = useRef(isNear);
  nearRef.current = isNear;
  const pointerRef = useRef(onPointer);
  pointerRef.current = onPointer;
  const timer = useRef(0);
  const wake = useCallback(() => {
    setAwake(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAwake(false), FADES_AFTER);
  }, []);
  useEffect(() => {
    wake();
    const heard = (event: globalThis.PointerEvent) => {
      if (nearRef.current(event.clientX, event.clientY)) wake();
      pointerRef.current(event);
    };
    window.addEventListener('pointermove', heard, { passive: true });
    window.addEventListener('pointerdown', heard, { passive: true });
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('pointermove', heard);
      window.removeEventListener('pointerdown', heard);
    };
  }, [key, wake]);
  return { awake, wake };
}

/**
 * THE STICKER OF THE BIBLE at the window's edge. In every look — at rest, under the pointer, under the keyboard — it is the same box,
 * and that box lies on nothing of the page (`stickerSize.ts`); the pointer only brightens it.
 *
 * It is an element of the app's bar (`bar`). The ribbon at the top hangs from the bar's lower edge by layout alone, so the bar takes it
 * along wherever it goes: in the spring of a page pulled past its top no script is told that the bar has moved. In every other place it is
 * fixed to the window. One element for both: moved to another parent in the hand, it would lose the pointer.
 */
export function BibleSticker({ bar, stickerRef, place, area, page, gone, carrying, onPointerDown, onClick }: {
  bar: HTMLElement;
  stickerRef: RefObject<HTMLButtonElement | null>;
  place: StickerPlace;
  /** The room under the app's bar, and where it starts. */
  area: { width: number; height: number; top: number };
  /** The page it stands on: a new one shows it anew. */
  page: string;
  gone: boolean;
  carrying: boolean;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onClick: (event: MouseEvent) => void;
}) {
  const { t } = useTranslation();
  const { spot, seen, glides } = useSpot(place, area, gone, carrying, page);
  const [over, setOver] = useState(false);
  const [grown, setGrown] = useState(false);
  const dwell = useRef(0);
  const settle = useCallback((next: boolean, wait: number) => {
    window.clearTimeout(dwell.current);
    dwell.current = 0;
    if (wait) dwell.current = window.setTimeout(() => setGrown(next), wait);
    else setGrown(next);
  }, []);
  useEffect(() => () => window.clearTimeout(dwell.current), []);
  const shape = place.edge === 'side' ? place.side : place.edge;
  // In the hand it is the whole sticker under the pointer; let go, it takes the free place nearest to it.
  const size = spot?.size ?? 'whole';
  const drawn = carrying ? 'whole' : grown && size === 'edge' ? 'slim' : size;
  const box: Box = spot && drawn === size && !carrying ? spot : stickerBox(place, drawn, area);
  const thin = drawn === 'edge';
  const { awake, wake } = useAttention((x, y) => !gone && near(box, place, area, x, y - area.top), (event) => {
    if (gone || carrying || size !== 'edge') return;
    // A finger does not rest: the first touch by the edge brings the sticker out, the next one presses it.
    const touch = event.pointerType === 'touch';
    const reach = touch ? FINGER : 1;
    const y = event.clientY - area.top;
    const onIt = event.clientX >= box.left - reach && event.clientX <= box.left + box.width + reach && y >= box.top - reach && y <= box.top + box.height + reach;
    if (!onIt) settle(false, 0);
    else if (!grown && (touch || !dwell.current)) settle(true, touch ? 0 : DWELL_MS);
  }, `${page} ${gone} ${shape}`);

  // Carried to another edge it flies there from where it was, and follows the pointer meanwhile. Let go in that flight, it goes on from the
  // point it has reached straight to its free place: two moves at once, each its own way, would swing it there and back.
  const wasRef = useRef<{ shape: string; left: number; top: number; carrying: boolean } | null>(null);
  const flight = useRef<Animation | null>(null);
  const { left, top } = box;
  useLayoutEffect(() => {
    const was = wasRef.current;
    const own = stickerRef.current;
    wasRef.current = { shape, left, top, carrying };
    // Taken again in its flight, it is the hand's at once.
    if (carrying && !was?.carrying && was?.shape === shape) flight.current?.cancel();
    if (!was || !own?.animate || (was.left === left && was.top === top)) return;
    if (carrying ? was.shape === shape : flight.current?.playState !== 'running') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    // The change of place is all in this flight: the style's own move of `left` and `top` does not start.
    own.style.transitionProperty = 'width, height';
    const [dx = 0, dy = 0] = (window.getComputedStyle(own).translate ?? '').split(' ').map((part) => parseFloat(part) || 0);
    own.style.transitionProperty = '';
    flight.current = own.animate([{ translate: `${was.left + dx - left}px ${was.top + dy - top}px` }, { translate: '0 0' }], { duration: GLIDE_MS, easing: 'cubic-bezier(0.25, 0.8, 0.3, 1)' });
  }, [carrying, left, shape, stickerRef, top]);

  // No press "outside" for the page (`onlyOurs`).
  useEffect(() => {
    const own = stickerRef.current;
    own?.addEventListener('mousedown', onlyOurs);
    return () => own?.removeEventListener('mousedown', onlyOurs);
  }, [bar, stickerRef]);

  const style: CSSProperties = { left: box.left, top: shape === 'top' ? undefined : area.top + box.top, width: box.width, height: box.height };
  return createPortal(
    <button
      ref={stickerRef}
      type="button"
      aria-label={t('bible.beside.open')}
      tabIndex={gone ? -1 : 0}
      aria-hidden={gone}
      data-sticker={shape}
      data-size={drawn}
      data-thin={thin || undefined}
      data-gone={gone || undefined}
      data-faded={!gone && !awake && !over && !carrying ? '' : undefined}
      data-unmeasured={(!seen && !carrying) || undefined}
      className={`${styles.sticker} ${carrying ? styles.carried : glides ? styles.glides : ''}`}
      style={style}
      onPointerDown={(event) => { wake(); onPointerDown(event); }}
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => { setOver(false); settle(false, 0); }}
      onFocus={() => wake()}
      onClick={onClick}
    >
      <span className={`${styles.face} ${over ? 'bg-indigo-500' : 'bg-indigo-600'} text-white`}>
        <BibleIcon className={styles.icon} />
        {place.edge === 'side' && drawn !== 'small' ? <span className={styles.word}>{t('bible.title')}</span> : null}
      </span>
    </button>,
    bar,
  );
}
