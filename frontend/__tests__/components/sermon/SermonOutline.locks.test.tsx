import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import SermonOutline from '@/components/sermon/SermonOutline';
import { StructureWriterContext } from '@/components/sermon/structureWriter';

import type { StructureWriter } from '@/components/sermon/structureWriter';
import type { Sermon, Thought } from '@/models/models';
import '@testing-library/jest-dom';

// A lock pins the place (owner, 2026-12-06; `utils/outlineLocks`): on the sermon page's side outline a point whose
// thoughts are all locked is neither carried nor deleted. BUG-20261206-plan-editor-moves-locked-point named this
// surface as one that did not read the lock.
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/providers/ConnectionProvider', () => ({ useConnection: () => ({ isOnline: true }) }));

const dragDisabled: Record<string, boolean | undefined> = {};
type Drop = { draggableId: string; source: { droppableId: string; index: number }; destination: { droppableId: string; index: number } | null };
let endDrag: ((result: Drop, provided: { announce: (words: string) => void }) => void) | undefined;
let startDrag: ((capture: { draggableId: string }) => void) | undefined;
jest.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children, onBeforeCapture, onDragEnd }: {
    children: React.ReactNode; onBeforeCapture: typeof startDrag; onDragEnd: typeof endDrag;
  }) => {
    startDrag = onBeforeCapture;
    endDrag = onDragEnd;
    return <div>{children}</div>;
  },
  Droppable: ({ children }: { children: (provided: unknown) => React.ReactNode }) => children({ innerRef: jest.fn(), droppableProps: {}, placeholder: null }),
  Draggable: ({ children, draggableId, isDragDisabled }: { children: (provided: unknown, snapshot: unknown) => React.ReactNode; draggableId: string; isDragDisabled?: boolean }) => {
    dragDisabled[draggableId] = isDragDisabled;
    return children({ innerRef: jest.fn(), draggableProps: {}, dragHandleProps: {} }, { isDragging: false, isDropAnimating: false, draggingOver: null });
  },
}));

const thought = (id: string, outlinePointId: string, isLocked: boolean): Thought => ({ id, text: id, tags: [], date: '2026-12-07', outlinePointId, isLocked });
const sermon = {
  id: 'sermon', userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: '2026-12-07',
  // «grace»: every thought locked. «faith»: one open thought. «works»: no thoughts.
  thoughts: [thought('t1', 'grace', true), thought('t2', 'grace', true), thought('t3', 'faith', true), thought('t4', 'faith', false)],
  outline: { introduction: [], conclusion: [], main: [{ id: 'grace', text: 'Grace' }, { id: 'faith', text: 'Faith' }, { id: 'works', text: 'Works' }] },
} as unknown as Sermon;

const updateSermonOutline = jest.fn(async () => null);
const writer = { updateSermonOutline, outlinePlacementVersion: () => ({ generation: 'g', observedRevision: 1 }) } as unknown as StructureWriter;
const show = () => render(<StructureWriterContext.Provider value={writer}><SermonOutline sermon={sermon} /></StructureWriterContext.Provider>);
const deleteButtonOf = (title: string) => screen.getByText(title).closest('li')!.querySelector<HTMLButtonElement>('button[aria-label="common.delete"]')!;

beforeEach(() => { jest.clearAllMocks(); for (const id of Object.keys(dragDisabled)) delete dragDisabled[id]; });

it('does not let a locked point be picked up, and leaves the unlocked ones free', () => {
  show();
  expect(dragDisabled).toEqual({ grace: true, faith: false, works: false });
});

it('writes nothing when a locked point is dropped elsewhere, and writes the move of an unlocked one', () => {
  show();
  const drop = (result: Drop) => act(() => endDrag!(result, { announce: jest.fn() }));
  drop({ draggableId: 'grace', source: { droppableId: 'mainPart', index: 0 }, destination: { droppableId: 'mainPart', index: 2 } });
  expect(updateSermonOutline).not.toHaveBeenCalled();

  drop({ draggableId: 'works', source: { droppableId: 'mainPart', index: 2 }, destination: { droppableId: 'mainPart', index: 0 } });
  expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  expect((updateSermonOutline.mock.calls[0] as unknown[])[1]).toMatchObject({ main: [{ id: 'works' }, { id: 'grace' }, { id: 'faith' }] });
});

it('offers no deletion of a locked point and says why', () => {
  show();
  expect(deleteButtonOf('Grace')).toBeDisabled();
  expect(deleteButtonOf('Grace')).toHaveAttribute('title', 'structure.pointLocked');
  expect(deleteButtonOf('Faith')).toBeEnabled();
  fireEvent.click(deleteButtonOf('Grace'));
  expect(screen.queryByText('structure.deletePointConfirm')).not.toBeInTheDocument();
});

it('keeps the held point and the shown destination when a saved reorder arrives during the drag', () => {
  const opening = sermon.outline!;
  const visible = opening.main.map(point => point.text);
  const [grace, faith, works] = opening.main;
  let revision = 1;
  const liveWriter = { ...writer, outlinePlacementVersion: () => ({ generation: 'g', observedRevision: revision }) };
  const tree = (value: Sermon) => <StructureWriterContext.Provider value={liveWriter}>
    <SermonOutline sermon={value} />
  </StructureWriterContext.Provider>;
  const view = render(tree(sermon));
  const displayed = () => screen.getAllByRole('listitem').map(item => item.textContent?.trim())
    .filter(text => visible.includes(text ?? ''));
  act(() => startDrag?.({ draggableId: 'faith' }));

  revision = 2;
  view.rerender(tree({ ...sermon, outline: { ...opening, main: [works, grace, faith] } }));
  expect(displayed()).toEqual(visible);

  act(() => endDrag!({ draggableId: 'faith', source: { droppableId: 'mainPart', index: 1 },
    destination: { droppableId: 'mainPart', index: 2 } }, { announce: jest.fn() }));
  expect(updateSermonOutline).toHaveBeenCalledTimes(1);
  const [, submitted, baseline, , , gesture] = updateSermonOutline.mock.calls[0] as unknown[];
  expect(submitted).toMatchObject({ main: [{ id: 'grace' }, { id: 'works' }, { id: 'faith' }] });
  expect(baseline).toEqual(opening);
  expect(gesture).toEqual({ pointId: 'faith', before: opening, version: { generation: 'g', observedRevision: 1 } });
});

it.each([null, { droppableId: 'mainPart', index: 1 }])('applies the saved reorder after an uncommitted drag ending at %p', destination => {
  const [grace, faith, works] = sermon.outline!.main;
  const newest = { ...sermon, outline: { ...sermon.outline!, main: [works, grace, faith] } };
  const tree = (value: Sermon) => <StructureWriterContext.Provider value={writer}>
    <SermonOutline sermon={value} />
  </StructureWriterContext.Provider>;
  const view = render(tree(sermon));
  act(() => startDrag!({ draggableId: 'faith' }));
  view.rerender(tree(newest));
  let displayed = screen.getAllByRole('listitem').map(item => item.textContent);
  expect(displayed).toEqual(['Grace', 'Faith', 'Works']);
  act(() => endDrag!({ draggableId: 'faith', source: { droppableId: 'mainPart', index: 1 }, destination }, { announce: jest.fn() }));
  displayed = screen.getAllByRole('listitem').map(item => item.textContent);
  expect(displayed).toEqual(['Works', 'Grace', 'Faith']);
  expect(updateSermonOutline).not.toHaveBeenCalled();
});

it('shows the saved order after the writer rejects a drop into a gap that changed', async () => {
  const [grace, faith, works] = sermon.outline!.main;
  const newest = { ...sermon, outline: { ...sermon.outline!, main: [faith, grace, works] } };
  let reject!: (error: Error) => void;
  const answer = new Promise<null>((_, refuse) => { reject = refuse; });
  const liveWriter = { ...writer, updateSermonOutline: jest.fn(() => answer) };
  const tree = (value: Sermon) => <StructureWriterContext.Provider value={liveWriter}>
    <SermonOutline sermon={value} />
  </StructureWriterContext.Provider>;
  const view = render(tree(sermon));
  act(() => startDrag!({ draggableId: 'works' }));
  act(() => endDrag!({ draggableId: 'works', source: { droppableId: 'mainPart', index: 2 },
    destination: { droppableId: 'mainPart', index: 1 } }, { announce: jest.fn() }));
  expect(liveWriter.updateSermonOutline).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Grace', 'Works', 'Faith']);
  view.rerender(tree(newest));

  await act(async () => { reject(Object.assign(new Error('The gap changed'), { code: 'decision-changed' })); });
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Faith', 'Grace', 'Works']);
  expect(screen.getByRole('alert')).toHaveTextContent('structure.movePointPlaceChanged');
});

it('keeps the saved order without a write if the two target neighbours already crossed', () => {
  const [grace, faith, works] = sermon.outline!.main;
  const tree = (value: Sermon) => <StructureWriterContext.Provider value={writer}>
    <SermonOutline sermon={value} />
  </StructureWriterContext.Provider>;
  const view = render(tree(sermon));
  act(() => startDrag!({ draggableId: 'works' }));
  view.rerender(tree({ ...sermon, outline: { ...sermon.outline!, main: [faith, grace, works] } }));
  act(() => endDrag!({ draggableId: 'works', source: { droppableId: 'mainPart', index: 2 },
    destination: { droppableId: 'mainPart', index: 1 } }, { announce: jest.fn() }));
  expect(updateSermonOutline).not.toHaveBeenCalled();
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Faith', 'Grace', 'Works']);
  expect(screen.getByRole('alert')).toHaveTextContent('structure.movePointPlaceChanged');
});

it('leaves a gap created by an already accepted local move to the engine after an unrelated addition', async () => {
  const extra = { id: 'extra', text: 'Extra' };
  const original = { ...sermon, outline: { ...sermon.outline!, main: [...sermon.outline!.main, extra] } };
  const tree = (value: Sermon) => <StructureWriterContext.Provider value={writer}>
    <SermonOutline sermon={value} />
  </StructureWriterContext.Provider>;
  const view = render(tree(original));
  await act(async () => {
    startDrag!({ draggableId: 'works' });
    endDrag!({ draggableId: 'works', source: { droppableId: 'mainPart', index: 2 },
      destination: { droppableId: 'mainPart', index: 1 } }, { announce: jest.fn() });
  });
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Grace', 'Works', 'Faith', 'Extra']);
  act(() => startDrag!({ draggableId: 'extra' }));
  view.rerender(tree({ ...original, outline: { ...original.outline, main: [{ id: 'new', text: 'New' }, ...original.outline.main] } }));
  await act(async () => endDrag!({ draggableId: 'extra', source: { droppableId: 'mainPart', index: 3 },
    destination: { droppableId: 'mainPart', index: 2 } }, { announce: jest.fn() }));
  expect(updateSermonOutline).toHaveBeenCalledTimes(2);
  expect((updateSermonOutline.mock.calls[1] as unknown[])[1]).toMatchObject({
    main: [{ id: 'grace' }, { id: 'works' }, { id: 'extra' }, { id: 'faith' }],
  });
});
