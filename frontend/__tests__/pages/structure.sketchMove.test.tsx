import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { toast } from 'sonner';

import StructurePage from '@/(pages)/(private)/sermons/[id]/structure/page';
import { sketchItemId } from '@/(pages)/(private)/sermons/[id]/structure/sketchMover';
import { materializedNoteId, materializeOutlineNotes, outlineNoteSketchId, placeScratchNotes } from '@/utils/scratchPlacement';
import { createMockSermon, createMockThought } from '@test-utils/structure-test-utils';

import type { ScratchNote, Sermon, SermonOutline } from '@/models/models';
import type { PlaceScratchNotes } from '@/utils/scratchMoveUndo';
import type { OutlineSketchGap, ScratchPlace } from '@/utils/scratchPlacement';

const mockPlaceScratchNotes = jest.fn<Promise<void>, Parameters<PlaceScratchNotes>>();
const moveReceipt = { operationId: 'move-request' };
const undoReceipt = { operationId: 'undo-request', acceptedUndo: Promise.resolve(true) };
const mockEngineWriter = {
  addSketch: jest.fn(), editSketch: jest.fn(), deleteSketch: jest.fn(), setThoughtLocks: jest.fn(),
};
let mockEngineDocument: Sermon;
let mockReadOnly: boolean;
let mockReview: boolean;
let mockQuery: URLSearchParams;
let mockChooseGap: (gap: OutlineSketchGap) => void;

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), prefetch: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => mockQuery,
  usePathname: () => '/sermons/sermon-1/structure',
  useParams: () => ({ id: 'sermon-1' }),
}));
jest.mock('react-i18next', () => {
  const t = (key: string, options?: { defaultValue?: string; sketch?: string; place?: string }) => {
    const words = options?.sketch ?? options?.place;
    return words ? `${key} ${words}` : options?.defaultValue ?? key;
  };
  return { useTranslation: () => ({ t }) };
});
jest.mock('sonner', () => ({ toast: { message: jest.fn(() => 'move-undo'), success: jest.fn(), error: jest.fn(), info: jest.fn(), dismiss: jest.fn() } }));
jest.mock('@/hooks/useTags', () => {
  const allTags: unknown[] = [];
  return { useTags: () => ({ allTags }) };
});
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  DataDocumentProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useDataEngine: () => ({ owner: 'user-1', browser: null, error: null }),
  useOpenDocumentAnswerScopes: () => [],
}));
jest.mock('@/data-engine/DataSyncStatus', () => ({ DataSyncStatus: () => null }));
jest.mock('@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter', () => ({
  useEngineStructureWriter: (id: string, owner: string) => ({
    recovery: jest.requireActual('@/components/plan-editor/useOutlineConflict').useOutlineConflict(owner, id),
    writer: mockEngineWriter,
    document: { data: mockEngineDocument, loading: false, readOnly: mockReadOnly },
  }),
}));
jest.mock('@/(pages)/(private)/sermons/[id]/hooks/useScratchDataDocument', () => ({
  useScratchDataDocument: () => ({ placeScratchNotes: mockPlaceScratchNotes }),
}));
jest.mock('@/(pages)/(private)/sermons/[id]/structure/hooks/useAiSortingDiff', () => ({
  useAiSortingDiff: () => ({ isDiffModeActive: mockReview, highlightedItems: {}, handlePlacementCaptured: jest.fn() }),
}));
jest.mock('@/components/sermon/scratch/MoveSketchDialog', () => {
  const { default: Dialog } = jest.requireActual<typeof import('@/components/sermon/scratch/MoveSketchDialog')>('@/components/sermon/scratch/MoveSketchDialog');
  return { __esModule: true, default: (props: React.ComponentProps<typeof Dialog>) => {
    // Retain a selection from the previous render so a stale event can be submitted after publication.
    mockChooseGap = props.onMove;
    return <Dialog {...props} />;
  } };
});

const outline: SermonOutline = {
  introduction: [{ id: 'intro', text: 'Opening', note: 'Old reminder', subPoints: [{ id: 'intro-sub', text: 'Opening question', note: 'Old sub-point reminder', position: 1 }] }],
  main: [],
  conclusion: [{ id: 'end', text: 'Closing', subPoints: [{ id: 'end-sub', text: 'Application', position: 1 }] }],
};
const source = { section: 'introduction', pointId: 'intro', subPointId: null } as const;
const destination = { section: 'conclusion', pointId: 'end', subPointId: 'end-sub' } as const;
const addNote = (id: string, text: string, place: ScratchPlace): ScratchNote => ({
  id, text, createdAt: '2026-11-19', outlinePointId: place.pointId ?? undefined, subPointId: place.subPointId ?? undefined,
});
const noteRows = [
  addNote('moving', 'Move these words', source), addNote('source-next', 'Home neighbour', source),
  addNote('sub-sketch', 'Opening sub-point sketch', { ...source, subPointId: 'intro-sub' }),
  addNote('target-first', 'First application', destination), addNote('target-next', 'Next application', destination),
];
const row = (id: string) => within(screen.getByTestId(`node-sketch-${id}`));
const openMove = (id = 'moving') => fireEvent.click(row(id).getByRole('button', { name: 'structure.movePoint' }));
const dialog = () => within(screen.getByRole('dialog', { name: 'structure.moveSketchTitle' }));
const destinationButton = () => within(dialog().getByRole('group', { name: 'Application' }))
  .getByRole('button', { name: 'structure.moveSketchAfter First application' });
const undoOffer = () => jest.mocked(toast.message).mock.calls[0][1] as { duration: number; action: { label: string; onClick: () => void } };
const undo = () => act(() => undoOffer().action.onClick());
const lock = (pointId: string) => createMockThought({ id: `lock-${pointId}`, outlinePointId: pointId, isLocked: true });

function draw(page: ReturnType<typeof render>, patch: Partial<Sermon>) {
  mockEngineDocument = { ...mockEngineDocument, ...patch };
  page.rerender(<StructurePage />);
}

function publishMove(page: ReturnType<typeof render>, without?: string) {
  const notes = noteRows.filter(note => note.id !== without);
  draw(page, { scratch: placeScratchNotes(notes, ['moving'], destination, 'target-next') });
}

async function moveToApplication() {
  openMove();
  fireEvent.click(destinationButton());
  await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
}

beforeEach(() => {
  mockReadOnly = false;
  mockReview = false;
  mockQuery = new URLSearchParams();
  mockEngineDocument = createMockSermon({ id: 'sermon-1', userId: 'user-1', outline, scratch: noteRows });
  mockPlaceScratchNotes.mockReset().mockImplementation(async (_ids, _place, _beforeId, onPlaced, undoOf) => {
    onPlaced?.(undoOf ? undoReceipt : moveReceipt);
  });
  localStorage.clear();
});

it.each(['', 'sections=introduction'])('offers Move beside Delete on editable point and sub-point rows (%s)', query => {
  mockQuery = new URLSearchParams(query);
  render(<StructurePage />);
  for (const id of ['moving', 'sub-sketch']) {
    const move = row(id).getByRole('button', { name: 'structure.movePoint' });
    expect(move).toHaveAttribute('title', 'structure.movePoint');
    expect(move.nextElementSibling).toBe(row(id).getByRole('button', { name: 'scratch.node.delete' }));
  }
  openMove('sub-sketch');
  expect(dialog().getByRole('group', { name: 'Application' })).toBeInTheDocument();
  expect(screen.queryByPlaceholderText('planEditor.note.placeholder')).not.toBeInTheDocument();
});

it('hides Move on the read-only board, during AI review, and under a locked point', () => {
  mockReadOnly = true;
  const readOnly = render(<StructurePage />);
  expect(row('moving').queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
  readOnly.unmount();

  mockReadOnly = false;
  const page = render(<StructurePage />);
  mockReview = true;
  page.rerender(<StructurePage />);
  expect(row('moving').queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
  mockReview = false;
  draw(page, { thoughts: [lock('intro')] });
  for (const id of ['moving', 'sub-sketch']) {
    expect(row(id).queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
  }
  expect(row('target-first').getByRole('button', { name: 'structure.movePoint' })).toBeEnabled();
});

it('waits for capture, offers ten seconds of Undo and restores the exact gap after document publication', async () => {
  let capture!: () => void;
  mockPlaceScratchNotes.mockImplementationOnce((_ids, _place, _before, onPlaced) => new Promise<void>(resolve => {
    capture = () => { onPlaced?.(moveReceipt); resolve(); };
  }));
  const page = render(<StructurePage />);
  openMove();
  fireEvent.click(destinationButton());
  expect(mockPlaceScratchNotes.mock.calls).toEqual([[['moving'], destination, 'target-next', expect.any(Function)]]);
  expect(toast.success).not.toHaveBeenCalled();
  expect(screen.getAllByTestId(/node-sketch-/).map(element => element.textContent)).toEqual(noteRows.map(note => note.text));

  publishMove(page);
  await act(async () => { capture(); });
  expect(screen.getAllByTestId(/node-sketch-/).map(element => element.textContent)).toEqual([
    'Home neighbour', 'Opening sub-point sketch', 'First application', 'Move these words', 'Next application',
  ]);
  expect(toast.message).toHaveBeenCalledWith('structure.movePending', expect.anything());
  expect(undoOffer()).toMatchObject({ duration: 10_000, action: { label: 'structure.undo' } });

  undo();
  expect(mockPlaceScratchNotes.mock.calls).toEqual([
    [['moving'], destination, 'target-next', expect.any(Function)], [['moving'], source, 'source-next', expect.any(Function), moveReceipt.operationId],
  ]);
  await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('structure.moveSketchUndone'));
  page.unmount();
  expect(toast.dismiss).toHaveBeenCalledWith('move-undo');
});

it.each(['neighbour removed', 'node removed', 'point locked'])('refuses Undo if the way back changed (%s)', async reason => {
  const page = render(<StructurePage />);
  await moveToApplication();
  publishMove(page, reason === 'neighbour removed' ? 'source-next' : undefined);
  if (reason === 'node removed') draw(page, { outline: { ...outline, introduction: [] } });
  if (reason === 'point locked') draw(page, { thoughts: [lock('intro')] });
  undo();

  expect(mockPlaceScratchNotes).toHaveBeenCalledTimes(1);
  expect(jest.mocked(toast.info).mock.calls[0][0]).toBe('structure.moveSketchNoWayBack');
  expect(toast.message).toHaveBeenCalledTimes(1);
});

it('moves nothing when a review began after opening and refuses Undo during a later review', async () => {
  const page = render(<StructurePage />);
  openMove();
  mockReview = true;
  page.rerender(<StructurePage />);
  fireEvent.click(destinationButton());
  expect(mockPlaceScratchNotes).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledWith('structure.planCommands.boardHeld');

  mockReview = false;
  page.rerender(<StructurePage />);
  await moveToApplication();
  publishMove(page);
  mockReview = true;
  page.rerender(<StructurePage />);
  undo();
  expect(mockPlaceScratchNotes).toHaveBeenCalledTimes(1);
  expect(toast.info).toHaveBeenCalledTimes(2);
});

it('does not write a stale choice whose neighbour was deleted while the dialog was open', () => {
  const page = render(<StructurePage />);
  openMove();
  expect(destinationButton()).toBeEnabled();
  const choose = mockChooseGap;
  draw(page, { scratch: noteRows.filter(note => note.id !== 'target-next') });
  act(() => choose({ place: destination, beforeId: 'target-next' }));
  expect(mockPlaceScratchNotes).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
});

it.each(['intro', 'end'])('rechecks the lock at either end of a pending move (%s)', pointId => {
  const page = render(<StructurePage />);
  openMove();
  const choose = mockChooseGap;
  draw(page, { thoughts: [lock(pointId)] });
  act(() => choose({ place: destination, beforeId: 'target-next' }));
  expect(mockPlaceScratchNotes).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
});

it.each([
  { kind: 'point', id: 'intro', text: 'Old reminder', subPointId: null, beforeId: 'moving' },
  { kind: 'subpoint', id: 'intro-sub', text: 'Old sub-point reminder', subPointId: 'intro-sub', beforeId: 'sub-sketch' },
] as const)('moves a legacy $kind reminder and puts the materialized row back into its original gap',
  async ({ kind, id, text, subPointId, beforeId }) => {
    const page = render(<StructurePage />);
    const target = { kind, id };
    const reminderId = outlineNoteSketchId(target);
    const reminder = screen.getByText(text).closest('div')!;
    fireEvent.click(within(reminder).getByRole('button', { name: 'structure.movePoint' }));
    fireEvent.click(destinationButton());
    expect(mockPlaceScratchNotes.mock.calls).toEqual([[[reminderId], destination, 'target-next', expect.any(Function)]]);
    await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));

    const materialized = materializeOutlineNotes(outline, noteRows, [reminderId]);
    const realId = materializedNoteId(target, text);
    draw(page, { outline: materialized.outline, scratch: placeScratchNotes(materialized.notes, [realId], destination, 'target-next') });
    undo();
    expect(mockPlaceScratchNotes).toHaveBeenLastCalledWith([realId], { ...source, subPointId }, beforeId, expect.any(Function), moveReceipt.operationId);
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('structure.moveSketchUndone'));
  });

it('reports a rejected capture and keeps a result that settles after unmount silent', async () => {
  mockPlaceScratchNotes.mockRejectedValueOnce(new Error('Write refused'));
  const page = render(<StructurePage />);
  openMove();
  fireEvent.click(destinationButton());
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save the outline'));
  expect(toast.success).not.toHaveBeenCalled();

  let capture!: () => void;
  mockPlaceScratchNotes.mockImplementationOnce((_ids, _place, _before, onPlaced) => new Promise<void>(resolve => {
    capture = () => { onPlaced?.(moveReceipt); resolve(); };
  }));
  openMove();
  fireEvent.click(destinationButton());
  page.unmount();
  await act(async () => { capture(); });
  expect(toast.success).not.toHaveBeenCalled();
});

it('offers Undo when the original refused move is captured through Retry', async () => {
  mockPlaceScratchNotes.mockRejectedValueOnce(new Error('Write refused'));
  jest.mocked(toast.error).mockReturnValueOnce('move-refusal');
  const page = render(<StructurePage />);
  openMove();
  fireEvent.click(destinationButton());
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save the outline'));
  expect(toast.success).not.toHaveBeenCalled();

  publishMove(page);
  act(() => mockPlaceScratchNotes.mock.calls[0][3]?.(moveReceipt));
  expect(toast.message).toHaveBeenCalledWith('structure.movePending', expect.anything());
  expect(toast.dismiss).toHaveBeenCalledWith('move-refusal');
  expect(undoOffer().action.label).toBe('structure.undo');
});

it('does not send Undo over a newer placement of the sketch in the same point', async () => {
  const page = render(<StructurePage />);
  await moveToApplication();
  draw(page, { scratch: placeScratchNotes(noteRows, ['moving'], destination) });
  undo();
  expect(mockPlaceScratchNotes).toHaveBeenCalledTimes(1);
  expect(toast.info).toHaveBeenCalledWith('structure.moveSketchNoWayBack');
});

it('leaves an unanchored landing alone when several sketches now share it', () => {
  mockEngineDocument = { ...mockEngineDocument, scratch: noteRows.filter(note => !note.id.startsWith('target-')) };
  const page = render(<StructurePage />);
  openMove();
  fireEvent.click(within(dialog().getByRole('group', { name: 'Application' }))
    .getByRole('button', { name: 'structure.moveSketchIntoSubPoint' }));
  const later = addNote('other', 'Another sketch', destination);
  draw(page, { scratch: placeScratchNotes([...mockEngineDocument.scratch!, later], ['moving'], destination) });

  undo();
  expect(mockPlaceScratchNotes).toHaveBeenCalledTimes(1);
  expect(toast.info).toHaveBeenCalledWith('structure.moveSketchNoWayBack');
});

it('does not offer an older move again after a newer command for the same sketch has captured', async () => {
  mockPlaceScratchNotes.mockRejectedValueOnce(new Error('Earlier write refused'));
  render(<StructurePage />);
  openMove();
  fireEvent.click(destinationButton());
  await waitFor(() => expect(toast.error).toHaveBeenCalled());

  openMove();
  fireEvent.click(within(dialog().getByRole('group', { name: 'Application' }))
    .getByRole('button', { name: 'structure.moveSketchAfter Next application' }));
  expect(toast.message).toHaveBeenCalledTimes(1);
  act(() => mockPlaceScratchNotes.mock.calls[0][3]?.(moveReceipt));
  expect(toast.message).toHaveBeenCalledTimes(1);
});

it('keeps Undo for an earlier accepted move after a different sketch is moved', async () => {
  mockPlaceScratchNotes.mockRejectedValueOnce(new Error('Earlier write refused'));
  render(<StructurePage />);
  openMove();
  fireEvent.click(destinationButton());
  await waitFor(() => expect(toast.error).toHaveBeenCalled());

  openMove('source-next');
  fireEvent.click(destinationButton());
  act(() => mockPlaceScratchNotes.mock.calls[0][3]?.(moveReceipt));
  expect(toast.message).toHaveBeenCalledTimes(2);
});

it('expires an older Undo even when a later move returns the sketch to the same slot', async () => {
  const page = render(<StructurePage />);
  await moveToApplication();
  const firstUndo = undoOffer().action.onClick;
  publishMove(page);

  openMove();
  fireEvent.click(within(dialog().getByRole('group', { name: 'Opening' }))
    .getByRole('button', { name: 'structure.moveSketchAfter Home neighbour' }));
  draw(page, { scratch: placeScratchNotes(noteRows, ['moving'], source) });
  openMove();
  fireEvent.click(destinationButton());
  publishMove(page);

  act(firstUndo);
  expect(mockPlaceScratchNotes).toHaveBeenCalledTimes(3);
  expect(toast.info).toHaveBeenCalledWith('structure.moveSketchNoWayBack');
});

it('announces an Undo that needed a retry only after it reaches storage', async () => {
  const page = render(<StructurePage />);
  await moveToApplication();
  publishMove(page);
  mockPlaceScratchNotes.mockRejectedValueOnce(new Error('Undo refused'));
  undo();
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(toast.message).toHaveBeenCalledTimes(1);

  await act(async () => { mockPlaceScratchNotes.mock.calls[1][3]?.(undoReceipt); });
  expect(toast.success).toHaveBeenLastCalledWith('structure.moveSketchUndone');
});

it('waits for the server before reporting whether the original move can still be undone', async () => {
  const page = render(<StructurePage />);
  await moveToApplication();
  publishMove(page);
  let report!: (accepted: boolean) => void;
  const acceptedUndo = new Promise<boolean>(resolve => { report = resolve; });
  mockPlaceScratchNotes.mockImplementationOnce(async (_ids, _place, _before, onPlaced) => {
    onPlaced?.({ operationId: 'undo-request', acceptedUndo });
  });

  undo();
  expect(toast.message).toHaveBeenCalledTimes(1);
  expect(toast.info).not.toHaveBeenCalled();

  await act(async () => { report(false); });
  expect(toast.info).toHaveBeenCalledWith('structure.moveSketchNoWayBack');
  expect(toast.message).toHaveBeenCalledTimes(1);
});

const list = (id: string) => document.querySelector<HTMLElement>(`[data-mover-container="sketches/${id}"]`);
const card = (id: string) => screen.getByTestId(`node-sketch-${id}`);
const gapIn = (element: HTMLElement) => element.querySelector('[data-mover-gap]');
const home = () => list('point/intro')!;
const application = () => list('subpoint/end-sub')!;
const rect = (top: number, height: number) => ({
  left: 20, top, width: 160, height, right: 180, bottom: top + height, x: 20, y: top, toJSON: () => ({}),
}) as DOMRect;

function measureList(element: HTMLElement, top: number) {
  const cards = Array.from(element.querySelectorAll<HTMLElement>(':scope > [data-mover-item]'));
  element.getBoundingClientRect = () => rect(top, cards.length * 30 || (element.classList.contains('min-h-6') ? 24 : 0));
  cards.forEach((entry, index) => { entry.getBoundingClientRect = () => rect(top + index * 30, 30); });
}

function pointer(type: string, element: Element | Window, x: number, y: number, pointerType = 'mouse') {
  act(() => {
    element.dispatchEvent(Object.assign(new MouseEvent(type, {
      clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1,
    }), { pointerId: 1, pointerType }));
  });
}

const press = (target: Element, y = 175) => pointer('pointerdown', target, 50, y);
const moveTo = (y: number, x = 56) => pointer('pointermove', window, x, y);
const release = (y: number) => pointer('pointerup', window, 56, y);
const cancelCarry = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
function liftMoving() {
  press(row('moving').getByText('Move these words'));
  moveTo(175);
}

describe('sketches of a part without a point', () => {
  const loose = (id: string, section: ScratchNote['section']): ScratchNote => ({ id, text: `Words of ${id}`, createdAt: '2026-12-26', section });
  const part = (section: string) => within(screen.getByTestId(`section-sketches-${section}`));

  it.each(['', 'sections=introduction'])('shows them above the points, and says nothing where there are none (%s)', query => {
    mockQuery = new URLSearchParams(query);
    mockEngineDocument = { ...mockEngineDocument, scratch: [...noteRows, loose('early', 'introduction'), { ...loose('waiting', undefined) }] };
    render(<StructurePage />);
    expect(part('introduction').getByText('Words of early')).toBeInTheDocument();
    expect(part('introduction').queryByText('Move these words')).not.toBeInTheDocument();
    expect(screen.queryByText('Words of waiting')).not.toBeInTheDocument();
    expect(screen.queryByTestId('section-sketches-conclusion')).not.toBeInTheDocument();
  });

  it('shows them in a part that has no points at all, and on the read-only board', () => {
    mockEngineDocument = { ...mockEngineDocument, scratch: [loose('early', 'main')] };
    const page = render(<StructurePage />);
    expect(part('main').getByText('Words of early')).toBeInTheDocument();
    page.unmount();
    mockReadOnly = true;
    render(<StructurePage />);
    expect(part('main').getByText('Words of early')).toBeInTheDocument();
    expect(part('main').queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'structure.mainPart' })).queryByText('structure.noEntries')).not.toBeInTheDocument();
  });

  it('moves one to another part of a sermon that has no plan at all', async () => {
    mockEngineDocument = { ...mockEngineDocument, outline: undefined, scratch: [loose('early', 'introduction')] };
    render(<StructurePage />);
    openMove('early');
    const [, , conclusion] = dialog().getAllByRole('group');
    fireEvent.click(within(conclusion).getByRole('button'));
    await waitFor(() => expect(mockPlaceScratchNotes).toHaveBeenCalledTimes(1));
    expect(mockPlaceScratchNotes.mock.calls[0].slice(0, 3)).toEqual([['early'], { section: 'conclusion', pointId: null, subPointId: null }, undefined]);
  });

  it('moves one under a point by the command, and Undo returns it to its part', async () => {
    const early = loose('early', 'introduction');
    mockEngineDocument = { ...mockEngineDocument, scratch: [...noteRows, early] };
    const page = render(<StructurePage />);
    openMove('early');
    fireEvent.click(destinationButton());
    await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
    expect(mockPlaceScratchNotes.mock.calls[0].slice(0, 3)).toEqual([['early'], destination, 'target-next']);
    draw(page, { scratch: placeScratchNotes([...noteRows, early], ['early'], destination, 'target-next') });
    undo();
    expect(mockPlaceScratchNotes.mock.calls[1].slice(0, 3)).toEqual([['early'], { section: 'introduction', pointId: null, subPointId: null }, undefined]);
  });
});

describe('sketches carried by hand', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    cancelCarry();
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('uses the whole row and the mover’s mouse threshold, and keeps a click as edit', () => {
    render(<StructurePage />);
    measureList(home(), 130);
    const moving = card('moving');
    const words = row('moving').getByText('Move these words');
    expect(moving).toHaveAttribute('data-gesture-ignore', 'true');
    expect(moving).toHaveAttribute('data-mover-card-kinds', 'sketch');
    expect(moving).toHaveStyle({ userSelect: 'none' });
    // The wrapper is a plain block: the page at rest stands as it does without the mover.
    expect(moving.className).toBe('');
    press(words);
    moveTo(175, 55);
    expect(moving).not.toHaveAttribute('hidden');
    moveTo(175);
    expect(moving).toHaveAttribute('hidden');
    // The copy in the hand has a ground of its own: bare text would lie over the words below it.
    expect(document.querySelector('[data-mover-copy]')).toHaveClass('before:bg-white', 'dark:before:bg-gray-700');
    // The gap keeps the row's own top margin, so the neighbours do not move when the row is lifted.
    expect(gapIn(home())).toHaveClass('mt-1');
    expect(gapIn(home())?.nextElementSibling).toBe(card('source-next'));
    release(175);
    expect(mockPlaceScratchNotes).not.toHaveBeenCalled();
    expect(card('moving')).toBe(moving);
    act(() => { jest.advanceTimersByTime(1); });

    press(words);
    release(175);
    fireEvent.click(words);
    const editor = row('moving').getByRole('textbox');
    expect(editor).toHaveValue('Move these words');
    expect(moving).toHaveAttribute('data-mover-held');
    expect(moving).not.toHaveAttribute('data-gesture-ignore');
    expect(moving.style.userSelect).toBe('');
    press(moving);
    moveTo(200);
    release(200);
    expect(row('moving').getByRole('textbox')).toBe(editor);
    expect(moving).not.toHaveAttribute('hidden');
  });

  it('lets a quick touch tap edit and a resting finger carry', () => {
    render(<StructurePage />);
    measureList(home(), 130);
    const words = row('moving').getByText('Move these words');
    pointer('pointerdown', words, 50, 175, 'touch');
    act(() => { jest.advanceTimersByTime(249); });
    expect(card('moving')).not.toHaveAttribute('hidden');
    pointer('pointerup', window, 50, 175, 'touch');
    fireEvent.click(words);
    fireEvent.keyDown(row('moving').getByRole('textbox'), { key: 'Escape' });

    pointer('pointerdown', row('moving').getByText('Move these words'), 50, 175, 'touch');
    act(() => { jest.advanceTimersByTime(250); });
    expect(card('moving')).toHaveAttribute('hidden');
    expect(gapIn(home())?.nextElementSibling).toBe(card('source-next'));
    cancelCarry();
    expect(card('moving')).not.toHaveAttribute('hidden');
    expect(mockPlaceScratchNotes).not.toHaveBeenCalled();
  });

  it.each(['structure.movePoint', 'scratch.node.delete'])('leaves %s a button even when the mouse travels', label => {
    render(<StructurePage />);
    measureList(home(), 130);
    const button = row('moving').getByRole('button', { name: label });
    press(button);
    moveTo(210);
    release(210);
    expect(card('moving')).not.toHaveAttribute('hidden');
    expect(gapIn(home())).toBeNull();
    fireEvent.click(button);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(row('moving').queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('lands synchronously between the sketches of a sub-point in another section and holds the projection until capture', async () => {
    let keep!: () => void;
    mockPlaceScratchNotes.mockReturnValueOnce(new Promise<void>(resolve => { keep = resolve; }));
    const page = render(<StructurePage />);
    const target = application();
    measureList(home(), 130);
    measureList(target, 310);
    liftMoving();
    // The board stands still for the hand while the document receives more recent words.
    const latest = noteRows.map(note => note.id === 'moving' ? { ...note, text: 'Latest saved words' } : note);
    draw(page, { scratch: latest });
    expect(card('moving')).toHaveTextContent('Move these words');
    moveTo(334);
    const next = card('target-next');
    expect(gapIn(target)?.nextElementSibling).toBe(next);
    const measured = jest.spyOn(Element.prototype, 'getClientRects');
    release(334);
    expect(mockPlaceScratchNotes).toHaveBeenCalledWith(['moving'], destination, 'target-next');
    expect(measured.mock.contexts.find(element => element.getAttribute('data-mover-item') === sketchItemId('moving'))).toBe(card('moving'));
    expect(card('moving').parentElement).toBe(target);
    expect(card('moving').nextElementSibling).toBe(next);
    expect(card('moving')).toHaveTextContent('Latest saved words');
    expect(toast.success).not.toHaveBeenCalled();

    draw(page, { scratch: [...latest] });
    expect(card('moving').parentElement).toBe(target);
    draw(page, { scratch: placeScratchNotes(latest, ['moving'], destination, 'target-next') });
    await act(async () => { keep(); });
    expect(card('moving').nextElementSibling).toBe(next);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('lands after the row above when the document lost the row below while the sketch was in the hand', () => {
    const page = render(<StructurePage />);
    const target = application();
    measureList(home(), 130);
    measureList(target, 310);
    liftMoving();
    moveTo(334);
    expect(gapIn(target)?.nextElementSibling).toBe(card('target-next'));
    // The board stood still for the hand; the place is read against the document as it is now.
    draw(page, { scratch: noteRows.filter(note => note.id !== 'target-next') });
    release(334);
    expect(mockPlaceScratchNotes).toHaveBeenCalledWith(['moving'], destination, undefined);
  });

  it('reorders an existing DOM row among the sketches of its own point', async () => {
    render(<StructurePage />);
    measureList(home(), 130);
    const moving = card('moving');
    const neighbour = card('source-next');
    press(neighbour, 205);
    moveTo(205);
    moveTo(163);
    expect(gapIn(home())?.nextElementSibling).toBe(moving);
    await act(async () => { release(163); });
    expect(mockPlaceScratchNotes).toHaveBeenCalledWith(['source-next'], source, 'moving');
    expect(neighbour.nextElementSibling).toBe(moving);
    expect(card('source-next')).toBe(neighbour);
  });

  it('gives an empty point a hit area only while a sketch is carried and rolls back a refused write', async () => {
    let refuse!: (error: Error) => void;
    mockPlaceScratchNotes.mockReturnValueOnce(new Promise<void>((_resolve, reject) => { refuse = reject; }));
    render(<StructurePage />);
    const empty = list('point/end')!;
    measureList(home(), 130);
    measureList(empty, 420);
    expect(empty.getBoundingClientRect().height).toBe(0);
    liftMoving();
    expect(empty.getBoundingClientRect().height).toBe(24);
    // The room of the place is taken back from below: lifting a sketch moves nothing on the page.
    expect(empty).toHaveClass('min-h-6', '-mb-6');
    moveTo(433);
    expect(gapIn(empty)?.parentElement).toBe(empty);
    // The gap makes its own room, as in any list.
    expect(empty).toHaveClass('min-h-6');
    expect(empty).not.toHaveClass('-mb-6');
    release(433);
    expect(mockPlaceScratchNotes).toHaveBeenCalledWith(['moving'], { ...destination, subPointId: null }, undefined);
    expect(card('moving').parentElement).toBe(empty);
    await act(async () => { refuse(new Error('Write refused')); });
    expect(card('moving').parentElement).toBe(home());
    expect(card('moving').nextElementSibling).toBe(card('source-next'));
    expect(empty.getBoundingClientRect().height).toBe(0);
    expect(toast.error).toHaveBeenCalledWith('Failed to save the outline');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each(['before', 'after'])('puts a sketch %s a reminder that cannot itself lift', async side => {
    render(<StructurePage />);
    const target = list('subpoint/intro-sub')!;
    measureList(home(), 130);
    measureList(target, 310);
    const reminder = screen.getByText('Old sub-point reminder');
    const entry = reminder.closest('[data-mover-item]')!;
    press(reminder, 325);
    moveTo(175);
    release(175);
    expect(entry).not.toHaveAttribute('hidden');
    expect(mockPlaceScratchNotes).not.toHaveBeenCalled();

    liftMoving();
    const y = side === 'before' ? 315 : 333;
    moveTo(y);
    expect(gapIn(target)?.nextElementSibling).toBe(side === 'before' ? entry : card('sub-sketch'));
    await act(async () => { release(y); });
    const reminderNode = { kind: 'subpoint', id: 'intro-sub' } as const;
    const beforeId = side === 'before' ? outlineNoteSketchId(reminderNode) : 'sub-sketch';
    expect(mockPlaceScratchNotes).toHaveBeenCalledWith(['moving'], { ...source, subPointId: 'intro-sub' }, beforeId);
    if (side === 'before') {
      expect(card('moving').nextElementSibling).toBe(card(materializedNoteId(reminderNode, 'Old sub-point reminder')));
    } else {
      expect(card('moving').previousElementSibling).toBe(entry);
    }
  });

  it('places nothing without a drawn gap and preserves the open reminder’s words', () => {
    render(<StructurePage />);
    const target = list('subpoint/intro-sub')!;
    fireEvent.click(screen.getByText('Old sub-point reminder'));
    const editor = within(target).getByRole('textbox');
    fireEvent.change(editor, { target: { value: 'Uncaptured words' } });
    measureList(home(), 130);
    measureList(target, 310);
    liftMoving();
    moveTo(315);
    expect(gapIn(target)).toBeNull();
    release(315);
    expect(mockPlaceScratchNotes).not.toHaveBeenCalled();
    expect(within(target).getByRole('textbox')).toBe(editor);
    expect(editor).toHaveValue('Uncaptured words');
  });

  it('keeps locked point and sub-point lists closed and gives read-only rows no mover markup', () => {
    mockEngineDocument = { ...mockEngineDocument, thoughts: [lock('intro')] };
    const page = render(<StructurePage />);
    const sub = list('subpoint/intro-sub')!;
    expect(home()).toHaveAttribute('data-mover-accepts', '');
    expect(sub).toHaveAttribute('data-mover-accepts', '');
    expect(card('sub-sketch')).toHaveAttribute('data-mover-held');
    measureList(home(), 130);
    measureList(sub, 250);
    measureList(application(), 310);
    liftMoving();
    expect(card('moving')).not.toHaveAttribute('hidden');
    release(175);
    press(card('target-first'), 320);
    moveTo(255);
    expect(gapIn(sub)).toBeNull();
    expect(gapIn(home())).toBeNull();
    release(255);
    expect(mockPlaceScratchNotes).not.toHaveBeenCalled();

    mockReadOnly = true;
    page.rerender(<StructurePage />);
    expect(home()).toBeNull();
    expect(card('moving')).not.toHaveAttribute('data-mover-item');
    expect(card('moving').style.userSelect).toBe('');
  });

  it('cancels a carry when AI review begins and cannot lift during review', () => {
    const page = render(<StructurePage />);
    measureList(home(), 130);
    measureList(application(), 310);
    const moving = card('moving');
    liftMoving();
    moveTo(334);
    expect(gapIn(application())).toBeInTheDocument();
    mockReview = true;
    page.rerender(<StructurePage />);
    act(() => { jest.runAllTicks(); });
    expect(card('moving')).toBe(moving);
    expect(moving).not.toHaveAttribute('hidden');
    expect(gapIn(application())).toBeNull();
    release(334);
    liftMoving();
    expect(moving).not.toHaveAttribute('hidden');
    release(175);
    expect(mockPlaceScratchNotes).not.toHaveBeenCalled();
  });

  it.each<{ reason: string; live: Partial<Sermon> }>([
    { reason: 'source removed', live: { scratch: noteRows.slice(1) } },
    { reason: 'target removed', live: { outline: { ...outline, conclusion: [] } } },
    { reason: 'source locked', live: { thoughts: [lock('intro')] } },
    { reason: 'target locked', live: { thoughts: [lock('end')] } },
    { reason: 'target moved to a hidden section', live: { outline: { ...outline, conclusion: [], main: outline.conclusion } } },
    { reason: 'both neighbours removed', live: { scratch: noteRows.slice(0, 3) } },
  ])('checks the live document at release and catches up when $reason', ({ live }) => {
    mockQuery = new URLSearchParams('sections=introduction,conclusion');
    const page = render(<StructurePage />);
    measureList(home(), 130);
    const target = application();
    measureList(target, 310);
    liftMoving();
    moveTo(334);
    expect(gapIn(target)?.nextElementSibling).toBe(card('target-next'));
    draw(page, live);
    expect(application()).toBe(target);
    expect(card('moving')).toHaveAttribute('hidden');
    release(334);
    expect(mockPlaceScratchNotes).not.toHaveBeenCalled();
    expect(gapIn(target)).toBeNull();
    if (live.scratch && !live.scratch.some(note => note.id === 'moving')) {
      expect(screen.queryByTestId('node-sketch-moving')).not.toBeInTheDocument();
    } else {
      expect(card('moving').parentElement).toBe(home());
    }
    if (live.outline) expect(application()).toBeNull();
    if (live.thoughts) {
      const lockedList = live.thoughts[0].outlinePointId === 'intro' ? home() : application();
      expect(lockedList).toHaveAttribute('data-mover-accepts', '');
      // The hand hears why nothing moved, in the command's words.
      expect(toast.info).toHaveBeenCalledWith('structure.pointLocked');
    }
  });
});
