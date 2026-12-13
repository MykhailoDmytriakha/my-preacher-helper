import { act } from '@testing-library/react';

import { fireEvent, screen, type PageStand } from './keepMineWorldPage';

/** What a person reads on a page that keeps a copy of words whose row the other device deleted: the question, the dialog, the list of unsent changes. */
export function readScreen() {
  const picker = (screen.queryAllByRole('combobox').find(element => element instanceof HTMLSelectElement) ?? null) as HTMLSelectElement | null;
  const dialog = document.querySelector('[role=dialog], [role=alertdialog]');
  const preview = picker?.closest('label')?.parentElement?.querySelector('p.whitespace-pre-wrap')?.textContent ?? null;
  return {
    mine: screen.queryAllByLabelText('dataSync.yourVersion').map(element => element.textContent),
    saved: screen.queryAllByLabelText('dataSync.storedVersion').map(element => element.textContent),
    picker: picker ? [...picker.options].map(option => option.textContent) : null,
    preview,
    dialog: dialog?.textContent ?? null,
  };
}

export async function finish(stand: PageStand) { for (const ms of [0, 1600, 2000, 5000]) await stand.settle(ms); }

/** «Use saved version»: reads the confirmation before answering it, then answers it. */
export async function takeSaved(stand: PageStand) {
  const name = /^(dataSync\.useStoredVersion|freshness\.conflictTakeTheirs|dataSync\.acceptRemote)$/;
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
  const confirmation = readScreen().dialog;
  const confirm = screen.queryByRole('button', { name: /confirm$/ });
  if (confirm) await act(async () => { fireEvent.click(confirm); });
  await finish(stand);
  return confirmation;
}

/** «Open the change» on the last copy of the list of unsent changes: what the person reads when it is picked, before it opens. */
export async function openLastCopy(stand: PageStand) {
  const picker = screen.getAllByRole('combobox').find(element => element instanceof HTMLSelectElement) as HTMLSelectElement;
  await act(async () => { fireEvent.change(picker, { target: { value: picker.options[picker.options.length - 1].value } }); });
  const picked = readScreen();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' })); });
  await finish(stand);
  return picked;
}
