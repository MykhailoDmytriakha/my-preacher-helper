import { flushSync } from 'react-dom';

import { scrollerOf } from './useLineOverReload';

/**
 * WHAT A PRESS OPENS OR FOLDS IN A LIST, MOVED APART IN ITS PLACE (the owner, 2026-12-28: «должно быть, как обычно: раз — и раздвинулось»).
 *
 * The press changes the list at once, and the person is shown how it went: the rows on the screen glide from where they stood to where they
 * stand now, the new ones come out from under the row above them, those put away go back under it. Nothing else may move:
 * - opened, the first row in sight stays, and everything opens below it;
 * - folded, the row pressed stays, as far as the shorter page can scroll;
 * - opened at the bottom edge of the screen, the page goes on by as much as shows what opened.
 *
 * Only what is painted is animated (`transform`, `clip-path`): the layout and the scroll are final from the first frame. A finger that scrolls
 * ends the motion there, another press goes on from what is on the screen. A long list moves no farther than the screen.
 */
const MOTION = { duration: 320, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' };
/** What scrolls the page by hand. Not every scroll: the browser itself keeps the place by one, and `holdSeen` does. */
const HANDS = ['wheel', 'touchmove'] as const;
/** So much of the screen is given to what a press opened, when it opened at the bottom edge: a press is never without an answer. */
const SHOWS = 0.25;

export type Box = { top: number; bottom: number };
type Path = { from: number; to: number };
/** How a row moves; `hides` — how much of its bottom is still covered, as the way goes (0…1), `cut` — of its top, all the way. */
export type Move = { by: Path; hides?: { at: number; px: number }[]; cut?: number };

const between = (value: number, least: number, most: number) => Math.min(Math.max(value, least), most);

/** Covered from below by an edge that goes from `edge.from` to `edge.to`, a row that lies from `top` to `bottom` of the same place. */
function coveredBy(edge: Path, { top, bottom }: Box): { at: number; px: number }[] {
  const way = edge.to - edge.from;
  const turns = way ? [bottom, top].map((y) => (y - edge.from) / way).filter((at) => at > 0 && at < 1) : [];
  return [0, ...turns, 1].sort((a, b) => a - b).map((at) => ({ at, px: between(bottom - (edge.from + way * at), 0, bottom - top) }));
}

/**
 * The way of every row from the folded list to the open one, or back. `open` — the rows of the open list from the top, `closed` — where those
 * that stand in both are while it is folded; the lists' own boxes stand for the rows before the first and after the last.
 */
export function movesApart<Row>({ open, closed, openList, closedList, view, folds }: {
  open: readonly (readonly [Row, Box])[]; closed: ReadonlyMap<Row, Box>; openList: Box; closedList: Box; view: Box; folds: boolean;
}): { rows: Map<Row, Move>; end: Path } {
  type Gap = { rows: (readonly [Row, Box])[]; top: number; bottom: number; above: number; below: number; cutTop: number; cutBottom: number };
  const stays: { row: Row | null; open: Box; closed: Box; after: number }[] = [];
  const gaps: Gap[] = [];
  let last = { open: openList.top, closed: closedList.top };
  let held: (readonly [Row, Box])[] = [];
  const stay = (row: Row | null, openBox: Box, closedBox: Box) => {
    if (held.length) {
      const [top, bottom] = [last.open, openBox.top];
      // What of it lies above the screen, and below.
      gaps.push({ rows: held, top, bottom, above: last.closed, below: closedBox.top, cutTop: Math.max(0, Math.min(bottom, view.top) - top), cutBottom: Math.max(0, bottom - Math.max(top, view.bottom)) });
      held = [];
    }
    stays.push({ row, open: openBox, closed: closedBox, after: gaps.length });
    last = { open: openBox.bottom, closed: closedBox.bottom };
  };
  open.forEach(([row, box]) => {
    const at = closed.get(row);
    if (at) stay(row, box, at);
    else held.push([row, box]);
  });
  stay(null, { top: openList.bottom, bottom: openList.bottom }, { top: closedList.bottom, bottom: closedList.bottom });

  // The page has the folded list or the open one already; a row is moved from there.
  const path = (closedAt: number, openAt: number, stands: number): Path => (folds ? { from: openAt - stands, to: closedAt - stands } : { from: closedAt - stands, to: openAt - stands });
  const isSeen = (top: number, height: number) => top < view.bottom && top + height > view.top;
  const rows = new Map<Row, Move>();
  let end: Path = { from: 0, to: 0 };
  stays.forEach(({ row, open: openBox, closed: closedBox, after }) => {
    const shift = gaps.slice(after).reduce((sum, { cutTop }) => sum + cutTop, 0) - gaps.slice(0, after).reduce((sum, { cutBottom }) => sum + cutBottom, 0);
    const by = path(closedBox.top, openBox.top + shift, (folds ? closedBox : openBox).top);
    if (row === null) {
      end = by;
      return;
    }
    const height = Math.max(openBox.bottom - openBox.top, closedBox.bottom - closedBox.top);
    const grows = folds ? 0 : openBox.bottom - openBox.top - (closedBox.bottom - closedBox.top);
    if (!isSeen(closedBox.top, height) && !isSeen(openBox.top + shift, height)) return;
    // A row that opened itself (the words of the thought, the books) lets its own part out the same way.
    if (Math.abs(by.from) > 0.5 || Math.abs(by.to) > 0.5 || grows > 1) rows.set(row, { by, ...(grows > 1 && { hides: [{ at: 0, px: grows }, { at: 1, px: 0 }] }) });
  });
  gaps.forEach(({ rows: inGap, top, bottom, above, below, cutTop, cutBottom }) => {
    const from = top + cutTop;
    const room = { closed: Math.max(0, below - above), open: Math.max(0, bottom - cutBottom - from) };
    const edge = folds ? { from: room.open, to: room.closed } : { from: room.closed, to: room.open };
    inGap.forEach(([row, box]) => {
      if (!isSeen(box.top, box.bottom - box.top)) return;
      const place = { top: box.top - from, bottom: box.bottom - from };
      rows.set(row, { by: path(above + place.top, box.top, box.top), hides: coveredBy(edge, place), cut: Math.max(0, -place.top) });
    });
  });
  return { rows, end };
}

const PUT_AWAY = 'data-put-away';
const boxOf = (element: Element): Box => {
  const { top, bottom } = element.getBoundingClientRect();
  return { top, bottom };
};
/** The rows of the results: their parts, a list among them row by row. */
const partsOf = (list: HTMLElement): HTMLElement[] => [...list.children].flatMap((part) => (part.hasAttribute(PUT_AWAY) ? [] : part.tagName === 'UL' ? [...part.children] : [part])) as HTMLElement[];
const rowsIn = (list: HTMLElement): Map<HTMLElement, Box> => new Map(partsOf(list).map((row) => [row, boxOf(row)] as const));

/** A bar over the list takes no more of the screen than this; what takes more is a window over the page. */
const BAR_MOST = 0.4;
/**
 * The part of the screen the list is read in: under the bar that stands over it — the app's, or the search line of a window. That line's
 * room above it lets a press through, so it is looked for a little lower too.
 */
function viewOf(pane: Element, list: HTMLElement): Box {
  const { top, bottom } = pane === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : boxOf(pane);
  const { left, width } = list.getBoundingClientRect();
  const under = [1, 24, 48].map((y) => {
    let bar = document.elementFromPoint?.(left + width / 2, top + y);
    if (!bar || list.contains(bar) || bar.contains(list)) return top;
    while (bar.parentElement && !bar.parentElement.contains(list)) bar = bar.parentElement;
    const edge = boxOf(bar).bottom;
    return edge - top > (bottom - top) * BAR_MOST ? top : edge;
  });
  return { top: Math.max(top, ...under), bottom };
}
const isIn = (view: Box, { top, bottom }: Box) => bottom > view.top + 1 && top < view.bottom - 1;

/** The rows on the screen, and where they stand. */
export type Seen = { pane: Element; rows: (readonly [HTMLElement, number])[] };
/** Asked right before the results change. Nothing to hold: the browser does it itself, or the list stands at its very beginning. */
export function seenIn(list: HTMLElement | null): Seen | null {
  if (!list || (typeof CSS !== 'undefined' && CSS.supports?.('overflow-anchor', 'auto'))) return null;
  const pane = scrollerOf(list);
  if (!pane || pane.scrollTop <= 0) return null;
  const view = viewOf(pane, list);
  const rows = [...rowsIn(list)].flatMap(([row, box]) => (isIn(view, box) ? [[row, box.top] as const] : []));
  // The verses first: the words of the thought over them grow and shrink themselves while more is found.
  const isVerse = ([row]: readonly [HTMLElement, number]) => row.getAttribute('role') === 'option';
  return { pane, rows: [...rows.filter(isVerse), ...rows.filter((row) => !isVerse(row))] };
}
const framesOf = ({ by, hides, cut = 0 }: Move): Keyframe[] => (hides ?? [{ at: 0, px: 0 }, { at: 1, px: 0 }]).map(({ at, px }) => ({
  offset: at, transform: `translateY(${by.from + (by.to - by.from) * at}px)`, ...(hides && { clipPath: `inset(${cut}px 0px ${px}px 0px)` }),
}));

/**
 * How far the page goes on, so that what opened past the bottom edge of the screen is seen: its first `SHOWS` of the screen, or all of it.
 * `opened` — the new rows, or what the row pressed has grown by.
 */
function goesOnBy(view: Box, opened: Box): number {
  const seen = opened.top + Math.min(opened.bottom - opened.top, (view.bottom - view.top) * SHOWS);
  return opened.top > view.top && seen > view.bottom ? Math.round(seen - view.bottom) : 0;
}

/** `rows` — of the list it is a motion of, `moved` — those on their way. */
type Motion = { rows: readonly Element[]; moved: ReadonlySet<Element>; pressed: Element | null; finish: () => void };
/** The motion still on its way, by its list. */
const running = new WeakMap<HTMLElement, Motion>();

/**
 * The results changed by themselves, after `seenIn`: the first of those rows that is still there stands where it stood. A motion on its way
 * goes on, as a book or a verse more comes — broken off, it threw the rows the rest of their way; of another list, it ends.
 */
export function holdSeen(list: HTMLElement | null, seen: Seen | null): void {
  const motion = list && running.get(list);
  if (motion && motion.rows.filter((row) => row.isConnected).length * 2 < motion.rows.length) motion.finish();
  if (!list || !seen) return;
  // A row on its way tells nothing of where it is to stand.
  const moved = running.get(list)?.moved;
  const kept = seen.rows.find(([row]) => row.isConnected && !moved?.has(row));
  const drift = kept ? boxOf(kept[0]).top - kept[1] : 0;
  if (Math.abs(drift) > 0.5) seen.pane.scrollTop += drift;
}

/** Another line, or another circle of it, is asked for: what moves is of the list before. */
export const endMotion = (list: HTMLElement | null): void => { if (list) running.get(list)?.finish(); };

/** How much of a row that lets its own part out is still covered. */
const coveredNow = (row: Element): number => parseFloat(/^inset\(\S+ \S+ ([\d.]+)px/.exec(window.getComputedStyle(row).clipPath)?.[1] ?? '0');

/**
 * Runs `change`, which opens or folds something in `list`, and shows it move apart. `pressed` — the row pressed: folded, it stands; grown
 * shorter itself, what it had goes back into it.
 */
export function openInPlace(list: HTMLElement | null, change: () => void, pressed: Element | null = null): void {
  const pane = scrollerOf(list);
  if (!list || !pane) {
    change();
    return;
  }
  // Pressed in the middle of another motion, it goes on from what is on the screen, and not from where that one was to end.
  const motion = running.get(list);
  const view = viewOf(pane, list);
  const was = rowsIn(list);
  const listWas = boxOf(list);
  const looked = pressed instanceof HTMLElement && was.has(pressed) ? { picture: pressed.cloneNode(true) as HTMLElement, covered: motion ? coveredNow(pressed) : 0 } : null;
  motion?.finish();
  flushSync(change);
  if (!list.isConnected) return;

  const parts = partsOf(list);
  const brought = parts.filter((row) => !was.has(row));
  const kept = parts.filter((row) => was.has(row));
  const folds = was.size - kept.length > brought.length;
  // The same button once more in the middle of its own motion: the list goes back to where it was, and the button with it.
  const stands = (folds && motion?.pressed !== pressed && kept.find((row) => row === pressed)) || kept.find((row) => isIn(view, was.get(row) as Box));
  // The button pressed is itself the first row in sight, right under the bar: what it brings comes to its place, not above the screen.
  const first = stands === pressed && brought.length && parts.indexOf(brought[0]) < parts.indexOf(stands as HTMLElement) ? brought[0] : stands;
  const drift = stands && first ? boxOf(first).top - (was.get(stands) as Box).top : 0;
  if (Math.abs(drift) > 0.5) pane.scrollTop += drift;
  const now = rowsIn(list);
  const isStill = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const [before, after] = pressed instanceof HTMLElement ? [was.get(pressed), now.get(pressed)] : [];
  const opened = brought.length ? { top: (now.get(brought[0]) as Box).top, bottom: (now.get(brought[brought.length - 1]) as Box).bottom }
    : before && after ? { top: after.top + before.bottom - before.top, bottom: after.bottom } : null;
  const ahead = !folds && opened ? goesOnBy(view, opened) : 0;
  if (isStill || typeof list.animate !== 'function') pane.scrollTop += ahead;
  // What the page goes on to is on its way with the rest.
  else move({ list, pane, ahead, view: { top: view.top, bottom: view.bottom + ahead }, folds, was, listWas, now, pressed, looked });
}

/** Shows the way from `was` to `now`; it gives way to a finger that scrolls. */
function move({ list, pane, ahead, view, folds, was, listWas, now, pressed, looked }: {
  list: HTMLElement; pane: Element; ahead: number; view: Box; folds: boolean; was: Map<HTMLElement, Box>; listWas: Box; now: Map<HTMLElement, Box>; pressed: Element | null; looked: { picture: HTMLElement; covered: number } | null;
}): void {
  const listNow = boxOf(list);
  const { rows, end } = movesApart({ open: [...(folds ? was : now)], closed: folds ? now : was, openList: folds ? listWas : listNow, closedList: folds ? listNow : listWas, view, folds });
  const motions: Animation[] = [];
  const layer = document.createElement('div');
  layer.setAttribute(PUT_AWAY, '');
  layer.setAttribute('aria-hidden', 'true');
  // A picture only: its buttons are not to be reached by a key either.
  layer.setAttribute('inert', '');
  layer.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  const show = (picture: HTMLElement, top: number, frames: Keyframe[]) => {
    picture.removeAttribute('id');
    picture.removeAttribute('role');
    picture.style.cssText = `position:absolute;left:0;right:0;top:${top - listNow.top}px`;
    layer.append(picture);
    motions.push(picture.animate(frames, { ...MOTION, fill: 'both' }));
  };
  rows.forEach((way, row) => {
    // Put away, it is off the page already: its picture goes back under the row above.
    if (now.has(row)) motions.push(row.animate(framesOf(way), MOTION));
    else show(row.cloneNode(true) as HTMLElement, (was.get(row) as Box).top, framesOf(way));
  });
  const row = pressed as HTMLElement;
  const [before, after] = looked ? [was.get(row), now.get(row)] : [];
  const shorter = before && after ? before.bottom - before.top - (after.bottom - after.top) : 0;
  if (looked && after && shorter > 1) {
    // The books over the list, the words of the thought: the row stays, and what it had more goes up into it and fades.
    const from = Math.min(looked.covered, shorter);
    const hides = (at: number) => `inset(0px 0px ${from + (shorter - from) * at}px 0px)`;
    show(looked.picture, after.top, [{ clipPath: hides(0), opacity: 1 }, { clipPath: hides(0.8), opacity: 1, offset: 0.8 }, { clipPath: hides(1), opacity: 0 }]);
    motions.push(row.animate([{ opacity: 0 }, { opacity: 0, offset: 0.8 }, { opacity: 1 }], MOTION));
  }
  if (layer.childElementCount) list.append(layer);
  // The card around the list grows and shrinks with its last row. Folded, it has room for the rows on their way: they are cut at its edge.
  const card = list.parentElement;
  if (folds && end.from > 1) motions.push(list.animate([{ paddingBottom: `${end.from}px` }, { paddingBottom: '0px' }], MOTION));
  else if (!folds && card && end.from < -1) motions.push(card.animate([end.from, end.to].map((px) => ({ clipPath: `inset(-8px -8px ${Math.max(0, -px)}px -8px)` })), MOTION));
  if (!motions.length) {
    pane.scrollTop += ahead;
    return;
  }
  // The page goes on in step with the rows: by a scroll of its own pace they went down and a little up again.
  let [gone, frame] = [0, 0];
  let left = pane.scrollTop;
  const goOn = (share: number) => {
    // Scrolled by something else meanwhile, to a verse the arrows came to: the page is no longer ours to move.
    if (Math.abs(pane.scrollTop - left) > 2) gone = ahead;
    const due = Math.round(ahead * share) - gone;
    if (due <= 0) return;
    gone += due;
    pane.scrollTop += due;
    left = pane.scrollTop;
  };
  const step = () => {
    goOn(motions[0].effect?.getComputedTiming().progress ?? 1);
    if (gone < ahead) frame = requestAnimationFrame(step);
  };
  if (ahead) frame = requestAnimationFrame(step);
  const finish = () => {
    cancelAnimationFrame(frame);
    running.delete(list);
    HANDS.forEach((name) => window.removeEventListener(name, finish, { capture: true }));
    motions.forEach((motion) => motion.cancel());
    layer.remove();
  };
  HANDS.forEach((name) => window.addEventListener(name, finish, { passive: true, capture: true }));
  running.set(list, { rows: [...now.keys()], moved: new Set(rows.keys()), pressed, finish });
  void Promise.all(motions.map(({ finished }) => finished)).then(() => {
    if (running.get(list)?.finish !== finish) return;
    goOn(1);
    finish();
  }, () => undefined);
}
