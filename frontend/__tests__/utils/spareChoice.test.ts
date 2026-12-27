import { spareChoice } from '@/utils/spareChoice';

type Choice = { side: string; ratio: number };
const FALLBACK: Choice = { side: 'right', ratio: 0.5 };
const KEY = 'test:beside';
/** A page of its own: the module's memory begins anew, storage is what the browser kept. */
const page = () => spareChoice<Choice>({ key: KEY, fallback: FALLBACK, parse: (raw) => ({ ...FALLBACK, ...JSON.parse(raw ?? '{}') as Choice }) });
const forgetCookie = () => { document.cookie = 'test-beside=; path=/; max-age=0'; };

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  forgetCookie();
});
afterEach(() => jest.useRealTimers());

const choose = (change: Partial<Choice>) => {
  page().save(change);
  jest.advanceTimersByTime(1000);
};

it('is found after a reload that lost localStorage', () => {
  choose({ side: 'left' });
  localStorage.clear();
  forgetCookie();
  expect(page().read()).toMatchObject({ side: 'left' });
});

it('is found in a new tab after localStorage was lost', () => {
  choose({ side: 'left', ratio: 0.7 });
  localStorage.clear();
  sessionStorage.clear();
  expect(page().read()).toMatchObject({ side: 'left', ratio: 0.7 });
});

it('is the latest one: an older copy of this tab does not undo what another tab chose', () => {
  choose({ side: 'left' });
  const older = sessionStorage.getItem(KEY) as string;
  jest.advanceTimersByTime(1000);
  choose({ side: 'right', ratio: 0.3 });
  sessionStorage.setItem(KEY, older);
  expect(page().read()).toMatchObject({ side: 'right', ratio: 0.3 });
});

it('copies at its first read a choice made before there were copies', () => {
  localStorage.setItem(KEY, JSON.stringify({ side: 'left', ratio: 0.6, __savedAt: 5 }));
  expect(page().read()).toMatchObject({ side: 'left' });
  jest.advanceTimersByTime(1000);
  localStorage.clear();
  expect(page().read()).toMatchObject({ side: 'left', ratio: 0.6 });
});

it('is the default where nothing was chosen, and a broken copy changes nothing', () => {
  sessionStorage.setItem(KEY, '{broken');
  document.cookie = 'test-beside=%E0%A4%A; path=/';
  expect(page().read()).toEqual(FALLBACK);
});
