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
jest.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children, onDragEnd }: { children: React.ReactNode; onDragEnd: typeof endDrag }) => { endDrag = onDragEnd; return <div>{children}</div>; },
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
