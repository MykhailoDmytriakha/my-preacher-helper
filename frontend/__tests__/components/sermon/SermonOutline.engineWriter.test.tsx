import type { DropResult, ResponderProvided } from '@hello-pangea/dnd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';

import { createEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import SermonOutline from '@/components/sermon/SermonOutline';
import { StructureWriterContext } from '@/components/sermon/structureWriter';

import type { DocumentData } from '@/data-engine/types';
import type { Sermon } from '@/models/models';

/**
 * BUG-20260929-engine-outline-read-only. On an engine document the sermon page rendered this panel
 * read-only, because its only writer was the legacy service that refuses engine documents: the
 * pencil did nothing and "Add point" was greyed out. The panel now writes through the structure
 * writer in context; on the engine that is the same writer the structure screen uses.
 *
 * The legacy service here refuses like production does, so any write that slips past the context
 * writer fails the test instead of passing silently.
 */
jest.mock('@/services/outline.service', () => ({
  updateSermonOutline: jest.fn(async () => { throw new Error('data-engine-required'); }),
  generateSermonPointsForSection: jest.fn(),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

let mockSubpointDrop: ((result: DropResult, provided: ResponderProvided) => void) | undefined;
jest.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children, onDragEnd }: { children: React.ReactNode; onDragEnd: typeof mockSubpointDrop }) => {
    if (React.isValidElement<{ droppableId?: string }>(children) && children.props.droppableId?.startsWith('subpoints-')) {
      mockSubpointDrop = onDragEnd;
    }
    return <div>{children}</div>;
  },
  Droppable: ({ children }: { children: any }) =>
    children({ innerRef: jest.fn(), droppableProps: {}, placeholder: null }),
  Draggable: ({ children }: { children: any }) =>
    children(
      { innerRef: jest.fn(), draggableProps: {}, dragHandleProps: {} },
      { isDragging: false, isDropAnimating: false, draggingOver: null }
    ),
}));

jest.mock('@/utils/themeColors', () => ({
  ...jest.requireActual('@/utils/themeColors'),
  getSectionStyling: () => ({ headerBg: '', headerHover: '', border: '', dragBg: '', badge: '' }),
}));

jest.mock('@/providers/ConnectionProvider', () => ({
  useConnection: () => ({ isOnline: true, isMagicAvailable: true, checkConnection: jest.fn() }),
  ConnectionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const OWNER = 'u1';

/** The engine document's current copy: what every write is laid over. */
let documentCopy: Sermon;
const fakeDocument = {
  update: jest.fn(async (fn: (current: DocumentData | null) => DocumentData | null) => {
    documentCopy = fn(documentCopy as unknown as DocumentData) as unknown as Sermon;
  }),
};

const renderPanel = (sermon: Sermon, document: Parameters<typeof createEngineStructureWriter>[0] = fakeDocument) => {
  const writer = createEngineStructureWriter(document, OWNER);
  const view = render(
    <StructureWriterContext.Provider value={writer}>
      <SermonOutline sermon={sermon} />
    </StructureWriterContext.Provider>
  );
  return {
    ...view,
    rerenderWith: (next: Sermon) => view.rerender(
      <StructureWriterContext.Provider value={writer}>
        <SermonOutline sermon={next} />
      </StructureWriterContext.Provider>
    ),
  };
};

const introSection = () => screen.getByText('structure.introduction').closest('div')!.parentElement as HTMLElement;

describe('the sermon page outline on an engine document', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSubpointDrop = undefined;
    documentCopy = {
      id: 's1', title: 'Sermon', verse: '', date: '', userId: OWNER,
      outline: { introduction: [{ id: 'p1', text: 'First impression' }], main: [], conclusion: [] },
      thoughts: [{ id: 't1', text: 'Thought', tags: ['intro'], date: '', outlinePointId: 'p1' }],
    } as unknown as Sermon;
  });

  it('moves the sub-point shown at the picked position when the saved array is out of order', async () => {
    const first = { id: 'first', text: 'First visible sub-point', position: 1000 };
    const second = { id: 'second', text: 'Second visible sub-point', position: 2000 };
    const third = { id: 'third', text: 'Third visible sub-point', position: 3000 };
    const visible = documentCopy.outline!;
    documentCopy = { ...documentCopy, outline: { ...visible,
      introduction: [{ ...visible.introduction[0], subPoints: [third, first, second] }],
    } };
    renderPanel(documentCopy);
    expect(mockSubpointDrop).toBeDefined();

    await act(async () => {
      mockSubpointDrop!({ type: 'DEFAULT', draggableId: 'sp-drag-first', mode: 'SNAP', reason: 'DROP', combine: null,
        source: { droppableId: 'subpoints-p1', index: 0 }, destination: { droppableId: 'subpoints-p1', index: 1 } }, { announce: jest.fn() });
    });

    expect(documentCopy.outline!.introduction[0].subPoints).toEqual([
      { ...second, position: 1000 }, { ...first, position: 2000 }, third,
    ]);
  });

  it('counts a legacy tag mismatch only in the saved section', () => {
    const mismatched = { id: 'mismatch', text: 'Thought in main', tags: ['intro'], date: '2026-12-08' };
    documentCopy = { ...documentCopy, thoughts: [mismatched],
      structure: { introduction: [], main: [mismatched.id], conclusion: [] } };
    renderPanel(documentCopy);

    expect(within(screen.getByTestId('outline-section-introduction')).getByText('0 structure.entries')).toBeInTheDocument();
    expect(within(screen.getByTestId('outline-section-mainPart')).getByText('1 structure.entries')).toBeInTheDocument();
  });

  it('hands a confirmed inline edit to the engine before leaving can cancel its timer', () => {
    jest.useFakeTimers();
    try {
      const view = renderPanel(documentCopy);
      fireEvent.click(within(introSection()).getByLabelText('common.edit'));
      const input = screen.getByDisplayValue('First impression');
      fireEvent.change(input, { target: { value: 'Last accepted words' } });
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
      const ownedBeforeDeparture = documentCopy.outline!.introduction[0].text;
      view.unmount();
      expect(ownedBeforeDeparture).toBe('Last accepted words');
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  it('adds a point through the engine writer', async () => {
    renderPanel(documentCopy);
    const addButton = within(introSection()).getByLabelText('structure.addPointButton');
    expect(addButton).toBeEnabled();
    await act(async () => { fireEvent.click(addButton); });
    const input = screen.getByPlaceholderText('structure.addPointPlaceholder');
    fireEvent.change(input, { target: { value: 'Proverbs as a prism' } });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' }); });

    await waitFor(() => expect(documentCopy.outline!.introduction.map(point => point.text))
      .toEqual(['First impression', 'Proverbs as a prism']));
    expect(screen.getByText('Proverbs as a prism')).toBeInTheDocument();
  });

  it('renames a point with the pencil through the engine writer', async () => {
    renderPanel(documentCopy);
    await act(async () => { fireEvent.click(within(introSection()).getByLabelText('common.edit')); });
    const input = screen.getByDisplayValue('First impression');
    fireEvent.change(input, { target: { value: 'A first impression' } });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' }); });

    await waitFor(() => expect(documentCopy.outline!.introduction[0]).toMatchObject({ id: 'p1', text: 'A first impression' }));
  });

  it('uses the last locally accepted text when reopening a point while its rename is still writing', async () => {
    let finish!: () => void;
    const admitOutlineTitle = jest.fn(() => new Promise<NonNullable<Sermon['outline']> | null>(resolve => {
      finish = () => resolve({ ...documentCopy.outline!, introduction: [{ id: 'p1', text: 'Title being stored' }] });
    }));
    const version = { generation: 'sermon-generation', observedRevision: 1 };
    renderPanel(documentCopy, { ...fakeDocument, outlineTitleVersion: () => version, admitOutlineTitle });
    fireEvent.click(within(introSection()).getByLabelText('common.edit'));
    const field = screen.getByDisplayValue('First impression');
    fireEvent.change(field, { target: { value: 'Title being stored' } });
    fireEvent.keyDown(field, { key: 'Enter', code: 'Enter' });
    expect(admitOutlineTitle).toHaveBeenCalledWith(expect.objectContaining({ version }), 'Title being stored', true);
    fireEvent.click(within(introSection()).getByLabelText('common.edit'));
    expect(screen.getByDisplayValue('First impression')).toHaveFocus();
    await act(async () => { finish(); });
    expect(screen.getByDisplayValue('First impression')).toHaveFocus();
  });

  it('keeps a refused new point out of the next edit after Escape', async () => {
    const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const applyEdit = fakeDocument.update.getMockImplementation()!;
    let refuseAddition = true;
    const update = jest.fn(async (apply: Parameters<typeof applyEdit>[0]) => {
      await applyEdit(apply);
      if (refuseAddition) throw new Error('Local capture refused');
    });
    const storeOutlineAddition = jest.fn(async () => { throw new Error('Local capture refused'); });
    try {
      renderPanel(documentCopy, { update, storeOutlineAddition });
      fireEvent.click(within(introSection()).getByLabelText('structure.addPointButton'));
      const field = screen.getByPlaceholderText('structure.addPointPlaceholder');
      fireEvent.change(field, { target: { value: 'Cancelled new point' } });
      await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
      expect(screen.getByRole('alert')).toHaveTextContent('errors.saveOutlineError');
      fireEvent.keyDown(screen.getByDisplayValue('Cancelled new point'), { key: 'Escape' });
      refuseAddition = false;
      fireEvent.click(within(introSection()).getByLabelText('common.edit'));
      const editing = screen.getByDisplayValue('First impression');
      fireEvent.change(editing, { target: { value: 'Independent title' } });
      await act(async () => { fireEvent.keyDown(editing, { key: 'Enter' }); });
      expect(documentCopy.outline!.introduction).toEqual([{ id: 'p1', text: 'Independent title' }]);
    } finally { report.mockRestore(); }
  });

  it('adds only the new point and preserves a later reorder of the existing points', async () => {
    const [a] = documentCopy.outline!.introduction;
    const b = { id: 'p2', text: 'Second point' };
    const shown = { ...documentCopy.outline!, introduction: [a, b] };
    documentCopy = { ...documentCopy, outline: { ...shown, introduction: [b, a] } };
    const storeOutlineAddition = jest.fn(async (apply: Parameters<typeof fakeDocument.update>[0]) => fakeDocument.update(apply));
    const writer = createEngineStructureWriter({ ...fakeDocument, storeOutlineAddition }, OWNER);

    await writer.storeOutlineAddition!({ section: 'introduction', point: { id: 'p3', text: 'New point' } }, shown);
    expect(documentCopy.outline!.introduction.map(point => point.id)).toEqual(['p2', 'p3', 'p1']);
    expect(documentCopy.outline!.main).toEqual([]);
  });

  it('reopens a refused subpoint addition and keeps it out of the next save after Escape', async () => {
    const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const applyEdit = fakeDocument.update.getMockImplementation()!;
    let refuseAddition = true;
    const update = jest.fn(async (apply: Parameters<typeof applyEdit>[0]) => {
      await applyEdit(apply);
      if (refuseAddition) throw new Error('Local capture refused');
    });
    const storeOutlineAddition = jest.fn(async () => { throw new Error('Local capture refused'); });
    try {
      renderPanel(documentCopy, { update, storeOutlineAddition });
      fireEvent.click(within(introSection()).getByLabelText('structure.addSubPoint'));
      const field = screen.getByPlaceholderText('structure.subPointPlaceholder');
      fireEvent.change(field, { target: { value: 'Cancelled subpoint' } });
      await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
      expect(screen.getByRole('alert')).toHaveTextContent('errors.saveOutlineError');
      const refused = screen.getByPlaceholderText('structure.subPointPlaceholder');
      expect(refused).toHaveValue('Cancelled subpoint');
      fireEvent.keyDown(refused, { key: 'Escape' });
      refuseAddition = false;
      fireEvent.click(within(introSection()).getByLabelText('common.edit'));
      const editing = screen.getByDisplayValue('First impression');
      fireEvent.change(editing, { target: { value: 'Independent title' } });
      await act(async () => { fireEvent.keyDown(editing, { key: 'Enter' }); });
      expect(documentCopy.outline!.introduction).toEqual([{ id: 'p1', text: 'Independent title' }]);
    } finally { report.mockRestore(); }
  });

  it('adds a subpoint under its moved parent without changing the later sibling positions', async () => {
    const parent = documentCopy.outline!.introduction[0];
    const a = { id: 'a', text: 'A', position: 1000 };
    const b = { id: 'b', text: 'B', position: 3000 };
    const shown = { ...documentCopy.outline!, introduction: [{ ...parent, subPoints: [a, b] }] };
    documentCopy = { ...documentCopy, outline: { ...shown, introduction: [], main: [{ ...parent, subPoints: [
      { ...b, position: 1000 }, { ...a, position: 3000 },
    ] }] } };
    const storeOutlineAddition = jest.fn(async (apply: Parameters<typeof fakeDocument.update>[0]) => fakeDocument.update(apply));
    const writer = createEngineStructureWriter({ ...fakeDocument, storeOutlineAddition }, OWNER);

    await writer.storeOutlineAddition!({ parentId: parent.id, point: { id: 'new', text: 'New subpoint' } }, shown);
    expect(documentCopy.outline!.introduction).toEqual([]);
    expect(documentCopy.outline!.main[0].subPoints).toEqual([
      { ...b, position: 1000 }, { id: 'new', text: 'New subpoint', position: 2000 }, { ...a, position: 3000 },
    ]);
  });

  it('leaves both copies of an ambiguous parent untouched', async () => {
    const point = documentCopy.outline!.introduction[0];
    const original = { ...documentCopy.outline!, introduction: [
      { ...point, subPoints: [{ id: 'a', text: 'First words', position: 1000 }] },
      { ...point, subPoints: [{ id: 'b', text: 'Other words', position: 1000 }] },
    ] };
    documentCopy = { ...documentCopy, outline: original };
    const storeOutlineAddition = jest.fn(async (apply: Parameters<typeof fakeDocument.update>[0]) => fakeDocument.update(apply));
    const writer = createEngineStructureWriter({ ...fakeDocument, storeOutlineAddition }, OWNER);

    await expect(writer.storeOutlineAddition!({ parentId: point.id, point: { id: 'new', text: 'New subpoint' } }, original))
      .rejects.toMatchObject({ code: 'decision-changed' });
    expect(documentCopy.outline).toEqual(original);
  });

  it('does not reassign earlier thoughts when adding in a different point', async () => {
    const duplicate = { id: 'old-subpoint', text: 'Old subpoint', position: 1000 };
    const original = { ...documentCopy.outline!, main: [{ id: 'main', text: 'Main point', subPoints: [duplicate] }],
      conclusion: [{ id: 'ending', text: 'Closing point', subPoints: [duplicate] }] };
    const thought = { ...documentCopy.thoughts[0], outlinePointId: 'ending', subPointId: duplicate.id, tags: ['conclusion'] };
    documentCopy = { ...documentCopy, outline: original, thoughts: [thought] };
    const storeOutlineAddition = jest.fn(async (apply: Parameters<typeof fakeDocument.update>[0]) => fakeDocument.update(apply));
    const writer = createEngineStructureWriter({ ...fakeDocument, storeOutlineAddition }, OWNER);

    await writer.storeOutlineAddition!({ parentId: 'p1', point: { id: 'new', text: 'New subpoint' } }, original);
    expect(documentCopy.thoughts).toEqual([thought]);
    expect(documentCopy.outline?.main).toEqual(original.main);
    expect(documentCopy.outline?.conclusion).toEqual(original.conclusion);
  });

  it('keeps focus and later words under another point when the earlier subpoint is refused', async () => {
    const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let refuse!: (error: Error) => void;
    const storeOutlineAddition = jest.fn(() => new Promise<void>((_resolve, reject) => { refuse = reject; }));
    documentCopy = { ...documentCopy, outline: { ...documentCopy.outline!, introduction: [
      ...documentCopy.outline!.introduction, { id: 'p2', text: 'Second point' },
    ] } };
    try {
      renderPanel(documentCopy, { ...fakeDocument, storeOutlineAddition });
      fireEvent.click(within(introSection()).getAllByLabelText('structure.addSubPoint')[0]);
      const first = screen.getByPlaceholderText('structure.subPointPlaceholder');
      fireEvent.change(first, { target: { value: 'Earlier subpoint words' } });
      fireEvent.keyDown(first, { key: 'Enter' });
      fireEvent.click(within(introSection()).getAllByLabelText('structure.addSubPoint')[1]);
      const second = screen.getByPlaceholderText('structure.subPointPlaceholder');
      fireEvent.change(second, { target: { value: 'Words under the later point' } });
      await act(async () => { refuse(new Error('Local capture refused')); });
      expect(screen.getAllByPlaceholderText('structure.subPointPlaceholder')).toEqual([second]);
      expect(second).toHaveValue('Words under the later point');
      expect(second).toHaveFocus();
      expect(screen.getByDisplayValue('Earlier subpoint words').tagName).toBe('TEXTAREA');
    } finally { report.mockRestore(); }
  });

  it.each(['rename', 'add'])('keeps the outline and failed %s available for retry', async (kind) => {
    const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const existing = { id: 'p2', text: 'An unaffected point' };
      documentCopy = { ...documentCopy, outline: { ...documentCopy.outline!, introduction: [...documentCopy.outline!.introduction, existing] } };
      renderPanel(documentCopy);
      const button = kind === 'rename'
        ? within(introSection()).getAllByLabelText('common.edit')[0]
        : within(introSection()).getByLabelText('structure.addPointButton');
      fireEvent.click(button);
      const field = kind === 'rename'
        ? screen.getByDisplayValue('First impression') : screen.getByPlaceholderText('structure.addPointPlaceholder');
      fireEvent.change(field, { target: { value: 'Words to save again' } });
      fakeDocument.update.mockRejectedValueOnce(new Error('Local capture refused'));
      await act(async () => { fireEvent.keyDown(field, { key: 'Enter', code: 'Enter' }); });

      expect(screen.getByText('errors.saveOutlineError')).toBeInTheDocument();
      expect(screen.getByText(existing.text)).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('errors.saveOutlineError');
      const retry = screen.getByDisplayValue('Words to save again');
      expect(retry).toBeEnabled();
      expect(documentCopy.outline!.introduction.map(point => point.text)).toEqual(['First impression', existing.text]);

      await act(async () => { fireEvent.keyDown(retry, { key: 'Enter', code: 'Enter' }); });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(documentCopy.outline!.introduction.map(point => point.text)).toEqual(kind === 'rename'
        ? ['Words to save again', existing.text] : ['First impression', existing.text, 'Words to save again']);
      expect(fakeDocument.update).toHaveBeenCalledTimes(2);
    } finally { report.mockRestore(); }
  });

  it('keeps a later open editor and the latest confirmed list when an earlier edit is refused', async () => {
    const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const second = { id: 'p2', text: 'Second point' };
      documentCopy = { ...documentCopy, outline: { ...documentCopy.outline!, introduction: [...documentCopy.outline!.introduction, second] } };
      const { rerenderWith } = renderPanel(documentCopy);
      let refuse!: (error: Error) => void;
      fakeDocument.update.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { refuse = reject; }));
      fireEvent.click(within(introSection()).getAllByLabelText('common.edit')[0]);
      const first = screen.getByDisplayValue('First impression');
      fireEvent.change(first, { target: { value: 'Earlier attempted title' } });
      fireEvent.keyDown(first, { key: 'Enter', code: 'Enter' });

      fireEvent.click(within(introSection()).getAllByLabelText('common.edit')[1]);
      fireEvent.change(screen.getByDisplayValue(second.text), { target: { value: 'Later words in the open editor' } });
      const third = { id: 'p3', text: 'Third point from the phone' };
      documentCopy = { ...documentCopy, outline: { ...documentCopy.outline!, introduction: [...documentCopy.outline!.introduction, third] } };
      rerenderWith(documentCopy);
      await act(async () => { refuse(new Error('Earlier capture refused')); });

      expect(screen.getByText('First impression')).toBeInTheDocument();
      expect(screen.getByText(third.text)).toBeInTheDocument();
      expect(screen.getByDisplayValue('Later words in the open editor').tagName).toBe('INPUT');
      expect(screen.getByDisplayValue('Earlier attempted title').tagName).toBe('TEXTAREA');
      expect(screen.getByRole('alert')).toHaveTextContent('errors.saveOutlineError');
    } finally { report.mockRestore(); }
  });

  it('reuses the reserved ID when a failed addition is already visible in the engine draft', async () => {
    const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { rerenderWith } = renderPanel(documentCopy);
      let refuse!: (error: Error) => void;
      let keep!: () => void;
      fakeDocument.update.mockImplementationOnce(apply => {
        documentCopy = apply(documentCopy as unknown as DocumentData) as unknown as Sermon;
        return new Promise<void>((_resolve, reject) => { refuse = reject; });
      });
      fireEvent.click(within(introSection()).getByLabelText('structure.addPointButton'));
      const words = 'New point kept for retry';
      const input = screen.getByPlaceholderText('structure.addPointPlaceholder');
      fireEvent.change(input, { target: { value: words } });
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
      const originalId = documentCopy.outline!.introduction[1].id;
      rerenderWith(documentCopy);
      await act(async () => { refuse(new Error('Capture refused after the draft changed')); });

      fakeDocument.update.mockImplementationOnce(apply => {
        documentCopy = apply(documentCopy as unknown as DocumentData) as unknown as Sermon;
        return new Promise<void>(resolve => { keep = resolve; });
      });
      fireEvent.keyDown(screen.getByPlaceholderText('structure.addPointPlaceholder'), { key: 'Enter', code: 'Enter' });
      expect(screen.getAllByText(words)).toHaveLength(1);
      await act(async () => { keep(); });

      expect(documentCopy.outline!.introduction.filter(point => point.text === words).map(point => point.id)).toEqual([originalId]);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } finally { report.mockRestore(); }
  });

  it('releases the thoughts of a deleted point in the same write', async () => {
    renderPanel(documentCopy);
    await act(async () => { fireEvent.click(within(introSection()).getByLabelText('common.delete')); });
    // The confirmation dialog adds a second "delete" button; it is the last one.
    const deleteButtons = await screen.findAllByRole('button', { name: 'common.delete' });
    expect(deleteButtons.length).toBeGreaterThan(1);
    await act(async () => { fireEvent.click(deleteButtons.at(-1)!); });

    await waitFor(() => expect(documentCopy.outline!.introduction).toEqual([]));
    expect(documentCopy.thoughts[0].outlinePointId ?? null).toBeNull();
    expect(fakeDocument.update).toHaveBeenCalledTimes(1);
  });

  it('follows the document again once its own save has settled', async () => {
    const { rerenderWith } = renderPanel(documentCopy);
    const addButton = within(introSection()).getByLabelText('structure.addPointButton');
    await act(async () => { fireEvent.click(addButton); });
    const input = screen.getByPlaceholderText('structure.addPointPlaceholder');
    fireEvent.change(input, { target: { value: 'Mine' } });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' }); });
    await waitFor(() => expect(fakeDocument.update).toHaveBeenCalledTimes(1));

    // Another device adds a point; the engine delivers the new copy to the page.
    documentCopy = { ...documentCopy, outline: { ...documentCopy.outline!,
      introduction: [...documentCopy.outline!.introduction, { id: 'remote', text: 'From the phone' }] } };
    rerenderWith(documentCopy);
    expect(await screen.findByText('From the phone')).toBeInTheDocument();
  });
  it('shows the newer parent outline after an earlier completed capture returns', async () => {
    documentCopy = { ...documentCopy, outline: { introduction: [{ id: 'p1', text: 'First impression' }, { id: 'p2', text: 'Original second point' }], main: [], conclusion: [] } };
    const actual = createEngineStructureWriter(fakeDocument, OWNER);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const writer = { ...actual, updateSermonOutline: async (...args: Parameters<typeof actual.updateSermonOutline>) => {
      const captured = await actual.updateSermonOutline(...args);
      await held;
      return captured;
    } };
    const tree = (sermon: Sermon) => <StructureWriterContext.Provider value={writer}><SermonOutline sermon={sermon} /></StructureWriterContext.Provider>;
    const view = render(tree(documentCopy));
    fireEvent.click(within(introSection()).getAllByLabelText('common.edit')[0]);
    fireEvent.change(screen.getByDisplayValue('First impression'), { target: { value: 'First accepted words' } });
    await act(async () => { fireEvent.keyDown(screen.getByDisplayValue('First accepted words'), { key: 'Enter', code: 'Enter' }); });
    const newer: Sermon = { ...documentCopy, outline: { ...documentCopy.outline!, introduction: documentCopy.outline!.introduction.map(point => point.id === 'p2' ? { ...point, text: 'Later parent words' } : point) } };
    documentCopy = newer;
    view.rerender(tree(newer));
    await act(async () => { release(); });
    expect(screen.getByText('Later parent words')).toBeInTheDocument();
  });

});
