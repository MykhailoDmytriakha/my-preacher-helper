import { bibleForLocale, isBibleId, type BibleId } from '@/utils/bibles';

import type { AppLocale } from '@/utils/appLocale';

/**
 * THE BIBLE THIS DEVICE READS (owner, 2026-10-14): before the person chooses, the one in the
 * interface's language — so it follows a change of language too; once chosen, the last one chosen.
 * Browser storage can be missing or refuse, so every access is guarded and the choice simply lasts
 * for the visit.
 */
const STORAGE_KEY = 'bible:translation';
const observers = new Set<(choice: BibleId | null) => void>();

export function readTranslation(locale: AppLocale): BibleId {
  return readStoredTranslation() ?? bibleForLocale(locale);
}

/** A real personal choice; the locale fallback is deliberately kept separate. */
export function readStoredTranslation(): BibleId | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isBibleId(stored)) return stored;
  } catch {
    // Storage refused: a caller may still retain the choice for this visit.
  }
  return null;
}

export function saveTranslation(bible: BibleId): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, bible);
  } catch {
    // Storage refused: the choice lasts until the page is left.
    return;
  }
  publishReadingTranslation(bible);
}

function publishReadingTranslation(choice: BibleId | null): void {
  observers.forEach(publish => publish(choice));
}

function refreshAfterFocus(): void {
  publishReadingTranslation(readStoredTranslation());
}

function refreshIfVisible(): void {
  if (document.visibilityState === 'visible') refreshAfterFocus();
}

/** A choice in another tab becomes visible when this page comes back into use. */
export function observeReadingTranslation(publish: (choice: BibleId | null) => void): () => void {
  if (!observers.size) {
    window.addEventListener('focus', refreshAfterFocus);
    window.addEventListener('pageshow', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);
  }
  observers.add(publish);
  return () => {
    observers.delete(publish);
    if (observers.size) return;
    window.removeEventListener('focus', refreshAfterFocus);
    window.removeEventListener('pageshow', refreshIfVisible);
    document.removeEventListener('visibilitychange', refreshIfVisible);
  };
}
