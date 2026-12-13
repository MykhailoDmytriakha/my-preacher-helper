import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

import { SeriesMembershipDialog } from '@/components/series/SeriesMembershipDialog';
import { SeriesMembershipRecovery } from '@/components/series/SeriesMembershipRecovery';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { __resetConnectivityForTests, reportServerReachable, reportServerUnreachable } from '@/utils/connectivity';
import { deferred } from '../../test-utils/deferred';
import { membershipEngineHarness } from '../../test-utils/membershipEngineHarness';
import { settleEngine } from '../../test-utils/documentEngineHarness';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/hooks/useGroupsRead', () => ({ useGroupsRead: () => ({ groups: [{ id: 'g', title: 'Meeting' }], loading: false, error: null }) }));
jest.mock('@/hooks/useDashboardSermons', () => ({ useDashboardSermons: () => ({ sermons: [], loading: false, error: null }) }));

it('leaves the workspace usable when the engine provider is disabled', () => {
  const view = render(<><h1>Private workspace</h1><SeriesMembershipRecovery /></>);
  expect(screen.getByRole('heading', { name: 'Private workspace' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: /membershipRecovery/ })).not.toBeInTheDocument();
  view.unmount();
});

function seriesWorkspace(otherSeries = false) {
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'series';
  const rows = [...(otherSeries ? [['other', 'Other series']] : []), ['s', 'Series']];
  const harness = membershipEngineHarness(rows.map(([id, title]) => ({ resource: { collection: 'series', id }, metadata: null,
    value: { userId: 'owner', title, items: [], sermonIds: [], seriesKind: 'sermon' } })));
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const page: { leave?: () => void } = {};
  function Workspace() {
    const [pageOpen, setPageOpen] = useState(true);
    page.leave = () => setPageOpen(false);
    return <DataEngineProvider><SeriesMembershipRecovery />{pageOpen
      ? <SeriesMembershipDialog seriesId="s" mode="group" onClose={() => setPageOpen(false)} /> : <h1>Another page</h1>}
    </DataEngineProvider>;
  }
  return { harness, page, view: render(<Workspace />) };
}

// The owner, 2026-10-31: a window closed by its ✕ or a press beside it is cancelled, never kept as a draft for a banner.
it('cancels an unsent action closed by its ✕: nothing is offered back, nothing is sent', async () => {
  const { harness, view } = seriesWorkspace();
  try {
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Meeting' })); await act(async () => { await settleEngine(); });
    fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
    await screen.findByRole('heading', { name: 'Another page' });
    await act(async () => { await settleEngine(); });
    expect(screen.queryByRole('heading', { name: 'workspaces.series.membershipRecovery' })).not.toBeInTheDocument();
    expect(await harness.engine.listMembershipRecovery()).toEqual([]);
    expect(harness.transport.send).not.toHaveBeenCalled();
  } finally { view.unmount(); delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; }
});

it('offers an unsent action whose page went away mid-change, and recovers it without sending', async () => {
  const { harness, page, view } = seriesWorkspace();
  try {
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Meeting' })); await act(async () => { await settleEngine(); });
    expect(screen.queryByRole('heading', { name: 'workspaces.series.membershipRecovery' })).not.toBeInTheDocument();
    act(() => page.leave?.());
    await screen.findByRole('heading', { name: 'Another page' });
    const heading = await screen.findByRole('heading', { name: 'workspaces.series.membershipRecovery' });
    const panel = within(heading.parentElement!);
    await waitFor(() => expect(panel.getByRole('combobox')).toBeEnabled());
    fireEvent.change(panel.getByRole('combobox'), { target: { value: panel.getByRole('option', { name: 'Series' }).getAttribute('value') } });
    fireEvent.click(panel.getByRole('button', { name: 'dataSync.recover' }));
    expect(await screen.findByRole('checkbox', { name: 'Meeting' })).toBeChecked();
    expect(harness.transport.send).not.toHaveBeenCalled();
  } finally { view.unmount(); delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; }
});

// BUG-20261201-recovery-panel-hides-its-way-out: an action the server refused was offered «Удалить», which the
// engine refuses for a sent action («Resolve the saved request…»), so the owner's press did nothing. A sent
// action is cancelled as an action (open it → «Отменить это действие»); the panel offers only what can work.
it('offers a refused action to open, not a delete the engine would refuse', async () => {
  const { harness, view } = seriesWorkspace();
  try {
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Meeting' })); await act(async () => { await settleEngine(); });
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await screen.findByRole('heading', { name: 'Another page' });
    await act(async () => { await settleEngine(); });
    await waitFor(() => expect(harness.transport.send).toHaveBeenCalled());
    expect(await jest.mocked(harness.transport.send).mock.results[0].value).toMatchObject({ kind: 'refused' });
    const heading = await screen.findByRole('heading', { name: 'workspaces.series.membershipRecovery' });
    const panel = within(heading.parentElement!);
    await waitFor(() => expect(panel.getByRole('button', { name: 'dataSync.recover' })).toBeEnabled());
    expect(panel.queryByRole('button', { name: 'dataSync.discardRecovery' })).not.toBeInTheDocument();
  } finally { view.unmount(); delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; }
});

it.each(['both names cached', 'one name missing from cache', 'both sermons named the same'] as const)(
  'distinguishes two refused adds and opens only the selected sermon with %s', async scenario => {
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'series,sermons';
  const firstTitle = 'First sermon';
  const secondTitle = scenario === 'both sermons named the same' ? firstTitle : 'Second sermon';
  const sermons = [['first', firstTitle], ['second', secondTitle]] as const;
  const harness = membershipEngineHarness([
    { resource: { collection: 'series', id: 's' }, metadata: null,
      value: { userId: 'owner', title: 'Series', items: [], sermonIds: [], seriesKind: 'sermon' } },
    ...sermons.map(([id, title]) => ({ resource: { collection: 'sermons', id }, metadata: null,
      value: { userId: 'owner', title } })),
  ]);
  jest.mocked(harness.transport.send).mockImplementation(async command => (
    { kind: 'refused', operationId: command.operationId, code: 'invalid-document' }));
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const view = render(<DataEngineProvider><SeriesMembershipRecovery /></DataEngineProvider>);
  try {
    await waitFor(() => expect(harness.engine).toBeDefined());
    const missing = deferred<undefined>();
    if (scenario === 'one name missing from cache') {
      const cached = harness.engine.peekCached.bind(harness.engine);
      jest.spyOn(harness.engine, 'peekCached').mockImplementation(resource => (
        resource.collection === 'sermons' && resource.id === 'second' ? missing.promise : cached(resource)));
    }
    const selectedScopes = new Map<string, string>();
    await act(async () => {
      const originals = await Promise.all(sermons.map(() => harness.engine.beginMembership()));
      const operations: string[] = [];
      for (let index = 0; index < sermons.length; index++) {
        const [refId] = sermons[index], scope = originals[index];
        const scopeId = scope.getState().record.scopeId;
        selectedScopes.set(refId, scopeId);
        await scope.update({ kind: 'assign', targetId: 's', refs: [{ type: 'sermon', refId }] });
        const [operationId] = await scope.save();
        operations.push(operationId);
        harness.engine.releaseMembership(scopeId);
      }
      await settleEngine();
      expect((await harness.commits.list('owner')).filter(row => operations.includes(row.id)).map(row => row.state))
        .toEqual(['refused', 'refused']);
    });
    if (scenario === 'one name missing from cache') {
      act(() => harness.engine.setVisible(false));
      await act(async () => { missing.resolve(undefined); await settleEngine(); });
      expect(jest.mocked(harness.transport.read).mock.calls.some(([, resource]) => resource.collection === 'sermons')).toBe(false);
      act(() => harness.engine.setVisible(true));
    }
    const heading = await screen.findByRole('heading', { name: 'workspaces.series.membershipRecovery' });
    const panel = within(heading.parentElement!);
    await waitFor(() => {
      const options = panel.getAllByRole('option', { name: /sermon.*Series/ });
      const choice = (refId: string) => options.find(option => option.getAttribute('value') === selectedScopes.get(refId));
      expect(choice('first')).toHaveTextContent(firstTitle);
      expect(choice('second')).toHaveTextContent(secondTitle);
      expect(choice('first')?.textContent).not.toBe(choice('second')?.textContent);
    });
    const directReads = jest.mocked(harness.transport.read).mock.calls
      .filter(([, resource]) => resource.collection === 'sermons').map(([, resource]) => resource.id);
    expect(directReads).toEqual(scenario === 'one name missing from cache' ? ['second'] : []);
    const reopen = jest.spyOn(harness.engine, 'recoverMembership');
    fireEvent.change(panel.getByRole('combobox'), { target: { value: selectedScopes.get('second') } });
    expect(panel.getByRole('button', { name: 'dataSync.recover' })).toBeEnabled();
    fireEvent.click(panel.getByRole('button', { name: 'dataSync.recover' }));
    await waitFor(() => expect(reopen).toHaveBeenCalledWith(selectedScopes.get('second'), { exclusive: true }));
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(harness.transport.send).toHaveBeenCalledTimes(2);
  } finally { view.unmount(); delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; }
});

it('still offers to delete an unsent action whose page went away', async () => {
  const { page, view } = seriesWorkspace();
  try {
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Meeting' })); await act(async () => { await settleEngine(); });
    act(() => page.leave?.());
    const heading = await screen.findByRole('heading', { name: 'workspaces.series.membershipRecovery' });
    const panel = within(heading.parentElement!);
    await waitFor(() => expect(panel.getByRole('button', { name: 'dataSync.discardRecovery' })).toBeEnabled());
  } finally { view.unmount(); delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; }
});

// BUG-20261202-settled-series-action-still-offered: the owner's iPad kept «Изменения в сериях не сохранились»
// for an add the server had refused, after he made the same add on his computer. The panel now reads the
// series from the server, says it is already there, and keeps the server's version in one press.
it.each(['an online opening', 'reconnect without reopening', 'a previous choice finishing after reconnect'] as const)(
  'says a refused add is already on the server and keeps it in one press after %s', async scenario => {
  const { harness, view } = seriesWorkspace();
  let again: ReturnType<typeof render> | undefined;
  try {
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Meeting' })); await act(async () => { await settleEngine(); });
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await screen.findByRole('heading', { name: 'Another page' });
    await act(async () => { await settleEngine(); });
    await waitFor(() => expect(harness.transport.send).toHaveBeenCalled());
    expect(await jest.mocked(harness.transport.send).mock.results[0].value).toMatchObject({ kind: 'refused' });
    await screen.findByRole('heading', { name: 'workspaces.series.membershipRecovery' });
    expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
    // Another device adds the same meeting; the app opens again on this one.
    harness.replace({ resource: { collection: 'series', id: 's' }, metadata: null, value: { userId: 'owner', title: 'Series',
      items: [{ id: 'group-g', type: 'group', refId: 'g', position: 1 }], sermonIds: [], seriesKind: 'group' } });
    view.unmount();
    const reconnecting = scenario === 'reconnect without reopening';
    if (reconnecting) {
      reportServerUnreachable();
      jest.mocked(createBrowserDataEngine).mockImplementation(() => {
        const browser = harness.createBrowser();
        browser.engine.setOnline(false);
        return browser;
      });
    }
    again = render(<DataEngineProvider><SeriesMembershipRecovery /></DataEngineProvider>);
    if (reconnecting) {
      await screen.findByRole('heading', { name: 'workspaces.series.membershipRecovery' });
      await act(async () => { await settleEngine(); });
      expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
      act(() => { harness.engine.setOnline(true); reportServerReachable(); });
    }
    const heading = await screen.findByRole('heading', { name: 'workspaces.series.membershipRecoveryOnServer' });
    const panel = within(heading.parentElement!);
    expect(panel.getByText('dataSync.serverAlreadyHolds')).toBeInTheDocument();
    expect(panel.getByRole('combobox', { name: 'workspaces.series.membershipChangeLabel' })).toHaveDisplayValue('Series');
    expect(panel.queryByText('dataSync.recoveryLabel')).not.toBeInTheDocument();
    if (scenario === 'a previous choice finishing after reconnect') {
      const oldChoice = deferred<boolean>();
      const keep = jest.spyOn(harness.engine, 'keepServerMembership').mockReturnValueOnce(oldChoice.promise);
      fireEvent.click(panel.getByRole('button', { name: 'dataSync.keepServerVersion' }));
      await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
      act(() => { harness.engine.setOnline(false); reportServerUnreachable(); });
      await screen.findByRole('heading', { name: 'workspaces.series.membershipRecovery' });
      expect(panel.getByRole('combobox', { name: 'dataSync.recoveryLabel' })).toHaveDisplayValue('Series');
      act(() => { harness.engine.setOnline(true); reportServerReachable(); });
      await screen.findByRole('heading', { name: 'workspaces.series.membershipRecoveryOnServer' });
      await act(async () => { oldChoice.resolve(false); await settleEngine(); });
      expect(panel.getByRole('button', { name: 'dataSync.keepServerVersion' })).toBeEnabled();
    }
    const sent = jest.mocked(harness.transport.send).mock.calls.length;
    fireEvent.click(panel.getByRole('button', { name: 'dataSync.keepServerVersion' }));
    await act(async () => { await settleEngine(); });
    await waitFor(() => expect(screen.queryByRole('heading', { name: /workspaces\.series\.membershipRecovery/ })).not.toBeInTheDocument());
    expect(await harness.engine.listMembershipRecovery()).toEqual([]);
    expect(harness.transport.send).toHaveBeenCalledTimes(sent);
  } finally {
    view.unmount();
    again?.unmount();
    __resetConnectivityForTests();
    delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
  }
});

it.each(['already pending', 'arrives during an earlier proof'] as const)(
  'checks the still-open panel when an overlapping request %s', async scenario => {
  const { harness, view } = seriesWorkspace(true);
  const primary = deferred<void>(), overlapping = deferred<void>(), early = deferred<boolean>();
  const hadEarlierProof = scenario === 'arrives during an earlier proof';
  jest.mocked(harness.transport.send).mockImplementation(async command => {
    await (command.resource.id === 's' ? primary.promise : overlapping.promise);
    return { kind: 'refused', operationId: command.operationId, code: 'invalid-document' };
  });
  const freshPrimaryReads = () => jest.mocked(harness.transport.read).mock.calls
    .filter(([, resource, options]) => resource.collection === 'series' && resource.id === 's' && options?.fresh);
  try {
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Meeting' }));
    const other = await harness.engine.beginMembership();
    await act(async () => {
      await other.update({ kind: 'assign', targetId: 'other', refs: [{ type: 'group', refId: 'g' }] });
      await settleEngine();
    });
    const earlier = jest.spyOn(harness.engine, 'membershipServerHolds');
    if (hadEarlierProof) earlier.mockReturnValueOnce(early.promise);
    const save = screen.getByRole('button', { name: 'common.save' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(harness.transport.send).toHaveBeenCalledTimes(1));
    if (hadEarlierProof) {
      await act(async () => { primary.resolve(); await settleEngine(); });
      await waitFor(() => expect(earlier).toHaveBeenCalledTimes(1));
    }
    await act(async () => {
      await other.save();
      harness.engine.releaseMembership(other.getState().record.scopeId);
      await settleEngine();
    });
    if (!hadEarlierProof) {
      harness.replace({ resource: { collection: 'series', id: 's' }, metadata: null, value: { userId: 'owner', title: 'Series',
        items: [{ id: 'group-g', type: 'group', refId: 'g', position: 1 }], sermonIds: [], seriesKind: 'group' } });
      await act(async () => { primary.resolve(); await settleEngine(); });
    }
    await waitFor(() => expect(harness.transport.send).toHaveBeenCalledTimes(2));
    const heading = await screen.findByRole('heading', { name: 'workspaces.series.membershipRecovery' });
    const panel = within(heading.parentElement!);
    const option = await panel.findByRole('option', { name: /^Series$/ });
    fireEvent.change(panel.getByRole('combobox'), { target: { value: option.getAttribute('value') } });
    expect(panel.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
    await waitFor(() => expect(panel.getByRole('button', { name: 'dataSync.recover' })).toBeEnabled());
    const readsWhilePending = freshPrimaryReads().length;

    await act(async () => { overlapping.resolve(); await settleEngine(); });

    if (hadEarlierProof) {
      await waitFor(() => expect(freshPrimaryReads()).toHaveLength(1));
      await act(async () => { early.resolve(true); await settleEngine(); });
      expect(panel.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
    } else {
      expect(await panel.findByRole('button', { name: 'dataSync.keepServerVersion' })).toBeEnabled();
      const picker = panel.getByRole('combobox', { name: 'workspaces.series.membershipChangeLabel' });
      expect(picker).toHaveDisplayValue('Series');
      fireEvent.change(picker, { target: { value: panel.getByRole('option', { name: 'Other series' }).getAttribute('value') } });
      expect(panel.getByRole('combobox', { name: 'dataSync.recoveryLabel' })).toHaveDisplayValue('Other series');
      expect(panel.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
    }
    expect(readsWhilePending).toBe(0);
    expect(freshPrimaryReads()).toHaveLength(1);
    expect(harness.transport.send).toHaveBeenCalledTimes(2);
  } finally {
    primary.resolve(); overlapping.resolve(); early.resolve(false);
    view.unmount(); delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
  }
});

it('checks the server when an in-flight add becomes a refusal on the same page', async () => {
  const { harness, view } = seriesWorkspace();
  const answer = deferred<void>();
  const freshSeriesReads = () => jest.mocked(harness.transport.read).mock.calls
    .filter(([, resource, options]) => resource.collection === 'series' && resource.id === 's' && options?.fresh);
  jest.mocked(harness.transport.send).mockImplementationOnce(async command => {
    await answer.promise;
    return { kind: 'refused', operationId: command.operationId, code: 'invalid-document' };
  });
  try {
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Meeting' }));
    await act(async () => { await settleEngine(); });
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await screen.findByRole('heading', { name: 'Another page' });
    await waitFor(() => expect(harness.transport.send).toHaveBeenCalledTimes(1));
    await act(async () => { await settleEngine(); });
    expect(screen.queryByRole('heading', { name: 'workspaces.series.membershipRecovery' })).not.toBeInTheDocument();
    expect(freshSeriesReads()).toHaveLength(0);
    harness.replace({ resource: { collection: 'series', id: 's' }, metadata: null, value: { userId: 'owner', title: 'Series',
      items: [{ id: 'group-g', type: 'group', refId: 'g', position: 1 }], sermonIds: [], seriesKind: 'group' } });

    await act(async () => { answer.resolve(); await settleEngine(); });

    await screen.findByRole('heading', { name: 'workspaces.series.membershipRecoveryOnServer' });
    expect(freshSeriesReads()).toHaveLength(1);
    expect(await harness.engine.listMembershipRecovery()).toHaveLength(1);
    expect(harness.transport.send).toHaveBeenCalledTimes(1);
  } finally {
    answer.resolve();
    view.unmount();
    delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS;
  }
});

// Codex round 4: the server check joins the panel later; a slow or hung read never holds the panel back.
it('shows a refused add at once while the server check is still on its way', async () => {
  const { harness, view } = seriesWorkspace();
  let again: ReturnType<typeof render> | undefined;
  try {
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Meeting' })); await act(async () => { await settleEngine(); });
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await screen.findByRole('heading', { name: 'Another page' });
    await act(async () => { await settleEngine(); });
    await waitFor(() => expect(harness.transport.send).toHaveBeenCalled());
    harness.replace({ resource: { collection: 'series', id: 's' }, metadata: null, value: { userId: 'owner', title: 'Series',
      items: [{ id: 'group-g', type: 'group', refId: 'g', position: 1 }], sermonIds: [], seriesKind: 'group' } });
    view.unmount();
    jest.mocked(harness.transport.read).mockImplementation(() => new Promise(() => undefined));
    again = render(<DataEngineProvider><SeriesMembershipRecovery /></DataEngineProvider>);
    const heading = await screen.findByRole('heading', { name: 'workspaces.series.membershipRecovery' });
    const panel = within(heading.parentElement!);
    await waitFor(() => expect(panel.getByRole('button', { name: 'dataSync.recover' })).toBeEnabled());
    expect(panel.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
  } finally { again?.unmount(); delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; }
});
