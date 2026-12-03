import { fireEvent, render, screen, within } from '@testing-library/react';

import { SeriesChoiceTiles, seriesTilePaint } from '@/components/series/SeriesChoiceTiles';
import { contrastRatio, tintedSurface } from '@/utils/color';

import type { Series } from '@/models/models';

const series = (id: string, patch: Partial<Series>): Series => ({
  id, userId: 'owner', title: id, theme: '', bookOrTopic: '', sermonIds: [], items: [], status: 'draft', createdAt: 'now', updatedAt: 'now', ...patch,
});
const sermon = (refId: string) => ({ id: `sermon-${refId}`, type: 'sermon' as const, refId, position: 1 });
const group = (refId: string) => ({ id: `group-${refId}`, type: 'group' as const, refId, position: 1 });

const rows = [
  series('christmas', { title: 'Рождество', color: '#FEFB41', status: 'completed', items: [sermon('a'), sermon('b'), group('g')] }),
  series('pastoral', { title: 'Пасторская', color: '#26DE81' }),
  series('untitled', { title: '', theme: 'Grace', color: undefined, items: [sermon('c')] }),
];
const draw = (selectedId: string, onSelect = jest.fn()) =>
  render(<SeriesChoiceTiles series={rows} selectedId={selectedId} onSelect={onSelect} />);

describe('SeriesChoiceTiles', () => {
  it('names each choice by its series alone and describes what the series holds', () => {
    draw('');
    const christmas = screen.getByRole('radio', { name: 'Рождество' });
    expect(christmas).toHaveAccessibleDescription(
      'workspaces.series.detail.sermonCount · workspaces.series.detail.groupCount · workspaces.series.picker.completed');
    expect(screen.getByRole('radio', { name: 'Пасторская' })).toHaveAccessibleDescription('workspaces.series.picker.empty');
    // A series saved without a title is found by its theme, as in the list it replaced.
    expect(screen.getByRole('radio', { name: 'Grace' })).toHaveAccessibleDescription('workspaces.series.detail.sermonCount');
  });

  it('puts «Без серии» first, checked when the member is in no series', () => {
    draw('');
    const radios = screen.getAllByRole('radio');
    expect(radios[0]).toHaveAccessibleName('addSermon.noSeriesOption');
    expect(radios[0]).toBeChecked();
    expect(screen.queryByTestId('selected-series-tile')).not.toBeInTheDocument();
  });

  it('marks the chosen series in its own colour, its fill stronger than the others', () => {
    draw('christmas');
    const christmas = screen.getByRole('radio', { name: 'Рождество' });
    expect(christmas).toBeChecked();
    const tile = christmas.nextElementSibling as HTMLElement, label = christmas.parentElement!;
    const yellow = seriesTilePaint({ color: '#FEFB41' });
    expect(tile).toHaveClass('border-[color:var(--tile-line)]', 'bg-[color:var(--tile-fill)]');
    expect(label.style.getPropertyValue('--tile-fill')).toBe(yellow.light.selected);
    expect(label.style.getPropertyValue('--tile-fill-dark')).toBe(yellow.dark.selected);
    expect(label.style.getPropertyValue('--tile-line')).toBe(yellow.lineLight);
    expect(within(tile).getByTestId('selected-series-tile')).toBeInTheDocument();
    const pastoral = screen.getByRole('radio', { name: 'Пасторская' });
    expect(pastoral.nextElementSibling).toHaveClass('border-transparent');
    expect(pastoral.parentElement!.style.getPropertyValue('--tile-fill')).toBe(seriesTilePaint({ color: '#26DE81' }).light.resting);
  });

  it('reports the series pressed, and an empty id for «Без серии»', () => {
    const onSelect = jest.fn();
    draw('christmas', onSelect);
    fireEvent.click(screen.getByRole('radio', { name: 'Пасторская' }));
    expect(onSelect).toHaveBeenLastCalledWith('pastoral');
    fireEvent.click(screen.getByRole('radio', { name: 'addSermon.noSeriesOption' }));
    expect(onSelect).toHaveBeenLastCalledWith('');
  });
});

describe('seriesTilePaint', () => {
  // The owner's series colours (production, 2026-12-02).
  const OWNER_COLOURS = ['#fefb41', '#F59E0B', '#6B7280', '#8B5CF6', '#26DE81', '#D63031', '#10B981', '#A3CB38', '#EF4444'];

  it.each(OWNER_COLOURS)('%s: the selected mark stands 3:1 on the very fill it is drawn on, in both themes, and the check reads on it', color => {
    const paint = seriesTilePaint({ color });
    expect(paint.light.selected).toBe(tintedSurface('#ffffff', color, 0.2));
    expect(paint.dark.selected).toBe(tintedSurface('#1f2937', color, 0.2));
    expect(contrastRatio(paint.lineLight, paint.light.selected)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(paint.lineDark, paint.dark.selected)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(paint.checkLight, paint.lineLight)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(paint.checkDark, paint.lineDark)).toBeGreaterThanOrEqual(3);
  });

  // A swatch as dark as the dark tile (the palette's #2F3542, or #1f2937 itself) is edged there, not lost (Codex, 2026-12-02).
  it.each(['#2F3542', '#1f2937'])('%s keeps a visible swatch on the dark tile', color => {
    expect(seriesTilePaint({ color }).edgeDark).toBe('inset 0 0 0 1px rgba(255, 255, 255, 0.35)');
  });

  // A hex typed without its `#` reads as a colour but CSS draws no `background-color: FF0000` (Codex, 2026-12-02).
  it('a hex typed without its # is drawn as #rrggbb, swatch and fill alike', () => {
    const paint = seriesTilePaint({ color: 'FF0000' });
    expect(paint.swatch).toBe('#ff0000');
    expect(paint.light.selected).toBe(tintedSurface('#ffffff', '#ff0000', 0.2));
    render(<SeriesChoiceTiles series={[series('red', { title: 'Red', color: 'FF0000' })]} selectedId="" onSelect={jest.fn()} />);
    expect(screen.getByTestId('series-tile-swatch').style.backgroundColor).toBe('rgb(255, 0, 0)');
  });

  it('shows keyboard focus in a forced-colours mode too: a transparent outline that mode paints, beside the ring', () => {
    render(<SeriesChoiceTiles series={rows} selectedId="" onSelect={jest.fn()} />);
    for (const radio of screen.getAllByRole('radio')) expect(radio.nextElementSibling).toHaveClass('peer-focus-visible:outline-none', 'peer-focus-visible:ring-2');
  });

  it('a colour typed by hand that is no hex keeps its swatch, edged, and tints and marks its tile in the app blue', () => {
    const paint = seriesTilePaint({ color: 'transparent' });
    expect(paint.swatch).toBe('transparent');
    expect(paint.edgeLight).toBeDefined();
    expect(paint.edgeDark).toBeDefined();
    expect(paint.light.selected).toBe(tintedSurface('#ffffff', '#2563EB', 0.2));
    expect(contrastRatio(paint.lineLight, paint.light.selected)).toBeGreaterThanOrEqual(3);
  });
});
