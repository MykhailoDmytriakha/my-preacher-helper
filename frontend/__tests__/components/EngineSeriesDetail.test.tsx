import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { toast } from 'sonner';

import { SeriesMembershipRecovery } from '@/components/series/SeriesMembershipRecovery';
import { SeriesMembershipCoverage } from '@/components/series/SeriesMembershipCoverage';
import { EngineSeriesDetail } from '@/components/series/EngineSeriesDetail';
import { actionClock } from '@/data-engine/actionClock.client';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { createIndexedDbManualScopes } from '@/data-engine/manualScopes.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { useDashboardSermons } from '@/hooks/useDashboardSermons';
import { deferred } from '../../test-utils/deferred';
import { membershipEngineHarness } from '../../test-utils/membershipEngineHarness';
import { settleEngine } from '../../test-utils/documentEngineHarness';
import { expectShownSeries, SERIES_LABEL } from '../../test-utils/seriesField';
import type { ResourceSnapshot } from '@/data-engine/types';

const mockReplace = jest.fn();
let mockRelatedGroupError: Error | null = null;
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: mockReplace }) }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/hooks/useGroupsRead', () => ({ useGroupsRead: () => ({ groups: [{ id: 'g', title: 'Meeting' }], loading: false, error: mockRelatedGroupError }) }));
jest.mock('@/hooks/useDashboardSermons', () => ({ useDashboardSermons: jest.fn() }));
jest.mock('@/components/church/ChurchField', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/MarkdownDisplay', () => ({ __esModule: true, default: ({ content }: { content: string }) => <p>{content}</p> }));
jest.mock('@/components/ui/RichMarkdownEditor', () => ({ RichMarkdownEditor: ({ value, onChange }: { value: string; onChange: (value: string) => void }) =>
  <textarea aria-label="Description" value={value} onChange={event => onChange(event.target.value)} /> }));
const KEPT_SERIES_TITLE = 'My chosen series title';
const REMOTE_SERIES_TITLE = 'Remote series title';
const member = { id: 'group-g', type: 'group', refId: 'g', position: 1 };
const series = (id: string, occupied = false): ResourceSnapshot => ({ resource: { collection: 'series', id },
  metadata: { protocol: 1, generation: `g-${id}`, revision: 1, deleted: false },
  value: { userId: 'owner', title: id, theme: id, bookOrTopic: 'Romans', status: 'draft', createdAt: 'now', updatedAt: 'now',
    items: occupied ? [member] : [], sermonIds: [], seriesKind: occupied ? 'group' : 'sermon' } });
function setup(id = 'b', snapshots: ResourceSnapshot[] = [series('a', true), series('b'),
  { resource: { collection: 'groups', id: 'g' }, metadata: null, value: { userId: 'owner', title: 'Meeting' } }]) {
  const harness = membershipEngineHarness(snapshots);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  function Workspace({ showMembership = true }: { showMembership?: boolean }) {
    return <DataEngineProvider><SeriesMembershipCoverage visible>
      {showMembership && <SeriesMembershipRecovery />}<EngineSeriesDetail seriesId={id} />
    </SeriesMembershipCoverage></DataEngineProvider>;
  }
  return { harness, Workspace, view: render(<Workspace />) };
}
beforeEach(() => {
  mockRelatedGroupError = null;
  jest.clearAllMocks();
  jest.mocked(useDashboardSermons).mockReturnValue({ sermons: [], loading: false, error: null,
    complete: false, checking: false, refresh: async () => undefined });
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'series';
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });
it('projects a queued atomic move after restart and delivers it without asking for recovery', async () => {
  const { harness, view, Workspace } = setup();
  await screen.findByRole('heading', { name: 'b', level: 1 });
  fireEvent.click(screen.getAllByRole('button', { name: 'workspaces.series.actions.addGroup' })[0]);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Meeting' }));
  await act(async () => { await settleEngine(); harness.engine.setOnline(false); });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  await screen.findByRole('heading', { name: 'Meeting' });
  expect(harness.read(series('b').resource).value!.items).toEqual([]); expect(harness.transport.send).not.toHaveBeenCalled();
  view.unmount();
  // Start the new runtime offline before mounting any editor or recovery UI.
  jest.mocked(createBrowserDataEngine).mockImplementation(() => { const browser = harness.createBrowser(); browser.engine.setOnline(false); return browser; });
  const restored = render(<Workspace />);
  await screen.findByRole('heading', { name: 'Meeting' });
  await act(async () => { await settleEngine(); });
  expect(screen.queryByRole('heading', { name: 'workspaces.series.membershipRecovery' })).not.toBeInTheDocument();
  expect(screen.queryByText('dataSync.phase.queued')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'dataSync.discardAction' })).not.toBeInTheDocument();
  await act(async () => { harness.engine.setOnline(true); await harness.engine.retry(); await settleEngine(); });
  await waitFor(() => expect(harness.read(series('b').resource).value!.items).toEqual([member]));
  expect(harness.read(series('a').resource).value!.items).toEqual([]); expect(harness.transport.send).toHaveBeenCalledTimes(1); restored.unmount();
});
it.each(['current', 'reopened', 'fallback', 'independent'] as const)(
  'shows only the relevant recovery notices in the %s series scenario', async surface => {
    const initial = series('b'), unrelated = series('another');
    const { harness, view, Workspace } = setup('b', [unrelated, initial,
      { resource: { collection: 'groups', id: 'g' }, metadata: null, value: { userId: 'owner', title: 'Meeting' } }]);
    let mounted = view;
    const refusal = deferred<void>();
    jest.mocked(harness.transport.send).mockImplementationOnce(async command => {
      await refusal.promise;
      return { kind: 'refused', operationId: command.operationId, code: 'invalid-document' };
    });
    try {
      await screen.findByRole('heading', { name: 'b', level: 1 });
      fireEvent.click(screen.getAllByRole('button', { name: 'workspaces.series.actions.addGroup' })[0]);
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Meeting' }));
      await act(async () => { await settleEngine(); });
      fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
      await waitFor(() => expect(harness.transport.send).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.queryByRole('heading', { name: 'workspaces.series.membershipRecovery' })).not.toBeInTheDocument();
      harness.replace({ ...initial, metadata: { ...initial.metadata!, revision: 2 },
        value: { ...initial.value!, items: [member], seriesKind: 'group' } });
      await act(async () => { refusal.resolve(); await settleEngine(); });
      if (surface === 'reopened' || surface === 'fallback') {
        mounted.unmount();
        mounted = render(<Workspace showMembership={surface !== 'fallback'} />);
        await screen.findByRole('heading', { name: 'b', level: 1 });
      }
      if (surface === 'fallback') {
        expect(await screen.findByText('dataSync.phase.refused')).toBeInTheDocument();
        expect(screen.getByText('dataSync.collectionAttention')).toBeInTheDocument();
        return;
      }
      const proved = await screen.findByRole('heading', { name: 'workspaces.series.membershipRecoveryOnServer' });
      expect(screen.queryByText('dataSync.phase.refused')).not.toBeInTheDocument();
      expect(screen.queryByText('dataSync.collectionAttention')).not.toBeInTheDocument();

      if (surface === 'independent') {
        jest.mocked(harness.transport.send).mockImplementationOnce(async command => (
          { kind: 'refused', operationId: command.operationId, code: 'invalid-document' }
        ));
        await act(async () => {
          const editor = await harness.engine.openEditor(unrelated.resource, 'other-series-editor');
          await editor.edit({ ...unrelated.value, title: 'An unsaved title in another series' });
          await editor.save();
          await settleEngine();
          editor.dispose();
        });
        expect(await screen.findByText('dataSync.collectionAttention')).toBeInTheDocument();
        expect(screen.queryByText('dataSync.phase.refused')).not.toBeInTheDocument();
      }

      fireEvent.click(within(proved.parentElement!).getByRole('button', { name: 'dataSync.keepServerVersion' }));
      await waitFor(() => expect(screen.queryByRole('heading', { name: /workspaces\.series\.membershipRecovery/ })).not.toBeInTheDocument());

      expect(screen.getByRole('heading', { name: 'Meeting' })).toBeInTheDocument();
      if (surface === 'independent') expect(screen.getByText('dataSync.collectionAttention')).toBeInTheDocument();
      expect(harness.transport.send).toHaveBeenCalledTimes(surface === 'independent' ? 2 : 1);
    } finally { refusal.resolve(); mounted.unmount(); }
  },
);

it('closes the series deletion confirmation through Cancel without capturing a request', async () => {
  const { harness } = setup();
  await screen.findByRole('heading', { name: 'b', level: 1 });
  const original = harness.read(series('b').resource);
  fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.deleteSeries' }));
  const dialog = await screen.findByRole('dialog', { name: 'workspaces.series.deleteSeries' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'workspaces.series.actions.cancel' }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(harness.read(series('b').resource)).toEqual(original);
  expect(await harness.commits.list('owner')).toEqual([]);
  expect(harness.transport.send).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
});

it('captures deletion through the engine and navigates only after local persistence', async () => {
  const { harness, view } = setup(); await screen.findByRole('heading', { name: 'b', level: 1 });
  act(() => harness.engine.setOnline(false));
  fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.deleteSeries' }));
  const buttons = screen.getAllByRole('button', { name: 'workspaces.series.deleteSeries' });
  await waitFor(() => expect(buttons[buttons.length - 1]).toBeEnabled()); fireEvent.click(buttons[buttons.length - 1]);
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/series'));
  expect(harness.transport.send).not.toHaveBeenCalled(); expect(await harness.commits.list('owner')).toHaveLength(1);
  expect(harness.read(series('b').resource).value).not.toBeNull(); view.unmount();
});
// ✕ over typing asks first (BUG-20261101-browser-back-closes-window-unasked: closing a window with data is the person's
// decision); the page left with the window open keeps the unsent form and offers it after restart, sending nothing.
it('asks before ✕ takes unsent metadata, and offers a form left open after restart without sending', async () => {
  const { harness, view, Workspace } = setup(); await screen.findByRole('heading', { name: 'b', level: 1 });
  fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.editSeries' }));
  const title = await screen.findByDisplayValue('b'); await waitFor(() => expect(title).toBeEnabled());
  fireEvent.change(title, { target: { value: 'Unsent metadata' } }); await act(async () => { await settleEngine(); });
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
  fireEvent.click(await screen.findByRole('button', { name: 'common.discardChanges.keep' }));
  expect(screen.getByDisplayValue('Unsent metadata')).toBeInTheDocument();
  expect(harness.transport.send).not.toHaveBeenCalled();
  view.unmount(); const restored = render(<Workspace />);
  const heading = await screen.findByRole('heading', { name: 'workspaces.series.metadataRecovery' });
  const panel = within(heading.parentElement!);
  await waitFor(() => expect(panel.getByRole('combobox')).toBeEnabled());
  fireEvent.change(panel.getByRole('combobox'), { target: { value: panel.getByRole('option', { name: 'b' }).getAttribute('value') } });
  fireEvent.click(panel.getByRole('button', { name: 'dataSync.recover' }));
  await screen.findByDisplayValue('Unsent metadata'); expect(harness.transport.send).not.toHaveBeenCalled(); restored.unmount();
});


it.each(['both fields match', 'both match with provisional time', 'status and color also match', 'color differs', 'title and its mirror match', 'title mirror differs', 'title mirror already matched at opening', 'previously matching title mirror changed', 'separate unfinished work', 'metadata choices are loading', 'only one field matches', 'refusal explains the save limit', 'saved fields change after proof', 'typing while proof waits', 'refusal after reopening'] as const)(
  'offers one direct choice for a refused series edit only with a full match (%s)', async mode => {
    const newTitle = 'Renamed series';
    const mirrorWasAlreadySet = mode === 'title mirror already matched at opening' || mode === 'previously matching title mirror changed';
    const mirrorDiffers = mode === 'title mirror differs' || mode === 'previously matching title mirror changed';
    const opening = series('b');
    opening.value = { ...opening.value, description: 'Original description', ...(mirrorWasAlreadySet && { theme: newTitle }) };
    const separate = mode === 'separate unfinished work';
    const neighbor = series('neighbor');
    const { harness, view, Workspace } = setup('b', separate ? [opening, neighbor] : [opening]);
    let mounted = view;
    const refusal = deferred<void>();
    const changesStatusAndColor = mode === 'status and color also match' || mode === 'color differs';
    const changesTitle = mode === 'title and its mirror match' || mirrorDiffers || mirrorWasAlreadySet;
    const edited = { bookOrTopic: 'Ruth', description: 'A new series description',
      ...(changesStatusAndColor && { status: 'active', color: '#10B981' }),
      ...(changesTitle && { title: newTitle, theme: newTitle }) };
    const lateRefusal = mode === 'refusal after reopening';
    const tooLarge = mode === 'refusal explains the save limit';
    const descriptionDiffers = mode === 'only one field matches' || tooLarge;
    const partialMatch = descriptionDiffers || mode === 'color differs' || mirrorDiffers;
    const send = jest.mocked(harness.transport.send);
    const decline: typeof harness.transport.send = async command => {
      await refusal.promise;
      return { kind: 'refused', operationId: command.operationId, code: tooLarge ? 'resource-exhausted' : 'invalid-document' };
    };
    if (lateRefusal) send.mockImplementation(decline);
    else send.mockImplementationOnce(decline);
    try {
      await screen.findByRole('heading', { name: 'b', level: 1 });
      fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.editSeries' }));
      const book = await screen.findByDisplayValue('Romans');
      await waitFor(() => expect(book).toBeEnabled());
      fireEvent.change(book, { target: { value: edited.bookOrTopic } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), { target: { value: edited.description } });
      if (changesTitle) fireEvent.change(within(screen.getByRole('dialog')).getByDisplayValue('b'), { target: { value: newTitle } });
      if (changesStatusAndColor) {
        fireEvent.change(screen.getByRole('combobox', { name: 'workspaces.series.form.status' }), { target: { value: edited.status } });
        fireEvent.click(screen.getByRole('button', { name: edited.color }));
      }
      await act(async () => { await settleEngine(); });
      const provisional = mode === 'both match with provisional time';
      const time = { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_060_004, provisionalOffsetMs: 0 };
      const clock = provisional ? jest.spyOn(actionClock, 'capture').mockReturnValue(time) : undefined;
      try {
        fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.actions.saveChanges' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      } finally { clock?.mockRestore(); }
      await waitFor(() => expect(harness.transport.send).toHaveBeenCalledTimes(1));

      const sentFields = Object.entries(edited).filter(([field]) => field !== 'theme' || !mirrorWasAlreadySet);
      expect(send.mock.calls[0][0]).toMatchObject({ kind: 'update',
        changes: expect.arrayContaining(sentFields.map(([field, value]) =>
          expect.objectContaining({ path: [field], after: { exists: true, value } }))),
      });
      const command = send.mock.calls[0][0];
      if (provisional) expect(command.provisionalActionTimes).toEqual(expect.arrayContaining([
        { path: ['seriesFieldActions', 'bookOrTopic', 'time'], stamp: time },
        { path: ['seriesFieldActions', 'description', 'time'], stamp: time },
      ]));
      if (mirrorWasAlreadySet && command.kind === 'update') {
        expect(command.changes.some(change => change.path[0] === 'theme')).toBe(false);
      }
      const saved = { ...opening, metadata: { ...opening.metadata!, revision: 2 },
        value: { ...opening.value, color: '#42516a', ...edited,
          ...(descriptionDiffers && { description: 'Different words on the server' }),
          ...(mode === 'color differs' && { color: '#42516a' }),
          ...(mirrorDiffers && { theme: 'A separate saved theme' }) } };
      if (!lateRefusal) {
        await act(async () => { refusal.resolve(); await settleEngine(); });
        await screen.findByText('dataSync.phase.refused');
      }
      if (separate) {
        send.mockImplementationOnce(async command => ({ kind: 'refused', operationId: command.operationId, code: 'invalid-document' }));
        await act(async () => {
          const neighborEditor = await harness.engine.openEditor(neighbor.resource, 'neighbor-series-title');
          await neighborEditor.edit({ ...neighbor.value, title: 'An independent refused title' });
          await neighborEditor.save();
          neighborEditor.dispose();
          const otherOpening = await harness.engine.openEditor(opening.resource, 'independent-series-opening');
          await otherOpening.edit({ ...opening.value, title: 'A separate unsent series title' });
          otherOpening.dispose();
          await settleEngine();
        });
      }
      mounted.unmount();
      harness.replace(saved);
      const forms = createIndexedDbManualScopes();
      const reading = deferred<void>(), releaseRead = deferred<void>();
      let holdNextRead = false;
      jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({
        manualScopes: forms, recoveryPresence: { hold: () => () => undefined, held: async () => false },
        beforeSnapshotRead: async () => {
          if (!holdNextRead) return;
          holdNextRead = false;
          reading.resolve();
          await releaseRead.promise;
        },
      }));
      mounted = render(<Workspace />);

      if (lateRefusal) {
        await screen.findByRole('heading', { name: 'b', level: 1 });
        await act(async () => { await settleEngine(); });
        expect(screen.queryByRole('heading', { name: 'workspaces.series.metadataRecovery' })).not.toBeInTheDocument();
        await act(async () => { refusal.resolve(); await settleEngine(); });
      }
      const heading = await screen.findByRole('heading', { name: 'workspaces.series.metadataRecovery' });
      const panel = within(heading.parentElement!);
      const copy = await panel.findByRole('option', { name: 'b' });
      fireEvent.change(panel.getByRole('combobox'), { target: { value: copy.getAttribute('value') } });
      const direct = () => panel.queryByRole('button', { name: 'dataSync.keepServerVersion' });
      if (partialMatch) {
        await act(async () => { await settleEngine(); });
        expect(direct()).not.toBeInTheDocument();
        if (tooLarge) expect(screen.getByText('dataSync.failure.tooLargeToSave')).toBeInTheDocument();
        expect(panel.getByRole('button', { name: 'dataSync.recover' })).toBeEnabled();
        expect(screen.getAllByRole('combobox')).toEqual([panel.getByRole('combobox')]);
        expect(screen.queryByText('dataSync.collectionAttention')).not.toBeInTheDocument();
        expect(await harness.commits.list('owner')).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'refused' })]));
        expect(harness.read(opening.resource)).toEqual(saved);
        expect(harness.transport.send).toHaveBeenCalledTimes(1);
        return;
      }

      const keep = await panel.findByRole('button', { name: 'dataSync.keepServerVersion' });
      if (mode === 'both fields match') {
        expect(screen.getAllByRole('combobox')).toEqual([panel.getByRole('combobox')]);
        expect(screen.queryByText('dataSync.phase.refused')).not.toBeInTheDocument();
        expect(screen.queryByText('dataSync.collectionAttention')).not.toBeInTheDocument();
      }
      if (separate) {
        expect(screen.getByRole('option', { name: 'A separate unsent series title' })).toBeInTheDocument();
        expect(screen.getByText('dataSync.collectionAttention')).toBeInTheDocument();
      }
      if (mode === 'metadata choices are loading') {
        fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.editSeries' }));
        const dialog = await screen.findByRole('dialog', { name: 'workspaces.series.editSeries' });
        await waitFor(() => expect(within(dialog).getByRole('textbox', { name: 'Description' })).toBeEnabled());
        const blockedList = deferred<void>();
        const originalList = forms.list.bind(forms);
        const list = jest.spyOn(forms, 'list').mockImplementation(async (...args) => {
          await blockedList.promise;
          return originalList(...args);
        });
        try {
          fireEvent.click(within(dialog).getByRole('button', { name: 'workspaces.series.actions.cancel' }));
          await waitFor(() => expect(dialog).not.toBeInTheDocument());
          await waitFor(() => expect(list).toHaveBeenCalled());
          expect(screen.getByText('dataSync.collectionAttention')).toBeInTheDocument();
          expect(screen.getByText('dataSync.phase.refused')).toBeInTheDocument();
        } finally {
          await act(async () => { blockedList.resolve(); await settleEngine(); });
          list.mockRestore();
        }
        await waitFor(() => expect(screen.queryByText('dataSync.collectionAttention')).not.toBeInTheDocument());
        expect(screen.getAllByRole('combobox')).toHaveLength(1);
        expect(harness.transport.send).toHaveBeenCalledTimes(1);
        return;
      }
      if (mode === 'typing while proof waits') {
        holdNextRead = true;
        fireEvent.click(keep);
        try {
          await act(async () => { await reading.promise; });
          fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.editSeries' }));
          const input = await screen.findByRole('textbox', { name: 'Description' });
          await waitFor(() => expect(input).toBeEnabled());
          fireEvent.change(input, { target: { value: 'New words typed while the check waited' } });
          await act(async () => { await settleEngine(); });
          expect(input).toHaveValue('New words typed while the check waited');
        } finally {
          await act(async () => { releaseRead.resolve(); await settleEngine(); });
        }
        expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue('New words typed while the check waited');
        expect(await harness.commits.list('owner')).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'refused' })]));
        expect(harness.read(opening.resource)).toEqual(saved);
        expect(harness.transport.send).toHaveBeenCalledTimes(1);
        return;
      }

      if (mode === 'saved fields change after proof') {
        const newer = { ...saved, metadata: { ...saved.metadata, revision: 3 }, value: { ...saved.value, bookOrTopic: 'Luke' } };
        harness.replace(newer);
        fireEvent.click(keep);
        await waitFor(() => expect(direct()).not.toBeInTheDocument());
        expect(panel.getByRole('button', { name: 'dataSync.recover' })).toBeEnabled();
        expect(await harness.commits.list('owner')).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'refused' })]));
        expect(harness.read(opening.resource)).toEqual(newer);
      } else {
        const createFork = jest.spyOn(forms, 'create');
        fireEvent.click(keep);
        await waitFor(() => expect(screen.queryByRole('heading', { name: 'workspaces.series.metadataRecovery' })).not.toBeInTheDocument());
        expect(createFork).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(harness.read(opening.resource)).toEqual(saved);
      }
      if (separate) {
        expect(screen.getByRole('option', { name: 'A separate unsent series title' })).toBeInTheDocument();
        expect(screen.getByText('dataSync.collectionAttention')).toBeInTheDocument();
      }
      const expectedOperations = separate ? 2 : 1;
      const operations = new Set(send.mock.calls.map(([command]) => command.operationId));
      expect(operations.size).toBe(expectedOperations);
      if (!lateRefusal) expect(send).toHaveBeenCalledTimes(expectedOperations);
    } finally {
      refusal.resolve();
      mounted.unmount();
    }
  });

it('opens creation from the series picker with a durable preset and submits only one create-and-link command', async () => {
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'series,sermons';
  const { harness, view } = setup(); await screen.findByRole('heading', { name: 'b', level: 1 });
  fireEvent.click(screen.getAllByRole('button', { name: 'workspaces.series.actions.addSermon' })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'addSermon.createNewSermon' }));
  const title = await screen.findByLabelText('addSermon.titleLabel'); await waitFor(() => expect(title).toBeEnabled());
  fireEvent.change(title, { target: { value: 'Born in this series' } });
  fireEvent.change(screen.getByLabelText('addSermon.verseLabel'), { target: { value: 'Romans 1' } });
  await waitFor(() => expectShownSeries(screen.getByLabelText(SERIES_LABEL), 'b'));
  await act(async () => { await settleEngine(); });
  expect(harness.transport.send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'addSermon.save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await act(async () => { await harness.engine.retry(); await settleEngine(); });
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
  const id = (harness.read(series('b').resource).value!.sermonIds as string[])[0];
  expect(harness.read({ collection: 'sermons', id }).value).toMatchObject({ title: 'Born in this series' }); view.unmount();
});

it.each(['offline series', 'accepted cache'] as const)('preserves the neighboring member in the %s after linked Delete', async surface => {
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'series,sermons';
  jest.mocked(useDashboardSermons).mockImplementation(
    jest.requireActual<typeof import('@/hooks/useDashboardSermons')>('@/hooks/useDashboardSermons').useDashboardSermons,
  );
  const title = 'A sermon to remove';
  const neighbor: ResourceSnapshot = {
    resource: { collection: 'sermons', id: 'neighbor' },
    metadata: { protocol: 1, generation: 'neighbor-generation', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Neighbor sermon', verse: 'Romans 3', date: 'now', thoughts: [] },
  };
  const membership = { id: 'neighbor-member', type: 'sermon', refId: 'neighbor', position: 1 };
  const opening = series('b');
  opening.value = { ...opening.value, items: [membership], sermonIds: ['neighbor'] };
  const { harness, view, Workspace } = setup('b', [opening, neighbor]);
  try {
    await screen.findByRole('heading', { name: 'Neighbor sermon' });
    fireEvent.click(screen.getAllByRole('button', { name: 'workspaces.series.actions.addSermon' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'addSermon.createNewSermon' }));
    const field = await screen.findByLabelText('addSermon.titleLabel');
    await waitFor(() => expect(field).toBeEnabled());
    fireEvent.change(field, { target: { value: title } });
    fireEvent.change(screen.getByLabelText('addSermon.verseLabel'), { target: { value: 'Romans 1' } });
    await waitFor(() => expectShownSeries(screen.getByLabelText(SERIES_LABEL), 'b'));
    await act(async () => { await settleEngine(); harness.engine.setOnline(false); });
    fireEvent.click(screen.getByRole('button', { name: 'addSermon.save' }));
    await screen.findByRole('heading', { name: title });
    const created = (await harness.commits.list('owner')).find(row => row.baseline.resource.collection === 'sermons')!;
    await act(async () => {
      const editor = await harness.engine.openEditor(created.baseline.resource, 'pending-linked-delete');
      await editor.remove();
      await editor.close({ flush: false });
      await settleEngine();
    });

    if (surface === 'accepted cache') {
      await act(async () => { harness.engine.setOnline(true); await harness.engine.retry(); await settleEngine(); });
      expect(harness.read(opening.resource).value?.items).toEqual([membership]);
      const cached = await harness.engine.peekCollectionCached('series');
      expect(cached.snapshots.find(copy => copy.resource.id === 'b')?.value?.items).toEqual([membership]);
      return;
    }

    expect(harness.transport.send).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: title })).not.toBeInTheDocument();
    expect(screen.queryByText('common.unknown')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Neighbor sermon' })).toBeInTheDocument();
    view.unmount();
    jest.mocked(createBrowserDataEngine).mockImplementation(() => {
      const browser = harness.createBrowser(); browser.engine.setOnline(false); return browser;
    });
    const restarted = render(<Workspace />);
    try {
      await screen.findByRole('heading', { name: 'Neighbor sermon' });
      expect(screen.queryByText('common.unknown')).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: title })).not.toBeInTheDocument();
    } finally { restarted.unmount(); }
  } finally { view.unmount(); }
});

it('keeps the unknown card when there is no evidence of member removal', async () => {
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'series,sermons';
  jest.mocked(useDashboardSermons).mockImplementation(
    jest.requireActual<typeof import('@/hooks/useDashboardSermons')>('@/hooks/useDashboardSermons').useDashboardSermons,
  );
  const opening = series('b');
  opening.value = { ...opening.value, items: [{ id: 'unknown-member', type: 'sermon', refId: 'unknown', position: 1 }],
    sermonIds: ['unknown'] };
  const { view } = setup('b', [opening]);
  try {
    expect(await screen.findByRole('heading', { name: 'common.unknown' })).toBeInTheDocument();
  } finally { view.unmount(); }
});

it('reads a series during silent storage without mutation controls, then restores editing when opening finishes', async () => {
  const { trackStorage, resetDeviceStorageForTests, STORAGE_SILENCE_MS, STORAGE_WAKE_GRACE_MS } = await import('@/utils/deviceStorage');
  jest.useFakeTimers(); resetDeviceStorageForTests();
  const harness = membershipEngineHarness([series('a', true)]);
  let finishOpening!: () => void;
  jest.mocked(createBrowserDataEngine).mockImplementation(() => {
    const browser = harness.createBrowser();
    const open = browser.engine.openEditor.bind(browser.engine);
    jest.spyOn(browser.engine, 'openEditor').mockImplementation((...args) => new Promise(resolve => {
      finishOpening = () => { void open(...args).then(resolve); };
    }));
    return browser;
  });
  const view = render(<DataEngineProvider><EngineSeriesDetail seriesId="a" /></DataEngineProvider>);
  void trackStorage('engine-state', new Promise(() => undefined));
  await act(async () => { await jest.advanceTimersByTimeAsync(STORAGE_SILENCE_MS + STORAGE_WAKE_GRACE_MS + 10); });
  await screen.findByRole('heading', { name: 'a', level: 1 });
  expect(screen.getByRole('heading', { name: 'Meeting' })).toBeInTheDocument();
  // DeviceStorageNotice says why, once for the whole app; the screen does not repeat it.
  expect(screen.queryByText('dataSync.readOnly.storage')).not.toBeInTheDocument();
  for (const name of ['workspaces.series.editSeries', 'workspaces.series.deleteSeries', 'workspaces.series.actions.addGroup', 'workspaces.series.actions.addSermon', 'workspaces.series.actions.reorder']) {
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  }
  expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
  expect(harness.transport.send).not.toHaveBeenCalled();
  await act(async () => { finishOpening(); await settleEngine(); });
  await screen.findByRole('button', { name: 'workspaces.series.editSeries' });
  expect(harness.transport.send).not.toHaveBeenCalled();
  view.unmount(); resetDeviceStorageForTests(); jest.useRealTimers();
});

it.each([
  ...['page', 'delete-dialog'].flatMap(surface => [false, true].map(offline => [surface, offline, false] as const)),
  ['page', false, true] as const,
])('submits the explicitly kept series title from %s with offline=%s and interrupted cancellation=%s after reopening', async (surface, offline, interrupted) => {
  const { harness, view, Workspace } = setup();
  await screen.findByRole('heading', { name: 'b', level: 1 });
  fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.editSeries' }));
  const title = await screen.findByDisplayValue('b'); await waitFor(() => expect(title).toBeEnabled());
  fireEvent.change(title, { target: { value: KEPT_SERIES_TITLE } });
  await act(async () => { await settleEngine(); });
  const remote = series('b'); remote.value = { ...remote.value, title: REMOTE_SERIES_TITLE, theme: REMOTE_SERIES_TITLE };
  remote.metadata = { ...remote.metadata!, revision: 2 };
  harness.replace(remote);
  fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.actions.saveChanges' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await act(async () => { await harness.engine.retry(); await settleEngine(); });
  expect(harness.read(series('b').resource).value?.title).toBe(REMOTE_SERIES_TITLE);
  if (surface === 'delete-dialog') {
    fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.deleteSeries' }));
    await screen.findByRole('dialog', { name: 'workspaces.series.deleteSeries' });
  }
  if (offline) act(() => harness.engine.setOnline(false));
  const keep = surface === 'delete-dialog'
    ? await within(screen.getByRole('dialog', { name: 'workspaces.series.deleteSeries' })).findByRole('button', { name: 'freshness.conflictKeepMine' })
    : await screen.findByRole('button', { name: 'freshness.conflictKeepMine' });
  const cancellation = interrupted ? jest.spyOn(harness.commits, 'compareAndSetWithCheckpoint').mockRejectedValueOnce(new Error('QA cancellation storage failed')) : null;
  await waitFor(() => expect(keep).toBeEnabled()); fireEvent.click(keep);
  await act(async () => { await settleEngine(); await harness.engine.retry(); await settleEngine(); });
  if (cancellation) {
    expect(harness.transport.send).toHaveBeenCalledTimes(1);
    expect(harness.read(series('b').resource).value?.title).toBe(REMOTE_SERIES_TITLE);
    expect((await harness.commits.list('owner')).some(request => request.state === 'conflict')).toBe(true);
    cancellation.mockRestore();
    await waitFor(() => expect(keep).toBeEnabled()); fireEvent.click(keep);
    await act(async () => { await settleEngine(); await harness.engine.retry(); await settleEngine(); });
  }
  if (offline) {
    const waiting = (await harness.commits.list('owner')).filter(request => !['cancelled', 'acknowledged'].includes(request.state));
    expect(waiting).toHaveLength(1); expect(waiting[0].value?.title).toBe(KEPT_SERIES_TITLE);
    expect(harness.transport.send).toHaveBeenCalledTimes(1);
    expect(harness.read(series('b').resource).value?.title).toBe(REMOTE_SERIES_TITLE);
    jest.mocked(createBrowserDataEngine).mockImplementation(() => { const browser = harness.createBrowser(); browser.engine.setOnline(false); return browser; });
  } else await waitFor(() => expect(harness.read(series('b').resource).value?.title).toBe(KEPT_SERIES_TITLE));
  view.unmount(); const reopened = render(<Workspace />);
  await screen.findByRole('heading', { name: KEPT_SERIES_TITLE, level: 1 });
  if (offline) {
    expect(harness.transport.send).toHaveBeenCalledTimes(1);
    await act(async () => { harness.engine.setOnline(true); await harness.engine.retry(); await settleEngine(); });
  }
  await waitFor(() => expect(harness.read(series('b').resource).value?.title).toBe(KEPT_SERIES_TITLE));
  expect(harness.transport.send).toHaveBeenCalledTimes(2);
  expect(harness.read(series('b').resource).value?.items).toEqual([]);
  expect(screen.queryByRole('button', { name: 'freshness.conflictKeepMine' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'dataSync.recover' })).not.toBeInTheDocument();
  reopened.unmount();
});


it('names a server-confirmed missing series and keeps the way back available', async () => {
  const { view, harness } = setup('missing-series');
  expect(await screen.findByText('recordAvailability.notFound')).toBeVisible();
  expect(screen.getByRole('button', { name: 'common.back' })).toBeEnabled();
  expect(harness.transport.send).not.toHaveBeenCalled();
  view.unmount();
});


it('keeps staged series words readable without ordinary edit controls after the parent disappears', async () => {
  const { harness, view } = setup();
  await screen.findByRole('heading', { name: 'b', level: 1 });
  fireEvent.click(screen.getByRole('button', { name: 'workspaces.series.editSeries' }));
  const title = await screen.findByDisplayValue('b');
  await waitFor(() => expect(title).toBeEnabled());
  fireEvent.change(title, { target: { value: 'My series words kept in the form' } });
  await act(async () => { await settleEngine(); });
  const deleted = series('b');
  harness.replace({ ...deleted, value: null, metadata: { ...deleted.metadata!, revision: 2, deleted: true } });
  await act(async () => { await harness.engine.retry(deleted.resource); await settleEngine(); });
  expect(await screen.findByText('recordAvailability.notFound')).toBeVisible();
  expect(screen.getByText('My series words kept in the form')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'workspaces.series.editSeries' })).not.toBeInTheDocument();
  expect(harness.transport.send).not.toHaveBeenCalled();
  view.unmount();
});


it('keeps series membership readable without a complete meeting total when the group read fails', async () => {
  mockRelatedGroupError = new Error('Store unavailable');
  const { view } = setup('a');
  await screen.findByRole('heading', { name: 'a', level: 1 });
  expect(screen.getByRole('heading', { name: 'Meeting' })).toBeInTheDocument();
  const label = screen.getByText(/^(Meetings|workspaces\.groups\.itemsLabel\.meetings)$/);
  expect(within(label.parentElement!).queryByText('0')).not.toBeInTheDocument();
  expect(within(label.parentElement!).getByText('—')).toBeInTheDocument();
  expect(screen.getByText('dataSync.backgroundFailure')).toBeInTheDocument();
  view.unmount();
});


it('knows a series with no group members has zero meetings without reading groups', async () => {
  mockRelatedGroupError = new Error('Store unavailable');
  const { view } = setup('b');
  await screen.findByRole('heading', { name: 'b', level: 1 });
  const label = screen.getByText(/^(Meetings|workspaces\.groups\.itemsLabel\.meetings)$/);
  expect(within(label.parentElement!).getByText('0')).toBeInTheDocument();
  expect(screen.queryByText('dataSync.backgroundFailure')).not.toBeInTheDocument();
  view.unmount();
});

// BUG-20261020-offline-sermon-scroll-landing also affects first series reads.
it('declares the unresolved series page and releases it when its document arrives', async () => {
  const { view } = setup();
  expect(screen.getByText('recordAvailability.checking')).toBeVisible();
  expect(screen.queryByText('recordAvailability.notHereYet')).not.toBeInTheDocument();
  expect(view.container.querySelector('[data-page-loading]')).not.toBeNull();
  await screen.findByRole('heading', { name: 'b', level: 1 });
  expect(view.container.querySelector('[data-page-loading]')).toBeNull();
  view.unmount();
});

// BUG-20261223-failed-recheck-hides-known-totals: the engine asks again by itself, so only a pressed Refresh is answered.
describe('a refused recheck of a list known whole', () => {
  const setupClosed = async () => {
    const opened = setup();
    const { list, changes } = opened.harness.collectionTransport;
    const closed = <T extends object>(page: T) => ({ ...page, legacyOpen: false });
    const [readList, readChanges] = [list.getMockImplementation()!, changes.getMockImplementation()!];
    list.mockImplementation(async (owner, collection) => closed(await readList(owner, collection)) as never);
    changes.mockImplementation(async () => closed(await readChanges()) as never);
    await screen.findByRole('heading', { name: 'b', level: 1 });
    await act(async () => { await opened.harness.engine.refreshCollection('series'); await settleEngine(); });
    changes.mockRejectedValue(new Error('Store unavailable'));
    return opened;
  };

  it('is not said over the series', async () => {
    const { harness, view } = await setupClosed();
    await act(async () => { await harness.engine.refreshCollection('series').catch(() => undefined); await settleEngine(); });
    expect(screen.getByRole('heading', { name: 'b', level: 1 })).toBeInTheDocument();
    expect(screen.queryByText('dataSync.readFailed')).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    view.unmount();
  });

  it('answers the person who pressed Refresh, once', async () => {
    const { view } = await setupClosed();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /common.refresh|Refresh/ })); await settleEngine(); });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('dataSync.readFailed'));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('dataSync.readFailed')).not.toBeInTheDocument();
    view.unmount();
  });

  it('leaves a refusal of the series itself to the line under it', async () => {
    const { harness, view } = await setupClosed();
    jest.spyOn(harness.engine, 'retry').mockRejectedValue(new Error('This series could not be sent again'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /common.refresh|Refresh/ })); await settleEngine(); });
    expect(await screen.findByText('This series could not be sent again')).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    view.unmount();
  });
});
