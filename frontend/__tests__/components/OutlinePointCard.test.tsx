import { LockClosedIcon, LockOpenIcon } from '@heroicons/react/24/outline';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import React from 'react';

import { thoughtLaneId } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import { OutlinePointCard } from '@/components/column/OutlinePointCard';
import { ScriptureLinks } from '@/components/bible/ScriptureLinks';
import { SortableItemActions } from '@/components/SortableItem';
import { createAudioThought } from '@/services/thought.service';
import { sayFailure, type FailureWords } from '@/utils/actionFailureMessage';
import en from '@locales/en/translation.json';
import ru from '@locales/ru/translation.json';
import uk from '@locales/uk/translation.json';

import type { Translate } from '@/components/column/types';
import type { Item } from '@/models/models';
import type { MoverGripProps } from '@/mover/react';

jest.unmock('i18next');

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/utils/recordingDraftStore', () => ({
  ...jest.requireActual('@/utils/recordingDraftStore'),
  saveRecordingDraft: jest.fn(async (input: { id: string }) => input.id),
  deleteRecordingDraft: jest.fn(async () => undefined),
  listRecordingDrafts: jest.fn(async () => []),
  subscribeRecordingDrafts: () => () => undefined,
}));


jest.mock('@/services/thought.service', () => ({ createAudioThought: jest.fn() }));
jest.mock('@/components/column/SubPointList', () => ({
  SubPointList: ({ renderHeader, hideList }: { renderHeader?: (button: React.ReactNode) => React.ReactNode; hideList?: boolean }) =>
    <>{renderHeader?.(null)}{!hideList && <div data-testid="subpoint-editor" />}</>,
}));
jest.mock('@/components/SermonGuidanceTooltips', () => ({ OutlinePointGuidanceTooltip: () => <span>Point help</span> }));
jest.mock('@/components/PointNote', () => ({ __esModule: true, default: ({ note, onChange, isReadOnly }: { note?: string; onChange: (note: string) => void; isReadOnly: boolean }) =>
  <input aria-label="Note" value={note ?? ''} onChange={event => onChange(event.target.value)} readOnly={isReadOnly} /> }));

type RecorderProps = { disabled?: boolean; isProcessing?: boolean; transcriptionError?: FailureWords | null; onClearError: () => void; onError: (words: FailureWords) => void; onRecordingComplete: (blob: Blob) => void; onRecordingStateChange?: (active: boolean) => void };
function mockRecorder(label: string, props: RecorderProps) {
  return <div>
    <button type="button" disabled={props.disabled} aria-busy={props.isProcessing} onClick={() => props.onRecordingComplete(new Blob(['audio']))}>{label} record</button>
    <button type="button" onClick={() => props.onError({ said: 'Device error' })}>{label} error</button>
    {props.transcriptionError && <button type="button" onClick={props.onClearError}>{label} clear: {sayFailure(props.transcriptionError, key => key)}</button>}
    {/* The microphone itself: on and off, as the real recorder reports it. */}
    {props.onRecordingStateChange && <>
      <button type="button" onClick={() => props.onRecordingStateChange!(true)}>{label} microphone on</button>
      <button type="button" onClick={() => props.onRecordingStateChange!(false)}>{label} microphone off</button>
    </>}
  </div>;
}
// The point header and each sub-point lane use the same round recorder; which one is told by where it stands.
jest.mock('@/components/FocusRecorderButton', () => ({ FocusRecorderButton: (props: RecorderProps) => mockRecorder('Rec', props) }));
const recorderButton = (name: string, owner: 'point' | 'sub') => screen.getAllByRole('button', { name })
  .find((button) => Boolean(button.closest('[data-testid^="sub-point-drop-"]')) === (owner === 'sub'))!;

const t = (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key);
const point = { id: 'point', text: 'Point', note: 'Point note', isReviewed: false, subPoints: [{ id: 'sub', text: 'Sub', position: 1, note: 'Sub note' }] };
const item = (id: string, isLocked = false): Item => ({ id, content: id, customTagNames: [], outlinePointId: 'point', isLocked });
const base = { point, pointItems: [], containerId: 'main', t, isOnline: true, setAudioError: jest.fn(), onClearAudioError: jest.fn(), renderItem: (entry: Item) => <p key={entry.id}>{entry.content}</p> };
beforeEach(() => jest.clearAllMocks());

it('opens a scripture reference in the point title without entering point edit mode', () => {
  const onOpen = jest.fn();
  const onSaveEdit = jest.fn();
  render(
    <ScriptureLinks onOpen={onOpen}>
      <OutlinePointCard {...base} point={{ ...point, text: 'Read Ruth 1:2' }} onSaveEdit={onSaveEdit} />
    </ScriptureLinks>
  );

  fireEvent.click(screen.getByRole('button', { name: 'Ruth 1:2' }));

  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ book: 'Ruth', chapter: 1, fromVerse: 2 }));
  expect(onSaveEdit).not.toHaveBeenCalled();
  expect(screen.queryByPlaceholderText('structure.editPointPlaceholder')).not.toBeInTheDocument();
});

it('keeps normalized inline save, blank rejection, cancel, delete and collapse local to the card', () => {
  const onSaveEdit = jest.fn(); const onDeletePoint = jest.fn();
  render(<OutlinePointCard {...base} onSaveEdit={onSaveEdit} onDeletePoint={onDeletePoint} />);
  const deletePoint = screen.getByRole('button', { name: 'common.delete' });
  expect(deletePoint).toHaveClass('actions');
  expect(deletePoint.closest('.row')).toContainElement(screen.getByRole('heading', { name: 'Point' }));
  fireEvent.click(screen.getByRole('heading', { name: 'Point' }));
  const editor = screen.getByRole('textbox');
  expect(editor).toHaveFocus();
  fireEvent.change(editor, { target: { value: '  revised title  ' } });
  fireEvent.keyDown(editor, { key: 'Enter' });
  expect(onSaveEdit).toHaveBeenCalledWith('point', 'Revised title', 'Point');
  fireEvent.click(screen.getByRole('heading', { name: 'Point' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  expect(onSaveEdit).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('heading', { name: 'Point' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Discard this' } });
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'common.collapse' }));
  expect(screen.queryByTestId('sub-point-drop-sub')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'common.expand' }));
  expect(screen.getByTestId('sub-point-drop-sub')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'common.delete' }));
  expect(onDeletePoint).toHaveBeenCalledWith('point');
});

it.each(['Enter', 'Save', 'reverted typing'])('keeps a refreshed point title when closing without a change via %s', action => {
  const onSaveEdit = jest.fn();
  const { rerender } = render(<OutlinePointCard {...base} onSaveEdit={onSaveEdit} />);
  fireEvent.click(screen.getByRole('heading', { name: 'Point' }));
  const editor = screen.getByRole('textbox');
  if (action === 'reverted typing') {
    fireEvent.change(editor, { target: { value: 'Draft title' } });
    fireEvent.change(editor, { target: { value: 'Point' } });
  }

  rerender(<OutlinePointCard {...base} point={{ ...point, text: 'Saved on the phone' }} onSaveEdit={onSaveEdit} />);
  expect(editor).toHaveValue('Point');
  if (action === 'Save') fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  else fireEvent.keyDown(editor, { key: 'Enter' });

  expect(onSaveEdit).not.toHaveBeenCalled();
  expect(screen.getByRole('heading', { name: 'Saved on the phone' })).toBeVisible();
});

it('preserves an explicit capitalization correction to a legacy title', () => {
  const onSaveEdit = jest.fn();
  render(<OutlinePointCard {...base} point={{ ...point, text: 'lowercase title' }} onSaveEdit={onSaveEdit} />);

  fireEvent.click(screen.getByRole('heading', { name: 'lowercase title' }));
  fireEvent.keyDown(screen.getByDisplayValue('lowercase title'), { key: 'Enter' });
  expect(onSaveEdit).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('heading', { name: 'lowercase title' }));
  const editor = screen.getByDisplayValue('lowercase title');
  fireEvent.change(editor, { target: { value: 'Lowercase title' } });
  fireEvent.keyDown(editor, { key: 'Enter' });
  expect(onSaveEdit).toHaveBeenCalledTimes(1);
  expect(onSaveEdit).toHaveBeenCalledWith('point', 'Lowercase title', 'lowercase title');
});

it('preserves focus actions, all-thought lock semantics, note ownership and AI gating', () => {
  const onAddThought = jest.fn(); const onTogglePointLock = jest.fn(); const onAiSortPoint = jest.fn(); const onSetPointNote = jest.fn(); const onSetSubPointNote = jest.fn();
  const props = { ...base, pointItems: [item('first'), item('second')], isFocusMode: true, onAddThought, onTogglePointLock, onAiSortPoint, onSetPointNote, onSetSubPointNote, showNotes: true };
  const { rerender } = render(<OutlinePointCard {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'structure.addThoughtToPoint' }));
  expect(onAddThought).toHaveBeenCalledWith('main', 'point');
  fireEvent.click(screen.getByTestId('outline-point-ai-sort-point'));
  expect(onAiSortPoint).toHaveBeenCalledWith('point');
  fireEvent.click(screen.getByRole('button', { name: 'Lock all thoughts in this structure point' }));
  expect(onTogglePointLock).toHaveBeenCalledWith('point', true);
  fireEvent.change(screen.getAllByRole('textbox', { name: 'Note' })[0], { target: { value: 'Updated point' } });
  fireEvent.change(screen.getAllByRole('textbox', { name: 'Note' })[1], { target: { value: 'Updated sub' } });
  expect(onSetPointNote).toHaveBeenCalledWith('point', 'Updated point');
  expect(onSetSubPointNote).toHaveBeenCalledWith('point', 'sub', 'Updated sub');
  rerender(<OutlinePointCard {...props} pointItems={[item('first', true)]} />);
  expect(screen.getByRole('button', { name: 'All thoughts in this structure point are locked' })).toBeDisabled();
  expect(screen.getByTestId('outline-point-ai-sort-point')).toBeDisabled();
  expect(screen.getAllByRole('textbox', { name: 'Note' }).every(input => input.hasAttribute('readonly'))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Unlock all thoughts in this structure point' }));
  expect(onTogglePointLock).toHaveBeenLastCalledWith('point', false);
});

it('keeps point and subpoint recording targets, processing and error feedback separate', async () => {
  const onAudioThoughtCreated = jest.fn();
  let resolveAudio!: (value: Awaited<ReturnType<typeof createAudioThought>>) => void;
  jest.mocked(createAudioThought).mockImplementationOnce(() => new Promise(resolve => { resolveAudio = resolve; }) as ReturnType<typeof createAudioThought>);
  render(<OutlinePointCard {...base} sermonId="sermon" onAudioThoughtCreated={onAudioThoughtCreated} audioError={{ said: 'Point failure' }} />);
  fireEvent.click(recorderButton('Rec record', 'point'));
  await waitFor(() => expect(createAudioThought).toHaveBeenCalledWith(expect.any(Blob), 'sermon', 0, 3, 'point', undefined, { id: expect.any(String), sectionId: 'main' }));
  expect(recorderButton('Rec record', 'point')).toHaveAttribute('aria-busy', 'true');
  await act(async () => resolveAudio({ id: 'created' } as Awaited<ReturnType<typeof createAudioThought>>));
  expect(onAudioThoughtCreated).toHaveBeenCalledWith({ id: 'created' }, 'main');
  expect(recorderButton('Rec record', 'point')).toHaveAttribute('aria-busy', 'false');
  fireEvent.click(recorderButton('Rec clear: Point failure', 'point'));
  expect(base.onClearAudioError).toHaveBeenCalled();
  fireEvent.click(recorderButton('Rec error', 'point'));
  expect(base.setAudioError).toHaveBeenLastCalledWith({ said: 'Device error' });
  jest.mocked(createAudioThought).mockResolvedValueOnce({ id: 'sub-created' } as Awaited<ReturnType<typeof createAudioThought>>);
  fireEvent.click(recorderButton('Rec record', 'sub'));
  await waitFor(() => expect(createAudioThought).toHaveBeenLastCalledWith(expect.any(Blob), 'sermon', 0, 3, 'point', 'sub', { id: expect.any(String), sectionId: 'main' }));
  await waitFor(() => expect(recorderButton('Rec record', 'sub')).toHaveAttribute('aria-busy', 'false'));
  fireEvent.click(recorderButton('Rec error', 'sub'));
  expect(recorderButton('Rec clear: Device error', 'sub')).toBeVisible();
  fireEvent.click(recorderButton('Rec clear: Device error', 'sub'));
  expect(screen.queryAllByRole('button', { name: 'Rec clear: Device error' }).filter((button) => button.closest('[data-testid^="sub-point-drop-"]'))).toHaveLength(0);
});

// The header locks every thought of the point; a thought card locks one. Same action, same sign:
// an open padlock while the thoughts can move, a closed one once they are locked.
const glyphOf = (element: React.ReactElement) => {
  const { container, unmount } = render(element);
  const glyph = container.querySelector('svg path')?.getAttribute('d');
  unmount();
  return glyph;
};
const padlockGlyph = (isLocked: boolean) => glyphOf(isLocked ? <LockClosedIcon /> : <LockOpenIcon />);
const thoughtCardLockGlyph = (isLocked: boolean) => glyphOf(
  <SortableItemActions item={item('card', isLocked)} containerId="main" isHighlighted={false} isDragging={false} isDeleting={false}
    canEdit={false} isLocked={isLocked} mutationDisabled={false} canToggleLock showDeleteIcon={false}
    sectionIconColorClasses="" t={t} isOverlay={false} />
);

it.each([false, true])('draws the point lock toggle as the same padlock a thought card shows (locked=%s)', isLocked => {
  const padlock = padlockGlyph(isLocked);
  expect(padlock).toBeTruthy();
  expect(padlock).not.toBe(padlockGlyph(!isLocked));
  expect(thoughtCardLockGlyph(isLocked)).toBe(padlock);
  render(<OutlinePointCard {...base} pointItems={[item('first', isLocked)]} onTogglePointLock={jest.fn()} />);
  const toggle = screen.getByRole('button', {
    name: isLocked ? 'Unlock all thoughts in this structure point' : 'Lock all thoughts in this structure point',
  });
  expect(toggle.querySelector('svg path')?.getAttribute('d')).toBe(padlock);
  expect(toggle).toHaveAttribute('data-state', isLocked ? 'locked' : 'unlocked');
});

const locales = { en, ru, uk } as const;
it.each([
  ['ru', 1, '1 мысль'], ['ru', 3, '3 мысли'], ['ru', 5, '5 мыслей'], ['ru', 21, '21 мысль'],
  ['uk', 1, '1 думка'], ['uk', 3, '3 думки'], ['uk', 5, '5 думок'],
  ['en', 1, '1 thought'], ['en', 3, '3 thoughts'],
] as const)('%s: a point with %i thoughts reads "%s"', async (lng, count, expected) => {
  const i18n = createInstance();
  await i18n.init({ lng, resources: { [lng]: { translation: locales[lng] } }, interpolation: { escapeValue: false } });
  const pointItems = Array.from({ length: count }, (_, index) => item(`thought-${index}`));
  render(<OutlinePointCard {...base} t={i18n.t.bind(i18n) as Translate} pointItems={pointItems} />);
  expect(screen.getByText(expected)).toBeInTheDocument();
});

// BUG-20261004-point-add-thought-only-in-one-column: the point's "+" opened manual entry only when one
// column was on screen; with two or three columns the header kept the microphone and lost the "+".
it.each([false, true])('offers manual entry of a thought into the point on any board (focus=%s)', isFocusMode => {
  const onAddThought = jest.fn();
  const { rerender } = render(<OutlinePointCard {...base} isFocusMode={isFocusMode} onAddThought={onAddThought} pointItems={[item('first')]} />);
  fireEvent.click(screen.getByRole('button', { name: 'structure.addThoughtToPoint' }));
  expect(onAddThought).toHaveBeenCalledWith('main', 'point');
  rerender(<OutlinePointCard {...base} isFocusMode={isFocusMode} onAddThought={onAddThought} pointItems={[item('first', true)]} />);
  expect(screen.getByRole('button', { name: 'All thoughts in this structure point are locked' })).toBeDisabled();
});

// BUG-20261004-point-title-crushed-on-phone: the title group started at zero width (flex-1), so the
// header actions squeezed the title to "нач…". jsdom does not lay out, so this guards the mechanism;
// the widths were measured live at 1280 and 386 px.
it('lets the header actions take a second line instead of squeezing the title', () => {
  render(<OutlinePointCard {...base} onAddThought={jest.fn()} pointItems={[item('first')]} />);
  const title = screen.getByRole('heading', { name: 'Point' });
  const row = title.closest('.flex-wrap');
  expect(row).not.toBeNull();
  const titleGroup = Array.from(row!.children).find((child) => child.contains(title))!;
  expect(titleGroup).toHaveClass('grow');
  expect(titleGroup).not.toHaveClass('flex-1');
  const actions = Array.from(row!.children).find((child) => child.contains(screen.getByRole('button', { name: 'structure.addThoughtToPoint' })))!;
  expect(actions).toHaveClass('ml-auto');
});

it.each([false, true])('collapses nested content and restores it without emitting writes (focus=%s)', isFocusMode => {
  const onSaveEdit = jest.fn();
  // The point's own lane, for the hand: the lane below the header when open, the whole shell when collapsed.
  const ownLane = () => document.querySelectorAll(`[data-mover-container="${CSS.escape(thoughtLaneId({ section: 'main', pointId: 'point', subPointId: null }))}"]`);
  render(<OutlinePointCard {...base} isFocusMode={isFocusMode} onSaveEdit={onSaveEdit} pointItems={[{ ...item('nested'), subPointId: 'sub' }]} />);
  expect(screen.getByText('nested')).toBeVisible();
  expect(ownLane()).toHaveLength(1);
  expect(ownLane()[0]).not.toContainElement(screen.getByRole('heading', { name: 'Point' }));
  fireEvent.click(screen.getByRole('button', { name: 'common.collapse' }));
  expect(screen.queryByTestId('sub-point-drop-sub')).not.toBeInTheDocument();
  expect(screen.queryByText('nested')).not.toBeInTheDocument();
  expect(ownLane()).toHaveLength(1);
  expect(ownLane()[0]).toContainElement(screen.getByRole('heading', { name: 'Point' }));
  expect(ownLane()[0]).toHaveAttribute('data-mover-accepts', 'thought');
  expect(screen.getByRole('button', { name: 'common.expand' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByRole('heading', { name: 'Point' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'common.expand' }));
  expect(screen.getByText('nested')).toBeVisible();
  expect(ownLane()).toHaveLength(1);
  expect(ownLane()[0]).not.toContainElement(screen.getByRole('heading', { name: 'Point' }));
  expect(onSaveEdit).not.toHaveBeenCalled();
});

it('renames, removes and adds sub-points in the lanes, where the list above them used to repeat them', () => {
  const onAddSubPoint = jest.fn();
  const onEditSubPoint = jest.fn();
  const onDeleteSubPoint = jest.fn();
  render(<OutlinePointCard {...base} onAddSubPoint={onAddSubPoint} onEditSubPoint={onEditSubPoint} onDeleteSubPoint={onDeleteSubPoint} />);
  const section = screen.getByTestId('sub-point-drop-sub');
  const lane = within(section);
  const rename = lane.getByRole('button', { name: 'common.edit' });
  const remove = lane.getByRole('button', { name: 'common.delete' });
  expect(section).toHaveClass('row');
  expect(rename.parentElement).toHaveClass('actions');
  expect(rename.parentElement).toContainElement(remove);

  fireEvent.click(rename);
  fireEvent.change(lane.getByDisplayValue('Sub'), { target: { value: 'renamed sub' } });
  fireEvent.keyDown(lane.getByDisplayValue('Renamed sub'), { key: 'Enter' });
  expect(onEditSubPoint).toHaveBeenCalledWith('point', 'sub', 'Renamed sub', 'Sub');

  // The sub-point holds a reminder, so it goes only after the question.
  fireEvent.click(lane.getByRole('button', { name: 'common.delete' }));
  expect(onDeleteSubPoint).not.toHaveBeenCalled();
  fireEvent.click(within(lane.getByRole('alertdialog')).getByRole('button', { name: 'common.delete' }));
  expect(onDeleteSubPoint).toHaveBeenCalledWith('point', 'sub');

  fireEvent.click(screen.getByRole('button', { name: 'Add sub-point' }));
  fireEvent.change(screen.getByPlaceholderText('Sub-point name...'), { target: { value: 'new sub' } });
  fireEvent.keyDown(screen.getByPlaceholderText('Sub-point name...'), { key: 'Enter' });
  expect(onAddSubPoint).toHaveBeenCalledWith('point', 'New sub', expect.any(String));
});

// The owner, 2026-12-05: the point's sketches were hidden while its title was being edited.
it('keeps the point\'s sketches in sight while its title is edited', () => {
  render(<OutlinePointCard {...base} showNotes onSaveEdit={jest.fn()} onSetPointNote={jest.fn()} />);
  expect(screen.getAllByRole('textbox', { name: 'Note' })[0]).toHaveValue('Point note');
  fireEvent.click(screen.getByRole('heading', { name: 'Point' }));
  expect(screen.getByDisplayValue('Point')).toBeInTheDocument();
  expect(screen.getAllByRole('textbox', { name: 'Note' })[0]).toHaveValue('Point note');
});

it('offers «Переместить…» on an unlocked point outside focus mode and nowhere on a locked one (a lock pins the place)', () => {
  const onMovePoint = jest.fn();
  const props = { ...base, pointItems: [item('first'), item('second', true)], onMovePoint };
  const { rerender } = render(<OutlinePointCard {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'structure.movePoint' }));
  expect(onMovePoint).toHaveBeenCalledWith('point');

  // A point without thoughts is not locked.
  rerender(<OutlinePointCard {...props} pointItems={[]} />);
  expect(screen.getByRole('button', { name: 'structure.movePoint' })).toBeInTheDocument();

  rerender(<OutlinePointCard {...props} pointItems={[item('first', true), item('second', true)]} />);
  expect(screen.queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();

  rerender(<OutlinePointCard {...props} isFocusMode />);
  expect(screen.queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
});

describe('the grip that carries the point', () => {
  const gripProps = (): MoverGripProps => ({ onPointerDown: jest.fn(), style: {}, 'data-gesture-ignore': true });
  const grip = () => screen.queryByTestId('point-grip-point');

  it('is the grip the block is lifted by: what it is given goes on it', () => {
    const props = gripProps();
    render(<OutlinePointCard {...base} gripProps={props} />);
    expect(grip()).toHaveAttribute('data-gesture-ignore', 'true');
    fireEvent.pointerDown(grip()!);
    expect(props.onPointerDown).toHaveBeenCalledTimes(1);
  });

  it('is not there when the block is not lifted here', () => {
    render(<OutlinePointCard {...base} gripProps={null} />);
    expect(grip()).toBeNull();
  });

  it('is the grip it is given, on a locked point too: the column decides which point stays put', () => {
    render(<OutlinePointCard {...base} gripProps={gripProps()} pointItems={[item('first', true)]} />);
    expect(grip()).not.toBeNull();
  });

  it('is not offered while the title is typed, and comes back when it is closed', () => {
    render(<OutlinePointCard {...base} gripProps={gripProps()} onSaveEdit={jest.fn()} />);
    fireEvent.click(screen.getByRole('heading', { name: 'Point' }));
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(grip()).toBeNull();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(grip()).not.toBeNull();
  });

  it('is not offered while the microphone of the point is on', () => {
    render(<OutlinePointCard {...base} sermonId="sermon" gripProps={gripProps()} />);
    fireEvent.click(recorderButton('Rec microphone on', 'point'));
    expect(grip()).toBeNull();
    fireEvent.click(recorderButton('Rec microphone off', 'point'));
    expect(grip()).not.toBeNull();
  });

  it('is not offered while the microphone of one of its sub-points is on: carried to another section, the block is drawn anew', () => {
    render(<OutlinePointCard {...base} sermonId="sermon" gripProps={gripProps()} />);
    // The sub-point's recorder has to say when its microphone is on, as the point's does.
    const subMicrophone = screen.queryAllByRole('button', { name: 'Rec microphone on' })
      .find(button => button.closest('[data-testid^="sub-point-drop-"]'));
    expect(subMicrophone).toBeDefined();
    fireEvent.click(subMicrophone!);
    expect(grip()).toBeNull();
  });

  it.each(['point', 'sub'] as const)('is not offered while a take of the %s is being sent, and comes back once it is in', async owner => {
    let resolveAudio!: (value: Awaited<ReturnType<typeof createAudioThought>>) => void;
    jest.mocked(createAudioThought).mockImplementationOnce(() => new Promise(resolve => { resolveAudio = resolve; }) as ReturnType<typeof createAudioThought>);
    render(<OutlinePointCard {...base} sermonId="sermon" onAudioThoughtCreated={jest.fn()} gripProps={gripProps()} />);
    fireEvent.click(recorderButton('Rec record', owner));
    await waitFor(() => expect(createAudioThought).toHaveBeenCalled());
    expect(grip()).toBeNull();
    await act(async () => resolveAudio({ id: 'created' } as Awaited<ReturnType<typeof createAudioThought>>));
    expect(grip()).not.toBeNull();
  });
});

describe('«Переместить…» of a sub-point in the lanes while the block records', () => {
  // Sent under another point, a sub-point's lane is drawn anew there, and the take would be lost with the old one.
  const subMove = () => within(screen.getByTestId('sub-point-drop-sub')).queryByRole('button', { name: 'structure.movePoint' });
  const inSubLane = (name: string) => screen.getAllByRole('button', { name }).find(button => button.closest('[data-testid^="sub-point-drop-"]'))!;
  const lanes = { onAddSubPoint: jest.fn(), onEditSubPoint: jest.fn(), onDeleteSubPoint: jest.fn(), onMoveSubPoint: jest.fn() };

  it.each([
    ['the point\'s', (name: string) => recorderButton(name, 'point')],
    ['a sub-point\'s', inSubLane],
  ])('is not offered while %s microphone is on, and comes back once it is off', (_owner, microphone) => {
    render(<OutlinePointCard {...base} {...lanes} sermonId="sermon" />);
    expect(subMove()).not.toBeNull();
    fireEvent.click(microphone('Rec microphone on'));
    expect(subMove()).toBeNull();
    fireEvent.click(microphone('Rec microphone off'));
    expect(subMove()).not.toBeNull();
  });

  it('is not offered while a take is being sent, and comes back once it is in', async () => {
    let resolveAudio!: (value: Awaited<ReturnType<typeof createAudioThought>>) => void;
    jest.mocked(createAudioThought).mockImplementationOnce(() => new Promise(resolve => { resolveAudio = resolve; }) as ReturnType<typeof createAudioThought>);
    render(<OutlinePointCard {...base} {...lanes} sermonId="sermon" onAudioThoughtCreated={jest.fn()} />);
    fireEvent.click(recorderButton('Rec record', 'point'));
    await waitFor(() => expect(subMove()).toBeNull());
    await act(async () => resolveAudio({ id: 'created' } as Awaited<ReturnType<typeof createAudioThought>>));
    expect(subMove()).not.toBeNull();
  });
});

describe('what the block tells the column about its recordings', () => {
  // The column keeps a point that records where it is: no grip, no «Переместить…» (a block drawn anew loses the take).
  const said = (onRecordingChange: jest.Mock) => onRecordingChange.mock.calls.at(-1);
  const subMicrophone = (name: string) => screen.getAllByRole('button', { name })
    .find(button => button.closest('[data-testid^="sub-point-drop-"]'))!;

  it('says the point records while its microphone is on, and no longer once it is off', () => {
    const onRecordingChange = jest.fn();
    render(<OutlinePointCard {...base} sermonId="sermon" onRecordingChange={onRecordingChange} />);
    expect(said(onRecordingChange)).toEqual(['point', false]);
    fireEvent.click(recorderButton('Rec microphone on', 'point'));
    expect(said(onRecordingChange)).toEqual(['point', true]);
    fireEvent.click(recorderButton('Rec microphone off', 'point'));
    expect(said(onRecordingChange)).toEqual(['point', false]);
  });

  it('says the point records while the microphone of one of its sub-points is on', () => {
    const onRecordingChange = jest.fn();
    render(<OutlinePointCard {...base} sermonId="sermon" onRecordingChange={onRecordingChange} />);
    fireEvent.click(subMicrophone('Rec microphone on'));
    expect(said(onRecordingChange)).toEqual(['point', true]);
    fireEvent.click(subMicrophone('Rec microphone off'));
    expect(said(onRecordingChange)).toEqual(['point', false]);
  });

  it('says the point records until every open microphone of the block is off', () => {
    const onRecordingChange = jest.fn();
    render(<OutlinePointCard {...base} sermonId="sermon" onRecordingChange={onRecordingChange} />);
    fireEvent.click(recorderButton('Rec microphone on', 'point'));
    fireEvent.click(subMicrophone('Rec microphone on'));
    fireEvent.click(recorderButton('Rec microphone off', 'point'));
    expect(said(onRecordingChange)).toEqual(['point', true]);
    fireEvent.click(subMicrophone('Rec microphone off'));
    expect(said(onRecordingChange)).toEqual(['point', false]);
  });

  it.each(['point', 'sub'] as const)('says the point records while a take of the %s is being sent, and no longer once it is in', async owner => {
    const onRecordingChange = jest.fn();
    let resolveAudio!: (value: Awaited<ReturnType<typeof createAudioThought>>) => void;
    jest.mocked(createAudioThought).mockImplementationOnce(() => new Promise(resolve => { resolveAudio = resolve; }) as ReturnType<typeof createAudioThought>);
    render(<OutlinePointCard {...base} sermonId="sermon" onAudioThoughtCreated={jest.fn()} onRecordingChange={onRecordingChange} />);
    fireEvent.click(recorderButton('Rec record', owner));
    await waitFor(() => expect(said(onRecordingChange)).toEqual(['point', true]));
    await act(async () => resolveAudio({ id: 'created' } as Awaited<ReturnType<typeof createAudioThought>>));
    expect(said(onRecordingChange)).toEqual(['point', false]);
  });

  it('says the point records nothing any more when its block goes away', () => {
    const onRecordingChange = jest.fn();
    const { unmount } = render(<OutlinePointCard {...base} sermonId="sermon" onRecordingChange={onRecordingChange} />);
    fireEvent.click(recorderButton('Rec microphone on', 'point'));
    expect(said(onRecordingChange)).toEqual(['point', true]);
    unmount();
    expect(said(onRecordingChange)).toEqual(['point', false]);
  });
});

it('marks the card as what flies under the hand: the outermost element of the block, its spacing outside', () => {
  const { container } = render(<OutlinePointCard {...base} />);
  expect(container.children).toHaveLength(1);
  expect(container.firstElementChild).toHaveAttribute('data-mover-body');
  expect(container.firstElementChild).toContainElement(screen.getByRole('heading', { name: 'Point' }));
});
