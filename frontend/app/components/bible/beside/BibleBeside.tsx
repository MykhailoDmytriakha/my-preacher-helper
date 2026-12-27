'use client';

import { ArrowsRightLeftIcon } from '@heroicons/react/24/outline';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent, type TouchEvent } from 'react';
import { toast } from 'sonner';

import { focusTopWindowEnd, hasModalLayers, hasOpenLayer, keyboardReaches, subscribeModalLayers } from '@/utils/modalLayerRegistry';
import { inPageSpring } from '@/utils/pageSpring';
import { setPageInsets } from '@/utils/pageWidth';
import { useTranslation } from '@locales/useTranslation';

import { BibleIcon } from '../BibleIcon';

import { besideMove, type BesideMove } from './besideMove';
import { besideChoice, setBesideOpen, useBesideOpen } from './besideStore';
import styles from './BibleBeside.module.css';
import { BibleSticker } from './BibleSticker';
import { followLastField, keepFieldInSight } from './fieldInSight';
import { besideAddress, BESIDE_FRAME, heardFromFrame, tellDividerHeld } from './frame';
import { allowed, bibleWidth, DIVIDER, LAYOUTS, LEAST, LEAST_WINDOW, otherSide, sameLayout, steppedRatio, willClose } from './geometry';
import { onlyOurs } from './onlyOurs';
import { SheetWaiting } from './SheetWaiting';
import { useBesideDrag } from './useBesideDrag';


/**
 * A finger's press counts as it lifts. Safari holds a tap for 0.4 s, waiting for a second one, and a press that comes sooner — on a
 * button this very tap has woken — it never tells of (iPadOS 26.1, 2026-12-27).
 */
function liftedOver(event: TouchEvent<HTMLElement>, press: () => void) {
  const { clientX, clientY } = event.changedTouches[0];
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  // No click after it.
  if (event.cancelable) event.preventDefault();
  if (clientX >= left - REACH && clientX <= right + REACH && clientY >= top - REACH && clientY <= bottom + REACH) press();
}
/** A finger's press reaches this far around a button (`.round::before`). */
const REACH = 8;

/** How long the divider's two buttons stay: after the pointer leaves, resting on the divider, after a drag. */
const NAP = { left: 900, resting: 2500, dragged: 1500 } as const;
/** A finger leaves the divider as it lifts, and only then goes to the button it has woken. */
const napAfter = ({ pointerType }: { pointerType: string }) => (pointerType === 'touch' ? NAP.resting : NAP.left);
const MENU_WIDTH = 474;
const LAYOUT_KEYS = ['quarter', 'third', 'half', 'twoThirds', 'threeQuarters'] as const;
const NOTHING = { left: 0, right: 0 };

/** The room under the app's bar: the two halves share it. */
function useArea(page: string, away: boolean) {
  const [area, setArea] = useState({ width: 0, height: 0, top: 0, fits: false });
  const [bar, setBar] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const now = document.querySelector<HTMLElement>('[data-whole-window]');
    setBar(now);
    const measure = () => {
      if (inPageSpring()) return;
      const top = Math.max(0, Math.round(now?.getBoundingClientRect().bottom ?? 0));
      const next = { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight - top, top, fits: window.innerWidth >= LEAST_WINDOW };
      setArea((was) => (was.width === next.width && was.height === next.height && was.top === next.top && was.fits === next.fits ? was : next));
    };
    measure();
    // A notice above the bar moves it, and leaves with the scroll.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(document.body);
    if (now) observer?.observe(now);
    // Where the page holds the window's height, a notice pushes the bar down and nothing grows.
    const shell = document.getElementById('app-shell');
    const notices = shell && typeof MutationObserver !== 'undefined' ? new MutationObserver(measure) : null;
    if (shell) notices?.observe(shell, { childList: true });
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer?.disconnect();
      notices?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure);
    };
    // The shell takes its bar away while a sermon is preached and draws another after it.
  }, [away, page]);
  return { area, bar };
}

/** The divider's buttons are awake while they are of use, and go by themselves. */
function useAwake() {
  const [awake, setAwake] = useState(false);
  const timer = useRef(0);
  const rest = useCallback((ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAwake(false), ms);
  }, []);
  const stir = useCallback((ms: number | null) => {
    window.clearTimeout(timer.current);
    setAwake(true);
    if (ms !== null) rest(ms);
  }, [rest]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { awake, rest, stir };
}

function LayoutIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 4.5h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2zM14.5 4.5v15M17.2 8.5h.6M17.2 11.5h.6" />
    </svg>
  );
}

/**
 * THE BIBLE BESIDE ANY PAGE (the layout the owner accepted, 2026-12-26): a sticker at the window's edge, the app's own Bible
 * coming out from that side, a divider between the halves.
 *
 * The page is not touched: it stands where it stood in the tree and goes on scrolling the window; only the room left to it
 * and its answer to "how wide am I" change (`utils/pageWidth.ts`). The Bible is a frame (`frame.ts`). Closed, or `away` — on
 * the Bible's own page, while a sermon is preached or a meeting led — the frame stays as it was, out of sight: a comment
 * half-written in it is still there.
 */
export function BibleBeside({ away, page }: { away: boolean; page: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const choice = besideChoice.useChoice();
  const { side, edge, tx } = choice;
  const { area, bar } = useArea(page, away);
  const open = useBesideOpen();
  const overWindow = useSyncExternalStore(subscribeModalLayers, hasModalLayers, () => false);
  const { awake, rest, stir } = useAwake();
  /** The ready layouts, and what opened them: keys get the keyboard's focus, a pointer leaves it in the page. */
  const [menu, setMenu] = useState<'keys' | 'pointer' | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const areaRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const stripRef = useRef<HTMLButtonElement>(null);
  const stickerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<ReturnType<typeof followLastField> | null>(null);
  useEffect(() => {
    const fields = followLastField();
    fieldRef.current = fields;
    return fields.stop;
  }, []);

  const show = useCallback((next: number) => {
    besideChoice.save({ ratio: allowed(next) });
    setBesideOpen(true);
    setMenu(null);
  }, []);
  /** The change drawn as one move of the Bible's sheet, `share` of the window wide. */
  const moved = useCallback((move: BesideMove, share: number, change: () => void, after?: () => void) => {
    besideMove({ move, side, travel: bibleWidth(share, area.width) + DIVIDER, change, after });
  }, [area.width, side]);
  const close = useCallback((share: number, returnFocus: boolean) => {
    moved('close', share, () => {
      setBesideOpen(false);
      setMenu(null);
    }, returnFocus ? () => {
      // Under a window the way back is into it: the sticker is no part of its ring.
      if (!hasModalLayers()) stickerRef.current?.focus({ preventScroll: true });
      else {
        const field = fieldRef.current?.last() ?? null;
        // Another window may have opened over the field's own since.
        if (keyboardReaches(field)) field?.focus({ preventScroll: true });
      }
    } : undefined);
  }, [moved]);
  const { dragged, carrying, begin, stop, endedDrag } = useBesideDrag({
    area: areaRef, side, edge, ratio: choice.ratio,
    onSettle: (settled, at, letGo) => {
      const settle = () => {
        letGo();
        if (settled === null) setBesideOpen(false);
        else show(settled);
      };
      if (settled === null) {
        moved('close', at, settle);
        return;
      }
      // Let go under the least width, it comes up to it; anywhere else it already stands where it was left.
      if (at < LEAST) moved('resize', settled, settle);
      else settle();
      stir(NAP.dragged);
    },
    onHold: () => setMenu('pointer'),
  });

  // The window's own width, with its scroll bar: a page growing by a row must not take the Bible away and give it back.
  const shown = area.fits && !away;
  // The page went on to a screen without the sticker while it was held.
  useEffect(() => { if (!shown) stop(); }, [shown, stop]);
  const dragging = dragged !== null;
  const isOpen = shown && (open || dragging);
  const ratio = dragged ?? (isOpen ? choice.ratio : 0);
  const width = bibleWidth(ratio, area.width);
  const right = side === 'right';
  // Slid out rather than squeezed while it opens, closes or is pulled below its least width.
  const frameWidth = Math.max(bibleWidth(isOpen ? Math.max(ratio, LEAST) : choice.ratio, area.width), 1);

  useEffect(() => {
    const own = areaRef.current;
    own?.addEventListener('mousedown', onlyOurs);
    return () => own?.removeEventListener('mousedown', onlyOurs);
  }, []);

  useEffect(() => { if (isOpen) setAddress((now) => now ?? besideAddress()); }, [isOpen]);

  useLayoutEffect(() => {
    const taken = isOpen ? width + DIVIDER : 0;
    keepFieldInSight(() => setPageInsets(!taken ? NOTHING : right ? { left: 0, right: taken } : { left: taken, right: 0 }, { held: dragging }));
  }, [area.width, dragging, isOpen, right, width]);
  useEffect(() => () => setPageInsets(NOTHING), []);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const said = heardFromFrame(event, frameRef.current?.contentWindow);
      if (said?.ask === 'ready') setReady(true);
      else if (said?.ask === 'close') close(choice.ratio, true);
      else if (said?.ask === 'open') {
        // A window of the page may hold a form half-filled: the way out of the Bible then goes beside it, to a tab of its own.
        if (!hasOpenLayer()) router.push(said.href);
        else if (!window.open(said.href, '_blank')) toast.info(t('bible.beside.finishFirst'));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [choice.ratio, close, router, t]);

  // Opened by keys, the picture in use takes the keyboard; opened by a pointer, only from the Bible: a key pressed in the
  // frame never comes here, and Escape would not close the layouts.
  useEffect(() => {
    if (!menu || (menu === 'pointer' && document.activeElement !== frameRef.current)) return;
    const pictures = menuRef.current;
    (pictures?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? pictures?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => { if (!isOpen) setMenu(null); }, [isOpen]);

  const hideMenu = useCallback(() => {
    if (menu === 'keys') stripRef.current?.focus({ preventScroll: true });
    setMenu(null);
  }, [menu]);
  // Before any window of the page: the press puts away the layouts alone.
  useEffect(() => {
    if (!menu) return undefined;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopImmediatePropagation();
      hideMenu();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [hideMenu, menu]);

  const onStickerClick = (event: MouseEvent) => {
    if (endedDrag(event)) return;
    const byKey = event.detail === 0;
    moved('open', choice.ratio, () => show(choice.ratio), byKey ? () => stripRef.current?.focus({ preventScroll: true }) : undefined);
  };
  const onStripKey = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    show(steppedRatio(ratio, event.key, side));
  };
  const swap = () => {
    moved('swap', ratio, () => {
      besideChoice.save({ side: otherSide(side), tx: 1 - tx });
      setMenu(null);
    });
  };
  const pick = (layout: number) => {
    hideMenu();
    if (!sameLayout(layout, ratio)) moved('resize', layout, () => show(layout));
  };

  const percent = Math.round(ratio * 100);
  const besideFrame = width + DIVIDER / 2;
  const line = right ? area.width - besideFrame : besideFrame;
  const alive = awake || dragging || menu !== null;
  const layouts = LAYOUTS.map((layout, at) => ({ layout, label: t(`bible.beside.layouts.${LAYOUT_KEYS[at]}`) }));
  const other = right ? 'left' : 'right';
  const lineStyle: CSSProperties = { [other]: DIVIDER / 2 };

  return (
    <div
      ref={areaRef}
      hidden={!shown}
      data-bible-beside={isOpen ? 'open' : 'closed'}
      data-beside-window=""
      className={`${styles.area} ${dragging ? styles.dragging : ''} ${carrying ? styles.carrying : ''}`}
      style={{ top: area.top }}
    >
      {/* Before the Bible in the order of Tab: a step back out of it goes into the window, not to the page the window covers. */}
      {overWindow && isOpen ? <span tabIndex={0} data-back-to-window="" onFocus={focusTopWindowEnd} /> : null}
      {/* The sheet: the Bible and its divider move as one. */}
      <div data-beside-sheet="" data-away={isOpen ? undefined : ''} className={`${styles.sheet} ${isOpen ? '' : styles.away}`} style={{ [side]: 0, width: (isOpen ? width : frameWidth) + DIVIDER }}>
      <section aria-label={t('bible.title')} inert={!isOpen} className={`${styles.pane} bg-white dark:bg-gray-900`} style={{ [side]: 0 }}>
        {address ? (
          <iframe
            ref={frameRef}
            name={BESIDE_FRAME}
            src={address}
            title={t('bible.title')}
            className={`${styles.frame} ${ready ? styles.ready : ''}`}
            style={{ [other]: 0, width: frameWidth }}
          />
        ) : null}
        {isOpen && !ready ? <SheetWaiting label={t('common.loading')} /> : null}
      </section>

      {isOpen ? (
        <>
          <button
            ref={stripRef}
            type="button"
            className={`${styles.strip} border-x border-gray-200 bg-slate-200/70 dark:border-gray-700 dark:bg-gray-950`}
            style={lineStyle}
            aria-label={t('bible.beside.divider', { bible: percent, page: 100 - percent })}
            aria-haspopup="true"
            aria-expanded={menu !== null}
            onPointerDown={(event) => {
              begin(event, 'divider', tellDividerHeld(frameRef.current?.contentWindow));
            }}
            onPointerEnter={() => stir(NAP.resting)}
            onPointerMove={() => stir(NAP.resting)}
            onPointerLeave={(event) => rest(napAfter(event))}
            onContextMenu={(event) => { event.preventDefault(); stop(); setMenu('pointer'); }}
            // Its click would come 0.4 s late, onto what a quick finger has opened since.
            onTouchEnd={(event) => { if (event.cancelable) event.preventDefault(); }}
            // A key's press opens the layouts; the pointer's press alone does nothing.
            onClick={(event) => { if (event.detail === 0) setMenu('keys'); }}
            onKeyDown={onStripKey}
          >
            <span data-awake={alive || undefined} className={`${styles.grip} text-gray-500 data-[awake]:border-gray-300 data-[awake]:bg-white dark:text-gray-400 dark:data-[awake]:border-gray-600 dark:data-[awake]:bg-gray-800`}><i /><i /><i /></span>
          </button>
          {([
            { name: 'swap', label: t('bible.beside.swap'), top: 'calc(50% - 51px)', press: () => swap(), icon: <ArrowsRightLeftIcon aria-hidden="true" />, expanded: undefined },
            { name: 'layouts', label: t('bible.beside.chooseLayout'), top: 'calc(50% + 31px)', press: (byKey: boolean) => setMenu((now) => (now ? null : byKey ? 'keys' : 'pointer')), icon: <LayoutIcon />, expanded: menu !== null },
          ] as const).map(({ name, label, top, press, icon, expanded }) => (
            <button
              key={name}
              type="button"
              data-awake={alive || undefined}
              className={`${styles.round} border-gray-300 bg-white text-gray-800 hover:border-indigo-500 focus-visible:border-indigo-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:hover:border-indigo-500 dark:focus-visible:border-indigo-500`}
              style={{ ...lineStyle, top }}
              aria-label={label}
              aria-haspopup={expanded === undefined ? undefined : 'true'}
              aria-expanded={expanded}
              onTouchEnd={(event) => liftedOver(event, () => press(false))}
              onClick={(event) => press(event.detail === 0)}
              onPointerEnter={() => stir(null)}
              onPointerLeave={(event) => rest(napAfter(event))}
            >
              {icon}
            </button>
          ))}
        </>
      ) : null}

      </div>

      {shown && bar ? <BibleSticker bar={bar} stickerRef={stickerRef} place={choice} area={area} page={page} gone={isOpen} carrying={carrying} overWindow={overWindow}
        onPointerDown={(event) => begin(event, 'sticker')} onClick={onStickerClick} /> : null}

      {dragging ? (
        <div aria-hidden="true" className={styles.share} style={{ left: Math.min(area.width - 64, Math.max(64, line)), flexDirection: right ? 'row-reverse' : 'row' }}>
          {willClose(ratio)
            ? <span className="px-3.5 py-2">{t('bible.beside.willClose')}</span>
            : <><span className="bg-indigo-600 px-3 py-2">{percent} %</span><span className="px-3 py-2">{100 - percent} %</span></>}
        </div>
      ) : null}

      {menu && isOpen ? (
        <>
          <button type="button" tabIndex={-1} aria-label={t('bible.beside.closeLayouts')} className={styles.backdrop} onClick={hideMenu} onContextMenu={(event) => { event.preventDefault(); hideMenu(); }} />
          <div ref={menuRef} role="group" aria-label={t('bible.beside.chooseLayout')} className={`${styles.menu} border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800`}
            style={{ left: Math.max(12, Math.min(area.width - MENU_WIDTH - 12, line - MENU_WIDTH / 2)) }}>
            {(right ? [...layouts].reverse() : layouts).map(({ layout, label }) => (
              <button
                key={layout}
                type="button"
                aria-label={label}
                aria-pressed={sameLayout(layout, ratio)}
                className={`${styles.picture} ${sameLayout(layout, ratio) ? 'border-indigo-500' : 'border-transparent hover:border-indigo-500'}`}
                style={{ flexDirection: right ? 'row-reverse' : 'row' }}
                onClick={() => pick(layout)}
              >
                <span className="flex shrink-0 items-center justify-center overflow-hidden rounded bg-indigo-600 text-white" style={{ width: `calc((100% - 3px) * ${layout})` }}><BibleIcon className="h-[15px] w-[15px] shrink-0" /></span>
                <span className="flex min-w-0 flex-1 flex-col gap-[5px] rounded border border-gray-300 bg-gray-100 px-1 py-1.5 dark:border-gray-500 dark:bg-gray-700">
                  <span className="h-[3px] w-[70%] rounded-sm bg-gray-500 dark:bg-gray-300" />
                  <span className="h-[3px] rounded-sm bg-gray-300 dark:bg-gray-500" />
                  <span className="h-[3px] rounded-sm bg-gray-300 dark:bg-gray-500" />
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
