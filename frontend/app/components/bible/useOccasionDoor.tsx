'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { AddToOccasionDialog, placeOfPassage } from '@/components/care/word/AddToOccasionDialog';
import { useResolvedUid } from '@/hooks/useResolvedUid';

import type { PickedPassage } from './verseCopy/passagePick';
import type { AppLocale } from '@/utils/appLocale';
import type { BibleId } from '@/utils/bibles';

/**
 * THE READER'S DOOR INTO THE WORD FOR THE OCCASION — one window for every way to it: the bar of the verses chosen and the
 * menu of a verse or of the verses chosen. The verses stay chosen under the window, so closing it returns to them; put into
 * a topic, they are let go (`onAdded`). No one signed in — no door (`open` undefined).
 */
export function useOccasionDoor({ bookId, bible, locale, onAdded }: {
  bookId: string;
  bible: BibleId;
  locale: AppLocale;
  onAdded?: () => void;
}): { open?: (passage: PickedPassage) => void; dialog: ReactNode } {
  const { uid } = useResolvedUid();
  const scope = JSON.stringify([uid, bookId, bible]);
  // Each opening is its own: a save that answers after its window was let go (another book, Bible or person) neither closes
  // a newer window nor lets go the verses chosen since (Codex review, 2026-12-14).
  const [opening, setOpening] = useState<{ passage: PickedPassage; id: number } | null>(null);
  const openings = useRef(0);
  const current = useRef(opening);
  current.current = opening;
  useEffect(() => { setOpening(null); }, [scope]);
  // The verse the place begins at: the keyboard comes back to it when the window closes after the place went in (the bar
  // or the menu that opened the window is gone by then).
  const verseRef = useRef<HTMLElement | null>(null);
  const open = useCallback((passage: PickedPassage) => {
    const verse = `[data-verse="${passage.chapter}:${passage.fromVerse}"]`;
    verseRef.current = document.querySelector<HTMLElement>(`${verse} [data-verse-menu]`)
      ?? document.querySelector<HTMLElement>(`${verse} button`) ?? document.querySelector<HTMLElement>(verse);
    openings.current += 1;
    setOpening({ passage, id: openings.current });
  }, []);
  const dialog = opening ? (
    <AddToOccasionDialog
      key={opening.id}
      place={placeOfPassage(opening.passage, bookId, bible)}
      locale={locale}
      onClose={() => setOpening((now) => (now?.id === opening.id ? null : now))}
      onAdded={() => { if (current.current?.id === opening.id) onAdded?.(); }}
      returnFocusTo={verseRef}
    />
  ) : null;
  return { open: uid ? open : undefined, dialog };
}
