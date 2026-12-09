import { act, renderHook } from '@testing-library/react';
import React, { useRef, useState } from 'react';

import { thoughtLaneId } from '@/(pages)/(private)/sermons/[id]/structure/thoughtMover';
import { createEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { StructureWriterContext } from '@/components/sermon/structureWriter';
import { awaitWriteOperation, type WriteOperation } from '@/utils/recoverableWrite';

import { useThoughtMover } from '../useThoughtMover';

import type { DocumentData } from '@/data-engine/types';
import type { Item, Sermon, ThoughtsBySection } from '@/models/models';

jest.mock('sonner');
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const originalIds = ['a', 'b', 'c', 'd'];
const previewIds = [...originalIds].reverse();
const sectionStructure = (main: string[]): ThoughtsBySection => ({
  introduction: [], main, conclusion: [], ambiguous: [],
});
const sermon: Sermon = {
  id: 'sermon', userId: 'owner', title: 'Review', verse: 'John 3:16', date: '2026-10-19',
  thoughts: originalIds.map((id, index) => ({
    id, text: `Authored ${id}`, tags: ['main'], date: '2026-10-19',
    outlinePointId: 'point', subPointId: null, position: (index + 1) * 1000,
  })),
  outline: { introduction: [], main: [{ id: 'point', text: 'Point' }], conclusion: [] },
  structure: sectionStructure(originalIds), thoughtsBySection: sectionStructure(originalIds),
};
/** The board shows an AI order awaiting review: D, C, B, A. */
const previewItems: Item[] = previewIds.map((id, index) => ({
  id, content: `Authored ${id}`, requiredTags: ['main'], customTagNames: [], outlinePointId: 'point',
  subPointId: null, position: (index + 1) * 1000,
}));

/** The real hook and engine writer with a recording device-capture boundary. */
function setup() {
  let stored = JSON.parse(JSON.stringify(sermon)) as unknown as DocumentData;
  const writer = createEngineStructureWriter({
    update: async updater => { stored = updater(stored)!; },
  }, 'owner');
  const hook = renderHook(() => {
    const [screenSermon, setSermon] = useState<Sermon | null>(sermon);
    const [containers, setContainers] = useState<Record<string, Item[]>>({
      introduction: [], main: previewItems, conclusion: [], ambiguous: [],
    });
    const containersRef = useRef(containers);
    return useThoughtMover({ setContainers, containersRef, sermon: screenSermon, setSermon });
  }, {
    wrapper: ({ children }) => <StructureWriterContext.Provider value={writer}>{children}</StructureWriterContext.Provider>,
  });
  return { ...hook, saved: () => stored as unknown as Sermon };
}

describe('useThoughtMover while an AI order is awaiting review', () => {
  it('moves only the carried thought and preserves the stored relative order of the others', async () => {
    const hook = setup();
    const carried = { id: 'b', kind: 'thought', height: 100, home: { container: 'home', previous: 'c', next: 'a' } };

    let operation!: WriteOperation;
    act(() => {
      operation = hook.result.current.onPlace(carried, {
        container: thoughtLaneId({ section: 'main', pointId: 'point', subPointId: null }), previous: 'a', next: null,
      }, true);
    });
    await act(async () => { await awaitWriteOperation(operation, () => undefined); });

    // The one intentional move is B to the end. Applying that move to stored A,B,C,D
    // yields A,C,D,B; the shown order D,C,B,A must not become the baseline for others.
    expect(hook.saved().structure?.main).toEqual(['a', 'c', 'd', 'b']);
  });
});
