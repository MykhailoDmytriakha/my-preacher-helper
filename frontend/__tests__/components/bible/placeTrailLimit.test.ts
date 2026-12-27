import { arriveOnTrail, readPlaceTrail, resetPlaceTrailForTests, saveTrailPrefs } from '@/components/bible/placeTrailStore';
import { connectAccount, resetAccountChoicesForTests, setAccountReading } from '@/utils/accountChoice';

const place = (number: number) => ({ book: 'Psalms', chapter: number, verse: 1, bible: 'rst' as const });
const chapters = () => readPlaceTrail().links.map((link) => link.chapter);
/** The page opened again: only what the device kept. */
const reload = () => resetPlaceTrailForTests();

beforeEach(() => {
  window.localStorage.clear();
  resetPlaceTrailForTests();
  resetAccountChoicesForTests();
});

it.each([99, 100, 101])('with %i places visited keeps the hundred newest, over a reload too', (visited) => {
  saveTrailPrefs({ history: 100 }, 'settings');
  for (let number = 1; number <= visited; number += 1) arriveOnTrail(place(number));
  reload();
  arriveOnTrail(place(visited + 1));
  reload();
  expect(chapters()).toHaveLength(Math.min(100, visited + 1));
  expect(chapters().at(-1)).toBe(visited + 1);
  expect(chapters()[0]).toBe(Math.max(1, visited + 2 - 100));
});

it('fewer places chosen, then a hundred again: the newest thirty stay and the list grows from them', () => {
  saveTrailPrefs({ history: 100 }, 'settings');
  for (let number = 1; number <= 100; number += 1) arriveOnTrail(place(number));
  saveTrailPrefs({ history: 30 }, 'settings');
  saveTrailPrefs({ history: 100 }, 'settings');
  arriveOnTrail(place(101));
  expect(chapters()).toHaveLength(31);
  expect(chapters()[0]).toBe(71);
});

it('is not cut to the default before the account has said how many places to keep', () => {
  saveTrailPrefs({ history: 100 }, 'settings');
  for (let number = 1; number <= 100; number += 1) arriveOnTrail(place(number));
  window.localStorage.removeItem('bible:place-trail-prefs');
  reload();
  const leave = connectAccount('owner');
  try {
    arriveOnTrail(place(101));
    expect(chapters()).toHaveLength(101);
    setAccountReading({ trail: { history: 100, recent: 7, shown: false, verseStart: false } }, true);
    arriveOnTrail(place(102));
    expect(chapters()).toHaveLength(100);
    expect(chapters().at(-1)).toBe(102);
  } finally {
    leave();
  }
});
