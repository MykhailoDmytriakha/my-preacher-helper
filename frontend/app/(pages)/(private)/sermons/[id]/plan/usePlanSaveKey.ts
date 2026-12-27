'use client';

import { useEffect, useRef, type RefObject } from 'react';

import { withModifier } from '@/utils/keyboardModifier';
import { keyboardReaches } from '@/utils/modalLayerRegistry';

const CARD = 'data-plan-save-card';
/** Marks the card of a point, so that a card knows a key pressed in another one. */
export const PLAN_SAVE_CARD = { [CARD]: '' };

/** The hint of the Save button while the card is being written in: «Сохранить (⌘S)». */
export const withSaveKey = (label: string, writing: boolean): string => (writing ? `${label} (${withModifier('S')})` : label);

/**
 * ⌘S — Ctrl+S elsewhere — does what the point's Save button does, while the point is being written in (the owner,
 * 2026-12-27). The editor and its caret stay where they are. The browser's own «save the page» never opens then, even when
 * there is nothing to save. Pressed outside every card, it saves each point that has unsaved words. The key is known by its
 * place, not its letter: on a Russian layout it reads «ы».
 *
 * `save` — what the button does; undefined while the button is off. `card` — the card, or an element inside it.
 */
export function usePlanSaveKey(writing: boolean, save: (() => void) | undefined, card: RefObject<HTMLElement | null>): void {
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    if (!writing) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'KeyS' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (!keyboardReaches(card.current)) return;
      event.preventDefault();
      const pressedIn = (event.target as Element | null)?.closest?.(`[${CARD}]`);
      if (event.repeat || pressedIn && !pressedIn.contains(card.current)) return;
      latest.current?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [writing, card]);
}
