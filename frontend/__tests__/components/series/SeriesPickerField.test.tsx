import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';

import { SERIES_PICKER_LAYER, SeriesPickerField } from '@/components/series/SeriesPickerField';
import FormDialog from '@/components/ui/FormDialog';

import type { Series } from '@/models/models';

const series = (id: string, patch: Partial<Series>): Series => ({
  id, userId: 'owner', title: id, theme: '', bookOrTopic: '', sermonIds: [], items: [], status: 'draft', createdAt: 'now', updatedAt: 'now', ...patch,
});
const rows = [series('christmas', { title: 'Рождество', color: '#FEFB41' }), series('pastoral', { title: 'Пасторская', color: '#26DE81' })];
const PICKER = 'workspaces.series.actions.selectSeries';

/** The field inside a form of its own, as the sermon form holds it; `onSubmit` stands for that form's Save. */
function Form({ initial = '', onPick = jest.fn(), onSubmit = jest.fn(), disabled = false, options = rows }: {
  initial?: string; onPick?: jest.Mock; onSubmit?: jest.Mock; disabled?: boolean; options?: Series[];
}) {
  const [selectedId, setSelectedId] = useState(initial);
  return <form onSubmit={event => { event.preventDefault(); onSubmit(); }}>
    <label id="series-label" htmlFor="series">addSermon.seriesLabel</label>
    <SeriesPickerField id="series" labelId="series-label" series={options} selectedId={selectedId} disabled={disabled}
      onChange={id => { onPick(id); setSelectedId(id); }} />
  </form>;
}
const field = () => screen.getByLabelText('addSermon.seriesLabel');
const openPicker = () => { fireEvent.click(field()); return screen.getByRole('dialog', { name: PICKER }); };

describe('SeriesPickerField', () => {
  it('names the series chosen beside its colour, and «Без серии» when there is none', () => {
    const { unmount } = render(<Form initial="christmas" />);
    expect(field()).toHaveAccessibleName('addSermon.seriesLabel Рождество');
    expect(screen.getByTestId('series-field-swatch').style.backgroundColor).toBe('rgb(254, 251, 65)');
    unmount();
    render(<Form />);
    expect(field()).toHaveAccessibleName('addSermon.seriesLabel addSermon.noSeriesOption');
    expect(screen.queryByTestId('series-field-swatch')).not.toBeInTheDocument();
  });

  it('says a chosen series it does not hold as unknown, never as «Без серии»', () => {
    render(<Form initial="gone" />);
    expect(field()).toHaveAccessibleName('addSermon.seriesLabel common.unknown');
  });

  it('opens the tiles in a window over the form, the series chosen checked', () => {
    render(<Form initial="pastoral" />);
    const picker = openPicker();
    expect(field()).toHaveAttribute('aria-haspopup', 'dialog');
    expect(within(picker).getByRole('radio', { name: 'Пасторская' })).toBeChecked();
    // Above the sermon form, also where that form stands over a passage's analysis (z-[130]).
    expect(picker.parentElement).toHaveClass(SERIES_PICKER_LAYER);
    // No form of its own: React would carry its submit through the portal to the sermon form and save the sermon.
    expect(picker.querySelector('form')).toBeNull();
  });

  it('a tile pressed chooses it and closes the window', () => {
    const onPick = jest.fn(), onSubmit = jest.fn();
    render(<Form onPick={onPick} onSubmit={onSubmit} />);
    fireEvent.click(within(openPicker()).getByText('Рождество'));
    expect(onPick).toHaveBeenCalledWith('christmas');
    expect(screen.queryByRole('dialog', { name: PICKER })).not.toBeInTheDocument();
    expect(field()).toHaveAccessibleName('addSermon.seriesLabel Рождество');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('«Без серии» pressed takes the series away', () => {
    const onPick = jest.fn();
    render(<Form initial="christmas" onPick={onPick} />);
    fireEvent.click(within(openPicker()).getByText('addSermon.noSeriesOption'));
    expect(onPick).toHaveBeenCalledWith('');
    expect(field()).toHaveAccessibleName('addSermon.seriesLabel addSermon.noSeriesOption');
  });

  it('the series already chosen pressed closes the window and changes nothing', () => {
    const onPick = jest.fn();
    render(<Form initial="christmas" onPick={onPick} />);
    fireEvent.click(within(openPicker()).getByText('Рождество'));
    expect(screen.queryByRole('dialog', { name: PICKER })).not.toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('the keyboard walks the tiles without closing; Enter chooses the one it stands on', () => {
    const onPick = jest.fn(), onSubmit = jest.fn();
    render(<Form onPick={onPick} onSubmit={onSubmit} />);
    const picker = openPicker();
    // Arrow keys and Space click the radio itself.
    fireEvent.click(within(picker).getByRole('radio', { name: 'Пасторская' }));
    expect(within(picker).getByRole('radio', { name: 'Пасторская' })).toBeChecked();
    expect(screen.getByRole('dialog', { name: PICKER })).toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.keyDown(within(picker).getByRole('radio', { name: 'Пасторская' }), { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith('pastoral');
    expect(screen.queryByRole('dialog', { name: PICKER })).not.toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('«Выбрать» finishes a choice made by keyboard or a screen reader', () => {
    const onPick = jest.fn();
    render(<Form onPick={onPick} />);
    const picker = openPicker();
    fireEvent.click(within(picker).getByRole('radio', { name: 'Рождество' }));
    fireEvent.click(within(picker).getByRole('button', { name: 'workspaces.series.picker.choose' }));
    expect(onPick).toHaveBeenCalledWith('christmas');
    expect(screen.queryByRole('dialog', { name: PICKER })).not.toBeInTheDocument();
  });

  it.each([
    ['«Отмена»', (picker: HTMLElement) => fireEvent.click(within(picker).getByRole('button', { name: 'common.cancel' }))],
    ['✕', (picker: HTMLElement) => fireEvent.click(within(picker).getByRole('button', { name: 'common.close' }))],
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
    ['a press beside the window', (picker: HTMLElement) => fireEvent.click(picker.parentElement!)],
  ])('%s leaves the field as it was, a tile walked to by keyboard forgotten', (_, leave) => {
    const onPick = jest.fn();
    render(<Form initial="christmas" onPick={onPick} />);
    const picker = openPicker();
    fireEvent.click(within(picker).getByRole('radio', { name: 'Пасторская' }));
    leave(picker);
    expect(screen.queryByRole('dialog', { name: PICKER })).not.toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
    expect(field()).toHaveAccessibleName('addSermon.seriesLabel Рождество');
  });

  it('cannot be opened while the form is locked, and a field locked while open closes its window', () => {
    const { rerender } = render(<Form />);
    openPicker();
    rerender(<Form disabled />);
    expect(screen.queryByRole('dialog', { name: PICKER })).not.toBeInTheDocument();
    expect(field()).toBeDisabled();
    rerender(<Form />);
    // Unlocked again, the window does not come back by itself.
    expect(screen.queryByRole('dialog', { name: PICKER })).not.toBeInTheDocument();
  });

  // A tile walked to by keyboard, then hidden by the search, is no choice the person can see (Codex, 2026-12-02).
  it('«Выбрать» waits while the tile walked to is hidden by the search, and finishes it once it shows again', () => {
    const onPick = jest.fn();
    render(<Form initial="christmas" onPick={onPick} />);
    const picker = openPicker();
    const choose = within(picker).getByRole('button', { name: 'workspaces.series.picker.choose' });
    fireEvent.click(within(picker).getByRole('radio', { name: 'Пасторская' }));
    const search = within(picker).getByRole('textbox', { name: 'common.search' });
    fireEvent.change(search, { target: { value: 'Рожд' } });
    expect(within(picker).getByRole('radio', { name: 'Рождество' })).not.toBeChecked();
    expect(choose).toBeDisabled();
    fireEvent.change(search, { target: { value: '' } });
    expect(choose).toBeEnabled();
    fireEvent.click(choose);
    expect(onPick).toHaveBeenCalledWith('pastoral');
  });

  it('a series chosen that is gone from the catalog is not offered back by «Выбрать»', () => {
    render(<Form initial="gone" />);
    expect(within(openPicker()).getByRole('button', { name: 'workspaces.series.picker.choose' })).toBeDisabled();
  });

  // Safari does not focus a button it presses: the window would remember the form and hand the keyboard back there.
  it('gives the keyboard back to the field when the window closes, though the press did not focus it', () => {
    render(<Form />);
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(field());
    expect(field()).not.toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: PICKER })).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  // The form under the picker went read-only (its sermon deleted elsewhere): the keyboard stays in that form (Codex, 2026-12-02).
  it('a field locked while open leaves the keyboard in the form window under it', () => {
    const Window = ({ disabled }: { disabled: boolean }) => <FormDialog title="form" onClose={jest.fn()} footer={<span />}>
      <Form disabled={disabled} />
    </FormDialog>;
    const { rerender } = render(<Window disabled={false} />);
    openPicker();
    rerender(<Window disabled />);
    expect(screen.queryByRole('dialog', { name: PICKER })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'form' })).toContainElement(document.activeElement as HTMLElement);
  });

  it('searches the series by name in the window', () => {
    render(<Form />);
    const picker = openPicker();
    fireEvent.change(within(picker).getByRole('textbox', { name: 'common.search' }), { target: { value: 'паст' } });
    expect(within(picker).queryByRole('radio', { name: 'Рождество' })).not.toBeInTheDocument();
    expect(within(picker).getByRole('radio', { name: 'Пасторская' })).toBeInTheDocument();
    expect(within(picker).getByRole('radio', { name: 'addSermon.noSeriesOption' })).toBeInTheDocument();
  });
});
