import { act, fireEvent, render, screen, within } from '@testing-library/react';

import PlanEditsWindow, { type PlanEditsWindowProps } from '@/(pages)/(private)/sermons/[id]/plan/PlanEditsWindow';

let mockDictation: Record<string, unknown>;
const mockDictate: { onText?: (text: string) => void } = {};
jest.mock('@/hooks/useTextDictation', () => ({ useTextDictation: (options: { onText: (text: string) => void }) => { mockDictate.onText = options.onText; return mockDictation; } }));
jest.mock('@/components/FocusRecorderButton', () => ({ FocusRecorderButton: () => <button type="button">mic</button> }));
jest.mock('@/components/audio-recorder/RecordingDraftBanner', () => ({ __esModule: true, default: () => null }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));

let mockWide = true;
jest.mock('@/utils/pageWidth', () => ({ ...jest.requireActual('@/utils/pageWidth'), pageMatches: () => mockWide }));

const accept = jest.fn(() => Promise.resolve());
const props = (over: Partial<PlanEditsWindowProps> = {}): PlanEditsWindowProps => ({
  sermonId: 's', pointId: 'p', pointName: 'Point', edits: [], road: new Set(), atStart: false, busy: false, onUnsentTaken: jest.fn(), onSend: jest.fn((_said: string, taken: () => void) => { taken(); return Promise.resolve(true); }), onGoTo: jest.fn(), onClose: jest.fn(),
  thoughts: <p>the thoughts</p>, thoughtCount: 10, plan: <p>the plan</p>, planTools: null, ...over,
});
const edit = (id: string, rank: number, more = {}) => ({ id, rank, text: `said ${id}`, sermonId: 's', pointId: 'p', cells: { p: id }, createdAt: '', ...more });
const field = () => screen.getByRole('textbox');
const send = () => screen.getByRole('button', { name: 'plan.edits.send' });

beforeEach(() => {
  localStorage.clear();
  mockWide = true;
  accept.mockClear();
  mockDictation = { recordingKey: 'k', isProcessing: false, isRecording: false, inWork: 0, error: null, appliedDraftIds: [], shownDraftIds: [], accept, transcriptionBlocked: false };
});

it('keeps his thoughts and his plan before his eyes, each folded by its head', () => {
  render(<PlanEditsWindow {...props()} />);
  const thoughts = screen.getByTestId('plan-edits-thoughts');
  expect(within(thoughts).getByText('the thoughts')).toBeInTheDocument();
  fireEvent.click(within(thoughts).getByRole('button', { expanded: true }));
  expect(within(thoughts).queryByText('the thoughts')).not.toBeInTheDocument();
  expect(screen.getByText('the plan')).toBeInTheDocument();
});

it('on a narrow page opens on the plan, one part at a time', () => {
  mockWide = false;
  render(<PlanEditsWindow {...props()} />);
  expect(screen.queryByText('the thoughts')).not.toBeInTheDocument();
  fireEvent.click(within(screen.getByTestId('plan-edits-thoughts')).getByRole('button', { expanded: false }));
  expect(screen.getByText('the thoughts')).toBeInTheDocument();
  expect(screen.queryByText('the plan')).not.toBeInTheDocument();
});

it('puts what he says into the field, sends it once and is ready for the next round', () => {
  const given = props();
  render(<PlanEditsWindow {...given} />);
  expect(send()).toBeDisabled();
  act(() => mockDictate.onText?.('Take Simeon out.'));
  act(() => mockDictate.onText?.('Add the lights.'));
  expect(field()).toHaveValue('Take Simeon out.\nAdd the lights.');
  fireEvent.click(send());
  expect(given.onSend).toHaveBeenCalledWith('Take Simeon out.\nAdd the lights.', expect.any(Function));
  expect(accept).toHaveBeenCalled();
  expect(field()).toHaveValue('');
  expect(send()).toBeDisabled();
});

it('brings back what a failed request held, before the words typed meanwhile', () => {
  const given = props();
  const view = render(<PlanEditsWindow {...given} />);
  fireEvent.change(field(), { target: { value: 'and this' } });
  view.rerender(<PlanEditsWindow {...given} unsent="Take Simeon out." />);
  expect(field()).toHaveValue('Take Simeon out.\nand this');
  expect(given.onUnsentTaken).toHaveBeenCalled();
});

it('sends nothing while an answer is on its way or a recording is in work', () => {
  const given = props({ busy: true });
  const view = render(<PlanEditsWindow {...given} />);
  fireEvent.change(field(), { target: { value: 'next' } });
  expect(send()).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('plan.edits.working');
  // The button that began the work shows it, in its full colour; the line is for the ear.
  expect(send()).toHaveAttribute('aria-busy', 'true');
  expect(send()).toHaveClass('disabled:!opacity-100');
  expect(screen.getByRole('status')).toHaveClass('sr-only');
  mockDictation = { ...mockDictation, isRecording: true };
  view.rerender(<PlanEditsWindow {...given} busy={false} />);
  expect(send()).toBeDisabled();
  expect(screen.getByRole('button', { name: 'plan.edits.done' })).toBeDisabled();
});

it('shows every earlier edit with the way back to its plan, and to the plan before them all', () => {
  const given = props({ edits: [edit('a', 1, { base: { p: 'was' } }), edit('b', 2, { parent: 'a' })], atId: 'a', road: new Set(['a']) });
  render(<PlanEditsWindow {...given} />);
  const [before, first, second] = within(screen.getByTestId('plan-edits-history')).getAllByRole('listitem');
  expect(within(first).getByRole('button')).toBeDisabled();
  expect(second).toHaveTextContent('plan.edits.left');
  fireEvent.click(within(before).getByRole('button'));
  fireEvent.click(within(second).getByRole('button'));
  expect(jest.mocked(given.onGoTo).mock.calls).toEqual([[{ id: 'a', which: 'before' }], [{ id: 'b', which: 'after' }]]);
});

it('keeps the words in the field until the request holds them, and after that only what was typed meanwhile', async () => {
  let taken: () => void = () => undefined;
  let answer: (answered: boolean) => void = () => undefined;
  const given = props({ onSend: jest.fn((_said, onTaken) => { taken = onTaken; return new Promise<boolean>((resolve) => { answer = resolve; }); }) });
  render(<PlanEditsWindow {...given} />);
  fireEvent.change(field(), { target: { value: 'Shorter.' } });
  fireEvent.click(send());
  expect(field()).toHaveValue('Shorter.');
  expect(send()).toBeDisabled();
  expect(accept).not.toHaveBeenCalled();
  fireEvent.change(field(), { target: { value: 'Shorter. And one more' } });
  act(() => taken());
  expect(field()).toHaveValue('And one more');
  expect(accept).toHaveBeenCalled();
  await act(async () => answer(true));
});

it('keeps the words in the field when the request could not begin', async () => {
  render(<PlanEditsWindow {...props({ onSend: jest.fn(() => Promise.resolve(false)) })} />);
  fireEvent.change(field(), { target: { value: 'Shorter.' } });
  await act(async () => { fireEvent.click(send()); });
  expect(field()).toHaveValue('Shorter.');
  expect(send()).toBeEnabled();
  expect(accept).not.toHaveBeenCalled();
});

it('keeps typed words when it closes and brings them back by itself, and none after they were sent', () => {
  const view = render(<PlanEditsWindow {...props()} />);
  fireEvent.change(field(), { target: { value: 'half a thought' } });
  fireEvent.click(screen.getByRole('button', { name: 'plan.edits.done' }));
  expect(accept).toHaveBeenCalled();
  view.unmount();
  const again = render(<PlanEditsWindow {...props()} />);
  expect(field()).toHaveValue('half a thought');
  fireEvent.click(send());
  again.unmount();
  render(<PlanEditsWindow {...props()} />);
  expect(field()).toHaveValue('');
});

it('does not close over a recording the device could not keep: it is nowhere else', () => {
  mockDictation = { ...mockDictation, onlyHere: true, error: { key: 'audio.draft.saveFailed' } };
  render(<PlanEditsWindow {...props()} />);
  expect(screen.getByRole('button', { name: 'plan.edits.done' })).toBeDisabled();
});
