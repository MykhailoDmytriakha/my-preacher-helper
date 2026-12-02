import { writeForeignEvidence } from '@test-utils/foreignContentEvidence';
import * as foreignContent from '@/components/ui/foreignContent';
// The real react-markdown, not the global stub in jest.setup.js: a section's reference must become a link.
jest.unmock('react-markdown');
jest.unmock('remark-gfm');
jest.unmock('rehype-raw');
jest.unmock('rehype-sanitize');

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import CouncilDetailPage from '@/(pages)/(private)/care/council/[id]/page';
import { actionClock } from '@/data-engine/actionClock.client';
import { createBrowserDataEngine } from '@/data-engine/browser.client';
import { applyCommand } from '@/data-engine/protocol';
import { planDataCommand } from '@/data-engine/serverRelations';
import { DataEngineProvider } from '@/data-engine/react.client';
import { markdown, mountedEditor } from '@test-utils/richMarkdownHistory';
import type { CouncilTopic } from '@/models/models';

import { documentEngineHarness, settleEngine } from '../../test-utils/documentEngineHarness';

import type { Json, ResourceSnapshot } from '@/data-engine/types';

jest.mock('@/components/ui/foreignContent', () => ({
  ...jest.requireActual('@/components/ui/foreignContent'), __esModule: true,
}));

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: { firstDayOfWeek: 'monday' } }) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }), useParams: () => ({ id: 'council-1' }), usePathname: () => '/care/council/council-1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: jest.fn() }));
jest.mock('@/data-engine/react.client', () => ({ ...jest.requireActual('@/data-engine/react.client'), isCollectionOnEngine: () => true }));
jest.mock('@/hooks/useCouncilsRead', () => ({ useCouncilsRead: () => ({ councils: [], loading: false, error: null, refresh: jest.fn() }) }));
let mockRealEditor = false;
jest.mock('@/components/ui/RichMarkdownEditor', () => ({ RichMarkdownEditor: (props: React.ComponentProps<typeof import('@/components/ui/RichMarkdownEditor').RichMarkdownEditor>) => {
  if (!mockRealEditor) return null;
  const { RichMarkdownEditor } = jest.requireActual('@/components/ui/RichMarkdownEditor');
  return <RichMarkdownEditor {...props} />;
} }));
jest.mock('@/components/ui/RichMarkdownToolbar', () => ({ RichMarkdownToolbar: () => null }));
jest.mock('@/components/FloatingTextScaleControls', () => ({ __esModule: true, default: () => null }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const resource = { collection: 'councils', id: 'council-1' };
const topic: CouncilTopic = { id: 'topic-1', title: 'Bring all notes', summary: 'Prepared', questions: [], options: [] };
const asJson = <T,>(value: T): Json => JSON.parse(JSON.stringify(value)) as Json;
/** A council written before the counter existed (BUG-20261004-council-without-rev-refuses-title). */
const revless: ResourceSnapshot = {
  resource,
  metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
  value: { userId: 'owner', title: 'Original council', status: 'preparing', date: '2026-09-27', topics: asJson([topic]),
    createdAt: '2026-09-01T10:00:00.000Z', updatedAt: '2026-09-01T10:00:00.000Z' },
};

const settle = async () => { await act(async () => { await settleEngine(); }); };

async function renderCouncilWithTopics(topics: CouncilTopic[]) {
  const harness = documentEngineHarness({
    ...revless,
    value: { ...revless.value, topics: asJson(topics) },
  }, { apply: async (command, stored) => command.kind === 'update' && command.councilTopicPlacement
    ? (await planDataCommand(command, stored, { get: async () => stored, list: async () => [stored] })).result
    : applyCommand(command, stored) });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><CouncilDetailPage /></DataEngineProvider>);
  await screen.findByTestId('council-topic-topic-1');
  await settle();
  return harness;
}

async function deliverCouncilChanges(harness: ReturnType<typeof documentEngineHarness>) {
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
    await settleEngine();
  });
  await act(async () => {
    await harness.engine.retry(resource);
    await settleEngine();
  });
}

it('puts held-council outcome controls in a wrapping row under the full decision and history', async () => {
  const decision = 'Keep the original decision and its complete explanation on one line where it fits.';
  const prior = 'Earlier wording';
  const harness = documentEngineHarness({ ...revless, value: { ...revless.value, status: 'held',
    topics: asJson([{ ...topic, discussed: true, decision, changes: [{ at: '2026-11-30', from: prior, to: decision }] }]) } });
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  render(<DataEngineProvider><CouncilDetailPage /></DataEngineProvider>);
  const item = await screen.findByTestId('council-topic-topic-1');
  const outcome = within(item).getAllByText(decision, { exact: true })[0];
  const edit = within(item).getByRole('button', { name: 'council.topic.editOutcome' });
  expect(outcome.parentElement).toContainElement(within(item).getByText(prior, { exact: true }));
  expect(outcome.parentElement?.nextElementSibling).toBe(edit.parentElement);
  expect(edit.parentElement).toHaveClass('flex-wrap');
});

it('delivers a new title for a council written before it had a version counter', async () => {
  const harness = documentEngineHarness(revless);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const Workspace = ({ active = true }: { active?: boolean }) => <DataEngineProvider>{active && <CouncilDetailPage />}</DataEngineProvider>;
  const view = render(<Workspace />);
  await screen.findByDisplayValue('Original council');
  await settle();

  fireEvent.change(screen.getByDisplayValue('Original council'), { target: { value: 'Renamed old council' } });
  await settle();
  view.rerender(<Workspace active={false} />);
  await settle();

  await waitFor(() => expect(harness.server.value?.title).toBe('Renamed old council'));
  expect(harness.server.value?.rev).toBe(1);
  view.unmount();
});

it('shows later stored council words after the document refuses an edit before echoing it', async () => {
  const harness = documentEngineHarness(revless);
  const browser = harness.createBrowser();
  const openEditor = browser.engine.openEditor.bind(browser.engine);
  const refusal = new Error('Cannot stage the local title yet');
  const opening = jest.spyOn(browser.engine, 'openEditor').mockImplementation(async (...args) => {
    const editor = await openEditor(...args);
    if (args[0].collection === resource.collection && args[0].id === resource.id) {
      jest.spyOn(editor, 'edit').mockRejectedValueOnce(refusal);
    }
    return editor;
  });
  jest.mocked(createBrowserDataEngine).mockReturnValue(browser);
  const view = render(<DataEngineProvider><CouncilDetailPage /></DataEngineProvider>);
  try {
    const field = await screen.findByTestId('council-title');
    await settle();
    fireEvent.change(field, { target: { value: 'Words just entered on the council page' } });
    await settle();
    expect(field).toHaveValue('Words just entered on the council page');
    expect(harness.transport.send).not.toHaveBeenCalled();
    await act(async () => { await harness.remote({ title: 'Council title from the phone' }); });
    await waitFor(() => expect(field).toHaveValue('Council title from the phone'));
    const recovery = screen.getByText('dataSync.refusedInputText');
    fireEvent.click(recovery);
    expect(within(recovery.closest('details')!).getByText('Words just entered on the council page')).toBeInTheDocument();
    expect(harness.server.value?.title).toBe('Council title from the phone');
  } finally {
    view.unmount();
    opening.mockRestore();
  }
});

it.each([
  { direction: 'up', row: 'Second section', id: 'topic-2', opening: { previous: 'topic-1', next: 'topic-3' },
    destination: { previous: null, next: 'topic-1' }, order: ['topic-2', 'topic-1', 'topic-3'] },
  { direction: 'down', row: 'Second section', id: 'topic-2', opening: { previous: 'topic-1', next: 'topic-3' },
    destination: { previous: 'topic-3', next: null }, order: ['topic-1', 'topic-3', 'topic-2'] },
])('keeps the exact council section and its visible neighbors when moving $direction offline', async ({ direction, row, id, opening, destination, order }) => {
  const topics = [topic, { ...topic, id: 'topic-2', title: 'Second section' }, { ...topic, id: 'topic-3', title: 'Third section' }];
  const harness = await renderCouncilWithTopics(topics);
  act(() => harness.engine.setOnline(false));
  fireEvent.click(screen.getByTestId('council-reorder'));
  const section = screen.getByText(row, { exact: true }).closest('li')!;
  const label = direction === 'up' ? 'council.detail.moveUp' : 'council.detail.moveDown';
  fireEvent.click(within(section).getByRole('button', { name: label }));
  await deliverCouncilChanges(harness);
  expect(harness.transport.send).not.toHaveBeenCalled();
  act(() => harness.engine.setOnline(true));
  await deliverCouncilChanges(harness);
  await waitFor(() => expect(harness.server.value?.topics).toMatchObject(order.map(id => ({ id }))));
  expect(harness.transport.send).toHaveBeenCalledWith(expect.objectContaining({
    councilTopicPlacement: expect.objectContaining({ stepId: id, opening, destination, observedRevision: 1 }),
  }));
});

it('records the time of the explicit position choice, rather than resending an older gesture', async () => {
  const topics = [topic, { ...topic, id: 'topic-2', title: 'Second section' }, { ...topic, id: 'topic-3', title: 'Third section' }];
  const gesture = { earliestMs: 1_800_000_000_010, latestMs: 1_800_000_000_014 };
  const decision = { earliestMs: 1_800_000_000_080, latestMs: 1_800_000_000_084 };
  const clock = jest.spyOn(actionClock, 'capture').mockReturnValue(gesture);
  try {
    const harness = await renderCouncilWithTopics(topics);
    act(() => harness.engine.setOnline(false));
    fireEvent.click(screen.getByTestId('council-reorder'));
    const section = screen.getByText('Second section', { exact: true }).closest('li')!;
    fireEvent.click(within(section).getByRole('button', { name: 'council.detail.moveUp' }));
    await deliverCouncilChanges(harness);
    harness.silentRemote({ topics: asJson([topics[0], topics[2], topics[1]]) });
    act(() => harness.engine.setOnline(true));
    await deliverCouncilChanges(harness);
    const keep = await screen.findByRole('button', { name: 'dataSync.useLocalVersion' });
    clock.mockReturnValue(decision);
    fireEvent.click(keep);
    await deliverCouncilChanges(harness);
    await waitFor(() => expect(harness.transport.send).toHaveBeenLastCalledWith(expect.objectContaining({
      councilTopicPlacement: expect.objectContaining({ stepId: 'topic-2', observedRevision: 2, time: decision }),
    })));
  } finally { clock.mockRestore(); }
});

describe('council nested deletion guards', () => {
  const decisionTopic = {
    ...topic,
    questions: [{ id: 'question-1', question: 'What did we decide?', answer: 'Keep the hall booking.' }],
    options: [{ id: 'option-1', text: 'Keep the hall booking' }],
    acceptedOptionId: 'option-1',
    decision: 'Keep the hall booking.',
    discussed: true,
  };

  async function askAndCancel(trigger: HTMLElement, harness: ReturnType<typeof documentEngineHarness>) {
    fireEvent.click(trigger);
    const dialog = await screen.findByRole('dialog');
    await deliverCouncilChanges(harness);
    expect((harness.server.value as any)?.topics[0]).toMatchObject(decisionTopic);
    fireEvent.click(dialog.querySelectorAll('button')[1]);
    await deliverCouncilChanges(harness);
    expect((harness.server.value as any)?.topics[0]).toMatchObject(decisionTopic);
  }

  it('asks before removing a question and its answer, and cancellation keeps both', async () => {
    const harness = await renderCouncilWithTopics([decisionTopic]);
    fireEvent.click(screen.getByTestId('council-topic-edit-topic-1'));
    const question = screen.getByDisplayValue('What did we decide?').closest('li') as HTMLElement;
    await askAndCancel(within(question).getByRole('button'), harness);

    const retryQuestion = screen.getByDisplayValue('What did we decide?').closest('li') as HTMLElement;
    fireEvent.click(within(retryQuestion).getByRole('button'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(dialog.querySelectorAll('button')[0]);
    await waitFor(() => expect(screen.queryByDisplayValue('What did we decide?')).not.toBeInTheDocument());
    await deliverCouncilChanges(harness);
    expect((harness.server.value as any)?.topics[0].questions).toEqual([]);
  });

  it('does not apply an old question-removal confirmation after that question is edited', async () => {
    const harness = await renderCouncilWithTopics([decisionTopic]);
    fireEvent.click(screen.getByTestId('council-topic-edit-topic-1'));
    const question = screen.getByDisplayValue('What did we decide?').closest('li') as HTMLElement;
    fireEvent.click(within(question).getByRole('button'));
    const dialog = await screen.findByRole('dialog');

    const latestTopic: CouncilTopic = {
      ...decisionTopic,
      questions: [{
        id: 'question-1', question: 'What did we decide?', answer: 'The hall is now reserved for Saturday.',
      }],
    };
    await act(async () => { await harness.remote({ topics: asJson([latestTopic]) }); await settleEngine(); });
    fireEvent.click(dialog.querySelectorAll('button')[0]);
    await settle();
    await deliverCouncilChanges(harness);

    expect((harness.server.value as any)?.topics[0].questions).toEqual(latestTopic.questions);
    expect(screen.getByDisplayValue('What did we decide?')).toBeInTheDocument();
  });

  it('does not apply an old option-removal confirmation after its option text changes', async () => {
    const harness = await renderCouncilWithTopics([decisionTopic]);
    fireEvent.click(screen.getByTestId('council-topic-edit-topic-1'));
    const option = screen.getByDisplayValue('Keep the hall booking').closest('li') as HTMLElement;
    fireEvent.click(within(option).getByRole('button'));
    const dialog = await screen.findByRole('dialog');
    const latestTopic: CouncilTopic = {
      ...decisionTopic,
      options: [{ id: 'option-1', text: 'Keep the hall booking for Saturday' }],
    };
    await act(async () => { await harness.remote({ topics: asJson([latestTopic]) }); await settleEngine(); });
    fireEvent.click(dialog.querySelectorAll('button')[0]);
    await settle();
    await deliverCouncilChanges(harness);

    expect((harness.server.value as any)?.topics[0].options).toEqual(latestTopic.options);
  });

  it('does not apply an old topic-removal confirmation after the topic changes', async () => {
    const harness = await renderCouncilWithTopics([decisionTopic]);
    fireEvent.click(screen.getByTestId('council-topic-edit-topic-1'));
    fireEvent.click(screen.getByRole('button', { name: 'council.topic.delete' }));
    const dialog = await screen.findByRole('dialog');
    const latestTopic: CouncilTopic = { ...decisionTopic, summary: 'Newly written summary' };
    await act(async () => { await harness.remote({ topics: asJson([latestTopic]) }); await settleEngine(); });
    fireEvent.click(dialog.querySelectorAll('button')[0]);
    await settle();
    await deliverCouncilChanges(harness);

    expect((harness.server.value as any)?.topics).toEqual([latestTopic]);
  });

  it('asks before removing the accepted option that carries the recorded decision', async () => {
    const harness = await renderCouncilWithTopics([decisionTopic]);
    fireEvent.click(screen.getByTestId('council-topic-edit-topic-1'));
    const option = screen.getByDisplayValue('Keep the hall booking').closest('li') as HTMLElement;
    await askAndCancel(within(option).getByRole('button'), harness);

    const retryOption = screen.getByDisplayValue('Keep the hall booking').closest('li') as HTMLElement;
    fireEvent.click(within(retryOption).getByRole('button'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(dialog.querySelectorAll('button')[0]);
    await waitFor(() => expect(screen.queryByDisplayValue('Keep the hall booking')).not.toBeInTheDocument());
    await deliverCouncilChanges(harness);
    const stored = (harness.server.value as any)?.topics[0];
    expect(stored.options).toEqual([]);
    expect(stored.acceptedOptionId).toBeUndefined();
    expect(stored.decision).toBe('Keep the hall booking.');
  });

  it('asks before removing a whole section with its question, answer, option and decision', async () => {
    const harness = await renderCouncilWithTopics([decisionTopic]);
    fireEvent.click(screen.getByTestId('council-topic-edit-topic-1'));
    await askAndCancel(screen.getByRole('button', { name: 'council.topic.delete' }), harness);

    fireEvent.click(screen.getByRole('button', { name: 'council.topic.delete' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(dialog.querySelectorAll('button')[0]);
    await waitFor(() => expect(screen.queryByTestId('council-topic-topic-1')).not.toBeInTheDocument());
    await deliverCouncilChanges(harness);
    expect((harness.server.value as any)?.topics).toEqual([]);
  });
});

// Case 2026-10-12-block-diagram, L8: a reference in a council's section opens its verse, as in a note or a group.
it('makes a reference in a section of the council a link to the verse', async () => {
  const withVerse: ResourceSnapshot = { ...revless, value: { ...revless.value as object, topics: asJson([{ ...topic, summary: 'Прочитать Рим 8:28 вместе' }]) } };
  const harness = documentEngineHarness(withVerse);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const view = render(<DataEngineProvider><CouncilDetailPage /></DataEngineProvider>);
  await screen.findByDisplayValue('Original council');
  await settle();
  await waitFor(() => expect(Array.from(view.container.querySelectorAll('[data-scripture-link]')).map((link) => link.textContent)).toContain('Рим 8:28'));
  view.unmount();
});

// Codex review 2026-10-27: the questions and answers were drawn as strings, and one line alone did not say the
// council's language.
it('links a reference in a question and its answer, read in the language of the whole council', async () => {
  const ukrainian: ResourceSnapshot = { ...revless, value: { ...revless.value as object, title: 'Братська рада: молитва і мудрість', topics: asJson([{ ...topic, title: 'Мудрість', summary: 'Що каже Писання', questions: [{ id: 'q1', question: 'Як просити, як у 1Цар 3:9?', answer: 'Просити з вірою' }] }]) } };
  const harness = documentEngineHarness(ukrainian);
  jest.mocked(createBrowserDataEngine).mockImplementation(harness.createBrowser);
  const view = render(<DataEngineProvider><CouncilDetailPage /></DataEngineProvider>);
  await screen.findByDisplayValue('Братська рада: молитва і мудрість');
  await settle();
  await waitFor(() => expect(Array.from(view.container.querySelectorAll('[data-scripture-link]')).map((link) => link.textContent)).toContain('1Цар 3:9'));
  // Ohienko's 1 Kings under a Russian interface: the mark beside the link names its Bible.
  expect(view.container.querySelector('[data-scripture-bible]')).not.toBeNull();
  view.unmount();
});


it('keeps the council summary caret and next character through an unsolicited refresh', async () => {
  mockRealEditor = true;
  const initial = 'Alpha abcdef END\n\nMiddle unchanged\n\nTail';
  try {
    const harness = await renderCouncilWithTopics([{ ...topic, summary: initial }]);
    fireEvent.click(screen.getByTestId('council-topic-edit-topic-1'));
    const editor = mountedEditor(document.body);
    const arrivalPath = jest.spyOn(foreignContent, 'applyForeignContent');
    act(() => { editor.commands.setTextSelection(10); editor.view.focus(); });
    await act(async () => { await harness.remote({ topics: asJson([{ ...topic, summary: initial.replace('Tail', 'PHONE Tail') }]) }); await settleEngine(); });
    await waitFor(() => expect(markdown(editor)).toContain('PHONE Tail'));
    const paths = arrivalPath.mock.results.map(result => result.value);
    arrivalPath.mockRestore();
    writeForeignEvidence('caller-council-far', paths);
    expect(editor.state.selection.head).toBe(10);
    expect(paths).toEqual([{ fallback: false }]);
    act(() => { editor.commands.insertContent('X'); });
    expect(markdown(editor)).toBe('Alpha abcXdef END\n\nMiddle unchanged\n\nPHONE Tail');
  } finally { mockRealEditor = false; }
});


it('stores the next keystroke at the retained caret after an adjacent arrival in the council summary', async () => {
  mockRealEditor = true;
  const initial = 'First words\n\nLast words\n\nTail';
  try {
    const harness = await renderCouncilWithTopics([{ ...topic, summary: initial }]);
    fireEvent.click(screen.getByTestId('council-topic-edit-topic-1'));
    const editor = mountedEditor(document.body);
    const arrivalPath = jest.spyOn(foreignContent, 'applyForeignContent');
    act(() => { editor.commands.setTextSelection(4); editor.view.focus(); });
    jest.mocked(harness.transport.send).mockClear();
    const adopted = initial.replace('Last words', 'PHONEARRIVAL sacred words\n\nLast words');
    const expected = adopted.replace('First words', 'FirXst words');
    await act(async () => { await harness.remote({ topics: asJson([{ ...topic, summary: adopted }]) }); await settleEngine(); });
    await waitFor(() => expect(markdown(editor)).toContain('PHONEARRIVAL'));

    expect(harness.transport.send).not.toHaveBeenCalled();
    const paths = arrivalPath.mock.results.map(result => result.value);
    arrivalPath.mockRestore();
    writeForeignEvidence('caller-council-adjacent', paths);
    expect(paths).toEqual([{ fallback: false }]);
    expect(editor.state.selection.toJSON()).toEqual({ type: 'text', anchor: 4, head: 4 });
    act(() => { editor.commands.insertContent('X'); });
    expect(markdown(editor)).toBe(expected);
    await act(async () => { await settleEngine(); });
    await waitFor(() => expect((harness.server.value?.topics as { summary: string }[])[0].summary).toBe(markdown(editor)));
  } finally { mockRealEditor = false; }
});
