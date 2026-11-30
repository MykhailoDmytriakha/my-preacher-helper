import { act, render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import { installStorageHarness } from '@/data-engine/__tests__/storageHarness';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { clearDraft, draftKey, saveDraft } from '@/utils/durableDraft';
import { PLAN_TEMPLATE_AGGREGATE } from '@/services/planTemplates.client';
import { documentEngineHarness, settleEngine } from '@test-utils/documentEngineHarness';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

import type { User } from 'firebase/auth';
import type { PlanTemplate } from '@/models/models';
import { persistedWrite, queuedWrite } from '@/utils/recoverableWrite';

const mockCreate = jest.fn((_payload: unknown) => persistedWrite(Promise.resolve(undefined)));
const mockUpdate = jest.fn(() => persistedWrite(Promise.resolve(undefined)));
const mockDelete = jest.fn(() => persistedWrite(Promise.resolve(undefined)));
const mockRefresh = jest.fn().mockResolvedValue({ isError: false });
const mockObserveName = jest.fn();
const mockCaptureActionTime = jest.fn();
let mockTemplates: PlanTemplate[] = [];
let mockLoading = false;

jest.mock('@/hooks/usePlanTemplates', () => ({
  usePlanTemplates: () => ({
    templates: mockTemplates,
    loading: mockLoading,
    createTemplate: mockCreate,
    updateTemplate: mockUpdate,
    deleteTemplate: mockDelete,
    refresh: mockRefresh,
    observeName: mockObserveName,
    captureActionTime: mockCaptureActionTime,
  }),
}));

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

// headless-ui Dialog/Transition is awkward in jsdom; stub the confirm dialog to a
// minimal passthrough so we test OUR wiring (open -> confirm -> delete), not the lib.
jest.mock('@/components/ui/ConfirmModal', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ isOpen, onConfirm, onClose, title, confirmText }: { isOpen: boolean; onConfirm: () => void; onClose: () => void; title: string; confirmText?: string }) =>
      isOpen
        ? React.createElement(
            'div',
            { role: 'dialog' },
            React.createElement('span', null, title),
            React.createElement('button', { onClick: onConfirm }, confirmText),
            React.createElement('button', { onClick: onClose }, 'cancel-mock')
          )
        : null,
  };
});

import PlanTemplatesSection from '@/components/settings/PlanTemplatesSection';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { StaleWriteError } from '@/services/conflictSafeUpdate.client';

const user = { uid: 'u1' } as unknown as User;

const tpl = (id: string, name: string, points = 0): PlanTemplate => ({
  id,
  userId: 'u1',
  name,
  structure: {
    introduction: Array.from({ length: points }, (_, i) => ({ id: `${id}-i${i}`, text: `p${i}` })),
    main: [],
    conclusion: [],
  },
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
});

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockTemplates = [];
  mockLoading = false;
  mockObserveName.mockReset();
  mockCaptureActionTime.mockReset();
});
afterEach(cleanup);

describe('PlanTemplatesSection', () => {
  it('offers the local title while the template list is still loading', async () => {
    mockLoading = true;
    const text = 'Retained title while waiting for the list';
    saveDraft(draftKey('u1', JSON.stringify(['planTemplates', 't1']), 'outline-title', 'opening'),
      { target: { kind: 'point', id: 'point' }, text });
    const view = render(<PlanTemplatesSection user={user} />);
    expect(screen.getByText('settings.loading')).toBeVisible();
    expect(await screen.findByDisplayValue(text)).toHaveAttribute('readonly');
    view.rerender(<PlanTemplatesSection user={{ uid: 'u2' } as User} />);
    expect(screen.queryByDisplayValue(text)).not.toBeInTheDocument();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('keeps the revision shown when opening the name editor', async () => {
    mockTemplates = [{ ...tpl('t1', 'Alpha'), rev: { [PLAN_TEMPLATE_AGGREGATE]: 1 } }];
    mockUpdate.mockImplementation(() => persistedWrite(Promise.resolve(undefined)));
    const view = render(<PlanTemplatesSection user={user} />);
    fireEvent.click(screen.getByLabelText('common.edit'));
    fireEvent.change(screen.getByDisplayValue('Alpha'), { target: { value: 'My new name' } });

    mockTemplates = [{ ...tpl('t1', 'Other saved name'), rev: { [PLAN_TEMPLATE_AGGREGATE]: 2 } }];
    view.rerender(<PlanTemplatesSection user={user} />);
    await act(async () => { fireEvent.click(screen.getByLabelText('common.save')); });
    expect(mockUpdate).toHaveBeenCalledWith('t1', { name: 'My new name' }, 1);
  });


  it('keeps the other quota-only choice visible after resolving one refusal', async () => {
    mockTemplates = [tpl('t1', 'Alpha')];
    mockUpdate.mockImplementation(() => persistedWrite(Promise.resolve(undefined)));
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 1))))
      .mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 2))));
    const attempted: string[] = [];
    const original = Storage.prototype.setItem;
    const storage = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith('draft:')) { attempted.push(key); throw new DOMException('quota', 'QuotaExceededError'); }
      original.call(this, key, value);
    });
    const view = render(<PlanTemplatesSection user={user} />);
    const rename = async (text: string) => {
      fireEvent.click(screen.getAllByLabelText('common.edit')[0]);
      fireEvent.change(screen.getByDisplayValue('Alpha'), { target: { value: text } });
      fireEvent.click(screen.getByLabelText('common.save'));
      await waitFor(() => expect(screen.getByText(text, { selector: 'p' })).toBeVisible());
    };
    try {
      await rename('First quota-only choice');
      await rename('Second quota-only choice');
      fireEvent.click(screen.getByText('freshness.conflictKeepMine'));
      await waitFor(() => expect(screen.getByText('First quota-only choice', { selector: 'p' })).toBeVisible());
      expect(mockUpdate).toHaveBeenCalledTimes(3);
    } finally {
      view.unmount(); storage.mockRestore();
      for (const key of attempted) clearDraft(key);
    }
  });

  it('continues to another readable template before returning to an unreadable retained copy', async () => {
    mockTemplates = [tpl('t1', 'Alpha'), tpl('t2', 'Beta')];
    mockUpdate.mockImplementation(() => persistedWrite(Promise.resolve(undefined)));
    const good = (id: string, name: string) => ({ payload: { templateId: id, label: name, updates: { name } }, actualRevision: 1 });
    saveDraft(draftKey('u1', 't1', `conflict:${PLAN_TEMPLATE_AGGREGATE}`), good('t1', 'First readable choice'));
    saveDraft(draftKey('u1', 't2', `conflict:${PLAN_TEMPLATE_AGGREGATE}`), good('t2', 'Second readable choice'));
    const badKey = draftKey('u1', 't1', `conflict:${PLAN_TEMPLATE_AGGREGATE}`, 'invalid');
    const badRaw = JSON.stringify({ value: { payload: { templateId: 't1', label: 'Kept unreadable choice', updates: null }, actualRevision: 1 }, savedAt: 1 });
    localStorage.setItem(badKey, badRaw);
    const view = render(<PlanTemplatesSection user={user} />);
    try {
      expect(screen.getByText('First readable choice', { selector: 'p' })).toBeVisible();
      fireEvent.click(screen.getByText('freshness.conflictKeepMine'));
      await waitFor(() => expect(screen.getByText('Second readable choice', { selector: 'p' })).toBeVisible());
      fireEvent.click(screen.getByText('freshness.conflictKeepMine'));
      await waitFor(() => expect(screen.getByText('Kept unreadable choice')).toBeVisible());
      expect(screen.queryByText('freshness.conflictKeepMine')).not.toBeInTheDocument();
      expect(localStorage.getItem(badKey)).toBe(badRaw);
    } finally { view.unmount(); }
  });

  it('keeps malformed retained template words readable without applying the payload', () => {
    mockTemplates = [tpl('t1', 'Alpha')];
    const key = draftKey('u1', 't1', `conflict:${PLAN_TEMPLATE_AGGREGATE}`, 'invalid');
    const raw = JSON.stringify({ savedAt: 1, value: { payload: { templateId: 't1', label: 'Kept malformed template words', updates: null }, actualRevision: 1 } });
    localStorage.setItem(key, raw);
    let view: ReturnType<typeof render> | undefined;
    try {
      view = render(<PlanTemplatesSection user={user} />);
      expect(screen.getByText('unsavedDraft.unreadableTitle')).toBeVisible();
      expect(screen.getAllByText(/Kept malformed template words/)[0]).toBeVisible();
      expect(screen.queryByText('freshness.conflictKeepMine')).not.toBeInTheDocument();
      expect(localStorage.getItem(key)).toBe(raw);
    } finally { view?.unmount(); }
  });

  it('does not replace a later selected template choice when an earlier queued rename is refused', async () => {
    mockTemplates = [tpl('t1', 'Alpha'), tpl('t2', 'Beta')];
    const copy = (name: string) => ({ payload: { templateId: 't2', label: 'Beta', updates: { name } }, actualRevision: 3 });
    const secondKey = draftKey('u1', 't2', `conflict:${PLAN_TEMPLATE_AGGREGATE}`, 'second');
    saveDraft(draftKey('u1', 't2', `conflict:${PLAN_TEMPLATE_AGGREGATE}`), copy('Beta first choice'));
    saveDraft(secondKey, copy('Beta later chosen copy'));
    let refuseLate!: (error: unknown) => void;
    const persistence = new Promise<void>((_resolve, reject) => { refuseLate = reject; });
    mockUpdate.mockReturnValueOnce(queuedWrite('outbox:earlier-rename-t1', persistence));
    const view = render(<PlanTemplatesSection user={user} />);
    try {
      fireEvent.click(screen.getAllByLabelText('common.edit')[0]);
      fireEvent.change(screen.getByDisplayValue('Alpha'), { target: { value: 'Earlier Alpha rename' } });
      fireEvent.click(screen.getByLabelText('common.save'));
      await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
      fireEvent.change(screen.getByRole('combobox', { name: 'unsavedDraft.chooseCopy' }), { target: { value: secondKey } });
      expect(screen.getByText('Beta later chosen copy', { selector: 'p' })).toBeVisible();
      await act(async () => { refuseLate(new StaleWriteError('template', 0, 9)); await Promise.resolve(); });
      expect(screen.getByText('Beta later chosen copy', { selector: 'p' })).toBeVisible();
    } finally { view.unmount(); }
  });

  it('lets the person read and select either retained copy of the same template', () => {
    mockTemplates = [tpl('t1', 'Alpha')];
    const key = draftKey('u1', 't1', `conflict:${PLAN_TEMPLATE_AGGREGATE}`, 'second');
    const first = { payload: { templateId: 't1', label: 'Alpha', updates: { name: 'First retained name' } }, actualRevision: 1 };
    const second = { payload: { templateId: 't1', label: 'Alpha', updates: { name: 'Second retained name' } }, actualRevision: 2 };
    saveDraft(draftKey('u1', 't1', `conflict:${PLAN_TEMPLATE_AGGREGATE}`), first); saveDraft(key, second);
    render(<PlanTemplatesSection user={user} />);
    expect(screen.getByText('First retained name', { selector: 'p' })).toBeVisible();
    fireEvent.change(screen.getByRole('combobox', { name: 'unsavedDraft.chooseCopy' }), { target: { value: key } });
    expect(screen.getByText('Second retained name', { selector: 'p' })).toBeVisible();
  });

  it('creates a template with a client id, the user id and an empty structure', async () => {
    render(<PlanTemplatesSection user={user} />);

    const input = screen.getByPlaceholderText('planTemplates.createPlaceholder');
    fireEvent.change(input, { target: { value: 'Parable analysis' } });
    fireEvent.click(screen.getByText('planTemplates.create'));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    const payload = mockCreate.mock.calls[0]?.[0] as PlanTemplate;
    expect(payload).toEqual(
      expect.objectContaining({ userId: 'u1', name: 'Parable analysis' })
    );
    expect(payload.id).toBeTruthy();
    expect(payload.structure).toEqual({ introduction: [], main: [], conclusion: [] });
  });

  it('lists existing templates with their point counts', () => {
    mockTemplates = [tpl('t1', 'Alpha', 3), tpl('t2', 'Beta', 1)];
    render(<PlanTemplatesSection user={user} />);
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.getByText(/^3 /)).toBeInTheDocument();
  });

  it('reveals a template’s own actions while keeping the open rename controls available', () => {
    mockTemplates = [tpl('t1', 'Alpha'), tpl('t2', 'Beta')];
    render(<PlanTemplatesSection user={user} />);
    const row = screen.getByText('Alpha').closest('li')!;
    expect(row).toHaveClass(hoverActions.row);
    expect(row).not.toContainElement(screen.getByText('Beta'));
    const edit = within(row).getByRole('button', { name: 'common.edit' });
    const remove = within(row).getByRole('button', { name: 'common.delete' });
    expect(edit.closest('.' + hoverActions.actions)).not.toBeNull();
    expect(remove.closest('.' + hoverActions.actions)).not.toBeNull();

    fireEvent.click(edit);
    expect(within(row).getByRole('button', { name: 'common.save' }).closest('.' + hoverActions.actions)).toBeNull();
    expect(within(row).getByRole('button', { name: 'common.cancel' }).closest('.' + hoverActions.actions)).toBeNull();
  });

  it('deletes a template after confirming in the dialog', async () => {
    mockTemplates = [tpl('t1', 'Alpha', 2)];
    render(<PlanTemplatesSection user={user} />);

    fireEvent.click(screen.getByLabelText('common.delete')); // opens the ConfirmModal
    const confirmBtn = await screen.findByText('common.delete'); // dialog confirm button (text)
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('t1'));
  });

  it('renames a template', async () => {
    mockTemplates = [tpl('t1', 'Alpha', 0)];
    render(<PlanTemplatesSection user={user} />);

    fireEvent.click(screen.getByLabelText('common.edit'));
    const input = screen.getByDisplayValue('Alpha');
    fireEvent.change(input, { target: { value: 'Alpha renamed' } });
    fireEvent.click(screen.getByLabelText('common.save'));

    // Third argument = the revision this edit was built from, so a rename from a
    // tab that never saw another device's change is refused, not applied.
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('t1', { name: 'Alpha renamed' }, 0));
  });

  // Immediate rendering and hidden-page capture are exercised against the real engine in
  // templateOutlineCapture.test.tsx, rather than an implementation-shaped updateTemplate mock.

});

/**
 * A refused rename must not evaporate.
 *
 * `renamingId` is cleared before the request, so by the time the refusal arrives
 * the input is gone. A bare toast therefore announced a loss instead of
 * preventing one — adversarial review's P1.
 */
describe('PlanTemplatesSection — a refused edit offers the choice', () => {
  beforeEach(() => {
    localStorage.clear();
    mockUpdate.mockReset();
    mockRefresh.mockReset().mockResolvedValue({ isError: false });
    mockTemplates = [tpl('t1', 'Alpha')];
  });

  const renameTo = async (value: string) => {
    fireEvent.click(screen.getByLabelText('common.edit'));
    fireEvent.change(screen.getByDisplayValue('Alpha'), { target: { value } });
    fireEvent.click(screen.getByLabelText('common.save'));
  };

  it('discovers the refused name after reopening when the synchronous reserve could not be written', async () => {
    const keyRange = Object.getOwnPropertyDescriptor(globalThis, 'IDBKeyRange');
    const device = installStorageHarness();
    const setItem = Storage.prototype.setItem;
    const refuse = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key.includes('conflict%3Atemplate')) throw new DOMException('quota', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 5))));
    const first = render(<PlanTemplatesSection user={user} />);
    try {
      await renameTo('Name only held on this device');
      await screen.findByText('freshness.conflictTitle');
      await waitFor(() => expect([...device.rows.values()]).toContainEqual(expect.objectContaining({
        value: { payload: { templateId: 't1', label: 'Name only held on this device',
          updates: { name: 'Name only held on this device' } }, actualRevision: 5 },
      })));
      first.unmount();

      render(<PlanTemplatesSection user={user} />);
      await screen.findByText('freshness.conflictTitle');
      expect(screen.getByText(/Name only held on this device/)).toBeInTheDocument();
      expect(mockUpdate).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
      refuse.mockRestore();
      if (keyRange) Object.defineProperty(globalThis, 'IDBKeyRange', keyRange);
      else Reflect.deleteProperty(globalThis, 'IDBKeyRange');
    }
  });

  it('holds the typed name and shows both choices', async () => {
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 5))));
    render(<PlanTemplatesSection user={user} />);

    await renameTo('Alpha renamed');

    expect(await screen.findByText('freshness.conflictTitle')).toBeInTheDocument();
    expect(screen.getByText('Alpha renamed')).toBeInTheDocument();
    expect(screen.getByText('freshness.conflictKeepMine')).toBeInTheDocument();
  });

  it('asks before taking the stored template and leaves the refusal intact on cancel', async () => {
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 5))));
    render(<PlanTemplatesSection user={user} />);
    await renameTo('Alpha renamed');
    await screen.findByText('freshness.conflictTitle');
    await waitFor(() => expect(screen.getByText('freshness.conflictTakeTheirs')).toBeEnabled());

    fireEvent.click(screen.getByText('freshness.conflictTakeTheirs'));
    const dialog = await screen.findByRole('dialog');
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(screen.getByText('Alpha renamed')).toBeInTheDocument();
    fireEvent.click(within(dialog).getAllByRole('button')[1]);
    expect(screen.getByText('Alpha renamed')).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.getByText('freshness.conflictTakeTheirs')).toBeEnabled());
    fireEvent.click(screen.getByText('freshness.conflictTakeTheirs'));
    const confirmation = await screen.findByRole('dialog');
    fireEvent.click(within(confirmation).getAllByRole('button')[0]);
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('freshness.conflictTitle')).not.toBeInTheDocument());
  });

  it('does not refresh or retire the refused copy after the account changes under its question', async () => {
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 5))));
    const view = render(<PlanTemplatesSection user={user} />);
    await renameTo('Alpha renamed');
    await screen.findByText('freshness.conflictTitle');
    fireEvent.click(screen.getByText('freshness.conflictTakeTheirs'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    view.rerender(<PlanTemplatesSection user={{ uid: 'u2' } as unknown as User} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(localStorage.length).toBeGreaterThan(0);
    expect(screen.queryByText('freshness.conflictTitle')).not.toBeInTheDocument();
  });

  it('keeps the refused copy when refreshing the stored template fails', async () => {
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 5))));
    mockRefresh.mockRejectedValueOnce(new Error('offline'));
    render(<PlanTemplatesSection user={user} />);
    await renameTo('Alpha renamed');
    await screen.findByText('freshness.conflictTitle');
    await waitFor(() => expect(screen.getByText('freshness.conflictTakeTheirs')).toBeEnabled());

    fireEvent.click(screen.getByText('freshness.conflictTakeTheirs'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getAllByRole('button')[0]);

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('freshness.conflictTitle')).toBeInTheDocument();
    expect(screen.getByText('Alpha renamed')).toBeInTheDocument();
  });

  const openLegacyStructure = async () => {
    const template = tpl('t1', 'Alpha');
    template.structure.introduction = [{ id: 'old-point', text: 'Refused outline text' }];
    expect(saveDraft(draftKey('u1', 't1', 'conflict:template'), { actualRevision: 5,
      payload: { templateId: 't1', label: 'Alpha', updates: { structure: template.structure } } })).toBe(true);
    const harness = documentEngineHarness({ resource: { collection: 'planTemplates', id: 't1' }, value: template as never,
      metadata: { protocol: 1, generation: 'g1', revision: 1, deleted: false } });
    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    const view = render(<DataEngineProvider><PlanTemplatesSection user={user} /></DataEngineProvider>);
    await screen.findByText('freshness.conflictTitle');
    await act(async () => { harness.engine.setOnline(false); });
    fireEvent.click(screen.getByLabelText('common.expand'));
    await screen.findByText('Refused outline text');
    return view;
  };
  const addCanonicalPoint = (text: string) => {
    fireEvent.click(screen.getAllByText('structure.addPointButton')[0]);
    const pointInput = screen.getByPlaceholderText('structure.addPointPlaceholder');
    fireEvent.change(pointInput, { target: { value: text } });
    fireEvent.keyDown(pointInput, { key: 'Enter' });
  };

  it('does not let a legacy structure confirmation discard a newer canonical outline draft', async () => {
    const view = await openLegacyStructure();
    try {
      fireEvent.click(screen.getByText('freshness.conflictTakeTheirs'));
      const dialog = await screen.findByRole('dialog');
      addCanonicalPoint('Newer outline text');
      fireEvent.click(within(dialog).getAllByRole('button')[0]);
      await act(settleEngine);
      expect(mockRefresh).not.toHaveBeenCalled();
      expect(screen.getByText('freshness.conflictTitle')).toBeInTheDocument();
      expect(screen.getByText('Refused outline text')).toBeInTheDocument();
      expect(screen.getByText('Newer outline text')).toBeInTheDocument();
    } finally { view.unmount(); await act(settleEngine); }
  });

  it('does not clear a newer canonical outline draft after the legacy refresh returns', async () => {
    let finishRefresh!: (result: { isError: false }) => void;
    mockRefresh.mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve; }));
    const view = await openLegacyStructure();
    try {
      fireEvent.click(screen.getByText('freshness.conflictTakeTheirs'));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getAllByRole('button')[0]);
      await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
      addCanonicalPoint('Draft changed during refresh');
      await act(async () => { finishRefresh({ isError: false }); await settleEngine(); });
      expect(screen.getByText('freshness.conflictTitle')).toBeInTheDocument();
      expect(screen.getByText('Draft changed during refresh')).toBeInTheDocument();
    } finally { view.unmount(); await act(settleEngine); }
  });

  it('offers the choice when the conflict arrives AFTER the write was accepted', async () => {
    /**
     * The production path, and the one the earlier test missed. A template write is
     * owned by the durable queue, so acceptance resolves a tick after launch and the
     * transaction's verdict lands LATE — in the late-failure callback, not in the
     * editor's catch. With that callback empty, the person got a generic refusal
     * instead of "keep mine / take theirs", and the typed name left the closed input.
     */
    // The rejection must land AFTER acceptance, or it arrives in the editor's catch and
    // the late path is never exercised — which is exactly how this defect hid.
    let rejectLater: (error: unknown) => void = () => undefined;
    const persistence = new Promise<never>((_resolve, reject) => {
      rejectLater = reject as (error: unknown) => void;
    });
    void persistence.catch(() => undefined);
    mockUpdate.mockReturnValueOnce(queuedWrite('plan-template:update:late', persistence));
    render(<PlanTemplatesSection user={user} />);

    await renameTo('Renamed on the other device');
    // Let ACCEPTANCE happen first — it yields one macrotask — so the rejection below is
    // genuinely late. Without this wait it lands in the editor's catch and the late
    // path, where the defect lived, is never exercised.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      rejectLater(new StaleWriteError('template', 0, 5));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(await screen.findByText('freshness.conflictTitle')).toBeInTheDocument();
    expect(screen.getByText('Renamed on the other device')).toBeInTheDocument();
    expect(screen.getByText('freshness.conflictKeepMine')).toBeInTheDocument();
  });

  it('re-sends with the server revision when "keep mine" is chosen', async () => {
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 5))));
    render(<PlanTemplatesSection user={user} />);
    await renameTo('Alpha renamed');
    await screen.findByText('freshness.conflictTitle');

    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.resolve(undefined)));
    fireEvent.click(screen.getByText('freshness.conflictKeepMine'));

    // 5, not 0 — otherwise the resend is refused again and the button lies.
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenLastCalledWith('t1', { name: 'Alpha renamed' }, 5)
    );
  });

  it('re-sends a held rename with the shown name and the time of the explicit choice', async () => {
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 5))));
    const view = render(<PlanTemplatesSection user={user} />);
    await renameTo('Alpha renamed');
    await screen.findByText('freshness.conflictTitle');
    const seen = { title: 'The current name', revision: 7, generation: 'g' };
    const time = { earliestMs: 1_800_000_000_090, latestMs: 1_800_000_000_099 };
    mockTemplates = [{ ...tpl('t1', seen.title), rev: { [PLAN_TEMPLATE_AGGREGATE]: 5 } }];
    mockObserveName.mockReturnValue(seen);
    mockCaptureActionTime.mockReturnValue(time);
    view.rerender(<PlanTemplatesSection user={user} />);
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.resolve(undefined)));
    fireEvent.click(screen.getByText('freshness.conflictKeepMine'));
    await waitFor(() => expect(mockUpdate).toHaveBeenLastCalledWith('t1', { name: 'Alpha renamed' }, 5, { seen, time }));
  });

  it('brings the choice back when the resend is refused LATE, not before acceptance', async () => {
    /**
     * Production hands this button a `queuedWrite`: acceptance arrives a tick later and a
     * second refusal lands AFTER it. Nobody was listening — the screen passed an empty
     * late-failure callback, and the update descriptor ignores stale errors on purpose
     * (they are a choice, not a message). The rename, or an entire plan structure, was
     * left with no banner, no message and nothing to copy.
     */
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 5))));
    render(<PlanTemplatesSection user={user} />);
    await renameTo('Alpha renamed');
    await screen.findByText('freshness.conflictTitle');

    // Accepted by the queue first, refused by the server afterwards.
    let refuseLate: (error: unknown) => void = () => undefined;
    const persistence = new Promise<void>((_resolve, reject) => {
      refuseLate = reject;
    });
    mockUpdate.mockReturnValueOnce(queuedWrite('outbox:plan-template:t1', persistence));

    fireEvent.click(screen.getByText('freshness.conflictKeepMine'));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));

    await act(async () => {
      refuseLate(new StaleWriteError('template', 5, 9));
      await Promise.resolve();
    });

    // The choice is back, aimed at what the server holds NOW.
    await screen.findByText('freshness.conflictTitle');
    fireEvent.click(screen.getByText('freshness.conflictKeepMine'));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenLastCalledWith('t1', { name: 'Alpha renamed' }, 9)
    );
  });

  it('keeps two refused templates apart and finds them after a reload', async () => {
    // One shared slot meant the second refusal erased the first, and a key derived
    // from state nobody has on mount could never be found again after a reload.
    mockTemplates = [tpl('t1', 'Alpha'), tpl('t2', 'Beta')];
    // Reject the rename, but keep a default for any other save the screen makes —
    // an undefined return would blow up on `.catch` and hide the real assertion.
    mockUpdate.mockReturnValueOnce(persistedWrite(Promise.reject(new StaleWriteError('template', 0, 5))));
    mockUpdate.mockImplementation(() => persistedWrite(Promise.resolve(undefined)));

    const first = render(<PlanTemplatesSection user={user} />);
    fireEvent.click(screen.getAllByLabelText('common.edit')[0]);
    fireEvent.change(screen.getByDisplayValue('Alpha'), { target: { value: 'Alpha renamed' } });
    fireEvent.click(screen.getByLabelText('common.save'));
    await screen.findByText('freshness.conflictTitle');
    first.unmount();

    // A reload: fresh mount, nothing in memory — the refusal must still be found.
    render(<PlanTemplatesSection user={user} />);

    expect(await screen.findByText('freshness.conflictTitle')).toBeInTheDocument();
    expect(screen.getByText('Alpha renamed')).toBeInTheDocument();
  });

});
