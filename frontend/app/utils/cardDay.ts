import { toDateOnlyKey } from '@utils/dateOnly';

/**
 * A calendar day as a card says it: "Sun 22.11" — the weekday tells which service. Stored with a time, it is its day. The
 * sermon's card and the group's card name their day so (`SermonCard`, `GroupCard`).
 */
export function shortDay(value: string, locale: string): string {
  const ymd = toDateOnlyKey(value) ?? value;
  const [year, month, day] = ymd.split('-').map(Number);
  if (!year || !month || !day) return ymd;
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(year, month - 1, day));
  return `${weekday} ${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}`;
}
