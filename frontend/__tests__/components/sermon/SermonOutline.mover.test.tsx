import { act, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';

import SermonOutline from '@/components/sermon/SermonOutline';
import { StructureWriterContext } from '@/components/sermon/structureWriter';

import type { StructureWriter } from '@/components/sermon/structureWriter';
import type { Sermon, SermonOutline as Plan } from '@/models/models';
import '@testing-library/jest-dom';

/**
 * The plan beside the sermon is carried by the project's own mover, as «Разложить мысли» is (the owner, 2026-12-09:
 * «чтобы там так же само хорошо работало перетаскивание»): a point by its grip among points and into another section,
 * a sub-point under another point, a point inside a point by a hand kept to the right — and «Переместить…» for each.
 * The moves are written by the plan's one writer of moves (`useOutlineMoves`), the same as on «Разложить мысли».
 */
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/providers/ConnectionProvider', () => ({ useConnection: () => ({ isOnline: true }) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(() => 'toast'), info: jest.fn(), error: jest.fn(), message: jest.fn(), dismiss: jest.fn() } }));
const mockToast = jest.requireMock('sonner').toast as Record<'success' | 'message' | 'info' | 'error', jest.Mock>;

const plan: Plan = {
  introduction: [{ id: 'welcome', text: 'Welcome' }],
  main: [
    { id: 'grace', text: 'Grace', subPoints: [{ id: 'gift', text: 'Gift', position: 1000 }, { id: 'free', text: 'Free', position: 2000 }] },
    { id: 'faith', text: 'Faith' },
    { id: 'works', text: 'Works' },
  ],
  conclusion: [],
};
const sermonWith = (outline: Plan): Sermon => ({
  id: 'sermon', userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: '2026-12-09', thoughts: [], outline,
} as unknown as Sermon);

const version = { generation: 'g', observedRevision: 1 };
const updateSermonOutline = jest.fn(async (_id: string, outline: Plan) => outline);
const writer = { updateSermonOutline, outlinePlacementVersion: () => version } as unknown as StructureWriter;
const view = (sermon: Sermon) => <StructureWriterContext.Provider value={writer}><SermonOutline sermon={sermon} /></StructureWriterContext.Provider>;

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const pointer = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }),
    { pointerId: 1, pointerType: 'mouse' });
const row = (id: string) => document.querySelector<HTMLElement>(`[data-mover-item="${id}"]`)!;
const list = (section: string) => document.querySelector<HTMLElement>(`[data-mover-container="points/${section}"]`)!;
const shown = (section: string) => Array.from(list(section).children).map(child =>
  child.hasAttribute('data-mover-item') ? child.getAttribute('data-mover-item') : child.querySelector('[data-mover-gap]') ? 'gap' : '?');

/**
 * Where things stand: the main part 0–180 (Grace 0–100 with its sub-points at 40–60 and 60–80, Faith 100–140,
 * Works 140–180), the introduction 300–340, all 300 px wide. A hand at x 20 is between points; at x 100 it is
 * right of the 56 px boundary, inside the point under it.
 */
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
const grip = (id: string) => screen.getByTestId(`point-grip-${id}`);
const subGrip = (id: string) => row(id).querySelector<HTMLElement>('[data-gesture-ignore]')!;
/** Presses `handle`, travels far enough to lift, and comes to rest at (x, y). */
const carry = (handle: HTMLElement, from: [number, number], to: [number, number]) => {
  act(() => { handle.dispatchEvent(pointer('pointerdown', ...from)); });
  act(() => { window.dispatchEvent(pointer('pointermove', from[0] + 8, from[1] + 8)); });
  act(() => { window.dispatchEvent(pointer('pointermove', ...to)); });
};
const release = (at: [number, number]) => act(async () => { window.dispatchEvent(pointer('pointerup', ...at)); });

beforeEach(() => { jest.clearAllMocks(); });
afterEach(() => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); }));

describe('the plan beside the sermon on the mover', () => {
  it('gives every point a grip and every list its place on the board', () => {
    render(view(sermonWith(plan)));
    expect(['grace', 'faith', 'works', 'welcome'].every(id => grip(id).hasAttribute('data-gesture-ignore'))).toBe(true);
    expect(list('main')).toHaveAttribute('data-mover-accepts', 'point subpoint');
    expect(row('grace')).toHaveAttribute('data-mover-container', 'subpoints/grace');
    expect(row('grace')).toHaveAttribute('data-mover-left-offset', '56');
    expect(document.querySelector('[data-rfd-drag-handle-draggable-id], [data-rfd-droppable-id]')).toBeNull();
  });

  it('carries a point between two others and shows it there at once, written as the move of that point', async () => {
    render(view(sermonWith(plan)));
    lay();
    carry(grip('works'), [10, 160], [20, 110]);
    expect(shown('main')).toEqual(['grace', 'gap', 'faith', 'works']);
    expect(row('works')).not.toBeVisible();
    // The write answers only when the test says so: the list shows the move before it.
    let answer: (value: Plan) => void = () => undefined;
    updateSermonOutline.mockImplementationOnce((_id, outline) => new Promise<Plan>(resolve => { answer = () => resolve(outline); }));
    await release([20, 110]);
    expect(shown('main')).toEqual(['grace', 'works', 'faith']);
    await act(async () => { answer(plan); });
    expect(shown('main')).toEqual(['grace', 'works', 'faith']);
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    const [, after, before, , , move] = updateSermonOutline.mock.calls[0] as unknown as [string, Plan, Plan, unknown, unknown, { pointId: string; before: Plan; version: unknown }];
    expect(after.main.map(point => point.id)).toEqual(['grace', 'works', 'faith']);
    expect(before.main.map(point => point.id)).toEqual(['grace', 'faith', 'works']);
    expect(move).toMatchObject({ pointId: 'works', version });
    // A move on the same level says nothing.
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it('carries a point into another section', async () => {
    render(view(sermonWith(plan)));
    lay();
    carry(grip('faith'), [10, 120], [20, 330]);
    expect(shown('introduction')).toEqual(['welcome', 'gap']);
    await release([20, 330]);
    const [, after] = updateSermonOutline.mock.calls[0] as unknown as [string, Plan];
    expect(after.introduction.map(point => point.id)).toEqual(['welcome', 'faith']);
    expect(after.main.map(point => point.id)).toEqual(['grace', 'works']);
  });

  it('puts a sub-point under another point and names the sub-point in the write', async () => {
    render(view(sermonWith(plan)));
    lay();
    carry(subGrip('free'), [45, 70], [100, 120]);
    expect(within(row('faith')).getByText((_, node) => node?.hasAttribute('data-mover-gap') ?? false)).toBeInTheDocument();
    await release([100, 120]);
    const [, after, , , sequence] = updateSermonOutline.mock.calls[0] as unknown as [string, Plan, Plan, unknown, { subPointMove?: { pointId: string } }];
    expect(after.main.find(point => point.id === 'faith')?.subPoints?.map(sub => sub.id)).toEqual(['free']);
    expect(after.main.find(point => point.id === 'grace')?.subPoints?.map(sub => sub.id)).toEqual(['gift']);
    expect(sequence.subPointMove).toMatchObject({ pointId: 'free' });
  });

  it('puts a point inside another by a hand kept to the right, says so and offers «Отменить»', async () => {
    render(view(sermonWith(plan)));
    lay();
    carry(grip('works'), [10, 160], [100, 120]);
    await release([100, 120]);
    const [, after] = updateSermonOutline.mock.calls[0] as unknown as [string, Plan];
    expect(after.main.map(point => point.id)).toEqual(['grace', 'faith']);
    expect(after.main.find(point => point.id === 'faith')?.subPoints?.map(sub => sub.id)).toEqual(['works']);
    expect(mockToast.message).toHaveBeenCalledWith('structure.movePending', expect.objectContaining({ action: expect.objectContaining({ label: 'structure.undo' }) }));
  });

  it('keeps the lifted point, the opening revision and the neighbours through an unrelated reorder', async () => {
    let revision = 1;
    const liveWriter = { ...writer, outlinePlacementVersion: (before?: Plan) =>
      before && before.main[0].id !== 'works' && revision === 2 ? undefined : { generation: 'g', observedRevision: revision } };
    const panel = (outline: Plan) => <StructureWriterContext.Provider value={liveWriter}>
      <SermonOutline sermon={sermonWith(outline)} />
    </StructureWriterContext.Provider>;
    const { rerender } = render(panel(plan));
    lay();
    carry(grip('faith'), [10, 120], [20, 172]);
    revision = 2;
    rerender(panel({ ...plan, main: [plan.main[2], plan.main[0], plan.main[1]] }));
    expect(shown('main')).toEqual(['grace', 'faith', 'works', 'gap']);
    await release([20, 172]);
    expect(updateSermonOutline).toHaveBeenCalledTimes(1);
    const [, after, before, , , gesture] = updateSermonOutline.mock.calls[0] as unknown as [string, Plan, Plan, unknown, unknown, unknown];
    expect(before).toEqual(plan);
    expect(after.main.map(point => point.id)).toEqual(['grace', 'works', 'faith']);
    expect(gesture).toEqual({ pointId: 'faith', before: plan, version });
  });

  it.each(['Escape', 'same place'])('follows an incoming reorder when the hand releases with %s', async how => {
    const { rerender } = render(view(sermonWith(plan)));
    lay();
    carry(grip('faith'), [10, 120], [20, 115]);
    rerender(view(sermonWith({ ...plan, main: [plan.main[2], plan.main[0], plan.main[1]] })));
    expect(shown('main').filter(id => id !== 'gap')).toEqual(['grace', 'faith', 'works']);
    if (how === 'Escape') act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    else await release([20, 115]);
    expect(shown('main')).toEqual(['works', 'grace', 'faith']);
    expect(updateSermonOutline).not.toHaveBeenCalled();
  });

  it('refuses a gap that closed while the point was in hand, without writing', async () => {
    const { rerender } = render(view(sermonWith(plan)));
    lay();
    carry(grip('works'), [10, 160], [20, 110]);
    rerender(view(sermonWith({ ...plan, main: [plan.main[1], plan.main[0], plan.main[2]] })));
    expect(shown('main')).toEqual(['grace', 'gap', 'faith', 'works']);
    await release([20, 110]);
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(shown('main')).toEqual(['faith', 'grace', 'works']);
    expect(mockToast.error).toHaveBeenCalledTimes(1);
    expect(mockToast.error).toHaveBeenCalledWith('structure.movePointPlaceChanged');
  });

  it('names the changed place and shows the latest plan if the writer refuses it', async () => {
    const { rerender } = render(view(sermonWith(plan)));
    lay();
    let reject!: (error: Error) => void;
    updateSermonOutline.mockImplementationOnce(() => new Promise<Plan>((_, refuse) => { reject = refuse; }));
    carry(grip('works'), [10, 160], [20, 110]);
    await release([20, 110]);
    expect(shown('main')).toEqual(['grace', 'works', 'faith']);
    rerender(view(sermonWith({ ...plan, main: [plan.main[1], plan.main[0], plan.main[2]] })));
    await act(async () => { reject(Object.assign(new Error('The gap changed'), { code: 'decision-changed' })); });
    expect(shown('main')).toEqual(['faith', 'grace', 'works']);
    expect(mockToast.error).toHaveBeenCalledTimes(1);
    expect(mockToast.error).toHaveBeenCalledWith('structure.movePointPlaceChanged');
  });

  it('allows a gap created by an accepted local move after an unrelated addition', async () => {
    const { rerender } = render(view(sermonWith(plan)));
    lay();
    carry(grip('works'), [10, 160], [20, 110]);
    await release([20, 110]);
    expect(shown('main')).toEqual(['grace', 'works', 'faith']);
    row('works').getBoundingClientRect = () => rect(0, 100, 300, 40);
    row('faith').getBoundingClientRect = () => rect(0, 140, 300, 40);
    carry(grip('welcome'), [10, 320], [20, 150]);
    rerender(view(sermonWith({ ...plan, main: [{ id: 'new', text: 'New' }, ...plan.main] })));
    await release([20, 150]);
    expect(updateSermonOutline).toHaveBeenCalledTimes(2);
    expect(updateSermonOutline.mock.calls[1][1].main.map(point => point.id)).toEqual(['grace', 'works', 'welcome', 'faith']);
  });

  it('moves a point by «Переместить…»', async () => {
    render(view(sermonWith(plan)));
    fireEvent.click(within(row('works')).getByRole('button', { name: 'structure.movePoint' }));
    const dialog = await screen.findByRole('dialog');
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'structure.movePointIntoSection' })); });
    const [, after] = updateSermonOutline.mock.calls[0] as unknown as [string, Plan];
    expect(after.conclusion.map(point => point.id)).toEqual(['works']);
  });

  it('moves a sub-point by «Переместить…»', async () => {
    render(view(sermonWith(plan)));
    fireEvent.click(within(row('free')).getByRole('button', { name: 'structure.movePoint' }));
    const dialog = await screen.findByRole('dialog');
    // Under «Faith», which has no sub-points yet: its one place.
    await act(async () => { fireEvent.click(within(within(dialog).getByRole('group', { name: 'Faith' })).getByRole('button', { name: 'structure.moveSubPointIntoPoint' })); });
    const [, after, , , sequence] = updateSermonOutline.mock.calls[0] as unknown as [string, Plan, Plan, unknown, { subPointMove?: { pointId: string } }];
    expect(after.main.find(point => point.id === 'faith')?.subPoints?.map(sub => sub.id)).toEqual(['free']);
    expect(sequence.subPointMove).toMatchObject({ pointId: 'free' });
  });

  it('offers no «Переместить…» on a sub-point of a locked point', () => {
    const locked = { ...sermonWith(plan), thoughts: [{ id: 't1', text: 't1', tags: [], date: '2026-12-09', outlinePointId: 'grace', isLocked: true }] } as unknown as Sermon;
    render(view(locked));
    expect(within(row('free')).queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
    expect(within(row('works')).getByRole('button', { name: 'structure.movePoint' })).toBeInTheDocument();
  });

  it('keeps a point in its place while a title of its sub-point is typed', () => {
    render(view(sermonWith(plan)));
    fireEvent.click(within(row('free')).getByRole('button', { name: 'common.edit' }));
    expect(grip('grace')).not.toHaveAttribute('data-gesture-ignore');
    expect(grip('faith')).toHaveAttribute('data-gesture-ignore');
  });

  it('shows the document once it has moved on while a move by hand was being written', async () => {
    const { rerender } = render(view(sermonWith(plan)));
    lay();
    let answer: () => void = () => undefined;
    updateSermonOutline.mockImplementationOnce((_id, outline) => new Promise<Plan>(resolve => { answer = () => resolve(outline); }));
    carry(grip('works'), [10, 160], [20, 110]);
    await release([20, 110]);
    // The document now holds the move and a new title of «Grace» typed on another device.
    const renamed = { ...plan, main: [{ ...plan.main[0], text: 'Grace renamed' }, plan.main[2], plan.main[1]] };
    rerender(view(sermonWith(renamed)));
    await act(async () => { answer(); });
    expect(screen.getByText('Grace renamed')).toBeInTheDocument();
    expect(shown('main')).toEqual(['grace', 'works', 'faith']);
  });

  it('removes only the point it was asked about, even when the plan changed while the question was open', async () => {
    const { rerender } = render(view(sermonWith(plan)));
    fireEvent.click(within(row('faith')).getByRole('button', { name: 'common.delete' }));
    const question = await screen.findByRole('dialog');
    const arrived = { ...plan, main: [...plan.main, { id: 'hope', text: 'Hope' }] };
    rerender(view(sermonWith(arrived)));
    await act(async () => { fireEvent.click(within(question).getByRole('button', { name: 'common.delete' })); });
    const [, mine] = updateSermonOutline.mock.calls[0] as unknown as [string, Plan];
    expect(mine.main.map(point => point.id)).toEqual(['grace', 'works', 'hope']);
  });

  it('keeps a point that got locked while its removal was being asked', async () => {
    const { rerender } = render(view(sermonWith(plan)));
    fireEvent.click(within(row('faith')).getByRole('button', { name: 'common.delete' }));
    const question = await screen.findByRole('dialog');
    const locked = { ...sermonWith(plan), thoughts: [{ id: 't1', text: 't1', tags: [], date: '2026-12-09', outlinePointId: 'faith', isLocked: true }] } as unknown as Sermon;
    rerender(view(locked));
    await act(async () => { fireEvent.click(within(question).getByRole('button', { name: 'common.delete' })); });
    expect(updateSermonOutline).not.toHaveBeenCalled();
    expect(mockToast.info).toHaveBeenCalledWith('structure.pointLocked');
  });

  it('keeps each point in its place while a title of one of its sub-points is typed, also the second one', () => {
    const twoParents = { ...plan, main: [plan.main[0], { ...plan.main[1], subPoints: [{ id: 'trust', text: 'Trust', position: 1000 }] }, plan.main[2]] };
    render(view(sermonWith(twoParents)));
    fireEvent.click(within(row('free')).getByRole('button', { name: 'common.edit' }));
    fireEvent.click(within(row('trust')).getByRole('button', { name: 'common.edit' }));
    expect(grip('grace')).not.toHaveAttribute('data-gesture-ignore');
    expect(grip('faith')).not.toHaveAttribute('data-gesture-ignore');
    expect(grip('works')).toHaveAttribute('data-gesture-ignore');
  });

  it('writes a title typed while a move by hand waits after the move, on top of it — one queue of edits', async () => {
    render(view(sermonWith(plan)));
    lay();
    const answers: Array<() => void> = [];
    updateSermonOutline.mockImplementation((_id, outline) => new Promise<Plan>(resolve => { answers.push(() => resolve(outline)); }));
    carry(grip('works'), [10, 160], [20, 110]);
    await release([20, 110]);
    // The point's own pencil comes first in its row, before its sub-points' pencils.
    fireEvent.click(within(row('grace')).getAllByRole('button', { name: 'common.edit' })[0]);
    fireEvent.change(screen.getByDisplayValue('Grace'), { target: { value: 'Grace alone' } });
    await act(async () => { fireEvent.click(within(row('grace')).getAllByRole('button', { name: 'common.save' })[0]); });
    expect(updateSermonOutline).toHaveBeenCalledTimes(2);
    const [, second, secondBase] = updateSermonOutline.mock.calls[1] as unknown as [string, Plan, Plan | null];
    expect(second.main.map(point => point.id)).toEqual(['grace', 'works', 'faith']);
    expect(second.main[0].text).toBe('Grace alone');
    // Both go through the panel's one queue: the title's write is merged against the same base as the move's.
    const [, , firstBase] = updateSermonOutline.mock.calls[0] as unknown as [string, Plan, Plan | null];
    expect(secondBase).toBe(firstBase);
    await act(async () => { answers.forEach(answer => answer()); });
    updateSermonOutline.mockImplementation(async (_id: string, outline: Plan) => outline);
  });

  it('returns the list to the document when a move by hand is refused, and says so', async () => {
    render(view(sermonWith(plan)));
    lay();
    updateSermonOutline.mockImplementationOnce(() => Promise.reject(new Error('refused')));
    carry(grip('works'), [10, 160], [20, 110]);
    await release([20, 110]);
    expect(shown('main')).toEqual(['grace', 'faith', 'works']);
    expect(mockToast.error).toHaveBeenCalled();
    // The plan stays on the screen: no error line in its place.
    expect(screen.queryByText('errors.saveOutlineError')).not.toBeInTheDocument();
  });

  it('after a refused move, shows the moves the document kept', async () => {
    const { rerender } = render(view(sermonWith(plan)));
    lay();
    const answers: Array<{ ok: () => void; fail: () => void }> = [];
    updateSermonOutline.mockImplementation((_id, outline) => new Promise<Plan>((resolve, reject) => {
      answers.push({ ok: () => resolve(outline), fail: () => reject(new Error('refused')) });
    }));
    carry(grip('works'), [10, 160], [20, 110]);
    await release([20, 110]);
    row('works').getBoundingClientRect = () => rect(0, 100, 300, 40);
    row('faith').getBoundingClientRect = () => rect(0, 140, 300, 40);
    carry(grip('faith'), [10, 160], [20, 330]);
    await release([20, 330]);
    await act(async () => { answers[1].fail(); });
    await act(async () => { answers[0].ok(); });
    // The document holds the first move only.
    rerender(view(sermonWith({ ...plan, main: [plan.main[0], plan.main[2], plan.main[1]] })));
    expect(shown('main')).toEqual(['grace', 'works', 'faith']);
    expect(shown('introduction')).toEqual(['welcome']);
    updateSermonOutline.mockImplementation(async (_id: string, outline: Plan) => outline);
  });

  it('does not lift a sub-point while its removal is being asked', () => {
    render(view(sermonWith(plan)));
    fireEvent.click(within(row('free')).getByRole('button', { name: 'common.delete' }));
    expect(row('free').querySelector('[data-gesture-ignore]')).toBeNull();
    expect(subGrip('gift')).not.toBeNull();
  });

  it('keeps the newer hand move visible while its writer is still working after an older gap closed', async () => {
    render(view(sermonWith(plan)));
    lay();
    let refuse!: (error: Error) => void;
    let finish!: () => void;
    updateSermonOutline
      .mockImplementationOnce(() => new Promise<Plan>((_, reject) => { refuse = reject; }))
      .mockImplementationOnce((_id, outline) => new Promise<Plan>(resolve => { finish = () => resolve(outline); }));
    carry(grip('works'), [10, 160], [20, 110]);
    await release([20, 110]);
    row('works').getBoundingClientRect = () => rect(0, 100, 300, 40);
    row('faith').getBoundingClientRect = () => rect(0, 140, 300, 40);
    carry(grip('faith'), [10, 160], [20, 330]);
    await release([20, 330]);
    await act(async () => { refuse(Object.assign(new Error('Gap gone'), { code: 'decision-changed' })); });
    expect(shown('introduction')).toEqual(['welcome', 'faith']);
    await act(async () => { finish(); });
  });

  it('keeps both moves made by hand when the second is answered before the first', async () => {
    render(view(sermonWith(plan)));
    lay();
    const answers: Array<() => void> = [];
    updateSermonOutline.mockImplementation((_id, outline) => new Promise<Plan>(resolve => { answers.push(() => resolve(outline)); }));
    carry(grip('works'), [10, 160], [20, 110]);
    await release([20, 110]);
    row('works').getBoundingClientRect = () => rect(0, 100, 300, 40);
    row('faith').getBoundingClientRect = () => rect(0, 140, 300, 40);
    carry(grip('faith'), [10, 160], [20, 330]);
    await release([20, 330]);
    await act(async () => { answers[1](); });
    await act(async () => { answers[0](); });
    expect(shown('introduction')).toEqual(['welcome', 'faith']);
    expect(shown('main')).toEqual(['grace', 'works']);
    updateSermonOutline.mockImplementation(async (_id: string, outline: Plan) => outline);
  });

  it('lifts nothing in a section while the form of a new point is open there', () => {
    render(view(sermonWith(plan)));
    fireEvent.click(within(document.querySelector('[data-testid="outline-section-mainPart"]')!).getByRole('button', { name: 'structure.addPointButton' }));
    expect(['grace', 'faith', 'works'].some(id => grip(id).hasAttribute('data-gesture-ignore'))).toBe(false);
    // The section's list is no place for a point then.
    expect(list('main')).toBeNull();
    expect(grip('welcome')).toHaveAttribute('data-gesture-ignore');
  });

  it('lifts nothing and offers no command on a sermon only read', () => {
    render(<StructureWriterContext.Provider value={writer}><SermonOutline sermon={sermonWith(plan)} isReadOnly /></StructureWriterContext.Provider>);
    expect(['grace', 'faith', 'works', 'welcome'].some(id => grip(id).hasAttribute('data-gesture-ignore'))).toBe(false);
    expect(screen.queryByRole('button', { name: 'structure.movePoint' })).not.toBeInTheDocument();
  });

  it('draws a point without sub-points as one row at rest', () => {
    render(view(sermonWith(plan)));
    const header = grip('faith').parentElement!;
    expect(header.nextElementSibling).toBeNull();
    expect(within(row('faith')).getByRole('button', { name: 'structure.addSubPoint' })).toBeInTheDocument();
  });
});
