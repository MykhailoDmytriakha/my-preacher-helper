"use client";

import { useCallback, useEffect, useRef, useState } from 'react';

import { keyboardReaches } from '@/utils/modalLayerRegistry';

/**
 * A LIST ITS BUTTON OPENS IN PLACE. A press outside or Escape closes it. Closed by Escape or by a choice, it gives
 * the keyboard back to its button; after a press outside the focus stays where the person pressed.
 * Where the list stands is `usePanelPosition`'s matter.
 */
export function useInPlaceList() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const givesFocusBack = useRef(false);

  const closeToTrigger = useCallback(() => {
    givesFocusBack.current = true;
    setOpen(false);
  }, []);

  // After every render: a choice still being saved keeps the button disabled, and it takes the focus once it can.
  useEffect(() => {
    const trigger = triggerRef.current;
    if (open || !givesFocusBack.current || !trigger || trigger.disabled) return;
    givesFocusBack.current = false;
    const active = document.activeElement;
    // The person may already be somewhere else: a choice can be answered late.
    if (!active || active === document.body || rootRef.current?.contains(active)) trigger.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (!open) return;
    const pressOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      // A window opened over the list answers its own Escape first.
      if (event.key !== 'Escape' || !keyboardReaches(rootRef.current)) return;
      // A window around the list answers Escape on `window`, after this: one press closes the list and not the window too.
      event.stopPropagation();
      closeToTrigger();
    };
    document.addEventListener('mousedown', pressOutside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', pressOutside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, closeToTrigger]);

  return { open, setOpen, closeToTrigger, rootRef, triggerRef };
}
