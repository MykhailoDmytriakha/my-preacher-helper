import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { toast } from 'sonner';

import StructurePage from '@/(pages)/(private)/sermons/[id]/structure/page';
import { materializedNoteId, materializeOutlineNotes, outlineNoteSketchId, placeScratchNotes } from '@/utils/scratchPlacement';
import { createMockSermon, createMockThought } from '@test-utils/structure-test-utils';

import type { ScratchNote, Sermon, SermonOutline } from '@/models/models';
import type { OutlineSketchGap, ScratchPlace } from '@/utils/scratchPlacement';

const mockPlaceScratchNotes = jest.fn<Promise<void>, [string[], ScratchPlace, string?]>();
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
jest.mock('sonner', () => ({ toast: { success: jest.fn(() => 'move-undo'), error: jest.fn(), info: jest.fn(), dismiss: jest.fn() } }));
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
const undoOffer = () => jest.mocked(toast.success).mock.calls[0][1] as { duration: number; action: { label: string; onClick: () => void } };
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
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
}

beforeEach(() => {
  mockReadOnly = false;
  mockReview = false;
  mockQuery = new URLSearchParams();
  mockEngineDocument = createMockSermon({ id: 'sermon-1', userId: 'user-1', outline, scratch: noteRows });
  mockPlaceScratchNotes.mockReset().mockResolvedValue(undefined);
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
  mockPlaceScratchNotes.mockReturnValueOnce(new Promise<void>(resolve => { capture = resolve; }));
  const page = render(<StructurePage />);
  openMove();
  fireEvent.click(destinationButton());
  expect(mockPlaceScratchNotes.mock.calls).toEqual([[['moving'], destination, 'target-next']]);
  expect(toast.success).not.toHaveBeenCalled();
  expect(screen.getAllByTestId(/node-sketch-/).map(element => element.textContent)).toEqual(noteRows.map(note => note.text));

  publishMove(page);
  await act(async () => { capture(); });
  expect(screen.getAllByTestId(/node-sketch-/).map(element => element.textContent)).toEqual([
    'Home neighbour', 'Opening sub-point sketch', 'First application', 'Move these words', 'Next application',
  ]);
  expect(toast.success).toHaveBeenCalledWith('structure.moveSketchMoved Application', expect.anything());
  expect(undoOffer()).toMatchObject({ duration: 10_000, action: { label: 'structure.undo' } });

  undo();
  expect(mockPlaceScratchNotes.mock.calls).toEqual([[['moving'], destination, 'target-next'], [['moving'], source, 'source-next']]);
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
  expect(toast.success).toHaveBeenCalledTimes(1);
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
    expect(mockPlaceScratchNotes.mock.calls).toEqual([[[reminderId], destination, 'target-next']]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));

    const materialized = materializeOutlineNotes(outline, noteRows, [reminderId]);
    const realId = materializedNoteId(target, text);
    draw(page, { outline: materialized.outline, scratch: placeScratchNotes(materialized.notes, [realId], destination, 'target-next') });
    undo();
    expect(mockPlaceScratchNotes).toHaveBeenLastCalledWith([realId], { ...source, subPointId }, beforeId);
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
  mockPlaceScratchNotes.mockReturnValueOnce(new Promise<void>(resolve => { capture = resolve; }));
  openMove();
  fireEvent.click(destinationButton());
  page.unmount();
  await act(async () => { capture(); });
  expect(toast.success).not.toHaveBeenCalled();
});
