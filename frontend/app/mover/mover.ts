/**
 * The mover: carries one thing across a board with the pointer.
 *
 * WHAT IT IS. One gesture — press, lift, carry, release — on pointer events, for mouse, finger and pen alike.
 * The board is ordinary DOM marked with three attributes:
 *
 *   data-mover-container="<id>" data-mover-accepts="<kind> <kind>"   a place things can be put into
 *   data-mover-inset="<px>"                                          on a container that is also a card of the one around it:
 *                                                                    that many px at its top and bottom belong to the outer one
 *   data-mover-layout="grid"                                         on a container: its cards stand in rows, side by
 *                                                                    side (the default is a list, top to bottom)
 *   data-mover-item="<id>"                                           a card of its nearest container
 *   data-mover-card-kinds="<kind> <kind>"                             when present, the card counts only for these kinds
 *   data-mover-right-kinds="<kind> <kind>" data-mover-left-offset="<px>"  these kinds hit the container from that offset
 *   data-mover-band-frame                                            the right band uses this enclosing element's bounds
 *   data-mover-held                                                  a source that a gap-required release cannot move
 *   data-mover-body                                                  on a child of a card: the part that flies under the
 *                                                                    hand, when the card itself is wider than what is
 *                                                                    seen (it carries the spacing to the next card)
 *   data-mover-copy-class="<classes>"                                on a card: added to its copy, for a card that
 *                                                                    takes its background from what is around it
 *   data-mover-gap                                                   the open gap the host draws at the chosen place
 *   data-mover-flip                                                  anything else that should travel smoothly
 *
 * WHO DRAWS. The mover never inserts nodes into the board: the host (React) hides the carried card and draws the gap
 * where the mover says, synchronously, and the mover lets the neighbours travel to their new places (0.2 s). The
 * copy under the hand is the mover's own node, outside the board.
 *
 * WHAT IT PROMISES. Lifting moves nothing (the gap opens exactly where the card stood). While a thing is in the
 * hand the page does not get shorter. A release over the thing's own place reports no place at all. Resizing the
 * window or turning the screen keeps the carry going. A carry that lost its release — the mouse button let go
 * outside the window, the window left for another — is called off. Keyboard and screen readers do not go through
 * here: they have the «Переместить…» commands.
 */
import { edgeScrollSpeed, resolveMoverPlace, sameMoverPlace, type MoverContainerBox, type MoverPlace, type Rect } from './place';

export interface MoverCarried {
  id: string;
  kind: string;
  /** Height of the card when lifted — the height of the gap, here and elsewhere. */
  height: number;
  /** Where it stood when lifted. */
  home: MoverPlace;
}

/** The host draws; every callback must have committed to the DOM by the time it returns. */
export interface MoverHost {
  onLift(carried: MoverCarried): void;
  onTarget(carried: MoverCarried, place: MoverPlace | null): void;
  /** `place` is null when the thing was released where it stood, or the carry was called off. */
  onRelease(carried: MoverCarried, place: MoverPlace | null): void;
}

export interface MoverOptions {
  /** The board; defaults to the document. */
  root?: () => ParentNode | null;
  /** Height taken at the top of the window by bars that stay (a sticky header): edge rolling starts below it. */
  topInset?: () => number;
  /** These cards can be placed only at a gap the board still draws on release. */
  requiresGap?: (kind: string) => boolean;
}

const HOLD_MS = 250;          // a finger rests this long before the card lifts; moving sooner is a scroll
const HOLD_SLACK = 8;         // px a resting finger may drift
const MOUSE_SLACK = 5;        // px a mouse travels before the card lifts
const TRAVEL_MS = 200;        // neighbours move apart — the owner's hand chose «quickly, 0.2 s»
const LAND_MS = 240;
const EASING = 'cubic-bezier(.2, 0, 0, 1)';
const CONTAINER_ATTR = 'data-mover-container';
const LAYOUT_ATTR = 'data-mover-layout';
const ITEM_ATTR = 'data-mover-item';
const includesKind = (kinds: string, kind: string) => kinds.split(/\s+/).includes(kind);
const CONTAINER = `[${CONTAINER_ATTR}]`;
const ITEM = `[${ITEM_ATTR}]`;
const GAP = '[data-mover-gap]';
const BAND_EXIT_DISTANCE = 24;
const INTERACTIVE = 'button, a[href], input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="button"], [data-mover-ignore]';

const pageRect = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { left: r.left + window.scrollX, top: r.top + window.scrollY, width: r.width, height: r.height };
};
const reducedMotion = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const containerOf = (el: Element | null): Element | null => el?.closest(CONTAINER) ?? null;
const bandFrame = (container: Element): Element => container.closest('[data-mover-band-frame]') ?? container;
const bandOffset = (container: Element, kind: string): number | undefined => {
  const offset = Number(container.getAttribute('data-mover-left-offset'));
  const rightKinds = container.getAttribute('data-mover-right-kinds') ?? '';
  return Number.isFinite(offset) && offset > 0 && includesKind(rightKinds, kind) ? offset : undefined;
};
const bodyOf = (card: HTMLElement): HTMLElement =>
  Array.from(card.children).find((child): child is HTMLElement => child instanceof HTMLElement && child.hasAttribute('data-mover-body')) ?? card;

interface Carry {
  carried: MoverCarried;
  element: HTMLElement;
  pointerId: number;
  touch: boolean;
  x0: number; y0: number; x: number; y: number;
  live: boolean;
  timer?: ReturnType<typeof setTimeout>;
  copy?: HTMLElement;
  grabX: number; grabY: number;
  liftedAt: number;
  target: MoverPlace | null;
  maxBandOffset?: number;
  boxes: MoverContainerBox[];
  gap: Rect | null;
  stale: boolean;
  /** One of the places stays with the window while the page scrolls (a sticky panel): a scroll of the page moves it on the page. */
  pinned: boolean;
  frame?: number;
}

export class Mover {
  private carry: Carry | null = null;
  private heightHeld = false;
  private withWindow = new WeakMap<Element, boolean>();

  constructor(private readonly host: MoverHost, private readonly options: MoverOptions = {}) {
    if (typeof window === 'undefined') return;
    window.addEventListener('pointermove', this.move, { passive: true });
    window.addEventListener('pointerup', this.release);
    window.addEventListener('pointercancel', this.cancelEvent);
    // Before the page hears it: Escape with a thing in the hand calls the carry off, not the editor that has the focus.
    window.addEventListener('keydown', this.key, { capture: true });
    window.addEventListener('resize', this.resized);
    window.addEventListener('blur', this.blurred);
    window.addEventListener('scroll', this.releaseHeight, { passive: true });
    document.addEventListener('scroll', this.scrolled, { passive: true, capture: true });
    document.addEventListener('touchmove', this.touchMove, { passive: false });
    document.addEventListener('contextmenu', this.contextMenu);
  }

  /**
   * Stops listening. A carry in flight ends without a word to the host: the board it drew on is going away. The
   * height held for the page goes too — the scroll that would let it go is no longer heard.
   */
  destroy(): void {
    if (this.carry) this.finish(this.carry);
    if (typeof window === 'undefined') return;
    if (this.heightHeld) { document.body.style.minHeight = ''; this.heightHeld = false; }
    window.removeEventListener('pointermove', this.move);
    window.removeEventListener('pointerup', this.release);
    window.removeEventListener('pointercancel', this.cancelEvent);
    window.removeEventListener('keydown', this.key, { capture: true });
    window.removeEventListener('resize', this.resized);
    window.removeEventListener('blur', this.blurred);
    window.removeEventListener('scroll', this.releaseHeight);
    document.removeEventListener('scroll', this.scrolled, { capture: true });
    document.removeEventListener('touchmove', this.touchMove);
    document.removeEventListener('contextmenu', this.contextMenu);
  }

  /** Whether a thing is in the hand right now. */
  get carrying(): boolean { return Boolean(this.carry?.live); }

  /**
   * A pointer went down on a card. Nothing lifts yet: a mouse must travel, a finger must rest.
   * `grip`: the press is on the card's own grip — the one part that lifts it, whatever it is made of. Without a grip
   * the whole card lifts, and a press on a control inside it stays that control's.
   */
  press(event: PointerEvent, item: { id: string; kind: string; element: HTMLElement; grip?: boolean }): void {
    if (this.carry || event.button > 0 || event.defaultPrevented) return;
    const origin = event.target instanceof Element ? event.target : null;
    const interactive = origin?.closest(INTERACTIVE);
    if (!item.grip && interactive && item.element.contains(interactive)) return;
    const container = containerOf(item.element.parentElement);
    if (!container) return;
    const touch = event.pointerType !== 'mouse';
    const carry: Carry = {
      carried: { id: item.id, kind: item.kind, height: 0, home: { container: container.getAttribute(CONTAINER_ATTR) ?? '', previous: null, next: null } },
      element: item.element, pointerId: event.pointerId, touch,
      x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY,
      live: false, grabX: 0, grabY: 0, liftedAt: 0, target: null, boxes: [], gap: null, stale: false, pinned: false,
    };
    this.carry = carry;
    if (touch) carry.timer = setTimeout(() => { if (this.carry === carry && !carry.live) this.lift(); }, HOLD_MS);
  }

  /** Calls the carry off: everything stays where it was. */
  cancel(kinds?: readonly string[]): void {
    const carry = this.carry;
    if (!carry || (kinds && !kinds.includes(carry.carried.kind))) return;
    const live = carry.live;
    this.finish(carry);
    if (live) this.host.onRelease(carry.carried, null);
  }

  private root(): ParentNode { return this.options.root?.() ?? document; }

  private gapIn(place: MoverPlace | null): Element | undefined {
    if (!place) return;
    return Array.from(this.root().querySelectorAll(GAP))
      .find(gap => containerOf(gap.parentElement)?.getAttribute(CONTAINER_ATTR) === place.container);
  }

  private move = (event: PointerEvent): void => {
    const carry = this.carry;
    if (!carry || event.pointerId !== carry.pointerId) return;
    carry.x = event.clientX; carry.y = event.clientY;
    // A mouse that moves with no button down was let go where the page could not hear it (outside the window).
    if (event.pointerType === 'mouse' && event.buttons === 0) { this.cancel(); return; }
    if (!carry.live) {
      const far = Math.hypot(carry.x - carry.x0, carry.y - carry.y0);
      // A finger that moves before the hold is over is scrolling the page; a mouse that moves is lifting.
      if (carry.touch) { if (far > HOLD_SLACK) this.finish(carry); } else if (far > MOUSE_SLACK) this.lift();
      return;
    }
    this.follow();
  };

  private release = (event: PointerEvent): void => {
    const carry = this.carry;
    if (!carry || event.pointerId !== carry.pointerId) return;
    if (!carry.live) { this.finish(carry); return; }
    carry.x = event.clientX; carry.y = event.clientY;
    const requiresGap = this.options.requiresGap?.(carry.carried.kind);
    if (requiresGap) carry.stale = true;
    this.aim();
    // A host can withdraw a gap or hold the source while the hand is already over it.
    const allowed = !requiresGap || (carry.element.isConnected && !carry.element.hasAttribute('data-mover-held')
      && carry.boxes.some(box => box.id === carry.target?.container) && Boolean(this.gapIn(carry.target)));
    const place = allowed && carry.target && !sameMoverPlace(carry.target, carry.carried.home) ? carry.target : null;
    const copy = carry.copy; carry.copy = undefined;
    // The click the browser sends after this release belongs to the carry, not to whatever lies under the hand.
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
    this.travel(() => { this.finish(carry); this.host.onRelease(carry.carried, place); });
    this.land(copy, carry.carried, (place ?? carry.carried.home).container);
  };

  private cancelEvent = (event: PointerEvent): void => { if (this.carry && event.pointerId === this.carry.pointerId) this.cancel(); };
  /** The window left for another one: its release would never come here. */
  private blurred = (): void => { if (this.carry) this.cancel(); };
  private key = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !this.carry) return;
    if (this.carry.live) { event.preventDefault(); event.stopPropagation(); }
    this.cancel();
  };
  private touchMove = (event: TouchEvent): void => { if (this.carry?.live && event.cancelable) event.preventDefault(); };
  private contextMenu = (event: Event): void => { if (this.carry) event.preventDefault(); };
  /**
   * Places are read in page coordinates, so the page may scroll under the hand and they stay true — unless a box
   * scrolls by itself (a panel with its own scrollbar) or stays with the window (a sticky panel): then they are read again.
   */
  private scrolled = (event: Event): void => {
    const carry = this.carry;
    if (carry?.live && (event.target !== document || carry.pinned)) carry.stale = true;
  };

  /** Whether the box, or something around it, is sticky or fixed. Asked once for a box, and again after the window changes size. */
  private staysWithWindow(box: Element): boolean {
    const known = this.withWindow.get(box);
    if (known !== undefined) return known;
    let found = false;
    for (let up: Element | null = box; up && up !== document.body && !found; up = up.parentElement) {
      const position = window.getComputedStyle(up).position;
      found = position === 'sticky' || position === 'fixed';
    }
    this.withWindow.set(box, found);
    return found;
  }

  /** The window was resized or turned under the hand: read the places again and keep the chosen one. */
  private resized = (): void => {
    const carry = this.carry;
    // Another width may pin other boxes (a panel that is sticky on a wide screen only): ask again.
    this.withWindow = new WeakMap();
    if (!carry?.live) return;
    this.settle();
    this.measure();
    this.follow();
  };

  private lift(): void {
    const carry = this.carry;
    if (!carry) return;
    clearTimeout(carry.timer);
    const rect = carry.element.getBoundingClientRect();
    const container = containerOf(carry.element.parentElement);
    if (!container || !rect.height || (this.options.requiresGap?.(carry.carried.kind) && carry.element.hasAttribute('data-mover-held'))) {
      this.finish(carry);
      return;
    }
    const siblings = this.cardsOf(container, carry.carried.kind, null);
    const at = siblings.findIndex(el => el === carry.element);
    if (at < 0) { this.finish(carry); return; }
    carry.carried = {
      ...carry.carried, height: rect.height,
      home: {
        container: container.getAttribute(CONTAINER_ATTR) ?? '',
        previous: siblings[at - 1]?.getAttribute(ITEM_ATTR) ?? null,
        next: siblings[at + 1]?.getAttribute(ITEM_ATTR) ?? null,
      },
    };
    carry.live = true;
    carry.liftedAt = performance.now();
    if (bandOffset(container, carry.carried.kind) !== undefined) {
      carry.maxBandOffset = Math.max(0, carry.x0 - bandFrame(container).getBoundingClientRect().left - BAND_EXIT_DISTANCE);
    }
    // What flies under the hand is the card as it is seen: its body, when the card names one.
    const body = bodyOf(carry.element);
    const seen = body.getBoundingClientRect();
    carry.grabX = carry.x0 - seen.left; carry.grabY = carry.y0 - seen.top;
    carry.target = carry.carried.home;
    window.getSelection?.()?.removeAllRanges();
    document.body.classList.add('mover-carrying');
    // The page keeps its height while the thing is in the hand: a shorter page would pull the scroll from under it.
    document.body.style.minHeight = `${document.documentElement.scrollHeight}px`;
    this.heightHeld = true;
    carry.copy = this.makeCopy(body, seen);
    this.host.onLift(carry.carried);
    this.measure();
    this.follow();
    carry.frame = requestAnimationFrame(this.roll);
  }

  private makeCopy(element: HTMLElement, rect: DOMRect): HTMLElement {
    const copy = element.cloneNode(true) as HTMLElement;
    for (const node of [copy, ...Array.from(copy.querySelectorAll('*'))]) {
      for (const name of ['id', 'data-testid', ITEM_ATTR, CONTAINER_ATTR, 'data-mover-flip', 'data-mover-body']) node.removeAttribute(name);
    }
    // A card that takes its background from the panel around it would fly as bare text.
    const dress = element.closest(ITEM)?.getAttribute('data-mover-copy-class');
    if (dress) copy.classList.add(...dress.split(/\s+/).filter(Boolean));
    copy.setAttribute('aria-hidden', 'true');
    // A picture of the card: its buttons and fields take no focus and no press.
    copy.setAttribute('inert', '');
    copy.setAttribute('data-mover-copy', '');
    Object.assign(copy.style, {
      position: 'fixed', left: '0', top: '0', width: `${rect.width}px`, height: `${rect.height}px`, margin: '0',
      pointerEvents: 'none', zIndex: '9999', opacity: '1', visibility: 'visible', transition: 'none',
      boxShadow: '0 18px 40px rgba(15, 23, 42, .28)', willChange: 'transform',
    });
    document.body.append(copy);
    return copy;
  }

  private cardsOf(container: Element, kind: string, without: Element | null): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(ITEM))
      .filter(card => card !== without && containerOf(card.parentElement) === container && this.countsAsCard(card, kind));
  }

  private countsAsCard(card: Element, kind: string): boolean {
    const kinds = card.getAttribute('data-mover-card-kinds');
    return kinds === null || includesKind(kinds, kind);
  }

  /** Reads where every place is now. Called when the layout has just changed, before anything is set in motion. */
  private measure(): void {
    const carry = this.carry;
    if (!carry) return;
    const boxes: MoverContainerBox[] = [];
    let pinned = false;
    this.root().querySelectorAll(CONTAINER).forEach(container => {
      if (!includesKind(container.getAttribute('data-mover-accepts') ?? '', carry.carried.kind)) return;
      if (carry.element.contains(container)) return;
      const leftOffset = bandOffset(container, carry.carried.kind);
      // A band can cover a whole card while the cards it measures are in the lane inside the card's header and border.
      const frame = leftOffset === undefined ? container : bandFrame(container);
      const whole = pageRect(frame);
      if (!whole.width || !whole.height) return;
      // An inset container gives its upper and lower strips to the container around it: the hand there means «beside
      // this box», not «into it». Without them a box that fills its row leaves no way to aim between two such boxes.
      const inset = Math.min(Number(container.getAttribute('data-mover-inset')) || 0, whole.height / 4);
      const rect = inset ? { ...whole, top: whole.top + inset, height: whole.height - 2 * inset } : whole;
      let depth = 0;
      for (let up = containerOf(container.parentElement); up; up = containerOf(up.parentElement)) depth += 1;
      const cards = this.cardsOf(container, carry.carried.kind, carry.element)
        .map(card => ({ id: card.getAttribute(ITEM_ATTR) ?? '', rect: pageRect(card) }))
        .filter(card => card.rect.width > 0 && card.rect.height > 0);
      boxes.push({ id: container.getAttribute(CONTAINER_ATTR) ?? '', rect, depth, cards, grid: container.getAttribute(LAYOUT_ATTR) === 'grid', leftOffset });
      pinned ||= this.staysWithWindow(container);
    });
    carry.boxes = boxes;
    carry.pinned = pinned;
    const gap = this.gapIn(carry.target);
    carry.gap = gap ? pageRect(gap) : null;
    carry.stale = false;
  }

  /** Ends every travel in flight at its destination, so the layout can be read as it is. */
  private settle(): void {
    this.root().querySelectorAll('[data-mover-item], [data-mover-gap], [data-mover-flip]').forEach(el => {
      (el as HTMLElement).getAnimations?.().forEach(animation => { if (animation.id === 'mover-travel') animation.cancel(); });
    });
  }

  /** Moves the copy with the hand and asks which place the hand is over. */
  private follow(): void {
    const carry = this.carry;
    if (!carry?.live) return;
    if (carry.copy) carry.copy.style.transform = `translate(${carry.x - carry.grabX}px, ${carry.y - carry.grabY}px)`;
    this.aim();
  }

  private aim(): void {
    const carry = this.carry;
    if (!carry?.live) return;
    if (carry.stale) { this.settle(); this.measure(); }
    const home = carry.boxes.find(box => box.id === carry.carried.home.container);
    // Let a finger resting on its grip lift without aiming.
    const restingOnGrip = home?.leftOffset !== undefined
      && Math.hypot(carry.x - carry.x0, carry.y - carry.y0) <= (carry.touch ? HOLD_SLACK : MOUSE_SLACK);
    const next = restingOnGrip ? carry.carried.home : resolveMoverPlace({
      pointer: { x: carry.x + window.scrollX, y: carry.y + window.scrollY },
      containers: carry.boxes, current: carry.target, gap: carry.gap, maxBandOffset: carry.maxBandOffset,
    });
    if (sameMoverPlace(next, carry.target)) return;
    carry.target = next;
    this.travel(() => this.host.onTarget(carry.carried, next));
  }

  /**
   * Changes the layout and lets everything travel from where it was to where it now is: remember the rectangles,
   * let the host commit, then play each thing from its old place to rest.
   */
  private travel(change: () => void): void {
    const selector = '[data-mover-item], [data-mover-gap], [data-mover-flip]';
    const was = new Map<Element, DOMRect>();
    this.root().querySelectorAll(selector).forEach(el => was.set(el, el.getBoundingClientRect()));
    this.settle();
    change();
    // The places are read here: the layout is new and nothing is in motion yet, so a rectangle is where the thing rests.
    this.measure();
    if (reducedMotion()) return;
    const moved = new Map<Element, { dx: number; dy: number }>();
    this.root().querySelectorAll<HTMLElement>(selector).forEach(el => {
      const before = was.get(el);
      if (!before || (!before.width && !before.height)) return;
      const now = el.getBoundingClientRect();
      if (!now.width && !now.height) return;
      moved.set(el, { dx: before.left - now.left, dy: before.top - now.top });
    });
    moved.forEach((delta, el) => {
      // A card inside a block that travels is carried by it: only its own share is played.
      let up = el.parentElement?.closest(selector) ?? null;
      while (up && !moved.has(up)) up = up.parentElement?.closest(selector) ?? null;
      const outer = up ? moved.get(up)! : { dx: 0, dy: 0 };
      const dx = delta.dx - outer.dx, dy = delta.dy - outer.dy;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      (el as HTMLElement).animate?.([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: TRAVEL_MS, easing: EASING, id: 'mover-travel' });
    });
  }

  /**
   * The copy under the hand lands on the thing's place and fades as the thing itself appears. The thing is looked for
   * in the container it was put into: a page may show the same id elsewhere (a sub-point is a row of a list and a
   * heading among thoughts).
   */
  private land(copy: HTMLElement | undefined, carried: MoverCarried, containerId: string): void {
    if (!copy) return;
    const shown = (el: HTMLElement) => el.getAttribute(ITEM_ATTR) === carried.id && this.countsAsCard(el, carried.kind) && el.getClientRects().length > 0;
    const container = Array.from(this.root().querySelectorAll(CONTAINER)).find(el => el.getAttribute(CONTAINER_ATTR) === containerId);
    const landed = (container && this.cardsOf(container, carried.kind, null).find(shown)) ?? Array.from(this.root().querySelectorAll<HTMLElement>(ITEM)).find(shown);
    const target = landed && bodyOf(landed);
    if (!target || reducedMotion() || typeof copy.animate !== 'function') { copy.remove(); return; }
    const from = copy.getBoundingClientRect(), to = target.getBoundingClientRect();
    target.animate?.([{ opacity: 0.25 }, { opacity: 1 }], { duration: LAND_MS, easing: 'ease-out' });
    const at = parseTranslate(copy.style.transform);
    const flight = copy.animate(
      [{ transform: copy.style.transform, opacity: 1 }, { transform: `translate(${at.x + to.left - from.left}px, ${at.y + to.top - from.top}px)`, opacity: 0 }],
      { duration: LAND_MS, easing: EASING },
    );
    flight.onfinish = () => copy.remove();
    flight.oncancel = () => copy.remove();
  }

  /** The page rolls while the hand rests near an edge — for a thing taller than the window too. */
  private roll = (): void => {
    const carry = this.carry;
    if (!carry?.live) return;
    const ramp = Math.min(1, Math.max(0, (performance.now() - carry.liftedAt - 350) / 900));
    const inner = scrollerUnder(carry.x, carry.y);
    const bounds = inner ? inner.getBoundingClientRect() : { top: this.options.topInset?.() ?? 0, bottom: window.innerHeight };
    const speed = ramp * edgeScrollSpeed(carry.y, bounds.top, bounds.bottom);
    if (speed) {
      if (inner) { inner.scrollTop += speed; carry.stale = true; } else { window.scrollBy(0, speed); if (carry.pinned) carry.stale = true; }
      this.aim();
    }
    carry.frame = requestAnimationFrame(this.roll);
  };

  private finish(carry: Carry): void {
    clearTimeout(carry.timer);
    if (carry.frame !== undefined) cancelAnimationFrame(carry.frame);
    carry.copy?.remove();
    if (this.carry === carry) this.carry = null;
    if (carry.live) document.body.classList.remove('mover-carrying');
    this.releaseHeight();
  }

  /**
   * After the landing the page may be shorter than what is on screen: keep just enough height not to pull the scroll
   * back, and let it go as the person scrolls up.
   */
  private releaseHeight = (): void => {
    if (!this.heightHeld || this.carry?.live) return;
    const body = document.body;
    body.style.minHeight = '';
    const need = window.scrollY + window.innerHeight;
    if (document.documentElement.scrollHeight < need) body.style.minHeight = `${need}px`;
    else this.heightHeld = false;
  };
}

function swallow(event: Event): void { event.stopPropagation(); event.preventDefault(); }

function parseTranslate(transform: string): { x: number; y: number } {
  const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(transform);
  return match ? { x: Number(match[1]), y: Number(match[2]) } : { x: 0, y: 0 };
}

/** The nearest box under the hand that scrolls by itself (a panel with its own scrollbar), if there is one. */
function scrollerUnder(x: number, y: number): HTMLElement | null {
  let el = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
  for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight + 1) continue;
    const overflow = window.getComputedStyle(el).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return el;
  }
  return null;
}
