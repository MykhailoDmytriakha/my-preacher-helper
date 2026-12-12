import { preachedSermonsByMonth } from '@/components/calendar/calendarAnalytics';

import type { Sermon } from '@/models/models';

const church = { id: 'c', name: 'Church' };
const sermon = (id: string, days: Array<[string, 'preached' | 'planned' | undefined]>, extra: Partial<Sermon> = {}): Sermon => ({
  id, title: id, verse: '', date: '2025-01-01', thoughts: [], userId: 'u',
  preachDates: days.map(([date, status], i) => ({ id: `${id}-${i}`, date, ...(status ? { status } : {}), church, createdAt: '2025-01-01T00:00:00Z' })),
  ...extra,
} as Sermon);

describe('the sermon list\'s «Preached» by month — the calendar\'s rule', () => {
  it('puts the latest month first and the latest day first inside it', () => {
    const { months } = preachedSermonsByMonth([
      sermon('early-nov', [['2026-11-02', 'preached']]),
      sermon('dec', [['2026-12-06', 'preached']]),
      sermon('late-nov', [['2026-11-30', 'preached']]),
    ]);
    expect(months.map((m) => m.monthKey)).toEqual(['2026-12', '2026-11']);
    expect(months[1].entries.map((e) => e.sermon.id)).toEqual(['late-nov', 'early-nov']);
  });

  it('keeps the last and the first day of a month in their own month, a stored time included', () => {
    const { months } = preachedSermonsByMonth([
      sermon('last-of-nov', [['2026-11-30', 'preached']]),
      sermon('first-of-dec', [['2026-12-01T00:00:00.000Z', 'preached']]),
      sermon('first-of-dec-late', [['2026-12-01T23:30:00.000Z', 'preached']]),
    ]);
    expect(Object.fromEntries(months.map((m) => [m.monthKey, m.entries.map((e) => e.sermon.id).sort()]))).toEqual({
      '2026-12': ['first-of-dec', 'first-of-dec-late'],
      '2026-11': ['last-of-nov'],
    });
  });

  it('a sermon preached in two months stands in both; a planned day puts it nowhere', () => {
    const { months } = preachedSermonsByMonth([sermon('twice', [['2025-04-06', 'preached'], ['2026-04-05', 'preached'], ['2026-12-20', 'planned']])]);
    expect(months.map((m) => m.monthKey)).toEqual(['2026-04', '2025-04']);
  });

  it('an old record marked preached with no preached day is kept, not lost', () => {
    const { months, undated } = preachedSermonsByMonth([sermon('old', [], { isPreached: true }), sermon('dated', [['2026-05-10', 'preached']])]);
    expect(months.map((m) => m.monthKey)).toEqual(['2026-05']);
    expect(undated.map((s) => s.id)).toEqual(['old']);
  });

  it('a day the calendar does not have makes no month: the sermon falls to «day not set»', () => {
    const { months, undated } = preachedSermonsByMonth([sermon('feb-31', [['2026-02-31', 'preached']]), sermon('real', [['2026-02-28', 'preached']])]);
    expect(months.map((m) => [m.monthKey, m.entries.map((e) => e.sermon.id)])).toEqual([['2026-02', ['real']]]);
    expect(undated.map((s) => s.id)).toEqual(['feb-31']);
  });

  it('sermons of one day, and the undated, keep one order by title whatever the list was sorted by', () => {
    const { months, undated } = preachedSermonsByMonth([
      sermon('Б', [['2026-06-07', 'preached']]), sermon('А', [['2026-06-07', 'preached']]),
      sermon('Я', [], { isPreached: true }), sermon('В', [], { isPreached: true }),
    ]);
    expect(months[0].entries.map((e) => e.sermon.id)).toEqual(['А', 'Б']);
    expect(undated.map((s) => s.id)).toEqual(['В', 'Я']);
  });
});
