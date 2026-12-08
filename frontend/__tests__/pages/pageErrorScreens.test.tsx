import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import PrivatePageError from '@/(pages)/(private)/error';
import GlobalError from '@/global-error';
import { diagnosticEvents } from '@/utils/appDiagnostics';

const mockBack = jest.fn();
const mockPush = jest.fn();
let mockHasPreviousPage = true;
let mockPathname = '/sermons/sermon-alpha/structure';
let mockSearch = '';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ back: mockBack, push: mockPush }),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(mockSearch),
}));
jest.mock('@/utils/modalHistory.client', () => ({
  ...jest.requireActual('@/utils/modalHistory.client'),
  canGoBackToPage: () => mockHasPreviousPage,
}));
jest.mock('@/globals.css', () => ({}), { virtual: true });

const CHUNKS = `${window.location.origin}/_next/static/chunks`;
const failure = () => Object.assign(new Error('Minified React error #185; private words'), {
  stack: `t7@${CHUNKS}/4bd1b696-182b6b13.js:1:30831\nset@${CHUNKS}/app/(pages)/(private)/sermons/%5Bid%5D/structure/page-0123abcd.js:1:5120`,
});
const lastRuntimeError = () => diagnosticEvents().filter(event => event.name === 'runtime-error').at(-1)?.data;

beforeEach(() => {
  jest.clearAllMocks();
  mockHasPreviousPage = true;
  mockPathname = '/sermons/sermon-alpha/structure';
  mockSearch = '';
  localStorage.clear();
});

describe('the screen of a private page that failed to draw', () => {
  it('goes one page back, and offers the page again', () => {
    const reset = jest.fn();
    render(<PrivatePageError error={failure()} reset={reset} />);

    expect(screen.getByRole('alert')).toHaveTextContent('pageError.title');
    fireEvent.click(screen.getByRole('button', { name: 'pageError.back' }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'pageError.retry' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('leads to the dashboard when the failed page was opened directly', () => {
    mockHasPreviousPage = false;
    render(<PrivatePageError error={failure()} reset={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'pageError.back' }));
    expect(mockPush).toHaveBeenCalledWith('/dashboard');
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('lets go of the failed page when a step back changes only what follows the question mark', () => {
    mockPathname = '/sermons';
    mockSearch = 'tab=series';
    const reset = jest.fn();
    const failed = failure();
    const view = render(<PrivatePageError error={failed} reset={reset} />);
    view.rerender(<PrivatePageError error={failed} reset={reset} />);
    expect(reset).not.toHaveBeenCalled();

    mockSearch = 'tab=all';
    view.rerender(<PrivatePageError error={failed} reset={reset} />);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('draws a dashboard that failed again when there is no page to go back to', () => {
    mockHasPreviousPage = false;
    mockPathname = '/dashboard';
    const reset = jest.fn();
    render(<PrivatePageError error={failure()} reset={reset} />);
    fireEvent.click(screen.getByRole('button', { name: 'pageError.back' }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('writes the failure into the technical report with its call chain and without its words', () => {
    render(<PrivatePageError error={failure()} reset={jest.fn()} />);
    const recorded = lastRuntimeError();
    expect(recorded).toEqual(expect.objectContaining({
      source: 'page-boundary', reactCode: 185, asset: 'page-0123abcd.js',
      frames: ['4bd1b696-182b6b13.js:1:30831', 'app/page-0123abcd.js:1:5120'],
    }));
    expect(JSON.stringify(recorded)).not.toMatch(/private words|https?:/);
  });
});

describe('the screen of an app that failed to draw as a whole', () => {
  // The screen draws its own <html>; React warns about one inside the test's container.
  let consoleError: jest.SpyInstance;
  beforeEach(() => { consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => consoleError.mockRestore());

  it('offers a step back, a fresh load of the dashboard and the same address again, and reloads nothing by itself', () => {
    jest.useFakeTimers();
    const historyBack = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
    const reload = jest.fn();
    const location = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { origin: location.origin, pathname: '/sermons/x/structure', search: '', reload } });
    try {
      render(<GlobalError error={failure()} />);
      fireEvent.click(screen.getByRole('button', { name: /pageError.back/ }));
      expect(historyBack).toHaveBeenCalledTimes(1);
      act(() => { jest.advanceTimersByTime(5000); });
      expect(reload).not.toHaveBeenCalled();

      expect(screen.getByRole('link', { name: 'pageError.home' })).toHaveAttribute('href', '/dashboard');
      fireEvent.click(screen.getByRole('button', { name: 'pageError.retry' }));
      expect(reload).toHaveBeenCalledTimes(1);
      expect(lastRuntimeError()).toEqual(expect.objectContaining({ source: 'app-boundary', reactCode: 185 }));
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: location });
      historyBack.mockRestore();
      jest.useRealTimers();
    }
  });
});
