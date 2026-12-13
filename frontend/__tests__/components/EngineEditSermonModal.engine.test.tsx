import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

import { useSermonCoreDataDocument } from '@/(pages)/(private)/sermons/[id]/hooks/useSermonCoreDataDocument';
import { EnginePreachDateModal } from '@/components/calendar/EnginePreachDateModal';
import { EngineEditSermonModal } from '@/components/sermon/EngineEditSermonModal';
import { SERMON_METADATA_SELECTION } from '@/components/sermon/sermonMetadataForm';
import { actionClock } from '@/data-engine/actionClock.client';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { closedManualSave, latestMatchingManualSave } from '@/data-engine/closedManualSave';
import { CommitQueue } from '@/data-engine/commits';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { object } from '@/data-engine/fieldValues';
import { createIndexedDbManualScopes } from '@/data-engine/manualScopes.client';
import { DataDocumentProvider, DataEngineProvider, useDataDocument, useDataForm } from '@/data-engine/react.client';
import { useRecoveryDiscovery } from '@/data-engine/useRecoveryDiscovery';
import { request, seedRequest } from '../../test-utils/checkpointFixtures';
import { deferred } from '../../test-utils/deferred';
import { settleEngine } from '../../test-utils/documentEngineHarness';
import { membershipEngineHarness } from '../../test-utils/membershipEngineHarness';
import type { PreachDateAction } from '@/components/calendar/preachDateForm';
import type { DocumentData, ResourceSnapshot } from '@/data-engine/types';
import type { PreachDate } from '@/models/models';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/hooks/useUserChurches', () => ({
  useUserChurches: () => ({ availableChurches: [mockOtherChurch] }),
}));
jest.mock('@/components/ui/DatePickerField', () => ({ __esModule: true, default: ({ value, onChange }: { value: string; onChange: (value: string) => void }) =>
  <input aria-label="Planned date" value={value} onChange={event => onChange(event.target.value)} /> }));
const resource = { collection: 'sermons', id: 'sermon' };
const church = { id: 'church', name: 'Named church' };
const mockOtherChurch = { id: 'other-church', name: 'Other chapel', city: 'Other city' };
const unspecifiedChurch = { id: 'church-unspecified', name: 'Unspecified', city: '' };
const originalDates = [
  { id: 'first', date: '2099-10-03', status: 'planned', church, createdAt: 'now' },
  { id: 'second', date: '2099-10-04', status: 'planned', church, createdAt: 'now' },
];
const original: ResourceSnapshot = { resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
  value: { userId: 'owner', title: 'Opening', verse: 'Romans 1', date: '2026-09-19', thoughts: [], preachDates: originalDates } };
function setup(snapshot = original) {
  const harness = membershipEngineHarness([snapshot]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  function Workspace() {
    const [open, setOpen] = useState(true);
    return <DataEngineProvider><button onClick={() => setOpen(true)}>Open</button>{open && <EngineEditSermonModal sermonId="sermon" onClose={() => setOpen(false)} />}</DataEngineProvider>;
  }
  return { harness, Workspace, view: render(<Workspace />) };
}
async function ready() {
  const title = await screen.findByLabelText('addSermon.titleLabel'); await waitFor(() => expect(title).toBeEnabled()); return title;
}
async function save() {
  await act(async () => { await settleEngine(); });
  fireEvent.click(screen.getByRole('button', { name: 'buttons.save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}
beforeEach(() => { jest.clearAllMocks(); process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons'; });
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

function ReopenedSermonHeader({ capture }: { capture: (core: ReturnType<typeof useSermonCoreDataDocument>) => void }) {
  const core = useSermonCoreDataDocument(resource.id);
  capture(core);
  return <><h1>{core.coreValues.title}</h1><p>{core.coreValues.verse}</p>
    <button disabled={!core.titleBinding.ready} onClick={() => { void core.titleBinding.begin(); }}>Edit heading</button>
    {core.titleBinding.active && <><input aria-label="Heading draft" value={core.titleBinding.value}
      onChange={event => { void core.titleBinding.update(event.target.value); }} />
      <button onClick={() => { void core.titleBinding.cancel(); }}>Cancel heading edit</button></>}
    <DataSyncStatus subject={core.syncSubject ?? core.recoveryIdentity} status={core.status} comparison={core.syncComparison}
      onKeepLocal={core.keepLocal} onAcceptRemote={core.acceptRemote} onRetry={core.retry} {...core.headerRecovery} /></>;
}

function CalendarEditor({ rowId, action }: { rowId?: string; action?: PreachDateAction }) {
  const [open, setOpen] = useState(true);
  return <DataEngineProvider>
    {open && <EnginePreachDateModal sermonId={resource.id} action={action ?? { kind: 'edit', dateId: rowId }} onClose={() => setOpen(false)} />}
  </DataEngineProvider>;
}

it('offers a closed metadata Save that is refused while the open window already has another refusal', async () => {
  const harness = membershipEngineHarness([original]);
  const producer = harness.createBrowser();
  producer.engine.setOwner('owner');
  producer.engine.setOnline(false);
  const words = 'Title from the previously closed window';
  try {
    const editor = await producer.engine.openEditor(resource, editorIdentity('earlier-tab', resource, 'sermon', 'title-source'));
    const form = editor.form('sermon-metadata', SERMON_METADATA_SELECTION);
    await form.begin();
    await form.save(value => ({ ...value, title: words }), { documentMetadata: { time: null } });
    editor.close({ flush: false });
    await settleEngine();
  } finally { producer.dispose(); }
  const [queued] = await harness.commits.list('owner');
  expect(queued.value?.title).toBe(words);
  expect(['queued', 'prepared']).toContain(queued.state);

  const reviewer = editorIdentity('current-tab', resource, 'sermon', 'reviewer');
  const earlier = request('older-point-refusal', reviewer);
  const point = { ...original.value!, preparation: { exegeticalPlan: [{ id: 'point', title: 'Earlier point', children: [] }] } };
  seedRequest(harness.disk, { ...earlier, baseline: original, working: original, intended: point, value: point,
    state: 'refused', result: { kind: 'refused', operationId: earlier.id, code: 'decision-changed' } });
  jest.mocked(createBrowserDataEngine).mockImplementation(() => {
    const browser = harness.createBrowser();
    browser.engine.setOnline(false);
    return { ...browser, editorId: () => reviewer };
  });
  function CurrentPhase() {
    const document = useDataDocument(resource, { autoSave: false });
    return <output data-testid="document-phase">{document.status?.phase}</output>;
  }
  function SecondRecoveryReader() {
    const form = useDataForm(resource, 'sermon-metadata', SERMON_METADATA_SELECTION);
    const recovery = useRecoveryDiscovery({ identity: form.recoveryIdentity, enabled: form.recoveryReady, version: form.recoveryVersion,
      list: form.listRecoverable, recover: form.recover });
    return <output data-testid="second-recovery-reader">{recovery.choices.length}</output>;
  }
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', autoSave: false }}>
    <CurrentPhase /><SecondRecoveryReader /><EngineEditSermonModal sermonId="sermon" onClose={jest.fn()} />
  </DataDocumentProvider></DataEngineProvider>);
  await ready();
  await waitFor(() => expect(screen.getByTestId('document-phase')).toHaveTextContent('refused'));
  await act(settleEngine);
  expect(screen.queryByRole('option', { name: /^Opening$/ })).not.toBeInTheDocument();

  await act(async () => {
    const current = (await harness.commits.list('owner')).find(row => row.id === queued.id)!;
    await harness.commits.compareAndSet(current, { ...current, state: 'refused',
      result: { kind: 'refused', operationId: queued.id, code: 'decision-changed' } });
    harness.engine.setVisible(true);
    await settleEngine();
  });
  expect(screen.getByTestId('document-phase')).toHaveTextContent('refused');
  const choice = await screen.findByRole<HTMLOptionElement>('option', { name: /^Opening$/ });
  fireEvent.change(choice.parentElement!, { target: { value: choice.value } });
  expect(await screen.findByText(words, { exact: false })).toBeInTheDocument();
  expect(screen.getByTestId('second-recovery-reader')).toHaveTextContent('1');
});

it.each(['matching day', 'cleared day', 'stored legacy day', 'settled conflict', 'different day', 'replacement row', 'day and unsaved notes'] as const)(
  'recognizes a day saved through the calendar entry editor only on the same row (%s)', async outcome => {
    const row = { ...originalDates[0], church: { ...church, city: 'Town' } };
    const opening = { ...original, value: { ...original.value!, preachDates: [row, originalDates[1]], isPreached: false } };
    const harness = membershipEngineHarness([opening]);
    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    const day = outcome === 'cleared day' ? '' : '2099-10-06';
    const conflict = outcome === 'settled conflict';
    const previouslyStoredDay = '2099-10-07';
    const returned = { ...opening, metadata: { ...opening.metadata!, revision: 2 },
      value: { ...opening.value, preachDates: [{ ...row, date: previouslyStoredDay }, originalDates[1]] } };
    jest.mocked(harness.transport.send).mockImplementationOnce(async command => conflict
      ? { kind: 'conflict', operationId: command.operationId, snapshot: returned,
        conflicts: [{ path: ['preachDates', 'id:first', 'date'], base: { exists: true, value: row.date },
          mine: { exists: true, value: day }, theirs: { exists: true, value: previouslyStoredDay } }] }
      : { kind: 'refused', operationId: command.operationId, code: 'invalid-document' });
    const view = render(<CalendarEditor rowId={row.id} />);
    const field = await screen.findByLabelText('Planned date');
    await waitFor(() => expect(field).toBeEnabled());
    fireEvent.change(field, { target: { value: day } });
    if (outcome === 'day and unsaved notes') fireEvent.change(screen.getByLabelText('calendar.notes'), { target: { value: 'New draft note' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'buttons.save' })).toBeEnabled());
    const clock = conflict ? jest.spyOn(actionClock, 'capture').mockReturnValue({ earliestMs: 1_800_000_000_000, latestMs: 1_800_000_060_004 }) : undefined;
    try { await save(); } finally { clock?.mockRestore(); }
    await waitFor(async () => expect(await harness.commits.list('owner')).toEqual(
      expect.arrayContaining([expect.objectContaining({ state: conflict ? 'conflict' : 'refused' })])));
    const [request] = await harness.commits.list('owner');
    const readRequest = async () => (await harness.commits.list('owner')).find(item => item.id === request.id);
    const [source] = await createIndexedDbManualScopes().list('owner', resource);
    expect(source).toMatchObject({ slot: 'preach-date:edit:first', record: { active: false, predecessor: { id: request.id } } });
    view.unmount();
    await act(settleEngine);

    const storedDay = outcome === 'different day' ? '2099-10-07' : outcome === 'stored legacy day' ? `${day}T00:00:00.000Z` : day;
    const storedRow = { ...row, date: storedDay,
      notes: 'Later calendar note', ...(outcome === 'replacement row' && { createdAt: '2099-10-02T10:30:00Z' }) };
    const stored = { ...opening, metadata: { ...opening.metadata!, revision: conflict ? 3 : 2 }, value: { ...opening.value!, preachDates: [storedRow, originalDates[1]] } };
    harness.replace(stored);
    jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({
      recoveryPresence: { hold: () => () => undefined, held: async () => false },
    }));
    const reopened = render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
      <ReopenedSermonHeader capture={() => undefined} />
    </DataDocumentProvider></DataEngineProvider>);
    if (['matching day', 'cleared day', 'stored legacy day', 'settled conflict'].includes(outcome)) {
      const keep = await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
      expect(screen.getByText(day ? /calendar.date.*6 Oct 2099/ : 'calendar.dateNotSet')).toBeVisible();
      expect(screen.queryByRole('region', { name: 'dataSync.versionComparison' })).not.toBeInTheDocument();
      fireEvent.click(keep);
      await waitFor(async () => expect(await readRequest()).toMatchObject({ state: 'cancelled' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument());
      expect(harness.transport.send).toHaveBeenCalledTimes(1);
      expect(harness.read(resource)).toEqual(stored);
    } else {
      await screen.findByText('dataSync.phase.refused');
      await act(settleEngine);
      expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
      expect(await readRequest()).toMatchObject({ state: 'refused' });
    }
    reopened.unmount();
  });

it.each([
  { changes: 'audience and notes', editDay: false, sameAudience: true, clearNotes: false },
  { changes: 'day, audience and notes', editDay: true, sameAudience: true, clearNotes: false },
  { changes: 'cleared notes stored as absent', editDay: false, sameAudience: true, clearNotes: true },
  { changes: 'only the note matches', editDay: false, sameAudience: false, clearNotes: false },
])('confirms calendar details from the same closed Save ($changes)', async ({ editDay, sameAudience, clearNotes }) => {
  const row = { ...originalDates[0], church: { ...church, city: 'Town' }, audience: 'Opening audience', notes: 'Opening note' };
  const opening = { ...original, value: { ...original.value!, preachDates: [row, originalDates[1]], isPreached: false } };
  const harness = membershipEngineHarness([opening]);
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({
    recoveryPresence: { hold: () => () => undefined, held: async () => false },
  }));
  jest.mocked(harness.transport.send).mockImplementationOnce(async command =>
    ({ kind: 'refused', operationId: command.operationId, code: 'invalid-document' }));
  const view = render(<CalendarEditor rowId={row.id} />);
  const audience = 'Tuesday group', notes = clearNotes ? '' : 'Bring the second outline', day = '2099-10-06';
  const input = await screen.findByLabelText('calendar.audience');
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.change(input, { target: { value: audience } });
  fireEvent.change(screen.getByLabelText('calendar.notes'), { target: { value: notes } });
  if (editDay) fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: day } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'buttons.save' })).toBeEnabled());
  const stamp = { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_060_004, provisionalOffsetMs: 0 };
  const clock = editDay ? jest.spyOn(actionClock, 'capture').mockReturnValue(stamp) : undefined;
  try { await save(); } finally { clock?.mockRestore(); }
  await waitFor(async () => expect(await harness.commits.list('owner')).toEqual(
    expect.arrayContaining([expect.objectContaining({ state: 'refused' })])));
  const [request] = await harness.commits.list('owner');
  const command = request.command;
  if (command?.kind !== 'update') throw new Error('Calendar Save did not send an update');
  expect(command.preachDateFieldActions).toMatchObject({ audience: { rowId: row.id, after: audience }, notes: { rowId: row.id } });
  if (editDay) expect(command.provisionalActionTimes).toEqual(expect.arrayContaining([
    { path: ['preachDateAction', 'time'], stamp },
    { path: ['preachDateFieldActions', 'audience', 'time'], stamp },
    { path: ['preachDateFieldActions', 'notes', 'time'], stamp },
  ]));
  const [source] = await createIndexedDbManualScopes().list('owner', resource);
  expect(closedManualSave(source, request)).toBeDefined();
  expect(closedManualSave(source, { ...request, command: { ...command, sermonTextObservedRevision: 2 } })).toBeUndefined();
  expect(closedManualSave(source, { ...request, command: { ...command, preachDateFieldActions: { notes: command.preachDateFieldActions?.notes } } })).toBeUndefined();
  view.unmount();
  await act(settleEngine);

  const { notes: _openingNotes, ...storedBasis } = row;
  const storedRow = { ...storedBasis, date: editDay ? day : '2099-10-08', audience: sameAudience ? audience : 'Wednesday group',
    ...(!clearNotes && { notes }),
    church: { ...row.church, city: 'City from a later edit' } };
  const stored = { ...opening, metadata: { ...opening.metadata!, revision: 2 }, value: { ...opening.value!, preachDates: [storedRow, originalDates[1]] } };
  harness.replace(stored);
  const reopened = render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <ReopenedSermonHeader capture={() => undefined} />
  </DataDocumentProvider></DataEngineProvider>);
  const readRequest = async () => (await harness.commits.list('owner')).find(item => item.id === request.id);
  if (sameAudience) {
    const keep = await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
    const panel = keep.parentElement?.parentElement;
    expect(panel).toHaveTextContent('calendar.audience · ' + audience);
    expect(panel).toHaveTextContent('calendar.notes · ' + (notes || 'dataSync.emptyField'));
    if (editDay) expect(panel).toHaveTextContent('calendar.date · 6 Oct 2099');
    fireEvent.click(keep);
    await waitFor(async () => expect(await readRequest()).toMatchObject({ state: 'cancelled' }));
    expect(harness.transport.send).toHaveBeenCalledTimes(1);
    expect(harness.read(resource)).toEqual(stored);
  } else {
    await screen.findByText('dataSync.phase.refused');
    await act(settleEngine);
    expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
    expect(await readRequest()).toMatchObject({ state: 'refused' });
  }
  reopened.unmount();
});

it.each([
  { scenario: 'matching city of the same church', field: 'churchCity', accepted: true, clearsCity: false },
  { scenario: 'cleared city of the same church', field: 'churchCity', accepted: true, clearsCity: true },
  { scenario: 'the same city of another church', field: 'churchCity', accepted: false, clearsCity: false },
  { scenario: 'the whole church and its city', field: 'church', accepted: true, clearsCity: false },
  { scenario: 'the same church with a different city', field: 'church', accepted: false, clearsCity: false },
] as const)('confirms the calendar church only with the exact selected place ($scenario)', async ({ field, accepted, clearsCity }) => {
  const row = { ...originalDates[0], church: { ...church, city: 'Town' } };
  const opening = { ...original, value: { ...original.value!, preachDates: [row, originalDates[1]], isPreached: false } };
  const harness = membershipEngineHarness([opening]);
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({
    recoveryPresence: { hold: () => () => undefined, held: async () => false },
  }));
  jest.mocked(harness.transport.send).mockImplementationOnce(async command =>
    ({ kind: 'refused', operationId: command.operationId, code: 'invalid-document' }));
  const view = render(<CalendarEditor rowId={row.id} />);
  const city = await screen.findByLabelText('calendar.city');
  await waitFor(() => expect(city).toBeEnabled());
  const newCity = clearsCity ? '' : 'Boston';
  if (field === 'churchCity') {
    fireEvent.change(city, { target: { value: newCity } });
  } else {
    fireEvent.change(screen.getByRole('combobox', { name: 'calendar.church' }), { target: { value: 'O' } });
    fireEvent.pointerDown(await screen.findByRole('option', { name: /Other chapel/ }));
  }
  await waitFor(() => expect(screen.getByRole('button', { name: 'buttons.save' })).toBeEnabled());
  await save();
  await waitFor(async () => expect(await harness.commits.list('owner')).toEqual(
    expect.arrayContaining([expect.objectContaining({ state: 'refused' })])));
  const [request] = await harness.commits.list('owner');
  expect(request.command).toMatchObject({ preachDateFieldActions: { [field]: { rowId: row.id,
    after: field === 'churchCity' ? newCity : mockOtherChurch } } });
  view.unmount();
  await act(settleEngine);

  const storedChurch = field === 'churchCity'
    ? { ...(accepted ? church : mockOtherChurch), ...(!clearsCity && { city: newCity }) }
    : { ...mockOtherChurch, ...(!accepted && { city: 'A later city' }) };
  const stored = { ...opening, metadata: { ...opening.metadata!, revision: 2 }, value: { ...opening.value!,
    preachDates: [{ ...row, church: storedChurch, notes: 'Keep the separately saved note' }, originalDates[1]] } };
  harness.replace(stored);
  const reopened = render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <ReopenedSermonHeader capture={() => undefined} />
    {!accepted && <EnginePreachDateModal sermonId={resource.id} action={{ kind: 'edit', dateId: row.id }} onClose={() => undefined} />}
  </DataDocumentProvider></DataEngineProvider>);
  const readRequest = async () => (await harness.commits.list('owner')).find(item => item.id === request.id);
  if (accepted) {
    const keep = await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
    const preview = field === 'churchCity' ? `Named church · calendar.city · ${newCity || 'dataSync.emptyField'}` : 'calendar.church · Other chapel, Other city';
    expect(keep.parentElement?.parentElement).toHaveTextContent(preview);
    fireEvent.click(keep);
    await waitFor(async () => expect(await readRequest()).toMatchObject({ state: 'cancelled' }));
    expect(harness.transport.send).toHaveBeenCalledTimes(1);
    expect(harness.read(resource)).toEqual(stored);
  } else {
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('dataSync.phase.refused');
    await act(settleEngine);
    expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
    expect(await readRequest()).toMatchObject({ state: 'refused' });
    if (field === 'churchCity') {
      const choices = await dialog.findByRole('combobox', { name: 'dataSync.recoveryLabel' });
      const draft = within(choices).getByRole('option', { name: 'Opening' });
      fireEvent.change(choices, { target: { value: (draft as HTMLOptionElement).value } });
      expect(await dialog.findByText(/Named church, Boston/)).toBeVisible();
    }
  }
  reopened.unmount();
});

it.each(['both saved', 'both saved with provisional time', 'verse differs', 'date and both texts match', 'mixed date differs',
  'mixed verse differs', 'date changed before choosing', 'a later heading draft', 'heading opened during discovery'] as const)(
  'offers the saved title and verse together only if both fields match (%s)', async outcome => {
  const { harness, view } = setup();
  const title = await ready();
  const edited = { title: 'The new sermon title', verse: 'Luke 5:4' };
  const lateDate = outcome === 'date changed before choosing';
  const withDate = lateDate || outcome === 'date and both texts match' || outcome === 'mixed date differs' || outcome === 'mixed verse differs';
  jest.mocked(harness.transport.send).mockImplementationOnce(async command =>
    ({ kind: 'refused', operationId: command.operationId, code: 'invalid-document' }));
  fireEvent.change(title, { target: { value: edited.title } });
  fireEvent.change(screen.getByLabelText('addSermon.verseLabel'), { target: { value: edited.verse } });
  if (withDate) fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: '2099-10-06' } });
  const provisional = outcome === 'both saved with provisional time' || outcome === 'date and both texts match';
  const time = { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_060_004, provisionalOffsetMs: 0 };
  const clock = provisional ? jest.spyOn(actionClock, 'capture').mockReturnValue(time) : undefined;
  try { await save(); } finally { clock?.mockRestore(); }
  await waitFor(async () => expect(await harness.commits.list('owner')).toEqual(
    expect.arrayContaining([expect.objectContaining({ state: 'refused' })])));
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
  expect(jest.mocked(harness.transport.send).mock.calls[0][0]).toMatchObject({ kind: 'update',
    changes: expect.arrayContaining(Object.entries(edited).map(([field, value]) =>
      expect.objectContaining({ path: [field], after: { exists: true, value } }))) });
  if (provisional) expect(jest.mocked(harness.transport.send).mock.calls[0][0]).toMatchObject({ provisionalActionTimes: expect.arrayContaining([
    { path: ['sermonTitleAction', 'time'], stamp: time }, { path: ['sermonVerseAction', 'time'], stamp: time },
    ...(withDate ? [{ path: ['preachDateAction', 'time'], stamp: time }] : []),
  ]) });
  view.unmount();
  await act(async () => { await settleEngine(); });
  const saved = { ...original, metadata: { ...original.metadata!, revision: 2 }, value: { ...original.value!, ...edited,
    ...((outcome === 'verse differs' || outcome === 'mixed verse differs') && { verse: 'Luke 5:5' }),
    ...(withDate && { preachDates: [{ ...originalDates[0], date: outcome === 'mixed date differs' ? '2099-10-07' : '2099-10-06',
      notes: 'Independent Calendar note' }, originalDates[1]] }) } };
  const newer = { ...saved, metadata: { ...saved.metadata, revision: 3 }, value: { ...saved.value,
    preachDates: [{ ...originalDates[0], date: '2099-10-09', notes: 'A newer calendar note' }, originalDates[1]],
  } };
  harness.replace(saved);
  const manualScopes = createIndexedDbManualScopes();
  const releaseList = deferred();
  let current: ReturnType<typeof useSermonCoreDataDocument> | undefined;
  let listingStarted = false;
  if (outcome === 'heading opened during discovery') {
    const list = manualScopes.list.bind(manualScopes);
    jest.spyOn(manualScopes, 'list').mockImplementation(async (...args) => {
      if (current?.titleBinding.ready && !listingStarted) {
        listingStarted = true;
        await releaseList.promise;
      }
      return list(...args);
    });
  }
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({
    manualScopes,
    recoveryPresence: { hold: () => () => undefined, held: async () => false },
  }));

  const reopened = render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <ReopenedSermonHeader capture={core => { current = core; }} />
  </DataDocumentProvider></DataEngineProvider>);
  try {
    if (lateDate) {
      await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
      const keep = current!.headerRecovery!.recoveryChoices.find(choice => choice.keepServer)?.keepServer;
      expect(keep).toBeDefined();
      harness.replace(newer);
      await act(async () => { await expect(keep!()).rejects.toMatchObject({ code: 'decision-changed' }); });
      expect(await harness.commits.list('owner')).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'refused' })]));
    } else if (outcome === 'both saved' || provisional) {
      const keep = await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
      if (withDate) expect(keep.parentElement?.parentElement).toHaveTextContent('addSermon.plannedDateLabel · 6 Oct 2099');
      expect(screen.queryByRole('button', { name: 'dataSync.acceptRemote' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'dataSync.recover' })).not.toBeInTheDocument();
      const entered = deferred(), release = deferred();
      const finish = CommitQueue.prototype.finishCancellation;
      const paused = jest.spyOn(CommitQueue.prototype, 'finishCancellation').mockImplementationOnce(async function (this: CommitQueue, editorId, ids) {
        entered.resolve();
        await release.promise;
        return finish.call(this, editorId, ids);
      });
      try {
        fireEvent.click(keep);
        await act(async () => { await entered.promise; await settleEngine(); });
        await waitFor(() => expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument());
        await act(async () => { release.resolve(); await settleEngine(); });
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      } finally {
        release.resolve();
        paused.mockRestore();
      }
      await waitFor(async () => expect(await harness.commits.list('owner')).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ state: 'refused' })])));
      expect(await screen.findByRole('heading', { name: edited.title })).toBeInTheDocument();
      expect(screen.getByText(edited.verse)).toBeInTheDocument();
    } else if (outcome === 'heading opened during discovery') {
      await waitFor(() => expect(listingStarted).toBe(true));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Edit heading' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Edit heading' }));
      await screen.findByRole('textbox', { name: 'Heading draft' });
      await act(async () => { releaseList.resolve(); await settleEngine(); });
      expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel heading edit' }));
      expect(await screen.findByRole('button', { name: 'dataSync.keepServerVersion' })).toBeEnabled();
    } else if (outcome === 'a later heading draft') {
      await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
      const keep = current!.headerRecovery!.recoveryChoices.find(choice => choice.keepServer)?.keepServer;
      expect(keep).toBeDefined();
      fireEvent.click(screen.getByRole('button', { name: 'Edit heading' }));
      const newTitle = await screen.findByRole('textbox', { name: 'Heading draft' });
      fireEvent.change(newTitle, { target: { value: 'Later words in the heading' } });
      await act(async () => { await settleEngine(); });
      expect(newTitle).toHaveValue('Later words in the heading');
      expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
      await act(async () => { await expect(keep!()).rejects.toMatchObject({ code: 'decision-changed' }); });
      expect(newTitle).toHaveValue('Later words in the heading');
      expect(await harness.commits.list('owner')).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'refused' })]));
    } else {
      expect(await screen.findByRole('button', { name: 'dataSync.acceptRemote' })).toBeEnabled();
      await act(async () => { await settleEngine(); });
      expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
      expect(await harness.commits.list('owner')).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'refused' })]));
    }
    expect(harness.read(resource)).toEqual(lateDate ? newer : saved);
    expect(harness.transport.send).toHaveBeenCalledTimes(1);
  } finally { releaseList.resolve(); reopened.unmount(); }
});

it('pins the actual document, keeps the selected date identity across reorder and saves metadata/date in one command', async () => {
  const { harness, view } = setup(); const title = await ready();
  expect(title).toHaveValue('Opening');
  fireEvent.change(title, { target: { value: 'Edited' } });
  fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: '2099-10-08' } });
  await act(async () => { await settleEngine(); });
  fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: '2099-10-09' } });
  expect(harness.transport.send).not.toHaveBeenCalled(); await save();
  await act(async () => { await harness.engine.retry(); await settleEngine(); });
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
  expect(harness.read(resource).value).toMatchObject({ title: 'Edited', preachDates: [
    { id: 'first', date: '2099-10-09' }, { id: 'second', date: '2099-10-04' },
  ] });
  view.unmount();
});

it.each(['saved church', 'saved clearance', 'saved with a provisional clock', 'different city', 'saved church and day',
  'calendar church filled exactly', 'calendar fill conflict was settled', 'calendar church differs', 'calendar fill row replaced',
  'calendar fill and new day match', 'calendar fill with a different stored day', 'calendar fill and day conflict settled',
  'calendar day fills a church already named on the sermon'] as const)(
  'keeps an already saved closed church edit only with its exact scope (%s)', async outcome => {
    const clears = outcome === 'saved clearance';
    const dayConflict = outcome === 'calendar fill and day conflict settled';
    const fillConflict = outcome === 'calendar fill conflict was settled' || dayConflict;
    const impliedChurch = outcome === 'calendar day fills a church already named on the sermon';
    const exactFill = outcome === 'calendar church filled exactly' || outcome === 'calendar fill and new day match' || fillConflict || impliedChurch;
    const fillsDate = outcome.startsWith('calendar ');
    const changesDay = outcome === 'saved church and day' || outcome === 'calendar fill and new day match'
      || outcome === 'calendar fill with a different stored day' || dayConflict || impliedChurch;
    const openingDates = [{ ...originalDates[0], church: fillsDate ? unspecifiedChurch : church }, originalDates[1]];
    const opening = { ...original, value: { ...original.value!, church: impliedChurch ? mockOtherChurch : church, preachDates: openingDates } };
    const { harness, view } = setup(opening);
    await ready();
    const picker = screen.getByRole('combobox', { name: 'calendar.church' });
    if (!impliedChurch) {
      fireEvent.change(picker, { target: { value: clears ? '' : 'O' } });
      if (!clears) fireEvent.pointerDown(await screen.findByRole('option', { name: /Other chapel/ }));
    }
    if (changesDay) fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: '2099-10-06' } });
    jest.mocked(harness.transport.send).mockImplementationOnce(async command => fillConflict
      ? { kind: 'conflict', operationId: command.operationId, snapshot: { ...opening, metadata: { ...original.metadata!, revision: 2 } },
        conflicts: dayConflict ? [{ path: ['preachDates', 'id:first', 'date'], base: { exists: true, value: originalDates[0].date },
          mine: { exists: true, value: '2099-10-06' }, theirs: { exists: true, value: originalDates[0].date } }]
          : [{ path: ['preachDates', 'id:first', 'church'], base: { exists: true, value: unspecifiedChurch },
            mine: { exists: true, value: mockOtherChurch }, theirs: { exists: true, value: unspecifiedChurch } }] }
      : { kind: 'refused', operationId: command.operationId, code: 'invalid-document' });
    const provisional = outcome === 'saved with a provisional clock';
    const time = { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_060_004, ...(provisional && { provisionalOffsetMs: 0 }) };
    const clock = provisional || dayConflict ? jest.spyOn(actionClock, 'capture').mockReturnValue(time) : undefined;
    try { await save(); } finally { clock?.mockRestore(); }
    const failedState = fillConflict ? 'conflict' : 'refused';
    await waitFor(async () => expect(await harness.commits.list('owner')).toEqual(
      expect.arrayContaining([expect.objectContaining({ state: failedState })])));
    const sent = jest.mocked(harness.transport.send).mock.calls[0][0];
    if (!impliedChurch) expect(sent).toMatchObject({ kind: 'update', changes: expect.arrayContaining([expect.objectContaining({ path: ['church'],
      after: clears ? { exists: false } : { exists: true, value: mockOtherChurch },
    })]) });
    if (impliedChurch) expect(sent).not.toMatchObject({ changes: expect.arrayContaining([expect.objectContaining({ path: ['church'] })]) });
    if (fillsDate) expect(sent).toMatchObject({ sermonChurchFill: { rowId: 'first', church: mockOtherChurch }, sermonTextObservedRevision: 1 });
    if (changesDay) expect(sent).toMatchObject({ changes: expect.arrayContaining([expect.objectContaining({ path: ['preachDates'],
      after: { exists: true, value: expect.arrayContaining([expect.objectContaining({ id: 'first', date: '2099-10-06',
        church: fillsDate ? mockOtherChurch : church })]) },
    })]) });
    if (provisional) expect(sent).toMatchObject({ provisionalActionTimes: [{ path: ['sermonChurchAction', 'time'], stamp: time }] });
    view.unmount();
    await act(async () => { await settleEngine(); });

    const storedDate = fillsDate ? { ...openingDates[0], notes: 'An independent note on this calendar entry',
      church: outcome === 'calendar church differs' ? { ...mockOtherChurch, city: 'Different calendar city' } : mockOtherChurch,
      ...(outcome === 'calendar fill row replaced' && { createdAt: 'a new entry' }),
      ...(changesDay && { date: outcome === 'calendar fill with a different stored day' ? '2099-10-07' : '2099-10-06' }) }
      : { ...openingDates[0], notes: 'A note stored in Calendar', ...(changesDay && { date: '2099-10-06',
        church: { id: 'calendar-church', name: 'Independently named in Calendar' } }) };
    const storedDates = [storedDate, openingDates[1]];
    const value: DocumentData = { ...opening.value, preachDates: storedDates };
    if (clears) delete value.church;
    else if (impliedChurch) value.church = { id: 'later-church', name: 'Sermon church chosen later' };
    else value.church = outcome === 'different city' ? { ...mockOtherChurch, city: 'Different city' } : mockOtherChurch;
    const stored = { ...opening, metadata: { ...original.metadata!, revision: fillConflict ? 3 : 2 }, value };
    if (exactFill) {
      const [entry] = await createIndexedDbManualScopes().list('owner', resource);
      const [request] = await harness.commits.list('owner');
      if (request.command?.kind !== 'update') throw new Error('The form did not capture an update');
      const { sermonTextObservedRevision, ...withoutOpening } = request.command;
      expect(sermonTextObservedRevision).toBe(1);
      expect(closedManualSave(entry, { ...request, command: withoutOpening })).toBeUndefined();
      expect(closedManualSave(entry, { ...request, command: { ...withoutOpening, sermonTextObservedRevision: 2 } })).toBeUndefined();
    }
    harness.replace(stored);
    jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({
      recoveryPresence: { hold: () => () => undefined, held: async () => false },
    }));
    let reopenedState: ReturnType<typeof useSermonCoreDataDocument> | undefined;
    const reopened = render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
      <ReopenedSermonHeader capture={state => { reopenedState = state; }} />
    </DataDocumentProvider></DataEngineProvider>);
    try {
      if (outcome === 'different city' || (fillsDate && !exactFill)) {
        expect(await screen.findByRole('button', { name: 'dataSync.acceptRemote' })).toBeEnabled();
        await act(async () => { await settleEngine(); });
        expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
      } else {
        const keep = await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
        const preview = clears ? 'calendar.unspecifiedChurch' : 'calendar.church · Other chapel, Other city';
        if (changesDay || exactFill) expect(keep.parentElement?.parentElement).toHaveTextContent(preview);
        else expect(screen.getByText(preview)).toBeVisible();
        if (exactFill) expect(keep.parentElement?.parentElement).toHaveTextContent('calendar.title · calendar.church · Other chapel, Other city');
        if (exactFill && changesDay) expect(keep.parentElement?.parentElement).toHaveTextContent('addSermon.plannedDateLabel · 6 Oct 2099');
        fireEvent.click(keep);
        await waitFor(async () => expect(await harness.commits.list('owner')).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ state: failedState })])));
        await waitFor(() => expect(keep).not.toBeInTheDocument());
        if (impliedChurch) expect(reopenedState?.confirmed?.value?.church).toEqual(value.church);
      }
      expect(harness.read(resource)).toEqual(stored);
      expect(harness.transport.send).toHaveBeenCalledTimes(1);
    } finally { reopened.unmount(); }
  },
);

it.each(['saved day', 'cleared day', 'saved provisional day', 'saved without a clock', 'saved legacy day', 'resolved conflict',
  'verse conflict with the same legacy day',
  'different day', 'replaced row', 'missing row', 'new saved row', 'new named row', 'new row without an opening list',
  'new row beside an older entry', 'new row with a different identity', 'new row with a different birth',
  'new row with a different church', 'new row with a different status'] as const)(
  'settles a closed planned-day Save only for the same calendar entry (%s)', async outcome => {
    const clear = outcome === 'cleared day', adds = outcome.startsWith('new ');
    const namedRow = outcome === 'new named row';
    const noOpeningList = outcome === 'new row without an opening list';
    const afterOlderEntry = outcome === 'new row beside an older entry';
    const savedNew = outcome === 'new saved row' || namedRow || noOpeningList || afterOlderEntry;
    const day = clear ? '' : '2099-10-06';
    const initialValue: DocumentData = { ...original.value!, ...(adds && {
      preachDates: afterOlderEntry ? [{ ...originalDates[0], date: '2000-10-03', status: 'preached' }] : [],
      ...(namedRow && { church }),
    }) };
    if (noOpeningList) delete initialValue.preachDates;
    const opening = { ...original, value: initialValue };
    const { harness, view } = setup(opening);
    await ready();
    fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: day } });
    const mixedConflict = outcome === 'verse conflict with the same legacy day';
    if (mixedConflict) fireEvent.change(screen.getByLabelText('addSermon.verseLabel'), { target: { value: 'Luke 5:4' } });
    const conflicted = outcome === 'resolved conflict' || mixedConflict;
    const returned = { ...opening, metadata: { ...original.metadata!, revision: 2 },
      value: mixedConflict ? { ...opening.value!, verse: 'Luke 5:5' }
        : { ...opening.value!, preachDates: [{ ...originalDates[0], date: '2099-10-07' }, originalDates[1]] } };
    jest.mocked(harness.transport.send).mockImplementationOnce(async command => conflicted
      ? { kind: 'conflict', operationId: command.operationId, snapshot: returned,
        conflicts: mixedConflict ? [{ path: ['verse'], base: { exists: true, value: 'Romans 1' },
          mine: { exists: true, value: 'Luke 5:4' }, theirs: { exists: true, value: 'Luke 5:5' } }]
        : [{ path: ['preachDates', 'id:first', 'date'], base: { exists: true, value: originalDates[0].date },
          mine: { exists: true, value: day }, theirs: { exists: true, value: '2099-10-07' } }] }
      : { kind: 'refused', operationId: command.operationId, code: 'invalid-document' });
    const provisional = outcome === 'saved provisional day';
    const clockless = outcome === 'saved without a clock';
    const legacy = outcome === 'saved legacy day' || mixedConflict;
    const time = { earliestMs: 1_800_000_000_000, latestMs: 1_800_000_060_004, ...(provisional && { provisionalOffsetMs: 0 }) };
    const clock = jest.spyOn(actionClock, 'capture').mockReturnValue(clockless ? undefined : time);
    try { await save(); } finally { clock.mockRestore(); }
    const failedState = conflicted ? 'conflict' : 'refused';
    await waitFor(async () => expect(await harness.commits.list('owner')).toEqual(
      expect.arrayContaining([expect.objectContaining({ state: failedState })])));
    const sent = jest.mocked(harness.transport.send).mock.calls[0][0];
    if (sent.kind !== 'update') throw new Error('The form did not update the sermon');
    const sentDates = sent.changes.find(change => change.path[0] === 'preachDates')?.after.value;
    if (!Array.isArray(sentDates)) throw new Error('The form did not send calendar entries');
    expect(sentDates).toEqual(expect.arrayContaining([expect.objectContaining({ date: day })]));
    if (clockless) expect(sent.preachDateAction).toBeUndefined();
    else if (!adds) expect(sent.preachDateAction).toMatchObject({ rowId: 'first', after: day });
    if (provisional) expect(sent.provisionalActionTimes).toEqual([{ path: ['preachDateAction', 'time'], stamp: time }]);
    if (namedRow) expect(sent.sermonChurchFill).toMatchObject({ church });
    view.unmount();
    await act(async () => { await settleEngine(); });

    const savedDay = outcome === 'different day' ? '2099-10-07' : legacy ? day + 'T00:00:00.000Z' : day;
    const storedDate = { ...originalDates[0], date: savedDay,
      notes: 'Independently updated in Calendar', ...(outcome === 'replaced row' && { createdAt: 'another time' }) };
    const storedNewDates = sentDates.map((row, index) => {
      if (index !== sentDates.length - 1) return row;
      if (!object(row)) throw new Error('The form did not send a calendar entry');
      return { ...row, notes: 'Calendar note added later',
        ...(outcome === 'new row with a different identity' && { id: 'different-entry' }),
        ...(outcome === 'new row with a different birth' && { createdAt: 'a different time' }),
        ...(outcome === 'new row with a different church' && { church: mockOtherChurch }),
        ...(outcome === 'new row with a different status' && { status: 'preached' }),
      };
    });
    const stored = { ...opening, metadata: { ...original.metadata!, revision: conflicted ? 3 : 2 }, value: { ...opening.value!,
      preachDates: adds ? storedNewDates : [...(outcome === 'missing row' ? [] : [storedDate]), originalDates[1]],
      ...(mixedConflict && { verse: 'Luke 5:4' }),
    } };
    if (outcome === 'saved day') {
      const [source] = await createIndexedDbManualScopes().list('owner', resource);
      const failed = (await harness.commits.list('owner')).find(request => request.id === sent.operationId);
      const proof = closedManualSave(source, failed);
      expect(proof).toBeDefined();
      const sameRevisionCache = { ...stored, value: { ...stored.value,
        preachDates: [{ ...storedDate, notes: 'Stale local note under the same revision' }, originalDates[1]],
      } };
      expect(latestMatchingManualSave(source, proof!, stored, [sameRevisionCache])).toEqual(stored);
    }
    harness.replace(stored);
    jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({
      recoveryPresence: { hold: () => () => undefined, held: async () => false },
    }));
    const reopened = render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
      <ReopenedSermonHeader capture={() => undefined} />
    </DataDocumentProvider></DataEngineProvider>);
    try {
      if (outcome === 'saved day' || clear || provisional || clockless || legacy || conflicted || savedNew) {
        const keep = await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
        const preview = clear ? 'calendar.dateNotSet' : 'addSermon.plannedDateLabel · 6 Oct 2099';
        if (mixedConflict || savedNew) expect(keep.parentElement?.parentElement).toHaveTextContent(preview);
        else expect(screen.getByText(preview)).toBeVisible();
        fireEvent.click(keep);
        await waitFor(async () => expect(await harness.commits.list('owner')).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ state: failedState })])));
        await waitFor(() => expect(keep).not.toBeInTheDocument());
      } else {
        expect(await screen.findByRole('button', { name: 'dataSync.acceptRemote' })).toBeEnabled();
        await act(async () => { await settleEngine(); });
        expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
      }
      expect(harness.read(resource)).toEqual(stored);
      expect(harness.transport.send).toHaveBeenCalledTimes(1);
    } finally { reopened.unmount(); }
  },
);

it.each([
  { scenario: 'an existing unnamed date', openingChurch: unspecifiedChurch, expected: mockOtherChurch },
  { scenario: 'a newly staged date', openingChurch: undefined, expected: mockOtherChurch },
  { scenario: 'an explicitly named date', openingChurch: church, expected: church },
])('stores the final choice for $scenario without touching other dates', async ({ openingChurch, expected }) => {
  const { harness, view } = setup({ ...original, value: { ...original.value!, preachDates: [
    ...(openingChurch ? [{ ...originalDates[0], church: openingChurch, notes: 'Keep this note' }] : []),
    { ...originalDates[1], status: 'preached' },
  ] } });
  await ready();
  const picker = screen.getByRole('combobox', { name: 'calendar.church' });
  fireEvent.change(picker, { target: { value: 'O' } });
  if (!openingChurch) fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: '2099-10-03' } });
  fireEvent.pointerDown(await screen.findByRole('option', { name: /Other chapel/ }));
  expect(picker).toHaveValue('Other chapel');
  expect(harness.transport.send).not.toHaveBeenCalled();
  await save();
  await act(async () => { await harness.engine.retry(); await settleEngine(); });
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
  expect(harness.read(resource).value).toMatchObject({ church: mockOtherChurch });
  const stored = harness.read(resource).value?.preachDates as unknown as PreachDate[];
  const date = stored.find(row => row.date === '2099-10-03');
  expect(date?.church).toEqual(expected);
  if (openingChurch) expect(date).toMatchObject({ id: 'first', notes: 'Keep this note', createdAt: 'now' });
  expect(stored.find(row => row.id === 'second')).toEqual({ ...originalDates[1], status: 'preached' });
  view.unmount();
});

it('keeps an unnamed date unnamed after typing and clearing the church before Save', async () => {
  const unnamed = { ...originalDates[0], church: unspecifiedChurch, notes: 'Keep this note' };
  const { harness, view } = setup({ ...original, value: { ...original.value!, preachDates: [unnamed, originalDates[1]] } });
  const title = await ready();
  const picker = screen.getByRole('combobox', { name: 'calendar.church' });
  fireEvent.change(picker, { target: { value: 'O' } });
  fireEvent.change(picker, { target: { value: '' } });
  fireEvent.change(title, { target: { value: 'Only title changed' } });
  await save();
  await act(async () => { await harness.engine.retry(); await settleEngine(); });
  expect(harness.read(resource).value).toMatchObject({ title: 'Only title changed', preachDates: [unnamed, originalDates[1]] });
  expect(harness.read(resource).value).not.toHaveProperty('church');
  view.unmount();
});

it('uses the same explicit Save time for the edited title, passage, church and planned day', async () => {
  const time = { earliestMs: 1_800_000_000_005, latestMs: 1_800_000_000_012 };
  const capture = jest.spyOn(actionClock, 'capture').mockReturnValue(time);
  const { harness, view } = setup();
  try {
    const title = await ready();
    fireEvent.change(title, { target: { value: '  Revised title  ' } });
    fireEvent.change(screen.getByLabelText('addSermon.verseLabel'), { target: { value: 'Romans 8:1' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'calendar.church' }), { target: { value: 'O' } });
    fireEvent.pointerDown(await screen.findByRole('option', { name: /Other chapel/ }));
    fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: '2099-10-09' } });
    await act(async () => { await settleEngine(); });
    expect(capture).not.toHaveBeenCalled();
    await save();
    await act(async () => { await harness.engine.retry(); await settleEngine(); });
    expect(harness.transport.send).toHaveBeenCalledWith(expect.objectContaining({
      sermonTitleAction: { before: 'Opening', after: 'Revised title', observedRevision: 1, time },
      sermonVerseAction: { observedRevision: 1, time },
      sermonChurchAction: { observedRevision: 1, time },
      preachDateAction: { rowId: 'first', before: '2099-10-03', after: '2099-10-09', observedRevision: 1, time },
    }));
  } finally {
    capture.mockRestore();
    view.unmount();
  }
});

it('recovers an unsent added date after restart and edits the same embedded identity', async () => {
  const { harness, view, Workspace } = setup({ ...original, value: { ...original.value!, preachDates: [] } }); await ready();
  fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: '2099-10-03' } });
  await act(async () => { await settleEngine(); });
  fireEvent.click(screen.getByRole('button', { name: 'common.close' })); view.unmount();
  const restored = render(<Workspace />); await ready();
  const choice = await screen.findByRole('option', { name: 'Opening' });
  fireEvent.change(screen.getByLabelText('dataSync.recoveryLabel'), { target: { value: choice.getAttribute('value') } });
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' }));
  await waitFor(() => expect(screen.getByLabelText('Planned date')).toHaveValue('2099-10-03'));
  fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: '2099-10-05' } });
  expect(harness.transport.send).not.toHaveBeenCalled(); await save();
  await act(async () => { await harness.engine.retry(); await settleEngine(); });
  expect(harness.read(resource).value?.preachDates).toEqual([expect.objectContaining({ date: '2099-10-05' })]); restored.unmount();
});

it.each(['local', 'remote'] as const)('keeps the opening ancestor and resolves %s after reopening the refused form', async choice => {
  const { harness, view } = setup(); const title = await ready();
  fireEvent.change(title, { target: { value: 'My title' } });
  harness.replace({ ...original, value: { ...original.value!, title: 'Their title' }, metadata: { ...original.metadata!, revision: 2 } });
  await act(async () => { await harness.engine.retry(resource); await settleEngine(); });
  expect(title).toHaveValue('My title'); await save();
  await act(async () => { await harness.engine.retry(); await settleEngine(); });
  expect(harness.read(resource).value?.title).toBe('Their title');
  expect((await harness.commits.list('owner')).some(request => request.state === 'conflict')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready();
  await screen.findByText('freshness.conflictDescription');
  const resolution = screen.getByRole('button', { name: choice === 'local' ? 'freshness.conflictKeepMine' : 'freshness.conflictTakeTheirs' });
  await waitFor(() => expect(resolution).toBeEnabled());
  fireEvent.click(resolution);
  if (choice === 'remote') {
    expect(screen.getByLabelText('addSermon.titleLabel')).toHaveValue('My title');
    fireEvent.click(await screen.findByRole('button', { name: 'common.discardText.confirm' }));
  }
  const expected = choice === 'local' ? 'My title' : 'Their title';
  await waitFor(() => expect(screen.queryByText('freshness.conflictDescription')).not.toBeInTheDocument());
  await act(async () => { await harness.engine.retry(); await settleEngine(); });
  await waitFor(() => expect(screen.getByLabelText('addSermon.titleLabel')).toHaveValue(expected));
  expect(harness.read(resource).value?.title).toBe(expected);
  expect(screen.getByLabelText('addSermon.titleLabel')).toBeEnabled(); view.unmount();
});


it('cancels typed metadata and planned dates without submitting or offering cancelled input on reopening', async () => {
  const { harness, view } = setup(); const title = await ready();
  fireEvent.change(title, { target: { value: 'Cancelled title' } });
  fireEvent.change(screen.getByLabelText('Planned date'), { target: { value: '2099-11-01' } });
  await act(async () => { await settleEngine(); });
  fireEvent.click(screen.getByRole('button', { name: 'addSermon.cancel' }));
  fireEvent.click(await screen.findByRole('button', { name: 'common.discardChanges.confirm' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready();
  expect(screen.getByLabelText('addSermon.titleLabel')).toHaveValue('Opening');
  expect(screen.getByLabelText('Planned date')).toHaveValue('2099-10-03');
  expect(screen.queryByRole('button', { name: 'dataSync.recover' })).not.toBeInTheDocument();
  expect(await harness.commits.list('owner')).toEqual([]); expect(harness.transport.send).not.toHaveBeenCalled(); view.unmount();
});

it.each([
  { choice: 'local', verseOrder: 'none' }, { choice: 'stored', verseOrder: 'none' },
  { choice: 'local', verseOrder: 'settled' }, { choice: 'stored', verseOrder: 'settled' },
  { choice: 'local', verseOrder: 'queued' }, { choice: 'stored', verseOrder: 'queued' },
])('shows a returned title and keeps $choice without changing independent chronology ($verseOrder)', async ({ choice, verseOrder }) => {
  const mine = 'Title written on the phone';
  const newVerse = 'John 3:16';
  const firstDay = '2099-10-08';
  const deskDay = '2099-10-11';
  const oldTime = { earliestMs: 1_800_000_000_005, latestMs: 1_800_000_000_012 };
  const choiceTime = { earliestMs: 1_800_000_000_080, latestMs: 1_800_000_000_090 };
  const deskVerse = 'Mark 1:2';
  const ordered = verseOrder !== 'none';
  const openingRow = { ...originalDates[0], church: unspecifiedChurch };
  const opening = { ...original, value: { ...original.value!, preachDates: [openingRow, originalDates[1]] } };
  const deskChurch = { id: 'desk-church', name: 'Desktop chapel', city: '' };
  const returned = { ...opening, value: { ...opening.value, church: deskChurch, ...(ordered && { verse: deskVerse,
    preachDates: [{ ...openingRow, date: deskDay }, originalDates[1]] }) },
    metadata: { ...original.metadata!, revision: 3 } };
  const harness = membershipEngineHarness([opening]);
  const browser = harness.createBrowser();
  browser.engine.setOwner('owner');
  browser.engine.setOnline(false);
  try {
    const source = await browser.engine.openEditor(resource, editorIdentity('original-tab', resource, 'sermon', 'source'));
    const form = source.form('sermon-metadata', SERMON_METADATA_SELECTION);
    await form.begin();
    await form.save(value => ({ ...value, title: mine, verse: newVerse,
      church: mockOtherChurch, preachDates: [{ ...openingRow, date: firstDay, church: mockOtherChurch }, originalDates[1]] }),
    { documentMetadata: { time: oldTime, dateAction: { rowId: 'first', after: firstDay, time: oldTime } } });
    harness.replace(returned);
    jest.mocked(harness.transport.send).mockImplementationOnce(async ({ operationId }) => ({ kind: 'conflict', operationId, snapshot: returned,
      conflicts: [{ path: ['title'], base: { exists: true, value: original.value!.title },
        mine: { exists: true, value: mine }, theirs: { exists: true, value: original.value!.title } },
      { path: ['church'], code: 'sermon-metadata-settled', base: { exists: false },
        mine: { exists: true, value: mockOtherChurch }, theirs: { exists: true, value: deskChurch } },
      ...(ordered ? [{ path: ['verse'], code: 'sermon-metadata-' + verseOrder, base: { exists: true, value: original.value!.verse },
        mine: { exists: true, value: newVerse }, theirs: { exists: true, value: deskVerse } },
      { path: ['preachDates', 'id:first', 'date'], code: 'sermon-metadata-' + verseOrder, base: { exists: true, value: openingRow.date },
        mine: { exists: true, value: firstDay }, theirs: { exists: true, value: deskDay } }] : [])] }));
    browser.engine.setOnline(true);
    await browser.engine.retry();
    await waitFor(() => expect(source.getState().result?.kind).toBe('conflict'));
  } finally { browser.dispose(); }

  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <EngineEditSermonModal sermonId="sermon" onClose={jest.fn()} />
  </DataDocumentProvider></DataEngineProvider>);
  expect(await screen.findByDisplayValue(mine)).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'dataSync.reviewSavedChange' }));
  const panel = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(within(panel).getByText(mine)).toBeVisible();
  expect(within(panel).getByText(String(original.value!.title))).toBeVisible();
  const readChoiceTime = jest.spyOn(actionClock, 'capture').mockReturnValue(choiceTime);
  try {
    fireEvent.click(within(panel).getByRole('button', { name: choice === 'local' ? 'freshness.conflictKeepMine' : 'dataSync.useStoredVersion' }));
    if (choice === 'stored') fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
    await waitFor(() => expect(harness.read(resource).value).toMatchObject({ title: choice === 'local' ? mine : original.value!.title,
      verse: verseOrder === 'settled' ? deskVerse : newVerse, church: deskChurch,
      preachDates: [{ ...openingRow, date: verseOrder === 'settled' ? deskDay : firstDay }, originalDates[1]] }));
    if (choice === 'stored' && verseOrder === 'settled') {
      await waitFor(() => expect(panel).not.toBeInTheDocument());
      expect(harness.transport.send).toHaveBeenCalledTimes(1);
      return;
    }
    const replacement = jest.mocked(harness.transport.send).mock.calls.at(-1)?.[0];
    if (replacement?.kind !== 'update') throw new Error('Missing replacement command');
    expect(replacement.sermonTitleAction?.time).toEqual(choice === 'local' ? choiceTime : undefined);
    expect(replacement.sermonVerseAction).toEqual(verseOrder === 'settled' ? undefined : { time: oldTime, observedRevision: 1 });
    expect(replacement.sermonChurchAction).toBeUndefined();
    if (verseOrder === 'settled') expect(replacement.preachDateAction).toBeUndefined();
    else expect(replacement.preachDateAction).toMatchObject({ rowId: 'first', after: firstDay, observedRevision: 1, time: oldTime });
  } finally {
    readChoiceTime.mockRestore();
  }
});

it.each([
  { choice: 'local', titleOrder: 'settled', changedDuring: null },
  { choice: 'stored', titleOrder: 'queued', changedDuring: null },
  { choice: 'local', titleOrder: 'settled', changedDuring: 'comparison' },
  { choice: 'local', titleOrder: 'settled', changedDuring: 'delivery' },
])('compares a restored passage and keeps the ordered title ($choice, $titleOrder, changed during $changedDuring)', async ({ choice, titleOrder, changedDuring }) => {
  const mine = 'Romans 8:1 — A note from the phone';
  const previousTime = { earliestMs: 1_800_000_000_005, latestMs: 1_800_000_000_012 };
  const chosenTime = { earliestMs: 1_800_000_000_080, latestMs: 1_800_000_000_090 };
  const phoneTitle = 'Phone title';
  const desktopTitle = 'Desktop title';
  const laterDate = { ...originalDates[0], date: '2099-10-08' };
  const stored = { ...original, metadata: { ...original.metadata!, revision: 3 },
    value: { ...original.value!, title: desktopTitle, preachDates: [laterDate, originalDates[1]] } };
  const harness = membershipEngineHarness([original]);
  const browser = harness.createBrowser();
  browser.engine.setOwner('owner');
  browser.engine.setOnline(false);
  const field = (value: string) => ({ exists: true, value });
  try {
    const source = await browser.engine.openEditor(resource, browser.editorId(resource, 'sermon'));
    const form = source.form('sermon-metadata', SERMON_METADATA_SELECTION);
    await form.begin();
    await form.save(value => ({ ...value, verse: mine, title: phoneTitle }), { documentMetadata: { time: previousTime } });
    harness.replace(stored);
    jest.mocked(harness.transport.send).mockImplementationOnce(async ({ operationId }) => ({
      kind: 'conflict', operationId, snapshot: stored,
      conflicts: [
        { path: ['verse'], base: field('Romans 1'), mine: field(mine), theirs: field('Romans 1') },
        { path: ['title'], code: 'sermon-metadata-' + titleOrder, base: field('Opening'), mine: field(phoneTitle), theirs: field(desktopTitle) },
      ],
    }));
    browser.engine.setOnline(true);
    await browser.engine.retry();
    await waitFor(() => expect(source.getState().result?.kind).toBe('conflict'));
  } finally { browser.dispose(); }
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <EngineEditSermonModal sermonId="sermon" onClose={jest.fn()} />
  </DataDocumentProvider></DataEngineProvider>);
  expect(await screen.findByDisplayValue(mine)).toBeInTheDocument();
  const panel = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(within(panel).getByText(mine)).toBeVisible();
  expect(within(panel).getByText('Romans 1')).toBeVisible();
  const clock = jest.spyOn(actionClock, 'capture').mockReturnValue(chosenTime);
  try {
    const newerPassage = 'Mark 1:2';
    const newer = { ...stored, value: { ...stored.value!, verse: newerPassage },
      metadata: { ...stored.metadata!, revision: 4 } };
    if (changedDuring === 'comparison') harness.replace(newer);
    if (changedDuring === 'delivery') {
      jest.mocked(harness.transport.send).mockImplementationOnce(async ({ operationId }) => {
        harness.replace(newer);
        return { kind: 'conflict', operationId, snapshot: newer, conflicts: [
          { path: ['verse'], code: 'sermon-verse-review-changed', base: field('Romans 1'), mine: field(mine), theirs: field(newerPassage) },
        ] };
      });
    }
    fireEvent.click(within(panel).getByRole('button', { name: choice === 'local' ? 'freshness.conflictKeepMine' : 'dataSync.useStoredVersion' }));
    if (choice === 'stored') fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
    if (changedDuring) {
      const updated = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
      expect(await within(updated).findByText(newerPassage)).toBeVisible();
      expect(harness.transport.send).toHaveBeenCalledTimes(changedDuring === 'comparison' ? 1 : 2);
      expect(harness.read(resource).value?.verse).toBe(newerPassage);
      fireEvent.click(within(updated).getByRole('button', { name: 'freshness.conflictKeepMine' }));
    }
    await waitFor(() => expect(harness.read(resource).value).toMatchObject({
      verse: choice === 'local' ? mine : 'Romans 1', title: titleOrder === 'queued' ? phoneTitle : desktopTitle,
      preachDates: [laterDate, originalDates[1]],
    }));
    const replacement = jest.mocked(harness.transport.send).mock.calls.at(-1)?.[0];
    if (replacement?.kind !== 'update') throw new Error('No replacement');
    expect(replacement.sermonVerseAction).toEqual(choice === 'local'
      ? { time: chosenTime, observedRevision: changedDuring ? 4 : 3, reviewed: true } : undefined);
    expect(replacement.sermonTitleAction).toEqual(titleOrder === 'queued'
      ? { before: desktopTitle, after: phoneTitle, time: previousTime, observedRevision: 1 } : undefined);
  } finally { clock.mockRestore(); }
});

it.each([
  { choice: 'local', clearing: false }, { choice: 'stored', clearing: true },
])('compares a restored church and keeps the independent date church ($choice, clear: $clearing)', async ({ choice, clearing }) => {
  const previousTime = { earliestMs: 1_800_000_000_005, latestMs: 1_800_000_000_012 };
  const chosenTime = { earliestMs: 1_800_000_000_080, latestMs: 1_800_000_000_090 };
  const first = { ...originalDates[0], church: unspecifiedChurch };
  const explicit = { id: 'calendar-church', name: 'Calendar church', city: 'Calendar city' };
  const draftTitle = 'Phone title', savedTitle = 'Desktop title';
  const opening = { ...original, value: { ...original.value!, church, preachDates: [first, originalDates[1]] } };
  const stored = { ...original, metadata: { ...original.metadata!, revision: 3 },
    value: { ...opening.value, title: savedTitle, preachDates: [{ ...first, church: explicit }, originalDates[1]] } };
  const harness = membershipEngineHarness([opening]);
  const browser = harness.createBrowser();
  browser.engine.setOwner('owner');
  browser.engine.setOnline(false);
  const field = (value: string | typeof church | undefined) => value === undefined ? { exists: false } : { exists: true, value };
  try {
    const source = await browser.engine.openEditor(resource, browser.editorId(resource, 'sermon'));
    const form = source.form('sermon-metadata', SERMON_METADATA_SELECTION);
    await form.begin();
    await form.save(current => {
      if (clearing) {
        const next: DocumentData = { ...current, title: draftTitle };
        delete next.church;
        return next;
      }
      return { ...current, title: draftTitle, church: mockOtherChurch, preachDates: [{ ...first, church: mockOtherChurch }, originalDates[1]] };
    }, { documentMetadata: { time: previousTime } });
    harness.replace(stored);
    jest.mocked(harness.transport.send).mockImplementationOnce(async ({ operationId }) => ({
      kind: 'conflict', operationId, snapshot: stored, conflicts: [
        { path: ['church'], base: field(church), mine: field(clearing ? undefined : mockOtherChurch), theirs: field(church) },
        { path: ['title'], code: 'sermon-metadata-queued', base: field('Opening'), mine: field(draftTitle), theirs: field(savedTitle) },
      ],
    }));
    browser.engine.setOnline(true);
    await browser.engine.retry();
    await waitFor(() => expect(source.getState().result?.kind).toBe('conflict'));
  } finally { browser.dispose(); }
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <EngineEditSermonModal sermonId="sermon" onClose={jest.fn()} />
  </DataDocumentProvider></DataEngineProvider>);
  const panel = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(within(panel).getByText(clearing ? 'calendar.unspecifiedChurch' : 'Other chapel, Other city')).toBeVisible();
  expect(within(panel).getByText(church.name)).toBeVisible();
  const clock = jest.spyOn(actionClock, 'capture').mockReturnValue(chosenTime);
  try {
    fireEvent.click(within(panel).getByRole('button', { name: choice === 'local' ? 'dataSync.useLocalVersion' : 'dataSync.useStoredVersion' }));
    if (choice === 'stored') fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
    await waitFor(() => expect(harness.read(resource).value).toMatchObject({
      title: draftTitle, church: choice === 'local' ? mockOtherChurch : church, preachDates: stored.value.preachDates,
    }));
    const replacement = jest.mocked(harness.transport.send).mock.calls.at(-1)?.[0];
    if (replacement?.kind !== 'update') throw new Error('No replacement');
    expect(replacement.sermonChurchAction).toEqual(choice === 'local'
      ? { observedRevision: 3, time: chosenTime, reviewed: true } : undefined);
    expect(replacement.sermonTitleAction).toMatchObject({ observedRevision: 1, time: previousTime });
    expect(replacement.changes.map(({ path }) => path[0])).not.toContain('preachDates');
  } finally { clock.mockRestore(); }
});

it.each(['local', 'stored'])('offers direct review after a fresh opening and keeps the %s scripture version', async choice => {
  const harness = membershipEngineHarness([original]);
  const browser = harness.createBrowser();
  const mine = 'Romans 8:1 — My later preparation note';
  const stored = 'Ephesians 2:8 — A kept explanation';
  browser.engine.setOwner('owner');
  browser.engine.setOnline(false);
  try {
    const source = await browser.engine.openEditor(resource, editorIdentity('original-tab', resource, 'sermon', 'source'));
    const form = source.form('sermon-metadata', SERMON_METADATA_SELECTION);
    await form.begin();
    await form.save(value => ({ ...value, verse: mine, ...(choice === 'stored' ? { title: 'New title on this device' } : {}) }));
    harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 },
      value: { ...original.value!, verse: stored, title: choice === 'local' ? 'New title on the other device' : original.value!.title } });
    browser.engine.setOnline(true);
    await browser.engine.retry();
    await waitFor(() => expect(source.getState().result?.kind).toBe('conflict'));
  } finally { browser.dispose(); }

  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <EngineEditSermonModal sermonId="sermon" onClose={jest.fn()} />
  </DataDocumentProvider></DataEngineProvider>);

  expect(await screen.findByDisplayValue(mine)).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'dataSync.reviewSavedChange' }));
  const comparison = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(within(comparison).getByText(mine)).toBeVisible();
  expect(within(comparison).getByText(stored)).toBeVisible();
  fireEvent.click(within(comparison).getByRole('button', { name: choice === 'local' ? 'freshness.conflictKeepMine' : 'dataSync.useStoredVersion' }));
  if (choice === 'stored') fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
  await waitFor(() => expect(harness.read(resource).value).toMatchObject({
    title: choice === 'local' ? 'New title on the other device' : 'New title on this device',
    verse: choice === 'local' ? mine : stored, preachDates: originalDates,
  }));
});

// A phone can move the row, change one field, or record another day before the sermon is opened again.
function laterCalendarRows(sent: DocumentData[], target: number, outcome: string) {
  const rows: DocumentData[] = sent.map((row, index) => index !== target
    ? { ...row, notes: 'Later note', ...(outcome === 'unmark misses a row' && { status: 'preached' }) }
    : { ...row, ...(row.notes === undefined && { notes: 'Later note' }),
      ...(outcome === 'different day' && { date: '2099-10-07' }),
      ...(outcome === 'different identity' && { id: 'another' }),
      ...(outcome === 'new birth' && { createdAt: 'later' }),
      ...(outcome === 'other status' && { status: 'planned' }),
      ...(outcome === 'other church' && { church: mockOtherChurch }),
      ...(outcome === 'other audience' && { audience: 'Youth group' }),
      ...(outcome === 'other note' && { notes: 'Bring notes!' }) });
  if (outcome === 'unmark before a later preaching') rows.push({ ...originalDates[0], id: 'added-after', date: '2099-10-10', status: 'preached', notes: 'Other day' });
  return rows.reverse();
}

async function sendCalendarAction(action: PreachDateAction, changeDay: boolean, withWords: boolean) {
  const view = render(<CalendarEditor action={action} />);
  if (action.kind !== 'unmark') {
    const day = await screen.findByLabelText('Planned date');
    await waitFor(() => expect(day).toBeEnabled());
    if (changeDay) fireEvent.change(day, { target: { value: '2099-10-06' } });
    if (withWords) {
      fireEvent.change(screen.getByLabelText('calendar.notes'), { target: { value: 'Bring notes' } });
      fireEvent.change(screen.getByLabelText('calendar.audience'), { target: { value: 'Youth' } });
    }
  }
  await waitFor(() => expect(screen.getByRole('button', { name: 'buttons.save' })).toBeEnabled());
  const clock = jest.spyOn(actionClock, 'capture').mockReturnValue({ earliestMs: 1_800_000_000_000, latestMs: 1_800_000_060_004, provisionalOffsetMs: 0 });
  try { await save(); } finally { clock.mockRestore(); }
  return view;
}

async function refusedCalendarAction(outcome: string) {
  const unmark = outcome.startsWith('unmark');
  const adding = ['add', 'new note before confirmation', 'other church', 'other audience', 'different identity'].includes(outcome);
  const edits = outcome === 'mark with words' || outcome === 'other note';
  const action: PreachDateAction = adding ? { kind: 'add', status: 'planned' }
    : unmark ? { kind: 'unmark' } : outcome === 'mark new' ? { kind: 'mark' } : { kind: 'mark', dateId: 'first' };
  const dates = outcome === 'mark new' ? [] : [{ ...originalDates[0], status: unmark ? 'preached' : 'planned' }, originalDates[1]];
  const opening = { ...original, value: { ...original.value!, church, preachDates: dates, isPreached: unmark } };
  const harness = membershipEngineHarness([opening]);
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({
    recoveryPresence: { hold: () => () => undefined, held: async () => false },
  }));
  jest.mocked(harness.transport.send).mockImplementationOnce(async command =>
    ({ kind: 'refused', operationId: command.operationId, code: 'invalid-document' }));
  const changeDay = adding || edits || outcome === 'mark new';
  const view = await sendCalendarAction(action, changeDay, adding || edits);
  await waitFor(async () => expect(await harness.commits.list('owner')).toEqual(
    expect.arrayContaining([expect.objectContaining({ state: 'refused' })])));
  const [request] = await harness.commits.list('owner');
  const [source] = await createIndexedDbManualScopes().list('owner', resource);
  const sent = request.value?.preachDates;
  if (!Array.isArray(sent) || !sent.every(object)) throw new Error('Missing date Save');
  const target = adding ? sent.length - 1 : 0;
  expect(sent[target]).toMatchObject({ date: changeDay ? '2099-10-06' : dates[0].date,
    status: adding || unmark ? 'planned' : 'preached', ...((adding || edits) && { notes: 'Bring notes', audience: 'Youth' }) });
  const changedStage = [{ exists: true, value: sent.map(row => ({ ...row, notes: 'Later typed words' })) }, source.record.stage[1]];
  expect(closedManualSave({ ...source, record: { ...source.record, stage: changedStage } }, request)).toBeUndefined();
  view.unmount();
  await act(settleEngine);
  return { opening, harness, request, source, sent, target, changeDay, adding, unmark, edits };
}

it.each([
  'add', 'mark', 'unmark', 'mark with words', 'mark new', 'different day', 'different identity', 'new birth',
  'new note before confirmation', 'other status', 'other church', 'other audience', 'other note', 'unmark misses a row', 'unmark before a later preaching',
] as const)('recognizes an already saved calendar action (%s)', async outcome => {
  const { opening, harness, request, source, sent, target, changeDay, adding, unmark, edits } = await refusedCalendarAction(outcome);
  const rows = laterCalendarRows(sent, target, outcome);
  let stored = { ...opening, metadata: { ...opening.metadata!, revision: 2 },
    value: { ...opening.value, preachDates: rows, isPreached: rows.some(row => row.status === 'preached') } };
  harness.replace(stored);
  const reopened = render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <ReopenedSermonHeader capture={() => undefined} />
  </DataDocumentProvider></DataEngineProvider>);
  const readRequest = async () => (await harness.commits.list('owner')).find(item => item.id === request.id);
  if (outcome === 'new note before confirmation') {
    const keep = await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
    const later = rows.map(row => row.id === sent[target].id ? { ...row, notes: 'Changed while reading' } : row);
    stored = { ...stored, metadata: { ...stored.metadata, revision: 3 }, value: { ...stored.value, preachDates: later } };
    harness.replace(stored);
    fireEvent.click(keep);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument());
    expect(await readRequest()).toMatchObject({ state: 'refused' });
  } else if (['add', 'mark', 'unmark', 'mark with words', 'mark new', 'unmark before a later preaching'].includes(outcome)) {
    const keep = await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
    const panel = keep.parentElement?.parentElement;
    expect(panel).toHaveTextContent(changeDay ? 'calendar.date · 6 Oct 2099' : 'calendar.date · 3 Oct 2099');
    expect(panel).toHaveTextContent(adding || unmark ? 'calendar.status.planned' : 'calendar.status.preached');
    if (adding || edits) expect(panel).toHaveTextContent('Bring notes');
    fireEvent.click(keep);
    await waitFor(async () => expect(await readRequest()).toMatchObject({ state: 'cancelled' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument());
  } else {
    await screen.findByText('dataSync.phase.refused');
    await act(settleEngine);
    expect(closedManualSave(source, request)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument();
    expect(await readRequest()).toMatchObject({ state: 'refused' });
  }
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
  expect(harness.read(resource)).toEqual(stored);
  reopened.unmount();
});
