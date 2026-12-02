import { act, renderHook, waitFor } from '@testing-library/react';
import React, { StrictMode } from 'react';
import { useAuth } from '@/providers/AuthProvider';
import { createBrowserDataEngine, type BrowserDataEngine } from '../browser.client';
import { MembershipScope } from '../membershipScope';
import type { MembershipDelivery } from '../membershipDelivery';
import { DataEngineProvider, useDataMembership } from '../react.client';
jest.mock('@/providers/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
const Wrapper = ({ children }: { children: React.ReactNode }) => <StrictMode><DataEngineProvider>{children}</DataEngineProvider></StrictMode>;
const owner = (uid: string) => jest.mocked(useAuth).mockReturnValue({ user: { uid } } as never);
function fixture() {
  owner('owner');
  const listeners = new Set<() => void>();
  const save = jest.fn(async () => [{ id: 'saved' }]);
  const scope = MembershipScope.begin('owner', 'scope', [{ baseline: { resource: { collection: 'series', id: 's' }, metadata: null,
    value: { userId: 'owner', title: 'Series', items: [{ id: 'group-g', type: 'group', refId: 'g', position: 1 }], sermonIds: [], seriesKind: 'group' } }, predecessor: null }],
  { isCurrent: () => true, persist: async (record, revision) => ({ ...record, revision: (revision ?? -1) + 1 }), readSaveReceipt: async () => null, save });
  const engine = { listWriteCaptures: jest.fn(async () => []), releaseWriteCapture: jest.fn(async () => undefined),
    subscribeSavedWork: jest.fn(() => () => undefined), setOwner: jest.fn(), beginMembership: jest.fn(async () => scope), recoverMembership: jest.fn(async () => scope),
    releaseMembership: jest.fn(), listMembershipRecovery: jest.fn(async () => [scope.getState().record]),
    membershipDelivery: jest.fn(async (): Promise<MembershipDelivery> => ({ phase: 'queued', canDiscard: false, code: null })),
    subscribeMembership: jest.fn((listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); }),
    retryMembership: jest.fn(async () => undefined), discardMembership: jest.fn(async () => undefined) };
  const browser = { engine, dispose: jest.fn(), editorId: jest.fn() } as unknown as BrowserDataEngine;
  jest.mocked(createBrowserDataEngine).mockReturnValue(browser);
  return { scope, engine, browser, save, notify: () => listeners.forEach(listener => listener()) };
}
it('offers semantic staging, explicit Save and release through the public hook under StrictMode', async () => {
  const t = fixture(), { result, unmount } = renderHook(useDataMembership, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { await result.current.begin(); });
  expect(result.current.values[0].value.title).toBe('Series');
  await act(async () => { await result.current.update({ kind: 'remove', refs: [{ type: 'group', refId: 'g' }] }); });
  expect(t.save).not.toHaveBeenCalled(); expect(result.current.values[0].value.items).toEqual([]);
  await act(async () => { await result.current.save(); }); expect(result.current.phase).toBe('submitted');
  unmount(); expect(t.engine.releaseMembership).toHaveBeenCalledWith('scope');
});
it('exposes errors, retry and explicit stage recovery without automatically submitting', async () => {
  const t = fixture(), { result } = renderHook(useDataMembership, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { expect(await result.current.listRecoverable()).toHaveLength(1); await result.current.recover('scope'); });
  expect(t.save).not.toHaveBeenCalled();
  await act(async () => { await expect(result.current.update({ kind: 'assign', targetId: 'absent', refs: [{ type: 'group', refId: 'g' }] })).rejects.toThrow('target'); });
  expect(result.current.error).toContain('target');
  await act(async () => { await result.current.retry(); }); expect(result.current.error).toBeNull();
  expect(t.engine.retryMembership).toHaveBeenCalledWith('scope');
  await act(async () => { await result.current.cancel(); }); expect(result.current.phase).toBeNull();
  expect(t.engine.releaseMembership).toHaveBeenCalledWith('scope');
});
it('clears the old account immediately and refuses stale callbacks and late openings', async () => {
  const t = fixture(); let resolve!: (scope: MembershipScope) => void;
  t.engine.beginMembership.mockReturnValue(new Promise(done => { resolve = done; }));
  const { result, rerender } = renderHook(useDataMembership, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.ready).toBe(true));
  const old = result.current; let opening!: Promise<void>;
  act(() => { opening = old.begin(); });
  owner('other'); rerender(); expect(result.current.values).toEqual([]);
  await act(async () => { resolve(t.scope); await expect(opening).rejects.toThrow('changed'); });
  expect(t.engine.releaseMembership).toHaveBeenCalledWith('scope');
  await expect(old.update(null)).rejects.toThrow('changed'); expect(result.current.error).toBeNull();
});
it('remains idle in an unmigrated deployment with no provider', () => {
  const { result } = renderHook(useDataMembership); expect(result.current.ready).toBe(false); expect(result.current.values).toEqual([]);
  expect(() => result.current.begin()).toThrow('changed');
});

it('exposes creation typing before optional series opening and sends only through explicit Save', async () => {
  const t = fixture(), capture = jest.fn(async captures => captures.map((_: unknown, index: number) => ({ id: `created-${index}` })));
  const scope = MembershipScope.beginCreation('owner', 'creation:scope', { collection: 'sermons', id: 'new' },
    { userId: 'owner', title: '', verse: '', date: 'now', thoughts: [] },
    { isCurrent: () => true, persist: async (record, revision) => ({ ...record, revision: (revision ?? -1) + 1 }), readSaveReceipt: async () => null, save: capture });
  const begin = jest.fn(async () => scope), open = jest.fn(async () => scope.pinCreationSeries(t.scope.getState().record.pins));
  Object.assign(t.engine, { beginMemberCreation: begin, openCreationSeries: open });
  const { result } = renderHook(useDataMembership, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { await result.current.beginCreate('sermons', { title: '', verse: '', date: 'now', thoughts: [] }); });
  expect(result.current.creation?.resource.id).toBe('new'); expect(open).not.toHaveBeenCalled();
  await act(async () => { await result.current.updateCreation(value => ({ ...value, title: 'Typed title', verse: 'Romans 1' })); });
  expect(result.current.creation?.value.title).toBe('Typed title'); expect(capture).not.toHaveBeenCalled();
  await act(async () => { await result.current.openSeries(); await result.current.update({ kind: 'assign', targetId: 's', refs: [{ type: 'sermon', refId: 'new' }] }); });
  expect(result.current.creation?.seriesOpened).toBe(true);
  await act(async () => { await result.current.save(); });
  expect(capture).toHaveBeenCalledTimes(1); expect(capture.mock.calls[0][0]).toHaveLength(2);
  expect(result.current.phase).toBe('submitted');
});

it('keeps a standalone creation refusal separate from series membership reasons', async () => {
  const t = fixture();
  const scope = MembershipScope.beginCreation('owner', 'creation:scope', { collection: 'sermons', id: 'new' },
    { userId: 'owner', title: 'New sermon', verse: 'Romans 1', date: 'now', thoughts: [] },
    { isCurrent: () => true, persist: async (record, revision) => ({ ...record, revision: (revision ?? -1) + 1 }),
      readSaveReceipt: async () => null, save: async () => [{ id: 'create' }] });
  Object.assign(t.engine, { beginMemberCreation: async () => scope });
  const { result } = renderHook(useDataMembership, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { await result.current.beginCreate('sermons', scope.getState().record.creation!.value); });
  await act(async () => { await result.current.save(); });
  t.engine.membershipDelivery.mockResolvedValue({ phase: 'refused', canDiscard: true, code: 'invalid-document' });
  act(() => { t.notify(); });
  await waitFor(() => expect(result.current.delivery?.phase).toBe('refused'));
  expect(result.current.action).toBeNull();
  expect(result.current.refusalReasonKey).toBeUndefined();
});

it('exposes engine delivery and discards only through the complete action owner', async () => {
  const t = fixture(), { result } = renderHook(useDataMembership, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { await result.current.begin(); });
  expect(result.current.delivery).toMatchObject({ phase: 'queued', canDiscard: false });
  t.engine.discardMembership.mockRejectedValueOnce(new Error('Unknown delivery'));
  await act(async () => { await expect(result.current.discard()).rejects.toThrow('Unknown delivery'); });
  expect(result.current.phase).toBe('editing');
  await act(async () => { await result.current.discard(); });
  expect(t.engine.discardMembership).toHaveBeenCalledWith('scope');
  expect(result.current.phase).toBeNull(); expect(result.current.delivery).toBeNull();
});

it('ignores stale delivery responses and old-account subscriptions', async () => {
  const t = fixture(), { result, rerender } = renderHook(useDataMembership, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => { await result.current.begin(); });
  let resolve!: (value: MembershipDelivery) => void;
  t.engine.membershipDelivery.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  act(() => { t.notify(); });
  t.engine.membershipDelivery.mockResolvedValueOnce({ phase: 'refused', canDiscard: true, code: 'target-deleted' });
  await act(async () => { t.notify(); });
  await act(async () => { resolve({ phase: 'queued', canDiscard: false, code: null }); });
  expect(result.current.delivery?.phase).toBe('refused');
  t.engine.membershipDelivery.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  act(() => { t.notify(); }); owner('other'); rerender();
  await act(async () => { resolve({ phase: 'refused', canDiscard: true, code: 'private-error' }); });
  expect(result.current.delivery).toBeNull(); expect(result.current.error).toBeNull();
});
it('says why a stage cannot open while engine storage is silent, and releases one that opens later (BUG-20260927-engine-open-hangs-on-silent-device-storage)', async () => {
  const { STORAGE_SILENCE_MS, STORAGE_WAKE_GRACE_MS, resetDeviceStorageForTests, trackStorage } = jest.requireActual<typeof import('@/utils/deviceStorage')>('@/utils/deviceStorage');
  resetDeviceStorageForTests();
  const t = fixture(); let resolve!: (scope: MembershipScope) => void;
  t.engine.beginMembership.mockReturnValue(new Promise(done => { resolve = done; }));
  const { result } = renderHook(useDataMembership, { wrapper: Wrapper });
  await waitFor(() => expect(result.current.ready).toBe(true));
  jest.useFakeTimers();
  try {
    let outcome!: Promise<unknown>;
    act(() => { outcome = result.current.begin().then(() => 'opened', (error: unknown) => error); });
    void trackStorage('engine-state', new Promise(() => undefined));
    await act(async () => { await jest.advanceTimersByTimeAsync(STORAGE_SILENCE_MS + STORAGE_WAKE_GRACE_MS + 10); });

    expect(await outcome).toMatchObject({ code: 'storage-silent' });
    await act(async () => { resolve(t.scope); await Promise.resolve(); });
    expect(t.engine.releaseMembership).toHaveBeenCalledWith('scope');
  } finally { jest.useRealTimers(); resetDeviceStorageForTests(); }
});
