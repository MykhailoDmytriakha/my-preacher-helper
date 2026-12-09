'use client';

/**
 * The mover for React boards. The board wraps itself in <MoverBoard>, marks its lanes and cards with the props from
 * `useMoverItem` / `moverContainerProps`, and draws <MoverGap> where `useMoverGap` says. The mover core
 * (`mover.ts`) never touches React's nodes; this file turns its three calls into state, committed synchronously —
 * the core measures the page right after each of them.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

import { Mover, type MoverCarried } from './mover';

import type { MoverPlace } from './place';

export type { MoverCarried, MoverPlace };

interface MoverState {
  carried: MoverCarried | null;
  target: MoverPlace | null;
}

const IDLE: MoverState = { carried: null, target: null };

class MoverStore {
  private state: MoverState = IDLE;
  private readonly listeners = new Set<() => void>();
  get = (): MoverState => this.state;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  set(next: MoverState): void { this.state = next; this.listeners.forEach(listener => listener()); }
}

interface MoverContextValue {
  store: MoverStore;
  press: (event: React.PointerEvent, item: { id: string; kind: string; element: HTMLElement; grip?: boolean }) => void;
}

const MoverContext = createContext<MoverContextValue | null>(null);

/** Whether a shared row is rendered on a board that carries things. */
export function useHasMoverBoard(): boolean {
  return useContext(MoverContext) !== null;
}

export interface MoverBoardProps {
  /**
   * The thing was released at another place. Change the board here, in this call: the thing must stand where the gap
   * was when this returns. Not called for a release at the thing's own place or a carry that was called off.
   */
  onPlace: (carried: MoverCarried, place: MoverPlace) => void;
  /** A thing left its place for the hand / the hand let go of it (`placed` — at another place). */
  onLift?: (carried: MoverCarried) => void;
  onEnd?: (carried: MoverCarried, placed: boolean) => void;
  /** Height of the bars that stay at the top of the window; the page starts rolling below them. */
  topInset?: number;
  /** Kinds that may only be put where the board still draws a gap. */
  requireGapFor?: readonly string[];
  /** Kinds that cannot lift and are returned to their place if already carried. */
  heldKinds?: readonly string[];
  children: React.ReactNode;
}

export function MoverBoard({ onPlace, onLift, onEnd, topInset = 0, requireGapFor, heldKinds, children }: MoverBoardProps) {
  const store = useRef<MoverStore | null>(null);
  store.current ??= new MoverStore();
  const live = useRef({ onPlace, onLift, onEnd, topInset, requireGapFor, heldKinds });
  live.current = { onPlace, onLift, onEnd, topInset, requireGapFor, heldKinds };
  const mover = useRef<Mover | null>(null);

  useEffect(() => {
    const state = store.current!;
    const created = new Mover({
      onLift: (carried) => {
        flushSync(() => state.set({ carried, target: carried.home }));
        live.current.onLift?.(carried);
      },
      onTarget: (carried, place) => flushSync(() => state.set({ carried, target: place })),
      onRelease: (carried, place) => {
        flushSync(() => {
          state.set(IDLE);
          if (place) live.current.onPlace(carried, place);
        });
        live.current.onEnd?.(carried, Boolean(place));
      },
    }, {
      topInset: () => live.current.topInset,
      requiresGap: kind => live.current.requireGapFor?.includes(kind) ?? false,
    });
    mover.current = created;
    return () => {
      // The board goes away with a thing in the hand (the page shows its loading or error screen): the host is told
      // the carry is over, or what it holds still for the hand would stay held.
      const { carried } = state.get();
      created.destroy(); mover.current = null; state.set(IDLE);
      if (carried) live.current.onEnd?.(carried, false);
    };
  }, []);

  useEffect(() => {
    if (!heldKinds?.length) return;
    // Cancel after React commits the hold: the mover returns the card with a synchronous redraw.
    queueMicrotask(() => {
      if (live.current.heldKinds?.length) mover.current?.cancel(live.current.heldKinds);
    });
  }, [heldKinds]);

  const value = useMemo<MoverContextValue>(() => ({
    store: store.current!,
    press: (event, item) => {
      if (!live.current.heldKinds?.includes(item.kind)) mover.current?.press(event.nativeEvent, item);
    },
  }), []);
  return <MoverContext.Provider value={value}>{children}</MoverContext.Provider>;
}

const noStore = { subscribe: () => () => undefined, get: () => IDLE };

function useMoverState<T>(select: (state: MoverState) => T): T {
  const store = useContext(MoverContext)?.store ?? noStore;
  return useSyncExternalStore(store.subscribe, () => select(store.get()), () => select(IDLE));
}

/** What is in the hand now, if anything. */
export function useMoverCarried(): MoverCarried | null {
  return useMoverState(state => state.carried);
}

/**
 * A card that can be carried. Spread `props` on its root element. While it is in the hand the element is `hidden`
 * (it keeps its React state and takes no room — the gap stands for it).
 *
 * `grip`: the card lifts by its grip only — spread `gripProps` on it; a press anywhere else on the card is not a lift
 * (a point's block is full of thoughts and buttons of its own).
 */
export function useMoverItem(id: string, kind: string, options: { disabled?: boolean; grip?: boolean; cardKinds?: string } = {}) {
  const context = useContext(MoverContext);
  const element = useRef<HTMLElement | null>(null);
  const carried = useMoverState(state => state.carried?.id === id && state.carried.kind === kind);
  const liftable = Boolean(context) && !options.disabled;
  const byGrip = Boolean(options.grip);
  const press = context?.press;
  const onPointerDown = useCallback((event: React.PointerEvent) => {
    if (element.current && press) press(event, { id, kind, element: element.current, grip: byGrip });
  }, [press, id, kind, byGrip]);
  const ref = useCallback((node: HTMLElement | null) => { element.current = node; }, []);
  return {
    carried,
    props: {
      ref,
      'data-mover-item': id,
      ...(options.cardKinds !== undefined && { 'data-mover-card-kinds': options.cardKinds }),
      ...(options.disabled && { 'data-mover-held': '' }),
      hidden: carried || undefined,
      ...(liftable && !byGrip && { onPointerDown, style: LIFTABLE_STYLE }),
    },
    /** For the grip of a card lifted by its grip; empty while the card cannot be lifted. */
    gripProps: liftable && byGrip ? { onPointerDown, style: LIFTABLE_STYLE, 'data-gesture-ignore': true } : null,
  };
}

export type MoverGripProps = NonNullable<ReturnType<typeof useMoverItem>['gripProps']>;

/**
 * A card lifted by its grip, as an element of its own: a list that maps over its rows cannot call a hook per row.
 * `children` gets the props for the grip — `null` while the card cannot be lifted (it is locked, the board is held).
 */
export function MoverGripItem({ id, kind, disabled, as: Tag = 'div', children, ...rest }: {
  id: string;
  kind: string;
  disabled?: boolean;
  as?: 'div' | 'li';
  children: (gripProps: MoverGripProps | null) => React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLElement>, 'children' | 'id'>) {
  const mover = useMoverItem(id, kind, { disabled, grip: true });
  return React.createElement(Tag, { ...rest, ...mover.props }, children(mover.gripProps));
}

/** A resting finger must not call up the system's text selection or link menu on a card that lifts. */
const LIFTABLE_STYLE: React.CSSProperties = { WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' };

/**
 * Marks an element as a place things of these kinds can be put into. `grid`: its cards stand side by side in rows,
 * so the hand's left or right half of a card says before or after it.
 */
export const moverContainerProps = (id: string, accepts: string, layout: 'list' | 'grid' = 'list',
  rightBand?: { kinds: string; offset: number }) =>
  ({
    'data-mover-container': id, 'data-mover-accepts': accepts,
    ...(layout === 'grid' && { 'data-mover-layout': 'grid' }),
    ...(rightBand && { 'data-mover-right-kinds': rightBand.kinds, 'data-mover-left-offset': rightBand.offset }),
  });

/** Marks an element that is a card of its container without being liftable itself (a heading among cards). */
export const moverEntryProps = (id: string, cardKinds?: string) => ({
  'data-mover-item': id,
  ...(cardKinds !== undefined && { 'data-mover-card-kinds': cardKinds }),
});

/** The open gap of this container, if the hand has chosen a place in it: where, and how tall. */
export function useMoverGap(containerId: string): { previous: string | null; next: string | null; height: number } | null {
  const key = useMoverState(state => state.carried && state.target?.container === containerId
    ? `${state.target.previous ?? ''}\u0000${state.target.next ?? ''}\u0000${state.carried.height}` : null);
  return useMemo(() => {
    if (key === null) return null;
    const [previous, next, height] = key.split('\u0000');
    return { previous: previous || null, next: next || null, height: Number(height) };
  }, [key]);
}

/**
 * Where the gap goes among a container's entries: the index it takes, counted among the entries WITHOUT the carried
 * one. `undefined` when the named neighbours are not there (the lane was redrawn under the hand).
 */
export function moverGapIndex(ids: string[], gap: { previous: string | null; next: string | null }): number | undefined {
  if (gap.next !== null) { const at = ids.indexOf(gap.next); if (at >= 0) return at; }
  if (gap.previous !== null) { const at = ids.indexOf(gap.previous); if (at >= 0) return at + 1; }
  return gap.previous === null && gap.next === null ? 0 : undefined;
}

/**
 * What a list draws for the hand while a thing of one of its kinds is carried. `entryIds` are the list's entries in the order
 * it renders them, the carried one included: it stays rendered, hidden by the mover, and the gap stands for it.
 * A thing of another kind over the same container opens no gap here (a section's body takes thoughts and points).
 */
export interface MoverListView {
  /** Where the open gap goes: right before the rendered entry `before`, or after the last one when it is null. */
  gap: { before: string | null; height: number } | null;
  /** The list shows nothing but, perhaps, the thing in the hand. */
  empty: boolean;
}

export function useMoverList(containerId: string, kind: string | readonly string[], entryIds: readonly string[]): MoverListView {
  const target = useMoverGap(containerId);
  const carried = useMoverCarried();
  const mine = carried && (typeof kind === 'string' ? carried.kind === kind : kind.includes(carried.kind));
  const shown = mine ? entryIds.filter(id => id !== carried.id) : [...entryIds];
  const index = mine && target ? moverGapIndex(shown, target) : undefined;
  const gap = target && index !== undefined ? { before: shown[index] ?? null, height: target.height } : null;
  return { gap, empty: shown.length === 0 };
}

/**
 * The room the neighbours make: as tall as the thing in the hand. `inset`: the card carries its spacing to the next
 * card inside itself (padding), so the gap keeps that much of its height clear below the dashed box.
 */
export function MoverGap({ height, className = '', inset = 0, style, children }: {
  height: number; className?: string; inset?: number; style?: React.CSSProperties; children?: React.ReactNode;
}) {
  const box = 'rounded-lg border-2 border-dashed border-blue-300/80 bg-blue-50/50 dark:border-blue-500/50 dark:bg-blue-900/15';
  if (!inset) return <div data-mover-gap aria-hidden="true" style={{ ...style, height }} className={`${box} ${className}`}>{children}</div>;
  return (
    <div data-mover-gap aria-hidden="true" style={{ ...style, height, paddingBottom: inset }} className={className}>
      <div className={`h-full ${box}`}>{children}</div>
    </div>
  );
}
