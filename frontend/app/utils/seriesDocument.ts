import { deriveSermonIdsFromItems, inferSeriesKind, normalizeSeriesItems } from './seriesItems';
import { compareById, timeOrZero } from './sortHelpers';

import type { Series } from '@/models/models';

/** The app's blue: the colour of a series saved without one. */
export const SERIES_FALLBACK_COLOR = '#2563EB';
/** A series saved without a colour wears the app's blue wherever its colour is drawn. */
export const seriesColor = (series: Pick<Series, 'color'>): string => series.color || SERIES_FALLBACK_COLOR;

/** Pure presentation shape shared by legacy reads and the engine's projections. */
export function hydrateSeries(series: Series): Series {
  const items = normalizeSeriesItems(series.items, series.sermonIds || []);
  return { ...series, items, sermonIds: deriveSermonIdsFromItems(items), seriesKind: series.seriesKind || inferSeriesKind(items) };
}

export function sortSeries(list: Series[]): Series[] {
  return [...list].sort((a, b) => {
    const byDate = timeOrZero(b.startDate) - timeOrZero(a.startDate);
    if (byDate !== 0) return byDate;
    const byTitle = (a.title || '').localeCompare(b.title || '');
    return byTitle || compareById(a, b);
  });
}
