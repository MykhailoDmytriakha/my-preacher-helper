import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { createRoot } from 'react-dom/client';

import PrivatePageError from '@/(pages)/(private)/error';
import GlobalError from '@/global-error';

jest.mock('next/navigation', () => ({
  usePathname: () => '/sermons/test',
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@/utils/appDiagnostics', () => ({ recordDiagnostic: jest.fn() }));

const problem = new Error('Synthetic render failure');

async function expectHeadingThenBack() {
  expect(screen.getByRole('heading', { name: 'pageError.title' })).toHaveFocus();
  await userEvent.tab();
  expect(screen.getByRole('button', { name: 'pageError.back' })).toHaveFocus();
}

it('gives the page error heading focus and makes Back the first Tab stop', async () => {
  const previouslyFocused = document.createElement('button');
  document.body.append(previouslyFocused);
  previouslyFocused.focus();
  try {
    const reset = jest.fn();
    const view = render(<PrivatePageError error={problem} reset={reset} />);
    await expectHeadingThenBack();
    view.rerender(<PrivatePageError error={new Error('Updated failure report')} reset={reset} />);
    expect(screen.getByRole('button', { name: 'pageError.back' })).toHaveFocus();
  } finally {
    previouslyFocused.remove();
  }
});

it('does the same when the root failure replaces the application shell', async () => {
  const root = createRoot(document);
  try {
    await act(async () => root.render(<GlobalError error={problem} />));
    await expectHeadingThenBack();
  } finally {
    await act(async () => root.unmount());
  }
});
