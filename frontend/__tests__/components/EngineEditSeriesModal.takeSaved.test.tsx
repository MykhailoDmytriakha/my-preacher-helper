import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { EngineEditSeriesModal } from '@/components/series/EngineEditSeriesModal';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataDocumentProvider, DataEngineProvider } from '@/data-engine/react.client';
import { documentEngineHarness, settleEngine } from '../../test-utils/documentEngineHarness';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/components/ui/RichMarkdownEditor', () => ({ RichMarkdownEditor: (props: React.ComponentProps<typeof import('@/components/ui/RichMarkdownEditor').RichMarkdownEditor>) =>
  <textarea aria-label="Description" value={props.value} onChange={event => props.onChange(event.target.value)} /> }));

const resource = { collection: 'series', id: 'series' };
const save = 'workspaces.series.actions.saveChanges';
function setup() {
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Opening', theme: 'Opening', description: 'Opening', bookOrTopic: 'Romans', status: 'draft',
      items: [], sermonIds: [], seriesKind: 'sermon', createdAt: 'now', updatedAt: 'now' } });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  // Save closes the window, as in the app; the person opens it again to meet the question.
  function Workspace() {
    const [open, setOpen] = useState(true);
    return <><button onClick={() => setOpen(true)}>Reopen</button>{open && <EngineEditSeriesModal seriesId="series" onClose={() => setOpen(false)} />}</>;
  }
  const view = render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ autoSave: false }}><Workspace /></DataDocumentProvider></DataEngineProvider>);
  return { harness, view };
}
const settle = () => act(async () => { await settleEngine(); });
const title = () => screen.getByPlaceholderText('workspaces.series.form.titlePlaceholder') as HTMLInputElement;
const description = () => screen.getByLabelText('Description') as HTMLTextAreaElement;
const retry = (harness: ReturnType<typeof setup>['harness']) => act(async () => { await harness.engine.retry(); await settleEngine(); });
beforeEach(() => jest.clearAllMocks());

/** One Save carries two fields; another device saved one of them. An answer decides that field and no other. */
async function questionOnTitleOnly(harness: ReturnType<typeof setup>['harness']) {
  await waitFor(() => expect(title()).toBeEnabled());
  fireEvent.change(title(), { target: { value: 'Final' } });
  fireEvent.change(description(), { target: { value: 'MineDesc' } });
  await settle();
  harness.silentRemote({ title: 'Adopted', theme: 'Adopted' });
  fireEvent.click(screen.getByRole('button', { name: save }));
  await settle(); await retry(harness); await retry(harness);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' })); await settle(); await settle();
  await waitFor(() => expect(screen.getByRole('button', { name: 'freshness.conflictTakeTheirs' })).toBeEnabled());
}

async function takeSaved(harness: ReturnType<typeof setup>['harness']) {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'freshness.conflictTakeTheirs' })); });
  await settle();
  const confirm = screen.queryByRole('button', { name: 'common.discardText.confirm' });
  if (confirm) await act(async () => { fireEvent.click(confirm); });
  await settle(); await retry(harness); await retry(harness);
}

/** The answer is not finished at the window: the kept words reach the server, the window is whole, and nothing is left on the device. */
async function expectDelivered(harness: ReturnType<typeof setup>['harness'], expected: { title: string; description: string }) {
  await retry(harness); await retry(harness);
  expect(harness.server.value).toMatchObject(expected);
  expect(screen.queryByText(/already owns a selected field/)).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(title()).toHaveValue(expected.title);
  expect(description()).toHaveValue(expected.description);
  // The window can be closed and opened again, and new words typed there are saved.
  fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.actions.cancel' }));
  await settle();
  const confirm = screen.queryByRole('button', { name: /^common\.discard(Changes|Text)\.confirm$/ });
  if (confirm) fireEvent.click(confirm);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' })); await settle(); await settle();
  await waitFor(() => expect(title()).toBeEnabled());
  expect(title()).toHaveValue(expected.title);
  expect(description()).toHaveValue(expected.description);
  fireEvent.change(description(), { target: { value: 'Later words' } });
  await settle();
  fireEvent.click(screen.getByRole('button', { name: save }));
  await settle(); await retry(harness); await retry(harness);
  expect(harness.server.value).toMatchObject({ title: expected.title, description: 'Later words' });
  // Nothing of the answered Save is left on the device as unsent.
  expect(await harness.engine.listRecoverable()).toEqual([]);
  expect(harness.engine.getPending()).toEqual([]);
}

describe('the series window: an answer about the title decides the title and no other field of that Save', () => {
  it('«Take saved» takes the saved title and keeps the description of the same Save', async () => {
    const { harness, view } = setup();
    await questionOnTitleOnly(harness);
    expect(harness.server.value).toMatchObject({ title: 'Adopted', description: 'Opening' });
    await takeSaved(harness);
    // The description of the same Save stays in the window as the person's words (or is delivered): never back to «Opening».
    expect(title()).toHaveValue('Adopted');
    expect(description()).toHaveValue('MineDesc');
    await expectDelivered(harness, { title: 'Adopted', description: 'MineDesc' });
    view.unmount();
  });

  it('«Keep mine» keeps every field of the Save', async () => {
    const { harness, view } = setup();
    await questionOnTitleOnly(harness);
    fireEvent.click(screen.getByRole('button', { name: 'freshness.conflictKeepMine' }));
    await settle(); await retry(harness); await retry(harness);
    expect(harness.server.value).toMatchObject({ title: 'Final', description: 'MineDesc' });
    await expectDelivered(harness, { title: 'Final', description: 'MineDesc' });
    view.unmount();
  });
});
