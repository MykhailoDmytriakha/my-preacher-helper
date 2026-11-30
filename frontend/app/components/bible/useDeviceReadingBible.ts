'use client';

import { useState, useSyncExternalStore } from 'react';

import { bibleForLocale, type BibleId } from '@/utils/bibles';

import { observeReadingTranslation, readStoredTranslation } from './translation';

import type { AppLocale } from '@/utils/appLocale';

const serverChoice = () => null;

function createReadingChoice() {
  let choice = readStoredTranslation();
  return {
    read: () => choice,
    subscribe(notify: () => void) {
      const refresh = (next: BibleId | null) => {
        if (next === choice) return;
        choice = next;
        notify();
      };
      const stop = observeReadingTranslation(refresh);
      refresh(readStoredTranslation());
      return stop;
    },
  };
}

/** Follow a local choice immediately and a choice from another tab on returning to this screen. */
export function useDeviceReadingBible(locale: AppLocale) {
  const [choice] = useState(createReadingChoice);
  return useSyncExternalStore(choice.subscribe, choice.read, serverChoice) ?? bibleForLocale(locale);
}
