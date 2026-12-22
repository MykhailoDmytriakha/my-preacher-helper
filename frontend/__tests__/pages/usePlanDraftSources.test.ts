import { act, renderHook, waitFor } from '@testing-library/react';

import { usePlanDraftSources } from '@/(pages)/(private)/sermons/[id]/plan/usePlanDraftSources';

import type { SermonOutline } from '@/models/models';

type Options = Parameters<typeof usePlanDraftSources>[0];
type Kept = Options['recovery']['drafts'][number];
type Copies = Options['legacy'];

const outline = { introduction: [{ id: 'p', text: 'Point', subPoints: [{ id: 'a', text: 'Step', position: 0 }] }], main: [{ id: 'q', text: 'Other' }], conclusion: [] } as unknown as SermonOutline;
const time = { earliestMs: 5, latestMs: 5 };
const cell = (text: string, over: object = {}) => ({ generation: 'g', observedRevision: 1, opening: 'Begun from', text, time, ...over });
const kept = (cells: Record<string, object>, over: Partial<Kept> = {}) =>
  ({ id: 'draft', cells, sketch: false, discard: jest.fn().mockResolvedValue(undefined), ...over }) as unknown as Kept & { discard: jest.Mock };
const legacy = (over: object = {}) => ({ copies: [], orphaned: [], accept: jest.fn(), ...over }) as unknown as Copies & { accept: jest.Mock };
const shown = (drafts: Kept[], over: Partial<Options> = {}) => {
  const options: Options = { owner: 'user', sermonId: 's', outline, confirmed: { p: 'Saved', a: 'Saved step', q: '' }, recovery: { drafts } as Options['recovery'], legacy: legacy(), enabled: true, ...over };
  return renderHook((props: Options) => usePlanDraftSources(props), { initialProps: options });
};

beforeEach(() => localStorage.clear());

it('gives each point its own cells of a kept draft, with what they were begun from and when', () => {
  const { result } = shown([kept({ p: cell('Typed'), a: cell('Typed step', { unverified: true }), q: cell('Typed elsewhere') })]);
  expect(result.current.sources.map(({ pointId, cells, openings, times }) => ({ pointId, cells, openings, times }))).toEqual([
    // What a cell was begun from is told only where the engine is sure of it.
    { pointId: 'p', cells: { p: 'Typed', a: 'Typed step' }, openings: { p: 'Begun from' }, times: { p: time, a: time } },
    { pointId: 'q', cells: { q: 'Typed elsewhere' }, openings: { q: 'Begun from' }, times: { q: time } },
  ]);
});

it('lets go by itself of a draft whose words the plan already holds', async () => {
  const draft = kept({ p: cell('Saved'), a: cell('Saved step') });
  shown([draft]);
  await waitFor(() => expect(draft.discard).toHaveBeenCalledTimes(1));
});

it('keeps a draft whose other words nobody has answered for, and does not ask again about the answered ones', async () => {
  const draft = kept({ p: cell('Typed'), q: cell('Typed elsewhere') });
  const first = shown([draft]);
  await act(async () => { first.result.current.sources.find(({ pointId }) => pointId === 'p')!.retire(['p']); });
  expect(draft.discard).not.toHaveBeenCalled();
  expect(first.result.current.sources.map(({ pointId }) => pointId)).toEqual(['q']);
  first.unmount();

  const reopened = shown([draft]);
  expect(reopened.result.current.sources.map(({ pointId }) => pointId)).toEqual(['q']);
  await act(async () => { reopened.result.current.sources[0].retire(['q']); });
  expect(draft.discard).toHaveBeenCalledTimes(1);
  expect(Object.keys(localStorage)).toEqual([]);
});

it('remembers the answer when the draft cannot leave the device yet', async () => {
  const draft = kept({ p: cell('Typed') }, { discard: jest.fn().mockRejectedValue(new Error('A save of it is on its way')) });
  const first = shown([draft]);
  await act(async () => { first.result.current.sources[0].retire(['p']); });
  expect(first.result.current.sources).toEqual([]);
  first.unmount();
  expect(shown([draft]).result.current.sources).toEqual([]);
});

it('keeps in sight the words of a point that is gone', async () => {
  const draft = kept({ gone: cell('Words of a removed point'), empty: cell('  ') });
  const { result } = shown([draft]);
  expect(result.current.sources).toEqual([]);
  expect(result.current.orphaned.map(({ id, text }) => [id, text])).toEqual([['gone', 'Words of a removed point']]);
  await act(async () => { await result.current.orphaned[0].discard!(); });
  expect(draft.discard).toHaveBeenCalledTimes(1);
  expect(result.current.orphaned).toEqual([]);
});

it('offers the copies an older version of the app left, and gives them back when answered', () => {
  const copy = { id: 'a', text: 'Older copy', key: 'draft:old', sourceRecord: { value: 'Older copy', savedAt: 1, base: 'Saved step' } };
  const copies = legacy({ copies: [copy] });
  const { result } = shown([], { legacy: copies });
  expect(result.current.sources).toEqual([expect.objectContaining({ id: 'draft:old', pointId: 'p', kind: 'device', cells: { a: 'Older copy' }, openings: { a: 'Saved step' } })]);
  result.current.sources[0].retire(['a']);
  expect(copies.accept).toHaveBeenCalledWith([copy]);
});

it('leaves everything where it is on a copy for reading', () => {
  const draft = kept({ p: cell('Saved'), gone: cell('Words') });
  const { result } = shown([draft], { enabled: false });
  expect(result.current).toEqual({ sources: [], orphaned: [] });
  expect(draft.discard).not.toHaveBeenCalled();
});
