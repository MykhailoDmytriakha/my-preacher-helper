import { act, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';

import { createEngineStructureWriter, savedPlacementVersion } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import SermonOutline from '@/components/sermon/SermonOutline';
import { StructureWriterContext } from '@/components/sermon/structureWriter';

import type { DocumentData } from '@/data-engine/types';
import type { Sermon, SermonOutline as Plan } from '@/models/models';

/**
 * The plan beside the sermon writes its moves made by hand as edits of its own queue, through the engine's structure
 * writer, against an in-memory copy of the document: what the document holds after a sequence of the person's actions
 * is what this file checks (review of 2026-12-09, rounds 3 and 4 — a refused or a nested move and the edits after it).
 */
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/providers/ConnectionProvider', () => ({
  useConnection: () => ({ isOnline: true, isMagicAvailable: true, checkConnection: jest.fn() }),
  ConnectionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('sonner', () => ({ toast: { success: jest.fn(() => 'toast'), info: jest.fn(), error: jest.fn(), message: jest.fn(), dismiss: jest.fn() } }));
const mockToast = jest.requireMock('sonner').toast as Record<'success' | 'message' | 'info' | 'error', jest.Mock>;

const OWNER = 'owner';
const plan: Plan = {
  introduction: [{ id: 'welcome', text: 'Welcome' }],
  main: [
    { id: 'grace', text: 'Grace', subPoints: [{ id: 'gift', text: 'Gift', position: 1000 }, { id: 'free', text: 'Free', position: 2000 }] },
    { id: 'faith', text: 'Faith' },
    { id: 'works', text: 'Works' },
  ],
  conclusion: [],
};

let documentCopy: Sermon;
let refuseNext = false;
/**
 * While set, the next write's answer waits for it. As in the engine (`update` in `data-engine/react.client.tsx`), the
 * change is laid over the document at once, in the order of the calls; only the answer — kept on the device — waits.
 */
let gate: Promise<void> | null = null;
const fakeDocument = {
  update: jest.fn(async (fn: (current: DocumentData | null) => DocumentData | null) => {
    const waiting = gate; gate = null;
    if (refuseNext) { refuseNext = false; throw Object.assign(new Error('refused'), { code: 'decision-changed' }); }
    documentCopy = fn(documentCopy as unknown as DocumentData) as unknown as Sermon;
    if (waiting) await waiting;
  }),
};
const holdNextWrite = () => { let open: () => void = () => undefined; gate = new Promise<void>(resolve => { open = resolve; }); return () => act(async () => { open(); }); };
const renderPanel = () => {
  const writer = createEngineStructureWriter(fakeDocument, OWNER);
  const view = render(<StructureWriterContext.Provider value={writer}><SermonOutline sermon={documentCopy} /></StructureWriterContext.Provider>);
  return { ...view, show: () => view.rerender(<StructureWriterContext.Provider value={writer}><SermonOutline sermon={documentCopy} /></StructureWriterContext.Provider>) };
};

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const pointer = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }),
    { pointerId: 1, pointerType: 'mouse' });
const row = (id: string) => document.querySelector<HTMLElement>(`[data-mover-item="${id}"]`)!;
const list = (section: string) => document.querySelector<HTMLElement>(`[data-mover-container="points/${section}"]`)!;
function lay() {
  list('main').getBoundingClientRect = () => rect(0, 0, 300, 180);
  row('grace').getBoundingClientRect = () => rect(0, 0, 300, 100);
  row('gift').getBoundingClientRect = () => rect(41, 40, 259, 18);
  row('free').getBoundingClientRect = () => rect(41, 60, 259, 18);
  row('faith').getBoundingClientRect = () => rect(0, 100, 300, 40);
  row('works').getBoundingClientRect = () => rect(0, 140, 300, 40);
  list('introduction').getBoundingClientRect = () => rect(0, 300, 300, 40);
  row('welcome').getBoundingClientRect = () => rect(0, 300, 300, 40);
}
const carry = async (handle: HTMLElement, from: [number, number], to: [number, number]) => {
  act(() => { handle.dispatchEvent(pointer('pointerdown', ...from)); });
  act(() => { window.dispatchEvent(pointer('pointermove', from[0] + 8, from[1] + 8)); });
  act(() => { window.dispatchEvent(pointer('pointermove', ...to)); });
  await act(async () => { window.dispatchEvent(pointer('pointerup', ...to)); });
  // The click the browser sends right after a release belongs to the carry (`mover.ts` swallows it): a person's next
  // press comes later.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
};
const grip = (id: string) => screen.getByTestId(`point-grip-${id}`);
const ids = (points: Plan['main']) => points.map(point => point.id);

beforeEach(() => {
  jest.clearAllMocks();
  refuseNext = false;
  gate = null;
  documentCopy = { id: 's1', title: 'Sermon', verse: '', date: '', userId: OWNER, outline: JSON.parse(JSON.stringify(plan)) as Plan, thoughts: [] } as unknown as Sermon;
});
afterEach(() => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); }));

// The review's own sequences (Codex, 2026-12-09, round 4), step by step.
describe('the plan beside the sermon: edits made around a move by hand', () => {
  const liftNewPoint = async () => {
    const parent = documentCopy;
    const commitOutlineMove = jest.fn();
    const writer = createEngineStructureWriter({
      ...fakeDocument, storeOutlineAddition: fakeDocument.update, commitOutlineMove,
      outlinePlacementVersion: shown => savedPlacementVersion({ value: parent as unknown as DocumentData,
        metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false } }, shown),
    }, OWNER);
    const panel = () => <StructureWriterContext.Provider value={writer}><SermonOutline sermon={documentCopy} /></StructureWriterContext.Provider>;
    const view = render(panel());
    fireEvent.click(within(screen.getByTestId('outline-section-introduction')).getByRole('button', { name: 'structure.addPointButton' }));
    const field = screen.getByPlaceholderText('structure.addPointPlaceholder');
    fireEvent.change(field, { target: { value: 'Hope' } });
    await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
    const added = documentCopy.outline!.introduction[1];
    expect(added.text).toBe('Hope');
    expect(parent.outline!.introduction).toHaveLength(1);
    lay();
    list('introduction').getBoundingClientRect = () => rect(0, 300, 300, 80);
    row(added.id).getBoundingClientRect = () => rect(0, 340, 300, 40);
    act(() => { grip(added.id).dispatchEvent(pointer('pointerdown', 10, 360)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 18, 368)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 20, 110)); });
    expect(list('main').querySelector('[data-mover-gap]')).toBeInTheDocument();
    return { id: added.id, commitOutlineMove, show: () => view.rerender(panel()),
      release: () => act(async () => { window.dispatchEvent(pointer('pointerup', 20, 110)); }) };
  };

  it('carries a new point as soon as the panel shows it, before its parent redraws', async () => {
    const { id, release, commitOutlineMove } = await liftNewPoint();
    await release();
    expect(documentCopy.outline!.main.map(point => point.text)).toEqual(['Grace', 'Hope', 'Faith', 'Works']);
    expect(ids(documentCopy.outline!.introduction)).toEqual(['welcome']);
    expect(list('main')).toContainElement(row(id));
    // The saved version did not contain this point. It cannot sign the move.
    expect(commitOutlineMove).not.toHaveBeenCalled();
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it('does not re-create a new point removed in a newer document while it was in hand', async () => {
    const { id, show, release, commitOutlineMove } = await liftNewPoint();
    documentCopy = { ...documentCopy, outline: { ...plan, conclusion: [{ id: 'phone', text: 'From the phone' }] } };
    show();
    await release();
    expect(fakeDocument.update).toHaveBeenCalledTimes(1);
    expect(commitOutlineMove).not.toHaveBeenCalled();
    expect(row(id)).toBeNull();
    expect(ids(documentCopy.outline!.conclusion)).toEqual(['phone']);
  });

  it('moves the sub-point shown at the picked position when the saved array is out of order', async () => {
    const point = documentCopy.outline!.main[0];
    const [gift, free] = point.subPoints!;
    const third = { id: 'third', text: 'Third', position: 3000 };
    point.subPoints = [third, gift, free];
    renderPanel();
    lay();
    row('third').getBoundingClientRect = () => rect(41, 80, 259, 18);
    await carry(row('gift').querySelector<HTMLElement>('[data-gesture-ignore]')!, [52, 46], [100, 76]);
    const saved = documentCopy.outline!.main[0].subPoints!;
    expect(saved.map(sub => sub.id)).toEqual(['free', 'gift', 'third']);
    expect(saved[0].position).toBeLessThan(saved[1].position);
    expect(saved[1].position).toBeLessThan(saved[2].position);
  });

  it('removes a sub-point made of a point by hand when its removal is confirmed before the move is answered', async () => {
    const view = renderPanel();
    lay();
    const answer = holdNextWrite();
    await carry(grip('works'), [10, 160], [100, 120]);
    await act(async () => { fireEvent.click(within(row('works')).getByRole('button', { name: 'common.delete' })); });
    // A sub-point with words asks first (its question stands under its point); answer it if it is there.
    const confirmDelete = within(row('faith')).queryByText('common.delete', { selector: 'button' });
    if (confirmDelete) await act(async () => { fireEvent.click(confirmDelete); });
    await answer();
    await act(async () => { await Promise.resolve(); });
    view.show();
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith']);
    expect(documentCopy.outline!.main.flatMap(point => point.subPoints ?? []).map(sub => sub.id)).toEqual(['gift', 'free']);
  });

  it('brings the plan back by «Отменить» after a nesting by hand, while a title of a sub-point is open', async () => {
    const view = renderPanel();
    lay();
    fireEvent.click(within(row('gift')).getByRole('button', { name: 'common.edit' }));
    await carry(grip('works'), [10, 160], [100, 120]);
    view.show();
    expect(documentCopy.outline!.main[1].subPoints?.map(sub => sub.id)).toEqual(['works']);
    const undo = (mockToast.message.mock.calls.find(call => call[0] === 'structure.movePending')?.[1] as { action: { onClick: () => void } }).action;
    await act(async () => { undo.onClick(); });
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith', 'works']);
  });

  it('does not write a refused nesting again with a point added while a title of a sub-point is open', async () => {
    const view = renderPanel();
    lay();
    fireEvent.click(within(row('gift')).getByRole('button', { name: 'common.edit' }));
    refuseNext = true;
    await carry(grip('works'), [10, 160], [100, 120]);
    expect(mockToast.error).toHaveBeenCalled();
    view.show();
    fireEvent.click(within(document.querySelector('[data-testid="outline-section-introduction"]')!).getByRole('button', { name: 'structure.addPointButton' }));
    fireEvent.change(screen.getByPlaceholderText('structure.addPointPlaceholder'), { target: { value: 'Hope' } });
    await act(async () => { fireEvent.keyDown(screen.getByPlaceholderText('structure.addPointPlaceholder'), { key: 'Enter' }); });
    expect(documentCopy.outline!.introduction.map(point => point.text)).toEqual(['Welcome', 'Hope']);
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith', 'works']);
    expect(documentCopy.outline!.main[1].subPoints ?? []).toEqual([]);
  });
});

// The verification round (Codex, 2026-12-09, round 5).
describe('the plan beside the sermon: a refused move after an accepted one', () => {
  it.each(['accept', 'refuse'])('keeps a pending nesting after another move is refused, then adds a point (%s first)', async first => {
    const service = createEngineStructureWriter({ ...fakeDocument, storeOutlineAddition: fakeDocument.update }, OWNER);
    render(<StructureWriterContext.Provider value={service}><SermonOutline sermon={documentCopy} /></StructureWriterContext.Provider>);
    lay();
    fireEvent.click(within(row('gift')).getAllByRole('button', { name: 'common.edit' })[0]);
    fireEvent.change(screen.getByDisplayValue('Gift'), { target: { value: 'Generous gift' } });
    const accept = holdNextWrite();
    await carry(grip('works'), [10, 160], [100, 120]);
    expect(documentCopy.outline!.main[1].subPoints?.map(sub => sub.id)).toEqual(['works']);
    expect(row('faith')).toContainElement(row('works'));

    let fail!: () => void;
    fakeDocument.update.mockImplementationOnce(() => new Promise<void>((_, reject) => {
      fail = () => reject(Object.assign(new Error('Refused'), { code: 'decision-changed' }));
    }));
    await carry(grip('welcome'), [10, 320], [20, 110]);
    expect(list('main')).toContainElement(row('welcome'));
    if (first === 'accept') {
      await accept();
      expect(list('main')).toContainElement(row('welcome'));
    }
    await act(async () => { fail(); });
    if (first === 'refuse') await accept();
    expect(mockToast.error).toHaveBeenCalledTimes(1);
    expect(list('introduction')).toContainElement(row('welcome'));
    expect(screen.getByDisplayValue('Generous gift')).toBeInTheDocument();
    expect(row('faith')).toContainElement(row('works'));
    fireEvent.click(within(screen.getByTestId('outline-section-introduction')).getByRole('button', { name: 'structure.addPointButton' }));
    const field = screen.getByPlaceholderText('structure.addPointPlaceholder');
    fireEvent.change(field, { target: { value: 'Hope' } });
    await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
    expect(documentCopy.outline!.introduction.map(point => point.text)).toEqual(['Welcome', 'Hope']);
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith']);
    expect(documentCopy.outline!.main[1].subPoints?.map(sub => sub.id)).toEqual(['works']);
    expect(row('faith')).toContainElement(row('works'));
    expect(screen.getByDisplayValue('Generous gift')).toBeInTheDocument();
    expect(list('introduction')).toContainElement(row(documentCopy.outline!.introduction[1].id));
  });

  it('never restores an earlier nesting over a later accepted move', async () => {
    renderPanel();
    lay();
    fireEvent.click(within(row('gift')).getByRole('button', { name: 'common.edit' }));
    const accept = holdNextWrite();
    await carry(grip('works'), [10, 160], [100, 120]);
    await carry(grip('welcome'), [10, 320], [20, 110]);
    expect(list('main')).toContainElement(row('welcome'));
    await accept();
    expect(list('main')).toContainElement(row('welcome'));
    expect(row('faith')).toContainElement(row('works'));
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it('keeps a nesting already written when the next move is refused before the page has the document again', async () => {
    renderPanel();
    lay();
    // An independent title open: the title of «Welcome».
    fireEvent.click(within(row('welcome')).getAllByRole('button', { name: 'common.edit' })[0]);
    // Works inside Faith: written. The page is not given the new document (no re-render).
    await carry(grip('works'), [10, 160], [100, 120]);
    expect(documentCopy.outline!.main[1].subPoints?.map(sub => sub.id)).toEqual(['works']);
    // Grace to the introduction: refused.
    refuseNext = true;
    await carry(grip('grace'), [10, 20], [20, 330]);
    expect(mockToast.error).toHaveBeenCalled();
    expect(document.querySelector('[data-mover-container="points/main"] > [data-mover-item="works"]')).toBeNull();
    // The next edit of the panel: the open title is saved.
    fireEvent.change(screen.getByDisplayValue('Welcome'), { target: { value: 'Welcome all' } });
    await act(async () => { fireEvent.keyDown(screen.getByDisplayValue('Welcome all'), { key: 'Enter' }); });
    fireEvent.click(within(document.querySelector('[data-testid="outline-section-introduction"]')!).getByRole('button', { name: 'structure.addPointButton' }));
    fireEvent.change(screen.getByPlaceholderText('structure.addPointPlaceholder'), { target: { value: 'Hope' } });
    await act(async () => { fireEvent.keyDown(screen.getByPlaceholderText('structure.addPointPlaceholder'), { key: 'Enter' }); });
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith']);
    expect(documentCopy.outline!.main[1].subPoints?.map(sub => sub.id)).toEqual(['works']);
    expect(documentCopy.outline!.introduction.map(point => point.text)).toEqual(['Welcome all', 'Hope']);
  });

  it('shows the order another device wrote while the point was in the hand, when the move is refused', async () => {
    const view = renderPanel();
    lay();
    fireEvent.click(within(row('welcome')).getAllByRole('button', { name: 'common.edit' })[0]);
    // Works lifted and held over its place before Faith.
    act(() => { grip('works').dispatchEvent(pointer('pointerdown', 10, 160)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 18, 168)); });
    act(() => { window.dispatchEvent(pointer('pointermove', 20, 110)); });
    // Another device puts Faith first.
    documentCopy = { ...documentCopy, outline: { ...documentCopy.outline!, main: [documentCopy.outline!.main[1], documentCopy.outline!.main[0], documentCopy.outline!.main[2]] } };
    view.show();
    refuseNext = true;
    await act(async () => { window.dispatchEvent(pointer('pointerup', 20, 110)); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(mockToast.error).toHaveBeenCalled();
    const shownMain = [...document.querySelectorAll('[data-mover-container="points/main"] > [data-mover-item]')].map(element => element.getAttribute('data-mover-item'));
    expect(shownMain).toEqual(['faith', 'grace', 'works']);
    expect(ids(documentCopy.outline!.main)).toEqual(['faith', 'grace', 'works']);
  });

  it('keeps a sub-point made a point that a lock pins, when its old removal question is confirmed', async () => {
    // «Grace» itself stays open (one thought of its own is not locked); the thought under «Free» is.
    documentCopy = { ...documentCopy, thoughts: [
      { id: 't1', text: 't1', tags: [], date: '', outlinePointId: 'grace', subPointId: 'free', isLocked: true },
      { id: 't2', text: 't2', tags: [], date: '', outlinePointId: 'grace', isLocked: false },
    ] } as unknown as Sermon;
    const view = renderPanel();
    fireEvent.click(within(row('free')).getByRole('button', { name: 'common.delete' }));
    // «Переместить…»: Free becomes a point of the main part; its locked thought goes with it.
    fireEvent.click(within(row('free')).getByRole('button', { name: 'structure.movePoint' }));
    const dialog = await screen.findByRole('dialog');
    // A point of its own in the main part (the windows lists the sections in order: introduction, main, conclusion).
    const promote = within(within(dialog).getAllByRole('group', { name: 'structure.moveSubPointPromote' })[1]).getAllByRole('button')[0];
    await act(async () => { fireEvent.click(promote); });
    view.show();
    expect(ids(documentCopy.outline!.main)).toContain('free');
    await act(async () => { fireEvent.click(within(row('grace')).getByText('common.delete', { selector: 'button' })); });
    expect(ids(documentCopy.outline!.main)).toContain('free');
    expect(mockToast.info).toHaveBeenCalledWith('structure.pointLocked');
  });
});

describe('the plan beside the sermon: moves by hand in the document', () => {
  it('puts a point inside another, and «Отменить» brings the plan back in the document', async () => {
    const view = renderPanel();
    lay();
    await carry(grip('works'), [10, 160], [100, 120]);
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith']);
    expect(documentCopy.outline!.main[1].subPoints?.map(sub => sub.id)).toEqual(['works']);
    view.show();
    const undo = (mockToast.message.mock.calls.find(call => call[0] === 'structure.movePending')?.[1] as { action: { onClick: () => void } }).action;
    await act(async () => { undo.onClick(); });
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith', 'works']);
    expect(documentCopy.outline!.main[1].subPoints ?? []).toEqual([]);
  });

  it('removes in the document a sub-point made of a point by hand, when its removal is confirmed', async () => {
    const view = renderPanel();
    lay();
    await carry(grip('works'), [10, 160], [100, 120]);
    view.show();
    fireEvent.click(within(row('works')).getByRole('button', { name: 'common.delete' }));
    await act(async () => { fireEvent.click(within(row('faith')).getByText('common.delete', { selector: 'button' })); });
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith']);
    expect(documentCopy.outline!.main[1].subPoints ?? []).toEqual([]);
  });

  it('does not write a refused move again with the next edit', async () => {
    renderPanel();
    lay();
    refuseNext = true;
    await carry(grip('works'), [10, 160], [20, 110]);
    expect(mockToast.error).toHaveBeenCalled();
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith', 'works']);
    // The next edit of the panel: a new point in the introduction.
    fireEvent.click(within(document.querySelector('[data-testid="outline-section-introduction"]')!).getByRole('button', { name: 'structure.addPointButton' }));
    fireEvent.change(screen.getByPlaceholderText('structure.addPointPlaceholder'), { target: { value: 'Hope' } });
    await act(async () => { fireEvent.keyDown(screen.getByPlaceholderText('structure.addPointPlaceholder'), { key: 'Enter' }); });
    expect(documentCopy.outline!.introduction.map(point => point.text)).toEqual(['Welcome', 'Hope']);
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith', 'works']);
  });

  it('does not write a move refused while a title is being typed, with the edits after it', async () => {
    renderPanel();
    lay();
    fireEvent.click(within(row('welcome')).getAllByRole('button', { name: 'common.edit' })[0]);
    refuseNext = true;
    // Faith inside Grace, the hand to the right.
    await carry(grip('faith'), [10, 120], [100, 50]);
    expect(mockToast.error).toHaveBeenCalled();
    fireEvent.change(screen.getByDisplayValue('Welcome'), { target: { value: 'Welcome all' } });
    await act(async () => { fireEvent.keyDown(screen.getByDisplayValue('Welcome all'), { key: 'Enter' }); });
    expect(documentCopy.outline!.introduction[0].text).toBe('Welcome all');
    expect(ids(documentCopy.outline!.main)).toEqual(['grace', 'faith', 'works']);
    expect(documentCopy.outline!.main[0].subPoints?.map(sub => sub.id)).toEqual(['gift', 'free']);
  });
});
