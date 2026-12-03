'use client';

import { CheckIcon } from '@heroicons/react/20/solid';
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { useId, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';

import { FORM_INPUT_CLASS } from '@/components/ui/FormField';
import { edgeAgainst, getContrastColor, markAgainst, normalizedHex, tintedSurface } from '@/utils/color';
import { SERIES_FALLBACK_COLOR, seriesColor } from '@/utils/seriesDocument';
import { useTranslation } from '@locales/useTranslation';

import type { Series } from '@/models/models';
import type { TFunction } from 'i18next';

const NAME = 'target-series';
// The ring is a box-shadow, which a forced-colours mode (Windows high contrast) drops; the transparent outline of
// `outline-none` (2px solid transparent) is what that mode paints in its own colour instead.
const FOCUS = 'peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 dark:peer-focus-visible:ring-offset-gray-900';
// The surface a tile is tinted from in each theme (white; gray-800 in dark).
const TILE_LIGHT = '#ffffff', TILE_DARK = '#1f2937';
const SELECTED_TINT = 0.2, RESTING_TINT = 0.1;

interface ChoiceProps {
  series: readonly Series[];
  selectedId: string;
  /** The radio moved here — by a press, an arrow key or a screen reader alike. */
  onSelect: (seriesId: string) => void;
  /**
   * A tile pressed with a finger or a mouse, or Enter on its radio: the person chose it, not walked past it. Arrow keys
   * walk a radio group and select as they go, so a window that closed on every selection would close on the first
   * arrow; Enter and the window's own button finish a choice made by keyboard (the picker over the sermon form).
   */
  onChoose?: (seriesId: string) => void;
}

/**
 * The series to choose among as tiles in their own colours (the owner chose this look on the board «Выбор серии»,
 * 2026-12-02): «Без серии» across the top as the way out, then one tile per series — its colour, its name and
 * what it holds. Two columns on a phone, three where the window stands in the middle of a wider screen.
 */
export function SeriesChoiceTiles({ series, selectedId, onSelect, onChoose }: ChoiceProps) {
  const { t } = useTranslation();
  const none = !selectedId;
  // «Без серии» across the top as the way out, then the tiles — scrolling with the window as one page, nothing pinned
  // (the owner's board; a pinned block hid every tile on a short screen, Codex 2026-12-02).
  return <div className="space-y-2">
    <label className="block" onClick={pressed('', onChoose)}>
      <input type="radio" name={NAME} checked={none} onChange={() => onSelect('')} onKeyDown={entered('', onChoose)} className="peer sr-only" />
      <span className={`flex min-h-12 cursor-pointer items-center gap-2.5 rounded-xl border-[1.5px] border-dashed bg-white px-3.5 text-sm text-gray-700 transition peer-disabled:cursor-default peer-disabled:opacity-50 dark:bg-gray-800 dark:text-gray-200 ${FOCUS} ${none ? 'border-gray-700 dark:border-gray-300' : 'border-gray-300 hover:border-gray-400 dark:border-gray-600 dark:hover:border-gray-500'}`}>
        <span className="min-w-0 flex-1 break-words">{t('addSermon.noSeriesOption')}</span>
        {none && <CheckIcon aria-hidden="true" className="h-5 w-5 shrink-0" />}
      </span>
    </label>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {series.map(row => <SeriesTile key={row.id} series={row} checked={row.id === selectedId} onSelect={onSelect} onChoose={onChoose} />)}
    </div>
  </div>;
}

/**
 * A press on the tile itself, not the click a radio receives from the keyboard: a label forwards a press to its radio
 * as a second click aimed at the radio, and Space and the arrow keys click the radio alone — those are the ones let by.
 */
const pressed = (seriesId: string, onChoose?: (seriesId: string) => void) => onChoose && ((event: MouseEvent<HTMLLabelElement>) => {
  if (!(event.target instanceof HTMLInputElement)) onChoose(seriesId);
});
const entered = (seriesId: string, onChoose?: (seriesId: string) => void) => onChoose && ((event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  onChoose(seriesId);
});

/** Enter in a filter must not submit the surrounding membership form. */
export function preventSearchSubmit(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
}

/** The series a search shows: by title, theme or book, whatever the case. */
export const seriesMatching = (series: readonly Series[], query: string) => {
  const needle = query.toLocaleLowerCase();
  return series.filter(row => [row.title, row.theme, row.bookOrTopic].join(' ').toLocaleLowerCase().includes(needle));
};

/**
 * The search over the series and their tiles: the same in the window of a sermon or group and in the sermon form's
 * picker. The search is the caller's, who may need to know what it hides (the picker's «Выбрать»).
 */
export function SeriesChoices({ query, onQueryChange, series, ...choice }: ChoiceProps & { query: string; onQueryChange: (query: string) => void }) {
  const { t } = useTranslation();
  return <div className="space-y-3">
    <div className="relative">
      <MagnifyingGlassIcon aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
      <input aria-label={t('common.search')} placeholder={t('common.search')} value={query} onChange={event => onQueryChange(event.target.value)}
        onKeyDown={preventSearchSubmit} className={`${FORM_INPUT_CLASS} pl-11`} />
    </div>
    {/* «Без серии» stays first whatever the search: it is the way out of every series. */}
    <SeriesChoiceTiles {...choice} series={seriesMatching(series, query)} />
  </div>;
}

/**
 * How one series' colour is drawn on its tile, in both themes. The swatch is the colour as the person saved it, edged
 * where it would melt into the tile; the fill and the selected mark need a real hex, so a colour typed as anything
 * else (`transparent`, `red`) tints and marks its tile in the app's blue rather than not at all. The fill is opaque —
 * the very colour the mark is measured against — and the mark (the border and the round check) stands 3:1 on the
 * selected fill in each theme; the check inside it is black or white, whichever reads on it.
 */
export function seriesTilePaint(series: Pick<Series, 'color'>) {
  const { swatch, accent } = seriesSwatch(series);
  const fills = (tile: string) => ({ resting: tintedSurface(tile, accent, RESTING_TINT)!, selected: tintedSurface(tile, accent, SELECTED_TINT)! });
  const light = fills(TILE_LIGHT), dark = fills(TILE_DARK);
  const lineLight = markAgainst(accent, light.selected)!, lineDark = markAgainst(accent, dark.selected)!;
  // The selected fill lies nearer the colour than the resting one, so an edge needed anywhere is needed there.
  return { swatch, light, dark, edgeLight: edgeAgainst(swatch, light.selected), edgeDark: edgeAgainst(swatch, dark.selected),
    lineLight, lineDark, checkLight: getContrastColor(lineLight), checkDark: getContrastColor(lineDark) };
}

/**
 * A series' own colour as its swatch draws it, and the colour its tile is tinted and marked in. A hex typed without its
 * `#` (`FF0000`) is a colour to us but no `background-color` to CSS: it is drawn as `#ff0000`; a colour that is no hex
 * (`transparent`, `red`) keeps its swatch and lends the app's blue to everything measured against it.
 */
export function seriesSwatch(series: Pick<Series, 'color'>) {
  const saved = seriesColor(series), hex = normalizedHex(saved);
  return { swatch: hex ?? saved, accent: hex ?? SERIES_FALLBACK_COLOR };
}

function SeriesTile({ series, checked, onSelect, onChoose }: {
  series: Series; checked: boolean; onSelect: (seriesId: string) => void; onChoose?: (seriesId: string) => void;
}) {
  const { t } = useTranslation(), id = useId();
  const paint = seriesTilePaint(series);
  const title = series.title || series.theme || t('common.unknown');
  // Each theme reads its own colours: `dark:` reaches a class, not an inline style, so the colours travel as variables.
  const colours = {
    '--tile-fill': checked ? paint.light.selected : paint.light.resting, '--tile-fill-dark': checked ? paint.dark.selected : paint.dark.resting,
    '--tile-line': paint.lineLight, '--tile-line-dark': paint.lineDark, '--tile-check': paint.checkLight, '--tile-check-dark': paint.checkDark,
    '--swatch-edge': paint.edgeLight ?? 'none', '--swatch-edge-dark': paint.edgeDark ?? 'none',
  } as CSSProperties;
  // The radio is named by the series alone; what it holds is its description, read after the name.
  return <label className="relative block" style={colours} onClick={pressed(series.id, onChoose)}>
    <input type="radio" name={NAME} checked={checked} onChange={() => onSelect(series.id)} onKeyDown={entered(series.id, onChoose)}
      aria-labelledby={`${id}-title`} aria-describedby={`${id}-meta`} className="peer sr-only" />
    <span data-testid="series-tile"
      className={`relative flex h-full min-h-[92px] cursor-pointer flex-col items-start gap-1.5 rounded-xl border-2 bg-[color:var(--tile-fill)] p-3 transition peer-disabled:cursor-default peer-disabled:opacity-50 dark:bg-[color:var(--tile-fill-dark)] ${FOCUS} ${checked ? 'border-[color:var(--tile-line)] dark:border-[color:var(--tile-line-dark)]' : 'border-transparent hover:border-gray-300 dark:hover:border-gray-600'}`}>
      <span aria-hidden="true" data-testid="series-tile-swatch" style={{ backgroundColor: paint.swatch }}
        className="h-[22px] w-[22px] shrink-0 rounded-[7px] [box-shadow:var(--swatch-edge)] dark:[box-shadow:var(--swatch-edge-dark)]" />
      <span id={`${id}-title`} className="min-w-0 max-w-full hyphens-auto break-words text-sm font-bold leading-tight text-gray-900 dark:text-gray-100">{title}</span>
      <span id={`${id}-meta`} className="text-xs text-gray-600 dark:text-gray-300">{seriesSummary(series, t)}</span>
      {checked && <span aria-hidden="true" data-testid="selected-series-tile"
        className="absolute right-2.5 top-2.5 flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[color:var(--tile-line)] text-[color:var(--tile-check)] dark:bg-[color:var(--tile-line-dark)] dark:text-[color:var(--tile-check-dark)]">
        <CheckIcon className="h-3.5 w-3.5" />
      </span>}
    </span>
  </label>;
}

/** What a series holds, in the words of its card: «4 проповеди», «2 проповеди · 1 группа», «пока пусто», and «завершена» when it is. */
export function seriesSummary(series: Pick<Series, 'items' | 'status'>, t: TFunction): string {
  const items = series.items ?? [];
  const sermons = items.filter(item => item.type === 'sermon').length, groups = items.filter(item => item.type === 'group').length;
  const parts = [
    ...(sermons ? [t('workspaces.series.detail.sermonCount', { count: sermons })] : []),
    ...(groups ? [t('workspaces.series.detail.groupCount', { count: groups })] : []),
  ];
  if (!parts.length) parts.push(t('workspaces.series.picker.empty'));
  if (series.status === 'completed') parts.push(t('workspaces.series.picker.completed'));
  return parts.join(' · ');
}
