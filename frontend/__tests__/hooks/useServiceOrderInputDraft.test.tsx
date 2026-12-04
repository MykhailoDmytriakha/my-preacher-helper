import { renderHook } from '@testing-library/react';

import { useDataDocument, useRecoveryDiscovery } from '@/data-engine/react.client';
import { useServiceOrderInputDraft } from '@/hooks/useServiceOrderInputDraft';

jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataDocument: jest.fn(),
  useRecoveryDiscovery: jest.fn(),
}));

/**
 * BUG-20261203-new-service-name-lost-before-creation-confirmed: a field of a rite is saved against the copy
 * the server holds. While the server has not answered the rite's creation the editor holds no such copy, a save
 * is refused and the typed name is lost — so the fields stay closed until the copy arrives. A rite saved
 * before the engine has a copy without engine metadata and stays editable.
 */
const resource = { collection: 'serviceOrders', id: 'new-1' };
const value = { userId: 'u', title: 'New service', steps: [], rank: 1000 };
const documentWith = (metadata: unknown, readOnly = false, saved: unknown = metadata ? value : null) => ({
  state: { checkpoint: { confirmed: { resource, value: saved, metadata }, draft: value, pending: {}, conflicts: [], serviceOrderInputs: {} }, result: null },
  readOnly, loading: false, status: { phase: 'saved' }, restored: false, remote: null, confirmed: { resource, value: saved, metadata },
  recoveryIdentity: 'serviceOrders/new-1', update: jest.fn(), listRecoverable: jest.fn(async () => []), discardRecovery: jest.fn(), recover: jest.fn(),
  flushServiceOrderInputs: jest.fn(), retry: jest.fn(), saveServiceOrderInput: jest.fn(), useStoredServiceOrderInput: jest.fn(), keepLocal: jest.fn(), acceptRemote: jest.fn(),
  error: null, errorWords: null,
});
const serverCopy = { protocol: 1, generation: 'g1', revision: 1, deleted: false, operationId: 'op1' };

describe('the fields of a rite and the copy the server holds', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useRecoveryDiscovery).mockReturnValue({ sources: [], loading: false } as never);
  });

  it('keeps the fields closed while the server has not answered the creation', () => {
    jest.mocked(useDataDocument).mockReturnValue(documentWith(null) as never);
    expect(renderHook(() => useServiceOrderInputDraft('new-1')).result.current.ready).toBe(false);
  });

  it('opens the fields once the editor holds the server copy', () => {
    let metadata: unknown = null;
    jest.mocked(useDataDocument).mockImplementation(() => documentWith(metadata) as never);
    const { result, rerender } = renderHook(() => useServiceOrderInputDraft('new-1'));
    expect(result.current.ready).toBe(false);
    metadata = serverCopy;
    rerender();
    expect(result.current.ready).toBe(true);
  });

  it('opens the fields of a rite saved before the engine, whose copy carries no engine metadata', () => {
    jest.mocked(useDataDocument).mockReturnValue(documentWith(null, false, value) as never);
    expect(renderHook(() => useServiceOrderInputDraft('new-1')).result.current.ready).toBe(true);
  });

  it('keeps a read-only copy closed even with the server copy', () => {
    jest.mocked(useDataDocument).mockReturnValue(documentWith(serverCopy, true) as never);
    expect(renderHook(() => useServiceOrderInputDraft('new-1')).result.current.ready).toBe(false);
  });
});
