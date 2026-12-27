import { act, renderHook } from '@testing-library/react';
import { toast } from 'sonner';

import { editPlaceKey, newRound, roundOnScreen, usePlanEdits } from '@/(pages)/(private)/sermons/[id]/plan/usePlanEdits';
import { useDataCollection, useDocumentActions } from '@/data-engine/react.client';

import type { AnsweredEdit } from '@/(pages)/(private)/sermons/[id]/plan/usePlanAnswers';
import type { PlanEdit } from '@/utils/planEdits';

jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));
jest.mock('@/data-engine/react.client', () => ({
  ...jest.requireActual('@/data-engine/react.client'),
  useDataCollection: jest.fn(),
  useDocumentActions: jest.fn(),
}));

const create = jest.fn((..._: unknown[]) => Promise.resolve());
const list = (documents: unknown[], more = {}) => jest.mocked(useDataCollection).mockReturnValue(
  { state: { complete: true, freshness: 'server', documents }, loading: false, ...more } as unknown as ReturnType<typeof useDataCollection>);
const row = (id: string, value: Record<string, unknown> = {}) => ({ resource: { collection: 'planEdits', id }, deleting: false,
  value: { userId: 'owner', sermonId: 's', pointId: 'p', text: `said ${id}`, rank: 1, cells: { p: `plan ${id}` }, createdAt: '2026-12-27T10:00:00.000Z', ...value } });
const answered = (id: string, more: Partial<AnsweredEdit> = {}): AnsweredEdit =>
  ({ id, pointId: 'p', round: { text: `said ${id}`, rank: 1, base: { p: 'was' } }, cells: { p: `plan ${id}` }, madeAtMs: Date.parse('2026-12-27T10:00:00.000Z'), own: true, ...more });
const open = (props: { answered?: AnsweredEdit[]; active?: boolean } = {}) =>
  renderHook((given: { answered?: AnsweredEdit[]; active?: boolean }) => usePlanEdits({ userId: 'owner', sermonId: 's', answered: given.answered ?? [], active: given.active ?? true }), { initialProps: props });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useDocumentActions).mockReturnValue({ create } as unknown as ReturnType<typeof useDocumentActions>);
  list([]);
});

describe('the rounds of edits are kept', () => {
  it('reads nothing on a copy for reading', () => {
    open({ active: false });
    expect(useDataCollection).toHaveBeenLastCalledWith(null);
  });

  it('is ready for a new round when what was said before is known, or cannot be', () => {
    list([], { loading: true });
    const view = open();
    expect(view.result.current.ready).toBe(false);
    list([], { state: { complete: true, freshness: 'cache', documents: [] } });
    view.rerender({});
    expect(view.result.current.ready).toBe(false);
    list([]);
    view.rerender({});
    expect(view.result.current.ready).toBe(true);
    list([], { state: { complete: false, freshness: 'cache', documents: [], error: 'no answer' } });
    view.rerender({});
    expect(view.result.current.ready).toBe(true);
  });

  it('keeps an answered round once, under the identity of its request, whatever becomes of the text', () => {
    const view = open({ answered: [answered('r1')] });
    view.rerender({ answered: [answered('r1')] });
    view.rerender({ answered: [] });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ collection: 'planEdits', id: 'r1' }, { userId: 'owner', sermonId: 's', pointId: 'p', text: 'said r1', rank: 1,
      base: { p: 'was' }, cells: { p: 'plan r1' }, createdAt: '2026-12-27T10:00:00.000Z', updatedAt: '2026-12-27T10:00:00.000Z' });
    expect(view.result.current.edits.map(({ id }) => id)).toEqual(['r1']);
  });

  it('keeps a round answered here before the list is read, and does not keep again one the list has', () => {
    list([], { loading: true });
    open({ answered: [answered('r1')] });
    expect(create).toHaveBeenCalledTimes(1);
    list([row('r2')]);
    const view = open({ answered: [answered('r2', { own: false })] });
    expect(create).toHaveBeenCalledTimes(1);
    expect(view.result.current.edits).toHaveLength(1);
  });

  it('on a device that did not ask, first hears from the server that the round is not kept yet', () => {
    list([], { state: { complete: true, freshness: 'cache', documents: [] } });
    const view = open({ answered: [answered('r1', { own: false })] });
    expect(create).not.toHaveBeenCalled();
    list([]);
    view.rerender({ answered: [answered('r1', { own: false })] });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('tries again when a round could not be kept, and says so in the end', async () => {
    jest.useFakeTimers();
    create.mockRejectedValue(new Error('no room'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    open({ answered: [answered('r1')] });
    for (let i = 0; i < 4; i += 1) await act(async () => { await jest.advanceTimersByTimeAsync(2_100); });
    expect(create).toHaveBeenCalledTimes(3);
    expect(toast.error).toHaveBeenCalledWith('plan.edits.notKept');
    create.mockImplementation(() => Promise.resolve());
    jest.useRealTimers();
  });

  it('shows only the rounds of this sermon, and none it cannot read', () => {
    list([row('r1'), row('x', { sermonId: 'other' }), row('bad', { cells: 5 })]);
    expect(open().result.current.edits.map(({ id }) => id)).toEqual(['r1']);
  });
});

it('brings the plan of a round back among the texts of its point until he decides', () => {
  list([row('r1', { base: { p: 'was' } })]);
  const view = open();
  act(() => view.result.current.revive('p', { id: 'r1', which: 'before' }));
  act(() => view.result.current.revive('p', { id: 'r1', which: 'before' }));
  const [source, ...others] = view.result.current.sources;
  expect(others).toEqual([]);
  expect(source).toMatchObject({ id: editPlaceKey({ id: 'r1', which: 'before' }), pointId: 'p', cells: { p: 'was' }, passed: true });
  act(() => source.retire(['p']));
  expect(view.result.current.sources).toEqual([]);
});

describe('a new round', () => {
  const edit = (id: string, rank: number, more: Partial<PlanEdit> = {}): PlanEdit =>
    ({ id, rank, text: `said ${id}`, sermonId: 's', pointId: 'p', cells: { p: `plan ${id}` }, createdAt: '', ...more });
  const edits = [edit('a', 1, { base: { p: 'was' } }), edit('b', 2, { parent: 'a' }), edit('c', 3, { parent: 'b' })];

  it('takes the plan on the screen and every edit that led to it, in order', () => {
    expect(newRound(edits, 'p', { p: 'plan c' }, ' now ')).toEqual({ round: { text: 'now', rank: 4, parent: 'c' }, cells: { p: 'plan c' }, earlier: ['said a', 'said b', 'said c'] });
  });

  it('from the plan of an earlier round leaves out what he said after it', () => {
    expect(newRound(edits, 'p', { p: 'plan a' }, 'now')).toMatchObject({ round: { parent: 'a' }, earlier: ['said a'] });
  });

  it('from the plan before the edits starts anew', () => {
    const { round, earlier } = newRound(edits, 'p', { p: 'was' }, 'now');
    expect(round).toEqual({ text: 'now', rank: 4, base: { p: 'was' } });
    expect(earlier).toEqual([]);
  });

  it('of two rounds that came to one plan means the one he went to', () => {
    const twins = [edit('a', 1), edit('b', 2, { parent: 'a', cells: { p: 'plan a' } })];
    expect(newRound(twins, 'p', { p: 'plan a' }, 'now').earlier).toEqual(['said a', 'said b']);
    expect(newRound(twins, 'p', { p: 'plan a' }, 'now', 'a')).toMatchObject({ round: { parent: 'a' }, earlier: ['said a'] });
    // He has changed the plan since: his choice no longer says which it is.
    expect(newRound(edits, 'p', { p: 'plan c' }, 'now', 'a')).toMatchObject({ round: { parent: 'c' } });
  });

  it('over a plan changed by hand goes on from the round it is nearest to, and keeps that plan to come back to', () => {
    expect(newRound(edits, 'p', { p: 'plan c\n\nby hand' }, 'now')).toMatchObject({ round: { parent: 'c', base: { p: 'plan c\n\nby hand' } }, earlier: ['said a', 'said b', 'said c'] });
    expect(newRound(edits, 'p', { p: 'plan a\n\nby hand' }, 'now')).toMatchObject({ round: { parent: 'a' }, earlier: ['said a'] });
    expect(newRound(edits, 'p', { p: 'was\n\nby hand' }, 'now').earlier).toEqual([]);
    expect(roundOnScreen(edits, 'p', { p: 'by hand' }).exact).toBe(false);
  });
});
