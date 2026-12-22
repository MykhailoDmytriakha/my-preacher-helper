import { fireEvent, render, screen } from '@testing-library/react';

import PlanPointResultPanel from '@/(pages)/(private)/sermons/[id]/plan/PlanPointResultPanel';

import type { PlanOutlineLookup } from '@/(pages)/(private)/sermons/[id]/plan/planOutlineLookup';
import type { PlanPointResult } from '@/(pages)/(private)/sermons/[id]/plan/planPointResult.client';

/**
 * BUG-20261221-plan-result-left-running-asks-to-check-by-hand: an answer the server is still writing after a reload
 * read «Ответ ещё обрабатывается. Попробуйте получить его через несколько секунд» with a button to press. While the
 * screen waits for it there is nothing to press; the button comes only if the answer stays out of reach.
 */
const point = { id: 'p1', text: 'One this way, another that way' };
const outline = {
  byPointId: { p1: { section: 'introduction', outlinePoint: point } },
  pointIdsBySection: { introduction: ['p1'], main: [], conclusion: [] },
  pointsBySection: { introduction: [point], main: [], conclusion: [] },
} as unknown as PlanOutlineLookup;
const running: Record<string, PlanPointResult> = { p1: { id: 'op-1', style: 'memory', kind: 'pending' } };

const panel = (waiting: Record<string, boolean>, recover = jest.fn()) => render(<PlanPointResultPanel results={running} generating={{}}
  waiting={waiting} outline={outline} applyDisabled={false} t={key => key} recover={recover} apply={jest.fn()} discard={jest.fn()} />);

it('says in plain words that the text is on its way while the screen waits for it, with nothing to press', () => {
  panel({ p1: true });
  expect(screen.getByText(point.text)).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('plan.pointResultWaiting');
  expect(screen.queryByText('errors.aiResultPending')).not.toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('offers to check again only when the answer stayed out of reach', () => {
  const recover = jest.fn().mockResolvedValue(undefined);
  panel({}, recover);
  expect(screen.getByRole('status')).toHaveTextContent('plan.pointResultLate');
  fireEvent.click(screen.getByRole('button', { name: 'plan.pointResultCheck' }));
  expect(recover).toHaveBeenCalledWith('p1');
});
