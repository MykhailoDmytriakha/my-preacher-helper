import { render, screen } from '@testing-library/react';
import React from 'react';

import { DeletePointConfirmModal } from '@/components/column/DeletePointConfirmModal';
import '@testing-library/jest-dom';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, options?: { number?: number }) => options?.number !== undefined ? `${key}:${options.number}` : key }) }));

it('says how many thoughts the point holds, and nothing about thoughts when it holds none', () => {
  const props = { isOpen: true, onClose: jest.fn(), onConfirm: jest.fn(), pointName: 'Grace' };
  const { rerender } = render(<DeletePointConfirmModal {...props} thoughtCount={3} />);
  expect(screen.getByText('structure.deletePointThoughts:3')).toBeInTheDocument();
  // The confirmation still waits for the point's name.
  expect(screen.getByRole('button', { name: 'common.delete' })).toBeDisabled();

  rerender(<DeletePointConfirmModal {...props} />);
  expect(screen.queryByText(/structure.deletePointThoughts/)).not.toBeInTheDocument();
});

it('says that the plan text written under the point leaves with it, only when there is some', () => {
  const props = { isOpen: true, onClose: jest.fn(), onConfirm: jest.fn(), pointName: 'Grace' };
  const { rerender } = render(<DeletePointConfirmModal {...props} hasPlanText />);
  expect(screen.getByText('structure.deletePointPlanText')).toBeInTheDocument();

  rerender(<DeletePointConfirmModal {...props} />);
  expect(screen.queryByText('structure.deletePointPlanText')).not.toBeInTheDocument();
});
