import { fireEvent, screen, waitFor, within } from '@testing-library/react';

/**
 * The sermon form's series field (`SeriesPickerField`): a button named by its label and the series it shows, whose tiles
 * open in a window over the form, where a tile pressed chooses and closes.
 */
export const SERIES_LABEL = 'addSermon.seriesLabel';

export const findSeriesField = () => screen.findByLabelText(SERIES_LABEL);

/** What the field says it holds — a series' title, or «Без серии» as `addSermon.noSeriesOption`. */
export const expectShownSeries = (field: HTMLElement, title: string) => expect(field).toHaveAccessibleName(`${SERIES_LABEL} ${title}`);

/** Opens the window over the form and presses the tile of that title (`addSermon.noSeriesOption` for none). */
export async function chooseSeries(title: string) {
  const field = await findSeriesField();
  await waitFor(() => expect(field).toBeEnabled());
  fireEvent.click(field);
  const picker = await screen.findByRole('dialog', { name: 'workspaces.series.actions.selectSeries' });
  fireEvent.click(within(picker).getByText(title));
}
