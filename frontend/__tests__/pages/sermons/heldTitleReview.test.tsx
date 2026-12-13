import { render, screen } from '@testing-library/react';
import React from 'react';

import { PlanModeStatus } from '@/(pages)/(private)/sermons/[id]/plan/PlanModeStatus';
import { OutlineEditReviewProvider } from '@/components/plan-editor/OutlineEditReview';

jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@/components/ui/DocumentFieldHistory', () => ({ DocumentFieldHistory: () => null }));
jest.mock('@/components/sermon/planModeComparison', () => ({ planModeComparison: () => undefined }));
jest.mock('@/components/sermon/sermonConflictComparison', () => ({ sermonConflictComparison: () => undefined }));
jest.mock('@/data-engine/react.client', () => ({
  useRecoveryDiscovery: () => ({ choices: [] }),
  readSermonPointMoveRecovery: () => undefined,
  readSermonOutlineReview: ({ conflicts }: { conflicts: { code?: string }[] }) => conflicts[0]?.code === 'sermon-held-outline-title'
    ? { identity: 'title', heldTitle: { mine: 'Later words', stored: 'Opening picture' }, canKeep: true } : undefined,
}));
jest.mock('@/data-engine/DataSyncStatus', () => ({
  DataSyncStatus: ({ comparison }: { comparison?: { mine: string } }) => <button>{comparison?.mine ?? 'General answer'}</button>,
}));

it.each([true, false])('shows exactly one answer to a plan question (separate title review %s)', held => {
  const checkpoint = { conflicts: [{ code: held ? 'sermon-held-outline-title' : 'other' }] };
  const document = { state: { checkpoint }, status: { phase: 'conflict' } } as unknown as React.ComponentProps<typeof PlanModeStatus>['document'];
  const recovery = { canRecover: false } as React.ComponentProps<typeof PlanModeStatus>['recovery'];
  render(<OutlineEditReviewProvider document={document} enabled showActiveOutline>
    <PlanModeStatus document={document} recovery={recovery} />
  </OutlineEditReviewProvider>);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.getByRole('button')).toHaveTextContent(held ? 'Later words' : 'General answer');
});
