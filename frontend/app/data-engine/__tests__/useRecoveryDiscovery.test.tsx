import { act, renderHook, waitFor } from '@testing-library/react';

import { useRecoveryDiscovery } from '../useRecoveryDiscovery';

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

it('discovers on opening and after delivery changes without restoring anything automatically', async () => {
  const list = jest.fn().mockResolvedValue(['unfinished']);
  const recover = jest.fn().mockResolvedValue(undefined);
  const identity = {};
  const hook = renderHook(({ version }) => useRecoveryDiscovery({ identity, enabled: true, version, list, recover }), { initialProps: { version: '1' } });
  await waitFor(() => expect(hook.result.current.choices).toEqual(['unfinished']));
  expect(recover).not.toHaveBeenCalled();
  list.mockResolvedValue([]);
  hook.rerender({ version: '2' });
  await waitFor(() => expect(hook.result.current.choices).toEqual([]));
  expect(list).toHaveBeenCalledTimes(2);
});

it('does not show a previous owner response or use a stale recovery action', async () => {
  const pending = deferred<string[]>();
  const first = {}, second = {};
  const list = jest.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(['other owner']);
  const recover = jest.fn();
  const hook = renderHook(({ identity }) => useRecoveryDiscovery({ identity, enabled: true, version: '1', list, recover }), { initialProps: { identity: first } });
  const stale = hook.result.current.recover;
  hook.rerender({ identity: second });
  await waitFor(() => expect(hook.result.current.choices).toEqual(['other owner']));
  await act(async () => pending.resolve(['private previous draft']));
  expect(hook.result.current.choices).toEqual(['other owner']);
  await expect(stale('old')).rejects.toThrow('changed');
  expect(recover).not.toHaveBeenCalled();
});

it('keeps the newest discovery result and surfaces a storage failure', async () => {
  const pending = deferred<string[]>();
  const identity = {};
  const list = jest.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(['latest']);
  const hook = renderHook(() => useRecoveryDiscovery({ identity, enabled: true, version: '1', list, recover: jest.fn() }));
  await act(async () => { await hook.result.current.refresh(); });
  await act(async () => pending.resolve(['obsolete']));
  expect(hook.result.current.choices).toEqual(['latest']);
  list.mockRejectedValue(new Error('Storage unavailable'));
  await act(async () => { await hook.result.current.refresh(); });
  expect(hook.result.current.error).toBe('dataSync.documentFailed');
  expect(hook.result.current.choices).toEqual(['latest']);
});

it('waits for the document and rescans after an explicit recovery', async () => {
  const identity = {};
  const list = jest.fn().mockResolvedValue(['draft']);
  const recover = jest.fn().mockResolvedValue(undefined);
  const hook = renderHook(({ enabled }) => useRecoveryDiscovery({ identity, enabled, version: '1', list, recover }), { initialProps: { enabled: false } });
  expect(list).not.toHaveBeenCalled();
  hook.rerender({ enabled: true });
  await waitFor(() => expect(hook.result.current.choices).toEqual(['draft']));
  list.mockResolvedValue([]);
  await act(async () => { await hook.result.current.recover('draft'); });
  expect(recover).toHaveBeenCalledWith('draft');
  expect(hook.result.current.choices).toEqual([]);
  hook.unmount();
  await expect(hook.result.current.recover('draft')).rejects.toThrow('changed');
});

it('refreshes after an explicit exact-copy discard without restoring it', async () => {
  const identity = {}, list = jest.fn().mockResolvedValue(['saved copy']), action = jest.fn().mockResolvedValue(undefined);
  const recover = jest.fn();
  const hook = renderHook(() => useRecoveryDiscovery({ identity, enabled: true, version: '1', list, recover }));
  await waitFor(() => expect(hook.result.current.choices).toEqual(['saved copy']));
  list.mockResolvedValue([]);
  await act(async () => { await hook.result.current.discard(action); });
  expect(action).toHaveBeenCalledTimes(1);
  expect(recover).not.toHaveBeenCalled();
  expect(hook.result.current.choices).toEqual([]);
});

it('refuses a stale discard wrapper after the recovery subject changes', async () => {
  const first = {}, second = {}, action = jest.fn(), list = jest.fn().mockResolvedValue(['copy']);
  const hook = renderHook(({ identity }) => useRecoveryDiscovery({ identity, enabled: true, version: '1', list, recover: jest.fn() }),
    { initialProps: { identity: first } });
  await waitFor(() => expect(hook.result.current.choices).toEqual(['copy']));
  const stale = hook.result.current.discard;
  hook.rerender({ identity: second });
  await expect(stale(action)).rejects.toThrow('changed');
  expect(action).not.toHaveBeenCalled();
});

it('keeps the recovery copy when its exact removal fails', async () => {
  const identity = {}, list = jest.fn().mockResolvedValue(['copy']);
  const hook = renderHook(() => useRecoveryDiscovery({ identity, enabled: true, version: '1', list, recover: jest.fn() }));
  await waitFor(() => expect(hook.result.current.choices).toEqual(['copy']));
  await act(async () => {
    await expect(hook.result.current.discard(async () => { throw new Error('Selected copy changed'); })).rejects.toThrow('changed');
  });
  expect(list).toHaveBeenCalledTimes(1);
  expect(hook.result.current.choices).toEqual(['copy']);
});

it('keeps the visible draft until the late check is ready, then checks the current records once', async () => {
  const late = deferred<void>();
  const identity = {}, recover = jest.fn();
  const list = jest.fn().mockImplementationOnce(pass => {
    pass?.recheckAfter(late.promise);
    return Promise.resolve(['possibly unsent']);
  }).mockResolvedValue([]);
  const hook = renderHook(() => useRecoveryDiscovery({ identity, enabled: true, version: 'queued', list, recover }));
  await waitFor(() => expect(hook.result.current.choices).toEqual(['possibly unsent']));
  expect(list).toHaveBeenCalledTimes(1);
  await act(async () => late.resolve());
  expect(hook.result.current.choices).toEqual([]);
  expect(list).toHaveBeenLastCalledWith('recheck');
  expect(list).toHaveBeenCalledTimes(2);
  expect(recover).not.toHaveBeenCalled();
});

it('ignores a late journal check when the next discovery has already shown another draft', async () => {
  const late = deferred<void>();
  const identity = {}, recover = jest.fn();
  const list = jest.fn().mockImplementationOnce(pass => {
    pass?.recheckAfter(late.promise);
    return Promise.resolve(['old']);
  }).mockResolvedValue(['new']);
  const hook = renderHook(({ version }) => useRecoveryDiscovery({ identity, enabled: true, version, list, recover }), { initialProps: { version: 'a' } });
  await waitFor(() => expect(hook.result.current.choices).toEqual(['old']));
  hook.rerender({ version: 'b' });
  await waitFor(() => expect(hook.result.current.choices).toEqual(['new']));
  await act(async () => late.resolve());
  expect(list).toHaveBeenCalledTimes(2);
  expect(hook.result.current.choices).toEqual(['new']);
});
