import { closeHistory } from '@tiptap/pm/history';
import { markdown, mountedEditor, redo, typeAtEnd, undo, waitForMountedEditor } from '@test-utils/richMarkdownHistory';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { useTextDictation } from '@/hooks/useTextDictation';

import { EngineThoughtModal } from '@/components/thought/EngineThoughtModal';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { DataDocumentProvider, DataEngineProvider, useDataDocument } from '@/data-engine/react.client';
import { settleEngine } from '../../test-utils/documentEngineHarness';
import { membershipEngineHarness } from '../../test-utils/membershipEngineHarness';

import type { ResourceSnapshot } from '@/data-engine/types';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/providers/ConnectionProvider', () => ({ useConnection: () => ({ isMagicAvailable: false }) }));
jest.mock('@/hooks/useTextDictation', () => ({ useTextDictation: jest.fn(() => ({ accept: jest.fn(async () => undefined), discard: jest.fn(async () => undefined) })) }));
jest.mock('@/components/thought/ThoughtTextHeader', () => ({ ThoughtTextHeader: () => null }));
let mockRealEditor = false;
jest.mock('@/components/ui/RichMarkdownEditor', () => ({ RichMarkdownEditor: (props: React.ComponentProps<typeof import('@/components/ui/RichMarkdownEditor').RichMarkdownEditor>) => {
  if (mockRealEditor) {
    const { RichMarkdownEditor } = jest.requireActual('@/components/ui/RichMarkdownEditor');
    return <RichMarkdownEditor {...props} />;
  }
  return <textarea aria-label="Thought" value={props.value} onChange={event => props.onChange(event.target.value)}
    data-append-before={props.observedAppend?.before} data-append-after={props.observedAppend?.after} />;
} }));
const resource = { collection: 'sermons', id: 'sermon' };
const a = { id: 'a', text: 'Opening thought', tags: [], date: '2026-09-19' };
const b = { id: 'b', text: 'Sibling', tags: [], date: '2026-09-19' };
const structure = { introduction: [], main: [], conclusion: [], ambiguous: ['a', 'b'] };
const original: ResourceSnapshot = { resource, metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
  value: { userId: 'owner', title: 'Sermon', verse: 'Romans 1', date: '2026-09-19', thoughts: [a, b], structure, thoughtsBySection: structure,
    outline: { introduction: [{ id: 'intro', text: 'Introduction' }], main: [{ id: 'main', text: 'Main' }], conclusion: [] } } };
type BoardPlacement = Pick<ComponentProps<typeof EngineThoughtModal>, 'boardSection' | 'initialOutlinePointId'>;
function setup(thoughtId?: string, board?: BoardPlacement,
  tags = a.tags as string[]) {
  const opening = { ...original, value: { ...original.value, thoughts: [{ ...a, tags }, b] } };
  const harness = membershipEngineHarness([opening]);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  function Projection() {
    const document = useDataDocument(resource);
    return <output data-testid="projection">{JSON.stringify(document.data?.thoughts)}</output>;
  }
  function Content({ placement }: { placement?: BoardPlacement }) {
    const [open, setOpen] = useState(true);
    return <><Projection /><button onClick={() => setOpen(true)}>Open</button>{open && <EngineThoughtModal
      sermonId="sermon" thoughtId={thoughtId} {...placement} allowedTags={[{ name: 'custom', color: '#000000' }]} onClose={() => setOpen(false)} />}</>;
  }
  function Workspace({ placement = board }: { placement?: BoardPlacement }) {
    return <DataEngineProvider><DataDocumentProvider resource={resource}><Content placement={placement} /></DataDocumentProvider></DataEngineProvider>;
  }
  return { harness, Workspace, view: render(<Workspace />) };
}
async function ready(value: string) { await waitFor(() => expect(screen.getByLabelText('Thought')).toHaveValue(value)); }
async function settle() { await act(async () => { await settleEngine(); }); }
async function save() {
  await settle(); fireEvent.click(screen.getByRole('button', { name: 'buttons.save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}
async function deliver(harness: ReturnType<typeof membershipEngineHarness>) {
  await act(async () => { await harness.engine.retry(); await settleEngine(); });
}
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useTextDictation).mockReturnValue({ accept: jest.fn(async () => undefined), discard: jest.fn(async () => undefined) } as unknown as ReturnType<typeof useTextDictation>);
  process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS = 'sermons';
});
afterEach(() => { delete process.env.NEXT_PUBLIC_DATA_ENGINE_COLLECTIONS; });

it('keeps typing outside the page document and captures text plus placement in one command', async () => {
  const { harness, view } = setup('a'); await ready(a.text);
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'My edited thought' } });
  fireEvent.click(screen.getByLabelText('editThought.outlinePointLabel'));
  fireEvent.click(screen.getByRole('button', { name: 'Main' })); await settle();
  expect(screen.getByTestId('projection')).toHaveTextContent('Opening thought');
  expect(screen.getByTestId('projection')).not.toHaveTextContent('My edited thought');
  expect(harness.transport.send).not.toHaveBeenCalled(); await save(); await deliver(harness);
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
  expect(harness.transport.send).toHaveBeenCalledWith(expect.objectContaining({
    thoughtTextActions: [expect.objectContaining({ rowId: 'a', rowCreatedAt: a.date, observedRevision: 1 })],
  }));
  expect(harness.read(resource).value).toMatchObject({ thoughts: [{ ...a, text: 'My edited thought', outlinePointId: 'main', subPointId: null }, b],
    structure: { main: ['a'], ambiguous: ['b'] }, thoughtsBySection: { main: ['a'], ambiguous: ['b'] } }); view.unmount();
});

it('keeps a new board thought in the chosen column when no outline point was selected', async () => {
  const { harness } = setup(undefined, { boardSection: 'conclusion' });
  await ready('');
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'New conclusion thought' } });
  await save();
  await deliver(harness);
  const value = harness.read(resource).value;
  const thought = (value?.thoughts as unknown as typeof a[]).find(item => item.text === 'New conclusion thought');
  expect(thought).toBeDefined();
  expect(value?.structure).toMatchObject({ conclusion: [thought?.id], ambiguous: ['a', 'b'] });
});

it('shows one catalogue chip for a legacy tag and removes only its stored occurrence from a board thought', async () => {
  const { harness } = setup('a', { boardSection: 'ambiguous' }, ['main', ' CUSTOM ']);
  await ready(a.text);
  expect(screen.getAllByText('custom')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'thought.addTagAria' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'thought.removeTagAria' }));
  await save();
  await deliver(harness);
  expect(harness.read(resource).value?.thoughts).toEqual([expect.objectContaining({ id: 'a', tags: ['main'] }), b]);
});

it('recovers unsent creation after restart with its original identity and Cancel never sends it', async () => {
  const { harness, Workspace, view } = setup(); await ready('');
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'New durable thought' } }); await settle();
  expect(screen.getByTestId('projection')).not.toHaveTextContent('New durable thought');
  fireEvent.click(screen.getByRole('button', { name: 'common.close' })); view.unmount();
  const restored = render(<Workspace />); await ready('');
  const choice = await screen.findByRole('option', { name: 'Sermon' });
  fireEvent.change(screen.getByLabelText('dataSync.recoveryLabel'), { target: { value: choice.getAttribute('value') } });
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' })); await ready('New durable thought');
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'Recovered and edited' } }); await save(); await deliver(harness);
  const thoughts = harness.read(resource).value?.thoughts as unknown as typeof a[];
  expect(thoughts).toHaveLength(3); expect(thoughts.filter(item => !['a', 'b'].includes(item.id))).toEqual([expect.objectContaining({ text: 'Recovered and edited' })]);
  expect(harness.read(resource).value?.structure).toEqual(harness.read(resource).value?.thoughtsBySection);
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready('');
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'Cancel this' } }); await settle();
  fireEvent.click(screen.getByRole('button', { name: 'buttons.cancel' }));
  fireEvent.click(await screen.findByRole('button', { name: 'common.discardChanges.confirm' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await deliver(harness); expect(harness.transport.send).toHaveBeenCalledTimes(1);
  expect(jest.mocked(useTextDictation).mock.results.at(-1)!.value.discard).toHaveBeenCalledTimes(1);
  restored.unmount();
});

it('shows the original point when recovering a new board thought from another column', async () => {
  const { harness, Workspace, view } = setup(undefined, { boardSection: 'introduction', initialOutlinePointId: 'intro' });
  await ready('');
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'An introduction draft' } });
  await settle();
  view.unmount();
  render(<Workspace placement={{ boardSection: 'conclusion' }} />);
  await ready('');
  const choice = await screen.findByRole('option', { name: 'Sermon' });
  fireEvent.change(screen.getByLabelText('dataSync.recoveryLabel'), { target: { value: choice.getAttribute('value') } });
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' }));
  await ready('An introduction draft');
  expect(screen.getByLabelText('editThought.outlinePointLabel')).toHaveTextContent('Introduction');
  await save();
  await deliver(harness);
  const value = harness.read(resource).value;
  const thought = (value?.thoughts as unknown as Array<typeof a & { outlinePointId?: string }>).find(item => item.text === 'An introduction draft');
  expect(thought).toMatchObject({ outlinePointId: 'intro' });
  expect(value?.structure).toMatchObject({ introduction: [thought?.id], conclusion: [] });
});

it('merges a remote sibling edit without applying it to the open form ancestor', async () => {
  const { harness, view } = setup('a'); await ready(a.text);
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'My text' } }); await settle();
  harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 }, value: { ...original.value!, thoughts: [a, { ...b, text: 'Remote sibling' }] } });
  await deliver(harness); await ready('My text'); await save(); await deliver(harness);
  expect(harness.read(resource).value?.thoughts).toEqual([{ ...a, text: 'My text' }, { ...b, text: 'Remote sibling' }]); view.unmount();
});

it.each(['local', 'remote'] as const)('retains the opening thought ancestor and supports the %s conflict choice after reopen', async choice => {
  const { harness, view } = setup('a'); await ready(a.text);
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'My text' } }); await settle();
  harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 }, value: { ...original.value!, thoughts: [{ ...a, text: 'Remote text' }, b] } });
  await deliver(harness); await save(); await deliver(harness);
  expect(harness.read(resource).value?.thoughts).toEqual([{ ...a, text: 'Remote text' }, b]);
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready('My text');
  const words = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  expect(words).toHaveTextContent('My text');
  expect(words).toHaveTextContent('Remote text');
  const resolution = within(words).getByRole('button', { name: choice === 'local' ? 'dataSync.useLocalVersion' : 'dataSync.useStoredVersion' });
  await waitFor(() => expect(resolution).toBeEnabled());
  fireEvent.click(resolution);
  if (choice === 'remote') {
    // The local thought remains visible until the discard confirmation is accepted.
    expect(screen.getByLabelText('Thought')).toHaveValue('My text');
    fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
  }
  await deliver(harness); const text = choice === 'local' ? 'My text' : 'Remote text';
  await ready(text); expect(harness.read(resource).value?.thoughts).toEqual([{ ...a, text }, b]); view.unmount();
});

it('keeps a tag edited in the same Save when taking the stored thought text', async () => {
  const { harness, view } = setup('a'); await ready(a.text);
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'My text' } });
  fireEvent.click(screen.getByRole('button', { name: 'thought.addTagAria' }));
  await settle();
  harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 },
    value: { ...original.value!, thoughts: [{ ...a, text: 'Remote text' }, b] } });
  await deliver(harness); await save(); await deliver(harness);
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready('My text');
  const comparison = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
  fireEvent.click(within(comparison).getByRole('button', { name: 'dataSync.useStoredVersion' }));
  fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
  await deliver(harness);
  await ready('Remote text');
  expect(harness.read(resource).value?.thoughts).toEqual([{ ...a, text: 'Remote text', tags: ['custom'] }, b]);
  view.unmount();
});

it('keeps an offline saved creation visible across restart and retries the same command once', async () => {
  const { harness, Workspace, view } = setup(); await ready('');
  const send = jest.mocked(harness.transport.send), online = send.getMockImplementation()!;
  send.mockRejectedValue(new Error('Offline'));
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'Offline creation' } }); await save(); await settle();
  const submitted = JSON.parse(screen.getByTestId('projection').textContent!) as typeof a[];
  const created = submitted.find(item => item.text === 'Offline creation')!;
  expect(created.id).toBeTruthy(); expect(harness.read(resource).value?.thoughts).toEqual([a, b]);
  const commandId = send.mock.calls[0][0].operationId;
  view.unmount(); send.mockImplementation(online);
  const restored = render(<Workspace />); await ready(''); await deliver(harness);
  expect(harness.read(resource).value?.thoughts).toEqual([created, a, b]);
  expect(new Set(send.mock.calls.map(([command]) => command.operationId))).toEqual(new Set([commandId]));
  await deliver(harness); expect(harness.read(resource).value?.thoughts).toHaveLength(3); restored.unmount();
});

it('keeps the staged text when another device deletes the thought and accepts the deletion explicitly', async () => {
  const { harness, view } = setup('a'); await ready(a.text);
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'My retained text' } }); await settle();
  const remaining = { ...structure, ambiguous: ['b'] };
  harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 }, value: { ...original.value!, thoughts: [b], structure: remaining, thoughtsBySection: remaining } });
  await deliver(harness); await ready('My retained text'); await save(); await deliver(harness);
  expect(harness.read(resource).value?.thoughts).toEqual([b]);
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready('My retained text');
  // There is no thought left to write into: the window shows the words and says they stay in a copy of their own.
  expect(screen.getByRole('button', { name: 'freshness.conflictKeepMine' })).toBeDisabled();
  const acceptDeletion = await screen.findByRole('button', { name: 'dataSync.useStoredVersion' });
  await waitFor(() => expect(acceptDeletion).toBeEnabled());
  fireEvent.click(acceptDeletion);
  expect(screen.getByLabelText('Thought')).toHaveValue('My retained text');
  fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmDeletedItem.confirm' })); await settle();
  expect(screen.queryByLabelText('Thought')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'buttons.save' })).toBeDisabled();
  const copies = await harness.engine.listRecoverable();
  const rows = copies.flatMap(({ record }) => record.checkpoint.draft?.thoughts ?? []);
  expect(rows).toContainEqual(expect.objectContaining({ id: a.id, text: 'My retained text' }));
  expect(harness.read(resource).value?.thoughts).toEqual([b]); view.unmount();
});

it('refuses a placement when its outline destination was deleted after the form opened', async () => {
  const { harness, view } = setup('a'); await ready(a.text);
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'Retained placement text' } });
  fireEvent.click(screen.getByLabelText('editThought.outlinePointLabel'));
  fireEvent.click(screen.getByRole('button', { name: 'Main' })); await settle();
  harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 }, value: { ...original.value!,
    outline: { introduction: [{ id: 'intro', text: 'Introduction' }], main: [], conclusion: [] } } });
  await deliver(harness); await save(); await deliver(harness);
  expect(harness.read(resource).value?.thoughts).toEqual([a, b]);
  expect((await harness.commits.list('owner')).some(request => ['conflict', 'refused'].includes(request.state))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready('Retained placement text');
  fireEvent.click(screen.getByLabelText('editThought.outlinePointLabel'));
  fireEvent.click(screen.getByRole('button', { name: 'Introduction' })); await settle();
  expect(screen.getByRole('button', { name: 'buttons.save' })).toBeDisabled();
  fireEvent.click(await screen.findByRole('button', { name: 'dataSync.keepLocal' })); await deliver(harness);
  expect(harness.read(resource).value?.thoughts).toEqual([{ ...a, text: 'Retained placement text', outlinePointId: 'intro', subPointId: null }, b]);
  view.unmount();
});

it('stages consecutive dictated fragments and tag changes without sending before Save', async () => {
  const { harness, view } = setup(); await ready('');
  const callbacks = jest.mocked(useTextDictation).mock.calls.at(-1)![0];
  await act(async () => { await callbacks.onText('First'); await callbacks.onText('Second'); await settleEngine(); });
  await ready('First\n\nSecond');
  expect(screen.getByLabelText('Thought')).toHaveAttribute('data-append-before', '');
  expect(screen.getByLabelText('Thought')).toHaveAttribute('data-append-after', 'First\n\nSecond');
  fireEvent.click(screen.getByRole('button', { name: 'thought.addTagAria' })); await settle();
  expect(screen.getByRole('button', { name: 'thought.removeTagAria' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'thought.removeTagAria' })); await settle();
  expect(screen.queryByRole('button', { name: 'thought.removeTagAria' })).not.toBeInTheDocument();
  expect(harness.transport.send).not.toHaveBeenCalled(); await save(); await deliver(harness);
  expect(harness.read(resource).value?.thoughts).toEqual([expect.objectContaining({ text: 'First\n\nSecond', tags: [] }), a, b]);
  view.unmount();
});

it('reopens a refused creation with its own text and repairs that same thought identity', async () => {
  const { harness, view } = setup(); await ready('');
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'New misplaced thought' } });
  fireEvent.click(screen.getByLabelText('editThought.outlinePointLabel'));
  fireEvent.click(screen.getByRole('button', { name: 'Main' })); await settle();
  harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 }, value: { ...original.value!,
    outline: { introduction: [{ id: 'intro', text: 'Introduction' }], main: [], conclusion: [] } } });
  await deliver(harness); await save(); await deliver(harness);
  const projected = JSON.parse(screen.getByTestId('projection').textContent!) as typeof a[];
  const createdId = projected.find(item => item.text === 'New misplaced thought')!.id;
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready('');
  const choice = await screen.findByRole('option', { name: 'Sermon' });
  fireEvent.change(screen.getByLabelText('dataSync.recoveryLabel'), { target: { value: choice.getAttribute('value') } });
  expect(screen.getByText('New misplaced thought')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' })); await ready('New misplaced thought');
  fireEvent.click(screen.getByLabelText('editThought.outlinePointLabel'));
  fireEvent.click(screen.getByRole('button', { name: 'Introduction' })); await settle();
  fireEvent.click(await screen.findByRole('button', { name: 'dataSync.keepLocal' })); await deliver(harness);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(harness.read(resource).value?.thoughts).toEqual([expect.objectContaining({ id: createdId, text: 'New misplaced thought', outlinePointId: 'intro' }), a, b]);
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready(''); view.unmount();
});

it('creates a fresh second thought while the first saved creation is still offline', async () => {
  const { harness, view } = setup(); await ready('');
  const send = jest.mocked(harness.transport.send), online = send.getMockImplementation()!;
  send.mockRejectedValue(new Error('Offline'));
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'First offline thought' } }); await save(); await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready('');
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'Second offline thought' } }); await save(); await settle();
  expect(harness.read(resource).value?.thoughts).toEqual([a, b]);
  const pending = JSON.parse(screen.getByTestId('projection').textContent!) as typeof a[];
  expect(pending.map(item => item.text)).toEqual(['Second offline thought', 'First offline thought', a.text, b.text]);
  expect(new Set(pending.map(item => item.id)).size).toBe(4);
  send.mockImplementation(online); await deliver(harness);
  expect(harness.read(resource).value?.thoughts).toEqual(pending); view.unmount();
});

// BUG-20261003-one-click-delete-other-screens: Cancel was the one click that lost dictated text for good.
it('asks before Cancel throws typed text away, and keeping on editing keeps it', async () => {
  const { harness, view } = setup(); await ready('');
  fireEvent.click(screen.getByRole('button', { name: 'buttons.cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  const discard = jest.mocked(useTextDictation).mock.results.at(-1)!.value.discard;
  expect(discard).toHaveBeenCalledTimes(1);
  jest.mocked(discard).mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready('');
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'Dictated words' } }); await settle();
  fireEvent.click(screen.getByRole('button', { name: 'buttons.cancel' }));
  fireEvent.click(await screen.findByRole('button', { name: 'common.discardChanges.keep' }));
  await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1)); await settle();
  expect(screen.getByLabelText('Thought')).toHaveValue('Dictated words');
  expect(discard).not.toHaveBeenCalled();
  await save(); await deliver(harness);
  expect(JSON.stringify(harness.read(resource).value?.thoughts)).toContain('Dictated words'); view.unmount();
});


it.each(['capture', 'transcription'])('protects every exit and Save while %s is active', async state => {
  jest.mocked(useTextDictation).mockReturnValue({ isRecording: state === 'capture', isProcessing: state === 'transcription' } as unknown as ReturnType<typeof useTextDictation>);
  const { harness, view } = setup('a'); await ready(a.text);
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'Keep all dictated words' } }); await settle();
  expect(screen.getByRole('button', { name: 'buttons.save' })).toBeDisabled();
  fireEvent.submit(screen.getByRole('button', { name: 'buttons.save' }).closest('form')!);
  fireEvent.click(screen.getByRole('button', { name: 'buttons.cancel' }));
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  if (screen.getAllByRole('dialog').length === 1) fireEvent.click(screen.getByRole('dialog').parentElement!);
  await settle();
  expect(screen.queryByRole('dialog', { name: 'common.discardChanges.title' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Thought')).toHaveValue('Keep all dictated words');
  expect(harness.transport.send).not.toHaveBeenCalled();
  view.unmount();
  jest.mocked(useTextDictation).mockReturnValue({} as ReturnType<typeof useTextDictation>);
});

it('regression pin: keeps a dictated thought insertion undoable in the same mounted editor', async () => {
  mockRealEditor = true;
  try {
    const { view } = setup('a');
    await waitFor(() => expect(view.baseElement.querySelector('.tiptap')).not.toBeNull());
    const editor = mountedEditor(view.baseElement);
    const callbacks = jest.mocked(useTextDictation).mock.calls.at(-1)![0];
    await act(async () => { await callbacks.onText('Dictated passage.'); await settleEngine(); });
    expect(mountedEditor(view.baseElement)).toBe(editor);
    expect(markdown(editor)).toBe(a.text + '\n\nDictated passage.');
    expect(undo(editor)).toBe(true);
    expect(markdown(editor)).toBe(a.text);
    view.unmount();
  } finally { mockRealEditor = false; }
});

it.each([false, true])('E15 overlapping typing and dictation remain visible and saved, type again=%s', async typeAgain => {
  mockRealEditor = true;
  try {
    const { harness, view } = setup('a');
    await waitForMountedEditor(view.baseElement);
    await settle();
    const editor = mountedEditor(view.baseElement);
    const callbacks = jest.mocked(useTextDictation).mock.calls.at(-1)![0];
    typeAtEnd(editor, ' Typed');
    await act(async () => { await callbacks.onText('Dictation'); await settleEngine(); });
    const displayed = markdown(editor);
    if (typeAgain) { typeAtEnd(editor, ' Later'); await settle(); }
    await save(); await deliver(harness);
    const stored = (harness.read(resource).value?.thoughts as unknown as typeof a[]).find(item => item.id === 'a')?.text;
    expect({ displayed, stored }).toEqual({ displayed: a.text + ' Typed\n\nDictation',
      stored: a.text + ' Typed\n\nDictation' + (typeAgain ? ' Later' : '') });
    view.unmount();
  } finally { mockRealEditor = false; }
});

it.each([false, true])('E12 own dictation keeps typing, Undo, Redo and Save, overlap=%s', async overlap => {
  mockRealEditor = true;
  try {
    const { harness, view } = setup('a');
    await waitForMountedEditor(view.baseElement);
    await settle();
    const editor = mountedEditor(view.baseElement);
    const callbacks = jest.mocked(useTextDictation).mock.calls.at(-1)![0];
    typeAtEnd(editor, ' Typed');
    if (!overlap) await settle();
    // Production groups adjacent actions for 500 ms; isolate this requested replacement on both branches.
    act(() => { editor.view.dispatch(closeHistory(editor.state.tr)); });
    await act(async () => { await callbacks.onText('Dictation'); await settleEngine(); });
    const requested = a.text + ' Typed\n\nDictation';
    expect(markdown(editor)).toBe(requested);
    expect(undo(editor)).toBe(true); await settle();
    expect(markdown(editor)).toBe(a.text + ' Typed');
    expect(redo(editor)).toBe(true); await settle();
    expect(markdown(editor)).toBe(requested);
    act(() => { editor.view.dispatch(closeHistory(editor.state.tr)); });
    typeAtEnd(editor, ' Later'); await settle();
    expect(undo(editor)).toBe(true); await settle();
    expect(markdown(editor)).toBe(requested);
    expect(redo(editor)).toBe(true); await settle();
    expect(markdown(editor)).toBe(requested + ' Later');
    expect(mountedEditor(view.baseElement)).toBe(editor);
    await save(); await deliver(harness);
    expect(harness.read(resource).value?.thoughts).toEqual([{ ...a, text: requested + ' Later' }, b]);
    view.unmount();
  } finally { mockRealEditor = false; }
});

it.each([false, true])('U65 own thought draft recovery keeps Undo, Redo, later typing and Save, creation=%s', async creation => {
  const originalNow = Date.now;
  mockRealEditor = true;
  try {
    const { harness, Workspace, view } = setup(creation ? undefined : 'a');
    await waitForMountedEditor(view.baseElement); await settle();
    const opening = creation ? '' : a.text;
    typeAtEnd(mountedEditor(view.baseElement), 'Recovered'); await settle();
    const recovered = opening + 'Recovered';
    view.unmount();
    const restored = render(<Workspace />);
    await waitForMountedEditor(restored.baseElement); await settle();
    const editor = mountedEditor(restored.baseElement);
    typeAtEnd(editor, ' Current'); await settle();
    const before = markdown(editor);
    const choice = await screen.findByRole('option', { name: 'Sermon' });
    fireEvent.change(screen.getByLabelText('dataSync.recoveryLabel'), { target: { value: choice.getAttribute('value') } });
    const recoveredAt = Date.now() + 1000;
    Date.now = () => recoveredAt;
    fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' }));
    await waitFor(() => expect(markdown(editor)).toBe(recovered)); await settle();
    expect(undo(editor)).toBe(true); await settle();
    expect(markdown(editor)).toBe(before);
    expect(redo(editor)).toBe(true); await settle();
    expect(markdown(editor)).toBe(recovered);
    act(() => { editor.view.dispatch(closeHistory(editor.state.tr)); });
    typeAtEnd(editor, ' Later'); await settle();
    expect(undo(editor)).toBe(true); await settle();
    expect(markdown(editor)).toBe(recovered);
    expect(redo(editor)).toBe(true); await settle();
    expect(markdown(editor)).toBe(recovered + ' Later');
    expect(mountedEditor(restored.baseElement)).toBe(editor);
    await save(); await deliver(harness);
    const stored = harness.read(resource).value?.thoughts as unknown as typeof a[];
    expect(stored.find(item => creation ? !['a', 'b'].includes(item.id) : item.id === 'a')?.text).toBe(recovered + ' Later');
    restored.unmount();
  } finally { Date.now = originalNow; mockRealEditor = false; }
});


it('undoes taking the other device thought locally and saves the visible text only on Save', async () => {
  const originalNow = Date.now;
  mockRealEditor = true;
  try {
    const { harness, view } = setup('a');
    const first = await waitForMountedEditor(view.baseElement);
    await settle();
    typeAtEnd(first, ' Laptop.');
    await settle();
    harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 },
      value: { ...original.value!, thoughts: [{ ...a, text: 'Opening thought PHONE.' }, b] } });
    await deliver(harness);
    await save();
    await deliver(harness);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const editor = await waitForMountedEditor(view.baseElement);
    await settle();
    const acceptedAt = Date.now() + 1000;
    Date.now = () => acceptedAt;
    const comparison = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
    const resolution = within(comparison).getByRole('button', { name: 'dataSync.useStoredVersion' });
    await waitFor(() => expect(resolution).toBeEnabled());
    fireEvent.click(resolution);
    fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
    await deliver(harness);
    await settle();
    expect(markdown(editor)).toBe('Opening thought PHONE.');
    expect(mountedEditor(view.baseElement)).toBe(editor);
    const sendsBeforeUndo = jest.mocked(harness.transport.send).mock.calls.length;
    const serverBeforeUndo = harness.read(resource);
    expect(undo(editor)).toBe(true);
    await settle();
    await deliver(harness);
    expect(markdown(editor)).toBe('Opening thought Laptop.');
    expect(harness.transport.send).toHaveBeenCalledTimes(sendsBeforeUndo);
    expect(harness.read(resource)).toEqual(serverBeforeUndo);
    const visible = markdown(editor);
    await save();
    await deliver(harness);
    expect(harness.transport.send).toHaveBeenCalledTimes(sendsBeforeUndo + 1);
    expect(harness.read(resource).value).toMatchObject({ thoughts: [{ ...a, text: visible }, b] });
    expect(visible).toBe('Opening thought Laptop.');
    view.unmount();
  } finally { Date.now = originalNow; mockRealEditor = false; }
});

it.each(['local', 'remote', 'typing'] as const)('opens the exact saved thought after a page restart and waits for %s', async choice => {
  const { harness, view, Workspace } = setup('a'); await ready(a.text);
  fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'Laptop words' } }); await settle();
  harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 },
    value: { ...original.value!, thoughts: [{ ...a, text: 'Phone words' }, b] } });
  await deliver(harness); await save(); await deliver(harness);
  view.unmount();
  jest.mocked(createBrowserDataEngine).mockImplementation(() => ({ ...harness.createBrowser(),
    editorId: (ref, slot = 'default') => editorIdentity('restarted', ref, slot, 'new-opening') }));
  const restarted = render(<Workspace />);
  try {
    await ready('Laptop words'); await settle();
    const review = await screen.findByRole('button', { name: 'dataSync.reviewSavedChange' });
    expect(screen.queryByRole('button', { name: 'dataSync.retry' })).not.toBeInTheDocument();
    expect(harness.read(resource).value?.thoughts).toEqual([{ ...a, text: 'Phone words' }, b]);
    if (choice === 'typing') {
      fireEvent.change(screen.getByLabelText('Thought'), { target: { value: 'Later unsubmitted words' } });
      await settle(); await ready('Later unsubmitted words');
      expect(screen.queryByRole('button', { name: 'dataSync.reviewSavedChange' })).not.toBeInTheDocument();
      expect(harness.read(resource).value?.thoughts).toEqual([{ ...a, text: 'Phone words' }, b]);
      return;
    }
    fireEvent.click(review);
    const words = await screen.findByRole('region', { name: 'dataSync.versionComparison' });
    expect(words).toHaveTextContent('Laptop words');
    expect(words).toHaveTextContent('Phone words');
    expect(harness.read(resource).value?.thoughts).toEqual([{ ...a, text: 'Phone words' }, b]);
    fireEvent.click(within(words).getByRole('button', { name: choice === 'local' ? 'dataSync.useLocalVersion' : 'dataSync.useStoredVersion' }));
    if (choice === 'remote') fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmStoredField.confirm' }));
    await deliver(harness);
    const text = choice === 'local' ? 'Laptop words' : 'Phone words';
    await ready(text);
    expect(harness.read(resource).value?.thoughts).toEqual([{ ...a, text }, b]);
  } finally { restarted.unmount(); }
});

it.each(['tag', 'placement'] as const)('shows the deleted thought instead of an unusable Keep action after a %s change', async change => {
  const { harness, view } = setup('a'); await ready(a.text);
  if (change === 'tag') fireEvent.click(screen.getByRole('button', { name: 'thought.addTagAria' }));
  else {
    fireEvent.click(screen.getByLabelText('editThought.outlinePointLabel'));
    fireEvent.click(screen.getByRole('button', { name: 'Main' }));
  }
  await settle();
  const remaining = { ...structure, ambiguous: ['b'] };
  harness.replace({ ...original, metadata: { ...original.metadata!, revision: 2 },
    value: { ...original.value!, thoughts: [b], structure: remaining, thoughtsBySection: remaining } });
  await deliver(harness); await ready(a.text); await save(); await deliver(harness);
  fireEvent.click(screen.getByRole('button', { name: 'Open' })); await ready(a.text);
  const keep = await screen.findByRole('button', { name: 'freshness.conflictKeepMine' });
  expect(keep).toBeDisabled();
  expect(screen.getByLabelText('dataSync.yourVersion')).toHaveTextContent(a.text);
  const stored = screen.getByRole('button', { name: 'dataSync.useStoredVersion' });
  await waitFor(() => expect(stored).toBeEnabled());
  fireEvent.click(stored);
  fireEvent.click(await screen.findByRole('button', { name: 'dataSync.confirmDeletedItem.confirm' }));
  await deliver(harness);
  expect(screen.queryByLabelText('Thought')).not.toBeInTheDocument();
  expect(harness.read(resource).value?.thoughts).toEqual([b]);
  const copies = await harness.engine.listRecoverable();
  const changeKept = change === 'tag' ? { tags: ['custom'] } : { outlinePointId: 'main' };
  const rows = copies.flatMap(({ record }) => record.checkpoint.draft?.thoughts ?? []);
  expect(rows).toContainEqual(expect.objectContaining({ ...a, ...changeKept }));
  view.unmount();
});
