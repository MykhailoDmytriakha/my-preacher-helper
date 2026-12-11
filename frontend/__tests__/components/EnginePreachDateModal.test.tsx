import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { EnginePreachDateModal } from '@/components/calendar/EnginePreachDateModal';
import { EnginePreachDateChips } from '@/components/calendar/EnginePreachDateChips';
import { actionClock } from '@/data-engine/actionClock.client';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataEngineProvider } from '@/data-engine/react.client';
import { settleEngine } from '../../test-utils/documentEngineHarness';
import { membershipEngineHarness } from '../../test-utils/membershipEngineHarness';
import type { PreachDateAction } from '@/components/calendar/preachDateForm';
import type { ResourceSnapshot } from '@/data-engine/types';
import type { PreachDate } from '@/models/models';
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/components/church/ChurchField', () => ({ __esModule: true, default: ({ value, onChange }: any) =>
  <input aria-label="Church" value={value?.name ?? ''} onChange={event => onChange({ id: 'church', name: event.target.value })} /> }));
jest.mock('@/components/ui/DatePickerField', () => ({ __esModule: true, default: ({ value, onChange }: any) =>
  <input aria-label="Date" value={value} onChange={event => onChange(event.target.value)} /> }));
const resource = { collection: 'sermons', id: 'sermon' };
const church = { id: 'church', name: 'Named church', city: 'City' };
const first = { id: 'first', date: '2099-10-03', status: 'planned', church, notes: 'Opening note', createdAt: 'now' };
const second = { ...first, id: 'second', date: '2099-10-04', notes: 'Sibling note' };
const original: ResourceSnapshot = { resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
  value: { userId: 'owner', title: 'Opening', verse: 'Romans 1', date: '2026-09-22', church, thoughts: [], isPreached: false, preachDates: [first, second] } };
function setup(action: PreachDateAction = { kind: 'edit', dateId: 'first' }, snapshot = original) {
  const harness = membershipEngineHarness([snapshot]); jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  function Workspace() {
    const [open, setOpen] = useState(true);
    return <DataEngineProvider><button onClick={() => setOpen(true)}>Open</button>{open && <EnginePreachDateModal
      sermonId="sermon" action={action} onClose={() => setOpen(false)} />}</DataEngineProvider>;
  }
  return { harness, Workspace, view: render(<Workspace />) };
}
async function settle() { await act(async () => { await settleEngine(); }); }
async function ready() { const field = await screen.findByLabelText('Date'); await waitFor(() => expect(field).toBeEnabled()); await settle(); return field; }
async function save(label = 'buttons.save') { await settle(); await waitFor(() => expect(screen.getByRole('button', { name: label })).toBeEnabled()); fireEvent.click(screen.getByRole('button', { name: label })); await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument()); }
async function deliver(harness: ReturnType<typeof membershipEngineHarness>) { await act(async () => { await harness.engine.retry(); await settleEngine(); }); }
function dates(harness: ReturnType<typeof membershipEngineHarness>) { return harness.read(resource).value!.preachDates as unknown as PreachDate[]; }
function editNotes(value: string) { fireEvent.change(screen.getByLabelText('calendar.notes'), { target: { value } }); }
beforeEach(() => { jest.clearAllMocks(); process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons'; });
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });
/** BUG-20261006-engine-date-typed-turns-into-2001, BUG-20261003-date-form-accepts-impossible-day */
it('keeps a date typed by hand as typed, digit by digit', async () => {
  const { view } = setup(); const field = await ready();
  for (const typed of ['2', '20', '2026-0', '2026-03-10']) {
    fireEvent.change(field, { target: { value: typed } }); await settle();
    expect(screen.getByLabelText('Date')).toHaveValue(typed);
  }
  view.unmount();
});
it('stages fields and merges another remote row in one command', async () => {
  const { harness, view } = setup(); await ready(); editNotes('Mine'); await settle();
  harness.replace({ ...original, value: { ...original.value!, preachDates: [first, { ...second, notes: 'Remote sibling' }] }, metadata: { ...original.metadata!, revision: 2 } });
  await deliver(harness); expect(screen.getByLabelText('calendar.notes')).toHaveValue('Mine'); expect(harness.transport.send).not.toHaveBeenCalled();
  await save(); await deliver(harness); expect(dates(harness)).toMatchObject([{ id: 'first', notes: 'Mine' }, { id: 'second', notes: 'Remote sibling' }]);
  expect(harness.transport.send).toHaveBeenCalledTimes(1); view.unmount();
});
it('saves the displayed audience and its revision when the action clock is unavailable', async () => {
  const clock = jest.spyOn(actionClock, 'capture').mockReturnValue(undefined);
  const snapshot = { ...original, value: { ...original.value!, preachDates: [{ ...first, audience: 'Youth' }, second] } };
  const { harness, view } = setup({ kind: 'edit', dateId: 'first' }, snapshot);
  try {
    await ready();
    fireEvent.change(screen.getByLabelText('calendar.audience'), { target: { value: 'Leaders' } });
    await save();
    await deliver(harness);
    expect(harness.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      preachDateFieldActions: { audience: { rowId: first.id, rowCreatedAt: first.createdAt,
        before: 'Youth', after: 'Leaders', observedRevision: 1, time: null } },
    }));
  } finally {
    view.unmount();
    clock.mockRestore();
  }
});
it.each(['local', 'remote'] as const)('resolves same-date conflict with explicit %s choice', async choice => {
  const { harness, view } = setup(); await ready(); editNotes('Mine'); await settle();
  harness.replace({ ...original, value: { ...original.value!, preachDates: [{ ...first, notes: 'Theirs' }, second] }, metadata: { ...original.metadata!, revision: 2 } });
  await deliver(harness); await save(); await deliver(harness); expect(dates(harness)[0].notes).toBe('Theirs');
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready();
  expect(await screen.findByRole('region', { name: 'dataSync.versionComparison' })).toHaveTextContent('Mine');
  expect(screen.getByRole('region', { name: 'dataSync.versionComparison' })).toHaveTextContent('Theirs');
  fireEvent.click(await screen.findByRole('button', { name: choice === 'local' ? 'dataSync.useLocalVersion' : 'dataSync.useStoredVersion' }));
  if (choice === 'remote') fireEvent.click(await screen.findByRole('button', { name: 'common.discardText.confirm' }));
  await deliver(harness); expect(dates(harness)[0].notes).toBe(choice === 'local' ? 'Mine' : 'Theirs'); view.unmount();
});
it('records when the owner chooses their audience instead of the saved audience', async () => {
  const saveTime = { earliestMs: 1_800_000_000_010, latestMs: 1_800_000_000_020 };
  const choiceTime = { earliestMs: 1_800_000_000_110, latestMs: 1_800_000_000_120 };
  const clock = jest.spyOn(actionClock, 'capture').mockReturnValue(saveTime);
  const opening = { ...first, audience: 'Youth' };
  const snapshot = { ...original, value: { ...original.value!, preachDates: [opening, second] } };
  const { harness, view } = setup({ kind: 'edit', dateId: 'first' }, snapshot);
  try {
    await ready();
    fireEvent.change(screen.getByLabelText('calendar.audience'), { target: { value: 'Leaders' } });
    await settle();
    harness.replace({ ...snapshot, value: { ...snapshot.value, preachDates: [{ ...opening, audience: 'Adults' }, second] },
      metadata: { ...snapshot.metadata!, revision: 2 } });
    await deliver(harness);
    await save();
    await deliver(harness);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await ready();
    clock.mockReturnValue(choiceTime);
    fireEvent.click(await screen.findByRole('button', { name: 'dataSync.useLocalVersion' }));
    await deliver(harness);
    expect(harness.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({
      preachDateFieldActions: { audience: { rowId: opening.id, rowCreatedAt: opening.createdAt,
        before: 'Adults', after: 'Leaders', observedRevision: 2, time: choiceTime } },
    }));
  } finally {
    view.unmount();
    clock.mockRestore();
  }
});
it('recovers a new date and all fields without submitting or duplicating it', async () => {
  const { harness, Workspace, view } = setup({ kind: 'add', status: 'planned' }); await ready(); editNotes('Recovered note');
  fireEvent.change(screen.getByLabelText('Church'), { target: { value: 'Recovered church' } }); await settle();
  expect(harness.transport.send).not.toHaveBeenCalled(); view.unmount(); const restored = render(<Workspace />); await ready();
  const choice = await screen.findByRole('option', { name: 'Opening' });
  fireEvent.change(screen.getByLabelText('dataSync.recoveryLabel'), { target: { value: choice.getAttribute('value') } });
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' }));
  await waitFor(() => expect(screen.getByLabelText('calendar.notes')).toHaveValue('Recovered note')); expect(screen.getByLabelText('Church')).toHaveValue('Recovered church');
  editNotes('Recovered and edited'); await save(); await deliver(harness); expect(dates(harness)).toHaveLength(3);
  expect(dates(harness)[2]).toMatchObject({ notes: 'Recovered and edited', church: { name: 'Recovered church' } }); restored.unmount();
});
it('cancels a new date without writing', async () => {
  const { harness, view } = setup({ kind: 'add' }); await ready(); editNotes('Cancelled'); await settle();
  fireEvent.click(screen.getByRole('button', { name: 'buttons.cancel' }));
  fireEvent.click(await screen.findByRole('button', { name: 'common.discardChanges.confirm' })); await settle();
  expect(harness.transport.send).not.toHaveBeenCalled(); expect(dates(harness)).toHaveLength(2); view.unmount();
});
it('marks the preferred date and flag atomically without marking other dates', async () => {
  const { harness, view } = setup({ kind: 'mark' }); await ready(); await save(); await deliver(harness);
  expect(harness.read(resource).value).toMatchObject({ isPreached: true, preachDates: [{ id: 'first', status: 'preached' }, { id: 'second', status: 'planned' }] });
  expect(harness.transport.send).toHaveBeenCalledTimes(1); view.unmount();
});
it('unmarks opening dates but preserves a newly added remote preached date', async () => {
  const snapshot = { ...original, value: { ...original.value!, isPreached: true, preachDates: [{ ...first, status: 'preached' }, { ...second, status: 'preached' }] } };
  const { harness, view } = setup({ kind: 'unmark' }, snapshot); await screen.findByText('Opening'); await settle();
  harness.replace({ ...snapshot, metadata: { ...original.metadata!, revision: 2 }, value: { ...snapshot.value, preachDates: [...snapshot.value.preachDates, { ...first, id: 'new', status: 'preached' }] } });
  await deliver(harness); await save(); await deliver(harness); expect(dates(harness).map(date => date.status)).toEqual(['planned', 'planned', 'preached']); view.unmount();
});
it('refuses deleting a date edited elsewhere without losing its notes', async () => {
  const { harness, view } = setup({ kind: 'delete', dateId: 'first' }); await screen.findByText(first.date); await settle();
  harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 }, value: { ...original.value!, preachDates: [{ ...first, notes: 'Remote' }, second] } });
  await deliver(harness); await save('common.delete'); await deliver(harness); expect(dates(harness)[0].notes).toBe('Remote');
  expect((await harness.commits.list('owner')).some(request => request.state === 'conflict')).toBe(true); view.unmount();
});
it('does not resurrect a remotely deleted date when saving an open editor', async () => {
  const { harness, view } = setup(); await ready(); editNotes('Mine'); await settle();
  harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 }, value: { ...original.value!, preachDates: [second] } });
  await deliver(harness); await save(); await deliver(harness); expect(dates(harness)).toEqual([second]);
  expect((await harness.commits.list('owner')).some(request => request.state === 'conflict')).toBe(true); view.unmount();
});
it('replays one command and one date after offline restart', async () => {
  const { harness, Workspace, view } = setup({ kind: 'add' }); await ready(); editNotes('Offline'); await settle();
  const send = jest.mocked(harness.transport.send), online = send.getMockImplementation()!; send.mockRejectedValue(new Error('Offline'));
  await save(); await settle(); const id = send.mock.calls[0][0].operationId; view.unmount(); send.mockImplementation(online);
  const restored = render(<Workspace />); await ready(); await deliver(harness);
  expect(new Set(send.mock.calls.map(([command]) => command.operationId))).toEqual(new Set([id]));
  expect(dates(harness).filter(date => date.notes === 'Offline')).toHaveLength(1); restored.unmount();
});
it('retains the marked date identity after its originally upcoming date has passed', async () => {
  const { preachDateTarget } = await import('@/components/calendar/preachDateForm');
  const initial = { ...original.value!, preachDates: [{ ...first, date: '2000-01-01' }, second] };
  const value = { ...initial, preachDates: [{ ...first, date: '2000-01-01', status: 'preached' }, second] };
  expect(preachDateTarget(initial as never, value as never, { kind: 'mark' }, 'new')).toBe('first');
});

it('does not mistake normalized legacy sibling statuses for the marked target', async () => {
  const { preachDateTarget, preparePreachDate } = await import('@/components/calendar/preachDateForm');
  const { status: _status, ...legacy } = second;
  const initial = { ...original.value!, preachDates: [legacy, first] };
  const value = preparePreachDate(initial, { kind: 'mark' }, first as PreachDate);
  expect(preachDateTarget(initial as never, value as never, { kind: 'mark' }, 'new')).toBe('first');
});

it('refuses to mark a named day that was removed elsewhere, instead of adding it back as a new row', async () => {
  // «Проповедовали? — Да» on the sermon card names the passed day by its id; if another device removed that day
  // meanwhile, marking must not invent a preached row with it (Codex review of the card, 10.12.2026).
  const { preparePreachDate } = await import('@/components/calendar/preachDateForm');
  const initial = { ...original.value!, preachDates: [second] };
  expect(() => preparePreachDate(initial, { kind: 'mark', dateId: 'first' }, first as PreachDate)).toThrow(expect.objectContaining({ code: 'preach-date-gone' }));
  // Marking with no named day still adds the day being written.
  expect((preparePreachDate(initial, { kind: 'mark' }, first as PreachDate) as unknown as { preachDates: PreachDate[] }).preachDates.map(date => date.id)).toEqual(['second', 'first']);
});

it('keeps the sermon when its last preached date is deleted and clears the preached flag', async () => {
  const snapshot = { ...original, value: { ...original.value!, isPreached: true, preachDates: [{ ...first, status: 'preached' }] } };
  const { harness, view } = setup({ kind: 'delete', dateId: 'first' }, snapshot);
  await screen.findByText(first.date);
  await save('common.delete');
  await deliver(harness);
  expect(harness.read(resource).metadata?.deleted).toBe(false);
  expect(harness.read(resource).value).toMatchObject({ title: 'Opening', verse: 'Romans 1', isPreached: false, preachDates: [] });
  view.unmount();
});

it('opens history deletion as an explicit engine form and retains the sibling date', async () => {
  const harness = membershipEngineHarness([original]); jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const view = render(<DataEngineProvider><EnginePreachDateChips sermonId="sermon" /></DataEngineProvider>);
  await waitFor(() => expect(screen.getByRole('button', { name: 'calendar.addPreachDate' })).toBeEnabled());
  fireEvent.click((await screen.findAllByRole('button', { name: /Named church/ }))[1]);
  fireEvent.click(await screen.findByRole('button', { name: 'common.delete' }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(within(dialog).getByRole('button', { name: 'common.delete' })).toBeEnabled());
  expect(harness.transport.send).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'common.delete' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await deliver(harness);
  expect(dates(harness)).toEqual([first]);
  expect(harness.transport.send).toHaveBeenCalledTimes(1); view.unmount();
});

it('reads date history while storage is silent and enables changes only after editor recovery', async () => {
  const { trackStorage, resetDeviceStorageForTests, STORAGE_SILENCE_MS, STORAGE_WAKE_GRACE_MS } = await import('@/utils/deviceStorage');
  jest.useFakeTimers(); resetDeviceStorageForTests();
  const harness = membershipEngineHarness([original]);
  let finishOpening!: () => void;
  jest.mocked(createBrowserDataEngine).mockImplementation(() => {
    const browser = harness.createBrowser(); const open = browser.engine.openEditor.bind(browser.engine);
    jest.spyOn(browser.engine, 'openEditor').mockImplementation((...args) => new Promise(resolve => {
      finishOpening = () => { void open(...args).then(resolve); };
    }));
    return browser;
  });
  const view = render(<DataEngineProvider><EnginePreachDateChips sermonId="sermon" /></DataEngineProvider>);
  void trackStorage('engine-state', new Promise(() => undefined));
  await act(async () => { await jest.advanceTimersByTimeAsync(STORAGE_SILENCE_MS + STORAGE_WAKE_GRACE_MS + 10); });
  expect(await screen.findAllByText('Named church')).toHaveLength(2);
  // Until the editor is back the dates are readable, but nothing can be added, changed or removed.
  expect(screen.queryByRole('button', { name: 'calendar.addPreachDate' })).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: /Named church/ })[0]);
  expect(await screen.findByText('Named church, City')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /common.edit|common.delete|optionMenu.markAsPreached/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await act(async () => { finishOpening(); await settleEngine(); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'calendar.addPreachDate' })).toBeEnabled());
  expect(harness.transport.send).not.toHaveBeenCalled();
  view.unmount(); resetDeviceStorageForTests(); jest.useRealTimers();
});
