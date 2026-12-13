import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { deferred } from '@test-utils/deferred';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

import { useSermonCoreDataDocument } from '@/(pages)/(private)/sermons/[id]/hooks/useSermonCoreDataDocument';
import MainIdeaStepContent from '@/components/sermon/prep/MainIdeaStepContent';

import { createBrowserDataEngine } from '../browser.client';
import { closedManualSave } from '../closedManualSave';
import { CommitQueue } from '../commits';
import { DataSyncStatus } from '../DataSyncStatus';
import { retirableEditorIdentity } from '../editorIdentity';
import { createIndexedDbManualScopes } from '../manualScopes.client';
import { DataDocumentProvider, DataEngineProvider } from '../react.client';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('../browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('@/components/navigation/shellTitles', () => ({ usePublishShellTitle: jest.fn() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const resource = { collection: 'sermons', id: 'prepared' };
const words = 'The letter was read aloud';
const initial = { userId: 'owner', title: 'Preparation', verse: 'Acts 15', date: '2026-12-12', thoughts: [],
  preparation: { mainIdea: { contextIdea: 'Opening', textIdea: 'Old outline' } } };
const context = 'wizard.steps.mainIdea.contextIdea.placeholder';
const other = 'wizard.steps.mainIdea.textIdea.placeholder';
const keep = { name: 'dataSync.keepServerVersion' };

function Preparation({ folded }: { folded?: boolean }) {
  const core = useSermonCoreDataDocument(resource.id);
  return <>
    <DataSyncStatus subject={core.syncSubject ?? core.recoveryIdentity} status={core.status} comparison={core.syncComparison}
      onRetry={core.retry} onKeepLocal={core.keepLocal} onAcceptRemote={core.acceptRemote} {...core.headerRecovery} />
    {!folded && <MainIdeaStepContent contextIdea={core.mainIdeaFields.contextIdea} textIdea={core.mainIdeaFields.textIdea} />}
  </>;
}

function prepare() {
  let sequence = 0;
  const h = documentEngineHarness({ resource, value: initial,
    metadata: { protocol: 1, generation: 'original', revision: 1, deleted: false } },
  { editorLeases: { acquire: async () => ({ id: 'lease-' + (++sequence), release: async () => undefined }) } });
  jest.mocked(createBrowserDataEngine).mockImplementation(() => ({
    ...h.createBrowser({ recoveryPresence: { hold: () => () => undefined, held: async () => false } }),
    editorId: (ref, slot = 'default') => retirableEditorIdentity('one-tab', ref, slot, String(++sequence)),
  }));
  const page = (collapsed = false) => <DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon' }}>
    <Preparation folded={collapsed} />
  </DataDocumentProvider></DataEngineProvider>;
  return { h, page };
}

async function reopen(folded: boolean, same: boolean, phrase = words) {
  const { h, page } = prepare();
  const view = render(page());
  const field = await screen.findByPlaceholderText(context);
  await waitFor(() => expect(field).toBeEnabled());
  jest.mocked(h.transport.send).mockImplementationOnce(async command => ({ kind: 'refused', operationId: command.operationId, code: 'invalid-document' }));
  fireEvent.change(field, { target: { value: phrase } });
  fireEvent.click(screen.getByTitle('actions.save'));
  await waitFor(async () => expect((await h.commits.list('owner'))[0]?.state).toBe('refused'));
  view.unmount();
  await act(settleEngine);
  const [request] = await h.commits.list('owner');
  const source = (await createIndexedDbManualScopes().list('owner', resource)).find(row => row.scopeId === request.editorId);
  expect(source?.record).toMatchObject({ active: false, predecessor: { id: request.id } });
  if (!source || !request.value) throw new Error('The closed Save is missing');
  expect(closedManualSave({ ...source, record: { ...source.record, active: true } }, request)).toBeUndefined();
  const stored = { mainIdea: { contextIdea: same ? phrase : phrase + '!', textIdea: 'Changed later on the phone' } };
  h.silentRemote({ preparation: stored });
  const current = render(page(folded));
  await act(settleEngine);
  return { h, current, stored, request, page };
}

it.each(['same', 'different', 'folded', 'own input', 'sibling input'] as const)(
  'confirms the closed preparation field only while the displayed Save still matches (%s)', async outcome => {
    const { h, current, stored, request, page } = await reopen(outcome === 'folded', outcome !== 'different');
    const refused = async () => expect((await h.commits.list('owner')).find(item => item.id === request.id)?.state).toBe('refused');
    const paused = deferred();
    try {
      if (outcome === 'different') {
        await screen.findByText('dataSync.phase.refused');
        await act(settleEngine);
        expect(screen.queryByRole('button', keep)).not.toBeInTheDocument();
        await refused();
      } else {
        const accept = await screen.findByRole('button', keep);
        expect(accept.parentElement?.parentElement).toHaveTextContent(words);
        expect(screen.queryByLabelText('dataSync.recoveryLabel')).not.toBeInTheDocument();
        if (outcome === 'own input' || outcome === 'sibling input') {
          const field = await screen.findByPlaceholderText(outcome === 'own input' ? context : other);
          await waitFor(() => expect(field).toBeEnabled());
          const read = h.transport.read, started = deferred();
          jest.mocked(read).mockImplementationOnce(async () => { started.resolve(); await paused.promise; return h.server; });
          fireEvent.click(accept);
          await act(async () => { await started.promise; });
          fireEvent.change(field, { target: { value: 'New words typed while deciding' } });
          await act(async () => { paused.resolve(); await settleEngine(); });
          expect(field).toHaveValue('New words typed while deciding');
          await refused();
        } else {
          fireEvent.click(accept);
          await waitFor(() => expect(screen.queryByRole('button', keep)).not.toBeInTheDocument());
          current.rerender(page());
          await waitFor(() => expect(screen.getByPlaceholderText(other)).toHaveValue(stored.mainIdea.textIdea));
          expect(screen.getByPlaceholderText(context)).toHaveValue(words);
          expect(screen.queryByText('dataSync.phase.refused')).not.toBeInTheDocument();
          expect(screen.queryByLabelText('dataSync.recoveryLabel')).not.toBeInTheDocument();
          expect((await h.commits.list('owner')).some(item => item.state === 'refused')).toBe(false);
        }
      }
      expect(h.server.value?.preparation).toEqual(stored);
      expect(h.transport.send).toHaveBeenCalledTimes(1);
    } finally { paused.resolve(); current.unmount(); await act(settleEngine); }
  });

it.each([context, other])('keeps editing %s after confirming the earlier preparation Save', async placeholder => {
  const { h, current, stored } = await reopen(false, true);
  try {
    fireEvent.click(await screen.findByRole('button', keep));
    await waitFor(() => expect(screen.queryByRole('button', keep)).not.toBeInTheDocument());
    await act(settleEngine);
    const field = screen.getByPlaceholderText(placeholder);
    await waitFor(() => expect(field).toBeEnabled());
    fireEvent.change(field, { target: { value: 'My next sentence' } });
    fireEvent.click(await screen.findByTitle('actions.save'));
    const changed = placeholder === context ? 'contextIdea' : 'textIdea';
    await waitFor(() => expect(h.server.value?.preparation).toEqual({ mainIdea: { ...stored.mainIdea, [changed]: 'My next sentence' } }));
    expect(h.transport.send).toHaveBeenCalledTimes(2);
  } finally { current.unmount(); await act(settleEngine); }
});

it.each([true, false])('keeps an intentional clearance distinct from still present words (server empty = %s)', async same => {
  const { current, h, stored } = await reopen(false, same, '');
  try {
    if (same) {
      const button = await screen.findByRole('button', keep);
      expect(button.parentElement?.parentElement).toHaveTextContent('dataSync.emptyField');
      fireEvent.click(button);
      await waitFor(() => expect(screen.queryByRole('button', keep)).not.toBeInTheDocument());
      await act(settleEngine);
      expect(screen.getByPlaceholderText(context)).toHaveValue('');
      await waitFor(() => expect(screen.getByPlaceholderText(other)).toHaveValue(stored.mainIdea.textIdea));
      expect((await h.commits.list('owner')).some(item => item.state === 'refused')).toBe(false);
    } else {
      await screen.findByText('dataSync.phase.refused');
      await act(settleEngine);
      expect(screen.queryByRole('button', keep)).not.toBeInTheDocument();
      expect((await h.commits.list('owner')).some(item => item.state === 'refused')).toBe(true);
    }
    expect(h.server.value?.preparation).toEqual(stored);
    expect(h.transport.send).toHaveBeenCalledTimes(1);
  } finally { current.unmount(); await act(settleEngine); }
});

it.each([context, other])('keeps typing into %s while the confirmed choice is finishing', async placeholder => {
  const { current, h, stored } = await reopen(false, true);
  const release = deferred(), started = deferred();
  const finish = CommitQueue.prototype.finishCancellation;
  const spy = jest.spyOn(CommitQueue.prototype, 'finishCancellation').mockImplementationOnce(async function (this: CommitQueue, id, ids) {
    started.resolve();
    await release.promise;
    return finish.call(this, id, ids);
  });
  try {
    fireEvent.click(await screen.findByRole('button', keep));
    await act(async () => { await started.promise; });
    const field = screen.getByPlaceholderText(placeholder);
    expect(field).toBeEnabled();
    fireEvent.change(field, { target: { value: 'Newer still' } });
    await act(async () => { release.resolve(); await settleEngine(); });
    expect(field).toHaveValue('Newer still');
    expect(h.server.value?.preparation).toEqual(stored);
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect((await createIndexedDbManualScopes().list('owner', resource)).some(row => row.record.stage[0].value === 'Newer still')).toBe(true);
  } finally { release.resolve(); spy.mockRestore(); current.unmount(); await act(settleEngine); }
});

it('keeps a closed clearance offered across another restart until it is explicitly confirmed', async () => {
  const { current, h, page, stored } = await reopen(false, true, '');
  await screen.findByRole('button', keep);
  current.unmount();
  await act(settleEngine);
  const retained = render(page());
  try {
    const accept = await screen.findByRole('button', keep);
    expect(accept.parentElement?.parentElement).toHaveTextContent('dataSync.emptyField');
    expect(screen.getAllByRole('button', keep)).toHaveLength(1);
    expect(screen.queryByLabelText('dataSync.recoveryLabel')).not.toBeInTheDocument();
    fireEvent.click(accept);
    await waitFor(() => expect((screen.getByPlaceholderText(other) as HTMLTextAreaElement).value).toBe(stored.mainIdea.textIdea));
    expect(screen.getByPlaceholderText(context)).toHaveValue('');
    expect(screen.queryByLabelText('dataSync.recoveryLabel')).not.toBeInTheDocument();
    expect(h.transport.send).toHaveBeenCalledTimes(1);
    expect(h.server.value?.preparation).toEqual(stored);
  } finally { retained.unmount(); await act(settleEngine); }
});

it('keeps a second actual draft beside the confirmed field after reopening', async () => {
  const { current, h, page, stored } = await reopen(false, true);
  await screen.findByRole('button', keep);
  const field = screen.getByPlaceholderText(context);
  fireEvent.change(field, { target: { value: 'A second draft to continue tomorrow' } });
  await act(settleEngine);
  current.unmount();
  await act(settleEngine);
  const retained = render(page());
  try {
    const accept = await screen.findByRole('button', keep);
    const otherDraft = await screen.findByLabelText<HTMLSelectElement>('dataSync.recoveryLabel');
    expect(otherDraft.options).toHaveLength(2);
    fireEvent.change(otherDraft, { target: { value: otherDraft.options[1].value } });
    expect(await screen.findByText('A second draft to continue tomorrow')).toBeVisible();
    fireEvent.click(accept);
    await waitFor(() => expect(screen.queryByRole('button', keep)).not.toBeInTheDocument());
    await act(settleEngine);
    expect((await createIndexedDbManualScopes().list('owner', resource)).some(row =>
      row.record.stage[0].value === 'A second draft to continue tomorrow')).toBe(true);
    expect(h.server.value?.preparation).toEqual(stored);
    expect(h.transport.send).toHaveBeenCalledTimes(1);
  } finally { retained.unmount(); await act(settleEngine); }
});

it('keeps both deliberate Saves of the very same words in two earlier editors', async () => {
  const { h, page } = prepare();
  const first = render(page());
  const second = render(page());
  jest.mocked(h.transport.send).mockImplementation(async command => ({ kind: 'refused', operationId: command.operationId, code: 'invalid-document' }));
  try {
    const fields = await screen.findAllByPlaceholderText(context);
    await waitFor(() => expect(fields.filter(field => !field.matches(':disabled'))).toHaveLength(2));
    for (const field of fields) fireEvent.change(field, { target: { value: words } });
    await act(settleEngine);
    const buttons = screen.getAllByTitle('actions.save');
    expect(buttons).toHaveLength(2);
    for (const [index, button] of buttons.entries()) {
      fireEvent.click(button);
      await waitFor(async () => expect((await h.commits.list('owner')).filter(row => row.state === 'refused')).toHaveLength(index + 1));
    }
  } finally { first.unmount(); second.unmount(); await act(settleEngine); }
  const requests = await h.commits.list('owner');
  expect(new Set(requests.map(item => item.id)).size).toBe(2);
  expect(new Set(requests.map(item => item.editorId)).size).toBe(2);
  const stored = await createIndexedDbManualScopes().list('owner', resource);
  const sources = stored.filter(row => requests.some(item => item.editorId === row.scopeId));
  expect(sources).toHaveLength(2);
  expect(sources.every(source => source.record.stage[0].value === words && !source.record.active)).toBe(true);
  const reopened = render(page());
  try {
    const list = await screen.findByLabelText<HTMLSelectElement>('dataSync.recoveryLabel');
    await waitFor(() => expect(Array.from(list.options, option => option.value).filter(Boolean).sort()).toEqual(sources.map(row => row.scopeId).sort()));
    expect(h.transport.send).toHaveBeenCalledTimes(2);
  } finally { reopened.unmount(); await act(settleEngine); }
});
