import { renderHook, waitFor } from '@testing-library/react';

import { usePlanPointOffers } from '@/(pages)/(private)/sermons/[id]/plan/usePlanPointOffers';
import { readSavedPlanCellTimes } from '@/data-engine/react.client';

import type { PlanOfferSource } from '@/(pages)/(private)/sermons/[id]/plan/planOffers';

jest.mock('@/data-engine/react.client', () => ({
  readSavedPlanCellTimes: jest.fn(),
  laterPlanWords: jest.requireActual('@/data-engine/planCellTimes.client').laterPlanWords,
}));
jest.mock('@/data-engine/source.client', () => ({}));

const at = (ms: number) => ({ earliestMs: ms, latestMs: ms });
const mockTimes = readSavedPlanCellTimes as jest.MockedFunction<typeof readSavedPlanCellTimes>;
/** Words typed at the moment 20 and left on this device. */
const left: PlanOfferSource = { id: 'draft', pointId: 'p', kind: 'device', cells: { p: 'Between' }, times: { p: at(20) }, retire: jest.fn() };
type Page = { saved: string; revision: number; isWriting?: boolean };
const open = (page: Page) => renderHook(({ saved, revision, isWriting = false }: Page) => usePlanPointOffers({
  sermonId: 's', revision, sources: [left], saved: { p: saved }, visible: { p: saved },
  cellsOf: () => ['p'], isWriting: () => isWriting, isUnsaved: () => false,
}), { initialProps: page });

beforeEach(() => jest.clearAllMocks());

it('reads the time of saved words anew with every version: words that came back were written when they came back', async () => {
  mockTimes.mockResolvedValueOnce({ p: at(10) }).mockResolvedValueOnce({ p: at(30) }).mockResolvedValueOnce({ p: at(40) });
  const view = open({ saved: 'A', revision: 1 });
  await waitFor(() => expect(view.result.current.offers.p?.shown?.order).toBe('later'));
  view.rerender({ saved: 'B', revision: 2 });
  await waitFor(() => expect(view.result.current.offers.p?.quiet[0]?.order).toBe('earlier'));
  // The first words again, on another device, at the moment 40.
  view.rerender({ saved: 'A', revision: 3 });
  await waitFor(() => expect(mockTimes).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(view.result.current.offers.p?.quiet[0]?.order).toBe('earlier'));
  expect(view.result.current.offers.p?.shown).toBeUndefined();
});

it('reads the time anew when the same words come in a later version: this page never saw the ones between', async () => {
  mockTimes.mockResolvedValueOnce({ p: at(10) }).mockResolvedValueOnce({ p: at(40) });
  const view = open({ saved: 'A', revision: 1 });
  await waitFor(() => expect(view.result.current.offers.p?.shown?.order).toBe('later'));
  view.rerender({ saved: 'A', revision: 3 });
  await waitFor(() => expect(view.result.current.offers.p?.quiet[0]?.order).toBe('earlier'));
  expect(view.result.current.offers.p?.shown).toBeUndefined();
});

it('reads the document once a version, and leaves the point to him while he writes in it', async () => {
  mockTimes.mockResolvedValue({ p: at(10) });
  const view = open({ saved: 'A', revision: 1 });
  await waitFor(() => expect(view.result.current.offers.p?.shown).toBeDefined());
  view.rerender({ saved: 'A', revision: 1, isWriting: true });
  expect(view.result.current.offers.p?.shown).toBeUndefined();
  expect(view.result.current.offers.p?.quiet).toHaveLength(1);
  expect(mockTimes).toHaveBeenCalledTimes(1);
});
