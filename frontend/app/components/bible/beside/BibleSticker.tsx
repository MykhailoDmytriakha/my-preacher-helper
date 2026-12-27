'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import { inPageSpring } from '@/utils/pageSpring';
import { useTranslation } from '@locales/useTranslation';

import { BibleIcon } from '../BibleIcon';

import styles from './BibleSticker.module.css';
import { onlyOurs } from './onlyOurs';
import { findSpot, pressedUnder, scrollbarAt, seenUnder, stickerBox, type Box } from './stickerSize';

import type { StickerPlace } from './geometry';


/** Unattended this long, it begins to fade (the owner, 2026-12-26: «чтобы она не всегда висела»). */
export const FADES_AFTER = 4000;
/** The pointer this near the sticker, or this near its edge of the window, brings it back. */
const NEAR = 110;
const NEAR_EDGE = 36;
/** The page draws itself in steps: it is measured when it first stands, and once more when it has settled. */
const MEASURED_AT = [120, 1200] as const;
/** A press or a key may have changed the page. */
const CHANGED_MS = 300;
/** While the page is still being drawn, a thing may appear under the sticker without the page growing. */
const DRAWN_MS = 3000;
const LOOK_EVERY_MS = 300;
/** The page has stopped scrolling. */
const STILL_MS = 180;
/** A finger's press reaches this far around it, where no button of the page is. */
const REACH = 8;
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
  spot: Box | null;
  /** The place `spot` was found for. */
  of: string;
  /** Already shown on this page: from here on it moves, rather than appears. */
  seen: boolean;
  glides: boolean;
  /** Something of the page is under it: it is dimmed. */
  over: boolean;
  /** Nothing to press close around it: a finger may miss it a little. */
  roomy: boolean;
};
const UNSEEN: Found = { spot: null, of: '', seen: false, glides: false, over: false, roomy: false };

/**
 * Where it stands on this page (`stickerSize.ts`); nowhere until the page has been measured. It is asked anew, always from the place the
 * person gave it, when the page has stopped scrolling or changing: while the page moves it stands still, dimmed, and lets it pass.
 *
 * A spot counts only for the place it was found for. Carried and let go, the sticker stands where the hand left it until that place is
 * measured, and from there goes to the free one, if it must: never back to where it was taken.
 */
function useSpot(place: StickerPlace, area: { width: number; height: number; top: number }, gone: boolean, carrying: boolean, page: string) {
  const [found, setFound] = useState<Found>(UNSEEN);
  const [passing, setPassing] = useState(false);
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
    const own = document.querySelector('[data-bible-beside]');
    const inWindow = (box: Box, reach = 0): Box => ({ left: box.left - reach, top: box.top + top - reach, width: box.width + 2 * reach, height: box.height + 2 * reach });
    const look = () => {
      if (inPageSpring()) return;
      const scrollbar = edge === 'side' ? scrollbarAt(side, top + height * ty, own) : 0;
      const spot = findSpot({ edge, side, tx, ty }, { width, height }, (box) => {
        const thing = pressedUnder(inWindow(box), own);
        return thing && { ...thing, top: thing.top - top, bottom: thing.bottom - top };
      }, scrollbar);
      const next = { of, seen: true, over: seenUnder(inWindow(spot), own), roomy: !pressedUnder(inWindow(spot, REACH), own) };
      setPassing(false);
      setFound((was) => (was.spot && was.of === of && was.spot.left === spot.left && was.spot.top === spot.top && was.over === next.over && was.roomy === next.roomy
        ? was : { ...next, spot, glides: was.seen }));
    };
    const timers = dropped ? [] : MEASURED_AT.map((wait) => window.setTimeout(look, wait));
    // At once, not on the next frame: until then it would go on flying to the hand's place. Looking lays out that place, and the move
    // begins there.
    if (dropped) look();
    let frame = 0;
    let still = 0;
    const next = () => { if (!frame && !still) frame = window.requestAnimationFrame(() => { frame = 0; look(); }); };
    const scrolled = () => {
      setPassing(true);
      window.clearTimeout(still);
      still = window.setTimeout(() => {
        still = 0;
        look();
      }, STILL_MS);
    };
    const drawing = window.setInterval(next, LOOK_EVERY_MS);
    timers.push(window.setTimeout(() => window.clearInterval(drawing), DRAWN_MS));
    let changing = 0;
    const changed = () => {
      window.clearTimeout(changing);
      changing = window.setTimeout(next, CHANGED_MS);
    };
    window.addEventListener('scroll', scrolled, { passive: true, capture: true });
    window.addEventListener('pointerup', changed, true);
    window.addEventListener('keyup', changed, true);
    const grown = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(next);
    grown?.observe(document.body);
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      window.clearInterval(drawing);
      window.clearTimeout(changing);
      window.clearTimeout(still);
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', scrolled, { capture: true });
      window.removeEventListener('pointerup', changed, true);
      window.removeEventListener('keyup', changed, true);
      grown?.disconnect();
    };
  }, [carrying, edge, gone, height, of, page, side, top, tx, ty, width]);
  const shown = found.spot && found.of !== of ? { ...found, spot: null, glides: true } : found;
  return { ...shown, over: shown.over || passing };
}

/** Awake while someone is near, for a while after, and at first on every page; then it fades. */
function useAttention(isNear: (x: number, y: number) => boolean, key: string) {
  const [awake, setAwake] = useState(true);
  const nearRef = useRef(isNear);
  nearRef.current = isNear;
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
 * THE STICKER OF THE BIBLE at the window's edge, one size in every look. The page under it shows through: over words or a picture it is
 * dimmed, and left alone it fades; under the pointer, the finger or the keyboard it is bright (`stickerSize.ts` — where it stands).
 *
 * It is an element of the app's bar (`bar`). The ribbon at the top hangs from the bar's lower edge by layout alone, so the bar takes it
 * along wherever it goes: in the spring of a page pulled past its top no script is told that the bar has moved. In every other place it is
 * fixed to the window. One element for both: moved to another parent in the hand, it would lose the pointer.
 *
 * While a window of the page stands (`overWindow`), it stands over that window, out of the bar: a thought is written looking at the text.
 */
export function BibleSticker({ bar, stickerRef, place, area, page, gone, carrying, overWindow, onPointerDown, onClick }: {
  bar: HTMLElement;
  stickerRef: RefObject<HTMLButtonElement | null>;
  place: StickerPlace;
  /** The room under the app's bar, and where it starts. */
  area: { width: number; height: number; top: number };
  /** The page it stands on: a new one shows it anew. */
  page: string;
  gone: boolean;
  carrying: boolean;
  overWindow: boolean;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onClick: (event: MouseEvent) => void;
}) {
  const { t } = useTranslation();
  const { spot, seen, glides, over: overPage, roomy } = useSpot(place, area, gone, carrying, `${page} ${overWindow}`);
  const [over, setOver] = useState(false);
  const shape = place.edge === 'side' ? place.side : place.edge;
  // In the hand it is under the pointer; let go, it takes the free place nearest to it.
  const box: Box = spot && !carrying ? spot : stickerBox(place, area);
  const { awake, wake } = useAttention((x, y) => !gone && near(box, place, area, x, y - area.top), `${page} ${gone} ${shape} ${overWindow}`);
  const attended = over || carrying;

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
    own.style.transitionProperty = 'none';
    const [dx = 0, dy = 0] = (window.getComputedStyle(own).translate ?? '').split(' ').map((part) => parseFloat(part) || 0);
    own.style.transitionProperty = '';
    flight.current = own.animate([{ translate: `${was.left + dx - left}px ${was.top + dy - top}px` }, { translate: '0 0' }], { duration: GLIDE_MS, easing: 'cubic-bezier(0.25, 0.8, 0.3, 1)' });
  }, [carrying, left, shape, stickerRef, top]);

  // No press "outside" for the page (`onlyOurs`).
  useEffect(() => {
    const own = stickerRef.current;
    own?.addEventListener('mousedown', onlyOurs);
    return () => own?.removeEventListener('mousedown', onlyOurs);
  }, [bar, overWindow, stickerRef]);

  const style: CSSProperties = { left: box.left, top: shape === 'top' && !overWindow ? undefined : area.top + box.top, width: box.width, height: box.height };
  return createPortal(
    <button
      ref={stickerRef}
      type="button"
      aria-label={t('bible.beside.open')}
      tabIndex={gone ? -1 : 0}
      aria-hidden={gone}
      data-sticker={shape}
      data-over={overPage && !attended ? '' : undefined}
      data-roomy={roomy || undefined}
      data-over-window={overWindow || undefined}
      data-beside-window={overWindow || undefined}
      data-gone={gone || undefined}
      data-faded={!gone && !awake && !attended ? '' : undefined}
      data-unmeasured={(!seen && !carrying) || undefined}
      className={`${styles.sticker} ${carrying ? styles.carried : glides ? styles.glides : ''}`}
      style={style}
      onPointerDown={(event) => { wake(); onPointerDown(event); }}
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
      onFocus={() => wake()}
      onClick={onClick}
    >
      <span className={`${styles.face} ${over ? 'bg-indigo-500' : 'bg-indigo-600'} text-white`}>
        <BibleIcon className={styles.icon} />
        {place.edge === 'side' ? <span className={styles.word}>{t('bible.title')}</span> : null}
      </span>
    </button>,
    overWindow ? document.body : bar,
  );
}
