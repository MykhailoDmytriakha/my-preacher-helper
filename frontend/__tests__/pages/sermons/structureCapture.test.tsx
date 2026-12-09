import { act, renderHook } from '@testing-library/react';
import React, { useRef, useState } from 'react';

import { useSermonActions } from '@/(pages)/(private)/sermons/[id]/structure/hooks/useSermonActions';
import { useThoughtMover } from '@/(pages)/(private)/sermons/[id]/structure/hooks/useThoughtMover';
import { createEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { StructureWriterContext, type StructureWriter } from '@/components/sermon/structureWriter';
import { awaitWriteOperation, type WriteOperation } from '@/utils/recoverableWrite';

import type { DocumentData } from '@/data-engine/types';
import type { Item, Sermon, Thought } from '@/models/models';

jest.mock('sonner');

const thought: Thought = { id: 'existing', text: 'Original words', tags: [], date: '2026-10-19' };
const item: Item = { id: 'existing', content: 'Original words', requiredTags: [], customTagNames: [] };
const initial: Sermon = { id: 'sermon', title: 'Grace', verse: 'John 1:14', date: '2026-10-19', userId: 'owner',
  thoughts: [thought], structure: { introduction: [], main: ['existing'], conclusion: [], ambiguous: [] } };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
it('removes the card and both memberships only after the deletion is captured', async () => {
  const captured = deferred<void>();
  const writer: StructureWriter = {
    updateThought: jest.fn(),
    deleteThought: jest.fn(() => captured.promise), updateStructure: jest.fn().mockResolvedValue(undefined),
    updateSermonOutline: jest.fn(),
  };
  const setSermon = jest.fn();
  const containers = { introduction: [], main: [item], conclusion: [], ambiguous: [] };
  const { result } = renderHook(() => useSermonActions({
    sermon: initial, setSermon, setContainers: jest.fn(), containersRef: { current: containers },
  }), { wrapper: ({ children }) => <StructureWriterContext.Provider value={writer}>{children}</StructureWriterContext.Provider> });
  let deletion!: WriteOperation;
  act(() => { deletion = result.current.handleDeleteThought(initial.id, thought); });
  expect(writer.deleteThought).toHaveBeenCalledWith(initial.id, thought);
  expect(setSermon).not.toHaveBeenCalled();
  await act(async () => {
    captured.resolve();
    await awaitWriteOperation(deletion, () => undefined);
  });
  const updated = setSermon.mock.calls[0][0](initial);
  expect(updated?.thoughts).toEqual([]);
  expect(updated?.structure.main).toEqual([]);
  expect(updated?.thoughtsBySection).toEqual(updated?.structure);
});

function board(writer: StructureWriter, section: 'ambiguous' | 'main' = 'ambiguous') {
  const lists = { introduction: [], main: [], conclusion: [], ambiguous: [], [section]: [item] };
  const shown = { ...initial, structure: { introduction: [], main: [], conclusion: [], ambiguous: [], [section]: [thought.id] } };
  return renderHook(() => {
    const [sermon, setSermon] = useState<Sermon | null>(shown);
    const [containers, setContainers] = useState<Record<string, Item[]>>(lists);
    const containersRef = useRef(containers);
    const props = { sermon, setSermon, setContainers, containersRef };
    const actions = useSermonActions(props);
    const mover = useThoughtMover(props);
    return { actions, mover, sermon, containers, containersRef, setSermon, setContainers };
  }, { wrapper: ({ children }) => <StructureWriterContext.Provider value={writer}>{children}</StructureWriterContext.Provider> });
}

it('keeps the board in sync when deleting a thought removed from both saved lists', async () => {
  const placement = { introduction: [], main: [], conclusion: [], ambiguous: [thought.id] };
  let saved = { ...initial, structure: placement, thoughtsBySection: placement } as unknown as DocumentData;
  let writes = 0;
  const writer = createEngineStructureWriter({ update: async update => {
    if (++writes > 1) throw new Error('This extra local write was refused');
    saved = update(saved)!;
  } }, initial.userId);
  const { result } = board(writer);

  await act(async () => await awaitWriteOperation(result.current.actions.handleDeleteThought(initial.id, thought), () => undefined));

  expect(saved.thoughts).toEqual([]);
  expect(saved.structure).toEqual({ ...placement, ambiguous: [] });
  expect(saved.thoughtsBySection).toEqual(saved.structure);
  expect(result.current.containers.ambiguous).toEqual([]);
  expect(result.current.sermon?.thoughts).toEqual([]);
});

it('keeps later words and cards when the device refuses to delete a thought', async () => {
  const storage = deferred<void>();
  const writer = createEngineStructureWriter({ update: () => storage.promise }, initial.userId);
  const { result } = board(writer);
  let operation!: WriteOperation;
  act(() => { operation = result.current.actions.handleDeleteThought(initial.id, thought); });
  const laterThought = { ...thought, id: 'later', text: 'New words saved while deletion waits' };
  const laterCard = { ...item, id: laterThought.id, content: laterThought.text };
  act(() => {
    const next = { ...result.current.containersRef.current, main: [laterCard] };
    result.current.containersRef.current = next;
    result.current.setContainers(next);
    result.current.setSermon(current => current && { ...current, thoughts: [...current.thoughts, laterThought] });
  });
  await act(async () => {
    storage.reject(new Error('The device refused the deletion'));
    await expect(awaitWriteOperation(operation, () => undefined)).rejects.toThrow('The device refused the deletion');
  });

  expect(result.current.containers.ambiguous).toEqual([item]);
  expect(result.current.containers.main).toEqual([laterCard]);
  expect(result.current.sermon?.thoughts).toEqual([thought, laterThought]);
});

it('keeps the later card when the move button is refused', async () => {
  const storage = deferred<void>();
  const writer = createEngineStructureWriter({ update: () => storage.promise }, initial.userId);
  const { result } = board(writer, 'main');
  let operation!: WriteOperation;
  act(() => { operation = result.current.mover.moveToAmbiguous(thought.id, 'main'); });
  const later = { ...item, id: 'newer', content: 'Thought saved while placement waits' };
  act(() => {
    const live = result.current.containersRef.current;
    const next = { ...live, main: [...live.main, later] };
    result.current.containersRef.current = next;
    result.current.setContainers(next);
  });
  await act(async () => {
    storage.reject(new Error('Device could not store the move'));
    await expect(awaitWriteOperation(operation, () => undefined)).rejects.toThrow('could not store the move');
  });
  expect(result.current.containers.ambiguous).toEqual([]);
  expect(result.current.containers.main).toEqual([item, later]);
});
