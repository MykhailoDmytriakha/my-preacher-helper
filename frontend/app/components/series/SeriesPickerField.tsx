'use client';

import { ChevronUpDownIcon } from '@heroicons/react/20/solid';
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';

import { FIELD_INPUT } from '@/components/ui/formCardClasses';
import FormDialog, { FormButton } from '@/components/ui/FormDialog';
import { edgeAgainst } from '@/utils/color';
import { useTranslation } from '@locales/useTranslation';

import { SeriesChoices, seriesMatching, seriesSwatch } from './SeriesChoiceTiles';

import type { Series } from '@/models/models';

/**
 * Over the sermon form, which stands at z-[110] — or at z-[130] when it opens over a passage's analysis — so that the
 * picker is the topmost window for Escape, Back and Tab (`.howto/open-a-modal.md`, the layers in use).
 */
export const SERIES_PICKER_LAYER = 'z-[140]';
// The field's surface in each theme (`FIELD_INPUT`: white; gray-700 in dark), which a swatch is edged against.
const FIELD_LIGHT = '#ffffff', FIELD_DARK = '#374151';

/**
 * The series of a sermon in its form: a field that names the series chosen, in its colour, and opens the tiles in a
 * window over the form (the owner, 2026-12-02: «Как модальное окно поверх»). The choice is the form's to save — the
 * window only changes the field.
 */
export function SeriesPickerField({ id, labelId, series, selectedId, disabled, onChange }: {
  id: string; labelId: string; series: readonly Series[]; selectedId: string; disabled?: boolean; onChange: (seriesId: string) => void;
}) {
  const { t } = useTranslation(), valueId = useId(), fieldRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // A field turned off while its window is open (the form went read-only) closes the window: nothing to choose for. After
  // the field's own commit, not in it: closing in the same commit hands the focus to the button just before it turns
  // disabled, and the browser drops it to the page; a disabled field lets the shared layer pick the form (Codex, 2026-12-02).
  useLayoutEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const chosen = selectedId ? series.find(row => row.id === selectedId) : undefined;
  // A series chosen that is not among those loaded is said as unknown, never as «Без серии».
  const name = !selectedId ? t('addSermon.noSeriesOption') : chosen?.title || chosen?.theme || t('common.unknown');
  return <>
    <button ref={fieldRef} type="button" id={id} aria-haspopup="dialog" aria-labelledby={`${labelId} ${valueId}`} disabled={disabled}
      onClick={() => setOpen(true)} className={`${FIELD_INPUT} flex items-center gap-3 text-left disabled:cursor-not-allowed`}>
      {chosen ? <FieldSwatch series={chosen} />
        : <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded-md border-[1.5px] border-dashed border-gray-400 dark:border-gray-500" />}
      <span id={valueId} className="min-w-0 flex-1 break-words">{name}</span>
      <ChevronUpDownIcon aria-hidden="true" className="h-5 w-5 shrink-0 text-gray-400" />
    </button>
    {/* Back to the field by name: Safari does not focus a button pressed, so the window would remember the form instead. */}
    {open && <SeriesPickerDialog series={series} selectedId={selectedId} onPick={onChange} onClose={() => setOpen(false)} returnFocusTo={fieldRef} />}
  </>;
}

function FieldSwatch({ series }: { series: Series }) {
  const { swatch } = seriesSwatch(series);
  const edges = { '--swatch-edge': edgeAgainst(swatch, FIELD_LIGHT) ?? 'none', '--swatch-edge-dark': edgeAgainst(swatch, FIELD_DARK) ?? 'none' } as CSSProperties;
  return <span aria-hidden="true" data-testid="series-field-swatch" style={{ ...edges, backgroundColor: swatch }}
    className="h-5 w-5 shrink-0 rounded-md [box-shadow:var(--swatch-edge)] dark:[box-shadow:var(--swatch-edge-dark)]" />;
}

/**
 * The tiles in a window of their own. A tile pressed chooses and closes, as the dropdown it replaced did; arrow keys
 * and a screen reader walk the tiles, and Enter or «Выбрать» finishes their choice. «Отмена», ✕, Escape and a press
 * beside the window leave the field as it was. No `<form>` here: React carries a submit through the portal to the
 * sermon form under it, and that one would save the sermon.
 */
export function SeriesPickerDialog({ series, selectedId, onPick, onClose, returnFocusTo }: {
  series: readonly Series[]; selectedId: string; onPick: (seriesId: string) => void; onClose: () => void; returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const [choice, setChoice] = useState(selectedId), [query, setQuery] = useState('');
  // «Выбрать» finishes the choice the person can see: a tile walked to and then hidden by the search (or gone from the
  // catalog) is not offered — kept, should the search be cleared (Codex, 2026-12-02). «Без серии» is never hidden.
  const visible = !choice || seriesMatching(series, query).some(row => row.id === choice);
  const choose = (seriesId: string) => {
    if (seriesId !== selectedId) onPick(seriesId);
    onClose();
  };
  return <FormDialog title={t('workspaces.series.actions.selectSeries')} size="standard" layerClassName={SERIES_PICKER_LAYER}
    dismissOnBackdrop showCloseButton onClose={onClose} returnFocusTo={returnFocusTo}
    footer={<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">
      <FormButton variant="secondary" onClick={onClose}>{t('common.cancel')}</FormButton>
      <FormButton className="min-w-[9.5rem]" disabled={!visible} onClick={() => choose(choice)}>{t('workspaces.series.picker.choose')}</FormButton>
    </div>}>
    <SeriesChoices query={query} onQueryChange={setQuery} series={series} selectedId={choice} onSelect={setChoice} onChoose={choose} />
  </FormDialog>;
}
