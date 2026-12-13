import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import EditableTitle from '@/components/common/EditableTitle';
import EditableVerse from '@/components/common/EditableVerse';
import { PREACH_DATE_SELECTION } from '@/components/calendar/preachDateForm';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { DataSyncStatus } from '@/data-engine/DataSyncStatus';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { createIndexedDbManualScopes } from '@/data-engine/manualScopes.client';
import { applyCommand } from '@/data-engine/protocol';
import { DataDocumentProvider, DataEngineProvider } from '@/data-engine/react.client';

import { documentEngineHarness, settleEngine } from '../../../../../../../test-utils/documentEngineHarness';
import { useSermonCoreDataDocument } from '../../hooks/useSermonCoreDataDocument';
import { EngineScratchWorkspace } from '../EngineScratchWorkspace';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/components/sermon/ScratchPanel', () => ({ __esModule: true, default: () => <div data-testid="scratch-panel" /> }));

/**
 * ONE CONFLICT, ONE QUESTION (BUG-20261006-sermon-conflict-choice-shown-twice). On the sermon page the
 * header and the scratch workspace hold the same document — the page's provider hands both one editor —
 * so a conflict of the title form was offered twice in the scratch mode, where both are on screen.
 * The header speaks for the document's delivery; the workspace offers only its unfinished drafts.
 */
const resource = { collection: 'sermons', id: 's1' };
let core: ReturnType<typeof useSermonCoreDataDocument> | null = null;

function SermonPageStandIn({ editing }: { editing?: 'title' | 'verse' }) {
  core = useSermonCoreDataDocument('s1');
  // The header's own block, as SermonHeader renders it from the page's core editor.
  return <>
    <DataSyncStatus subject={core.syncSubject ?? core.recoveryIdentity} status={core.status} comparison={core.syncComparison} error={core.error}
      onKeepLocal={core.keepLocal} onAcceptRemote={core.acceptRemote} onRetry={core.retry} {...core.headerRecovery} />
    {editing === 'title' && <EditableTitle initialTitle={core.coreValues.title} onSave={core.titleBinding.save} manual={core.titleBinding} />}
    {editing === 'verse' && <EditableVerse initialVerse={core.coreValues.verse} onSave={core.verseBinding.save} manual={core.verseBinding} />}
    <EngineScratchWorkspace sermonId="s1" headerCopies={core.headerCopies} />
  </>;
}

beforeEach(() => { process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons'; });
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; core = null; });

it('asks once about a title conflict while the header and the scratch workspace are both on screen', async () => {
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Base', scratch: [] } });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <SermonPageStandIn />
  </DataDocumentProvider></DataEngineProvider>);
  await waitFor(() => expect(core?.titleForm.loading).toBe(false));
  await screen.findByTestId('scratch-panel');

  // His title, typed here, while another device saved a different one.
  await act(async () => { await core!.titleBinding.begin(); await core!.titleBinding.update('Mine'); });
  await act(async () => { await harness.remote({ title: 'Theirs' }); });
  await act(async () => { await core!.titleBinding.save('Mine').catch(() => undefined); await settleEngine(); });

  await waitFor(() => expect(screen.getAllByRole('button', { name: 'freshness.conflictKeepMine' })).toHaveLength(1));
  expect(screen.getAllByRole('button', { name: 'dataSync.useStoredVersion' })).toHaveLength(1);
  // Both titles stand next to the buttons that choose between them.
  expect(screen.getByLabelText('dataSync.yourFieldVersion')).toHaveTextContent('Mine');
  expect(screen.getByLabelText('dataSync.storedFieldVersion')).toHaveTextContent('Theirs');
});


it('offers explicit title recovery on a fresh sermon page after a saved offline change conflicts', async () => {
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Base', scratch: [] } });
  const original = harness.createBrowser(), continuation = harness.createBrowser();
  original.engine.setOnline(false); original.engine.setOwner('owner');
  continuation.engine.setOnline(false); continuation.engine.setOwner('owner');
  try {
    const sourceEditor = await original.engine.openEditor(resource, editorIdentity('original-tab', resource, 'sermon', 'source'));
    const source = sourceEditor.form('title', [['title']]);
    await source.begin(); await source.save(value => ({ ...value, title: 'Mine' }));
    const second = await continuation.engine.openEditor(resource, editorIdentity('later-tab', resource, 'sermon', 'later'));
    const later = second.form('title', [['title']]);
    await later.begin(); await later.save(value => ({ ...value, title: 'Later draft' }));
    continuation.dispose();
    harness.silentRemote({ title: 'Theirs' });
    original.engine.setOnline(true); await original.engine.retry();
    await waitFor(() => expect(sourceEditor.getState().result?.kind).toBe('conflict'));
    original.dispose();

    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
      <SermonPageStandIn />
    </DataDocumentProvider></DataEngineProvider>);
    const picker = await screen.findByRole('combobox', { name: 'dataSync.recoveryLabel' });
    const option = await screen.findByRole('option', { name: 'Base' });
    expect(screen.queryByRole('button', { name: 'freshness.conflictKeepMine' })).not.toBeInTheDocument();
    fireEvent.change(picker, { target: { value: (option as HTMLOptionElement).value } });
    expect(screen.getByText('Mine')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' }));
    await screen.findByRole('region', { name: 'dataSync.versionComparison' });
    expect(screen.queryByRole('combobox', { name: 'dataSync.recoveryLabel' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'freshness.conflictKeepMine' }));
    await waitFor(() => expect(harness.server).toMatchObject({ value: { title: 'Mine' }, metadata: { revision: 3 } }));
    const preserved = await screen.findByRole('option', { name: 'Later draft' });
    expect(screen.getAllByRole('combobox', { name: 'dataSync.recoveryLabel' })).toHaveLength(1);
    fireEvent.change(screen.getByRole('combobox', { name: 'dataSync.recoveryLabel' }),
      { target: { value: (preserved as HTMLOptionElement).value } });
    expect(screen.getByRole('button', { name: 'dataSync.recover' })).toBeEnabled();
    expect(harness.server.value?.title).toBe('Mine');
  } finally { original.dispose(); continuation.dispose(); }
});


type HeadingField = 'title' | 'verse';
async function closedHeading(field: HeadingField, kind: 'refused' | 'conflict', editing?: HeadingField) {
  let opening = true;
  const words = field === 'title' ? 'Shared new sermon title' : 'Ruth 1:2';
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Earlier sermon title', verse: 'Ruth 1:1', scratch: [] } }, {
    apply: (command, snapshot) => kind === 'refused' && opening
      ? { kind: 'refused', operationId: command.operationId, code: 'invalid-document' } : applyCommand(command, snapshot),
  });
  const original = harness.createBrowser();
  original.engine.setOnline(false);
  original.engine.setOwner('owner');
  try {
    const editor = await original.engine.openEditor(resource, editorIdentity('original-tab', resource, 'sermon', 'source'));
    const form = editor.form(field, [[field]]);
    await form.begin();
    await form.save(value => ({ ...value, [field]: words }));
    harness.silentRemote({ [field]: field === 'title' ? 'A different title in between' : 'Ruth 1:3' });
    original.engine.setOnline(true);
    await original.engine.retry();
    await waitFor(async () => expect(await harness.commits.list('owner')).toEqual(
      expect.arrayContaining([expect.objectContaining({ state: kind })])));
  } finally { original.dispose(); }
  opening = false;
  harness.silentRemote({ [field]: words });

  const forms = createIndexedDbManualScopes();
  const latestServerWords = field === 'title' ? 'A newer server title' : 'Ruth 1:4';
  let changeDuringChoice = false;
  jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({
    beforeSnapshotRead: async () => {
      if (!changeDuringChoice) return;
      changeDuringChoice = false;
      harness.silentRemote({ [field]: latestServerWords });
      await harness.refreshObservedResource();
    },
    manualScopes: forms, recoveryPresence: { held: async () => false, hold: () => () => undefined },
  }));
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <SermonPageStandIn editing={editing} />
  </DataDocumentProvider></DataEngineProvider>);
  await waitFor(() => expect(core?.coreValues[field]).toBe(words));
  const picker = await screen.findByRole('combobox', { name: 'dataSync.recoveryLabel' });
  const old = await screen.findByRole('option', { name: 'Earlier sermon title' });
  fireEvent.change(picker, { target: { value: (old as HTMLOptionElement).value } });
  expect(within(picker.parentElement!.parentElement!).getByText(words)).toBeVisible();
  const keep = await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
  return { words, harness, keep, latestServerWords, changeServerDuringChoice: () => { changeDuringChoice = true; } };
}

describe.each([['title', 'verse'], ['verse', 'title']] as const)('choosing the saved %s while typing a %s', (field, editing) => {
  it.each([
    ['refused', false], ['refused', true], ['conflict', false], ['conflict', true],
  ] as const)('keeps the open field after %s (changed on phone %s)', async (kind, changedOnPhone) => {
    const { words, harness, keep } = await closedHeading(field, kind, editing);
    const edited = editing === 'verse' ? 'Ruth 1:6' : 'New heading';
    fireEvent.click(screen.getByTitle('common.edit'));
    const input = await screen.findByRole('textbox');
    fireEvent.change(input, { target: { value: edited } });
    await act(settleEngine);
    expect(input).toHaveValue(edited);
    const phone = editing === 'verse' ? 'Ruth 1:8' : 'Heading edited on the phone';
    if (changedOnPhone) harness.silentRemote({ [editing]: phone });
    fireEvent.click(keep);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument());
    expect(await harness.commits.list('owner')).not.toEqual(expect.arrayContaining([expect.objectContaining({ state: kind })]));
    expect(screen.getByRole('textbox')).toHaveValue(edited);
    expect(harness.server.value?.[editing]).not.toBe(edited);
    fireEvent.click(screen.getByTitle('common.save'));
    await act(settleEngine);
    expect(harness.server.value).toMatchObject({ [field]: words, [editing]: changedOnPhone ? phone : edited });
    if (changedOnPhone) expect((editing === 'verse' ? core!.verseBinding : core!.titleBinding).value).toBe(edited);
    expect(harness.transport.send).toHaveBeenCalledTimes(2);
  });
});

it.each([
  ['title', 'refused', 'matches'], ['title', 'conflict', 'matches'], ['title', 'refused', 'server changes'],
  ['title', 'refused', 'server changes during the choice'], ['title', 'refused', 'local source changes'],
  ['verse', 'refused', 'matches'], ['verse', 'conflict', 'matches'], ['verse', 'refused', 'server changes'],
  ['verse', 'refused', 'server changes during the choice'], ['verse', 'refused', 'local source changes'],
] as const)('handles a closed %s Save with %s when %s', async (field, kind, condition) => {
  const { words, harness, keep, latestServerWords, changeServerDuringChoice } = await closedHeading(field, kind);
  let expectedSource: unknown;
  let sourceKey: string | undefined;
  if (condition === 'server changes') harness.silentRemote({ [field]: latestServerWords });
  if (condition === 'server changes during the choice') changeServerDuringChoice();
  if (condition === 'local source changes') {
    const [source] = await (field === 'title' ? core!.titleForm : core!.verseForm).listRecoverable();
    sourceKey = JSON.stringify(['manual', 'owner', source.scopeId]);
    expectedSource = { ...source, recoveryVersion: 'new-field-version', record: { ...source.record,
      generation: source.record.generation + 1, stage: [{ exists: true, value: field === 'title' ? 'Later local title' : 'Ruth 1:5' }] } };
    const native = harness.commits.compareAndSetWithCheckpoint!;
    jest.spyOn(harness.commits, 'compareAndSetWithCheckpoint').mockImplementationOnce((changes, project, ids) => {
      harness.storage.rows.set(sourceKey!, expectedSource);
      return native(changes, project, ids);
    });
  }
  fireEvent.click(keep);
  if (condition === 'matches') {
    await waitFor(async () => expect(await harness.commits.list('owner')).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ state: kind })])));
  } else {
    await waitFor(() => expect(screen.queryByRole('button', { name: 'dataSync.keepServerVersion' })).not.toBeInTheDocument());
    expect(await harness.commits.list('owner')).toEqual(expect.arrayContaining([expect.objectContaining({ state: kind })]));
  }
  if (sourceKey) expect(harness.storage.rows.get(sourceKey)).toEqual(expectedSource);
  expect(harness.server.value?.[field]).toBe(condition.startsWith('server changes') ? latestServerWords : words);
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
});

it.each(['title', 'verse'] as const)('updates the direct choice when the saved %s changes while the same recovery panel stays open', async field => {
  const refusedWords = field === 'title' ? 'Refused sermon title' : 'Ruth 1:2';
  const lastWords = field === 'title' ? 'Later sermon title' : 'Ruth 1:3';
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Earlier sermon title', verse: 'Ruth 1:1', scratch: [] } }, {
    apply: command => ({ kind: 'refused', operationId: command.operationId, code: 'invalid-document' }),
  });
  const original = harness.createBrowser();
  original.engine.setOwner('owner');
  try {
    const editor = await original.engine.openEditor(resource, editorIdentity('original-tab', resource, 'sermon', 'source'));
    const form = editor.form(field, [[field]]);
    await form.begin();
    await form.save(value => ({ ...value, [field]: refusedWords }));
    await waitFor(async () => expect(await harness.commits.list('owner')).toEqual(
      expect.arrayContaining([expect.objectContaining({ state: 'refused' })])));
    original.dispose();

    jest.mocked(createBrowserDataEngine).mockImplementation(() => harness.createBrowser({
      recoveryPresence: { held: async () => false, hold: () => () => undefined },
    }));
    render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
      <SermonPageStandIn />
    </DataDocumentProvider></DataEngineProvider>);
    const picker = await screen.findByRole('combobox', { name: 'dataSync.recoveryLabel' });
    const option = await screen.findByRole('option', { name: 'Earlier sermon title' });
    fireEvent.change(picker, { target: { value: (option as HTMLOptionElement).value } });
    const direct = () => screen.queryByRole('button', { name: 'dataSync.keepServerVersion' });
    await act(settleEngine);
    expect(direct()).not.toBeInTheDocument();

    async function observe(patch: Record<string, string>) {
      harness.silentRemote(patch);
      await act(async () => { await harness.refreshObservedResource(); });
    }

    const before = jest.mocked(harness.transport.read).mock.calls.length;
    await observe({ [field === 'title' ? 'verse' : 'title']: field === 'title' ? 'Ruth 2:1' : 'Title after an unrelated edit' });
    expect(jest.mocked(harness.transport.read).mock.calls.length - before).toBe(1);
    expect(direct()).not.toBeInTheDocument();

    await observe({ [field]: refusedWords });
    await waitFor(() => expect(direct()).toBeVisible());
    expect(picker).toHaveValue((option as HTMLOptionElement).value);
    const afterMatch = jest.mocked(harness.transport.read).mock.calls.length;
    await observe({ [field === 'title' ? 'verse' : 'title']: field === 'title' ? 'Ruth 2:2' : 'Second unrelated title' });
    expect(jest.mocked(harness.transport.read).mock.calls.length - afterMatch).toBe(1);
    expect(direct()).toBeVisible();

    await observe({ [field]: lastWords });
    await waitFor(() => expect(direct()).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'dataSync.recover' })).toBeEnabled();

    await observe({ [field]: refusedWords });
    const keep = await screen.findByRole('button', { name: 'dataSync.keepServerVersion' });
    fireEvent.click(keep);
    await waitFor(async () => expect(await harness.commits.list('owner')).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ state: 'refused' })])));
    expect(harness.server.value?.[field]).toBe(refusedWords);
    expect(harness.transport.send).toHaveBeenCalledTimes(1);
  } finally { original.dispose(); }
});

it('still offers an ordinary unsent sermon draft without changes in Scratch', async () => {
  const base = { resource, metadata: { protocol: 1 as const, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Earlier sermon', scratch: [] } };
  const harness = documentEngineHarness(base);
  await harness.checkpoints.create({
    owner: 'owner', editorId: editorIdentity('original-tab', resource, 'sermon', 'ordinary-draft'),
    prepared: null, unfinalized: [],
    checkpoint: { confirmed: base, draft: { ...base.value, preparation: { thesis: 'Private preparation text' } },
      dirty: true, editGeneration: 1, remoteCandidate: null, conflicts: [], pending: {} },
  });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <SermonPageStandIn />
  </DataDocumentProvider></DataEngineProvider>);
  await screen.findByRole('option', { name: 'Earlier sermon' });
});


it.each(['local', 'stored', 'newer-stored'])('shows both preaching days and keeps the %s day without losing a note', async choice => {
  const date = { id: 'first', date: '2026-12-13', createdAt: '2026-11-08T00:00:00.000Z',
    status: 'planned', church: { id: 'chapel', name: 'Chapel' }, notes: 'Original note' };
  const other = { ...date, id: 'other', date: '2027-01-03' };
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Sermon', preachDates: [date, other], scratch: [] } });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <SermonPageStandIn />
  </DataDocumentProvider></DataEngineProvider>);
  await waitFor(() => expect(core?.titleForm.recoveryReady).toBe(true));
  const form = core!.getManualForm('preach-date:edit:first', PREACH_DATE_SELECTION);
  await act(async () => { await form.begin(); });
  const localNote = choice !== 'local' ? 'New note on this device' : date.notes;
  const storedNote = choice === 'local' ? 'New note from the other device' : date.notes;
  harness.silentRemote({ preachDates: [{ ...date, date: '2026-12-27', notes: storedNote }, other] });
  await act(async () => {
    await form.save(current => ({ ...current, preachDates: [{ ...date, date: '2026-12-20', notes: localNote }, other] }));
    await settleEngine();
  });

  const comparison = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(comparison).toHaveTextContent('Dec 20, 2026');
  expect(comparison).toHaveTextContent('Dec 27, 2026');
  expect(comparison).not.toHaveTextContent('Jan 3, 2027');
  fireEvent.click(screen.getByRole('button', { name: choice === 'local' ? 'dataSync.useLocalVersion' : 'dataSync.useStoredVersion' }));
  if (choice === 'newer-stored') {
    await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' });
    await act(async () => { await harness.remote({ preachDates: [{ ...date, date: '2027-01-05' }, other] }); });
    await waitFor(() => expect(core!.remote?.value?.preachDates).toContainEqual(expect.objectContaining({ date: '2027-01-05' })));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'dataSync.confirmStoredField.confirm' })).not.toBeInTheDocument());
    expect(screen.getByRole('region', { name: 'dataSync.versionComparison' })).toHaveTextContent('Jan 5, 2027');
    expect(harness.server.value?.preachDates).toContainEqual(expect.objectContaining({ date: '2027-01-05', notes: 'Original note' }));
    expect(core!.state?.checkpoint.draft?.preachDates).toContainEqual(expect.objectContaining({ date: '2026-12-20', notes: localNote }));
    return;
  }
  if (choice === 'stored') fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
  await waitFor(() => expect(harness.server.value?.preachDates).toEqual([
    { ...date, date: choice === 'local' ? '2026-12-20' : '2026-12-27', notes: choice === 'local' ? storedNote : localNote }, other,
  ]));
});


it.each([false, true])('shows the draft note when its preaching date was deleted (also marked as preached: %s)', async mark => {
  const date = { id: 'first', date: '2026-12-13', createdAt: '2026-11-08T00:00:00.000Z',
    status: 'planned', church: { id: 'chapel', name: 'Chapel' }, notes: 'Old note' };
  const other = { ...date, id: 'other', date: '2027-01-03' };
  const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
    value: { userId: 'owner', title: 'Sermon', preachDates: [date, other], isPreached: false, scratch: [] } });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <SermonPageStandIn />
  </DataDocumentProvider></DataEngineProvider>);
  await waitFor(() => expect(core?.titleForm.recoveryReady).toBe(true));
  const form = core!.getManualForm(mark ? 'preach-date:mark:first' : 'preach-date:edit:first', PREACH_DATE_SELECTION);
  await act(async () => { await form.begin(); });
  harness.silentRemote({ preachDates: [other] });
  const note = 'My note on the deleted preaching date.';
  await act(async () => {
    await form.save(current => ({ ...current, isPreached: mark,
      preachDates: [{ ...date, notes: note, status: mark ? 'preached' : date.status }, other] }),
    mark ? { preachStatus: { status: 'preached', rowId: date.id, time: null } } : undefined);
    await settleEngine();
  });

  const comparison = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(comparison).toHaveTextContent(note);
  expect(comparison).toHaveTextContent('calendar.preachingDateRemoved');
  expect(comparison).not.toHaveTextContent('Jan 3, 2027');
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.keepDraft' }));
  await screen.findByText('dataSync.failure.preachDateEditsRetained');
  // The person must still be able to read and copy the note after choosing to keep it.
  expect(screen.getByRole('region', { name: 'dataSync.versionComparison' })).toHaveTextContent(note);
  expect(core!.state?.durable).toBe(true);
  expect(core!.status?.phase).toBe('conflict');
  expect(harness.server.value?.preachDates).toEqual([other]);
  expect(core!.state?.checkpoint.draft?.preachDates).toContainEqual(expect.objectContaining({ id: date.id, notes: note }));
});

it.each(['title', 'verse', 'separate note', 'later action', 'unknown update time'] as const)(
  'shows only independent drafts after a heading conflict and restart (%s)', async scenario => {
    const field = scenario === 'verse' ? 'verse' : 'title';
    const mine = field === 'title' ? 'My title' : 'John 1:4';
    const remote = field === 'title' ? 'Other title' : 'John 1:5';
    const initial = { userId: 'owner', title: 'Opening title', verse: 'John 1:1', scratch: [],
      rev: { core: 1, scratch: 1 }, updatedAt: '2026-12-12T12:00:00Z' };
    const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false }, value: initial });
    const prior = harness.createBrowser();
    prior.engine.setOwner('owner');
    const editorId = editorIdentity('original-tab', resource, 'sermon', 'source');
    try {
      const editor = await prior.engine.openEditor(resource, editorId);
      const form = editor.form(field, [[field]]);
      await form.begin();
      harness.silentRemote({ [field]: remote, updatedAt: '2026-12-12T12:10:00Z', rev: { core: 2, scratch: 1 } });
      await form.save(value => ({ ...value, [field]: mine }));
      await waitFor(() => expect(editor.getState().result?.kind).toBe('conflict'));
    } finally { prior.dispose(); }
    await settleEngine();
    // Chrome retains the returned title with the server's new timestamp and revision.
    // The pending Save still contains the timestamp and revision from the opening.
    const source = (await harness.checkpoints.read('owner', editorId))!;
    const checkpoint = source.checkpoint;
    checkpoint.confirmed = harness.server;
    checkpoint.draft = { ...harness.server.value!, [field]: mine };
    if (scenario === 'separate note') checkpoint.draft.scratch = [{ id: 'own', text: 'Independent note', createdAt: initial.updatedAt }];
    if (scenario === 'later action') checkpoint.editGeneration++;
    if (scenario === 'unknown update time') checkpoint.draft.updatedAt = '2026-12-12T12:11:00Z';
    await harness.checkpoints.put(source);

    jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
    render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
      <SermonPageStandIn />
    </DataDocumentProvider></DataEngineProvider>);
    const heading = await screen.findByRole('option', { name: 'Opening title' });
    const independent = scenario !== 'title' && scenario !== 'verse';
    if (independent) await waitFor(() => expect(screen.getAllByRole('combobox', { name: 'dataSync.recoveryLabel' })).toHaveLength(2));
    await act(settleEngine);
    expect(screen.queryByText('dataSync.documentFailed')).not.toBeInTheDocument();
    const panels = screen.getAllByRole('combobox', { name: 'dataSync.recoveryLabel' });
    expect(panels).toHaveLength(independent ? 2 : 1);
    if (scenario === 'separate note') {
      const other = panels.find(select => !select.contains(heading))! as HTMLSelectElement;
      fireEvent.change(other, { target: { value: other.options[1].value } });
      expect(screen.getByText('Independent note')).toBeVisible();
    }
    if (!independent) {
      fireEvent.change(panels[0], { target: { value: (heading as HTMLOptionElement).value } });
      expect(within(panels[0].parentElement!.parentElement!).getByText(mine)).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' }));
      await screen.findByRole('region', { name: 'dataSync.versionComparison' });
      await waitFor(() => expect(screen.queryByRole('combobox', { name: 'dataSync.recoveryLabel' })).not.toBeInTheDocument());
      fireEvent.click(await screen.findByRole('button', { name: 'freshness.conflictKeepMine' }));
      await waitFor(() => expect(harness.server.value?.[field]).toBe(mine));
    }
  },
);

it.each(['only move', 'another id'] as const)('offers one action per saved scratch copy with the same title (%s)', async scenario => {
  const old = { id: 'earlier', text: 'The earlier thought', createdAt: '2026-12-13T12:00:00Z' };
  const initial = { userId: 'owner', title: 'Phone heading', verse: 'John 1:1', scratch: [old] };
  const confirmed = { resource, metadata: { protocol: 1 as const, generation: 'g', revision: 2, deleted: false }, value: initial };
  const harness = documentEngineHarness(confirmed);
  const slots = scenario === 'only move' ? ['sermon'] : ['sermon', 'scratch'];
  // A rejected gesture in an earlier release changed the editor's draft before its Save failed.
  for (const slot of slots) {
    const editorId = editorIdentity('original-tab', resource, slot, 'source');
    const draft = { ...initial, scratch: [{ ...old, section: 'introduction' }] };
    await harness.checkpoints.put({ owner: 'owner', editorId, prepared: null, unfinalized: [],
      checkpoint: { confirmed, draft, dirty: true, editGeneration: 2, remoteCandidate: null, conflicts: [], pending: {} } });
  }
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
    <SermonPageStandIn />
  </DataDocumentProvider></DataEngineProvider>);
  await waitFor(() => expect(core?.headerRecovery?.recoveryChoices).toHaveLength(1));
  await act(settleEngine);
  const options = screen.getAllByRole('option', { name: initial.title }) as HTMLOptionElement[];
  expect(new Set(options.map(item => item.value)).size).toBe(slots.length);
  expect(options).toHaveLength(slots.length);
  const selector = options[0].closest('select')!;
  fireEvent.change(selector, { target: { value: options[0].value } });
  const offered = within(selector.parentElement!.parentElement!);
  expect(offered.getByText(old.text)).toBeVisible();
  expect(offered.getByRole('button', { name: 'dataSync.recover' })).toBeEnabled();
  expect(offered.getByRole('button', { name: 'dataSync.discardRecovery' })).toBeEnabled();
  if (scenario === 'only move') {
    fireEvent.click(offered.getByRole('button', { name: 'dataSync.recover' }));
    await waitFor(() => expect(core?.state?.checkpoint.draft?.scratch).toEqual([{ ...old, section: 'introduction' }]));
    expect(core?.coreValues.title).toBe(initial.title);
  }
});

describe('typing in the heading without pressing Save before the page is lost', () => {
  function browserTabs() {
    const harness = documentEngineHarness({ resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
      value: { userId: 'owner', title: 'Base', verse: 'Ruth 1:1', scratch: [] } });
    const held = new Set<string>();
    const create = () => harness.createBrowser({ recoveryPresence: {
      hold: (_owner, _kind, id) => { held.add(id); return () => { held.delete(id); }; },
      held: async (_owner, _kind, id) => held.has(id),
    } });
    jest.mocked(createBrowserDataEngine).mockImplementation(create);
    let sequence = 0;
    const type = async (field: HeadingField, words: string) => {
      const tab = create();
      tab.engine.setOwner('owner');
      const editor = await tab.engine.openEditor(resource, editorIdentity('earlier-tab', resource, 'sermon', String(++sequence)));
      const form = editor.form(field, [[field]]);
      await form.begin();
      await form.update(value => ({ ...value, [field]: words }));
      await settleEngine();
      return { tab, form };
    };
    return { harness, type };
  }

  async function openPage(field: HeadingField) {
    const view = render(<DataEngineProvider><DataDocumentProvider resource={resource} options={{ slot: 'sermon', readOnlyCopy: true }}>
      <SermonPageStandIn editing={field} />
    </DataDocumentProvider></DataEngineProvider>);
    await waitFor(() => expect(core?.headerRecovery?.recoveryLoading).toBe(false));
    return view;
  }

  async function choose(field: HeadingField, words: string) {
    const option = await screen.findByRole('option', { name: 'legacyRecovery.field.' + field });
    const picker = screen.getByRole('combobox', { name: 'dataSync.recoveryLabel' });
    fireEvent.change(picker, { target: { value: (option as HTMLOptionElement).value } });
    expect(screen.getByText(words)).toBeVisible();
    const open = screen.getByRole('button', { name: 'dataSync.recover' });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    const input = await screen.findByRole('textbox', { name: field === 'title' ? 'common.editTitleInput' : 'editSermon.verseLabel' });
    expect(input).toHaveValue(words);
    await waitFor(() => expect(input).toBeEnabled());
    return input;
  }

  it.each(['title', 'verse'] as const)('offers only a closed %s, opens it in its own field and cancels back to the phone version', async field => {
    const { harness, type } = browserTabs();
    const mine = field === 'title' ? 'My last words' : 'Ruth 1:2';
    const phone = field === 'title' ? 'Phone title' : 'Ruth 1:3';
    const earlier = await type(field, mine);
    earlier.tab.dispose();
    const live = await type(field, 'Still typing');
    try {
      harness.silentRemote({ [field]: phone });
      await openPage(field);
      const input = await choose(field, mine);
      expect(screen.queryByRole('combobox', { name: 'dataSync.recoveryLabel' })).not.toBeInTheDocument();
      fireEvent.change(input, { target: { value: 'Further correction' } });
      fireEvent.click(screen.getByTitle('common.cancel'));
      await waitFor(() => expect(core!.coreValues[field]).toBe(phone));
      await screen.findByRole('option', { name: 'legacyRecovery.field.' + field });
      expect(screen.getAllByRole('option')).toHaveLength(2);
      expect(live.form.getState()?.value[field]).toBe('Still typing');
      expect(harness.server.value?.[field]).toBe(phone);
      expect(harness.transport.send).not.toHaveBeenCalled();
      await choose(field, mine);
    } finally { live.tab.dispose(); }
  });

  it('commits only the chosen title on Save, keeping a newer verse, then offers no stale copy', async () => {
    const { harness, type } = browserTabs();
    const earlier = await type('title', 'My last words');
    earlier.tab.dispose();
    harness.silentRemote({ verse: 'Ruth 1:3' });
    const view = await openPage('title');
    await choose('title', 'My last words');
    expect(harness.transport.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTitle('common.save'));
    await waitFor(() => expect(harness.server.value).toMatchObject({ title: 'My last words', verse: 'Ruth 1:3' }));
    await act(async () => { await settleEngine(); });
    view.unmount();
    await openPage('title');
    expect(screen.queryByRole('combobox', { name: 'dataSync.recoveryLabel' })).not.toBeInTheDocument();
    expect(harness.transport.send).toHaveBeenCalledTimes(1);
  });

  it('discards only the chosen closed field after confirmation and preserves the unsaved verse', async () => {
    const { harness, type } = browserTabs();
    (await type('title', 'Discard this title')).tab.dispose();
    (await type('verse', 'Ruth 1:7')).tab.dispose();
    await openPage('verse');
    const option = await screen.findByRole('option', { name: 'legacyRecovery.field.title' });
    const picker = screen.getByRole('combobox', { name: 'dataSync.recoveryLabel' });
    fireEvent.change(picker, { target: { value: (option as HTMLOptionElement).value } });
    expect(screen.getByText('Discard this title')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'dataSync.discardRecovery' }));
    fireEvent.click(await screen.findByRole('button', { name: 'common.discardText.confirm' }));
    await waitFor(() => expect(screen.queryByRole('option', { name: 'legacyRecovery.field.title' })).not.toBeInTheDocument());
    await choose('verse', 'Ruth 1:7');
    expect(harness.transport.send).not.toHaveBeenCalled();
    expect(harness.server.value).toMatchObject({ title: 'Base', verse: 'Ruth 1:1' });
  });

  it('keeps the original opening when the phone changed this same field before the draft was recovered', async () => {
    const { harness, type } = browserTabs();
    (await type('title', 'Earlier draft')).tab.dispose();
    harness.silentRemote({ title: 'Phone revision' });
    await openPage('title');
    await waitFor(() => expect(core!.coreValues.title).toBe('Phone revision'));
    await choose('title', 'Earlier draft');
    expect(core?.titleForm.initialData?.title).toBe('Base');
    expect(core?.coreValues.title).toBe('Phone revision');
    expect(harness.transport.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTitle('common.save'));
    await screen.findByRole('region', { name: 'dataSync.versionComparison' });
    expect(harness.server.value?.title).toBe('Phone revision');
  });

  it.each(['title', 'verse'] as const)('distinguishes the initial %s from an interrupted recovery, keeps both until the chosen one is deleted', async field => {
    const { type, harness } = browserTabs();
    const words = field === 'title' ? 'Interrupted title' : 'Ruth 1:6';
    (await type(field, words)).tab.dispose();
    const page = await openPage(field);
    await choose(field, words);
    page.unmount();
    await act(async () => { await settleEngine(); });
    await openPage(field);
    const original = await screen.findByRole('option', { name: 'legacyRecovery.field.' + field + ' · dataSync.originalDraft' });
    const continuation = screen.getByRole('option', { name: 'legacyRecovery.field.' + field + ' · dataSync.startedRecovery' });
    const picker = screen.getByRole('combobox', { name: 'dataSync.recoveryLabel' });
    for (const option of [original, continuation]) {
      fireEvent.change(picker, { target: { value: (option as HTMLOptionElement).value } });
      expect(screen.getByText(words)).toBeVisible();
      expect(screen.getByText(/dataSync.deleteOnlySelectedCopy/)).toBeVisible();
    }
    fireEvent.click(screen.getByRole('button', { name: 'dataSync.discardRecovery' }));
    fireEvent.click(await screen.findByRole('button', { name: 'common.discardText.confirm' }));
    const remaining = await screen.findByRole('option', { name: 'legacyRecovery.field.' + field });
    expect((remaining as HTMLOptionElement).value).toBe((original as HTMLOptionElement).value);
    await choose(field, words);
    expect(harness.transport.send).not.toHaveBeenCalled();
  });

  it('preserves a corrected continuation as separate words when the initial draft is discarded', async () => {
    const { type, harness } = browserTabs();
    (await type('title', 'Initial draft')).tab.dispose();
    const page = await openPage('title');
    const input = await choose('title', 'Initial draft');
    fireEvent.change(input, { target: { value: 'Further corrections' } });
    await waitFor(() => expect(core!.titleForm.durable).toBe(true));
    page.unmount();
    await act(async () => { await settleEngine(); });
    await openPage('title');
    const source = await screen.findByRole('option', { name: 'legacyRecovery.field.title · dataSync.originalDraft' });
    fireEvent.change(screen.getByRole('combobox', { name: 'dataSync.recoveryLabel' }), { target: { value: (source as HTMLOptionElement).value } });
    expect(screen.getByText('Initial draft')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'dataSync.discardRecovery' }));
    fireEvent.click(await screen.findByRole('button', { name: 'common.discardText.confirm' }));
    await choose('title', 'Further corrections');
    expect(harness.transport.send).not.toHaveBeenCalled();
  });

  it('does not infer recovery from equal text in two independent drafts', async () => {
    const { type } = browserTabs();
    (await type('title', 'Independent words')).tab.dispose();
    (await type('title', 'Independent words')).tab.dispose();
    await openPage('title');
    await waitFor(() => expect(screen.getAllByRole('option', { name: 'legacyRecovery.field.title' })).toHaveLength(2));
    expect(screen.queryByRole('option', { name: /dataSync.startedRecovery/ })).not.toBeInTheDocument();
  });
});
