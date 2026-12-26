import { act, renderHook } from '@testing-library/react';

import { readEntryPlace, readLastPlace, saveEntryPlace, saveLastPlace } from '@/components/bible/lastPlace';
import { arriveOnTrail, ownTrailPlace, readPlaceTrail, resetPlaceTrailForTests, saveTrailPrefs, useTrailPrefs } from '@/components/bible/placeTrailStore';
import { lastSearchOf, rememberOpened, resetLastSearchForTests } from '@/components/bible/search/lastSearch';
import { rememberSearch, resetSearchHistoryForTests, useSearchHistory } from '@/components/bible/searchHistoryStore';
import { readStoredTranslation, saveTranslation } from '@/components/bible/translation';
import { useGuestVisit } from '@/hooks/useGuestVisit';
import { beginGuestVisit, isOpenToGuests } from '@/utils/guestVisit';

const ruth = { book: 'Ruth', chapter: 2, verse: 4, bible: 'rst' as const };
const zephaniah = { book: 'Zephaniah', chapter: 2, verse: 5, bible: 'rst' as const };
const stored = () => Object.fromEntries(Object.entries(window.localStorage).filter(([key]) => key.startsWith('bible:')));

let end: (() => void) | null = null;
const begin = () => act(() => { end = beginGuestVisit(); });
const finish = () => act(() => { end?.(); end = null; });

beforeEach(() => {
  window.localStorage.clear();
  resetPlaceTrailForTests();
  resetSearchHistoryForTests();
  resetLastSearchForTests();
});
afterEach(finish);

describe('pages open to guests', () => {
  it('opens the Bible page alone', () => {
    expect(isOpenToGuests('/bible')).toBe(true);
    expect(isOpenToGuests('/bible/')).toBe(true);
    ['/', '/dashboard', '/sermons', '/sermons/1', '/studies/1', '/settings/bible', '/bible/other', '/biblex', '', null, undefined]
      .forEach((path) => expect(isOpenToGuests(path)).toBe(false));
  });
});

describe('a visit without an account on a device somebody used', () => {
  it('neither shows nor changes what the person left there, and gives it back after', () => {
    arriveOnTrail(ruth);
    saveLastPlace({ slug: 'ruth', chapter: 2, verse: 4, bible: 'rst' });
    rememberSearch('милость', 'rst');
    rememberOpened('rst', 'милость', false, 'Ruth 2:4', 40);
    const before = stored();
    const history = renderHook(() => useSearchHistory());
    expect(history.result.current).toHaveLength(1);

    begin();
    expect(history.result.current).toEqual([]);
    expect(readPlaceTrail().links).toEqual([]);
    expect(ownTrailPlace()).toBeNull();
    expect(readLastPlace()).toBeNull();
    expect(lastSearchOf('rst', 'милость', false)).toBeNull();

    act(() => {
      arriveOnTrail(zephaniah);
      saveLastPlace({ slug: 'zephaniah', chapter: 2, verse: 5, bible: 'rst' });
      rememberSearch('гость', 'rst');
    });
    // The visit has its own way back and its own searches, on no storage.
    expect(readPlaceTrail().links).toEqual([zephaniah]);
    expect(history.result.current.map((entry) => entry.line)).toEqual(['гость']);
    expect(stored()).toEqual(before);

    finish();
    expect(readPlaceTrail().links).toEqual([ruth]);
    expect(history.result.current.map((entry) => entry.line)).toEqual(['милость']);
    expect(readLastPlace()).toMatchObject({ slug: 'ruth' });
  });

  it('keeps apart the place read in the same history entry of the tab', () => {
    saveEntryPlace('entry', { chapter: 3, verse: 10, bible: 'rst' });
    begin();
    expect(readEntryPlace('entry')).toBeNull();
    saveEntryPlace('entry', { chapter: 1, verse: 8, bible: 'rst' });
    expect(readEntryPlace('entry')).toMatchObject({ chapter: 1, verse: 8 });
    finish();
    expect(readEntryPlace('entry')).toMatchObject({ chapter: 3, verse: 10 });
  });

  it('leaves the Bible and the reader settings chosen by the person', () => {
    saveTranslation('kjv');
    const prefs = renderHook(() => useTrailPrefs());
    const before = stored();
    begin();
    expect(readStoredTranslation()).toBeNull();
    act(() => {
      saveTranslation('rst');
      saveTrailPrefs({ verseStart: true }, 'reader');
    });
    expect(readStoredTranslation()).toBe('rst');
    expect(prefs.result.current.verseStart).toBe(true);
    expect(stored()).toEqual(before);
    finish();
    expect(readStoredTranslation()).toBe('kjv');
    expect(prefs.result.current.verseStart).toBe(false);
  });

  it('starts empty again for the next guest', () => {
    begin();
    act(() => arriveOnTrail(zephaniah));
    finish();
    begin();
    expect(readPlaceTrail().links).toEqual([]);
  });

  it('tells the screens', () => {
    const { result } = renderHook(() => useGuestVisit());
    expect(result.current).toBe(false);
    begin();
    expect(result.current).toBe(true);
    finish();
    expect(result.current).toBe(false);
  });
});
